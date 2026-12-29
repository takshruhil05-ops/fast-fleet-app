import http, { type IncomingMessage } from 'node:http';
import { readFile } from 'node:fs/promises';
import { Ask, Bad } from './bad.ts';
import { AskClosed } from './closed-trips.ts';
import { binPage, deleteRecord, eraseRecord, restoreRecord } from './bin.ts';
import type { Backups } from './backups.ts';
import { cashPage } from './cash.ts';
import type { Db } from './db.ts';
import { changeSalary, driverBalances, saveDriverMoney } from './drivers.ts';
import { expensesPage, saveExpense, savePayment } from './expenses.ts';
import { addTag, fastagPage, listTolls, placeTolls, removeTag, saveTag, saveTollKind, uploadStatement } from './fastag.ts';
import { saveOldMoney, saveOldPayment, writeOffOld } from './old-money.ts';
import { openingHistory, openingPage, saveDriverOpening, saveMatched, saveOpening } from './opening.ts';
import { fuelPage, saveRefill, saveStart, startHistory } from './fuel.ts';
import { checkItem, homePage } from './home.ts';
import { saveIdle } from './idle.ts';
import { saveCost } from './costs.ts';
import { papersPage, renewPaper, savePaper } from './papers.ts';
import { history } from './records.ts';
import type { Input } from './read.ts';
import { reportFile } from './report.ts';
import { limitsHistory, saveDriver, saveLimits, saveTruck, settings } from './settings.ts';
import { addTrip, cancelTrip, changeTrip, closeTrip, saveLine, saveProof, saveReceipt, tripsPage, unload, writeOff } from './trips.ts';
import { Tata } from './tata.ts';
import { can, People, SESSION_DAYS, type Permission, type Person } from './people.ts';

const PUBLIC = new URL('../public/', import.meta.url);
const COOKIE = 'fast_fleet';
type File = [name: string, type: string];
const LOGIN_FILES: Record<string, File> = {
  '/login': ['login.html', 'text/html'], '/login.js': ['login.js', 'text/javascript'], '/style.css': ['style.css', 'text/css'],
  '/icon.svg': ['icon.svg', 'image/svg+xml'], '/chevron.svg': ['chevron.svg', 'image/svg+xml'], '/geist.woff2': ['geist.woff2', 'font/woff2'], '/geist-signs.woff2': ['geist-signs.woff2', 'font/woff2']
};
const PAGE: File = ['index.html', 'text/html'];
const PAGES: Record<string, File> = { '/': PAGE, '/trips': PAGE, '/expenses': PAGE, '/settings': PAGE };
const FILES: Record<string, File> = {
  ...PAGES, '/truck.svg': ['truck.svg', 'image/svg+xml'], '/app.js': ['app.js', 'text/javascript'], '/page.js': ['page.js', 'text/javascript'], '/settings.js': ['settings.js', 'text/javascript'],
  '/paper-rules.js': ['../lib/paper-rules.js', 'text/javascript'], '/papers.js': ['papers.js', 'text/javascript'],
  '/backup.js': ['backup.js', 'text/javascript'], '/opening.js': ['opening.js', 'text/javascript'], '/old-money.js': ['old-money.js', 'text/javascript'],
  '/limit-rules.js': ['../lib/limit-rules.js', 'text/javascript'], '/review.js': ['review.js', 'text/javascript'],
  '/trip-money.js': ['../lib/trip-money.js', 'text/javascript'], '/trips.js': ['trips.js', 'text/javascript'],
  '/expense-rules.js': ['../lib/expense-rules.js', 'text/javascript'], '/expenses.js': ['expenses.js', 'text/javascript'],
  '/cost-rules.js': ['../lib/cost-rules.js', 'text/javascript'], '/home.js': ['home.js', 'text/javascript'], '/costs.js': ['costs.js', 'text/javascript'],
  '/driver-rules.js': ['../lib/driver-rules.js', 'text/javascript'], '/drivers.js': ['drivers.js', 'text/javascript'], '/fuel.js': ['fuel.js', 'text/javascript'], '/fastag.js': ['fastag.js', 'text/javascript'],
  ...Object.fromEntries(['add', 'bills', 'forms', 'period', 'trucks'].map((name): [string, File] => [`/${name}.js`, [`${name}.js`, 'text/javascript']]))
};

type Request = { person: Person; id: number; input: Input };
const EXCEL = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
/** Something to save on the person's device rather than an answer for the page. */
class Download { name: string; type: string; bytes: Buffer; constructor(name: string, type: string, bytes: Buffer) { this.name = name; this.type = type; this.bytes = bytes; } }
type Route = { method: string; path: RegExp; needs: Permission; maxBytes?: number; /** The request is a file, not an entry: `input.file` is its bytes, and the rest comes from the address. */ file?: boolean; run: (r: Request) => Promise<unknown> };

async function readBytes(req: IncomingMessage, maxBytes = 100_000) {
  const parts: Buffer[] = [];
  let size = 0;
  for await (const part of req) { if ((size += part.length) > maxBytes) throw new Bad('That entry is too large.'); parts.push(part); }
  return Buffer.concat(parts);
}
async function readInput(req: IncomingMessage, maxBytes?: number): Promise<Input> {
  const bytes = await readBytes(req, maxBytes);
  let input: unknown;
  try { input = JSON.parse(bytes.toString() || '{}'); } catch { /* answered below */ }
  if (typeof input !== 'object' || input === null || Array.isArray(input)) throw new Bad('The entry could not be read.');
  return input as Input;
}
const readToken = (req: IncomingMessage) =>
  req.headers.cookie?.split(/;\s*/).find(c => c.startsWith(COOKIE + '='))?.slice(COOKIE.length + 1) ?? '';
const onThisComputer = (req: IncomingMessage) => /^(localhost|127\.0\.0\.1)(:\d+)?$/.test(req.headers.host ?? '');

/** `allowSetup` lets the first visitor create the owner login. Leave it off anywhere others can reach.
 * `hosted` is for a server behind DigitalOcean's own, which takes the encrypted connections and says who is asking.
 * `testCopy` marks every page, so that nobody takes it for the real records.
 * `allowErase` lets deleted records be erased for good. Leave it off until the accountant says how long records must be kept. */
export function createApp({ db, allowSetup = false, allowErase = false, hosted = false, testCopy = false, tata = new Tata({ db }), backups }: { db: Db; allowSetup?: boolean; allowErase?: boolean; hosted?: boolean; testCopy?: boolean; tata?: Tata; backups?: Backups }) {
  const needBackups = () => { if (!backups) throw new Bad('Backup is not set up.'); return backups; };
  const people = new People(db);
  const routes: Route[] = [
    { method: 'GET', path: /^\/api\/settings$/, needs: 'settings', run: () => settings(db) },
    { method: 'PUT', path: /^\/api\/limits$/, needs: 'settings', run: ({ person, input }) => saveLimits(db, person, input) },
    { method: 'GET', path: /^\/api\/opening$/, needs: 'settings', run: () => openingPage(db) },
    { method: 'PUT', path: /^\/api\/opening$/, needs: 'settings', run: ({ person, input }) => saveOpening(db, person, input) },
    { method: 'PUT', path: /^\/api\/opening\/matched$/, needs: 'settings', run: ({ person, input }) => saveMatched(db, person, input) },
    { method: 'GET', path: /^\/api\/opening\/history$/, needs: 'settings', run: () => openingHistory(db, 'opening') },
    { method: 'PUT', path: /^\/api\/drivers\/(\d{1,9})\/opening$/, needs: 'settings', run: ({ person, id, input }) => saveDriverOpening(db, person, id, input) },
    { method: 'GET', path: /^\/api\/drivers\/(\d{1,9})\/opening\/history$/, needs: 'settings', run: ({ id }) => openingHistory(db, 'driver_opening', id) },
    { method: 'GET', path: /^\/api\/papers$/, needs: 'settings', run: () => papersPage(db) },
    { method: 'POST', path: /^\/api\/papers\/(\d{1,9})\/renew$/, needs: 'settings', run: ({ person, id, input }) => renewPaper(db, person, id, input) },
    { method: 'GET', path: /^\/api\/limits\/history$/, needs: 'settings', run: () => limitsHistory(db) },
    ...([['truck', saveTruck], ['driver', saveDriver], ['paper', savePaper]] as const).flatMap(([record, store]): Route[] => [
      { method: 'POST', path: new RegExp(`^/api/${record}s$`), needs: 'settings', run: ({ person, input }) => store(db, person, input) },
      { method: 'PUT', path: new RegExp(`^/api/${record}s/(\\d{1,9})$`), needs: 'settings', run: ({ person, id, input }) => store(db, person, input, id) },
      { method: 'GET', path: new RegExp(`^/api/${record}s/(\\d{1,9})/history$`), needs: 'settings', run: ({ id }) => history(db, record, id) }
    ]),
    { method: 'GET', path: /^\/api\/home$/, needs: 'profit', run: ({ input }) => homePage(db, input) },
    { method: 'GET', path: /^\/api\/cash$/, needs: 'profit', run: ({ input }) => cashPage(db, input) },
    { method: 'GET', path: /^\/api\/report$/, needs: 'profit', run: async ({ input }) => { const { name, bytes } = await reportFile(db, input); return new Download(name, EXCEL, bytes); } },
    { method: 'POST', path: /^\/api\/review\/check$/, needs: 'profit', run: ({ person, input }) => checkItem(db, person, input) },
    { method: 'GET', path: /^\/api\/trips$/, needs: 'trips', run: () => tripsPage(db) },
    { method: 'POST', path: /^\/api\/trips$/, needs: 'trips', run: ({ person, input }) => addTrip(db, person, input) },
    { method: 'PUT', path: /^\/api\/trips\/(\d{1,9})$/, needs: 'trips', run: ({ person, id, input }) => changeTrip(db, person, id, input) },
    { method: 'PUT', path: /^\/api\/trips\/(\d{1,9})\/proof$/, needs: 'trips', run: ({ person, id, input }) => saveProof(db, person, id, input) },
    { method: 'POST', path: /^\/api\/trips\/(\d{1,9})\/cancel$/, needs: 'trips', run: ({ person, id, input }) => cancelTrip(db, person, id, input) },
    { method: 'POST', path: /^\/api\/trips\/(\d{1,9})\/close$/, needs: 'trips', run: ({ person, id }) => closeTrip(db, person, id) },
    { method: 'POST', path: /^\/api\/trips\/(\d{1,9})\/write-off$/, needs: 'trips', run: ({ person, id, input }) => writeOff(db, person, id, input) },
    { method: 'POST', path: /^\/api\/idle$/, needs: 'trips', run: ({ person, input }) => saveIdle(db, person, input) },
    { method: 'PUT', path: /^\/api\/idle\/(\d{1,9})$/, needs: 'trips', run: ({ person, id, input }) => saveIdle(db, person, input, id) },
    { method: 'POST', path: /^\/api\/unloading$/, needs: 'trips', run: ({ person, input }) => unload(db, person, input) },
    { method: 'POST', path: /^\/api\/receipts$/, needs: 'trips', run: ({ person, input }) => saveReceipt(db, person, input) },
    { method: 'PUT', path: /^\/api\/receipts\/(\d{1,9})$/, needs: 'trips', run: ({ person, id, input }) => saveReceipt(db, person, input, id) },
    { method: 'POST', path: /^\/api\/lines$/, needs: 'trips', run: ({ person, input }) => saveLine(db, person, input) },
    { method: 'PUT', path: /^\/api\/lines\/(\d{1,9})$/, needs: 'trips', run: ({ person, id, input }) => saveLine(db, person, input, id) },
    ...([['trips', 'trip'], ['receipts', 'freight_receipt'], ['lines', 'trip_line'], ['idle', 'idle_period']] as const).map(([name, record]): Route => (
      { method: 'GET', path: new RegExp(`^/api/${name}/(\\d{1,9})/history$`), needs: 'trips', run: ({ id }) => history(db, record, id) })),
    { method: 'GET', path: /^\/api\/expenses$/, needs: 'expenses', run: ({ input }) => expensesPage(db, input) },
    ...([['expenses', 'expense', saveExpense], ['payments', 'payment', savePayment], ['costs', 'monthly_cost', saveCost]] as const).flatMap(([name, record, store]): Route[] => [
      { method: 'POST', path: new RegExp(`^/api/${name}$`), needs: 'expenses', run: ({ person, input }) => store(db, person, input) },
      { method: 'PUT', path: new RegExp(`^/api/${name}/(\\d{1,9})$`), needs: 'expenses', run: ({ person, id, input }) => store(db, person, input, id) },
      { method: 'GET', path: new RegExp(`^/api/${name}/(\\d{1,9})/history$`), needs: 'expenses', run: ({ id }) => history(db, record, id) }
    ]),
    { method: 'POST', path: /^\/api\/old-money\/(\d{1,9})\/write-off$/, needs: 'trips', run: ({ person, id, input }) => writeOffOld(db, person, id, input) },
    ...([['old-money', 'old_money', 'settings', saveOldMoney], ['old-payments', 'old_payment', 'expenses', saveOldPayment]] as const).flatMap(([name, record, needs, store]): Route[] => [
      { method: 'POST', path: new RegExp(`^/api/${name}$`), needs, run: ({ person, input }) => store(db, person, input) },
      { method: 'PUT', path: new RegExp(`^/api/${name}/(\\d{1,9})$`), needs, run: ({ person, id, input }) => store(db, person, input, id) },
      { method: 'GET', path: new RegExp(`^/api/${name}/(\\d{1,9})/history$`), needs, run: ({ id }) => history(db, record, id) }
    ]),
    { method: 'GET', path: /^\/api\/fastag$/, needs: 'expenses', run: () => fastagPage(db) },
    { method: 'POST', path: /^\/api\/statements$/, needs: 'expenses', maxBytes: 10_000_000, run: ({ person, input }) => uploadStatement(db, person, input) },
    { method: 'POST', path: /^\/api\/tolls\/place$/, needs: 'expenses', run: ({ person, input }) => placeTolls(db, person, input) },
    { method: 'PUT', path: /^\/api\/tolls\/(\d{1,9})\/kind$/, needs: 'expenses', run: ({ person, id, input }) => saveTollKind(db, person, id, input) },
    { method: 'POST', path: /^\/api\/tags$/, needs: 'expenses', run: ({ person, input }) => addTag(db, person, input) },
    { method: 'PUT', path: /^\/api\/tags\/(\d{1,9})$/, needs: 'expenses', run: ({ person, id, input }) => saveTag(db, person, id, input) },
    { method: 'PUT', path: /^\/api\/tags\/(\d{1,9})\/removed$/, needs: 'expenses', run: ({ person, id, input }) => removeTag(db, person, id, input) },
    ...([['tolls', 'toll'], ['tags', 'fastag']] as const).map(([name, record]): Route => (
      { method: 'GET', path: new RegExp(`^/api/${name}/(\\d{1,9})/history$`), needs: 'expenses', run: ({ id }) => history(db, record, id) })),
    ...(['trip', 'truck', 'tag', 'toll'] as const).map((owner): Route => (
      { method: 'GET', path: new RegExp(`^/api/${owner}s/(\\d{1,9})/tolls$`), needs: 'expenses', run: ({ id }) => listTolls(db, owner, id) })),
    { method: 'GET', path: /^\/api\/driver-balances$/, needs: 'drivers', run: () => driverBalances(db) },
    { method: 'POST', path: /^\/api\/driver-money$/, needs: 'drivers', run: ({ person, input }) => saveDriverMoney(db, person, input) },
    { method: 'PUT', path: /^\/api\/driver-money\/(\d{1,9})$/, needs: 'drivers', run: ({ person, id, input }) => saveDriverMoney(db, person, input, id) },
    { method: 'PUT', path: /^\/api\/salaries\/(\d{1,9})$/, needs: 'drivers', run: ({ person, id, input }) => changeSalary(db, person, id, input) },
    ...([['driver-money', 'driver_money'], ['salaries', 'salary']] as const).map(([name, record]): Route => (
      { method: 'GET', path: new RegExp(`^/api/${name}/(\\d{1,9})/history$`), needs: 'drivers', run: ({ id }) => history(db, record, id) })),
    { method: 'GET', path: /^\/api\/fuel$/, needs: 'fuel', run: async () => { const { items: _, ...page } = await fuelPage(db); return page; } },
    { method: 'POST', path: /^\/api\/refills$/, needs: 'fuel', run: ({ person, input }) => saveRefill(db, person, input) },
    { method: 'PUT', path: /^\/api\/refills\/(\d{1,9})$/, needs: 'fuel', run: ({ person, id, input }) => saveRefill(db, person, input, id) },
    { method: 'GET', path: /^\/api\/refills\/(\d{1,9})\/history$/, needs: 'fuel', run: ({ id }) => history(db, 'refill', id) },
    { method: 'PUT', path: /^\/api\/trucks\/(\d{1,9})\/fuel-start$/, needs: 'fuel', run: ({ person, id, input }) => saveStart(db, person, id, input) },
    { method: 'GET', path: /^\/api\/trucks\/(\d{1,9})\/fuel-start\/history$/, needs: 'fuel', run: ({ id }) => startHistory(db, id) },
    ...([['trips', 'trip', 'trips'], ['receipts', 'freight_receipt', 'trips'], ['lines', 'trip_line', 'trips'], ['idle', 'idle_period', 'trips'], ['expenses', 'expense', 'expenses'], ['payments', 'payment', 'expenses'],
      ['costs', 'monthly_cost', 'expenses'], ['driver-money', 'driver_money', 'drivers'], ['old-money', 'old_money', 'settings'], ['old-payments', 'old_payment', 'expenses'], ['refills', 'refill', 'fuel']] as const).map(([name, record, needs]): Route => (
      { method: 'DELETE', path: new RegExp(`^/api/${name}/(\\d{1,9})$`), needs, run: ({ person, id, input }) => deleteRecord(db, person, record, id, input) })),
    { method: 'GET', path: /^\/api\/bin$/, needs: 'settings', run: () => binPage(db, allowErase) },
    { method: 'POST', path: /^\/api\/bin\/(\d{1,9})\/restore$/, needs: 'settings', run: ({ person, id, input }) => restoreRecord(db, person, id, input) },
    { method: 'POST', path: /^\/api\/bin\/(\d{1,9})\/erase$/, needs: 'settings', run: ({ person, id, input }) => eraseRecord(db, person, id, input, allowErase) },
    { method: 'GET', path: /^\/api\/tata$/, needs: 'fuel', run: () => tata.status() },
    { method: 'POST', path: /^\/api\/tata\/connect$/, needs: 'settings', run: ({ input }) => tata.connect(input) },
    { method: 'POST', path: /^\/api\/tata\/disconnect$/, needs: 'settings', run: ({ input }) => tata.disconnect(input) },
    { method: 'GET', path: /^\/api\/backups$/, needs: 'settings', run: async () => backups ? backups.status() : null },
    { method: 'POST', path: /^\/api\/backups\/copy$/, needs: 'settings', run: () => needBackups().copy() },
    { method: 'POST', path: /^\/api\/backups\/test$/, needs: 'settings', run: () => needBackups().test() },
    { method: 'POST', path: /^\/api\/backups\/load$/, needs: 'settings', maxBytes: 200_000_000, file: true, run: ({ person, input }) => needBackups().load(input.file as Buffer, person.id, input.loadOk === 'true') }
  ];

  return http.createServer(async (req, res) => {
    const send = (status: number, body: string | Buffer, type: string, headers: Record<string, string> = {}) => {
      res.writeHead(status, {
        'Content-Type': type === EXCEL || type === 'font/woff2' ? type : `${type}; charset=utf-8`, 'Cache-Control': /^(font|image)\//.test(type) ? 'max-age=86400' : 'no-store', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer',
        'Content-Security-Policy': "default-src 'self'; frame-ancestors 'none'; form-action 'self'; base-uri 'none'", ...(hosted && { 'Strict-Transport-Security': 'max-age=31536000' }), ...headers
      });
      res.end(body);
    };
    const json = (status: number, data: unknown, headers?: Record<string, string>) => send(status, JSON.stringify(data), 'application/json', headers);
    const file = async ([name, type]: File) => {
      const bytes = await readFile(new URL(name, PUBLIC));
      send(200, testCopy && type === 'text/html' ? bytes.toString().replace(/<body(?: class="([^"]*)")?>/, (_, own = '') => `<body class="${own} test-copy">`) : bytes, type);
    };
    const cookie = (token: string, seconds: number) => ({ 'Set-Cookie': `${COOKIE}=${token}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${seconds}${hosted ? '; Secure' : ''}` });
    /** Who is asking. A home has very many of the newer, long addresses, so only the part they share counts. */
    const from = () => { const address = String((hosted && req.headers['do-connecting-ip']) || req.socket.remoteAddress); return hosted && address.includes(':') ? address.split(':').slice(0, 4).join(':') : address; };
    const loggedIn = (token: string) => json(200, { ok: true }, cookie(token, SESSION_DAYS * 86400));

    try {
      const { pathname: path, searchParams } = new URL(req.url ?? '/', 'http://x'), method = req.method ?? 'GET';
      // Other websites cannot send this header, so they cannot change records here.
      if (method !== 'GET' && req.headers['x-fast-fleet'] !== '1') return json(403, { error: 'Blocked.' });

      // Open to anyone: only what is needed to log in.
      if (method === 'GET' && Object.hasOwn(LOGIN_FILES, path)) return await file(LOGIN_FILES[path]!);
      const setup = async () => allowSetup && onThisComputer(req) && !await people.anyone();
      if (method === 'GET' && path === '/api/login') return json(200, { setup: await setup() });
      if (method === 'POST' && path === '/api/login') return loggedIn(await people.login(await readInput(req), from()));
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
      // The Fuel page became part of Trucks. Old links to it still work.
      if (method === 'GET' && path === '/fuel') return send(302, '', 'text/plain', { Location: `/trips?${searchParams}` });
      if (method === 'GET' && Object.hasOwn(FILES, path)) return await file(FILES[path]!);
      if (method === 'POST' && path === '/api/logout') { await people.signOut(token); return json(200, { ok: true }, cookie('', 0)); }
      for (const route of routes) {
        const hit = route.method === method && path.match(route.path);
        if (!hit) continue;
        if (!can(person, route.needs)) return json(403, { error: 'Your login does not allow this.' });
        const answer = await route.run({ person, id: Number(hit[1]), input: method === 'GET' ? Object.fromEntries(searchParams) : route.file ? { ...Object.fromEntries(searchParams), file: await readBytes(req, route.maxBytes) } : await readInput(req, route.maxBytes) });
        return answer instanceof Download ? send(200, answer.bytes, answer.type, { 'Content-Disposition': `attachment; filename="${answer.name}"` }) : json(200, answer);
      }
      json(404, { error: 'Not found.' });
    } catch (e) {
      if (res.headersSent) return void res.destroy();
      if (e instanceof Ask) return json(409, { question: e.message, key: e.key, answers: e.answers, leaveKey: e.leaveKey, ...(e instanceof AskClosed && { trips: e.trips, reason: e.reason }) });
      if (e instanceof Bad) return json(400, { error: e.message });
      console.error(e);
      json(500, { error: 'Something went wrong. Nothing was saved.' });
    }
  });
}
