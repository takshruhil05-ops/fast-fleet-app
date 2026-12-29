// Remembers the Tata details in this Mac's login Keychain, through Apple's own "security" tool. They are never written to a file.
import { spawn } from 'node:child_process';
import { Bad } from './bad.ts';
import type { Secrets, Vault } from './tata.ts';

const ACCOUNT = 'tata', NOT_THERE = 44;
type Answer = { code: number | null; out: string; failed: boolean };
/** Commands go in through stdin, so a secret never shows in the computer's list of running programs. */
const security = (args: string[], input = '') => new Promise<Answer>((resolve, reject) => {
  const child = spawn('/usr/bin/security', args, { timeout: 60_000 });
  let out = '', err = '';
  child.stdout.on('data', d => { out += d; });
  child.stderr.on('data', d => { err += d; });
  child.stdin.on('error', () => {});
  child.on('error', reject);
  child.on('close', code => resolve({ code, out, failed: code !== 0 || /returned|error/i.test(err) }));
  child.stdin.end(input);
});

/** `service` is the name of the entry in the Keychain. The older fuel app has one of its own. */
export function keychain(service = 'Fast Fleet app, Tata'): Vault {
  const load = async (): Promise<Secrets[]> => {
    const { code, out, failed } = await security(['find-generic-password', '-s', service, '-a', ACCOUNT, '-w']);
    if (code === NOT_THERE) return [];
    if (failed) throw new Bad('The saved Tata details could not be read. Enter them again.');
    // Until there could be several keys, the one there was stood by itself.
    return [JSON.parse(Buffer.from(out.trim(), 'base64').toString()) as Secrets | Secrets[]].flat();
  };
  async function forget() {
    const { code, failed } = await security(['delete-generic-password', '-s', service, '-a', ACCOUNT]);
    if (failed && code !== NOT_THERE) throw new Bad(`The saved Tata details could not be removed. Delete "${service}" in the Keychain Access app.`);
  }
  return {
    load,
    async save(secrets) {
      if (!secrets.length) return forget();
      const packed = Buffer.from(JSON.stringify(secrets)).toString('base64');
      if (packed.length <= 3000) await security(['-i'], `add-generic-password -U -s "${service}" -a ${ACCOUNT} -w ${packed}\n`);
      // This way of calling it can hide a failure, so read it back.
      if (JSON.stringify(await load()) !== JSON.stringify(secrets)) throw new Bad('The Keychain did not keep the Tata details.');
    }
  };
}
