// Every form of the app over the same data, so that the Add window and each page use the same ones.
import { api } from './page.js';
import { billForms } from './bills.js';
import { costForms } from './costs.js';
import { driverForms } from './drivers.js';
import { fastagForms } from './fastag.js';
import { fuelForms } from './fuel.js';
import { tripForms } from './trips.js';

/** `store` saves an entry and reloads the page. */
export function allForms(store) {
  const trips = tripForms(store), fuel = fuelForms(store), bills = billForms(store), costs = costForms(store), fastag = fastagForms(store), drivers = driverForms(store, id => bills.details(bills.find(id)));
  const parts = {
    trips: ['/api/trips', [trips]], fuel: ['/api/fuel', [fuel]], bills: ['/api/expenses', [bills, costs]], drivers: ['/api/driver-balances', [drivers]], fastag: ['/api/fastag', [fastag]]
  };
  /** Reads the named parts and gives their data back in the same order. */
  async function load(names, query = '') {
    const answers = await Promise.all(names.map(name => api('GET', parts[name][0] + (name === 'bills' ? query : ''))));
    names.forEach((name, i) => parts[name][1].forEach(form => form.load(answers[i])));
    return answers;
  }
  return { trips, fuel, bills, costs, drivers, fastag, load };
}
