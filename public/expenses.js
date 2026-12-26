import { dayInIndia, groupExpenses, leftToPay, leftWithout, sum } from './expense-rules.js';
import { costsCard } from './costs.js';
import { driversCard } from './drivers.js';
import { oldMoney } from './old-money.js';
import { fastagCard } from './fastag.js';
import { api, box, choiceField, count, dayField, deleteButton, driverField, el, firstFew, folder, historyOf, moneyField, moreFields, openDetails, openForm, PAID_BY, paidByFields, paiseIn, reasonField, route, row, rupees, saver, selectField, shortDay, textField, tickField, today, typed, underForm, warn } from './page.js';

const TABS = { trip: 'Trip', truck: 'Truck', other: 'Other', monthly: 'Monthly', bills: 'Bills', fastag: 'FASTag', drivers: 'Drivers' };
const GROUP = { trip: 'Trip expenses', truck: 'Truck expenses', other: 'Other expenses' };

export async function expensesPage() {
  const { notice, done, store } = saver(refresh), fastag = fastagCard(store), monthly = costsCard(store), driverMoney = driversCard(store, id => details(data.expenses.find(e => e.id === id)));
  const perGroup = make => ({ trip: make(), truck: make(), other: make() }), boxes = perGroup(() => el('div')), totals = perGroup(() => el('b'));
  const badges = { fastag: el('span', { className: 'badge', role: 'img' }), drivers: el('span', { className: 'badge', role: 'img' }) };
  const billsBox = el('div'), billsTotal = el('b');
  let data = { expenses: [], trips: [], trucks: [], drivers: [], old: [] };
  const oldBills = oldMoney(store, () => data.drivers);
  const nameOf = (list, id, none) => id == null ? none : list.find(x => x.id === id)?.name ?? 'unknown';
  const truckName = id => nameOf(data.trucks, id, 'no truck'), driverName = id => nameOf(data.drivers, id, 'no driver');
  const tripOf = id => data.trips.find(t => t.id === id);
  const tripName = id => { const trip = tripOf(id); return trip ? route(trip) : id == null ? 'no trip' : 'a deleted trip'; };
  const tripChoices = () => data.trips.map(t => [t.id, `${truckName(t.truck_id)}: ${route(t)}, ${shortDay(t.started_at)}`]);
  const place = e => e.counts_in === 'trip' ? tripName(e.trip_id) : e.counts_in === 'truck' ? truckName(e.truck_id) : 'Other';

  async function refresh() {
    [data] = await Promise.all([api('GET', '/api/expenses'), fastag.refresh(), driverMoney.refresh()]);
    monthly.refresh(data);
    const bills = data.expenses.filter(e => e.left > 0), old = data.old.filter(m => m.left > 0);
    billsTotal.textContent = rupees(sum([...bills, ...old].map(e => ({ amount: e.left }))));
    billsBox.replaceChildren(...firstFew([...old.map(m => row(m.name, ['Old bill', m.due_on && `Due ${shortDay(m.due_on)}`], rupees(m.left), () => oldBills.details(m))), ...bills.map(e => row(e.what, [`${place(e)}, ${shortDay(e.spent_on)}`, `Full bill ${rupees(e.amount)}`], rupees(e.left), () => details(e)))]));
    if (!bills.length && !old.length) billsBox.append(el('p', { className: 'pad mute' }, 'No bills to pay.'));

    const { trip, truck, other } = groupExpenses(data.expenses), folds = { trip: folder(boxes.trip), truck: folder(boxes.truck) };
    // Trips follow the order they ran in, newest first.
    const trips = trip.parts.map(p => ({ ...p, trip: tripOf(p.id) })).sort((a, b) => b.trip.started_at.localeCompare(a.trip.started_at));
    const rows = {
      trip: trips.map(p => folds.trip(`trip ${p.id}`, route(p.trip), `${truckName(p.trip.truck_id)}, ${shortDay(p.trip.started_at)}`, rupees(p.total), p.items.map(expenseLine))),
      truck: truck.parts.sort((a, b) => a.id - b.id).map(p => folds.truck(`truck ${p.id}`, truckName(p.id), count(p.items.length, 'expense'), rupees(p.total), p.items.map(expenseLine))),
      other: other.items.map(expenseLine)
    };
    for (const [group, { total }] of Object.entries({ trip, truck, other })) {
      totals[group].textContent = rupees(total);
      boxes[group].replaceChildren(...(rows[group].length ? firstFew(rows[group]) : [el('p', { className: 'pad mute' }, 'Nothing here yet.')]));
    }
    for (const [tab, waiting] of Object.entries({ fastag: fastag.waiting(), drivers: driverMoney.waiting() })) {
      badges[tab].textContent = waiting || '';
      badges[tab].ariaLabel = waiting ? `${waiting} to check` : null;
    }
  }
  const payer = p => p.paid_by === 'driver' ? driverName(p.driver_id) : PAID_BY[p.paid_by];
  const expenseLine = e => {
    const paid = e.payments.filter(p => p.amount), by = [...new Set(paid.map(payer))].join(', ');
    return el('button', { className: 'line', onclick: () => details(e) }, el('span', {}, e.what,
      el('small', {}, `${shortDay(e.spent_on)}${by && !paid.some(p => p.paid_by === 'unknown') ? `, paid by ${by}` : ''}`),
      paid.some(p => p.paid_by === 'unknown') ? warn('Paid by: not known') : null, e.left > 0 ? el('small', {}, `${rupees(e.left)} left to pay`) : null), el('span', {}, rupees(e.amount)));
  };
  const lowers = group => group === 'trip' ? 'Lowers the trip\'s profit'
    : group === 'truck' ? 'Lowers the truck\'s monthly profit' : 'Shared by all trucks';

  function details(e) {
    const line = (label, amount) => el('div', { className: 'line' }, el('span', {}, label), el('span', {}, rupees(amount)));
    openDetails(e.what,
      el('p', { className: 'pad mute' }, `${place(e)}, ${shortDay(e.spent_on)}${e.counts_in === 'truck' && e.trip_id ? `, during ${tripName(e.trip_id)}` : ''}. ${lowers(e.counts_in)}.`),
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

  /** Shows the tab an entry went to, keeping the message that it was saved. */
  const openTab = tab => { history.replaceState(null, '', `#${tab}`); showTab(); };
  const driverOf = (truckId, tripId) => tripOf(tripId)?.driver_id ?? data.drivers.find(d => d.truck_id === truckId)?.id;
  const endDay = trip => trip?.ended_at ? dayInIndia(trip.ended_at) : today();
  const remove = (e, name = e.what) => underForm(deleteButton(name, `/api/expenses/${e.id}`, store));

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
        el('p', { className: 'mute' }, 'Leave out fuel, FASTag tolls, bhatta, freight received and money you sent.'),
        spentOn, driver.field, e && reasonField()
      ],
      extra: e && remove(e, `diary total, ${rupees(e.amount)}`),
      save: values => store(e ? 'PUT' : 'POST', `/api/expenses${e ? `/${e.id}` : ''}`, { ...values, diary: true, version: e?.version }, `${e ? 'Diary total changed' : 'Diary total saved'}: ${tripName(Number(values.tripId))}.`).then(() => openTab('trip'))
    });
  }

  function editExpense(e, preset, newGroup = preset && 'trip') {
    const several = e?.payments.length > 1, only = e?.payments[0];
    const group = choiceField('Expense for', 'countsIn', [['trip', 'Trip'], ['truck', 'Truck'], ['other', 'Other']], e?.counts_in ?? newGroup);
    const trip = selectField('Trip', 'tripId', [['', 'Choose'], ...tripChoices()], e?.trip_id ?? preset?.id);
    const truck = selectField('Truck', 'truckId', [['', 'Choose'], ...data.trucks.map(t => [t.id, t.name])], e?.truck_id);
    const amount = moneyField('Full amount', 'amount', e ? String(e.amount / 100) : ''), spentOn = dayField('Date', 'spentOn', e?.spent_on ?? endDay(preset));
    const part = tickField('Only part is paid', 'part', Boolean(e?.left)), now = moneyField('Paid now', 'paidNow', e?.left ? String((only?.amount ?? 0) / 100) : ''), info = el('p', { className: 'mute' });
    const kind = () => group.querySelector(':checked')?.value, tripId = () => Number(box(trip, 'tripId').value) || null;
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
        ...(several ? [el('p', { className: 'mute' }, `${count(e.payments.length, 'payment')}, ${rupees(sum(e.payments))} in all. Edit them from the bill.`)] : [...paid.fields, part, now]),
        info, moreFields(spentOn, e && reasonField())
      ],
      extra: e && remove(e),
      save: values => store(e ? 'PUT' : 'POST', `/api/expenses${e ? `/${e.id}` : ''}`, { ...values, version: e?.version }, `${e ? 'Expense changed' : 'Expense saved'}: ${values.what}.`).then(() => openTab(values.countsIn))
    });
  }

  function pay(e, payment) {
    const before = leftWithout(e.amount, e.payments, payment?.id), after = el('p', { className: 'mute' });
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

  await refresh();
  const link = new URLSearchParams(location.search), of = (list, name) => list.find(x => String(x.id) === link.get(name));
  const wanted = { trip: of(data.trips, 'trip'), diary: of(data.trips, 'diary'), expense: of(data.expenses, 'expense'), old: of(data.old, 'old') };
  if (link.size) history.replaceState(null, '', `/expenses${location.hash}`);
  if (wanted.trip) editExpense(undefined, wanted.trip);
  else if (wanted.diary) editDiary(undefined, wanted.diary);
  else if (wanted.expense) details(wanted.expense);
  else if (wanted.old) oldBills.details(wanted.old);
  else await fastag.openLink(link);
  const button = (text, onclick, go = true) => el('button', { className: go ? 'go' : '', onclick }, text), acts = (...buttons) => el('div', { className: 'acts wide' }, ...buttons);
  const card = (title, total, box) => el('section', { className: 'card wide' }, el('h2', { className: 'split' }, `${title} `, total), box);
  const group = (name, ...more) => [acts(button('Add expense', () => editExpense(undefined, undefined, name)), ...more), card(GROUP[name], totals[name], boxes[name])];
  const parts = {
    trip: group('trip', button('Diary total', () => editDiary(), false)), truck: group('truck'), other: group('other'),
    monthly: [acts(button('Monthly or yearly cost', monthly.add)), monthly.card],
    bills: [card('Bills left to pay', billsTotal, billsBox)],
    fastag: [acts(button('Upload FASTag statement', fastag.upload)), fastag.card],
    drivers: [acts(button('Money to driver', driverMoney.sendMoney)), driverMoney.card]
  };
  // Each tab is a link such as #truck, so reloading or going back opens the same one.
  const links = Object.entries(TABS).map(([tab, name]) => el('a', { href: `#${tab}` }, name, badges[tab]));
  function showTab() {
    const open = Object.keys(TABS).find(tab => location.hash === `#${tab}`) ?? 'trip';
    for (const link of links) link.ariaCurrent = link.hash === `#${open}` ? 'true' : null;
    for (const [tab, nodes] of Object.entries(parts)) for (const node of nodes) node.hidden = tab !== open;
  }
  addEventListener('hashchange', () => { done.textContent = ''; showTab(); });
  showTab();
  return [el('div', { className: 'tabs wide', role: 'navigation', ariaLabel: 'Expenses' }, ...links), notice, done, ...Object.values(parts).flat()];
}
