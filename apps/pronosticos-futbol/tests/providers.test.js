import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createDemoProvider } from '../src/providers/demo.js';
import { createApiFootballProvider, mapFixture, toTeamRecord, statValue } from '../src/providers/apifootball.js';
import { assertProvider } from '../src/providers/provider.js';

test('proveedor demo: determinista, con contexto completo y resultados solo en el pasado', async () => {
  const p = assertProvider(createDemoProvider({ today: '2026-12-15' }));
  const a = await p.listMatches('2026-12-14', '2026-12-16');
  const b = await p.listMatches('2026-12-14', '2026-12-16');
  assert.deepEqual(a, b);
  assert.ok(a.length > 0);
  assert.ok(a.filter((m) => m.kickoff < '2026-12-15').every((m) => m.result));
  assert.ok(a.filter((m) => m.kickoff >= '2026-12-15').every((m) => m.result === null));
  const ctx = await p.getContext(a[0]);
  assert.equal(ctx.home.length, 12);
  assert.ok(ctx.league.corners > 0);
});

test('assertProvider rechaza objetos incompletos', () => {
  assert.throws(() => assertProvider({ listMatches() {} }), TypeError);
});

const FIX = {
  fixture: { id: 99, date: '2026-12-10T19:00:00+00:00', referee: 'J. Pérez, España', status: { short: 'FT' } },
  league: { id: 140, name: 'Liga', country: 'España', season: 2026 },
  teams: { home: { id: 1, name: 'A' }, away: { id: 2, name: 'B' } },
  goals: { home: 2, away: 1 },
  statistics: [
    { team: { id: 1 }, statistics: [{ type: 'Corner Kicks', value: 6 }, { type: 'Yellow Cards', value: 2 }, { type: 'Offsides', value: null }] },
    { team: { id: 2 }, statistics: [{ type: 'Corner Kicks', value: 3 }, { type: 'Yellow Cards', value: 4 }, { type: 'Offsides', value: 1 }] },
  ],
};

test('API-Football: mapeo de partido y registros por equipo', () => {
  const m = mapFixture(FIX);
  assert.equal(m.id, '99');
  assert.equal(m.referee, 'J. Pérez');
  assert.deepEqual(m.result, { home: 2, away: 1 });
  const r = toTeamRecord(FIX, 2);
  assert.equal(r.venue, 'away');
  assert.equal(r.goalsFor, 1);
  assert.equal(r.cornersFor, 3);
  assert.equal(r.cornersAgainst, 6);
  assert.equal(r.offsidesAgainst, null);
  assert.equal(r.throwInsFor, null);
  assert.equal(statValue(FIX.statistics, 1, 'Inexistente'), null);
});

test('API-Football: envía la clave en cabecera, cachea y propaga errores', async () => {
  const calls = [];
  const fetchImpl = async (url, opts) => {
    calls.push({ url, key: opts.headers['x-apisports-key'] });
    return { ok: true, json: async () => ({ errors: [], response: [FIX] }) };
  };
  const p = createApiFootballProvider({ apiKey: 'test-key', fetchImpl });
  await p.listMatches('2026-12-10', '2026-12-10');
  await p.listMatches('2026-12-10', '2026-12-10');
  assert.equal(calls.length, 1, 'segunda llamada servida desde caché');
  assert.equal(calls[0].key, 'test-key');
  assert.match(calls[0].url, /fixtures\?date=2026-12-10/);

  const bad = createApiFootballProvider({ apiKey: 'k', fetchImpl: async () => ({ ok: true, json: async () => ({ errors: { token: 'invalid' }, response: [] }) }) });
  await assert.rejects(() => bad.listMatches('2026-12-10', '2026-12-10'), /invalid/);
  assert.throws(() => createApiFootballProvider({}), /API_FOOTBALL_KEY/);
});

test('API-Football: contexto incluye historial del árbitro', async () => {
  const fetchImpl = async () => ({ ok: true, json: async () => ({ errors: [], response: [FIX] }) });
  const p = createApiFootballProvider({ apiKey: 'k', fetchImpl });
  const [m] = await p.listMatches('2026-12-10', '2026-12-10');
  const ctx = await p.getContext(m);
  assert.equal(ctx.referee.length, 1);
  assert.equal(ctx.referee[0].yellowTotal, 6);
  assert.equal(ctx.league.throwIns, null);
});
