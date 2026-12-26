// Keeps the connection to Tata: when to ask, what to do when it fails, and saving what it sends.
import net from 'node:net';
import { Bad } from './bad.ts';
import type { Db } from './db.ts';
import { keepReadingsFrom, updateFuel } from './fuel.ts';
import { loadLimits } from './limits.ts';
import { lastAnswer, loadReadings, saveReading } from './readings.ts';
import type { Input } from './read.ts';
import { transact } from './records.ts';
import { onThisMac, readSecrets, TataClient, TataTrouble, type Secrets } from './tata-client.ts';
import { keepers, parseReading } from './tata-rules.ts';

export type { Secrets } from './tata-client.ts';
/** Where the details are remembered between starts. */
export type Vault = { load: () => Promise<Secrets | null>; save: (secrets: Secrets) => Promise<void>; forget: () => Promise<void> };
export type Options = {
  db: Db; vault?: Vault;
  /** Details set on the server itself. They cannot be changed on the page. */
  fixed?: Secrets;
  /** Whether the older fuel app is running, which is looked up unless this is given. It uses up to half of Tata's hourly limit. */
  otherAppRuns?: () => Promise<boolean>;
  /** A copy for trying things out never asks Tata, which allows few requests and does not repeat its answers. */
  testCopy?: boolean;
};

const MIN = 60_000, HOUR = 60 * MIN, DAY = 24 * HOUR;
/** Tata allows 60 requests an hour. */
const MOST_AN_HOUR = 50, ON_TRIP = 2, OTHERWISE = 5, KEEP_ALL = 92 * DAY, NOTICE_AFTER = 30 * MIN;

/** The older fuel app answers on this port of the same computer. */
const fuelAppRuns = () => new Promise<boolean>(resolve => {
  const socket = net.connect({ host: '127.0.0.1', port: 4310, timeout: 1000 });
  const answer = (runs: boolean) => { socket.destroy(); resolve(runs); };
  socket.on('connect', () => answer(true)).on('error', () => answer(false)).on('timeout', () => answer(false));
});

export class Tata {
  #o: Options;
  #client: TataClient | null = null;
  #busy: Promise<void> | null = null;
  #timer: NodeJS.Timeout | undefined;
  #turn: Promise<unknown> = Promise.resolve();
  #running = false;
  #began = Date.now();
  #slow = 0;
  #wait = OTHERWISE;
  #error: string | null = null;
  #failures: { truck: string; message: string }[] = [];
  #thinned = 0;
  constructor(options: Options) { this.#o = options; }

  #newClient(secrets: Secrets) {
    const { db, testCopy, otherAppRuns = fuelAppRuns } = this.#o;
    return new TataClient(secrets, async () => {
      if (testCopy) throw new TataTrouble('Tata stays off in the test copy.', 'failed');
      if (!onThisMac(secrets.host) && await otherAppRuns()) throw new TataTrouble('The fuel app is using Tata. Stop it first.', 'failed');
      const { n } = (await db.query<{ n: number }>("SELECT count(*)::int AS n FROM tata_call WHERE at > now() - interval '1 hour'")).rows[0]!;
      if (n >= MOST_AN_HOUR) throw new TataTrouble('Waiting for Tata\'s hourly limit.', 'slow');
    }, async (status, login) => { await db.query('INSERT INTO tata_call (status, login) VALUES ($1, $2)', [status, login]); });
  }

  /** Connects with the details that were remembered, and reads from then on. */
  async start() {
    this.#running = true;
    try {
      const { fixed } = this.#o, secrets = fixed ? readSecrets(fixed) : await this.#o.vault?.load();
      if (!secrets || this.#client) return;
      this.#client = this.#newClient(secrets);
      // A quick restart still leaves a minute between two readings.
      const last = await lastAnswer(this.#o.db);
      this.#plan(Math.max(0, last ? Date.parse(last) + MIN - Date.now() : 0));
    } catch (e) { this.#error = (e as Error).message; }
  }
  async stop() {
    this.#running = false;
    clearTimeout(this.#timer);
    await this.#busy?.catch(() => {});
  }
  #plan(ms: number) {
    clearTimeout(this.#timer);
    if (this.#running && this.#client) this.#timer = setTimeout(() => this.read().catch(e => { if (!(e instanceof Bad)) console.error(e); }), ms);
  }

  /** Connecting and disconnecting wait for each other, so that the last one asked for is what stays. */
  #inTurn<T>(run: () => Promise<T>) {
    const done = this.#turn.then(run);
    this.#turn = done.catch(() => {});
    return done;
  }
  connect(input: Input) { return this.#inTurn(() => this.#connect(input)); }
  disconnect() { return this.#inTurn(() => this.#disconnect()); }
  async #connect(input: Input) {
    if (this.#o.fixed) throw new Bad('The Tata details are set on the server.');
    const secrets = readSecrets(input), client = this.#newClient(secrets);
    await this.#busy?.catch(() => {});
    const before = this.#client, error = this.#error, wait = this.#wait;
    this.#client = client;
    // Details that Tata accepted are kept even if this first reading failed. Others leave everything as it was.
    try { await this.read(); }
    catch (e) { if (!client.loggedIn) { this.#client = before; this.#error = error; this.#wait = wait; this.#plan(wait * MIN); throw e; } }
    await this.#o.vault?.save(secrets);
    return { ok: true };
  }
  async #disconnect() {
    if (this.#o.fixed) throw new Bad('The Tata details are set on the server.');
    clearTimeout(this.#timer);
    this.#client = null;
    await this.#busy?.catch(() => {});
    this.#error = null; this.#failures = []; this.#slow = 0;
    await this.#o.vault?.forget();
    return { ok: true };
  }

  /** Asks Tata once, saves what it sends, and plans the next time. */
  read() { return this.#busy ??= this.#read().finally(() => { this.#busy = null; }); }
  async #read() {
    const client = this.#client;
    if (!client) throw new Bad('Tata is not connected.');
    clearTimeout(this.#timer);
    let least = 0;
    try {
      const { vehicles, failures } = await client.read();
      await this.save(vehicles, Date.now());
      this.#failures = failures.map(f => ({ truck: String(f.vehicleNumber ?? 'A truck'), message: String(f.message ?? f.code ?? '').slice(0, 200) }));
      this.#error = null; this.#slow = 0;
    } catch (e) {
      const kind = e instanceof TataTrouble ? e.kind : 'failed';
      if (kind === 'slow') least = 7.5 * 2 ** (this.#slow = Math.min(3, this.#slow + 1));
      if (kind === 'login') least = 60; // asking again with refused details could lock them
      this.#error = e instanceof Bad ? e.message : 'The readings could not be saved.';
      throw e;
    } finally {
      // Whatever goes wrong here, the next reading is still planned.
      const onTrip = await this.#o.db.query('SELECT 1 FROM trip WHERE ended_at IS NULL AND tata LIMIT 1').then(r => r.rows.length > 0, () => true);
      this.#wait = Math.max(least, onTrip ? ON_TRIP : OTHERWISE);
      if (this.#client === client) this.#plan(this.#wait * MIN);
    }
    if (Date.now() - this.#thinned > DAY) { this.#thinned = Date.now(); await this.thin(); }
  }

  /** Saves readings that came at one time, then works out again the trips of the trucks they belong to. */
  save(vehicles: Record<string, unknown>[], received: number) {
    return transact(this.#o.db, null, 'automatic', async (tx, save) => {
      const readings = vehicles.map(v => parseReading(v, received)).filter(r => r !== null);
      for (const r of readings) await saveReading(tx, r, received);
      const trucks = (await tx.query<{ id: number }>(
        `SELECT id FROM truck WHERE registration = ANY($1) AND (tata_from IS NOT NULL OR EXISTS (SELECT 1 FROM trip WHERE truck_id = truck.id AND tata)) ORDER BY id`, [readings.map(r => r.registration)])).rows;
      for (const { id } of trucks) await updateFuel(tx, save, id, 'new Tata readings came');
    });
  }

  /** Keeps one reading an hour once they are three months old, and all those that a trip or refill was worked out from. An alert that is still open keeps its readings, or it would clear itself. */
  async thin(now = Date.now()) {
    const { db } = this.#o, { refillRise } = await loadLimits(db);
    let earliest = now - KEEP_ALL;
    for (const { registration } of (await db.query<{ registration: string }>('SELECT DISTINCT registration FROM tata_reading WHERE at < $1', [new Date(now - KEEP_ALL).toISOString()])).rows) {
      const truck = (await db.query<{ id: number }>('SELECT id FROM truck WHERE registration = $1', [registration])).rows[0];
      const before = Math.min(now - KEEP_ALL, truck ? await keepReadingsFrom(db, truck.id) : Infinity);
      earliest = Math.min(earliest, before);
      const moments = (await db.query<{ at: string }>(
        `SELECT unnest(ARRAY[started_at, ended_at]) AS at FROM trip JOIN truck k ON k.id = truck_id WHERE k.registration = $1
         UNION SELECT filled_at FROM refill JOIN truck k ON k.id = truck_id WHERE k.registration = $1`, [registration])).rows.filter(r => r.at !== null).map(r => Date.parse(r.at));
      const backups = (await db.query<{ ended_at: string }>("SELECT ended_at FROM trip JOIN truck k ON k.id = truck_id WHERE k.registration = $1 AND tata AND ended_at IS NOT NULL AND fuel_by IS DISTINCT FROM 'tata'", [registration])).rows;
      const rows = await loadReadings(db, registration), kept = keepers(rows, moments, backups.map(b => Date.parse(b.ended_at)), refillRise);
      await db.query('DELETE FROM tata_reading WHERE id = ANY($1)', [rows.filter(r => r.at < before && !kept.has(r.id)).map(r => r.id)]);
      await db.query('INSERT INTO tata_thinned VALUES ($1, $2) ON CONFLICT (registration) DO UPDATE SET before = greatest(tata_thinned.before, excluded.before)', [registration, new Date(before).toISOString()]);
    }
    await db.query('DELETE FROM tata_call WHERE at < $1', [new Date(earliest).toISOString()]); // they tell a silent truck from an app that was off
  }

  /** For the pages. Holds nothing secret. */
  async status() {
    const { db, fixed } = this.#o, last = await lastAnswer(db), connected = this.#client !== null;
    const unknown = (await db.query<{ registration: string }>('SELECT DISTINCT registration FROM tata_reading r WHERE NOT EXISTS (SELECT 1 FROM truck WHERE registration = r.registration) ORDER BY registration')).rows;
    return {
      connected, fixed: Boolean(fixed), error: this.#error, failures: this.#failures, last_answer: last, waitMinutes: this.#wait,
      /** Shown on Home. */
      silent: connected && Date.now() - Math.max(this.#began, last ? Date.parse(last) : 0) > NOTICE_AFTER,
      unknown: unknown.map(u => u.registration), readings: (await db.query<{ n: number }>('SELECT count(*)::int AS n FROM tata_reading')).rows[0]!.n
    };
  }
}
