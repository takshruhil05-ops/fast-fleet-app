import { mkdirSync } from 'node:fs';
import { PGlite, type Transaction } from '@electric-sql/pglite';

export type Db = PGlite;
export type Queryable = PGlite | Transaction;

// One entry per change to the tables. Never edit an entry that has been used: add a new one below it.
const STEPS = [
  `CREATE TABLE person (
     id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
     username text NOT NULL UNIQUE,
     password text NOT NULL,
     role text NOT NULL,
     created_at timestamptz NOT NULL DEFAULT now()
   );
   CREATE TABLE session (
     token_hash text PRIMARY KEY,
     person_id integer NOT NULL REFERENCES person,
     expires_at timestamptz NOT NULL
   );`,
  `CREATE TABLE truck (
     id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
     name text NOT NULL,
     registration text NOT NULL CONSTRAINT truck_registration UNIQUE,
     fuel text NOT NULL CHECK (fuel IN ('CNG', 'Diesel')),
     full_tank_milli integer CHECK (full_tank_milli > 0) -- grams of CNG or millilitres of diesel
   );
   CREATE UNIQUE INDEX truck_name ON truck (lower(name));
   CREATE TABLE driver (
     id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
     name text NOT NULL,
     truck_id integer CONSTRAINT driver_truck UNIQUE CONSTRAINT driver_truck_exists REFERENCES truck
   );
   CREATE TABLE change (
     id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
     record text NOT NULL,
     record_id integer NOT NULL,
     old_values jsonb, -- only the fields that changed; empty when the record was first added
     new_values jsonb NOT NULL,
     reason text,
     at timestamptz NOT NULL DEFAULT now(),
     person_id integer NOT NULL REFERENCES person
   );
   CREATE INDEX change_record ON change (record, record_id);`
];

/** Opens the database in a folder, or a temporary one in memory, and brings its tables up to date. */
export async function openDb(folder?: string): Promise<Db> {
  if (folder) mkdirSync(folder, { recursive: true, mode: 0o700 });
  const db = await PGlite.create(folder);
  await db.exec('CREATE TABLE IF NOT EXISTS step (number integer PRIMARY KEY)');
  const done = (await db.query<{ n: number }>('SELECT count(*)::int AS n FROM step')).rows[0]!.n;
  for (let i = done; i < STEPS.length; i++) await db.transaction(async tx => {
    await tx.exec(STEPS[i]!);
    await tx.query('INSERT INTO step VALUES ($1)', [i + 1]);
  });
  return db;
}
