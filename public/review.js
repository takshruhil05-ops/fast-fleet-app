// One thing to check, as a row and in its own window. Home and the Fuel page share it.
import { el, openDetails, openForm, row, textField, warn } from './page.js';

const POSSIBLE_LOSS = 1;
/** `store` saves the answer and reloads the page. */
export const reviewRow = (item, store) => row(item.title, [item.when, item.red ? warn(item.text) : item.text], '›', () => open(item, store));

function open(item, store) {
  const about = [item.when && el('p', { className: 'mute' }, item.when), el('p', {}, item.text), item.fix && el('a', { className: 'button go', href: item.fix.href }, item.fix.label)].filter(Boolean);
  if (!item.can_check) return openDetails(item.title, el('div', { className: 'pad fields' }, ...about));
  openForm({
    title: item.title, action: 'Checked, it\'s fine', actionClass: '',
    fields: [...about, textField(item.group === POSSIBLE_LOSS ? 'What did you find?' : 'Note (optional)', 'note', '', { maxLength: 300 })],
    save: ({ note }) => store('POST', '/api/review/check', { id: item.id, figures: item.figures, note }, 'Marked as checked.')
  });
}
