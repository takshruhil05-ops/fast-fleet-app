// Starts the whole app on a free port with an empty temporary database.
import { once } from 'node:events';
import type { AddressInfo } from 'node:net';
import type { TestContext } from 'node:test';
import { createApp } from '../lib/app.ts';
import { openDb } from '../lib/db.ts';

export const OWNER = { username: 'owner', password: 'made-up pass' };

export async function startApp(t: TestContext, options: { allowSetup?: boolean } = {}) {
  const db = await openDb();
  const server = createApp({ db, allowSetup: true, ...options });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(async () => { server.closeAllConnections(); server.close(); await db.close(); });
  const url = `http://localhost:${(server.address() as AddressInfo).port}`;
  return { url, visitor: () => new Visitor(url) };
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
  get(path: string) { return this.send('GET', path); }
  post(path: string, body: unknown = {}) { return this.send('POST', path, body); }
  put(path: string, body: unknown = {}) { return this.send('PUT', path, body); }
}

export async function loggedIn(t: TestContext) {
  const owner = (await startApp(t)).visitor();
  await owner.post('/api/setup', OWNER);
  return owner;
}
