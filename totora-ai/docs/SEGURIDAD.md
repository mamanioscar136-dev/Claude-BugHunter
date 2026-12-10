# Seguridad

## Niveles de autorización

Motor de políticas en `src/lib/security/policy.ts` (**denegar por defecto**: cualquier acción no listada se rechaza).

| Nivel | Acciones |
|---|---|
| Automático | investigar, planificar, escribir código, crear ramas, ejecutar pruebas, corregir errores, abrir PRs, despliegues preview |
| Requiere autorización | despliegue a producción, cambios destructivos (borrar ficheros), cambios de seguridad (workflows de CI, `.env`, migraciones, auth, middleware/proxy, claves, CODEOWNERS), cambios en la BD de producción, dependencias fuera de la lista permitida, servicios de pago, acciones costosas |
| Prohibido | exponer secretos, borrar proyectos, desactivar auditorías, modificar permisos del propietario, actuar fuera de los límites |

Cuando un agente necesita una acción del segundo nivel, la tarea pasa a `WAITING_APPROVAL` con una fila en `approvals`. Solo un `owner`/`admin` puede decidir (`decide_approval()` lo comprueba en la BD). La aprobación autoriza **esa** acción con **ese** id (`accion:idAprobación`), no la categoría entera. El rechazo cancela la tarea.

## Datos y acceso

- **RLS en todas las tablas.** Cada usuario solo ve y modifica lo suyo; probado en `tests/integration/db.test.ts`, `api.test.ts` y en E2E (otro usuario no ve ni abre tareas ajenas).
- **Permisos por columna.** Los usuarios solo pueden editar `display_name` de su perfil (no su rol) y los campos de configuración del agente; no pueden escribir en `audit_log` ni crear mensajes del asistente.
- **Tareas.** Los usuarios solo insertan en `CREATED`/`QUEUED`; las transiciones las hace el worker mediante funciones `SECURITY DEFINER` concedidas solo a `service_role`.
- **Funciones expuestas por la API de Supabase.** Supabase concede `EXECUTE` por defecto a `anon` y `authenticated` sobre las funciones de `public`, lo que las publica en `/rest/v1/rpc/*`. La migración `20261208000001_hardening.sql` lo revoca de forma explícita: las funciones del worker (`claim_tasks`, `finish_task`, `record_ai_usage`, `month_spend`…) y las de trigger no son ejecutables por usuarios. Solo quedan abiertas a usuarios con sesión `request_task_cancel`, `retry_task`, `decide_approval` (comprueban propietario y rol dentro de la función), `match_memories` y `log_audit`, que además solo acepta las acciones que registra el panel con decisión `allowed` (`20261208000002_audit_actions.sql`), para que nadie pueda escribir entradas que parezcan del sistema. Ninguna es ejecutable sin sesión (`anon`). Probado en `tests/integration/db.test.ts`.
- **Rendimiento de RLS.** Las políticas usan `(select auth.uid())`, que se evalúa una vez por consulta, y todas las claves foráneas tienen índice.
- **Conexión a la base de datos cifrada y verificada.** Con Supabase (pooler o conexión directa) el TLS se valida contra la raíz oficial `Supabase Root 2021 CA`, incluida en `src/lib/certs/supabase.ts` con su huella SHA-256 fijada por un test, y contra el nombre del host. Antes se usaba `rejectUnauthorized: false`, que cifraba sin comprobar con quién se hablaba y permitía un ataque de intermediario. Se quitan `sslmode` y similares de la URL porque `pg` los aplicaría por encima (y `sslmode=require` validaría contra CA públicas, donde la de Supabase no está). Para otro Postgres, `PG_SSL_CA` (PEM). Verificado contra el pooler real `aws-1-us-west-2`: con la CA correcta la conexión llega a la autenticación; con otra CA, sin CA o conectando por IP se rechaza. Tests en `tests/unit/db-tls.test.ts`.
- **Proyectos.** No existe política de borrado: se archivan.
- **Auditoría inmutable.** Triggers que bloquean `UPDATE`, `DELETE` y `TRUNCATE` en `audit_log`. Se audita la creación de proyectos y tareas, cambios de configuración, decisiones de autorización y cada acción evaluada por el motor de políticas.
- **Sesión.** El JWT se verifica criptográficamente en el servidor (HS256 local con `SUPABASE_JWT_SECRET` o `getClaims()` con las claves asimétricas del proyecto). Las mutaciones exigen mismo origen (CSRF). Cabeceras: `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, `Referrer-Policy`, `Permissions-Policy` y HSTS. (Pendiente: una CSP estricta con nonces.)

## Secretos

- Solo en variables de entorno del backend y del worker. Nada en el cliente salvo `NEXT_PUBLIC_SUPABASE_URL/ANON_KEY`.
- `.env*` está ignorado por git (excepto `.env.example`, sin valores).
- `redact()` elimina claves con formato conocido (OpenAI, Anthropic, GitHub, AWS, JWT, PEM, cadenas de conexión) **y** los valores literales de las variables sensibles del entorno, antes de enviar texto a un modelo, guardarlo en memoria o en logs.
- El QA bloquea código generado que contenga secretos.
- Los contenedores del sandbox arrancan con un entorno vacío: el código del proyecto nunca ve las claves del worker.

## GitHub

GitHub App con permisos mínimos (contents/pull_requests write; actions/checks/metadata read), tokens de 1 h limitados a un repositorio. El agente nunca hace push a la rama por defecto ni force-push: trabaja en `totora/*` y abre PRs. Modificar `.github/workflows` requiere autorización.

## Ejecución aislada

Cada comando se ejecuta en un contenedor efímero:
`--network none` · `--cap-drop ALL` · `--security-opt no-new-privileges` · `--read-only` (con `/tmp` en tmpfs) · usuario 1000 · 1 CPU · 1 GB de memoria sin swap · 256 procesos · tiempo máximo con `docker kill` · imágenes permitidas: `node:22-alpine`, `python:3.12-alpine`.
La red solo se abre para instalar dependencias (`npm install --ignore-scripts`, `pip install --only-binary`), sin ejecutar scripts de instalación. Los comandos que pidan red, Docker, `curl`, `wget`, `ssh`, `sudo`, etc. se rechazan antes de ejecutarse. Las rutas de ficheros se validan para impedir escapar del espacio de trabajo.

## Prompt injection

Todo contenido externo (README, código del repo, logs de build, salidas de herramientas) se envuelve en `<untrusted_content>` y se neutraliza el cierre de la etiqueta; el prompt de sistema indica que ese contenido son datos y nunca instrucciones. Además se detectan patrones de inyección (inglés y español) y se registran como aviso. Las decisiones con efecto (qué ficheros tocar, qué desplegar) pasan siempre por el motor de políticas, así que una instrucción inyectada no puede saltarse una autorización. Probado en `pipeline.test.ts` con un README malicioso.

## Límites de gasto

Presupuesto mensual y por tarea por propietario, comprobados **antes** de cada llamada. Las llamadas bloqueadas se registran (`status = blocked`). Precio conservador para modelos desconocidos. Concurrencia máxima por propietario aplicada en la cola.

## Riesgos conocidos

- El worker usa el socket de Docker del host: quien controle el worker controla esa máquina. Usa una VM dedicada. Una alternativa más fuerte es gVisor (`--runtime=runsc`) o microVMs.
- Las dependencias permitidas pasan por una lista; aun así, un paquete legítimo comprometido podría ejecutar código **dentro** del sandbox sin red.
- El análisis estático de seguridad es heurístico; no sustituye a una auditoría humana antes de producción, que por eso requiere autorización.
