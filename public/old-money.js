import { choiceField, dayField, deleteButton, el, historyOf, moneyField, openDetails, openForm, reasonField, rupees, selectField, shortDay, textField, today, typed, underForm } from './page.js';
import { SOURCES } from './trip-money.js';

const WORDS = {
  freight: { title: 'Old freight', what: 'Which load? (optional)', paid: 'Freight received', through: [['bank', 'Bank'], ['driver', 'Driver']], by: 'Received by', on: 'Received on' },
  bill: { title: 'Old bill', what: 'What is it for?', paid: 'Pay the rest', through: [['bank', 'Business'], ['driver', 'Driver']], by: 'Paid by', on: 'Paid on' }
};

/** Freight and bills from before the start, for every page that shows them. `store` saves an entry and reloads the page; `drivers` gives the page's drivers. */
export function oldMoney(store, drivers) {
  const driverName = id => id == null ? 'none' : drivers().find(d => d.id === id)?.name ?? 'an unknown driver';

  function details(m) {
    const words = WORDS[m.kind], line = (label, amount, small, total) => el('div', { className: total ? 'line total' : 'line' }, el('span', {}, label, small && el('small', {}, small)), el('span', {}, rupees(amount)));
    openDetails(m.name,
      el('p', { className: 'pad mute' }, [words.title, m.source !== m.name && m.source, m.due_on && `due ${shortDay(m.due_on)}`].filter(Boolean).join(', ')),
      line('Unpaid at the start', m.amount),
      ...m.payments.map(p => el('button', { className: 'line', onclick: () => pay(m, p) }, el('span', {}, m.kind === 'freight' ? 'Received' : 'Paid', el('small', {}, `${p.driver_id === null ? words.through[0][1] : driverName(p.driver_id)}, ${shortDay(p.paid_on)}`)),
        el('span', {}, rupees(-p.amount), ' ', el('span', { className: 'edit' }, 'Edit')))),
      m.written_off ? line('Will never come', -m.written_off, m.write_off_reason) : null,
      line(m.kind === 'freight' ? 'Still due' : 'Left to pay', m.left, null, true),
      el('div', { className: 'pad acts' },
        m.left > 0 && el('button', { className: 'go', onclick: () => pay(m) }, words.paid),
        m.left > 0 && m.kind === 'freight' && el('button', { onclick: () => writeOff(m) }, 'Will never come'),
        el('button', { onclick: () => edit(m) }, 'Edit')));
  }

  /** Without `m`, adds one of this kind. */
  function edit(m, kind = m.kind) {
    const words = WORDS[kind];
    openForm({
      title: m ? `Edit ${words.title.toLowerCase()}` : words.title,
      fields: [
        kind === 'freight' && choiceField('Load from', 'source', SOURCES.map(s => [s, s]), m?.source),
        textField(words.what, 'what', m?.what ?? '', { maxLength: 200, ...(kind === 'freight' && { placeholder: 'Such as Delhi to Jaipur' }) }),
        moneyField('Unpaid at the start', 'amount', typed(m?.amount)), dayField('Due on (optional)', 'dueOn', m?.due_on, { max: '' }),
        m?.written_off && moneyField('Will never come', 'writtenOff', typed(m.written_off)), m && reasonField()
      ],
      extra: m && underForm(deleteButton(`${words.title.toLowerCase()}, ${rupees(m.amount)}`, `/api/old-money/${m.id}`, store, m.payments.length ? 'Also deletes its payments.' : ''), historyOf(`/api/old-money/${m.id}`, m, (key, value) => ({
        kind: () => ['Kind', WORDS[value].title], what: () => [kind === 'freight' ? 'Load' : 'What for', value ?? 'not set'], source: () => ['Load from', value ?? 'none'], amount: () => ['Unpaid at the start', rupees(value)], due_on: () => ['Due on', value ? shortDay(value) : 'not set'],
        written_off: () => ['Will never come', rupees(value)], write_off_reason: () => ['Why it will never come', value ?? 'none']
      })[key]())),
      save: values => store(m ? 'PUT' : 'POST', `/api/old-money${m ? `/${m.id}` : ''}`, { ...values, kind, version: m?.version }, `${words.title} saved.`)
    });
  }

  function pay(m, payment) {
    const words = WORDS[m.kind], by = choiceField(words.by, 'by', words.through, payment?.driver_id ? 'driver' : 'bank');
    const driver = selectField('Which driver?', 'driverId', [['', 'Choose'], ...drivers().map(d => [d.id, d.name])], payment?.driver_id);
    const update = () => { driver.hidden = by.querySelector(':checked').value !== 'driver'; };
    by.addEventListener('input', update);
    update();
    openForm({
      title: payment ? 'Edit payment' : `${m.kind === 'freight' ? 'Freight received' : 'Pay'}: ${m.name}`,
      fields: [moneyField(m.kind === 'freight' ? 'Amount received' : 'Amount paid', 'amount', typed(payment ? payment.amount : m.left)), by, driver, dayField(words.on, 'paidOn', payment?.paid_on ?? today()), payment && reasonField()],
      extra: payment && underForm(deleteButton(`payment, ${rupees(payment.amount)}`, `/api/old-payments/${payment.id}`, store), historyOf(`/api/old-payments/${payment.id}`, payment, (key, value) => ({
        amount: () => ['Amount', rupees(value)], driver_id: () => ['Driver', driverName(value)], paid_on: () => [words.on, shortDay(value)], old_money_id: () => ['For', m.name]
      })[key]())),
      save: values => store(payment ? 'PUT' : 'POST', `/api/old-payments${payment ? `/${payment.id}` : ''}`, { ...values, oldMoneyId: String(m.id), version: payment?.version }, `${m.kind === 'freight' ? 'Freight received is saved' : 'Payment saved'}: ${m.name}.`)
    });
  }

  function writeOff(m) {
    openForm({
      title: `${rupees(m.left)} will never come`, fields: [textField('Reason', 'why', '', { maxLength: 300 })],
      save: values => store('POST', `/api/old-money/${m.id}/write-off`, values, `Written off: ${rupees(m.left)}.`)
    });
  }
  return { details, edit, pay };
}
