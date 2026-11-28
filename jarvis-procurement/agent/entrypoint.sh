#!/usr/bin/env bash
# Pantalla virtual para el navegador persistente (headful) + VNC SOLO en localhost del contenedor,
# publicado por noVNC (6080) que docker-compose expone únicamente en 127.0.0.1 del VPS.
# Acceso del administrador: ssh -L 6080:127.0.0.1:6080 usuario@vps  →  http://localhost:6080/vnc.html
set -euo pipefail
umask 0002   # archivos compartidos con el panel (grupo jarvis)
chmod 700 /data/browser-profile || true
Xvfb :99 -screen 0 1366x900x24 -nolisten tcp &
sleep 1
if [[ -z "${VNC_PASSWORD:-}" ]]; then
  echo "ERROR: defina VNC_PASSWORD en .env" >&2; exit 1
fi
x11vnc -storepasswd "$VNC_PASSWORD" /tmp/vncpass >/dev/null
x11vnc -display :99 -rfbauth /tmp/vncpass -localhost -forever -shared -quiet -bg
websockify --web /usr/share/novnc 6080 127.0.0.1:5900 >/dev/null 2>&1 &
exec python -m jarvis_procurement "$@"
