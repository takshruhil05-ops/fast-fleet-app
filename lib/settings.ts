// Trucks and drivers: checks what was typed and turns it into the values that are saved.
import { Ask, Bad } from './bad.ts';
import type { Db } from './db.ts';
import type { Values } from './records.ts';

type Input = Record<string, unknown>;
const text = (value: unknown) => typeof value === 'string' ? value.trim().replace(/\s+/g, ' ') : '';

function readName(input: Input, whose: string) {
  const name = text(input.name);
  if (!name || name.length > 60) throw new Bad(`Enter the ${whose}'s name, up to 60 letters.`);
  return name;
}

export function readTruck(input: Input): Values {
  const name = readName(input, 'truck'), registration = text(input.registration).toUpperCase().replace(/[ -]/g, ''), tank = text(input.fullTank);
  if (!/^(?=.*\d)[A-Z0-9]{6,12}$/.test(registration)) throw new Bad('Enter the truck\'s number as on its number plate.');
  if (input.fuel !== 'CNG' && input.fuel !== 'Diesel') throw new Bad('Choose CNG or Diesel.');
  if (tank && (!/^\d{1,4}(\.\d{1,3})?$/.test(tank) || Number(tank) === 0)) throw new Bad('Enter the full tank as a number, such as 75 or 75.5, or leave it blank.');
  return { name, registration, fuel: input.fuel, full_tank_milli: tank ? Math.round(Number(tank) * 1000) : null };
}

export function readDriver(input: Input): Values {
  const name = readName(input, 'driver'), truck = text(input.truckId);
  if (truck && !/^\d{1,9}$/.test(truck)) throw new Bad('That truck was not found.');
  return { name, truck_id: truck ? Number(truck) : null };
}

/** A new entry that looks like a saved one is asked about first. */
export async function askIfSameDriver(db: Db, name: unknown) {
  const same = (await db.query<{ name: string; truck: string | null }>(
    'SELECT d.name, t.name AS truck FROM driver d LEFT JOIN truck t ON t.id = d.truck_id WHERE lower(d.name) = lower($1) LIMIT 1', [name])).rows[0];
  if (same) throw new Ask(`${same.name} is already saved${same.truck ? ` and drives ${same.truck}` : ', with no truck now'}. Is this the same one?`);
}

export const readReason = (input: Input) => text(input.reason).slice(0, 300) || null;

export const settings = async (db: Db) => ({
  trucks: (await db.query('SELECT id, name, registration, fuel, full_tank_milli FROM truck ORDER BY id')).rows,
  drivers: (await db.query('SELECT id, name, truck_id FROM driver ORDER BY id')).rows
});
