// Monthly and yearly costs: the form, and how each reads in a list.
import { addDays, KINDS, perMonth, usualEvery } from './cost-rules.js';
import { box, choiceField, dayField, deleteButton, el, historyOf, moneyField, openForm, paiseIn, reasonField, rupees, selectField, shortDay, textField, today, underForm } from './page.js';

/** `store` saves an entry and reloads the page. `load` takes the answer of /api/expenses. */
export function costForms(store) {
  let trucks = [];
  const load = data => { ({ trucks } = data); };
  const owner = id => id === null ? 'All trucks' : trucks.find(t => t.id === id)?.name ?? 'an unknown truck';
  const whenOf = c => c.every === 'period' ? `${shortDay(c.starts_on)} to ${shortDay(c.ends_on)}` : `Every month${c.ends_on ? ` until ${shortDay(c.ends_on)}` : c.starts_on > today() ? ` from ${shortDay(c.starts_on)}` : ''}`;

  function edit(c) {
    const belongs = selectField('For', 'belongs', [['', 'Choose'], ...trucks.map(t => [t.id, t.name]), ['all', 'All trucks, split equally']], c ? c.truck_id ?? 'all' : '');
    const kind = selectField('What is it?', 'kind', [['', 'Choose'], ...Object.entries(KINDS)], c?.kind), what = textField('What is it for?', 'what', c?.what ?? '', { maxLength: 100, placeholder: 'Such as hosting' });
    const amount = moneyField('Amount', 'amount', c ? String(Math.abs(c.amount) / 100) : ''), every = choiceField('How often', 'every', [['month', 'Every month'], ['period', 'For a period']], c?.every);
    const from = dayField('From', 'startsOn', c?.starts_on ?? `${today().slice(0, 7)}-01`, { max: '' }), to = dayField('', 'endsOn', c?.ends_on, { max: '' }), paid = dayField('', 'paidOn', c?.paid_on ?? '', { max: '' }), info = el('p');
    const value = (field, name) => box(field, name).value, often = () => box(every, 'every').value;
    let ownEnd = Boolean(c), ownEvery = Boolean(c), ownPaid = Boolean(c?.paid_on);
    const yearFrom = day => day && addDays(`${Number(day.slice(0, 4)) + 1}${day.slice(4) === '-02-29' ? '-03-01' : day.slice(4)}`, -1);
    function update() {
      what.hidden = value(kind, 'kind') !== 'other';
      every.hidden = value(kind, 'kind') === 'refund';
      if (!ownEnd) box(to, 'endsOn').value = often() === 'period' ? yearFrom(value(from, 'startsOn')) : '';
      to.firstChild.textContent = often() === 'month' ? 'Until (blank if it goes on)' : 'Until';
      if (!ownPaid) box(paid, 'paidOn').value = value(from, 'startsOn');
      paid.firstChild.textContent = often() === 'month' ? 'First paid on' : 'Paid on';
      const starts_on = value(from, 'startsOn'), ends_on = value(to, 'endsOn') || null, paise = paiseIn(box(amount, 'amount'));
      const each = paise && often() && starts_on && (!ends_on || ends_on >= starts_on) ? perMonth({ every: often(), amount: paise, starts_on, ends_on }) : 0;
      info.textContent = each ? `${rupees(each)} a month${value(belongs, 'belongs') === 'all' ? `, ${rupees(Math.round(each / trucks.length))} for each truck` : ''}` : '';
    }
    kind.addEventListener('input', () => {
      const chosen = value(kind, 'kind');
      if (chosen && (!ownEvery || chosen === 'refund')) every.querySelector(`[value=${usualEvery(chosen)}]`).checked = true;
    });
    every.addEventListener('input', () => { ownEvery = true; });
    to.addEventListener('input', () => { ownEnd = true; });
    paid.addEventListener('input', () => { ownPaid = Boolean(value(paid, 'paidOn')); });
    for (const field of [belongs, kind, amount, every, from, to]) field.addEventListener('input', update);
    update();
    openForm({
      title: c ? 'Edit monthly cost' : 'Monthly or yearly cost',
      fields: [belongs, kind, what, amount, every, from, to, paid, info, c?.every === 'month' && el('p', {}, 'New amount from now on? End this one and add another.'), c && reasonField()],
      extra: c && underForm(deleteButton(c.name, `/api/costs/${c.id}`, store), historyOf(`/api/costs/${c.id}`, c, (key, now) => ({
        truck_id: () => ['For', owner(now)], kind: () => ['What', KINDS[now]], what: () => ['What for', now ?? 'none'], every: () => ['How often', now === 'month' ? 'every month' : 'for a period'],
        amount: () => ['Amount', rupees(now)], starts_on: () => ['From', shortDay(now)], ends_on: () => ['Until', now ? shortDay(now) : 'goes on'], paid_on: () => ['Paid on', now ? shortDay(now) : 'the day it starts']
      })[key]())),
      save: values => store(c ? 'PUT' : 'POST', `/api/costs${c ? `/${c.id}` : ''}`, { ...values, version: c?.version }, `${c ? 'Cost changed' : 'Cost saved'}: ${values.kind === 'other' ? values.what : KINDS[values.kind]}.`)
    });
  }
  return { load, edit, owner, whenOf };
}
