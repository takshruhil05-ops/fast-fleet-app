import { backupTrouble } from './backup.js';
import { api, cards, count, dateTime, drawn, el, icon, menu, openWide, resultCard, rupees, saver, span, today, whole } from './page.js';
import { chosenDates, datesFromLink, datesMenu, saidDates } from './period.js';
import { reviewList } from './review.js';

/** The kinds of expense, as /api/home names them. Fuel and tolls come first, and the others by size, with Other last. */
const KINDS = { fuel: 'Fuel', tolls: 'Tolls', trip: 'Trip costs', loans: 'Loans', salaries: 'Salaries', repairs: 'Repairs', other: 'Other' };
const FULL = 146; // the height of the longest bar
const short = paise => { const n = paise / 100; return n >= 1e5 ? `${+(n / 1e5).toFixed(2)}L` : n >= 1e3 ? `${+(n / 1e3).toFixed(1)}k` : String(+n.toFixed(1)); };

export async function homePage() {
  const top = el('div', { className: 'top' }), content = el('div'), { notice, store, reload } = saver(refresh);
  datesFromLink(new URLSearchParams(location.search));
  if (location.search) history.replaceState(null, '', '/');

  function stateOf(page) {
    const state = page.first_month ? 'First month, incomplete' : page.checking ? 'Still being checked' : page.final ? 'Final' : 'Provisional';
    return `${state}${page.estimated && !page.first_month && !page.checking ? ', estimated' : ''}, ${count(page.trips_done, 'trip')} done`;
  }
  /** A percent only means something between two profits. */
  function change({ profit, before }) {
    if (!before || profit < 0 || before.profit <= 0) return null;
    const percent = (profit / before.profit - 1) * 100, up = percent >= 0;
    return el('span', { className: 'since' }, el('span', { className: up ? 'rise' : 'rise fall' }, `${up ? '+' : '−'}${Math.abs(percent).toFixed(1)}%`, icon(up ? 'up' : 'fall')), `vs ${span(before.from, before.to)}`);
  }
  const spentOf = split => Object.keys(KINDS).map(key => [KINDS[key], split[key], key]);
  const profitDetails = page => openWide(page.profit < 0 ? 'Loss' : 'Profit', ...[page, page.before].filter(Boolean).map((x, i) => el('section', {},
    el('h3', {}, span(x.from, x.to)), cards([i ? [x.profit < 0 ? 'Loss' : 'Profit', Math.abs(x.profit), null, x.profit < 0 ? 'loss' : 'was'] : resultCard(x.profit), ['Freight', x.split.freight]], 'lead'), cards(spentOf(x.split).map(([name, amount]) => [name, amount])))));
  const profitBox = page => el('section', { className: 'gain' },
    el('header', {}, el('h2', {}, page.profit < 0 ? 'Loss' : 'Profit'), el('p', {}, stateOf(page))),
    el('div', { className: 'sumup' }, el('b', { className: Math.abs(page.profit) >= 1e8 ? 'huge long' : 'huge' }, page.profit < 0 ? '−' : '', el('span', {}, '₹'), whole(Math.abs(page.profit)).slice(1)), change(page)),
    el('button', { type: 'button', className: 'see', onclick: () => profitDetails(page) }, 'See details', icon('right')));

  function chart({ split, before }) {
    const [fuel, tolls, ...rest] = spentOf(split), other = rest.pop(), bars = [fuel, tolls, ...rest.sort((a, b) => b[1] - a[1]), other];
    const most = Math.max(...bars.map(b => b[1]), 100), height = b => Math.max(6, b[1] / most * FULL), power = 10 ** Math.floor(Math.log10(most)), step = [0.2, 0.5, 1, 2, 5].map(x => x * power).find(x => most / x <= 4);
    const cols = el('div', { className: 'cols' }), marks = [];
    for (let v = 0; v <= most; v += step) marks.push(v);
    cols.append(...marks.map(v => { const mark = drawn(el('span', { className: 'axis' }, short(v)), { y: `${v / most * FULL}px` }); mark.setAttribute('aria-hidden', 'true'); return mark; }));
    const columns = bars.map(([name, amount, key], i) => {
      const more = before && amount - before.split[key], near = height(bars[i + 1] ?? bars[i - 1]);
      const column = el('button', { type: 'button', className: `col ${amount / most > 0.55 ? 'tall' : ''} ${i === bars.length - 1 ? 'end' : ''}` }, el('span', { className: 'amt' }, whole(amount)), el('i'), el('span', { className: 'nm' }, name),
        before && el('span', { className: 'tip' }, el('b', {}, more ? `${whole(Math.abs(more))} ${more > 0 ? 'more' : 'less'}` : 'Same'), `${more ? 'than' : 'as'} ${span(before.from, before.to)}`));
      return drawn(column, { h: `${height(bars[i])}px`, clear: `${Math.max(height(bars[i]), near)}px` });
    });
    const pick = (column, open) => { for (const c of columns) { c.classList.toggle('on', c === column); c.ariaPressed = String(c === column); } cols.classList.toggle('show', open); };
    for (const column of columns) { column.onmouseenter = column.onfocus = column.onclick = () => pick(column, true); column.onmouseleave = column.onblur = () => cols.classList.remove('show'); }
    pick(columns[0], false);
    cols.append(...columns);
    return el('section', { className: 'spend' }, el('header', {}, el('div', {}, el('h2', {}, 'Expenses'), el('b', {}, whole(bars.reduce((sum, b) => sum + b[1], 0)))), el('a', { className: 'pill', href: '/expenses' }, 'See all')), cols);
  }

  function whereIs({ last, idle }) {
    if (last?.stage === 'running') return 'Running';
    if (idle && !idle.ended_at) return 'Idle';
    return last ? `At ${last.to_place}` : 'No trips yet';
  }
  const truckCards = page => el('section', { className: page.trucks.length === 5 ? 'fleet five' : 'fleet' }, el('header', {}, el('h2', {}, 'Trucks'), el('p', {}, `Revenue, ${span(page.from, page.to)}`)),
    el('div', {}, ...(page.trucks.length ? page.trucks.map(k => el('a', { className: 'tc', href: `/trips?truck=${k.id}` }, el('span', { className: 'nm' }, el('i', {}, icon('truck')), k.name, icon('right')), el('b', {}, whole(k.freight)),
      el('span', { className: 'ft' }, el('span', {}, `${count(k.trips.filter(t => t.stage !== 'cancelled').length, 'trip')} done`), el('span', { className: k.last?.stage === 'running' ? 'run' : '' }, whereIs(k)))))
      : [el('p', { className: 'quiet' }, 'Add your trucks in Settings first.')])));

  const alarm = (text, more, section) => el('div', { role: 'alert' }, el('span', { className: 'warn' }, text, more && el('small', {}, more)), el('a', { className: 'pill go', href: `/settings#${section}` }, 'Open Settings'));

  /** One alarm when no key gives data, else one for each key that stopped, naming its trucks. */
  function stoppedKeys(tata) {
    const say = (what, { last_answer: last, error }) => alarm(`${what}${last ? ` since ${dateTime(last)}` : ''}`, error, 'tata'), stopped = tata.keys.filter(k => k.silent);
    if (stopped.length === tata.keys.length) return stopped.length ? [say('No truck data', tata)] : [];
    return stopped.map(k => say(`No data for ${k.trucks.map(t => t.name).join(', ') || `API key ${tata.keys.indexOf(k) + 1}`}`, k));
  }

  const reasons = (title, steps) => steps.length ? [el('h3', {}, title), cards(steps.map(s => [s.name, `${s.amount < 0 ? '−' : '+'}${whole(Math.abs(s.amount))}`]), 'own')] : [];
  /** The steps from the profit to the money added to the bank. */
  async function showCash() {
    const dates = chosenDates();
    let cash;
    try { cash = await api('GET', `/api/cash?${new URLSearchParams({ from: dates.from, to: dates.to })}`); } catch (e) { notice.textContent = e.message; return; }
    openWide('Why cash differs', el('h3', {}, saidDates(dates)),
      cards([resultCard(cash.profit), ['Cash added to the bank', cash.total, `In ${rupees(cash.money_in)}, out ${rupees(cash.money_out)}`], cash.held_by_drivers !== 0 && ['Cash held by drivers', cash.held_by_drivers]], 'lead'),
      ...reasons('Less cash than profit', cash.steps.filter(s => s.amount < 0)), ...reasons('More cash than profit', cash.steps.filter(s => s.amount > 0)));
  }

  async function refresh() {
    const { key, from, to } = chosenDates(), dates = new URLSearchParams({ from, to });
    const reports = menu('Reports', [['Why cash differs', showCash], ['Download Excel', `/api/report?${dates}`]]), heading = el('h1', {}, datesMenu(reload, true));
    top.replaceChildren(heading, reports);
    const [page, tata, backup] = await Promise.all([api('GET', `/api/home?${dates}&compare=${key ?? ''}`), api('GET', '/api/tata'), api('GET', '/api/backups')]), wrong = backupTrouble(backup), now = to === today() ? '' : ' today';
    content.replaceChildren(
      el('div', { className: 'gaps' }, ...[...stoppedKeys(tata), wrong && alarm(wrong, '', 'backup')].filter(Boolean)),
      el('div', { className: 'hero' }, profitBox(page), chart(page)),
      el('div', { className: 'home' }, truckCards(page), el('div', { className: 'look' }, reviewList(page.review, page.checked, now, store),
        el('a', { className: 'due', href: '/trips?sift=due' }, `Still due${now}`, ' ', el('b', {}, whole(page.due)), el('small', { className: page.overdue ? 'warn' : '' }, page.overdue ? `${whole(page.overdue)} overdue` : 'Nothing overdue')))));
  }
  await refresh();
  return [top, notice, content];
}
