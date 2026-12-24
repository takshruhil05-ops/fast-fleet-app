import { dayInIndia, groupExpenses, leftToPay, leftWithout, sum } from './expense-rules.js';
import { api, box, choiceField, count, dayField, el, historyOf, moneyField, moreFields, openDetails, openForm, paiseIn, reasonField, route, row, rupees, saver, selectField, shortDay, textField, tickField, today, typed, warn } from './page.js';

const BY = { business: 'Business', driver: 'Driver', unknown: 'Not known' };
const GROUP = { trip: 'Trip expenses', truck: 'Truck expenses', other: 'Other expenses' };
const SHOWN = 10;

export async function expensesPage() {
  const { notice, done, store } = saver(refresh);
  const groupsBox = el('div'), billsBox = el('div'), billsTotal = el('b');
  let data = { expenses: [], trips: [], trucks: [], drivers: [] };
  const nameOf = (list, id, none) => id == null ? none : list.find(x => x.id === id)?.name ?? 'unknown';
  const truckName = id => nameOf(data.trucks, id, 'no truck'), driverName = id => nameOf(data.drivers, id, 'no driver');
  const tripOf = id => data.trips.find(t => t.id === id);
  const tripName = id => { const trip = tripOf(id); return trip ? route(trip) : 'no trip'; };
  const tripChoices = () => data.trips.map(t => [t.id, `${truckName(t.truck_id)}: ${route(t)}, ${shortDay(t.started_at)}`]);
  const place = e => e.counts_in === 'trip' ? tripName(e.trip_id) : e.counts_in === 'truck' ? truckName(e.truck_id) : 'Other';

  async function refresh() {
    data = await api('GET', '/api/expenses');
    const bills = data.expenses.filter(e => e.left > 0);
    billsTotal.textContent = rupees(sum(bills.map(e => ({ amount: e.left }))));
    billsBox.replaceChildren(...firstFew(bills.map(e => row(e.what, [`${place(e)}, ${shortDay(e.spent_on)}`, `Full bill ${rupees(e.amount)}`], rupees(e.left), () => details(e)))));
    if (!bills.length) billsBox.append(el('p', { className: 'pad mute' }, 'No bills are waiting to be paid.'));

    const open = new Set([...groupsBox.querySelectorAll('details[open]')].map(d => d.dataset.key)), { trip, truck, other } = groupExpenses(data.expenses);
    // Trips follow the order they ran in, newest first.
    const trips = trip.parts.map(p => ({ ...p, trip: tripOf(p.id) })).sort((a, b) => b.trip.started_at.localeCompare(a.trip.started_at));
    const fold = (key, name, small, total, rows) => {
      const node = el('details', { className: 'group', open: open.has(key) }, el('summary', {}, el('span', {}, name, small && el('small', {}, small)), el('span', { className: 'figure' }, rupees(total))),
        ...(rows.length ? firstFew(rows) : [el('p', { className: 'pad mute' }, 'Nothing here yet.')]));
      node.dataset.key = key;
      return node;
    };
    groupsBox.replaceChildren(
      fold('trip', GROUP.trip, null, trip.total, trips.map(p => fold(`trip ${p.id}`, route(p.trip), `${truckName(p.trip.truck_id)}, ${shortDay(p.trip.started_at)}`, p.total, p.items.map(expenseLine)))),
      fold('truck', GROUP.truck, null, truck.total, truck.parts.sort((a, b) => a.id - b.id).map(p => fold(`truck ${p.id}`, truckName(p.id), count(p.items.length, 'expense'), p.total, p.items.map(expenseLine)))),
      fold('other', GROUP.other, null, other.total, other.items.map(expenseLine)));
  }
  /** Shows the first few, and the rest on request. */
  function firstFew(rows) {
    const rest = rows.slice(SHOWN), all = el('button', { className: 'row edit', onclick: () => all.replaceWith(...rest) }, `Show all ${rows.length}`);
    return rest.length ? [...rows.slice(0, SHOWN), all] : rows;
  }
  const payer = p => p.paid_by === 'driver' ? driverName(p.driver_id) : BY[p.paid_by];
  const expenseLine = e => {
    const paid = e.payments.filter(p => p.amount), by = [...new Set(paid.map(payer))].join(', ');
    return el('button', { className: 'line', onclick: () => details(e) }, el('span', {}, e.what,
      el('small', {}, `${shortDay(e.spent_on)}${by && !paid.some(p => p.paid_by === 'unknown') ? `, paid by ${by}` : ''}`),
      paid.some(p => p.paid_by === 'unknown') ? warn('Who paid is not known') : null, e.left > 0 ? el('small', {}, `${rupees(e.left)} left to pay`) : null), el('span', {}, rupees(e.amount)));
  };
  const lowers = (group, tripId, truckId) => group === 'trip' ? `Lowers the profit of the trip ${tripName(tripId)}`
    : group === 'truck' ? `Lowers ${truckName(truckId)}'s monthly profit, not a trip's` : 'Not for one truck or trip, so all trucks will share it equally';

  function details(e) {
    const line = (label, amount) => el('div', { className: 'line' }, el('span', {}, label), el('span', {}, rupees(amount)));
    openDetails(e.what,
      el('p', { className: 'pad mute' }, `${place(e)}, ${shortDay(e.spent_on)}${e.counts_in === 'truck' && e.trip_id ? `, during ${tripName(e.trip_id)}` : ''}. ${lowers(e.counts_in, e.trip_id, e.truck_id)}.`),
      line(e.diary ? 'Diary total' : 'Full bill', e.amount),
      ...e.payments.map(p => el(e.diary ? 'div' : 'button', { className: 'line', ...(!e.diary && { onclick: () => pay(e, p) }) }, el('span', {}, 'Paid', el('small', {}, `${payer(p)}, ${shortDay(p.paid_on)}`)), el('span', {}, rupees(-p.amount), e.diary ? null : ' ', e.diary ? null : el('span', { className: 'edit' }, 'Edit')))),
      e.diary ? null : el('div', { className: 'line total' }, el('span', {}, 'Left to pay'), el('span', {}, rupees(e.left))),
      el('div', { className: 'pad acts' },
        e.left > 0 ? el('button', { className: 'go', onclick: () => pay(e) }, 'Pay the rest') : null,
        el('button', { onclick: () => e.diary ? editDiary(e) : editExpense(e) }, e.diary ? 'Edit diary total' : 'Edit expense')),
      el('div', { className: 'pad' }, historyOf(`/api/expenses/${e.id}`, e, (key, value) => ({
        what: () => ['What for', value], counts_in: () => ['Group', GROUP[value]], trip_id: () => ['Trip', tripName(value)], truck_id: () => ['Truck', value == null ? 'none of its own' : truckName(value)],
        amount: () => ['Full amount', rupees(value)], spent_on: () => ['Date', shortDay(value)], diary: () => ['Diary total', value ? 'yes' : 'no'],
        category_id: () => ['Old type', 'changed'], note: () => ['Note', value ?? 'none'], no_receipt: () => ['No receipt', value ? 'yes' : 'no'] // from when expenses had types
      })[key]())));
  }

  /** The "Paid by" choice, with the driver's name asked only when a driver paid. `usual` finds the driver to fill in. */
  function paidByFields(value, driverId, usual) {
    const by = choiceField('Paid by', 'paidBy', Object.entries(BY), value), { field: driver, update: fill } = driverField(driverId, usual);
    const update = () => { driver.hidden = by.querySelector(':checked')?.value !== 'driver'; fill(); };
    by.addEventListener('input', update);
    update();
    return { fields: [by, driver], update };
  }
  /** The driver's name, filled in from `usual` until someone chooses another. */
  function driverField(driverId, usual) {
    const field = selectField('Which driver paid?', 'driverId', [['', 'Choose'], ...data.drivers.map(d => [d.id, d.name])], driverId);
    let own = driverId != null && driverId !== usual(); // the usual driver changes along with the trip or truck
    field.addEventListener('input', () => { own = true; });
    return { field, update: () => { if (!own) box(field, 'driverId').value = usual() ?? ''; } };
  }
  const driverOf = (truckId, tripId) => tripOf(tripId)?.driver_id ?? data.drivers.find(d => d.truck_id === truckId)?.id;
  const endDay = trip => trip?.ended_at ? dayInIndia(trip.ended_at) : today();
  const takeOut = () => el('p', { className: 'mute' }, 'To take it out, change the amount to 0.');

  function editDiary(e) {
    const trip = selectField('Trip', 'tripId', [['', 'Choose'], ...tripChoices()], e?.trip_id), chosen = () => tripOf(Number(box(trip, 'tripId').value));
    const spentOn = dayField('Date', 'spentOn', e?.spent_on ?? today()), driver = driverField(e?.payments[0]?.driver_id, () => driverOf(chosen()?.truck_id, chosen()?.id));
    let ownDay = e ? e.spent_on !== endDay(tripOf(e.trip_id)) : false;
    spentOn.addEventListener('input', () => { ownDay = true; });
    trip.addEventListener('input', () => { driver.update(); if (!ownDay) box(spentOn, 'spentOn').value = endDay(chosen()); });
    openForm({
      title: e ? 'Edit diary total' : 'Diary total',
      fields: [
        trip, moneyField('Total from the diary', 'amount', e ? String(e.amount / 100) : ''),
        el('p', { className: 'mute' }, 'Leave out fuel, FASTag tolls, bhatta, freight the driver received and money you sent. The whole total lowers this trip\'s profit.'),
        spentOn, driver.field, e && takeOut(), e && reasonField()
      ],
      save: values => store(e ? 'PUT' : 'POST', `/api/expenses${e ? `/${e.id}` : ''}`, { ...values, diary: true, version: e?.version }, `${e ? 'Diary total changed' : 'Diary total saved'}: ${tripName(Number(values.tripId))}.`)
    });
  }

  function editExpense(e, preset) {
    const several = e?.payments.length > 1, only = e?.payments[0];
    const group = choiceField('What kind of expense?', 'countsIn', [['trip', 'Trip'], ['truck', 'Truck'], ['other', 'Other']], e?.counts_in ?? (preset && 'trip'));
    const trip = selectField('Trip', 'tripId', [['', 'Choose'], ...tripChoices()], e?.trip_id ?? preset?.id);
    const truck = selectField('Truck', 'truckId', [['', 'Choose'], ...data.trucks.map(t => [t.id, t.name])], e?.truck_id);
    const amount = moneyField('Full amount', 'amount', e ? String(e.amount / 100) : ''), spentOn = dayField('Date', 'spentOn', e?.spent_on ?? endDay(preset));
    const part = tickField('Only part is paid so far', 'part', Boolean(e?.left)), now = moneyField('Paid now', 'paidNow', e?.left ? String((only?.amount ?? 0) / 100) : ''), info = el('p', { className: 'mute' });
    const kind = () => group.querySelector(':checked')?.value, tripId = () => Number(box(trip, 'tripId').value) || null;
    const truckId = () => kind() === 'trip' ? tripOf(tripId())?.truck_id : kind() === 'truck' ? Number(box(truck, 'truckId').value) || undefined : undefined;
    const paid = several ? null : paidByFields(only?.paid_by, only?.driver_id, () => driverOf(truckId(), kind() === 'trip' ? tripId() : null));
    let ownDay = Boolean(e);
    spentOn.addEventListener('input', () => { ownDay = true; });
    trip.addEventListener('input', () => { if (!ownDay) box(spentOn, 'spentOn').value = endDay(tripOf(tripId())); });
    function update() {
      const full = paiseIn(box(amount, 'amount')), partly = box(part, 'part').checked;
      trip.hidden = kind() !== 'trip';
      truck.hidden = kind() !== 'truck';
      now.hidden = !partly;
      paid?.update();
      info.textContent = [
        kind() === 'other' || truckId() ? `${lowers(kind(), tripId(), truckId())}.` : '',
        partly && full ? `Left to pay: ${rupees(Math.max(0, leftToPay(full, [{ amount: paiseIn(box(now, 'paidNow')) }])))}.` : ''
      ].filter(Boolean).join(' ');
    }
    for (const field of [group, trip, truck, amount, part, now]) field.addEventListener('input', update);
    update();
    openForm({
      title: e ? 'Edit expense' : 'Add expense',
      fields: [
        group, trip, truck, textField('What was it for?', 'what', e?.what ?? '', { maxLength: 400, placeholder: 'Such as clutch repair or parking' }), amount,
        ...(several ? [el('p', { className: 'mute' }, `${count(e.payments.length, 'payment')} were made on this bill, ${rupees(sum(e.payments))} in all. Change them one by one from the bill.`)] : [...paid.fields, part, now]),
        info, e && takeOut(), moreFields(spentOn, e && reasonField())
      ],
      save: values => store(e ? 'PUT' : 'POST', `/api/expenses${e ? `/${e.id}` : ''}`, { ...values, version: e?.version }, `${e ? 'Expense changed' : 'Expense saved'}: ${values.what}.`)
    });
  }

  function pay(e, payment) {
    const before = leftWithout(e.amount, e.payments, payment?.id), after = el('p', { className: 'mute' });
    const amount = moneyField('Amount paid', 'amount', payment ? String(payment.amount / 100) : typed(e.left));
    const paid = paidByFields(payment?.paid_by ?? 'business', payment?.driver_id, () => driverOf(e.truck_id, e.trip_id));
    const update = () => { after.textContent = `Full bill ${rupees(e.amount)}. Left before this: ${rupees(before)}. After: ${rupees(Math.max(0, before - paiseIn(box(amount, 'amount'))))}.`; };
    amount.addEventListener('input', update);
    update();
    openForm({
      title: payment ? 'Edit payment' : `Pay for ${e.what}`,
      fields: [amount, after, ...paid.fields, dayField('Paid on', 'paidOn', payment?.paid_on ?? today()),
        payment && el('p', { className: 'mute' }, 'If this was never paid, change the amount to 0.'), payment && reasonField()],
      extra: payment && historyOf(`/api/payments/${payment.id}`, payment, (key, value) => ({
        amount: () => ['Amount', rupees(value)], paid_by: () => ['Paid by', BY[value]], driver_id: () => ['Driver', driverName(value)], paid_on: () => ['Paid on', shortDay(value)], expense_id: () => ['Bill', String(value)]
      })[key]()),
      save: values => store(payment ? 'PUT' : 'POST', `/api/payments${payment ? `/${payment.id}` : ''}`, { ...values, expenseId: String(e.id), version: payment && e.version }, payment ? 'Payment changed.' : 'Payment saved.')
    });
  }

  await refresh();
  const wanted = data.trips.find(t => String(t.id) === new URLSearchParams(location.search).get('trip'));
  if (wanted) { history.replaceState(null, '', '/expenses'); editExpense(undefined, wanted); }
  return [
    notice, done,
    el('div', { className: 'acts wide' }, el('button', { className: 'go', onclick: () => editExpense() }, 'Add expense'), el('button', { onclick: () => editDiary() }, 'Diary total')),
    el('section', { className: 'card' }, el('h2', {}, 'Expenses'), groupsBox),
    el('section', { className: 'card' }, el('h2', { className: 'split' }, 'Bills left to pay ', billsTotal), billsBox)
  ];
}
