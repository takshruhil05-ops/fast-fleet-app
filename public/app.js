import { settingsPage } from './settings.js';
import { expensesPage } from './expenses.js';
import { fuelPage } from './fuel.js';
import { api, dateTime, el } from './page.js';
import { tripsPage } from './trips.js';

const soon = (title, text) => el('section', { className: 'card' }, el('h2', {}, title), el('p', { className: 'pad mute' }, text));
async function homePage() {
  const tata = await api('GET', '/api/tata');
  return [
    tata.silent && el('section', { className: 'card wide' }, el('h2', {}, 'No Tata readings'), el('p', { className: 'pad' },
      `${tata.last_answer ? `Since ${dateTime(tata.last_answer)}.` : ''} ${tata.error ?? ''} `, el('a', { href: '/settings' }, 'Open Settings'))),
    soon('Profit per truck', 'Coming soon.'), soon('Needs review', 'Coming soon.')
  ].filter(Boolean);
}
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
