import { amountOf, api, box, choiceField, count, dateTime, dayField as day, deleteButton, el, facts, historyOf, kilometres, localTime, moneyField as money, moreFields as more, odometerField, openDetails, openForm, paiseIn, reasonField as reason, route, row, rupees, saver, selectField, shortDay, textField, tickField, tile, time, today, typed, typedOrZero, underForm, warn } from './page.js';
import { oldMoney } from './old-money.js';
import { beganBefore, daysSince } from './expense-rules.js';
import { MISSING, platformFee, SMALL_REST, SOURCES } from './trip-money.js';

const STAGE = { running: 'Running', delivered: 'Unloaded', closed: 'Closed', cancelled: 'Cancelled' };
const BY = { bank: 'Bank', driver: 'Driver' };
const FUEL_STATE = { real: 'settled', estimated: 'estimated', odometer: 'none, odometer missing', before: 'none, before the starting fuel' };
const FUEL_BY = { tata: 'Tata\'s readings', mileage: 'mileage' };
const LINE = { extra: 'Extra', deduction: 'Deduction' };

export async function tripsPage() {
  const { notice, done, store } = saver(refresh);
  const parkedCard = el('section', { className: 'card' }), dueCard = el('section', { className: 'card', id: 'due' }), runningBox = el('section', { className: 'tiles' }), tripsBox = el('div'), dueBox = el('div'), dueTotal = el('b');
  let trips = [], trucks = [], drivers = [], idle = [], old = [];
  const oldFreight = oldMoney(store, () => drivers);
  const truckName = id => trucks.find(t => t.id === id)?.name ?? 'an unknown truck';
  const fuelOf = id => trucks.find(t => t.id === id)?.fuel;
  const driverName = id => id == null ? 'none' : drivers.find(d => d.id === id)?.name ?? 'an unknown driver';
  const runningOn = truckId => trips.find(t => t.truck_id === truckId && t.stage === 'running');

  async function refresh() {
    ({ trips, trucks, drivers, idle, old } = await api('GET', '/api/trips'));
    const group = (stage, title, open) => {
      const list = trips.filter(t => t.stage === stage);
      return list.length ? el('details', { className: 'group', open }, el('summary', {}, title, el('span', { className: 'count' }, String(list.length))), ...list.map(tripRow)) : null;
    };
    tripsBox.replaceChildren(...[group('delivered', 'Provisional', true), group('closed', 'Closed', false), group('cancelled', 'Cancelled', false)].filter(Boolean));
    const running = trips.filter(t => t.stage === 'running');
    runningBox.replaceChildren(...(running.length ? [el('h2', {}, 'Running now'), ...running.map(runningTile)] : []));
    const parked = trucks.filter(t => !runningOn(t.id) && (t.idle || lastOf(t.id)));
    parkedCard.replaceChildren(el('h2', {}, 'Without a load'), ...parked.map(parkedRow));
    parkedCard.hidden = !parked.length;
    if (running.length === trips.length) tripsBox.append(el('p', { className: 'pad mute' }, !trucks.length ? 'Add your trucks in Settings first.' : trips.length ? 'None yet.' : 'No trips yet.'));
    const due = trips.filter(t => t.stage !== 'running' && t.due > 0).sort((a, b) => (a.due_on ?? '9').localeCompare(b.due_on ?? '9') || a.ended_at.localeCompare(b.ended_at));
    const oldDue = old.filter(m => m.left > 0);
    dueTotal.textContent = rupees([...due.map(t => t.due), ...oldDue.map(m => m.left)].reduce((sum, amount) => sum + amount, 0));
    dueBox.replaceChildren(...oldDue.map(m => row(m.name, [`Old freight, ${m.source}`, m.due_on ? onTime(m.due_on) : 'No due date'], rupees(m.left), () => oldFreight.details(m))),
      ...due.map(t => row(route(t), [`${truckName(t.truck_id)}, ${t.source}`, dueText(t), lateProof(t)], rupees(t.due), () => details(t))));
    if (!due.length && !oldDue.length) dueBox.append(el('p', { className: 'pad mute' }, 'Nothing due.'));
  }
  const lastOf = truckId => trips.find(t => t.truck_id === truckId);
  function parkedRow(truck) {
    const { idle } = truck, last = lastOf(truck.id), where = last && `At ${last.cancel_place ?? last.to_place} since ${shortDay(last.ended_at)}`;
    return row(truck.name, [idle ? `Idle ${idle.ended_at ? `from ${shortDay(idle.started_at)} to ${shortDay(idle.ended_at)}` : `since ${shortDay(idle.started_at)}`}` : where, truck.suggest_idle && !idle && warn('Not moving. Idle?')],
      el('span', { className: 'edit' }, idle ? 'Edit' : 'Mark idle'), () => markIdle(truck, last));
  }
  function markIdle(truck, last) {
    const { idle } = truck;
    openForm({
      title: `${idle ? 'Edit idle time' : 'Mark idle'}, ${truck.name}`,
      fields: [time('Idle since', 'startedAt', localTime(idle?.started_at ?? last?.ended_at ?? Date.now())), idle && time('Idle until (blank if still idle)', 'endedAt', idle.ended_at ? localTime(idle.ended_at) : ''), idle && reason()],
      extra: idle && underForm(deleteButton(`idle time, ${truck.name}`, `/api/idle/${idle.id}`, store), historyOf(`/api/idle/${idle.id}`, idle, (key, value) => ({ truck_id: ['Truck', truckName(value)], started_at: ['Idle since', dateTime(value ?? Date.now())], ended_at: ['Idle until', value ? dateTime(value) : 'still idle'] })[key])),
      save: values => store(idle ? 'PUT' : 'POST', `/api/idle${idle ? `/${idle.id}` : ''}`, { ...values, truckId: String(truck.id) }, `${idle ? 'Idle time changed' : 'Marked idle'}: ${truck.name}.`)
    });
  }
  const dueFact = t => t.due < 0 ? [overText(t).replace(/^./, c => c.toUpperCase()), rupees(-t.due)] : ['Still due', rupees(t.due)];
  const fuelFact = t => [t.stage === 'running' ? 'Fuel so far' : 'Fuel used', t.fuel_milli === null || (t.stage === 'running' && !t.fuel_milli) ? '–' : amountOf(Math.round(t.fuel_milli / 100) * 100, fuelOf(t.truck_id))];
  const runningTile = t => tile(() => details(t), el('span', { className: 'about' }, el('strong', {}, route(t)), ' ', el('small', {}, `${truckName(t.truck_id)}, since ${shortDay(t.started_at)}`)),
    facts(fuelFact(t), ['Costs so far', rupees(Math.round(t.spent / 100) * 100)], dueFact(t)));
  const tripRow = t => row(route(t), [
    `${truckName(t.truck_id)}, ${t.stage === 'cancelled' ? 'cancelled' : 'unloaded'} ${shortDay(t.ended_at ?? t.started_at)}`,
    t.due > 0 ? `${rupees(t.due)} still due` : t.due < 0 ? `${rupees(-t.due)} ${overText(t)}` : 'Fully settled',
    lateProof(t), ...(t.stage === 'closed' ? t.missing.filter(name => name !== 'freight').map(name => warn(MISSING[name])) : []), t.can_close && el('small', { className: 'ready' }, 'Ready to close')
  ], el('span', {}, rupees(t.profit), el('small', {}, labelsFor(t).join(', '))), () => details(t));

  /** The words beside a profit. A closed trip can still be estimated. */
  const labelsFor = t => [t.stage === 'delivered' && 'Provisional', t.stage === 'closed' && 'Closed', t.stage === 'cancelled' && (t.missing.length ? 'Result so far' : 'Result'), t.estimated && 'Estimated'].filter(Boolean);
  /** Says how sure the profit is, and names everything it still waits for. */
  function labelsOf(t) {
    if (t.stage === 'running') return null;
    const need = name => ({ wait: `Late tolls can come until ${dateTime(t.tolls_until)}`, tolls: `FASTag statement for ${shortDay(t.started_at)} to ${shortDay(t.tolls_until)}` })[name] ?? MISSING[name];
    return el('div', { className: 'pad labels' }, el('div', { className: 'acts' }, ...labelsFor(t).map(text => el('span', { className: 'tag' }, text))),
      t.missing.length ? el('div', {}, t.stage === 'delivered' ? 'Before closing:' : 'Still missing:', el('ul', {}, ...t.missing.flatMap(name => name === 'review' ? [el('li', {}, 'Check on Home:', el('ul', {}, ...t.to_review.map(text => el('li', {}, text))))] : [el('li', {}, need(name))]))) : null,
      t.estimated ? el('div', { className: 'mute' }, `Fuel cost may change ${changesWhen(t)}.`) : null);
  }

  const changesWhen = t => t.fuel_by === 'tata' ? 'when the real pump bills are entered' : 'at the next full refill';
  const lateProof = t => t.proof_late ? warn('Delivery proof not sent') : null;
  const overText = t => t.receipts.some(r => r.amount) ? 'extra received' : 'we owe';
  const onTime = day => daysSince(day) > 0 ? warn(`${count(daysSince(day), 'day')} overdue`) : `Due ${shortDay(day)}`;
  function dueText(t) {
    if (t.due_on) return onTime(t.due_on);
    if (t.stage === 'cancelled') return 'No due date';
    if (t.proof_sent) return 'Delivery proof not approved';
    return lateProof(t) ? 'No due date' : 'Delivery proof not sent';
  }

  function details(trip) {
    const t = trips.find(x => x.id === trip.id) ?? trip, cancelled = t.stage === 'cancelled';
    const line = (label, amount, small) => el('div', { className: 'line' }, el('span', {}, label, small && el('small', {}, small)), el('span', {}, rupees(amount)));
    const editable = (label, amount, small, onclick) => el('button', { className: 'line', onclick }, el('span', {}, label, el('small', {}, small)), el('span', {}, rupees(amount), ' ', el('span', { className: 'edit' }, 'Edit')));
    const button = (text, onclick, go) => el('button', { className: go ? 'go' : '', onclick }, text);
    const lines = kind => t.lines.filter(l => l.kind === kind).map(l => editable(LINE[l.kind], kind === 'extra' ? l.amount : -l.amount, l.reason, () => editLine(t, l)));
    const total = (label, amount, ...small) => el('div', { className: 'line total' }, el('span', {}, label, ...small), el('span', {}, rupees(amount)));
    const heading = text => el('h3', { className: 'pad' }, text), running = t.stage === 'running', ofTrip = e => e.counts_in === 'trip';
    openDetails(route(t),
      el('div', { className: 'pad' }, facts([running ? 'Costs so far' : cancelled ? 'Result' : 'Profit', rupees(running ? t.spent : t.profit), !running && t.estimated && 'estimated'], dueFact(t), fuelFact(t))),
      el('p', { className: 'pad mute' }, `${truckName(t.truck_id)}, driver ${driverName(t.driver_id)}, ${t.source}. ${STAGE[t.stage]}${cancelled ? ` at ${t.cancel_place}` : ''}. `,
        `Began ${dateTime(t.started_at)}${t.ended_at ? `, ended ${dateTime(t.ended_at)}` : ''}.${t.closed_at ? ` Closed ${dateTime(t.closed_at)}.` : ''}${t.stops ? ` Stops: ${t.stops}.` : ''}`),
      labelsOf(t),
      heading(running ? 'Costs so far' : 'Profit'),
      cancelled ? line('Compensation', t.compensation) : line('Freight', t.freight),
      ...lines('extra'), ...lines('deduction'),
      t.written_off ? line('Written off', -t.written_off, t.write_off_reason) : null,
      t.fee ? line('Platform fee', -t.fee) : null,
      fuelLine(t), tollLine(t),
      ...t.expenses.filter(ofTrip).map(e => line(e.what, -e.amount, shortDay(e.spent_on))),
      t.bhatta === null ? (running || cancelled ? null : unknownLine('Driver bhatta', null, 'Not entered')) : line('Driver bhatta', -t.bhatta),
      running ? total('Costs so far', -t.spent) : total(cancelled ? 'Result' : 'Trip profit', t.profit),
      ...t.expenses.filter(e => !ofTrip(e)).map(e => line(e.what, -e.amount, 'Truck cost, not in this trip')),
      heading('Money due'),
      line('Earned', t.earned, 'With extras and deductions'),
      !cancelled && t.gst ? line('GST', t.gst) : null, !cancelled && t.tds ? line('TDS', -t.tds) : null,
      t.fee ? t.fee_kept ? line('Platform fee', -t.fee, 'Kept by the platform') : line('Platform fee', 0, 'Paid separately') : null,
      ...t.receipts.map(r => editable('Received', -r.amount, `${BY[r.received_by]}, ${shortDay(r.received_on)}`, () => receiveFreight(t, r))),
      t.written_off ? line('Will never come', -t.written_off) : null,
      total(t.due < 0 ? overText(t).replace(/^./, c => c.toUpperCase()) : 'Still due', Math.abs(t.due), t.due > 0 && t.ended_at && el('small', {}, dueText(t)), lateProof(t)),
      el('div', { className: 'pad acts' },
        t.stage === 'running' ? button('Unloading complete', () => unloading(t.truck_id), true) : null,
        t.can_close ? button('Close this trip', () => closeTrip(t), true) : null,
        button('Freight received', () => receiveFreight(t), t.due > 0 && t.stage !== 'running'),
        t.due > 0 && t.due <= SMALL_REST ? button('Will never come', () => writeOff(t)) : null,
        button('Add extra or deduction', () => editLine(t)),
        el('a', { className: 'button', href: `/expenses?trip=${t.id}` }, 'Add expense'),
        button('Edit trip', () => editTrip(t)),
        t.stage === 'running' ? button('Cancel trip', () => cancelTrip(t)) : null),
      el('div', { className: 'pad' }, historyOf(`/api/trips/${t.id}`, t, tripChange)));
  }
  const unknownLine = (label, small, figure) => el('div', { className: 'line' }, el('span', {}, label, small && el('small', {}, small)), el('span', {}, figure));
  /** The fuel a trip used and its cost, or why there is no figure. Money paid at the pump is never shown here, because it is not the trip's cost. */
  function fuelLine(t) {
    if (t.fuel_milli === null) return unknownLine('Fuel used',
      t.fuel_state === 'before' ? 'Trip began before the starting fuel.'
        : t.fuel_state === 'odometer' ? `${t.tata ? 'No Tata reading. ' : ''}Odometer missing or too low, on this trip or the one before.`
          : 'Enter the starting fuel in the Fuel tab.', 'Not known');
    if (t.stage === 'running' && !t.fuel_km && t.fuel_by !== 'tata') return null; // nothing is known until the next odometer reading
    return el('div', { className: 'line' }, el('span', {}, t.stage === 'running' ? 'Fuel used so far' : 'Fuel used',
      el('small', {}, `${amountOf(t.fuel_milli, fuelOf(t.truck_id))}${t.fuel_km === null ? '' : ` for ${kilometres(t.fuel_km)}`}, by ${FUEL_BY[t.fuel_by]}`),
      t.fuel_state === 'estimated' && el('small', {}, 'Estimated')), el('span', {}, rupees(-t.fuel_cost)));
  }
  const tollLine = t => el('div', { className: 'line' }, el('span', {}, 'Tolls', el('small', {}, t.toll_count ? count(t.toll_count, 'toll') : t.stage === 'running' || t.missing.some(name => name === 'wait' || name === 'tolls') ? 'None uploaded yet' : 'None'),
    t.tolls_to_check ? warn(`${t.tolls_to_check} to check in Expenses`) : null), el('span', {}, rupees(-t.tolls)));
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
  function editTrip(trip) {
    const cancelled = trip?.stage === 'cancelled', rule = (source, freight) => source ? platformFee(source, freight) : 0;
    const truck = selectField('Truck', 'truckId', [['', 'Choose'], ...trucks.map(t => [t.id, !trip && runningOn(t.id) ? `${t.name} (still on ${route(runningOn(t.id))})` : t.name])], trip?.truck_id);
    const driver = selectField('Driver', 'driverId', [['', 'No driver'], ...drivers.map(d => [d.id, d.name])], trip?.driver_id);
    const began = time('Trip began', 'startedAt', localTime(trip?.started_at ?? Date.now()));
    const source = choiceField('Load from', 'source', SOURCES.map(s => [s, s]), trip?.source);
    const freight = money('Full freight, before GST and platform fee', 'freight', typed(trip?.freight));
    const fee = money('Platform fee', 'fee', trip ? String(trip.platform_fee / 100) : '');
    const taxed = Boolean(trip?.gst || trip?.tds), tax = el('div', { className: 'fields', hidden: !taxed },
      money('GST amount', 'gst', typed(trip?.gst)), money('TDS amount', 'tds', typed(trip?.tds)));

    // The fee follows the load source and freight until someone types a different one.
    let own = trip && trip.platform_fee !== rule(trip.source, trip.freight);
    const fillFee = () => { if (!own) box(fee, 'fee').value = String(rule(source.querySelector(':checked')?.value, paiseIn(box(freight, 'freight'))) / 100); };
    source.addEventListener('input', fillFee);
    freight.addEventListener('input', fillFee);
    fee.addEventListener('input', () => { own = box(fee, 'fee').value.trim() !== ''; });
    const startsFrom = el('p', { className: 'mute', hidden: true });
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
      startsFrom.hidden = !last?.ended_at;
      if (last?.ended_at) startsFrom.textContent = `Truck is at ${last.cancel_place ?? last.to_place} since ${dateTime(last.ended_at)}${idle ? ', idle' : ''}.`;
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
    const follow = e => {
      const id = Number(e.target.value);
      odometer.firstChild.textContent = odometerLabel(id);
      if (!own) box(bhatta, 'bhatta').value = typedOrZero(usual(id));
    };
    openForm({
      title: 'Unloading complete',
      fields: [
        selectField('Truck', 'truckId', [['', 'Choose'], ...trucks.map(t => [t.id, `${t.name}: ${runningOn(t.id) ? route(runningOn(t.id)) : 'no running trip'}`])], chosen, { onchange: follow }),
        time('Unloaded on', 'endedAt', localTime(Date.now())), odometer, bhatta
      ],
      save: values => store('POST', '/api/unloading', values, `Unloaded: ${route(runningOn(Number(values.truckId)) ?? { from_place: '', to_place: '' })}.`)
    });
  }

  function cancelTrip(trip) {
    openForm({
      title: `Cancel ${route(trip)}`,
      fields: [el('p', { className: 'mute' }, 'The freight stops counting. Costs can still be added.'), time('Cancelled on', 'endedAt', localTime(Date.now())), odometerField(null, odometerLabel(trip.truck_id)), ...cancelFields(trip), textField('Reason (optional)', 'reason', '', { maxLength: 300 })],
      save: values => store('POST', `/api/trips/${trip.id}/cancel`, values, `Cancelled: ${route(trip)}.`)
    });
  }

  function receiveFreight(trip, receipt) {
    const list = trips.filter(t => t.due > 0 || t.id === trip?.id || receipt);
    const pick = selectField('Trip', 'tripId', [['', 'Choose'], ...list.map(t => [t.id, `${route(t)}, ${truckName(t.truck_id)}: ${rupees(Math.max(0, t.due))} due`]), ...(trip ? [] : old.filter(m => m.left > 0).map(m => [`old ${m.id}`, `Old freight, ${m.name}: ${rupees(m.left)} due`]))], trip?.id);
    const amount = money('Amount received', 'amount', receipt ? String(receipt.amount / 100) : typed(Math.max(0, trip?.due ?? 0)));
    const question = el('legend'), why = textField('Reason', 'why', '', { maxLength: 300 }), after = el('p', { className: 'mute' });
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
      why.hidden = rest.querySelector(':checked')?.value !== 'never';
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
        el('p', { className: 'mute' }, `A closed trip cannot be reopened. Late tolls can still change the profit.${trip.estimated ? ` Fuel cost may change ${changesWhen(trip)}.` : ''}`)],
      save: () => store('POST', `/api/trips/${trip.id}/close`, {}, `Closed: ${route(trip)}.`)
    });
  }

  function writeOff(trip) {
    openForm({
      title: `${rupees(trip.due)} will never come`,
      fields: [el('p', { className: 'mute' }, `Lowers the profit of ${route(trip)}.`), textField('Reason', 'why', '', { maxLength: 300 })],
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

  await refresh();
  const link = new URLSearchParams(location.search), wanted = trips.find(t => String(t.id) === link.get('trip')), still = trucks.find(t => String(t.id) === link.get('idle')), load = old.find(m => String(m.id) === link.get('old'));
  if (link.size) history.replaceState(null, '', '/trips');
  if (wanted) details(wanted);
  else if (still) markIdle(still, lastOf(still.id));
  else if (load) oldFreight.details(load);
  dueCard.append(el('h2', { className: 'split' }, 'Money still due ', dueTotal), dueBox);
  if (location.hash === '#due') requestAnimationFrame(() => dueCard.scrollIntoView());
  return [
    notice, done,
    el('div', { className: 'acts wide' }, el('button', { className: 'go', onclick: () => editTrip() }, 'New trip'), el('button', { onclick: () => unloading() }, 'Unloading complete'), el('button', { onclick: () => receiveFreight() }, 'Freight received')),
    runningBox, parkedCard,
    el('section', { className: 'card' }, el('h2', {}, 'Finished trips'), tripsBox),
    dueCard
  ];
}
