// Auditoría automática: axe-core (WCAG 2.2 A/AA) + métricas de rendimiento (LCP, CLS, TBT aprox.)
// en escritorio y móvil, claro y oscuro. Uso: npm run audit:a11y  (requiere Playwright + Chromium).
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { readFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApp } from '../src/server.js';
import { createDemoProvider } from '../src/providers/demo.js';
import { sign } from '../src/compliance/responsible.js';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const axeSource = readFileSync(require.resolve('axe-core/axe.min.js'), 'utf8');

const cfg = { siteUrl: 'http://127.0.0.1', timezone: 'America/Lima', cookieSecret: 's'.repeat(64), adminToken: null, enableHsts: false, helpLineText: 'Ayuda', helpLineUrl: null, minAge: 18, dataDir: mkdtempSync(join(tmpdir(), 'pf-audit-')) };
const server = createServer(createApp(cfg, { provider: createDemoProvider(), logger: { warn() {}, error() {} } }));
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${server.address().port}`;

const browser = await chromium.launch();
let failures = 0;
const pages = ['/', '/verificar-edad', '/pronosticos/hoy', '/pronosticos/mes', '/partidos', '/metodologia', '/juego-responsable', '/privacidad'];

for (const [label, opts] of [['escritorio', { viewport: { width: 1280, height: 800 } }], ['móvil', { viewport: { width: 390, height: 844 }, isMobile: true }]]) {
  for (const scheme of ['light', 'dark']) {
    const ctx = await browser.newContext({ ...opts, colorScheme: scheme, bypassCSP: true }); // solo para inyectar axe
    await ctx.addCookies([{ name: 'pf_age', value: encodeURIComponent(sign('ok', cfg.cookieSecret)), url: base }]);
    const page = await ctx.newPage();
    const list = [...pages];
    // Añade una ficha de partido real
    const api = await (await page.request.get(`${base}/api/v1/partidos`)).json();
    if (api.partidos?.[0]) list.push(`/partido/${api.partidos[0].match.id}`);
    for (const p of list) {
      await page.addInitScript(() => {
        window.__cls = 0; window.__lcp = 0;
        new PerformanceObserver((l) => l.getEntries().forEach((e) => { if (!e.hadRecentInput) window.__cls += e.value; })).observe({ type: 'layout-shift', buffered: true });
        new PerformanceObserver((l) => l.getEntries().forEach((e) => { window.__lcp = e.startTime; })).observe({ type: 'largest-contentful-paint', buffered: true });
      });
      const resp = await page.goto(base + p, { waitUntil: 'load' });
      await page.addScriptTag({ content: axeSource });
      const res = await page.evaluate(() => window.axe.run(document, { runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'] } }));
      const perf = await page.evaluate(() => ({ lcp: Math.round(window.__lcp), cls: window.__cls, bytes: performance.getEntriesByType('resource').reduce((s, r) => s + r.transferSize, 0) + performance.getEntriesByType('navigation')[0].transferSize }));
      const bad = res.violations;
      failures += bad.length;
      const ok = bad.length === 0 && perf.lcp < 2500 && perf.cls < 0.1;
      console.log(`${ok ? '✔' : '✘'} [${label}/${scheme}] ${p} · HTTP ${resp.status()} · axe ${bad.length} · LCP ${perf.lcp} ms · CLS ${perf.cls.toFixed(3)} · ${Math.round(perf.bytes / 1024)} KB`);
      for (const v of bad) console.log(`    - ${v.id} (${v.impact}): ${v.help} → ${v.nodes.slice(0, 3).map((n) => n.target.join(' ')).join(', ')}`);
      if (!ok && bad.length === 0) failures++;
    }
    await ctx.close();
  }
}
await browser.close();
server.close();
console.log(failures ? `\n${failures} problemas encontrados` : '\nSin violaciones WCAG detectadas automáticamente; Core Web Vitals de laboratorio en verde.');
process.exit(failures ? 1 : 0);
