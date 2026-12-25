import { api, dateTime, el, historyOf, openForm, saver, textField, tickField, units, warn } from './page.js';

const tank = (milli, fuel) => milli == null ? 'not set' : `${milli / 1000} ${units(fuel)}`;

export async function settingsPage() {
  const trucksBox = el('div'), driversBox = el('div'), tataBox = el('div');
  const { notice, done, store: send } = saver(refresh);
  let trucks = [], drivers = [];
  const truckName = id => id == null ? 'no truck' : trucks.find(t => t.id === id)?.name ?? 'an unknown truck';

  async function refresh() {
    let tata;
    [{ trucks, drivers }, tata] = await Promise.all([api('GET', '/api/settings'), api('GET', '/api/tata')]);
    showTata(tata);
    trucksBox.replaceChildren(...trucks.map(t => row(t.name,
      `${t.registration}, ${t.fuel}, full tank ${tank(t.full_tank_milli, t.fuel)}${t.tata ? ', uses Tata' : ''}`,
      `Driver: ${drivers.find(d => d.truck_id === t.id)?.name ?? 'none'}`, () => editTruck(t))));
    if (!trucks.length) trucksBox.append(el('p', { className: 'pad mute' }, 'No trucks yet. Add your first one.'));
    driversBox.replaceChildren(...drivers.map(d => row(d.name, d.truck_id == null ? 'No truck now' : `Drives ${truckName(d.truck_id)}`, null, () => editDriver(d))));
    if (!drivers.length) driversBox.append(el('p', { className: 'pad mute' }, 'No drivers yet.'));
  }
  function showTata(t) {
    const say = (text, bad) => bad ? el('div', {}, warn(text)) : el('div', {}, text);
    tataBox.replaceChildren(el('div', { className: 'pad fields' },
      say(t.connected ? `Connected.${t.last_answer ? ` Last answer ${dateTime(t.last_answer)}.` : ''}` : 'Not connected.'),
      t.error && say(t.error, true),
      ...t.failures.map(f => say(`${f.truck}: Tata gave no reading. ${f.message}`, true)),
      t.unknown.length ? say(`Tata also sends ${t.unknown.join(', ')}, which is not one of your trucks here. Check the truck number.`, true) : '',
      t.connected && !trucks.some(truck => truck.tata) ? say('No truck uses Tata yet. Turn it on with Edit, above.') : '',
      t.fixed ? el('p', { className: 'mute' }, 'The Tata details are set on the server.')
        : el('div', { className: 'acts' }, el('button', { className: t.connected ? '' : 'go', onclick: connectTata }, t.connected ? 'Change details' : 'Connect Tata'), t.connected && el('button', { onclick: disconnectTata }, 'Disconnect'))));
  }
  const secret = (label, name, props) => textField(label, name, '', { maxLength: 500, autocapitalize: 'none', spellcheck: false, ...props });
  const connectTata = () => openForm({
    title: 'Connect Tata', action: 'Connect', leave: 'Not now',
    fields: [el('p', { className: 'mute' }, 'Tata gives these for its Fleet Edge API. They are kept in this Mac\'s Keychain, never in a file.'),
      secret('API address', 'host', { inputMode: 'url' }), secret('Client ID', 'clientId'), secret('Client secret', 'clientSecret', { type: 'password' })],
    save: values => send('POST', '/api/tata/connect', values, 'Tata is connected.')
  });
  const disconnectTata = () => openForm({
    title: 'Disconnect Tata', action: 'Disconnect', leave: 'Not now',
    fields: [el('p', {}, 'The saved details are forgotten and no new readings come. Readings missed meanwhile are lost for good. Trips without readings go by mileage.')],
    save: () => send('POST', '/api/tata/disconnect', {}, 'Tata is disconnected.')
  });
  const row = (name, line, more, onclick) => el('button', { className: 'row', onclick },
    el('span', {}, el('b', {}, name), ' ', el('small', {}, line), ' ', more && el('small', {}, more)), el('span', { className: 'edit' }, 'Edit'));

  const store = (kind, record, values) => send(record ? 'PUT' : 'POST', `/api/${kind}s${record ? `/${record.id}` : ''}`, values, 'Saved.');
  const reason = record => record && textField('Reason for the change (optional)', 'reason', '', { maxLength: 300 });

  function editTruck(truck) {
    const tankUnit = el('span', {}, units(truck?.fuel));
    const fuel = name => el('label', {}, el('input', { type: 'radio', name: 'fuel', value: name, checked: truck?.fuel === name, onchange: () => { tankUnit.textContent = units(name); } }), name);
    const tankBox = textField('', 'fullTank', truck?.full_tank_milli == null ? '' : String(truck.full_tank_milli / 1000), { inputMode: 'decimal', maxLength: 8 });
    tankBox.prepend('Full tank in ', tankUnit, ' (leave blank if not known)');
    openForm({
      title: truck ? `Edit ${truck.name}` : 'Add truck',
      fields: [
        textField('Name', 'name', truck?.name ?? `Truck ${trucks.length + 1}`),
        textField('Truck number', 'registration', truck?.registration, { autocapitalize: 'characters', maxLength: 20 }),
        el('fieldset', {}, el('legend', {}, 'Fuel'), el('div', { className: 'choices' }, fuel('CNG'), fuel('Diesel'))),
        tankBox, tickField('This truck sends Tata Fleet Edge readings', 'tata', truck?.tata ?? false),
        el('p', { className: 'mute' }, 'Turning this on or off applies from the truck\'s next trip.'), reason(truck)
      ],
      extra: truck && historyOf(`/api/trucks/${truck.id}`, truck, (key, value, then) => ({
        name: ['Name', value], registration: ['Truck number', value], fuel: ['Fuel', value], full_tank_milli: ['Full tank', tank(value, then.fuel)], tata_from: ['Uses Tata since', value ? dateTime(value) : 'never'], tata_until: ['Tata turned off', value ? dateTime(value) : 'no']
      })[key]),
      save: values => store('truck', truck, values)
    });
  }

  function editDriver(driver) {
    openForm({
      title: driver ? `Edit ${driver.name}` : 'Add driver',
      fields: [
        textField('Name', 'name', driver?.name),
        el('label', {}, 'Drives', el('select', { name: 'truckId' }, el('option', { value: '' }, 'No truck now'),
          ...trucks.map(t => el('option', { value: t.id, selected: driver?.truck_id === t.id }, t.name)))),
        reason(driver)
      ],
      extra: driver && historyOf(`/api/drivers/${driver.id}`, driver, (key, value) => ({ name: ['Name', value], truck_id: ['Drives', truckName(value)] })[key]),
      save: values => store('driver', driver, values)
    });
  }

  await refresh();
  const signOut = el('button', { onclick: async () => { await api('POST', '/api/logout'); location.replace('/login'); } }, 'Sign out');
  return [
    notice, done,
    el('section', { className: 'card' }, el('h2', {}, 'Trucks'), trucksBox, el('div', { className: 'pad' }, el('button', { className: 'go', onclick: () => editTruck() }, 'Add truck'))),
    el('section', { className: 'card' }, el('h2', {}, 'Drivers'), driversBox, el('div', { className: 'pad' }, el('button', { className: 'go', onclick: () => editDriver() }, 'Add driver'))),
    el('section', { className: 'card' }, el('h2', {}, 'Tata connection'), tataBox),
    el('div', {}, signOut)
  ];
}
