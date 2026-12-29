// Starts the whole app on a free port with an empty temporary database.
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import type { TestContext } from 'node:test';
import { createApp } from '../lib/app.ts';
import { Backups, type Store } from '../lib/backups.ts';
import { openDb, openPlace, type Db, type Place, type Queryable } from '../lib/db.ts';
import { Tata, type Options } from '../lib/tata.ts';

export const OWNER = { username: 'owner', password: 'made-up pass' };

/** A place for backups, in memory. `broken` makes it refuse to keep them. */
export function memoryStore() {
  const files = new Map<string, Buffer>(), box = { files, broken: false };
  const store: Store = {
    put: async (name, bytes) => { if (box.broken) throw new Error('made-up trouble'); files.set(name, bytes); },
    get: async name => files.get(name)!, list: async () => [...files.keys()], remove: async name => { files.delete(name); }
  };
  return { box, store };
}
export const addTruck = (db: Db) => db.exec("INSERT INTO truck (name, registration, fuel) VALUES ('Truck 9', 'HR00T0009', 'CNG')");

/** An empty database: in memory, or on the PostgreSQL server at TEST_DATABASE_URL, to test against what the hosted app uses. */
export async function emptyDb(): Promise<Place> {
  const server = process.env.TEST_DATABASE_URL;
  if (!server) return {};
  const admin = await openPlace({ url: server }), name = `test_${randomUUID().replaceAll('-', '')}`;
  await admin.exec(`CREATE DATABASE ${name}`);
  await admin.close();
  return { url: new URL(`/${name}`, server).href };
}

/** A test that sets the date also sets it for the change history. A database in memory follows the test by itself; a server has its own clock. */
async function followClock(db: Db) {
  if (!process.env.TEST_DATABASE_URL) return db;
  await db.exec(`CREATE FUNCTION test_now() RETURNS timestamptz LANGUAGE sql AS $$ SELECT current_setting('test.now')::timestamptz $$; ALTER TABLE change ALTER COLUMN at SET DEFAULT test_now()`);
  return { ...db, transaction: <T>(run: (tx: Queryable) => Promise<T>) => db.transaction(async tx => { await tx.query("SELECT set_config('test.now', $1, true)", [new Date().toISOString()]); return run(tx); }) };
}

export async function startApp(t: TestContext, { allowSetup = true, allowErase, hosted, testCopy, tata: more, store, db: ready }: { allowSetup?: boolean; allowErase?: boolean; hosted?: boolean; testCopy?: boolean; tata?: Omit<Options, 'db'>; store?: Store; db?: Db } = {}) {
  const place = ready ? {} : await emptyDb(), db = ready ?? await followClock(await openDb(place)), tata = new Tata({ db, testCopy, ...more });
  const server = createApp({ db, allowSetup, allowErase, hosted, testCopy, tata, backups: store && new Backups({ db, place, store }) });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(async () => { server.closeAllConnections(); server.close(); await tata.stop(); if (!ready) await db.close(); });
  const url = `http://localhost:${(server.address() as AddressInfo).port}`;
  return { url, db, tata, visitor: () => new Visitor(url) };
}

/** One browser's worth of web requests: it keeps its own login cookie. */
export class Visitor {
  url: string;
  cookie = '';
  constructor(url: string) { this.url = url; }

  async send(method: string, path: string, body?: unknown, headers: Record<string, string> = {}) {
    const res = await fetch(this.url + path, {
      method, redirect: 'manual',
      headers: { 'x-fast-fleet': '1', ...(this.cookie && { cookie: this.cookie }), ...headers },
      ...(body !== undefined && { body: body instanceof Buffer ? new Uint8Array(body) : JSON.stringify(body) })
    });
    const set = res.headers.get('set-cookie');
    if (set) this.cookie = set.split(';')[0]!;
    const text = await res.text();
    const json = res.headers.get('content-type')?.startsWith('application/json') ? JSON.parse(text) : null;
    return { status: res.status, headers: res.headers, text, json };
  }
  /** Downloads a file. */
  async file(path: string) {
    const res = await fetch(this.url + path, { headers: { cookie: this.cookie } });
    return { status: res.status, headers: res.headers, bytes: Buffer.from(await res.arrayBuffer()) };
  }
  get(path: string) { return this.send('GET', path); }
  post(path: string, body: unknown = {}) { return this.send('POST', path, body); }
  put(path: string, body: unknown = {}) { return this.send('PUT', path, body); }
  delete(path: string, body: unknown = {}) { return this.send('DELETE', path, body); }
}

export async function loggedIn(t: TestContext, options?: Parameters<typeof startApp>[1]) {
  const owner = (await startApp(t, options)).visitor();
  await owner.post('/api/setup', OWNER);
  return owner;
}

type Sent = ReturnType<Visitor['post']>;
export const ok = async (sent: Sent) => { const res = await sent; assert.equal(res.status, 200, res.text); return res.json; };
export const refused = async (sent: Sent, message: RegExp) => { const res = await sent; assert.equal(res.status, 400, res.text); assert.match(res.json.error, message); };
/** Checks that the app asks before saving, and returns the key that answers "save it anyway". */
export const asked = async (sent: Sent, message: RegExp) => { const res = await sent; assert.equal(res.status, 409, res.text); assert.match(res.json.question, message); return res.json.key as string; };
/** Checks that the app lists closed trips and wants a reason before it saves. Returns the list, as route, old profit and new profit. */
export const listed = async (sent: Sent): Promise<[string, number, number | null][]> => {
  const res = await sent;
  assert.equal(res.status, 409, res.text);
  assert.equal(res.json.key, 'closedOk', res.text);
  return res.json.trips.map((x: any) => [x.route, x.was, x.now]);
};
