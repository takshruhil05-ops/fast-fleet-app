import { backupCard } from './backup.js';
import { LIMITS } from './limit-rules.js';
import { openingCard } from './opening.js';
import { api, dateTime, el, folder, historyOf, moneyField, openDetails, openForm, rupees, saver, shortDay, textField, tickField, typedOrZero, units, warn } from './page.js';
import { papersCard } from './papers.js';

const tank = (milli, fuel) => milli == null ? 'not set' : `${milli / 1000} ${units(fuel)}`;

export async function settingsPage() {
  const trucksBox = el('div'), driversBox = el('div'), tataBox = el('div'), binCard = el('section', { className: 'card' });
  const { notice, done, store: send } = saver(refresh);
  const papers = papersCard(send), opening = openingCard(send), backup = backupCard(send);
  let trucks = [], drivers = [], limits, version;
  const truckName = id => id == null ? 'no truck' : trucks.find(t => t.id === id)?.name ?? 'an unknown truck';

  async function refresh() {
    let tata, bin, page, start, copies;
    [{ trucks, drivers, limits, limits_version: version }, tata, bin, page, start, copies] = await Promise.all([api('GET', '/api/settings'), api('GET', '/api/tata'), api('GET', '/api/bin'), api('GET', '/api/papers'), api('GET', '/api/opening'), api('GET', '/api/backups')]);
    backup.refresh(copies);
    papers.refresh(page);
    opening.refresh(start);
    binCard.replaceChildren(folder(binCard)('bin', 'Deleted records', null, String(bin.items.length), bin.items.map(i => binRow(i, bin.can_erase)), 10, 'Nothing deleted.'));
    showTata(tata);
    trucksBox.replaceChildren(...trucks.map(t => row(t.name,
      `${t.registration}, ${t.fuel}, full tank ${tank(t.full_tank_milli, t.fuel)}${t.tata ? ', uses Tata' : ''}`,
      `Driver: ${drivers.find(d => d.truck_id === t.id)?.name ?? 'none'}`, () => editTruck(t))));
    if (!trucks.length) trucksBox.append(el('p', { className: 'pad mute' }, 'No trucks yet.'));
    driversBox.replaceChildren(...drivers.map(d => row(d.name, d.truck_id == null ? 'No truck now' : `Drives ${truckName(d.truck_id)}`, null, () => editDriver(d))));
    if (!drivers.length) driversBox.append(el('p', { className: 'pad mute' }, 'No drivers yet.'));
  }
  function binRow(item, canErase) {
    const { id, title, about, amount } = item, small = text => el('small', {}, text), figure = text => el('span', { className: 'figure' }, text);
    const line = (onclick, ...lines) => el('button', { className: 'row', onclick }, el('span', {}, el('b', {}, title), ' ', ...lines.filter(Boolean).flatMap(text => [small(text), ' '])), figure(amount === null ? '' : rupees(Math.abs(amount))));
    if (item.erased_at) return line(() => openDetails(title, el('p', { className: 'pad' }, `Erased ${dateTime(item.erased_at)}. ${item.erase_reason}`)), `Erased ${shortDay(item.erased_at)}`);
    return line(() => openForm({
      title: `Restore ${title}?`, action: 'Restore', leave: 'Not now',
      fields: [about && el('p', {}, about), item.reason && el('p', { className: 'mute' }, `Deleted because: ${item.reason}`), item.more > 0 && el('p', {}, 'Also restores what was deleted with it.')],
      extra: canErase && el('button', { type: 'button', className: 'danger', onclick: () => openForm({
        title: `Erase ${title}?`, action: 'Erase for good', actionClass: 'danger', leave: 'Keep it', fields: [textField('Reason', 'reason', '', { maxLength: 300 })],
        save: values => send('POST', `/api/bin/${id}/erase`, values, 'Erased for good.')
      }) }, 'Erase for good'),
      save: values => send('POST', `/api/bin/${id}/restore`, values, `Restored: ${title}.`)
    }), about, `Deleted ${dateTime(item.deleted_at)} by ${item.person}`);
  }
  function showTata(t) {
    const say = (text, bad) => bad ? el('div', {}, warn(text)) : el('div', {}, text);
    tataBox.replaceChildren(el('div', { className: 'pad fields' },
      say(t.connected ? `Connected.${t.last_answer ? ` Last answer ${dateTime(t.last_answer)}.` : ''}` : 'Not connected.'),
      t.error && say(t.error, true),
      ...t.failures.map(f => say(`${f.truck}: no Tata reading. ${f.message}`, true)),
      t.unknown.length ? say(`On Tata but not in your trucks: ${t.unknown.join(', ')}. Check the truck number.`, true) : '',
      t.connected && !trucks.some(truck => truck.tata) ? say('No truck uses Tata yet. Turn it on in Edit.') : '',
      t.fixed ? el('p', { className: 'mute' }, 'Set on the server.')
        : el('div', { className: 'acts' }, el('button', { className: t.connected ? '' : 'go', onclick: connectTata }, t.connected ? 'Change details' : 'Connect Tata'), t.connected && el('button', { onclick: disconnectTata }, 'Disconnect'))));
  }
  const secret = (label, name, props) => textField(label, name, '', { maxLength: 500, autocapitalize: 'none', spellcheck: false, ...props });
  const connectTata = () => openForm({
    title: 'Connect Tata', action: 'Connect', leave: 'Not now',
    fields: [
      secret('API address', 'host', { inputMode: 'url' }), secret('Client ID', 'clientId'), secret('Client secret', 'clientSecret', { type: 'password' })],
    save: values => send('POST', '/api/tata/connect', values, 'Tata is connected.')
  });
  const disconnectTata = () => openForm({
    title: 'Disconnect Tata', action: 'Disconnect', leave: 'Not now',
    fields: [el('p', {}, 'Readings stop, and missed ones are lost for good.')],
    save: () => send('POST', '/api/tata/disconnect', {}, 'Tata is disconnected.')
  });
  const row = (name, line, more, onclick) => el('button', { className: 'row', onclick },
    el('span', {}, el('b', {}, name), ' ', el('small', {}, line), ' ', more && el('small', {}, more)), el('span', { className: 'edit' }, 'Edit'));

  const store = (kind, record, values) => send(record ? 'PUT' : 'POST', `/api/${kind}s${record ? `/${record.id}` : ''}`, values, 'Saved.');
  const reason = record => record && textField('Reason for the change (optional)', 'reason', '', { maxLength: 300 });

  const payWas = paise => paise == null ? 'not set' : rupees(paise);
  function editTruck(truck) {
    const tankUnit = el('span', {}, units(truck?.fuel));
    const fuel = name => el('label', {}, el('input', { type: 'radio', name: 'fuel', value: name, checked: truck?.fuel === name, onchange: () => { tankUnit.textContent = units(name); } }), name);
    const tankBox = textField('', 'fullTank', truck?.full_tank_milli == null ? '' : String(truck.full_tank_milli / 1000), { inputMode: 'decimal', maxLength: 8 });
    tankBox.prepend('Full tank in ', tankUnit, ', if known');
    openForm({
      title: truck ? `Edit ${truck.name}` : 'Add truck',
      fields: [
        textField('Name', 'name', truck?.name ?? `Truck ${trucks.length + 1}`),
        textField('Truck number', 'registration', truck?.registration, { autocapitalize: 'characters', maxLength: 20 }),
        el('fieldset', {}, el('legend', {}, 'Fuel'), el('div', { className: 'choices' }, fuel('CNG'), fuel('Diesel'))),
        tankBox, moneyField('Driver bhatta per trip', 'bhatta', typedOrZero(truck?.bhatta)), moneyField('Driver salary per month', 'salary', typedOrZero(truck?.salary)), tickField('Uses Tata', 'tata', truck?.tata ?? false),
        el('p', { className: 'mute' }, 'Tata changes apply from the next trip.'), reason(truck)
      ],
      extra: truck && historyOf(`/api/trucks/${truck.id}`, truck, (key, value, then) => ({
        name: ['Name', value], registration: ['Truck number', value], fuel: ['Fuel', value], full_tank_milli: ['Full tank', tank(value, then.fuel)], bhatta: ['Bhatta per trip', payWas(value)], salary: ['Salary per month', payWas(value)], tata_from: ['Uses Tata since', value ? dateTime(value) : 'never'], tata_until: ['Tata turned off', value ? dateTime(value) : 'no']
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

  function editLimits() {
    openForm({
      title: 'Needs review limits',
      fields: [...Object.entries(LIMITS).map(([name, [label, unit]]) => textField(`${label} (${unit})`, name, String(limits[name]), { inputMode: 'numeric', maxLength: 4 })), textField('Reason for the change (optional)', 'reason', '', { maxLength: 300 })],
      extra: historyOf('/api/limits', limits, (key, value) => [LIMITS[key][0], `${value} ${LIMITS[key][1]}`]),
      save: values => send('PUT', '/api/limits', { ...values, version }, 'Limits saved.')
    });
  }

  await refresh();
  const link = new URLSearchParams(location.search);
  if (link.size) history.replaceState(null, '', '/settings');
  papers.renewById(Number(link.get('renew')));
  const signOut = el('button', { onclick: async () => { await api('POST', '/api/logout'); location.replace('/login'); } }, 'Sign out');
  return [
    notice, done,
    el('section', { className: 'card' }, el('h2', {}, 'Trucks'), trucksBox, el('div', { className: 'pad' }, el('button', { className: 'go', onclick: () => editTruck() }, 'Add truck'))),
    el('section', { className: 'card' }, el('h2', {}, 'Drivers'), driversBox, el('div', { className: 'pad' }, el('button', { className: 'go', onclick: () => editDriver() }, 'Add driver'))),
    opening.card,
    papers.card,
    el('section', { className: 'card' }, el('h2', {}, 'Tata connection'), tataBox),
    el('section', { className: 'card' }, el('h2', {}, 'Needs review'), el('div', { className: 'pad' }, el('button', { onclick: editLimits }, 'Change limits'))),
    backup.card,
    binCard,
    el('div', {}, signOut)
  ];
}
