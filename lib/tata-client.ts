// Talks to Tata's Basic Pull API: logs in and fetches the latest reading of every truck. Keeps the address, ID and secret in memory only.
import { Bad } from './bad.ts';

export type Secrets = { host: string; clientId: string; clientSecret: string };
/** `login`: the details were refused. `slow`: too many requests. `away`: no answer. `failed`: any other trouble. */
export class TataTrouble extends Bad {
  kind: 'login' | 'slow' | 'away' | 'failed';
  constructor(message: string, kind: TataTrouble['kind']) { super(message); this.kind = kind; }
}
type Sent = Record<string, unknown>;
type Told = (status: number, login: boolean) => Promise<void>;

const LOGIN = '/auth/realms/external/protocol/openid-connect/token', SNAPSHOTS = '/api/vehicle-snapshots', MAX_PAGES = 5;
export const onThisMac = (host: string) => ['127.0.0.1', 'localhost'].includes(new URL(host).hostname);

// Copying from an email or PDF often brings quotes, spaces or invisible characters along.
const pasted = (value: unknown) => String(value ?? '').replace(/[\u200B-\u200F\u2060\uFEFF\u00AD]/g, '').trim().replace(/^["'“‘]+|["'”’]+$/g, '');
export function readSecrets(input: Sent): Secrets {
  const clientId = pasted(input.clientId), clientSecret = pasted(input.clientSecret), typed = pasted(input.host).replace(/\s/g, '');
  if (!typed) throw new Bad('Enter the Tata API address.');
  if (!clientId || !clientSecret) throw new Bad('Enter the client ID and the secret.');
  let url: URL;
  try { url = new URL(/^https?:\/\//i.test(typed) ? typed : `https://${typed}`); } catch { throw new Bad('The Tata API address is not valid.'); }
  if (url.protocol !== 'https:' && !onThisMac(url.origin)) throw new Bad('The Tata API address must start with https://');
  return { host: url.origin + url.pathname.split('/auth/realms/')[0]!.split(SNAPSHOTS)[0]!.replace(/\/+$/, ''), clientId, clientSecret };
}

/** The details set on a server: `TATA_HOST`, `TATA_CLIENT_ID` and `TATA_CLIENT_SECRET`, then the same with `_2`, `_3` and so on. A further key without an address uses the first one. */
export function secretsFrom(env: Record<string, string | undefined>): Secrets[] {
  const found: Secrets[] = [];
  for (let n = 1; ; n++) {
    const end = n === 1 ? '' : `_${n}`, host = env[`TATA_HOST${end}`] || env.TATA_HOST, clientId = env[`TATA_CLIENT_ID${end}`], clientSecret = env[`TATA_CLIENT_SECRET${end}`];
    if (!host || !clientId || !clientSecret) return found;
    found.push({ host, clientId, clientSecret });
  }
}

/** Why no answer came at all. Never repeats the address. */
function noAnswer(e: Error & { cause?: { code?: string; message?: string } }) {
  if (e.name === 'TimeoutError') return 'Tata did not answer. Check the internet.';
  const code = e.cause?.code ?? '';
  if (code === 'ENOTFOUND') return 'Tata API address not found. Check the address and the internet.';
  if (['EAI_AGAIN', 'ENETUNREACH', 'ENETDOWN', 'EHOSTUNREACH'].includes(code)) return 'This computer is offline.';
  if (/redirect/i.test(e.cause?.message ?? '')) return 'That looks like a website, not the API address.';
  return `Tata could not be reached${code ? ` (${code})` : ''}. Check the address and the internet.`;
}

export class TataClient {
  #secrets: Secrets;
  #token: { value: string; until: number } | null = null;
  #before: () => Promise<void>;
  #after: Told;
  /** `before` may refuse a request by throwing. `after` is told the status of each answer, 0 for none. */
  constructor(secrets: Secrets, before: () => Promise<void>, after: Told) { this.#secrets = secrets; this.#before = before; this.#after = after; }
  get loggedIn() { return this.#token !== null; }

  async #call(path: string, options: RequestInit) {
    await this.#before();
    let res: Response;
    // A redirect is refused, because it could carry the secret to another address.
    try { res = await fetch(this.#secrets.host + path, { ...options, redirect: 'error', signal: AbortSignal.timeout(20_000) }); }
    catch (e) { await this.#after(0, path === LOGIN); throw new TataTrouble(noAnswer(e as Parameters<typeof noAnswer>[0]), 'away'); }
    await this.#after(res.status, path === LOGIN);
    if (res.status === 429) throw new TataTrouble('Too many requests to Tata. Trying again later.', 'slow');
    return res;
  }
  /** Tata's own explanation, with anything secret taken out. */
  async #why(res: Response) {
    let text = `code ${res.status}`;
    const body = await res.json().catch(() => null) as Sent | null;
    for (const part of [body?.error, body?.error_description, body?.message]) if (typeof part === 'string' && part) text += `, ${part.slice(0, 200)}`;
    for (const secret of [this.#secrets.clientSecret, this.#secrets.clientId, this.#token?.value]) if (secret) text = text.replaceAll(secret, '(hidden)');
    return text;
  }
  async #login() {
    const { clientId, clientSecret } = this.#secrets;
    const res = await this.#call(LOGIN, { method: 'POST', body: new URLSearchParams({ grant_type: 'client_credentials', client_id: clientId, client_secret: clientSecret }) });
    if (res.status === 400 || res.status === 401) throw new TataTrouble(`Tata refused the login (${await this.#why(res)}).`, 'login');
    if (!res.ok) throw new TataTrouble(`The Tata login failed (${await this.#why(res)}).`, 'failed');
    const body = await res.json().catch(() => null) as Sent | null;
    if (typeof body?.access_token !== 'string') throw new TataTrouble('Tata\'s login gave an unknown answer. Check the address.', 'failed');
    // The document says `expires_in` is in minutes, but this kind of login normally means seconds. Under 60 it can only be minutes.
    // A login that ends sooner than expected is renewed anyway.
    const lasts = Number(body.expires_in) || 60;
    this.#token = { value: body.access_token, until: Date.now() + ((lasts < 60 ? lasts * 60 : lasts) - 20) * 1000 };
  }
  async #page(number: number) {
    for (let again = true; ; again = false) {
      if (!this.#token || this.#token.until <= Date.now()) await this.#login();
      const res = await this.#call(`${SNAPSHOTS}?pageNumber=${number}&pageSize=100`, { headers: { Authorization: `Bearer ${this.#token!.value}` } });
      if (res.status === 401 && again) { this.#token = null; continue; }
      if (!res.ok) throw new TataTrouble(`Tata gave no readings (${await this.#why(res)}).`, res.status === 401 ? 'login' : 'failed');
      const body = await res.json().catch(() => null) as { vehicles?: Sent[]; failures?: Sent[]; pageable?: { totalPages?: number } } | null;
      if (!Array.isArray(body?.vehicles)) throw new TataTrouble('Tata sent an unknown answer.', 'failed');
      return { vehicles: body.vehicles, failures: Array.isArray(body.failures) ? body.failures : [], pages: Number(body.pageable?.totalPages) || 1 };
    }
  }

  /** The latest reading of every truck, and the trucks Tata could not read. */
  async read() {
    const first = await this.#page(0), { vehicles, failures } = first;
    for (let n = 1; n < Math.min(first.pages, MAX_PAGES); n++) { const more = await this.#page(n); vehicles.push(...more.vehicles); failures.push(...more.failures); }
    return { vehicles, failures };
  }
}
