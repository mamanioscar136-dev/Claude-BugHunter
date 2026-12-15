// Servidor HTTP sin dependencias: rutas, cumplimiento (+18 / autoexclusión), seguridad, SEO y API JSON.
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { gzipSync } from 'node:zlib';
import { timingSafeEqual } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { loadConfig } from './config.js';
import { createDemoProvider } from './providers/demo.js';
import { createApiFootballProvider } from './providers/apifootball.js';
import { createPredictionService } from './services/predictions.js';
import { HORIZONS, addDays } from './engine/selector.js';
import { securityHeaders, validDate, validId, rateLimiter } from './web/security.js';
import {
  AGE_COOKIE, EXCL_COOKIE, parseCookies, cookie, sign, complianceState, exclusionCookieValue, createAuditLog,
} from './compliance/responsible.js';
import * as V from './web/views.js';

const PUBLIC_DIR = fileURLToPath(new URL('../public/', import.meta.url));
const STATIC = { 'styles.css': 'text/css; charset=utf-8', 'app.js': 'text/javascript; charset=utf-8', 'favicon.svg': 'image/svg+xml' };

export function createProvider(cfg) {
  if (cfg.provider === 'api-football') return createApiFootballProvider({ apiKey: cfg.apiFootballKey });
  return createDemoProvider();
}

/** Ruta interna segura para redirecciones (evita open redirect). */
export function safeNext(n) {
  return typeof n === 'string' && /^\/(?!\/)[\w\-/.?=&%]{0,200}$/.test(n) && !n.includes('\\') ? n : '/';
}

export function createApp(cfg, { provider = createProvider(cfg), now = () => new Date(), logger = console } = {}) {
  const service = createPredictionService({ provider, timezone: cfg.timezone, now, logger });
  const audit = createAuditLog(cfg.dataDir);
  const limit = rateLimiter({ capacity: 120, refillPerSec: 2 });
  const baseHeaders = securityHeaders(cfg);
  const secure = cfg.siteUrl.startsWith('https://');
  let btCache = null;

  async function backtestCached() {
    if (btCache && btCache.exp > Date.now()) return btCache.v;
    const v = await service.backtest(30);
    btCache = { v, exp: Date.now() + 3600_000 };
    return v;
  }

  function send(req, res, status, body, type = 'text/html; charset=utf-8', extra = {}) {
    let buf = Buffer.isBuffer(body) ? body : Buffer.from(body);
    const headers = { ...baseHeaders, 'Content-Type': type, 'Cache-Control': 'no-store', Vary: 'Accept-Encoding, Cookie', ...extra };
    if (buf.length > 1024 && /\bgzip\b/.test(req.headers['accept-encoding'] ?? '') && !/image\/(?!svg)/.test(type)) {
      buf = gzipSync(buf);
      headers['Content-Encoding'] = 'gzip';
    }
    headers['Content-Length'] = buf.length;
    res.writeHead(status, headers);
    res.end(req.method === 'HEAD' ? undefined : buf);
  }

  const html = (req, res, status, page, extra) =>
    send(req, res, status, V.layout({ cfg, isDemo: service.isDemo, ...page }), 'text/html; charset=utf-8', extra);
  const json = (req, res, status, data) => send(req, res, status, JSON.stringify(data), 'application/json; charset=utf-8');
  const redirect = (res, to, extra = {}) => { res.writeHead(303, { ...baseHeaders, Location: to, ...extra }); res.end(); };

  async function readForm(req) {
    const chunks = [];
    let size = 0;
    for await (const c of req) {
      size += c.length;
      if (size > 2048) throw Object.assign(new Error('payload'), { status: 413 });
      chunks.push(c);
    }
    return new URLSearchParams(Buffer.concat(chunks).toString('utf8'));
  }

  function sameOrigin(req) {
    const origin = req.headers.origin;
    if (!origin) return true; // navegadores antiguos; SameSite=Lax mitiga CSRF
    try { return new URL(origin).host === req.headers.host; } catch { return false; }
  }

  function isAdmin(req) {
    if (!cfg.adminToken) return false;
    const m = /^Basic (.+)$/.exec(req.headers.authorization ?? '');
    if (!m) return false;
    const [, pass = ''] = Buffer.from(m[1], 'base64').toString().split(':');
    const a = Buffer.from(pass);
    const b = Buffer.from(cfg.adminToken);
    return a.length === b.length && timingSafeEqual(a, b);
  }

  async function handle(req, res) {
    const url = new URL(req.url, 'http://local');
    const path = url.pathname.replace(/\/+$/, '') || '/';
    const ip = req.socket.remoteAddress ?? 'unknown';
    if (!limit(ip)) return send(req, res, 429, 'Demasiadas peticiones', 'text/plain; charset=utf-8', { 'Retry-After': '30' });
    if (!['GET', 'HEAD', 'POST'].includes(req.method)) return send(req, res, 405, 'Método no permitido', 'text/plain; charset=utf-8', { Allow: 'GET, HEAD, POST' });

    // --- Estáticos y SEO ---
    if (path.startsWith('/static/')) {
      const name = path.slice(8);
      if (!STATIC[name]) return send(req, res, 404, 'No encontrado', 'text/plain; charset=utf-8');
      const body = await readFile(PUBLIC_DIR + name);
      return send(req, res, 200, body, STATIC[name], { 'Cache-Control': 'public, max-age=86400', Vary: 'Accept-Encoding' });
    }
    if (path === '/favicon.ico') return redirect(res, '/static/favicon.svg');
    if (path === '/healthz') return json(req, res, 200, { ok: true, provider: service.providerName });
    if (path === '/robots.txt') {
      return send(req, res, 200, `User-agent: *\nDisallow: /api/\nDisallow: /backoffice\nDisallow: /verificar-edad\nSitemap: ${cfg.siteUrl}/sitemap.xml\n`, 'text/plain; charset=utf-8', { 'Cache-Control': 'public, max-age=3600' });
    }
    if (path === '/sitemap.xml') {
      const today = service.today();
      const urls = ['/', '/metodologia', '/juego-responsable', '/privacidad', ...Object.keys(HORIZONS).map((k) => `/pronosticos/${k}`), '/partidos'];
      const xml = `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls
        .map((u) => `  <url><loc>${cfg.siteUrl}${u}</loc><lastmod>${today}</lastmod><changefreq>daily</changefreq></url>`)
        .join('\n')}\n</urlset>\n`;
      return send(req, res, 200, xml, 'application/xml; charset=utf-8', { 'Cache-Control': 'public, max-age=3600' });
    }

    const cookies = parseCookies(req.headers.cookie);
    const state = complianceState(cookies, cfg.cookieSecret);

    // --- Páginas públicas ---
    if (path === '/') {
      return html(req, res, 200, {
        title: 'Pronósticos de fútbol basados en datos', path: '/',
        description: 'Probabilidades de resultado, córners, tarjetas, fueras de juego y perfil arbitral para los partidos del día. +18.',
        body: V.homePage(),
        jsonLd: { '@context': 'https://schema.org', '@type': 'WebSite', name: 'Pronósticos Fútbol', url: cfg.siteUrl, inLanguage: 'es' },
      });
    }
    if (path === '/privacidad') return html(req, res, 200, { title: 'Privacidad y cookies', path, description: 'Cookies técnicas y tratamiento de datos.', body: V.privacyPage() });
    if (path === '/metodologia') {
      const bt = await backtestCached().catch(() => null);
      return html(req, res, 200, { title: 'Metodología y acierto real', path, description: 'Cómo calculamos las probabilidades y cuánto acierta el modelo.', body: V.methodologyPage(bt) });
    }
    if (path === '/juego-responsable' && req.method !== 'POST') {
      const msg = url.searchParams.get('ok') === '1' ? 'Pausa activada correctamente.' : null;
      return html(req, res, 200, { title: 'Juego responsable', path, description: 'Consejos, autoexclusión y ayuda.', body: V.responsiblePage(cfg, state, msg) });
    }
    if (path === '/juego-responsable/autoexclusion' && req.method === 'POST') {
      if (!sameOrigin(req)) return send(req, res, 403, 'Origen no permitido', 'text/plain; charset=utf-8');
      const form = await readForm(req);
      let c;
      try { c = exclusionCookieValue(form.get('periodo'), cfg.cookieSecret); } catch {
        return html(req, res, 400, { title: 'Periodo inválido', path, description: '', noindex: true, body: V.messagePage('Periodo inválido', 'Elige uno de los periodos disponibles.') });
      }
      await audit.record('self_exclusion', { period: form.get('periodo') });
      return redirect(res, '/juego-responsable?ok=1', { 'Set-Cookie': cookie(EXCL_COOKIE, c.value, { maxAge: c.maxAge, secure }) });
    }
    if (path === '/verificar-edad') {
      if (req.method === 'POST') {
        if (!sameOrigin(req)) return send(req, res, 403, 'Origen no permitido', 'text/plain; charset=utf-8');
        const form = await readForm(req);
        const next = safeNext(form.get('next'));
        if (form.get('adulto') !== 'si') {
          return html(req, res, 400, { title: 'Confirmación necesaria', path, description: '', noindex: true, body: V.ageGatePage(cfg, next) });
        }
        await audit.record('age_declared');
        return redirect(res, next, { 'Set-Cookie': cookie(AGE_COOKIE, sign('ok', cfg.cookieSecret), { maxAge: 30 * 86400, secure }) });
      }
      return html(req, res, 200, { title: 'Verificación de edad', path, description: 'Acceso para mayores de edad.', noindex: true, body: V.ageGatePage(cfg, safeNext(url.searchParams.get('next'))) });
    }

    // --- Backoffice (HTTP Basic, contraseña = ADMIN_TOKEN) ---
    if (path.startsWith('/backoffice')) {
      if (!isAdmin(req)) return send(req, res, 401, 'Autenticación requerida', 'text/plain; charset=utf-8', { 'WWW-Authenticate': 'Basic realm="backoffice", charset="UTF-8"' });
      if (path === '/backoffice/evaluacion.json') return json(req, res, 200, await service.backtest(30));
      return html(req, res, 200, { title: 'Backoffice', path, description: '', noindex: true, body: V.backofficePage({ provider: service.providerName, errors: service.errorCount(), counters: audit.counters() }) });
    }

    // --- Zona protegida: autoexclusión y +18 ---
    if (!/^\/(pronosticos|partidos|partido|api)(\/|$)/.test(path)) return notFound(req, res);
    const isApi = path.startsWith('/api/');
    if (state.excludedUntil) {
      if (isApi) return json(req, res, 403, { error: 'autoexclusion_activa', until: new Date(state.excludedUntil).toISOString() });
      return html(req, res, 403, { title: 'Pausa activa', path, description: '', noindex: true, body: V.excludedPage(cfg, state.excludedUntil) });
    }
    if (!state.ageConfirmed) {
      if (isApi) return json(req, res, 403, { error: 'verificacion_edad_requerida' });
      return redirect(res, `/verificar-edad?next=${encodeURIComponent(safeNext(path + url.search))}`);
    }

    let m;
    if ((m = /^\/pronosticos\/([\w]+)$/.exec(path))) {
      if (!HORIZONS[m[1]]) return notFound(req, res);
      const r = await service.picks(m[1]);
      return html(req, res, 200, { title: r.label, path, description: `${r.returned} ganadores con mayor probabilidad (${r.from} a ${r.to}).`, body: V.picksPage(r, cfg) });
    }
    if (path === '/partidos') {
      const today = service.today();
      const fecha = url.searchParams.get('fecha') ?? today;
      if (!validDate(fecha, today)) return html(req, res, 400, { title: 'Fecha inválida', path, description: '', noindex: true, body: V.messagePage('Fecha inválida', 'Usa el formato AAAA-MM-DD dentro de un rango de ±400 días.') });
      const items = await service.matchesOn(fecha);
      return html(req, res, 200, { title: `Partidos del ${fecha}`, path: `/partidos?fecha=${fecha}`, description: `Análisis de ${items.length} partidos del ${fecha}.`, body: V.dayPage(fecha, items, cfg, addDays(fecha, -1), addDays(fecha, 1)) });
    }
    if ((m = /^\/partido\/(.+)$/.exec(path))) {
      const id = decodeURIComponent(m[1]);
      if (!validId(id)) return notFound(req, res);
      const item = await service.match(id);
      if (!item) return notFound(req, res);
      const { match } = item;
      return html(req, res, 200, {
        title: `${match.home.name} vs ${match.away.name}: pronóstico`, path,
        description: `Probabilidades, córners, tarjetas, fueras de juego y árbitro de ${match.home.name} – ${match.away.name}.`,
        body: V.matchPage(item, cfg),
        jsonLd: {
          '@context': 'https://schema.org', '@type': 'SportsEvent', name: `${match.home.name} vs ${match.away.name}`, sport: 'Fútbol',
          startDate: match.kickoff, homeTeam: { '@type': 'SportsTeam', name: match.home.name }, awayTeam: { '@type': 'SportsTeam', name: match.away.name },
          location: { '@type': 'Place', name: match.league.country }, eventStatus: 'https://schema.org/EventScheduled',
        },
      });
    }

    // --- API JSON v1 ---
    if (path === '/api/v1/pronosticos') {
      const h = url.searchParams.get('horizonte') ?? 'hoy';
      if (!HORIZONS[h]) return json(req, res, 400, { error: 'horizonte_invalido', permitidos: Object.keys(HORIZONS) });
      return json(req, res, 200, { demo: service.isDemo, ...(await service.picks(h)) });
    }
    if (path === '/api/v1/partidos') {
      const today = service.today();
      const fecha = url.searchParams.get('fecha') ?? today;
      if (!validDate(fecha, today)) return json(req, res, 400, { error: 'fecha_invalida' });
      return json(req, res, 200, { demo: service.isDemo, fecha, partidos: await service.matchesOn(fecha) });
    }
    if ((m = /^\/api\/v1\/partidos\/(.+)$/.exec(path))) {
      const id = decodeURIComponent(m[1]);
      if (!validId(id)) return json(req, res, 400, { error: 'id_invalido' });
      const item = await service.match(id);
      return item ? json(req, res, 200, { demo: service.isDemo, ...item }) : json(req, res, 404, { error: 'no_encontrado' });
    }
    return notFound(req, res);
  }

  function notFound(req, res) {
    return html(req, res, 404, { title: 'Página no encontrada', path: '/404', description: '', noindex: true, body: V.messagePage('Página no encontrada', 'La dirección no existe o el partido ya no está disponible.') });
  }

  return async (req, res) => {
    try {
      await handle(req, res);
    } catch (err) {
      logger.error?.(`[pronosticos] ${req.method} ${req.url}: ${err.message}`);
      if (res.headersSent) return res.end();
      if (err.status === 413) return send(req, res, 413, 'Petición demasiado grande', 'text/plain; charset=utf-8');
      html(req, res, 500, { title: 'Error', path: '/error', description: '', noindex: true, body: V.messagePage('Error temporal', 'No pudimos cargar los datos. Inténtalo de nuevo en unos minutos.') });
    }
  };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const cfg = loadConfig();
  if (cfg.cookieSecretEphemeral) console.warn('[pronosticos] COOKIE_SECRET no definido: se usa uno temporal (las cookies se invalidan al reiniciar).');
  const server = createServer(createApp(cfg));
  server.headersTimeout = 15_000;
  server.requestTimeout = 30_000;
  server.listen(cfg.port, cfg.host, () => console.log(`[pronosticos] ${cfg.siteUrl} · proveedor=${cfg.provider} · zona=${cfg.timezone}`));
  const stop = () => server.close(() => process.exit(0));
  process.on('SIGTERM', stop);
  process.on('SIGINT', stop);
}
