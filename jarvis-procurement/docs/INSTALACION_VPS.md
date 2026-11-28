# Instalación en VPS

## 1. Requisitos

* VPS Ubuntu 22.04 / 24.04, **mínimo 2 vCPU, 4 GB RAM, 30 GB disco** (Chromium consume ~1 GB).
* Dominio opcional (para HTTPS público del panel). Sin dominio se usa túnel SSH (más seguro).
* Clave de OpenAI (opcional pero recomendada: traducción y extracción de cotizaciones).
* Cuenta de comprador en Alibaba.com **suya**, con su propia verificación.

## 2. Instalación rápida

```bash
ssh usuario@IP-VPS
git clone <su-repositorio> && cd <repo>/jarvis-procurement
./deploy/install.sh          # 1ª vez: instala Docker → cierre sesión y vuelva a entrar
./deploy/install.sh          # 2ª vez: crea .env con claves aleatorias → edítelo
nano .env                    # OPENAI_API_KEY, BUYER_*, SMTP/TELEGRAM, etc.
./deploy/install.sh          # 3ª vez: construye, levanta, prueba y crea el admin
```

## 3. Instalación manual (equivalente)

```bash
cp .env.example .env && chmod 600 .env && nano .env
docker compose up -d --build
docker compose exec panel php /var/www/bin/create_admin.php admin@suempresa.com "Nombre"
docker compose exec agent python -m jarvis_procurement check
```

## 4. Acceso al panel

**Opción A — túnel SSH (recomendado):**
```bash
ssh -L 8080:127.0.0.1:8080 usuario@IP-VPS
# abrir http://localhost:8080
```

**Opción B — HTTPS público con Caddy (Let's Encrypt):** apunte el DNS de `PANEL_DOMAIN` al VPS y en `.env`
ponga `PANEL_DOMAIN=panel.suempresa.com`, `PANEL_HTTPS=1`, `PANEL_BASE_URL=https://panel.suempresa.com`.
```bash
sudo ufw allow 80,443/tcp
docker compose --profile https up -d
```

## 5. Sesión de Alibaba (la hace usted, una sola vez)

1. Revise los Términos de Uso de Alibaba.com (ver MANUAL §3). Si acepta el riesgo, en `.env`:
   `ALIBABA_BROWSER_TOS_ACKNOWLEDGED=true` y `docker compose up -d agent`.
2. Túnel al navegador del VPS: `ssh -L 6080:127.0.0.1:6080 usuario@IP-VPS` → `http://localhost:6080/vnc.html` (clave `VNC_PASSWORD`).
3. En otra terminal del VPS: `docker compose exec agent python -m jarvis_procurement login`
4. En la ventana noVNC inicie sesión **usted** (usuario, contraseña, MFA, CAPTCHA). El agente no ve su contraseña;
   solo se conservan las cookies en el volumen `browser-profile` (permisos 700).
5. Valide los selectores (solo lectura): `docker compose exec agent python -m jarvis_procurement selftest-selectors "led strip"`.
   Si no devuelve proveedores, ajuste `agent/jarvis_procurement/connectors/alibaba_selectors.json` (MANUAL §7).

Cuando la sesión expire o aparezca un CAPTCHA, el agente abre una **intervención**: repita los pasos 2 y 4 y marque "Resuelto".

## 6. Integración (ARUTNEV-GM PRO / OpenJarvis)

```bash
docker compose exec panel php /var/www/bin/create_token.php "ARUTNEV-GM PRO" read_write
curl -H "Authorization: Bearer jp_..." https://panel.suempresa.com/api/projects
```
Webhook de eventos: `NOTIFY_WEBHOOK_URL=https://arutnev.suempresa.com/hooks/jarvis-procurement`.

## 7. Operación

| Acción | Comando |
|---|---|
| Estado | `docker compose ps` · `docker compose exec agent python -m jarvis_procurement check` |
| Logs del agente | `docker compose logs -f agent` |
| Reiniciar | `docker compose restart agent` |
| Actualizar | `git pull && docker compose up -d --build` |
| Respaldo | `./deploy/backup.sh` (cron diario: `15 3 * * * /ruta/deploy/backup.sh`) |
| Restaurar BD | `gunzip -c backups/db_X.sql.gz \| docker compose exec -T mysql mysql -uroot -p"$DB_ROOT_PASSWORD" jarvis_procurement` |
| Pausar el agente | `docker compose stop agent` (las tareas quedan en cola) |

Los contenedores tienen `restart: unless-stopped`: vuelven solos tras un reinicio del VPS. El panel muestra el
"latido" del agente; si no hay señal en 5 minutos, aparece "Sin señal".

## 8. Seguridad del VPS (checklist)

- [ ] Acceso SSH solo con llave; `PasswordAuthentication no`.
- [ ] `ufw` activo: solo 22 (y 80/443 si usa Caddy).
- [ ] `.env` con permisos 600; no se versiona (está en `.gitignore`).
- [ ] Contraseña de admin ≥ 12 caracteres; un usuario por persona.
- [ ] Respaldos diarios fuera del VPS.
- [ ] `SEND_MODE=approval` hasta tener confianza en el comportamiento del agente.

## 9. Pruebas

```bash
# Unitarias (barreras, negociación, costos, puntaje)
docker compose run --rm --no-deps --entrypoint python agent -m pytest -q tests
# Integración de extremo a extremo contra un MySQL de prueba (NO use la base de producción: la prueba borra tablas)
docker run -d --name jp-test-mysql -e MYSQL_DATABASE=jarvis_procurement -e MYSQL_USER=jarvis -e MYSQL_PASSWORD=testpw \
  -e MYSQL_ROOT_PASSWORD=rootpw -p 127.0.0.1:3307:3306 -v $PWD/db:/docker-entrypoint-initdb.d:ro mysql:8.4
cd agent && pip install -r requirements.txt && JP_IT_DB=1 python -m pytest -q tests
```
