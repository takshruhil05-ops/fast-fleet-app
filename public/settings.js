import { api, dateTime, el, openForm, textField } from './page.js';

const unit = fuel => fuel === 'Diesel' ? 'litres' : 'kg';
const tank = (milli, fuel) => milli == null ? 'not set' : `${milli / 1000} ${unit(fuel)}`;

export async function settingsPage() {
  const trucksBox = el('div'), driversBox = el('div'), notice = el('p', { className: 'error', role: 'alert' });
  let trucks = [], drivers = [];
  const truckName = id => id == null ? 'no truck' : trucks.find(t => t.id === id)?.name ?? 'an unknown truck';

  async function refresh() {
    ({ trucks, drivers } = await api('GET', '/api/settings'));
    trucksBox.replaceChildren(...trucks.map(t => row(t.name,
      `${t.registration}, ${t.fuel}, full tank ${tank(t.full_tank_milli, t.fuel)}`,
      `Driver: ${drivers.find(d => d.truck_id === t.id)?.name ?? 'none'}`, () => editTruck(t))));
    if (!trucks.length) trucksBox.append(el('p', { className: 'pad mute' }, 'No trucks yet. Add your first one.'));
    driversBox.replaceChildren(...drivers.map(d => row(d.name, d.truck_id == null ? 'No truck now' : `Drives ${truckName(d.truck_id)}`, null, () => editDriver(d))));
    if (!drivers.length) driversBox.append(el('p', { className: 'pad mute' }, 'No drivers yet.'));
  }
  const row = (name, line, more, onclick) => el('button', { className: 'row', onclick },
    el('span', {}, el('b', {}, name), ' ', el('small', {}, line), ' ', more && el('small', {}, more)), el('span', { className: 'edit' }, 'Edit'));

  async function store(kind, record, values) {
    await api(record ? 'PUT' : 'POST', `/api/${kind}s${record ? `/${record.id}` : ''}`, values);
    // The entry is saved by now, so a failed reload must not look like a failed save: that would invite a second entry.
    try { await refresh(); notice.textContent = ''; } catch { notice.textContent = 'Saved, but the list could not be reloaded. Reload this page to see it.'; }
  }
  const reason = record => record && textField('Reason for the change (optional)', 'reason', '', { maxLength: 300 });

  function editTruck(truck) {
    const tankUnit = el('span', {}, unit(truck?.fuel));
    const fuel = name => el('label', {}, el('input', { type: 'radio', name: 'fuel', value: name, checked: truck?.fuel === name, onchange: () => { tankUnit.textContent = unit(name); } }), name);
    const tankBox = textField('', 'fullTank', truck?.full_tank_milli == null ? '' : String(truck.full_tank_milli / 1000), { inputMode: 'decimal', maxLength: 8 });
    tankBox.prepend('Full tank in ', tankUnit, ' (leave blank if not known)');
    openForm({
      title: truck ? `Edit ${truck.name}` : 'Add truck',
      fields: [
        textField('Name', 'name', truck?.name ?? `Truck ${trucks.length + 1}`),
        textField('Truck number', 'registration', truck?.registration, { autocapitalize: 'characters', maxLength: 20 }),
        el('fieldset', {}, el('legend', {}, 'Fuel'), el('div', { className: 'choices' }, fuel('CNG'), fuel('Diesel'))),
        tankBox, reason(truck)
      ],
      extra: truck && historyOf('truck', truck, (key, value, then) => ({
        name: ['Name', value], registration: ['Truck number', value], fuel: ['Fuel', value], full_tank_milli: ['Full tank', tank(value, then.fuel)]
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
      extra: driver && historyOf('driver', driver, (key, value) => ({ name: ['Name', value], truck_id: ['Drives', truckName(value)] })[key]),
      save: values => store('driver', driver, values)
    });
  }

  await refresh();
  const signOut = el('button', { onclick: async () => { await api('POST', '/api/logout'); location.replace('/login'); } }, 'Sign out');
  return [
    notice,
    el('section', { className: 'card' }, el('h2', {}, 'Trucks'), trucksBox, el('div', { className: 'pad' }, el('button', { className: 'go', onclick: () => editTruck() }, 'Add truck'))),
    el('section', { className: 'card' }, el('h2', {}, 'Drivers'), driversBox, el('div', { className: 'pad' }, el('button', { className: 'go', onclick: () => editDriver() }, 'Add driver'))),
    el('div', {}, signOut)
  ];
}

/** A folded list of every change to a record. `show` turns a saved field into its label and readable value, given the whole record as it was then. */
function historyOf(kind, record, show) {
  const list = el('div'), box = el('details', {}, el('summary', {}, 'Change history'), list);
  box.addEventListener('toggle', async () => {
    try {
      const changes = await api('GET', `/api/${kind}s/${record.id}/history`);
      let after = record; // newest first, so each step back undoes one change
      list.replaceChildren(...changes.map(c => {
        const before = { ...after, ...c.old_values };
        const lines = c.old_values ? Object.keys(c.new_values).map(key => {
          const [label, old] = show(key, before[key], before), [, now] = show(key, c.new_values[key], after);
          return `${label}: ${old} → ${now}`;
        }) : ['Added'];
        after = before;
        return el('div', { className: 'change' }, el('small', {}, `${dateTime(c.at)}, ${c.person}`),
          ...lines.map(line => el('div', {}, line)), c.reason && el('div', { className: 'mute' }, `Reason: ${c.reason}`));
      }));
    } catch (e) { list.textContent = e.message; }
  }, { once: true });
  return box;
}
