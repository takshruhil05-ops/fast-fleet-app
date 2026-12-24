// Typing a diary page beside its photo.
import { diaryTotals } from './expense-rules.js';
import { box, categoryField, dayField, differs, el, localTime, moneyField, openForm, paiseIn, reasonField, route, rupees, selectField, shortDay, today } from './page.js';
import { photoBox, photoUrl } from './photos.js';

const OTHER = [['fuel', 'Fuel the driver paid for'], ['freight', 'Freight the driver received'], ['owner', 'Money from the owner']];
const FIRST_LINES = 4;

/** The page's photo, large, with buttons to turn and enlarge it. Turning is only for reading: the saved photo stays as it is. */
function viewer() {
  const image = el('img', { alt: 'Diary page' }), view = el('div', { className: 'view' }, image);
  let turn = 0, zoom = 1, shown = '';
  function fit() {
    if (!image.naturalWidth) return;
    const across = turn % 180 !== 0, [w, h] = across ? [image.naturalHeight, image.naturalWidth] : [image.naturalWidth, image.naturalHeight];
    const scale = Math.min(view.clientWidth / w, view.clientHeight / h) * zoom, width = image.naturalWidth * scale, height = image.naturalHeight * scale;
    Object.assign(image.style, { width: `${width}px`, height: `${height}px`, transform: `rotate(${turn}deg)`, margin: across ? `${(width - height) / 2}px ${(height - width) / 2}px` : '0' });
  }
  const tool = (text, label, act) => el('button', { type: 'button', ariaLabel: label, onclick: () => { act(); fit(); } }, text);
  image.addEventListener('load', fit);
  new ResizeObserver(fit).observe(view);
  const node = el('div', { className: 'viewer', hidden: true }, view, el('div', { className: 'tools' },
    tool('Turn', 'Turn the photo', () => { turn = (turn + 90) % 360; }), tool('+', 'Make the photo larger', () => { zoom = Math.min(5, zoom * 1.4); }), tool('−', 'Make the photo smaller', () => { zoom = Math.max(1, zoom / 1.4); })));
  return { node, show(photo) {
    node.hidden = !photo;
    if (photo && photo.hash !== shown) { shown = photo.hash; turn = 0; zoom = 1; image.src = photoUrl(photo); }
  } };
}

export function diaryForm({ page, data, history, store }) {
  const tripOptions = data.trips.map(t => [t.id, `${data.trucks.find(k => k.id === t.truck_id)?.name}: ${route(t)}, ${shortDay(t.started_at)}`]);
  const trip = selectField('Trip', 'tripId', [['', 'Choose'], ...tripOptions], page?.trip_id);
  const driver = selectField('Driver', 'driverId', [['', 'Choose'], ...data.drivers.map(d => [d.id, d.name])], page?.driver_id);
  const writtenOn = dayField('Date', 'writtenOn', page?.written_on ?? today());
  const written = moneyField('Total the driver wrote, if any', 'writtenTotal', page?.written_total == null ? '' : String(page.written_total / 100));
  const list = el('div', { className: 'diary' }), totals = el('div', { className: 'totals', role: 'status' });
  const pageTrip = () => data.trips.find(t => t.id === Number(box(trip, 'tripId').value));

  function lineRow(line, words = '', tripId = '') {
    const saved = line && (line.expense_id ? 'expense' : line.receipt_id ? 'freight' : line.waiting);
    const typed = el('input', { value: line?.words ?? words, placeholder: 'As written', ariaLabel: 'Driver\'s words', maxLength: 300, autocomplete: 'off' });
    // A saved line keeps its type, so it offers only what it can become.
    const what = categoryField('', 'what', saved && saved !== 'expense' ? [] : data.categories, line?.category_id ?? line?.waiting ?? (line?.receipt_id && 'freight'),
      saved === 'expense' ? [] : [['Not an expense', saved ? OTHER.filter(([id]) => id === saved) : OTHER]], { ariaLabel: 'What for' }).querySelector('select');
    what.querySelectorAll('optgroup:empty').forEach(group => group.remove());
    const amount = el('input', { value: line ? String(line.amount / 100) : '', inputMode: 'decimal', placeholder: '₹', ariaLabel: 'Amount', maxLength: 13, autocomplete: 'off', className: 'num' });
    const unclear = el('input', { type: 'checkbox', checked: line?.unclear ?? false });
    const goes = el('select', { ariaLabel: 'Trip of this line' }, el('option', { value: '' }, 'Same trip'), 
      line?.trip_id === null ? el('option', { value: 'none' }, 'No trip') : '', ...tripOptions.map(([id, text]) => el('option', { value: id }, text)));
    goes.value = line && line.trip_id !== page.trip_id ? line.trip_id ?? 'none' : tripId;
    const number = el('span', { className: 'mute' });
    const split = el('button', { type: 'button', title: 'One line that covers two costs: adds a second line with the same words', onclick: () => {
      const next = lineRow(undefined, typed.value, goes.value);
      node.after(next);
      changed();
      next.amount.focus();
    } }, 'Split');
    const remove = line ? null : el('button', { type: 'button', ariaLabel: 'Remove line', onclick: () => { node.remove(); if (!list.children.length) list.append(lineRow()); changed(); } }, '×');
    const node = el('div', { className: 'diary-line', role: 'group' }, number, typed, what, amount, el('label', { className: 'tick' }, unclear, 'Unclear'), goes, el('span', { className: 'line-acts' }, split, remove));
    for (const [part, area] of [[number, 'no'], [typed, 'words'], [what, 'what'], [amount, 'amount'], [unclear.parentNode, 'unclear'], [goes, 'trip']]) part.style.gridArea = area;
    return Object.assign(node, {
      number, amount, first: typed,
      read: () => ({ ...(line && { id: line.id }), words: typed.value, what: what.value, amount: amount.value, unclear: unclear.checked, tripId: goes.value || box(trip, 'tripId').value }),
      facts: () => ({ goesTo: line?.expense_id && Number(what.value) === line.category_id ? line.goesTo : data.categories.find(c => c.id === Number(what.value))?.kind ?? what.value, amount: paiseIn(amount), unclear: unclear.checked, started: Boolean(typed.value.trim() || what.value || amount.value.trim()), ready: Boolean(what.value && (paiseIn(amount) || line)) })
    });
  }
  const rows = () => [...list.children];
  function update() {
    rows().forEach((r, i) => { r.number.textContent = String(i + 1); r.ariaLabel = `Line ${i + 1}`; });
    const facts = rows().map(r => r.facts()).filter(f => f.started), theirs = box(written, 'writtenTotal').value.trim();
    const t = diaryTotals(facts, theirs ? paiseIn(box(written, 'writtenTotal')) : null);
    const waiting = facts.filter(f => !f.ready).length, unclear = facts.filter(f => f.unclear && f.amount).length;
    const figure = (label, amount) => el('div', {}, el('small', { className: 'mute' }, label), el('b', {}, rupees(amount)));
    totals.replaceChildren(...[
      el('div', { className: 'figures' }, figure('Trip expenses', t.trip), figure('Truck expenses', t.truck), figure('All expenses', t.total), t.fuel ? figure('Fuel', t.fuel) : null, t.received ? figure('Driver received', t.received) : null),
      waiting ? el('p', { className: 'warn' }, `${waiting} line${waiting === 1 ? ' needs' : 's need'} a category or an amount.`) : null,
      t.difference ? el('p', { className: 'warn' }, `The driver wrote ${rupees(paiseIn(box(written, 'writtenTotal')))}: ${differs(t.difference)}. Both are kept, and ${rupees(t.total)} is used.`) : null,
      unclear ? el('p', { className: 'warn' }, `${unclear} unclear line${unclear === 1 ? '' : 's'} will stay marked to check.`) : null,
      facts.some(f => f.goesTo === 'fuel' || f.goesTo === 'owner') ? el('p', { className: 'mute' }, 'Fuel and money from the owner are kept on this page, but not counted anywhere yet.') : null
    ].filter(Boolean));
  }
  // Tells the form too, so that a question about the old lines is withdrawn.
  function changed() { update(); list.dispatchEvent(new Event('input', { bubbles: true })); }
  function addLine() { const line = lineRow(); list.append(line); update(); return line; }
  list.addEventListener('keydown', event => {
    if (event.key !== 'Enter' || event.target.tagName !== 'INPUT' || event.isComposing) return;
    event.preventDefault(); // Enter goes to the next line instead of saving a half-typed page
    (event.target.closest('.diary-line').nextElementSibling ?? addLine()).first.focus();
  });

  let ownDriver = Boolean(page), ownDay = Boolean(page);
  trip.addEventListener('input', () => {
    const now = pageTrip();
    if (!ownDriver) box(driver, 'driverId').value = now?.driver_id ?? '';
    if (!ownDay) box(writtenOn, 'writtenOn').value = now?.ended_at ? localTime(now.ended_at).slice(0, 10) : today();
  });
  driver.addEventListener('input', () => { ownDriver = true; });
  writtenOn.addEventListener('input', () => { ownDay = true; });
  written.addEventListener('input', update);
  list.addEventListener('input', update);

  const photo = viewer(), picker = photoBox({ label: 'Diary photo', photos: page?.photos, changed: photos => photo.show(photos.at(-1)) });
  picker.node.prepend(photo.node);
  list.append(...(page?.lines ?? []).map(line => lineRow(line)));
  while (list.children.length < (page?.lines.length ? 1 : FIRST_LINES)) addLine();
  update();
  openForm({
    title: page ? 'Diary page' : 'New diary page', guard: true, photosFirst: true, photos: [picker],
    fields: [
      el('div', { className: 'pair' }, trip, driver, writtenOn, written),
      list, el('button', { type: 'button', onclick: () => addLine().first.focus() }, 'Add line'), totals,
      page && el('p', { className: 'mute' }, 'To take a saved line out, change its amount to 0.'), page && reasonField()
    ].filter(Boolean),
    extra: history,
    save: ({ what: _, ...values }) => store(page ? 'PUT' : 'POST', `/api/diary${page ? `/${page.id}` : ''}`, { ...values, version: page?.version, lines: rows().map(r => r.read()) }, page ? 'Diary page changed.' : 'Diary page saved.')
  });
}
