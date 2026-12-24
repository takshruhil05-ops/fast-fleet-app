// Small helpers shared by every screen.

/** Makes an element. Text is always added as text, so nothing a person typed can run as code. */
export function el(tag, props = {}, ...children) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children.filter(c => c != null));
  return node;
}

/** Sends a request and returns the answer. Throws an Error whose message can be shown to the person. */
export async function api(method, path, body) {
  let res;
  try { res = await fetch(path, { method, headers: { 'x-fast-fleet': '1' }, body: body && JSON.stringify(body) }); }
  catch { throw new Error('Fast Fleet could not be reached. Nothing was saved.'); }
  if (res.status === 401) { location.replace('/login'); return new Promise(() => {}); }
  const data = await res.json();
  if (!res.ok) throw new Error(data.error);
  return data;
}

export const dateTime = value => new Date(value).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit' });

/** Opens a form in a window over the page. `save` gets the typed values; its error, if any, is shown in the form. */
export function openForm({ title, fields, extra, save }) {
  const dialog = document.querySelector('dialog');
  const error = el('p', { className: 'error', role: 'alert' }), button = el('button', { className: 'go' }, 'Save');
  const form = el('form', { noValidate: true },
    el('div', { className: 'form-top' }, el('h2', { id: 'form-title' }, title), el('button', { type: 'button', onclick: () => dialog.close() }, 'Close')),
    el('div', { className: 'pad fields' }, ...fields, extra),
    el('div', { className: 'form-end' }, error, button));
  form.addEventListener('submit', async event => {
    event.preventDefault();
    error.textContent = '';
    button.disabled = true;
    try { await save(Object.fromEntries(new FormData(form))); dialog.close(); }
    catch (e) { error.textContent = e.message; }
    button.disabled = false;
  });
  dialog.replaceChildren(form);
  dialog.showModal();
}

export const textField = (label, name, value = '', props = {}) =>
  el('label', {}, label, el('input', { name, value, autocomplete: 'off', maxLength: 60, ...props }));
