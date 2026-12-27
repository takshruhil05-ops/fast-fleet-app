// Driver balances: what each driver holds or is owed, and the money sent to them.
import { aroundSending, daysIn } from './driver-rules.js';
import { box, cards, count, dayField, deleteButton, el, from, historyOf, line, moneyField, openDetails, openForm, paiseIn, pill, reasonField, rows, rupees, selectField, shortDay, today, typedOrZero, underForm, warn, whole } from './page.js';

const KIND = { opening: 'Starting balance', salary: 'Salary', bhatta: 'Bhatta', refill: 'Fuel paid by driver', sent: 'Money sent', freight: 'Freight collected' };

/** `store` saves an entry and reloads the page. `load` takes the answer of /api/driver-balances; `openExpense` shows one expense. */
export function driverForms(store, openExpense) {
  let drivers = [], nobody = [];
  const load = data => { ({ drivers, nobody } = data); };
  const owed = balance => balance < 0 ? 'Driver owes you' : 'Owed to driver';
  const titleOf = d => d.truck ? `${d.name}, ${d.truck}` : d.name;

  /** One row for each driver. A driver who has left stays only while there is something to see. */
  const list = () => [
    ...drivers.filter(d => d.truck_id !== null || d.lines.length).map(d => line(d.name, [d.truck ?? 'No truck now', d.salary_missing && warn('Salary not set in Settings'), d.bhatta_missing > 0 && warn(`Bhatta not entered on ${count(d.bhatta_missing, 'trip')}`)],
      d.balance ? el('span', {}, whole(Math.abs(d.balance)), el('small', {}, owed(d.balance))) : 'Settled', () => details(d))),
    ...(nobody.length ? [line('No driver', [warn('Choose the driver on these trips')], String(nobody.length), () => openDetails('No driver', rows(nobody.map(l => lineOf(l)))))] : [])
  ];

  /** One line of a balance. Tapping it opens the record it comes from. */
  function lineOf(l, driver) {
    const go = address => () => { location.href = address; }, part = l.days && l.days < daysIn(l.on) && `${l.days} of ${daysIn(l.on)} days`;
    const open = {
      salary: () => from(() => details(driver), () => editSalary(l, driver)), sent: () => from(() => details(driver), () => sendMoney(driver, l)), expense: () => openExpense(l.id),
      bhatta: go(`/trips?trip=${l.trip_id}`), freight: go(`/trips?trip=${l.trip_id}`), refill: go(`/trips?refill=${l.id}`),
      old: go(l.kind === 'freight' ? `/trips?old=${l.id}` : `/expenses?old=${l.id}#bills`), opening: go('/settings#start')
    }[l.old ? 'old' : l.kind];
    return line(l.what ?? KIND[l.kind], [shortDay(l.on), l.route ?? l.truck, part].filter(Boolean).join(', '),
      el('span', {}, rupees(l.kind === 'opening' ? l.balance : l.change), driver && l.kind !== 'opening' && el('small', {}, `Balance ${rupees(l.balance)}`)), open);
  }
  function details(d) {
    openDetails(titleOf(d),
      cards([[owed(d.balance), Math.abs(d.balance)]], 'lead'), el('div', { className: 'does' }, pill('Money to driver', () => sendMoney(d), 'go')),
      rows(d.lines.toReversed().map(l => lineOf(l, d)), 'Nothing here yet.', 20));
  }

  function sendMoney(driver, sent) {
    const pick = selectField('Driver', 'driverId', [['', 'Choose'], ...drivers.map(d => [d.id, titleOf(d)])], driver?.id);
    const amount = moneyField('Amount sent', 'amount', typedOrZero(sent?.amount)), info = el('p');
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
  return { load, waiting, list, /** `truckId` chooses its driver. */ sendMoney: truckId => sendMoney(truckId && drivers.find(d => d.truck_id === truckId)) };
}
