// Vistas renderizadas en servidor (HTML semántico, sin JS obligatorio). Todo dato externo pasa por escapeHtml.
import { escapeHtml as e } from './security.js';
import { HORIZONS } from '../engine/selector.js';
import { EXCLUSION_PERIODS } from '../compliance/responsible.js';

const pct = (p) => (p == null ? '—' : `${Math.round(p * 100)}\u00a0%`);
const odd = (o) => (o == null ? '—' : o.toFixed(2).replace('.', ','));
const num = (n) => (n == null ? '—' : String(n).replace('.', ','));

function timeFmt(tz) {
  const f = new Intl.DateTimeFormat('es', { timeZone: tz, weekday: 'short', day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' });
  return (iso) => f.format(new Date(iso));
}

export function layout({ title, description, path, body, cfg, isDemo, jsonLd, noindex = false }) {
  const canonical = `${cfg.siteUrl}${path}`;
  return `<!doctype html>
<html lang="es">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${e(title)} · Pronósticos Fútbol</title>
<meta name="description" content="${e(description)}">
<link rel="canonical" href="${e(canonical)}">
${noindex ? '<meta name="robots" content="noindex, nofollow">' : ''}
<meta property="og:type" content="website">
<meta property="og:title" content="${e(title)}">
<meta property="og:description" content="${e(description)}">
<meta property="og:url" content="${e(canonical)}">
<meta name="theme-color" content="#0b3d2e">
<link rel="stylesheet" href="/static/styles.css">
<script src="/static/app.js" defer></script>
${jsonLd ? `<script type="application/ld+json">${JSON.stringify(jsonLd).replace(/</g, '\\u003c')}</script>` : ''}
</head>
<body>
<a class="skip" href="#contenido">Saltar al contenido</a>
<header class="site-header">
  <div class="wrap">
    <a class="brand" href="/">Pronósticos <span>Fútbol</span></a>
    <nav aria-label="Principal">
      <ul>
        <li><a href="/pronosticos/hoy">Hoy</a></li>
        <li><a href="/partidos">Partidos</a></li>
        <li><a href="/pronosticos/2semanas">Alta confianza</a></li>
        <li><a href="/metodologia">Metodología</a></li>
        <li><a href="/juego-responsable">Juego responsable</a></li>
      </ul>
    </nav>
  </div>
</header>
${isDemo ? '<p class="demo-banner" role="note"><strong>Modo demostración:</strong> ligas, equipos y árbitros ficticios. Configura un proveedor de datos real para usar la aplicación.</p>' : ''}
<main id="contenido" class="wrap" tabindex="-1">
${body}
</main>
<footer class="site-footer">
  <div class="wrap">
    <p><strong class="badge18" aria-label="Solo mayores de ${cfg.minAge} años">+${cfg.minAge}</strong>
    Los pronósticos son estimaciones estadísticas: <strong>ningún resultado está garantizado</strong>. No es asesoramiento financiero.
    Apostar implica riesgo de pérdida.</p>
    <p>${e(cfg.helpLineText)} ${cfg.helpLineUrl ? `<a href="${e(cfg.helpLineUrl)}" rel="noopener">Pedir ayuda</a>` : ''}</p>
    <p><a href="/juego-responsable">Autoexclusión y límites</a> · <a href="/privacidad">Privacidad y cookies</a> · <a href="/metodologia">Cómo calculamos</a></p>
  </div>
</footer>
<div id="reality-check" class="reality" role="status" aria-live="polite" hidden></div>
</body>
</html>`;
}

export function homePage() {
  const cards = Object.entries(HORIZONS)
    .map(([k, h]) => `<li class="card"><a href="/pronosticos/${k}"><span class="card-title">${e(h.label)}</span>
      <span class="card-meta">Hasta ${h.limit} ganadores · prob. ≥ ${pct(h.minProbability)}</span></a></li>`)
    .join('');
  return `<h1>Análisis estadístico de partidos de fútbol</h1>
<p class="lead">Analizamos todos los partidos disponibles de las ligas que cubre el proveedor de datos y estimamos
probabilidades de resultado, goles, <strong>córners mínimos y máximos</strong>, <strong>tarjetas amarillas</strong>,
<strong>fueras de juego</strong>, <strong>saques de banda</strong> (si la fuente los publica) y el <strong>perfil del árbitro</strong>.</p>
<h2>Ganadores con mayor probabilidad</h2>
<ul class="cards">${cards}</ul>
<aside class="notice" aria-labelledby="honestidad"><h2 id="honestidad">Lo que esta herramienta no hace</h2>
<p>No existen apuestas “seguras” ni “fijas”. Una probabilidad del 75 % significa que, de cada 4 pronósticos así, se espera
que falle 1. Publicamos nuestra tasa de acierto real en <a href="/metodologia">Metodología</a>.</p></aside>`;
}

export function ageGatePage(cfg, next) {
  return `<h1>Acceso solo para mayores de ${cfg.minAge} años</h1>
<p>Este sitio contiene información relacionada con apuestas deportivas.</p>
<form method="post" action="/verificar-edad" class="form">
  <input type="hidden" name="next" value="${e(next)}">
  <div class="field">
    <input type="checkbox" id="adulto" name="adulto" value="si" required aria-describedby="adulto-ayuda">
    <label for="adulto">Declaro que tengo ${cfg.minAge} años o más y que las apuestas son legales en mi país.</label>
  </div>
  <p id="adulto-ayuda" class="hint">Guardamos una cookie técnica para recordar esta declaración durante 30 días.</p>
  <button type="submit" class="btn">Entrar</button>
  <a class="btn btn-secondary" href="https://www.google.com/" rel="noopener">Salir</a>
</form>`;
}

export function excludedPage(cfg, until) {
  return `<h1>Pausa activa</h1>
<p>Has activado la autoexclusión hasta el <strong>${e(new Date(until).toLocaleString('es', { timeZone: cfg.timezone }))}</strong>.
Durante ese periodo no mostraremos pronósticos en este navegador.</p>
<p>${e(cfg.helpLineText)}</p>
<p class="hint">Para una autoexclusión efectiva en todos los operadores, inscríbete en el registro oficial de tu país.</p>`;
}

function pickRow({ match, prediction }, fmt) {
  const w = prediction.winnerPick;
  return `<tr>
  <td><time datetime="${e(match.kickoff)}">${e(fmt(match.kickoff))}</time></td>
  <td>${e(match.league.name)}<br><span class="muted">${e(match.league.country)}</span></td>
  <td><a href="/partido/${encodeURIComponent(match.id)}">${e(match.home.name)} – ${e(match.away.name)}</a></td>
  <td><strong>${e(w.team)}</strong></td>
  <td class="num">${pct(w.probability)}</td>
  <td class="num">${odd(w.fairOdds)}</td>
  <td class="num">${odd(w.marketOdds)}${w.expectedValue > 0 ? ' <span class="tag tag-value">valor</span>' : ''}</td>
  <td class="num">${pct(prediction.dataQuality)}</td>
</tr>`;
}

export function picksPage(res, cfg) {
  const fmt = timeFmt(cfg.timezone);
  const tabs = Object.entries(HORIZONS)
    .map(([k, h]) => `<li><a href="/pronosticos/${k}"${k === res.horizon ? ' aria-current="page"' : ''}>${e(h.label)}</a></li>`)
    .join('');
  const short = res.returned < res.requested
    ? `<p class="notice">Solo <strong>${res.returned}</strong> de ${res.requested} partidos superan los criterios (probabilidad ≥ ${pct(res.criteria.minProbability)} y calidad de datos ≥ ${pct(res.criteria.minQuality)}). No completamos la lista con pronósticos débiles.</p>`
    : '';
  return `<h1>${e(res.label)}</h1>
<nav aria-label="Horizontes"><ul class="tabs">${tabs}</ul></nav>
<p>Del <strong>${e(res.from)}</strong> al <strong>${e(res.to)}</strong> · ${res.analysed} partidos analizados.</p>
${short}
${res.picks.length ? `<div class="table-wrap" tabindex="0" role="region" aria-labelledby="cap-picks">
<table>
<caption id="cap-picks">Ganadores seleccionados, ordenados por confianza</caption>
<thead><tr><th scope="col">Fecha</th><th scope="col">Competición</th><th scope="col">Partido</th><th scope="col">Ganador</th>
<th scope="col">Probabilidad</th><th scope="col">Cuota justa</th><th scope="col">Cuota mercado</th><th scope="col">Calidad datos</th></tr></thead>
<tbody>${res.picks.map((p) => pickRow(p, fmt)).join('')}</tbody></table></div>` : '<p>No hay partidos que cumplan los criterios en este periodo.</p>'}
<p class="hint">Cuota justa = 1 / probabilidad del modelo. “valor” indica que la cuota de mercado paga más que la cuota justa; no implica que vaya a acertar.</p>`;
}

export function dayPage(dateIso, items, cfg, prev, next) {
  const fmt = timeFmt(cfg.timezone);
  const byLeague = new Map();
  for (const it of items) {
    const k = `${it.match.league.country} · ${it.match.league.name}`;
    if (!byLeague.has(k)) byLeague.set(k, []);
    byLeague.get(k).push(it);
  }
  const sections = [...byLeague.entries()].map(([league, list], i) => `<section aria-labelledby="lg-${i}">
<h2 id="lg-${i}">${e(league)}</h2>
<div class="table-wrap" tabindex="0" role="region" aria-labelledby="lg-${i}"><table>
<thead><tr><th scope="col">Hora</th><th scope="col">Partido</th><th scope="col">1</th><th scope="col">X</th><th scope="col">2</th>
<th scope="col">Córners (mín–máx)</th><th scope="col">Amarillas (mín–máx)</th><th scope="col">Árbitro</th></tr></thead>
<tbody>${list.map(({ match, prediction: p }) => `<tr>
<td><time datetime="${e(match.kickoff)}">${e(fmt(match.kickoff))}</time></td>
<td><a href="/partido/${encodeURIComponent(match.id)}">${e(match.home.name)} – ${e(match.away.name)}</a></td>
<td class="num">${pct(p.result.home)}</td><td class="num">${pct(p.result.draw)}</td><td class="num">${pct(p.result.away)}</td>
<td class="num">${rangeText(p.corners)}</td><td class="num">${rangeText(p.yellowCards)}</td>
<td>${p.referee ? `${e(p.referee.name)} <span class="tag">${e(p.referee.strictness)}</span>` : '<span class="muted">Sin designar</span>'}</td>
</tr>`).join('')}</tbody></table></div></section>`).join('');
  return `<h1>Partidos del ${e(dateIso)}</h1>
<nav aria-label="Cambiar día" class="pager"><a href="/partidos?fecha=${prev}" rel="prev">← Día anterior</a>
<form method="get" action="/partidos" class="inline"><label for="fecha">Fecha</label> <input type="date" id="fecha" name="fecha" value="${e(dateIso)}" required> <button class="btn btn-small">Ver</button></form>
<a href="/partidos?fecha=${next}" rel="next">Día siguiente →</a></nav>
<p>${items.length} partidos analizados.</p>
${sections || '<p>No hay partidos disponibles para esta fecha.</p>'}`;
}

function rangeText(r) {
  if (!r) return '—';
  const min = r.minimum ? `+${num(r.minimum.line)}` : '—';
  const max = r.maximum ? `−${num(r.maximum.line)}` : '—';
  return `${min} / ${max} <span class="muted">(esp. ${num(r.expected)})</span>`;
}

function rangeSection(id, title, r, extra = '') {
  if (!r) return '';
  if (r.available === false) return `<section aria-labelledby="${id}"><h2 id="${id}">${e(title)}</h2><p class="muted">${e(r.reason)}</p></section>`;
  return `<section aria-labelledby="${id}"><h2 id="${id}">${e(title)}</h2>
<p>Esperado: <strong>${num(r.expected)}</strong>${extra}.
Mínimas: <strong>${r.minimum ? `Más de ${num(r.minimum.line)} (${pct(r.minimum.probability)})` : 'sin línea con confianza suficiente'}</strong>.
Máximas: <strong>${r.maximum ? `Menos de ${num(r.maximum.line)} (${pct(r.maximum.probability)})` : 'sin línea con confianza suficiente'}</strong>.</p>
<div class="table-wrap" tabindex="0" role="region" aria-labelledby="${id}"><table class="compact">
<thead><tr><th scope="col">Línea</th><th scope="col">Más de</th><th scope="col">Menos de</th></tr></thead>
<tbody>${r.lines.map((l) => `<tr><th scope="row">${num(l.line)}</th><td class="num">${pct(l.over)}</td><td class="num">${pct(l.under)}</td></tr>`).join('')}</tbody>
</table></div></section>`;
}

export function matchPage({ match, prediction: p }, cfg) {
  const fmt = timeFmt(cfg.timezone);
  const ref = p.referee;
  return `<p><a href="/partidos">← Volver a partidos</a></p>
<h1>${e(match.home.name)} – ${e(match.away.name)}</h1>
<p>${e(match.league.name)} (${e(match.league.country)}) · <time datetime="${e(match.kickoff)}">${e(fmt(match.kickoff))}</time>
· Calidad de datos ${pct(p.dataQuality)} (${num(p.sample.home)} y ${num(p.sample.away)} partidos efectivos)</p>
<section aria-labelledby="res"><h2 id="res">Resultado</h2>
<dl class="stats">
<div><dt>Gana ${e(match.home.name)}</dt><dd>${pct(p.result.home)}</dd></div>
<div><dt>Empate</dt><dd>${pct(p.result.draw)}</dd></div>
<div><dt>Gana ${e(match.away.name)}</dt><dd>${pct(p.result.away)}</dd></div>
<div><dt>Goles esperados</dt><dd>${num(p.goals.expectedHome)} – ${num(p.goals.expectedAway)}</dd></div>
<div><dt>Marcador más probable</dt><dd>${e(p.goals.mostLikelyScore)}</dd></div>
<div><dt>Ambos marcan</dt><dd>${pct(p.goals.btts)}</dd></div>
${Object.entries(p.goals.over).map(([l, v]) => `<div><dt>Más de ${num(l)} goles</dt><dd>${pct(v)}</dd></div>`).join('')}
</dl>
<p>Selección: <strong>${e(p.winnerPick.team)}</strong> · probabilidad ${pct(p.winnerPick.probability)} · cuota justa ${odd(p.winnerPick.fairOdds)}${match.odds ? ` · mercado ${odd(match.odds.home)} / ${odd(match.odds.draw)} / ${odd(match.odds.away)}` : ''}</p>
</section>
<section aria-labelledby="dest"><h2 id="dest">Mercados más probables</h2><ol>
${p.highlights.map((h) => `<li>${e(h.market)}: <strong>${e(h.label)}</strong> — ${pct(h.probability)} (cuota justa ${odd(h.fairOdds)})</li>`).join('')}
</ol></section>
${rangeSection('corn', 'Córners', p.corners, ` (local ${num(p.corners.expectedHome)}, visitante ${num(p.corners.expectedAway)})`)}
${rangeSection('yel', 'Tarjetas amarillas', p.yellowCards, ref ? ', ponderado con el historial del árbitro' : '')}
${rangeSection('off', 'Fueras de juego', p.offsides)}
${rangeSection('thr', 'Saques de banda', p.throwIns)}
<section aria-labelledby="arb"><h2 id="arb">Árbitro</h2>
${ref ? `<dl class="stats">
<div><dt>Nombre</dt><dd>${e(ref.name)}</dd></div>
<div><dt>Partidos analizados</dt><dd>${ref.matches}</dd></div>
<div><dt>Amarillas por partido</dt><dd>${num(ref.yellowsPerMatch)} <span class="muted">(liga ${num(ref.leagueYellowsPerMatch)})</span></dd></div>
<div><dt>Rojas por partido</dt><dd>${num(ref.redsPerMatch)}</dd></div>
<div><dt>Perfil</dt><dd>${e(ref.strictness)}</dd></div></dl>` : '<p class="muted">Árbitro no designado todavía: las tarjetas se estiman solo con los equipos.</p>'}
</section>
<p class="hint">Modelo ${e(p.modelVersion)}. Las probabilidades son estimaciones; consulta la <a href="/metodologia">metodología</a>.</p>`;
}

export function responsiblePage(cfg, state, msg) {
  const opts = Object.keys(EXCLUSION_PERIODS)
    .map((k, i) => `<div class="field"><input type="radio" id="p-${k}" name="periodo" value="${k}"${i === 0 ? ' checked' : ''}><label for="p-${k}">${{ '24h': '24 horas', '7d': '7 días', '30d': '30 días', '6m': '6 meses' }[k]}</label></div>`)
    .join('');
  return `<h1>Juego responsable</h1>
${msg ? `<p class="notice" role="status">${e(msg)}</p>` : ''}
<ul>
<li>Apuesta solo dinero que puedas permitirte perder y fija un presupuesto antes de empezar.</li>
<li>No persigas pérdidas ni apuestes para resolver problemas económicos.</li>
<li>Ningún pronóstico es seguro. Las rachas de aciertos no predicen el futuro.</li>
<li>Activamos un recordatorio cada 30 minutos de uso para ayudarte a controlar el tiempo.</li>
</ul>
<h2>Autoexclusión en este navegador</h2>
${state.excludedUntil ? '<p>Ya tienes una pausa activa.</p>' : `<form method="post" action="/juego-responsable/autoexclusion" class="form">
<fieldset><legend>Elige el periodo de pausa (no se puede deshacer antes de tiempo)</legend>${opts}</fieldset>
<button type="submit" class="btn btn-danger">Activar pausa</button></form>`}
<p>${e(cfg.helpLineText)} ${cfg.helpLineUrl ? `<a href="${e(cfg.helpLineUrl)}" rel="noopener">Servicio de ayuda</a>` : ''}</p>`;
}

export function methodologyPage(bt) {
  const cal = bt?.calibration?.length
    ? `<div class="table-wrap" tabindex="0" role="region" aria-labelledby="cal"><table class="compact"><caption id="cal">Calibración del ganador seleccionado</caption>
<thead><tr><th scope="col">Tramo</th><th scope="col">Partidos</th><th scope="col">Probabilidad media</th><th scope="col">Acierto real</th></tr></thead>
<tbody>${bt.calibration.map((c) => `<tr><th scope="row">${e(c.bucket)}</th><td class="num">${c.n}</td><td class="num">${pct(c.predicted)}</td><td class="num">${pct(c.observed)}</td></tr>`).join('')}</tbody></table></div>`
    : '';
  return `<h1>Metodología</h1>
<h2>Modelo</h2>
<ul>
<li><strong>Goles y 1X2:</strong> Poisson con fuerza de ataque/defensa por equipo y corrección Dixon-Coles para marcadores bajos.</li>
<li><strong>Córners, tarjetas, fueras de juego, saques de banda:</strong> binomial negativa (admite más variabilidad que Poisson).</li>
<li><strong>Mínimas / máximas:</strong> la línea “Más de X” más alta y la “Menos de Y” más baja con probabilidad ≥ 75 %.</li>
<li><strong>Árbitro:</strong> su media de amarillas (contraída hacia la media de la liga) pesa el 50 % del total esperado.</li>
<li><strong>Muestras pequeñas:</strong> contracción bayesiana hacia la media de la liga y decaimiento temporal (vida media 120 días).</li>
</ul>
<h2>Rendimiento verificado</h2>
${bt?.matches ? `<p>Del ${e(bt.from)} al ${e(bt.to)}: <strong>${bt.matches}</strong> partidos · acierto del ganador <strong>${pct(bt.winnerHitRate)}</strong>
· Brier ${num(bt.brier.toFixed(3))} (azar ≈ 0,667) · log-loss ${num(bt.logLoss.toFixed(3))}${bt.cornersMinimumHitRate != null ? ` · córners mínimos acertados ${pct(bt.cornersMinimumHitRate)}` : ''}.</p>${cal}` : '<p>Aún no hay partidos terminados suficientes para evaluar.</p>'}
<p class="hint">Un modelo bien calibrado acierta aproximadamente lo que predice. Si un tramo acierta menos de lo previsto, el modelo es demasiado optimista en ese rango.</p>`;
}

export function privacyPage() {
  return `<h1>Privacidad y cookies</h1>
<p>No pedimos ni almacenamos datos personales. Usamos únicamente cookies técnicas estrictamente necesarias:</p>
<div class="table-wrap" tabindex="0" role="region" aria-labelledby="ck"><table class="compact"><caption id="ck">Cookies</caption>
<thead><tr><th scope="col">Nombre</th><th scope="col">Finalidad</th><th scope="col">Duración</th></tr></thead>
<tbody><tr><th scope="row">pf_age</th><td>Recordar la declaración de mayoría de edad</td><td>30 días</td></tr>
<tr><th scope="row">pf_excl</th><td>Mantener la autoexclusión elegida</td><td>Hasta el fin de la pausa</td></tr></tbody></table></div>
<p>No usamos analítica ni publicidad de terceros. El registro de auditoría guarda solo eventos anónimos (sin IP ni identificadores personales).</p>`;
}

export function messagePage(title, text) {
  return `<h1>${e(title)}</h1><p>${e(text)}</p><p><a href="/">Ir al inicio</a></p>`;
}

export function backofficePage(data) {
  return `<h1>Backoffice</h1>
<dl class="stats">
<div><dt>Proveedor</dt><dd>${e(data.provider)}</dd></div>
<div><dt>Errores de análisis</dt><dd>${data.errors}</dd></div>
${Object.entries(data.counters).map(([k, v]) => `<div><dt>${e(k)}</dt><dd>${v}</dd></div>`).join('')}
</dl>
<p><a href="/backoffice/evaluacion.json">Descargar evaluación de 30 días (JSON)</a></p>`;
}
