# Despliegue y supervisión

Tres piezas: **Supabase** (datos y auth), **Vercel** (panel web y cron) y un **servidor con Docker** para el worker. Todas leen las mismas variables (ver `.env.example`); los secretos se configuran en cada plataforma, nunca en el repositorio.

## 1. Supabase

1. Crea un proyecto. En *Database → Extensions* no hace falta activar nada a mano: la migración crea `vector` y `pgcrypto`.
2. Aplica el esquema (sin el shim local):
   ```bash
   supabase link --project-ref <ref> && supabase db push
   # o bien
   DATABASE_URL="postgres://…" npx tsx scripts/migrate.ts
   ```
3. *Authentication → URL configuration*: añade `https://<tu-dominio>/auth/callback` como URL de redirección.
4. Registra tu cuenta en `/login`. **El primer usuario es `owner`**; los siguientes son `member` (solo lectura de sus propios datos, sin aprobar ni cambiar configuración). Para promover a alguien a `admin`, hazlo con SQL desde el editor de Supabase: la interfaz no permite cambiar roles (es una acción prohibida para los agentes).
5. Conexión: para el worker usa la cadena directa o el pooler (verificado con el pooler en modo transacción, puerto 6543, host `aws-1-us-west-2`). `PG_POOL_MAX` limita conexiones por proceso.

## 2. GitHub App

*Settings → Developer settings → GitHub Apps → New*:
- Permisos de repositorio: **Contents: Read & write**, **Pull requests: Read & write**, **Actions: Read**, **Checks: Read**, **Metadata: Read**. Nada más (ni Administration, ni Secrets, ni Workflows: write).
- Sin webhook (el worker consulta lo que necesita).
- Genera una clave privada y guárdala en `GITHUB_APP_PRIVATE_KEY` (una línea con `\n`), junto con `GITHUB_APP_ID` y `GITHUB_APP_SLUG`.
- Instálala solo en los repositorios que TOTORA AI deba tocar y vincula la instalación en el panel (*GitHub*).

Cada token de instalación dura 1 hora, se pide limitado al repositorio del proyecto y con esos permisos mínimos.

## 3. Vercel (panel web)

1. Importa el repositorio y fija **Root Directory = `totora-ai`**.
2. Variables: todas las de `.env.example` salvo las del worker (`WORKER_*`, `SANDBOX_*`, `DOCKER_GID`). `NEXT_PUBLIC_*` deben existir **en el build**.
3. `vercel.json` registra el cron `/api/cron/maintenance` una vez al día (`17 6 * * *`, UTC) con `Authorization: Bearer $CRON_SECRET`, porque el plan Hobby solo admite crons diarios y rechaza el despliegue con otra frecuencia. El worker ya hace ese mantenimiento cada 30 s; el cron es solo un respaldo. En un plan Pro puedes cambiarlo a `*/5 * * * *` para que avise antes si el worker deja de latir.
4. **Supabase Auth:** en *Authentication → URL Configuration* pon como *Site URL* el dominio de producción de Vercel y añade `https://<tu-dominio>/auth/callback` a *Redirect URLs*. Si no, los enlaces de confirmación de correo apuntan a `localhost`.
5. **Conexión a la base de datos:** usa el pooler de Supabase en modo transacción (puerto 6543) con el host que muestra *Connect → Transaction pooler* del proyecto. Para este proyecto es `aws-1-us-west-2.pooler.supabase.com` (comprobado desde la red de Vercel); el usuario tiene la forma `totora_app.<ref-del-proyecto>`.
6. Para que los agentes creen previews: crea un token en *Account → Tokens* con alcance al equipo (`VERCEL_TOKEN`, `VERCEL_TEAM_ID`) y vincula el ID del proyecto Vercel en cada proyecto de TOTORA.

## 4. Worker (24/7)

Un servidor o VM **dedicada** con Docker (el worker crea contenedores hermanos a través del socket del host, lo que equivale a acceso root en esa máquina: no la compartas con otros servicios).

**Instalación en un comando** (Ubuntu/Debian, como root). Instala Docker si falta, clona la rama, pide `DATABASE_URL` y la clave de IA sin mostrarlas (las guarda en `totora-ai/.env` con permisos 600), descarga las imágenes del sandbox, arranca el worker y espera a que Docker lo marque *healthy*:

```bash
curl -fsSLO https://raw.githubusercontent.com/mamanioscar136-dev/Claude-BugHunter/ccr-5234896e-28u7py/totora-ai/scripts/install-worker.sh
sudo bash install-worker.sh          # repetirlo actualiza el código y reinicia el worker
```

Variables opcionales: `TOTORA_DIR` (por defecto `/opt/totora`), `TOTORA_BRANCH`, `TOTORA_REPO`. Manualmente:

```bash
git clone … && cd totora-ai
cp .env.example .env     # completa los valores
sudo mkdir -p /var/lib/totora/work && sudo chown 1000:1000 /var/lib/totora/work
export DOCKER_GID=$(stat -c %g /var/run/docker.sock)
docker pull python:3.12-alpine && docker pull node:22-alpine   # imágenes del sandbox
docker compose up -d --build
docker compose logs -f worker
```

**Salud del contenedor.** El worker escribe la hora en `WORKER_HEALTH_FILE` tras cada latido que la base de datos acepta (cada 15 s); el `HEALTHCHECK` de Docker exige que tenga menos de 60 s. Si la base de datos deja de responder, el contenedor pasa a *unhealthy* y, tras 8 latidos fallidos seguidos (~2 min), el worker sale con código 1 para que `restart: unless-stopped` lo relance. Las tareas que tenía en curso no se pierden: sus leases expiran y la cola las recupera. Probado con Docker: sano a los ~15 s, *unhealthy* y salida a los ~110 s con Postgres detenido, sano de nuevo al volver.

La ruta `/var/lib/totora/work` debe ser idéntica dentro y fuera del contenedor porque los espacios de trabajo se montan en contenedores hermanos. `restart: unless-stopped` lo relanza tras caídas; `stop_grace_period: 60s` permite terminar las tareas en curso (el worker deja de reclamar al recibir SIGTERM). Puedes ejecutar varios workers: la cola es segura con concurrencia.

Sin Docker (`SANDBOX_RUNTIME=disabled`) el worker sigue planificando y diseñando, pero las tareas de implementación **fallan** de forma explícita: nunca se simulan pruebas.

## 5. Supervisión

- `GET /api/health` → `200` si la BD responde y algún worker latió hace < 60 s; `503` en caso contrario. Útil para un monitor externo (UptimeRobot, Better Stack…).
- `ALERT_WEBHOOK_URL`: el cron envía un aviso si hay tareas en cola y el worker lleva más de 2 minutos sin latir.
- Panel: *Inicio* (estado de workers y agentes), *Errores*, *Consumo de IA* y *Seguridad* (auditoría).

## 6. Actualizaciones

1. Nuevas migraciones en `supabase/migrations/` (con fecha creciente) → `supabase db push`.
2. Despliega la web (push a la rama de producción de Vercel).
3. `docker compose up -d --build` en el servidor del worker.

El CI (`.github/workflows/totora-ai.yml`) ejecuta tipos, lint, pruebas con Postgres+pgvector y Docker reales, build y E2E en cada PR que toque `totora-ai/`.
