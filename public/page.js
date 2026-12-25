// Small helpers shared by every screen.

/** Makes an element. Text is always added as text, so nothing a person typed can run as code. */
export function el(tag, props = {}, ...children) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children.filter(c => c != null && c !== false));
  return node;
}

/** Sends a request and returns the answer. Throws an Error whose message can be shown to the person; a question to answer first comes as `asks`, with its `key` and two `answers`; `leaveKey` is the key for the first answer when that one saves too. */
export async function api(method, path, body) {
  let res;
  try { res = await fetch(path, { method, headers: { 'x-fast-fleet': '1' }, body: body && JSON.stringify(body) }); }
  catch { throw new Error(method === 'GET' ? 'Fast Fleet could not be reached. Start it, then reload.' : 'Fast Fleet could not be reached. Nothing was saved.'); }
  if (res.status === 401) { location.replace('/login'); return new Promise(() => {}); }
  const data = await res.json();
  if (!res.ok) throw Object.assign(new Error(data.error ?? data.question), { asks: res.status === 409 && data });
  return data;
}

export const dateTime = value => new Date(value).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit' });

export const rupees = paise => `${paise < 0 ? '−' : ''}₹${(Math.abs(paise) / 100).toLocaleString('en-IN', { minimumFractionDigits: paise % 100 ? 2 : 0 })}`;
/** An amount as it is typed in a box, blank for nothing. */
export const typed = paise => paise ? String(paise / 100) : '';
/** The same for a box where 0 and blank differ. */
export const typedOrZero = paise => paise == null ? '' : String(paise / 100);
/** What is in a money box, in paise. The server checks it properly. */
export const paiseIn = input => Math.round(Number(input.value.replace(/[₹,\s]/g, '')) * 100) || 0;

// Times are typed and shown in Indian time, whatever this device is set to.
export const localTime = value => new Date(new Date(value).getTime() + 5.5 * 3_600_000).toISOString().slice(0, 16);
export const today = () => localTime(Date.now()).slice(0, 10);
export const shortDay = day => day && new Date(day.length > 10 ? day : `${day}T00:00+05:30`).toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', year: 'numeric' });
export const count = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
export const route = trip => `${trip.from_place} to ${trip.to_place}`;

const dialog = document.querySelector('dialog');
function show(content) {
  dialog.replaceChildren(content);
  if (!dialog.open) dialog.showModal();
  dialog.scrollTop = 0;
}
const formTop = (title, leave = 'Close') => el('div', { className: 'form-top' }, el('h2', { id: 'form-title' }, title), el('button', { type: 'button', onclick: () => dialog.close() }, leave));

export const closeDialog = () => dialog.close();
/** Opens a window to look at one record. */
export const openDetails = (title, ...content) => show(el('div', {}, formTop(title), ...content));

/** Opens a form in a window over the page. `save` gets the typed values; its error, if any, is shown in the form.
 * If something looks wrong but may be right, the form asks, and the second answer saves again with that question's key. A question about closed trips lists them and also needs a reason. */
export function openForm({ title, fields, extra, save, action = 'Save', actionClass = 'go', leave }) {
  const error = el('p', { className: 'error', role: 'alert' }), button = el('button', { className: actionClass }, action), ask = el('div', { className: 'ask' });
  let agreed = {}; // the questions already answered for this entry
  const form = el('form', { noValidate: true },
    formTop(title, leave),
    el('div', { className: 'pad fields' }, ...fields.filter(Boolean), extra),
    el('div', { className: 'form-end' }, error, ask, button));
  async function submit() {
    error.textContent = '';
    ask.replaceChildren();
    button.disabled = true;
    try { await save({ ...Object.fromEntries(new FormData(form)), ...agreed }); dialog.close(); }
    catch (e) {
      error.textContent = e.message;
      const answer = key => () => {
        if (why && !box(why, 'why').value.trim()) { error.textContent = 'Enter the reason.'; box(why, 'why').focus(); return; }
        if (why) agreed.closedReason = box(why, 'why').value;
        agreed[key] = true;
        submit();
      };
      const why = e.asks?.trips && textField('Reason', 'why', e.asks.reason ?? '', { maxLength: 300 });
      if (why) ask.append(el('div', { className: 'closed' }, ...e.asks.trips.map(t => el('div', { className: 'line' }, el('span', {}, t.route, el('small', {}, t.truck)),
        el('span', {}, t.now === null ? `${rupees(t.was)}, deleted` : t.now === t.was ? `${rupees(t.was)}, no change` : `${rupees(t.was)} → ${rupees(t.now)}`)))), why);
      if (e.asks) ask.append(el('button', { type: 'button', onclick: e.asks.leaveKey ? answer(e.asks.leaveKey) : e.asks.key === 'notSame' ? () => dialog.close() : withdraw }, e.asks.answers[0]),
        el('button', { type: 'button', onclick: answer(e.asks.key) }, e.asks.answers[1]));
    }
    button.hidden = ask.hasChildNodes();
    button.disabled = false;
  }
  form.addEventListener('submit', event => { event.preventDefault(); if (!ask.hasChildNodes()) submit(); });
  // Changing the entry withdraws the question, and any answer given for the old figures.
  function withdraw() { agreed = {}; if (ask.hasChildNodes()) { ask.replaceChildren(); error.textContent = ''; button.hidden = false; } }
  form.addEventListener('input', event => { if (!ask.contains(event.target)) withdraw(); });
  show(form);
}
/** Deletes a saved record after one more question. Settings can restore it. `note` says what goes with it. */
export const deleteButton = (name, path, store, note) => el('button', { type: 'button', className: 'danger', onclick: () => openForm({
  title: `Delete ${name}?`, action: 'Delete', actionClass: 'danger', leave: 'Keep it',
  fields: [el('p', {}, `${note ? `${note} ` : ''}You can restore it in Settings.`)],
  save: values => store('DELETE', path, values, `Deleted: ${name}.`)
}) }, 'Delete');
/** What stands under the boxes of a saved record: its history, and the button to delete it. */
export const underForm = (...parts) => el('div', { className: 'fields' }, ...parts);
/** One box in a form, by its name. */
export const box = (parent, name) => parent.querySelector(`[name=${name}]`);

export const textField = (label, name, value = '', props = {}) =>
  el('label', {}, label, el('input', { name, value, autocomplete: 'off', maxLength: 60, ...props }));

export const selectField = (label, name, options, value, props = {}) => el('label', {}, label, el('select', { name, ...props },
  ...options.map(([id, text]) => el('option', { value: id, selected: String(id) === String(value ?? '') }, text))));
export const choiceField = (label, name, options, value) => el('fieldset', {}, el('legend', {}, label),
  el('div', { className: 'choices' }, ...options.map(([id, text]) => el('label', {}, el('input', { type: 'radio', name, value: id, checked: id === value }), text))));
export const tickField = (label, name, checked, props = {}) => el('label', { className: 'tick' }, el('input', { type: 'checkbox', name, checked, ...props }), label);

export const moneyField = (label, name, value, props) => textField(label, name, value, { inputMode: 'decimal', maxLength: 13, ...props });
export const dayField = (label, name, value, props) => textField(label, name, value ?? '', { type: 'date', max: today(), ...props });
export const reasonField = (label = 'Reason for the change (optional)') => textField(label, 'reason', '', { maxLength: 300 });
/** Boxes that are filled in already or seldom needed: folded on a phone, open on a computer. */
export const moreFields = (...fields) => el('details', { open: matchMedia('(min-width:820px)').matches }, el('summary', {}, 'More details'), el('div', { className: 'fields' }, ...fields.filter(Boolean)));

/** A record in a list: its name, a few small lines, and a figure. */
export const row = (name, lines, figure, onclick) => el('button', { className: 'row', onclick },
  el('span', {}, el('b', {}, name), ' ', ...lines.filter(Boolean).flatMap(line => [line instanceof Node ? line : el('small', {}, line), ' '])), el('span', { className: 'figure' }, figure));
export const warn = text => el('small', { className: 'warn' }, text);

/** Figures side by side, each a small label over a large value. A part is [label, value, small note]; parts without a value are left out. */
export const facts = (...parts) => el('span', { className: 'facts' }, ...parts.filter(p => p && p[1] != null).map(([label, value, note]) =>
  el('span', {}, el('small', {}, label), ' ', el('b', {}, value), ' ', note && (note instanceof Node ? note : el('small', {}, note)), ' ')));
/** A large button for one truck or running trip. */
export const tile = (onclick, ...content) => el('button', { className: 'tile', onclick }, ...content.filter(Boolean).flatMap(part => [part, ' ']));

/** Below this percent the meter turns yellow and the distance left is shown. */
export const LOW = 20;
/** A truck's fuel meter, from E to F. It is a picture only: the amount is always written beside it. */
export function fuelMeter(percent) {
  const level = Math.min(100, Math.max(0, percent)), svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  const draw = (tag, props, text) => { const node = document.createElementNS(svg.namespaceURI, tag); for (const key in props) node.setAttribute(key, props[key]); if (text) node.textContent = text; svg.append(node); };
  const arc = (className, from, to) => draw('path', { d: 'M20 100A80 80 0 0 1 180 100', pathLength: 100, class: className, 'stroke-dasharray': `${to - from} 200`, 'stroke-dashoffset': -from });
  svg.setAttribute('viewBox', '0 0 200 126');
  svg.setAttribute('class', level < LOW ? 'meter low' : 'meter');
  svg.setAttribute('aria-hidden', 'true');
  arc('track', 0, 100); arc('reserve', 0, LOW); if (level) arc('level', 0, level);
  for (const mark of [25, 50, 75]) draw('line', { x1: 32, y1: 100, x2: 42, y2: 100, class: 'mark', transform: `rotate(${mark * 1.8} 100 100)` });
  draw('path', { d: 'M100 95 40 100l60 5z', class: 'needle', transform: `rotate(${level * 1.8} 100 100)` });
  draw('circle', { cx: 100, cy: 100, r: 9, class: 'needle' });
  draw('text', { x: 20, y: 124 }, 'E'); draw('text', { x: 180, y: 124 }, 'F');
  return svg;
}

/** The messages at the top of a page, and `store`, which saves an entry and then reloads the page's lists with `refresh`. The message can be made from the answer. */
export function saver(refresh) {
  const notice = el('p', { className: 'error', role: 'alert' }), done = el('p', { className: 'done', role: 'status' });
  async function store(method, path, values, message) {
    done.textContent = '';
    const result = await api(method, path, values);
    // The entry is saved by now, so a failed reload must not look like a failed save: that would invite a second entry.
    try { await refresh(); notice.textContent = ''; done.textContent = typeof message === 'function' ? message(result) : message; } catch { notice.textContent = 'Saved. Reload the page to see it.'; }
  }
  return { notice, done, store };
}

/** A folded list of every change to the record at `path`. `show` turns a saved field into its label and readable value, given the whole record as it was then. */
export function historyOf(path, record, show) {
  const list = el('div'), box = el('details', {}, el('summary', {}, 'Change history'), list);
  box.addEventListener('toggle', async () => {
    try {
      const changes = await api('GET', path + '/history');
      let after = record; // newest first, so each step back undoes one change
      list.replaceChildren(...changes.map(c => {
        const before = { ...after, ...c.old_values };
        const lines = 'deleted' in c.new_values ? [c.new_values.deleted ? 'Deleted' : 'Restored'] : c.old_values ? Object.keys(c.new_values).map(key => {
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

export const time = (label, name, value) => textField(label, name, value, { type: 'datetime-local', max: localTime(Date.now() + 60_000) });
export const odometerField = (value, label = 'Odometer in km, if known') => textField(label, 'odometer', value == null ? '' : String(value), { inputMode: 'numeric', maxLength: 9 });

export const unit = fuel => fuel === 'Diesel' ? 'litre' : 'kg';
export const units = fuel => fuel === 'Diesel' ? 'litres' : 'kg';
/** Fuel is kept in thousandths. */
export const amountOf = (milli, fuel) => `${(milli / 1000).toLocaleString('en-IN', { maximumFractionDigits: 2 })} ${units(fuel)}`;
export const kilometres = km => `${km.toLocaleString('en-IN')} km`;
export const mileageOf = (value, fuel) => `${value.toLocaleString('en-IN', { maximumFractionDigits: 2 })} km per ${unit(fuel)}`;

export const PAID_BY = { business: 'Business', driver: 'Driver', unknown: 'Not known' };
/** The driver's name, filled in from `usual` until someone chooses another. */
export function driverField(drivers, driverId, usual) {
  const field = selectField('Which driver paid?', 'driverId', [['', 'Choose'], ...drivers.map(d => [d.id, d.name])], driverId);
  let own = driverId != null && driverId !== usual(); // the usual driver changes along with the trip or truck
  field.addEventListener('input', () => { own = true; });
  return { field, update: () => { if (!own) box(field, 'driverId').value = usual() ?? ''; } };
}
/** The "Paid by" choice, with the driver's name asked only when a driver paid. `usual` finds the driver to fill in. */
export function paidByFields(drivers, value, driverId, usual) {
  const by = choiceField('Paid by', 'paidBy', Object.entries(PAID_BY), value), { field: driver, update: fill } = driverField(drivers, driverId, usual);
  const update = () => { driver.hidden = by.querySelector(':checked')?.value !== 'driver'; fill(); };
  by.addEventListener('input', update);
  update();
  return { fields: [by, driver], update };
}
/** Makes the folded groups inside `parent`, each showing its first rows and the rest on request. Groups that were open there stay open when the list is made again. */
export function folder(parent) {
  const open = new Set([...parent.querySelectorAll('details[open]')].map(d => d.dataset.key));
  return (key, name, small, figure, rows, first = 10, none = 'Nothing here yet.') => {
    const node = el('details', { className: 'group', open: open.has(key) }, el('summary', {}, el('span', {}, name, small instanceof Node ? small : small && el('small', {}, small)), el('span', { className: 'figure' }, figure)),
      ...(rows.length ? firstFew(rows, first) : [el('p', { className: 'pad mute' }, none)]));
    node.dataset.key = key;
    return node;
  };
}
/** Shows the first rows, and the rest on request. */
export function firstFew(rows, first = 10) {
  const rest = rows.slice(first), all = el('button', { className: 'row edit', onclick: () => all.replaceWith(...rest) }, `Show all ${rows.length}`);
  return rest.length ? [...rows.slice(0, first), all] : rows;
}
