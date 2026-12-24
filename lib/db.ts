import { mkdirSync } from 'node:fs';
import { PGlite, types, type Transaction } from '@electric-sql/pglite';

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
   CREATE INDEX change_record ON change (record, record_id);`,
  // Money is in paise.
  `CREATE TABLE trip (
     id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
     truck_id integer NOT NULL CONSTRAINT trip_truck_exists REFERENCES truck,
     driver_id integer CONSTRAINT trip_driver_exists REFERENCES driver,
     from_place text NOT NULL,
     to_place text NOT NULL,
     stops text,
     source text NOT NULL CHECK (source IN ('FR8', 'Raaho', 'Transporter')),
     freight integer NOT NULL CHECK (freight > 0),
     platform_fee integer NOT NULL CHECK (platform_fee >= 0),
     fee_kept boolean NOT NULL, -- the platform keeps its fee out of what it pays
     gst integer NOT NULL CHECK (gst >= 0),
     tds integer NOT NULL CHECK (tds >= 0),
     started_at timestamptz NOT NULL,
     ended_at timestamptz CHECK (ended_at >= started_at), -- unloaded or cancelled; empty while running
     odometer_km integer,
     due_terms date, -- when the booking says the money is due
     proof_sent date,
     proof_approved date,
     written_off integer NOT NULL DEFAULT 0 CHECK (written_off >= 0),
     write_off_reason text,
     cancel_place text, -- filled in only when the trip was cancelled
     compensation integer NOT NULL DEFAULT 0 CHECK (compensation >= 0),
     cancel_fee integer NOT NULL DEFAULT 0 CHECK (cancel_fee >= 0),
     CHECK (cancel_place IS NULL OR ended_at IS NOT NULL)
   );
   CREATE UNIQUE INDEX trip_running ON trip (truck_id) WHERE ended_at IS NULL;
   CREATE TABLE trip_line (
     id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
     trip_id integer NOT NULL CONSTRAINT trip_line_trip_exists REFERENCES trip,
     kind text NOT NULL CHECK (kind IN ('extra', 'deduction', 'cost')), -- 'cost' belongs to a cancelled trip
     amount integer NOT NULL CHECK (amount >= 0),
     reason text NOT NULL
   );
   CREATE INDEX trip_line_trip ON trip_line (trip_id);
   CREATE TABLE freight_receipt (
     id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
     trip_id integer NOT NULL CONSTRAINT freight_receipt_trip_exists REFERENCES trip,
     amount integer NOT NULL CHECK (amount >= 0),
     received_by text NOT NULL CHECK (received_by IN ('bank', 'driver')),
     received_on date NOT NULL
   );
   CREATE INDEX freight_receipt_trip ON freight_receipt (trip_id);`
];

// Times and dates are read as text, so a saved value can be compared with a typed one.
const parsers = { [types.TIMESTAMPTZ]: (value: string) => new Date(value).toISOString(), [types.DATE]: (value: string) => value };

/** Opens the database in a folder, or a temporary one in memory, and brings its tables up to date. */
export async function openDb(folder?: string): Promise<Db> {
  if (folder) mkdirSync(folder, { recursive: true, mode: 0o700 });
  const db = await PGlite.create({ ...(folder && { dataDir: folder }), parsers });
  await db.exec('CREATE TABLE IF NOT EXISTS step (number integer PRIMARY KEY)');
  const done = (await db.query<{ n: number }>('SELECT count(*)::int AS n FROM step')).rows[0]!.n;
  for (let i = done; i < STEPS.length; i++) await db.transaction(async tx => {
    await tx.exec(STEPS[i]!);
    await tx.query('INSERT INTO step VALUES ($1)', [i + 1]);
  });
  return db;
}
