// Where backups are kept: a folder on this computer, or storage on the internet that speaks Amazon's S3 language.
import { mkdir, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { AwsClient } from 'aws4fetch';
import { Bad } from './bad.ts';
import type { Store } from './backups.ts';

const IS_COPY = /^(daily\/\d{4}-\d\d-\d\d|monthly\/\d{4}-\d\d|before-load\/\d{4}-\d\d-\d\d-\d{6})\.gz$/;

export const folderStore = (folder: string): Store => ({
  local: true,
  async put(name, bytes) {
    const path = join(folder, name);
    await mkdir(dirname(path), { recursive: true, mode: 0o700 });
    await writeFile(`${path}.new`, bytes, { mode: 0o600 });
    await rename(`${path}.new`, path); // so that half a file never replaces a whole one
  },
  get: name => readFile(join(folder, name)),
  list: async () => (await readdir(folder, { recursive: true }).catch(e => { if (e.code === 'ENOENT') return []; throw e; })).map(name => name.replaceAll('\\', '/')).filter(name => IS_COPY.test(name)), // Windows writes daily\name
  remove: name => rm(join(folder, name))
});

export type S3Settings = { /** Of the bucket itself, such as https://name.s3.ap-south-1.amazonaws.com */ url: string; region: string; keyId: string; keySecret: string };
export function s3Store({ url, region, keyId, keySecret }: S3Settings): Store {
  const client = new AwsClient({ accessKeyId: keyId, secretAccessKey: keySecret, region, service: 's3', retries: 2 }), base = url.replace(/\/+$/, '');
  async function ask(method: string, path: string, body?: Buffer) {
    let res: Response;
    try { res = await client.fetch(`${base}/${path}`, { method, body: body && new Uint8Array(body), signal: AbortSignal.timeout(120_000) }); }
    catch (e) { console.error(e); throw new Bad('The backup storage could not be reached.'); }
    if (!res.ok) { console.error('Backup storage:', res.status, (await res.text()).slice(0, 500)); throw new Bad('The backup storage refused.'); }
    return Buffer.from(await res.arrayBuffer());
  }
  return {
    put: async (name, bytes) => { await ask('PUT', name, bytes); },
    get: name => ask('GET', name),
    // Never near the 1000 names that fit in one answer, because old copies are removed.
    list: async () => [...(await ask('GET', '?list-type=2')).toString().matchAll(/<Key>([^<]+)<\/Key>/g)].map(m => m[1]!).filter(name => IS_COPY.test(name)),
    remove: async name => { await ask('DELETE', name); }
  };
}
