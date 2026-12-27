import { countsOn } from './cost-rules.js';
import { allForms } from './forms.js';
import { badge, dayName, el, line, pickOne, pill, rows, rupees, saver, today, warn, whole } from './page.js';
import { chosenDates, datesMenu, within } from './period.js';

const TABS = { costs: 'Costs', people: 'Drivers and bills', fastag: 'FASTag' };
const KINDS = { trip: 'Trip', truck: 'Truck', monthly: 'Monthly', other: 'Other' };
/** The parts of the page that a link can open, such as /expenses#bills. */
const PLACES = { trip: ['costs', 'trip'], truck: ['costs', 'truck'], monthly: ['costs', 'monthly'], other: ['costs', 'other'], drivers: ['people'], bills: ['people'], fastag: ['fastag'] };

export async function expensesPage() {
  const top = el('div', { className: 'top' }), bar = el('div', { className: 'bar' }), content = el('div'), { notice, store, reload } = saver(refresh), forms = allForms(store);
  const { bills, costs, drivers, fastag } = forms;
  let tab = 'costs', kind = 'trip', data;
  function readPlace() { const [part, name] = PLACES[location.hash.slice(1)] ?? ['costs', 'trip']; tab = part; kind = name ?? kind; }
  function go(place) { history.replaceState(null, '', `#${place}`); readPlace(); draw(); }

  async function refresh() {
    const { from, to } = chosenDates();
    [data] = await forms.load(['bills', 'drivers', 'fastag'], `?${new URLSearchParams({ from, to })}`);
    draw();
  }
  const paidSmall = e => [`${bills.place(e)}, ${dayName(e.spent_on)}`, e.payments.some(p => p.paid_by === 'unknown' && p.amount) && warn('Paid by: not known'), e.left > 0 && `${rupees(e.left)} left to pay`];
  /** The rows of one kind of cost, and what they add up to. */
  function costsOf(name) {
    if (name !== 'monthly') {
      const own = data.expenses.filter(e => e.counts_in === name && e.amount && within(e.spent_on, chosenDates()));
      return { total: own.reduce((sum, e) => sum + e.amount, 0), list: own.map(e => line(e.what, paidSmall(e), whole(e.amount), () => bills.details(e))) };
    }
    const { costs: amounts, salaries } = data.within, now = today(), shown = data.costs.filter(c => amounts[c.id] || countsOn(c, now) || c.starts_on > now);
    return {
      total: shown.reduce((sum, c) => sum + amounts[c.id], 0) + salaries.reduce((sum, s) => sum + s.amount, 0),
      list: [...shown.map(c => line(c.name, [`${costs.owner(c.truck_id)}, ${rupees(c.per_month)} a month`, costs.whenOf(c)], whole(amounts[c.id]), () => costs.edit(c))),
        ...salaries.map(s => line('Driver salary', `${costs.owner(s.truck_id)}, ${s.driver}`, whole(s.amount), () => { location.href = '/settings#trucks'; }))]
    };
  }
  function billRows() {
    const button = open => pill('Pay the rest', open), row = (name, small, open, pay) => el('div', { className: 'ln' }, el('button', { type: 'button', onclick: open }, name, ...small.filter(Boolean).map(text => el('small', {}, text))), button(pay));
    return [...data.old.filter(m => m.left > 0).map(m => row(m.name, [`Old bill${m.due_on ? `, due ${dayName(m.due_on)}` : ''}`, `${rupees(m.left)} left`], () => bills.oldBills.details(m), () => bills.oldBills.pay(m))),
      ...data.expenses.filter(e => e.left > 0).map(e => row(e.what, [bills.place(e), `${rupees(e.left)} of ${rupees(e.amount)} left`], () => bills.details(e), () => bills.pay(e)))];
  }
  const VIEWS = {
    costs: () => {
      const all = Object.fromEntries(Object.keys(KINDS).map(name => [name, costsOf(name)]));
      return el('div', { className: 'split' }, el('section', { className: 'box kinds' }, ...Object.entries(KINDS).map(([name, text]) => {
        const pick = el('button', { type: 'button', className: 'pick', onclick: () => go(name) }, text, ' ', el('b', {}, whole(all[name].total)));
        if (name === kind) pick.setAttribute('aria-current', 'true');
        return pick;
      })), el('section', { className: 'box' }, el('h2', {}, `${KINDS[kind]} expenses`), rows(all[kind].list, 'None on these dates.', 30)));
    },
    people: () => el('div', { className: 'half' }, el('section', { className: 'box' }, el('h2', {}, 'Drivers'), rows(drivers.list(), 'Add your drivers in Settings first.')),
      el('section', { className: 'box' }, el('h2', {}, 'Bills left to pay'), rows(billRows(), 'No bills left to pay.'))),
    fastag: () => fastag.view()
  };
  const BUTTONS = {
    costs: () => [pill('Monthly cost', () => costs.edit()), pill('Diary total', () => bills.editDiary()), pill('Add expense', () => bills.editExpense(undefined, { group: kind === 'monthly' ? undefined : kind }), 'go')],
    people: () => [pill('Money to driver', () => drivers.sendMoney(), 'go')], fastag: () => [pill('Upload statement', fastag.upload, 'go')]
  };
  function draw() {
    const waiting = { people: drivers.waiting(), fastag: fastag.waiting() };
    top.replaceChildren(el('h1', {}, 'Expenses'), ...BUTTONS[tab]());
    bar.replaceChildren(...[pickOne(Object.entries(TABS).map(([name, text]) => [name, text, badge(waiting[name])]), tab, name => go({ costs: kind, people: 'drivers', fastag: 'fastag' }[name]), 'Expenses'), tab === 'costs' && datesMenu(reload)].filter(Boolean));
    content.replaceChildren(VIEWS[tab]());
  }

  readPlace();
  await refresh();
  addEventListener('hashchange', () => { readPlace(); draw(); });
  const link = new URLSearchParams(location.search);
  if (link.size) { history.replaceState(null, '', `/expenses${location.hash}`); if (!bills.openLink(link)) await fastag.openLink(link); }
  return [top, notice, bar, content];
}
