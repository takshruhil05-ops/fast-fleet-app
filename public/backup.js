// Backups: the card in Settings, and what Home says when one needs the owner.
import { api, dateTime, el, shortDay, warn } from './page.js';

/** What the owner should know at once, or null. `status` is null where the app keeps no backups. */
export function backupTrouble(status) {
  if (!status) return null;
  if (status.missing) return 'Backup is not set up';
  if (status.failed) return `Backup failed. Last good one: ${status.last_copy ? shortDay(status.last_copy) : 'none'}`;
  if (!status.test_due) return null;
  return status.last_test?.error ? 'Backup test failed' : 'Backup test is due';
}

export function backupCard(send) {
  const content = el('div', { className: 'pad fields' }), card = el('section', { className: 'card', id: 'backup' }, el('h2', {}, 'Backup'), content);
  const wrong = el('p', { className: 'error', role: 'alert' });
  const button = (name, path, done, props) => {
    const press = el('button', { ...props, onclick: async () => {
      press.disabled = true;
      try { await send('POST', path, {}, done); }
      catch (e) {
        await api('GET', '/api/backups').then(refresh, () => {});
        if (!content.textContent.includes(e.message)) { wrong.textContent = e.message; content.append(wrong); }
      }
      press.disabled = false;
    } }, name);
    return press;
  };
  function refresh(status) {
    card.hidden = !status;
    if (!status) return;
    if (status.missing) return content.replaceChildren(warn('Not set up.'));
    const { last_copy, last_test: test, local, failed, error, test_due } = status, line = (text, bad) => el('div', {}, bad ? warn(text) : text);
    const copy = button('Back up now', '/api/backups/copy', 'Backed up.'), check = button('Test the backup', '/api/backups/test', '', { className: test_due && last_copy ? 'go' : '' });
    content.replaceChildren(...[
      line(last_copy ? `Last backup ${dateTime(last_copy)}.` : 'No backup yet.'),
      failed && line(error ?? 'No backup for more than a day.', true),
      local && line('Kept on this Mac only.', true),
      test && line(test.error ? `Test on ${shortDay(test.at)}: ${test.error}` : `Tested ${shortDay(test.at)}. It works.`, test.error),
      test_due && !test && line('Test is due.', true), test_due && test && !test.error && line('Test is due again.', true),
      el('div', { className: 'acts' }, copy, last_copy && check)
    ].filter(Boolean));
  }
  return { card, refresh };
}
