// Starts the whole app on a free port with an empty temporary database.
import { once } from 'node:events';
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import type { TestContext } from 'node:test';
import { createApp } from '../lib/app.ts';
import { openDb } from '../lib/db.ts';
import { Tata, type Options } from '../lib/tata.ts';

export const OWNER = { username: 'owner', password: 'made-up pass' };

export async function startApp(t: TestContext, { allowSetup = true, allowErase, tata: more }: { allowSetup?: boolean; allowErase?: boolean; tata?: Omit<Options, 'db'> } = {}) {
  const db = await openDb(), tata = new Tata({ db, ...more });
  const server = createApp({ db, allowSetup, allowErase, tata });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(async () => { server.closeAllConnections(); server.close(); await tata.stop(); await db.close(); });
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
      ...(body !== undefined && { body: JSON.stringify(body) })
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
