// Refills and starting fuel, and the fuel each trip used: checks what was typed, saves it, then works the trips out again.
import { Ask, Bad } from './bad.ts';
import type { Db, Queryable } from './db.ts';
import { readPaidBy, readPayer, type PaidBy, type Trip } from './expenses.ts';
import { balanceOf, ledger, odometerCheck, priceOf, refillChecks, sayDay, type FuelState, type TripFuel, type Odometer, type Start } from './fuel-rules.ts';
import type { Person } from './people.ts';
import { loadReadings, lastAnswer } from './readings.ts';
import { LIMITS, sameRefill, watchGauge } from './tata-rules.ts';
import { needMoney, readId, readMoney, readOdometer, readQuantity, readReason, readTime, rupees, text, thisMinute, type Input } from './read.ts';
import { history, latestChanges, refuseOldForm, transact, type Save } from './records.ts';

const NO_TRUCK = 'That truck was not found.', SAME_WITHIN = 24 * 3_600_000;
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
/** Everything that decides one truck's fuel. A refill with quantity 0 was taken out, so it is left out here. An odometer that nobody entered is taken from Tata.
 * `moved` is a refill that is being changed, so the one Tata found there is waiting for a bill again. */
async function loadTruck(q: Queryable, id: number, moved?: number) {
  const truck = (await q.query<Truck>('SELECT id, name, registration, fuel, full_tank_milli, tata_from, tata_until FROM truck WHERE id = $1', [id])).rows[0];
  if (!truck) throw new Bad(NO_TRUCK);
  const start = (await q.query<StartRow>('SELECT * FROM fuel_start WHERE truck_id = $1', [id])).rows[0];
  const refills = (await q.query<Refill>('SELECT * FROM refill WHERE truck_id = $1 AND quantity_milli > 0 ORDER BY filled_at, id', [id])).rows;
  const trips = (await q.query<FuelTrip>(
    `SELECT id, truck_id, driver_id, from_place, to_place, started_at, ended_at, odometer_km, fuel_milli, fuel_cost, fuel_km, fuel_state, fuel_by, tata
     FROM trip WHERE truck_id = $1 ORDER BY started_at, id`, [id])).rows;
  if (!truck.tata_from && !trips.some(t => t.tata)) return { truck, start, refills, trips, gauge: null };
  const since = truck.tata_from ? Date.parse(truck.tata_from) : Infinity, until = truck.tata_until ? Date.parse(truck.tata_until) : Infinity;
  const gauge = watchGauge({
    rows: await loadReadings(q, truck.registration), bills: refills.filter(r => r.id !== moved).map(billOf), fuel: truck.fuel, fullTank: truck.full_tank_milli,
    counts: at => (at >= since && at <= until) || trips.some(t => t.tata && at > Date.parse(t.started_at) && (!t.ended_at || at <= Date.parse(t.ended_at)))
  });
  for (const r of refills) { r.odometer_by_tata = r.odometer_km === null; r.odometer_km ??= gauge.odometerAt(Date.parse(r.filled_at)); }
  for (const t of trips) if (t.tata && t.ended_at) t.odometer_km ??= gauge.odometerAt(Date.parse(t.ended_at));
  return { truck, start, refills, trips, gauge };
}
type Records = Awaited<ReturnType<typeof loadTruck>>;

/** The refills Tata found that have no bill yet, priced like the last fuel bought. */
function foundRefills({ start, refills, gauge }: Records) {
  return (gauge?.detected ?? []).map((d, i) => {
    const at = new Date(d.at).toISOString(), last = refills.findLast(r => r.filled_at <= at && (!start || r.filled_at > start.at));
    return { id: -1 - i, at, quantity_milli: d.quantity_milli, amount: Math.round(d.quantity_milli / 1000 * (last ? priceOf(last.paid_amount, last.quantity_milli) : start?.price ?? 0)), odometer_km: d.odometer_km, full: false, detected: true };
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
export async function askAboutOdometer(tx: Queryable, input: Input, truckId: number, at: string, reading: number | null, tripId: number) {
  if (reading === null || input.odometerOk === true) return;
  const check = odometerCheck(odometers(await loadTruck(tx, truckId), { trip: tripId }), at, reading);
  if (check) throw askIfRight(check);
}

function checksOf(records: Records, refill: Omit<Refill, 'id'> & { id?: number }) {
  const last = records.refills.findLast(r => r.id !== refill.id && r.filled_at <= refill.filled_at), { truck, start } = records;
  return refillChecks({ ...refill, at: refill.filled_at }, {
    unit: unitOf(truck), fullTank: truck.full_tank_milli, odometers: odometers(records, { refill: refill.id }),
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

export const saveRefill = (db: Db, person: Person, input: Input, id?: number) => transact(db, person, async (tx, save) => {
  const old = id === undefined ? undefined : (await tx.query<Refill>('SELECT * FROM refill WHERE id = $1 FOR UPDATE', [id])).rows[0];
  if (id !== undefined && !old) throw new Bad('That refill was not found.');
  if (old) refuseOldForm(input.version, (await latestChanges(tx, ['refill']))('refill', old.id));
  const truckId = readId(input.truckId, NO_TRUCK);
  if (!truckId) throw new Bad('Choose the truck.');
  const records = await loadTruck(tx, truckId, id), { truck } = records, reason = readReason(input);
  const quantity_milli = readQuantity(input.quantity, 'the quantity');
  // Lowering a saved refill to zero is how a wrong one is taken out until records can be deleted.
  if (old && quantity_milli === 0) {
    await save({ record: 'refill', id, reason, values: { quantity_milli, pump_amount: 0, paid_amount: 0 } });
    await updateFuel(tx, save, old.truck_id, `the refill on ${sayDay(old.filled_at)} was taken out`);
    return { id: old.id };
  }
  if (!quantity_milli) throw new Bad(old ? 'Enter the quantity. Use 0 to take this refill out.' : 'Enter the quantity, more than 0.');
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

  const saved = await save({ record: 'refill', id, values, reason });
  for (const changed of new Set([old?.truck_id ?? truckId, truckId]))
    await updateFuel(tx, save, changed, `the ${values.full ? 'full ' : ''}refill on ${sayDay(filled_at)} was ${old ? 'changed' : 'added'}`);
  return saved;
});

export const saveStart = (db: Db, person: Person, truckId: number, input: Input) => transact(db, person, async (tx, save) => {
  const records = await loadTruck(tx, truckId), { truck, start } = records;
  if (start) refuseOldForm(input.version, (await latestChanges(tx, ['fuel_start']))('fuel_start', start.id));
  const at = readTime(input.at, 'the fuel records begin'), full = Boolean(input.full);
  if (!at) throw new Bad('Enter the date and time the fuel records begin.');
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
  return saved;
});

export async function startHistory(db: Db, truckId: number) {
  const start = (await db.query<{ id: number }>('SELECT id FROM fuel_start WHERE truck_id = $1', [truckId])).rows[0];
  return start ? history(db, 'fuel_start', start.id) : [];
}

export async function fuelPage(db: Db) {
  const ids = (await db.query<{ id: number }>('SELECT id FROM truck ORDER BY id')).rows, latest = await latestChanges(db, ['refill', 'fuel_start']), answered = await lastAnswer(db);
  const all = await Promise.all(ids.map(({ id }) => loadTruck(db, id)));
  const perTruck = all.map(records => {
    const { truck, start, refills, trips, gauge } = records, result = ledgerOf(records, true), last = gauge?.last;
    return {
      truck: {
        ...truck, start: start ? { ...start, version: latest('fuel_start', start.id) } : null,
        ...(start && result && { price: Math.round(result.tank.price), average: result.average, learned: result.learned, short: result.short, balance: balanceOf(start, result) }),
        tata: truck.tata_from && !truck.tata_until && gauge ? {
          at: gauge.level && new Date(gauge.level.at).toISOString(), percent: gauge.level?.percent ?? null, quantity_milli: gauge.level?.quantity_milli ?? null, learned: gauge.learned, live: gauge.live(),
          // A parked truck sends nothing new, so only one with its engine on can be silent.
          silent: Boolean(last?.ignition && answered && Date.parse(answered) - last.at > LIMITS.silentHours * 3_600_000)
        } : null
      },
      // Not from the live figures: those end a running trip at Tata's last reading, so what came after would look idle.
      idle: (ledgerOf(records)?.idle ?? []).map(part => ({ ...part, truck_id: truck.id })),
      found: foundRefills(records).filter(f => !start || f.at > start.at).map(f => ({ truck_id: truck.id, at: f.at, quantity_milli: f.quantity_milli, odometer_km: f.odometer_km })),
      moving: (gauge?.moving ?? []).map(e => ({ truck_id: truck.id, at: new Date(e.after.at).toISOString(), rise_milli: gauge!.scaleAt(e.after.at) === null ? null : Math.round(e.percent * gauge!.scaleAt(e.after.at)!) })),
      // Only a reading lower than an earlier one: a higher one is reported by the later entry that shows it.
      trips: trips.map(t => {
        const check = t.ended_at && odometerCheck(odometers(records, { trip: t.id }).filter(o => o.at <= t.ended_at!), t.ended_at, t.odometer_km);
        return { ...t, ...(!t.ended_at && soFar(result?.trips.get(t.id))), checks: check ? [check.text] : [] };
      }),
      refills: refills.map(r => ({
        ...r, version: latest('refill', r.id), mileage: result?.mileages.get(r.id) ?? null, counted: Boolean(start && r.filled_at > start.at),
        checks: [...checksOf(records, r).map(c => c.text), ...(r.odometer_km === null ? ['Odometer missing.'] : []), ...[gauge?.check(billOf(r), unitOf(truck))].filter(c => c != null)]
      }))
    };
  });
  return {
    trucks: perTruck.map(p => p.truck),
    idle: perTruck.flatMap(p => p.idle), found: perTruck.flatMap(p => p.found), moving: perTruck.flatMap(p => p.moving),
    refills: perTruck.flatMap(p => p.refills).sort((a, b) => b.filled_at.localeCompare(a.filled_at) || b.id - a.id),
    trips: perTruck.flatMap(p => p.trips).sort((a, b) => b.started_at.localeCompare(a.started_at) || b.id - a.id),
    drivers: (await db.query('SELECT id, name, truck_id FROM driver ORDER BY name, id')).rows
  };
}
