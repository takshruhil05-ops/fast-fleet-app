import { addDays, firstDayOf, lastDayOf } from './cost-rules.js';
import { api, closeDialog, count, dateTime, dayField, el, firstFew, folder, openDetails, route, row, rupees, saver, shortDay, today, warn } from './page.js';
import { backupTrouble } from './backup.js';
import { reviewRow } from './review.js';
import { MISSING } from './trip-money.js';

const inRupees = paise => rupees(Math.round(paise / 100) * 100);
/** The date choices. The usual one, this month, needs nothing in the address. */
const DATES = {
  month: ['This month', () => [firstDayOf(today()), today()]],
  last: ['Last month', () => { const end = addDays(firstDayOf(today()), -1); return [firstDayOf(end), end]; }],
  week: ['Last 7 days', () => [addDays(today(), -6), today()]]
};
const GROUPS = { 1: 'Possible loss', 2: 'Profit may be wrong', 3: 'Money to collect', 4: 'Tidy up', 5: 'Renewals' };

export async function homePage() {
  const tataBox = el('div'), backupBox = el('div'), datesButton = el('button', { className: 'dates', onclick: chooseDates }), boxes = el('div', { className: 'boxes' }), profitCard = el('section', { className: 'card' }), checkCard = el('section', { className: 'card' });
  const error = el('p', { className: 'error', role: 'alert' }), { notice, done, store } = saver(refresh);

  function chosen() {
    const query = new URLSearchParams(location.search), from = query.get('from'), to = query.get('to');
    if (from && to) return { name: 'Chosen dates', from, to };
    const key = Object.hasOwn(DATES, query.get('dates') ?? '') ? query.get('dates') : 'month', [name, range] = DATES[key], [start, end] = range();
    return { key, name, from: start, to: end };
  }
  /** Shows other dates, and keeps them in the address so that reloading or going back shows the same. */
  async function show(query) {
    history.replaceState(null, '', query ? `/?${query}` : '/');
    closeDialog();
    await refresh();
  }
  function chooseDates() {
    const now = chosen(), wrong = el('p', { className: 'error', role: 'alert' });
    const own = el('form', { className: 'pad fields', noValidate: true, onsubmit: event => {
      event.preventDefault();
      const { from, to } = Object.fromEntries(new FormData(own));
      wrong.textContent = !from || !to ? 'Enter both dates.' : to < from ? 'The To date cannot be before the From date.' : to > today() ? 'The To date is in the future.' : '';
      if (!wrong.textContent) show(new URLSearchParams({ from, to }));
    } }, el('div', { className: 'two' }, dayField('From', 'from', now.from), dayField('To', 'to', now.to)), wrong, el('button', { className: 'go' }, 'Show these dates'));
    openDetails('Choose dates', el('div', { className: 'pad fields' }, ...Object.entries(DATES).map(([key, [name]]) =>
      el('button', { ariaPressed: String(now.key === key), onclick: () => show(key === 'month' ? '' : `dates=${key}`) }, name))), own);
  }

  const range = ({ from, to }) => from === to ? shortDay(from) : `${shortDay(from)} to ${shortDay(to)}`;
  const line = (label, amount, small, total) => el('div', { className: total ? 'line total' : 'line' }, el('span', {}, label, small && el('small', {}, small)), el('span', {}, rupees(amount)));
  /** Income − expenses = profit for one trip. What makes up the expenses is folded. */
  function tripFold(fold, t) {
    const cancelled = t.stage === 'cancelled', state = [t.stage === 'delivered' && 'Not closed', cancelled && 'Cancelled', t.estimated && 'estimated'].filter(Boolean).join(', ');
    const item = (label, amount, small) => amount ? line(label, -amount, small) : null;
    const spent = [
      item('Platform fee', t.fee), item('Fuel', t.fuel_cost), item('Tolls', t.tolls), ...t.expenses.filter(e => e.counts_in === 'trip').map(e => item(e.what, e.amount)),
      item('Driver bhatta', t.bhatta), item('Written off', t.written_off, t.write_off_reason)
    ].filter(Boolean);
    return fold(`trip-${t.id}`, route(t), `${cancelled ? 'Ended' : 'Unloaded'} ${shortDay(t.ended_at)}${state ? `. ${state}` : ''}`, rupees(t.profit), [
      line(cancelled ? 'Compensation' : 'Income', t.earned), fold(`spent-${t.id}`, 'Expenses', null, rupees(t.profit - t.earned), spent), line(cancelled ? 'Result' : 'Trip profit', t.profit, null, true),
      t.changed && el('p', { className: 'pad mute' }, `Changed on ${shortDay(t.changed.on)}. Was ${rupees(t.changed.was)}.`),
      t.stage !== 'closed' && t.missing.length ? el('ul', { className: 'mute' }, ...t.missing.map(name => el('li', {}, MISSING[name]))) : null,
      el('div', { className: 'pad' }, el('a', { className: 'button', href: `/trips?trip=${t.id}` }, 'Open trip'))
    ].filter(Boolean));
  }
  const costLine = (l, trucks) => ({
    idle: () => line('Idle: fuel and tolls', -l.amount, `Fuel ${rupees(l.fuel)}, tolls ${rupees(l.tolls)}`), expense: () => line(l.what, -l.amount, shortDay(l.on)), cost: () => line(l.what, -l.amount),
    salary: () => line('Driver salary', -l.amount, l.what), shared: () => line('Shared costs', -l.amount, `${rupees(l.split)} split by ${count(trucks, 'truck')}`)
  })[l.kind]();
  function details(k, page) {
    const fold = folder(el('div')), { key, name } = chosen();
    openDetails(`${k.name}, ${key ? name.toLowerCase() : range(page)}`,
      fold('trips', 'Trip profit', count(k.trips.length, 'trip'), rupees(k.trip_profit), k.trips.map(t => tripFold(fold, t))),
      fold('costs', 'Expenses', null, rupees(k.profit - k.trip_profit), [...k.lines.map(l => costLine(l, page.trucks.length)),
        k.month && k.month.full !== k.month.so_far && el('p', { className: 'pad mute' }, `Monthly costs so far ${inRupees(k.month.so_far)} of ${inRupees(k.month.full)}.`)].filter(Boolean)),
      line('Truck profit', k.profit, null, true),
      k.salary_missing ? el('p', { className: 'pad' }, warn('Driver salary not set in Settings')) : null);
  }
  /** The steps from the profit to the money added to the bank. */
  async function showCash() {
    let cash;
    const { key, name, from, to } = chosen();
    try { cash = await api('GET', `/api/cash?${new URLSearchParams({ from, to })}`); } catch (e) { error.textContent = e.message; return; }
    openDetails(`Why cash differs, ${key ? name.toLowerCase() : range(cash)}`,
      line(cash.profit < 0 ? 'Loss' : 'Profit', cash.profit), ...cash.steps.map(s => line(s.name, s.amount)),
      line('Cash added to the bank', cash.total, `In ${rupees(cash.money_in)}, out ${rupees(cash.money_out)}`, true),
      cash.held_by_drivers ? line('Cash held by drivers', cash.held_by_drivers) : null);
  }
  const excel = el('a', { className: 'button', download: '' }, 'Download Excel'), reports = el('div', { className: 'two' }, el('button', { onclick: showCash }, 'Why cash differs'), excel);

  function whereIs({ last, idle }) {
    if (last?.stage === 'running') return `On trip: ${route(last)}`;
    if (idle && !idle.ended_at) return `Idle since ${shortDay(idle.started_at)}`;
    return last ? `At ${last.to_place} since ${shortDay(last.ended_at)}` : 'No trips yet';
  }

  async function refresh() {
    const { name, from, to } = chosen();
    let page, tata, backup;
    try { [page, tata, backup] = await Promise.all([api('GET', `/api/home?${new URLSearchParams({ from, to })}`), api('GET', '/api/tata'), api('GET', '/api/backups')]); error.textContent = ''; }
    catch (e) { error.textContent = e.message; datesButton.replaceChildren('Choose dates'); return; }
    tataBox.replaceChildren(...(tata.silent ? [el('section', { className: 'card' }, el('h2', {}, 'No Tata readings'), el('p', { className: 'pad' },
      `${tata.last_answer ? `Since ${dateTime(tata.last_answer)}.` : ''} ${tata.error ?? ''} `, el('a', { href: '/settings' }, 'Open Settings')))] : []));
    const wrong = backupTrouble(backup);
    backupBox.replaceChildren(...(wrong ? [el('section', { className: 'card' }, el('h2', {}, wrong), el('p', { className: 'pad' }, el('a', { href: '/settings#backup' }, 'Open Settings')))] : []));
    excel.href = `/api/report?${new URLSearchParams({ from, to })}`;
    datesButton.replaceChildren(el('b', {}, name), ' ', el('small', {}, range({ from: page.from, to })));

    const waiting = page.review.length, now = to === page.today ? '' : ' today';
    const folds = [folder(profitCard), folder(checkCard)];
    const state = `${page.final ? 'Final' : 'Provisional'}${page.estimated ? ', estimated' : ''}`;
    profitCard.replaceChildren(folds[0]('profit', 'Profit per truck', el('small', {}, state), String(page.trucks.length), page.trucks.map(k =>
      row(k.name, [whereIs(k), k.last && count(k.trips.length, 'trip')], el('span', { className: k.profit < 0 ? 'loss' : '' }, inRupees(k.profit)), () => details(k, page))), 5, 'Add your trucks in Settings first.'));
    checkCard.replaceChildren(folds[1]('review', 'Needs review', null, String(waiting), [
      ...(waiting ? [] : [el('p', { className: 'pad mute' }, 'Nothing to check.')]),
      ...[...Map.groupBy(page.review, i => i.group)].flatMap(([group, items]) => [el('h3', {}, `${GROUPS[group]} (${items.length})`), ...firstFew(items.map(i => reviewRow(i, store)), 5)]),
      ...(page.checked.length ? [folds[1]('checked', 'Already checked', null, String(page.checked.length), page.checked.map(c =>
        el('div', { className: 'line' }, el('span', {}, `${c.title}. ${c.words}`, el('small', {}, `Checked ${shortDay(c.checked_at)}${c.note ? `. ${c.note}` : ''}`)))), 5)] : [])
    ], Infinity));

    const box = (tag, colour, label, figure, props, small) => el(tag, { className: `box ${colour}`, ...props }, el('span', {}, label), ' ', el('b', {}, figure), small && el('small', {}, small));
    const open = card => ({ onclick: () => { card.querySelector('details').open = true; card.scrollIntoView({ block: 'nearest' }); } });
    boxes.replaceChildren(
      box('button', page.profit < 0 ? 'main red' : 'main green', page.profit < 0 ? 'Loss' : 'Profit', inRupees(page.profit), open(profitCard), page.first_month ? 'First month, incomplete' : page.checking && 'Still being checked'),
      box('a', 'blue', 'Trips done', String(page.trips_done), { href: '/trips' }), box('a', 'amber', `Still due${now}`, inRupees(page.due), { href: '/trips#due' }),
      box('button', 'red', `To review${now}`, String(waiting), open(checkCard)));
  }

  await refresh();
  return [error, notice, done, tataBox, backupBox, datesButton, boxes, profitCard, checkCard, reports];
}
