import { api, count, dateTime, el, firstFew, folder, historyOf, openDetails, openForm, reasonField, route, row, rupees, selectField, shortDay, textField, choiceField, box, warn } from './page.js';

const KIND = { toll: 'Toll', adjustment: 'Toll, charged later', refund: 'Refund', unclear: 'Not decided', ignored: 'Not a cost' };
const CHECK = { change: 'Close to a trip change', none: 'Not on any trip', moved: 'The trips changed since this was settled' };

/** The FASTag part of the Expenses page. `store` saves an entry and reloads the page. */
export function fastagCard(store) {
  const list = el('div'), upTo = el('p', { className: 'pad mute' });
  let data;
  const truckName = id => data.trucks.find(t => t.id === id)?.name ?? 'no truck', tripOf = id => data.trips.find(t => t.id === id), tagOf = id => data.tags.find(t => t.id === id);
  const placeName = (tripId, truckId) => tripId === null ? `${truckName(truckId)}'s own cost` : route(tripOf(tripId));
  const total = rows => rupees(rows.reduce((sum, r) => sum + (r.total ?? r.cost), 0));
  const days = tolls => [...new Set([tolls[0], tolls.at(-1)].map(t => shortDay(t.at)))].join(' to ');
  const lineTo = (name, small, figure, onclick, warning) => el('button', { className: 'line', onclick }, el('span', {}, name, el('small', {}, small), warning && warn(warning)), el('span', {}, figure));
  const heldBy = tag => tag.outside ? 'Outside the business' : tag.truck_id ? truckName(tag.truck_id) : 'Not known';

  async function refresh() {
    data = await api('GET', '/api/fastag');
    upTo.textContent = data.statement ? `Uploaded up to ${dateTime(data.statement.covers_to)}.` : 'No statement uploaded yet.';
    const fold = folder(list), trucks = data.trucks.map(t => ({ ...t, places: data.totals.filter(p => p.truck_id === t.id) })).filter(t => t.places.length);
    const outside = data.tags.filter(t => t.outside), unknown = data.tags.filter(t => !t.outside && !t.truck_id), checks = checkRows(unknown);
    list.replaceChildren(...(data.statement ? [
      fold('check', 'To check', checks.length ? 'Tap one to settle it' : null, String(checks.length), checks.length ? checks : [el('p', { className: 'pad mute' }, 'Nothing to check.')]),
      fold('trucks', 'Tolls by truck', null, total(data.totals), trucks.map(t => fold(`truck ${t.id}`, t.name, null, total(t.places), placeRows(t)))),
      fold('outside', 'Outside the business', 'Not in any truck\'s profit', total(outside), outside.map(tag => lineTo(tag.vehicle, count(tag.count, 'toll'), rupees(tag.total), () => showTolls(tag.vehicle, `/api/tags/${tag.id}/tolls`)))),
      fold('other', 'Top-ups', 'Money moved into FASTag, not a cost', rupees(data.topUps.total), [
        el('p', { className: 'pad mute' }, `${count(data.topUps.count, 'top-up')}.`),
        ...data.notCosts.map(t => lineTo(t.wording, `${shortDay(t.at)}, not a cost`, rupees(t.amount), () => decide(t)))]),
      fold('tags', 'Tags and trucks', null, String(data.tags.length), data.tags.map(tag => lineTo(tag.vehicle, `Tag ending ${tag.tag.slice(-6)}`, heldBy(tag), () => editTag(tag))))
    ] : []));
  }
  /** Everything a person has to settle. Tolls between the same two trips are one question. */
  function checkRows(unknown) {
    const open = data.toCheck.filter(t => t.kind !== 'unclear'), near = open.filter(t => t.to_check === 'change');
    const tripBefore = toll => data.trips.find(t => t.truck_id === toll.truck_id && t.started_at <= toll.at); // trips come newest first
    const together = Map.groupBy(open.filter(t => t.to_check !== 'change'), t => [t.to_check, t.truck_id, ...(t.to_check === 'none' ? [tripBefore(t)?.id] : [t.trip_id, t.auto_trip_id])].join(' '));
    return [
      ...unknown.map(tag => row(tag.vehicle, [warn('Is this one of your trucks?'), count(tag.count, 'toll')], rupees(tag.total), () => editTag(tag))),
      ...data.toCheck.filter(t => t.kind === 'unclear').map(t => row(t.wording, [warn('What is this?'), `${tagOf(t.fastag_id)?.vehicle ?? 'No vehicle'}, ${dateTime(t.at)}`], rupees(t.amount), () => decide(t))),
      ...near.map(t => row(t.plaza ?? KIND[t.kind], [warn(CHECK.change), `${truckName(t.truck_id)}, ${dateTime(t.at)}`], rupees(t.cost), () => place([t]))),
      ...[...together.values()].map(tolls => row(`${truckName(tolls[0].truck_id)}, ${days(tolls)}`, [warn(CHECK[tolls[0].to_check]), count(tolls.length, 'toll')], total(tolls), () => place(tolls)))
    ];
  }
  const placeRows = truck => truck.places
    .map(p => ({ ...p, trip: tripOf(p.trip_id) })).sort((a, b) => (b.trip?.started_at ?? '').localeCompare(a.trip?.started_at ?? '')) // tolls without a trip come last
    .map(p => lineTo(p.trip ? route(p.trip) : 'Not on a trip', `${p.trip ? `${shortDay(p.trip.started_at)}, ` : ''}${count(p.count, 'toll')}`, rupees(p.total),
      () => showTolls(`${truck.name}: ${p.trip ? route(p.trip) : 'not on a trip'}`, p.trip ? `/api/trips/${p.trip_id}/tolls` : `/api/trucks/${truck.id}/tolls`)));

  const tollLine = (t, onclick) => el(onclick ? 'button' : 'div', { className: 'line', ...(onclick && { type: 'button', onclick }) }, el('span', {}, t.plaza ?? t.wording,
    el('small', {}, `${dateTime(t.at)}${t.kind === 'toll' ? '' : `, ${KIND[t.kind].toLowerCase()}`}`), t.to_check ? warn(CHECK[t.to_check]) : null), el('span', {}, rupees(t.cost)));
  async function showTolls(title, path) {
    const lines = el('div', {}, el('p', { className: 'pad mute' }, 'Loading.'));
    openDetails(title, lines);
    try { lines.replaceChildren(...firstFew((await api('GET', path)).map(t => tollLine(t, t.truck_id ? () => place([t]) : t.unfamiliar ? () => decide(t) : null)))); }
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
        first.to_check === 'moved' && el('p', { className: 'mute' }, `Now counted as: ${placeName(first.trip_id, first.truck_id)}. By the times, it is ${first.auto_trip_id === null ? 'on no trip' : `on ${route(tripOf(first.auto_trip_id))}`}.`),
        selectField(several ? 'Where do they belong?' : 'Where does it belong?', 'place', [['', 'Choose'], ['truck', `No trip: ${truck}'s own cost`], ...data.trips.filter(t => t.truck_id === first.truck_id)
          .map(t => [t.id, `${route(t)}, ${shortDay(t.started_at)}${t.ended_at ? ` to ${shortDay(t.ended_at)}` : ', still running'}`])], now),
        first.to_check === 'none' && el('p', { className: 'mute' }, `If a trip is missing, add it in Trips first. ${several ? 'The tolls move' : 'The toll moves'} to it without you.`)
      ],
      extra: several ? el('div', {}, ...firstFew(tolls.map(t => tollLine(t, () => place([t]))))) : el('div', { className: 'fields' },
        first.unfamiliar && el('button', { type: 'button', onclick: () => decide(first) }, 'Change what this is'), tollHistory(first)),
      save: values => store('POST', '/api/tolls/place', { ids: tolls.map(t => t.id), place: values.place, version: Math.max(...tolls.map(t => t.version)) }, `${several ? `${count(tolls.length, 'toll')} saved` : 'Toll saved'}: ${placeName(values.place === 'truck' ? null : Number(values.place), first.truck_id)}.`)
    });
  }
  const tollHistory = toll => historyOf(`/api/tolls/${toll.id}`, toll, (key, value, then) => ({
    kind: () => ['Kind', KIND[value]], truck_id: () => ['Truck', truckName(value)], trip_id: () => ['Belongs to', then.truck_id ? placeName(value, then.truck_id) : 'no truck'],
    auto_trip_id: () => ['By its time', value === null ? 'on no trip' : route(tripOf(value))], to_check: () => ['Needs a check', CHECK[value]?.toLowerCase() ?? 'no'], settled: () => ['Settled by a person', value ? 'yes' : 'no']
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
      fields: [el('p', { className: 'mute' }, `${tagOf(toll.fastag_id)?.vehicle ?? 'No vehicle'}, ${dateTime(toll.at)}. The app has not seen this wording before. A refund lowers the toll cost.`), kind, truck],
      extra: tollHistory(toll),
      save: values => store('PUT', `/api/tolls/${toll.id}/kind`, { ...values, version: toll.version }, 'Saved.')
    });
  }

  function editTag(tag) {
    openForm({
      title: tag.vehicle,
      fields: [
        el('p', { className: 'mute' }, `Tag ending ${tag.tag.slice(-6)}, ${count(tag.count, 'toll')}, ${rupees(tag.total)}.`),
        selectField('Who does it belong to?', 'belongs', [['', 'Choose'], ...data.trucks.map(t => [t.id, t.name]), ['outside', 'Outside the business']], tag.outside ? 'outside' : tag.truck_id),
        el('p', { className: 'mute' }, 'All its tolls move with it.'), reasonField()
      ],
      extra: historyOf(`/api/tags/${tag.id}`, tag, (key, value) => ({ truck_id: ['Truck', truckName(value)], outside: ['Outside the business', value ? 'yes' : 'no'] })[key]),
      save: values => store('PUT', `/api/tags/${tag.id}`, { ...values, version: tag.version }, `Saved: ${tag.vehicle}.`)
    });
  }

  function upload() {
    const file = textField('Statement file (CSV)', 'file', '', { type: 'file', accept: '.csv,text/csv' });
    openForm({
      title: 'Upload FASTag statement',
      fields: [file, el('p', { className: 'mute' }, 'Download it from IDFC FIRSTforward and choose it here as it is. Tolls already saved are skipped, so the dates may overlap.')],
      save: async () => {
        const chosen = box(file, 'file').files[0];
        if (!chosen) throw new Error('Choose the statement file.');
        await store('POST', '/api/statements', { csv: await chosen.text() }, ({ tolls, topUps, unclear, skipped }) => tolls + topUps + unclear
          ? `Statement uploaded: ${count(tolls, 'new toll')}, ${count(topUps, 'new top-up')}${unclear ? `, ${count(unclear, 'row')} to look at` : ''}. ${skipped ? `${skipped} already saved.` : ''}`
          : `Nothing new: ${skipped === 1 ? 'the only entry was' : `all ${skipped} entries were`} already saved.`);
      }
    });
  }

  return { refresh, upload, card: el('section', { className: 'card' }, el('h2', {}, 'FASTag tolls'), upTo, list) };
}
