// Photos: the files on disk, and which record each one belongs to.
import { createHash } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { readdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { Bad } from './bad.ts';
import type { Db, Queryable } from './db.ts';
import type { Input } from './read.ts';
import type { Save } from './records.ts';

export const MAX_PHOTO = 5_000_000;
const HASH = /^[0-9a-f]{64}$/, A_DAY = 24 * 3_600_000;
const NOT_FOUND = 'That photo was not found. Add it again.';

/** The folder of photo files. Each is named after its contents, so the same photo is stored once. */
export class PhotoFiles {
  #folder: string;
  constructor(folder: string) { mkdirSync(folder, { recursive: true, mode: 0o700 }); this.#folder = folder; }
  #path(hash: string) { return join(this.#folder, `${hash}.jpg`); }

  async add(bytes: Buffer) {
    if (bytes[0] !== 0xff || bytes[1] !== 0xd8 || bytes[2] !== 0xff) throw new Bad('That file is not a photo this app can keep.');
    const hash = createHash('sha256').update(bytes).digest('hex'), part = `${this.#path(hash)}.${process.hrtime.bigint()}.part`;
    await writeFile(part, bytes, { mode: 0o600 });
    await rename(part, this.#path(hash)); // so a half-written photo never carries the final name
    return hash;
  }
  async read(hash: string) {
    try { return await readFile(this.#path(hash)); } catch { throw new Bad(NOT_FOUND); }
  }
  async has(hash: string) { return stat(this.#path(hash)).then(() => true, () => false); }

  /** Removes photos that were picked in a form more than a day ago but never saved with a record. */
  async clearUnused(db: Db) {
    const kept = new Set((await db.query<{ hash: string }>('SELECT DISTINCT hash FROM photo')).rows.map(p => `${p.hash}.jpg`));
    for (const name of await readdir(this.#folder)) {
      const path = join(this.#folder, name);
      if (/^[0-9a-f]{64}\.jpg/.test(name) && !kept.has(name) && (await stat(path)).mtimeMs < Date.now() - A_DAY) await rm(path);
    }
  }
}

/** Stores a photo, not yet on any record, and says where the same photo is already used. `source` marks the file it was shrunk from,
 * because the same file shrunk on two devices gives different bytes. */
export async function addPhoto(db: Db, files: PhotoFiles, bytes: Buffer, sentSource: unknown) {
  const hash = await files.add(bytes), source = typeof sentSource === 'string' && HASH.test(sentSource) ? sentSource : hash;
  const used = (await db.query<{ used: string }>(
    `SELECT DISTINCT CASE p.record
       WHEN 'expense' THEN c.name || ', ' || coalesce(ek.name, tk.name) || ', ' || to_char(e.spent_on, 'FMDD Mon YYYY')
       WHEN 'payment' THEN 'Payment for ' || c.name || ', ' || coalesce(ek.name, tk.name) || ', ' || to_char(y.paid_on, 'FMDD Mon YYYY')
       WHEN 'diary_page' THEN 'Diary page, ' || tk.name || ', ' || t.from_place || ' to ' || t.to_place || ', ' || to_char(d.written_on, 'FMDD Mon YYYY')
       WHEN 'freight_receipt' THEN 'Freight received, ' || tk.name || ', ' || t.from_place || ' to ' || t.to_place || ', ' || to_char(r.received_on, 'FMDD Mon YYYY')
       ELSE 'Trip, ' || tk.name || ', ' || t.from_place || ' to ' || t.to_place END AS used
     FROM photo p
       LEFT JOIN payment y ON p.record = 'payment' AND y.id = p.record_id
       LEFT JOIN expense e ON e.id = CASE p.record WHEN 'expense' THEN p.record_id WHEN 'payment' THEN y.expense_id END
       LEFT JOIN category c ON c.id = e.category_id
       LEFT JOIN diary_page d ON p.record = 'diary_page' AND d.id = p.record_id
       LEFT JOIN freight_receipt r ON p.record = 'freight_receipt' AND r.id = p.record_id
       LEFT JOIN trip t ON t.id = CASE p.record WHEN 'trip' THEN p.record_id ELSE coalesce(e.trip_id, d.trip_id, r.trip_id) END
       LEFT JOIN truck tk ON tk.id = t.truck_id
       LEFT JOIN truck ek ON ek.id = e.truck_id
     WHERE NOT p.removed AND (p.hash = $1 OR p.source_hash = $2) ORDER BY used`, [hash, source])).rows.map(r => r.used);
  return { hash, source, used };
}

export type Photo = { id: number; hash: string; kind: string | null };
type PhotoRecord = 'expense' | 'payment' | 'diary_page' | 'trip' | 'freight_receipt';

/** The photos of every record of one type, by record id. */
export async function photosOf(q: Queryable, record: PhotoRecord): Promise<Map<number, Photo[]>> {
  const rows = (await q.query<Photo & { record_id: number }>('SELECT id, hash, kind, record_id FROM photo WHERE record = $1 AND NOT removed ORDER BY id', [record])).rows;
  return Map.groupBy(rows, p => p.record_id);
}

/** Adds the photos picked in a form (`photos`) to its record, and takes off the ones removed there (`gone`). `kinds` names the photos this record can have, if it tells them apart. */
export async function attachPhotos(tx: Queryable, save: Save, files: PhotoFiles, input: Input, record: PhotoRecord, recordId: number, kinds?: string[]) {
  const added = input.photos ?? [], gone = input.gone ?? [];
  if (!Array.isArray(added) || !Array.isArray(gone) || added.length > 20) throw new Bad('The photos could not be read. Up to 20 can be added at once.');
  for (const photo of added as (Input | null)[]) {
    const { hash, source, kind = null } = photo ?? {};
    if (typeof hash !== 'string' || !HASH.test(hash) || !await files.has(hash)) throw new Bad(NOT_FOUND);
    if (kinds ? typeof kind !== 'string' || !kinds.includes(kind) : kind !== null) throw new Bad('Choose what the photo shows.');
    await save({ record: 'photo', values: { hash, source_hash: typeof source === 'string' && HASH.test(source) ? source : hash, record, record_id: recordId, kind: kind as string | null } });
  }
  for (const id of gone) {
    const mine = Number.isSafeInteger(id) && (await tx.query('SELECT 1 FROM photo WHERE id = $1 AND record = $2 AND record_id = $3', [id, record, recordId])).rows[0];
    if (!mine) throw new Bad(NOT_FOUND);
    await save({ record: 'photo', id: id as number, values: { removed: true } });
  }
}
/** Whether a record has any photo now. */
export const hasPhoto = async (tx: Queryable, record: PhotoRecord, recordId: number) =>
  (await tx.query('SELECT 1 FROM photo WHERE record = $1 AND record_id = $2 AND NOT removed LIMIT 1', [record, recordId])).rows.length > 0;
