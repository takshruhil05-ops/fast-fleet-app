import { settingsPage } from './settings.js';
import { expensesPage } from './expenses.js';
import { fuelPage } from './fuel.js';
import { homePage } from './home.js';
import { el } from './page.js';
import { tripsPage } from './trips.js';

const PAGES = {
  '/': ['Home', homePage],
  '/trips': ['Trips', tripsPage],
  '/fuel': ['Fuel', fuelPage],
  '/expenses': ['Expenses', expensesPage],
  '/settings': ['Settings', settingsPage]
};

const [title, content] = PAGES[location.pathname];
document.title = `${title} - Fast Fleet`;
document.querySelector('h1').textContent = title;
document.querySelector(`a[href="${location.pathname}"]`).setAttribute('aria-current', 'page');
const main = document.querySelector('main');
try { main.replaceChildren(...await content()); }
catch (e) { main.replaceChildren(el('p', { className: 'error', role: 'alert' }, e.message)); }
