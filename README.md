# Fast Fleet

Trip and truck profit for one trucking business. What it does is decided in `../02-Build Spec.md`; how it is built in `../docs/how-to-build.md`.

## Start
Double-click `start.command` and keep its window open. The page opens at http://localhost:4320. The first time, it asks you to create the owner login.

The older fuel app in `../fuel-app` keeps running on port 4310. The two share nothing.

## Data
Everything is in `data/`, which never goes into git: `data/db` is the database and `data/db-photos` the photos. A copy needs both. Nothing is backed up yet, so do not rely on it for real records until hosting and backups are built. There is no "forgot password" screen yet.

## For builders
- `npm test` checks types and runs every test. A new machine first needs `npm ci` and `npx playwright install chromium --only-shell`.
- Turn on the commit check in a new copy: `git config core.hooksPath .githooks`. It blocks private data, then runs `npm test`. Made-up truck numbers use district 00, such as `HR00T0001`.
- `test/screens.ts` is the shared script for screens: `screenTest(name, ...)` runs once at phone and once at computer size, and `look('name')` saves a picture in `screenshots/`.
- `lib/records.ts` is the only place that changes a saved record, because it also writes the change history. The one exception is a step in `lib/db.ts` that moves saved records to a new table; it writes the history itself.
- `lib/db.ts` holds the tables. Add a new step at the end; never edit one that has been used.
- `lib/trip-money.js` works out the platform fee, still due and due date, with no database or page code. The pages use the same file. `lib/trips.ts` checks and saves trips, receipts, extras and deductions.
- `lib/expense-rules.js` works out what is left on a bill, a diary page's totals and which trip a date belongs to. The pages use the same file.
- `lib/expenses.ts` saves expenses and the payments made for them. The full bill is the cost; a payment never is. An expense with a trip takes its truck from the trip, and `counts_in` says whose profit it lowers.
- `lib/diary.ts` saves diary pages. Each line becomes an expense or a freight receipt, which holds the amount and trip; the line holds the driver's words. Fuel and owner's-money lines wait on the page (`diary_line.waiting`) until refills and driver balances are built.
- `lib/photos.ts` keeps photo files, named after their contents, and links them to records. The page shrinks a photo before sending it (`public/photos.js`).
- `lib/read.ts` reads typed amounts, dates and times. Money is in paise; times are saved in UTC and typed in Indian time.
- `lib/people.ts` says what each kind of login may do. Every web request names the permission it needs.

Settings: `PORT`, `FAST_FLEET_DATA` (database folder; photos go beside it in a folder ending `-photos`), `FAST_FLEET_SETUP=1` (lets the first visitor create the owner login; only for this Mac).
