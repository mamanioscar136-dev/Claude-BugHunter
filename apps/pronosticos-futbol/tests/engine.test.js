import { test } from 'node:test';
import assert from 'node:assert/strict';
import { poissonPmf, negBinPmf, distribution, probOver, shrink, decayedMean, lgamma } from '../src/lib/stats.js';
import { predictMatch, scoreMatrix, refereeProfile } from '../src/engine/model.js';
import { fairOdds, impliedProbabilities, expectedValue, oddsWithMargin } from '../src/engine/odds.js';
import { selectPicks, HORIZONS, addDays } from '../src/engine/selector.js';
import { evaluate, brier1x2, outcomeOf } from '../src/engine/evaluation.js';

const close = (a, b, eps = 1e-6) => assert.ok(Math.abs(a - b) < eps, `${a} ≈ ${b}`);

// ---------- Estadística ----------
test('lgamma coincide con factoriales', () => {
  close(Math.exp(lgamma(6)), 120, 1e-8);
  close(Math.exp(lgamma(1)), 1, 1e-10);
});

test('Poisson: valores conocidos y suma 1', () => {
  close(poissonPmf(0, 2), Math.exp(-2));
  close(poissonPmf(3, 2), (8 * Math.exp(-2)) / 6);
  close(distribution(2.7).reduce((a, b) => a + b, 0), 1);
});

test('Binomial negativa: media correcta y converge a Poisson', () => {
  const d = distribution(10, 12);
  close(d.reduce((s, p, k) => s + p * k, 0), 10, 1e-3);
  close(negBinPmf(4, 3, 1e7), poissonPmf(4, 3), 1e-6);
});

test('probOver con línea de medio punto', () => {
  const d = distribution(2.5);
  close(probOver(d, 2.5), 1 - d[0] - d[1] - d[2]);
});

test('shrink contrae hacia la media con pocas muestras', () => {
  assert.equal(shrink(NaN, 0, 5), 5);
  assert.ok(shrink(10, 2, 5) < 7);
  assert.ok(shrink(10, 200, 5) > 9.7);
});

test('decayedMean ignora nulos y pondera partidos recientes', () => {
  const ref = new Date('2026-12-15');
  const r = decayedMean([{ date: '2026-12-14', v: 10 }, { date: '2025-12-14', v: 0 }, { date: '2026-12-01', v: null }], 'v', ref, 60);
  assert.ok(r.mean > 9);
  assert.ok(r.n < 2);
});

// ---------- Motor de cuotas ----------
test('cuotas justas, margen e implícitas', () => {
  assert.equal(fairOdds(0.5), 2);
  assert.equal(fairOdds(0), null);
  const [a, b] = oddsWithMargin([0.5, 0.5], 0.05);
  assert.ok(a < 2 && b < 2);
  const imp = impliedProbabilities([1.9, 1.9]);
  close(imp.probabilities[0], 0.5);
  close(imp.overround, 2 / 1.9 - 1);
  close(expectedValue(0.5, 2.2), 0.1);
  assert.equal(expectedValue(0.5, 1), null);
});

// ---------- Modelo ----------
const LEAGUE = { homeGoals: 1.5, awayGoals: 1.15, corners: 10, yellows: 4.5, offsides: 3.6, throwIns: null };
function recs(n, o) {
  return Array.from({ length: n }, (_, i) => ({
    date: addDays('2026-12-14', -7 * i), venue: i % 2 ? 'away' : 'home',
    goalsFor: o.gf, goalsAgainst: o.ga, cornersFor: o.cf ?? 5, cornersAgainst: o.ca ?? 5,
    yellowFor: o.yf ?? 2, yellowAgainst: o.ya ?? 2, offsidesFor: 2, offsidesAgainst: 2, throwInsFor: null, throwInsAgainst: null,
  }));
}
const MATCH = { id: 'm1', kickoff: '2026-12-15T20:00:00Z', league: { id: 'l', name: 'L', country: 'X' }, home: { id: 'h', name: 'Fuerte' }, away: { id: 'a', name: 'Débil' }, referee: null, odds: { home: 1.5, draw: 4, away: 7 } };

test('el equipo superior es favorito y 1X2 suma 1', () => {
  const p = predictMatch(MATCH, { home: recs(12, { gf: 3, ga: 0.5 }), away: recs(12, { gf: 0.5, ga: 3 }), referee: [], league: LEAGUE });
  close(p.result.home + p.result.draw + p.result.away, 1, 0.01);
  assert.ok(p.result.home > 0.7);
  assert.equal(p.winnerPick.selection, 'home');
  assert.equal(p.winnerPick.team, 'Fuerte');
  assert.ok(p.winnerPick.expectedValue !== null);
});

test('rangos de córners: mínimas < esperado < máximas, con confianza ≥ 75 %', () => {
  const p = predictMatch(MATCH, { home: recs(12, { gf: 1, ga: 1, cf: 7, ca: 4 }), away: recs(12, { gf: 1, ga: 1, cf: 4, ca: 6 }), referee: [], league: LEAGUE });
  assert.ok(p.corners.minimum.line < p.corners.expected);
  assert.ok(p.corners.maximum.line > p.corners.expected);
  assert.ok(p.corners.minimum.probability >= 0.75 && p.corners.maximum.probability >= 0.75);
});

test('un árbitro estricto eleva las tarjetas esperadas', () => {
  const ctx = { home: recs(12, { gf: 1, ga: 1 }), away: recs(12, { gf: 1, ga: 1 }), league: LEAGUE };
  const strict = Array.from({ length: 20 }, (_, i) => ({ date: addDays('2026-12-01', -10 * i), yellowTotal: 8, redTotal: 0 }));
  const base = predictMatch({ ...MATCH, referee: null }, { ...ctx, referee: [] });
  const withRef = predictMatch({ ...MATCH, referee: 'R. Estricto' }, { ...ctx, referee: strict });
  assert.ok(withRef.yellowCards.expected > base.yellowCards.expected + 1);
  assert.equal(withRef.referee.strictness, 'estricto');
});

test('perfil arbitral sin historial vuelve a la media de liga', () => {
  const r = refereeProfile('Nuevo', [], LEAGUE, new Date());
  assert.equal(r.yellowsPerMatch, LEAGUE.yellows);
  assert.equal(r.strictness, 'promedio');
  assert.equal(refereeProfile(null, [], LEAGUE, new Date()), null);
});

test('sin datos de saques de banda el mercado se desactiva (no se inventa)', () => {
  const p = predictMatch(MATCH, { home: recs(5, { gf: 1, ga: 1 }), away: recs(5, { gf: 1, ga: 1 }), referee: [], league: LEAGUE });
  assert.equal(p.throwIns.available, false);
  assert.ok(!p.highlights.some((h) => h.market === 'Saques de banda'));
});

test('pocas muestras ⇒ calidad de datos baja y probabilidades moderadas', () => {
  const p = predictMatch(MATCH, { home: recs(2, { gf: 5, ga: 0 }), away: recs(2, { gf: 0, ga: 5 }), referee: [], league: LEAGUE });
  assert.ok(p.dataQuality < 0.4);
  assert.ok(p.result.home < 0.8);
});

test('matriz Dixon-Coles normalizada', () => {
  const m = scoreMatrix(1.4, 1.1);
  close(m.flat().reduce((a, b) => a + b, 0), 1);
});

// ---------- Selector ----------
function item(id, day, prob, quality = 1) {
  return { match: { id, kickoff: `${day}T18:00:00Z` }, prediction: { dataQuality: quality, winnerPick: { probability: prob, confidence: prob } } };
}
const ld = (iso) => iso.slice(0, 10);

test('selector respeta ventana, umbral, límite, orden y no rellena', () => {
  const items = [];
  for (let d = 0; d < 35; d++) for (let i = 0; i < 3; i++) items.push(item(`m${d}-${i}`, addDays('2026-12-15', d), 0.45 + ((d * 3 + i) % 50) / 100));
  items.push(item('pasado', '2026-12-10', 0.99));
  items.push(item('m0-0', '2026-12-15', 0.99)); // duplicado
  for (const key of Object.keys(HORIZONS)) {
    const r = selectPicks(items, key, '2026-12-15', ld);
    const h = HORIZONS[key];
    assert.ok(r.returned <= h.limit, key);
    assert.ok(r.picks.every((p) => p.prediction.winnerPick.probability >= h.minProbability), key);
    assert.ok(r.picks.every((p) => p.match.kickoff.slice(0, 10) >= '2026-12-15' && p.match.kickoff.slice(0, 10) <= r.to), key);
    assert.equal(new Set(r.picks.map((p) => p.match.id)).size, r.picks.length, key);
    for (let i = 1; i < r.picks.length; i++) assert.ok(r.picks[i - 1].prediction.winnerPick.confidence >= r.picks[i].prediction.winnerPick.confidence);
  }
  assert.equal(selectPicks(items, '3dias', '2026-12-15', ld).to, '2026-12-17');
  const few = selectPicks([item('a', '2026-12-15', 0.9), item('b', '2026-12-15', 0.55)], 'mes', '2026-12-15', ld);
  assert.equal(few.returned, 1);
  assert.throws(() => selectPicks([], 'nope', '2026-12-15', ld), RangeError);
});

test('selector excluye datos de baja calidad en horizontes de alta confianza', () => {
  const r = selectPicks([item('x', '2026-12-16', 0.9, 0.5)], '2semanas', '2026-12-15', ld);
  assert.equal(r.returned, 0);
});

// ---------- Evaluación ----------
test('evaluación: Brier, acierto y calibración', () => {
  assert.equal(outcomeOf({ home: 2, away: 1 }), 'home');
  assert.equal(outcomeOf({ home: 1, away: 1 }), 'draw');
  close(brier1x2({ home: 1, draw: 0, away: 0 }, 'home'), 0);
  const pred = { result: { home: 0.7, draw: 0.2, away: 0.1 }, winnerPick: { selection: 'home', probability: 0.7 }, corners: { minimum: { line: 7.5 } } };
  const ev = evaluate([{ prediction: pred, result: { home: 2, away: 0 }, stats: { corners: 9 } }, { prediction: pred, result: { home: 0, away: 1 }, stats: { corners: 5 } }]);
  assert.equal(ev.matches, 2);
  assert.equal(ev.winnerHitRate, 0.5);
  assert.equal(ev.cornersMinimumHitRate, 0.5);
  assert.equal(ev.calibration[0].bucket, '70-80%');
  assert.deepEqual(evaluate([]), { matches: 0 });
});
