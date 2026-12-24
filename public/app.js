import { settingsPage } from './settings.js';
import { expensesPage } from './expenses.js';
import { fuelPage } from './fuel.js';
import { el } from './page.js';
import { tripsPage } from './trips.js';

const soon = (title, text) => el('section', { className: 'card' }, el('h2', {}, title), el('p', { className: 'pad mute' }, text));
const PAGES = {
  '/': ['Home', () => [soon('Profit per truck', 'Profit will show here once trips are entered.'), soon('Needs review', 'Anything you need to check will show here.')]],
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
