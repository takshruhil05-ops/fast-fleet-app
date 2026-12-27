// Truck papers and their renewals, on the Settings page.
import { RED_DAYS, REMIND_DAYS } from './paper-rules.js';
import { dayField, from, historyOf, line, linkLine, moneyField, moreFields, openDetails, openForm, pill, reasonField, rows, selectField, shortDay, textField, tickField, today, underForm, warn } from './page.js';

/** `store` saves an entry and reloads the page. `load` takes the answer of /api/papers. */
export function paperForms(store) {
  let papers = [], trucks = [];
  const load = data => { ({ papers, trucks } = data); };
  const truckName = id => trucks.find(t => t.id === id).name, due = () => papers.filter(p => p.state);
  const expiry = p => !p.active ? 'Reminder off' : !p.expires_on ? 'No date' : `${p.state === 'expired' ? 'Expired' : 'Ends'} ${shortDay(p.expires_on)}`, isBad = p => p.state && p.state !== 'soon';

  /** One row for each truck, naming what is due. */
  const list = () => trucks.map(t => {
    const own = due().filter(p => p.truck_id === t.id), text = own.map(p => `${p.name} ${p.state === 'expired' ? 'expired' : 'ends'} ${shortDay(p.expires_on)}`).join(', ');
    return linkLine(t.name, own.some(isBad) ? warn(text) : text || 'Nothing due', '', () => ofTruck(t.id));
  });
  const ofTruck = id => openDetails(`${truckName(id)} papers`, rows(papers.filter(p => p.truck_id === id).map(p => line(p.name, isBad(p) ? warn(expiry(p)) : expiry(p), 'Edit', () => from(() => ofTruck(id), () => edit(p), true)))));

  function edit(p) {
    const own = !p || p.kind === 'other', days = (label, name, value) => textField(label, name, String(value), { inputMode: 'numeric', maxLength: 3 });
    openForm({
      title: p ? `${p.name}, ${truckName(p.truck_id)}` : 'Add paper',
      fields: [
        p?.active && p.expires_on && pill('Renewed', () => renew(p)),
        !p && selectField('Truck', 'truckId', [['', 'Choose'], ...trucks.map(t => [t.id, t.name])], ''),
        own && textField('Which paper?', 'what', p?.what ?? '', p ? {} : { placeholder: 'Such as driver\'s licence' }),
        dayField('Ends on', 'expiresOn', p?.expires_on, { max: '' }), tickField('Remind me', 'active', p?.active ?? true),
        moreFields(days('Remind this many days before', 'remindDays', p?.remind_days ?? REMIND_DAYS), days('Turn red this many days before', 'redDays', p?.red_days ?? RED_DAYS), p?.id && reasonField())
      ],
      extra: p?.id && underForm(historyOf(`/api/papers/${p.id}`, p, (key, value) => ({
        what: ['Paper', value], expires_on: ['Expires on', value ? shortDay(value) : 'no date'], active: ['Remind me', value ? 'yes' : 'no'], remind_days: ['Remind', `${value} days before`], red_days: ['Turn red', `${value} days before`]
      })[key])),
      save: values => store(p?.id ? 'PUT' : 'POST', `/api/papers${p?.id ? `/${p.id}` : ''}`, { ...(p && { truckId: String(p.truck_id), kind: p.kind, version: p.version }), ...(!p && { kind: 'other' }), ...values }, 'Saved.')
    });
  }

  function renew(p) {
    openForm({
      title: `Renew ${p.name}, ${truckName(p.truck_id)}`,
      fields: [dayField('New end date', 'expiresOn', '', { max: '' }), moneyField('Cost (optional)', 'cost', ''), dayField('Renewed on', 'renewedOn', today())],
      save: values => store('POST', `/api/papers/${p.id}/renew`, { ...values, version: p.version }, `${p.name} renewed.`)
    });
  }

  return { load, list, add: () => edit(), waiting: () => due().some(isBad) ? due().length : 0, due: () => due().length, /** Opens the form a reminder on Home links to. */ renewById: id => { const p = papers.find(x => x.id === id); if (p) renew(p); } };
}
