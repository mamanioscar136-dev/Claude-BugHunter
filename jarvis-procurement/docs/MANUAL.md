# Manual de usuario — JARVIS PROCUREMENT AI

## 1. Qué hace y qué NO hace

**Hace (dentro de los límites que usted fija):**
investigar hasta 30 proveedores por búsqueda, distinguir fabricantes de distribuidores, puntuar reputación con los datos
visibles en la plataforma, pedir cotizaciones por volumen y por Incoterm (FOB/EXW/CIF), pedir fotos, fichas técnicas,
certificaciones, muestras, personalización y embalaje, negociar descuentos en varias rondas, traducir chino↔español,
registrar todo, calcular el costo puesto en Santa Cruz y prepararle una comparación para que **usted decida**.

**No hace nunca:** comprar, pagar anticipos, confirmar órdenes, aceptar proformas (PI) o contratos, cambiar cuentas
bancarias, comprometer dinero, prometer pedidos, aceptar cambios de calidad, revelar datos de un proveedor a otro,
inventar ofertas de la competencia, contraofertar por encima de su precio máximo, ni evadir CAPTCHA/MFA/controles.

Cuando "Aprueba" una cotización en el panel, solo queda **registrada su decisión**. La orden y el pago los realiza usted,
personalmente, en la plataforma (idealmente con Trade Assurance).

## 2. Flujo de trabajo diario

1. **Nueva investigación** → complete producto (búsqueda en inglés), especificaciones, volúmenes (ej. `500, 1000, 3000`),
   precio objetivo, **precio máximo** (límite duro), Incoterms, código NANDINA, peso/volumen unitario (mejora el flete),
   cuántos proveedores investigar (≤30) y contactar, rondas máximas, muestras y personalización. *Guardar y lanzar*.
2. El agente busca y puntúa. Recibirá una notificación "Búsqueda completada".
3. **Mensajes** → revise cada borrador (RFQ inicial, contraofertas). Puede editarlo. *Aprobar y enviar* o *Rechazar*.
   El agente revalida el texto antes de enviarlo: si su edición incluye un compromiso ("we confirm the order"…) se bloquea.
4. Cada 30 min el agente lee el Message Center: guarda el **texto original**, la traducción, las fotos/adjuntos y extrae
   cotizaciones (con cita literal). Si no hay OpenAI, usted carga la cotización desde la conversación.
5. El motor decide la siguiente ronda y prepara nuevos borradores, hasta que: la oferta llega al objetivo, se alcanzan las
   rondas máximas, el precio no se mueve, o el proveedor pide un compromiso (pago, PI, contrato, cambio de calidad).
6. **Listo para revisión** → en la investigación use el **comparador** por cantidad: precio unitario, MOQ, plazo, muestras,
   certificaciones, fotos, costo puesto en SCZ, % de datos confirmados y diferencia contra el mejor.
7. Decida por proveedor: **Aprobar** (solo registro), **Rechazar** o **Renegociar** (habilita una ronda adicional).
8. Descargue el CSV o el informe imprimible (Imprimir → Guardar como PDF).
9. Tras comprar usted, registre el **resultado** en la ficha del proveedor (precio final, costo real, calidad 1-5, puntualidad):
   alimenta la memoria y el puntaje de futuras investigaciones.

## 3. Plataforma Alibaba: lo que está y no está disponible

| Función | Estado | Mecanismo |
|---|---|---|
| API oficial para compradores | **No disponible públicamente** para negociar/mensajear. Alibaba Open Platform otorga APIs sobre todo a vendedores/ISV aprobados. | Conector `alibaba_openapi` preparado; si obtiene App Key y permisos, se completa ahí. |
| Búsqueda de fabricantes / productos | Disponible vía navegador | `alibaba_browser` (Playwright, su sesión). |
| Enviar consultas a proveedores | Disponible vía navegador | Con aprobación humana de cada mensaje (recomendado). |
| Leer Message Center | Disponible vía navegador | Cada `INBOX_POLL_MINUTES`. |
| Publicar RFQ | **No automatizado** (formulario cambiante y con verificaciones) | El panel genera el texto RFQ para que usted lo publique en rfq.alibaba.com; las respuestas sí se procesan. |
| CAPTCHA / MFA / login | **Nunca se automatiza** | Intervención humana por noVNC. |
| Compras / pagos / Trade Assurance orders | **Prohibido por diseño** | Usted lo hace manualmente. |

**Términos de uso:** los términos de Alibaba.com restringen el acceso automatizado al sitio. Automatizar su cuenta conlleva
riesgo de limitación o suspensión. Por eso el conector de navegador está **desactivado** hasta que usted ponga
`ALIBABA_BROWSER_TOS_ACKNOWLEDGED=true`, funciona con ritmo conservador (`MIN_SECONDS_BETWEEN_ACTIONS`,
`MAX_MESSAGES_PER_DAY`), no oculta que es un navegador automatizado y por defecto no envía nada sin su aprobación.
**Alternativas autorizadas:** (a) canal `email` con proveedores que le den su correo, (b) registrar mensajes y cotizaciones
manualmente en el panel (el agente igual traduce, compara, negocia el borrador y calcula costos), (c) API oficial si la obtiene.

## 4. Costo de importación puesto en Santa Cruz

Menú **Parámetros de costo**. Cada parámetro tiene valor, unidad, tipo (*Confirmado* / *Estimado*), **fuente y fecha**.
Los valores precargados son **estimaciones de partida** — reemplácelos con:

* Cotización de su forwarder (flete LCL/FCL China→Arica, gastos en origen para EXW).
* Tarifa de puerto/ASP-B en Arica y transporte Arica→frontera→Santa Cruz.
* Gravamen Arancelario de su partida NANDINA (Aduana Nacional de Bolivia). Puede definirlo por partida con ámbito `hs:8539.52`.
* IVA de importación (13 % nominal, ≈14,94 % efectivo) e ICE si corresponde — confirme con su despachante.
* Honorarios del despachante, almacenaje y comisiones bancarias, tipo de cambio real de su operación.

Base de cálculo: **CIF frontera** = mercadería + gastos origen (EXW) + flete + seguro + gastos Arica + transporte a frontera.
GA sobre CIF frontera; IVA sobre CIF + GA + ICE. El detalle de cada cotización muestra cada línea con su fuente, fecha
y fórmula, y el porcentaje del total que proviene de datos confirmados. La cotización del proveedor cuenta como
"confirmada" solo cuando usted la marca **Verificar**.

## 5. Intervenciones humanas

| Motivo | Qué hacer |
|---|---|
| CAPTCHA / Inicio de sesión / MFA | Túnel noVNC, resuelva usted, *Resuelto (reanudar)*. |
| Página inesperada / selectores | Alibaba cambió su HTML: ajuste `alibaba_selectors.json` (§7). |
| Requiere su autorización | El proveedor pidió pago, PI, contrato o cambió la calidad. Decida usted fuera del agente. |
| Bloqueado por política | Un borrador violó una barrera. Corrija o rechace el mensaje. |
| **RIESGO DE FRAUDE** | Pedido de cambio de cuenta bancaria o pago fuera de plataforma. **Verifique por teléfono/video con el proveedor por un canal conocido antes de cualquier pago.** |
| Función no disponible | Configuración o restricción de la plataforma; el detalle indica la alternativa. |

## 6. Memoria comercial

Menú **Proveedores**: historial por proveedor (investigaciones, precios negociados por ronda, decisiones, compras reales,
calidad, notas), proveedores **descartados** (no vuelven a contactarse en investigaciones futuras), y alta manual
(p. ej. quien respondió a un RFQ publicado a mano).

## 7. Mantenimiento de selectores de Alibaba

Alibaba cambia su HTML con frecuencia y los selectores incluidos **no pudieron validarse contra el sitio en vivo** durante
el desarrollo. Antes de operar:

1. Abra la búsqueda en su navegador, clic derecho → *Inspeccionar* sobre una tarjeta de producto.
2. Ajuste en `connectors/alibaba_selectors.json` los selectores `card`, `product_link`, `company_link`, `price`, `moq`…
3. `docker compose up -d --build agent` y `python -m jarvis_procurement selftest-selectors "su producto"`.
4. Fije `_validated_on` con la fecha. Si un selector deja de funcionar, el agente **no adivina**: abre una intervención.

## 8. Glosario

**MOQ**: cantidad mínima de pedido. **FOB**: precio con mercadería cargada en el buque en puerto de origen. **EXW**: en
fábrica. **CIF**: incluye flete y seguro hasta puerto de destino. **PI**: factura proforma (aceptarla es comprometerse).
**GA**: Gravamen Arancelario. **NANDINA**: nomenclatura arancelaria andina. **ASP-B**: Administración de Servicios
Portuarios – Bolivia.
