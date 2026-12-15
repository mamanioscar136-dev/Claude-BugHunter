// Orquestación: obtiene partidos del proveedor, calcula pronósticos (con caché) y arma los horizontes.
import { predictMatch } from '../engine/model.js';
import { selectPicks, HORIZONS, addDays } from '../engine/selector.js';
import { evaluate } from '../engine/evaluation.js';
import { assertProvider } from '../providers/provider.js';

export function localDateFn(timezone) {
  const fmt = new Intl.DateTimeFormat('en-CA', { timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit' });
  return (iso) => fmt.format(new Date(iso));
}

async function mapLimit(items, limit, fn) {
  const out = new Array(items.length);
  let i = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (i < items.length) {
      const idx = i++;
      out[idx] = await fn(items[idx], idx);
    }
  });
  await Promise.all(workers);
  return out;
}

export function createPredictionService({ provider, timezone, now = () => new Date(), cacheTtlMs = 15 * 60_000, logger = console }) {
  assertProvider(provider);
  const localDate = localDateFn(timezone);
  const cache = new Map(); // matchId → { exp, item }
  const errors = new Map();

  async function analyse(match) {
    const c = cache.get(match.id);
    if (c && c.exp > Date.now()) return c.item;
    try {
      const ctx = await provider.getContext(match);
      const item = { match, prediction: predictMatch(match, ctx) };
      cache.set(match.id, { exp: Date.now() + cacheTtlMs, item });
      return item;
    } catch (err) {
      errors.set(match.id, err.message);
      logger.warn?.(`[pronosticos] sin análisis para ${match.id}: ${err.message}`);
      return null;
    }
  }

  async function analyseRange(from, to) {
    const matches = await provider.listMatches(from, to);
    const results = await mapLimit(matches, 4, analyse);
    return results.filter(Boolean);
  }

  return {
    providerName: provider.name,
    isDemo: !!provider.isDemo,
    today: () => localDate(now().toISOString()),
    localDate,
    async picks(horizonKey) {
      if (!HORIZONS[horizonKey]) throw new RangeError('horizonte inválido');
      const today = localDate(now().toISOString());
      // Margen de 1 día en ambos extremos para cubrir diferencias de zona horaria UTC↔local.
      const items = await analyseRange(addDays(today, -1), addDays(today, HORIZONS[horizonKey].days));
      return selectPicks(items, horizonKey, today, localDate);
    },
    async matchesOn(dateIso) {
      const items = await analyseRange(addDays(dateIso, -1), addDays(dateIso, 1));
      return items
        .filter(({ match }) => localDate(match.kickoff) === dateIso)
        .sort((a, b) => a.match.kickoff.localeCompare(b.match.kickoff) || a.match.league.name.localeCompare(b.match.league.name));
    },
    async match(id) {
      for (const { item } of cache.values()) if (item.match.id === id) return item;
      // Si no está en caché, buscamos en una ventana razonable (±3 días / +30).
      const today = localDate(now().toISOString());
      const matches = await provider.listMatches(addDays(today, -3), addDays(today, 30));
      const m = matches.find((x) => x.id === id);
      return m ? analyse(m) : null;
    },
    /** Evaluación sobre partidos ya jugados de los últimos `days` días. */
    async backtest(days = 14) {
      const today = localDate(now().toISOString());
      const matches = (await provider.listMatches(addDays(today, -days), addDays(today, -1))).filter((m) => m.result);
      const rows = (await mapLimit(matches, 4, analyse)).filter(Boolean).map(({ match, prediction }) => ({
        prediction,
        result: match.result,
        stats: { corners: match.result.corners ?? null },
      }));
      return { from: addDays(today, -days), to: addDays(today, -1), ...evaluate(rows) };
    },
    errorCount: () => errors.size,
  };
}
