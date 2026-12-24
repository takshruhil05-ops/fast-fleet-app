// Small helpers shared by every screen.

/** Makes an element. Text is always added as text, so nothing a person typed can run as code. */
export function el(tag, props = {}, ...children) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children.filter(c => c != null && c !== false));
  return node;
}

/** Sends a request and returns the answer. Throws an Error whose message can be shown to the person; a question to answer first comes as `asks`, with its `key` and two `answers`. */
export async function api(method, path, body, headers = {}) {
  let res;
  try { res = await fetch(path, { method, headers: { 'x-fast-fleet': '1', ...headers }, body: body instanceof Blob ? body : body && JSON.stringify(body) }); }
  catch { throw new Error(method === 'GET' ? 'Fast Fleet could not be reached. Check that it is running, then reload this page.' : 'Fast Fleet could not be reached. Nothing was saved.'); }
  if (res.status === 401) { location.replace('/login'); return new Promise(() => {}); }
  const data = await res.json();
  if (!res.ok) throw Object.assign(new Error(data.error ?? data.question), { asks: res.status === 409 && data });
  return data;
}

export const dateTime = value => new Date(value).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit' });

export const rupees = paise => `${paise < 0 ? '−' : ''}₹${(Math.abs(paise) / 100).toLocaleString('en-IN', { minimumFractionDigits: paise % 100 ? 2 : 0 })}`;
/** An amount as it is typed in a box, blank for nothing. */
export const typed = paise => paise ? String(paise / 100) : '';
/** What is in a money box, in paise. The server checks it properly. */
export const paiseIn = input => Math.round(Number(input.value.replace(/[₹,\s]/g, '')) * 100) || 0;

// Times are typed and shown in Indian time, whatever this device is set to.
export const localTime = value => new Date(new Date(value).getTime() + 5.5 * 3_600_000).toISOString().slice(0, 16);
export const today = () => localTime(Date.now()).slice(0, 10);
export const shortDay = day => day && new Date(day.length > 10 ? day : `${day}T00:00+05:30`).toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', year: 'numeric' });
export const count = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
export const route = trip => `${trip.from_place} to ${trip.to_place}`;

const dialog = document.querySelector('dialog');
let mayClose = () => true;
const close = () => { if (mayClose()) dialog.close(); };
dialog.addEventListener('cancel', event => { if (!mayClose()) event.preventDefault(); });
function show(content, { wide = false, guard = () => true } = {}) {
  mayClose = guard;
  dialog.classList.toggle('beside', wide);
  dialog.replaceChildren(content);
  if (!dialog.open) dialog.showModal();
  dialog.scrollTop = 0;
}
const formTop = title => el('div', { className: 'form-top' }, el('h2', { id: 'form-title' }, title), el('button', { type: 'button', onclick: close }, 'Close'));

/** Opens a window to look at one record. */
export const openDetails = (title, ...content) => show(el('div', {}, formTop(title), ...content));

/** Opens a form in a window over the page. `save` gets the typed values; its error, if any, is shown in the form.
 * If something looks wrong but may be right, the form asks, and the second answer saves again with that question's key.
 * `photos` are photo boxes (see photos.js): beside the other boxes on a computer, and after `fields` on a phone, or above them with `photosFirst`.
 * With `guard`, closing the form asks first once something was typed. */
export function openForm({ title, fields, photos = [], photosFirst = false, more, extra, guard = false, save }) {
  const error = el('p', { className: 'error', role: 'alert' }), button = el('button', { className: 'go' }, 'Save'), ask = el('div', { className: 'ask' });
  let agreed = {}; // the questions already answered for this entry
  let touched = false;
  const photosBeside = photos.length > 0 && onComputer(), boxes = photos.map(p => p.node);
  const form = el('form', { noValidate: true },
    formTop(title),
    photosBeside
      ? el('div', { className: 'pad columns' }, el('div', { className: 'fields' }, ...boxes), el('div', { className: 'fields' }, ...fields, more, extra))
      : el('div', { className: 'pad fields' }, ...(photosFirst ? [...boxes, ...fields] : [...fields, ...boxes]), more, extra),
    el('div', { className: 'form-end' }, error, ask, button));
  async function submit() {
    error.textContent = '';
    ask.replaceChildren();
    button.disabled = true;
    try { await save({ ...Object.fromEntries(new FormData(form)), ...await photoValues(photos), ...agreed }); dialog.close(); }
    catch (e) {
      error.textContent = e.message;
      if (e.asks) ask.append(el('button', { type: 'button', onclick: e.asks.otherKey ? () => { agreed[e.asks.otherKey] = true; submit(); } : e.asks.key === 'notSame' ? () => dialog.close() : withdraw }, e.asks.answers[0]),
        el('button', { type: 'button', onclick: () => { agreed[e.asks.key] = true; submit(); } }, e.asks.answers[1]));
    }
    button.hidden = ask.hasChildNodes();
    button.disabled = false;
  }
  form.addEventListener('submit', event => { event.preventDefault(); if (!ask.hasChildNodes()) submit(); });
  // Changing the entry withdraws the question, and any answer given for the old figures.
  function withdraw() { agreed = {}; if (ask.hasChildNodes()) { ask.replaceChildren(); error.textContent = ''; button.hidden = false; } }
  form.addEventListener('input', () => { touched = true; withdraw(); });
  show(form, { wide: photosBeside, guard: () => !guard || !touched || confirm('Close without saving? What you typed will be lost.') });
}
async function photoValues(boxes) {
  if (!boxes.length) return {};
  const all = await Promise.all(boxes.map(b => b.values()));
  return { photos: all.flatMap(v => v.photos), gone: all.flatMap(v => v.gone) };
}
const onComputer = () => matchMedia('(min-width:820px)').matches;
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
export const reasonField = () => textField('Reason for the change (optional)', 'reason', '', { maxLength: 300 });
/** Boxes that are filled in already or seldom needed: folded on a phone, open on a computer. */
export const moreFields = (...fields) => el('details', { open: onComputer() }, el('summary', {}, 'More details'), el('div', { className: 'fields' }, ...fields.filter(Boolean)));

/** A record in a list: its name, a few small lines, and a figure. */
export const row = (name, lines, figure, onclick) => el('button', { className: 'row', onclick },
  el('span', {}, el('b', {}, name), ' ', ...lines.filter(Boolean).flatMap(line => [line instanceof Node ? line : el('small', {}, line), ' '])), el('span', { className: 'figure' }, figure));
export const warn = text => el('small', { className: 'warn' }, text);

/** The messages at the top of a page, and `store`, which saves an entry and then reloads the page's lists with `refresh`. */
export function saver(refresh) {
  const notice = el('p', { className: 'error', role: 'alert' }), done = el('p', { className: 'done', role: 'status' });
  async function store(method, path, values, message) {
    done.textContent = '';
    await api(method, path, values);
    // The entry is saved by now, so a failed reload must not look like a failed save: that would invite a second entry.
    try { await refresh(); notice.textContent = ''; done.textContent = message; } catch { notice.textContent = 'Saved, but the list could not be reloaded. Reload this page to see it.'; }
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

export const categoryName = c => c ? c.name + (c.hindi ? ` (${c.hindi})` : '') : 'Unknown category';
/** A list of categories in their groups. `more` adds other groups. */
export function categoryField(label, name, categories, value, more = [], props = {}) {
  const of = kind => categories.filter(c => c.kind === kind).map(c => [c.id, categoryName(c)]);
  return el('label', {}, label, el('select', { name, ...props }, el('option', { value: '' }, 'Choose'),
    ...[['Trip cost', of('trip')], ['Truck cost', of('truck')], ...more].map(([title, options]) => el('optgroup', { label: title },
      ...options.map(([id, text]) => el('option', { value: id, selected: String(id) === String(value ?? '') }, text))))));
}
/** How a diary page's written total differs from its lines. */
export const differs = difference => `${rupees(Math.abs(difference))} ${difference > 0 ? 'more' : 'less'} than the lines`;
