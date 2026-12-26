import { addDays, firstDayOf, lastDayOf } from './cost-rules.js';
import { oldMoney } from './old-money.js';
import { amountOf, choiceField, dateTime, dayField, el, folder, historyOf, kilometres, moneyField, openForm, reasonField, row, rupees, selectField, shortDay, today, typedOrZero, warn } from './page.js';

const monthName = day => new Date(day).toLocaleDateString('en-IN', { timeZone: 'UTC', month: 'long', year: 'numeric' });

/** The starting figures on the Settings page. `store` saves an entry and reloads the page. */
export function openingCard(store) {
  const list = el('div'), edit = () => el('span', { className: 'edit' }, 'Edit');
  let data;
  const old = oldMoney(store, () => data.drivers);
  const left = kind => data.old.filter(m => m.kind === kind);

  function refresh(page) {
    data = page;
    const { starts_on: start, trucks, drivers, full_month: full } = data, fold = folder(list);
    if (!start) return list.replaceChildren(el('div', { className: 'pad' }, el('button', { className: 'go', onclick: editStart }, 'Choose start date')));
    const soon = start > today(), missing = rows => rows.length && !soon ? warn(`${rows.length} not entered`) : null;
    const money = (kind, title) => fold(kind, title, null, rupees(left(kind).reduce((sum, m) => sum + m.left, 0)), [
      ...left(kind).map(m => row(m.name, [m.source !== m.name && m.source, m.due_on && `Due ${shortDay(m.due_on)}`, m.left < m.amount && `${rupees(m.amount)} at the start`], rupees(m.left), () => old.details(m))),
      el('div', { className: 'pad' }, el('button', { onclick: () => old.edit(undefined, kind) }, kind === 'freight' ? 'Add old freight' : 'Add old bill'))], Infinity);
    list.replaceChildren(
      row(shortDay(start), [data.fastag_balance === null ? soon ? null : warn('FASTag balance not entered') : `FASTag balance ${rupees(data.fastag_balance)}`], edit(), editStart),
      row('First full month', [monthName(full.from), full.matched ? 'Matches' : full.over ? warn('Not checked yet') : `Check it after ${shortDay(full.to)}`], '', () => { if (full.over) compare(full); }),
      fold('trucks', 'Trucks', missing(trucks.filter(t => !t.entered)), String(trucks.length), trucks.map(t => row(t.name, t.entered ? [`From ${dateTime(t.at)}`, `${kilometres(t.odometer_km)}, ${amountOf(t.quantity_milli, t.fuel)}`] : [soon ? `Enter from ${shortDay(start)}` : warn('Not entered')],
        soon ? '' : edit(), () => { if (!soon) location.href = `/fuel?start=${t.id}`; }))),
      fold('drivers', 'Driver balances', missing(drivers.filter(d => !d.entered && d.truck_id)), String(drivers.length), drivers.map(d => row(d.name, [!d.entered ? soon ? `Enter from ${shortDay(start)}` : d.truck_id ? warn('Not entered') : 'No truck' : `${d.owed < 0 ? 'Driver owes you' : 'Owed to driver'}, ${shortDay(d.as_of)}`],
        soon ? '' : d.entered ? rupees(Math.abs(d.owed)) : edit(), () => { if (!soon) editDriver(d); }))),
      money('freight', 'Old freight to receive'), money('bill', 'Old bills to pay'),
      el('div', { className: 'pad' }, el('a', { className: 'button', href: '/expenses#monthly' }, 'Insurance, permits and loans')));
  }

  function editStart() {
    const { starts_on: start, fastag_balance: balance, version } = data, days = [];
    for (let day = firstDayOf(addDays(today(), -365)); days.length < 16; day = addDays(lastDayOf(day), 1)) days.push(day);
    if (start && !days.includes(start)) days.unshift(start);
    openForm({
      title: 'Start date',
      fields: [selectField('Records begin on', 'startsOn', days.map(d => [d, shortDay(d)]), start ?? addDays(lastDayOf(today()), 1)), moneyField('FASTag balance as that day began', 'fastagBalance', typedOrZero(balance)), start && reasonField()],
      extra: start && historyOf('/api/opening', { starts_on: start, fastag_balance: balance }, (key, value) => ({ matched_month: () => ['First full month', value ? `${monthName(value)} matches` : 'being checked'], starts_on: () => ['Records begin on', shortDay(value)], fastag_balance: () => ['FASTag balance', value == null ? 'not entered' : rupees(value)] })[key]()),
      save: values => store('PUT', '/api/opening', { ...values, version: start ? version : undefined }, 'Start date saved.')
    });
  }
  /** After the first full month, the owner compares it with the old way of working. */
  function compare({ from, to, matched }) {
    const month = monthName(from);
    openForm({
      title: matched ? `${month} matches` : `Does ${month} match?`, action: matched ? 'It does not match' : 'It matches', actionClass: matched ? 'danger' : 'go', leave: matched ? 'Close' : 'Not yet',
      fields: matched ? [] : [el('p', {}, 'One CNG truck: its profit against your own figures.'), el('p', {}, 'Whole business: cash against the bank statement.'), el('a', { className: 'button', href: `/?${new URLSearchParams({ from, to })}` }, `Open ${month}`)],
      save: () => store('PUT', '/api/opening/matched', { matched: !matched, version: data.version }, matched ? `${month} is being checked again.` : `${month} matches.`)
    });
  }
  function editDriver(d) {
    openForm({
      title: `Starting balance, ${d.name}`,
      fields: [moneyField('Balance after the old trip', 'amount', typedOrZero(d.owed === null ? null : Math.abs(d.owed))), choiceField('Who owes it?', 'side', [['owed', 'You owe driver'], ['holds', 'Driver owes you']], d.owed === null ? undefined : d.owed < 0 ? 'holds' : 'owed'),
        dayField('Settled on', 'asOf', d.entered ? d.as_of : data.starts_on), d.owed !== null && reasonField()],
      extra: d.owed !== null && historyOf(`/api/drivers/${d.id}/opening`, d, (key, value) => ({ driver_id: () => ['Driver', d.name], owed: () => [value < 0 ? 'Driver owed you' : 'Owed to driver', rupees(Math.abs(value))], as_of: () => ['Settled on', shortDay(value)] })[key]()),
      save: values => store('PUT', `/api/drivers/${d.id}/opening`, { ...values, version: d.owed === null ? undefined : d.version }, `Starting balance saved for ${d.name}.`)
    });
  }
  return { refresh, card: el('section', { className: 'card' }, el('h2', {}, 'Starting figures'), list) };
}
