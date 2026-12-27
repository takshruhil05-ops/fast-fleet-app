// Every form about trips: a new one, unloading, freight received, extras, idle time. `trucks.js` shows the trips themselves.
import { amountOf, box, cards, changesOf, choiceField, count, dateTime, dayField as day, deleteButton, el, historyOf, kilometres, localTime, moneyField as money, moreFields as more, odometerField, openDetails, openForm, paiseIn, reasonField as reason, route, rupees, selectField, shortDay, textField, tickField, time, today, truckField, typed, typedOrZero, underForm } from './page.js';
import { oldMoney } from './old-money.js';
import { beganBefore } from './expense-rules.js';
import { platformFee, SMALL_REST, SOURCES } from './trip-money.js';

const BY = { bank: 'Bank', driver: 'Driver' };
const FUEL_STATE = { real: 'settled', estimated: 'estimated', odometer: 'none, odometer missing', before: 'none, before the starting fuel' };
const FUEL_BY = { tata: 'Tata\'s readings', mileage: 'mileage' };
const LINE = { extra: 'Extra', deduction: 'Deduction' };
const changesWhen = t => t.fuel_by === 'tata' ? 'when the real pump bills are entered' : 'at the next full refill';

/** `store` saves an entry and reloads the page. `load` takes the answer of /api/trips. */
export function tripForms(store) {
  let trips = [], trucks = [], drivers = [], idle = [], old = [];
  const load = data => { ({ trips, trucks, drivers, idle, old } = data); };
  const oldFreight = oldMoney(store, () => drivers);
  const truckName = id => trucks.find(t => t.id === id)?.name ?? 'an unknown truck', fuelOf = id => trucks.find(t => t.id === id)?.fuel;
  const driverName = id => id == null ? 'none' : drivers.find(d => d.id === id)?.name ?? 'an unknown driver';
  const runningOn = truckId => trips.find(t => t.truck_id === truckId && t.stage === 'running'), lastOf = truckId => trips.find(t => t.truck_id === truckId);

  /** `ending` fills in that the idle time is over now. */
  function markIdle({ id, ending = false }) {
    const truck = trucks.find(t => t.id === id), { idle } = truck, last = lastOf(id);
    openForm({
      title: `${idle ? ending ? 'End idle' : 'Edit idle time' : 'Mark idle'}, ${truck.name}`,
      fields: [time('Idle since', 'startedAt', localTime(idle?.started_at ?? last?.ended_at ?? Date.now())), idle && time('Idle until (blank if still idle)', 'endedAt', idle.ended_at || ending ? localTime(idle.ended_at ?? Date.now()) : ''), idle && !ending && reason()],
      extra: idle && underForm(deleteButton(`idle time, ${truck.name}`, `/api/idle/${idle.id}`, store), historyOf(`/api/idle/${idle.id}`, idle, (key, value) => ({ truck_id: ['Truck', truckName(value)], started_at: ['Idle since', dateTime(value ?? Date.now())], ended_at: ['Idle until', value ? dateTime(value) : 'still idle'] })[key])),
      save: values => store(idle ? 'PUT' : 'POST', `/api/idle${idle ? `/${idle.id}` : ''}`, { ...values, truckId: String(truck.id) }, `${idle ? 'Idle time changed' : 'Marked idle'}: ${truck.name}.`)
    });
  }
  const yes = value => value ? 'yes' : 'no', or = value => value ?? 'not set';
  const tripChange = (key, value, then) => ({
    truck_id: () => ['Truck', truckName(value)], driver_id: () => ['Driver', driverName(value)], from_place: () => ['From', value], to_place: () => ['To', value],
    stops: () => ['Other stops', value ?? 'none'], source: () => ['Load from', value], freight: () => ['Freight', rupees(value)], platform_fee: () => ['Platform fee', rupees(value)],
    fee_kept: () => ['Platform keeps its fee', yes(value)], gst: () => ['GST', rupees(value)], tds: () => ['TDS', rupees(value)],
    started_at: () => ['Began', dateTime(value)], ended_at: () => ['Ended', value ? dateTime(value) : 'still running'], odometer_km: () => ['Odometer', value == null ? 'not set' : kilometres(value)],
    fuel_milli: () => ['Fuel used', value == null ? 'not known' : amountOf(value, fuelOf(then.truck_id))], fuel_cost: () => ['Fuel cost', value == null ? 'not known' : rupees(value)],
    fuel_km: () => ['Distance', value == null ? 'not known' : kilometres(value)], fuel_state: () => ['Fuel figure', FUEL_STATE[value] ?? 'none, starting fuel not entered'],
    fuel_by: () => ['Fuel worked out from', FUEL_BY[value] ?? 'nothing yet'], tata: () => ['Uses Tata', yes(value)],
    tolls: () => ['Tolls', rupees(value)], bhatta: () => ['Driver bhatta', value == null ? 'not entered' : rupees(value)],
    closed_at: () => ['Closed', value ? dateTime(value) : 'not closed'], profit: () => ['Trip profit', value == null ? 'not final' : rupees(value)],
    due_terms: () => ['Money due by', or(shortDay(value))], proof_sent: () => ['Delivery proof sent', or(shortDay(value))], proof_approved: () => ['Delivery proof approved', or(shortDay(value))],
    written_off: () => ['Written off', rupees(value)], write_off_reason: () => ['Write-off reason', value ?? 'none'],
    cancel_place: () => ['Cancelled at', value ?? 'not cancelled'], compensation: () => ['Compensation', rupees(value)], cancel_fee: () => ['Platform fee after cancelling', rupees(value)]
  })[key]();

  const odometerLabel = truckId => trucks.find(t => t.id === truckId)?.tata ? 'Odometer in km (blank uses Tata)' : 'Odometer in km, if known';
  const bhattaField = value => money('Driver bhatta', 'bhatta', typedOrZero(value));
  /** Without `trip`, starts a new one, on `truckId` if the page knows it. */
  function editTrip(trip, truckId) {
    const cancelled = trip?.stage === 'cancelled', rule = (source, freight) => source ? platformFee(source, freight) : 0;
    const truck = truckField(trucks, trip?.truck_id ?? truckId);
    const driver = selectField('Driver', 'driverId', [['', 'No driver'], ...drivers.map(d => [d.id, d.name])], trip?.driver_id);
    const began = time('Trip began', 'startedAt', localTime(trip?.started_at ?? Date.now()));
    const source = choiceField('Load from', 'source', SOURCES.map(s => [s, s]), trip?.source);
    const freight = money('Full freight, before GST and platform fee', 'freight', typed(trip?.freight));
    const fee = money('Platform fee', 'fee', trip ? String(trip.platform_fee / 100) : '');
    const taxed = Boolean(trip?.gst || trip?.tds), tax = el('div', { className: 'fields', hidden: !taxed },
      money('GST amount', 'gst', typed(trip?.gst)), money('TDS amount', 'tds', typed(trip?.tds)));

    // The fee follows the load source and freight until someone types a different one.
    let own = trip && trip.platform_fee !== rule(trip.source, trip.freight);
    const fillFee = () => { if (!own) box(fee, 'fee').value = String(rule(box(source, 'source').value, paiseIn(box(freight, 'freight'))) / 100); };
    source.addEventListener('input', fillFee);
    freight.addEventListener('input', fillFee);
    fee.addEventListener('input', () => { own = box(fee, 'fee').value.trim() !== ''; });
    const startsFrom = el('p', { hidden: true });
    // A trip that was forgotten is added with its end. It began where the truck's trip before it ended, until someone types another time.
    const over = time('Unloaded on', 'endedAt', ''), overBhatta = bhattaField(null), overOdometer = odometerField(null), past = el('div', { className: 'fields', hidden: true }, over, overOdometer, overBhatta);
    const unloaded = !trip && tickField('Already unloaded', 'unloaded', false), isPast = () => Boolean(unloaded) && box(unloaded, 'unloaded').checked;
    let ownStart = false, ownBhatta = false;
    began.addEventListener('input', () => { ownStart = true; });
    overBhatta.addEventListener('input', () => { ownBhatta = true; });
    function fillPast() {
      const id = Number(box(truck, 'truckId').value), end = box(over, 'endedAt').value, before = end && new Date(`${end}+05:30`).toISOString(), first = !lastOf(id) && trucks.find(t => t.id === id)?.begins_at;
      const start = before && (beganBefore(trips, idle, id, before) ?? (first && first <= before ? first : null));
      overOdometer.firstChild.textContent = odometerLabel(id);
      if (!ownBhatta) box(overBhatta, 'bhatta').value = typedOrZero(trucks.find(t => t.id === id)?.bhatta);
      if (!ownStart) box(began, 'startedAt').value = start ? localTime(start) : '';
    }
    over.addEventListener('input', fillPast);
    truck.addEventListener('input', () => {
      const id = Number(box(truck, 'truckId').value);
      box(driver, 'driverId').value = drivers.find(d => d.truck_id === id)?.id ?? '';
      if (trip) return;
      startsFrom.hidden = true;
      if (isPast()) return fillPast();
      const last = lastOf(id), { idle, begins_at: first } = trucks.find(t => t.id === id) ?? {};
      box(began, 'startedAt').value = localTime(idle ? idle.ended_at ?? Date.now() : last?.ended_at ?? first ?? Date.now());
      const busy = runningOn(id);
      startsFrom.hidden = !last?.ended_at && !busy;
      if (busy) startsFrom.textContent = `Still on ${route(busy)}. Enter its unloading first.`;
      else if (last?.ended_at) startsFrom.textContent = `Truck is at ${last.cancel_place ?? last.to_place} since ${dateTime(last.ended_at)}${idle ? ', idle' : ''}.`;
    });

    const others = more(driver, fee, tickField('Platform keeps its fee', 'feeKept', trip?.fee_kept ?? true), began,
      textField('Other stops', 'stops', trip?.stops ?? '', { maxLength: 300 }),
      day('Money due by (optional)', 'dueTerms', trip?.due_terms, { max: '' }),
      tickField('This trip has GST or TDS', 'tax', taxed, { onchange: e => { tax.hidden = !e.target.checked; } }), tax, trip && trip.stage !== 'closed' && reason());
    if (unloaded) unloaded.addEventListener('input', () => {
      past.hidden = !isPast();
      // Who drove it then is often not who drives the truck now, so the driver is asked too.
      if (isPast()) { past.prepend(began); past.append(driver); } else { box(others, 'stops').parentElement.before(began); box(others, 'fee').parentElement.before(driver); }
      ownStart = false;
      truck.dispatchEvent(new Event('input'));
    });
    const ended = trip && trip.stage !== 'running' ? [
      time(cancelled ? 'Cancelled on' : 'Unloaded on', 'endedAt', localTime(trip.ended_at)),
      ...(cancelled ? cancelFields(trip) : [
        day('Delivery proof sent on', 'proofSent', trip.proof_sent), day('Delivery proof approved on', 'proofApproved', trip.proof_approved)]),
      odometerField(trip.odometer_km, odometerLabel(trip.truck_id)), bhattaField(trip.bhatta),
      trip.stage !== 'closed' && tickField(cancelled ? 'Not cancelled: put back to Running' : 'Not unloaded: put back to Running', 'reopen', false)
    ] : [];
    if (!trip && truckId) truck.dispatchEvent(new Event('input'));
    openForm({
      title: trip ? 'Edit trip' : 'New trip',
      fields: [
        truck, startsFrom, textField('From', 'from', trip?.from_place), textField('To', 'to', trip?.to_place), source, freight, unloaded, !trip && past, ...ended,
        ...(trip?.written_off ? [money('Written off (can be lowered)', 'writtenOff', typed(trip.written_off)), textField('Write-off reason', 'why', trip.write_off_reason ?? '', { maxLength: 300 })] : []),
        trip?.stage === 'closed' && reason('Reason for the change'), others
      ],
      extra: trip && underForm(deleteButton(route(trip), `/api/trips/${trip.id}`, store, alsoDeleted(trip))),
      save: values => store(trip ? 'PUT' : 'POST', trip ? `/api/trips/${trip.id}` : '/api/trips', { ...values, ...(!trip && !values.unloaded && { endedAt: '' }) }, `${trip ? 'Trip changed' : values.unloaded ? 'Trip added' : 'Trip started'}: ${values.from} to ${values.to}.`)
    });
  }
  /** What is deleted along with a trip. */
  function alsoDeleted(t) {
    const costs = t.expenses.filter(e => e.counts_in === 'trip').length, parts = [costs && count(costs, 'expense'), t.receipts.length && 'freight received', t.lines.length && 'extras and deductions'].filter(Boolean);
    return parts.length ? `Also deletes its ${parts.join(', ')}.` : '';
  }
  const cancelFields = trip => [textField('Where was the truck?', 'place', trip.cancel_place ?? ''), money('Compensation, if any', 'compensation', typed(trip.compensation)), money('Platform fee, if charged', 'cancelFee', typed(trip.cancel_fee))];

  function unloading(truckId) {
    const running = trips.filter(t => t.stage === 'running');
    const chosen = truckId ?? (running.length === 1 ? running[0].truck_id : ''), odometer = odometerField(null, odometerLabel(chosen));
    const usual = id => trucks.find(t => t.id === id)?.bhatta, bhatta = bhattaField(usual(chosen));
    let own = false;
    bhatta.addEventListener('input', () => { own = true; });
    const truck = choiceField('Truck', 'truckId', running.map(t => [t.truck_id, `${truckName(t.truck_id)}, ${route(t)}`]), chosen);
    truck.addEventListener('input', () => {
      const id = Number(box(truck, 'truckId').value);
      odometer.firstChild.textContent = odometerLabel(id);
      if (!own) box(bhatta, 'bhatta').value = typedOrZero(usual(id));
    });
    openForm({
      title: 'Unloading complete',
      fields: [
        running.length ? truck : el('p', {}, 'No truck is on a trip.'),
        time('Unloaded on', 'endedAt', localTime(Date.now())), odometer, bhatta
      ],
      save: values => store('POST', '/api/unloading', values, `Unloaded: ${route(runningOn(Number(values.truckId)) ?? { from_place: '', to_place: '' })}.`)
    });
  }

  function cancelTrip(trip) {
    openForm({
      title: `Cancel ${route(trip)}`,
      fields: [el('p', {}, 'The freight stops counting. Costs can still be added.'), time('Cancelled on', 'endedAt', localTime(Date.now())), odometerField(null, odometerLabel(trip.truck_id)), ...cancelFields(trip), textField('Reason (optional)', 'reason', '', { maxLength: 300 })],
      save: values => store('POST', `/api/trips/${trip.id}/cancel`, values, `Cancelled: ${route(trip)}.`)
    });
  }

  function receiveFreight(trip, receipt) {
    const list = trips.filter(t => t.due > 0 || t.id === trip?.id || receipt);
    const pick = selectField('Trip', 'tripId', [['', 'Choose'], ...list.map(t => [t.id, `${route(t)}, ${truckName(t.truck_id)}: ${rupees(Math.max(0, t.due))} ${t.stage === 'running' ? 'to come' : 'due'}`]), ...(trip ? [] : old.filter(m => m.left > 0).map(m => [`old ${m.id}`, `Old freight, ${m.name}: ${rupees(m.left)} due`]))], trip?.id);
    const amount = money('Amount received', 'amount', receipt ? String(receipt.amount / 100) : typed(Math.max(0, trip?.due ?? 0)));
    const question = el('legend'), why = textField('Reason', 'why', '', { maxLength: 300 }), after = el('p', {});
    const rest = choiceField('', 'rest', [['coming', 'Still to come'], ['never', 'Will never come']]);
    rest.querySelector('legend').replaceWith(question);
    let own = Boolean(receipt);
    function update() {
      const chosen = trips.find(t => t.id === Number(box(pick, 'tripId').value));
      const before = chosen ? chosen.due + (chosen.id === receipt?.trip_id ? receipt.amount : 0) : 0, left = before - paiseIn(box(amount, 'amount'));
      const small = Boolean(chosen) && left > 0 && left <= SMALL_REST && !(receipt && paiseIn(box(amount, 'amount')) === receipt.amount && chosen.id === receipt.trip_id);
      question.textContent = `${rupees(left)} is left.`;
      rest.hidden = !small;
      if (!small) rest.querySelectorAll('input').forEach(i => { i.checked = false; });
      why.hidden = box(rest, 'rest').value !== 'never';
      after.textContent = chosen ? `Due now ${rupees(before)}, after this ${rupees(why.hidden ? Math.max(0, left) : 0)}.` : '';
    }
    // Old freight has its own window, because it changes no trip.
    pick.addEventListener('input', () => { const load = old.find(m => `old ${m.id}` === box(pick, 'tripId').value); if (load) oldFreight.pay(load); });
    pick.addEventListener('input', () => { if (!own) box(amount, 'amount').value = typed(Math.max(0, trips.find(t => t.id === Number(box(pick, 'tripId').value))?.due ?? 0)); update(); });
    amount.addEventListener('input', () => { own = true; update(); });
    rest.addEventListener('input', update);
    update();
    openForm({
      title: receipt ? 'Edit freight received' : 'Freight received',
      fields: [pick, amount, choiceField('Received by', 'receivedBy', [['bank', 'Bank'], ['driver', 'Driver']], receipt?.received_by ?? 'bank'), after, rest, why,
        day('Received on', 'receivedOn', receipt?.received_on ?? today()), receipt && reason()].filter(Boolean),
      extra: receipt && underForm(deleteButton(`freight received, ${rupees(receipt.amount)}`, `/api/receipts/${receipt.id}`, store), historyOf(`/api/receipts/${receipt.id}`, receipt, (key, value) => ({
        trip_id: () => ['Trip', trips.some(t => t.id === value) ? route(trips.find(t => t.id === value)) : 'a deleted trip'], amount: () => ['Amount', rupees(value)],
        received_by: () => ['Received by', BY[value]], received_on: () => ['Received on', shortDay(value)]
      })[key]())),
      save: values => store(receipt ? 'PUT' : 'POST', `/api/receipts${receipt ? `/${receipt.id}` : ''}`, values, receipt ? 'Freight received was changed.' : 'Freight received is saved.')
    });
  }

  function closeTrip(trip) {
    openForm({
      title: `Close ${route(trip)}`, action: 'Close this trip', leave: 'Not now',
      fields: [el('p', {}, 'Trip profit: ', el('b', {}, rupees(trip.profit))),
        el('p', {}, `A closed trip cannot be reopened. Late tolls can still change the profit.${trip.estimated ? ` Fuel cost may change ${changesWhen(trip)}.` : ''}`)],
      save: () => store('POST', `/api/trips/${trip.id}/close`, {}, `Closed: ${route(trip)}.`)
    });
  }

  function writeOff(trip) {
    openForm({
      title: `${rupees(trip.due)} will never come`,
      fields: [el('p', {}, `Lowers the profit of ${route(trip)}.`), textField('Reason', 'why', '', { maxLength: 300 })],
      save: values => store('POST', `/api/trips/${trip.id}/write-off`, values, `Written off: ${rupees(trip.due)}.`)
    });
  }

  function editLine(trip, line) {
    openForm({
      title: line ? `Edit ${LINE[line.kind].toLowerCase()}` : 'Add extra or deduction',
      fields: [
        ...(line ? [] : [choiceField('What is it?', 'kind', [['extra', 'Extra, paid to us'], ['deduction', 'Deduction']])]),
        money('Amount', 'amount', line ? String(line.amount / 100) : ''), textField('Reason', 'reason', line?.reason ?? '', { maxLength: 300 })
      ].filter(Boolean),
      extra: line && underForm(deleteButton(`${LINE[line.kind].toLowerCase()}, ${rupees(line.amount)}`, `/api/lines/${line.id}`, store), historyOf(`/api/lines/${line.id}`, line, (key, value) => ({ amount: ['Amount', rupees(value)], reason: ['Reason', value] })[key])),
      save: values => store(line ? 'PUT' : 'POST', `/api/lines${line ? `/${line.id}` : ''}`, { ...values, tripId: String(trip.id) }, 'Saved.')
    });
  }

  /** When the delivery proof was sent and approved. */
  function proof(trip, sent = trip.proof_sent) {
    openForm({
      title: 'Delivery proof', fields: [day('Sent on', 'proofSent', sent), day('Approved on', 'proofApproved', trip.proof_approved)],
      save: values => store('PUT', `/api/trips/${trip.id}/proof`, values, 'Delivery proof saved.')
    });
  }
  /** What of the freight has come in, to correct one of them. */
  function receipts(trip) {
    if (trip.receipts.length === 1) return receiveFreight(trip, trip.receipts[0]);
    openDetails('Freight received', cards(trip.receipts.map(r => [`${BY[r.received_by]}, ${shortDay(r.received_on)}`, r.amount, null, '', () => receiveFreight(trip, r)])));
  }
  const tripHistory = trip => openDetails(`History, ${route(trip)}`, changesOf(`/api/trips/${trip.id}`, trip, tripChange));

  return { load, oldFreight, markIdle, editTrip, unloading, cancelTrip, receiveFreight, receipts, closeTrip, writeOff, editLine, proof, tripHistory, changesWhen, truckName, driverName, runningOn, lastOf, fuelOf };
}
