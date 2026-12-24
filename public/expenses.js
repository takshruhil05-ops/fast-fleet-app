import { diaryForm } from './diary.js';
import { leftToPay, sum, tripOn } from './expense-rules.js';
import { api, box, choiceField, count, dayField, el, historyOf, moneyField, moreFields, openDetails, openForm, paiseIn, reasonField, route, row, rupees, saver, selectField, shortDay, textField, tickField, today, typed, warn } from './page.js';
import { photoBox, photoStrip } from './photos.js';

const BY = { business: 'Business', driver: 'Driver', unknown: 'Not known' };
const SHOWN = 10;
export const categoryName = c => c ? c.name + (c.hindi ? ` (${c.hindi})` : '') : 'Unknown category';
/** A list of categories in their groups. `more` adds other groups. */
export function categoryField(label, name, categories, value, more = [], props = {}) {
  const of = kind => categories.filter(c => c.kind === kind).map(c => [c.id, categoryName(c)]);
  return el('label', {}, label, el('select', { name, ...props }, el('option', { value: '' }, 'Choose'),
    ...[['Trip cost', of('trip')], ['Truck cost', of('truck')], ...more].map(([title, options]) => el('optgroup', { label: title },
      ...options.map(([id, text]) => el('option', { value: id, selected: String(id) === String(value ?? '') }, text))))));
}

export async function expensesPage() {
  const { notice, done, store } = saver(refresh);
  const listBox = el('div'), billsBox = el('div'), billsTotal = el('b'), pagesBox = el('div');
  let data = { expenses: [], pages: [], categories: [], trips: [], trucks: [], drivers: [] };
  const nameOf = (list, id, none) => id == null ? none : list.find(x => x.id === id)?.name ?? 'unknown';
  const truckName = id => nameOf(data.trucks, id, 'no truck'), driverName = id => nameOf(data.drivers, id, 'no driver');
  const tripName = id => { const trip = data.trips.find(t => t.id === id); return trip ? route(trip) : 'no trip'; };
  const category = id => data.categories.find(c => c.id === id);

  async function refresh() {
    data = await api('GET', '/api/expenses');
    const bills = data.expenses.filter(e => e.left > 0);
    billsTotal.textContent = rupees(bills.reduce((total, e) => total + e.left, 0));
    fill(billsBox, bills.map(e => row(categoryName(category(e.category_id)), [`${truckName(e.truck_id)}, ${shortDay(e.spent_on)}`, `Full bill ${rupees(e.amount)}`], rupees(e.left), () => details(e))), 'No bills are waiting to be paid.');
    fill(listBox, data.expenses.map(expenseRow), data.trucks.length ? 'No expenses yet.' : 'No expenses yet. Add your trucks in Settings first.');
    fill(pagesBox, data.pages.map(p => row(tripName(p.trip_id), [
      `${driverName(p.driver_id)}, ${shortDay(p.written_on)}`, p.lines.length ? count(p.lines.length, 'line') : warn('Not typed yet'),
      p.totals.difference ? warn(`The driver wrote ${rupees(p.written_total)}: ${differs(p.totals.difference)}`) : null, unclear(p) ? warn(`${count(unclear(p), 'line')} unclear`) : null
    ], rupees(p.totals.total), () => editPage(p))), 'No diary pages yet.');
  }
  /** Shows the first few, and the rest on request. */
  function fill(parent, rows, none) {
    const rest = rows.slice(SHOWN);
    parent.replaceChildren(...rows.slice(0, SHOWN));
    if (rest.length) { const all = el('button', { className: 'row edit', onclick: () => all.replaceWith(...rest) }, `Show all ${rows.length}`); parent.append(all); }
    if (!rows.length) parent.append(el('p', { className: 'pad mute' }, none));
  }
  const unclear = page => page.lines.filter(l => l.unclear && l.amount).length;
  const differs = difference => `${rupees(Math.abs(difference))} ${difference > 0 ? 'more' : 'less'} than the lines`;
  const paidText = e => [...new Set(e.payments.filter(p => p.amount).map(p => p.paid_by === 'driver' ? driverName(p.driver_id) : BY[p.paid_by]))].join(', ');
  const expenseRow = e => row(categoryName(category(e.category_id)), [
    `${truckName(e.truck_id)}, ${shortDay(e.spent_on)}${e.trip_id ? `, ${tripName(e.trip_id)}` : ''}`, e.words ?? e.note,
    e.payments.some(p => p.paid_by === 'unknown' && p.amount) ? warn('Who paid is not known') : paidText(e) && `Paid by ${paidText(e)}`,
    e.left > 0 ? `${rupees(e.left)} left to pay` : null, e.unclear && e.amount ? warn('Writing is unclear') : null
  ], rupees(e.amount), () => details(e));
  const lowers = (countsIn, tripId, truckId) => countsIn === 'trip' ? `Lowers the profit of the trip ${tripName(tripId)}` : `Lowers ${truckName(truckId)}'s monthly profit${tripId ? ', not the trip\'s' : ''}`;

  function details(e) {
    const line = (label, amount, small) => el('div', { className: 'line' }, el('span', {}, label, small && el('small', {}, small)), el('span', {}, rupees(amount)));
    openDetails(categoryName(category(e.category_id)),
      el('p', { className: 'pad mute' }, `${truckName(e.truck_id)}, ${shortDay(e.spent_on)}, ${tripName(e.trip_id)}. ${lowers(e.counts_in, e.trip_id, e.truck_id)}.${e.no_receipt ? ' No receipt.' : ''}`),
      e.words || e.note ? el('p', { className: 'pad' }, [e.words, e.note].filter(Boolean).join(' - ')) : null,
      line('Full bill', e.amount),
      ...e.payments.map(p => el('button', { className: 'line', onclick: () => pay(e, p) }, el('span', {}, 'Paid', el('small', {}, `${p.paid_by === 'driver' ? driverName(p.driver_id) : BY[p.paid_by]}, ${shortDay(p.paid_on)}`)), el('span', {}, rupees(-p.amount), ' ', el('span', { className: 'edit' }, 'Edit')))),
      el('div', { className: 'line total' }, el('span', {}, 'Left to pay'), el('span', {}, rupees(e.left))),
      photoStrip([...e.photos, ...e.payments.flatMap(p => p.photos)]),
      el('div', { className: 'pad acts' },
        e.left > 0 ? el('button', { className: 'go', onclick: () => pay(e) }, 'Pay the rest') : null,
        el('button', { onclick: () => editExpense(e) }, 'Edit expense'),
        e.page_id ? el('button', { onclick: () => editPage(data.pages.find(p => p.id === e.page_id)) }, 'Open diary page') : null),
      el('div', { className: 'pad' }, historyOf(`/api/expenses/${e.id}`, e, (key, value) => ({
        category_id: () => ['Category', categoryName(category(value))], trip_id: () => ['Trip', tripName(value)], truck_id: () => ['Truck', value == null ? 'the trip\'s truck' : truckName(value)],
        counts_in: () => ['Lowers', value === 'trip' ? 'trip profit' : 'truck profit'], amount: () => ['Full amount', rupees(value)], spent_on: () => ['Date', shortDay(value)],
        note: () => ['Note', value ?? 'none'], no_receipt: () => ['No receipt', value ? 'yes' : 'no']
      })[key]())));
  }

  /** The "Paid by" choice, with the driver's name asked only when a driver paid. `usual` finds the driver to fill in. */
  function paidByFields(value, driverId, usual) {
    const by = choiceField('Paid by', 'paidBy', Object.entries(BY), value);
    const driver = selectField('Which driver paid?', 'driverId', [['', 'Choose'], ...data.drivers.map(d => [d.id, d.name])], driverId);
    let own = driverId != null;
    const update = () => { driver.hidden = by.querySelector(':checked')?.value !== 'driver'; if (!own) box(driver, 'driverId').value = usual() ?? ''; };
    by.addEventListener('input', update);
    driver.addEventListener('input', () => { own = true; });
    update();
    return { fields: [by, driver], update };
  }
  const driverOf = (truckId, tripId) => data.trips.find(t => t.id === tripId)?.driver_id ?? data.drivers.find(d => d.truck_id === truckId)?.id;

  function editExpense(e, trip) {
    const several = e?.payments.length > 1, only = e?.payments[0];
    const truck = selectField('Truck', 'truckId', [['', 'Choose'], ...data.trucks.map(t => [t.id, t.name])], e?.truck_id ?? trip?.truck_id);
    const what = categoryField('What for', 'categoryId', data.categories, e?.category_id);
    const amount = moneyField('Full amount', 'amount', e ? String(e.amount / 100) : '');
    const spentOn = dayField('Date', 'spentOn', e?.spent_on ?? (trip?.ended_at ? shortenDay(trip.ended_at) : today()));
    const tripField = el('label', {}, 'Trip', el('select', { name: 'tripId' }));
    const counts = choiceField('Lowers the profit of', 'countsIn', [['trip', 'The trip'], ['truck', 'The truck']], e?.counts_in);
    const noReceipt = tickField('No receipt was given', 'noReceipt', e?.no_receipt ?? false);
    const now = moneyField('Paid now', 'paidNow', e && only && e.left ? String(only.amount / 100) : ''), info = el('p', { className: 'mute' });
    const part = tickField('Only part is paid so far', 'part', Boolean(e?.left));
    const truckId = () => Number(box(truck, 'truckId').value), chosen = () => category(Number(box(what, 'categoryId').value)), tripId = () => Number(box(tripField, 'tripId').value) || null;
    const paid = several ? null : paidByFields(only?.paid_by, only?.driver_id, () => driverOf(truckId(), tripId()));

    // Each of these is filled in from the boxes above it until someone chooses differently.
    let ownTrip = Boolean(e || trip), ownCounts = Boolean(e), ownReceipt = Boolean(e);
    function listTrips(keep) {
      const list = data.trips.filter(t => t.truck_id === truckId());
      box(tripField, 'tripId').replaceChildren(el('option', { value: '' }, 'No trip'), ...list.map(t => el('option', { value: t.id }, `${route(t)}, ${shortDay(t.started_at)}`)));
      box(tripField, 'tripId').value = keep ?? '';
    }
    const guessTrip = () => { if (!ownTrip) box(tripField, 'tripId').value = tripOn(data.trips, truckId(), box(spentOn, 'spentOn').value)?.id ?? ''; };
    const more = moreFields(spentOn, tripField, counts, noReceipt, textField('Note', 'note', e?.note ?? '', { maxLength: 300 }), e && reasonField());
    function update() {
      const c = chosen(), full = paiseIn(box(amount, 'amount')), partly = box(part, 'part').checked;
      if (c && !ownCounts) counts.querySelectorAll('input').forEach(i => { i.checked = i.value === c.kind; });
      if (c && !ownReceipt) box(noReceipt, 'noReceipt').checked = c.no_receipt;
      now.hidden = !partly;
      paid?.update();
      const countsIn = counts.querySelector(':checked')?.value, needsTrip = countsIn === 'trip' && !tripId() && truckId();
      if (needsTrip) more.open = true;
      info.textContent = [
        c && truckId() ? needsTrip ? 'This is a trip cost. Choose the trip below.' : `${lowers(countsIn, tripId(), truckId())}.` : '',
        partly && full ? `Left to pay: ${rupees(Math.max(0, leftToPay(full, [{ amount: paiseIn(box(now, 'paidNow')) }])))}.` : ''
      ].filter(Boolean).join(' ');
    }
    truck.addEventListener('input', () => { ownTrip = false; listTrips(); guessTrip(); });
    spentOn.addEventListener('input', guessTrip);
    tripField.addEventListener('input', () => { ownTrip = true; });
    counts.addEventListener('input', () => { ownCounts = true; });
    noReceipt.addEventListener('input', () => { ownReceipt = true; });
    what.addEventListener('input', () => { if (e && chosen()?.kind !== category(e.category_id)?.kind) ownCounts = false; });
    for (const field of [truck, what, amount, spentOn, tripField, counts, part, now]) field.addEventListener('input', update);
    listTrips(e ? e.trip_id : trip?.id);
    update();
    openForm({
      title: e ? 'Edit expense' : 'Add expense',
      fields: [
        truck, what, e?.words ? el('p', { className: 'mute' }, `The driver wrote: ${e.words}`) : null, amount,
        ...(several ? [el('p', { className: 'mute' }, `${count(e.payments.length, 'payment')} were made on this bill, ${rupees(sum(e.payments))} in all. Change them one by one from the bill.`)] : [...paid.fields, part, now]),
        info, e && el('p', { className: 'mute' }, 'To take this expense out, change the amount to 0.')
      ].filter(Boolean),
      photos: [photoBox({ label: 'Bill or photo', photos: e?.photos })], more,
      save: ({ noReceipt: none, ...values }) => store(e ? 'PUT' : 'POST', `/api/expenses${e ? `/${e.id}` : ''}`, { ...values, receipt: none ? 'none' : 'yes' }, `${e ? 'Expense changed' : 'Expense saved'}: ${categoryName(category(Number(values.categoryId)))}.`)
    });
  }
  const shortenDay = moment => new Date(new Date(moment).getTime() + 5.5 * 3_600_000).toISOString().slice(0, 10);

  function pay(e, payment) {
    const before = e.left + (payment?.amount ?? 0), after = el('p', { className: 'mute' });
    const amount = moneyField('Amount paid', 'amount', payment ? String(payment.amount / 100) : typed(e.left));
    const paid = paidByFields(payment?.paid_by ?? 'business', payment?.driver_id, () => driverOf(e.truck_id, e.trip_id));
    const update = () => { after.textContent = `Full bill ${rupees(e.amount)}. Left before this: ${rupees(before)}. After: ${rupees(Math.max(0, before - paiseIn(box(amount, 'amount'))))}.`; };
    amount.addEventListener('input', update);
    update();
    openForm({
      title: payment ? 'Edit payment' : `Pay for ${categoryName(category(e.category_id))}`,
      fields: [amount, after, ...paid.fields, dayField('Paid on', 'paidOn', payment?.paid_on ?? today()),
        payment && el('p', { className: 'mute' }, 'If this was never paid, change the amount to 0.'), payment && reasonField()].filter(Boolean),
      photos: [photoBox({ label: 'Payment screenshot', photos: payment?.photos })],
      extra: payment && historyOf(`/api/payments/${payment.id}`, payment, (key, value) => ({
        amount: () => ['Amount', rupees(value)], paid_by: () => ['Paid by', BY[value]], driver_id: () => ['Driver', driverName(value)], paid_on: () => ['Paid on', shortDay(value)], expense_id: () => ['Bill', String(value)]
      })[key]()),
      save: values => store(payment ? 'PUT' : 'POST', `/api/payments${payment ? `/${payment.id}` : ''}`, { ...values, expenseId: String(e.id) }, payment ? 'Payment changed.' : 'Payment saved.')
    });
  }
  const editPage = page => diaryForm({ page, data, categoryField, differs, history: page && historyOf(`/api/diary/${page.id}`, page, (key, value) => ({
    trip_id: () => ['Trip', tripName(value)], driver_id: () => ['Driver', driverName(value)], written_on: () => ['Date', shortDay(value)], written_total: () => ['Total the driver wrote', value == null ? 'none' : rupees(value)]
  })[key]()), store });

  await refresh();
  const wanted = data.trips.find(t => String(t.id) === new URLSearchParams(location.search).get('trip'));
  if (wanted) { history.replaceState(null, '', '/expenses'); editExpense(undefined, wanted); }
  return [
    notice, done,
    el('div', { className: 'acts wide' }, el('button', { className: 'go', onclick: () => editExpense() }, 'Add expense'), el('button', { onclick: () => editPage() }, 'Diary page')),
    el('section', { className: 'card' }, el('h2', {}, 'Expenses'), listBox),
    el('div', { className: 'stack' },
      el('section', { className: 'card' }, el('h2', { className: 'split' }, 'Bills left to pay ', billsTotal), billsBox),
      el('section', { className: 'card' }, el('h2', {}, 'Diary pages'), pagesBox))
  ];
}
