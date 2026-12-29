// Keeps the API keys of Tata, saves what they send, and thins old readings. Each key reads every truck on it: see `tata-key.ts`.
import net from 'node:net';
import { Bad } from './bad.ts';
import type { Db } from './db.ts';
import { keepReadingsFrom, updateFuel } from './fuel.ts';
import { loadLimits } from './limits.ts';
import { lastAnswer, loadReadings, saveReading } from './readings.ts';
import type { Input } from './read.ts';
import { transact } from './records.ts';
import { onThisMac, readSecrets, TataTrouble, type Secrets } from './tata-client.ts';
import { TataKey } from './tata-key.ts';
import { keepers, parseReading } from './tata-rules.ts';

export type { Secrets } from './tata-client.ts';
/** Where the details of all keys are remembered between starts. */
export type Vault = { load: () => Promise<Secrets[]>; save: (all: Secrets[]) => Promise<void> };
export type Options = {
  db: Db; vault?: Vault;
  /** Details set on the server itself. They cannot be changed on the page. */
  fixed?: Secrets[];
  /** Whether the older fuel app is running, which is looked up unless this is given. It uses up to half of Tata's hourly limit. */
  otherAppRuns?: () => Promise<boolean>;
  /** A copy for trying things out never asks Tata, which allows few requests and does not repeat its answers. */
  testCopy?: boolean;
};

const DAY = 24 * 3_600_000, KEEP_ALL = 92 * DAY;

/** The older fuel app answers on this port of the same computer. */
const fuelAppRuns = () => new Promise<boolean>(resolve => {
  const socket = net.connect({ host: '127.0.0.1', port: 4310, timeout: 1000 });
  const answer = (runs: boolean) => { socket.destroy(); resolve(runs); };
  socket.on('connect', () => answer(true)).on('error', () => answer(false)).on('timeout', () => answer(false));
});

export class Tata {
  #o: Options;
  #keys: TataKey[] = [];
  #turn: Promise<unknown> = Promise.resolve();
  #running = false;
  /** The saved keys could not be read, so saving now could lose them. */
  #unread = false;
  #error: string | null = null;
  #thinned = 0;
  constructor(options: Options) { this.#o = options; }

  #newKey(secrets: Secrets) {
    const { db, testCopy, otherAppRuns = fuelAppRuns } = this.#o;
    return new TataKey(secrets, {
      db, running: () => this.#running,
      allow: async host => {
        if (testCopy) throw new TataTrouble('Tata stays off in the test copy.', 'failed');
        if (!onThisMac(host) && await otherAppRuns()) throw new TataTrouble('The fuel app is using Tata. Stop it first.', 'failed');
      },
      save: (vehicles, received, key) => this.save(vehicles, received, key),
      after: async () => { if (Date.now() - this.#thinned > DAY) { this.#thinned = Date.now(); await this.thin(); } }
    });
  }
  /** Adds the saved keys to the ones in use. */
  async #load() {
    this.#unread = true;
    const saved = await this.#o.vault?.load() ?? [];
    this.#unread = false; this.#error = null;
    const added = saved.map(s => this.#newKey(s)).filter(k => !this.#keys.some(other => other.id === k.id));
    this.#keys.push(...added);
    if (this.#running) for (const key of added) await key.start();
  }

  /** Connects with the details that were remembered, and reads from then on. */
  start() { return this.#inTurn(async () => {
    this.#running = true;
    try {
      if (!this.#o.fixed) return await this.#load();
      // One that is wrong does not stop the others.
      for (const s of this.#o.fixed) try { this.#keys.push(this.#newKey(readSecrets(s))); } catch (e) { this.#error = (e as Error).message; }
      for (const key of this.#keys) await key.start();
    } catch (e) { this.#error = (e as Error).message; }
  }); }
  async stop() {
    this.#running = false;
    await Promise.all(this.#keys.map(k => k.stop()));
  }

  /** Adding and removing keys wait for each other, so that the last one asked for is what stays. */
  #inTurn<T>(run: () => Promise<T>) {
    const done = this.#turn.then(run);
    this.#turn = done.catch(() => {});
    return done;
  }
  /** Adds a key, or changes the one named by `id`. */
  connect(input: Input) { return this.#inTurn(() => this.#connect(input)); }
  disconnect(input: Input) { return this.#inTurn(() => this.#disconnect(input)); }
  #find(id: unknown) {
    const key = this.#keys.find(k => k.id === id);
    if (!key) throw new Bad('That API key is no longer here.');
    return key;
  }
  async #connect(input: Input) {
    if (this.#o.fixed) throw new Bad('The Tata details are set on the server.');
    // Keys that still cannot be read have to be entered again.
    if (this.#unread) await this.#load().catch(() => {});
    const changed = input.id ? this.#find(input.id) : null, usual = changed ?? this.#keys[0];
    const secrets = readSecrets({ ...input, host: String(input.host ?? '').trim() || usual?.secrets.host });
    const key = this.#newKey(secrets), replaced = this.#keys.filter(k => k === changed || k.id === key.id);
    // Details that Tata accepted are kept even if this first reading failed. Others leave everything as it was.
    try {
      try { await key.read(); } catch (e) { if (!key.accepted) throw e; }
      const at = replaced[0] ? this.#keys.indexOf(replaced[0]) : this.#keys.length, next = this.#keys.filter(k => !replaced.includes(k));
      next.splice(at, 0, key);
      await this.#o.vault?.save(next.map(k => k.secrets));
      this.#keys = next; this.#unread = false; this.#error = null;
    } catch (e) { await key.stop(); throw e; }
    await Promise.all(replaced.map(k => k.stop()));
    return { ok: true };
  }
  async #disconnect(input: Input) {
    if (this.#o.fixed) throw new Bad('The Tata details are set on the server.');
    const key = this.#find(input.id), left = this.#keys.filter(k => k !== key);
    await this.#o.vault?.save(left.map(k => k.secrets));
    this.#keys = left;
    await key.stop();
    return { ok: true };
  }

  /** Asks Tata once with every key. */
  async read() {
    if (!this.#keys.length) throw new Bad('Tata is not connected.');
    const failed = (await Promise.allSettled(this.#keys.map(k => k.read()))).find(r => r.status === 'rejected');
    if (failed) throw failed.reason;
  }

  /** Saves readings that came at one time with one key, then works out again the trips of the trucks they belong to. */
  save(vehicles: Record<string, unknown>[], received: number, key: string | null = null) {
    return transact(this.#o.db, null, 'automatic', async (tx, save) => {
      const readings = vehicles.map(v => parseReading(v, received)).filter(r => r !== null);
      for (const r of readings) await saveReading(tx, r, received, key);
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
    const { db, fixed } = this.#o, keys = await Promise.all(this.#keys.map(k => k.status()));
    // The key that sent a truck's last reading is the one it is on now.
    const seen = (await db.query<{ registration: string; source: string | null; name: string | null }>(
      `SELECT DISTINCT ON (registration) registration, source, (SELECT name FROM truck WHERE registration = r.registration) FROM tata_reading r ORDER BY registration, at DESC`)).rows;
    return {
      connected: keys.length > 0, fixed: Boolean(fixed), last_answer: await lastAnswer(db),
      error: this.#error ?? keys.find(k => k.error)?.error ?? null, failures: keys.flatMap(k => k.failures),
      keys: keys.map(k => ({ ...k, trucks: seen.filter(s => s.source === k.id).map(({ registration, name }) => ({ registration, name: name ?? registration })) })),
      /** Shown on Home. */
      silent: keys.some(k => k.silent),
      unknown: seen.filter(s => s.name === null).map(s => s.registration), readings: (await db.query<{ n: number }>('SELECT count(*)::int AS n FROM tata_reading')).rows[0]!.n
    };
  }
}
