// Contrato de proveedores de datos. Toda integración externa se aísla detrás de esta interfaz
// para poder cambiar de fuente (API-Football, Sportmonks, Opta, CSV propio…) sin tocar el motor.

/**
 * @typedef {Object} Match
 * @property {string} id                     Identificador estable del proveedor.
 * @property {string} kickoff                ISO 8601 en UTC.
 * @property {{id:string,name:string,country:string}} league
 * @property {{id:string,name:string}} home
 * @property {{id:string,name:string}} away
 * @property {string|null} referee           Nombre del árbitro designado (si se conoce).
 * @property {{home:number,draw:number,away:number}|null} odds  Cuotas 1X2 de mercado (opcional).
 * @property {{home:number,away:number}|null} result  Resultado final (solo partidos jugados).
 */

/**
 * @typedef {Object} TeamRecord  Un partido pasado visto desde un equipo.
 * @property {string} date
 * @property {'home'|'away'} venue
 * @property {number} goalsFor @property {number} goalsAgainst
 * @property {number|null} cornersFor @property {number|null} cornersAgainst
 * @property {number|null} yellowFor @property {number|null} yellowAgainst
 * @property {number|null} offsidesFor @property {number|null} offsidesAgainst
 * @property {number|null} throwInsFor @property {number|null} throwInsAgainst
 */

/**
 * @typedef {Object} RefereeRecord
 * @property {string} date
 * @property {number} yellowTotal
 * @property {number} redTotal
 */

/**
 * @typedef {Object} LeagueAverages  Medias por partido de la liga (ambos equipos salvo goles).
 * @property {number} homeGoals @property {number} awayGoals
 * @property {number} corners @property {number} yellows
 * @property {number} offsides @property {number|null} throwIns
 */

/**
 * @typedef {Object} MatchContext
 * @property {TeamRecord[]} home
 * @property {TeamRecord[]} away
 * @property {RefereeRecord[]} referee
 * @property {LeagueAverages} league
 */

/**
 * @interface FootballProvider
 * name: string
 * isDemo: boolean
 * listMatches(fromDate: string, toDate: string): Promise<Match[]>   (fechas YYYY-MM-DD, inclusivas)
 * getContext(match: Match): Promise<MatchContext>
 */

export const REQUIRED_METHODS = ['listMatches', 'getContext'];

export function assertProvider(p) {
  for (const m of REQUIRED_METHODS) {
    if (typeof p?.[m] !== 'function') throw new TypeError(`Proveedor inválido: falta ${m}()`);
  }
  return p;
}
