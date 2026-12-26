// The app's connection to a PostgreSQL server. It behaves like the small database on the Mac: one connection, and one change after another.
import pg from 'pg';
import type { Db, Queryable } from './db.ts';

/** Any number, as long as it is only this app's. While one copy of the app holds it, no other can use the same database. */
const LOCK = 4320;
const SECOND = 1000, WAIT_FOR_LOCK = 300;
/** The server also notices within two minutes when this end is gone, and then gives up the lock. */
const SESSION = '-c timezone=UTC -c tcp_keepalives_idle=60 -c tcp_keepalives_interval=10 -c tcp_keepalives_count=5';
const LOCAL = ['localhost', '127.0.0.1', '[::1]'];
const { TIMESTAMPTZ, DATE, INT8 } = pg.types.builtins;
// The same values as the other database gives: times and dates as text, counts as numbers.
const parsers: Record<number, (value: string) => unknown> = { [TIMESTAMPTZ]: value => new Date(value).toISOString(), [DATE]: value => value, [INT8]: Number };
const types = { getTypeParser: (id: number, format?: 'text' | 'binary') => parsers[id] ?? pg.types.getTypeParser(id, format as 'text') } as pg.CustomTypesConfig;

const isDead = (e: unknown) => (e as { severity?: string }).severity === 'FATAL' || (e as Error).message === 'Query read timeout';
/** Ends a connection without waiting for the server to agree. */
const cut = (client: pg.Client) => (client as unknown as { connection: { stream: { destroy: () => void } } }).connection.stream.destroy();

/** `ca` is the certificate the server must show. `refuseIfOpen` refuses instead of waiting while a copy of the app has the database. A question without an answer `answerWithin` milliseconds means the connection is dead. */
export async function connect(url: string, { ca, refuseIfOpen = false, answerWithin = 60_000 }: { ca?: string; refuseIfOpen?: boolean; answerWithin?: number } = {}): Promise<Db> {
  const address = new URL(url), local = LOCAL.includes(address.hostname);
  address.search = ''; // its sslmode would weaken the check below
  let client: pg.Client | null = null, turn: Promise<unknown> = Promise.resolve();

  async function open() {
    const made = new pg.Client({ connectionString: address.href, ssl: local ? false : { rejectUnauthorized: true, ...(ca && { ca }) }, types, keepAlive: true, connectionTimeoutMillis: 20_000, query_timeout: answerWithin, options: SESSION });
    // Without this, a lost connection would stop the whole app. The next question opens a new one.
    made.on('error', e => { console.error('The database connection was lost:', e.message); if (client === made) client = null; });
    try {
      await made.connect();
      // A new version of the app waits here until the old one has stopped.
      for (let tries = 0; !(await made.query('SELECT pg_try_advisory_lock($1) AS free', [LOCK])).rows[0].free; tries++) {
        if (refuseIfOpen) throw new Error('Fast Fleet is running on this database. Stop it first.');
        if (tries === WAIT_FOR_LOCK) throw new Error('Another copy of Fast Fleet still has the database.');
        if (tries % 30 === 0) console.log('Waiting for the other copy of Fast Fleet to stop.');
        await new Promise(resolve => setTimeout(resolve, SECOND));
      }
    } catch (e) { await made.end().catch(() => {}); throw e; }
    return client = made;
  }
  const inTurn = <T>(run: () => Promise<T>) => {
    const done = turn.then(run);
    turn = done.catch(() => {});
    return done;
  };
  const connected = <T>(run: (on: pg.Client) => Promise<T>) => inTurn(async () => {
    try { return await run(client ?? await open()); }
    catch (e) {
      // The next question must not use a connection that is ending. The server says so first, or it is noticed just after the question fails.
      if (isDead(e)) { const dead = client; client = null; dead && cut(dead); }
      await new Promise(setImmediate);
      throw e;
    }
  });
  /** The questions of one change also wait for each other. */
  function on(client: pg.Client): Queryable {
    let last: Promise<unknown> = Promise.resolve();
    const next = <T>(run: () => Promise<T>) => { const done = last.then(run); last = done.catch(() => {}); return done; };
    return { query: <T>(sql: string, values?: unknown[]) => next(async () => ({ rows: (await client.query(sql, values)).rows as T[] })), exec: sql => next(() => client.query(sql)) };
  }

  await connected(async () => {});
  return {
    query: <T>(sql: string, values?: unknown[]) => connected(c => on(c).query<T>(sql, values)),
    exec: sql => connected(c => on(c).exec(sql)),
    transaction: run => connected(async c => {
      await c.query('BEGIN');
      try {
        const result = await run(on(c));
        await c.query('COMMIT');
        return result;
      } catch (e) { if (!isDead(e)) await c.query('ROLLBACK').catch(() => {}); throw e; }
    }),
    close: () => inTurn(async () => { const last = client; client = null; await last?.end(); })
  };
}
