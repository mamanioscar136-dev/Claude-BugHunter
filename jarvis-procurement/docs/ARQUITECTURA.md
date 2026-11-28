# Arquitectura — JARVIS PROCUREMENT AI

## 1. Vista general

```
                       ┌───────────────────────── VPS (Docker) ─────────────────────────┐
                       │                                                                │
 Administrador ──SSH──▶│  panel (PHP 8.3 + Apache)  ◀──── PDO ────▶  mysql 8.4           │
  (navegador)   túnel  │   · aprobación / comparador / costos        · memoria comercial │
                       │   · API REST (/api/*)                        · cola de tareas    │
 ARUTNEV-GM PRO ─HTTPS▶│                                              · auditoría inmut.  │
 OpenJarvis     Bearer │                                                   ▲              │
                       │  agent (Python 3 + Playwright)  ──── PyMySQL ─────┘              │
                       │   · worker 24/7 (cola tasks)                                     │
                       │   · navegador Chromium persistente (Xvfb + noVNC 127.0.0.1)      │
                       │   · barreras de seguridad · motor de negociación · calculadora  │
                       └──────────────┬──────────────────────┬───────────────────────────┘
                                      │                      │
                              Alibaba.com (web)        OpenAI API (redacción,
                              / correo IMAP-SMTP        traducción, extracción)
                                      │
                      Notificaciones: email · Telegram · webhook JSON (ARUTNEV/OpenJarvis)
```

## 2. Componentes

| Componente | Tecnología | Responsabilidad |
|---|---|---|
| `db/schema.sql` | MySQL 8.4 | 19 tablas: proyectos, proveedores, conversaciones, mensajes originales, cotizaciones, rondas, costos con procedencia, aprobaciones, compras reales, tareas, intervenciones, notificaciones, auditoría (triggers impiden UPDATE/DELETE). |
| `agent/jarvis_procurement/worker.py` | Python | Bucle 24/7. Toma tareas con `SELECT … FOR UPDATE SKIP LOCKED`, reintenta con espera, recupera bloqueos colgados, programa la lectura de bandeja. |
| `guardrails.py` | Python | Barreras deterministas sobre **todo** mensaje saliente (compromisos, pagos, contratos, bancos, cambios de calidad, precio > máximo, nombres de otros proveedores, ofertas competidoras inventadas, pie de "no compromiso") y escaneo de riesgos entrantes (cambio de cuenta bancaria, pedido de anticipo, PI, contrato, pagos fuera de plataforma). Bloqueo de URLs de pago/checkout en el navegador. |
| `negotiation.py` | Python | Decisión determinista y auditable (contraoferta escalonada 12 % → 8 % → 5 %, nunca sobre el máximo ni bajo el objetivo; paradas por oferta competitiva, rondas máximas, sin movimiento, o pedido de compromiso). El LLM solo mejora la redacción, y su salida vuelve a pasar por las barreras; si falla, se usa la plantilla. |
| `import_cost.py` | Python | Costo puesto en Santa Cruz: FOB/EXW/CIF → flete → seguro → gastos Arica → CIF frontera → GA → ICE → IVA (13 % nominal, 14,94 % efectivo) → despachante → almacenaje → transporte a SCZ → comisión bancaria. Cada línea con estado *confirmado/estimado*, fuente, fecha y fórmula. |
| `scoring.py` | Python | Puntaje 0–100 con datos observados (fabricante, verificaciones visibles, años, tasa de respuesta, valoración, ajuste de precio/MOQ, calidad de compras reales). Comparador de cotizaciones equivalentes por cantidad. |
| `llm.py` | OpenAI | Redacción en inglés, traducción chino↔español↔inglés, extracción JSON de cotizaciones **con evidencia literal** (si el fragmento citado no existe en el mensaje, la cotización se descarta). Sin clave: degradación segura. |
| `connectors/` | Playwright / IMAP-SMTP | `alibaba_browser` (perfil persistente, detección de login/CAPTCHA/MFA → intervención, ritmo conservador), `alibaba_openapi` (preparado para API oficial), `email`. **Ningún conector tiene métodos de compra o pago.** |
| `panel/` | PHP 8.3 + PDO | Login con bcrypt, sesiones estrictas, CSRF, CSP, freno de fuerza bruta. Páginas: panel, nueva investigación, investigación (comparador + aprobación), conversación (originales, traducciones, fotos, adjuntos, carga manual), proveedores (memoria), intervenciones, parámetros de costo, auditoría, exportación CSV/HTML-PDF. |
| `panel/public/api` | PHP REST | Tokens Bearer (hash SHA-256), alcance `read` / `read_write`. **No expone aprobar/rechazar/enviar**: esas decisiones son exclusivamente humanas. |

## 3. Flujo de una investigación

```
admin crea investigación ─▶ task search ─▶ conector busca ≤30 proveedores ─▶ memoria (upsert) + puntaje
   └─▶ top N (max_contacts) ─▶ task contact ─▶ borrador RFQ ─▶ barreras ─┬─ bloqueado → intervención
                                                                        ├─ SEND_MODE=approval → panel (humano aprueba)
                                                                        └─ SEND_MODE=auto → task send_message
task send_message ─▶ revalida barreras ─▶ límite diario ─▶ conector envía ─▶ auditoría
task poll_inbox (cada 30 min) ─▶ mensajes nuevos ─▶ traducción ─▶ riesgos ─▶ adjuntos ─▶ task extract_quotes
task extract_quotes ─▶ cotizaciones con evidencia ─┬─ pide pago/PI/contrato/cambio de calidad → STOP + intervención
                                                   └─▶ task calc_costs + task negotiate
task negotiate ─▶ decide() ─┬─ counter / ask_info → nuevo borrador (vuelve a barreras/aprobación)
                            └─ stop → offer_final / stopped ─▶ si no quedan activos → finalize_project
finalize_project ─▶ estado "Listo para revisión" ─▶ notificación con las 3 mejores opciones
admin: Aprobar / Rechazar / Renegociar  (aprobar NO compra: la compra la hace el admin manualmente)
```

## 4. Seguridad (defensa en profundidad)

1. **Sin capacidad**: no existe código para pagar, confirmar órdenes, aceptar PI ni tocar cuentas bancarias.
2. **Red del navegador**: `page.route` aborta navegaciones a checkout/pago/órdenes/contratos/Alipay.
3. **Barreras de texto** antes de crear el mensaje y otra vez justo antes de enviarlo (por si el admin lo editó).
4. **Aprobación humana** de cada mensaje saliente por defecto (`SEND_MODE=approval`).
5. **Pie obligatorio** de "no constituye orden de compra" en todo mensaje.
6. **Riesgos entrantes** (cambio bancario = posible fraude) abren intervención y el agente no responde a eso.
7. **Controles de acceso de la plataforma**: CAPTCHA/MFA/login nunca se evaden; la tarea queda `waiting_human`.
8. **Auditoría inmutable** (triggers MySQL) de cada decisión del agente y del admin.
9. **Exposición mínima**: todos los puertos en `127.0.0.1`; acceso por túnel SSH o Caddy HTTPS.
10. **Límites operativos**: máx. mensajes/día, segundos mínimos entre acciones, máx. 30 proveedores, máx. 6 rondas.

## 5. Integración con ARUTNEV-GM PRO y OpenJarvis Private Cloud

No se dispone de la especificación interna de esos sistemas, por lo que la integración se hace por interfaces estándar:

* **API REST** (`/api/...`) con token Bearer para leer proyectos, proveedores, cotizaciones, costos e intervenciones, y crear/lanzar investigaciones.
* **Webhook saliente** (`NOTIFY_WEBHOOK_URL`): cada notificación se envía como JSON `{event, level, subject, body, link}`.
* **Base compartida** (opcional): el esquema usa nombres propios (`research_projects`, `suppliers`…); puede vivir en la misma instancia MySQL de ARUTNEV-GM PRO en una base separada y consultarse con un usuario de solo lectura.
* **Panel embebible**: `panel/src/bootstrap.php` puede incluirse desde ARUTNEV-GM PRO reutilizando su sesión si se adapta `current_admin()`.
