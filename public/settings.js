import { backupView } from './backup.js';
import { LIMITS } from './limit-rules.js';
import { openingForms } from './opening.js';
import { api, changesOf, dateTime, dayName, el, historyOf, line, linkLine, moneyField, openDetails, openForm, pill, reasonField, rows, rupees, saver, textField, tickField, typedOrZero, underForm, units, warn } from './page.js';
import { paperForms } from './papers.js';

const tank = (milli, fuel) => milli == null ? 'not set' : `${milli / 1000} ${units(fuel)}`;

export async function settingsPage() {
  const picks = el('section', { className: 'box kinds set' }), part = el('section', { className: 'box' }), { notice, store: send } = saver(refresh), papers = paperForms(send), opening = openingForms(send);
  let trucks = [], drivers = [], limits, version, tata, bin, copies, open = 'trucks';
  const truckName = id => id == null ? 'no truck' : trucks.find(t => t.id === id)?.name ?? 'an unknown truck';

  /** What can be set: its name, a word beside it, what is in it, and its buttons. The word is red when something needs the owner. */
  const PARTS = {
    trucks: { name: 'Trucks', note: () => trucks.length, list: () => rows(trucks.map(t => linkLine(t.name, `${t.registration}, ${t.fuel}, full tank ${tank(t.full_tank_milli, t.fuel)}${t.tata ? ', uses Tata' : ''}`, '', () => editTruck(t))), 'No trucks yet.'), does: () => [pill('Add truck', () => editTruck(), 'go')] },
    drivers: { name: 'Drivers', note: () => drivers.length, list: () => rows(drivers.map(d => linkLine(d.name, d.truck_id == null ? 'No truck now' : `Drives ${truckName(d.truck_id)}`, '', () => editDriver(d))), 'No drivers yet.'), does: () => [pill('Add driver', () => editDriver(), 'go')] },
    papers: { name: 'Truck papers', bad: () => papers.waiting() && `${papers.waiting()} due`, note: () => papers.due() ? `${papers.due()} due` : '', list: () => rows(papers.list(), 'Add your trucks first.'), does: () => [trucks.length > 0 && pill('Add paper', papers.add, 'go')] },
    start: { name: 'Starting figures', bad: () => opening.waiting() && 'Not done', note: () => '', list: () => rows(opening.list(), 'No start date yet.'), does: () => [!opening.chosen() && pill('Choose start date', opening.editStart, 'go')] },
    tata: { name: 'Tata', bad: () => tata.connected ? (tata.error || tata.silent) && 'Stopped' : 'Off', note: () => 'On', list: tataView, does: () => tata.fixed ? [] : [pill('Add API key', () => editKey(), tata.connected ? '' : 'go')] },
    limits: { name: 'Review limits', note: () => '', list: () => rows(Object.entries(LIMITS).map(([name, [label, unit]]) => linkLine(label, null, unit === '₹' ? `₹${limits[name]}` : `${limits[name]}${unit.startsWith('%') ? '' : ' '}${unit}`, () => editLimit(name)))), does: () => [pill('Change history', () => openDetails('Limits changed', changesOf('/api/limits', limits, limitChange)))] },
    backup: { name: 'Backup', bad: () => (copies?.missing && 'Not set up') || (copies?.failed && 'Failed') || (copies?.test_due && 'Test is due'), note: () => copies ? 'OK' : '', list: () => backupView(copies, sendAndReload), does: () => [] },
    bin: { name: 'Deleted records', note: () => bin.items.length, list: () => rows(bin.items.map(binRow), 'Nothing deleted.', 20), does: () => [] }
  };
  /** A backup that failed must still show what went wrong with it. */
  async function sendAndReload(...entry) { try { await send(...entry); } catch (e) { copies = await api('GET', '/api/backups').catch(() => copies); draw(); throw e; } }

  async function refresh() {
    let page, start;
    [{ trucks, drivers, limits, limits_version: version }, tata, bin, page, start, copies] = await Promise.all([api('GET', '/api/settings'), api('GET', '/api/tata'), api('GET', '/api/bin'), api('GET', '/api/papers'), api('GET', '/api/opening'), api('GET', '/api/backups')]);
    papers.load(page);
    opening.load(start);
    draw();
  }
  function readPlace() { const name = location.hash.slice(1); if (Object.hasOwn(PARTS, name)) open = name; }
  function draw() {
    if (open === 'backup' && !copies) open = 'trucks';
    picks.replaceChildren(...Object.entries(PARTS).filter(([name]) => name !== 'backup' || copies).map(([name, { name: title, bad, note }]) => {
      const wrong = bad?.(), pick = el('button', { type: 'button', className: 'pick', onclick: () => { history.replaceState(null, '', `#${name}`); open = name; draw(); } }, title, ' ', el('b', { className: wrong ? 'warn' : '' }, String(wrong || note())));
      if (name === open) pick.setAttribute('aria-current', 'true');
      return pick;
    }));
    const { name, list, does } = PARTS[open], buttons = does().filter(Boolean);
    part.replaceChildren(el('h2', {}, name), list(), ...(buttons.length ? [el('div', { className: 'does' }, ...buttons)] : []));
  }

  const plate = text => text.toUpperCase().replace(/[^A-Z0-9]/g, ''), keyName = key => `API key ${tata.keys.indexOf(key) + 1}`;
  const trucksOn = key => key.trucks.map(t => t.name).join(', ') || 'No trucks yet';
  function tataView() {
    const failed = truck => tata.failures.find(f => plate(f.truck) === truck.registration), answered = tata.connected && tata.keys.every(k => k.last_answer);
    const keyRow = key => (tata.fixed ? line : linkLine)(keyName(key), [trucksOn(key), key.error ? warn(key.error) : key.last_answer && `Last answer ${dateTime(key.last_answer)}`], key.error || key.silent ? 'Stopped' : 'On', tata.fixed ? undefined : () => editKey(key));
    const truckRow = truck => {
      const key = tata.keys.find(k => k.trucks.some(t => t.registration === truck.registration));
      return linkLine(truck.name, failed(truck) ? warn(`No Tata reading. ${failed(truck).message}`) : key ? keyName(key) : truck.tata && answered ? warn('Not on any API key.') : null, truck.tata ? 'On' : 'Off', () => editTruck(truck));
    };
    return el('div', {},
      tata.error && !tata.keys.some(k => k.error === tata.error) && el('p', { className: 'warn' }, tata.error),
      tata.unknown.length > 0 && el('p', { className: 'warn' }, `On Tata but not in your trucks: ${tata.unknown.join(', ')}. Check the truck number.`),
      rows(tata.keys.map(keyRow), 'Not connected.'), el('h3', {}, 'Trucks'), rows(trucks.map(truckRow), 'Add your trucks first.'));
  }
  function binRow(item) {
    const { id, title, about, amount } = item, figure = amount === null ? null : rupees(Math.abs(amount));
    if (item.erased_at) return line(title, `Erased ${dayName(item.erased_at)}`, figure, () => openDetails(title, el('p', {}, `Erased ${dateTime(item.erased_at)}. ${item.erase_reason}`)));
    return line(title, [about, `Deleted ${dateTime(item.deleted_at)} by ${item.person}`], figure ?? 'Restore', () => openForm({
      title: `Restore ${title}?`, action: 'Restore', leave: 'Not now',
      fields: [about && el('p', {}, about), item.reason && el('p', {}, `Deleted because: ${item.reason}`), item.more > 0 && el('p', {}, 'Also restores what was deleted with it.')],
      extra: bin.can_erase && underForm(pill('Erase for good', () => openForm({
        title: `Erase ${title}?`, action: 'Erase for good', actionClass: 'danger', leave: 'Keep it', fields: [textField('Reason', 'reason', '', { maxLength: 300 })],
        save: values => send('POST', `/api/bin/${id}/erase`, values, 'Erased for good.')
      }), 'danger')),
      save: values => send('POST', `/api/bin/${id}/restore`, values, `Restored: ${title}.`)
    }));
  }
  const secret = (label, name, props) => textField(label, name, '', { maxLength: 500, autocapitalize: 'none', spellcheck: false, ...props });
  /** One key covers every truck that Tata has on it, so there is no truck to choose. */
  const editKey = key => openForm({
    title: key ? `Change ${keyName(key)}` : 'Add API key', action: key ? 'Save' : 'Connect', leave: 'Not now',
    fields: [
      secret(tata.connected ? 'API address (blank if the same)' : 'API address', 'host', { inputMode: 'url' }), secret('Client ID', 'clientId'), secret('Client secret', 'clientSecret', { type: 'password' })],
    extra: key && underForm(pill('Remove', () => removeKey(key), 'danger')),
    save: values => send('POST', '/api/tata/connect', { ...values, id: key?.id }, key ? 'API key saved.' : 'API key added.')
  });
  const removeKey = key => openForm({
    title: `Remove ${keyName(key)}?`, action: 'Remove', actionClass: 'danger', leave: 'Keep it',
    fields: [el('p', {}, `${trucksOn(key)}. Readings stop, and missed ones are lost for good.`)],
    save: () => send('POST', '/api/tata/disconnect', { id: key.id }, 'API key removed.')
  });
  const store = (kind, record, values) => send(record ? 'PUT' : 'POST', `/api/${kind}s${record ? `/${record.id}` : ''}`, values, 'Saved.');
  const reason = record => record && reasonField();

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
        el('p', {}, 'Tata changes apply from the next trip.'), reason(truck)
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

  const limitChange = (key, value) => [LIMITS[key][0], `${value} ${LIMITS[key][1]}`];
  function editLimit(name) {
    const [label, unit] = LIMITS[name];
    openForm({
      title: 'Review limit', fields: [textField(`${label} (${unit})`, name, String(limits[name]), { inputMode: 'numeric', maxLength: 4 }), reasonField()],
      save: values => send('PUT', '/api/limits', { ...values, version }, 'Limit saved.')
    });
  }

  readPlace();
  const link = new URLSearchParams(location.search);
  if (link.has('renew')) open = 'papers';
  if (link.size) history.replaceState(null, '', `/settings#${open}`);
  await refresh();
  addEventListener('hashchange', () => { readPlace(); draw(); });
  papers.renewById(Number(link.get('renew')));
  return [el('div', { className: 'top' }, el('h1', {}, 'Settings'), pill('Sign out', async () => { await api('POST', '/api/logout'); location.replace('/login'); })), notice, el('div', { className: 'split' }, picks, part)];
}
