// The agreed example in section 4 of the spec, for tests that need a trip that can close.
import type { TestContext } from 'node:test';
import { loggedIn, ok, type Visitor } from './helpers.ts';
import { statement, toll, topUp } from './statement.ts';

export const LOAD = { truckId: '1', from: 'Town A', to: 'Town B', source: 'FR8', freight: '32000', feeKept: 'on', startedAt: '2026-01-05T08:00' };
export const ENDED = '2026-01-07T18:30', DRIVEN = { endedAt: ENDED, odometer: '1640' };
export const EDIT = { ...LOAD, ...DRIVEN, bhatta: '1500' };
export const DIARY = { diary: true, tripId: '1', amount: '1900' };
export const REST = { tripId: '1', amount: '11680', receivedBy: 'bank', receivedOn: '2026-01-09' };
export const TOLL = toll({ at: '06-01-2026 10:00:00', id: '1', amount: 2600 });
/** Its last entry is more than two days after the trip ended. */
export const STATEMENT = statement(TOLL, topUp('7-7', '04-01-2026 09:00:00', 3000), topUp('8-8', '10-01-2026 09:00:00', 3000));

/** 640 km at 8 km per kg is 80 kg, at 92.75 rupees. The advance of 19,200 has come. */
export async function example(t: TestContext, options?: Parameters<typeof loggedIn>[1]) {
  const owner = await loggedIn(t, options);
  await ok(owner.post('/api/trucks', { name: 'Truck 1', registration: 'HR00T0001', fuel: 'CNG', fullTank: '100' }));
  await ok(owner.post('/api/drivers', { name: 'Driver A', truckId: '1' }));
  await ok(owner.put('/api/trucks/1/fuel-start', { at: '2026-01-05T08:00', odometer: '1000', full: 'on', price: '92.75', mileage: '8' }));
  await ok(owner.post('/api/trips', LOAD));
  await ok(owner.post('/api/receipts', { ...REST, amount: '19200', receivedOn: '2026-01-05' }));
  return owner;
}
export const trip = async (owner: Visitor, id = 1) => (await owner.get('/api/trips')).json.trips.find((x: any) => x.id === id);
export const close = (owner: Visitor) => owner.post('/api/trips/1/close');
export async function complete(owner: Visitor) {
  await ok(owner.post('/api/unloading', { truckId: '1', ...DRIVEN, bhatta: '1500' }));
  await ok(owner.post('/api/expenses', DIARY));
  await ok(owner.post('/api/statements', { csv: STATEMENT }));
  await ok(owner.post('/api/receipts', REST));
}
/** The example with its trip closed, at a profit of 17,460 rupees. */
export async function closedExample(t: TestContext) {
  const owner = await example(t);
  await complete(owner);
  await ok(close(owner));
  return owner;
}
