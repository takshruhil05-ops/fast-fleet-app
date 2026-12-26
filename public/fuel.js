import { reviewRow } from './review.js';
import { amountOf, api, box, count, dateTime, deleteButton, el, facts, folder, fuelMeter, historyOf, kilometres, localTime, LOW, mileageOf as mileage, moneyField, moreFields, odometerField, openDetails, openForm, PAID_BY, paidByFields, paiseIn, reasonField, route, row, rupees, saver, selectField, shortDay, textField, tickField, tile, time, typed, underForm, unit, units, warn } from './page.js';

const plain = milli => String(milli / 1000);
const quantityField = (label, name, value) => textField(label, name, value, { inputMode: 'decimal', maxLength: 9 });
const relabel = (field, text) => { field.firstChild.textContent = text; };

export async function fuelPage() {
  const { notice, done, store } = saver(refresh);
  const trucksBox = el('div', { className: 'tiles' }), checksBox = el('section', { className: 'card', hidden: true });
  let trucks = [], found = [], review = [], refills = [], trips = [], drivers = [], startsOn = null;
  const truckOf = id => trucks.find(t => t.id === id), driverName = id => id == null ? 'none' : drivers.find(d => d.id === id)?.name ?? 'an unknown driver';
  const percent = value => `${Math.round(value)}%`;
  const round = milli => Math.round(milli / 100) * 100;
  const silent = truck => truck.tata?.silent && warn(`No Tata data for ${count(truck.tata.silent, 'hour')}. Possible cause: tracker unplugged or no network`);
  const estimated = truck => truck.tata?.live ? truck.tata.live.estimated && 'estimated' : !truck.learned && 'rough';
  /** The fuel in a truck now: from Tata if it reads the truck, else from the fuel balance. The percent needs the tank size. */
  function fuelNow({ tata, start, balance, fuel, full_tank_milli: tank }) {
    if (tata?.at) return { percent: tata.percent, amount: tata.quantity_milli === null ? null : amountOf(round(tata.quantity_milli), fuel) };
    if (!start) return null;
    const left = Math.max(0, balance.left.quantity);
    return { percent: tank ? Math.min(100, left / tank * 100) : null, amount: amountOf(round(left), fuel) };
  }
  /** How far a truck on Tata can go on the fuel it has, once that is low. Rounded down to 10 km. */
  function canGo({ tata, average }) {
    const each = tata?.live?.mileage ?? average;
    if (!tata?.at || tata.quantity_milli == null || !(tata.percent < LOW) || !each) return null;
    const km = tata.quantity_milli / 1000 * each;
    return km < 10 ? 'under 10 km' : `about ${kilometres(Math.floor(km / 10) * 10)}`;
  }
  function truckCard(t, fold) {
    const now = fuelNow(t), known = now?.percent != null, own = refills.filter(r => r.truck_id === t.id);
    return el('section', { className: 'card' },
      tile(() => details(t), known && fuelMeter(now.percent),
        el('span', { className: 'about' }, el('strong', {}, t.name), ' ', now && el('b', { className: 'big' }, known ? percent(now.percent) : now.amount), ' ', known && now.amount && el('small', {}, now.amount), ' ', !t.start && warn('Starting fuel missing'), ' ', silent(t)),
        (t.start || t.tata?.live) && facts(['Can go', canGo(t)], ['Mileage', mileage(t.tata?.live?.mileage ?? t.average, t.fuel), estimated(t)], t.start && [`Price per ${unit(t.fuel)}`, rupees(t.price)])),
      el('div', { className: 'pad' }, el('button', { className: 'go full', ariaLabel: `Add refill, ${t.name}`, onclick: () => editRefill(null, { truck_id: t.id }) }, 'Add refill')),
      fold(`refills-${t.id}`, 'Refill history', null, String(own.length), own.map(refillRow)));
  }
  const refillRow = r => {
    const { fuel, start } = truckOf(r.truck_id);
    return row(`${amountOf(r.quantity_milli, fuel)}${r.full ? ', full' : ''}`, [shortDay(r.filled_at), r.mileage && `${mileage(r.mileage, fuel)} since the last full refill`,
      r.paid_by === 'unknown' ? warn('Paid by: not known') : `Paid by ${r.paid_by === 'driver' ? driverName(r.driver_id) : 'business'}`,
      start && !r.counted && warn('Not counted: before the starting fuel')], rupees(r.paid_amount), () => editRefill(r));
  };

  async function refresh() {
    ({ trucks, found, review, refills, trips, drivers, starts_on: startsOn } = await api('GET', '/api/fuel'));
    const fold = folder(trucksBox);
    trucksBox.replaceChildren(...trucks.map(t => truckCard(t, fold)));
    if (!trucks.length) trucksBox.append(el('p', { className: 'mute' }, 'Add your trucks in Settings first.'));

    // The truck's own card already says these two.
    const checks = review.filter(i => i.kind !== 'start' && i.kind !== 'silent').map(i => reviewRow({ ...i, title: truckOf(i.truck_id).name }, store));
    checksBox.replaceChildren(...(checks.length ? [folder(checksBox)('checks', 'Fuel to check', null, String(checks.length), checks)] : []));
    checksBox.hidden = !checks.length;
  }

  function details(truck) {
    const { start, fuel, balance: b } = truck, begin = el('button', { className: start ? '' : 'go', onclick: () => editStart(truck) }, start ? 'Edit starting fuel' : 'Enter starting fuel');
    if (!start) return openDetails(truck.name, el('p', { className: 'pad mute' }, 'Needed to work out each trip\'s fuel.'), el('div', { className: 'pad acts' }, begin));
    const line = (label, part, sign = 1, small, total) => el('div', { className: total ? 'line total' : 'line' }, el('span', {}, label, small && el('small', {}, small)),
      el('span', { className: 'fuel-sum' }, rupees(sign * part.value), el('small', {}, `${sign < 0 && part.quantity ? '−' : ''}${amountOf(part.quantity, fuel)}`)));
    const own = trips.filter(t => t.truck_id === truck.id && t.fuel_milli !== null);
    openDetails(truck.name,
      el('div', { className: 'pad' }, facts(truck.tata?.live && ['Mileage now', mileage(truck.tata.live.mileage, fuel), truck.tata.live.estimated && 'live, estimated'],
        [truck.learned ? 'Mileage by full refills' : 'Rough mileage', mileage(truck.average, fuel)], ['Price of fuel in the tank', `${rupees(truck.price)} per ${unit(fuel)}`]), silent(truck)),
      line('At the start', b.start, 1, dateTime(start.at)), line('Bought', b.bought, 1, found.some(f => f.truck_id === truck.id) && 'Includes refills without a bill'), line('Used by trips', b.trips, -1, own.reduce((sum, t) => sum + t.fuel_milli, 0) !== b.trips.quantity && 'Includes trips with no fuel figure'),
      line('Used outside trips', b.outside, -1), line('Left in the tank', b.left, 1, 'Up to the last odometer reading', true),
      el('details', { className: 'group' }, el('summary', {}, 'Fuel used by each trip', el('span', { className: 'count' }, String(own.length))),
        ...own.map(t => el('div', { className: 'line' }, el('span', {}, route(t), el('small', {}, `${shortDay(t.started_at)}${t.fuel_km === null ? '' : `, ${kilometres(t.fuel_km)}`}, by ${t.fuel_by === 'tata' ? 'Tata' : 'mileage'}${t.fuel_state === 'estimated' ? ', estimated' : ''}`)),
          el('span', { className: 'fuel-sum' }, rupees(t.fuel_cost), el('small', {}, amountOf(t.fuel_milli, fuel)))))),
      el('div', { className: 'pad acts' }, begin));
  }

  /** `seen` is what the first full refill showed was in the tank. */
  function editStart(truck, seen) {
    // Figures from before the start date are typed again, not corrected.
    const { start: saved, fuel, tata } = truck, start = saved && startsOn && localTime(saved.at) < startsOn ? null : saved, one = unit(fuel), many = units(fuel), first = trips.findLast(t => t.truck_id === truck.id);
    const full = tickField('Tank was full', 'full', start?.full ?? false), quantity = quantityField(`Fuel in the tank in ${many}`, 'quantity', seen ?? (start ? plain(start.quantity_milli) : ''));
    full.addEventListener('input', () => { if (box(full, 'full').checked && truck.full_tank_milli) box(quantity, 'quantity').value = plain(truck.full_tank_milli); });
    openForm({
      title: `Starting fuel, ${truck.name}`,
      fields: [
        time('When', 'at', localTime(start?.at ?? first?.started_at ?? Date.now())), el('p', { className: 'mute' }, startsOn ? `When it first unloaded on or after ${shortDay(startsOn)}, or 12:00 am that day if it was empty.` : 'Trips and refills count from this time.'),
        tata && el('p', { className: 'mute' }, 'Blank odometer, fuel or mileage uses Tata.'),
        odometerField(start?.odometer_km, 'Odometer in km'), full, quantity, moneyField(`Last price per ${one}`, 'price', typed(start?.price)),
        quantityField(`Rough mileage in km per ${one}`, 'mileage', start ? plain(start.rough_m_per_unit) : ''),
        start && reasonField()
      ],
      extra: start && historyOf(`/api/trucks/${truck.id}/fuel-start`, start, (key, value) => ({
        at: () => ['When', dateTime(value)], odometer_km: () => ['Odometer', kilometres(value)], quantity_milli: () => ['Fuel in the tank', amountOf(value, fuel)], full: () => ['Tank was full', value ? 'yes' : 'no'],
        price: () => ['Price', `${rupees(value)} per ${one}`], rough_m_per_unit: () => ['Rough mileage', mileage(value / 1000, fuel)]
      })[key]()),
      save: values => store('PUT', `/api/trucks/${truck.id}/fuel-start`, { ...values, version: saved?.version }, `Starting fuel saved for ${truck.name}.`)
    });
  }

  const ofRefill = r => r ? review.filter(i => i.refill_id === r.id) : [];
  /** `seen` is what is known of a new refill: its truck, and what Tata saw. */
  function editRefill(r, seen) {
    const truck = selectField('Truck', 'truckId', [['', 'Choose'], ...trucks.map(t => [t.id, t.name])], r?.truck_id ?? seen?.truck_id), chosen = () => truckOf(Number(box(truck, 'truckId').value));
    const quantity = quantityField('Quantity', 'quantity', r ? plain(r.quantity_milli) : ''), pump = moneyField('Amount on the pump', 'pump', typed(r?.pump_amount));
    const filled = time('Filled on', 'filledAt', localTime(r?.filled_at ?? seen?.at ?? Date.now())), info = el('p', { className: 'mute' });
    const driverThen = () => {
      const at = box(filled, 'filledAt').value, id = chosen()?.id;
      return trips.find(t => t.truck_id === id && localTime(t.started_at) <= at && (!t.ended_at || at <= localTime(t.ended_at)))?.driver_id ?? drivers.find(d => d.truck_id === id)?.id;
    };
    const paid = paidByFields(drivers, r?.paid_by ?? 'business', r?.driver_id, driverThen);
    const odometer = odometerField((r?.odometer_by_tata ? null : r?.odometer_km) ?? seen?.odometer_km);
    function update() {
      relabel(odometer, chosen()?.tata ? 'Odometer in km (blank uses Tata)' : 'Odometer in km, if known');
      const fuel = chosen()?.fuel, bought = Number(box(quantity, 'quantity').value.replace(/,/g, '')), amount = paiseIn(box(pump, 'pump'));
      relabel(quantity, fuel ? `Quantity in ${units(fuel)}` : 'Quantity');
      info.textContent = fuel && bought > 0 && amount > 0 ? `${rupees(Math.round(amount / bought))} per ${unit(fuel)}` : '';
      paid.update();
    }
    for (const field of [truck, quantity, pump, filled]) field.addEventListener('input', update);
    update();
    openForm({
      title: r ? 'Edit refill' : 'Add refill',
      fields: [
        ...ofRefill(r).map(i => el('p', { className: 'error' }, i.text)),
        seen?.quantity_milli && el('p', { className: 'mute' }, `Tata saw about ${amountOf(Math.round(seen.quantity_milli / 100) * 100, chosen().fuel)} go in on ${dateTime(seen.at)}.`),
        truck, quantity, pump, info, tickField('Filled to full', 'full', r?.full ?? false), odometer,
        moreFields(...paid.fields, moneyField('Amount paid, if different', 'paid', r && r.paid_amount !== r.pump_amount ? String(r.paid_amount / 100) : ''), filled, r && reasonField())
      ],
      extra: r && underForm(deleteButton(`refill, ${amountOf(r.quantity_milli, truckOf(r.truck_id).fuel)}`, `/api/refills/${r.id}`, store), historyOf(`/api/refills/${r.id}`, r, (key, value, then) => ({
        truck_id: () => ['Truck', truckOf(value)?.name ?? 'an unknown truck'], filled_at: () => ['Filled on', dateTime(value)], quantity_milli: () => ['Quantity', amountOf(value, truckOf(then.truck_id)?.fuel)],
        pump_amount: () => ['Amount on the pump', rupees(value)], paid_amount: () => ['Amount paid', rupees(value)], full: () => ['Filled to full', value ? 'yes' : 'no'],
        odometer_km: () => ['Odometer', value == null ? 'not set' : kilometres(value)], paid_by: () => ['Paid by', PAID_BY[value]], driver_id: () => ['Driver', driverName(value)]
      })[key]())),
      save: values => {
        const name = chosen()?.name;
        return store(r ? 'PUT' : 'POST', `/api/refills${r ? `/${r.id}` : ''}`, { ...values, version: r?.version },
          `Refill ${r ? 'changed' : 'saved'}: ${values.quantity} ${units(chosen()?.fuel)} for ${name}.`);
      }
    });
  }

  await refresh();
  // Links from Needs review.
  const link = new URLSearchParams(location.search), refill = refills.find(r => String(r.id) === link.get('refill')), start = truckOf(Number(link.get('start'))), billed = truckOf(Number(link.get('bill')));
  if (link.size) history.replaceState(null, '', '/fuel');
  if (refill) editRefill(refill);
  else if (start) editStart(start, link.get('fuel') ?? undefined);
  else if (billed) editRefill(null, found.find(f => f.truck_id === billed.id && f.at === link.get('at')) ?? { truck_id: billed.id, at: link.get('at') });
  return [
    notice, done,
    trucksBox,
    checksBox
  ];
}
