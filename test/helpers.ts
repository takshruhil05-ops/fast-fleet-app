// Starts the whole app on a free port with an empty temporary database.
import { once } from 'node:events';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { TestContext } from 'node:test';
import { createApp } from '../lib/app.ts';
import { openDb } from '../lib/db.ts';

export const OWNER = { username: 'owner', password: 'made-up pass' };

export async function startApp(t: TestContext, options: { allowSetup?: boolean } = {}) {
  const db = await openDb(), photos = await mkdtemp(join(tmpdir(), 'fast-fleet-photos-'));
  const server = createApp({ db, photos, allowSetup: true, ...options });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(async () => { server.closeAllConnections(); server.close(); await db.close(); await rm(photos, { recursive: true }); });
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
      ...(body !== undefined && { body: body instanceof Uint8Array ? new Uint8Array(body) : JSON.stringify(body) })
    });
    const set = res.headers.get('set-cookie');
    if (set) this.cookie = set.split(';')[0]!;
    const text = await res.text();
    const json = res.headers.get('content-type')?.startsWith('application/json') ? JSON.parse(text) : null;
    return { status: res.status, headers: res.headers, text, json };
  }
  get(path: string) { return this.send('GET', path); }
  post(path: string, body: unknown = {}) { return this.send('POST', path, body); }
  /** Sends a photo. `source` marks the file it was shrunk from. */
  photo(bytes: Buffer, source = 'a'.repeat(64)) { return this.send('POST', '/api/photos', bytes, { 'x-photo-source': source }); }
  put(path: string, body: unknown = {}) { return this.send('PUT', path, body); }
}

export async function loggedIn(t: TestContext) {
  const owner = (await startApp(t)).visitor();
  await owner.post('/api/setup', OWNER);
  return owner;
}

type Sent = ReturnType<Visitor['post']>;
export const ok = async (sent: Sent) => { const res = await sent; assert.equal(res.status, 200, res.text); return res.json; };
export const refused = async (sent: Sent, message: RegExp) => { const res = await sent; assert.equal(res.status, 400, res.text); assert.match(res.json.error, message); };
/** Checks that the app asks before saving, and returns the key that answers "save it anyway". */
export const asked = async (sent: Sent, message: RegExp) => { const res = await sent; assert.equal(res.status, 409, res.text); assert.match(res.json.question, message); return res.json.key as string; };

/** Bytes that begin like a photo. `text` makes one different from another. */
export const madeUpPhoto = (text: string) => Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.from(text)]);
