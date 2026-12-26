// Where the records and backups are, from the settings the app was started with. The app and its commands read them here.
import net from 'node:net';
import { fileURLToPath } from 'node:url';
import { openPlace, type Place } from './db.ts';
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

/** Whether something answers on a port of this computer. */
const answers = (port: number) => new Promise<boolean>(resolve => {
  const socket = net.connect({ host: '127.0.0.1', port }), answer = (yes: boolean) => () => { socket.destroy(); resolve(yes); };
  socket.on('connect', answer(true)).on('error', answer(false));
});
/** Opens the records for a command. It refuses while the app runs, because two at once would damage a folder. */
export async function openForCommand() {
  if (!env.DATABASE_URL && !env.FAST_FLEET_DATA) throw new Error('Say where the records are: set DATABASE_URL, or FAST_FLEET_DATA to a folder.');
  if (!env.DATABASE_URL && await answers(Number(env.PORT) || 4320)) throw new Error('Fast Fleet is running. Stop it first.');
  return openPlace(recordsPlace(), { refuseIfOpen: true });
}
