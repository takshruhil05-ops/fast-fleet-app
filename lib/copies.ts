// A copy of every record as one file, and putting such a file into an empty database. It works between the Mac's database and the server's, in both directions.
import { promisify } from 'node:util';
import { createGzip, gunzip } from 'node:zlib';
import { Bad } from './bad.ts';
import { firstDayOf, lastDayOf } from './cost-rules.js';
import { bringUpTo, LAST_STEP, type Db, type Queryable } from './db.ts';
import { dayInIndia } from './expense-rules.js';
import { gatherHome } from './home.ts';
import { today } from './read.ts';

/** Without a truck nothing else can be entered, so there is nothing to lose. Such a copy must never replace a good one. */
export const hasRecords = async (q: Queryable) => await countOf(q, 'truck') > 0;
export const latestOf = (names: string[]) => names.filter(n => n.startsWith('daily/')).sort().at(-1);

/** One month's profit, as the app had it when the copy was made. A restored copy must give the same. */
export type Figure = { from: string; to: string; profit: number };
/** The first line of the file. Each line after it is a table's name and some of its rows. `last_ids` are the numbers given out so far. */
type Head = { app: 'Fast Fleet'; step: number; at: string; figure: Figure; rows: Record<string, number>; last_ids: Record<string, number | null> };
/** Logins that are open, the step reached, and the list of backups belong to one database, not to its records. */
const LEFT_OUT = ['session', 'step', 'backup_run'], AT_ONCE = 2000;
const quoted = (name: string) => `"${name}"`;

const tables = async (q: Queryable) => (await q.query<{ name: string }>(
  "SELECT c.relname::text AS name FROM pg_class c WHERE c.relkind = 'r' AND c.relnamespace = 'public'::regnamespace AND c.relname <> ALL($1) ORDER BY c.relname", [LEFT_OUT])).rows.map(r => r.name);
const numbered = async (q: Queryable) => (await q.query<{ name: string }>(
  "SELECT table_name::text AS name FROM information_schema.columns WHERE table_schema = 'public' AND column_name = 'id' AND is_identity = 'YES' AND table_name <> ALL($1)", [LEFT_OUT])).rows.map(r => r.name);
const countOf = async (q: Queryable, table: string) => (await q.query<{ n: number }>(`SELECT count(*)::int AS n FROM ${quoted(table)}`)).rows[0]!.n;

export const profitOf = async (db: Db, { from, to }: { from: string; to: string }) => (await gatherHome(db, { from, to })).page.profit;
/** The latest finished month in which a trip ended, or else the month so far. */
async function monthToCompare(db: Db) {
  const month = firstDayOf(today());
  const last = (await db.query<{ at: string | null }>('SELECT max(ended_at) AS at FROM trip WHERE ended_at < $1', [`${month}T00:00+05:30`])).rows[0]!.at;
  return last ? { from: firstDayOf(dayInIndia(last)), to: lastDayOf(dayInIndia(last)) } : { from: month, to: today() };
}

export async function makeCopy(db: Db): Promise<Buffer> {
  const month = await monthToCompare(db);
  // The figure is worked out beside the copy, so a record saved in between would make them differ. Then it is done again.
  for (let tries = 0; tries < 5; tries++) {
    const profit = await profitOf(db, month), parts: Buffer[] = [], rows: Head['rows'] = {}, last_ids: Head['last_ids'] = {}, lines = createGzip();
    lines.on('data', part => parts.push(part));
    const packed = new Promise<void>((resolve, reject) => { lines.on('end', resolve).on('error', reject); });
    await db.transaction(async tx => {
      for (const table of await tables(tx)) {
        rows[table] = 0;
        await tx.exec(`DECLARE copying CURSOR FOR SELECT to_jsonb(x)::text AS row FROM ${quoted(table)} x`);
        for (;;) {
          const some = (await tx.query<{ row: string }>(`FETCH ${AT_ONCE} FROM copying`)).rows;
          if (!some.length) break;
          rows[table] += some.length;
          if (!lines.write(`${table} [${some.map(r => r.row).join(',')}]\n`)) await new Promise(resolve => lines.once('drain', resolve));
        }
        await tx.exec('CLOSE copying');
      }
      for (const table of await numbered(tx)) last_ids[table] = (await tx.query<{ n: number | null }>(`SELECT pg_sequence_last_value(pg_get_serial_sequence($1, 'id')::regclass)::int AS n`, [quoted(table)])).rows[0]!.n;
    });
    lines.end();
    await packed;
    if (await profitOf(db, month) !== profit) continue;
    const head: Head = { app: 'Fast Fleet', step: LAST_STEP, at: new Date().toISOString(), figure: { ...month, profit }, rows, last_ids };
    return Buffer.concat([await gzipped(`${JSON.stringify(head)}\n`), ...parts]); // two packed parts in a row unpack as one
  }
  throw new Error('The records kept changing while they were copied.');
}
const gzipped = async (text: string) => { const parts: Buffer[] = [], zip = createGzip(); zip.end(text); for await (const part of zip) parts.push(part as Buffer); return Buffer.concat(parts); };

async function unpack(copy: Buffer) {
  const damaged = new Bad('This backup is damaged.');
  let bytes: Buffer, head: Head;
  try {
    bytes = await promisify(gunzip)(copy);
    head = JSON.parse(bytes.subarray(0, bytes.indexOf(10)).toString());
  } catch { throw damaged; }
  if (head.app !== 'Fast Fleet') throw damaged;
  if (head.step > LAST_STEP) throw new Bad('This backup is from a newer version of Fast Fleet.');
  if (!head.rows.truck) throw new Bad('This backup has no records.');
  return { bytes, head };
}

/** Tables in an order where each comes after those it points at. */
async function inOrder(q: Queryable) {
  const points = (await q.query<{ from: string; to: string }>(
    `SELECT a.relname::text AS from, b.relname::text AS to FROM pg_constraint k JOIN pg_class a ON a.oid = k.conrelid JOIN pg_class b ON b.oid = k.confrelid WHERE k.contype = 'f' AND a.oid <> b.oid`)).rows;
  const left = new Set(await tables(q)), order: string[] = [];
  while (left.size) {
    const free = [...left].filter(t => !points.some(p => p.from === t && left.has(p.to)));
    if (!free.length) throw new Error('Tables point at each other in a circle.');
    for (const table of free) { order.push(table); left.delete(table); }
  }
  return order;
}

/** Puts a copy into an empty database, all of it or nothing, and brings its tables up to date. Returns the month's profit that it should give. */
export async function restoreCopy(db: Db, copy: Buffer) {
  const { bytes, head } = await unpack(copy);
  const started = (await db.query<{ there: boolean }>("SELECT to_regclass('public.step') IS NOT NULL AS there")).rows[0]!.there;
  const step = started ? (await db.query<{ n: number }>('SELECT count(*)::int AS n FROM step')).rows[0]!.n : 0;
  if (step > head.step) throw new Bad('This database is newer than the backup. Use an empty one.');
  await bringUpTo(db, head.step);
  await db.transaction(async tx => {
    for (const table of await tables(tx)) if (await countOf(tx, table)) throw new Bad('This database already has records. Use an empty one.');
    await fill(tx, bytes, head);
    await setNumbers(tx, head);
  });
  await bringUpTo(db);
  return head.figure;
}

/** Puts the rows of a copy into empty tables. */
async function fill(tx: Queryable, bytes: Buffer, head: Head) {
  const order = await inOrder(tx), lines = new Map<string, [number, number][]>(), SPACE = 32, END = 10;
  for (let at = bytes.indexOf(END) + 1; at < bytes.length;) {
    const space = bytes.indexOf(SPACE, at), end = bytes.indexOf(END, at), table = bytes.subarray(at, space).toString();
    if (!order.includes(table)) throw new Bad('This backup is damaged.');
    lines.set(table, [...lines.get(table) ?? [], [space + 1, end]]);
    at = end + 1;
  }
  for (const table of order) {
    for (const [from, to] of lines.get(table) ?? [])
      await tx.query(`INSERT INTO ${quoted(table)} OVERRIDING SYSTEM VALUE SELECT * FROM jsonb_populate_recordset(NULL::${quoted(table)}, $1::jsonb)`, [bytes.subarray(from, to).toString()]);
    if (await countOf(tx, table) !== head.rows[table]) throw new Bad('This backup is damaged.');
  }
}
/** Goes on from the numbers given out when the copy was made. Do it last: a transaction that fails does not undo it. */
async function setNumbers(tx: Queryable, head: Head) {
  for (const table of await numbered(tx)) if (head.last_ids[table]) await tx.query(`SELECT setval(pg_get_serial_sequence($1, 'id')::regclass, $2::int)`, [quoted(table), head.last_ids[table]]);
}

/** What the owner is told about a copy before it is loaded. */
export async function aboutCopy(copy: Buffer) { const { head } = await unpack(copy); return { at: head.at, trucks: head.rows.truck!, trips: head.rows.trip ?? 0 }; }
/** Grows with every saved change, so that one saved in between is noticed. */
export const lastChange = async (q: Queryable) => (await q.query<{ n: number | null }>('SELECT max(id)::int AS n FROM change')).rows[0]!.n;

/** Replaces every record with those of a copy made by this version, all of it or nothing. The person doing it keeps their own name, password and open logins, so an old password never locks them out. */
export async function replaceRecords(db: Db, copy: Buffer, personId: number, changedUpTo: number | null) {
  const { bytes, head } = await unpack(copy);
  if (head.step !== LAST_STEP) throw new Error('Bring the copy up to date first.');
  await db.transaction(async tx => {
    await tx.exec(`LOCK TABLE change IN ACCESS EXCLUSIVE MODE`);
    if (await lastChange(tx) !== changedUpTo) throw new Bad('Something else was saved just now. Try again.');
    const { username, password } = (await tx.query<{ username: string; password: string }>('SELECT username, password FROM person WHERE id = $1', [personId])).rows[0]!;
    const open = (await tx.query<{ token_hash: string; expires_at: string }>('SELECT token_hash, expires_at FROM session WHERE person_id = $1', [personId])).rows;
    await tx.exec(`TRUNCATE ${[...await tables(tx), 'session'].map(quoted).join(', ')}`);
    await fill(tx, bytes, head);
    const owner = (await tx.query<{ id: number }>("SELECT id FROM person WHERE role = 'owner' ORDER BY username = $1 DESC, id LIMIT 1", [username])).rows[0];
    if (!owner) throw new Bad('This backup is damaged.');
    await tx.query('UPDATE person SET username = $2, password = $3 WHERE id = $1', [owner.id, username, password]);
    for (const s of open) await tx.query('INSERT INTO session (token_hash, person_id, expires_at) VALUES ($1, $2, $3)', [s.token_hash, owner.id, s.expires_at]);
    await setNumbers(tx, head);
  });
}
