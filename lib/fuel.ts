// Refills and starting fuel, and the fuel each trip used: checks what was typed, saves it, then works the trips out again.
import { Ask, Bad } from './bad.ts';
import type { Db, Queryable } from './db.ts';
import { updateTolls } from './fastag.ts';
import { readPaidBy, readPayer, type PaidBy, type Trip } from './expenses.ts';
import { balanceOf, ledger, odometerCheck, priceOf, refillChecks, sayDay, startSeen, type Check, type FuelState, type TripFuel, type Odometer, type Start } from './fuel-rules.ts';
import type { Person } from './people.ts';
import { answersNeeded, cylindersOpened, extraFuel, gaugeAlerts, silences } from './fuel-alerts.ts';
import { loadLimits } from './limits.ts';
import { lastAnswerFor, loadReadings } from './readings.ts';
import { openItems, reviewItem, type Item } from './review-items.ts';
import { startDay, startOf } from './start-date.ts';
import { sameRefill, watchGauge } from './tata-rules.ts';
import { needMoney, readId, readMoney, readOdometer, readQuantity, readReason, readTime, rupees, text, thisMinute, today, type Input } from './read.ts';
import { history, latestChanges, refuseOldForm, transact, type Save } from './records.ts';

const NO_TRUCK = 'That truck was not found.', SAME_WITHIN = 24 * 3_600_000;
/** Time enough to drive the distance a truck's own mileage is learned from. */
const LEARN_FOR = 12 * 24 * 3_600_000;
/** Items that rest on every reading, which thinning would take away. */
const BY_GAUGE = ['loss', 'fast', 'rise', 'silence', 'mileage-trip'];
/** What may be behind a doubtful refill. */
const CAUSES: Record<Check['key'], string> = { gapOk: 'tip or wrong entry', priceOk: 'wrong amount or quantity', tankOk: 'wrong quantity', odometerOk: 'wrong entry' };
type StartRow = Start & { id: number; truck_id: number };
type Refill = {
  id: number; truck_id: number; filled_at: string; quantity_milli: number; pump_amount: number; paid_amount: number; full: boolean;
  odometer_km: number | null; odometer_by_tata?: boolean; paid_by: PaidBy; driver_id: number | null;
};
type Truck = { id: number; name: string; registration: string; fuel: 'CNG' | 'Diesel'; full_tank_milli: number | null; tata_from: string | null; tata_until: string | null };
type FuelTrip = Trip & { odometer_km: number | null; fuel_milli: number | null; fuel_cost: number | null; fuel_km: number | null; fuel_state: FuelState | null; fuel_by: 'tata' | 'mileage' | null; tata: boolean };

const unitOf = (truck: Truck) => truck.fuel === 'Diesel' ? 'litre' : 'kg';
const amountOf = (milli: number, truck: Truck) => `${milli / 1000} ${truck.fuel === 'Diesel' ? 'litres' : 'kg'}`;

const billOf = (r: Refill) => ({ id: r.id, at: Date.parse(r.filled_at), quantity_milli: r.quantity_milli });
/** Everything that decides one truck's fuel. A refill with quantity 0 was taken out before records could be deleted, so it is left out here. An odometer that nobody entered is taken from Tata.
 * `moved` is a refill that is being changed, so the one Tata found there is waiting for a bill again. */
async function loadTruck(q: Queryable, id: number, moved?: number) {
  const truck = (await q.query<Truck>('SELECT id, name, registration, fuel, full_tank_milli, tata_from, tata_until FROM truck WHERE id = $1', [id])).rows[0];
  if (!truck) throw new Bad(NO_TRUCK);
  const start = (await q.query<StartRow>('SELECT * FROM fuel_start WHERE truck_id = $1', [id])).rows[0];
  const refills = (await q.query<Refill>('SELECT * FROM refill WHERE truck_id = $1 AND quantity_milli > 0 ORDER BY filled_at, id', [id])).rows;
  const trips = (await q.query<FuelTrip>(
    `SELECT id, truck_id, driver_id, from_place, to_place, started_at, ended_at, odometer_km, fuel_milli, fuel_cost, fuel_km, fuel_state, fuel_by, tata
     FROM trip WHERE truck_id = $1 ORDER BY started_at, id`, [id])).rows, limits = await loadLimits(q);
  if (!truck.tata_from && !trips.some(t => t.tata)) return { truck, start, refills, trips, limits, gauge: null, readAt: null };
  const since = truck.tata_from ? Date.parse(truck.tata_from) : Infinity, until = truck.tata_until ? Date.parse(truck.tata_until) : Infinity;
  const all = await loadReadings(q, truck.registration), counts = (at: number) => (at >= since && at <= until) || trips.some(t => t.tata && at > Date.parse(t.started_at) && (!t.ended_at || at <= Date.parse(t.ended_at)));
  const facts = { rows: all, limits, counts, bills: refills.filter(r => r.id !== moved).map(billOf), fuel: truck.fuel, fullTank: truck.full_tank_milli };
  let seen = watchGauge(facts);
  const kmPerUnit = start ? start.rough_m_per_unit / 1000 : seen.live()?.mileage ?? null, alertFacts = { rows: seen.rows, fuel: truck.fuel, limits, scaleAt: seen.scaleAt, kmPerUnit };
  // A closed cylinder that was opened lifts the gauge with no fuel bought, so it must not count as a refill.
  const opened = seen.detected.length ? cylindersOpened(alertFacts) : new Set<number>();
  if (opened.size) seen = watchGauge({ ...facts, opened });
  const gauge = { all, counts, alertFacts, ...seen };
  for (const r of refills) { r.odometer_by_tata = r.odometer_km === null; r.odometer_km ??= gauge.odometerAt(Date.parse(r.filled_at)); }
  for (const t of trips) if (t.tata && t.ended_at) t.odometer_km ??= gauge.odometerAt(Date.parse(t.ended_at));
  return { truck, start, refills, trips, limits, gauge, readAt: await lastAnswerFor(q, truck.registration) };
}
type Records = Awaited<ReturnType<typeof loadTruck>>;

/** The refills Tata found that have no bill yet, priced like the last fuel bought. */
function foundRefills({ start, refills, gauge }: Records) {
  return (gauge?.detected ?? []).map((d, i) => {
    const at = new Date(d.at).toISOString(), last = refills.findLast(r => r.filled_at <= at && (!start || r.filled_at > start.at));
    return { id: -1 - i, at, percent: d.rise.percent, quantity_milli: d.quantity_milli, amount: Math.round(d.quantity_milli / 1000 * (last ? priceOf(last.paid_amount, last.quantity_milli) : start?.price ?? 0)), odometer_km: d.odometer_km, full: false, detected: true };
  });
}

/** `live` follows a running trip up to Tata's last reading. Saved figures leave that out, or every reading would be a change in the trip's history. */
function ledgerOf(records: Records, live = false) {
  const { start, refills, trips, gauge } = records, last = gauge?.last;
  return start && ledger(start, [...refills.map(r => ({ ...r, at: r.filled_at, amount: r.paid_amount })), ...foundRefills(records)], trips.map(t => {
    if (!t.tata || !gauge) return { ...t, tata: null };
    const from = Date.parse(t.started_at), to = t.ended_at ? Date.parse(t.ended_at) : live && last && last.at > from ? last.at : null;
    return {
      ...t, start_odometer_km: gauge.odometerAt(from), mileage: to === null ? null : gauge.live(to)?.mileage ?? null,
      ...(to === null ? { tata: null } : { tata: gauge.useOf(from, to), ended_at: new Date(to).toISOString(), odometer_km: t.ended_at ? t.odometer_km : last!.odometer_km })
    };
  }));
}

/** What a trip used, as it is saved. Without a figure, only the reason why is known. */
function figuresOf(used: TripFuel | undefined) {
  const known = used && (used.state === 'real' || used.state === 'estimated');
  return {
    fuel_milli: known ? Math.round(used.quantity) : null, fuel_cost: known ? Math.round(used.cost) : null,
    fuel_km: known && used.distance ? used.km : null, fuel_state: used?.state ?? null, fuel_by: known ? used.by : null
  };
}
/** The fuel a running trip has used so far by Tata's last reading, or null when Tata cannot say. */
export async function fuelSoFar(q: Queryable, trip: { id: number; truck_id: number }) {
  return soFar(ledgerOf(await loadTruck(q, trip.truck_id), true)?.trips.get(trip.id));
}
const soFar = (used: TripFuel | undefined) => used?.by === 'tata' ? { ...figuresOf(used), fuel_state: 'estimated' as const } : null;

/** Works out the fuel of every trip of a truck again and saves what changed, so the trip's history keeps the old figure and names the cause. */
export async function updateFuel(tx: Queryable, save: Save, truckId: number, cause: string) {
  const records = await loadTruck(tx, truckId), result = ledgerOf(records);
  for (const trip of records.trips) {
    const values = figuresOf(result?.trips.get(trip.id));
    if ((Object.keys(values) as (keyof typeof values)[]).some(key => trip[key] !== values[key]))
      await save({ record: 'trip', id: trip.id, values, reason: `Fuel was worked out again: ${cause}` });
  }
}

/** Every odometer reading of a truck, without the record that is being checked. */
const odometers = ({ start, refills, trips }: Records, without: { refill?: number; trip?: number } = {}): Odometer[] => [
  ...(start ? [{ at: start.at, km: start.odometer_km }] : []),
  ...refills.filter(r => r.id !== without.refill).map(r => ({ at: r.filled_at, km: r.odometer_km })),
  ...trips.filter(t => t.id !== without.trip && t.ended_at).map(t => ({ at: t.ended_at!, km: t.odometer_km }))
].filter((o): o is Odometer => o.km !== null);

const askIfRight = ({ key, text }: { key: string; text: string }) => new Ask(`${text} Is that right?`, key, ['No, change it', 'Yes, save it']);

/** Asks about a reading at the end of a trip that does not fit the truck's others. */
export async function askAboutOdometer(tx: Queryable, input: Input, truckId: number, at: string, reading: number | null, tripId?: number) {
  if (reading === null || input.odometerOk === true) return;
  const check = odometerCheck(odometers(await loadTruck(tx, truckId), { ...(tripId && { trip: tripId }) }), at, reading);
  if (check) throw askIfRight(check);
}

function checksOf(records: Records, refill: Omit<Refill, 'id'> & { id?: number }) {
  const last = records.refills.findLast(r => r.id !== refill.id && r.filled_at <= refill.filled_at), { truck, start, limits } = records;
  return refillChecks({ ...refill, at: refill.filled_at }, {
    limits, unit: unitOf(truck), fullTank: truck.full_tank_milli, odometers: odometers(records, { refill: refill.id }),
    lastPrice: last ? priceOf(last.pump_amount, last.quantity_milli) : start && start.at <= refill.filled_at ? start.price : null
  });
}

/** When Tata found a refill near this time that has no bill, asks whether it is this one. If so, its time is used, and the bill replaces it. */
function timeOfRefill({ gauge, truck }: Records, input: Input, typed: string) {
  const at = Date.parse(typed), near = gauge?.detected.filter(d => Math.abs(d.at - at) < SAME_WITHIN).sort((a, b) => Math.abs(a.at - at) - Math.abs(b.at - at)) ?? [];
  if (!near[0] || input.otherRefill === true || near.some(d => sameRefill(d.rise, at))) return typed;
  if (input.foundRefill === true) return new Date(Math.floor(near[0].at / 60_000) * 60_000).toISOString();
  throw new Ask(`Tata saw about ${amountOf(Math.round(near[0].quantity_milli / 100) * 100, truck)} go into ${truck.name} on ${sayTime(near[0].at)}. Is this the same one?`, 'otherRefill', ['Yes, the same one', 'No, another one'], 'foundRefill');
}
const sayTime = (at: number) => new Date(at).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });

export const saveRefill = (db: Db, person: Person, input: Input, id?: number) => transact(db, person, input, async (tx, save) => {
  const old = id === undefined ? undefined : (await tx.query<Refill>('SELECT * FROM refill WHERE id = $1 FOR UPDATE', [id])).rows[0];
  if (id !== undefined && !old) throw new Bad('That refill was not found.');
  if (old) refuseOldForm(input.version, (await latestChanges(tx, ['refill']))('refill', old.id));
  const truckId = readId(input.truckId, NO_TRUCK);
  if (!truckId) throw new Bad('Choose the truck.');
  const records = await loadTruck(tx, truckId, id), { truck } = records, reason = readReason(input);
  const quantity_milli = readQuantity(input.quantity, 'the quantity');
  if (!quantity_milli) throw new Bad('Enter the quantity, more than 0.');
  const pump_amount = needMoney(input.pump, 'the amount on the pump'), typed = readTime(input.filledAt, 'of the refill') ?? old?.filled_at ?? thisMinute();
  const filled_at = old?.filled_at === typed && old.truck_id === truckId ? typed : timeOfRefill(records, input, typed);
  const paid_by = input.paidBy === undefined ? old?.paid_by ?? 'business' : readPaidBy(input), odometer_km = readOdometer(input);
  const during = records.trips.findLast(t => t.started_at <= filled_at && (!t.ended_at || filled_at <= t.ended_at));
  const values = {
    truck_id: truckId, filled_at, quantity_milli, pump_amount, paid_amount: readMoney(input.paid, 'the amount paid') ?? pump_amount,
    full: Boolean(input.full), odometer_km, paid_by, driver_id: await readPayer(tx, input, paid_by, during, truckId)
  };

  const same = !(old && old.truck_id === truckId && old.pump_amount === pump_amount) && input.notSame !== true
    && records.refills.find(r => r.id !== id && r.pump_amount === pump_amount && Math.abs(Date.parse(r.filled_at) - Date.parse(filled_at)) < SAME_WITHIN);
  if (same) throw new Ask(`${amountOf(same.quantity_milli, truck)} for ${rupees(same.pump_amount)} on ${sayDay(same.filled_at)} is already saved for ${truck.name}. Is this the same one?`, 'notSame', ['Yes, do not add', 'No, add it']);
  // What was already saved with these figures was answered then.
  const answered = old && old.truck_id === truckId && old.quantity_milli ? checksOf(records, old).map(c => c.text) : [];
  const doubt = checksOf(records, { ...values, id }).find(c => input[c.key] !== true && !answered.includes(c.text));
  if (doubt) throw askIfRight(doubt);

  const saved = await save({ record: 'refill', id, values, reason, ...(!old && { happened: filled_at }) });
  for (const changed of new Set([old?.truck_id ?? truckId, truckId]))
    await updateFuel(tx, save, changed, `the ${values.full ? 'full ' : ''}refill on ${sayDay(filled_at)} was ${old ? 'changed' : 'added'}`);
  return saved;
});

/** Saves a truck's starting figures, which also say when its records begin. */
export const saveStart = (db: Db, person: Person, truckId: number, input: Input) => transact(db, person, input, async (tx, save) => {
  const records = await loadTruck(tx, truckId), { truck, start } = records;
  if (start) refuseOldForm(input.version, (await latestChanges(tx, ['fuel_start']))('fuel_start', start.id));
  const at = readTime(input.at, 'the fuel records begin'), full = Boolean(input.full);
  if (!at) throw new Bad('Enter the date and time the fuel records begin.');
  const early = await startDay(tx) && records.trips.find(t => t.started_at < at);
  if (early) throw new Bad(`${early.from_place} to ${early.to_place} began before this. Enter an earlier time, or correct that trip.`);
  // What is left blank is taken from Tata's readings, if there are any near that time.
  const { gauge } = records, level = gauge?.percentAt(Date.parse(at)), scale = gauge?.scaleAt(Date.parse(at)), live = gauge?.live();
  const odometer_km = readOdometer(input) ?? gauge?.odometerAt(Date.parse(at)) ?? null;
  if (odometer_km === null) throw new Bad('Enter the odometer at that time.');
  const quantity_milli = readQuantity(input.quantity, 'the fuel in the tank') ?? (full ? truck.full_tank_milli : level != null && scale ? Math.round(level * scale) : null);
  if (quantity_milli === null) throw new Bad(`Enter the fuel in the tank${full ? '. The full tank is not set in Settings.' : ', or tick that it was full.'}`);
  const price = needMoney(input.price, `the price of one ${unitOf(truck)}`), mileage = readQuantity(input.mileage, 'the rough mileage') ?? (live ? Math.round(live.mileage * 1000) : null);
  if (!mileage) throw new Bad(`Enter the rough mileage in km per ${unitOf(truck)}, such as 8.`);
  const doubt = !(start?.at === at && start.odometer_km === odometer_km) && odometerCheck(odometers({ ...records, start: undefined }), at, odometer_km);
  if (doubt && input[doubt.key] !== true) throw askIfRight(doubt);
  const saved = await save({ record: 'fuel_start', id: start?.id, reason: readReason(input),
    values: { truck_id: truckId, at, odometer_km, quantity_milli, full, price, rough_m_per_unit: mileage } });
  await updateFuel(tx, save, truckId, `the starting fuel was ${start ? 'changed' : 'entered'}`);
  if (start?.at !== at) await updateTolls(tx, save, truckId, 'the time the truck\'s records begin was changed');
  return saved;
});

export async function startHistory(db: Db, truckId: number) {
  const start = (await db.query<{ id: number }>('SELECT id FROM fuel_start WHERE truck_id = $1', [truckId])).rows[0];
  return start ? history(db, 'fuel_start', start.id) : [];
}

/** What the readings, refills and odometers of one truck say that a person should look at. */
async function itemsOf(q: Queryable, records: Records): Promise<Item[]> {
  const { truck, start, refills, trips, gauge, limits } = records, result = ledgerOf(records), unit = unitOf(truck), truck_id = truck.id, items: Item[] = [];
  const add = (item: Omit<Parameters<typeof reviewItem>[0], 'truck_id'>) => { items.push(reviewItem({ truck_id, ...item })); };
  const said = (milli: number) => `${(milli / 1000).toLocaleString('en-IN', { maximumFractionDigits: Math.abs(milli) < 10_000 ? 1 : 0 })} ${truck.fuel === 'Diesel' ? 'litres' : 'kg'}`;
  const enterBill = (at: string | number): [string, string] => ['Enter the bill', `/trips?${new URLSearchParams({ bill: String(truck_id), at: new Date(at).toISOString() })}`];
  const opened = truck.fuel === 'CNG' ? 'Possible cause: closed cylinder opened.' : 'Possible cause: refill missing.';

  const muchOf = (c: Check, r: Refill) => ({
    gapOk: rupees(Math.abs(r.paid_amount - r.pump_amount)), priceOk: rupees(c.figures[0]!), tankOk: said(r.quantity_milli), odometerOk: `${c.figures[0]!.toLocaleString('en-IN')} km`
  })[c.key] ?? '';

  const opens = await startDay(q), stale = Boolean(start && opens && start.at < startOf(opens)), missing = !start || stale;
  // Before a start date that is still to come, there is nothing to read yet: it is asked for on the day.
  if (missing) { if (!opens || opens <= today()) add({ kind: 'start', much: 'Missing', key: [truck_id], group: 2, stops: true, trip_ids: trips.slice(0, 1).map(t => t.id), from: trips[0]?.started_at ?? refills[0]?.filled_at ?? today(), when: '', text: stale ? `Starting fuel and odometer are from before ${sayDay(opens!)}.` : 'Starting fuel and odometer missing.', fix: ['Enter starting fuel', `/trips?start=${truck_id}`] }); }
  else if (result && result.shortSince) {
    const left = balanceOf(start, result).left.quantity;
    add({ kind: 'short', much: left <= -100 ? said(-left) : '', key: [truck_id], figures: [result.shortSince], group: 2, from: start.at, when: '', text: `${left <= -100 ? `${said(-left)} more` : 'More'} fuel used than the tank had. Possible cause: refill missing or rough mileage too low.`, fix: ['Open Trucks', `/trips?truck=${truck_id}`] });
  }

  const seen = start && !stale && result ? startSeen(start, result, truck.full_tank_milli) : null, whole = (milli: number) => Math.round(milli / 1000);
  if (seen !== null) add({ kind: 'start-fuel', much: said(whole(seen) * 1000), key: [truck_id], figures: [whole(seen), whole(start!.quantity_milli)], group: 2, from: start!.at, when: '', text: `Starting fuel looks like ${said(whole(seen) * 1000)}, not ${said(start!.quantity_milli)}.`, fix: ['Correct starting fuel', `/trips?start=${truck_id}&fuel=${whole(seen)}`] });

  const doubtful = new Set<number>(); // rises found as refills that are more likely a cylinder being opened
  if (gauge) {
    const thinned = (await q.query<{ before: string }>('SELECT before FROM tata_thinned WHERE registration = $1', [truck.registration])).rows[0];
    // Old readings are thinned, so what they show is no longer certain. The days after that are only there to learn the truck's mileage from.
    const since = thinned ? Date.parse(thinned.before) + LEARN_FOR : -Infinity, judged = (at: number) => at >= since && gauge.counts(at);
    const alerts = gaugeAlerts(gauge.alertFacts).filter(a => judged(a.from));
    for (const a of alerts) {
      const base = { key: [truck_id, a.from], group: 1 as const, stops: true, from: a.from, to: a.to };
      if (a.kind === 'loss') add({ ...base, kind: 'loss', much: said(a.milli), ...(a.km >= 1 && { name: 'Extra fuel used' }), figures: [a.to, Math.round(a.percent), a.km], text: a.km < 1 ? `${said(a.milli)} fuel gone while parked. Possible cause: theft, engine left running${truck.fuel === 'CNG' ? ' or cylinder valve opened' : ' or leak'}.`
        : `${said(a.milli)} extra fuel used in ${a.km.toLocaleString('en-IN')} km. Possible cause: theft${truck.fuel === 'CNG' ? ', heavy load or cylinder valve opened' : ' or heavy load'}.` });
      // This one grows with every reading, so a person's answer holds until the next refill, which begins a new one.
      if (a.kind === 'fast') add({ ...base, kind: 'fast', much: said(a.milli), text: `${said(a.milli)} used in ${a.km.toLocaleString('en-IN')} km, ${a.times.toLocaleString('en-IN', { maximumFractionDigits: 1 })} times the usual. Possible cause: closed cylinder or heavy load.` });
      if (a.kind !== 'rise') continue;
      const billed = refills.find(r => gauge.seen.get(r.id)?.before.at === a.from), rose = { ...base, kind: 'rise' as const, much: said(a.milli), figures: [Math.round(a.percent)], from: a.to, to: a.to, fix: enterBill(a.to) };
      if (billed) add({ ...rose, name: 'Refill not seen', much: said(billed.quantity_milli), figures: [billed.quantity_milli], refill_id: billed.id, from: billed.filled_at, to: billed.filled_at, text: `${said(billed.quantity_milli)} billed, but no refill seen. Possible cause: wrong bill${truck.fuel === 'CNG' ? ' or closed cylinder opened' : ''}.`, fix: openRefill(billed.id) });
      else if (a.moving) add({ ...rose, text: `Fuel rose ${said(a.milli)} while driving. ${opened}` });
      else if (a.sure) add({ ...rose, text: `Fuel rose ${said(a.milli)} without a refill. ${opened}` });
      else { doubtful.add(a.to); add({ ...rose, text: `${said(a.milli)} refill may not be real. ${opened}` }); }
    }
    for (const gap of silences(gauge.all, limits)) {
      if (!judged(gap.from)) continue;
      const { n } = (await q.query<{ n: number }>(`SELECT count(*)::int AS n FROM tata_call WHERE status IN (200, 207) AND NOT login AND at > $1 AND at < $2
         AND (source IS NULL OR source IN (SELECT source FROM tata_reading WHERE registration = $3 AND at IN ($4, $5)))`, [new Date(gap.from + 5 * 60_000).toISOString(), new Date(gap.until - 60_000).toISOString(), truck.registration, new Date(gap.began).toISOString(), new Date(gap.to).toISOString()])).rows[0]!;
      if (n >= answersNeeded(gap)) add({ kind: 'silence', much: `${gap.km.toLocaleString('en-IN')} km`, key: [truck_id, gap.from], figures: [gap.to, gap.km], group: 1, stops: true, from: gap.from, to: gap.to, text: `No Tata data for ${gap.km.toLocaleString('en-IN')} km. Possible cause: tracker unplugged or no network.` });
    }
    // A parked truck sends nothing new, so only one with its engine on can be silent.
    if (isSilent(records)) add({ kind: 'silent', much: `${limits.silentHours} hour${limits.silentHours === 1 ? '' : 's'}`, key: [truck_id], figures: [gauge.last!.at], group: 2, from: gauge.last!.at, text: `No Tata data for ${limits.silentHours} hour${limits.silentHours === 1 ? '' : 's'}. Possible cause: tracker unplugged or no network.` });
    for (const f of foundRefills(records)) if ((!start || f.at > start.at) && !doubtful.has(Date.parse(f.at)))
      add({ kind: 'found', much: said(f.quantity_milli), key: [truck_id, Date.parse(f.at)], figures: [Math.round(f.percent)], group: 2, stops: true, from: f.at, text: `${said(f.quantity_milli)} refill found.`, fix: enterBill(f.at) });
    const lost = alerts.filter(a => a.kind === 'loss');
    for (const t of trips) if (t.ended_at && t.fuel_by === 'tata' && t.fuel_milli && t.fuel_km && t.fuel_km >= 100 && judged(Date.parse(t.ended_at))) {
      const from = Date.parse(t.started_at), to = Date.parse(t.ended_at), usual = gauge.live(from)?.mileage ?? (result?.learned ? result.average : null);
      // A loss has its own line, so only the rest is judged here.
      const used = t.fuel_milli - lost.filter(l => l.from >= from && l.to <= to).reduce((sum, l) => sum + l.milli, 0);
      if (usual) lowMileage({ kind: 'mileage-trip', id: t.id, trip_ids: [t.id], from, to, km: t.fuel_km, quantity: used, usual, fix: openTrip(t.id) });
    }
  }
  // By full refills, wherever Tata's own figure does not already judge the trips.
  const byTata = trips.filter(t => t.tata && t.fuel_by !== 'mileage');
  for (const s of result?.stretches ?? []) if (s.usual && !byTata.some(t => t.started_at < s.to && (!t.ended_at || t.ended_at > s.from))) lowMileage({ kind: 'mileage-refill', id: s.refill, trip_ids: null, from: s.from, to: s.to, km: s.km, quantity: s.quantity, usual: s.usual, fix: openRefill(s.refill) });
  function lowMileage({ kind, id, trip_ids, from, to, km, quantity, usual, fix }: { kind: 'mileage-trip' | 'mileage-refill'; id: number; trip_ids: number[] | null; from: Item['at'] | number; to: Item['at'] | number; km: number; quantity: number; usual: number; fix: [string, string] }) {
    const extra = extraFuel({ km, milli: quantity, usual }, limits);
    if (extra) add({ kind, much: said(extra), key: [id], figures: [Math.round(quantity / 1000), Math.round(km)], group: 2, trip_ids, from, to, text: `${said(extra)} extra fuel used in ${Math.round(km).toLocaleString('en-IN')} km. Possible cause: theft, heavy load or wrong entry.`, fix });
  }

  for (const r of refills) {
    const about = { group: 2 as const, stops: true, from: r.filled_at, refill_id: r.id, fix: openRefill(r.id) }, against = gauge?.check(billOf(r), unit);
    for (const c of checksOf(records, r)) add({ ...about, kind: c.key, much: muchOf(c, r), key: ['refill', r.id], figures: c.figures, stops: c.key !== 'priceOk', ...(c.key === 'gapOk' && { group: 1 as const }), text: `${c.text} Possible cause: ${CAUSES[c.key]}.` });
    if (against) add({ ...about, kind: 'bill', much: said(r.quantity_milli), key: [r.id], figures: against.figures, group: against.more ? 1 : 2, text: against.text });
    if (r.odometer_km === null) add({ ...about, kind: 'odometer', much: 'Missing', key: ['refill', r.id], text: 'Odometer missing.' });
    if (r.paid_by === 'unknown' && r.paid_amount) add({ ...about, kind: 'payer', much: rupees(r.paid_amount), key: ['refill', r.id], figures: [r.paid_amount], group: 4, stops: false, text: `${rupees(r.paid_amount)} refill: not known who paid.` });
  }
  for (const t of trips) if (t.ended_at) {
    const about = { kind: 'odometer' as const, key: ['trip', t.id], group: 2 as const, stops: true, trip_ids: [t.id], from: t.ended_at, fix: openTrip(t.id) };
    // Only a reading lower than an earlier one: a higher one is reported by the later entry that shows it.
    const low = odometerCheck(odometers(records, { trip: t.id }).filter(o => o.at <= t.ended_at!), t.ended_at, t.odometer_km);
    if (low) add({ ...about, much: `${low.figures[0]!.toLocaleString('en-IN')} km`, figures: low.figures, text: `${low.text} Possible cause: ${CAUSES.odometerOk}.` });
    if (t.odometer_km === null) add({ ...about, much: 'Missing', text: 'Odometer missing.' });
  }
  return items;
}
const openRefill = (id: number): [string, string] => ['Open refill', `/trips?refill=${id}`], openTrip = (id: number): [string, string] => ['Open trip', `/trips?trip=${id}`];
const isSilent = ({ truck, gauge, limits, readAt }: Records) => Boolean(truck.tata_from && !truck.tata_until && gauge?.last?.ignition && readAt && Date.parse(readAt) - gauge.last.at > limits.silentHours * 3_600_000);

/** Everything to look at about the fuel of these trucks. */
export async function fuelItems(q: Queryable, truckIds: number[]) {
  const items: Item[] = [];
  for (const id of truckIds) items.push(...await itemsOf(q, await loadTruck(q, id)));
  return items;
}

/** The last odometer anybody entered or Tata sent. */
function latestOdometer(records: Records) {
  const read = records.gauge?.all.findLast(r => r.odometer_km !== null), entered = odometers(records).reduce<Odometer | null>((last, o) => last && last.at > o.at ? last : o, null);
  return read && (!entered || read.at > Date.parse(entered.at)) ? read.odometer_km : entered?.km ?? null;
}

/** From when a truck's readings must all be kept, because something they show is still open. */
export async function keepReadingsFrom(q: Queryable, truckId: number) {
  const open = (await openItems(q, await itemsOf(q, await loadTruck(q, truckId)))).filter(i => BY_GAUGE.includes(i.kind));
  return Math.min(...open.map(i => Date.parse(i.at))) - LEARN_FOR - 24 * 3_600_000;
}

/** `items` is everything to look at, also what was checked already; `review` is what is still open. */
export async function fuelPage(db: Db) {
  const ids = (await db.query<{ id: number }>('SELECT id FROM truck ORDER BY id')).rows, latest = await latestChanges(db, ['refill', 'fuel_start']);
  const all = await Promise.all(ids.map(({ id }) => loadTruck(db, id)));
  const perTruck = all.map(records => {
    const { truck, start, refills, trips, gauge } = records, result = ledgerOf(records, true);
    return {
      truck: {
        ...truck, odometer_km: latestOdometer(records), start: start ? { ...start, version: latest('fuel_start', start.id) } : null,
        ...(start && result && { price: Math.round(result.tank.price), average: result.average, learned: result.learned, short: result.shortSince !== null, balance: balanceOf(start, result) }),
        tata: truck.tata_from && !truck.tata_until && gauge ? {
          at: gauge.level && new Date(gauge.level.at).toISOString(), percent: gauge.level?.percent ?? null, quantity_milli: gauge.level?.quantity_milli ?? null, learned: gauge.learned, live: gauge.live(),
          silent: isSilent(records) && records.limits.silentHours
        } : null
      },
      // Not from the live figures: those end a running trip at Tata's last reading, so what came after would look idle.
      idle: (ledgerOf(records)?.idle ?? []).map(part => ({ ...part, truck_id: truck.id })),
      found: foundRefills(records).filter(f => !start || f.at > start.at).map(f => ({ truck_id: truck.id, at: f.at, quantity_milli: f.quantity_milli, odometer_km: f.odometer_km })),
      trips: trips.map(t => ({ ...t, ...(!t.ended_at && soFar(result?.trips.get(t.id))) })),
      refills: refills.map(r => ({
        ...r, version: latest('refill', r.id), mileage: result?.mileages.get(r.id) ?? null, counted: Boolean(start && r.filled_at > start.at)
      }))
    };
  });
  const items = (await Promise.all(all.map(records => itemsOf(db, records)))).flat();
  return {
    items, review: await openItems(db, items), trucks: perTruck.map(p => p.truck),
    idle: perTruck.flatMap(p => p.idle), found: perTruck.flatMap(p => p.found),
    refills: perTruck.flatMap(p => p.refills).sort((a, b) => b.filled_at.localeCompare(a.filled_at) || b.id - a.id),
    trips: perTruck.flatMap(p => p.trips).sort((a, b) => b.started_at.localeCompare(a.started_at) || b.id - a.id),
    drivers: (await db.query('SELECT id, name, truck_id FROM driver ORDER BY name, id')).rows, starts_on: await startDay(db)
  };
}
