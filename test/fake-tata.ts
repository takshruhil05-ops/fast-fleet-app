// A stand-in for Tata's server, following its API document and the one real reply. Never put a real address or secret here.
import http from 'node:http';
import { once } from 'node:events';
import type { AddressInfo } from 'node:net';

export const LOGIN = { clientId: 'made-up-id', clientSecret: 'made-up secret' };
type Vehicle = Record<string, unknown>;

export async function fakeTata(t?: { after: (run: () => void) => void }) {
  const tokens = new Map<string, string>(); // each with the client ID it was given to
  const fake = {
    vehicles: [] as Vehicle[], failures: [] as Vehicle[], calls: [] as string[], pageSize: 100,
    /** The trucks on further API keys, by client ID. The secret is the same. */
    others: {} as Record<string, Vehicle[]>,
    /** Refuses every request of this client ID. */
    down: '',
    /** Answers the next reading with this code instead. */
    next: 0,
    /** `expires_in` of each login. */
    lifetime: 300,
    host: '',
    expireLogins: () => tokens.clear(),
    close: () => { server.closeAllConnections(); server.close(); }
  };
  const server = http.createServer(async (req, res) => {
    let body = '';
    for await (const part of req) body += part;
    const url = new URL(req.url ?? '/', 'http://x');
    const send = (code: number, answer: object) => { fake.calls.push(`${url.pathname.endsWith('/token') ? 'login' : 'read'} ${code}`); res.writeHead(code, { 'Content-Type': 'application/json' }).end(JSON.stringify(answer)); };
    if (req.method === 'POST' && url.pathname === '/auth/realms/external/protocol/openid-connect/token') {
      const sent = new URLSearchParams(body);
      if (sent.get('grant_type') !== 'client_credentials' || ![LOGIN.clientId, ...Object.keys(fake.others)].includes(sent.get('client_id') ?? '') || sent.get('client_secret') !== LOGIN.clientSecret)
        return send(401, { error: 'unauthorized_client', error_description: `Invalid secret ${sent.get('client_secret')}` });
      const token = `made-up-${tokens.size + fake.calls.length}`;
      tokens.set(token, sent.get('client_id')!);
      return send(200, { access_token: token, expires_in: fake.lifetime, token_type: 'Bearer', scope: '' });
    }
    if (req.method !== 'GET' || url.pathname !== '/api/vehicle-snapshots') return send(404, {});
    const client = tokens.get((req.headers.authorization ?? '').replace('Bearer ', '')), vehicles = fake.others[client ?? ''] ?? fake.vehicles;
    if (!client) return send(401, {});
    if (client === fake.down) return send(500, {});
    if (fake.next) { const code = fake.next; fake.next = 0; return send(code, { errors: [] }); }
    const page = Number(url.searchParams.get('pageNumber')), size = fake.pageSize;
    send(fake.failures.length ? 207 : 200, {
      vehicles: vehicles.slice(page * size, (page + 1) * size), failures: fake.failures,
      pageable: { pageNumber: page, pageSize: size, totalPages: Math.ceil(vehicles.length / size) || 1, totalElements: vehicles.length }
    });
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  fake.host = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  t?.after(fake.close);
  return fake;
}

/** One reading as Tata sends it, at a time typed in Indian time. The level is a gauge, in units of the cylinders' 576 litres. */
export const snapshot = (time: string, percent: number, odometer: number, more: Vehicle = {}): Vehicle => ({
  registrationNumber: 'HR00T0001', vehicleId: 'MADEUPCHASSIS', eventDateTime: `${new Date(`${time}:00+05:30`).toISOString().slice(0, 19)}.000000974`, odometer,
  primaryFuelLevel: percent * 5.76, primaryFuelTankCapacity: 576, secondaryFuelLevel1: 1500, secondaryFuelTankCapacity1: 55555, defLevel: 65000,
  ignitionOn: false, speed: 0, vehicleStatus: 'Stopped', ...more
});
/** Three readings, five minutes apart, of a truck that stands still. */
export const parked = (time: string, percent: number, odometer: number, more?: Vehicle) => [0, 5, 10].map(minutes =>
  snapshot(new Date(Date.parse(`${time}:00Z`) + minutes * 60_000).toISOString().slice(0, 16), percent, odometer, more));
