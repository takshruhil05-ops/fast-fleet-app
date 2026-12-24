import { api, choiceField, dateTime, el, historyOf, openDetails, openForm, selectField, textField, tickField } from './page.js';
import { platformFee, SMALL_REST, SOURCES } from './trip-money.js';

const rupees = paise => `${paise < 0 ? '−' : ''}₹${(Math.abs(paise) / 100).toLocaleString('en-IN', { minimumFractionDigits: paise % 100 ? 2 : 0 })}`;
const typed = paise => paise ? String(paise / 100) : '';
/** What is in a money box, in paise. The server checks it properly. */
const paiseIn = input => Math.round(Number(input.value.replace(/[₹,\s]/g, '')) * 100) || 0;

// Times are typed and shown in Indian time, whatever this device is set to.
const localTime = value => new Date(new Date(value).getTime() + 5.5 * 3_600_000).toISOString().slice(0, 16);
const today = () => localTime(Date.now()).slice(0, 10);
const shortDay = day => day && new Date(day.length > 10 ? day : `${day}T00:00+05:30`).toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', year: 'numeric' });
const daysSince = day => Math.round((Date.parse(today()) - Date.parse(day)) / 86_400_000);
const count = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

const route = trip => `${trip.from_place} to ${trip.to_place}`;
const STAGE = { running: 'Running', delivered: 'Unloaded', cancelled: 'Cancelled' };
const BY = { bank: 'Bank', driver: 'Driver' };
const LINE = { extra: 'Extra', deduction: 'Deduction', cost: 'Cost' };

const money = (label, name, value, props) => textField(label, name, value, { inputMode: 'decimal', maxLength: 13, ...props });
const time = (label, name, value) => textField(label, name, value, { type: 'datetime-local', max: localTime(Date.now() + 60_000) });
const day = (label, name, value, props) => textField(label, name, value ?? '', { type: 'date', max: today(), ...props });
/** Boxes that are filled in already or seldom needed: folded on a phone, open on a computer. */
const more = (...fields) => el('details', { open: matchMedia('(min-width:820px)').matches }, el('summary', {}, 'More details'), el('div', { className: 'fields' }, ...fields));
const box = (parent, name) => parent.querySelector(`[name=${name}]`);

export async function tripsPage() {
  const notice = el('p', { className: 'error', role: 'alert' }), done = el('p', { className: 'done', role: 'status' });
  const tripsBox = el('div'), dueBox = el('div'), dueTotal = el('b');
  let trips = [], trucks = [], drivers = [];
  const truckName = id => trucks.find(t => t.id === id)?.name ?? 'an unknown truck';
  const driverName = id => id == null ? 'none' : drivers.find(d => d.id === id)?.name ?? 'an unknown driver';
  const runningOn = truckId => trips.find(t => t.truck_id === truckId && t.stage === 'running');

  async function refresh() {
    ({ trips, trucks, drivers } = await api('GET', '/api/trips'));
    const group = (stage, title, open) => {
      const list = trips.filter(t => t.stage === stage);
      return list.length ? el('details', { className: 'group', open }, el('summary', {}, title, el('span', { className: 'count' }, String(list.length))), ...list.map(tripRow)) : null;
    };
    tripsBox.replaceChildren(...[group('running', 'Running', true), group('delivered', 'Unloaded, not closed yet', true), group('cancelled', 'Cancelled', false)].filter(Boolean));
    if (!trips.length) tripsBox.append(el('p', { className: 'pad mute' }, trucks.length ? 'No trips yet.' : 'No trips yet. Add your trucks in Settings first.'));
    const due = trips.filter(t => t.stage !== 'running' && t.due > 0).sort((a, b) => (a.due_on ?? '9').localeCompare(b.due_on ?? '9') || a.ended_at.localeCompare(b.ended_at));
    dueTotal.textContent = rupees(due.reduce((sum, t) => sum + t.due, 0));
    dueBox.replaceChildren(...due.map(t => row(route(t), [`${truckName(t.truck_id)}, ${t.source}`, dueText(t), lateProof(t)], rupees(t.due), () => details(t))));
    if (!due.length) dueBox.append(el('p', { className: 'pad mute' }, 'Nothing is due on unloaded trips.'));
  }
  const row = (name, lines, figure, onclick) => el('button', { className: 'row', onclick },
    el('span', {}, el('b', {}, name), ' ', ...lines.filter(Boolean).flatMap(line => [line instanceof Node ? line : el('small', {}, line), ' '])), el('span', { className: 'figure' }, figure));
  const tripRow = t => row(route(t), [
    `${truckName(t.truck_id)}, ${t.stage === 'running' ? 'since' : t.stage === 'delivered' ? 'unloaded' : 'cancelled'} ${shortDay(t.ended_at ?? t.started_at)}`,
    t.due > 0 ? `${rupees(t.due)} still due` : t.due < 0 ? `${rupees(-t.due)} ${overText(t)}` : 'Fully settled',
    lateProof(t)
  ], '›', () => details(t));

  const warn = text => el('small', { className: 'warn' }, text);
  const lateProof = t => t.stage === 'delivered' && !t.proof_sent && daysSince(localTime(t.ended_at).slice(0, 10)) > 2 ? warn('Delivery proof not sent') : null;
  const overText = t => t.receipts.some(r => r.amount) ? 'received beyond what is due' : 'owed by us';
  function dueText(t) {
    if (t.due_on) {
      const late = daysSince(t.due_on);
      return late > 0 ? warn(`${count(late, 'day')} overdue`) : `Due ${shortDay(t.due_on)}`;
    }
    if (t.stage === 'cancelled') return 'No due date';
    if (t.proof_sent) return 'No due date: delivery proof not approved yet';
    return lateProof(t) ? 'No due date' : 'No due date: delivery proof not sent yet';
  }

  async function store(method, path, values, message) {
    done.textContent = '';
    await api(method, path, values);
    // The entry is saved by now, so a failed reload must not look like a failed save: that would invite a second entry.
    try { await refresh(); notice.textContent = ''; done.textContent = message; } catch { notice.textContent = 'Saved, but the list could not be reloaded. Reload this page to see it.'; }
  }
  const reason = () => textField('Reason for the change (optional)', 'reason', '', { maxLength: 300 });

  function details(trip) {
    const t = trips.find(x => x.id === trip.id) ?? trip, cancelled = t.stage === 'cancelled';
    const line = (label, amount, small) => el('div', { className: 'line' }, el('span', {}, label, small && el('small', {}, small)), el('span', {}, rupees(amount)));
    const editable = (label, amount, small, onclick) => el('button', { className: 'line', onclick }, el('span', {}, label, el('small', {}, small)), el('span', {}, rupees(amount), ' ', el('span', { className: 'edit' }, 'Edit')));
    const button = (text, onclick, go) => el('button', { className: go ? 'go' : '', onclick }, text);
    const lines = kind => t.lines.filter(l => l.kind === kind).map(l => editable(LINE[l.kind], kind === 'extra' ? l.amount : -l.amount, l.reason, () => editLine(t, l)));
    openDetails(route(t),
      el('p', { className: 'pad mute' }, `${truckName(t.truck_id)}, driver ${driverName(t.driver_id)}, ${t.source}. ${STAGE[t.stage]}${cancelled ? ` at ${t.cancel_place}` : ''}. `,
        `Began ${dateTime(t.started_at)}${t.ended_at ? `, ended ${dateTime(t.ended_at)}` : ''}.${t.stops ? ` Stops: ${t.stops}.` : ''}`),
      cancelled ? line('Compensation', t.compensation) : line('Freight', t.freight),
      ...lines('extra'), ...lines('deduction'),
      !cancelled && t.gst ? line('GST', t.gst) : null, !cancelled && t.tds ? line('TDS, tax held back', -t.tds) : null,
      t.fee && t.fee_kept ? line('Platform fee', -t.fee, 'Kept by the platform') : null,
      ...t.receipts.map(r => editable('Received', -r.amount, `${BY[r.received_by]}, ${shortDay(r.received_on)}`, () => receiveFreight(t, r))),
      t.written_off ? line('Written off', -t.written_off, t.write_off_reason) : null,
      el('div', { className: 'line total' }, el('span', {}, t.due < 0 ? overText(t).replace(/^./, c => c.toUpperCase()) : 'Still due', t.due > 0 && t.ended_at && el('small', {}, dueText(t)), lateProof(t)), el('span', {}, rupees(Math.abs(t.due)))),
      t.fee && !t.fee_kept ? line('Platform fee', -t.fee, 'Paid separately, so it does not change what is due') : null,
      ...(cancelled ? [...lines('cost'), el('div', { className: 'line total' }, el('span', {}, 'Result so far', el('small', {}, 'Without fuel, tolls and driver pay')), el('span', {}, rupees(t.result)))] : lines('cost')),
      el('div', { className: 'pad acts' },
        t.stage === 'running' ? button('Unloading complete', () => unloading(t.truck_id), true) : null,
        button('Freight received', () => receiveFreight(t), t.stage !== 'running'),
        t.due > 0 && t.due <= SMALL_REST ? button('Will never come', () => writeOff(t)) : null,
        button('Add extra or deduction', () => editLine(t)),
        cancelled ? button('Add cost', () => editLine(t, null, 'cost')) : null,
        button('Edit trip', () => editTrip(t)),
        t.stage === 'running' ? button('Cancel trip', () => cancelTrip(t)) : null),
      el('div', { className: 'pad' }, historyOf(`/api/trips/${t.id}`, t, tripChange)));
  }
  const yes = value => value ? 'yes' : 'no', or = value => value ?? 'not set';
  const tripChange = (key, value) => ({
    truck_id: () => ['Truck', truckName(value)], driver_id: () => ['Driver', driverName(value)], from_place: () => ['From', value], to_place: () => ['To', value],
    stops: () => ['Other stops', value ?? 'none'], source: () => ['Load from', value], freight: () => ['Freight', rupees(value)], platform_fee: () => ['Platform fee', rupees(value)],
    fee_kept: () => ['Platform keeps its fee', yes(value)], gst: () => ['GST', rupees(value)], tds: () => ['TDS', rupees(value)],
    started_at: () => ['Began', dateTime(value)], ended_at: () => ['Ended', value ? dateTime(value) : 'still running'], odometer_km: () => ['Odometer', value == null ? 'not set' : `${value} km`],
    due_terms: () => ['Money due by', or(shortDay(value))], proof_sent: () => ['Delivery proof sent', or(shortDay(value))], proof_approved: () => ['Delivery proof approved', or(shortDay(value))],
    written_off: () => ['Written off', rupees(value)], write_off_reason: () => ['Write-off reason', value ?? 'none'],
    cancel_place: () => ['Cancelled at', value ?? 'not cancelled'], compensation: () => ['Compensation', rupees(value)], cancel_fee: () => ['Platform fee after cancelling', rupees(value)]
  })[key]();

  function editTrip(trip) {
    const cancelled = trip?.stage === 'cancelled', rule = (source, freight) => source ? platformFee(source, freight) : 0;
    const truck = selectField('Truck', 'truckId', [['', 'Choose'], ...trucks.map(t => [t.id, !trip && runningOn(t.id) ? `${t.name} (still on ${route(runningOn(t.id))})` : t.name])], trip?.truck_id);
    const driver = selectField('Driver', 'driverId', [['', 'No driver'], ...drivers.map(d => [d.id, d.name])], trip?.driver_id);
    const began = time('Trip began', 'startedAt', localTime(trip?.started_at ?? Date.now()));
    const source = choiceField('Load from', 'source', SOURCES.map(s => [s, s]), trip?.source);
    const freight = money('Full freight, without GST and before the platform fee', 'freight', typed(trip?.freight));
    const fee = money('Platform fee', 'fee', trip ? String(trip.platform_fee / 100) : '');
    const taxed = Boolean(trip?.gst || trip?.tds), tax = el('div', { className: 'fields', hidden: !taxed },
      money('GST amount', 'gst', typed(trip?.gst)), money('TDS, tax held back', 'tds', typed(trip?.tds)));

    // The fee follows the load source and freight until someone types a different one.
    let own = trip && trip.platform_fee !== rule(trip.source, trip.freight);
    const fillFee = () => { if (!own) box(fee, 'fee').value = String(rule(source.querySelector(':checked')?.value, paiseIn(box(freight, 'freight'))) / 100); };
    source.addEventListener('input', fillFee);
    freight.addEventListener('input', fillFee);
    fee.addEventListener('input', () => { own = box(fee, 'fee').value.trim() !== ''; });
    const startsFrom = el('p', { className: 'mute', hidden: true });
    truck.addEventListener('input', () => {
      const id = Number(box(truck, 'truckId').value);
      box(driver, 'driverId').value = drivers.find(d => d.truck_id === id)?.id ?? '';
      if (trip) return;
      const last = trips.find(t => t.truck_id === id);
      box(began, 'startedAt').value = localTime(last?.ended_at ?? Date.now());
      startsFrom.hidden = !last?.ended_at;
      if (last?.ended_at) startsFrom.textContent = `The truck starts from ${last.cancel_place ?? last.to_place}, ${dateTime(last.ended_at)}.`;
    });

    const ended = trip && trip.stage !== 'running' ? [
      time(cancelled ? 'Cancelled on' : 'Unloaded on', 'endedAt', localTime(trip.ended_at)),
      ...(cancelled ? cancelFields(trip) : [
        day('Delivery proof sent on', 'proofSent', trip.proof_sent), day('Delivery proof approved on', 'proofApproved', trip.proof_approved),
        odometer(trip.odometer_km)]),
      tickField(cancelled ? 'It was not cancelled: put it back to Running' : 'It is not unloaded yet: put it back to Running', 'reopen', false)
    ] : [];
    openForm({
      title: trip ? 'Edit trip' : 'New trip',
      fields: [
        truck, startsFrom, textField('From', 'from', trip?.from_place), textField('To', 'to', trip?.to_place), source, freight, ...ended,
        ...(trip?.written_off ? [money('Written off (can be lowered)', 'writtenOff', typed(trip.written_off)), textField('Why it will never come', 'why', trip.write_off_reason ?? '', { maxLength: 300 })] : []),
        more(driver, fee, tickField('The platform keeps its fee out of what it pays', 'feeKept', trip?.fee_kept ?? true), began,
          textField('Other stops on the way', 'stops', trip?.stops ?? '', { maxLength: 300 }),
          day('Money due by, if the booking says', 'dueTerms', trip?.due_terms, { max: '' }),
          tickField('This trip has GST or TDS', 'tax', taxed, { onchange: e => { tax.hidden = !e.target.checked; } }), tax),
        trip && reason()
      ].filter(Boolean),
      save: values => store(trip ? 'PUT' : 'POST', trip ? `/api/trips/${trip.id}` : '/api/trips', values, `${trip ? 'Trip changed' : 'Trip started'}: ${values.from} to ${values.to}.`)
    });
  }
  const odometer = value => textField('Odometer in km, if known', 'odometer', value == null ? '' : String(value), { inputMode: 'numeric', maxLength: 9 });
  const cancelFields = trip => [textField('Where was the truck?', 'place', trip.cancel_place ?? ''), money('Compensation, if any', 'compensation', typed(trip.compensation)), money('Platform fee, if charged', 'cancelFee', typed(trip.cancel_fee))];

  function unloading(truckId) {
    const running = trips.filter(t => t.stage === 'running');
    openForm({
      title: 'Unloading complete',
      fields: [
        selectField('Truck', 'truckId', [['', 'Choose'], ...trucks.map(t => [t.id, `${t.name}: ${runningOn(t.id) ? route(runningOn(t.id)) : 'no running trip'}`])], truckId ?? (running.length === 1 ? running[0].truck_id : '')),
        time('Unloaded on', 'endedAt', localTime(Date.now())), more(odometer())
      ],
      save: values => store('POST', '/api/unloading', values, `Unloaded: ${route(runningOn(Number(values.truckId)) ?? { from_place: '', to_place: '' })}.`)
    });
  }

  function cancelTrip(trip) {
    openForm({
      title: `Cancel ${route(trip)}`,
      fields: [el('p', { className: 'mute' }, 'The freight, its GST and TDS, the platform fee and any write-off stop counting. Costs can be added to the trip after this.'), time('Cancelled on', 'endedAt', localTime(Date.now())), ...cancelFields(trip), textField('Why was it cancelled? (optional)', 'reason', '', { maxLength: 300 })],
      save: values => store('POST', `/api/trips/${trip.id}/cancel`, values, `Cancelled: ${route(trip)}.`)
    });
  }

  function receiveFreight(trip, receipt) {
    const list = trips.filter(t => t.due > 0 || t.id === trip?.id || receipt);
    const pick = selectField('Trip', 'tripId', [['', 'Choose'], ...list.map(t => [t.id, `${route(t)}, ${truckName(t.truck_id)}: ${rupees(Math.max(0, t.due))} due`])], trip?.id);
    const amount = money('Amount received', 'amount', receipt ? String(receipt.amount / 100) : typed(Math.max(0, trip?.due ?? 0)));
    const question = el('legend'), why = textField('Reason', 'why', '', { maxLength: 300 }), after = el('p', { className: 'mute' });
    const rest = choiceField('', 'rest', [['coming', 'Still to come'], ['never', 'Will never come']]);
    rest.querySelector('legend').replaceWith(question);
    let own = Boolean(receipt);
    function update() {
      const chosen = trips.find(t => t.id === Number(box(pick, 'tripId').value));
      const before = chosen ? chosen.due + (chosen.id === receipt?.trip_id ? receipt.amount : 0) : 0, left = before - paiseIn(box(amount, 'amount'));
      const small = Boolean(chosen) && left > 0 && left <= SMALL_REST && !(receipt && paiseIn(box(amount, 'amount')) === receipt.amount && chosen.id === receipt.trip_id);
      question.textContent = `${rupees(left)} is left. What happens to it?`;
      rest.hidden = !small;
      if (!small) rest.querySelectorAll('input').forEach(i => { i.checked = false; });
      why.hidden = rest.querySelector(':checked')?.value !== 'never';
      after.textContent = chosen ? `Due before this: ${rupees(before)}. After: ${rupees(why.hidden ? Math.max(0, left) : 0)}.` : '';
    }
    pick.addEventListener('input', () => { if (!own) box(amount, 'amount').value = typed(Math.max(0, trips.find(t => t.id === Number(box(pick, 'tripId').value))?.due ?? 0)); update(); });
    amount.addEventListener('input', () => { own = true; update(); });
    rest.addEventListener('input', update);
    update();
    openForm({
      title: receipt ? 'Edit freight received' : 'Freight received',
      fields: [pick, amount, choiceField('Received by', 'receivedBy', [['bank', 'Bank'], ['driver', 'Driver']], receipt?.received_by ?? 'bank'), after, rest, why,
        day('Received on', 'receivedOn', receipt?.received_on ?? today()), receipt && el('p', { className: 'mute' }, 'If this money never came, change the amount to 0.'), receipt && reason()].filter(Boolean),
      extra: receipt && historyOf(`/api/receipts/${receipt.id}`, receipt, (key, value) => ({
        trip_id: () => ['Trip', route(trips.find(t => t.id === value) ?? { from_place: 'unknown', to_place: 'unknown' })], amount: () => ['Amount', rupees(value)],
        received_by: () => ['Received by', BY[value]], received_on: () => ['Received on', shortDay(value)]
      })[key]()),
      save: values => store(receipt ? 'PUT' : 'POST', `/api/receipts${receipt ? `/${receipt.id}` : ''}`, values, receipt ? 'Freight received was changed.' : 'Freight received is saved.')
    });
  }

  function writeOff(trip) {
    openForm({
      title: `${rupees(trip.due)} will never come`,
      fields: [el('p', { className: 'mute' }, `It is taken off what is due for ${route(trip)}, and lowers that trip's profit.`), textField('Reason', 'why', '', { maxLength: 300 })],
      save: values => store('POST', `/api/trips/${trip.id}/write-off`, values, `Written off: ${rupees(trip.due)}.`)
    });
  }

  function editLine(trip, line, kind = line?.kind) {
    openForm({
      title: line ? `Edit ${LINE[kind].toLowerCase()}` : kind === 'cost' ? 'Add cost' : 'Add extra or deduction',
      fields: [
        ...(line || kind ? [] : [choiceField('What is it?', 'kind', [['extra', 'Extra, paid to us'], ['deduction', 'Deduction']])]),
        money('Amount', 'amount', line ? String(line.amount / 100) : ''), textField(kind === 'cost' ? 'What for' : 'Reason', 'reason', line?.reason ?? '', { maxLength: 300 }),
        line && el('p', { className: 'mute' }, 'To take it out of the sums, change the amount to 0.')
      ].filter(Boolean),
      extra: line && historyOf(`/api/lines/${line.id}`, line, (key, value) => ({ amount: ['Amount', rupees(value)], reason: ['Reason', value] })[key]),
      save: values => store(line ? 'PUT' : 'POST', `/api/lines${line ? `/${line.id}` : ''}`, { kind, ...values, tripId: String(trip.id) }, 'Saved.')
    });
  }

  await refresh();
  return [
    notice, done,
    el('div', { className: 'acts wide' }, el('button', { className: 'go', onclick: () => editTrip() }, 'New trip'), el('button', { onclick: () => unloading() }, 'Unloading complete'), el('button', { onclick: () => receiveFreight() }, 'Freight received')),
    el('section', { className: 'card' }, el('h2', {}, 'Trips'), tripsBox),
    el('section', { className: 'card' }, el('h2', { className: 'split' }, 'Money still due ', dueTotal), dueBox)
  ];
}
