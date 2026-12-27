// Trips and the freight money received for them: checks what was typed, then saves it.
import { Ask, Bad } from './bad.ts';
import type { Db, Queryable } from './db.ts';
import { beganBefore, daysSince, sum } from './expense-rules.js';
import { loadExpenses, loadTripList, noteTrips } from './expenses.ts';
import { tollsByTrip, updateTolls } from './fastag.ts';
import { coversTrip, type Statement } from './fastag-rules.ts';
import { afterIdle, cutIdle, dropIdle, loadIdle, parkedTrucks } from './idle.ts';
import { loadLimits } from './limits.ts';
import { askAboutOdometer, fuelSoFar, updateFuel } from './fuel.ts';
import type { FuelState } from './fuel-rules.ts';
import { loadOldMoney } from './old-money.ts';
import { askAboutPapers } from './papers.ts';
import type { Person } from './people.ts';
import { moneyOf, type MoneyRow } from './profit.ts';
import { needMoney, readDay, readId, readMoney, readOdometer, readReason, readTime, rupees, text, thisMinute, type Input } from './read.ts';
import { transact, type Save, type Values } from './records.ts';
import { sayWhen, type Item } from './review-items.ts';
import { recordItems, stopping } from './review.ts';
import { truckBegins } from './start-date.ts';
import { dueDate, isEstimated, MISSING, platformFee, SMALL_REST, SOURCES, stillMissing, tollsUntil } from './trip-money.js';

const USUAL_FREIGHT = [5000_00, 200000_00] as const;
const NO_TRIP = 'That trip was not found.', NO_TRUCK = 'That truck was not found.';
const NO_WRITE_OFF = { written_off: 0, write_off_reason: null };

type TripRow = MoneyRow & {
  id: number; truck_id: number; driver_id: number | null; from_place: string; to_place: string; stops: string | null; started_at: string; ended_at: string | null;
  odometer_km: number | null; due_terms: string | null; proof_sent: string | null; proof_approved: string | null;
  write_off_reason: string | null; fuel_milli: number | null; fuel_km: number | null; fuel_state: FuelState | null; fuel_by: 'tata' | 'mileage' | null; tata: boolean; closed_at: string | null;
};
type Receipt = { id: number; trip_id: number; amount: number; received_by: 'bank' | 'driver'; received_on: string };
type Line = { id: number; trip_id: number; kind: 'extra' | 'deduction'; amount: number; reason: string };

const route = (t: { from_place: string; to_place: string }) => `${t.from_place} to ${t.to_place}`;

/** Trips with their stage, receipts, lines and money worked out, newest first. Only one trip when `id` is given. `live` adds what Tata says a running trip has used so far.
 * Without `review`, what is open on Needs review is left out of `missing`. */
async function loadTrips(q: Queryable, { id = null, live = false, review = [] }: { id?: number | null; live?: boolean; review?: Item[] } = {}) {
  const trips = (await q.query<TripRow>('SELECT * FROM trip WHERE $1::int IS NULL OR id = $1 ORDER BY started_at DESC, id DESC', [id])).rows;
  if (live) for (const t of trips) if (t.tata && !t.ended_at) Object.assign(t, await fuelSoFar(q, t));
  const receipts = Map.groupBy((await q.query<Receipt>('SELECT * FROM freight_receipt WHERE $1::int IS NULL OR trip_id = $1 ORDER BY received_on, id', [id])).rows, r => r.trip_id);
  const lines = Map.groupBy((await q.query<Line>('SELECT * FROM trip_line WHERE $1::int IS NULL OR trip_id = $1 ORDER BY id', [id])).rows, l => l.trip_id);
  const expenses = Map.groupBy((await loadExpenses(q)).filter(e => e.trip_id !== null).reverse(), e => e.trip_id), tolls = await tollsByTrip(q);
  const statements = (await q.query<Statement>('SELECT covers_from, covers_to FROM statement')).rows, now = new Date().toISOString();
  const stops = stopping(review), { proofDays } = await loadLimits(q);
  return trips.map(t => {
    const paid = receipts.get(t.id) ?? [], more = lines.get(t.id) ?? [], cancelled = t.cancel_place !== null;
    const expensesOfTrip = (expenses.get(t.id) ?? []).filter(e => e.truck_id === t.truck_id), costs = sum(expensesOfTrip.filter(e => e.counts_in === 'trip'));
    const of = (kind: Line['kind']) => sum(more.filter(l => l.kind === kind));
    const { earned, due, fee, spent, profit } = moneyOf(t, { extras: of('extra'), deductions: of('deduction'), received: sum(paid), costs });
    const stage = cancelled ? 'cancelled' : t.closed_at ? 'closed' : t.ended_at ? 'delivered' : 'running';
    const toReview = stage === 'delivered' ? stops.get(t.id)?.map(s => s.text) ?? [] : [];
    const missing = t.ended_at === null ? [] : stillMissing({
      cancelled, endedAt: t.ended_at, now, covered: coversTrip(t.started_at, t.ended_at, statements), diary: expensesOfTrip.some(e => e.diary && e.amount),
      bhatta: t.bhatta, fuelState: t.fuel_state, due, toReview: toReview.length > 0
    });
    return {
      ...t, stage, lines: more, earned, due, fee, spent,
      receipts: paid, expenses: expensesOfTrip, costs, toll_count: tolls.get(t.id)?.count ?? 0, tolls_to_check: tolls.get(t.id)?.to_check ?? 0,
      // A running trip has costs so far, but no profit. After that, `missing` says what the profit does not hold yet.
      profit: stage === 'running' ? null : profit, estimated: isEstimated(t.fuel_state), missing, to_review: toReview, can_close: stage === 'delivered' && !missing.length,
      tolls_until: t.ended_at && tollsUntil(t.ended_at),
      proof_late: stage === 'delivered' && !t.proof_sent && daysSince(t.ended_at!) > proofDays,
      due_on: dueDate({ terms: t.due_terms, proofApproved: t.proof_approved })
    };
  });
}
async function oneTrip(q: Queryable, id: number) {
  const [trip] = await loadTrips(q, { id });
  if (!trip) throw new Bad(NO_TRIP);
  return trip;
}

/** `review` is what is open on Needs review about the records, where a page has it already. */
export const tripsPage = async (db: Db, review?: Item[]) => ({
  trips: await loadTrips(db, { live: true, review: review ?? await recordItems(db, { truckIds: await unloadedTrucks(db) }) }), trucks: await parkedTrucks(db), idle: await loadIdle(db),
  drivers: (await db.query('SELECT id, name, truck_id FROM driver ORDER BY name, id')).rows,
  /** Freight from before the records began. */
  old: (await loadOldMoney(db)).filter(m => m.kind === 'freight')
});

/** The trucks with a trip that is still to be closed. */
const unloadedTrucks = async (q: Queryable) => (await q.query<{ truck_id: number }>('SELECT DISTINCT truck_id FROM trip WHERE ended_at IS NOT NULL AND closed_at IS NULL AND cancel_place IS NULL ORDER BY truck_id')).rows.map(t => t.truck_id);

function readPlace(value: unknown, message: string) {
  const place = text(value);
  if (!place || place.length > 60) throw new Bad(message);
  return place;
}

/** The boxes shared by a new trip and an edited one. */
function readTrip(input: Input) {
  const truckId = readId(input.truckId, NO_TRUCK), source = SOURCES.find(s => s === input.source);
  if (!truckId) throw new Bad('Choose the truck.');
  const from_place = readPlace(input.from, 'Enter where the load comes from.');
  const to_place = readPlace(input.to, 'Enter where the load goes to.');
  if (!source) throw new Bad('Choose FR8, Raaho or Transporter.');
  const freight = needMoney(input.freight, 'the full freight'), taxed = Boolean(input.tax);
  return {
    truck_id: truckId, from_place, to_place, stops: text(input.stops).slice(0, 300) || null, source, freight,
    platform_fee: readMoney(input.fee, 'the platform fee') ?? platformFee(source, freight), fee_kept: Boolean(input.feeKept),
    gst: taxed ? readMoney(input.gst, 'the GST') ?? 0 : 0, tds: taxed ? readMoney(input.tds, 'the TDS') ?? 0 : 0,
    due_terms: readDay(input.dueTerms, 'the money is due', { future: true })
  };
}

export const isUnusual = (freight: number) => freight < USUAL_FREIGHT[0] || freight > USUAL_FREIGHT[1];
function askAboutFreight(input: Input, freight: number) {
  if (input.freightOk !== true && isUnusual(freight))
    throw new Ask(`Is ${rupees(freight)} right? It is far from usual.`, 'freightOk', ['No, change it', 'Yes, save it']);
}

/** After a trip changes, works out again which fuel, tolls and truck expenses belong to the truck's trips. */
export async function updateCosts(tx: Queryable, save: Save, truckId: number, cause: string) {
  await updateFuel(tx, save, truckId, cause);
  await updateTolls(tx, save, truckId, cause);
  await noteTrips(tx, save, truckId);
}

/** A truck has one running trip, its trips never overlap, and none is from before its records begin. `id` is the trip being changed, if any. */
export async function refuseOverlap(q: Queryable, truckId: number, start: string, end: string | null, id: number | null = null) {
  const begins = await truckBegins(q, truckId);
  if (begins?.entered && start < begins.at) throw new Bad(`${begins.name}'s records begin on ${sayWhen(begins.at)}. Leave out older trips.`);
  const others = (await q.query<TripRow & { truck: string }>(
    'SELECT t.*, k.name AS truck FROM trip t JOIN truck k ON k.id = t.truck_id WHERE t.truck_id = $1 AND t.id IS DISTINCT FROM $2 ORDER BY t.started_at', [truckId, id])).rows;
  const running = end === null && others.find(o => !o.ended_at);
  if (running) throw new Bad(`${running.truck} is still on ${route(running)}. Finish that trip first.`);
  const clash = others.find(o => (!end || o.started_at < end) && (!o.ended_at || start < o.ended_at));
  if (clash) throw new Bad(`These dates overlap with ${route(clash)} on ${clash.truck}, ${clash.ended_at ? sayWhen(clash.started_at, clash.ended_at) : `running since ${sayWhen(clash.started_at)}`}. Correct one of them first.`);
}

const onTata = async (q: Queryable, truckId: number) => (await q.query('SELECT 1 FROM truck WHERE id = $1 AND tata_from IS NOT NULL AND tata_until IS NULL', [truckId])).rows.length > 0;
/** Whether Tata was on for the whole of a trip that is entered after it ended. */
const wasOnTata = async (q: Queryable, truckId: number, from: string, to: string) => (await q.query('SELECT 1 FROM truck WHERE id = $1 AND tata_from <= $2 AND (tata_until IS NULL OR tata_until >= $3)', [truckId, from, to])).rows.length > 0;

/** Starts a trip, or adds one that was forgotten when `endedAt` says it was already unloaded. */
export const addTrip = (db: Db, person: Person, input: Input) => transact(db, person, input, async (tx, save) => {
  const values = readTrip(input), { truck_id } = values, ended_at = readTime(input.endedAt, 'of unloading');
  if (input.unloaded && !ended_at) throw new Bad('Enter the date and time of unloading.');
  const last = (await tx.query<{ ended_at: string | null }>('SELECT ended_at FROM trip WHERE truck_id = $1 ORDER BY started_at DESC, id DESC LIMIT 1', [truck_id])).rows[0];
  // A trip runs from the end of the previous unloading, so the empty run belongs to it. Idle time after that does not.
  // A truck's first trip runs from where its records begin, which is where the old trip unloaded.
  const begins = await truckBegins(tx, truck_id), first = !last && begins?.entered && !(ended_at && begins.at > ended_at) ? begins.at : null;
  const started_at = readTime(input.startedAt, 'the trip began') 
    ?? (ended_at ? beganBefore(await loadTripList(tx), await loadIdle(tx), truck_id, ended_at) ?? first : await afterIdle(tx, truck_id) ?? last?.ended_at ?? first ?? thisMinute());
  if (!started_at) throw new Bad('Enter the date and time the trip began.');
  if (ended_at && ended_at < started_at) throw new Bad('The trip cannot end before the trip began.');
  await refuseOverlap(tx, truck_id, started_at, ended_at);
  askAboutFreight(input, values.freight);
  if (!ended_at) await askAboutPapers(tx, input, truck_id, 'Start the trip?');
  const truck = (await tx.query<{ driver_id: number | null; bhatta: number | null }>('SELECT d.id AS driver_id, k.bhatta FROM truck k LEFT JOIN driver d ON d.truck_id = k.id WHERE k.id = $1', [truck_id])).rows[0];
  const driver_id = input.driverId === undefined ? truck?.driver_id ?? null : readId(input.driverId, 'That driver was not found.');
  const odometer_km = ended_at ? readOdometer(input) : null;
  if (ended_at) await askAboutOdometer(tx, input, truck_id, ended_at, odometer_km);
  const unloaded = ended_at && { ended_at, odometer_km, bhatta: input.bhatta === undefined ? truck?.bhatta ?? null : readBhatta(input) };
  const tata = ended_at ? await wasOnTata(tx, truck_id, started_at, ended_at) : await onTata(tx, truck_id);
  const saved = await save({ record: 'trip', values: { ...values, driver_id, started_at, ...unloaded, tata }, happened: started_at });
  await cutIdle(tx, save, truck_id, started_at, ended_at);
  await updateCosts(tx, save, truck_id, `${route(values)} was added`);
  return saved;
});

export const changeTrip = (db: Db, person: Person, id: number, input: Input) => transact(db, person, input, async (tx, save) => {
  const trip = await oneTrip(tx, id), values: Values = readTrip(input), truckId = values.truck_id as number;
  const started_at = readTime(input.startedAt, 'the trip began') ?? trip.started_at;
  if (input.driverId !== undefined) values.driver_id = readId(input.driverId, 'That driver was not found.');
  // A form opened before the trip was unloaded, cancelled or reopened lacks boxes, and saving it would wipe them.
  if ((trip.stage !== 'running') !== (input.endedAt !== undefined || Boolean(input.reopen)))
    throw new Bad('This trip has changed. Reload the page and try again.');
  if (truckId !== trip.truck_id) values.tata = await onTata(tx, truckId);
  let ended_at: string | null = null;
  if (trip.stage !== 'running' && input.reopen) {
    if (trip.stage === 'closed') throw new Bad('A closed trip cannot go back to running.');
    Object.assign(values, { bhatta: null, odometer_km: null, proof_sent: null, proof_approved: null, cancel_place: null, compensation: 0, cancel_fee: 0 });
    if (trip.stage === 'cancelled') Object.assign(values, NO_WRITE_OFF); // it was compensation that was written off
  } else if (trip.stage !== 'running') {
    ended_at = readTime(input.endedAt, 'the trip ended') ?? trip.ended_at!;
    if (ended_at < started_at) throw new Bad('The trip cannot end before the trip began.');
    Object.assign(values, { odometer_km: readOdometer(input) }, trip.stage === 'cancelled' ? readCancelled(input) : readProof(input));
    if (input.bhatta !== undefined) values.bhatta = readBhatta(input);
    if (trip.stage === 'closed' && values.bhatta === null) throw new Bad('Enter the driver bhatta. Use 0 if there was none.');
    if (trip.stage === 'closed' && trip.fuel_by !== 'tata' && trip.odometer_km !== null && values.odometer_km === null) throw new Bad('Enter the odometer. The fuel cost needs it.');
  }
  if (trip.written_off && input.writtenOff !== undefined && values.written_off === undefined) {
    const left = readMoney(input.writtenOff, 'the amount written off') ?? 0;
    if (left > trip.written_off) throw new Bad(`The write-off cannot be more than ${rupees(trip.written_off)}.`);
    Object.assign(values, { written_off: left, write_off_reason: left ? readWhy(input) : null });
  }
  await refuseOverlap(tx, truckId, started_at, ended_at, id);
  if (values.freight !== trip.freight) askAboutFreight(input, values.freight as number);
  if (!ended_at && truckId !== trip.truck_id) await askAboutPapers(tx, input, truckId, 'Use this truck?');
  if (ended_at && (values.odometer_km !== trip.odometer_km || ended_at !== trip.ended_at || truckId !== trip.truck_id))
    await askAboutOdometer(tx, input, truckId, ended_at, values.odometer_km as number | null, id);
  const saved = await save({ record: 'trip', id, values: { ...values, started_at, ended_at }, reason: readReason(input) });
  if (values.driver_id && trip.driver_id && values.driver_id !== trip.driver_id) await movePayments(tx, save, trip, values.driver_id as number);
  if (!ended_at) await cutIdle(tx, save, truckId, started_at);
  for (const truck of new Set([trip.truck_id, truckId])) await updateCosts(tx, save, truck, `${route(trip)} was changed`);
  return saved;
});

/** When the wrong driver was on a trip, what that driver paid for during it was the right driver's too. Payments by anyone else stay. */
async function movePayments(tx: Queryable, save: Save, trip: { id: number; truck_id: number; driver_id: number | null; started_at: string; ended_at: string | null }, driver_id: number) {
  const reason = 'The driver of the trip was changed';
  const payments = (await tx.query<{ id: number }>("SELECT p.id FROM payment p JOIN expense e ON e.id = p.expense_id WHERE e.trip_id = $1 AND e.counts_in = 'trip' AND p.driver_id = $2", [trip.id, trip.driver_id])).rows;
  const refills = (await tx.query<{ id: number }>('SELECT id FROM refill WHERE truck_id = $1 AND driver_id = $2 AND filled_at >= $3 AND ($4::timestamptz IS NULL OR filled_at <= $4)', [trip.truck_id, trip.driver_id, trip.started_at, trip.ended_at])).rows;
  for (const { id } of payments) await save({ record: 'payment', id, values: { driver_id }, reason });
  for (const { id } of refills) await save({ record: 'refill', id, values: { driver_id }, reason });
}

/** Only the delivery proof, without the rest of the trip. */
export const saveProof = (db: Db, person: Person, id: number, input: Input) => transact(db, person, input, async (tx, save) => {
  const { stage } = await oneTrip(tx, id);
  if (stage === 'running' || stage === 'cancelled') throw new Bad('This trip has not ended with an unloading.');
  return save({ record: 'trip', id, values: readProof(input), reason: readReason(input) });
});
const readBhatta = (input: Input) => readMoney(input.bhatta, 'the driver bhatta');
function readProof(input: Input) {
  const proof_sent = readDay(input.proofSent, 'the delivery proof was sent'), proof_approved = readDay(input.proofApproved, 'the delivery proof was approved');
  if (proof_sent && proof_approved && proof_approved < proof_sent) throw new Bad('The delivery proof cannot be approved before it was sent.');
  return { proof_sent, proof_approved };
}
const readCancelled = (input: Input) => ({
  cancel_place: readPlace(input.place, 'Enter where the truck was.'),
  compensation: readMoney(input.compensation, 'the compensation') ?? 0, cancel_fee: readMoney(input.cancelFee, 'the platform fee') ?? 0
});
function readWhy(input: Input) {
  const why = text(input.why).slice(0, 300);
  if (!why) throw new Bad('Enter the reason this money will never come.');
  return why;
}

export const unload = (db: Db, person: Person, input: Input) => transact(db, person, input, async (tx, save) => {
  const truckId = readId(input.truckId, NO_TRUCK);
  if (!truckId) throw new Bad('Choose the truck.');
  const trip = (await tx.query<TripRow & { usual_bhatta: number | null }>(
    'SELECT t.*, k.bhatta AS usual_bhatta FROM trip t JOIN truck k ON k.id = t.truck_id WHERE t.truck_id = $1 AND t.ended_at IS NULL', [truckId])).rows[0];
  if (!trip) throw new Bad('This truck has no running trip.');
  const ended_at = readTime(input.endedAt, 'of unloading') ?? thisMinute();
  if (ended_at < trip.started_at) throw new Bad('Unloading cannot be before the trip began.');
  const odometer_km = readOdometer(input);
  await askAboutOdometer(tx, input, truckId, ended_at, odometer_km, trip.id);
  const saved = await save({ record: 'trip', id: trip.id, values: { ended_at, odometer_km, bhatta: input.bhatta === undefined ? trip.usual_bhatta : readBhatta(input) }, happened: trip.started_at });
  await dropIdle(tx, save, truckId, trip.started_at, ended_at);
  await updateCosts(tx, save, truckId, `${route(trip)} was unloaded`);
  return saved;
});

export const cancelTrip = (db: Db, person: Person, id: number, input: Input) => transact(db, person, input, async (tx, save) => {
  const trip = await oneTrip(tx, id);
  if (trip.stage !== 'running') throw new Bad('Only a running trip can be cancelled.');
  const ended_at = readTime(input.endedAt, 'the trip was cancelled') ?? thisMinute();
  if (ended_at < trip.started_at) throw new Bad('A trip cannot be cancelled before the trip began.');
  const cancelled = readCancelled(input), odometer_km = readOdometer(input);
  await askAboutOdometer(tx, input, trip.truck_id, ended_at, odometer_km, id);
  const saved = await save({ record: 'trip', id, values: { ended_at, odometer_km, ...cancelled, ...NO_WRITE_OFF }, reason: readReason(input), happened: trip.started_at });
  await dropIdle(tx, save, trip.truck_id, trip.started_at, ended_at);
  await updateCosts(tx, save, trip.truck_id, `${route(trip)} was cancelled`);
  return saved;
});

/** Ends the work on a trip. It stays closed whatever is corrected later, and its saved profit then follows. */
export const closeTrip = (db: Db, person: Person, id: number) => transact(db, person, {}, async (tx, save) => {
  const trip = await oneTrip(tx, id);
  if (trip.stage === 'running') throw new Bad('This trip is not unloaded yet.');
  if (trip.stage === 'cancelled') throw new Bad('A cancelled trip is not closed.');
  if (trip.stage === 'closed') throw new Bad('This trip is already closed.');
  const [{ missing, to_review }] = await loadTrips(tx, { id, review: await recordItems(tx, { truckIds: [trip.truck_id] }) }) as [typeof trip];
  if (missing.length) throw new Bad(`Cannot close yet. ${missing.map(name => name === 'review' ? to_review.join(' ') : `${MISSING[name]}.`).join(' ')}`);
  return save({ record: 'trip', id, values: { closed_at: thisMinute(), profit: trip.profit } });
});

export const writeOff = (db: Db, person: Person, id: number, input: Input) => transact(db, person, input, async (tx, save) => {
  const trip = await oneTrip(tx, id);
  if (trip.due <= 0 || trip.due > SMALL_REST) throw new Bad(`Only ${rupees(SMALL_REST)} or less can be written off.`);
  return save({ record: 'trip', id, values: { written_off: trip.written_off + trip.due, write_off_reason: readWhy(input) } });
});

export const saveReceipt = (db: Db, person: Person, input: Input, id?: number) => transact(db, person, input, async (tx, save) => {
  const tripId = readId(input.tripId, NO_TRIP);
  if (!tripId) throw new Bad('Choose the trip.');
  const amount = needMoney(input.amount, 'the amount received');
  if (input.receivedBy !== 'bank' && input.receivedBy !== 'driver') throw new Bad('Choose the bank or the driver.');
  const received_on = readDay(input.receivedOn, 'the money came');
  if (!received_on) throw new Bad('Enter the date the money came.');

  const receipts = (await oneTrip(tx, tripId)).receipts, old = receipts.find(r => r.id === id);
  if (old?.amount !== amount && input.notSame !== true && receipts.some(r => r.id !== id && r.amount === amount && r.received_on === received_on))
    throw new Ask(`${rupees(amount)} on this date is already saved for this trip. Is this the same one?`, 'notSame', ['Yes, do not add', 'No, add it']);

  const saved = await save({ record: 'freight_receipt', id, values: { trip_id: tripId, amount, received_by: input.receivedBy, received_on }, reason: readReason(input) });
  // Asked after saving, on the real figures. Throwing here takes the save back.
  if (old?.amount !== amount) {
    const { due, written_off } = await oneTrip(tx, tripId);
    if (due < 0 && input.moreOk !== true) throw new Ask(`This is ${rupees(-due)} more than is due. Is it an extra payment?`, 'moreOk', ['No, change it', 'Yes, save it']);
    if (due > 0 && due <= SMALL_REST) {
      if (input.rest === 'never') await save({ record: 'trip', id: tripId, values: { written_off: written_off + due, write_off_reason: readWhy(input) } });
      else if (input.rest !== 'coming') throw new Bad(`${rupees(due)} is left. Choose whether it is still to come or will never come.`);
    }
  }
  return saved;
});

// On a saved line, `reason` says what the line is for, not why it is changed.
export const saveLine = (db: Db, person: Person, input: Input, id?: number) => transact(db, person, id === undefined ? input : { ...input, reason: undefined }, async (tx, save) => {
  const reason = text(input.reason).slice(0, 300);
  if (!reason) throw new Bad('Enter the reason.');
  if (id !== undefined) {
    return save({ record: 'trip_line', id, values: { amount: needMoney(input.amount, 'the amount'), reason }, reason: readReason({ closedReason: input.closedReason }) });
  }
  const tripId = readId(input.tripId, NO_TRIP), { kind } = input;
  if (!tripId) throw new Bad('Choose the trip.');
  if (kind !== 'extra' && kind !== 'deduction') throw new Bad('Choose an extra or a deduction.');
  await oneTrip(tx, tripId);
  return save({ record: 'trip_line', values: { trip_id: tripId, kind, amount: needMoney(input.amount, 'the amount'), reason } });
});
