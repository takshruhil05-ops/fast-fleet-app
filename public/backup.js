// Backups: what Settings shows, and what Home says when one needs the owner.
import { api, box, cards, dateTime, el, openForm, pill, shortDay, textField } from './page.js';

/** What the owner should know at once, or null. `status` is null where the app keeps no backups. */
export function backupTrouble(status) {
  if (!status) return null;
  if (status.missing) return 'Backup is not set up';
  if (status.failed) return `Backup failed. Last good one: ${status.last_copy ? shortDay(status.last_copy) : 'none'}`;
  if (!status.test_due) return null;
  return status.last_test?.error ? 'Backup test failed' : 'Backup test is due';
}

/** Replaces the records with those in a backup file. The app asks once more, and says what is in the file. */
function load(send) {
  const file = textField('Backup file', 'file', '', { type: 'file', accept: '.gz' });
  openForm({
    title: 'Load a backup', action: 'Load', leave: 'Not now',
    fields: [file, el('p', {}, 'Your records now are backed up first.')],
    save: async ({ loadOk }) => {
      const chosen = box(file, 'file').files[0];
      if (!chosen) throw new Error('Choose the backup file.');
      await send('POST', `/api/backups/load${loadOk ? '?loadOk=true' : ''}`, chosen, 'Backup loaded.');
    }
  });
}

/** What stands under Backup in Settings. `send` runs what a button does and shows the page again. */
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
    cards([['Last backup', last_copy ? dateTime(last_copy) : 'None yet', note(failed ? error ?? 'No backup for more than a day.' : local && 'Kept on this computer only.', true)], last_copy && ['Last test', test ? shortDay(test.at) : 'None yet', note(tested, test_due || test?.error)]], 'lead'),
    el('div', { className: 'does' }, button('Back up now', '/api/backups/copy', 'Backed up.', failed || !last_copy ? 'go' : ''), last_copy && button('Test the backup', '/api/backups/test', 'Backup tested.', test_due && !failed ? 'go' : ''), pill('Load a backup', () => load(send))), wrong);
}
