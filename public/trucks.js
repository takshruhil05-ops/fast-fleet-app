import { truckSpending } from './cost-rules.js';
import { dayInIndia, daysSince } from './expense-rules.js';
import { allForms } from './forms.js';
import { amountOf, api, cards, count, dateTime, dayName, drawn, el, kilometres, line, LOW, menu, mileageOf, monthOf, openWide, page as current, pickOne, pill, resultCard, route, rows, rupees, saver, span, today, truckPicture, units, warn, whole } from './page.js';
import { chosenDates, datesMenu, saidDates, within } from './period.js';
import { MISSING, SMALL_REST } from './trip-money.js';

const STATE = { running: 'Running', delivered: 'Provisional', closed: 'Closed', cancelled: 'Cancelled' };
/** What a list has room for. */
const BRIEF = { diary: 'Diary total missing', tolls: 'Tolls missing', fuel: 'Fuel not known', bhatta: 'Bhatta missing', review: 'Something to check', proof: 'Proof not sent' };
const isOver = t => t.stage === 'closed' || t.stage === 'cancelled';
/** What is wrong with a trip and can be put right now. Money due and late tolls have words of their own. */
const gapsOf = t => [...t.missing.filter(name => name !== 'freight' && name !== 'wait'), ...(t.proof_late ? ['proof'] : [])];
const isLate = t => Boolean(t.due_on) && daysSince(t.due_on) > 0;
/** Each choice of past trips. The three that wait for something look at every trip, so that an old one is never hidden by the dates. */
const SIFTS = {
  all: ['All', () => true], missing: ['Missing', t => gapsOf(t).length > 0], ready: ['Ready to close', t => t.can_close], due: ['Money due', t => t.due > 0], closed: ['Closed', isOver]
};
const EVERY_DATE = ['missing', 'ready', 'due'];

export async function trucksPage() {
  const content = el('div'), { notice, store } = saver(refresh), forms = allForms(store), { trips: tripForm, fuel: fuelForm, bills, fastag } = forms;
  let trips = [], trucks = [], old = [], expenses = [], home = null;
  const show = { view: 'one', truck: null, trip: null, side: 'run', sift: 'all', only: '', tab: 'fuel' };
  const nameOf = id => tripForm.truckName(id), driverOf = truck => fuelForm.driversOf(truck.id), pastOf = () => trips.filter(t => t.stage !== 'running');

  async function refresh() {
    const [page, , spending] = await forms.load(['trips', 'fuel', 'bills']);
    ({ trips, trucks, old } = page);
    ({ expenses } = spending);
    home = null;
    draw();
  }
  /** Changes what is shown, and keeps it in the address so that reloading shows the same. */
  function go(change) { Object.assign(show, change); draw(); }
  function keepAddress() {
    const { view, truck, trip, side, sift, only } = show;
    history.replaceState(null, '', `/trips?${new URLSearchParams(view === 'one' ? { ...(truck && { truck }) } : { view, side, ...(side === 'past' && { sift, ...(only && { only }), ...(trip && { trip }) }) })}`);
  }

  // Parts of a trip
  const tripDays = t => [dayInIndia(t.started_at), t.ended_at ? dayInIndia(t.ended_at) : today()], daysOf = t => Math.max(1, Math.round((Date.parse(tripDays(t)[1]) - Date.parse(tripDays(t)[0])) / 86_400_000));
  /** The distance of the last finished trip between the same two places, either way. */
  const usualKm = t => { const same = (a, b) => a.trim().toLowerCase() === b.trim().toLowerCase(); return pastOf().find(p => p.stage !== 'cancelled' && p.fuel_km && ((same(p.from_place, t.from_place) && same(p.to_place, t.to_place)) || (same(p.from_place, t.to_place) && same(p.to_place, t.from_place))))?.fuel_km; };
  /** The line of the trip, with the truck where it is now. Without a distance there is no truck on it. */
  function road(t) {
    const km = usualKm(t), at = t.stage !== 'running' ? 100 : km && t.fuel_km != null ? Math.max(3, Math.min(96, t.fuel_km / km * 100)) : null;
    return drawn(el('div', { className: 'road' }, el('i'), at !== null && truckPicture()), { at: `${at ?? 0}%` });
  }
  const covered = t => t.fuel_km == null ? null : t.stage !== 'running' ? [kilometres(Math.round(t.fuel_km)), 'driven'] : [kilometres(Math.round(t.fuel_km)), usualKm(t) ? `of about ${kilometres(Math.round(usualKm(t)))}` : 'covered'];

  /** The button that puts right what a trip is missing: its text, and what it opens. */
  const fixOf = (t, name) => ({
      diary: ['Enter diary total', () => bills.editDiary(undefined, t)], tolls: ['Upload statement', fastag.upload], bhatta: ['Edit trip', () => tripForm.editTrip(t)], proof: ['Mark as sent', () => tripForm.proof(t, today())],
      fuel: ['before', 'odometer'].includes(t.fuel_state) ? ['Edit trip', () => tripForm.editTrip(t)] : ['Enter starting fuel', () => fuelForm.editStart(fuelForm.truckOf(t.truck_id))], review: ['Open Home', () => { location.href = '/'; }]
  })[name];
  /** Why a trip is not complete, with those buttons. */
  function gapBox(t) {
    const WORDS = {
      tolls: `FASTag statement missing for ${span(...[t.started_at, t.tolls_until].map(at => dayInIndia(at)))}`, proof: 'Delivery proof not sent', review: t.to_review.join(' '),
      fuel: { before: 'Fuel not known: began before the starting fuel', odometer: 'Fuel not known: odometer missing or too low' }[t.fuel_state] ?? 'Fuel not known: starting fuel missing'
    };
    const waits = t.missing.includes('wait') && el('div', { className: 'calm' }, el('span', {}, `Late tolls can come until ${dateTime(t.tolls_until)}`));
    return el('div', { className: 'gaps' }, ...gapsOf(t).map((name, i) => el('div', {}, el('span', { className: 'warn' }, WORDS[name] ?? MISSING[name]), pill(...fixOf(t, name), i ? '' : 'go'))), waits);
  }
  const dueWords = t => t.due_on ? isLate(t) ? `${count(daysSince(t.due_on), 'day')} overdue` : `Due ${dayName(t.due_on)}` : t.stage === 'cancelled' ? 'No due date' : t.proof_sent ? 'Delivery proof not approved' : 'Delivery proof not sent';
  const expenseCard = e => [e.what, e.amount, dayName(e.spent_on), '', () => bills.details(bills.find(e.id))];
  /** All the money of a trip as cards. A card that opens something is a button. */
  function tripMoney(t) {
    const running = t.stage === 'running', cancelled = t.stage === 'cancelled', byDriver = t.receipts.filter(r => r.received_by === 'driver').reduce((sum, r) => sum + r.amount, 0), received = t.receipts.reduce((sum, r) => sum + r.amount, 0);
    const own = t.expenses.filter(e => e.counts_in === 'trip'), ofTruck = t.expenses.filter(e => e.counts_in !== 'trip'), fuel = tripForm.fuelOf(t.truck_id), known = t.fuel_milli !== null && !(running && !t.fuel_milli);
    const costs = [
      known ? ['Fuel', t.fuel_cost, `${amountOf(Math.round(t.fuel_milli / 100) * 100, fuel)}${t.estimated ? ', estimated' : ''}`] : !running && ['Fuel', 'Not known', null, 'warn'],
      ['Tolls', t.tolls, t.toll_count ? count(t.toll_count, 'toll') : t.missing.includes('tolls') || running ? 'None uploaded yet' : null],
      !running && !cancelled && t.missing.includes('diary') && ['Diary total', 'Missing', null, 'warn', () => bills.editDiary(undefined, t)],
      ...own.map(expenseCard),
      t.bhatta !== null ? ['Driver bhatta', t.bhatta] : !running && !cancelled && ['Driver bhatta', 'Missing', null, 'warn', () => tripForm.editTrip(t)],
      t.fee > 0 && ['Platform fee', t.fee, t.fee_kept ? null : 'Paid separately'], t.written_off > 0 && ['Will never come', t.written_off, t.write_off_reason]
    ];
    return [
      cards([[cancelled ? 'Compensation' : 'Freight', cancelled ? t.compensation : t.freight, cancelled ? null : t.source], ...t.lines.map(l => [l.kind === 'extra' ? 'Extra' : 'Deduction', l.amount, l.reason, '', () => tripForm.editLine(t, l)]),
        ['Received', received, byDriver ? `${whole(byDriver)} by driver` : null, '', t.receipts.length ? () => tripForm.receipts(t) : null],
        t.due > 0 ? [running ? 'To come' : 'Still due', t.due, running ? null : isLate(t) ? warn(dueWords(t)) : dueWords(t)] : t.due < 0 && [received ? 'Extra received' : 'We owe', -t.due, null, 'warn'],
        running ? ['Costs so far', t.spent] : resultCard(t.profit, undefined, t.missing.length && !isOver(t) ? 'So far' : null)], 'lead'),
      el('h3', {}, 'Costs'), cards(costs),
      ofTruck.length > 0 && el('h3', {}, 'Truck costs, not in this trip'), ofTruck.length > 0 && cards(ofTruck.map(expenseCard)),
      !cancelled && Boolean(t.gst || t.tds) && el('h3', {}, 'Tax'), !cancelled && Boolean(t.gst || t.tds) && cards([t.gst > 0 && ['GST', t.gst], t.tds > 0 && ['TDS', t.tds]])
    ].filter(Boolean);
  }
  const moneyWindow = t => openWide('Trip money', el('p', { className: 'quiet' }, `${route(t)}, ${span(...tripDays(t))}`), ...tripMoney(t));
  /** `alone` is a trip shown without its money and what it is missing, so More has both. */
  const tripMenu = (t, alone) => menu('More', [
    alone && ['Trip money', () => moneyWindow(t)], ...(alone ? gapsOf(t).filter(name => !['proof', 'bhatta'].includes(name)).map(name => fixOf(t, name)) : []), t.due <= 0 && ['Freight received', () => tripForm.receiveFreight(t)],
    alone && t.stage !== 'running' && idleJob(trucks.find(k => k.id === t.truck_id)), ['Extra or deduction', () => tripForm.editLine(t)], !isOver(t) && t.stage !== 'running' && ['Delivery proof', () => tripForm.proof(t)],
    t.stage !== 'running' && t.due > 0 && t.due <= SMALL_REST && ['Will never come', () => tripForm.writeOff(t)], ['Edit trip', () => tripForm.editTrip(t)], ['History', () => tripForm.tripHistory(t)],
    t.stage === 'running' && ['Cancel trip', () => tripForm.cancelTrip(t), 'warn']
  ]);
  const addRefill = truckId => pill('Add refill', () => fuelForm.editRefill(null, { truck_id: truckId })), received = (t, look) => t.due > 0 && pill('Freight received', () => tripForm.receiveFreight(t), look);
  const closeButton = t => t.can_close && pill('Close trip', () => tripForm.closeTrip(t), 'go');

  // Where a truck without a load is
  const whereIs = truck => { const last = tripForm.lastOf(truck.id); return last ? last.cancel_place ?? last.to_place : null; };
  const isIdle = truck => Boolean(truck.idle && !truck.idle.ended_at), stateOf = truck => tripForm.runningOn(truck.id) ? `To ${tripForm.runningOn(truck.id).to_place}` : isIdle(truck) ? 'Idle' : whereIs(truck) ? `At ${whereIs(truck)}` : 'No trips yet';
  const idleJob = truck => [isIdle(truck) ? 'End idle' : truck.idle ? 'Edit idle time' : 'Mark idle', () => tripForm.markIdle({ id: truck.id, ending: isIdle(truck) })];
  /** What a new expense beside a trip is for. A closed trip takes no more costs, so there it is the truck. */
  const expenseFor = t => t.stage === 'closed' ? { truck_id: t.truck_id } : { trip_id: t.id };

  // One truck
  function truckCard(truck, chosen) {
    const own = fuelForm.truckOf(truck.id), now = own && fuelForm.fuelNow(own), percent = now?.percent == null ? null : Math.round(now.percent), low = percent !== null && percent < LOW;
    const wrong = !own?.start || own.tata?.silent || trips.some(t => t.truck_id === truck.id && !isOver(t) && gapsOf(t).length);
    return el('button', { type: 'button', className: 'tk', ariaPressed: String(chosen), onclick: () => go({ truck: truck.id, trip: null }) },
      el('span', { className: 'nm' }, el('b', {}, truck.name), ' ', wrong && el('i', { className: 'miss', role: 'img', ariaLabel: 'Something missing' }), el('span', { className: 'is' }, stateOf(truck))), ' ',
      el('span', { className: low ? 'fu warn' : 'fu' }, 'Fuel', percent === null ? el('span') : drawn(el('span', { className: low ? 'level low' : 'level' }, el('i')), { p: `${percent}%` }), percent === null ? now?.amount ?? 'not known' : `${percent}%`));
  }
  function tank(own) {
    const now = fuelForm.fuelNow(own);
    if (!now) return null;
    const percent = now.percent == null ? null : Math.round(now.percent), low = percent !== null && percent < LOW;
    return drawn(el('div', { className: 'tankful' }, percent !== null && el('span', {}, el('span', { className: low ? 'level low' : 'level' }, el('i')), el('span', { className: 'ends' }, el('small', {}, 'Empty'), el('small', {}, 'Full'))),
      el('span', {}, percent === null ? el('b', { className: 'words' }, now.amount ?? 'Not known') : el('b', {}, String(percent), el('sup', {}, '%')), el('small', { className: low ? 'warn' : '' }, percent !== null && now.amount ? `${low ? 'Low, ' : ''}${now.amount}` : 'Fuel left'))), { p: `${percent ?? 0}%` });
  }
  function bigTruck(truck) {
    const own = fuelForm.truckOf(truck.id), average = own.tata?.live?.mileage ?? own.average, reach = fuelForm.canGo(own), fact = (name, value) => value && el('span', {}, `${name} `, el('b', {}, value));
    const rough = own.tata?.live ? own.tata.live.estimated : !own.learned;
    return el('section', { className: 'box big-truck' },
      el('div', { className: 'head' }, el('div', {}, el('h2', {}, truck.name), el('p', {}, driverOf(truck))), tank(own)),
      el('div', { className: 'facts' }, fact('Mileage', average && `${mileageOf(average, own.fuel)}${rough ? ', rough' : ''}`), fact('Odometer', own.odometer_km != null && kilometres(own.odometer_km)), fact('Can go', reach)),
      el('div', { className: 'gaps' }, !own.start && el('div', {}, el('span', { className: 'warn' }, 'Starting fuel missing'), pill('Enter starting fuel', () => fuelForm.editStart(own), 'go')),
        own.tata?.silent && el('div', { className: 'silent' }, el('span', { className: 'warn' }, `No truck data${own.tata.at ? ` since ${dateTime(own.tata.at)}` : ''}. Possible cause: tracker unplugged or no network`))),
      truckPicture());
  }
  function tripBox(t) {
    const running = t.stage === 'running';
    return el('section', { className: 'box way' }, el('header', {}, el('span', { className: 'is' }, STATE[t.stage]), tripMenu(t, true)), el('h2', {}, route(t)),
      ...gapsOf(t).map(name => el('p', { className: 'warn' }, BRIEF[name])), road(t),
      el('div', { className: 'fromto' }, el('span', {}, t.from_place, el('small', {}, dayName(t.started_at))), el('span', { className: 'r' }, t.cancel_place ?? t.to_place, t.ended_at && el('small', {}, dayName(t.ended_at)))),
      trio([covered(t), !running && [count(daysOf(t), 'day'), 'on the road']]), pill('Trip money', () => moneyWindow(t)));
  }
  const trio = list => el('div', { className: 'trio' }, ...list.filter(Boolean).map(([big, small]) => el('span', {}, el('b', {}, big), small)));
  const noTrips = truck => el('section', { className: 'box way' }, el('h2', {}, 'No trips yet'), el('div', { className: 'does' }, pill('New trip', () => tripForm.editTrip(undefined, truck.id), 'go')));

  const TABS = { fuel: ['Fuel', fuelTab], costs: ['Truck expenses', costsTab], profit: ['Profit', profitTab] };
  const thisMonth = day => dayInIndia(day).slice(0, 7) === today().slice(0, 7), month = () => monthOf(today());
  function fuelTab(truck) {
    const own = fuelForm.truckOf(truck.id), fills = fuelForm.refillsOf(truck.id).filter(r => thisMonth(r.filled_at)).toReversed(), most = Math.max(...fills.map(r => r.quantity_milli), 1), all = fills.reduce((sum, r) => sum + r.quantity_milli, 0), kilos = milli => `${Math.round(milli / 1000)} ${own.fuel === 'Diesel' ? 'L' : 'kg'}`;
    return [trio([[`${Math.round(all / 1000).toLocaleString('en-IN')} ${units(own.fuel)}`, `bought in ${month()}`]]),
      fills.length > 0 && el('div', { className: 'fills' }, ...fills.map(r => drawn(el('button', { type: 'button', ariaLabel: `Edit refill, ${amountOf(r.quantity_milli, own.fuel)} on ${dayName(r.filled_at)}`, onclick: () => fuelForm.editRefill(r) }, el('b', {}, kilos(r.quantity_milli)), el('i'), dayName(r.filled_at)), { h: `${Math.max(8, r.quantity_milli / most * 96)}px` }))),
      el('div', { className: 'does' }, pill('Refill history', () => fuelForm.showRefills(truck)), own.start && pill('Fuel balance', () => fuelForm.showBalance(truck)))];
  }
  function costsTab(truck) {
    const index = trucks.findIndex(t => t.id === truck.id), { own, shared } = truckSpending(expenses.filter(e => e.amount && thisMonth(e.spent_on)), truck.id, index, trucks.length);
    return [own.length || shared ? cards([...own.map(e => [e.what, e.amount, dayName(e.spent_on), '', () => bills.details(e)]), shared > 0 && ['Shared by all trucks', shared]], 'own') : el('p', { className: 'quiet' }, `None in ${month()}.`)];
  }
  /** The dates chosen on Home count here too. The profit needs the whole of Home, so it is worked out only when somebody looks. */
  function profitTab(truck) {
    const place = el('div', {}, el('p', { className: 'quiet' }, 'Loading.'));
    const dates = chosenDates(), when = ['month', 'last'].includes(dates.key) ? `in ${monthOf(dates.from)}` : `from ${saidDates(dates)}`;
    (home ??= api('GET', `/api/home?${new URLSearchParams({ from: dates.from, to: dates.to })}`)).then(page => {
      const k = page.trucks.find(x => x.id === truck.id);
      place.replaceChildren(el('p', { className: k.profit < 0 ? 'mon loss' : 'mon' }, el('b', {}, whole(Math.abs(k.profit))), el('span', {}, `${k.profit < 0 ? 'loss' : 'profit'} ${when}${k.final || dates.key !== 'month' ? '' : ' so far'}`)),
        el('div', { className: 'does' }, pill('See details', () => profitWindow(k, page.trucks.length, dates)), datesMenu(() => { home = null; draw(); })));
    }, e => { home = null; place.replaceChildren(el('p', { className: 'error' }, e.message)); });
    return [place];
  }
  /** Every trip and cost behind a truck's profit. */
  function profitWindow(k, of, dates) {
    const card = l => ({
      idle: () => ['Idle: fuel and tolls', l.amount, `Fuel ${whole(l.fuel)}, tolls ${whole(l.tolls)}`], expense: () => [l.what, l.amount, dayName(l.on)], cost: () => [l.what, l.amount], salary: () => ['Driver salary', l.amount, l.what],
      shared: () => ['Shared costs', l.amount, `${whole(l.split)} split by ${count(of, 'truck')}`]
    })[l.kind]();
    openWide(`${k.name}, ${saidDates(dates)}`, cards([resultCard(k.profit), ['Trip profit', k.trip_profit, count(k.trips.length, 'trip')], ['Truck costs', k.trip_profit - k.profit]], 'lead'),
      k.salary_missing && el('p', { className: 'warn' }, 'Driver salary not set in Settings'),
      el('h3', {}, 'Trips'), rows(k.trips.map(t => line(route(t), [`${span(...tripDays(t))}${t.estimated ? ', estimated' : ''}`, t.changed && `Changed on ${dayName(t.changed.on)}. Was ${rupees(t.changed.was)}.`], whole(t.profit), () => moneyWindow(trips.find(x => x.id === t.id)))), 'No trips done.', 10),
      k.lines.length > 0 && el('h3', {}, 'Truck costs'), k.lines.length > 0 && cards(k.lines.map(card), 'own'),
      k.month && k.month.full !== k.month.so_far && el('p', { className: 'quiet' }, `Monthly costs so far ${whole(k.month.so_far)} of ${whole(k.month.full)}.`));
  }
  function oneTruck() {
    const truck = trucks.find(t => t.id === show.truck) ?? trucks[0];
    if (!truck) return el('p', { className: 'quiet' }, 'Add your trucks in Settings first.');
    const running = tripForm.runningOn(truck.id), t = running ?? tripForm.lastOf(truck.id), next = running ? pill('Unloading complete', () => tripForm.unloading(truck.id), 'go') : t && (closeButton(t) || (t.due <= 0 && pill('New trip', () => tripForm.editTrip(undefined, truck.id), 'go')));
    const expense = show.tab === 'costs' || !t ? { truck_id: truck.id } : expenseFor(t);
    current.here = { truck: truck.id, trip: t, expense };
    const tab = el('section', { className: 'box more-info' }, pickOne(Object.entries(TABS).map(([name, [text]]) => [name, text]), show.tab, name => go({ tab: name }), 'About this truck'), ...TABS[show.tab][1](truck).filter(Boolean));
    return el('div', { className: 'one' }, el('section', { className: 'box picks' }, el('h2', {}, 'Your trucks'), el('div', {}, ...trucks.map(k => truckCard(k, k === truck)))), bigTruck(truck), t ? tripBox(t) : noTrips(truck),
      el('div', { className: 'do' }, ...[addRefill(truck.id), pill('Add expense', () => bills.editExpense(undefined, expense)), t && received(t, running ? '' : 'go'), next].filter(Boolean)), tab);
  }

  // All trips
  function runCard(t) {
    const far = covered(t);
    return el('section', { className: 'box rt' }, el('header', { className: 'nm' }, who(t.truck_id, tripForm.driverName(t.driver_id)), tripMenu(t, true)), road(t),
      el('div', { className: 'fromto' }, el('h2', {}, t.from_place, el('small', {}, dayName(t.started_at))), el('h2', { className: 'r' }, t.to_place, far && el('small', {}, far.join(' ')))),
      el('div', { className: 'do' }, ...[addRefill(t.truck_id), pill('Add expense', () => bills.editExpense(undefined, { trip_id: t.id })), received(t), pill('Unloading complete', () => tripForm.unloading(t.truck_id))].filter(Boolean)));
  }
  const who = (truckId, driver) => el('button', { type: 'button', className: 'who', onclick: () => go({ view: 'one', truck: truckId, trip: null }) }, nameOf(truckId), el('small', {}, driver === 'none' ? 'No driver' : driver));
  const restCard = truck => el('section', { className: 'box rt rest' }, el('header', {}, who(truck.id, driverOf(truck)), el('span', { className: 'is' }, isIdle(truck) ? 'Idle' : 'No load')),
    el('h2', {}, whereIs(truck) ?? 'No trips yet', whereIs(truck) && el('small', {}, `since ${dayName(tripForm.lastOf(truck.id).ended_at)}`), truck.suggest_idle && !truck.idle && warn('Not moving. Idle?')), el('div', { className: 'do' }, pill(...idleJob(truck)), pill('New trip', () => tripForm.editTrip(undefined, truck.id), 'go')));
  function runningTrips() {
    const running = trips.filter(t => t.stage === 'running').sort((a, b) => a.truck_id - b.truck_id), resting = trucks.filter(t => !tripForm.runningOn(t.id));
    return trucks.length ? el('div', { className: 'runs' }, ...running.map(runCard), ...resting.map(restCard)) : el('p', { className: 'quiet' }, 'Add your trucks in Settings first.');
  }
  function pastRow(t, chosen) {
    const gaps = gapsOf(t), [words, bad] = gaps.length > 1 ? [`${gaps.length} things missing`, true] : gaps.length ? [BRIEF[gaps[0]], true] : t.due > 0 ? [`${whole(t.due)} due`, isLate(t)] : t.can_close ? ['Ready to close'] : t.stage === 'delivered' ? ['Late tolls can come'] : [STATE[t.stage]];
    return el('button', { type: 'button', className: 'rv pr', ariaPressed: String(chosen), onclick: () => go({ trip: t.id }) }, el('span', {}, el('b', {}, route(t)), el('small', {}, `${nameOf(t.truck_id)}, ${span(...tripDays(t))}`)),
      el('span', { className: 'r' }, el('b', { className: t.profit < 0 ? 'warn' : '' }, whole(t.profit)), el('small', { className: bad ? 'warn' : '' }, words)));
  }
  const oldRow = m => el('button', { type: 'button', className: 'rv pr', onclick: () => tripForm.oldFreight.details(m) }, el('span', {}, el('b', {}, m.name), el('small', {}, `Old freight, ${m.source}`)),
    el('span', { className: 'r' }, el('b', {}, whole(m.left)), el('small', { className: isLate(m) ? 'warn' : '' }, m.due_on ? isLate(m) ? `${count(daysSince(m.due_on), 'day')} overdue` : `Due ${dayName(m.due_on)}` : 'No due date')));
  function pastBox(t) {
    const truck = tripForm.driverName(t.driver_id), km = covered(t);
    return el('section', { className: 'box pt' }, el('header', {}, who(t.truck_id, truck), el('span', { className: 'is' }, STATE[t.stage]), tripMenu(t)), el('h2', {}, route(t)),
      el('p', {}, [span(...tripDays(t)), count(daysOf(t), 'day'), km?.[0], t.cancel_place && `cancelled at ${t.cancel_place}`, t.stops && `stops: ${t.stops}`].filter(Boolean).join(', ')), gapBox(t), ...tripMoney(t),
      t.estimated && el('p', { className: 'quiet' }, `Fuel cost may change ${tripForm.changesWhen(t)}.`),
      el('div', { className: 'do' }, ...[pill('Add expense', () => bills.editExpense(undefined, expenseFor(t))), received(t, gapsOf(t).length ? '' : 'go'), closeButton(t)].filter(Boolean)));
  }
  const ofTruck = t => !show.only || t.truck_id === Number(show.only);
  function siftedBy(name) {
    const dates = chosenDates();
    return pastOf().filter(t => ofTruck(t) && SIFTS[name][1](t) && (EVERY_DATE.includes(name) || within(dayInIndia(t.ended_at), dates))).sort((a, b) => b.ended_at.localeCompare(a.ended_at) || b.id - a.id);
  }
  const oldDue = () => show.only ? [] : old.filter(m => m.left > 0);
  function pastTrips() {
    const list = siftedBy(show.sift), t = pastOf().find(x => x.id === show.trip) ?? list[0], loads = show.sift === 'due' ? oldDue() : [];
    if (t) current.here = { truck: t.truck_id, trip: t, expense: expenseFor(t) };
    const all = [...loads.map(oldRow), ...list.map(x => pastRow(x, x === t))], rest = all.splice(30), more = pill('Show all', () => more.replaceWith(...rest));
    return el('div', { className: 'past' }, el('section', { className: 'rvs' },
      el('div', { className: 'sift', role: 'group', ariaLabel: 'Which trips' }, ...Object.entries(SIFTS).map(([name, [text]]) => el('button', { type: 'button', ariaPressed: String(name === show.sift), onclick: () => go({ sift: name, trip: null }) }, text, el('span', {}, String(siftedBy(name).length + (name === 'due' ? oldDue().length : 0)))))),
      el('div', { className: 'list' }, ...(all.length ? all : [el('p', {}, 'No trips')]), rest.length > 0 && more)), t && pastBox(t));
  }
  function allTrips() {
    const only = el('select', { ariaLabel: 'Truck', onchange: () => go({ only: only.value, trip: null }) }, el('option', { value: '' }, 'All trucks'), ...trucks.map(k => el('option', { value: k.id, selected: show.only === String(k.id) }, k.name)));
    const sides = pickOne([['run', 'Running trips', trips.filter(t => t.stage === 'running').length], ['past', 'Past trips', pastOf().filter(t => within(dayInIndia(t.ended_at), chosenDates())).length]], show.side, side => go({ side, trip: null }), 'Trips');
    return [el('div', { className: 'bar' }, sides, ...(show.side === 'past' ? [datesMenu(() => { home = null; go({ trip: null }); }), only] : [])), show.side === 'past' ? pastTrips() : runningTrips()];
  }

  function draw() {
    const scrolled = content.querySelector('.list')?.scrollTop;
    keepAddress();
    current.here = {};
    content.replaceChildren(el('div', { className: 'top' }, el('h1', {}, 'Trucks'), pickOne([['one', 'One truck'], ['all', 'All trips']], show.view, view => go({ view, trip: null }), 'Show'), pill('New trip', () => {
      const truck = show.view === 'one' && (show.truck ?? trucks[0]?.id);
      tripForm.editTrip(undefined, truck && !tripForm.runningOn(truck) ? truck : undefined);
    }, 'go')), ...(show.view === 'one' ? [oneTruck()] : allTrips()));
    if (scrolled) content.querySelector('.list')?.scrollTo(0, scrolled);
  }

  // Links from Home and other pages.
  const link = new URLSearchParams(location.search), idOf = name => Number(link.get(name)) || null;
  Object.assign(show, { truck: idOf('truck') ?? idOf('start') ?? idOf('bill') ?? idOf('idle') });
  if (link.get('view') === 'all' || link.has('sift')) Object.assign(show, { view: 'all', side: link.has('sift') || link.get('side') === 'past' ? 'past' : 'run', only: link.get('only') ?? '', trip: idOf('trip') });
  if (Object.hasOwn(SIFTS, link.get('sift') ?? '')) show.sift = link.get('sift');
  await refresh();
  const wanted = trips.find(t => t.id === idOf('trip')), still = trucks.find(t => t.id === idOf('idle')), load = old.find(m => m.id === idOf('old'));
  if (wanted) go(wanted.stage === 'running' ? { view: 'one', truck: wanted.truck_id } : { view: 'all', side: 'past', trip: wanted.id });
  else if (load) { go({ view: 'all', side: 'past', sift: 'due' }); tripForm.oldFreight.details(load); }
  else if (still) tripForm.markIdle({ id: still.id });
  else { const truck = fuelForm.openLink(link); if (truck) go({ truck }); }
  return [notice, content];
}
