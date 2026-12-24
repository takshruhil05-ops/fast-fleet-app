// Small helpers shared by every screen.

/** Makes an element. Text is always added as text, so nothing a person typed can run as code. */
export function el(tag, props = {}, ...children) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children.filter(c => c != null));
  return node;
}

/** Sends a request and returns the answer. Throws an Error whose message can be shown to the person; `asks` marks a "same one?" question. */
export async function api(method, path, body) {
  let res;
  try { res = await fetch(path, { method, headers: { 'x-fast-fleet': '1' }, body: body && JSON.stringify(body) }); }
  catch { throw new Error(method === 'GET' ? 'Fast Fleet could not be reached. Check that it is running, then reload this page.' : 'Fast Fleet could not be reached. Nothing was saved.'); }
  if (res.status === 401) { location.replace('/login'); return new Promise(() => {}); }
  const data = await res.json();
  if (!res.ok) throw Object.assign(new Error(data.error ?? data.question), { asks: res.status === 409 });
  return data;
}

export const dateTime = value => new Date(value).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit' });

/** Opens a form in a window over the page. `save` gets the typed values; its error, if any, is shown in the form.
 * If the entry may already be saved, the form asks, and "No, add it" saves again with `notSame`. */
export function openForm({ title, fields, extra, save }) {
  const dialog = document.querySelector('dialog');
  const error = el('p', { className: 'error', role: 'alert' }), button = el('button', { className: 'go' }, 'Save'), ask = el('div', { className: 'ask' });
  const form = el('form', { noValidate: true },
    el('div', { className: 'form-top' }, el('h2', { id: 'form-title' }, title), el('button', { type: 'button', onclick: () => dialog.close() }, 'Close')),
    el('div', { className: 'pad fields' }, ...fields, extra),
    el('div', { className: 'form-end' }, error, ask, button));
  async function submit(more) {
    error.textContent = '';
    ask.replaceChildren();
    button.disabled = true;
    try { await save({ ...Object.fromEntries(new FormData(form)), ...more }); dialog.close(); }
    catch (e) {
      error.textContent = e.message;
      if (e.asks) ask.append(el('button', { type: 'button', onclick: () => dialog.close() }, 'Yes, do not add'),
        el('button', { type: 'button', onclick: () => submit({ notSame: true }) }, 'No, add it'));
    }
    button.hidden = ask.hasChildNodes();
    button.disabled = false;
  }
  form.addEventListener('submit', event => { event.preventDefault(); if (!ask.hasChildNodes()) submit(); });
  // Changing the entry withdraws the question.
  form.addEventListener('input', () => { if (ask.hasChildNodes()) { ask.replaceChildren(); error.textContent = ''; button.hidden = false; } });
  dialog.replaceChildren(form);
  dialog.showModal();
}

export const textField = (label, name, value = '', props = {}) =>
  el('label', {}, label, el('input', { name, value, autocomplete: 'off', maxLength: 60, ...props }));
