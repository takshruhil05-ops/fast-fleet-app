// Every form about expenses and bills, and the window of one expense.
import { dayInIndia, leftToPay, leftWithout, sum } from './expense-rules.js';
import { oldMoney } from './old-money.js';
import { box, cards, changesOf, choiceField, count, dayField, deleteButton, driverField, el, historyOf, moneyField, moreFields, openDetails, openForm, PAID_BY, paidByFields, paiseIn, pill, reasonField, route, rupees, selectField, shortDay, textField, tickField, today, truckField, typed, underForm } from './page.js';

const GROUP = { trip: 'Trip expense', truck: 'Truck expense', other: 'Other expense' };

/** `store` saves an entry and reloads the page. `load` takes the answer of /api/expenses. */
export function billForms(store) {
  let data = { expenses: [], trips: [], trucks: [], drivers: [], old: [] };
  const load = answer => { data = answer; };
  const oldBills = oldMoney(store, () => data.drivers);
  const nameOf = (list, id, none) => id == null ? none : list.find(x => x.id === id)?.name ?? 'unknown';
  const truckName = id => nameOf(data.trucks, id, 'no truck'), driverName = id => nameOf(data.drivers, id, 'no driver');
  const tripOf = id => data.trips.find(t => t.id === id);
  const tripName = id => { const trip = tripOf(id); return trip ? route(trip) : id == null ? 'no trip' : 'a deleted trip'; };
  const tripChoices = () => data.trips.map(t => [t.id, `${truckName(t.truck_id)}: ${route(t)}, ${shortDay(t.started_at)}`]);
  const payer = p => p.paid_by === 'driver' ? driverName(p.driver_id) : PAID_BY[p.paid_by];
  /** Whose cost it is: "Truck 2, Delhi to Jaipur". */
  const place = e => e.counts_in === 'trip' ? `${truckName(tripOf(e.trip_id)?.truck_id)}, ${tripName(e.trip_id)}` : e.counts_in === 'truck' ? truckName(e.truck_id) : 'All trucks';
  const lowers = group => group === 'trip' ? 'Lowers the trip\'s profit' : group === 'truck' ? 'Lowers the truck\'s monthly profit' : 'Shared by all trucks';

  function details(e) {
    openDetails(e.what,
      el('p', { className: 'quiet' }, `${place(e)}, ${shortDay(e.spent_on)}${e.counts_in === 'truck' && e.trip_id ? `, during ${tripName(e.trip_id)}` : ''}. ${lowers(e.counts_in)}.`),
      cards([[e.diary ? 'Diary total' : 'Full bill', e.amount], !e.diary && ['Left to pay', e.left, null, e.left > 0 ? 'warn' : '']], 'lead'),
      e.payments.length > 0 && el('h3', {}, 'Paid'), e.payments.length > 0 && cards(e.payments.map(p => [payer(p), p.amount, shortDay(p.paid_on), '', e.diary ? null : () => pay(e, p)])),
      el('div', { className: 'does' },
        e.left > 0 && pill('Pay the rest', () => pay(e), 'go'), pill(e.diary ? 'Edit diary total' : 'Edit expense', () => e.diary ? editDiary(e) : editExpense(e)),
        pill('History', () => openDetails(`History, ${e.what}`, changesOf(`/api/expenses/${e.id}`, e, change)))));
  }
  const change = (key, value) => ({
    what: () => ['What for', value], counts_in: () => ['Group', GROUP[value]], trip_id: () => ['Trip', tripName(value)], truck_id: () => ['Truck', value == null ? 'none of its own' : truckName(value)],
    amount: () => ['Full amount', rupees(value)], spent_on: () => ['Date', shortDay(value)], diary: () => ['Diary total', value ? 'yes' : 'no'],
    category_id: () => ['Old type', 'changed'], note: () => ['Note', value ?? 'none'], no_receipt: () => ['No receipt', value ? 'yes' : 'no'] // from when expenses had types
  })[key]();

  const driverOf = (truckId, tripId) => tripOf(tripId)?.driver_id ?? data.drivers.find(d => d.truck_id === truckId)?.id;
  const endDay = trip => trip?.ended_at ? dayInIndia(trip.ended_at) : today();
  const remove = (e, name = e.what) => underForm(deleteButton(name, `/api/expenses/${e.id}`, store));

  /** `preset` is the trip it is for, when the page knows it. */
  function editDiary(e, preset) {
    const trip = selectField('Trip', 'tripId', [['', 'Choose'], ...tripChoices()], e?.trip_id ?? preset?.id), chosen = () => tripOf(Number(box(trip, 'tripId').value));
    const spentOn = dayField('Date', 'spentOn', e?.spent_on ?? endDay(preset)), driver = driverField(data.drivers, e?.payments[0]?.driver_id, () => driverOf(chosen()?.truck_id, chosen()?.id));
    let ownDay = e ? e.spent_on !== endDay(tripOf(e.trip_id)) : false;
    spentOn.addEventListener('input', () => { ownDay = true; });
    trip.addEventListener('input', () => { driver.update(); if (!ownDay) box(spentOn, 'spentOn').value = endDay(chosen()); });
    openForm({
      title: e ? 'Edit diary total' : 'Diary total',
      fields: [
        trip, moneyField('Total from the diary', 'amount', e ? String(e.amount / 100) : ''),
        el('p', {}, 'Leave out fuel, FASTag tolls, bhatta, freight received and money you sent.'),
        spentOn, driver.field, e && reasonField()
      ],
      extra: e && remove(e, `diary total, ${rupees(e.amount)}`),
      save: values => store(e ? 'PUT' : 'POST', `/api/expenses${e ? `/${e.id}` : ''}`, { ...values, diary: true, version: e?.version }, `${e ? 'Diary total changed' : 'Diary total saved'}: ${tripName(Number(values.tripId))}.`)
    });
  }

  /** `preset` says what a new expense is for: a trip, a truck or neither. */
  function editExpense(e, preset) {
    const several = e?.payments.length > 1, only = e?.payments[0];
    const group = choiceField('Expense for', 'countsIn', [['trip', 'Trip'], ['truck', 'Truck'], ['other', 'Other']], e?.counts_in ?? (preset?.trip_id ? 'trip' : preset?.truck_id ? 'truck' : preset?.group));
    const trip = selectField('Trip', 'tripId', [['', 'Choose'], ...tripChoices()], e?.trip_id ?? preset?.trip_id);
    const truck = truckField(data.trucks, e?.truck_id ?? preset?.truck_id);
    const amount = moneyField('Full amount', 'amount', e ? String(e.amount / 100) : ''), spentOn = dayField('Date', 'spentOn', e?.spent_on ?? endDay(tripOf(preset?.trip_id)));
    const part = tickField('Only part is paid', 'part', Boolean(e?.left)), now = moneyField('Paid now', 'paidNow', e?.left ? String((only?.amount ?? 0) / 100) : ''), info = el('p');
    const kind = () => box(group, 'countsIn').value, tripId = () => Number(box(trip, 'tripId').value) || null;
    const truckId = () => kind() === 'trip' ? tripOf(tripId())?.truck_id : kind() === 'truck' ? Number(box(truck, 'truckId').value) || undefined : undefined;
    const paid = several ? null : paidByFields(data.drivers, only?.paid_by, only?.driver_id, () => driverOf(truckId(), kind() === 'trip' ? tripId() : null));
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
        kind() === 'other' || truckId() ? `${lowers(kind())}.` : '',
        partly && full ? `Left to pay: ${rupees(Math.max(0, leftToPay(full, [{ amount: paiseIn(box(now, 'paidNow')) }])))}.` : ''
      ].filter(Boolean).join(' ');
    }
    for (const field of [group, trip, truck, amount, part, now]) field.addEventListener('input', update);
    update();
    openForm({
      title: e ? 'Edit expense' : 'Add expense',
      fields: [
        group, trip, truck, textField('What was it for?', 'what', e?.what ?? '', { maxLength: 400, placeholder: 'Such as clutch repair or parking' }), amount,
        ...(several ? [el('p', {}, `${count(e.payments.length, 'payment')}, ${rupees(sum(e.payments))} in all. Edit them from the bill.`)] : [...paid.fields, part, now]),
        info, moreFields(spentOn, e && reasonField())
      ],
      extra: e && remove(e),
      save: values => store(e ? 'PUT' : 'POST', `/api/expenses${e ? `/${e.id}` : ''}`, { ...values, version: e?.version }, `${e ? 'Expense changed' : 'Expense saved'}: ${values.what}.`)
    });
  }

  function pay(e, payment) {
    const before = leftWithout(e.amount, e.payments, payment?.id), after = el('p');
    const amount = moneyField('Amount paid', 'amount', payment ? String(payment.amount / 100) : typed(e.left));
    const paid = paidByFields(data.drivers, payment?.paid_by ?? 'business', payment?.driver_id, () => driverOf(e.truck_id, e.trip_id));
    const update = () => { after.textContent = `Left now ${rupees(before)}, after this ${rupees(Math.max(0, before - paiseIn(box(amount, 'amount'))))}.`; };
    amount.addEventListener('input', update);
    update();
    openForm({
      title: payment ? 'Edit payment' : `Pay for ${e.what}`,
      fields: [amount, after, ...paid.fields, dayField('Paid on', 'paidOn', payment?.paid_on ?? today()), payment && reasonField()],
      extra: payment && underForm(deleteButton(`payment, ${rupees(payment.amount)}`, `/api/payments/${payment.id}`, store), historyOf(`/api/payments/${payment.id}`, payment, (key, value) => ({
        amount: () => ['Amount', rupees(value)], paid_by: () => ['Paid by', PAID_BY[value]], driver_id: () => ['Driver', driverName(value)], paid_on: () => ['Paid on', shortDay(value)], expense_id: () => ['Bill', String(value)]
      })[key]())),
      save: values => store(payment ? 'PUT' : 'POST', `/api/payments${payment ? `/${payment.id}` : ''}`, { ...values, expenseId: String(e.id), version: payment && e.version }, payment ? 'Payment changed.' : 'Payment saved.')
    });
  }

  /** Opens what a link is about. Returns whether there was anything. */
  function openLink(link) {
    const of = (list, name) => list.find(x => String(x.id) === link.get(name)), trip = of(data.trips, 'trip'), diary = of(data.trips, 'diary'), expense = of(data.expenses, 'expense'), old = of(data.old, 'old');
    if (trip) editExpense(undefined, { trip_id: trip.id });
    else if (diary) editDiary(undefined, diary);
    else if (expense) details(expense);
    else if (old) oldBills.details(old);
    return Boolean(trip ?? diary ?? expense ?? old);
  }
  return { load, oldBills, details, editDiary, editExpense, pay, openLink, place, truckName, find: id => data.expenses.find(e => e.id === id) };
}
