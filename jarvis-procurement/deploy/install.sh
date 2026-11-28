#!/usr/bin/env bash
# Instalación de JARVIS PROCUREMENT AI en un VPS Ubuntu 22.04/24.04 (ejecutar como usuario con sudo)
set -euo pipefail
cd "$(dirname "$0")/.."

if ! command -v docker >/dev/null; then
  echo ">> Instalando Docker…"
  curl -fsSL https://get.docker.com | sudo sh
  sudo usermod -aG docker "$USER"
  echo ">> Cierre sesión y vuelva a entrar para usar docker sin sudo; luego ejecute de nuevo este script."; exit 0
fi

if [[ ! -f .env ]]; then
  cp .env.example .env
  rnd() { openssl rand -base64 24 | tr -d '/+=' | cut -c1-28; }
  sed -i "s|^DB_PASSWORD=.*|DB_PASSWORD=$(rnd)|; s|^DB_ROOT_PASSWORD=.*|DB_ROOT_PASSWORD=$(rnd)|; s|^VNC_PASSWORD=.*|VNC_PASSWORD=$(rnd | cut -c1-8)|" .env
  chmod 600 .env
  echo ">> Se creó .env con claves aleatorias. EDÍTELO (OPENAI_API_KEY, datos del comprador, notificaciones) y vuelva a ejecutar."
  exit 0
fi

echo ">> Firewall: solo SSH (y 80/443 si usa el perfil https)"
if command -v ufw >/dev/null; then
  sudo ufw allow OpenSSH >/dev/null; sudo ufw --force enable >/dev/null || true
fi

echo ">> Construyendo e iniciando contenedores…"
docker compose up -d --build
echo ">> Esperando a MySQL…"
until docker compose exec -T mysql mysqladmin ping -h 127.0.0.1 --silent 2>/dev/null; do sleep 3; done

echo ">> Pruebas unitarias del agente:"
docker compose run --rm --no-deps --entrypoint python agent -m pytest -q tests || true

echo ">> Cree el administrador del panel:"
read -rp "Correo del administrador: " EMAIL
docker compose exec -it panel php /var/www/bin/create_admin.php "$EMAIL" "Administrador"

cat <<MSG

Listo. Próximos pasos (ver docs/INSTALACION_VPS.md):
  1. Panel:   ssh -L 8080:127.0.0.1:8080 $USER@<IP-VPS>   →  http://localhost:8080
  2. Sesión Alibaba (usted mismo):
        ssh -L 6080:127.0.0.1:6080 $USER@<IP-VPS>  →  http://localhost:6080/vnc.html
        docker compose exec agent python -m jarvis_procurement login
  3. Diagnóstico: docker compose exec agent python -m jarvis_procurement check
MSG
