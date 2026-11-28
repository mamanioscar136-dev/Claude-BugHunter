# JARVIS PROCUREMENT AI

Agente autónomo de **investigación de proveedores y negociación** (Alibaba.com) para ARUTNEV-GM PRO / OpenJarvis Private
Cloud. Trabaja 24/7 en un VPS, prepara oportunidades de compra y las deja **para aprobación humana**.
**Nunca compra, paga, confirma órdenes ni acepta contratos.**

| Entregable | Ubicación |
|---|---|
| 1. Arquitectura | [`docs/ARQUITECTURA.md`](docs/ARQUITECTURA.md) |
| 2. Código | `agent/` (Python + Playwright), `panel/` (PHP 8.3) |
| 3. Base de datos | [`db/schema.sql`](db/schema.sql), [`db/seed.sql`](db/seed.sql) |
| 4. Agente de navegación | `agent/jarvis_procurement/connectors/alibaba_browser.py` (+ `email_connector.py`, `alibaba_openapi.py`) |
| 5. Motor de negociación | `agent/jarvis_procurement/negotiation.py` + `guardrails.py` |
| 6. Panel de proveedores | `panel/public/suppliers.php`, `supplier.php` |
| 7. Comparador de cotizaciones | `panel/public/project.php` (+ `scoring.py`) |
| 8. Calculadora de importación | `agent/jarvis_procurement/import_cost.py`, `panel/public/costs.php`, `cost_detail.php` |
| 9. Panel de aprobación | `panel/public/project.php`, `approvals.php`, `conversation.php`, `interventions.php` |
| 10. Instalación en VPS | [`docs/INSTALACION_VPS.md`](docs/INSTALACION_VPS.md), `docker-compose.yml`, `deploy/install.sh` |
| 11. Manual en español | [`docs/MANUAL.md`](docs/MANUAL.md) |
| API REST | `panel/public/api/index.php` |

```bash
cp .env.example .env && nano .env
docker compose up -d --build
docker compose exec panel php /var/www/bin/create_admin.php admin@suempresa.com "Nombre"
```

## Limitaciones conocidas (leer antes de operar)

* **Alibaba no ofrece una API pública** para que un comprador busque, mensajee o negocie; el conector de navegador
  automatiza **su propia sesión**, lo que los términos de Alibaba.com restringen. Está desactivado por defecto
  (`ALIBABA_BROWSER_TOS_ACKNOWLEDGED=false`) y, activado, envía solo mensajes aprobados por usted. Alternativas: correo y
  carga manual (MANUAL §3).
* Los **selectores CSS** de Alibaba no se validaron contra el sitio en vivo; hay que ajustarlos (MANUAL §7).
* La **publicación de RFQ** no está automatizada; el panel genera el texto para publicarlo a mano.
* Los **parámetros de costo** precargados (fletes, aranceles, honorarios, tipo de cambio) son estimaciones de partida,
  marcadas como tales; reemplácelos con datos confirmados.
* Sin `OPENAI_API_KEY` no hay traducción ni extracción automática de cotizaciones (se cargan a mano); el resto funciona.
