import { amountOf, api, box, dateTime, el, firstFew, historyOf, kilometres, localTime, mileageOf as mileage, moneyField, moreFields, odometerField, openDetails, openForm, PAID_BY, paidByFields, paiseIn, reasonField, route, row, rupees, saver, selectField, shortDay, textField, tickField, time, typed, unit, units, warn } from './page.js';

const plain = milli => String(milli / 1000);
const quantityField = (label, name, value) => textField(label, name, value, { inputMode: 'decimal', maxLength: 9 });
const relabel = (field, text) => { field.firstChild.textContent = text; };

export async function fuelPage() {
  const { notice, done, store } = saver(refresh);
  const trucksBox = el('div'), checksBox = el('div'), checksCount = el('b'), refillsBox = el('div');
  let trucks = [], found = [], moving = [], refills = [], trips = [], drivers = [];
  const truckOf = id => trucks.find(t => t.id === id), driverName = id => id == null ? 'none' : drivers.find(d => d.id === id)?.name ?? 'an unknown driver';
  const percent = value => `${Math.round(value)}%`;
  /** What Tata says about a truck now, in small lines. */
  const tataLines = ({ tata, fuel }) => !tata ? [] : [
    tata.live ? `${mileage(tata.live.mileage, fuel)} live${tata.live.estimated ? ', estimated' : ''}` : 'Mileage shows after 100 km',
    tata.silent && warn('No Tata data for 2 hours. Possible cause: tracker unplugged or no network')];
  const levelOf = ({ tata, fuel }) => el('span', {}, tata.quantity_milli === null ? percent(tata.percent) : `${percent(tata.percent)}, ${amountOf(Math.round(tata.quantity_milli / 100) * 100, fuel)}`, el('small', {}, `Tata, ${dateTime(tata.at)}`));

  async function refresh() {
    ({ trucks, found, moving, refills, trips, drivers } = await api('GET', '/api/fuel'));
    trucksBox.replaceChildren(...trucks.map(t => t.start
      ? row(t.name, [...(t.tata ? tataLines(t) : []), (!t.tata || t.learned > 0) && `${mileage(t.average, t.fuel)}, ${t.learned ? 'from full refills' : 'rough'}`, `${rupees(t.price)} per ${unit(t.fuel)}`],
        t.tata?.at ? levelOf(t) : el('span', {}, amountOf(Math.max(0, t.balance.left.quantity), t.fuel), el('small', {}, 'in the tank')), () => details(t))
      : row(t.name, [...tataLines(t), warn('Starting fuel missing')], t.tata?.at ? levelOf(t) : '›', () => details(t))));
    if (!trucks.length) trucksBox.append(el('p', { className: 'pad mute' }, 'Add your trucks in Settings first.'));

    const checks = [
      ...found.map(f => row(`${truckOf(f.truck_id).name}, ${dateTime(f.at)}`, [`${amountOf(Math.round(f.quantity_milli / 100) * 100, truckOf(f.truck_id).fuel)} refill found.`, 'Tap to enter the bill.'], '›', () => editRefill(null, f))),
      ...moving.map(m => { const t = truckOf(m.truck_id); return row(`${t.name}, ${dateTime(m.at)}`, [`Fuel rose${m.rise_milli ? ` ${amountOf(Math.round(m.rise_milli / 100) * 100, t.fuel)}` : ''} while driving.`, 'Possible cause: closed cylinder opened.'], '›', () => editRefill(null, m)); }),
      ...trucks.filter(t => t.short).map(t => row(t.name, [`${t.balance.left.quantity <= -100 ? `${amountOf(Math.round(-t.balance.left.quantity / 100) * 100, t.fuel)} more` : 'More'} fuel used than the tank had.`, 'Possible cause: refill missing or rough mileage too low.'], '›', () => details(t))),
      ...refills.filter(r => r.checks.length).map(r => row(`${truckOf(r.truck_id).name}, ${shortDay(r.filled_at)}`, r.checks, '›', () => editRefill(r))),
      ...trips.filter(t => t.checks.length).map(t => row(`${truckOf(t.truck_id).name}, ${route(t)}`, t.checks, '›', () => { location.href = '/trips'; }))
    ];
    checksCount.textContent = checks.length || '';
    checksBox.replaceChildren(...firstFew(checks));
    if (!checks.length) checksBox.append(el('p', { className: 'pad mute' }, 'Nothing to check.'));

    refillsBox.replaceChildren(...firstFew(refills.map(r => {
      const { name, fuel, start } = truckOf(r.truck_id);
      return row(name, [`${amountOf(r.quantity_milli, fuel)}${r.full ? ', full' : ''}, ${shortDay(r.filled_at)}`, r.mileage && `${mileage(r.mileage, fuel)} since the last full refill`,
        r.paid_by === 'unknown' ? warn('Paid by: not known') : `Paid by ${r.paid_by === 'driver' ? driverName(r.driver_id) : 'business'}`,
        start && !r.counted && warn('Not counted: before the starting fuel')], rupees(r.paid_amount), () => editRefill(r));
    })));
    if (!refills.length) refillsBox.append(el('p', { className: 'pad mute' }, 'No refills yet.'));
  }

  function details(truck) {
    const { start, fuel, balance: b } = truck, begin = el('button', { className: start ? '' : 'go', onclick: () => editStart(truck) }, start ? 'Edit starting fuel' : 'Enter starting fuel');
    if (!start) return openDetails(truck.name, el('p', { className: 'pad mute' }, 'Needed to work out each trip\'s fuel.'), el('div', { className: 'pad acts' }, begin));
    const line = (label, part, sign = 1, small, total) => el('div', { className: total ? 'line total' : 'line' }, el('span', {}, label, small && el('small', {}, small)),
      el('span', { className: 'fuel-sum' }, rupees(sign * part.value), el('small', {}, `${sign < 0 && part.quantity ? '−' : ''}${amountOf(part.quantity, fuel)}`)));
    const own = trips.filter(t => t.truck_id === truck.id && t.fuel_milli !== null);
    openDetails(truck.name,
      truck.tata && el('p', { className: 'pad mute' }, ...tataLines(truck).filter(Boolean).flatMap(line => [line, '. '])),
      el('p', { className: 'pad mute' }, `${mileage(truck.average, fuel)}, ${truck.learned ? 'from full refills' : 'rough'}. Fuel in the tank: `, el('b', {}, `${rupees(truck.price)} per ${unit(fuel)}`), '.'),
      line('At the start', b.start, 1, dateTime(start.at)), line('Bought', b.bought, 1, found.some(f => f.truck_id === truck.id) && 'Includes refills without a bill'), line('Used by trips', b.trips, -1, own.reduce((sum, t) => sum + t.fuel_milli, 0) !== b.trips.quantity && 'Includes trips with no fuel figure'),
      line('Used outside trips', b.outside, -1), line('Left in the tank', b.left, 1, 'Up to the last odometer reading', true),
      el('details', { className: 'group' }, el('summary', {}, 'Fuel used by each trip', el('span', { className: 'count' }, String(own.length))),
        ...own.map(t => el('div', { className: 'line' }, el('span', {}, route(t), el('small', {}, `${shortDay(t.started_at)}${t.fuel_km === null ? '' : `, ${kilometres(t.fuel_km)}`}, by ${t.fuel_by === 'tata' ? 'Tata' : 'mileage'}${t.fuel_state === 'estimated' ? ', estimated' : ''}`)),
          el('span', { className: 'fuel-sum' }, rupees(t.fuel_cost), el('small', {}, amountOf(t.fuel_milli, fuel)))))),
      el('div', { className: 'pad acts' }, begin));
  }

  function editStart(truck) {
    const { start, fuel, tata } = truck, one = unit(fuel), many = units(fuel), first = trips.findLast(t => t.truck_id === truck.id);
    const full = tickField('Tank was full', 'full', start?.full ?? false), quantity = quantityField(`Fuel in the tank in ${many}`, 'quantity', start ? plain(start.quantity_milli) : '');
    full.addEventListener('input', () => { if (box(full, 'full').checked && truck.full_tank_milli) box(quantity, 'quantity').value = plain(truck.full_tank_milli); });
    openForm({
      title: `Starting fuel, ${truck.name}`,
      fields: [
        time('When', 'at', localTime(start?.at ?? first?.started_at ?? Date.now())), el('p', { className: 'mute' }, 'Trips and refills count from this time.'),
        tata && el('p', { className: 'mute' }, 'Blank odometer, fuel or mileage uses Tata.'),
        odometerField(start?.odometer_km, 'Odometer in km'), full, quantity, moneyField(`Last price per ${one}`, 'price', typed(start?.price)),
        quantityField(`Rough mileage in km per ${one}`, 'mileage', start ? plain(start.rough_m_per_unit) : ''),
        start && reasonField()
      ],
      extra: start && historyOf(`/api/trucks/${truck.id}/fuel-start`, start, (key, value) => ({
        at: () => ['When', dateTime(value)], odometer_km: () => ['Odometer', kilometres(value)], quantity_milli: () => ['Fuel in the tank', amountOf(value, fuel)], full: () => ['Tank was full', value ? 'yes' : 'no'],
        price: () => ['Price', `${rupees(value)} per ${one}`], rough_m_per_unit: () => ['Rough mileage', mileage(value / 1000, fuel)]
      })[key]()),
      save: values => store('PUT', `/api/trucks/${truck.id}/fuel-start`, { ...values, version: start?.version }, `Starting fuel saved for ${truck.name}.`)
    });
  }

  /** `seen` is a refill that Tata saw, to start a new entry from. */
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
        ...(r?.checks ?? []).map(text => el('p', { className: 'error' }, text)),
        seen?.quantity_milli && el('p', { className: 'mute' }, `Tata saw about ${amountOf(Math.round(seen.quantity_milli / 100) * 100, chosen().fuel)} go in on ${dateTime(seen.at)}.`),
        truck, quantity, pump, info, tickField('Filled to full', 'full', r?.full ?? false), odometer,
        r && el('p', { className: 'mute' }, 'To remove it, enter quantity 0.'),
        moreFields(...paid.fields, moneyField('Amount paid, if different', 'paid', r && r.paid_amount !== r.pump_amount ? String(r.paid_amount / 100) : ''), filled, r && reasonField())
      ],
      extra: r && historyOf(`/api/refills/${r.id}`, r, (key, value, then) => ({
        truck_id: () => ['Truck', truckOf(value)?.name ?? 'an unknown truck'], filled_at: () => ['Filled on', dateTime(value)], quantity_milli: () => ['Quantity', amountOf(value, truckOf(then.truck_id)?.fuel)],
        pump_amount: () => ['Amount on the pump', rupees(value)], paid_amount: () => ['Amount paid', rupees(value)], full: () => ['Filled to full', value ? 'yes' : 'no'],
        odometer_km: () => ['Odometer', value == null ? 'not set' : kilometres(value)], paid_by: () => ['Paid by', PAID_BY[value]], driver_id: () => ['Driver', driverName(value)]
      })[key]()),
      save: values => {
        const out = Number(values.quantity) === 0 && r, name = chosen()?.name;
        return store(r ? 'PUT' : 'POST', `/api/refills${r ? `/${r.id}` : ''}`, { ...values, version: r?.version },
          out ? `Refill taken out for ${name}.` : `Refill ${r ? 'changed' : 'saved'}: ${values.quantity} ${units(chosen()?.fuel)} for ${name}.`);
      }
    });
  }

  await refresh();
  return [
    notice, done,
    el('div', { className: 'acts wide' }, el('button', { className: 'go', onclick: () => editRefill() }, 'Add refill')),
    el('section', { className: 'card' }, el('h2', {}, 'Trucks'), trucksBox),
    el('section', { className: 'card' }, el('h2', { className: 'split' }, 'Fuel to check ', checksCount), checksBox),
    el('section', { className: 'card' }, el('h2', {}, 'Refills'), refillsBox)
  ];
}
