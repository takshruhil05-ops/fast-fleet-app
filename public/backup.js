// Backups: what Settings shows, and what Home says when one needs the owner.
import { api, cards, dateTime, el, shortDay } from './page.js';

/** What the owner should know at once, or null. `status` is null where the app keeps no backups. */
export function backupTrouble(status) {
  if (!status) return null;
  if (status.missing) return 'Backup is not set up';
  if (status.failed) return `Backup failed. Last good one: ${status.last_copy ? shortDay(status.last_copy) : 'none'}`;
  if (!status.test_due) return null;
  return status.last_test?.error ? 'Backup test failed' : 'Backup test is due';
}

/** What stands under Backup in Settings. `send` runs one of its two buttons and shows the page again. */
export function backupView(status, send) {
  if (status.missing) return el('p', { className: 'warn' }, 'Backup is not set up.');
  const { last_copy, last_test: test, local, failed, error, test_due } = status, wrong = el('p', { className: 'error', role: 'alert' });
  const button = (name, path, done, look = '') => {
    const press = el('button', { type: 'button', className: `pill ${look}`, onclick: async () => {
      press.disabled = true;
      wrong.textContent = '';
      try { await send('POST', path, {}, done); } catch (e) { wrong.textContent = e.message; }
      press.disabled = false;
    } }, name);
    return press;
  };
  const tested = !test ? test_due ? 'Test is due' : null : test.error ?? (test_due ? 'Test is due again' : 'It works');
  const note = (text, bad) => text && el('small', { className: bad ? 'warn' : '' }, text);
  return el('div', {},
    cards([['Last backup', last_copy ? dateTime(last_copy) : 'None yet', note(failed ? error ?? 'No backup for more than a day.' : local && 'Kept on this Mac only.', true)], last_copy && ['Last test', test ? shortDay(test.at) : 'None yet', note(tested, test_due || test?.error)]], 'lead'),
    el('div', { className: 'does' }, button('Back up now', '/api/backups/copy', 'Backed up.', failed || !last_copy ? 'go' : ''), last_copy && button('Test the backup', '/api/backups/test', 'Backup tested.', test_due && !failed ? 'go' : '')), wrong);
}
