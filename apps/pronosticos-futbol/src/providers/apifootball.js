// Adaptador para API-Football v3 (api-sports.io). Requiere API_FOOTBALL_KEY (plan con cobertura de estadísticas).
// Endpoints usados (verificados en la documentación v3, dic-2026):
//   GET /fixtures?date=YYYY-MM-DD           partidos del día (todas las ligas cubiertas)
//   GET /fixtures?team=ID&last=N            últimos partidos de un equipo
//   GET /fixtures?league=ID&season=YYYY&status=FT   partidos jugados de la liga (medias y árbitros)
//   GET /fixtures?ids=a-b-c (máx. 20)       detalle con estadísticas por partido
// Limitación conocida: API-Football NO publica saques de banda ⇒ el mercado queda desactivado.

import { addDaysIso } from './demo-utils.js';

const BASE = 'https://v3.football.api-sports.io';
const DEFAULTS = { corners: 10, yellows: 4.5, offsides: 3.8, homeGoals: 1.5, awayGoals: 1.2 };

class TtlCache {
  constructor() { this.map = new Map(); }
  get(k) {
    const e = this.map.get(k);
    if (!e) return undefined;
    if (e.exp < Date.now()) { this.map.delete(k); return undefined; }
    return e.v;
  }
  set(k, v, ttlMs) { this.map.set(k, { v, exp: Date.now() + ttlMs }); if (this.map.size > 5000) this.map.delete(this.map.keys().next().value); }
}

export function statValue(stats, teamId, type) {
  const block = stats?.find((s) => String(s.team?.id) === String(teamId));
  const v = block?.statistics?.find((x) => x.type === type)?.value;
  if (v === null || v === undefined) return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

export function mapFixture(f) {
  const played = ['FT', 'AET', 'PEN'].includes(f.fixture?.status?.short);
  return {
    id: String(f.fixture.id),
    kickoff: new Date(f.fixture.date).toISOString(),
    league: { id: String(f.league.id), name: f.league.name, country: f.league.country, season: f.league.season },
    home: { id: String(f.teams.home.id), name: f.teams.home.name },
    away: { id: String(f.teams.away.id), name: f.teams.away.name },
    referee: f.fixture.referee ? String(f.fixture.referee).split(',')[0].trim() : null,
    odds: null, // las cuotas requieren /odds (otro consumo de cuota); se dejan opcionales
    result: played ? { home: f.goals.home, away: f.goals.away } : null,
  };
}

/** Convierte un partido jugado (con estadísticas) en un registro desde el punto de vista de teamId. */
export function toTeamRecord(f, teamId) {
  const isHome = String(f.teams.home.id) === String(teamId);
  const oppId = isHome ? f.teams.away.id : f.teams.home.id;
  const s = f.statistics;
  return {
    date: f.fixture.date,
    venue: isHome ? 'home' : 'away',
    goalsFor: isHome ? f.goals.home : f.goals.away,
    goalsAgainst: isHome ? f.goals.away : f.goals.home,
    cornersFor: statValue(s, teamId, 'Corner Kicks'),
    cornersAgainst: statValue(s, oppId, 'Corner Kicks'),
    yellowFor: statValue(s, teamId, 'Yellow Cards'),
    yellowAgainst: statValue(s, oppId, 'Yellow Cards'),
    offsidesFor: statValue(s, teamId, 'Offsides'),
    offsidesAgainst: statValue(s, oppId, 'Offsides'),
    throwInsFor: null,
    throwInsAgainst: null,
  };
}

export function createApiFootballProvider({ apiKey, fetchImpl = fetch, lastN = 10, timeoutMs = 10_000 } = {}) {
  if (!apiKey) throw new Error('API_FOOTBALL_KEY no configurada');
  const cache = new TtlCache();

  async function get(path, params, ttlMs) {
    const qs = new URLSearchParams(params).toString();
    const key = `${path}?${qs}`;
    const hit = cache.get(key);
    if (hit) return hit;
    const res = await fetchImpl(`${BASE}${path}?${qs}`, {
      headers: { 'x-apisports-key': apiKey, accept: 'application/json' },
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) throw new Error(`API-Football ${res.status} en ${path}`);
    const body = await res.json();
    const errs = body.errors && (Array.isArray(body.errors) ? body.errors : Object.values(body.errors));
    if (errs?.length) throw new Error(`API-Football: ${errs.join('; ')}`);
    cache.set(key, body.response ?? [], ttlMs);
    return body.response ?? [];
  }

  async function withStats(ids) {
    const out = [];
    for (let i = 0; i < ids.length; i += 20) {
      out.push(...(await get('/fixtures', { ids: ids.slice(i, i + 20).join('-') }, 24 * 3600_000)));
    }
    return out;
  }

  async function leagueAverages(match) {
    const played = await get('/fixtures', { league: match.league.id, season: match.league.season, status: 'FT' }, 12 * 3600_000).catch(() => []);
    if (!played.length) return { played, avg: { ...DEFAULTS, throwIns: null } };
    const sum = played.reduce((a, f) => ({ h: a.h + (f.goals.home ?? 0), a: a.a + (f.goals.away ?? 0) }), { h: 0, a: 0 });
    return { played, avg: { ...DEFAULTS, homeGoals: sum.h / played.length, awayGoals: sum.a / played.length, throwIns: null } };
  }

  return {
    name: 'api-football',
    isDemo: false,
    async listMatches(from, to) {
      const out = [];
      for (let d = from; d <= to; d = addDaysIso(d, 1)) {
        const day = await get('/fixtures', { date: d }, d === from ? 10 * 60_000 : 6 * 3600_000);
        out.push(...day.map(mapFixture));
      }
      return out;
    },
    async getContext(match) {
      const { played, avg } = await leagueAverages(match);
      const lastFor = async (teamId) => {
        const list = await get('/fixtures', { team: teamId, last: String(lastN), status: 'FT' }, 12 * 3600_000);
        const detailed = await withStats(list.map((f) => f.fixture.id));
        return detailed.map((f) => toTeamRecord(f, teamId));
      };
      const [home, away] = await Promise.all([lastFor(match.home.id), lastFor(match.away.id)]);

      // Historial del árbitro: partidos jugados de la liga con el mismo árbitro (últimos 10).
      let referee = [];
      if (match.referee) {
        const refFx = played
          .filter((f) => f.fixture.referee && f.fixture.referee.split(',')[0].trim() === match.referee)
          .slice(-10);
        const detailed = await withStats(refFx.map((f) => f.fixture.id));
        referee = detailed.map((f) => ({
          date: f.fixture.date,
          yellowTotal: (statValue(f.statistics, f.teams.home.id, 'Yellow Cards') ?? 0) + (statValue(f.statistics, f.teams.away.id, 'Yellow Cards') ?? 0),
          redTotal: (statValue(f.statistics, f.teams.home.id, 'Red Cards') ?? 0) + (statValue(f.statistics, f.teams.away.id, 'Red Cards') ?? 0),
        }));
      }

      // Medias de córners/tarjetas/fueras de juego a partir de la muestra disponible.
      const recs = [...home, ...away];
      const mean = (f) => {
        const v = recs.map((r) => (r[`${f}For`] ?? NaN) + (r[`${f}Against`] ?? NaN)).filter(Number.isFinite);
        return v.length >= 6 ? v.reduce((a, b) => a + b, 0) / v.length : null;
      };
      return {
        home,
        away,
        referee,
        league: { ...avg, corners: mean('corners') ?? avg.corners, yellows: mean('yellow') ?? avg.yellows, offsides: mean('offsides') ?? avg.offsides },
      };
    },
  };
}
