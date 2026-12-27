import { openAdd } from './add.js';
import { expensesPage } from './expenses.js';
import { homePage } from './home.js';
import { el, icon } from './page.js';
import { settingsPage } from './settings.js';
import { trucksPage } from './trucks.js';

const PAGES = { '/': ['Home', 'home', homePage], '/trips': ['Trucks', 'truck', trucksPage], '/expenses': ['Expenses', 'bill', expensesPage], '/settings': ['Settings', 'settings', settingsPage] };

const [title, , content] = PAGES[location.pathname], main = document.querySelector('main');
document.title = `${title} - Fast Fleet`;
document.querySelector('.side').append(
  el('p', { className: 'name' }, 'Fast ', el('b', {}, 'Fleet')), el('button', { type: 'button', className: 'add', onclick: openAdd }, icon('plus'), 'Add'),
  ...Object.entries(PAGES).map(([href, [name, picture]]) => {
    const link = el('a', { href, className: href === '/settings' ? 'last' : '' }, icon(picture), name);
    if (href === location.pathname) link.setAttribute('aria-current', 'page');
    return link;
  }));
try { main.replaceChildren(...await content()); }
catch (e) { main.replaceChildren(el('p', { className: 'error', role: 'alert' }, e.message)); }
