// The FASTag statement: saves its tolls and top-ups, and keeps every toll with the right truck and trip.
import { Bad } from './bad.ts';
import type { Db, Queryable } from './db.ts';
import { loadTripList } from './expenses.ts';
import { COST_SIGN, fastagBalance, isBefore, matchToll, readStatement, settle, tripsAround, updatePlace, type Check, type Place, type Span, type TollKind } from './fastag-rules.ts';
import { loadLimits } from './limits.ts';
import type { Person } from './people.ts';
import { readId, readReason, rupees, text, type Input } from './read.ts';
import { latestChanges, refuseOldForm, transact, type Save, type Values } from './records.ts';
import { reviewItem, type Item } from './review-items.ts';
import { START_AT, TRUCK_BEGINS, truckBegins } from './start-date.ts';

const NO_TRUCK = 'That truck was not found.', NO_TOLL = 'That toll was not found.', NO_TAG = 'That tag was not found.';
type Tag = { id: number; tag: string; vehicle: string; truck_id: number | null; outside: boolean; removed: boolean };
type Toll = {
  id: number; fastag_id: number | null; kind: TollKind; unfamiliar: boolean; wording: string; at: string; plaza: string | null; amount: number;
  truck_id: number | null; trip_id: number | null; auto_trip_id: number | null; to_check: Check | null; settled: string | null;
};

const COST = `amount * CASE kind ${Object.entries(COST_SIGN).map(([kind, sign]) => `WHEN '${kind}' THEN ${sign}`).join(' ')} END`;
const COUNTS = `kind IN (${Object.entries(COST_SIGN).filter(([, sign]) => sign).map(([kind]) => `'${kind}'`).join(', ')})`;
/** Nobody has settled yet where the toll belongs. */
const PLACE_OPEN = `${COUNTS} AND truck_id IS NOT NULL AND to_check IS NOT NULL`;
/** From before the truck's records begin. */
const BEFORE = `EXISTS (SELECT 1 FROM ${TRUCK_BEGINS} b WHERE b.truck_id = toll.truck_id AND toll.at < b.at)`;
/** Of a toll or top-up: already in the FASTag balance that the owner entered for the start. */
const IN_BALANCE = `(at < ${START_AT})`;
const SHOWN = `id, fastag_id, kind, unfamiliar, wording, at, plaza, amount, ${COST} AS cost, truck_id, trip_id, auto_trip_id, to_check, settled, ${BEFORE} AS before_start,
  (SELECT max(c.id) FROM change c WHERE c.record = 'toll' AND c.record_id = toll.id) AS version`;

/** Every truck's trips, then its idle times, and then the time before its records begin. */
const loadSpans = async (q: Queryable): Promise<(Span & { truck_id: number })[]> => [...await loadTripList(q),
  ...(await q.query<{ truck_id: number; started_at: string; ended_at: string | null }>('SELECT truck_id, started_at, ended_at FROM idle_period')).rows.map(i => ({ ...i, id: null })),
  ...(await q.query<{ truck_id: number; at: string }>(`SELECT truck_id, at FROM ${TRUCK_BEGINS} b`)).rows.map(b => ({ truck_id: b.truck_id, id: null, started_at: '', ended_at: b.at, before: true as const }))];
const tripsOf = async (q: Queryable, truckId: number | null) => (await loadSpans(q)).filter(t => t.truck_id === truckId);
const tollsWhere = async (q: Queryable, where: string, value: unknown) => (await q.query<Toll>(`SELECT * FROM toll WHERE ${where} ORDER BY at, id`, [value])).rows;

const columnsOf = (place: Place) => ({ trip_id: place.tripId, auto_trip_id: place.autoTripId, to_check: place.check, settled: place.settled });
/** The columns for a toll that is placed by its time alone. `trips` are the truck's. */
const placeByTime = (truckId: number | null, at: string, trips: Span[], minutes: number) => (
  { truck_id: truckId, ...columnsOf(truckId === null ? { tripId: null, autoTripId: null, check: null, settled: null } : updatePlace(at, trips, undefined, minutes)) });
/** Refuses a form that was opened before any of these records last changed. */
async function refuseOld(tx: Queryable, record: 'toll' | 'fastag', ids: number[], sent: unknown) {
  const latest = await latestChanges(tx, [record]);
  refuseOldForm(sent, Math.max(...ids.map(id => latest(record, id))));
}

/** Adds up the tolls of a truck's trips and saves what changed, so the trip's history keeps the old figure and names the cause. */
async function updateTotals(tx: Queryable, save: Save, truckId: number, cause: string) {
  const changed = (await tx.query<{ id: number; total: number }>(
    `SELECT * FROM (SELECT t.id, t.tolls, (SELECT coalesce(sum(${COST}), 0)::int FROM toll WHERE trip_id = t.id) AS total FROM trip t WHERE t.truck_id = $1) x
     WHERE tolls <> total ORDER BY id`, [truckId])).rows;
  for (const { id, total } of changed) await save({ record: 'trip', id, values: { tolls: total }, reason: `Tolls were added up again: ${cause}` });
}

/** Matches a truck's tolls again after its trips changed. `updatePlace` says when a person's answer is asked about again. */
export async function updateTolls(tx: Queryable, save: Save, truckId: number, cause: string) {
  const trips = await tripsOf(tx, truckId), { tollMinutes } = await loadLimits(tx);
  for (const toll of await tollsWhere(tx, 'truck_id = $1', truckId)) {
    const place = columnsOf(updatePlace(toll.at, trips, { tripId: toll.trip_id, settled: toll.settled }, tollMinutes));
    if ((Object.keys(place) as (keyof typeof place)[]).some(key => place[key] !== toll[key])) await save({ record: 'toll', id: toll.id, values: place, reason: `Matched again: ${cause}` });
  }
  await updateTotals(tx, save, truckId, cause);
}

/** Where a person put a toll. */
export type Answer = { id: number; settled: string };
/** Lets go of the tolls of a trip that is about to be deleted. Returns those a person had put there, so that restoring the trip can put them back. */
export async function releaseTolls(tx: Queryable, save: Save, tripId: number): Promise<Answer[]> {
  const tolls = await tollsWhere(tx, 'trip_id = $1 OR auto_trip_id = $1', tripId), reason = 'The trip was deleted';
  for (const t of tolls) await save({ record: 'toll', id: t.id, reason, values: t.trip_id === tripId ? { trip_id: null, auto_trip_id: null, to_check: null, settled: null } : { auto_trip_id: null } });
  return tolls.flatMap(t => t.trip_id === tripId && t.settled ? [{ id: t.id, settled: t.settled }] : []);
}
/** Puts tolls back on a restored trip, unless a person has placed them elsewhere since. */
export async function reclaimTolls(tx: Queryable, save: Save, tripId: number, answers: Answer[]) {
  for (const { id, settled } of answers) if ((await tx.query('SELECT 1 FROM toll x JOIN trip t ON t.truck_id = x.truck_id WHERE x.id = $1 AND t.id = $2 AND x.settled IS NULL', [id, tripId])).rows.length)
    await save({ record: 'toll', id, values: { trip_id: tripId, settled }, reason: 'The trip was restored' });
}

/** Each toll that is a truck's own cost, because it was on no trip. One from before the truck's records begin never is, and one from before its first trip is not counted, unless a person or idle time says it is the truck's. */
export const idleTolls = async (q: Queryable) => (await q.query<{ truck_id: number; at: string; cost: number }>(
  `SELECT truck_id, at, ${COST} AS cost FROM toll WHERE truck_id IS NOT NULL AND trip_id IS NULL AND ${COUNTS} AND NOT ${BEFORE}
     AND (to_check IS NULL OR EXISTS (SELECT 1 FROM trip t WHERE t.truck_id = toll.truck_id AND t.started_at <= toll.at))`)).rows;

/** Every top-up of the FASTag balance since the start, and every toll that lowered it, also those of vehicles outside the business. */
export const poolMoney = async (q: Queryable) => ({
  topUps: (await q.query<{ at: string; amount: number }>(`SELECT at, amount FROM top_up WHERE ${IN_BALANCE} IS NOT TRUE ORDER BY at, id`)).rows,
  tolls: (await q.query<{ at: string; cost: number; truck_id: number | null; outside: boolean; before: boolean }>(
    `SELECT at, ${COST} AS cost, toll.truck_id, coalesce(outside, false) AS outside, ${BEFORE} AS before FROM toll LEFT JOIN fastag f ON f.id = toll.fastag_id WHERE ${COUNTS} AND ${IN_BALANCE} IS NOT TRUE ORDER BY at, toll.id`)).rows
});

/** Tolls on each trip: how many, and how many still need a check. */
export const tollsByTrip = async (q: Queryable) => new Map((await q.query<{ trip_id: number; count: number; to_check: number }>(
  `SELECT trip_id, count(*)::int AS count, (count(*) FILTER (WHERE ${PLACE_OPEN}))::int AS to_check FROM toll WHERE trip_id IS NOT NULL AND ${COUNTS} GROUP BY trip_id`)).rows.map(r => [r.trip_id, r]));

export const uploadStatement = (db: Db, person: Person, input: Input) => transact(db, person, 'automatic', async (tx, save) => {
  if (typeof input.csv !== 'string' || !input.csv) throw new Bad('Choose the statement file.');
  const { rows, from, to } = readStatement(input.csv);
  const known = new Set((await tx.query<{ bank_id: string }>('SELECT bank_id FROM toll UNION ALL SELECT bank_id FROM top_up')).rows.map(r => r.bank_id));
  const trucks = new Map((await tx.query<{ id: number; registration: string }>('SELECT id, registration FROM truck')).rows.map(t => [t.registration, t.id]));
  const trips = Map.groupBy(await loadSpans(tx), t => t.truck_id), { tollMinutes } = await loadLimits(tx);
  const keyOf = (t: { tag: string; vehicle: string }) => `${t.tag.toUpperCase()} ${t.vehicle}`;
  const tags = new Map((await tx.query<Tag>('SELECT * FROM fastag')).rows.map(t => [keyOf(t), t]));
  /** The tag's record, which may have been typed in without a vehicle. A tag nobody has placed belongs to the truck with the same number, if there is one. A deleted tag that is charged again comes back. */
  async function tagOf(tag: string, vehicle: string) {
    const key = keyOf({ tag, vehicle }), typed = keyOf({ tag, vehicle: '' }), found = tags.get(key) ?? tags.get(typed), outside = found?.outside ?? false;
    const values = { tag, vehicle, truck_id: found?.truck_id ?? (outside ? null : trucks.get(vehicle) ?? null), outside, removed: false };
    const saved = { ...values, ...await save({ record: 'fastag', id: found?.id, values, reason: found && 'A FASTag statement has tolls on this tag' }) };
    if (found) tags.delete(typed);
    tags.set(key, saved);
    return saved;
  }

  const added = { tolls: 0, topUps: 0, unclear: 0 }, changed = new Set<number>();
  let skipped = 0;
  for (const { kind, bankId, vehicle, tag, at, processed, plaza, wording, amount } of rows) {
    if (known.has(bankId)) { skipped++; continue; }
    known.add(bankId);
    if (kind === 'top_up') { await save({ record: 'top_up', values: { bank_id: bankId, at, amount } }); added.topUps++; continue; }
    const owner = tag && vehicle ? await tagOf(tag, vehicle) : null, truckId = owner?.truck_id ?? null;
    await save({ record: 'toll', values: { bank_id: bankId, fastag_id: owner?.id ?? null, kind, unfamiliar: kind === 'unclear', wording, at, processed_at: processed, plaza, amount, ...placeByTime(truckId, at, trips.get(truckId!) ?? [], tollMinutes) } });
    added[kind === 'unclear' ? 'unclear' : 'tolls']++;
    if (truckId) changed.add(truckId);
  }
  for (const truckId of changed) await updateTotals(tx, save, truckId, 'a FASTag statement was uploaded');
  if (!(await tx.query('SELECT 1 FROM statement WHERE covers_from = $1 AND covers_to = $2', [from, to])).rows.length)
    await save({ record: 'statement', values: { covers_from: from, covers_to: to } });
  return { ...added, skipped };
});

/** Moves everything a tag was charged to another truck, or to none. */
async function giveTag(tx: Queryable, save: Save, tag: Tag, values: { truck_id: number | null; outside: boolean }, reason: string | null) {
  await save({ record: 'fastag', id: tag.id, values, reason });
  if (values.truck_id === tag.truck_id) return;
  const trips = await tripsOf(tx, values.truck_id), cause = `the tag of ${tag.vehicle} was given to another owner`, { tollMinutes } = await loadLimits(tx);
  for (const toll of await tollsWhere(tx, 'fastag_id = $1', tag.id)) await save({ record: 'toll', id: toll.id, values: placeByTime(values.truck_id, toll.at, trips, tollMinutes), reason: `Matched again: ${cause}` });
  for (const truckId of [tag.truck_id, values.truck_id]) if (truckId) await updateTotals(tx, save, truckId, cause);
}

const hasTolls = async (tx: Queryable, id: number) => (await tx.query('SELECT 1 FROM toll WHERE fastag_id = $1 LIMIT 1', [id])).rows.length > 0;
/** `belongs` is a truck, 'outside' for a vehicle that is not part of the business, or 'none' for a tag that is free to use. */
function readOwner(input: Input) {
  const outside = input.belongs === 'outside', truck_id = outside || input.belongs === 'none' ? null : readId(input.belongs, NO_TRUCK);
  if (!outside && !truck_id && input.belongs !== 'none') throw new Bad('Choose the truck, or outside the business.');
  return { truck_id, outside };
}

/** A tag typed in before any statement names it. Its vehicle stays blank until then. */
export const addTag = (db: Db, person: Person, input: Input) => transact(db, person, input, async (tx, save) => {
  const tag = text(input.tag).toUpperCase().replace(/[ -]/g, '');
  if (!/^(?=.*\d)[A-Z0-9]{8,40}$/.test(tag)) throw new Bad('Enter the whole Tag ID, as in the statement.');
  const same = (await tx.query<Tag>('SELECT * FROM fastag WHERE upper(tag) = $1 ORDER BY removed LIMIT 1', [tag])).rows[0];
  if (same) throw new Bad(same.removed ? 'This tag is under Deleted tags. Restore it there.' : 'This tag is already saved.');
  return save({ record: 'fastag', values: { tag, vehicle: '', ...readOwner(input), removed: false } });
});

/** Deletes a tag from the list, or restores it. Its tolls stay where they are, so no cost disappears. */
export const removeTag = (db: Db, person: Person, id: number, input: Input) => transact(db, person, input, async (tx, save) => {
  const tag = (await tx.query<Tag>('SELECT * FROM fastag WHERE id = $1 FOR UPDATE', [id])).rows[0], removed = input.removed === true;
  if (!tag) throw new Bad(NO_TAG);
  await refuseOld(tx, 'fastag', [id], input.version);
  if (removed && !tag.truck_id && !tag.outside && await hasTolls(tx, id)) throw new Bad('This tag has tolls. First choose whose it is.');
  return save({ record: 'fastag', id, values: { removed }, reason: readReason(input) });
});

export const saveTag = (db: Db, person: Person, id: number, input: Input) => transact(db, person, input, async (tx, save) => {
  const tag = (await tx.query<Tag>('SELECT * FROM fastag WHERE id = $1 FOR UPDATE', [id])).rows[0];
  if (!tag) throw new Bad(NO_TAG);
  await refuseOld(tx, 'fastag', [id], input.version);
  const owner = readOwner(input);
  if (!owner.truck_id && !owner.outside && await hasTolls(tx, id)) throw new Bad('This tag has tolls. Choose whose it is.');
  await giveTag(tx, save, tag, owner, readReason(input));
  return { id };
});

/** After a truck's number is typed or changed, the tags with that number become its own. Tags it already has stay, because a truck with a new number plate keeps its past tolls. */
export async function giveTagsByNumber(tx: Queryable, save: Save, truckId: number, registration: string) {
  const tags = (await tx.query<Tag>('SELECT * FROM fastag WHERE vehicle = $1 AND truck_id IS DISTINCT FROM $2 AND NOT outside ORDER BY id', [registration, truckId])).rows;
  for (const tag of tags) await giveTag(tx, save, tag, { truck_id: truckId, outside: false }, 'The truck has the same number');
}

/** A person says which trip tolls belong to, or that they are the truck's own cost. All are of one truck. */
export const placeTolls = (db: Db, person: Person, input: Input) => transact(db, person, input, async (tx, save) => {
  const ids = Array.isArray(input.ids) ? input.ids.filter(id => Number.isInteger(id)) : [];
  const tolls = await tollsWhere(tx, `id = ANY($1::int[]) AND ${COUNTS}`, ids), truckId = tolls[0]?.truck_id;
  if (!truckId || tolls.length !== ids.length || tolls.some(t => t.truck_id !== truckId)) throw new Bad(NO_TOLL);
  if (input.place !== 'truck' && !readId(input.place, 'That trip was not found.')) throw new Bad('Choose the trip, or the truck\'s own cost.');
  const trip_id = input.place === 'truck' ? null : Number(input.place);
  const trips = await tripsOf(tx, truckId);
  await refuseOld(tx, 'toll', ids, input.version);
  if (tolls.some(t => isBefore(t.at, trips))) throw new Bad(`This is from before ${(await truckBegins(tx, truckId))!.name}'s records begin.`);
  if (trip_id && !trips.some(t => t.id === trip_id)) throw new Bad('That trip was not found on this truck.');
  for (const toll of tolls) await save({ record: 'toll', id: toll.id, values: columnsOf(settle(toll.at, trips, trip_id)), reason: readReason(input) });
  await updateTotals(tx, save, truckId, 'someone chose where a toll belongs');
  return { count: tolls.length };
});

/** A person checked tolls and left them where they are. They are asked about again only if the trips change. */
export async function keepTolls(tx: Queryable, save: Save, ids: number[], reason: string | null) {
  const spans = await loadSpans(tx);
  for (const toll of await tollsWhere(tx, `id = ANY($1::int[]) AND ${PLACE_OPEN}`, ids))
    await save({ record: 'toll', id: toll.id, values: columnsOf(settle(toll.at, spans.filter(s => s.truck_id === toll.truck_id), toll.trip_id)), reason });
}

/** A person says what a row with unfamiliar wording is. */
export const saveTollKind = (db: Db, person: Person, id: number, input: Input) => transact(db, person, input, async (tx, save) => {
  const toll = (await tollsWhere(tx, 'id = $1', id))[0], kind = (['toll', 'refund', 'ignored'] as const).find(k => k === input.kind);
  if (!toll) throw new Bad(NO_TOLL);
  await refuseOld(tx, 'toll', [id], input.version);
  if (!toll.unfamiliar) throw new Bad('The statement already says what this is.');
  if (!kind) throw new Bad('Choose a toll, a refund, or not a cost.');
  const values: Values = { kind }, before = toll.truck_id;
  let truckId = before;
  if (toll.fastag_id === null) {
    truckId = kind === 'ignored' ? null : readId(input.truckId, NO_TRUCK);
    if (kind !== 'ignored' && !truckId) throw new Bad('Choose the truck. The statement does not name one.');
    if (truckId !== before) Object.assign(values, placeByTime(truckId, toll.at, await tripsOf(tx, truckId), (await loadLimits(tx)).tollMinutes));
  }
  await save({ record: 'toll', id, values, reason: readReason(input) });
  for (const truck of new Set([before, truckId])) if (truck) await updateTotals(tx, save, truck, 'someone said what a row of the statement is');
  return { id };
});

/** Open tolls, with those that are one question together: on no trip after the same trip, or moved between the same two trips. */
function together(tolls: Toll[], trips: Span[]) {
  const before = (t: Toll) => trips.findLast(s => s.started_at <= t.at)?.started_at;
  return [...Map.groupBy(tolls, t => [t.truck_id, t.to_check, ...(t.to_check === 'change' ? [t.id] : t.to_check === 'none' ? [before(t)] : [t.trip_id, t.auto_trip_id])].join(' ')).values()];
}
const CHECK = { change: 'close to a trip change', none: 'not on any trip', moved: 'trip dates changed' };

/** Tolls that may be with the wrong trip or in twice, tags nobody has placed, and rows of a statement that are not understood. */
export async function tollItems(q: Queryable) {
  const { tollMinutes, sameTollMinutes } = await loadLimits(q), spans = await loadSpans(q), items: Item[] = [];
  const tripsOfTruck = (id: number | null) => spans.filter(s => s.truck_id === id && s.id !== null).sort((a, b) => a.started_at.localeCompare(b.started_at));
  const only = (ids: (number | null)[]) => [...new Set(ids.filter(id => id !== null))];
  const open = (await q.query<Toll & { cost: number }>(`SELECT *, ${COST} AS cost FROM toll WHERE kind = 'unclear' OR (${PLACE_OPEN}) ORDER BY at, id`)).rows;
  for (const t of open.filter(t => t.kind === 'unclear')) {
    const trip_ids = only([matchToll(t.at, tripsOfTruck(t.truck_id)).tripId]);
    items.push(reviewItem({ kind: 'unclear', much: rupees(t.amount), key: [t.id], group: 2, stops: trip_ids.length > 0, trip_ids, truck_id: t.truck_id, from: t.at, text: `${t.wording}, ${rupees(t.amount)}: what is this?`, can_check: false, fix: ['Say what it is', `/expenses?toll=${t.id}#fastag`] }));
  }
  for (const [truckId, own] of Map.groupBy(open.filter(t => t.kind !== 'unclear'), t => t.truck_id)) {
    const trips = tripsOfTruck(truckId);
    for (const tolls of together(own, trips)) {
      const [first] = tolls as [Toll], ids = tolls.map(t => t.id), check = first.to_check!, total = tolls.reduce((sum, t) => sum + (t as Toll & { cost: number }).cost, 0);
      const trip_ids = only([first.trip_id, first.auto_trip_id, ...(check === 'change' ? tripsAround(first.at, trips, tollMinutes) : [])]);
      items.push(reviewItem({ kind: `toll-${check}`, much: rupees(total), key: [first.id], figures: [...ids, first.trip_id ?? '-', first.auto_trip_id ?? '-'], group: 2, stops: trip_ids.length > 0, trip_ids, toll_ids: ids, truck_id: truckId, from: first.at, to: tolls.at(-1)!.at,
        text: `${tolls.length === 1 ? `Toll of ${rupees(total)}` : `${tolls.length} tolls, ${rupees(total)}`}: ${CHECK[check]}.`, fix: ['Choose the trip', `/expenses?toll=${first.id}#fastag`] }));
    }
  }
  const twice = (await q.query<{ id: number; at: string; plaza: string; amount: number; truck_id: number | null; trip_id: number | null; same_at: string; same_trip: number | null }>(
    `SELECT * FROM (SELECT id, at, plaza, amount, truck_id, trip_id, lag(at) OVER same AS same_at, lag(trip_id) OVER same AS same_trip FROM toll
       WHERE kind = 'toll' AND plaza IS NOT NULL AND truck_id IS NOT NULL WINDOW same AS (PARTITION BY fastag_id, plaza, amount ORDER BY at, id)) t
     WHERE at - same_at <= make_interval(mins => $1)`, [sameTollMinutes])).rows;
  for (const t of twice) items.push(reviewItem({ kind: 'same-toll', much: rupees(t.amount), key: [t.id], figures: [t.amount, t.same_at], group: 2, stops: true, trip_ids: only([t.trip_id, t.same_trip]), truck_id: t.truck_id, from: t.same_at, to: t.at,
    text: `Charged twice? ${rupees(t.amount)} at ${t.plaza}.`, fix: ['Open toll', `/expenses?toll=${t.id}#fastag`] }));
  const tags = (await q.query<{ id: number; vehicle: string; tag: string; count: number; at: string }>(
    `SELECT f.id, f.vehicle, f.tag, count(t.id)::int AS count, min(t.at) AS at FROM fastag f JOIN toll t ON t.fastag_id = f.id WHERE f.truck_id IS NULL AND NOT f.outside AND NOT f.removed AND ${COUNTS} GROUP BY f.id ORDER BY f.id`)).rows;
  for (const f of tags) items.push(reviewItem({ kind: 'tag', much: `${f.count} toll${f.count === 1 ? '' : 's'}`, key: [f.id], figures: [f.count], group: 2, truck_id: null, from: f.at, text: `${f.count} toll${f.count === 1 ? '' : 's'} from an unknown tag, ${f.vehicle || `ending ${f.tag.slice(-6)}`}.`, fix: ['Say whose it is', `/expenses?tag=${f.id}#fastag`] }));
  return items;
}

/** The tolls of a trip, a truck or a tag. */
export const listTolls = async (db: Db, owner: 'trip' | 'truck' | 'tag' | 'toll', id: number) => (await db.query(`SELECT ${SHOWN} FROM toll WHERE ${COUNTS} AND ${
  { trip: 'trip_id = $1', truck: 'truck_id = $1', tag: 'fastag_id = $1', toll: 'id = $1' }[owner]} ORDER BY at DESC, id DESC`, [id])).rows;

export const fastagPage = async (db: Db) => {
  const rows = async (sql: string) => (await db.query(sql)).rows;
  // The balance goes by when the bank took the money: a truck may have passed the day before the start.
  const held = (await db.query<{ opening: number | null; top_ups: number; tolls: number }>(`SELECT fastag_balance AS opening, (SELECT coalesce(sum(amount), 0)::int FROM top_up WHERE at >= ${START_AT}) AS top_ups,
    (SELECT coalesce(sum(${COST}), 0)::int FROM toll WHERE coalesce(processed_at, at) >= ${START_AT}) AS tolls FROM opening`)).rows[0];
  const toCheck = (await db.query<Toll>(`SELECT ${SHOWN} FROM toll WHERE kind = 'unclear' OR (${PLACE_OPEN}) ORDER BY at, id`)).rows, trips = (await loadTripList(db)).reverse();
  return {
    /** The tolls to settle, by id. Those in one group are one question. */
    questions: [...Map.groupBy(toCheck.filter(t => t.kind !== 'unclear'), t => t.truck_id)].flatMap(([id, own]) => together(own, trips.filter(t => t.truck_id === id))).map(tolls => tolls.map(t => t.id)),
    statement: (await rows('SELECT covers_from, covers_to FROM statement ORDER BY covers_to DESC, id DESC LIMIT 1'))[0] ?? null,
    toCheck,
    notCosts: await rows(`SELECT ${SHOWN} FROM toll WHERE kind = 'ignored' ORDER BY at DESC, id DESC`),
    topUps: (await rows('SELECT count(*)::int AS count, coalesce(sum(amount), 0) AS total FROM top_up'))[0],
    /** What is left in FASTag by the uploaded statements. Empty until the starting balance is entered. */
    balance: held ? fastagBalance(held.opening, held.top_ups, held.tolls) : null,
    totals: await rows(`SELECT truck_id, trip_id, before_start, count(*)::int AS count, sum(cost) AS total FROM (SELECT truck_id, trip_id, ${COST} AS cost, ${BEFORE} AS before_start FROM toll WHERE ${COUNTS} AND truck_id IS NOT NULL) x GROUP BY truck_id, trip_id, before_start`),
    tags: await rows(`SELECT f.*, (SELECT max(c.id) FROM change c WHERE c.record = 'fastag' AND c.record_id = f.id) AS version, count(x.id)::int AS count, coalesce(sum(x.cost), 0) AS total FROM fastag f
      LEFT JOIN (SELECT id, fastag_id, ${COST} AS cost FROM toll WHERE ${COUNTS}) x ON x.fastag_id = f.id GROUP BY f.id ORDER BY f.vehicle, f.id`),
    trips: trips.toReversed(), trucks: await rows('SELECT id, name FROM truck ORDER BY id')
  };
};
