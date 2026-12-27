// The things to review: how each looks in a list, and its own window.
import { closeDialog, dayName, el, from, icon, openDetails, openForm, textField, whole } from './page.js';

const GROUPS = { 1: 'Possible loss', 2: 'Profit may be wrong', 3: 'Money to collect', 4: 'Tidy up', 5: 'Renewals' }, POSSIBLE_LOSS = 1;
const PICTURES = {
  fuel: ['loss', 'fast', 'rise', 'short', 'start', 'start-fuel', 'found', 'bill', 'gapOk', 'priceOk', 'tankOk', 'mileage-trip', 'mileage-refill'], off: ['silence', 'silent'], shield: ['paper'],
  toll: ['unclear', 'toll-change', 'toll-none', 'toll-moved', 'same-toll', 'tag', 'statement'], bank: ['freight', 'over', 'overdue', 'old-freight'], driver: ['payer', 'bhatta', 'salary', 'no-driver'], truck: ['long-trip', 'still', 'proof', 'odometer', 'odometerOk']
};
const pictureOf = kind => Object.keys(PICTURES).find(name => PICTURES[name].includes(kind)) ?? 'bill';
/** "How much and when" and "Possible cause", which the text holds in that order. */
const partsOf = text => { const at = text.indexOf('Possible cause:'); return at < 0 ? [text, ''] : [text.slice(0, at).trim(), text.slice(at)]; };

/** Rows leave out paise; the item's own window shows them. */
const short = much => much.startsWith('₹') ? whole(Number(much.replace(/[₹,]/g, '')) * 100) : much;

/** `list` is everything to review, `checked` what a person has answered. `now` is " today" when the rest of the page shows other dates. `store` saves an answer and reloads the page. */
export function reviewList(list, checked, now, store) {
  const item = (i, onclick, full) => el('button', { type: 'button', className: 'rv', onclick }, el('i', {}, icon(pictureOf(i.kind))), el('span', {}, el('b', {}, i.name), el('small', {}, i.title)),
    el('span', { className: 'r' }, el('b', { className: i.red ? 'warn' : '' }, short(i.much)), el('small', {}, dayName(i.at))), full && el('small', { className: 'why' }, i.text));

  function all() {
    openDetails('To review', ...[...Map.groupBy(list, i => i.group)].flatMap(([group, items]) => [el('h3', {}, GROUPS[group]), ...items.map(i => item(i, () => from(all, () => one(i)), true))]),
      !list.length && el('p', { className: 'quiet' }, 'Nothing to review.'),
      checked.length > 0 && el('h3', {}, 'Already checked'), checked.length > 0 && el('ul', { className: 'hist' }, ...checked.map(c => el('li', {}, `${c.title}. ${c.words}`, el('small', {}, `Checked ${dayName(c.checked_at)}${c.note ? `. ${c.note}` : ''}`)))));
  }
  function one(i) {
    const [what, cause] = partsOf(i.text);
    const about = [el('section', { className: 'big' }, el('h3', {}, i.title), el('b', { className: i.red ? 'warn' : '' }, i.much), i.when && el('p', {}, i.when), el('p', {}, what), cause && el('p', { className: 'quiet' }, cause)),
      i.fix && el('a', { className: 'pill go', href: i.fix.href, onclick: closeDialog }, i.fix.label)];
    if (!i.can_check) return openDetails(i.name, el('div', { className: 'fields' }, ...about.filter(Boolean)));
    openForm({
      title: i.name, action: 'Checked, it\'s fine', actionClass: i.fix ? '' : 'go',
      fields: [...about, textField(i.group === POSSIBLE_LOSS ? 'What did you find?' : 'Note (optional)', 'note', '', { maxLength: 300 })],
      save: ({ note }) => store('POST', '/api/review/check', { id: i.id, figures: i.figures, note }, 'Marked as checked.')
    });
  }
  /** The first three on Home, the most serious first. */
  return el('section', { className: 'rvs' }, el('header', {}, el('h2', {}, `To review${now}`), list.length > 0 && el('span', { className: 'count' }, String(list.length)), (list.length > 0 || checked.length > 0) && el('button', { type: 'button', onclick: all }, 'View all')),
    ...(list.length ? list.slice(0, 3).map(i => item(i, () => one(i))) : [el('p', {}, 'Nothing to review')]));
}
