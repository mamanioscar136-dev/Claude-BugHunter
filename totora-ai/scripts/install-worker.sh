#!/usr/bin/env bash
# Instala (o actualiza) el worker 24/7 de TOTORA AI en un servidor Ubuntu/Debian con un solo comando:
#
#   sudo bash install-worker.sh
#
# Qué hace, en orden:
#   1. Instala Docker y el plugin compose si faltan (repositorio oficial de Docker).
#   2. Clona o actualiza el repositorio en $TOTORA_DIR (por defecto /opt/totora).
#   3. Crea totora-ai/.env (permisos 600) pidiendo DATABASE_URL y una clave de IA si no existe.
#   4. Prepara /var/lib/totora/work y descarga las imágenes del sandbox.
#   5. Construye y arranca el worker con docker compose y espera a que Docker lo marque "healthy"
#      (healthy = el worker registró un latido real en la base de datos en el último minuto).
#
# Variables opcionales: TOTORA_REPO, TOTORA_BRANCH, TOTORA_DIR.
set -euo pipefail

REPO="${TOTORA_REPO:-https://github.com/mamanioscar136-dev/Claude-BugHunter.git}"
BRANCH="${TOTORA_BRANCH:-ccr-5234896e-28u7py}"
DIR="${TOTORA_DIR:-/opt/totora}"
APP="$DIR/totora-ai"
WORKDIR=/var/lib/totora/work

say() { printf '\n==> %s\n' "$*"; }
die() { printf '\nERROR: %s\n' "$*" >&2; exit 1; }

[ "$(id -u)" -eq 0 ] || die "Ejecuta como root: sudo bash $0"

# 1. Docker ---------------------------------------------------------------------------------------
if ! command -v docker >/dev/null 2>&1 || ! docker compose version >/dev/null 2>&1; then
  say "Instalando Docker"
  command -v apt-get >/dev/null 2>&1 || die "Este instalador soporta Ubuntu/Debian (apt). Instala Docker a mano y reintenta."
  apt-get update -qq
  apt-get install -y -qq ca-certificates curl git
  . /etc/os-release
  install -m 0755 -d /etc/apt/keyrings
  curl -fsSL "https://download.docker.com/linux/${ID}/gpg" -o /etc/apt/keyrings/docker.asc
  chmod a+r /etc/apt/keyrings/docker.asc
  echo "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.asc] https://download.docker.com/linux/${ID} ${VERSION_CODENAME} stable" \
    > /etc/apt/sources.list.d/docker.list
  apt-get update -qq
  apt-get install -y -qq docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin
  systemctl enable --now docker
fi
command -v git >/dev/null 2>&1 || { apt-get update -qq && apt-get install -y -qq git; }
docker info >/dev/null 2>&1 || die "Docker está instalado pero el demonio no responde (systemctl status docker)."

# 2. Código ---------------------------------------------------------------------------------------
if [ -d "$DIR/.git" ]; then
  say "Actualizando $DIR (rama $BRANCH)"
  git -C "$DIR" fetch --depth 1 origin "$BRANCH"
  git -C "$DIR" checkout -q -B "$BRANCH" FETCH_HEAD
else
  say "Clonando $REPO (rama $BRANCH) en $DIR"
  git clone -q --depth 1 --branch "$BRANCH" "$REPO" "$DIR"
fi
[ -f "$APP/docker-compose.yml" ] || die "No encuentro $APP/docker-compose.yml"

# 3. Configuración --------------------------------------------------------------------------------
ENV_FILE="$APP/.env"
if [ ! -f "$ENV_FILE" ]; then
  say "Creando $ENV_FILE"
  [ -t 0 ] || die "Falta $ENV_FILE. Créalo a partir de .env.example o ejecuta el instalador en una terminal."
  read -rsp "DATABASE_URL (pooler de Supabase, rol totora_app): " DB_URL; echo
  [ -n "$DB_URL" ] || die "DATABASE_URL es obligatoria."
  read -rsp "OPENAI_API_KEY (Enter para omitir): " OPENAI_KEY; echo
  read -rsp "ANTHROPIC_API_KEY (Enter para omitir): " ANTHROPIC_KEY; echo
  umask 077
  {
    echo "DATABASE_URL=$DB_URL"
    [ -n "$OPENAI_KEY" ] && echo "OPENAI_API_KEY=$OPENAI_KEY"
    [ -n "$ANTHROPIC_KEY" ] && echo "ANTHROPIC_API_KEY=$ANTHROPIC_KEY"
    echo "SANDBOX_RUNTIME=docker"
    echo "WORKER_CONCURRENCY=2"
  } > "$ENV_FILE"
  unset DB_URL OPENAI_KEY ANTHROPIC_KEY
fi
chmod 600 "$ENV_FILE"
grep -q '^DATABASE_URL=.\+' "$ENV_FILE" || die "$ENV_FILE no define DATABASE_URL."
grep -qE '^(OPENAI_API_KEY|ANTHROPIC_API_KEY|OPENAI_COMPATIBLE_API_KEY)=.+' "$ENV_FILE" \
  || echo "AVISO: no hay clave de IA en $ENV_FILE; las tareas de agentes fallarán hasta que añadas una."

# El contenedor necesita el GID del socket de Docker del host para lanzar sandboxes.
DOCKER_GID="$(stat -c %g /var/run/docker.sock)"
if grep -q '^DOCKER_GID=' "$ENV_FILE"; then
  sed -i "s/^DOCKER_GID=.*/DOCKER_GID=$DOCKER_GID/" "$ENV_FILE"
else
  echo "DOCKER_GID=$DOCKER_GID" >> "$ENV_FILE"
fi

# 4. Sandbox --------------------------------------------------------------------------------------
say "Preparando $WORKDIR e imágenes del sandbox"
mkdir -p "$WORKDIR"
chown 1000:1000 "$WORKDIR"   # usuario "node" del contenedor del worker
docker pull -q node:22-alpine >/dev/null
docker pull -q python:3.12-alpine >/dev/null

# 5. Arranque -------------------------------------------------------------------------------------
say "Construyendo y arrancando el worker"
cd "$APP"
DOCKER_GID="$DOCKER_GID" docker compose up -d --build worker

say "Esperando a que el worker registre su latido en la base de datos (máx. 3 min)"
CID="$(docker compose ps -q worker)"
for _ in $(seq 1 36); do
  STATUS="$(docker inspect -f '{{.State.Health.Status}}' "$CID" 2>/dev/null || echo unknown)"
  case "$STATUS" in
    healthy)
      say "Worker en marcha y sano."
      echo "Logs:      cd $APP && docker compose logs -f worker"
      echo "Actualizar: sudo bash $APP/scripts/install-worker.sh"
      exit 0 ;;
    unhealthy) break ;;
  esac
  sleep 5
done
docker compose logs --tail 40 worker || true
die "El worker no llegó a estar sano (estado: ${STATUS:-desconocido}). Revisa DATABASE_URL y los logs de arriba."
