# Diseño técnico — Pronósticos Fútbol

Fecha: 2026-12-15 · Versión del modelo: 1.0.0

## 1. Comprensión y supuestos

**Solicitud:** aplicación que muestre y analice todos los partidos del día de todas las ligas disponibles, elija los
ganadores más probables (día, 20 en 3 días, 30 en la semana, 20 “seguras” en 2 semanas, 30 “fijas” en 1 mes) y estime
córners mínimos/máximos, amarillas, saques de banda, fueras de juego e historial arbitral.

| # | Supuesto / decisión | Motivo |
|---|---|---|
| S1 | El producto es una **herramienta informativa de pronósticos**, no una casa de apuestas. | Operar apuestas (billetera, aceptar dinero) exige licencia de juego en cada jurisdicción. Se diseñan esos módulos (§6) pero no se activan sin licencia ni revisión legal. |
| S2 | “Seguras/fijas” → “Alta confianza” y “Máxima confianza” con umbrales más estrictos. | No existen aciertos garantizados; prometerlos es publicidad engañosa. |
| S3 | “Todas las ligas posibles” = todas las que cubra el proveedor contratado. | La cobertura depende del plan del proveedor. |
| S4 | Proveedor inicial: API-Football v3 detrás de una interfaz intercambiable. | Cubre ligas de todo el mundo con córners, tarjetas, fueras de juego y árbitro. **No publica saques de banda**: ese mercado se desactiva con aviso hasta usar una fuente que sí los tenga (p. ej. un proveedor de eventos tipo Opta). |
| S5 | “Hoy” selecciona hasta 10 ganadores (no se indicó cifra). | Configurable en `src/engine/selector.js`. |
| S6 | Zona horaria por defecto `America/Lima`. | Configurable con `APP_TIMEZONE`. |
| S7 | Sin cuentas de usuario en la fase 1: +18 por declaración y autoexclusión por navegador (cookie firmada). | Minimiza datos personales. Un operador con licencia debe sustituirlo por KYC real y registro nacional de autoexclusión. |
| S8 | La app se ubica en `apps/pronosticos-futbol/` dentro de este repositorio. | El repositorio contiene un proyecto no relacionado; la app queda aislada y autocontenida. |

**Limitación esencial:** el modelo estima probabilidades; con datos sintéticos de la demo acierta el ganador ≈ 48 % de
todos los partidos y entre 62 % y 75 % en los tramos de probabilidad 60–80 %. Con datos reales los valores serán
distintos y deben medirse en `/metodologia` antes de publicar cualquier afirmación.

## 2. Arquitectura

```
Navegador ──HTTPS──▶ CDN/WAF (caché estáticos, TLS, rate limit global)
                       │
                       ▼
               Node.js (src/server.js)  ── sin dependencias en ejecución
   ┌───────────────────┼───────────────────────────────────────────┐
   │ web/              │ compliance/          services/            │
   │  views (SSR HTML) │  +18, autoexclusión,  predictions          │
   │  security (CSP,   │  auditoría JSONL      (caché, concurrencia,│
   │  validación, RL)  │                        horizontes, backtest)│
   └───────────────────┴──────────────┬───────────────────────────┘
                                      ▼
                     engine/  model (Poisson+Dixon-Coles, binomial negativa, árbitro)
                              odds (cuotas justas, margen, EV) · selector · evaluation
                                      ▼
                     providers/  interfaz FootballProvider
                              ├─ demo (ficticio, determinista)
                              └─ apifootball (HTTP + caché TTL + lotes de 20)
```

Decisiones:
- **Renderizado en servidor sin framework**: HTML ~2–5 KB comprimido, sin JS obligatorio ⇒ LCP y CLS óptimos, indexable, menos superficie de ataque y cero dependencias en producción. Si el producto crece (cuentas, panel interactivo) migrar las vistas a Next.js/Astro reutilizando `engine/` y `providers/` tal cual.
- **Motor puro y determinista** (sin E/S) ⇒ fácil de probar y de versionar (`MODEL_VERSION`).
- **Proveedor aislado** ⇒ cambiar de fuente no toca el motor; los errores de un partido no rompen la lista.
- **Caché** a dos niveles: respuestas del proveedor (TTL 10 min–24 h según volatilidad) y pronósticos por partido (15 min).

## 3. Modelo estadístico

| Mercado | Método | Entradas |
|---|---|---|
| Goles / 1X2 / BTTS / Más-Menos | λ_local = media_local_liga × ataque_local × defensa_visitante; Poisson con corrección Dixon-Coles (ρ = −0,08) | Goles a favor/en contra |
| Córners | Binomial negativa (r = 14) sobre (córners generados + concedidos por el rival)/2 por equipo | Córners por equipo |
| Tarjetas amarillas | Binomial negativa (r = 9). Total = 50 % equipos + 50 % media del árbitro | Amarillas por equipo + historial del árbitro |
| Fueras de juego | Binomial negativa (r = 7) | Fueras de juego por equipo |
| Saques de banda | Binomial negativa (r = 45), solo con datos | Saques de banda por equipo |
| Árbitro | Media de amarillas/rojas con vida media 365 días, contraída hacia la liga (k = 8); etiqueta estricto/promedio/permisivo (±15 %) | Partidos dirigidos |

- **Mínimas** = línea “Más de X” más alta con P ≥ 75 %. **Máximas** = línea “Menos de Y” más baja con P ≥ 75 %.
- **Muestras pequeñas**: media ponderada con vida media de 120 días, n efectivo de Kish y contracción bayesiana hacia la media de la liga (k = 14, elegido por menor log-loss en backtest: k=6 → 1,047; k=10 → 1,041; k=14 → 1,039).
- **Confianza** del ganador = probabilidad × (0,8 + 0,2 × calidad de datos). El empate nunca se ofrece como “ganador”.
- **Valor**: EV = p·(cuota − 1) − (1 − p); se marca “valor” si EV > 0 (no implica acierto).

## 4. Modelo de datos

### Fase 1 (implementada, sin base de datos)
Entidades en memoria/caché con el contrato de `src/providers/provider.js`: `Match`, `TeamRecord`, `RefereeRecord`,
`LeagueAverages`, `MatchContext`, `Prediction`. Persistencia: `data/audit.jsonl` (eventos anónimos).

### Fase 2–3 (PostgreSQL, diseño)

```sql
-- Catálogo
CREATE TABLE league   (id text PRIMARY KEY, name text NOT NULL, country text NOT NULL, provider text NOT NULL);
CREATE TABLE team     (id text PRIMARY KEY, name text NOT NULL, league_id text REFERENCES league);
CREATE TABLE referee  (id serial PRIMARY KEY, name text NOT NULL, UNIQUE(name));
CREATE TABLE match    (id text PRIMARY KEY, league_id text REFERENCES league, kickoff timestamptz NOT NULL,
                       home_id text REFERENCES team, away_id text REFERENCES team, referee_id int REFERENCES referee,
                       status text NOT NULL, home_goals int, away_goals int);
CREATE INDEX ON match (kickoff);
CREATE TABLE match_team_stats (match_id text REFERENCES match, team_id text REFERENCES team,
                       corners int, yellow int, red int, offsides int, throw_ins int, fouls int,
                       PRIMARY KEY (match_id, team_id));
-- Pronósticos versionados (auditables y evaluables)
CREATE TABLE prediction (id bigserial PRIMARY KEY, match_id text REFERENCES match, model_version text NOT NULL,
                       created_at timestamptz DEFAULT now(), payload jsonb NOT NULL, data_quality numeric(3,2));
CREATE TABLE market_odds (match_id text REFERENCES match, market text, selection text, odds numeric(7,3),
                       source text, captured_at timestamptz, PRIMARY KEY (match_id, market, selection, source, captured_at));

-- Módulos regulados (solo con licencia)
CREATE TABLE player (id uuid PRIMARY KEY, email citext UNIQUE NOT NULL, birth_date date NOT NULL, country char(2) NOT NULL,
                     kyc_status text NOT NULL CHECK (kyc_status IN ('pending','verified','rejected')),
                     kyc_provider_ref text, created_at timestamptz DEFAULT now());
CREATE TABLE rg_limit (player_id uuid REFERENCES player, kind text CHECK (kind IN ('deposit','loss','stake','session')),
                     period text, amount numeric(12,2), effective_from timestamptz, PRIMARY KEY (player_id, kind, period));
CREATE TABLE self_exclusion (player_id uuid REFERENCES player, starts_at timestamptz, ends_at timestamptz, national_registry_ref text);
CREATE TABLE wallet (player_id uuid PRIMARY KEY REFERENCES player, currency char(3) NOT NULL, balance numeric(14,2) NOT NULL DEFAULT 0 CHECK (balance >= 0));
CREATE TABLE ledger_entry (id bigserial PRIMARY KEY, player_id uuid REFERENCES player, kind text NOT NULL,
                     amount numeric(14,2) NOT NULL, balance_after numeric(14,2) NOT NULL, ref text, created_at timestamptz DEFAULT now()); -- solo inserciones
CREATE TABLE bet (id uuid PRIMARY KEY, player_id uuid REFERENCES player, match_id text REFERENCES match, market text,
                  selection text, odds numeric(7,3), stake numeric(12,2), status text, settled_at timestamptz);
CREATE TABLE aml_alert (id bigserial PRIMARY KEY, player_id uuid REFERENCES player, rule text, score numeric, status text, created_at timestamptz DEFAULT now());
```

## 5. Seguridad y privacidad (implementado)
- CSP estricta sin `unsafe-inline`, `frame-ancestors 'none'`, `nosniff`, `Referrer-Policy`, `Permissions-Policy`, COOP/CORP, HSTS opcional.
- Escapado HTML de todo dato externo; JSON-LD con `<` escapado; validación de fechas (calendario real, ±400 días) e ids (`[A-Za-z0-9_-]{1,80}`).
- Cookies `HttpOnly; SameSite=Lax; Secure` (con https) firmadas con HMAC-SHA256 y comparación en tiempo constante.
- POST con comprobación de `Origin`, cuerpo ≤ 2 KB; redirecciones solo a rutas internas (anti open-redirect).
- Limitación de tasa por IP (token bucket); métodos distintos de GET/HEAD/POST → 405; errores sin trazas al cliente.
- Clave del proveedor solo por variable de entorno; backoffice con HTTP Basic y comparación en tiempo constante.
- Sin analítica ni cookies de terceros ⇒ no se necesita banner de consentimiento (solo cookies técnicas, documentadas en `/privacidad`).

## 6. Requisitos funcionales del sector: estado y plan

| Requisito | Fase 1 (entregada) | Fases siguientes |
|---|---|---|
| Gestión de eventos y mercados | Partidos de todas las ligas del proveedor; mercados 1X2, DC, goles, BTTS, córners, amarillas, fueras de juego, saques de banda | Persistencia, mercados por equipo y por mitad, cuotas en vivo |
| Motor de cuotas | Cuotas justas, margen, probabilidades implícitas, EV (`engine/odds.js`) | Ingesta de `/odds` del proveedor y comparación multi-casa |
| Billetera y transacciones | No activa (S1). Modelo de datos con libro mayor inmutable (§4) | Solo con licencia: pasarela PCI-DSS, conciliación |
| KYC / edad | Declaración +18 con cookie firmada | Proveedor KYC homologado (documento + prueba de vida), bloqueo de menores |
| Juego responsable | Autoexclusión 24 h–6 meses, recordatorio cada 30 min, mensajes y línea de ayuda configurable | Límites de depósito/pérdida/sesión por cuenta, registro nacional de autoexclusión |
| Riesgo y fraude / AML | Rate limiting, auditoría | Reglas AML (umbrales, structuring, PEP/sanciones), alertas `aml_alert` |
| Backoffice y reportes | `/backoffice` (proveedor, errores, contadores) y evaluación JSON | Reportes regulatorios según autoridad de cada país |

## 7. Plan de implementación por módulos

| # | Módulo | Esfuerzo | Estado |
|---|---|---|---|
| 1 | Estadística base + motor de cuotas | 2 d | ✅ |
| 2 | Modelo de partido (goles, córners, tarjetas, árbitro, offsides, saques) | 4 d | ✅ |
| 3 | Selector por horizontes + evaluación/backtest | 2 d | ✅ |
| 4 | Proveedores (demo + API-Football) | 3 d | ✅ |
| 5 | Web SSR, SEO, seguridad, +18, autoexclusión, backoffice | 5 d | ✅ |
| 6 | Pruebas + auditoría a11y/rendimiento + documentación | 3 d | ✅ |
| 7 | PostgreSQL + tarea programada de ingesta diaria + histórico de acierto | 5 d | Pendiente |
| 8 | Cuotas de mercado reales y alertas de valor | 3 d | Pendiente |
| 9 | Cuentas, KYC, límites, registro de autoexclusión | 10–15 d | Requiere decisión legal |
| 10 | Billetera, apuestas, AML, reportes regulatorios | 25–40 d | Requiere licencia |

## 8. Plan de pruebas

| Nivel | Qué cubre | Cómo |
|---|---|---|
| Unitarias | Poisson/binomial negativa (sumas, medias), contracción, decaimiento, cuotas, EV, Dixon-Coles, favorito, rangos mín./máx., efecto árbitro, mercado sin datos, selector (ventanas, umbrales, orden, duplicados, no relleno), Brier/calibración | `npm test` |
| Integración | Proveedor demo determinista, mapeo API-Football, cabecera con clave, caché, errores del proveedor, historial de árbitro | `npm test` (fetch simulado) |
| Extremo a extremo HTTP | Cabeceras de seguridad, puerta +18 (HTML y API), cookie falsificada, CSRF por `Origin`, open redirect, autoexclusión, validación de fechas/ids (datos válidos e inválidos), SEO, backoffice, 404/405 | `npm test` (servidor real en puerto efímero) |
| Accesibilidad / rendimiento | axe-core WCAG 2.2 AA, LCP, CLS, peso, en escritorio y móvil, claro/oscuro | `npm run audit:a11y` |
| Manual | Lector de pantalla (NVDA/VoiceOver), solo teclado, zoom 200 %, Chrome/Firefox/Safari/Edge | Checklist §10 |
| Calidad del modelo | Acierto, Brier, log-loss y calibración sobre partidos jugados | `/metodologia`, `/backoffice/evaluacion.json` |

Resultado actual: 33/33 pruebas OK; axe 0 violaciones en 9 páginas × 4 variantes; LCP de laboratorio < 160 ms, CLS 0.

## 9. Estructura del sitio y guía de estilos

```
/                        Inicio (público, indexable)
├─ /pronosticos/{hoy|3dias|semana|2semanas|mes}   (+18)
├─ /partidos?fecha=      Partidos del día (+18)
│   └─ /partido/{id}     Ficha con todos los mercados (+18, JSON-LD SportsEvent)
├─ /metodologia          Modelo y acierto real (público)
├─ /juego-responsable    Consejos y autoexclusión (público)
├─ /privacidad           Cookies y datos (público)
├─ /verificar-edad       Puerta +18 (noindex)
├─ /backoffice           Admin (HTTP Basic, noindex)
├─ /api/v1/...           JSON (+18)
└─ /robots.txt, /sitemap.xml, /healthz
```

**Tokens** (`public/styles.css`): verde marca `#0b3d2e` (texto blanco 11,9:1), texto `#1b1f23`, secundario `#50575e` (7:1),
enlace `#0a5c8a`, peligro `#a4161a`, aviso `#fff6db` con borde dorado `#b8860b`, foco `#ffbf47` (3 px). Tipografía del sistema,
radio 10 px, objetivos táctiles ≥ 44 px en botones, modo oscuro automático, `prefers-reduced-motion` respetado.
**Componentes**: cabecera con navegación, banner demo, tarjetas de horizonte, pestañas (`aria-current`), tabla con `caption`
y `th scope`, contenedor desplazable enfocable, lista de estadísticas (`dl`), aviso, formularios con `label`/`fieldset`, aviso de tiempo (`role=status`).
**Tono**: informativo, sin urgencia ni promesas (“probabilidad”, nunca “seguro”, “fijo” o “ganancia garantizada”).

## 10. Checklist de publicación

- [ ] Revisión legal en la jurisdicción de destino (¿la publicación de pronósticos requiere licencia o registro? reglas de publicidad de juego, edad mínima).
- [ ] `COOKIE_SECRET` (≥ 32 bytes aleatorios) y `ADMIN_TOKEN` en el gestor de secretos del hosting.
- [ ] `SITE_URL` con https, `ENABLE_HSTS=true` solo cuando el TLS funcione en todos los subdominios.
- [ ] `HELP_LINE_TEXT`/`HELP_LINE_URL` con el servicio oficial de ayuda del país.
- [ ] `API_FOOTBALL_KEY` con plan que cubra las ligas deseadas; verificar cuota diaria frente al volumen (≈ 1 llamada/día + 2 por partido sin caché).
- [ ] CDN/WAF delante (rate limit global, caché de `/static`), proceso gestionado (systemd/PM2/contenedor) y `/healthz` en el monitor.
- [ ] `npm test` y `npm run audit:a11y` en verde; prueba manual con teclado y lector de pantalla; Chrome, Firefox, Safari, Edge (escritorio y móvil).
- [ ] Lighthouse sobre la URL pública (rendimiento, accesibilidad, SEO, buenas prácticas).
- [ ] Revisar `/metodologia` con datos reales antes de anunciar tasas de acierto.
- [ ] Enviar `sitemap.xml` a Google Search Console; confirmar que `/api` y `/backoffice` no se indexan.
- [ ] Copias y rotación de `data/audit.jsonl`.
