// One API key of Tata: when to ask with it, and what to do when that fails. Every key has a login and an hourly limit of its own.
import { createHash } from 'node:crypto';
import { Bad } from './bad.ts';
import type { Db } from './db.ts';
import { lastAnswer } from './readings.ts';
import { TataClient, TataTrouble, type Secrets } from './tata-client.ts';

const MIN = 60_000, HOUR = 60 * MIN;
/** Tata allows 60 requests an hour. */
const MOST_AN_HOUR = 50, ON_TRIP = 2, OTHERWISE = 5, NOTICE_AFTER = 30 * MIN;

/** What a key is called in the database. It gives nothing away, and stays the same when only the secret changes. */
export const keyId = (clientId: string) => createHash('sha256').update(clientId).digest('hex').slice(0, 16);

type Around = {
  db: Db;
  /** Throws when Tata must not be asked now. */
  allow: (host: string) => Promise<void>;
  save: (vehicles: Record<string, unknown>[], received: number, key: string) => Promise<unknown>;
  /** Runs after each reading that was saved. */
  after: () => Promise<void>;
  /** Whether to go on asking by itself. */
  running: () => boolean;
};

export class TataKey {
  readonly id: string;
  readonly secrets: Secrets;
  #around: Around;
  #client: TataClient;
  #busy: Promise<void> | null = null;
  #timer: NodeJS.Timeout | undefined;
  #stopped = false;
  #began = Date.now();
  #slow = 0;
  #wait = OTHERWISE;
  #error: string | null = null;
  #failures: { truck: string; message: string }[] = [];

  constructor(secrets: Secrets, around: Around) {
    const { db, allow } = around, id = keyId(secrets.clientId);
    this.id = id; this.secrets = secrets; this.#around = around;
    this.#client = new TataClient(secrets, async () => {
      await allow(secrets.host);
      // A request from before the app knew several keys names none, so it counts for each.
      const { n } = (await db.query<{ n: number }>("SELECT count(*)::int AS n FROM tata_call WHERE at > now() - interval '1 hour' AND (source IS NULL OR source = $1)", [id])).rows[0]!;
      if (n >= MOST_AN_HOUR) throw new TataTrouble('Waiting for Tata\'s hourly limit.', 'slow');
    }, async (status, login) => { await db.query('INSERT INTO tata_call (status, login, source) VALUES ($1, $2, $3)', [status, login, id]); });
  }
  get accepted() { return this.#client.loggedIn; }

  /** Asks from now on. A quick restart still leaves a minute between two readings. */
  async start() {
    const last = await lastAnswer(this.#around.db, this.id);
    this.#plan(Math.max(0, last ? Date.parse(last) + MIN - Date.now() : 0));
  }
  async stop() {
    this.#stopped = true;
    clearTimeout(this.#timer);
    await this.#busy?.catch(() => {});
  }
  #plan(ms: number) {
    clearTimeout(this.#timer);
    if (this.#around.running() && !this.#stopped) this.#timer = setTimeout(() => this.read().catch(e => { if (!(e instanceof Bad)) console.error(e); }), ms);
  }

  /** Asks Tata once, saves what it sends, and plans the next time. */
  read() { return this.#busy ??= this.#read().finally(() => { this.#busy = null; }); }
  async #read() {
    clearTimeout(this.#timer);
    let least = 0;
    try {
      const { vehicles, failures } = await this.#client.read();
      await this.#around.save(vehicles, Date.now(), this.id);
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
      const onTrip = await this.#around.db.query('SELECT 1 FROM trip WHERE ended_at IS NULL AND tata LIMIT 1').then(r => r.rows.length > 0, () => true);
      this.#wait = Math.max(least, onTrip ? ON_TRIP : OTHERWISE);
      this.#plan(this.#wait * MIN);
    }
    await this.#around.after();
  }

  /** For the pages. Holds nothing secret. */
  async status() {
    const last = await lastAnswer(this.#around.db, this.id);
    return {
      id: this.id, error: this.#error, failures: this.#failures, last_answer: last, waitMinutes: this.#wait,
      silent: Date.now() - Math.max(this.#began, last ? Date.parse(last) : 0) > NOTICE_AFTER
    };
  }
}
