// Proveedor de DEMOSTRACIÓN: ligas, equipos y árbitros FICTICIOS generados de forma determinista.
// Sirve para probar la aplicación sin clave de API. Nunca debe presentarse como datos reales.

import { rng, hashString, samplePoisson, addDaysIso } from './demo-utils.js';
import { scoreMatrix } from '../engine/model.js';
import { oddsWithMargin } from '../engine/odds.js';

const LEAGUES = [
  { id: 'L1', name: 'Liga Demo Norte', country: 'Demolandia', homeGoals: 1.55, awayGoals: 1.2, corners: 10.2, yellows: 4.4, offsides: 3.6, throwIns: 42 },
  { id: 'L2', name: 'Liga Demo Sur', country: 'Demolandia', homeGoals: 1.45, awayGoals: 1.1, corners: 9.6, yellows: 5.1, offsides: 3.9, throwIns: 44 },
  { id: 'L3', name: 'Primera Demo Andina', country: 'Ficticia', homeGoals: 1.6, awayGoals: 1.05, corners: 9.1, yellows: 5.4, offsides: 3.2, throwIns: 40 },
  { id: 'L4', name: 'Superliga Demo Atlántica', country: 'Ficticia', homeGoals: 1.65, awayGoals: 1.3, corners: 10.6, yellows: 3.9, offsides: 4.1, throwIns: 43 },
  { id: 'L5', name: 'Copa Demo Continental', country: 'Internacional', homeGoals: 1.5, awayGoals: 1.15, corners: 9.9, yellows: 4.8, offsides: 3.7, throwIns: 41 },
];
const PREFIX = ['Atlético', 'Deportivo', 'Real', 'Unión', 'Sporting', 'Racing', 'Club', 'Juventud'];
const SUFFIX = ['Norte', 'del Valle', 'Ribereño', 'Central', 'Andino', 'Costero', 'Imperial', 'Minero', 'del Puerto', 'Celeste'];
const REF_NAMES = ['A. Romero', 'B. Salazar', 'C. Ibarra', 'D. Paredes', 'E. Quiroga', 'F. Medina', 'G. Ortega', 'H. Navarro'];

function buildWorld() {
  const r = rng(20261215);
  const teams = [];
  const referees = [];
  for (const lg of LEAGUES) {
    for (let i = 0; i < 10; i++) {
      teams.push({
        id: `${lg.id}-T${i}`,
        name: `${PREFIX[i % PREFIX.length]} ${SUFFIX[(i * 3 + lg.id.charCodeAt(1)) % SUFFIX.length]}`,
        league: lg.id,
        attack: 0.6 + r() * 0.9,
        defence: 0.6 + r() * 0.9, // >1 concede más
        cornerGen: 0.75 + r() * 0.5,
        cardRate: 0.7 + r() * 0.6,
        offsideRate: 0.6 + r() * 0.8,
        throwRate: 0.85 + r() * 0.3,
      });
    }
    for (let i = 0; i < 4; i++) {
      referees.push({ id: `${lg.id}-R${i}`, name: `${REF_NAMES[(i + lg.id.charCodeAt(1)) % REF_NAMES.length]} (${lg.id})`, league: lg.id, strictness: 0.7 + r() * 0.7 });
    }
  }
  return { teams, referees, leagues: new Map(LEAGUES.map((l) => [l.id, l])) };
}

const WORLD = buildWorld();
const teamById = new Map(WORLD.teams.map((t) => [t.id, t]));
const refByName = new Map(WORLD.referees.map((x) => [x.name, x]));

function lambdas(home, away, lg) {
  return { lh: lg.homeGoals * home.attack * away.defence, la: lg.awayGoals * away.attack * home.defence };
}

/** Simula estadísticas completas de un partido a partir de las tendencias latentes. */
function simulate(home, away, lg, referee, seed) {
  const rand = rng(seed);
  const { lh, la } = lambdas(home, away, lg);
  const refF = referee ? referee.strictness : 1;
  return {
    goalsHome: samplePoisson(lh, rand),
    goalsAway: samplePoisson(la, rand),
    cornersHome: samplePoisson((lg.corners / 2) * home.cornerGen * 1.05, rand),
    cornersAway: samplePoisson((lg.corners / 2) * away.cornerGen * 0.95, rand),
    yellowHome: samplePoisson((lg.yellows / 2) * home.cardRate * refF, rand),
    yellowAway: samplePoisson((lg.yellows / 2) * away.cardRate * refF, rand),
    offsidesHome: samplePoisson((lg.offsides / 2) * home.offsideRate, rand),
    offsidesAway: samplePoisson((lg.offsides / 2) * away.offsideRate, rand),
    throwInsHome: samplePoisson((lg.throwIns / 2) * home.throwRate, rand),
    throwInsAway: samplePoisson((lg.throwIns / 2) * away.throwRate, rand),
  };
}

function fixturesOn(dateIso) {
  const rand = rng(hashString(`fx:${dateIso}`));
  const out = [];
  for (const lg of LEAGUES) {
    const count = Math.floor(rand() * 5); // 0–4 partidos por liga y día
    const pool = WORLD.teams.filter((t) => t.league === lg.id).map((t) => t.id);
    for (let i = 0; i < count && pool.length >= 2; i++) {
      const h = pool.splice(Math.floor(rand() * pool.length), 1)[0];
      const a = pool.splice(Math.floor(rand() * pool.length), 1)[0];
      const refs = WORLD.referees.filter((x) => x.league === lg.id);
      const ref = rand() < 0.9 ? refs[Math.floor(rand() * refs.length)] : null;
      const hour = 12 + Math.floor(rand() * 10);
      const home = teamById.get(h);
      const away = teamById.get(a);
      const { lh, la } = lambdas(home, away, lg);
      const m = scoreMatrix(lh, la);
      let ph = 0, pd = 0, pa = 0;
      m.forEach((row, x) => row.forEach((p, y) => (x > y ? (ph += p) : x === y ? (pd += p) : (pa += p))));
      const noise = () => 1 + (rand() - 0.5) * 0.12;
      const [oh, od, oa] = oddsWithMargin([ph * noise(), pd * noise(), pa * noise()], 0.06);
      out.push({
        id: `demo-${dateIso}-${lg.id}-${i}`,
        kickoff: `${dateIso}T${String(hour).padStart(2, '0')}:00:00Z`,
        league: { id: lg.id, name: lg.name, country: lg.country },
        home: { id: home.id, name: home.name },
        away: { id: away.id, name: away.name },
        referee: ref?.name ?? null,
        odds: { home: oh, draw: od, away: oa },
        result: null,
      });
    }
  }
  return out;
}

export function createDemoProvider({ today } = {}) {
  return {
    name: 'demo',
    isDemo: true,
    async listMatches(from, to) {
      const out = [];
      for (let d = from; d <= to; d = addDaysIso(d, 1)) out.push(...fixturesOn(d));
      // Partidos ya jugados: añadimos el resultado simulado (útil para la evaluación del modelo).
      const ref = today ?? new Date().toISOString().slice(0, 10);
      return out.map((m) => (m.kickoff.slice(0, 10) < ref ? { ...m, result: resultOf(m) } : m));
    },
    async getContext(match) {
      const lg = WORLD.leagues.get(match.league.id);
      const history = (teamId) => {
        const team = teamById.get(teamId);
        const rand = rng(hashString(`h:${teamId}:${match.kickoff.slice(0, 10)}`));
        const opponents = WORLD.teams.filter((t) => t.league === team.league && t.id !== teamId);
        const recs = [];
        for (let i = 1; i <= 12; i++) {
          const opp = opponents[Math.floor(rand() * opponents.length)];
          const isHome = i % 2 === 0;
          const s = simulate(isHome ? team : opp, isHome ? opp : team, lg, null, hashString(`${teamId}:${match.id}:${i}`));
          const [f, a] = isHome ? ['Home', 'Away'] : ['Away', 'Home'];
          recs.push({
            date: addDaysIso(match.kickoff.slice(0, 10), -7 * i),
            venue: isHome ? 'home' : 'away',
            goalsFor: s[`goals${f}`], goalsAgainst: s[`goals${a}`],
            cornersFor: s[`corners${f}`], cornersAgainst: s[`corners${a}`],
            yellowFor: s[`yellow${f}`], yellowAgainst: s[`yellow${a}`],
            offsidesFor: s[`offsides${f}`], offsidesAgainst: s[`offsides${a}`],
            throwInsFor: s[`throwIns${f}`], throwInsAgainst: s[`throwIns${a}`],
          });
        }
        return recs;
      };
      const referee = refByName.get(match.referee);
      const refRecords = [];
      if (referee) {
        const rand = rng(hashString(`r:${referee.id}:${match.id}`));
        for (let i = 1; i <= 15; i++) {
          refRecords.push({
            date: addDaysIso(match.kickoff.slice(0, 10), -10 * i),
            yellowTotal: samplePoisson(lg.yellows * referee.strictness, rand),
            redTotal: rand() < 0.12 ? 1 : 0,
          });
        }
      }
      return {
        home: history(match.home.id),
        away: history(match.away.id),
        referee: refRecords,
        league: { homeGoals: lg.homeGoals, awayGoals: lg.awayGoals, corners: lg.corners, yellows: lg.yellows, offsides: lg.offsides, throwIns: lg.throwIns },
      };
    },
  };
}

export function resultOf(match) {
  const lg = WORLD.leagues.get(match.league.id);
  const s = simulate(teamById.get(match.home.id), teamById.get(match.away.id), lg, refByName.get(match.referee), hashString(`res:${match.id}`));
  return { home: s.goalsHome, away: s.goalsAway, corners: s.cornersHome + s.cornersAway };
}
