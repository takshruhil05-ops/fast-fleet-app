// The Add window: everything that is entered often, from any page.
import { el, from, icon, openDetails, page, say } from './page.js';
import { allForms } from './forms.js';

export function openAdd() {
  const forms = allForms((...entry) => page.store(...entry));
  const choices = [
    ['Refill', 'fuel', ['fuel'], () => forms.fuel.editRefill()],
    ['Freight received', 'bank', ['trips'], () => forms.trips.receiveFreight()],
    ['Unloading complete', 'done', ['trips'], () => forms.trips.unloading()],
    ['New trip', 'truck', ['trips'], () => forms.trips.editTrip()],
    ['Expense', 'bill', ['bills'], () => forms.bills.editExpense()],
    ['Money to driver', 'driver', ['drivers'], () => forms.drivers.sendMoney()]
  ];
  openDetails('Add', el('div', { className: 'pickadd' }, ...choices.map(([name, picture, needs, open]) => el('button', { type: 'button', onclick: async () => {
    try { await forms.load(needs); from(openAdd, open); } catch (e) { say(e.message); }
  } }, icon(picture), name))));
}
