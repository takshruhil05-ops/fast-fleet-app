import { addDays, countsOn, KINDS, perMonth, usualEvery } from './cost-rules.js';
import { box, choiceField, count, dayField, deleteButton, el, folder, historyOf, moneyField, openForm, paiseIn, reasonField, row, rupees, selectField, shortDay, textField, today, underForm } from './page.js';

/** The Monthly tab of the Expenses page. `store` saves an entry and reloads the page. */
export function costsCard(store) {
  const list = el('div');
  let costs = [], trucks = [];
  const owner = id => id === null ? 'All trucks' : trucks.find(t => t.id === id)?.name ?? 'an unknown truck';
  const whenOf = c => c.every === 'period' ? `${shortDay(c.starts_on)} to ${shortDay(c.ends_on)}` : `Every month${c.ends_on ? ` until ${shortDay(c.ends_on)}` : c.starts_on > today() ? ` from ${shortDay(c.starts_on)}` : ''}`;

  function refresh(data) {
    ({ costs, trucks } = data);
    const fold = folder(list), group = (id, name, salary) => {
      const own = costs.filter(c => c.truck_id === id), total = own.filter(c => countsOn(c, today())).reduce((sum, c) => sum + c.per_month, salary ?? 0);
      const rows = own.map(c => row(c.name, [whenOf(c), !countsOn(c, today()) && c.starts_on <= today() && 'Ended'], rupees(c.per_month), () => edit(c)));
      if (salary) rows.push(row('Driver salary', ['Set in Settings'], rupees(salary), () => { location.href = '/settings'; }));
      return fold(`costs-${id}`, name, count(rows.length, 'cost'), rupees(total), rows);
    };
    list.replaceChildren(...trucks.map(t => group(t.id, t.name, t.salary)), group(null, 'All trucks, shared', null));
  }

  function edit(c) {
    const belongs = selectField('For', 'belongs', [['', 'Choose'], ...trucks.map(t => [t.id, t.name]), ['all', 'All trucks, split equally']], c ? c.truck_id ?? 'all' : '');
    const kind = selectField('What is it?', 'kind', [['', 'Choose'], ...Object.entries(KINDS)], c?.kind), what = textField('What is it for?', 'what', c?.what ?? '', { maxLength: 100, placeholder: 'Such as hosting' });
    const amount = moneyField('Amount', 'amount', c ? String(Math.abs(c.amount) / 100) : ''), every = choiceField('How often', 'every', [['month', 'Every month'], ['period', 'For a period']], c?.every);
    const from = dayField('From', 'startsOn', c?.starts_on ?? `${today().slice(0, 7)}-01`, { max: '' }), to = dayField('', 'endsOn', c?.ends_on, { max: '' }), paid = dayField('', 'paidOn', c?.paid_on ?? '', { max: '' }), info = el('p', { className: 'mute' });
    const value = (field, name) => box(field, name).value, often = () => every.querySelector(':checked')?.value;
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
      fields: [belongs, kind, what, amount, every, from, to, paid, info, c?.every === 'month' && el('p', { className: 'mute' }, 'New amount from now on? End this one and add another.'), c && reasonField()],
      extra: c && underForm(deleteButton(c.name, `/api/costs/${c.id}`, store), historyOf(`/api/costs/${c.id}`, c, (key, now) => ({
        truck_id: () => ['For', owner(now)], kind: () => ['What', KINDS[now]], what: () => ['What for', now ?? 'none'], every: () => ['How often', now === 'month' ? 'every month' : 'for a period'],
        amount: () => ['Amount', rupees(now)], starts_on: () => ['From', shortDay(now)], ends_on: () => ['Until', now ? shortDay(now) : 'goes on'], paid_on: () => ['Paid on', now ? shortDay(now) : 'the day it starts']
      })[key]())),
      save: values => store(c ? 'PUT' : 'POST', `/api/costs${c ? `/${c.id}` : ''}`, { ...values, version: c?.version }, `${c ? 'Cost changed' : 'Cost saved'}: ${values.kind === 'other' ? values.what : KINDS[values.kind]}.`)
    });
  }
  return { refresh, add: () => edit(), card: el('section', { className: 'card wide' }, el('h2', { className: 'split' }, 'Monthly costs ', el('span', { className: 'mute' }, 'Per month')), list) };
}
