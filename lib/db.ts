import { mkdirSync } from 'node:fs';
import { PGlite, types } from '@electric-sql/pglite';
import { connect } from './postgres.ts';

/** What the app needs from a database. On this Mac it is a folder, and on the server a PostgreSQL of its own. */
export type Queryable = {
  query<T = Record<string, unknown>>(sql: string, values?: unknown[]): Promise<{ rows: T[] }>;
  /** Runs several statements at once, without values. */
  exec(sql: string): Promise<unknown>;
};
/** Changes made in `transaction` are all saved or none, and one waits for the other. */
export type Db = Queryable & { transaction<T>(run: (tx: Queryable) => Promise<T>): Promise<T>; close(): Promise<void> };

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
   CREATE INDEX freight_receipt_trip ON freight_receipt (trip_id);`,
  `CREATE TABLE category (
     id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
     kind text NOT NULL CHECK (kind IN ('trip', 'truck', 'monthly')), -- 'monthly' ones are spread over time, never single expenses
     name text NOT NULL,
     hindi text,
     no_receipt boolean NOT NULL DEFAULT false -- a receipt is not normally given for this
   );
   CREATE UNIQUE INDEX category_name ON category (kind, lower(name));
   INSERT INTO category (kind, name, hindi, no_receipt) VALUES
     ('trip', 'Loading', 'लोडिंग', false), ('trip', 'Unloading', 'अनलोडिंग', false), ('trip', 'Dala charge', 'डाला', false),
     ('trip', 'Border / en-route', 'बॉर्डर', true), ('trip', 'Parking', 'पार्किंग', false), ('trip', 'Bilty', 'बिल्टी', false),
     ('trip', 'Guard', 'गार्ड', false), ('trip', 'Puncture and air', 'पंक्चर / हवा', false), ('trip', 'Bulbs', 'बल्ब', false),
     ('trip', 'Rope', 'रस्सी', false), ('trip', 'Washing', 'गाड़ी धुलाई', false), ('trip', 'Other', 'अन्य', false),
     ('truck', 'Service, filter and grease', 'सर्विस', false), ('truck', 'Mechanic and repair', 'मिस्त्री / मरम्मत', false),
     ('truck', 'Parts', 'पार्ट्स', false), ('truck', 'Tyres and rotation', 'टायर', false), ('truck', 'Other', 'अन्य', false),
     ('monthly', 'Insurance', 'बीमा', false), ('monthly', 'Permit and road tax', 'परमिट / टैक्स', false),
     ('monthly', 'Fitness and pollution certificates', 'फिटनेस / प्रदूषण', false), ('monthly', 'Loan instalment', 'लोन किस्त', false),
     ('monthly', 'Driver salary', 'ड्राइवर वेतन', false);
   CREATE TABLE expense (
     id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
     category_id integer NOT NULL REFERENCES category,
     trip_id integer REFERENCES trip,
     truck_id integer CONSTRAINT expense_truck_exists REFERENCES truck, -- only without a trip; otherwise the truck is the trip's
     counts_in text NOT NULL CHECK (counts_in IN ('trip', 'truck')), -- whose profit it lowers
     amount integer NOT NULL CHECK (amount >= 0), -- the full bill, whatever has been paid of it
     spent_on date NOT NULL,
     note text,
     no_receipt boolean NOT NULL,
     CHECK ((trip_id IS NULL) <> (truck_id IS NULL)),
     CHECK (counts_in = 'truck' OR trip_id IS NOT NULL)
   );
   CREATE INDEX expense_trip ON expense (trip_id);
   CREATE TABLE payment ( -- money paid against an expense; never a cost of its own
     id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
     expense_id integer NOT NULL REFERENCES expense,
     amount integer NOT NULL CHECK (amount >= 0),
     paid_by text NOT NULL CHECK (paid_by IN ('business', 'driver', 'unknown')),
     driver_id integer CONSTRAINT payment_driver_exists REFERENCES driver,
     paid_on date NOT NULL,
     CHECK ((paid_by = 'driver') = (driver_id IS NOT NULL))
   );
   CREATE INDEX payment_expense ON payment (expense_id);
   CREATE TABLE diary_page (
     id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
     trip_id integer NOT NULL REFERENCES trip, -- lines may belong to other trips
     driver_id integer NOT NULL CONSTRAINT diary_page_driver_exists REFERENCES driver,
     written_on date NOT NULL,
     written_total integer CHECK (written_total >= 0) -- the driver's own total, if they wrote one
   );
   CREATE TABLE diary_line ( -- the driver's words; amount and trip are kept on the record the line became
     id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
     page_id integer NOT NULL REFERENCES diary_page,
     position integer NOT NULL,
     words text,
     unclear boolean NOT NULL,
     expense_id integer UNIQUE REFERENCES expense,
     receipt_id integer UNIQUE REFERENCES freight_receipt,
     linked boolean NOT NULL, -- the receipt was saved before the page, so taking the line out leaves it alone
     waiting text CHECK (waiting IN ('fuel', 'owner', 'freight')), -- no record: refills and money to drivers are not built, or freight was unlinked
     waiting_trip_id integer REFERENCES trip,
     waiting_amount integer CHECK (waiting_amount >= 0),
     CHECK (num_nonnulls(expense_id, receipt_id, waiting) = 1),
     CHECK ((waiting IS NULL) = (waiting_trip_id IS NULL) AND (waiting IS NULL) = (waiting_amount IS NULL))
   );
   CREATE INDEX diary_line_page ON diary_line (page_id);
   CREATE TABLE photo (
     id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
     hash text NOT NULL, -- of the shrunk photo, which is also its file name
     source_hash text NOT NULL, -- of the file it was shrunk from
     record text NOT NULL,
     record_id integer NOT NULL,
     kind text,
     removed boolean NOT NULL DEFAULT false
   );
   CREATE INDEX photo_record ON photo (record, record_id);
   -- Costs of cancelled trips were trip lines until expenses existed. Who paid was never asked.
   DO $$
   DECLARE line record; made integer; paid integer; day date;
   BEGIN
     FOR line IN SELECT l.*, coalesce(t.ended_at, t.started_at) AS at, c.person_id FROM trip_line l JOIN trip t ON t.id = l.trip_id
         JOIN change c ON c.record = 'trip_line' AND c.record_id = l.id AND c.old_values IS NULL WHERE l.kind = 'cost' ORDER BY l.id LOOP
       day := (line.at AT TIME ZONE 'Asia/Kolkata')::date;
       INSERT INTO expense (category_id, trip_id, counts_in, amount, spent_on, note, no_receipt)
         VALUES ((SELECT id FROM category WHERE kind = 'trip' AND name = 'Other'), line.trip_id, 'trip', line.amount, day, line.reason, false) RETURNING id INTO made;
       INSERT INTO payment (expense_id, amount, paid_by, paid_on) VALUES (made, line.amount, 'unknown', day) RETURNING id INTO paid;
       INSERT INTO change (record, record_id, new_values, reason, person_id) VALUES
         ('expense', made, (SELECT to_jsonb(e) - 'id' FROM expense e WHERE e.id = made), 'Moved from the costs of the cancelled trip', line.person_id),
         ('payment', paid, (SELECT to_jsonb(p) - 'id' FROM payment p WHERE p.id = paid), 'Moved from the costs of the cancelled trip', line.person_id);
       DELETE FROM trip_line WHERE id = line.id;
     END LOOP;
   END $$;
   ALTER TABLE trip_line DROP CONSTRAINT trip_line_kind_check, ADD CONSTRAINT trip_line_kind_check CHECK (kind IN ('extra', 'deduction'));`,
  // Expenses became three plain groups, and a diary one total. The type and any words on an expense are kept together in `what`.
  `ALTER TABLE expense ADD COLUMN what text, ADD COLUMN diary boolean NOT NULL DEFAULT false;
   UPDATE expense e SET what = (SELECT name FROM category c WHERE c.id = e.category_id)
     || coalesce(': ' || nullif(coalesce((SELECT words FROM diary_line l WHERE l.expense_id = e.id), e.note), ''), '');
   ALTER TABLE expense DROP CONSTRAINT expense_check, DROP CONSTRAINT expense_check1, DROP CONSTRAINT expense_counts_in_check,
     DROP COLUMN category_id, DROP COLUMN note, DROP COLUMN no_receipt, ALTER COLUMN what SET NOT NULL, ALTER COLUMN diary DROP DEFAULT;
   UPDATE expense e SET truck_id = t.truck_id FROM trip t WHERE t.id = e.trip_id AND e.counts_in = 'truck';
   ALTER TABLE expense ADD CONSTRAINT expense_belongs CHECK (CASE counts_in
       WHEN 'trip' THEN trip_id IS NOT NULL AND truck_id IS NULL
       WHEN 'truck' THEN truck_id IS NOT NULL -- its trip, if any, only notes where the truck was
       WHEN 'other' THEN trip_id IS NULL AND truck_id IS NULL
       ELSE false END), -- 'other' belongs to the whole business
     ADD CONSTRAINT expense_diary CHECK (NOT diary OR counts_in = 'trip');
   DROP TABLE category;
   -- The lines of a page that the driver paid in cash become that trip's diary total. The page keeps each line's words and amount.
   ALTER TABLE diary_line DROP CONSTRAINT diary_line_expense_id_fkey, ADD COLUMN what text, ADD COLUMN amount integer;
   UPDATE diary_line l SET what = e.what, amount = e.amount FROM expense e WHERE e.id = l.expense_id;
   DO $$
   DECLARE page record;
   BEGIN
     FOR page IN SELECT min(e.id) AS keep, array_agg(e.id) AS ids, sum(e.amount)::integer AS total
         FROM diary_line l JOIN diary_page d ON d.id = l.page_id JOIN expense e ON e.id = l.expense_id
         WHERE e.counts_in = 'trip' AND (SELECT count(*) = 1 AND bool_and(p.amount = e.amount AND p.driver_id IS NOT DISTINCT FROM d.driver_id) FROM payment p WHERE p.expense_id = e.id)
         GROUP BY l.page_id, e.trip_id LOOP
       INSERT INTO change (record, record_id, old_values, new_values, reason, person_id)
         SELECT 'expense', e.id, jsonb_build_object('what', e.what, 'amount', e.amount, 'diary', false), jsonb_build_object('what', 'Diary total', 'amount', page.total, 'diary', true),
           'The lines of the diary page were added into one total', (SELECT person_id FROM change WHERE record = 'expense' AND record_id = e.id ORDER BY id DESC LIMIT 1)
         FROM expense e WHERE e.id = page.keep;
       UPDATE expense SET what = 'Diary total', amount = page.total, diary = true WHERE id = page.keep;
       INSERT INTO change (record, record_id, old_values, new_values, reason, person_id)
         SELECT 'payment', p.id, jsonb_build_object('amount', p.amount), jsonb_build_object('amount', CASE WHEN p.expense_id = page.keep THEN page.total ELSE 0 END),
           'The lines of the diary page were added into one total', (SELECT person_id FROM change WHERE record = 'payment' AND record_id = p.id ORDER BY id DESC LIMIT 1)
         FROM payment p WHERE p.expense_id = ANY(page.ids);
       INSERT INTO change (record, record_id, old_values, new_values, reason, person_id)
         SELECT 'expense', e.id, jsonb_build_object('amount', e.amount), jsonb_build_object('amount', 0),
           'Added into the diary total, expense ' || page.keep, (SELECT person_id FROM change WHERE record = 'expense' AND record_id = e.id ORDER BY id DESC LIMIT 1)
         FROM expense e WHERE e.id = ANY(page.ids) AND e.id <> page.keep;
       UPDATE payment SET amount = page.total WHERE expense_id = page.keep;
       DELETE FROM payment WHERE expense_id = ANY(page.ids) AND expense_id <> page.keep;
       DELETE FROM expense WHERE id = ANY(page.ids) AND id <> page.keep;
     END LOOP;
   END $$;
   -- Nothing reads these any more. They keep what was entered while pages had lines and photos.
   ALTER TABLE diary_page RENAME TO old_diary_page;
   ALTER TABLE diary_line RENAME TO old_diary_line;
   ALTER TABLE photo RENAME TO old_photo;`,
  // Fuel is in thousandths: grams of CNG or millilitres of diesel.
  `CREATE TABLE fuel_start ( -- what was known about a truck when its fuel records begin
     id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
     truck_id integer NOT NULL UNIQUE CONSTRAINT fuel_start_truck_exists REFERENCES truck,
     at timestamptz NOT NULL,
     odometer_km integer NOT NULL,
     quantity_milli integer NOT NULL CHECK (quantity_milli >= 0),
     "full" boolean NOT NULL, -- so the next full refill shows the real mileage
     price integer NOT NULL CHECK (price > 0), -- for one kg or litre
     rough_m_per_unit integer NOT NULL CHECK (rough_m_per_unit > 0) -- metres for one kg or litre, used until a real mileage is known
   );
   CREATE TABLE refill ( -- cash only; a trip is charged for the fuel it used
     id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
     truck_id integer NOT NULL CONSTRAINT refill_truck_exists REFERENCES truck,
     filled_at timestamptz NOT NULL,
     quantity_milli integer NOT NULL CHECK (quantity_milli >= 0), -- 0 when it was taken out
     pump_amount integer NOT NULL CHECK (pump_amount >= 0),
     paid_amount integer NOT NULL CHECK (paid_amount >= 0),
     "full" boolean NOT NULL,
     odometer_km integer,
     paid_by text NOT NULL CHECK (paid_by IN ('business', 'driver', 'unknown')),
     driver_id integer CONSTRAINT refill_driver_exists REFERENCES driver,
     CHECK ((paid_by = 'driver') = (driver_id IS NOT NULL))
   );
   CREATE INDEX refill_truck ON refill (truck_id);
   -- Worked out from the refills and odometers, and saved so that the history keeps every earlier figure.
   ALTER TABLE trip ADD COLUMN fuel_milli integer, ADD COLUMN fuel_cost integer, ADD COLUMN fuel_km integer,
     ADD COLUMN fuel_state text CHECK (fuel_state IN ('real', 'estimated', 'odometer', 'before')); -- empty while the truck has no starting fuel`,
  `CREATE TABLE statement ( -- one uploaded FASTag statement
     id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
     covers_from timestamptz NOT NULL, -- the first and last entry the bank had processed
     covers_to timestamptz NOT NULL
   );
   CREATE TABLE top_up ( -- money moved into the FASTag pool; never a cost
     id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
     bank_id text NOT NULL UNIQUE,
     at timestamptz NOT NULL,
     amount integer NOT NULL CHECK (amount > 0)
   );
   CREATE TABLE fastag ( -- which truck a tag belongs to; without a truck and not outside, nobody has said yet
     id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
     tag text NOT NULL,
     vehicle text NOT NULL, -- the number in the statement
     truck_id integer CONSTRAINT fastag_truck_exists REFERENCES truck,
     outside boolean NOT NULL, -- shares the pool but is not part of the business
     UNIQUE (tag, vehicle),
     CHECK (NOT (outside AND truck_id IS NOT NULL))
   );
   CREATE TABLE toll (
     id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
     bank_id text NOT NULL UNIQUE,
     fastag_id integer REFERENCES fastag, -- empty when the statement names no vehicle
     kind text NOT NULL CHECK (kind IN ('toll', 'adjustment', 'refund', 'unclear', 'ignored')), -- 'unclear' until a person decides; 'ignored' was not a cost
     unfamiliar boolean NOT NULL, -- came with wording the app does not know, so its kind is a person's answer
     wording text NOT NULL,
     at timestamptz NOT NULL, -- when the truck passed, not when the bank processed it
     plaza text,
     amount integer NOT NULL CHECK (amount >= 0),
     truck_id integer CONSTRAINT toll_truck_exists REFERENCES truck,
     trip_id integer REFERENCES trip, -- with a truck and no trip, the toll is the truck's own cost
     auto_trip_id integer REFERENCES trip, -- what the times alone say
     to_check text CHECK (to_check IN ('change', 'none', 'moved')), -- why a person should look; empty when nobody needs to
     settled text, -- filled in when a person decided: what the trips looked like then
     CHECK (truck_id IS NOT NULL OR trip_id IS NULL)
   );
   CREATE INDEX toll_truck ON toll (truck_id);
   CREATE INDEX toll_trip ON toll (trip_id);
   -- Worked out from the tolls, and saved so that the history keeps every earlier figure.
   ALTER TABLE trip ADD COLUMN tolls integer NOT NULL DEFAULT 0;`,
  `-- A tag typed in by a person has a blank vehicle until a statement names one. A removed tag keeps its tolls.
   ALTER TABLE fastag ADD COLUMN removed boolean NOT NULL DEFAULT false;`,
  `ALTER TABLE trip ADD COLUMN bhatta integer CHECK (bhatta >= 0), -- driver pay for the trip; empty until someone enters it
     ADD COLUMN closed_at timestamptz,
     ADD COLUMN profit integer, -- saved from closing on, so that the history keeps every earlier figure
     ADD CONSTRAINT trip_closed CHECK (closed_at IS NULL OR (ended_at IS NOT NULL AND cancel_place IS NULL AND profit IS NOT NULL));`,
  `CREATE TABLE tata_reading ( -- the latest reading Tata had each time it was asked; Tata keeps no history
     id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
     registration text NOT NULL,
     at timestamptz NOT NULL,
     received_at timestamptz NOT NULL,
     seen_at timestamptz NOT NULL, -- when Tata last sent this same reading
     level double precision, -- a gauge in units of the capacity, not kilograms; empty when Tata had no data
     capacity double precision,
     odometer_km integer,
     ignition boolean,
     speed double precision,
     UNIQUE (registration, at)
   );
   CREATE TABLE tata_call ( -- every request made, to stay inside Tata's hourly limit
     at timestamptz NOT NULL DEFAULT now(),
     status integer NOT NULL, -- 0 when no answer came
     login boolean NOT NULL DEFAULT false
   );
   CREATE INDEX tata_call_at ON tata_call (at);
   ALTER TABLE truck ADD COLUMN tata_from timestamptz; -- when Tata was turned on; empty while it is off
   ALTER TABLE trip ADD COLUMN tata boolean NOT NULL DEFAULT false, -- its truck was on Tata when the trip was entered
     ADD COLUMN fuel_by text CHECK (fuel_by IN ('tata', 'mileage')); -- what the fuel figure was worked out from
   UPDATE trip SET fuel_by = 'mileage' WHERE fuel_milli IS NOT NULL;
   ALTER TABLE change ALTER COLUMN person_id DROP NOT NULL; -- empty when the app did it by itself`,
  `ALTER TABLE truck ADD COLUMN tata_until timestamptz; -- when Tata was turned off again; empty while it is on. What it saw before then still counts`,
  `ALTER TABLE truck ADD COLUMN bhatta integer CHECK (bhatta >= 0), -- driver pay for each trip and each month; empty until someone enters it, and 0 means none
     ADD COLUMN salary integer CHECK (salary >= 0);
   CREATE TABLE salary ( -- one driver's salary for a month on one truck; it lowers that truck's monthly profit
     id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
     driver_id integer NOT NULL REFERENCES driver,
     truck_id integer NOT NULL REFERENCES truck,
     earned_on date NOT NULL, -- the last day of the month
     amount integer NOT NULL CHECK (amount >= 0),
     UNIQUE (driver_id, truck_id, earned_on)
   );
   CREATE TABLE driver_money ( -- money the owner sent a driver; never a cost
     id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
     driver_id integer NOT NULL CONSTRAINT driver_money_driver_exists REFERENCES driver,
     amount integer NOT NULL CHECK (amount >= 0),
     sent_on date NOT NULL
   );
   CREATE INDEX driver_money_driver ON driver_money (driver_id);`,
  `ALTER TABLE salary ADD COLUMN days integer CHECK (days > 0); -- how many days of the month it is for`,
  `CREATE TABLE monthly_cost ( -- a cost that builds up day by day, such as insurance or a loan
     id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
     truck_id integer CONSTRAINT monthly_cost_truck_exists REFERENCES truck, -- empty when all trucks share it
     kind text NOT NULL,
     what text, -- the owner's words, for a kind that says little by itself
     every text NOT NULL CHECK (every IN ('month', 'period')),
     amount integer NOT NULL, -- for each month, or for the whole period; below zero for a refund, and 0 when it was taken out
     starts_on date NOT NULL,
     ends_on date CHECK (ends_on >= starts_on), -- a cost for every month without one goes on
     CHECK (every = 'month' OR ends_on IS NOT NULL)
   );`,
  `CREATE TABLE idle_period ( -- time without a load; it says when the next trip begins, and the costs in it are the truck's
     id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
     truck_id integer NOT NULL CONSTRAINT idle_truck_exists REFERENCES truck,
     started_at timestamptz NOT NULL,
     ended_at timestamptz CHECK (ended_at >= started_at) -- empty while the truck is idle; the same as the start when it was taken out
   );
   CREATE UNIQUE INDEX idle_now ON idle_period (truck_id) WHERE ended_at IS NULL;`,
  `CREATE TABLE review_limits ( -- one row, from the first time the owner changes a limit; what each means is in limit-rules.js
     id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
     "refillRise" integer NOT NULL, "billPercent" integer NOT NULL, "firstBillPercent" integer NOT NULL, "lossPercent" integer NOT NULL, "fastPercent" integer NOT NULL,
     "mileagePercent" integer NOT NULL, "silentKm" integer NOT NULL, "silentMinutes" integer NOT NULL, "silentHours" integer NOT NULL, "pumpGap" integer NOT NULL,
     "pricePercent" integer NOT NULL, "sameDays" integer NOT NULL, "tollMinutes" integer NOT NULL, "sameTollMinutes" integer NOT NULL, "statementDays" integer NOT NULL,
     "proofDays" integer NOT NULL, "diaryDays" integer NOT NULL, "tripDays" integer NOT NULL, "stillDays" integer NOT NULL
   );
   CREATE TABLE review_check ( -- something on Needs review that a person looked at and found to be fine
     id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
     item text NOT NULL,
     figures text NOT NULL, -- the item returns when these change
     title text NOT NULL, -- as it was shown
     words text NOT NULL,
     note text,
     checked_at timestamptz NOT NULL,
     CONSTRAINT review_check_once UNIQUE (item, figures)
   );
   CREATE TABLE tata_thinned ( -- up to when a truck's readings were thinned, so that nothing is judged by the few that are left
     registration text PRIMARY KEY,
     before timestamptz NOT NULL
   );`,
  `CREATE TABLE deleted_record ( -- what a person deleted. The rows left their own tables, so nothing counts them, and wait here to be put back
     id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
     record text NOT NULL,
     record_id integer NOT NULL,
     title text NOT NULL,
     about text,
     amount integer,
     contents jsonb, -- the rows as they were; empty once erased for good, when only a note is left
     reason text,
     deleted_at timestamptz NOT NULL DEFAULT now(),
     person_id integer NOT NULL REFERENCES person,
     erased_at timestamptz,
     erase_reason text,
     erased_by integer REFERENCES person
   );
   -- The trial diary lines keep what they say, but must not hold on to a trip or receipt that is deleted.
   ALTER TABLE old_diary_page DROP CONSTRAINT IF EXISTS diary_page_trip_id_fkey;
   ALTER TABLE old_diary_line DROP CONSTRAINT IF EXISTS diary_line_waiting_trip_id_fkey, DROP CONSTRAINT IF EXISTS diary_line_receipt_id_fkey;`,
  `ALTER TABLE monthly_cost ADD COLUMN paid_on date; -- when it first left the bank; empty when that is the day it starts`,
  `CREATE TABLE paper ( -- something of a truck that expires; what each kind is called is in paper-rules.js
     id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
     truck_id integer NOT NULL CONSTRAINT paper_truck_exists REFERENCES truck,
     kind text NOT NULL,
     what text, -- the owner's words, only for a kind that says little by itself
     expires_on date, -- its last good day; without one there is no reminder
     active boolean NOT NULL, -- false when the owner turned it off
     remind_days integer NOT NULL CHECK (remind_days > 0), -- days before expiry
     red_days integer NOT NULL CHECK (red_days BETWEEN 0 AND remind_days)
   );
   CREATE UNIQUE INDEX paper_once ON paper (truck_id, kind, lower(coalesce(what, '')));`,
  `CREATE TABLE opening ( -- one row, from the day the owner chooses when the records begin
     id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
     starts_on date NOT NULL CHECK (extract(day FROM starts_on) = 1),
     fastag_balance integer -- as that day began; empty until someone enters it
   );
   CREATE TABLE driver_opening ( -- what a driver was owed when the records began
     id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
     driver_id integer NOT NULL UNIQUE CONSTRAINT driver_opening_driver_exists REFERENCES driver,
     owed integer NOT NULL, -- below zero, the driver held the owner's money
     as_of date NOT NULL -- everything before this day is already in it
   );
   CREATE TABLE old_money ( -- freight and bills from before the start that were still unpaid; never profit or a cost
     id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
     kind text NOT NULL CHECK (kind IN ('freight', 'bill')),
     what text, -- the owner's words; a load may have only its source
     source text,
     amount integer NOT NULL CHECK (amount > 0), -- what was still unpaid
     due_on date,
     written_off integer NOT NULL DEFAULT 0 CHECK (written_off >= 0),
     write_off_reason text,
     CHECK (CASE kind WHEN 'freight' THEN source IS NOT NULL ELSE what IS NOT NULL AND source IS NULL AND written_off = 0 END)
   );
   CREATE TABLE old_payment ( -- money that came for old freight, or was paid on an old bill
     id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
     old_money_id integer NOT NULL REFERENCES old_money,
     amount integer NOT NULL CHECK (amount > 0),
     driver_id integer CONSTRAINT old_payment_driver_exists REFERENCES driver, -- empty when it went through the bank
     paid_on date NOT NULL
   );
   CREATE INDEX old_payment_of ON old_payment (old_money_id);`,
  `ALTER TABLE toll ADD COLUMN processed_at timestamptz; -- when the bank took the money; empty for tolls saved before this was kept`,
  `CREATE TABLE backup_run ( -- each backup made, and each test of one. It is not in the backups themselves
     id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
     kind text NOT NULL CHECK (kind IN ('copy', 'test')),
     at timestamptz NOT NULL,
     error text, -- empty when it went well
     profit integer, profit_from date, profit_to date -- what a test compared
   );`,
  `ALTER TABLE opening ADD COLUMN matched_month date; -- the first full month, once the owner found that it matches the old way of working`,
  `-- Which API key of Tata a reading or request belongs to, as a code that gives nothing away. Empty from before there could be several.
   ALTER TABLE tata_reading ADD COLUMN source text;
   ALTER TABLE tata_call ADD COLUMN source text;`
];

// Times and dates are read as text, so a saved value can be compared with a typed one.
const parsers = { [types.TIMESTAMPTZ]: (value: string) => new Date(value).toISOString(), [types.DATE]: (value: string) => value };

/** Where the records are: a folder on this computer, or the address of a PostgreSQL with the certificate it is known by. Without either, a temporary database in memory. */
export type Place = { folder?: string; url?: string; ca?: string };

/** Opens the database as it is. Most code wants `openDb`. `refuseIfOpen` is for a server's database that a running app may have. */
export async function openPlace({ folder, url, ca }: Place = {}, { refuseIfOpen = false } = {}): Promise<Db> {
  if (url) return connect(url, { ca, refuseIfOpen });
  if (folder) mkdirSync(folder, { recursive: true, mode: 0o700 });
  return PGlite.create({ ...(folder && { dataDir: folder }), parsers });
}
/** How many steps the tables of this version have. */
export const LAST_STEP = STEPS.length;
/** Brings the tables up to date, or up to an earlier step to receive a copy made then. */
export async function bringUpTo(db: Db, step = LAST_STEP) {
  await db.exec('CREATE TABLE IF NOT EXISTS step (number integer PRIMARY KEY)');
  const done = (await db.query<{ n: number }>('SELECT count(*)::int AS n FROM step')).rows[0]!.n;
  for (let i = done; i < step; i++) await db.transaction(async tx => {
    await tx.exec(STEPS[i]!);
    await tx.query('INSERT INTO step VALUES ($1)', [i + 1]);
  });
}
/** Opens the database and brings its tables up to date. */
export async function openDb(place?: Place) {
  const db = await openPlace(place);
  try { await bringUpTo(db); } catch (e) { await db.close(); throw e; }
  return db;
}

/** An empty database apart from the records, gone once it is closed. It is in memory, or beside `db` on its server: the one in memory needs more of it than a small server has. */
export async function openTestDb(db: Db, { url, ca }: Place = {}): Promise<Db> {
  if (!url) return openPlace();
  const address = new URL(url), name = `${address.pathname.slice(1)}_backup_test`, drop = () => db.exec(`DROP DATABASE IF EXISTS "${name}"`);
  address.pathname = name;
  await drop(); // one that a stopped test left behind
  await db.exec(`CREATE DATABASE "${name}"`);
  try {
    const made = await openPlace({ url: address.href, ca });
    return { ...made, close: async () => { await made.close(); await drop(); } };
  } catch (e) { await drop(); throw e; }
}
