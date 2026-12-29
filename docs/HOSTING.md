# Putting Fast Fleet on the internet

For whoever sets it up. **Buy nothing until the owner has approved the prices**, and check them again on the day.

## What runs where

| Part | Where | Size |
|---|---|---|
| App | DigitalOcean App Platform, region Bangalore (`blr`) | 1 shared CPU, 1 GiB, fixed (`apps-s-1vcpu-1gb-fixed`), exactly one instance |
| Records | DigitalOcean Managed PostgreSQL, region `blr1` | 1 GiB, single node |
| Nightly backups | Amazon S3, Mumbai (`ap-south-1`), in an account of its own | a few hundred MB |

512 MiB is too little: with three months of readings from five trucks, making a backup needs about 540 MB and testing one about 690 MB.

## Before signing up
1. DigitalOcean's answer on where its automatic database backups are kept.
2. Tata's answer on a fixed internet address, and on whether its India rule covers stored copies.

## Setting it up
1. **S3:** one private bucket in Mumbai, versioning on, with a rule that removes old versions after 30 days. Make a user for the app that may only list the bucket and put, get and delete objects in it. Without the right to delete versions, a stolen key cannot destroy the backups. Turn on two-step login for the account.
2. **PostgreSQL:** let only the app connect ("trusted sources"), and this Mac while the records are moved.
3. **App:** build command `npm ci`, run command `npm start`, health check by TCP (the usual one). Mark the secrets as encrypted.

| Setting | Value |
|---|---|
| `FAST_FLEET_HOSTED` | `1`: listens to the internet, sends logins only encrypted, and never offers to create the first login |
| `DATABASE_URL`, `DATABASE_CA` | `${db.DATABASE_URL}`, `${db.CA_CERT}`. The connection is refused if the certificate does not fit |
| `BACKUP_URL` | `https://<bucket>.s3.ap-south-1.amazonaws.com` |
| `BACKUP_REGION`, `BACKUP_KEY_ID`, `BACKUP_KEY_SECRET` | `ap-south-1` and the app user's key |
| `TATA_HOST`, `TATA_CLIENT_ID`, `TATA_CLIENT_SECRET` | Only at the switch below. More API keys: `TATA_CLIENT_ID_2`, `TATA_CLIENT_SECRET_2`, then `_3` and so on; `TATA_HOST_2` only if its address differs |

Never set `FAST_FLEET_SETUP` there. The owner's login comes with the records.

## Moving the records and readings
Tata allows 60 requests an hour for both apps together, and keeps no history. So the fuel app runs until the last moment.

The server makes no backup until it has records, so its empty database cannot replace anything.

1. On the Mac, press **Back up now** in Settings, then close Fast Fleet.
2. Stop the app on the server. Restore the backup into its empty database: `DATABASE_URL=… DATABASE_CA="$(cat ca.crt)" node restore.ts ~/Library/Application\ Support/Fast\ Fleet/db-backups/daily/<day>.gz`. It prints one month's profit, before and after.
3. Stop the fuel app. Carry its readings over: `DATABASE_URL=… DATABASE_CA="$(cat ca.crt)" node carry-readings.ts`. It says so if the numbers do not add up. It only reads the fuel app's data, and can be run again.
4. Set the `TATA_` settings of every key and start the app. Settings must show a new Tata answer within 5 minutes. If Tata refuses the server, start the fuel app again at once, and add a dedicated egress IP before the next try.
5. Check the login limit: eleven wrong passwords, each with a different made-up `do-connecting-ip` header, must still end in "Too many wrong passwords".
6. Press **Back up now** and **Test the backup** on the server.

Keep the fuel app's `data/` folder afterwards.

### If the records stay on this Mac for now
Run these in the `app` folder. Do it before the trucks' starting figures are entered: an odometer or fuel left blank there is filled in from the readings.

1. Close Fast Fleet, then stop the fuel app.
2. `FAST_FLEET_DATA="$HOME/Library/Application Support/Fast Fleet/db" node carry-readings.ts`. If it says the numbers do not add up, start the fuel app again.
3. Open Fast Fleet and connect Tata in Settings. A new answer must show within 5 minutes; if not, start the fuel app again.

## After a loss
**Keep the app stopped until the records are back.** Make a new empty database, then `node restore.ts latest` with `DATABASE_URL`, `DATABASE_CA` and the four `BACKUP_` settings. A name such as `monthly/2026-12.gz` restores an older one. It refuses a database that already has records, and one that a running app is using.

The first backup afterwards replaces that day's file. S3 keeps the replaced one for 30 days: open the file in the S3 console, choose **Versions**, and download it.
