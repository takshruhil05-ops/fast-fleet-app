// The dates that Home, Past trips and Costs show. They share one choice, kept while the app is open.
import { addDays, firstDayOf } from './cost-rules.js';
import { closeDialog, dayField, menu, monthOf, openForm, span, today } from './page.js';

const PERIODS = {
  month: ['This month', () => [firstDayOf(today()), today()]],
  last: ['Last month', () => { const end = addDays(firstDayOf(today()), -1); return [firstDayOf(end), end]; }],
  week: ['Last 7 days', () => [addDays(today(), -6), today()]]
};
const KEY = 'dates';
const remember = value => sessionStorage.setItem(KEY, JSON.stringify(value));

/** The dates in use: `name` for the usual ones, and always `from` and `to`. */
export function chosenDates() {
  const saved = JSON.parse(sessionStorage.getItem(KEY) ?? 'null');
  if (saved?.from && saved.to) return { from: saved.from, to: saved.to };
  const key = Object.hasOwn(PERIODS, saved?.key ?? '') ? saved.key : 'month', [name, range] = PERIODS[key], [from, to] = range();
  return { key, name, from, to };
}
/** Takes dates from a link such as /?from=2026-01-01&to=2026-01-31. */
export function datesFromLink(link) {
  const [from, to] = [link.get('from'), link.get('to')];
  if (from && to) remember(from === firstDayOf(today()) && to === today() ? { key: 'month' } : { from, to });
}
export const within = (day, { from, to }) => Boolean(day) && day >= from && day <= to;
export const saidDates = ({ from, to }) => span(from, to);

/** The button that chooses other dates. `changed` shows the page again. */
export function datesMenu(changed, big) {
  const now = chosenDates(), label = now.key === 'month' ? `${monthOf(now.from)} so far` : now.key === 'last' ? monthOf(now.from) : now.name ?? saidDates(now), pick = value => async () => { remember(value); await changed(); };
  return menu(label, [...Object.entries(PERIODS).map(([key, [name]]) => [name, pick({ key }), now.key === key && 'now']), ['From and To', chooseOwn, !now.key && 'now']],
    { name: `${label}, change dates`, button: big ? '' : 'pill' });

  function chooseOwn() {
    openForm({
      title: 'From and To', action: 'Show', fields: [dayField('From', 'from', now.from), dayField('To', 'to', now.to)],
      save: async ({ from, to }) => {
        if (!from || !to) throw new Error('Enter both dates.');
        if (to < from) throw new Error('The To date cannot be before the From date.');
        if (to > today()) throw new Error('The To date is in the future.');
        remember({ from, to });
        closeDialog();
        await changed();
      }
    });
  }
}
