import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApp, safeNext } from '../src/server.js';
import { createDemoProvider } from '../src/providers/demo.js';
import { escapeHtml, validDate, rateLimiter } from '../src/web/security.js';
import { sign, verify, parseCookies, exclusionCookieValue } from '../src/compliance/responsible.js';

const cfg = {
  siteUrl: 'http://localhost', timezone: 'America/Lima', cookieSecret: 'x'.repeat(64), adminToken: 'admin-secret',
  enableHsts: false, helpLineText: 'Ayuda', helpLineUrl: null, minAge: 18, dataDir: mkdtempSync(join(tmpdir(), 'pf-')),
};
let server, base;
const silent = { warn() {}, error() {} };

before(async () => {
  const app = createApp(cfg, { provider: createDemoProvider({ today: '2026-12-15' }), now: () => new Date('2026-12-15T15:00:00Z'), logger: silent });
  server = createServer(app);
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => server.close());

const AGE = `pf_age=${encodeURIComponent(sign('ok', cfg.cookieSecret))}`;
const get = (p, headers = {}) => fetch(base + p, { headers, redirect: 'manual' });

test('cabeceras de seguridad en todas las respuestas', async () => {
  const r = await get('/');
  assert.equal(r.status, 200);
  assert.match(r.headers.get('content-security-policy'), /default-src 'self'/);
  assert.match(r.headers.get('content-security-policy'), /frame-ancestors 'none'/);
  assert.equal(r.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(r.headers.get('x-frame-options'), 'DENY');
  const html = await r.text();
  assert.match(html, /<html lang="es">/);
  assert.match(html, /Saltar al contenido/);
  assert.match(html, /application\/ld\+json/);
  assert.match(html, /Modo demostración/);
});

test('zona de pronósticos exige declaración de edad', async () => {
  const r = await get('/pronosticos/hoy');
  assert.equal(r.status, 303);
  assert.match(r.headers.get('location'), /^\/verificar-edad\?next=/);
  const api = await get('/api/v1/pronosticos');
  assert.equal(api.status, 403);
});

test('formulario de edad: inválido sin casilla, válido con casilla', async () => {
  const bad = await fetch(`${base}/verificar-edad`, { method: 'POST', body: 'next=%2Fpartidos', headers: { 'content-type': 'application/x-www-form-urlencoded' }, redirect: 'manual' });
  assert.equal(bad.status, 400);
  const ok = await fetch(`${base}/verificar-edad`, { method: 'POST', body: 'adulto=si&next=%2F%2Fevil.com', headers: { 'content-type': 'application/x-www-form-urlencoded' }, redirect: 'manual' });
  assert.equal(ok.status, 303);
  assert.equal(ok.headers.get('location'), '/', 'sin open redirect');
  assert.match(ok.headers.get('set-cookie'), /pf_age=.*HttpOnly; SameSite=Lax/);
  const cross = await fetch(`${base}/verificar-edad`, { method: 'POST', body: 'adulto=si', headers: { 'content-type': 'application/x-www-form-urlencoded', origin: 'https://evil.example' }, redirect: 'manual' });
  assert.equal(cross.status, 403);
});

test('cookie de edad falsificada se rechaza', async () => {
  const r = await get('/pronosticos/hoy', { cookie: 'pf_age=ok.firmafalsa' });
  assert.equal(r.status, 303);
});

test('pronósticos y API con edad verificada', async () => {
  const r = await get('/pronosticos/semana', { cookie: AGE });
  assert.equal(r.status, 200);
  assert.match(await r.text(), /<table>/);
  const api = await (await get('/api/v1/pronosticos?horizonte=mes', { cookie: AGE })).json();
  assert.equal(api.demo, true);
  assert.ok(api.returned <= 30);
  assert.ok(api.picks.every((p) => p.prediction.winnerPick.probability >= 0.65));
  assert.equal((await get('/api/v1/pronosticos?horizonte=xx', { cookie: AGE })).status, 400);
  assert.equal((await get('/pronosticos/xx', { cookie: AGE })).status, 404);
});

test('partidos del día, ficha de partido y validación de entradas', async () => {
  const list = await (await get('/api/v1/partidos?fecha=2026-12-16', { cookie: AGE })).json();
  assert.ok(list.partidos.length > 0);
  const id = list.partidos[0].match.id;
  const page = await get(`/partido/${id}`, { cookie: AGE });
  assert.equal(page.status, 200);
  const html = await page.text();
  assert.match(html, /Córners/);
  assert.match(html, /Tarjetas amarillas/);
  assert.match(html, /Fueras de juego/);
  assert.match(html, /Saques de banda/);
  assert.match(html, /SportsEvent/);
  assert.equal((await get('/partidos?fecha=2026-02-30', { cookie: AGE })).status, 400);
  assert.equal((await get('/api/v1/partidos?fecha=<script>', { cookie: AGE })).status, 400);
  assert.equal((await get('/partido/%3Cscript%3E', { cookie: AGE })).status, 404);
  assert.equal((await get('/api/v1/partidos/no-existe', { cookie: AGE })).status, 404);
});

test('autoexclusión bloquea pronósticos y API', async () => {
  const r = await fetch(`${base}/juego-responsable/autoexclusion`, { method: 'POST', body: 'periodo=24h', headers: { 'content-type': 'application/x-www-form-urlencoded' }, redirect: 'manual' });
  assert.equal(r.status, 303);
  const excl = r.headers.get('set-cookie').split(';')[0];
  const page = await get('/pronosticos/hoy', { cookie: `${AGE}; ${excl}` });
  assert.equal(page.status, 403);
  assert.match(await page.text(), /Pausa activa/);
  assert.equal((await get('/api/v1/pronosticos', { cookie: `${AGE}; ${excl}` })).status, 403);
  const bad = await fetch(`${base}/juego-responsable/autoexclusion`, { method: 'POST', body: 'periodo=1h', headers: { 'content-type': 'application/x-www-form-urlencoded' }, redirect: 'manual' });
  assert.equal(bad.status, 400);
});

test('SEO: robots, sitemap y páginas públicas', async () => {
  assert.match(await (await get('/robots.txt')).text(), /Sitemap: http:\/\/localhost\/sitemap.xml/);
  const sm = await (await get('/sitemap.xml')).text();
  assert.match(sm, /<urlset/);
  assert.match(sm, /\/pronosticos\/mes/);
  for (const p of ['/metodologia', '/juego-responsable', '/privacidad']) assert.equal((await get(p)).status, 200, p);
  assert.match(await (await get('/metodologia')).text(), /acierto del ganador/);
});

test('backoffice requiere credenciales', async () => {
  assert.equal((await get('/backoffice')).status, 401);
  const auth = `Basic ${Buffer.from('admin:admin-secret').toString('base64')}`;
  assert.equal((await get('/backoffice', { authorization: auth })).status, 200);
  assert.equal((await get('/backoffice', { authorization: `Basic ${Buffer.from('admin:x').toString('base64')}` })).status, 401);
});

test('estáticos con caché, métodos no permitidos y 404', async () => {
  const css = await get('/static/styles.css');
  assert.equal(css.status, 200);
  assert.match(css.headers.get('cache-control'), /max-age=86400/);
  assert.equal((await get('/static/..%2Fsrc%2Fserver.js')).status, 404);
  assert.equal((await fetch(`${base}/`, { method: 'DELETE' })).status, 405);
  assert.equal((await get('/no-existe')).status, 404);
});

test('utilidades de seguridad', () => {
  assert.equal(escapeHtml('<img src=x onerror="a">'), '&lt;img src=x onerror=&quot;a&quot;&gt;');
  assert.ok(validDate('2026-12-15', '2026-12-15'));
  assert.ok(!validDate('2026-13-01'));
  assert.ok(!validDate('2030-01-01', '2026-12-15'));
  assert.equal(safeNext('https://evil.com'), '/');
  assert.equal(safeNext('//evil.com'), '/');
  assert.equal(safeNext('/partidos?fecha=2026-12-15'), '/partidos?fecha=2026-12-15');
  assert.equal(verify(sign('ok', 's'), 's'), 'ok');
  assert.equal(verify(sign('ok', 's'), 'otra'), null);
  assert.deepEqual(parseCookies('a=1; b=%ZZ; c=2'), { a: '1', c: '2' });
  assert.throws(() => exclusionCookieValue('1h', 's'), RangeError);
  const lim = rateLimiter({ capacity: 2, refillPerSec: 0 });
  assert.equal(lim('ip', 0), true);
  assert.equal(lim('ip', 0), true);
  assert.equal(lim('ip', 0), false);
});
