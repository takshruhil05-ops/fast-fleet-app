// Where the records and backups are, from the settings the app was started with. The app and its commands read them here.
import { fileURLToPath } from 'node:url';
import type { Place } from './db.ts';
import type { Store } from './backups.ts';
import { folderStore, s3Store } from './stores.ts';

const { env } = process;
/** On the server the records are never on its own disk, which is wiped at every new version. */
export const hosted = env.FAST_FLEET_HOSTED === '1';
export function recordsPlace(): Place {
  if (env.DATABASE_URL) return { url: env.DATABASE_URL, ca: env.DATABASE_CA };
  if (hosted) throw new Error('Set DATABASE_URL.');
  return { folder: env.FAST_FLEET_DATA || fileURLToPath(new URL('../data/db', import.meta.url)) };
}
export function backupStore(): Store | undefined {
  const { BACKUP_URL: url, BACKUP_REGION: region, BACKUP_KEY_ID: keyId, BACKUP_KEY_SECRET: keySecret } = env;
  if (url && region && keyId && keySecret) return s3Store({ url, region, keyId, keySecret });
  if (hosted) return undefined;
  return folderStore(env.FAST_FLEET_DATA ? `${env.FAST_FLEET_DATA}-backups` : fileURLToPath(new URL('../data/backups', import.meta.url)));
}
