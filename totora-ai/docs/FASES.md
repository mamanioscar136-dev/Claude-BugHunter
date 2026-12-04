# Fases, criterios de aceptación y pruebas

Cada fase tiene criterios verificables y las pruebas automatizadas que los cubren.
`U` = unitaria (`tests/unit`), `I` = integración con Postgres+pgvector y Docker reales (`tests/integration`), `E` = E2E con Playwright contra el build de producción (`tests/e2e`).

| Fase | Criterios de aceptación | Pruebas |
|---|---|---|
| 1. Arquitectura y estructura | Monorepo Next.js + worker + migraciones; tipos estrictos; lint; build de producción | `npm run typecheck`, `npm run lint`, `next build`, CI |
| 2. Supabase, auth y BD | Perfil y configuración al registrarse; primer usuario owner; RLS aísla usuarios; un usuario no puede cambiar su rol; auditoría inmutable; máquina de estados en la BD | I `db.test.ts` (8 casos) |
| 3. Interfaz principal | 14 secciones accesibles; todas cargan sin errores en escritorio y móvil; sin sesión se redirige a /login; datos reales (sin maquetas) | E "panel muestra las 14 secciones", "todas las páginas cargan", "crear un proyecto…", "pausar y activar el agente" |
| 4. Chat y modelos IA | Historial persistente; memoria en el contexto; consumo registrado; modo tarea crea trabajo real; proveedores intercambiables con reintentos; claves solo en el servidor | I `api.test.ts` (chat ×3), U `ai.test.ts` |
| 5. Memoria persistente | Recuperación semántica por usuario y proyecto; respaldo de texto completo; RLS; secretos redactados | I `memory-budget.test.ts` |
| 6. GitHub | JWT RS256 de la App; tokens de permisos mínimos; rama, commit atómico y PR idempotentes; nunca a la rama principal | U "firma un JWT RS256", I `pipeline.test.ts` (entrega por PR con doble de GitHub) |
| 7. Motor multiagente | PM → Architect → Developer → QA → DevOps con tareas hijas; corrección tras fallo real de pruebas; no declara éxito si fallan; autorizaciones y reanudación desde punto de control | I `pipeline.test.ts` (3 escenarios con Docker real) |
| 8. Worker y cola | Sin doble reclamo con workers concurrentes; concurrencia y prioridad; pausa; heartbeat y propiedad del lease; cancelación; reintentos con backoff; recuperación de workers caídos; idempotencia; programaciones | I `queue.test.ts` (7 casos), API idempotente en `api.test.ts` |
| 9. Ejecución aislada | Contenedor sin red ni capacidades, solo lectura, límites; comandos peligrosos rechazados; rutas confinadas | U `security.test.ts` (sandbox), I `pipeline.test.ts` ejecuta código Python real |
| 10. Vercel | Previews automáticos tras el PR; producción solo con autorización; diagnóstico de errores de build; cabecera de auth y equipo | U `vercel.test.ts`, U `policy.test.ts` (producción requiere aprobación) |
| 11. Auditoría y pruebas | Motor de políticas deny-by-default; prompt injection; redacción; puerta de calidad en la BD; API con 401/403/400 y CSRF | U `policy.test.ts`, `security.test.ts`; I `db.test.ts` (puerta QA), `api.test.ts` |
| 12. Despliegue y supervisión | Health público sin secretos; cron protegido con secreto; alerta si el worker no late; worker con apagado ordenado; CI | E "health", "cron exige el secreto"; I "health responde sin exponer secretos"; documentación en `DESPLIEGUE.md` |

## Estado de verificación

Ejecutado en el entorno de construcción el 4-dic-2026:

| Comprobación | Resultado |
|---|---|
| `tsc --noEmit` | sin errores |
| `eslint .` | sin errores ni avisos |
| `next build` | correcto |
| Unitarias + integración (`vitest`) | **59/59** (Postgres 16 + pgvector y Docker reales; ninguna omitida) |
| E2E (`playwright`, escritorio + Pixel 7) | **18/18**; 2 omitidas a propósito (flujos de escritorio repetidos en móvil) |
| Worker desde instalación limpia (`npm ci` + `tsx worker/index.ts`) | arranca, reclama tareas, apagado ordenado con SIGTERM |

### Lo que NO se ha podido verificar aquí

Se declara explícitamente para no inventar resultados:

- **Llamadas reales a OpenAI, Anthropic, GitHub, Vercel y Supabase Auth.** No había credenciales válidas en el entorno de construcción. Los clientes se prueban con dobles HTTP que comprueban las peticiones exactas; el primer uso real debe validarse con tus credenciales (crea un proyecto pequeño con repo de prueba y revisa la tarea en el panel).
- **Imagen Docker del worker** (`Dockerfile.worker`): Docker Hub devolvió *429 Too Many Requests* y no se pudo construir. Sí se verificó el `npm ci` desde el lockfile y la ejecución del worker. La imagen `node:22-alpine` del sandbox tampoco se pudo descargar; las pruebas de pipeline usan `python:3.12-alpine` real.
- **Migración sobre Supabase gestionado.** Se probó sobre Postgres 16 + pgvector con un shim local de `auth.users`/`auth.uid()` equivalente al de Supabase.

### Limitaciones conocidas

- Pruebas de interfaz de las aplicaciones *generadas*: se registran como `skipped` (no obligatorias) hasta incorporar un navegador al sandbox.
- Progreso en vivo por sondeo cada 5 s, no por suscripción Realtime.
- Crear repositorios nuevos solo funciona si la App está instalada en una organización; en cuentas personales crea el repo a mano y vincúlalo.
- CSP estricta con nonces pendiente.
