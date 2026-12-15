# Pronósticos Fútbol

Aplicación web que analiza los partidos de fútbol del día (y de los próximos 30 días), estima probabilidades
con un modelo estadístico y selecciona los **ganadores con mayor probabilidad** por horizonte:

| Horizonte | Ruta | Máx. ganadores | Criterio mínimo |
|---|---|---|---|
| Hoy | `/pronosticos/hoy` | 10 | prob. ≥ 50 %, calidad de datos ≥ 40 % |
| 3 días | `/pronosticos/3dias` | 20 | prob. ≥ 52 %, calidad ≥ 40 % |
| Semana | `/pronosticos/semana` | 30 | prob. ≥ 52 %, calidad ≥ 40 % |
| Alta confianza · 2 semanas | `/pronosticos/2semanas` | 20 | prob. ≥ 60 %, calidad ≥ 70 % |
| Máxima confianza · 1 mes | `/pronosticos/mes` | 30 | prob. ≥ 65 %, calidad ≥ 75 % |

Por partido calcula: 1X2, doble oportunidad, goles (más/menos 1,5 / 2,5 / 3,5), ambos marcan, marcador más probable,
**córners mínimos y máximos**, **tarjetas amarillas** (ponderadas con el **historial del árbitro**), **fueras de juego**
y **saques de banda** (solo si la fuente de datos los publica).

> **Importante.** Ningún pronóstico es seguro. Las listas “alta/máxima confianza” sustituyen a “seguras/fijas”
> porque prometer aciertos sería engañoso y está prohibido en la publicidad de juego de la mayoría de jurisdicciones.
> Si no hay suficientes partidos que superen los criterios, la lista se devuelve **más corta**: nunca se rellena.

Documentación técnica completa: [`docs/DISENO.md`](docs/DISENO.md).

---

## Instalación (guía para personas no técnicas)

1. **Instala Node.js** (versión 20.10 o superior) desde la web oficial de Node.js → botón “LTS”. Acepta las opciones por defecto.
2. **Descarga esta carpeta** (`apps/pronosticos-futbol`) en tu ordenador.
3. Abre una **terminal** dentro de la carpeta (Windows: clic derecho → “Abrir en Terminal”; macOS: Terminal → `cd` y arrastra la carpeta).
4. Arranca la aplicación:

   ```bash
   npm start
   ```

5. Abre el navegador en **http://localhost:3000**. Verás el aviso amarillo “Modo demostración”: funciona con ligas y equipos **ficticios**.

### Usar datos reales (todas las ligas que cubra el proveedor)

1. Crea una cuenta en API-Football (api-sports.io) y copia tu clave. Un plan de pago es necesario para consultar
   todas las ligas y estadísticas; revisa su web para precios y límites actuales.
2. Arranca así (sustituye `TU_CLAVE`):

   ```bash
   API_FOOTBALL_KEY=TU_CLAVE COOKIE_SECRET=una-frase-larga-y-secreta npm start
   ```

   En Windows PowerShell:

   ```powershell
   $env:API_FOOTBALL_KEY="TU_CLAVE"; $env:COOKIE_SECRET="una-frase-larga-y-secreta"; npm start
   ```

Nunca compartas la clave ni la escribas dentro del código.

### Variables de configuración

| Variable | Por defecto | Uso |
|---|---|---|
| `PORT` | `3000` | Puerto HTTP |
| `SITE_URL` | `http://localhost:3000` | URL pública (canonical, sitemap, cookie `Secure` si es https) |
| `APP_TIMEZONE` | `America/Lima` | Zona horaria para “hoy” y para mostrar horas |
| `DATA_PROVIDER` | `api-football` si hay clave, si no `demo` | Fuente de datos |
| `API_FOOTBALL_KEY` | — | Clave del proveedor |
| `COOKIE_SECRET` | aleatorio por arranque | Firma de cookies (+18 y autoexclusión). **Obligatorio en producción** |
| `ADMIN_TOKEN` | — | Contraseña del backoffice (`/backoffice`, usuario cualquiera) |
| `ENABLE_HSTS` | `false` | Activa HSTS y `upgrade-insecure-requests` (solo detrás de HTTPS) |
| `HELP_LINE_TEXT` / `HELP_LINE_URL` | texto genérico | Servicio oficial de ayuda al jugador de tu país |
| `MIN_AGE` | `18` | Edad mínima legal |
| `DATA_DIR` | `./data` | Registro de auditoría (`audit.jsonl`) |

## Uso

- **Inicio** (`/`): explicación y accesos a los horizontes. Público e indexable.
- **Verificación de edad**: la primera vez que entras a pronósticos se pide declarar mayoría de edad.
- **Partidos** (`/partidos?fecha=AAAA-MM-DD`): todos los partidos del día por competición con 1X2, córners, amarillas y árbitro.
- **Ficha de partido** (`/partido/{id}`): todos los mercados con tablas de líneas Más/Menos y perfil arbitral.
- **Juego responsable** (`/juego-responsable`): consejos y autoexclusión (24 h, 7 días, 30 días, 6 meses).
- **Metodología** (`/metodologia`): cómo se calcula y **tasa de acierto real** de los últimos 30 días.
- **API JSON** (requiere la cookie de edad): `/api/v1/pronosticos?horizonte=hoy|3dias|semana|2semanas|mes`,
  `/api/v1/partidos?fecha=AAAA-MM-DD`, `/api/v1/partidos/{id}`.

## Pruebas

```bash
npm test
```

```bash
npm install && npm run audit:a11y
```

`npm test` ejecuta 33 pruebas (motor estadístico, cuotas, selector, evaluación, proveedores, servidor, seguridad y cumplimiento).
`audit:a11y` levanta la app y pasa **axe-core (WCAG 2.0/2.1/2.2 A y AA)** y mide LCP/CLS en escritorio y móvil, modo claro y oscuro
(requiere Playwright con Chromium instalado).

## Licencia

MIT. Sin imágenes ni textos de terceros; el icono es SVG propio. Los nombres de equipos de la demo son ficticios.
