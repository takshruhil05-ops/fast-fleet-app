// A stand-in for storage that speaks Amazon's S3 language: put, get, list and delete. It checks each signature with the published method, worked out here on its own.
import { createHash, createHmac } from 'node:crypto';
import http from 'node:http';
import { once } from 'node:events';
import type { AddressInfo } from 'node:net';

const KEY = { keyId: 'MADEUPKEY', keySecret: 'made-up secret', region: 'ap-south-1' };
const sign = (key: string | Buffer, text: string) => createHmac('sha256', key).update(text).digest();

function signed(req: http.IncomingMessage) {
  const [, day, names, signature] = /^AWS4-HMAC-SHA256 Credential=MADEUPKEY\/(\d{8})\/ap-south-1\/s3\/aws4_request, SignedHeaders=([^,]+), Signature=([0-9a-f]+)$/.exec(req.headers.authorization ?? '') ?? [];
  if (!day || !names) return false;
  const url = new URL(req.url!, 'http://x'), query = [...url.searchParams].map(p => p.map(encodeURIComponent).join('=')).sort().join('&');
  const canonical = [req.method, url.pathname, query, ...names.split(';').map(n => `${n}:${String(req.headers[n]).trim()}`), '', names, req.headers['x-amz-content-sha256']].join('\n');
  const text = ['AWS4-HMAC-SHA256', req.headers['x-amz-date'], `${day}/ap-south-1/s3/aws4_request`, createHash('sha256').update(canonical).digest('hex')].join('\n');
  return sign(sign(sign(sign(sign(`AWS4${KEY.keySecret}`, day), 'ap-south-1'), 's3'), 'aws4_request'), text).toString('hex') === signature;
}

export async function fakeStorage(t: { after: (run: () => void) => void }) {
  const files = new Map<string, Buffer>(), fake = { files, refuse: false, settings: { url: '', ...KEY } };
  const server = http.createServer(async (req, res) => {
    const parts: Buffer[] = [], url = new URL(req.url!, 'http://x'), name = decodeURIComponent(url.pathname.slice(1));
    for await (const part of req) parts.push(part);
    if (fake.refuse || !signed(req)) return void res.writeHead(403).end('<Error><Code>AccessDenied</Code></Error>');
    if (req.method === 'PUT') { files.set(name, Buffer.concat(parts)); return void res.end(); }
    if (req.method === 'DELETE') { files.delete(name); return void res.writeHead(204).end(); }
    if (name) return void (files.has(name) ? res.end(files.get(name)) : res.writeHead(404).end());
    res.end(`<?xml version="1.0"?><ListBucketResult><IsTruncated>false</IsTruncated>${[...files.keys()].sort().map(k => `<Contents><Key>${k}</Key><Size>1</Size></Contents>`).join('')}</ListBucketResult>`);
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  fake.settings.url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  t.after(() => { server.closeAllConnections(); server.close(); });
  return fake;
}
