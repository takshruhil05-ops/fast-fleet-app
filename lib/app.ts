import http, { type IncomingMessage } from 'node:http';
import { readFile } from 'node:fs/promises';
import { Ask, Bad } from './bad.ts';
import { readCategory } from './categories.ts';
import type { Db } from './db.ts';
import { expensesPage, saveDiaryPage } from './diary.ts';
import { saveExpense, savePayment } from './expenses.ts';
import { addPhoto, MAX_PHOTO, PhotoFiles } from './photos.ts';
import { history, save } from './records.ts';
import { readReason, type Input } from './read.ts';
import { askIfSameDriver, readDriver, readTruck, settings } from './settings.ts';
import { addTrip, cancelTrip, changeTrip, saveLine, saveReceipt, tripsPage, unload, writeOff } from './trips.ts';
import { can, People, SESSION_DAYS, type Permission, type Person } from './people.ts';

const PUBLIC = new URL('../public/', import.meta.url);
const COOKIE = 'fast_fleet';
type File = [name: string, type: string];
const LOGIN_FILES: Record<string, File> = {
  '/login': ['login.html', 'text/html'], '/login.js': ['login.js', 'text/javascript'], '/style.css': ['style.css', 'text/css'],
  '/icon.svg': ['icon.svg', 'image/svg+xml']
};
const PAGE: File = ['index.html', 'text/html'];
const PAGES: Record<string, File> = { '/': PAGE, '/trips': PAGE, '/fuel': PAGE, '/expenses': PAGE, '/settings': PAGE };
const FILES: Record<string, File> = {
  ...PAGES, '/app.js': ['app.js', 'text/javascript'], '/page.js': ['page.js', 'text/javascript'], '/settings.js': ['settings.js', 'text/javascript'],
  '/trip-money.js': ['../lib/trip-money.js', 'text/javascript'], '/trips.js': ['trips.js', 'text/javascript'],
  '/expense-rules.js': ['../lib/expense-rules.js', 'text/javascript'], '/expenses.js': ['expenses.js', 'text/javascript'], '/diary.js': ['diary.js', 'text/javascript'], '/photos.js': ['photos.js', 'text/javascript']
};

type Request = { person: Person; id: number; input: Input };
type Route = { method: string; path: RegExp; needs: Permission; run: (r: Request) => Promise<unknown> };

async function readBody(req: IncomingMessage, most: number, tooLarge: string) {
  const parts: Buffer[] = [];
  let size = 0;
  // What is too large is read to its end without being kept, because an answer sent halfway may never arrive.
  for await (const part of req) {
    if ((size += part.length) <= most) parts.push(part);
    else if (size > most * 20) break;
  }
  if (size > most) throw new Bad(tooLarge);
  return Buffer.concat(parts);
}
async function readInput(req: IncomingMessage): Promise<Input> {
  const body = await readBody(req, 100_000, 'That entry is too large.');
  let input: unknown;
  try { input = JSON.parse(body.toString() || '{}'); } catch { /* answered below */ }
  if (typeof input !== 'object' || input === null || Array.isArray(input)) throw new Bad('The entry could not be read.');
  return input as Input;
}
const readToken = (req: IncomingMessage) =>
  req.headers.cookie?.split(/;\s*/).find(c => c.startsWith(COOKIE + '='))?.slice(COOKIE.length + 1) ?? '';
const onThisComputer = (req: IncomingMessage) => /^(localhost|127\.0\.0\.1)(:\d+)?$/.test(req.headers.host ?? '');

/** `allowSetup` lets the first visitor create the owner login. Leave it off anywhere others can reach. */
export function createApp({ db, photos, allowSetup = false }: { db: Db; photos: string; allowSetup?: boolean }) {
  const people = new People(db), files = new PhotoFiles(photos);
  const routes: Route[] = [
    { method: 'GET', path: /^\/api\/settings$/, needs: 'settings', run: () => settings(db) },
    ...([['truck', readTruck], ['driver', readDriver]] as const).flatMap(([record, read]): Route[] => [
      { method: 'POST', path: new RegExp(`^/api/${record}s$`), needs: 'settings', run: async ({ person, input }) => {
        const values = read(input);
        if (record === 'driver' && input.notSame !== true) await askIfSameDriver(db, values.name);
        return save(db, { record, values, person });
      } },
      { method: 'PUT', path: new RegExp(`^/api/${record}s/(\\d{1,9})$`), needs: 'settings', run: ({ person, id, input }) => save(db, { record, id, values: read(input), reason: readReason(input), person }) },
      { method: 'GET', path: new RegExp(`^/api/${record}s/(\\d{1,9})/history$`), needs: 'settings', run: ({ id }) => history(db, record, id) }
    ]),
    { method: 'GET', path: /^\/api\/trips$/, needs: 'trips', run: () => tripsPage(db) },
    { method: 'POST', path: /^\/api\/trips$/, needs: 'trips', run: ({ person, input }) => addTrip(db, files, person, input) },
    { method: 'PUT', path: /^\/api\/trips\/(\d{1,9})$/, needs: 'trips', run: ({ person, id, input }) => changeTrip(db, files, person, id, input) },
    { method: 'POST', path: /^\/api\/trips\/(\d{1,9})\/cancel$/, needs: 'trips', run: ({ person, id, input }) => cancelTrip(db, person, id, input) },
    { method: 'POST', path: /^\/api\/trips\/(\d{1,9})\/write-off$/, needs: 'trips', run: ({ person, id, input }) => writeOff(db, person, id, input) },
    { method: 'POST', path: /^\/api\/unloading$/, needs: 'trips', run: ({ person, input }) => unload(db, files, person, input) },
    { method: 'POST', path: /^\/api\/receipts$/, needs: 'trips', run: ({ person, input }) => saveReceipt(db, files, person, input) },
    { method: 'PUT', path: /^\/api\/receipts\/(\d{1,9})$/, needs: 'trips', run: ({ person, id, input }) => saveReceipt(db, files, person, input, id) },
    { method: 'POST', path: /^\/api\/lines$/, needs: 'trips', run: ({ person, input }) => saveLine(db, person, input) },
    { method: 'PUT', path: /^\/api\/lines\/(\d{1,9})$/, needs: 'trips', run: ({ person, id, input }) => saveLine(db, person, input, id) },
    ...([['trips', 'trip'], ['receipts', 'freight_receipt'], ['lines', 'trip_line']] as const).map(([name, record]): Route => (
      { method: 'GET', path: new RegExp(`^/api/${name}/(\\d{1,9})/history$`), needs: 'trips', run: ({ id }) => history(db, record, id) })),
    { method: 'POST', path: /^\/api\/categories$/, needs: 'settings', run: ({ person, input }) => save(db, { record: 'category', values: readCategory(input, true), person }) },
    { method: 'PUT', path: /^\/api\/categories\/(\d{1,9})$/, needs: 'settings', run: ({ person, id, input }) => save(db, { record: 'category', id, values: readCategory(input, false), reason: readReason(input), person }) },
    { method: 'GET', path: /^\/api\/categories\/(\d{1,9})\/history$/, needs: 'settings', run: ({ id }) => history(db, 'category', id) },
    { method: 'GET', path: /^\/api\/expenses$/, needs: 'expenses', run: () => expensesPage(db) },
    ...([['expenses', 'expense', saveExpense], ['payments', 'payment', savePayment], ['diary', 'diary_page', saveDiaryPage]] as const).flatMap(([name, record, store]): Route[] => [
      { method: 'POST', path: new RegExp(`^/api/${name}$`), needs: 'expenses', run: ({ person, input }) => store(db, files, person, input) },
      { method: 'PUT', path: new RegExp(`^/api/${name}/(\\d{1,9})$`), needs: 'expenses', run: ({ person, id, input }) => store(db, files, person, input, id) },
      { method: 'GET', path: new RegExp(`^/api/${name}/(\\d{1,9})/history$`), needs: 'expenses', run: ({ id }) => history(db, record, id) }
    ])
  ];

  return http.createServer(async (req, res) => {
    const send = (status: number, body: string | Buffer, type: string, headers: Record<string, string> = {}) => {
      res.writeHead(status, {
        'Content-Type': type.startsWith('image/') ? type : `${type}; charset=utf-8`, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer',
        'Content-Security-Policy': "default-src 'self'; frame-ancestors 'none'; form-action 'self'; base-uri 'none'", ...headers
      });
      res.end(body);
    };
    const json = (status: number, data: unknown, headers?: Record<string, string>) => send(status, JSON.stringify(data), 'application/json', headers);
    const file = async ([name, type]: File) => send(200, await readFile(new URL(name, PUBLIC)), type);
    const cookie = (token: string, seconds: number) => ({ 'Set-Cookie': `${COOKIE}=${token}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${seconds}` });
    const loggedIn = (token: string) => json(200, { ok: true }, cookie(token, SESSION_DAYS * 86400));

    try {
      const path = new URL(req.url ?? '/', 'http://x').pathname, method = req.method ?? 'GET';
      // Other websites cannot send this header, so they cannot change records here.
      if (method !== 'GET' && req.headers['x-fast-fleet'] !== '1') return json(403, { error: 'Blocked.' });

      // Open to anyone: only what is needed to log in.
      if (method === 'GET' && Object.hasOwn(LOGIN_FILES, path)) return await file(LOGIN_FILES[path]!);
      const setup = async () => allowSetup && onThisComputer(req) && !await people.anyone();
      if (method === 'GET' && path === '/api/login') return json(200, { setup: await setup() });
      if (method === 'POST' && path === '/api/login') return loggedIn(await people.login(await readInput(req), req.socket.remoteAddress ?? ''));
      if (method === 'POST' && path === '/api/setup') {
        if (!await setup()) throw new Bad('A login cannot be created here.');
        return loggedIn(await people.createOwner(await readInput(req)));
      }

      // Everything below needs a login.
      const token = readToken(req), person = await people.fromToken(token);
      if (!person) {
        if (method === 'GET' && Object.hasOwn(PAGES, path)) return send(302, '', 'text/plain', { Location: '/login' });
        return json(401, { error: 'Log in first.' });
      }
      if (method === 'GET' && Object.hasOwn(FILES, path)) return await file(FILES[path]!);
      if (method === 'POST' && path === '/api/logout') { await people.signOut(token); return json(200, { ok: true }, cookie('', 0)); }
      const photo = path.match(/^\/api\/photos(?:\/([0-9a-f]{64}))?$/);
      if (photo) {
        if (!can(person, 'photos')) return json(403, { error: 'Your login does not allow this.' });
        if (method === 'GET' && photo[1]) return send(200, await files.read(photo[1]), 'image/jpeg');
        if (method === 'POST' && !photo[1]) return json(200, await addPhoto(db, files, await readBody(req, MAX_PHOTO, 'That photo is too large.'), req.headers['x-photo-source']));
      }
      for (const route of routes) {
        const hit = route.method === method && path.match(route.path);
        if (!hit) continue;
        if (!can(person, route.needs)) return json(403, { error: 'Your login does not allow this.' });
        return json(200, await route.run({ person, id: Number(hit[1]), input: method === 'GET' ? {} : await readInput(req) }));
      }
      json(404, { error: 'Not found.' });
    } catch (e) {
      if (res.headersSent) return void res.destroy();
      if (e instanceof Ask) return json(409, { question: e.message, key: e.key, answers: e.answers, otherKey: e.otherKey });
      if (e instanceof Bad) return json(400, { error: e.message });
      console.error(e);
      json(500, { error: 'Something went wrong. Nothing was saved.' });
    }
  });
}
