import { aroundSending, daysIn } from './driver-rules.js';
import { api, box, count, dayField, deleteButton, el, historyOf, moneyField, openDetails, openForm, paiseIn, reasonField, row, rupees, selectField, shortDay, today, typedOrZero, underForm, warn } from './page.js';

const KIND = { opening: 'Starting balance', salary: 'Salary', bhatta: 'Bhatta', refill: 'Fuel paid by driver', sent: 'Money sent', freight: 'Freight collected' };

/** The driver part of the Expenses page. `store` saves an entry and reloads the page; `openExpense` shows one expense. */
export function driversCard(store, openExpense) {
  const list = el('div');
  let drivers = [], nobody = [];
  const owed = balance => balance < 0 ? 'Driver owes you' : 'Owed to driver';
  const titleOf = d => d.truck ? `${d.name}, ${d.truck}` : d.name;

  async function refresh() {
    ({ drivers, nobody } = await api('GET', '/api/driver-balances'));
    // A driver who has left stays in the list only while there is something to see.
    const shown = drivers.filter(d => d.truck_id !== null || d.lines.length);
    list.replaceChildren(
      ...shown.map(d => row(d.name, [d.truck ?? 'No truck now', d.salary_missing && warn('Salary not set in Settings'), d.bhatta_missing > 0 && warn(`Bhatta not entered on ${count(d.bhatta_missing, 'trip')}`)],
        el('span', {}, rupees(Math.abs(d.balance)), el('small', {}, owed(d.balance))), () => details(d))),
      ...(nobody.length ? [row('No driver', [warn('Choose the driver on these trips')], String(nobody.length), () => openDetails('No driver', ...nobody.map(l => lineOf(l))))] : []));
    if (!shown.length && !nobody.length) list.append(el('p', { className: 'pad mute' }, 'Add your drivers in Settings first.'));
  }

  /** One line of a balance. Tapping it opens the record it comes from, or the Fuel page for a refill. */
  function lineOf(l, driver) {
    const openTrip = () => { location.href = `/trips?trip=${l.trip_id}`; }, part = l.days && l.days < daysIn(l.on) && `${l.days} of ${daysIn(l.on)} days`;
    const open = {
      salary: () => editSalary(l, driver), sent: () => sendMoney(driver, l), expense: () => openExpense(l.id),
      bhatta: openTrip, freight: openTrip, refill: () => { location.href = '/fuel'; },
      old: () => { location.href = l.kind === 'freight' ? `/trips?old=${l.id}` : `/expenses?old=${l.id}#bills`; },
      opening: () => { location.href = '/settings'; }
    }[l.old ? 'old' : l.kind];
    return el('button', { className: 'line', onclick: open }, el('span', {}, l.what ?? KIND[l.kind], el('small', {}, [shortDay(l.on), l.route ?? l.truck, part].filter(Boolean).join(', '))),
      el('span', { className: 'fuel-sum' }, rupees(l.kind === 'opening' ? l.balance : l.change), driver && l.kind !== 'opening' && el('small', {}, `Balance ${rupees(l.balance)}`)));
  }
  function details(d) {
    openDetails(titleOf(d),
      el('div', { className: 'line total' }, el('span', {}, owed(d.balance)), el('span', {}, rupees(Math.abs(d.balance)))),
      el('div', { className: 'pad' }, el('button', { className: 'go full', onclick: () => sendMoney(d) }, 'Money to driver')),
      ...(d.lines.length ? d.lines.toReversed().map(l => lineOf(l, d)) : [el('p', { className: 'pad mute' }, 'Nothing here yet.')]));
  }

  function sendMoney(driver, sent) {
    const pick = selectField('Driver', 'driverId', [['', 'Choose'], ...drivers.map(d => [d.id, titleOf(d)])], driver?.id);
    const amount = moneyField('Amount sent', 'amount', typedOrZero(sent?.amount)), info = el('p', { className: 'mute' });
    const update = () => {
      const chosen = drivers.find(d => d.id === Number(box(pick, 'driverId').value));
      const { before, after } = aroundSending(chosen?.balance ?? 0, paiseIn(box(amount, 'amount')), sent && chosen?.id === driver.id ? sent.amount : 0);
      info.textContent = chosen ? `${owed(before)} now ${rupees(Math.abs(before))}. After this: ${after < 0 === before < 0 ? '' : `${owed(after).toLowerCase()} `}${rupees(Math.abs(after))}.` : '';
    };
    for (const field of [pick, amount]) field.addEventListener('input', update);
    update();
    openForm({
      title: sent ? 'Edit money to driver' : 'Money to driver',
      fields: [pick, amount, info, dayField('Sent on', 'sentOn', sent?.on ?? today()), sent && reasonField()],
      extra: sent && underForm(deleteButton(`money to driver, ${rupees(sent.amount)}`, `/api/driver-money/${sent.id}`, store), historyOf(`/api/driver-money/${sent.id}`, { driver_id: driver.id, amount: sent.amount, sent_on: sent.on }, (key, value) => ({
        driver_id: () => ['Driver', drivers.find(d => d.id === value)?.name ?? 'unknown'], amount: () => ['Amount', rupees(value)], sent_on: () => ['Sent on', shortDay(value)]
      })[key]())),
      save: values => store(sent ? 'PUT' : 'POST', `/api/driver-money${sent ? `/${sent.id}` : ''}`, values, sent ? 'Money to driver changed.' : `Money to driver saved: ${drivers.find(d => String(d.id) === values.driverId)?.name}.`)
    });
  }
  function editSalary(line, driver) {
    openForm({
      title: `Salary, ${driver.name}`,
      fields: [moneyField(`Salary to ${shortDay(line.on)}`, 'amount', typedOrZero(line.amount)), reasonField()],
      extra: historyOf(`/api/salaries/${line.id}`, { amount: line.amount }, (key, value) => ({ amount: ['Salary', rupees(value)] })[key]),
      save: values => store('PUT', `/api/salaries/${line.id}`, values, 'Salary changed.')
    });
  }

  const waiting = () => nobody.length + drivers.filter(d => d.salary_missing || d.bhatta_missing).length;
  return { refresh, waiting, sendMoney: () => sendMoney(), card: el('section', { className: 'card wide' }, el('h2', {}, 'Driver balances'), list) };
}
