// Logins: who a person is, and what their role allows.
import { createHash, randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import { Bad } from './bad.ts';
import type { Db } from './db.ts';

export type Person = { id: number; username: string; role: string };
export type Permission = 'settings' | 'trips' | 'expenses' | 'fuel' | 'drivers' | 'profit';
// An office login that cannot see profit or driver pay will be another role here.
const ALLOWED: Record<string, Permission[]> = { owner: ['settings', 'trips', 'expenses', 'fuel', 'drivers', 'profit'] };
export const can = (person: Person, permission: Permission) => ALLOWED[person.role]?.includes(permission) ?? false;

export const SESSION_DAYS = 30;
const MAX_WRONG = 10, WAIT = 15 * 60_000;
const derive = promisify(scrypt) as (password: string, salt: Buffer, length: number) => Promise<Buffer>;
const tokenHash = (token: string) => createHash('sha256').update(token).digest('hex');

async function hashPassword(password: string) {
  const salt = randomBytes(16);
  return `${salt.toString('hex')}:${(await derive(password, salt, 64)).toString('hex')}`;
}
async function matches(password: string, saved: string) {
  const [salt, hash] = saved.split(':').map(part => Buffer.from(part, 'hex')) as [Buffer, Buffer];
  return timingSafeEqual(await derive(password, salt, 64), hash);
}
function readLogin(input: Record<string, unknown>) {
  const { username, password } = input;
  if (typeof username !== 'string' || typeof password !== 'string' || !username.trim() || !password) throw new Bad('Enter your name and password.');
  if (username.length > 60 || password.length > 200) throw new Bad('That name or password is too long.');
  return { username: username.trim().toLowerCase(), password };
}

export class People {
  #db: Db;
  #tries = new Map<string, { count: number; until: number }>();
  // Checked for unknown names, so a wrong name takes as long as a wrong password.
  #nobody = hashPassword(randomBytes(16).toString('hex'));
  constructor(db: Db) { this.#db = db; }

  async anyone() { return (await this.#db.query('SELECT 1 FROM person LIMIT 1')).rows.length > 0; }

  /** Creates the owner's login. Works only while there are no logins at all. Returns a session token. */
  async createOwner(input: Record<string, unknown>) {
    const { username, password } = readLogin(input);
    if (password.length < 8) throw new Bad('Use a password of 8 or more characters.');
    const hash = await hashPassword(password);
    const made = await this.#db.query<{ id: number }>(
      "INSERT INTO person (username, password, role) SELECT $1, $2, 'owner' WHERE NOT EXISTS (SELECT 1 FROM person) RETURNING id", [username, hash]);
    if (!made.rows[0]) throw new Bad('The owner login already exists. Log in instead.');
    return this.#startSession(made.rows[0].id);
  }

  /** Returns a session token. `from` is the network address, so one guesser does not lock out everyone. */
  async login(input: Record<string, unknown>, from: string) {
    const { username, password } = readLogin(input), key = `${from} ${username}`, now = Date.now();
    for (const [k, t] of this.#tries) if (t.until < now) this.#tries.delete(k);
    const tries = this.#tries.get(key) ?? { count: 0, until: now + WAIT };
    if (tries.count >= MAX_WRONG) throw new Bad('Too many wrong passwords. Try again in 15 minutes.');
    tries.count++; // counted before checking, so many guesses at once do not slip through
    this.#tries.set(key, tries);
    const person = (await this.#db.query<{ id: number; password: string }>('SELECT id, password FROM person WHERE username = $1', [username])).rows[0];
    if (!await matches(password, person?.password ?? await this.#nobody) || !person) throw new Bad('The name or password is wrong.');
    this.#tries.delete(key);
    return this.#startSession(person.id);
  }

  async #startSession(personId: number) {
    const token = randomBytes(32).toString('base64url');
    await this.#db.query('DELETE FROM session WHERE expires_at < now()');
    await this.#db.query('INSERT INTO session VALUES ($1, $2, now() + make_interval(days => $3))', [tokenHash(token), personId, SESSION_DAYS]);
    return token;
  }

  async fromToken(token: string): Promise<Person | null> {
    if (!token) return null;
    return (await this.#db.query<Person>(
      'SELECT p.id, p.username, p.role FROM session s JOIN person p ON p.id = s.person_id WHERE s.token_hash = $1 AND s.expires_at > now()', [tokenHash(token)])).rows[0] ?? null;
  }

  async signOut(token: string) { await this.#db.query('DELETE FROM session WHERE token_hash = $1', [tokenHash(token)]); }
}
