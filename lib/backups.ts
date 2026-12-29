// The nightly backup: when to make one, which to keep, testing that one can be restored, and what the owner is told.
import { Ask, Bad } from './bad.ts';
import { aboutCopy, hasRecords, lastChange, latestOf, makeCopy, profitOf, replaceRecords, restoreCopy, type Figure } from './copies.ts';
import { openTestDb, type Db, type Place } from './db.ts';
import { dayInIndia } from './expense-rules.js';

export type Store = {
  /** On the same computer as the records, so it does not survive losing it. */
  local?: boolean;
  put: (name: string, bytes: Buffer) => Promise<void>; get: (name: string) => Promise<Buffer>; list: () => Promise<string[]>; remove: (name: string) => Promise<void>;
};
type Run = { at: string; error: string | null; profit: number | null; profit_from: string | null; profit_to: string | null };

const HOUR = 3_600_000, DAY = 24 * HOUR, KEEP = { daily: 30, monthly: 12, 'before-load': 10 }, STARTS_AT = 2 * HOUR, LATE_AFTER = 36 * HOUR, TEST_EVERY = 182 * DAY;
/** The night a moment belongs to: a new one begins at 2 in the morning in India. */
const nightOf = (at: number) => dayInIndia(at - STARTS_AT);

export class Backups {
  #db: Db;
  #store: Store | undefined;
  #turn: Promise<unknown> = Promise.resolve();
  #timer: NodeJS.Timeout | undefined;
  #began = Date.now();
  /** The run going on now, which is noted as unfinished until it ends. */
  #current = 0;
  #place: Place | undefined;
  /** `place` is where `db` is. Without a `store`, the owner is told that backups are not set up. */
  constructor({ db, place, store }: { db: Db; place?: Place; store?: Store }) { this.#db = db; this.#place = place; this.#store = store; }

  start() { if (this.#store) { const tick = () => void this.tick(); this.#timer = setInterval(tick, 10 * 60_000); tick(); } }
  async stop() { clearInterval(this.#timer); await this.#turn; }

  /** Makes tonight's backup if there is none yet. After a failure it waits an hour. */
  async tick() {
    try {
      if (!await hasRecords(this.#db)) return;
      const { good, last } = await this.#runs('copy'), now = Date.now();
      if (good && nightOf(Date.parse(good.at)) >= nightOf(now)) return;
      if (last?.error && now - Date.parse(last.at) < HOUR) return;
      await this.copy();
    } catch (e) { if (!(e instanceof Bad)) console.error(e); }
  }

  async #runs(kind: 'copy' | 'test') {
    const newest = async (where: string) => (await this.#db.query<Run>(`SELECT at, error, profit, profit_from, profit_to FROM backup_run WHERE kind = $1 AND id <> $2 ${where} ORDER BY id DESC LIMIT 1`, [kind, this.#current])).rows[0] ?? null;
    return { last: await newest(''), good: await newest('AND error IS NULL') };
  }

  /** One at a time. Whatever happens is noted, and an error is told in words for the owner. */
  #run(kind: 'copy' | 'test', failed: string, work: (store: Store) => Promise<Figure | void>) {
    const store = this.#store;
    if (!store) throw new Bad('Backup is not set up.');
    const done = this.#turn.then(async () => {
      let error: string | null = null, figure;
      // Noted before it begins, so that one cut off by a crash is known, and is not tried again at once.
      const { id } = (await this.#db.query<{ id: number }>('INSERT INTO backup_run (kind, at, error) VALUES ($1, $2, $3) RETURNING id', [kind, new Date().toISOString(), `The ${kind === 'copy' ? 'backup' : 'test'} did not finish.`])).rows[0]!;
      this.#current = id;
      try { figure = await work(store); }
      catch (e) { if (!(e instanceof Bad)) console.error(e); error = e instanceof Bad ? e.message : failed; }
      await this.#db.query('UPDATE backup_run SET at = $2, error = $3, profit = $4, profit_from = $5, profit_to = $6 WHERE id = $1',
        [id, new Date().toISOString(), error, figure?.profit ?? null, figure?.from ?? null, figure?.to ?? null]).finally(() => { this.#current = 0; });
      if (error) throw new Bad(error);
      return { ok: true };
    });
    this.#turn = done.catch(() => {});
    return done;
  }

  async copy() {
    if (!await hasRecords(this.#db)) throw new Bad('There are no trucks yet, so nothing to back up.');
    return this.#run('copy', 'The backup could not be made.', async store => {
      const bytes = await makeCopy(this.#db), day = dayInIndia(Date.now()), names = [`daily/${day}.gz`, `monthly/${day.slice(0, 7)}.gz`] as const, there = await store.list();
      // The first one of a month is also that month's.
      for (const name of there.includes(names[1]) ? [names[0]] : names) await this.#keep(store, name, bytes);
      await this.#removeOld(store, ['daily', 'monthly']);
    });
  }
  async #keep(store: Store, name: string, bytes: Buffer) {
    await store.put(name, bytes);
    if (!bytes.equals(await store.get(name))) throw new Bad('The backup storage did not keep the backup.');
  }
  async #removeOld(store: Store, kinds: (keyof typeof KEEP)[]) {
    for (const kind of kinds) for (const old of (await store.list()).filter(n => n.startsWith(`${kind}/`)).sort().slice(0, -KEEP[kind])) await store.remove(old);
  }

  /** Replaces the records with those in a backup file. The file is first restored and checked apart from the app, and the records of now are kept under `before-load`. */
  load(file: Buffer, personId: number, agreed: boolean) {
    const store = this.#store;
    if (!store) throw new Bad('Backup is not set up.');
    const done = this.#turn.then(async () => {
      try {
        const { at, trucks, trips } = await aboutCopy(file), count = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;
        const made = new Date(at).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit' });
        if (!agreed) throw new Ask(`Backup of ${made}: ${count(trucks, 'truck')}, ${count(trips, 'trip')}. Replace everything in the app with it?`, 'loadOk', ['Not now', 'Replace']);
        // Made again from the checked one, so that a backup of an older version has today's tables.
        const apart = await openTestDb(this.#db, this.#place);
        let copy: Buffer;
        try {
          const figure = await restoreCopy(apart, file);
          if (await profitOf(apart, figure) !== figure.profit) throw new Bad('The profit in the backup is different. Nothing was changed.');
          copy = await makeCopy(apart);
        } finally { await apart.close(); }
        const changedUpTo = await lastChange(this.#db);
        if (await hasRecords(this.#db)) {
          const now = new Date(Date.now() + 5.5 * HOUR).toISOString().slice(0, 19).replace('T', '-').replaceAll(':', '');
          await this.#keep(store, `before-load/${now}.gz`, await makeCopy(this.#db));
          await this.#removeOld(store, ['before-load']);
        }
        await replaceRecords(this.#db, copy, personId, changedUpTo);
        return { ok: true };
      } catch (e) {
        if (e instanceof Bad || e instanceof Ask) throw e;
        console.error(e);
        throw new Bad('The backup could not be loaded. Nothing was changed.');
      }
    });
    this.#turn = done.catch(() => {});
    return done;
  }

  /** Restores the latest backup into a database of its own and compares one month's profit with what the app had. */
  async test() {
    return this.#run('test', 'The backup could not be restored.', async store => {
      const latest = latestOf(await store.list());
      if (!latest) throw new Bad('There is no backup yet.');
      const copy = await store.get(latest), db = await openTestDb(this.#db, this.#place);
      try {
        const figure = await restoreCopy(db, copy);
        if (await profitOf(db, figure) !== figure.profit) throw new Bad('The profit in the backup is different.');
        return figure;
      } finally { await db.close(); }
    });
  }

  async status() {
    if (!this.#store) return { missing: true };
    const copies = await this.#runs('copy'), tests = await this.#runs('test'), now = Date.now();
    const silent = !this.#current && now - (copies.good ? Date.parse(copies.good.at) : this.#began) > LATE_AFTER && await hasRecords(this.#db);
    return {
      missing: false, local: this.#store.local ?? false, last_copy: copies.good?.at ?? null, failed: Boolean(copies.last?.error) || silent, error: copies.last?.error ?? null,
      last_test: tests.last, test_due: Boolean(copies.good) && (!tests.good || Boolean(tests.last?.error) || now - Date.parse(tests.good.at) > TEST_EVERY)
    };
  }
}
