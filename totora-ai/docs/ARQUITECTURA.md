# Arquitectura

```
 Navegador (PWA, español, modo oscuro)
        │  cookies de sesión Supabase
        ▼
 Vercel ── Next.js 16 ──────────────────────────────┐
   proxy.ts          refresca sesión, redirige a /login, 401 en /api
   Server Components lecturas con withUser() → RLS
   /api/*            mutaciones validadas (zod), CSRF, auditadas
   /api/cron/*       Vercel Cron: leases expirados, programaciones, alerta
        │                                              │
        ▼                                              ▼
 Supabase Postgres  ◄──────────────── Worker persistente (VM/servidor)
   tablas + RLS + pgvector               claim_tasks (SKIP LOCKED + lease)
   máquina de estados (trigger)          heartbeat cada 10 s, cancelación cooperativa
   puerta de calidad (trigger)           handlers de los 5 agentes
   auditoría inmutable                   pasarela de IA (presupuestos, reintentos)
   funciones de cola                     GitHub App · Vercel API
                                         Docker: un contenedor efímero por comando
```

## Decisiones

**Cola en Postgres en lugar de un broker externo.** Las tareas viven en `public.tasks`. `claim_tasks()` usa `FOR UPDATE SKIP LOCKED`, asigna un *lease* con caducidad y respeta prioridad, `run_after` (backoff), pausa del agente y concurrencia por propietario (con un *advisory lock* para que dos workers no superen el límite). Esto da transaccionalidad con el resto de datos, auditoría y RLS sin otro servicio. Se descartó Supabase Queues (pgmq) porque no aporta *leases* con heartbeat ni prioridad, que son necesarios aquí.

**Estados.** `CREATED → PLANNING → QUEUED → RUNNING → TESTING → REVIEW → WAITING_APPROVAL → COMPLETED | FAILED | CANCELLED`. Las transiciones se validan en un trigger de la BD (y la misma tabla está en `src/lib/tasks/states.ts`, con una prueba que comprueba que coinciden). Las tareas hijas se crean en `CREATED` y solo pasan a `QUEUED` cuando la tarea padre termina en `COMPLETED`; si el padre falla o se cancela, se cancelan.

**Recuperación.** Si un worker muere, su lease caduca y `recover_expired_leases()` (llamado por el worker y por el cron) devuelve la tarea a `QUEUED` y suma un intento. `finish_task()` reintenta errores transitorios con backoff exponencial `min(3600, 2^intentos·15)` s y falla definitivamente al agotar `max_attempts`. Toda escritura del worker comprueba que sigue siendo dueño del lease.

**Idempotencia.** `unique(owner_id, idempotency_key)`; la API acepta la cabecera `Idempotency-Key`, las programaciones usan `schedule:<id>:<minuto>` y las tareas hijas `child:<padre>:<tipo>:<título>`. Ramas y PRs se crean de forma idempotente en GitHub.

**Puntos de control.** Antes de pedir una autorización el Developer guarda su salida (`result.dev_output`); al aprobarse, la tarea se reencola y continúa desde ese punto sin volver a llamar al modelo.

**Pipeline de una tarea de construcción.**
1. `plan` (Project Manager): especificación y criterios de aceptación → tarea hija `design`.
2. `design` (Architect): arquitectura y plan de pruebas → tarea hija `implement`.
3. `implement` (Developer + QA): descarga el repo (si existe), genera ficheros, clasifica cada cambio con el motor de políticas, instala dependencias permitidas, ejecuta build/lint/pruebas en Docker, corrige con los errores reales (hasta 3 veces), análisis estático de seguridad y revisión del QA. Solo llega a `COMPLETED` con `qa_report.passed = true` (lo impone la BD). Si hay repo → tarea hija `deliver`.
4. `deliver` (DevOps): rama `totora/<id>`, commit atómico (Git Data API), PR con la tabla de QA, preview en Vercel si el proyecto está vinculado.
5. `deploy` (DevOps): producción, siempre tras autorización explícita.

**Memoria.** `public.memories` con `vector(1536)` (índice HNSW, coseno) y `tsvector` generado. `match_memories()` es `SECURITY INVOKER`, así que RLS se aplica; combina similitud vectorial y texto completo, y filtra por usuario, proyecto y memorias globales del usuario. Los agentes recuperan memoria antes de cada llamada y guardan decisiones, arquitectura, errores y soluciones. Todo se redacta (secretos) antes de guardarse.

**Pasarela de IA.** `callModel()` carga la configuración del propietario, comprueba presupuesto mensual y por tarea *antes* de llamar, redacta secretos del prompt, añade la política de contenido no confiable, llama al proveedor con reintentos (429/5xx, `Retry-After`) y registra tokens, coste, latencia y errores en `ai_usage` mediante `record_ai_usage()`. Proveedores: OpenAI, Anthropic (SDK oficial) y cualquier API compatible con OpenAI. Las claves solo existen en el servidor.

**Acceso a datos desde la web.** `withUser()` abre una transacción con `set local role authenticated` y `request.jwt.claims`, igual que PostgREST: cada lectura y escritura de la interfaz pasa por RLS. El rol de servicio solo lo usan el worker, el cron y operaciones puntuales que primero verifican la propiedad con RLS.

**Progreso en vivo.** La interfaz refresca por sondeo (`AutoRefresh`, 5 s). Las tablas se añaden a la publicación `supabase_realtime` para poder migrar a suscripciones Realtime sin cambios de esquema.

**Lo que no se usa.** Supabase Storage no es necesario: el código vive en GitHub y los artefactos de prueba se guardan como texto en `test_runs`.
