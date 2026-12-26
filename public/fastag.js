import { api, count, dateTime, el, firstFew, folder, historyOf, openDetails, openForm, reasonField, route, row, rupees, selectField, shortDay, textField, choiceField, box, warn } from './page.js';

const KIND = { toll: 'Toll', adjustment: 'Toll, charged later', refund: 'Refund', unclear: 'Not decided', ignored: 'Not a cost' };
const CHECK = { change: 'Close to a trip change', none: 'Not on any trip', moved: 'Trip dates changed' };

/** The FASTag part of the Expenses page. `store` saves an entry and reloads the page. */
export function fastagCard(store) {
  const list = el('div'), upTo = el('p', { className: 'pad mute' });
  let data;
  const truckName = id => data.trucks.find(t => t.id === id)?.name ?? 'no truck', tripOf = id => data.trips.find(t => t.id === id), tagOf = id => data.tags.find(t => t.id === id);
  const placeName = (tripId, truckId) => tripId === null ? `${truckName(truckId)}'s own cost` : routeOf(tripId);
  const routeOf = id => tripOf(id) ? route(tripOf(id)) : 'a deleted trip';
  const total = rows => rupees(rows.reduce((sum, r) => sum + (r.total ?? r.cost), 0));
  const days = tolls => [...new Set([tolls[0], tolls.at(-1)].map(t => shortDay(t.at)))].join(' to ');
  const lineTo = (name, small, figure, onclick, warning) => el('button', { className: 'line', onclick }, el('span', {}, name, el('small', {}, small), warning && warn(warning)), el('span', {}, figure));
  const heldBy = tag => tag.outside ? 'Outside the business' : tag.truck_id ? truckName(tag.truck_id) : 'Available';

  const tagName = tag => tag.vehicle || `Tag ending ${tag.tag.slice(-6)}`;
  const unplaced = tag => !tag.truck_id && !tag.outside;

  async function refresh() {
    data = await api('GET', '/api/fastag');
    upTo.textContent = data.statement ? `Uploaded up to ${dateTime(data.statement.covers_to)}. ${data.balance === null ? `Top-ups ${rupees(data.topUps.total)}, not a cost` : `FASTag balance ${rupees(data.balance)}`}.` : 'No statement uploaded yet.';
    const fold = folder(list), checks = checkRows(), tags = data.tags.filter(t => !t.removed), deleted = data.tags.filter(t => t.removed);
    const asked = tags.filter(t => unplaced(t) && t.count), order = t => asked.includes(t) ? 0 : unplaced(t) ? 1 : t.outside ? 3 : 2;
    const onTrips = data.trips.map(trip => ({ trip, tolls: data.totals.find(p => p.trip_id === trip.id) })).filter(x => x.tolls);
    list.replaceChildren(
      fold('trucks', 'FASTag for trucks', null, total(data.totals), data.trucks.map(truckRow)),
      fold('trips', 'FASTag for trips', checks.length ? warn(`${checks.length} to check`) : null, total(onTrips.map(x => x.tolls)), [
        ...checks,
        ...onTrips.map(({ trip, tolls }) => lineTo(route(trip), `${truckName(trip.truck_id)}, ${shortDay(trip.started_at)}, ${count(tolls.count, 'toll')}`, rupees(tolls.total), () => showTolls(route(trip), `/api/trips/${trip.id}/tolls`))),
        ...data.notCosts.map(t => lineTo(t.wording, `${shortDay(t.at)}, not a cost`, rupees(t.amount), () => decide(t)))]),
      fold('tags', 'Tags', asked.length ? warn(`${count(asked.length, 'tag')} to assign`) : null, String(tags.length), [
        el('div', { className: 'pad acts' }, el('button', { onclick: addTag }, 'Add tag')),
        ...tags.sort((a, b) => order(a) - order(b) || (a.truck_id ?? 0) - (b.truck_id ?? 0)).map(tagRow),
        ...(deleted.length ? [fold('deleted', 'Deleted tags', null, String(deleted.length), deleted.map(tag => lineTo(tagName(tag), heldBy(tag), 'Restore', () => restoreTag(tag))))] : [])])
    );
  }
  function truckRow(truck) {
    const places = data.totals.filter(p => p.truck_id === truck.id), own = places.filter(p => p.trip_id === null && !p.before_start), before = places.filter(p => p.before_start), tagged = data.tags.some(t => t.truck_id === truck.id && !t.removed);
    const small = [count(places.reduce((sum, p) => sum + p.count, 0), 'toll'), own.length && `${total(own)} not on a trip`, before.length && `${total(before)} before start`, !tagged && 'no tag yet'].filter(Boolean).join(', ');
    return lineTo(truck.name, small, total(places), () => showTolls(truck.name, `/api/trucks/${truck.id}/tolls`, true));
  }
  const tagRow = tag => lineTo(tagName(tag), [tag.vehicle && `Tag ending ${tag.tag.slice(-6)}`, tag.count ? `${count(tag.count, 'toll')}, ${rupees(tag.total)}` : 'no tolls yet'].filter(Boolean).join(', '),
    heldBy(tag), () => editTag(tag), unplaced(tag) && tag.count && 'Whose tag is this?');
  /** The tolls a person has to settle. Those that belong together are one question. */
  const questions = () => data.questions.map(ids => ids.map(id => data.toCheck.find(t => t.id === id)));
  const unclear = () => data.toCheck.filter(t => t.kind === 'unclear');
  const checkRows = () => [
    ...unclear().map(t => row(t.wording, [warn('What is this?'), `${tagOf(t.fastag_id)?.vehicle ?? 'No vehicle'}, ${dateTime(t.at)}`], rupees(t.amount), () => decide(t))),
    ...questions().map(tolls => { const [t] = tolls; return t.to_check === 'change' ? row(t.plaza ?? KIND[t.kind], [warn(CHECK.change), `${truckName(t.truck_id)}, ${dateTime(t.at)}`], rupees(t.cost), () => place(tolls))
      : row(`${truckName(t.truck_id)}, ${days(tolls)}`, [warn(CHECK[t.to_check]), count(tolls.length, 'toll')], total(tolls), () => place(tolls)); })
  ];
  const tollLine = (t, onclick, withTrip) => el(onclick ? 'button' : 'div', { className: 'line', ...(onclick && { type: 'button', onclick }) }, el('span', {}, t.plaza ?? t.wording,
    el('small', {}, `${dateTime(t.at)}${t.kind === 'toll' ? '' : `, ${KIND[t.kind].toLowerCase()}`}${withTrip ? `, ${t.before_start ? 'before start' : t.trip_id === null ? 'not on a trip' : route(tripOf(t.trip_id))}` : ''}`), t.to_check ? warn(CHECK[t.to_check]) : null), el('span', {}, rupees(t.cost)));
  async function showTolls(title, path, withTrip) {
    const lines = el('div', {}, el('p', { className: 'pad mute' }, 'Loading.'));
    openDetails(title, lines);
    try { const tolls = await api('GET', path); lines.replaceChildren(...(tolls.length ? firstFew(tolls.map(t => tollLine(t, t.truck_id && !t.before_start ? () => place([t]) : t.unfamiliar ? () => decide(t) : null, withTrip))) : [el('p', { className: 'pad mute' }, 'No tolls yet.')])); }
    catch (e) { lines.replaceChildren(el('p', { className: 'pad error' }, e.message)); }
  }

  /** Asks which trip one or more tolls of the same truck belong to. */
  function place(tolls) {
    const [first] = tolls, truck = truckName(first.truck_id), several = tolls.length > 1;
    const now = first.to_check === 'moved' ? first.auto_trip_id ?? 'truck' : first.trip_id ?? (first.settled || first.to_check === 'none' ? 'truck' : '');
    openForm({
      title: several ? `${count(tolls.length, 'toll')}, ${total(tolls)}` : `${first.plaza ?? KIND[first.kind]}, ${rupees(first.cost)}`,
      fields: [
        el('p', { className: 'mute' }, `${truck}, ${several ? days(tolls) : dateTime(first.at)}.${first.to_check ? ` ${CHECK[first.to_check]}.` : ''}`),
        first.to_check === 'moved' && el('p', { className: 'mute' }, `Now: ${placeName(first.trip_id, first.truck_id)}. By time: ${first.auto_trip_id === null ? 'no trip' : route(tripOf(first.auto_trip_id))}.`),
        selectField(several ? 'Where do they belong?' : 'Where does it belong?', 'place', [['', 'Choose'], ['truck', `No trip: ${truck}'s own cost`], ...data.trips.filter(t => t.truck_id === first.truck_id)
          .map(t => [t.id, `${route(t)}, ${shortDay(t.started_at)}${t.ended_at ? ` to ${shortDay(t.ended_at)}` : ', still running'}`])], now),
        first.to_check === 'none' && el('p', { className: 'mute' }, 'Trip missing? Add it in Trips, and this settles by itself.')
      ],
      extra: several ? el('div', {}, ...firstFew(tolls.map(t => tollLine(t, () => place([t]))))) : el('div', { className: 'fields' },
        first.unfamiliar && el('button', { type: 'button', onclick: () => decide(first) }, 'Change what this is'), tollHistory(first)),
      save: values => store('POST', '/api/tolls/place', { ids: tolls.map(t => t.id), place: values.place, version: Math.max(...tolls.map(t => t.version)) }, `${several ? `${count(tolls.length, 'toll')} saved` : 'Toll saved'}: ${placeName(values.place === 'truck' ? null : Number(values.place), first.truck_id)}.`)
    });
  }
  const tollHistory = toll => historyOf(`/api/tolls/${toll.id}`, toll, (key, value, then) => ({
    kind: () => ['Kind', KIND[value]], truck_id: () => ['Truck', truckName(value)], trip_id: () => ['Belongs to', then.truck_id ? placeName(value, then.truck_id) : 'no truck'],
    auto_trip_id: () => ['By its time', value === null ? 'on no trip' : routeOf(value)], to_check: () => ['Needs a check', CHECK[value]?.toLowerCase() ?? 'no'], settled: () => ['Settled by a person', value ? 'yes' : 'no']
  })[key]());

  /** Asks what a row with unfamiliar wording is. */
  function decide(toll) {
    const truck = selectField('Truck', 'truckId', [['', 'Choose'], ...data.trucks.map(t => [t.id, t.name])], toll.truck_id);
    const kind = choiceField('What is it?', 'kind', [['toll', 'Toll'], ['refund', 'Refund'], ['ignored', 'Not a cost']], toll.kind);
    const update = () => { truck.hidden = toll.fastag_id !== null || ['ignored', undefined].includes(kind.querySelector(':checked')?.value); };
    kind.addEventListener('input', update);
    update();
    openForm({
      title: `${toll.wording}, ${rupees(toll.amount)}`,
      fields: [el('p', { className: 'mute' }, `${tagOf(toll.fastag_id)?.vehicle ?? 'No vehicle'}, ${dateTime(toll.at)}.`), kind, truck],
      extra: tollHistory(toll),
      save: values => store('PUT', `/api/tolls/${toll.id}/kind`, { ...values, version: toll.version }, 'Saved.')
    });
  }

  const ownerField = (first, value) => selectField('Who does it belong to?', 'belongs', [first, ...data.trucks.map(t => [t.id, t.name]), ['outside', 'Outside the business']], value);
  const FREE = ['none', 'Available'];

  function addTag() {
    openForm({
      title: 'Add tag',
      fields: [textField('Tag ID', 'tag'), el('p', { className: 'mute' }, 'Only for a new tag. Tags in a statement are added by themselves.'), ownerField(FREE, 'none')],
      save: values => store('POST', '/api/tags', values, 'Tag added.')
    });
  }

  function editTag(tag) {
    openForm({
      title: tagName(tag),
      fields: [
        el('p', { className: 'mute' }, `Tag ending ${tag.tag.slice(-6)}, ${count(tag.count, 'toll')}, ${rupees(tag.total)}.`),
        ownerField(tag.count ? ['', 'Choose'] : FREE, tag.outside ? 'outside' : tag.truck_id ?? (tag.count ? '' : 'none')),
        tag.count > 0 && el('p', { className: 'mute' }, 'Its old tolls move too.'), reasonField()
      ],
      extra: el('div', { className: 'fields' },
        el('div', { className: 'acts' }, tag.count > 0 && el('button', { type: 'button', onclick: () => showTolls(tagName(tag), `/api/tags/${tag.id}/tolls`) }, 'See its tolls'), el('button', { type: 'button', onclick: () => deleteTag(tag) }, 'Delete tag')),
        tagHistory(tag)),
      save: values => store('PUT', `/api/tags/${tag.id}`, { ...values, version: tag.version }, `Saved: ${tagName(tag)}.`)
    });
  }
  const tagHistory = tag => historyOf(`/api/tags/${tag.id}`, tag, (key, value) => (
    { truck_id: ['Truck', truckName(value)], outside: ['Outside the business', value ? 'yes' : 'no'], removed: ['Deleted', value ? 'yes' : 'no'], vehicle: ['Vehicle', value || 'not known'], tag: ['Tag ID', value] })[key]);
  const setRemoved = (tag, removed, message) => () => store('PUT', `/api/tags/${tag.id}/removed`, { removed, version: tag.version }, message);
  function deleteTag(tag) {
    openForm({
      title: 'Delete this tag?', action: 'Delete tag',
      fields: [el('p', {}, `${tagName(tag)}. ${tag.count ? 'Its tolls stay counted. ' : ''}You can restore it later.`)],
      save: setRemoved(tag, true, `Deleted: ${tagName(tag)}.`)
    });
  }
  function restoreTag(tag) {
    openForm({
      title: tagName(tag), action: 'Restore tag',
      fields: [el('p', { className: 'mute' }, `Tag ending ${tag.tag.slice(-6)}, ${count(tag.count, 'toll')}, ${rupees(tag.total)}. ${heldBy(tag)}.`)],
      extra: tagHistory(tag), save: setRemoved(tag, false, `Restored: ${tagName(tag)}.`)
    });
  }

  function upload() {
    const file = textField('Statement file (CSV)', 'file', '', { type: 'file', accept: '.csv,text/csv' });
    openForm({
      title: 'Upload FASTag statement',
      fields: [file, el('p', { className: 'mute' }, 'From IDFC FIRSTforward. Dates may overlap.')],
      save: async () => {
        const chosen = box(file, 'file').files[0];
        if (!chosen) throw new Error('Choose the statement file.');
        await store('POST', '/api/statements', { csv: await chosen.text() }, ({ tolls, topUps, unclear, skipped }) => tolls + topUps + unclear
          ? `Statement uploaded: ${count(tolls, 'new toll')}, ${count(topUps, 'new top-up')}${unclear ? `, ${count(unclear, 'row')} to look at` : ''}. ${skipped ? `${skipped} already saved.` : ''}`
          : `Nothing new: ${skipped === 1 ? 'the only entry was' : `all ${skipped} entries were`} already saved.`);
      }
    });
  }

  /** Opens what a link from Needs review is about. */
  async function openLink(link) {
    const id = Number(link.get('toll')), tag = tagOf(Number(link.get('tag')));
    if (link.has('upload')) upload();
    else if (tag) editTag(tag);
    else if (unclear().some(t => t.id === id)) decide(unclear().find(t => t.id === id));
    else if (id) { const tolls = questions().find(q => q.some(t => t.id === id)) ?? await api('GET', `/api/tolls/${id}/tolls`); if (tolls.length) place(tolls); }
  }
  const waiting = () => checkRows().length + data.tags.filter(t => !t.removed && unplaced(t) && t.count).length;
  return { refresh, upload, openLink, waiting, card: el('section', { className: 'card wide' }, el('h2', {}, 'FASTag'), upTo, list) };
}
