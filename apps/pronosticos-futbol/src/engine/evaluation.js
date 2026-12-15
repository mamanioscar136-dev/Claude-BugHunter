// Evaluación honesta del modelo: aciertos, Brier y log-loss sobre partidos ya jugados.

export function outcomeOf(result) {
  if (result.home > result.away) return 'home';
  if (result.home < result.away) return 'away';
  return 'draw';
}

/** Brier multiclase 1X2 (0 = perfecto, 2 = peor). Un modelo "33/33/33" obtiene ≈0.667. */
export function brier1x2(probs, outcome) {
  return ['home', 'draw', 'away'].reduce((s, k) => s + (probs[k] - (k === outcome ? 1 : 0)) ** 2, 0);
}

export function logLoss1x2(probs, outcome) {
  return -Math.log(Math.max(1e-12, probs[outcome]));
}

/**
 * @param {Array<{prediction:object, result:{home:number,away:number}}>} rows
 */
export function evaluate(rows) {
  if (!rows.length) return { matches: 0 };
  let brier = 0, logLoss = 0, winnerHits = 0, cornersMinHits = 0, cornersMinN = 0;
  const buckets = new Map(); // calibración por tramos de 10 %
  for (const { prediction, result, stats } of rows) {
    const o = outcomeOf(result);
    brier += brier1x2(prediction.result, o);
    logLoss += logLoss1x2(prediction.result, o);
    const pick = prediction.winnerPick;
    const hit = pick.selection === o;
    if (hit) winnerHits++;
    const b = Math.min(9, Math.floor(pick.probability * 10));
    const cur = buckets.get(b) ?? { n: 0, hits: 0, sumP: 0 };
    cur.n++; cur.hits += hit ? 1 : 0; cur.sumP += pick.probability;
    buckets.set(b, cur);
    if (stats?.corners != null && prediction.corners.minimum) {
      cornersMinN++;
      if (stats.corners > prediction.corners.minimum.line) cornersMinHits++;
    }
  }
  const n = rows.length;
  return {
    matches: n,
    winnerHitRate: winnerHits / n,
    brier: brier / n,
    logLoss: logLoss / n,
    cornersMinimumHitRate: cornersMinN ? cornersMinHits / cornersMinN : null,
    calibration: [...buckets.entries()]
      .sort((a, b) => a[0] - b[0])
      .map(([b, v]) => ({ bucket: `${b * 10}-${b * 10 + 10}%`, n: v.n, predicted: v.sumP / v.n, observed: v.hits / v.n })),
  };
}
