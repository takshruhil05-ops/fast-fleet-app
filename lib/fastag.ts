// The FASTag statement: saves its tolls and top-ups, and keeps every toll with the right truck and trip.
import { Bad } from './bad.ts';
import type { Db, Queryable } from './db.ts';
import { loadTripList } from './expenses.ts';
import { COST_SIGN, readStatement, settle, updatePlace, type Check, type Place, type Span, type TollKind } from './fastag-rules.ts';
import type { Person } from './people.ts';
import { readId, readReason, text, type Input } from './read.ts';
import { latestChanges, refuseOldForm, transact, type Save, type Values } from './records.ts';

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
const SHOWN = `id, fastag_id, kind, unfamiliar, wording, at, plaza, amount, ${COST} AS cost, truck_id, trip_id, auto_trip_id, to_check, settled,
  (SELECT max(c.id) FROM change c WHERE c.record = 'toll' AND c.record_id = toll.id) AS version`;

/** Every truck's trips, and then its idle times. */
const loadSpans = async (q: Queryable): Promise<(Span & { truck_id: number })[]> => [...await loadTripList(q),
  ...(await q.query<{ truck_id: number; started_at: string; ended_at: string | null }>('SELECT truck_id, started_at, ended_at FROM idle_period')).rows.map(i => ({ ...i, id: null }))];
const tripsOf = async (q: Queryable, truckId: number | null) => (await loadSpans(q)).filter(t => t.truck_id === truckId);
const tollsWhere = async (q: Queryable, where: string, value: unknown) => (await q.query<Toll>(`SELECT * FROM toll WHERE ${where} ORDER BY at, id`, [value])).rows;

const columnsOf = (place: Place) => ({ trip_id: place.tripId, auto_trip_id: place.autoTripId, to_check: place.check, settled: place.settled });
/** The columns for a toll that is placed by its time alone. `trips` are the truck's. */
const placeByTime = (truckId: number | null, at: string, trips: Span[]) => (
  { truck_id: truckId, ...columnsOf(truckId === null ? { tripId: null, autoTripId: null, check: null, settled: null } : updatePlace(at, trips)) });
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
  const trips = await tripsOf(tx, truckId);
  for (const toll of await tollsWhere(tx, 'truck_id = $1', truckId)) {
    const place = columnsOf(updatePlace(toll.at, trips, { tripId: toll.trip_id, settled: toll.settled }));
    if ((Object.keys(place) as (keyof typeof place)[]).some(key => place[key] !== toll[key])) await save({ record: 'toll', id: toll.id, values: place, reason: `Matched again: ${cause}` });
  }
  await updateTotals(tx, save, truckId, cause);
}

/** Each toll that is a truck's own cost, because it was on no trip. One from before the truck's first trip is not counted, unless a person or idle time says it is the truck's. */
export const idleTolls = async (q: Queryable) => (await q.query<{ truck_id: number; at: string; cost: number }>(
  `SELECT truck_id, at, ${COST} AS cost FROM toll WHERE truck_id IS NOT NULL AND trip_id IS NULL AND ${COUNTS}
     AND (to_check IS NULL OR EXISTS (SELECT 1 FROM trip t WHERE t.truck_id = toll.truck_id AND t.started_at <= toll.at))`)).rows;

/** Tolls on each trip: how many, and how many still need a check. */
export const tollsByTrip = async (q: Queryable) => new Map((await q.query<{ trip_id: number; count: number; to_check: number }>(
  `SELECT trip_id, count(*)::int AS count, (count(*) FILTER (WHERE ${PLACE_OPEN}))::int AS to_check FROM toll WHERE trip_id IS NOT NULL AND ${COUNTS} GROUP BY trip_id`)).rows.map(r => [r.trip_id, r]));

export const uploadStatement = (db: Db, person: Person, input: Input) => transact(db, person, async (tx, save) => {
  if (typeof input.csv !== 'string' || !input.csv) throw new Bad('Choose the statement file.');
  const { rows, from, to } = readStatement(input.csv);
  const known = new Set((await tx.query<{ bank_id: string }>('SELECT bank_id FROM toll UNION ALL SELECT bank_id FROM top_up')).rows.map(r => r.bank_id));
  const trucks = new Map((await tx.query<{ id: number; registration: string }>('SELECT id, registration FROM truck')).rows.map(t => [t.registration, t.id]));
  const trips = Map.groupBy(await loadSpans(tx), t => t.truck_id);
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
  for (const { kind, bankId, vehicle, tag, at, plaza, wording, amount } of rows) {
    if (known.has(bankId)) { skipped++; continue; }
    known.add(bankId);
    if (kind === 'top_up') { await save({ record: 'top_up', values: { bank_id: bankId, at, amount } }); added.topUps++; continue; }
    const owner = tag && vehicle ? await tagOf(tag, vehicle) : null, truckId = owner?.truck_id ?? null;
    await save({ record: 'toll', values: { bank_id: bankId, fastag_id: owner?.id ?? null, kind, unfamiliar: kind === 'unclear', wording, at, plaza, amount, ...placeByTime(truckId, at, trips.get(truckId!) ?? []) } });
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
  const trips = await tripsOf(tx, values.truck_id), cause = `the tag of ${tag.vehicle} was given to another owner`;
  for (const toll of await tollsWhere(tx, 'fastag_id = $1', tag.id)) await save({ record: 'toll', id: toll.id, values: placeByTime(values.truck_id, toll.at, trips), reason: `Matched again: ${cause}` });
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
export const addTag = (db: Db, person: Person, input: Input) => transact(db, person, async (tx, save) => {
  const tag = text(input.tag).toUpperCase().replace(/[ -]/g, '');
  if (!/^(?=.*\d)[A-Z0-9]{8,40}$/.test(tag)) throw new Bad('Enter the whole Tag ID, as in the statement.');
  const same = (await tx.query<Tag>('SELECT * FROM fastag WHERE upper(tag) = $1 ORDER BY removed LIMIT 1', [tag])).rows[0];
  if (same) throw new Bad(same.removed ? 'This tag is under Deleted tags. Restore it there.' : 'This tag is already saved.');
  return save({ record: 'fastag', values: { tag, vehicle: '', ...readOwner(input), removed: false } });
});

/** Deletes a tag from the list, or restores it. Its tolls stay where they are, so no cost disappears. */
export const removeTag = (db: Db, person: Person, id: number, input: Input) => transact(db, person, async (tx, save) => {
  const tag = (await tx.query<Tag>('SELECT * FROM fastag WHERE id = $1 FOR UPDATE', [id])).rows[0], removed = input.removed === true;
  if (!tag) throw new Bad(NO_TAG);
  await refuseOld(tx, 'fastag', [id], input.version);
  if (removed && !tag.truck_id && !tag.outside && await hasTolls(tx, id)) throw new Bad('This tag has tolls. First choose whose it is.');
  return save({ record: 'fastag', id, values: { removed }, reason: readReason(input) });
});

export const saveTag = (db: Db, person: Person, id: number, input: Input) => transact(db, person, async (tx, save) => {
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
export const placeTolls = (db: Db, person: Person, input: Input) => transact(db, person, async (tx, save) => {
  const ids = Array.isArray(input.ids) ? input.ids.filter(id => Number.isInteger(id)) : [];
  const tolls = await tollsWhere(tx, `id = ANY($1::int[]) AND ${COUNTS}`, ids), truckId = tolls[0]?.truck_id;
  if (!truckId || tolls.length !== ids.length || tolls.some(t => t.truck_id !== truckId)) throw new Bad(NO_TOLL);
  if (input.place !== 'truck' && !readId(input.place, 'That trip was not found.')) throw new Bad('Choose the trip, or the truck\'s own cost.');
  const trip_id = input.place === 'truck' ? null : Number(input.place);
  const trips = await tripsOf(tx, truckId);
  await refuseOld(tx, 'toll', ids, input.version);
  if (trip_id && !trips.some(t => t.id === trip_id)) throw new Bad('That trip was not found on this truck.');
  for (const toll of tolls) await save({ record: 'toll', id: toll.id, values: columnsOf(settle(toll.at, trips, trip_id)), reason: readReason(input) });
  await updateTotals(tx, save, truckId, 'someone chose where a toll belongs');
  return { count: tolls.length };
});

/** A person says what a row with unfamiliar wording is. */
export const saveTollKind = (db: Db, person: Person, id: number, input: Input) => transact(db, person, async (tx, save) => {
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
    if (truckId !== before) Object.assign(values, placeByTime(truckId, toll.at, await tripsOf(tx, truckId)));
  }
  await save({ record: 'toll', id, values, reason: readReason(input) });
  for (const truck of new Set([before, truckId])) if (truck) await updateTotals(tx, save, truck, 'someone said what a row of the statement is');
  return { id };
});

/** The tolls of a trip, a truck or a tag. */
export const listTolls = async (db: Db, owner: 'trip' | 'truck' | 'tag', id: number) => (await db.query(`SELECT ${SHOWN} FROM toll WHERE ${COUNTS} AND ${
  { trip: 'trip_id = $1', truck: 'truck_id = $1', tag: 'fastag_id = $1' }[owner]} ORDER BY at DESC, id DESC`, [id])).rows;

export const fastagPage = async (db: Db) => {
  const rows = async (sql: string) => (await db.query(sql)).rows;
  return {
    statement: (await rows('SELECT covers_from, covers_to FROM statement ORDER BY covers_to DESC, id DESC LIMIT 1'))[0] ?? null,
    toCheck: await rows(`SELECT ${SHOWN} FROM toll WHERE kind = 'unclear' OR (${PLACE_OPEN}) ORDER BY at, id`),
    notCosts: await rows(`SELECT ${SHOWN} FROM toll WHERE kind = 'ignored' ORDER BY at DESC, id DESC`),
    topUps: (await rows('SELECT count(*)::int AS count, coalesce(sum(amount), 0) AS total FROM top_up'))[0],
    totals: await rows(`SELECT truck_id, trip_id, count(*)::int AS count, sum(${COST}) AS total FROM toll WHERE ${COUNTS} AND truck_id IS NOT NULL GROUP BY truck_id, trip_id`),
    tags: await rows(`SELECT f.*, (SELECT max(c.id) FROM change c WHERE c.record = 'fastag' AND c.record_id = f.id) AS version, count(x.id)::int AS count, coalesce(sum(x.cost), 0) AS total FROM fastag f
      LEFT JOIN (SELECT id, fastag_id, ${COST} AS cost FROM toll WHERE ${COUNTS}) x ON x.fastag_id = f.id GROUP BY f.id ORDER BY f.vehicle, f.id`),
    trips: await loadTripList(db), trucks: await rows('SELECT id, name FROM truck ORDER BY id')
  };
};
