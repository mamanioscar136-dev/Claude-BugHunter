// Selección de ganadores por horizonte temporal.
// Regla de honestidad: si no hay suficientes partidos que superen el umbral, se devuelven menos
// (nunca se "rellena" la lista con pronósticos débiles para llegar al número).

export const HORIZONS = {
  hoy: { label: 'Hoy', days: 1, limit: 10, minProbability: 0.5, minQuality: 0.4 },
  '3dias': { label: 'Próximos 3 días', days: 3, limit: 20, minProbability: 0.52, minQuality: 0.4 },
  semana: { label: 'Esta semana', days: 7, limit: 30, minProbability: 0.52, minQuality: 0.4 },
  '2semanas': { label: 'Alta confianza · 2 semanas', days: 14, limit: 20, minProbability: 0.6, minQuality: 0.7 },
  mes: { label: 'Máxima confianza · 1 mes', days: 30, limit: 30, minProbability: 0.65, minQuality: 0.75 },
};

/**
 * @param {Array<{match:object, prediction:object}>} items
 * @param {keyof HORIZONS} horizonKey
 * @param {string} todayIso  Fecha local de hoy YYYY-MM-DD
 * @param {(iso:string)=>string} localDate  Convierte un instante ISO a fecha local YYYY-MM-DD
 */
export function selectPicks(items, horizonKey, todayIso, localDate) {
  const h = HORIZONS[horizonKey];
  if (!h) throw new RangeError(`Horizonte desconocido: ${horizonKey}`);
  const end = addDays(todayIso, h.days - 1);
  const seen = new Set();
  const eligible = items.filter(({ match, prediction }) => {
    const d = localDate(match.kickoff);
    if (d < todayIso || d > end || seen.has(match.id)) return false;
    seen.add(match.id);
    return (
      prediction.winnerPick.probability >= h.minProbability && prediction.dataQuality >= h.minQuality
    );
  });
  eligible.sort(
    (a, b) =>
      b.prediction.winnerPick.confidence - a.prediction.winnerPick.confidence ||
      a.match.kickoff.localeCompare(b.match.kickoff),
  );
  const picks = eligible.slice(0, h.limit);
  return {
    horizon: horizonKey,
    label: h.label,
    from: todayIso,
    to: end,
    requested: h.limit,
    returned: picks.length,
    criteria: { minProbability: h.minProbability, minQuality: h.minQuality },
    analysed: items.filter(({ match }) => {
      const d = localDate(match.kickoff);
      return d >= todayIso && d <= end;
    }).length,
    picks,
  };
}

export function addDays(iso, n) {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}
