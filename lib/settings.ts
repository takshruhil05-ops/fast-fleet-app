// Trucks and drivers: checks what was typed, then saves it.
import { Ask, Bad } from './bad.ts';
import type { Db, Queryable } from './db.ts';
import { addSalaries } from './drivers.ts';
import { giveTagsByNumber, updateTolls } from './fastag.ts';
import { updateFuel } from './fuel.ts';
import { LIMITS, USUAL } from './limit-rules.js';
import { loadLimits } from './limits.ts';
import type { Person } from './people.ts';
import { readMoney, readReason, text, thisMinute, type Input } from './read.ts';
import { history, latestChanges, refuseOldForm, transact, type Values } from './records.ts';

function readName(input: Input, whose: string) {
  const name = text(input.name);
  if (!name || name.length > 60) throw new Bad(`Enter the ${whose}'s name.`);
  return name;
}

function readTruck(input: Input) {
  const name = readName(input, 'truck'), registration = text(input.registration).toUpperCase().replace(/[ -]/g, ''), tank = text(input.fullTank);
  if (!/^(?=.*\d)[A-Z0-9]{6,12}$/.test(registration)) throw new Bad('Enter the truck\'s number as on its number plate.');
  if (input.fuel !== 'CNG' && input.fuel !== 'Diesel') throw new Bad('Choose CNG or Diesel.');
  if (tank && (!/^\d{1,4}(\.\d{1,3})?$/.test(tank) || Number(tank) === 0)) throw new Bad('Enter the full tank as a number, such as 75 or 75.5, or leave it blank.');
  return { name, registration, fuel: input.fuel, full_tank_milli: tank ? Math.round(Number(tank) * 1000) : null };
}

function readDriver(input: Input): Values {
  const name = readName(input, 'driver'), truck = text(input.truckId);
  if (truck && !/^\d{1,9}$/.test(truck)) throw new Bad('That truck was not found.');
  return { name, truck_id: truck ? Number(truck) : null };
}

/** A new entry that looks like a saved one is asked about first. */
async function askIfSameDriver(q: Queryable, name: unknown) {
  const same = (await q.query<{ name: string; truck: string | null }>(
    'SELECT d.name, t.name AS truck FROM driver d LEFT JOIN truck t ON t.id = d.truck_id WHERE lower(d.name) = lower($1) LIMIT 1', [name])).rows[0];
  if (same) throw new Ask(`${same.name} is already saved${same.truck ? ` and drives ${same.truck}` : ', with no truck now'}. Is this the same one?`, 'notSame', ['Yes, do not add', 'No, add it']);
}

export const saveTruck = (db: Db, person: Person, input: Input, id?: number) => transact(db, person, input, async (tx, save) => {
  await addSalaries(tx, save);
  const old = (await tx.query<{ bhatta: number | null; salary: number | null; registration: string; full_tank_milli: number | null; fuel: string; tata_from: string | null; tata_until: string | null }>('SELECT bhatta, salary, registration, fuel, full_tank_milli, tata_from, tata_until FROM truck WHERE id = $1', [id])).rows[0];
  const from = old?.tata_from ?? null;
  const tata = input.tata ? { tata_from: from ?? thisMinute(), tata_until: null } : { tata_from: from, tata_until: from && (old!.tata_until ?? thisMinute()) };
  const pay = { // a form opened before these boxes existed leaves them alone
    bhatta: input.bhatta === undefined ? old?.bhatta ?? null : readMoney(input.bhatta, 'the driver bhatta'),
    salary: input.salary === undefined ? old?.salary ?? null : readMoney(input.salary, 'the driver salary')
  };
  const values = { ...readTruck(input), ...tata, ...pay };
  const saved = await save({ record: 'truck', id, values, reason: readReason(input) });
  if (old?.registration !== values.registration) await giveTagsByNumber(tx, save, saved.id, values.registration);
  // The number finds the truck's Tata readings, and the full tank turns the gauge into kilograms.
  if (old && (['registration', 'fuel', 'full_tank_milli', 'tata_from', 'tata_until'] as const).some(key => old[key] !== values[key])) await updateFuel(tx, save, saved.id, 'the truck was changed in Settings');
  return saved;
});

export const saveDriver = (db: Db, person: Person, input: Input, id?: number) => transact(db, person, input, async (tx, save) => {
  await addSalaries(tx, save);
  const values = readDriver(input);
  if (id === undefined && input.notSame !== true) await askIfSameDriver(tx, values.name);
  return save({ record: 'driver', id, values, reason: readReason(input) });
});

const limitsRow = async (q: Queryable) => (await q.query<{ id: number }>('SELECT id FROM review_limits ORDER BY id LIMIT 1')).rows[0];
const limitsVersion = async (q: Queryable) => (await latestChanges(q, ['review_limits']))('review_limits', (await limitsRow(q))?.id ?? 0);
export const limitsHistory = async (db: Db) => { const row = await limitsRow(db); return row ? history(db, 'review_limits', row.id) : []; };
/** Changes the limits behind Needs review. What the app worked out with the old ones follows. */
export const saveLimits = (db: Db, person: Person, input: Input) => transact(db, person, input, async (tx, save) => {
  const old = await loadLimits(tx), limits = { ...old };
  refuseOldForm(input.version, await limitsVersion(tx));
  for (const name of Object.keys(LIMITS) as (keyof typeof LIMITS)[]) {
    const [label, unit, , least, most] = LIMITS[name], typed = text(input[name]);
    if (input[name] === undefined) continue; // a form opened before this limit existed leaves it alone
    if (!/^\d{1,4}$/.test(typed) || Number(typed) < least || Number(typed) > most) throw new Bad(`${label}: enter a whole number from ${least} to ${most} ${unit}.`);
    limits[name] = Number(typed);
  }
  // The usual limits come first, so the history shows what a change replaced.
  const { id } = await limitsRow(tx) ?? await save({ record: 'review_limits', values: USUAL, reason: 'The usual limits' });
  await save({ record: 'review_limits', id, values: limits, reason: readReason(input) });
  for (const truck of (await tx.query<{ id: number }>('SELECT id FROM truck ORDER BY id')).rows) {
    if (limits.refillRise !== old.refillRise) await updateFuel(tx, save, truck.id, 'a limit was changed in Settings');
    if (limits.tollMinutes !== old.tollMinutes) await updateTolls(tx, save, truck.id, 'a limit was changed in Settings');
  }
  return { id };
});

export const settings = async (db: Db) => ({
  limits: await loadLimits(db), limits_version: await limitsVersion(db),
  trucks: (await db.query('SELECT id, name, registration, fuel, full_tank_milli, bhatta, salary, tata_from, tata_until, tata_from IS NOT NULL AND tata_until IS NULL AS tata FROM truck ORDER BY id')).rows,
  drivers: (await db.query('SELECT id, name, truck_id FROM driver ORDER BY id')).rows
});
