// Modelo de pronóstico por partido.
//  - Goles: Poisson bivariante independiente con ajuste Dixon-Coles para marcadores bajos.
//  - Córners, tarjetas, saques de banda, fueras de juego: binomial negativa (sobredispersión).
//  - Árbitro: su media de amarillas (contraída hacia la liga) pondera el total esperado de tarjetas.
//  - Todas las medias usan decaimiento temporal y contracción bayesiana según tamaño de muestra.

import { decayedMean, shrink, distribution, probOver, poissonPmf, round, clamp01 } from '../lib/stats.js';
import { fairOdds, expectedValue } from './odds.js';

export const MODEL_VERSION = '1.0.0';

const CFG = {
  halfLifeDays: 120,
  shrinkK: 14,
  refereeShrinkK: 8,
  refereeWeight: 0.5, // peso del árbitro frente a los equipos en el total de tarjetas
  rho: -0.08, // corrección Dixon-Coles
  maxGoals: 10,
  dispersion: { corners: 14, yellows: 9, offsides: 7, throwIns: 45 },
  lines: {
    goals: [1.5, 2.5, 3.5],
    corners: [5.5, 6.5, 7.5, 8.5, 9.5, 10.5, 11.5, 12.5, 13.5],
    yellows: [1.5, 2.5, 3.5, 4.5, 5.5, 6.5],
    offsides: [0.5, 1.5, 2.5, 3.5, 4.5, 5.5],
    throwIns: [30.5, 34.5, 38.5, 42.5, 46.5, 50.5],
  },
  // "Mínimas": línea más alta cuyo Más de X alcanza este umbral; "Máximas": línea más baja cuyo Menos de Y lo alcanza.
  rangeConfidence: 0.75,
};

function dcTau(h, a, lh, la, rho) {
  if (h === 0 && a === 0) return 1 - lh * la * rho;
  if (h === 0 && a === 1) return 1 + lh * rho;
  if (h === 1 && a === 0) return 1 + la * rho;
  if (h === 1 && a === 1) return 1 - rho;
  return 1;
}

export function scoreMatrix(lh, la, rho = CFG.rho, max = CFG.maxGoals) {
  const m = [];
  let sum = 0;
  for (let h = 0; h <= max; h++) {
    m[h] = [];
    for (let a = 0; a <= max; a++) {
      const p = Math.max(0, poissonPmf(h, lh) * poissonPmf(a, la) * dcTau(h, a, lh, la, rho));
      m[h][a] = p;
      sum += p;
    }
  }
  for (let h = 0; h <= max; h++) for (let a = 0; a <= max; a++) m[h][a] /= sum;
  return m;
}

function goalMarkets(matrix) {
  let home = 0, draw = 0, away = 0, btts = 0;
  const totals = [];
  let best = { h: 0, a: 0, p: 0 };
  matrix.forEach((row, h) =>
    row.forEach((p, a) => {
      if (h > a) home += p;
      else if (h === a) draw += p;
      else away += p;
      if (h > 0 && a > 0) btts += p;
      totals[h + a] = (totals[h + a] ?? 0) + p;
      if (p > best.p) best = { h, a, p };
    }),
  );
  const over = Object.fromEntries(CFG.lines.goals.map((l) => [l, probOver(totals, l)]));
  return { home, draw, away, btts, over, mostLikely: best };
}

/** Rango mínimo/máximo con confianza y todas las líneas Más/Menos. */
function rangeMarket(mean, r, lines) {
  const dist = distribution(mean, r);
  const table = lines.map((line) => {
    const over = probOver(dist, line);
    return { line, over: round(over), under: round(1 - over) };
  });
  const minimum = [...table].reverse().find((t) => t.over >= CFG.rangeConfidence) ?? null;
  const maximum = table.find((t) => t.under >= CFG.rangeConfidence) ?? null;
  return {
    expected: round(mean, 2),
    minimum: minimum && { line: minimum.line, probability: minimum.over },
    maximum: maximum && { line: maximum.line, probability: maximum.under },
    lines: table,
  };
}

function teamRate(records, forField, againstField, refDate, prior) {
  const f = decayedMean(records, forField, refDate, CFG.halfLifeDays);
  const a = decayedMean(records, againstField, refDate, CFG.halfLifeDays);
  return {
    for: shrink(f.mean, f.n, prior, CFG.shrinkK),
    against: shrink(a.mean, a.n, prior, CFG.shrinkK),
    n: Math.min(f.n, a.n),
  };
}

/** Calidad de datos 0–1 según partidos efectivos disponibles (10+ por equipo ⇒ 1). */
function dataQuality(nHome, nAway, hasReferee) {
  const q = (Math.min(nHome, 10) + Math.min(nAway, 10)) / 20;
  return round(clamp01(q * (hasReferee ? 1 : 0.95)), 2);
}

/**
 * @param {import('../providers/provider.js').Match} match
 * @param {import('../providers/provider.js').MatchContext} ctx
 */
export function predictMatch(match, ctx, now = new Date(match.kickoff)) {
  const L = ctx.league;
  const perTeamGoals = (L.homeGoals + L.awayGoals) / 2;

  // --- Goles ---
  const gH = teamRate(ctx.home, 'goalsFor', 'goalsAgainst', now, perTeamGoals);
  const gA = teamRate(ctx.away, 'goalsFor', 'goalsAgainst', now, perTeamGoals);
  const lambdaHome = L.homeGoals * (gH.for / perTeamGoals) * (gA.against / perTeamGoals);
  const lambdaAway = L.awayGoals * (gA.for / perTeamGoals) * (gH.against / perTeamGoals);
  const g = goalMarkets(scoreMatrix(lambdaHome, lambdaAway));

  // --- Córners (por equipo: lo que genera + lo que concede el rival) ---
  const half = (x) => (x == null ? null : x / 2);
  const cH = teamRate(ctx.home, 'cornersFor', 'cornersAgainst', now, L.corners / 2);
  const cA = teamRate(ctx.away, 'cornersFor', 'cornersAgainst', now, L.corners / 2);
  const cornersHome = (cH.for + cA.against) / 2;
  const cornersAway = (cA.for + cH.against) / 2;

  // --- Tarjetas amarillas: equipos + árbitro ---
  const yH = teamRate(ctx.home, 'yellowFor', 'yellowAgainst', now, L.yellows / 2);
  const yA = teamRate(ctx.away, 'yellowFor', 'yellowAgainst', now, L.yellows / 2);
  const teamsYellows = (yH.for + yA.against) / 2 + (yA.for + yH.against) / 2;
  const ref = refereeProfile(match.referee, ctx.referee, L, now);
  const yellowsTotal = ref
    ? (1 - CFG.refereeWeight) * teamsYellows + CFG.refereeWeight * ref.yellowsPerMatch
    : teamsYellows;

  // --- Fueras de juego ---
  const oH = teamRate(ctx.home, 'offsidesFor', 'offsidesAgainst', now, L.offsides / 2);
  const oA = teamRate(ctx.away, 'offsidesFor', 'offsidesAgainst', now, L.offsides / 2);
  const offsidesTotal = (oH.for + oA.against) / 2 + (oA.for + oH.against) / 2;

  // --- Saques de banda: muchos proveedores no los publican ⇒ mercado desactivado sin datos ---
  const throwInsAvailable =
    L.throwIns != null && [...ctx.home, ...ctx.away].some((r) => r.throwInsFor != null);
  let throwIns = { available: false, reason: 'El proveedor de datos no publica saques de banda.' };
  if (throwInsAvailable) {
    const tH = teamRate(ctx.home, 'throwInsFor', 'throwInsAgainst', now, half(L.throwIns));
    const tA = teamRate(ctx.away, 'throwInsFor', 'throwInsAgainst', now, half(L.throwIns));
    const total = (tH.for + tA.against) / 2 + (tA.for + tH.against) / 2;
    throwIns = { available: true, ...rangeMarket(total, CFG.dispersion.throwIns, CFG.lines.throwIns) };
  }

  const quality = dataQuality(Math.min(gH.n, cH.n || gH.n), Math.min(gA.n, cA.n || gA.n), !!ref);

  const prediction = {
    matchId: match.id,
    modelVersion: MODEL_VERSION,
    dataQuality: quality,
    sample: { home: round(gH.n, 1), away: round(gA.n, 1) },
    goals: {
      expectedHome: round(lambdaHome, 2),
      expectedAway: round(lambdaAway, 2),
      mostLikelyScore: `${g.mostLikely.h}-${g.mostLikely.a}`,
      btts: round(g.btts),
      over: Object.fromEntries(Object.entries(g.over).map(([k, v]) => [k, round(v)])),
    },
    result: { home: round(g.home), draw: round(g.draw), away: round(g.away) },
    doubleChance: { homeOrDraw: round(g.home + g.draw), awayOrDraw: round(g.away + g.draw), noDraw: round(g.home + g.away) },
    corners: {
      expectedHome: round(cornersHome, 2),
      expectedAway: round(cornersAway, 2),
      ...rangeMarket(cornersHome + cornersAway, CFG.dispersion.corners, CFG.lines.corners),
    },
    yellowCards: rangeMarket(yellowsTotal, CFG.dispersion.yellows, CFG.lines.yellows),
    offsides: rangeMarket(offsidesTotal, CFG.dispersion.offsides, CFG.lines.offsides),
    throwIns,
    referee: ref,
  };
  prediction.winnerPick = winnerPick(match, prediction);
  prediction.highlights = highlights(prediction);
  return prediction;
}

export function refereeProfile(name, records, league, now) {
  if (!name) return null;
  const y = decayedMean(records ?? [], 'yellowTotal', now, 365);
  const r = decayedMean(records ?? [], 'redTotal', now, 365);
  const yellowsPerMatch = shrink(y.mean, y.n, league.yellows, CFG.refereeShrinkK);
  const ratio = yellowsPerMatch / league.yellows;
  return {
    name,
    matches: (records ?? []).length,
    yellowsPerMatch: round(yellowsPerMatch, 2),
    redsPerMatch: Number.isFinite(r.mean) ? round(r.mean, 2) : null,
    leagueYellowsPerMatch: round(league.yellows, 2),
    strictness: ratio >= 1.15 ? 'estricto' : ratio <= 0.85 ? 'permisivo' : 'promedio',
  };
}

/** Selección de ganador: equipo con mayor probabilidad de victoria (nunca el empate como "ganador"). */
function winnerPick(match, p) {
  const homeFav = p.result.home >= p.result.away;
  const probability = homeFav ? p.result.home : p.result.away;
  const marketOdds = match.odds ? (homeFav ? match.odds.home : match.odds.away) : null;
  return {
    selection: homeFav ? 'home' : 'away',
    team: homeFav ? match.home.name : match.away.name,
    probability,
    fairOdds: fairOdds(probability),
    marketOdds,
    expectedValue: marketOdds ? round(expectedValue(probability, marketOdds), 3) : null,
    // Confianza = probabilidad ajustada por calidad de datos (penaliza muestras pequeñas).
    confidence: round(probability * (0.8 + 0.2 * p.dataQuality)),
  };
}

/** Mercados más probables del partido (para la ficha y listados secundarios). */
function highlights(p) {
  const c = [];
  const push = (market, label, probability) => c.push({ market, label, probability, fairOdds: fairOdds(probability) });
  push('1X2', 'Gana local', p.result.home);
  push('1X2', 'Gana visitante', p.result.away);
  push('Doble oportunidad', '1X', p.doubleChance.homeOrDraw);
  push('Doble oportunidad', 'X2', p.doubleChance.awayOrDraw);
  for (const [line, prob] of Object.entries(p.goals.over)) {
    push('Goles', `Más de ${line}`, prob);
    push('Goles', `Menos de ${line}`, round(1 - prob));
  }
  push('Ambos marcan', 'Sí', p.goals.btts);
  push('Ambos marcan', 'No', round(1 - p.goals.btts));
  const addRange = (market, r) => {
    if (r?.minimum) push(market, `Más de ${r.minimum.line} (mínimas)`, r.minimum.probability);
    if (r?.maximum) push(market, `Menos de ${r.maximum.line} (máximas)`, r.maximum.probability);
  };
  addRange('Córners', p.corners);
  addRange('Tarjetas amarillas', p.yellowCards);
  addRange('Fueras de juego', p.offsides);
  if (p.throwIns.available) addRange('Saques de banda', p.throwIns);
  return c.sort((a, b) => b.probability - a.probability).slice(0, 6);
}
