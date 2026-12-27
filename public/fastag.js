// FASTag: tolls, tags and statements.
import { api, box, cards, choiceField, count, dateTime, dayName, el, from, historyOf, line, linkLine, openDetails, openForm, pill, reasonField, route, rows, rupees, selectField, shortDay, textField, underForm, warn } from './page.js';

const KIND = { toll: 'Toll', adjustment: 'Toll, charged later', refund: 'Refund', unclear: 'Not decided', ignored: 'Not a cost' };
const CHECK = { change: 'Close to a trip change', none: 'Not on any trip', moved: 'Trip dates changed' };

/** `store` saves an entry and reloads the page. `load` takes the answer of /api/fastag. */
export function fastagForms(store) {
  let data;
  const load = answer => { data = answer; };
  const truckName = id => data.trucks.find(t => t.id === id)?.name ?? 'no truck', tripOf = id => data.trips.find(t => t.id === id), tagOf = id => data.tags.find(t => t.id === id);
  const placeName = (tripId, truckId) => tripId === null ? `${truckName(truckId)}'s own cost` : routeOf(tripId);
  const routeOf = id => tripOf(id) ? route(tripOf(id)) : 'a deleted trip';
  const total = list => rupees(list.reduce((sum, r) => sum + (r.total ?? r.cost), 0));
  const days = tolls => [...new Set([tolls[0], tolls.at(-1)].map(t => shortDay(t.at)))].join(' to ');
  const heldBy = tag => tag.outside ? 'Outside the business' : tag.truck_id ? truckName(tag.truck_id) : 'Available';
  const tagName = tag => tag.vehicle || `Tag ending ${tag.tag.slice(-6)}`;
  const unplaced = tag => !tag.truck_id && !tag.outside;
  const kept = () => data.tags.filter(t => !t.removed), asked = () => kept().filter(t => unplaced(t) && t.count);
  const onTrips = () => data.trips.map(trip => ({ trip, tolls: data.totals.find(p => p.trip_id === trip.id) })).filter(x => x.tolls);

  /** The FASTag part of the Expenses page. */
  const view = () => el('div', { className: 'half' },
    el('section', { className: 'box' }, el('h2', {}, 'Statement'), data.statement ? cards([
      data.balance === null ? ['Top-ups', data.topUps.total, 'Not a cost'] : ['FASTag balance', data.balance], ['Uploaded up to', dayName(data.statement.covers_to), timeOf(data.statement.covers_to)]], 'lead') : el('p', { className: 'quiet' }, 'No statement uploaded yet.')),
    el('section', { className: 'box' }, el('h2', {}, 'Tolls'), rows([
      linkLine('FASTag for trucks', null, total(data.totals), trucksWindow),
      linkLine('FASTag for trips', checkRows().length > 0 && warn(`${checkRows().length} to check`), total(onTrips().map(x => x.tolls)), tripsWindow),
      linkLine('Tags', asked().length > 0 && warn(`${count(asked().length, 'tag')} to assign`), String(kept().length), tagsWindow)])));
  const timeOf = at => dateTime(at).split(', ').at(-1);
  function trucksWindow() {
    openDetails('FASTag for trucks', rows(data.trucks.map(truck => {
      const places = data.totals.filter(p => p.truck_id === truck.id), own = places.filter(p => p.trip_id === null && !p.before_start), before = places.filter(p => p.before_start), tagged = data.tags.some(t => t.truck_id === truck.id && !t.removed);
      const small = [count(places.reduce((sum, p) => sum + p.count, 0), 'toll'), own.length && `${total(own)} not on a trip`, before.length && `${total(before)} before start`, !tagged && 'no tag yet'].filter(Boolean).join(', ');
      return line(truck.name, small, total(places), () => from(trucksWindow, () => showTolls(truck.name, `/api/trucks/${truck.id}/tolls`, true)));
    })));
  }
  function tripsWindow() {
    openDetails('FASTag for trips', rows([...checkRows(),
      ...onTrips().map(({ trip, tolls }) => line(route(trip), `${truckName(trip.truck_id)}, ${dayName(trip.started_at)}, ${count(tolls.count, 'toll')}`, rupees(tolls.total), () => from(tripsWindow, () => showTolls(route(trip), `/api/trips/${trip.id}/tolls`)))),
      ...data.notCosts.map(t => line(t.wording, `${shortDay(t.at)}, not a cost`, rupees(t.amount), () => from(tripsWindow, () => decide(t), true)))], 'No tolls yet.', 20));
  }
  function tagsWindow() {
    const order = t => unplaced(t) ? t.count ? 0 : 1 : t.outside ? 3 : 2, deleted = data.tags.filter(t => t.removed), open = run => () => from(tagsWindow, run, true);
    openDetails('Tags',
      rows(kept().sort((a, b) => order(a) - order(b) || (a.truck_id ?? 0) - (b.truck_id ?? 0)).map(tag => line(tagName(tag),
        [[tag.vehicle && `Tag ending ${tag.tag.slice(-6)}`, tag.count ? `${count(tag.count, 'toll')}, ${rupees(tag.total)}` : 'no tolls yet'].filter(Boolean).join(', '), unplaced(tag) && tag.count > 0 && warn('Whose tag is this?')], heldBy(tag), open(() => editTag(tag)))), 'No tags yet.'),
      el('div', { className: 'does' }, pill('Add tag', open(addTag), 'go')),
      deleted.length > 0 && el('h3', {}, 'Deleted tags'), deleted.length > 0 && rows(deleted.map(tag => line(tagName(tag), heldBy(tag), 'Restore', open(() => restoreTag(tag))))));
  }

  /** The tolls a person has to settle. Those that belong together are one question. */
  const questions = () => data.questions.map(ids => ids.map(id => data.toCheck.find(t => t.id === id)));
  const unclear = () => data.toCheck.filter(t => t.kind === 'unclear');
  const checkRows = () => [
    ...unclear().map(t => line(t.wording, [warn('What is this?'), `${tagOf(t.fastag_id)?.vehicle ?? 'No vehicle'}, ${dateTime(t.at)}`], rupees(t.amount), () => from(tripsWindow, () => decide(t), true))),
    ...questions().map(tolls => { const [t] = tolls; return t.to_check === 'change' ? line(t.plaza ?? KIND[t.kind], [warn(CHECK.change), `${truckName(t.truck_id)}, ${dateTime(t.at)}`], rupees(t.cost), () => from(tripsWindow, () => place(tolls), true))
      : line(`${truckName(t.truck_id)}, ${days(tolls)}`, [warn(CHECK[t.to_check]), count(tolls.length, 'toll')], total(tolls), () => from(tripsWindow, () => place(tolls), true)); })
  ];
  const tollLine = (t, onclick, withTrip) => line(t.plaza ?? t.wording,
    [`${dateTime(t.at)}${t.kind === 'toll' ? '' : `, ${KIND[t.kind].toLowerCase()}`}${withTrip ? `, ${t.before_start ? 'before start' : t.trip_id === null ? 'not on a trip' : route(tripOf(t.trip_id))}` : ''}`, t.to_check && warn(CHECK[t.to_check])], rupees(t.cost), onclick);
  async function showTolls(title, path, withTrip) {
    const list = el('div', {}, el('p', { className: 'quiet' }, 'Loading.'));
    openDetails(title, list);
    try { list.replaceChildren(rows((await api('GET', path)).map(t => tollLine(t, t.truck_id && !t.before_start ? () => place([t]) : t.unfamiliar ? () => decide(t) : null, withTrip)), 'No tolls yet.', 10)); }
    catch (e) { list.replaceChildren(el('p', { className: 'error' }, e.message)); }
  }

  /** Asks which trip one or more tolls of the same truck belong to. */
  function place(tolls) {
    const [first] = tolls, truck = truckName(first.truck_id), several = tolls.length > 1;
    const now = first.to_check === 'moved' ? first.auto_trip_id ?? 'truck' : first.trip_id ?? (first.settled || first.to_check === 'none' ? 'truck' : '');
    openForm({
      title: several ? `${count(tolls.length, 'toll')}, ${total(tolls)}` : `${first.plaza ?? KIND[first.kind]}, ${rupees(first.cost)}`,
      fields: [
        el('p', {}, `${truck}, ${several ? days(tolls) : dateTime(first.at)}.${first.to_check ? ` ${CHECK[first.to_check]}.` : ''}`),
        first.to_check === 'moved' && el('p', {}, `Now: ${placeName(first.trip_id, first.truck_id)}. By time: ${first.auto_trip_id === null ? 'no trip' : route(tripOf(first.auto_trip_id))}.`),
        selectField(several ? 'Where do they belong?' : 'Where does it belong?', 'place', [['', 'Choose'], ['truck', `No trip: ${truck}'s own cost`], ...data.trips.filter(t => t.truck_id === first.truck_id)
          .map(t => [t.id, `${route(t)}, ${shortDay(t.started_at)}${t.ended_at ? ` to ${shortDay(t.ended_at)}` : ', still running'}`])], now),
        first.to_check === 'none' && el('p', {}, 'Trip missing? Add it with New trip, and this settles by itself.')
      ],
      extra: several ? rows(tolls.map(t => tollLine(t, () => place([t]))), '', 10) : underForm(
        first.unfamiliar && pill('Change what this is', () => decide(first)), tollHistory(first)),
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
    const update = () => { truck.hidden = toll.fastag_id !== null || ['ignored', ''].includes(box(kind, 'kind').value); };
    kind.addEventListener('input', update);
    update();
    openForm({
      title: `${toll.wording}, ${rupees(toll.amount)}`,
      fields: [el('p', {}, `${tagOf(toll.fastag_id)?.vehicle ?? 'No vehicle'}, ${dateTime(toll.at)}.`), kind, truck],
      extra: tollHistory(toll),
      save: values => store('PUT', `/api/tolls/${toll.id}/kind`, { ...values, version: toll.version }, 'Saved.')
    });
  }

  const ownerField = (first, value) => selectField('Who does it belong to?', 'belongs', [first, ...data.trucks.map(t => [t.id, t.name]), ['outside', 'Outside the business']], value);
  const FREE = ['none', 'Available'];

  function addTag() {
    openForm({
      title: 'Add tag',
      fields: [textField('Tag ID', 'tag'), el('p', {}, 'Only for a new tag. Tags in a statement are added by themselves.'), ownerField(FREE, 'none')],
      save: values => store('POST', '/api/tags', values, 'Tag added.')
    });
  }

  function editTag(tag) {
    openForm({
      title: tagName(tag),
      fields: [
        el('p', {}, `Tag ending ${tag.tag.slice(-6)}, ${count(tag.count, 'toll')}, ${rupees(tag.total)}.`),
        ownerField(tag.count ? ['', 'Choose'] : FREE, tag.outside ? 'outside' : tag.truck_id ?? (tag.count ? '' : 'none')),
        tag.count > 0 && el('p', {}, 'Its old tolls move too.'), reasonField()
      ],
      extra: underForm(
        el('div', { className: 'do' }, tag.count > 0 && pill('See its tolls', () => showTolls(tagName(tag), `/api/tags/${tag.id}/tolls`)), pill('Delete tag', () => deleteTag(tag), 'danger')),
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
      fields: [el('p', {}, `Tag ending ${tag.tag.slice(-6)}, ${count(tag.count, 'toll')}, ${rupees(tag.total)}. ${heldBy(tag)}.`)],
      extra: tagHistory(tag), save: setRemoved(tag, false, `Restored: ${tagName(tag)}.`)
    });
  }

  function upload() {
    const file = textField('Statement file (CSV)', 'file', '', { type: 'file', accept: '.csv,text/csv' });
    openForm({
      title: 'Upload FASTag statement',
      fields: [file, el('p', {}, 'From IDFC FIRSTforward. Dates may overlap.')],
      save: async () => {
        const chosen = box(file, 'file').files[0];
        if (!chosen) throw new Error('Choose the statement file.');
        await store('POST', '/api/statements', { csv: await chosen.text() }, ({ tolls, topUps, unclear, skipped }) => tolls + topUps + unclear
          ? `Statement uploaded: ${count(tolls, 'new toll')}, ${count(topUps, 'new top-up')}${unclear ? `, ${count(unclear, 'row')} to look at` : ''}. ${skipped ? `${skipped} already saved.` : ''}`
          : `Nothing new: ${skipped === 1 ? 'the only entry was' : `all ${skipped} entries were`} already saved.`);
      }
    });
  }

  /** Opens what a link from To review is about. */
  async function openLink(link) {
    const id = Number(link.get('toll')), tag = tagOf(Number(link.get('tag')));
    if (link.has('upload')) upload();
    else if (tag) editTag(tag);
    else if (unclear().some(t => t.id === id)) decide(unclear().find(t => t.id === id));
    else if (id) { const tolls = questions().find(q => q.some(t => t.id === id)) ?? await api('GET', `/api/tolls/${id}/tolls`); if (tolls.length) place(tolls); }
  }
  return { load, view, upload, openLink, waiting: () => checkRows().length + asked().length };
}
