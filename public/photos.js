// Picking photos: each is made smaller on this device, sent, and shown as it will be kept.
import { api, el } from './page.js';

const LONG_SIDE = 2000, QUALITY = 0.82;
export const photoUrl = photo => `/api/photos/${photo.hash}`;

async function hashOf(file) {
  const bytes = new Uint8Array(await crypto.subtle.digest('SHA-256', await file.arrayBuffer()));
  return [...bytes].map(b => b.toString(16).padStart(2, '0')).join('');
}
/** Draws the photo again at a smaller size. This also leaves out the place and phone details hidden in the file. */
async function shrink(file) {
  let image;
  try { image = await createImageBitmap(file); }
  catch { throw new Error('This device cannot open that photo. Save it as a JPEG or take a screenshot of it, then add that.'); }
  const scale = Math.min(1, LONG_SIDE / Math.max(image.width, image.height));
  const canvas = el('canvas', { width: Math.round(image.width * scale), height: Math.round(image.height * scale) }), draw = canvas.getContext('2d');
  draw.fillStyle = '#fff';
  draw.fillRect(0, 0, canvas.width, canvas.height);
  draw.drawImage(image, 0, 0, canvas.width, canvas.height);
  image.close();
  return new Promise((done, fail) => canvas.toBlob(blob => blob ? done(blob) : fail(new Error('That photo could not be made smaller. Try another one.')), 'image/jpeg', QUALITY));
}
async function send(file) {
  const [source, small] = [await hashOf(file), await shrink(file)];
  return api('POST', '/api/photos', small, { 'x-photo-source': source });
}

const thumb = (photo, label) => el('a', { href: photoUrl(photo), target: '_blank', rel: 'noopener' }, el('img', { src: photoUrl(photo), alt: label }));
/** A row of saved photos to look at, or nothing. */
export const photoStrip = photos => photos.length ? el('div', { className: 'pad strip' }, ...photos.map(p => thumb(p, 'Photo, opens in a new tab'))) : null;

/** A box to add and remove the photos of one record. `photos` are the saved ones. `changed` gets every photo now in the box.
 * `values()` waits for photos still being sent, then gives what the server needs. */
export function photoBox({ label, kind = null, photos = [], changed = () => {} }) {
  const strip = el('div', { className: 'strip' }), message = el('div', { role: 'status' });
  const added = [], gone = [];
  let sending = Promise.resolve(), waiting = 0, failed = false;
  const now = () => [...photos.filter(p => !gone.includes(p.id)), ...added];

  function draw() {
    strip.replaceChildren(...now().map(photo => el('div', { className: 'slot' }, thumb(photo, label),
      el('button', { type: 'button', onclick: () => remove(photo) }, 'Remove'),
      photo.used?.length ? el('p', { className: 'warn' }, `This photo is already used on: ${photo.used.join('; ')}. You can still use it here.`) : null)));
    changed(now());
  }
  const touch = () => node.dispatchEvent(new Event('input', { bubbles: true }));
  function remove(photo) {
    if (photo.id) gone.push(photo.id); else added.splice(added.indexOf(photo), 1);
    draw();
    touch();
  }
  async function add(files) {
    failed = false;
    message.className = 'mute';
    message.textContent = 'Making the photo smaller and sending it…';
    try {
      for (const file of files) {
        const photo = await send(file);
        if (now().some(p => p.hash === photo.hash)) photo.used = ['this form', ...photo.used];
        added.push({ ...photo, ...(kind && { kind }) });
        draw();
      }
      message.textContent = '';
    } catch (e) { message.className = 'error'; message.textContent = e.message; failed = true; }
    waiting--;
  }
  const input = el('input', { type: 'file', accept: 'image/*', multiple: true, onchange: () => {
    const files = [...input.files];
    input.value = ''; // so the same file can be picked again after it was removed
    waiting++; // counted from the moment of picking, so a quick Save does not slip past
    sending = sending.then(() => add(files));
    touch();
  } });
  const node = el('div', { className: 'photos' }, strip, el('label', { className: 'button' }, `Add ${label.charAt(0).toLowerCase()}${label.slice(1)}`, input), message);
  draw();
  /** Stops the save when a photo has not been seen yet, or was not added. Pressing Save again goes on. */
  async function values() {
    const unseen = waiting > 0;
    await sending;
    if (failed) { failed = false; throw new Error('A photo was not added. Add it again, or press Save again to save without it.'); }
    if (unseen) throw new Error('The photo is ready. Look at it, then press Save again.');
    return { photos: added.map(({ hash, source }) => ({ hash, source, ...(kind && { kind }) })), gone };
  }
  return { node, values };
}
