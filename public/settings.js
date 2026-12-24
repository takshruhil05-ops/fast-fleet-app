import { api, choiceField, el, historyOf, openForm, textField } from './page.js';

const unit = fuel => fuel === 'Diesel' ? 'litres' : 'kg';
const tank = (milli, fuel) => milli == null ? 'not set' : `${milli / 1000} ${unit(fuel)}`;

const PLURAL = { truck: 'trucks', driver: 'drivers', category: 'categories' };
const KINDS = [['trip', 'Trip costs'], ['truck', 'Truck costs'], ['monthly', 'Monthly or yearly costs']];

export async function settingsPage() {
  const trucksBox = el('div'), driversBox = el('div'), categoriesBox = el('div'), notice = el('p', { className: 'error', role: 'alert' });
  let trucks = [], drivers = [], categories = [];
  const truckName = id => id == null ? 'no truck' : trucks.find(t => t.id === id)?.name ?? 'an unknown truck';

  async function refresh() {
    ({ trucks, drivers, categories } = await api('GET', '/api/settings'));
    trucksBox.replaceChildren(...trucks.map(t => row(t.name,
      `${t.registration}, ${t.fuel}, full tank ${tank(t.full_tank_milli, t.fuel)}`,
      `Driver: ${drivers.find(d => d.truck_id === t.id)?.name ?? 'none'}`, () => editTruck(t))));
    if (!trucks.length) trucksBox.append(el('p', { className: 'pad mute' }, 'No trucks yet. Add your first one.'));
    driversBox.replaceChildren(...drivers.map(d => row(d.name, d.truck_id == null ? 'No truck now' : `Drives ${truckName(d.truck_id)}`, null, () => editDriver(d))));
    if (!drivers.length) driversBox.append(el('p', { className: 'pad mute' }, 'No drivers yet.'));
    const open = new Set([...categoriesBox.querySelectorAll('[open]')].map(d => d.dataset.kind));
    categoriesBox.replaceChildren(...KINDS.map(([kind, title]) => {
      const list = categories.filter(c => c.kind === kind);
      const group = el('details', { className: 'group', open: open.has(kind) }, el('summary', {}, title, el('span', { className: 'count' }, String(list.length))),
        ...list.map(c => row(c.name, c.hindi ?? 'No Hindi name', null, () => editCategory(c))));
      group.dataset.kind = kind;
      return group;
    }));
  }
  const row = (name, line, more, onclick) => el('button', { className: 'row', onclick },
    el('span', {}, el('b', {}, name), ' ', el('small', {}, line), ' ', more && el('small', {}, more)), el('span', { className: 'edit' }, 'Edit'));

  async function store(kind, record, values) {
    await api(record ? 'PUT' : 'POST', `/api/${PLURAL[kind]}${record ? `/${record.id}` : ''}`, values);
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
      extra: truck && historyOf(`/api/trucks/${truck.id}`, truck, (key, value, then) => ({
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
      extra: driver && historyOf(`/api/drivers/${driver.id}`, driver, (key, value) => ({ name: ['Name', value], truck_id: ['Drives', truckName(value)] })[key]),
      save: values => store('driver', driver, values)
    });
  }

  function editCategory(category) {
    openForm({
      title: category ? `Edit ${category.name}` : 'Add category',
      fields: [
        category ? null : choiceField('What kind of cost is it?', 'kind', [['trip', 'Trip cost'], ['truck', 'Truck cost']]),
        textField('Name', 'name', category?.name), textField('Hindi name (optional)', 'hindi', category?.hindi ?? '', { lang: 'hi' }), reason(category)
      ].filter(Boolean),
      extra: category && historyOf(`/api/categories/${category.id}`, category, (key, value) => ({ name: ['Name', value], hindi: ['Hindi name', value ?? 'none'] })[key]),
      save: values => store('category', category, values)
    });
  }

  await refresh();
  const signOut = el('button', { onclick: async () => { await api('POST', '/api/logout'); location.replace('/login'); } }, 'Sign out');
  return [
    notice,
    el('section', { className: 'card' }, el('h2', {}, 'Trucks'), trucksBox, el('div', { className: 'pad' }, el('button', { className: 'go', onclick: () => editTruck() }, 'Add truck'))),
    el('section', { className: 'card' }, el('h2', {}, 'Drivers'), driversBox, el('div', { className: 'pad' }, el('button', { className: 'go', onclick: () => editDriver() }, 'Add driver'))),
    el('section', { className: 'card' }, el('h2', {}, 'Expense categories'), categoriesBox, el('div', { className: 'pad' }, el('button', { className: 'go', onclick: () => editCategory() }, 'Add category'))),
    el('div', {}, signOut)
  ];
}
