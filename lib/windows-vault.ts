// Remembers the Tata details on Windows, in a file that Windows encrypts for the person signed in. Nobody else, and no other computer, can read it.
import { spawn } from 'node:child_process';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { Bad } from './bad.ts';
import type { Secrets, Vault } from './tata.ts';

/** Text goes in and out through stdin and stdout, so a secret never shows in the computer's list of running programs. */
type Crypt = (what: 'Protect' | 'Unprotect', base64: string) => Promise<string>;
const windows: Crypt = (what, base64) => new Promise((resolve, reject) => {
  const script = `$ErrorActionPreference='Stop'; Add-Type -AssemblyName System.Security; $in=[Convert]::FromBase64String([Console]::In.ReadToEnd().Trim()); [Console]::Out.Write([Convert]::ToBase64String([Security.Cryptography.ProtectedData]::${what}($in,$null,'CurrentUser')))`;
  const child = spawn(`${process.env.SystemRoot ?? 'C:\\Windows'}\\System32\\WindowsPowerShell\\v1.0\\powershell.exe`, ['-NoProfile', '-NonInteractive', '-Command', script], { timeout: 60_000, windowsHide: true });
  let out = '';
  child.stdout.on('data', d => { out += d; });
  child.stderr.resume();
  child.stdin.on('error', () => {});
  child.on('error', reject);
  child.on('close', code => code === 0 && out.trim() ? resolve(out.trim()) : reject(new Error('Windows could not encrypt or decrypt.')));
  child.stdin.end(base64);
});

export function windowsVault(path: string, crypt: Crypt = windows): Vault {
  const read = async (file: string) => JSON.parse(Buffer.from(await crypt('Unprotect', await readFile(file, 'utf8')), 'base64').toString()) as Secrets[];
  return {
    async load() {
      try { return await read(path); }
      catch (e) {
        if ((e as NodeJS.ErrnoException).code === 'ENOENT' && (e as NodeJS.ErrnoException).path === path) return [];
        throw new Bad('The saved Tata details could not be read. Enter them again.');
      }
    },
    async save(all) {
      if (!all.length) return rm(path, { force: true });
      const fresh = `${path}.new`;
      try {
        await mkdir(dirname(path), { recursive: true });
        await writeFile(fresh, await crypt('Protect', Buffer.from(JSON.stringify(all)).toString('base64')));
        if (JSON.stringify(await read(fresh)) !== JSON.stringify(all)) throw new Error('not the same');
        await rename(fresh, path); // so that the old keys stay until the new ones are surely kept
      } catch { await rm(fresh, { force: true }); throw new Bad('Windows did not keep the Tata details.'); }
    }
  };
}
