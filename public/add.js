// The Add window: everything that is entered often, from any page.
import { el, from, icon, openDetails, page, say } from './page.js';
import { allForms } from './forms.js';

export function openAdd() {
  const forms = allForms((...entry) => page.store(...entry)), { truck, trip, expense } = page.here, busy = truck && (() => forms.trips.runningOn(truck));
  const choices = [
    ['Refill', 'fuel', ['fuel'], () => forms.fuel.editRefill(null, truck && { truck_id: truck })],
    ['Freight received', 'bank', ['trips'], () => forms.trips.receiveFreight(trip?.due > 0 ? trip : undefined)],
    ['Unloading complete', 'done', ['trips'], () => forms.trips.unloading(busy?.() ? truck : undefined)],
    ['New trip', 'truck', ['trips'], () => forms.trips.editTrip(undefined, busy?.() ? undefined : truck)],
    ['Expense', 'bill', ['bills'], () => forms.bills.editExpense(undefined, expense)],
    ['Money to driver', 'driver', ['drivers'], () => forms.drivers.sendMoney(truck)]
  ];
  openDetails('Add', el('div', { className: 'pickadd' }, ...choices.map(([name, picture, needs, open]) => el('button', { type: 'button', onclick: async () => {
    try { await forms.load(needs); from(openAdd, open); } catch (e) { say(e.message); }
  } }, icon(picture), name))));
}
