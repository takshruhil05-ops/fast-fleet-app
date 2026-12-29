# Fast Fleet

**Shows a small trucking business what each trip and each truck really earned.**

Built for a five-truck transport business in India, where the freight for a trip is known on day one but the fuel, tolls, driver pay and repairs arrive later, from different places. Fast Fleet brings them together and works out the profit.

![Home page: profit, expenses by type, trucks and items to review](docs/images/home.png)

| One truck | Things to check |
|---|---|
| ![A truck's page with its fuel level, mileage and latest trip](docs/images/truck.png) | ![A list of possible losses and missing entries](docs/images/review.png) |

<img src="docs/images/home-phone.png" alt="The home page on a phone" width="260">

*All trucks, places and amounts in the screenshots and tests are made up.*

## Download

Get the newest version from [Releases](https://github.com/takshruhil05-ops/fast-fleet-app/releases):

- **Mac** (Apple chip): unzip `Fast-Fleet-Mac.zip` and drag Fast Fleet into Applications.
- **Windows:** right-click `Fast-Fleet-Windows.zip`, choose **Extract All**, then open **Fast Fleet** in the new folder.

## What it does

- **Trip profit:** freight minus platform fee, fuel, tolls, driver pay and trip costs. A missing amount is named, never guessed, and the trip cannot be closed until it is entered.
- **Truck profit:** adds repairs, salaries, idle time and a fair share of monthly costs, for any dates.
- **Fuel from the truck itself:** reads fuel level and odometer from Tata's vehicle API, finds refills, and flags possible fuel loss. Trucks without it go by mileage.
- **Tolls:** reads the bank's FASTag statement and matches each toll to a trip. Uploading the same file twice adds nothing.
- **Driver balances, renewal reminders** and one list of everything that needs checking.
- **Excel report** with working formulas, and an explanation of why cash in the bank differs from profit.

## How it is built

| Part | Choice |
|---|---|
| Server | TypeScript on Node.js, run directly with no build step or web framework |
| Database | PostgreSQL on a server, or PGlite (PostgreSQL inside Node) on one computer, with the same SQL |
| Pages | Plain HTML, CSS and JavaScript, for phone and computer |
| Mac app | A small Swift window that runs the server inside it |
| Windows app | A small Go program that runs the server inside it and shows it in an Edge window |
| Tests | Node's test runner, with Playwright for the screens |

Three runtime dependencies: `pg`, `@electric-sql/pglite` and `aws4fetch`.

Some decisions worth a look:

- **Exact money.** Amounts are whole paise and fuel is whole grams or millilitres. Costs split over days or trucks always add back up to the total.
- **Calculations stand alone.** Profit, fuel, toll and driver rules have no database, network or page code ([`lib/fuel-rules.ts`](lib/fuel-rules.ts), [`lib/trip-money.js`](lib/trip-money.js), [`lib/cash-rules.ts`](lib/cash-rules.ts)). Some also run in the browser, so page and server cannot disagree.
- **Every change is kept.** Edits go through [`lib/records.ts`](lib/records.ts), which saves the old value, the person and the time. Changing a closed trip shows its old and new profit and asks for a reason.
- **Backups are tested.** The app makes one each night and can restore it into a separate database to check it ([`lib/backups.ts`](lib/backups.ts)).

## Try it

Needs Node.js 24 to 26.

```sh
npm ci
node test/try-tata.ts
```

This prints an address to open, already logged in with made-up trucks and a pretend Tata server. It saves nothing.

To run the tests:

```sh
npx playwright install chromium --only-shell
npm test
```

## More

- [Building notes](docs/BUILDING.md): how each part works
- [Hosting](docs/HOSTING.md): running it on a server
- The Geist font is used under the [SIL Open Font License](docs/licenses/Geist-OFL.txt)
