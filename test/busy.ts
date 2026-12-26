// A made-up business with a bit of everything, for the tests of cash and the Excel download. It is 4 February 2026.
import type { TestContext } from 'node:test';
import { loggedIn, ok, OWNER } from './helpers.ts';
import { refund, statement, toll, topUp } from './statement.ts';

const LOAD = { from: 'Town A', to: 'Town B', source: 'FR8', feeKept: 'on' };

export async function busy(t: TestContext, options?: Parameters<typeof loggedIn>[1]) {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2025-12-15T04:00:00Z') });
  const owner = await loggedIn(t, options), add = (path: string, body: object) => ok(owner.post(`/api/${path}`, body));
  for (const n of [1, 2, 3]) {
    await add('trucks', { name: `Truck ${n}`, registration: `HR00T000${n}`, fuel: 'CNG', fullTank: '100', bhatta: '1500', salary: n === 3 ? '' : '15500' });
    await add('drivers', { name: `Driver ${n}`, truckId: String(n) });
  }
  t.mock.timers.setTime(Date.parse('2026-02-04T06:00:00Z'));
  await add('login', OWNER);
  for (const n of [1, 2]) await ok(owner.put(`/api/trucks/${n}/fuel-start`, { at: '2025-12-29T08:00', odometer: '1000', full: 'on', price: '93', mileage: '8' }));
  const receipt = (tripId: string, amount: string, receivedOn: string, receivedBy = 'bank') => add('receipts', { tripId, amount, receivedOn, receivedBy, rest: 'coming' });

  // 1: over New Year, with an advance in December, an extra, a deduction, and GST and TDS.
  await add('trips', { ...LOAD, truckId: '1', freight: '32000', startedAt: '2025-12-29T08:00', tax: 'on', gst: '1600', tds: '320' });
  await receipt('1', '19200', '2025-12-29');
  await add('unloading', { truckId: '1', endedAt: '2026-01-03T18:00', odometer: '1640' });
  await add('lines', { tripId: '1', kind: 'extra', amount: '700', reason: 'Waiting' });
  await add('lines', { tripId: '1', kind: 'deduction', amount: '200', reason: 'Wet bags' });
  await receipt('1', '5000', '2026-01-04', 'driver');
  await receipt('1', '6000', '2026-02-02');
  await add('expenses', { diary: true, tripId: '1', amount: '1900', spentOn: '2026-01-03' });
  await add('expenses', { countsIn: 'trip', tripId: '1', what: 'Tarpaulin', amount: '450.50', paidBy: 'business', spentOn: '2025-12-30' });
  // 2: a transporter's load whose fee is paid apart, with the last 500 written off.
  await add('trips', { ...LOAD, truckId: '2', from: 'Town C & D', source: 'Raaho', feeKept: '', freight: '20000', startedAt: '2026-01-05T08:00' });
  await add('unloading', { truckId: '2', endedAt: '2026-01-08T18:00', odometer: '1300', bhatta: '1200' });
  await add('receipts', { tripId: '2', amount: '19500', receivedBy: 'bank', receivedOn: '2026-01-10', rest: 'never', why: 'Will not pay' });
  // 3: cancelled, with some compensation.
  await add('trips', { ...LOAD, truckId: '2', freight: '25000', startedAt: '2026-01-12T08:00' });
  await ok(owner.post('/api/trips/3/cancel', { endedAt: '2026-01-13T08:00', place: 'Town E', compensation: '1000', odometer: '1340' }));
  // 4: begins in January and ends in February; its costs come before that.
  await add('trips', { ...LOAD, truckId: '1', to: 'Town F', freight: '41000', startedAt: '2026-01-29T08:00' });
  await receipt('4', '24600', '2026-01-29');
  await add('expenses', { countsIn: 'trip', tripId: '4', what: 'Loading', amount: '600', paidBy: 'business', spentOn: '2026-01-29' });
  await add('unloading', { truckId: '1', endedAt: '2026-02-02T18:00', odometer: '2100' });
  // 5: still running.
  await add('trips', { ...LOAD, truckId: '3', to: 'Town G', freight: '39000', startedAt: '2026-01-30T08:00' });
  await receipt('5', '23400', '2026-01-31');
  await receipt('5', '4000', '2026-01-31', 'driver');
  await add('expenses', { countsIn: 'trip', tripId: '5', what: 'Rope', amount: '200', paidBy: 'unknown', spentOn: '2026-01-31' });

  await add('refills', { truckId: '1', quantity: '70', pump: '6510', odometer: '1700', filledAt: '2026-01-15T10:00' });
  await add('refills', { truckId: '2', quantity: '40', pump: '3720', odometer: '1200', filledAt: '2026-01-07T10:00', paidBy: 'driver' });
  await add('refills', { truckId: '2', quantity: '30', pump: '2790', odometer: '1360', filledAt: '2026-01-20T10:00', paidBy: 'unknown' });

  // A repair paid in parts, one part later; small costs for the business; one bill nobody has paid.
  await add('expenses', { countsIn: 'truck', truckId: '2', what: '=Clutch "repair"', amount: '18500', part: 'on', paidNow: '5000', paidBy: 'business', spentOn: '2026-01-20' });
  await add('payments', { expenseId: '5', amount: '4000', paidBy: 'driver', driverId: '2', paidOn: '2026-01-25' });
  await add('payments', { expenseId: '5', amount: '6000', paidBy: 'business', paidOn: '2026-02-01' });
  await add('expenses', { countsIn: 'other', what: 'Printer', amount: '1000.01', paidBy: 'business', spentOn: '2026-01-22' });
  await add('expenses', { countsIn: 'other', what: 'Accountant', amount: '2500', part: 'on', paidNow: '0', spentOn: '2026-01-31' });

  await add('costs', { belongs: '1', kind: 'insurance', amount: '60000', every: 'period', startsOn: '2026-01-01', endsOn: '2026-12-31', paidOn: '2025-12-20' });
  await add('costs', { belongs: '1', kind: 'loan', amount: '28000', every: 'month', startsOn: '2026-01-05' });
  await add('costs', { belongs: 'all', kind: 'other', what: 'Hosting', amount: '3850', every: 'month', startsOn: '2026-01-01', paidOn: '2026-01-10' });
  await add('costs', { belongs: '2', kind: 'refund', amount: '1200', startsOn: '2026-01-01', endsOn: '2026-06-30', paidOn: '2026-01-12' });
  await add('driver-money', { driverId: '1', amount: '15000', sentOn: '2026-01-10' });
  await add('driver-money', { driverId: '2', amount: '9000', sentOn: '2026-02-01' });

  await add('statements', { csv: statement(
    topUp('1', '28-12-2025 09:00:00', 1000), topUp('2', '02-01-2026 09:00:00', 5000),
    toll({ at: '30-12-2025 10:00:00', id: '3', amount: 300 }), toll({ at: '02-01-2026 10:00:00', id: '4', amount: 2300 }), toll({ at: '15-01-2026 10:00:00', id: '5', amount: 128 }),
    toll({ at: '31-01-2026 10:00:00', id: '6', amount: 900 }), toll({ vehicle: 'HR00T0002', at: '06-01-2026 10:00:00', id: '7', amount: 410 }),
    toll({ vehicle: 'HR00T0088', at: '07-01-2026 10:00:00', id: '8', amount: 75 }), toll({ vehicle: 'HR00T0099', at: '08-01-2026 10:00:00', id: '9', amount: 60 }),
    refund({ at: '02-01-2026 12:00:00', id: '10', amount: 100 }), topUp('11', '03-02-2026 09:00:00', 2000)
  ) });
  const { tags, toCheck } = await ok(owner.get('/api/fastag'));
  await ok(owner.put(`/api/tags/${tags.find((x: any) => x.vehicle === 'HR00T0088').id}`, { belongs: 'outside' }));
  await ok(owner.put(`/api/tolls/${toCheck.find((x: any) => x.kind === 'unclear').id}/kind`, { kind: 'refund' }));
  return owner;
}
