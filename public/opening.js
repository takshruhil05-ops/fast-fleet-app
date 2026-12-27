// The starting figures, on the Settings page.
import { addDays, firstDayOf, lastDayOf } from './cost-rules.js';
import { oldMoney } from './old-money.js';
import { amountOf, choiceField, dateTime, dayField, el, from, historyOf, kilometres, line, linkLine, moneyField, openDetails, openForm, pill, reasonField, rows, rupees, selectField, shortDay, today, typedOrZero, warn } from './page.js';

const monthName = day => new Date(day).toLocaleDateString('en-IN', { timeZone: 'UTC', month: 'long', year: 'numeric' });

/** `store` saves an entry and reloads the page. `load` takes the answer of /api/opening. */
export function openingForms(store) {
  let data;
  const load = page => { data = page; };
  const old = oldMoney(store, () => data.drivers), left = kind => data.old.filter(m => m.kind === kind), isSoon = () => data.starts_on > today();
  const fuelMissing = () => data.trucks.filter(t => !t.entered).length, balanceMissing = () => data.drivers.filter(d => !d.entered && d.truck_id).length;

  const list = () => {
    const { starts_on: start, trucks, drivers, full_month: full } = data, waits = n => n && !isSoon() ? warn(`${n} not entered`) : null;
    if (!start) return [];
    const money = (kind, title) => linkLine(title, null, rupees(left(kind).reduce((sum, m) => sum + m.left, 0)), () => oldWindow(kind, title));
    return [
      linkLine('Start date', null, shortDay(start), editStart), linkLine('FASTag balance', data.fastag_balance === null && !isSoon() && warn('Not entered'), data.fastag_balance === null ? '' : rupees(data.fastag_balance), editStart),
      linkLine('Trucks', waits(fuelMissing()) ?? 'Odometer and fuel', String(trucks.length), trucksWindow), linkLine('Driver balances', waits(balanceMissing()), String(drivers.length), driversWindow),
      money('freight', 'Old freight to receive'), money('bill', 'Old bills to pay'), linkLine('Insurance, permits and loans', null, '', () => { location.href = '/expenses#monthly'; }),
      linkLine('First full month', full.matched ? 'Matches' : full.over ? warn('Not checked yet') : `Check it after ${shortDay(full.to)}`, monthName(full.from), () => { if (full.over) compare(full); })
    ];
  };
  function trucksWindow() {
    openDetails('Trucks at the start', rows(data.trucks.map(t => line(t.name, t.entered ? [`From ${dateTime(t.at)}`, `${kilometres(t.odometer_km)}, ${amountOf(t.quantity_milli, t.fuel)}`] : isSoon() ? `Enter from ${shortDay(data.starts_on)}` : warn('Not entered'),
      isSoon() ? '' : 'Edit', isSoon() ? null : () => { location.href = `/trips?start=${t.id}`; }))));
  }
  function driversWindow() {
    openDetails('Driver balances', rows(data.drivers.map(d => line(d.name, d.entered ? `${d.owed < 0 ? 'Driver owes you' : 'Owed to driver'}, ${shortDay(d.as_of)}` : isSoon() ? `Enter from ${shortDay(data.starts_on)}` : d.truck_id ? warn('Not entered') : 'No truck',
      isSoon() ? '' : d.entered ? rupees(Math.abs(d.owed)) : 'Edit', isSoon() ? null : () => from(driversWindow, () => editDriver(d), true)))));
  }
  function oldWindow(kind, title) {
    const again = () => oldWindow(kind, title);
    openDetails(title, rows(left(kind).map(m => line(m.name, [m.source !== m.name && m.source, m.due_on && `Due ${shortDay(m.due_on)}`, m.left < m.amount && `${rupees(m.amount)} at the start`], rupees(m.left), () => from(again, () => old.details(m)))), 'None.'),
      el('div', { className: 'does' }, pill(kind === 'freight' ? 'Add old freight' : 'Add old bill', () => from(again, () => old.edit(undefined, kind), true), 'go')));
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
  function compare({ from: first, to, matched }) {
    const month = monthName(first);
    openForm({
      title: matched ? `${month} matches` : `Does ${month} match?`, action: matched ? 'It does not match' : 'It matches', actionClass: matched ? 'danger' : 'go', leave: matched ? 'Close' : 'Not yet',
      fields: matched ? [] : [el('p', {}, 'One CNG truck: its profit against your own figures.'), el('p', {}, 'Whole business: cash against the bank statement.'), el('a', { className: 'pill', href: `/?${new URLSearchParams({ from: first, to })}` }, `Open ${month}`)],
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
  /** Whether something that the start needs is still not entered. */
  const waiting = () => !data.starts_on || (!isSoon() && (fuelMissing() + balanceMissing() > 0 || data.fastag_balance === null || (data.full_month.over && !data.full_month.matched)));
  return { load, list, editStart, chosen: () => data.starts_on, waiting };
}
