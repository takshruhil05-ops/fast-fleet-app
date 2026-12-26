import { RED_DAYS, REMIND_DAYS } from './paper-rules.js';
import { dayField, el, folder, historyOf, moneyField, moreFields, openForm, reasonField, row, selectField, shortDay, textField, tickField, today, underForm, warn } from './page.js';

/** The truck papers on the Settings page. `store` saves an entry and reloads the page. */
export function papersCard(store) {
  const list = el('div');
  let papers = [], trucks = [];
  const truckName = id => trucks.find(t => t.id === id).name;
  const expiry = p => !p.active ? 'Off' : !p.expires_on ? 'No date' : `${p.state === 'expired' ? 'Expired' : 'Expires'} ${shortDay(p.expires_on)}`;

  function refresh(data) {
    ({ papers, trucks } = data);
    const fold = folder(list);
    list.replaceChildren(...trucks.map(t => {
      const own = papers.filter(p => p.truck_id === t.id), due = own.filter(p => p.state).length;
      return fold(`papers-${t.id}`, t.name, due ? warn(`${due} to renew`) : null, '', own.map(p => row(p.name, [p.state && p.state !== 'soon' ? warn(expiry(p)) : expiry(p)], el('span', { className: 'edit' }, 'Edit'), () => edit(p))));
    }));
    if (!trucks.length) list.append(el('p', { className: 'pad mute' }, 'Add your trucks first.'));
  }

  function edit(p) {
    const own = !p || p.kind === 'other', days = (label, name, value) => textField(label, name, String(value), { inputMode: 'numeric', maxLength: 3 });
    openForm({
      title: p ? `${p.name}, ${truckName(p.truck_id)}` : 'Add paper',
      fields: [
        p?.active && p.expires_on && el('button', { type: 'button', className: 'go', onclick: () => renew(p) }, 'Renewed'),
        !p && selectField('Truck', 'truckId', [['', 'Choose'], ...trucks.map(t => [t.id, t.name])], ''),
        own && textField('Which paper?', 'what', p?.what ?? '', p ? {} : { placeholder: 'Such as driver\'s licence' }),
        dayField('Expires on', 'expiresOn', p?.expires_on, { max: '' }), tickField('Remind me', 'active', p?.active ?? true),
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
      fields: [dayField('New expiry date', 'expiresOn', '', { max: '' }), moneyField('Cost (optional)', 'cost', ''), dayField('Renewed on', 'renewedOn', today())],
      save: values => store('POST', `/api/papers/${p.id}/renew`, { ...values, version: p.version }, `${p.name} renewed.`)
    });
  }

  return {
    refresh,
    /** Opens the form a reminder on Home links to. */
    renewById: id => { const p = papers.find(x => x.id === id); if (p) renew(p); },
    card: el('section', { className: 'card' }, el('h2', {}, 'Truck papers'), list, el('div', { className: 'pad' }, el('button', { onclick: () => edit() }, 'Add paper')))
  };
}
