// Small helpers shared by every screen.

/** Makes an element. Text is always added as text, so nothing a person typed can run as code. */
export function el(tag, props = {}, ...children) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children.filter(c => c != null && c !== false));
  return node;
}

const SVG = 'http://www.w3.org/2000/svg';
const ICONS = {
  home: 'M3 11 12 4l9 7v9h-6v-6H9v6H3z', truck: 'M2 6h12v10H2zM14 10h4l4 3v3h-8zM5 18a2 2 0 1 0 4 0 2 2 0 0 0-4 0M15 18a2 2 0 1 0 4 0 2 2 0 0 0-4 0', bill: 'M5 3h14v18l-3-2-2 2-2-2-2 2-2-2-3 2zM9 8h6M9 12h6',
  settings: 'M4 7h9M17 7h3M4 17h3M11 17h9M13 7a2 2 0 1 0 4 0 2 2 0 0 0-4 0M7 17a2 2 0 1 0 4 0 2 2 0 0 0-4 0', plus: 'M12 5v14M5 12h14', done: 'M4 13l5 5L20 7', bank: 'M3 9l9-5 9 5zM5 9v8M10 9v8M14 9v8M19 9v8M3 20h18',
  driver: 'M8 8a4 4 0 1 0 8 0 4 4 0 0 0-8 0M4 21c0-4 3.5-6 8-6s8 2 8 6', fuel: 'M4 21V4h9v17zM3 21h11M6.5 7h4v4h-4zM13 12h3v5a1.5 1.5 0 0 0 3 0V9l-3-3', toll: 'M7 4h11M7 9h11M7 4h3a4.5 4.5 0 0 1 0 9H7l8 7',
  shield: 'M12 3l8 3v6c0 5-3.5 8-8 9.5C7.5 20 4 17 4 12V6zM9 12l2 2 4-4', off: 'M3 3l18 18M5 12a10 10 0 0 1 4-2.5M19 12a10 10 0 0 0-6-3M8.5 15.5a5 5 0 0 1 5-1M12 19h.01',
  right: 'M5 12h14M13 6l6 6-6 6', up: 'M12 19V5M6 11l6-6 6 6', fall: 'M12 5v14M6 13l6 6 6-6', down: 'M6 9l6 6 6-6'
};
/** A small line drawing. It is a picture only: the words are always beside it. */
export function icon(name, more = '') {
  const svg = document.createElementNS(SVG, 'svg'), path = document.createElementNS(SVG, 'path');
  svg.setAttribute('class', `i ${more}`); svg.setAttribute('viewBox', '0 0 24 24'); svg.setAttribute('aria-hidden', 'true');
  path.setAttribute('d', ICONS[name]);
  svg.append(path);
  return svg;
}
/** The truck, drawn once. */
export const truckPicture = () => el('img', { src: '/truck.svg', alt: '' });
/** Gives an element figures that the styles draw with, such as how full a bar is. */
export function drawn(node, values) { for (const key in values) node.style.setProperty(`--${key}`, values[key]); return node; }

/** Sends a request, whose body is an entry or a file, and returns the answer. Throws an Error whose message can be shown to the person; a question to answer first comes as `asks`, with its `key` and two `answers`; `leaveKey` is the key for the first answer when that one saves too. */
export async function api(method, path, body) {
  let res;
  try { res = await fetch(path, { method, headers: { 'x-fast-fleet': '1' }, body: body instanceof Blob ? body : body && JSON.stringify(body) }); }
  catch { throw new Error(method === 'GET' ? 'Fast Fleet could not be reached. Start it, then reload.' : 'Fast Fleet could not be reached. Nothing was saved.'); }
  if (res.status === 401) { location.replace('/login'); return new Promise(() => {}); }
  const data = await res.json();
  if (!res.ok) throw Object.assign(new Error(data.error ?? data.question), { asks: res.status === 409 && data });
  return data;
}

export const dateTime = value => new Date(value).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit' });

export const rupees = paise => `${paise < 0 ? '−' : ''}₹${(Math.abs(paise) / 100).toLocaleString('en-IN', { minimumFractionDigits: paise % 100 ? 2 : 0 })}`;
/** For cards and lists: whole rupees. */
export const whole = paise => rupees(Math.round(paise / 100) * 100);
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
/** A day without its year, unless it is another year. */
export const dayName = day => { const said = shortDay(day); return said.endsWith(today().slice(0, 4)) ? said.slice(0, -5) : said; };
/** "1 to 26 Dec". The month is said twice only when it changes. */
export function span(from, to) {
  const [a, b] = [dayName(from), dayName(to)], month = text => text.slice(text.indexOf(' '));
  return a === b ? a : `${month(a) === month(b) ? a.slice(0, a.indexOf(' ')) : a} to ${b}`;
}
export const monthOf = day => new Date(`${day.slice(0, 7)}-01`).toLocaleDateString('en-IN', { timeZone: 'UTC', month: 'long' });
export const count = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
export const route = trip => `${trip.from_place} to ${trip.to_place}`;

const dialog = document.querySelector('dialog');
function show(content) {
  dialog.replaceChildren(content);
  if (!dialog.open) dialog.showModal();
  dialog.scrollTop = 0;
}
/** Where the window being opened came from: `go` opens that again, and `after` says to do so once an entry is saved too. */
let cameFrom = null;
/** Opens a window from another one. Its Back button returns there. */
export function from(go, run, after = false) {
  cameFrom = { go, after };
  try { return run(); } finally { cameFrom = null; }
}
const formTop = (title, leave = 'Close') => el('div', { className: 'form-top' }, el('h2', { id: 'form-title' }, title),
  el('span', {}, cameFrom && el('button', { type: 'button', className: 'pill', onclick: cameFrom.go }, 'Back'), el('button', { type: 'button', className: 'pill', onclick: () => dialog.close() }, leave)));

export const closeDialog = () => dialog.close();
/** Opens a window to look at something. */
export const openDetails = (title, ...content) => show(el('div', {}, formTop(title), ...content.filter(Boolean)));
/** A wider window, for cards side by side. */
export const openWide = (title, ...content) => show(el('div', { className: 'wide' }, formTop(title), ...content.filter(Boolean)));

/** Opens a form in a window over the page. `save` gets the typed values; its error, if any, is shown in the form.
 * If something looks wrong but may be right, the form asks, and the second answer saves again with that question's key. A question about closed trips lists them and also needs a reason. */
export function openForm({ title, fields, extra, save, action = 'Save', actionClass = 'go', leave }) {
  const origin = cameFrom;
  const error = el('p', { className: 'error', role: 'alert' }), button = el('button', { className: `pill ${actionClass}` }, action), ask = el('div', { className: 'ask' });
  let agreed = {}; // the questions already answered for this entry
  const form = el('form', { noValidate: true },
    formTop(title, leave),
    el('div', { className: 'fields' }, ...fields.filter(Boolean)), extra,
    el('div', { className: 'form-end' }, error, ask, button));
  async function submit() {
    error.textContent = '';
    ask.replaceChildren();
    button.disabled = true;
    try { await save({ ...Object.fromEntries(new FormData(form)), ...agreed }); if (origin?.after) origin.go(); else dialog.close(); }
    catch (e) {
      error.textContent = e.message;
      const answer = key => () => {
        if (why && !box(why, 'why').value.trim()) { error.textContent = 'Enter the reason.'; box(why, 'why').focus(); return; }
        if (why) agreed.closedReason = box(why, 'why').value;
        agreed[key] = true;
        submit();
      };
      const why = e.asks?.trips && textField('Reason', 'why', e.asks.reason ?? '', { maxLength: 300 });
      if (why) ask.append(rows(e.asks.trips.map(t => line(t.route, t.truck, t.now === null ? `${rupees(t.was)}, deleted` : t.now === t.was ? `${rupees(t.was)}, no change` : `${rupees(t.was)} → ${rupees(t.now)}`))), why);
      if (e.asks) ask.append(el('button', { type: 'button', className: 'pill', onclick: e.asks.leaveKey ? answer(e.asks.leaveKey) : e.asks.key === 'notSame' ? () => dialog.close() : withdraw }, e.asks.answers[0]),
        el('button', { type: 'button', className: 'pill', onclick: answer(e.asks.key) }, e.asks.answers[1]));
    }
    button.hidden = ask.hasChildNodes();
    button.disabled = false;
    if (error.textContent) (ask.lastElementChild ?? button).scrollIntoView({ block: 'nearest' }); // on a phone the answers are often below the screen
  }
  form.addEventListener('submit', event => { event.preventDefault(); if (!ask.hasChildNodes()) submit(); });
  // Changing the entry withdraws the question, and any answer given for the old figures.
  function withdraw() { agreed = {}; if (ask.hasChildNodes()) { ask.replaceChildren(); error.textContent = ''; button.hidden = false; } }
  form.addEventListener('input', event => { if (!ask.contains(event.target)) withdraw(); });
  show(form);
  const first = [...form.querySelectorAll('.fields input, .fields select')].find(i => !i.closest('[hidden]') && (i.type === 'radio' ? !box(form, i.name).value : i.type !== 'checkbox' && !i.value));
  (first ?? button).focus();
}
/** Deletes a saved record after one more question. Settings can restore it. `note` says what goes with it. */
export const deleteButton = (name, path, store, note) => el('button', { type: 'button', className: 'pill danger', onclick: () => openForm({
  title: `Delete ${name}?`, action: 'Delete', actionClass: 'danger', leave: 'Keep it',
  fields: [el('p', {}, `${note ? `${note} ` : ''}You can restore it in Settings.`)],
  save: values => store('DELETE', path, values, `Deleted: ${name}.`)
}) }, 'Delete');
/** What stands under the boxes of a saved record: its history, and the button to delete it. */
export const underForm = (...parts) => el('div', { className: 'under' }, ...parts);
/** One box in a form, by its name. Choices act as one box, whose value is what is chosen. */
export function box(parent, name) {
  const [first, ...rest] = parent.querySelectorAll(`[name=${name}]`), all = [first, ...rest];
  return first?.type !== 'radio' ? first : {
    get value() { return all.find(i => i.checked)?.value ?? ''; },
    set value(value) { for (const i of all) i.checked = i.value === String(value); },
    focus() { first.focus(); }
  };
}

export const textField = (label, name, value = '', props = {}) =>
  el('label', { className: props.maxLength >= 100 ? 'w' : '' }, label, el('input', { name, value, autocomplete: 'off', maxLength: 60, ...props }));

export const selectField = (label, name, options, value, props = {}) => el('label', { className: options.some(([, text]) => text.length > 24) ? 'w' : '' }, label, el('select', { name, ...props },
  ...options.map(([id, text]) => el('option', { value: id, selected: String(id) === String(value ?? '') }, text))));
export const choiceField = (label, name, options, value) => el('fieldset', {}, el('legend', {}, label),
  el('div', { className: 'choices' }, ...options.map(([id, text]) => el('label', {}, el('input', { type: 'radio', name, value: id, checked: String(id) === String(value ?? '') }), text))));
/** One truck, chosen by tapping its name. */
export const truckField = (trucks, value, label = 'Truck') => choiceField(label, 'truckId', trucks.map(t => [t.id, t.name]), value);
export const tickField = (label, name, checked, props = {}) => el('label', { className: 'tick' }, el('input', { type: 'checkbox', name, checked, ...props }), label);

export const moneyField = (label, name, value, props) => textField(label, name, value, { inputMode: 'decimal', maxLength: 13, ...props });
export const dayField = (label, name, value, props) => textField(label, name, value ?? '', { type: 'date', max: today(), ...props });
export const reasonField = (label = 'Reason for the change (optional)') => textField(label, 'reason', '', { maxLength: 300 });
/** Boxes that are filled in already or seldom needed: folded on a phone, open on a computer. */
export const moreFields = (...fields) => el('details', { open: matchMedia('(min-width:1001px)').matches }, el('summary', {}, 'More details'), el('div', { className: 'fields' }, ...fields.filter(Boolean)));

/** Something in a list: its name with small lines under it, and a figure. With `onclick` it opens. A line can be a note of its own, such as a warning. */
export const line = (name, small, figure, onclick) => el(onclick ? 'button' : 'div', { className: 'ln', ...(onclick && { type: 'button', onclick }) },
  el('span', {}, name, ...[small].flat().filter(Boolean).map(part => part instanceof Node ? part : el('small', {}, part))), figure != null && el('span', {}, figure));
/** The same, for a list that leads somewhere. */
export const linkLine = (name, small, figure, onclick) => line(name, small, el('span', { className: 'to' }, figure ?? '', icon('down', 'v')), onclick);
/** A list, showing its first rows and the rest on request. */
export const rows = (list, none = 'Nothing here yet.', first = Infinity) => list.length ? el('div', { className: 'rows' }, ...firstFew(list, first)) : el('p', { className: 'quiet' }, none);
export const warn = text => el('small', { className: 'warn' }, text);
export const pill = (text, onclick, more = '') => el('button', { type: 'button', className: `pill ${more}`, onclick }, text);

/** Cards with a name and a large figure. Each is [name, figure, small note, class, onclick]; a number is an amount in paise. */
export const cards = (list, className = '') => el('div', { className: `amounts ${className}` }, ...list.filter(Boolean).map(([name, figure, small, look, onclick]) =>
  el(onclick ? 'button' : 'div', { className: `am ${look ?? ''}`, ...(onclick && { type: 'button', onclick }) }, el('span', {}, name), ' ',
    el('b', { className: look === 'warn' ? 'warn' : typeof figure === 'string' && figure.length > 12 ? 'words' : '' }, typeof figure === 'number' ? whole(figure) : figure), ' ', small && (small instanceof Node ? small : el('small', {}, small)))));
/** The card for a profit or a loss. */
export const resultCard = (profit, names = ['Profit', 'Loss'], small) => [names[profit < 0 ? 1 : 0], Math.abs(profit), small, profit < 0 ? 'loss' : 'gold'];

let openMenu = null;
const closeMenu = () => { openMenu?.(); openMenu = null; };
document.addEventListener('click', event => { if (!event.target.closest('.menu')) closeMenu(); });
document.addEventListener('keydown', event => { if (event.key === 'Escape') closeMenu(); });
/** A button that opens a short list. Each item is [text, onclick or address, class]. */
export function menu(label, items, { className = '', button = 'pill', name } = {}) {
  const list = el('div', { hidden: true }), press = el('button', { type: 'button', className: button, ariaExpanded: 'false', ...(name && { ariaLabel: name }) }, label, icon('down', 'v'));
  list.append(...items.filter(Boolean).map(([text, go, more]) => {
    const item = typeof go === 'string' ? el('a', { href: go, download: '' }, text) : el('button', { type: 'button', className: more === 'warn' ? 'warn' : '', onclick: go }, text);
    if (more === 'now') item.setAttribute('aria-current', 'true');
    item.addEventListener('click', closeMenu);
    return item;
  }));
  press.addEventListener('click', () => {
    const open = list.hidden;
    closeMenu();
    if (!open) return;
    list.hidden = false;
    press.ariaExpanded = 'true';
    openMenu = () => { list.hidden = true; press.ariaExpanded = 'false'; };
  });
  return el('div', { className: `menu ${className}` }, press, list);
}
/** One choice out of a few, side by side. Each is [value, text, count or warning]. */
export const pickOne = (choices, chosen, onpick, label) => el('div', { className: 'sw', role: 'group', ariaLabel: label }, ...choices.map(([value, text, more]) =>
  el('button', { type: 'button', ariaPressed: String(value === chosen), onclick: () => onpick(value) }, text, more != null && more !== false && (more instanceof Node ? more : el('span', {}, String(more))))));
/** How many things are waiting behind a choice. */
export const badge = waiting => waiting ? el('span', { className: 'badge', role: 'img', ariaLabel: `${waiting} to check` }, String(waiting)) : null;

/** Below this percent a truck's fuel is low, and the distance left is shown. */
export const LOW = 20;

const said = document.getElementById('say');
let hush;
/** Says in a few words that something was saved. */
export function say(message) {
  clearTimeout(hush);
  said.textContent = message;
  hush = setTimeout(() => { said.textContent = ''; }, 6000);
}
/** The page now open. The Add window saves through its `store`, and starts from `here`: the truck and trip on the screen, and what a new expense there is for. */
export const page = { store: null, here: {} };
/** The message at the top of a page, `store`, which saves an entry and then reloads the page with `refresh`, and `reload`, which only reloads it. The message of `store` can be made from the answer. */
export function saver(refresh) {
  const notice = el('p', { className: 'error', role: 'alert' });
  async function store(method, path, values, message) {
    const result = await api(method, path, values);
    // The entry is saved by now, so a failed reload must not look like a failed save: that would invite a second entry.
    try { await refresh(); notice.textContent = ''; say(typeof message === 'function' ? message(result) : message); } catch { notice.textContent = 'Saved. Reload the page to see it.'; }
  }
  async function reload() { try { await refresh(); notice.textContent = ''; } catch (e) { notice.textContent = e.message; } }
  page.store = store;
  return { notice, store, reload };
}

/** Every change to the record at `path`, newest first. `show` turns a saved field into its label and readable value, given the whole record as it was then. */
export function changesOf(path, record, show) {
  const list = el('ul', { className: 'hist' });
  api('GET', path + '/history').then(changes => {
    let after = record; // newest first, so each step back undoes one change
    list.replaceChildren(...changes.map(c => {
      const before = { ...after, ...c.old_values };
      const lines = 'deleted' in c.new_values ? [c.new_values.deleted ? 'Deleted' : 'Restored'] : c.old_values ? Object.keys(c.new_values).map(key => {
        const [label, old] = show(key, before[key], before), [, now] = show(key, c.new_values[key], after);
        return `${label}: ${old} → ${now}`;
      }) : ['Added'];
      after = before;
      return el('li', {}, el('small', {}, `${dateTime(c.at)}, ${c.person}`), ...lines.map(text => el('div', {}, text)), c.reason && el('div', { className: 'quiet' }, `Reason: ${c.reason}`));
    }));
  }, e => { list.replaceChildren(el('li', { className: 'warn' }, e.message)); });
  return list;
}
/** The same list, folded, for under a form. */
export function historyOf(path, record, show) {
  const fold = el('details', {}, el('summary', {}, 'Change history'));
  fold.addEventListener('toggle', () => fold.append(changesOf(path, record, show)), { once: true });
  return fold;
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
  const update = () => { driver.hidden = box(by, 'paidBy').value !== 'driver'; fill(); };
  by.addEventListener('input', update);
  update();
  return { fields: [by, driver], update };
}
/** Shows the first rows, and the rest on request. */
function firstFew(rows, first = 10) {
  const rest = rows.slice(first), all = el('button', { type: 'button', className: 'ln more-rows', onclick: () => all.replaceWith(...rest) }, `Show all ${rows.length}`);
  return rest.length ? [...rows.slice(0, first), all] : rows;
}
