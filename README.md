# Fast Fleet

Trip and truck profit for one trucking business. What it does is decided in `../02-Build Spec.md`; how it is built in `../docs/how-to-build.md`.

## Start
Double-click `start.command` and keep its window open. The page opens at http://localhost:4320. The first time, it asks you to create the owner login.

The older fuel app in `../fuel-app` keeps running on port 4310. The two share nothing.

To try the Tata screens and Needs review with made-up trucks, double-click `try-tata.command`. It opens http://127.0.0.1:4330/try already logged in, saves nothing, and never contacts the real Tata.

## Data
Everything is in `data/`, which never goes into git (`data/db-photos`, if it is there, is left from when the app kept photos). Nothing is backed up yet, so do not rely on it for real records until hosting and backups are built. There is no "forgot password" screen yet.

## For builders
- `npm test` checks types and runs every test. A new machine first needs `npm ci` and `npx playwright install chromium --only-shell`.
- Turn on the commit check in a new copy: `git config core.hooksPath .githooks`. It blocks private data, then runs `npm test`. Made-up truck numbers use district 00, such as `HR00T0001`.
- `test/screens.ts` is the shared script for screens: `screenTest(name, ...)` runs once at phone and once at computer size, and `look('name')` saves a picture in `screenshots/`.
- `lib/records.ts` is the only place that changes a saved record, because it also writes the change history. The exceptions are steps in `lib/db.ts`: one that moves saved records to a new table writes the history itself, and one that fills in a new column says nothing a person entered.
- `lib/db.ts` holds the tables. Add a new step at the end; never edit one that has been used.
- `lib/trip-money.js` works out the platform fee, still due, due date, profit and what a trip still needs before it can close, with no database or page code. The pages use the same file. `lib/trips.ts` checks and saves trips, receipts, extras and deductions.
- An amount nobody has entered is never guessed: it is left out of the profit, and `missing` names it. Closing is a button, offered only when `missing` is empty. Checks that stop closing belong in `stillMissing`.
- `trip.profit` is saved when a trip closes. After any change to a trip, extra, deduction or expense, `transact` runs `updateProfits` (`lib/profit.ts`) once, so the history keeps the old figure. A cost kept in a new table must be named in `profitCause` (`lib/records.ts`) and added in `lib/profit.ts`. A closed trip never goes back to running.
- `bhatta` on a trip is its driver pay; blank means not entered and 0 means none. The same goes for `bhatta` and `salary` on a truck, which fill in new trips and months. Unloading adds the truck's bhatta; cancelling does not.
- `lib/driver-rules.js` works out a driver's running balance and the days each month belongs to each truck, with no database or page code. The pages use the same file. `lib/drivers.ts` gathers the lines. Only salaries and money sent are saved there: bhatta, freight collected and what a driver paid for are read from their own records, so nothing is typed twice.
- `addSalaries` adds the salary of each month whose last day has come. No timer runs it: it runs before a balance is read and before a truck or driver changes in Settings, so a finished month keeps the salary it had. Anything new that reads `salary` must run it first. The days on each truck come from the change history of the driver, so a move counts from the day it was typed.
- Changing a trip's driver also moves what the old driver paid for on that trip (`movePayments` in `lib/trips.ts`).
- `lib/expense-rules.js` works out what is left on a bill, the three expense groups and which trip a date belongs to. The pages use the same file.
- `lib/expenses.ts` saves expenses and the payments made for them. The full bill is the cost; a payment never is. `counts_in` is the group: `trip`, `truck` or `other`. A trip expense takes its truck from the trip; a truck expense has its own, and its trip only notes where the truck was. A diary total is a trip expense with `diary` set.
- `lib/fuel-rules.ts` works out fuel by mileage, the average price in the tank and the checks on a refill, with no database or page code. Fuel is in thousandths (grams or millilitres), money in paise.
- `lib/fuel.ts` saves refills and each truck's starting fuel. After any change to a refill, starting fuel or trip, `updateFuel` works out that truck's trips again and saves `fuel_milli`, `fuel_cost`, `fuel_km` and `fuel_state` on them, so the history keeps the old figures. A refill is cash only: it never counts as a trip cost. Quantity 0 means a refill was taken out.
- A trip goes by Tata when its truck was on Tata as the trip was entered (`trip.tata`) and there are good readings near its start and end; otherwise the whole trip goes by mileage. `fuel_by` says which.
- `lib/cost-rules.js` spreads monthly and yearly costs over days, with no database or page code. The pages use the same file. Every month weighs the same, so a year of insurance is a twelfth each month; a cost for every month counts whole months. Any split of the dates adds up to the whole. `lib/costs.ts` saves them. Driver salary is not one of them: it comes from the truck's setting.
- `lib/truck-profit.ts` works out a truck's profit between two dates, with no database or page code. `lib/home.ts` gathers the records for it each time Home asks, and saves nothing. A trip counts in full on the day it ended. A finished month uses the salaries saved in it, and the current one the setting. Shared costs and other expenses are split by the number of trucks in Settings.
- Idle costs are the fuel in `idle` from `ledger`, and tolls with a truck and no trip. Tolls waiting to be checked from before the truck's first trip are left out. Fuel counts on the day of the odometer reading that showed it, so fuel used while a truck still stands idle appears once the next reading comes.
- Needs review: each kind of record lists its own items (`fuelItems`, `tollItems`, `expenseItems`, and `tripItems` in `lib/home.ts`), all made with `reviewItem` (`lib/review-items.ts`). Items are worked out each time and never saved, so putting the record right clears them. `stops` keeps the trips in `trip_ids` from closing; without a list, `lib/review.ts` takes the trips the truck was on at the time.
- "Checked, it's fine" saves the item's `id` and `figures` in `review_check`. The item stays away while both are the same, so `figures` holds only what a person's answer rests on: a new reading or an unrelated edit must not change it.
- `lib/limit-rules.js` holds every limit an owner can change, with its label, usual value and range; Settings builds its form from it. A new limit also needs a column in `review_limits`. The ones in use come from `loadLimits` (`lib/limits.ts`).
- `lib/fuel-alerts.ts` finds fuel lost, used too fast or risen while driving, and gaps in the readings, with no database or page code. Its rules come from `../fuel-app/lib/engine.js`. It needs every reading, so an alert that is still open stops the thinning of that truck's readings (`keepReadingsFrom`). A rise that was surely a closed cylinder being opened never counts as a refill.
- `lib/idle.ts` saves idle time. It says when the next trip begins, and explains tolls on no trip; a trip always wins where the two overlap. Idle time that ends when it starts was taken out.
- `lib/tata-rules.ts` turns readings into fuel: level, refills found, the scale from real bills, live mileage. No database or page code; the limits an owner can change come in as `limits`, the others are in `FIXED`. Slips within 45 minutes of the same rise count together. A bill sets the scale from its own time on, so it leaves earlier trips alone, except before the first bill.
- A refill Tata found is never saved. It is worked out from the readings each time, and disappears once a bill is entered within 45 minutes of it. An odometer left blank is filled in the same way.
- Below 20% (`LOW` in `public/page.js`) the fuel meter turns yellow, and a truck on Tata shows how far it can go: fuel now × live mileage, or its average without one, rounded down to 10 km.
- A running trip's fuel so far is worked out when a page asks. Saving it would add a line to its history at every reading.
- `lib/tata.ts` keeps the connection: when to ask, waiting after trouble, saving readings, thinning old ones. `lib/tata-client.ts` makes the requests. Readings are added straight to `tata_reading`, and how far they were thinned to `tata_thinned`, not through `lib/records.ts`, because nobody edits them; what they change on a trip does go through it, with no person named.
- The app never contacts the real Tata while something answers on port 4310, where the older fuel app runs, because the two share one hourly limit. Only an address on this computer is let through, for the fake server in `test/fake-tata.ts`.
- `lib/fastag-rules.ts` reads the bank's statement and matches a toll to a trip, with no database or page code. It refuses a file whose rows do not add up to its own last row.
- A tag typed in by hand has a blank vehicle until a statement names it. A deleted tag is only hidden (`removed`): its tolls stay counted, and new tolls bring it back.
- `lib/fastag.ts` saves tolls, top-ups and which truck each tag belongs to. After any change to a trip, `updateTolls` matches that truck's tolls again and saves the total in `trip.tolls`, so the history keeps the old figure. A toll with a truck and no trip is the truck's own cost. `auto_trip_id` is what the times say. `settled` means a person decided, and that place is kept; if the trips then say something new, `to_check` asks again. "Checked, it's fine" on a toll settles it where it is.
- The test on the real statement reads it from `../Source files`, and is skipped where that folder is missing.
- The tables named `old_…` hold trial diary lines and a photo from before the owner simplified expenses. Nothing reads them.
- `lib/read.ts` reads typed amounts, dates and times. Money is in paise; times are saved in UTC and typed in Indian time.
- `lib/people.ts` says what each kind of login may do. Every web request names the permission it needs.

Settings: `PORT`, `FAST_FLEET_DATA` (database folder), `FAST_FLEET_SETUP=1` (lets the first visitor create the owner login; only for this Mac), and `TATA_HOST`, `TATA_CLIENT_ID` and `TATA_CLIENT_SECRET` for a server. Without those three, the Tata details are typed in Settings and kept in this Mac's Keychain.
