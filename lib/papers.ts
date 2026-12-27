// Each truck's papers that expire, such as insurance and permits: checks what was typed, then saves it, and says what needs renewing.
import { Ask, Bad } from './bad.ts';
import { KINDS, type Kind } from './cost-rules.js';
import { addRenewalCost } from './costs.ts';
import type { Db, Queryable } from './db.ts';
import { daysSince } from './expense-rules.js';
import { coverFrom, PAPERS, paperState, RED_DAYS, REMIND_DAYS, type PaperKind } from './paper-rules.js';
import type { Person } from './people.ts';
import { readDay, readId, readMoney, readReason, text, today, type Input } from './read.ts';
import { latestChanges, refuseOldForm, transact } from './records.ts';
import { reviewItem, sayWhen } from './review-items.ts';

type PaperRow = { id: number; truck_id: number; kind: PaperKind; what: string | null; expires_on: string | null; active: boolean; remind_days: number; red_days: number };
const NOT_FOUND = 'That paper was not found.', MOST_DAYS = 365;

/** Every saved paper with its name and where it stands today. */
export async function loadPapers(q: Queryable) {
  const latest = await latestChanges(q, ['paper']), now = today();
  return (await q.query<PaperRow>('SELECT * FROM paper ORDER BY truck_id, id')).rows
    .map(p => ({ ...p, name: p.what ?? PAPERS[p.kind], state: paperState(p, now), version: latest('paper', p.id) }));
}

/** The papers of every truck. The usual ones are listed before anything is saved about them, with an empty `id`. */
export async function papersPage(db: Db) {
  const saved = await loadPapers(db), trucks = (await db.query<{ id: number; name: string; fuel: string }>('SELECT id, name, fuel FROM truck ORDER BY id')).rows;
  const kinds = (Object.keys(PAPERS) as PaperKind[]).filter(k => k !== 'other');
  return {
    trucks: trucks.map(({ id, name }) => ({ id, name })),
    papers: trucks.flatMap(({ id: truck_id, fuel }) => {
      const own = saved.filter(p => p.truck_id === truck_id);
      const usual = kinds.flatMap(kind => own.find(p => p.kind === kind)
        ?? (kind === 'cylinder' && fuel !== 'CNG' ? [] : { id: null, truck_id, kind, what: null, name: PAPERS[kind], expires_on: null, active: true, remind_days: REMIND_DAYS, red_days: RED_DAYS, state: null }));
      return [...usual, ...own.filter(p => p.kind === 'other')];
    })
  };
}

function readDays(value: unknown, usual: number, least: number, message: string) {
  if (value === undefined) return usual;
  const typed = text(value);
  if (!/^\d{1,3}$/.test(typed) || Number(typed) < least || Number(typed) > MOST_DAYS) throw new Bad(message);
  return Number(typed);
}

export const savePaper = (db: Db, person: Person, input: Input, id?: number) => transact(db, person, input, async (tx, save) => {
  const old = id === undefined ? undefined : (await loadPapers(tx)).find(p => p.id === id);
  if (id !== undefined && !old) throw new Bad(NOT_FOUND);
  if (old) refuseOldForm(input.version, old.version);
  const truck_id = old?.truck_id ?? readId(input.truckId, 'That truck was not found.'), kind = old?.kind ?? (Object.keys(PAPERS) as PaperKind[]).find(k => k === input.kind);
  if (!truck_id) throw new Bad('Choose the truck.');
  const what = kind === 'other' ? text(input.what).slice(0, 60) : null;
  if (!kind || what === '') throw new Bad('Enter which paper it is.');
  const expires_on = readDay(input.expiresOn, 'it expires', { future: true });
  const remind_days = readDays(input.remindDays, old?.remind_days ?? REMIND_DAYS, 1, `Remind: enter 1 to ${MOST_DAYS} days.`), red_days = readDays(input.redDays, old?.red_days ?? RED_DAYS, 0, `Turn red: enter 0 to ${MOST_DAYS} days.`);
  if (red_days > remind_days) throw new Bad('It cannot turn red before the reminder appears.');
  return save({ record: 'paper', id, values: { truck_id, kind, what, expires_on, active: Boolean(input.active), remind_days, red_days }, reason: readReason(input) });
});

/** What the cost of each paper is saved as. The others go under "Other". */
const COST_KINDS: Partial<Record<PaperKind, Kind>> = { insurance: 'insurance', permit: 'permit', tax: 'permit', fitness: 'certificates', pollution: 'certificates', plan: 'plan' };

/** Gives a paper its new date. Its cost, if typed, is spread over the time it covers and taken as paid on the day it was renewed. */
export const renewPaper = (db: Db, person: Person, id: number, input: Input) => transact(db, person, input, async (tx, save) => {
  const paper = (await loadPapers(tx)).find(p => p.id === id);
  if (!paper) throw new Bad(NOT_FOUND);
  refuseOldForm(input.version, paper.version);
  const renewed_on = readDay(input.renewedOn, 'it was renewed') ?? today(), expires_on = readDay(input.expiresOn, 'it expires', { future: true }), amount = readMoney(input.cost, 'the cost');
  if (!expires_on) throw new Bad('Enter the new expiry date.');
  if (paper.expires_on && expires_on <= paper.expires_on) throw new Bad('The new date must be after the old one.');
  if (expires_on < today()) throw new Bad('That date is already over.');
  if (amount) {
    const kind = COST_KINDS[paper.kind] ?? 'other', starts_on = coverFrom(paper.expires_on, renewed_on);
    await addRenewalCost(tx, save, input, { truck_id: paper.truck_id, kind, what: paper.name === KINDS[kind] ? null : paper.name, every: 'period', amount, starts_on, ends_on: expires_on, paid_on: starts_on === renewed_on ? null : renewed_on });
  }
  return save({ record: 'paper', id, values: { expires_on }, reason: 'Renewed' });
});

/** Warns before a truck with an expired paper goes on a trip. Nothing is blocked. */
export async function askAboutPapers(q: Queryable, input: Input, truckId: number, question: string) {
  if (input.papersOk === true) return;
  const expired = (await loadPapers(q)).filter(p => p.truck_id === truckId && p.state === 'expired').map(p => p.name);
  if (expired.length) throw new Ask(`${new Intl.ListFormat('en-GB').format(expired)} expired. ${question}`, 'papersOk', ['No, go back', 'Yes, go on']);
}

function sayExpiry(name: string, expires_on: string) {
  const days = -daysSince(expires_on), on = sayWhen(expires_on);
  if (days < 0) return `${name} expired on ${on}, ${-days} day${days === -1 ? '' : 's'} ago.`;
  return days ? `${name} expires on ${on}, ${days === 1 ? 'tomorrow' : `in ${days} days`}.` : `${name} expires today.`;
}
const sayMuch = (expires_on: string) => { const days = -daysSince(expires_on), n = Math.abs(days); return days ? `${n} day${n === 1 ? '' : 's'}${days < 0 ? ' ago' : ''}` : 'Today'; };
/** The papers to renew, for Needs review. Only a new date or turning the paper off clears one. */
export const paperItems = async (q: Queryable) => (await loadPapers(q)).filter(p => p.state).map(p => reviewItem({
  kind: 'paper', name: `${p.name} ${p.state === 'expired' ? 'expired' : 'ends'}`, much: sayMuch(p.expires_on!), key: [p.id], figures: [p.expires_on!], group: 5, truck_id: p.truck_id, from: p.expires_on!, when: '', text: sayExpiry(p.name, p.expires_on!),
  fix: ['Renewed', `/settings?renew=${p.id}`], can_check: false, red: p.state !== 'soon', expired: p.state === 'expired'
}));
