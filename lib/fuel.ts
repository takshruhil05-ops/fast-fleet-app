// Refills and starting fuel, and the fuel each trip used: checks what was typed, saves it, then works the trips out again.
import { Ask, Bad } from './bad.ts';
import type { Db, Queryable } from './db.ts';
import { loadTripList, readPaidBy, readPayer, type PaidBy, type Trip } from './expenses.ts';
import { ledger, odometerCheck, refillChecks, type FuelState, type Odometer, type Start } from './fuel-rules.ts';
import type { Person } from './people.ts';
import { needMoney, readId, readMoney, readOdometer, readQuantity, readReason, readTime, rupees, text, thisMinute, type Input } from './read.ts';
import { history, latestChanges, refuseOldForm, transact, type Save } from './records.ts';

const NO_TRUCK = 'That truck was not found.', SAME_WITHIN = 24 * 3_600_000;
type StartRow = Start & { id: number; truck_id: number };
type Refill = {
  id: number; truck_id: number; filled_at: string; quantity_milli: number; pump_amount: number; paid_amount: number; full: boolean;
  odometer_km: number | null; paid_by: PaidBy; driver_id: number | null;
};
type Truck = { id: number; name: string; fuel: 'CNG' | 'Diesel'; full_tank_milli: number | null };
type FuelTrip = Trip & { odometer_km: number | null; fuel_milli: number | null; fuel_cost: number | null; fuel_km: number | null; fuel_state: FuelState | null };

const unitOf = (truck: Truck) => truck.fuel === 'Diesel' ? 'litre' : 'kg';
const amountOf = (milli: number, truck: Truck) => `${milli / 1000} ${truck.fuel === 'Diesel' ? 'litres' : 'kg'}`;
const sayDay = (at: string) => new Date(at).toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', year: 'numeric' });

/** Everything that decides one truck's fuel. A refill with quantity 0 was taken out, so it is left out here. */
async function loadTruck(q: Queryable, id: number) {
  const truck = (await q.query<Truck>('SELECT id, name, fuel, full_tank_milli FROM truck WHERE id = $1', [id])).rows[0];
  if (!truck) throw new Bad(NO_TRUCK);
  const start = (await q.query<StartRow>('SELECT * FROM fuel_start WHERE truck_id = $1', [id])).rows[0];
  const refills = (await q.query<Refill>('SELECT * FROM refill WHERE truck_id = $1 AND quantity_milli > 0 ORDER BY filled_at, id', [id])).rows;
  const trips = (await q.query<FuelTrip>(
    `SELECT id, truck_id, driver_id, from_place, to_place, started_at, ended_at, odometer_km, fuel_milli, fuel_cost, fuel_km, fuel_state
     FROM trip WHERE truck_id = $1 ORDER BY started_at, id`, [id])).rows;
  return { truck, start, refills, trips };
}
type Records = Awaited<ReturnType<typeof loadTruck>>;

const ledgerOf = ({ start, refills, trips }: Records) => start && ledger(start, refills.map(r => ({ ...r, at: r.filled_at, amount: r.paid_amount })), trips);

/** Works out the fuel of every trip of a truck again and saves what changed, so the trip's history keeps the old figure and names the cause. */
export async function updateFuel(tx: Queryable, save: Save, truckId: number, cause: string) {
  const records = await loadTruck(tx, truckId), result = ledgerOf(records);
  for (const trip of records.trips) {
    const used = result?.trips.get(trip.id), known = used && (used.state === 'real' || used.state === 'estimated');
    const values = {
      fuel_milli: known ? Math.round(used.quantity) : null, fuel_cost: known ? Math.round(used.cost) : null,
      fuel_km: known ? used.km : null, fuel_state: used?.state ?? null
    };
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
    lastPrice: last ? last.pump_amount / last.quantity_milli * 1000 : start && start.at <= refill.filled_at ? start.price : null
  });
}

export const saveRefill = (db: Db, person: Person, input: Input, id?: number) => transact(db, person, async (tx, save) => {
  const old = id === undefined ? undefined : (await tx.query<Refill>('SELECT * FROM refill WHERE id = $1 FOR UPDATE', [id])).rows[0];
  if (id !== undefined && !old) throw new Bad('That refill was not found.');
  if (old) refuseOldForm(input.version, (await latestChanges(tx, ['refill']))('refill', old.id));
  const truckId = readId(input.truckId, NO_TRUCK);
  if (!truckId) throw new Bad('Choose the truck.');
  const records = await loadTruck(tx, truckId), { truck } = records, reason = readReason(input);
  const quantity_milli = readQuantity(input.quantity, 'the quantity');
  // Lowering a saved refill to zero is how a wrong one is taken out until records can be deleted.
  if (old && quantity_milli === 0) {
    await save({ record: 'refill', id, reason, values: { quantity_milli, pump_amount: 0, paid_amount: 0 } });
    await updateFuel(tx, save, old.truck_id, `the refill on ${sayDay(old.filled_at)} was taken out`);
    return { id: old.id };
  }
  if (!quantity_milli) throw new Bad(old ? 'Enter the quantity. Use 0 to take this refill out.' : 'Enter the quantity, more than 0.');
  const pump_amount = needMoney(input.pump, 'the amount on the pump'), filled_at = readTime(input.filledAt, 'of the refill') ?? old?.filled_at ?? thisMinute();
  const paid_by = input.paidBy === undefined ? old?.paid_by ?? 'business' : readPaidBy(input), odometer_km = readOdometer(input);
  const during = (await loadTripList(tx)).find(t => t.truck_id === truckId && t.started_at <= filled_at && (!t.ended_at || filled_at <= t.ended_at));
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
  const { truck, start } = await loadTruck(tx, truckId);
  if (start) refuseOldForm(input.version, (await latestChanges(tx, ['fuel_start']))('fuel_start', start.id));
  const at = readTime(input.at, 'the fuel records begin'), odometer_km = readOdometer(input), full = Boolean(input.full);
  if (!at) throw new Bad('Enter the date and time the fuel records begin.');
  if (odometer_km === null) throw new Bad('Enter the odometer at that time.');
  const quantity_milli = readQuantity(input.quantity, 'the fuel in the tank') ?? (full ? truck.full_tank_milli : null);
  if (quantity_milli === null) throw new Bad(`Enter the fuel in the tank${full ? '. This truck\'s full tank is not set in Settings.' : ', or tick that it was full.'}`);
  const price = needMoney(input.price, `the price of one ${unitOf(truck)}`), mileage = readQuantity(input.mileage, 'the rough mileage');
  if (!mileage) throw new Bad(`Enter the rough mileage in km per ${unitOf(truck)}, such as 8.`);
  const saved = await save({ record: 'fuel_start', id: start?.id, reason: readReason(input),
    values: { truck_id: truckId, at, odometer_km, quantity_milli, full, price, rough_m_per_unit: mileage } });
  await updateFuel(tx, save, truckId, `the starting fuel was ${start ? 'changed' : 'entered'}`);
  return saved;
});

export async function startHistory(db: Db, truckId: number) {
  const start = (await db.query<{ id: number }>('SELECT id FROM fuel_start WHERE truck_id = $1', [truckId])).rows[0];
  return start ? history(db, 'fuel_start', start.id) : [];
}

/** The balance in whole grams and paise. Each trip is rounded as it is on its own page, so the lines add up exactly. */
function balanceOf(start: StartRow, result: ReturnType<typeof ledger>) {
  const trips = { quantity: 0, value: 0 }, outside = { quantity: Math.round(result.outside.quantity), value: Math.round(result.outside.cost) };
  for (const trip of result.trips.values()) { trips.quantity += Math.round(trip.quantity); trips.value += Math.round(trip.cost); }
  const begun = { quantity: start.quantity_milli, value: Math.round(start.quantity_milli * start.price / 1000) }, { bought } = result;
  const left = (key: 'quantity' | 'value') => begun[key] + bought[key] - trips[key] - outside[key];
  return { start: begun, bought, trips, outside, left: { quantity: left('quantity'), value: left('value') } };
}

export async function fuelPage(db: Db) {
  const ids = (await db.query<{ id: number }>('SELECT id FROM truck ORDER BY id')).rows, latest = await latestChanges(db, ['refill', 'fuel_start']);
  const all = await Promise.all(ids.map(({ id }) => loadTruck(db, id)));
  const perTruck = all.map(records => {
    const { truck, start, refills, trips } = records, result = ledgerOf(records);
    return {
      truck: {
        ...truck, start: start ? { ...start, version: latest('fuel_start', start.id) } : null,
        ...(start && result && { price: Math.round(result.tank.price), average: result.average, learned: result.learned, short: result.lowest < 0, balance: balanceOf(start, result) })
      },
      trips,
      refills: refills.map(r => ({
        ...r, version: latest('refill', r.id), mileage: result?.mileages.get(r.id) ?? null, counted: Boolean(start && r.filled_at > start.at),
        checks: [...checksOf(records, r).map(c => c.text), ...(r.odometer_km === null ? [`The odometer is missing${r.full ? ', so this full refill cannot correct any trip' : ''}.`] : [])]
      }))
    };
  });
  return {
    trucks: perTruck.map(p => p.truck),
    refills: perTruck.flatMap(p => p.refills).sort((a, b) => b.filled_at.localeCompare(a.filled_at) || b.id - a.id),
    trips: perTruck.flatMap(p => p.trips).sort((a, b) => b.started_at.localeCompare(a.started_at) || b.id - a.id),
    drivers: (await db.query('SELECT id, name, truck_id FROM driver ORDER BY name, id')).rows
  };
}
