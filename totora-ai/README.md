# TOTORA AI

Plataforma de **agentes autónomos de desarrollo de software** que trabaja 24/7: recibe objetivos en lenguaje natural, los planifica, diseña, programa, prueba en un entorno aislado, entrega los cambios por Pull Request, despliega previews y pide autorización para todo lo sensible.

No es un chatbot: el chat es solo una de las entradas. El trabajo real lo ejecuta un **worker persistente** que consume una **cola de tareas en PostgreSQL** y coordina cinco agentes que comparten memoria.

| Agente | Rol |
|---|---|
| Project Manager | Analiza el objetivo, define requisitos y criterios de aceptación, divide en tareas |
| Architect | Diseña estructura, stack, modelo de datos y plan de pruebas |
| Developer | Escribe el código, lo ejecuta en el sandbox y corrige hasta que las pruebas pasan (máx. 3 iteraciones) |
| QA Security Auditor | Pruebas obligatorias + análisis estático de seguridad + revisión; puerta de calidad en la BD |
| DevOps | Rama `totora/*`, commit atómico, Pull Request, preview en Vercel; producción solo con autorización |

## Stack

Next.js 16 (App Router, TypeScript, React 19, Tailwind 4, PWA) · Supabase (Postgres, Auth, RLS, pgvector, Realtime publication) · Vercel (web + cron) · GitHub App · worker Node.js fuera de serverless · Docker para la ejecución aislada · Python y Node en el sandbox · OpenAI / Anthropic / compatibles OpenAI.

## Estructura

```
totora-ai/
├── src/app/(app)/        14 secciones del panel (Inicio, Chat, Proyectos, …, Seguridad)
├── src/app/api/          API autenticada (RLS, CSRF, zod) + health + cron
├── src/lib/ai/           pasarela de modelos: proveedores, reintentos, costes, presupuestos
├── src/lib/agents/       prompts, esquemas, handlers del pipeline, QA, runner
├── src/lib/security/     motor de autorizaciones, prompt injection, redacción de secretos
├── src/lib/github/       GitHub App (JWT RS256, tokens de instalación con permisos mínimos)
├── src/lib/sandbox.ts    contenedores Docker sin red ni privilegios
├── src/lib/memory.ts     memoria semántica (pgvector) con respaldo de texto completo
├── worker/               worker 24/7: reclamo, heartbeat, recuperación, apagado ordenado
├── supabase/migrations/  esquema completo, RLS, funciones de cola y auditoría
├── tests/                unitarias, integración (Postgres + Docker reales) y E2E (Playwright)
└── docs/                 arquitectura, despliegue, seguridad y fases con criterios de aceptación
```

## Puesta en marcha local

Requisitos: Node 22, PostgreSQL 16 con `pgvector`, Docker.

```bash
cd totora-ai
npm ci
cp .env.example .env            # completa DATABASE_URL y al menos un proveedor de IA
docker compose --profile dev up -d db       # o tu propio Postgres con pgvector
npx tsx scripts/migrate.ts --with-shim     # el shim crea auth.users solo en local
npm run dev                     # panel en http://localhost:3000
npm run worker                  # en otra terminal: worker 24/7
```

El inicio de sesión usa Supabase Auth; para desarrollo local completo usa `supabase start` (CLI de Supabase) y apunta `NEXT_PUBLIC_SUPABASE_URL` a él. El primer usuario registrado se convierte en **owner**.

## Pruebas

```bash
npm run typecheck && npm run lint
npm test              # unitarias + integración (necesita Postgres; la integración se omite si no hay)
npm run test:e2e      # build de producción + Playwright (escritorio y móvil)
```

Resultados en el entorno de construcción (4-dic-2026): 59/59 unitarias+integración, 18/18 E2E (2 omitidas a propósito en móvil), lint y tipos sin errores, `next build` correcto. Detalle y lo que **no** se ha podido verificar: [docs/FASES.md](docs/FASES.md#estado-de-verificación).

## Documentación

- [Arquitectura](docs/ARQUITECTURA.md)
- [Despliegue (Supabase, Vercel, GitHub App, worker)](docs/DESPLIEGUE.md)
- [Seguridad](docs/SEGURIDAD.md)
- [Fases, criterios de aceptación y estado de verificación](docs/FASES.md)
