import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { DatabaseSync } from 'node:sqlite';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { carryReadings } from '../lib/carry.ts';
import { parked } from './fake-tata.ts';
import { ok, OWNER, startApp } from './helpers.ts';

/** The fuel app's own tables, with made-up readings in them. */
async function fuelApp(t: { after: (run: () => Promise<void>) => void }) {
  const folder = await mkdtemp(join(tmpdir(), 'fuel-app-')), path = join(folder, 'fuel.sqlite'), db = new DatabaseSync(path);
  t.after(async () => { db.close(); await rm(folder, { recursive: true }); });
  db.exec(`PRAGMA journal_mode = WAL;
    CREATE TABLE reading(id INTEGER PRIMARY KEY, reg TEXT NOT NULL, event TEXT NOT NULL, event_utc INTEGER NOT NULL, received INTEGER NOT NULL, last_seen INTEGER NOT NULL, odo REAL, level REAL, ignition INTEGER, speed REAL, status TEXT, lat REAL, lon REAL, raw TEXT NOT NULL);
    CREATE TABLE api_call(at INTEGER NOT NULL, kind TEXT NOT NULL, status INTEGER NOT NULL);`);
  return { path, db, add: (list: Record<string, unknown>[], stayed = 0) => { for (const v of list) {
    const at = Date.parse(`${String(v.eventDateTime).slice(0, 19)}Z`);
    db.prepare('INSERT INTO reading (reg, event, event_utc, received, last_seen, raw) VALUES (?, ?, ?, ?, ?, ?)').run('HR00T0001', String(v.eventDateTime), at, at + 60_000, at + 60_000 + stayed, JSON.stringify(v));
    db.prepare("INSERT INTO api_call VALUES (?, 'snapshots', 200)").run(at + 60_000);
  } } };
}

test('the fuel app\'s readings give an earlier trip its fuel by Tata, and carrying them again adds nothing', async t => {
  const { db, visitor } = await startApp(t), owner = visitor(), old = await fuelApp(t);
  await owner.post('/api/setup', OWNER);
  await ok(owner.post('/api/trucks', { name: 'Truck 1', registration: 'HR00T0001', fuel: 'CNG', fullTank: '90', tata: 'on' }));
  await ok(owner.put('/api/trucks/1/fuel-start', { at: '2026-01-05T08:00', odometer: '1000', quantity: '72', price: '90', mileage: '8' }));
  await ok(owner.post('/api/trips', { truckId: '1', from: 'Town A', to: 'Town B', source: 'FR8', freight: '32000', startedAt: '2026-01-05T08:00' }));
  await ok(owner.post('/api/unloading', { truckId: '1', endedAt: '2026-01-07T18:30' }));
  old.add([...parked('2026-01-05T08:00', 80, 1000), ...parked('2026-01-07T18:30', 40, 1320)]);
  assert.deepEqual(await carryReadings(db, old.path), { found: 6, added: 6, already: 0, unusable: 0 });
  const trip = (await owner.get('/api/trips')).json.trips[0];
  assert.deepEqual([trip.fuel_by, trip.fuel_milli, trip.fuel_km], ['tata', 36_000, 320]);
  const page = (await owner.get('/api/tata')).json;
  assert.deepEqual([page.readings, page.last_answer], [6, '2026-01-07T13:11:00.000Z']);

  // The fuel app went on reading meanwhile.
  old.add(parked('2026-01-08T09:00', 40, 1320), 3_600_000);
  assert.deepEqual(await carryReadings(db, old.path), { found: 9, added: 3, already: 6, unusable: 0 });
  const [last] = (await db.query("SELECT seen_at FROM tata_reading ORDER BY at DESC LIMIT 1")).rows;
  assert.equal(last!.seen_at, '2026-01-08T04:41:00.000Z');
  assert.equal((await db.query('SELECT 1 FROM tata_call')).rows.length, 9);
});
