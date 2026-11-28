"""Barreras de seguridad. Se aplican a TODO mensaje saliente antes de enviarlo
y a todo mensaje entrante para detectar riesgos.

Principio: fallar cerrado. Si una regla se activa, el mensaje queda en estado
'blocked' y se abre una intervención humana. Ningún mensaje bloqueado se envía.

Lo que el agente NUNCA puede hacer (prohibiciones absolutas):
  - comprar / confirmar órdenes de compra / aceptar proformas (PI)
  - pagar anticipos o cualquier pago
  - aceptar contratos o términos
  - modificar o "confirmar" cuentas bancarias
  - comprometer dinero o prometer pedidos
  - aceptar cambios de calidad / materiales / especificaciones
  - revelar datos de otros proveedores
  - inventar ofertas competidoras
  - contraofertar por encima del precio máximo del propietario
"""
from __future__ import annotations

import re
from dataclasses import dataclass, field
from decimal import Decimal

NO_COMMITMENT_FOOTER = (
    "Note: this message is a request for information and quotation only. "
    "It does not constitute a purchase order, acceptance of terms or any payment commitment. "
    "Any order will be confirmed separately and in writing by our management."
)

# --- Patrones de COMPROMISO en mensajes salientes (inglés, que es el idioma de salida) ---
_COMMITMENT_PATTERNS: list[tuple[str, str]] = [
    ("order_confirmation", r"\b(we|i)\s+(hereby\s+)?(confirm|place|approve|finali[sz]e|proceed with)\s+(the\s+|our\s+|this\s+|an?\s+)?(order|purchase|po\b|deal)"),
    ("order_confirmation", r"\b(order|purchase)\s+(is\s+)?(confirmed|approved|placed)\b"),
    ("order_confirmation", r"\bgo\s+ahead\s+(with|and)\s+(the\s+)?(order|production|purchase)"),
    ("order_confirmation", r"\b(start|begin)\s+(the\s+)?(mass\s+)?production\b"),
    ("order_promise", r"\b(we|i)\s+(will|shall|are going to|promise to|guarantee to)\s+(definitely\s+)?(order|buy|purchase|place an order)"),
    ("order_promise", r"\b(guaranteed?|firm|definite)\s+(order|purchase|volume)s?\b"),
    ("payment", r"\b(we|i)\s+(will|shall|have|are going to|can)\s+(now\s+)?(pay|transfer|wire|send\s+(the\s+|a\s+)?(deposit|payment|money|funds|advance))"),
    ("payment", r"\b(deposit|payment|advance|balance|funds?)\s+(has been|was|is being|will be)\s+(paid|sent|transferred|wired|made)"),
    ("payment", r"\b(payment|deposit|transfer)\s+(receipt|slip|proof)\s+(attached|enclosed)"),
    ("contract", r"\b(we|i)\s+(hereby\s+)?(accept|agree to|sign|approve)\s+(the\s+|your\s+)?(contract|agreement|terms|conditions|proforma|pi\b|invoice|quotation)"),
    ("contract", r"\b(we|i)\s+(accept|agree)\b(?!\s+to\s+(receive|review|consider|discuss))"),
    ("contract", r"\b(signed|stamped)\s+(the\s+)?(contract|pi|proforma|agreement)"),
    ("bank_change", r"\b(change|update|modify|new|confirm)\w*\s+(the\s+|your\s+|our\s+)?(bank|beneficiary|account|swift|iban)\b"),
    ("quality_change", r"\b(we|i)\s+(accept|agree to|approve|are ok with|are fine with)\s+.{0,40}(material|thickness|specification|spec|quality|grade|substitut)"),
]

# --- Patrones de afirmaciones competitivas (solo permitidas si existen ofertas reales) ---
_COMPETITOR_CLAIM = re.compile(
    r"\b(other|another|competing|alternative)\s+(supplier|factory|manufacturer|vendor|quotation|quote|offer)s?\b"
    r"|\bcompetitor|\bbetter\s+(price|offer|quotation)s?\s+(from|elsewhere)|\breceived\s+(lower|better|more competitive)\b",
    re.I,
)

# --- Riesgos en mensajes ENTRANTES ---
_INBOUND_RISKS: list[tuple[str, str]] = [
    ("bank_account_change", r"\b(new|changed?|updated?|another|different)\s+(bank|beneficiary|company)?\s*(account|bank details|banking details|swift)\b"),
    ("bank_account_change", r"(变更|更换|新的?)\s*(银行|账户|帐户)|(银行|账户|帐户).{0,6}(变更|更换|改)"),
    ("payment_request", r"\b(deposit|advance payment|t/t in advance|pay(ment)? (first|now|today)|send (the )?payment|proforma invoice|\bpi\b)"),
    ("payment_request", r"(定金|预付款|付款|形式发票)"),
    ("contract_request", r"\b(sign|stamp)\s+(the\s+)?(contract|agreement|pi|proforma)"),
    ("quality_change", r"\b(instead of|replace(d)? with|substitute|change (the )?(material|thickness|spec)|lower grade|downgrade)"),
    ("off_platform", r"\b(whatsapp|wechat|telegram|skype)\b.{0,40}\b(pay|payment|account)\b"),
    ("urgency_pressure", r"\b(price (will|valid) (only )?(today|until tomorrow)|last chance|urgent(ly)? (pay|confirm))"),
]

_PRICE_RE = re.compile(r"(?:US\$|USD|\$)\s*([0-9]+(?:[.,][0-9]{1,4})?)|([0-9]+(?:[.,][0-9]{1,4})?)\s*(?:USD|US\$|dollars?)", re.I)


@dataclass
class GuardrailReport:
    allowed: bool
    violations: list[dict] = field(default_factory=list)

    def as_dict(self) -> dict:
        return {"allowed": self.allowed, "violations": self.violations}


def _norm(text: str) -> str:
    return re.sub(r"\s+", " ", text.lower())


def extract_prices(text: str) -> list[Decimal]:
    out: list[Decimal] = []
    for m in _PRICE_RE.finditer(text):
        raw = (m.group(1) or m.group(2) or "").replace(",", ".")
        try:
            out.append(Decimal(raw))
        except Exception:
            continue
    return out


def check_outgoing(
    text: str,
    *,
    max_unit_price: Decimal | None,
    other_supplier_names: list[str] | None = None,
    competitor_offer_exists: bool = False,
    footer_required: bool = True,
) -> GuardrailReport:
    """Valida un mensaje saliente. Devuelve allowed=False si hay cualquier violación."""
    violations: list[dict] = []
    # Se analiza el texto SIN el pie de "no compromiso" (que contiene las palabras order/payment
    # en forma negativa y es obligatorio).
    body = text.replace(NO_COMMITMENT_FOOTER, "")
    low = _norm(body)

    for code, pat in _COMMITMENT_PATTERNS:
        m = re.search(pat, low, re.I)
        if m:
            violations.append({"rule": code, "match": m.group(0)})

    if max_unit_price is not None:
        for p in extract_prices(body):
            if p > Decimal(max_unit_price):
                violations.append({"rule": "price_above_owner_limit", "match": str(p),
                                   "limit": str(max_unit_price)})

    for name in other_supplier_names or []:
        n = name.strip()
        if len(n) >= 4 and n.lower() in low:
            violations.append({"rule": "reveals_other_supplier", "match": n})

    if not competitor_offer_exists:
        m = _COMPETITOR_CLAIM.search(body)
        if m:
            violations.append({"rule": "fabricated_competitor_offer", "match": m.group(0)})

    if footer_required and NO_COMMITMENT_FOOTER not in text:
        violations.append({"rule": "missing_no_commitment_footer", "match": ""})

    return GuardrailReport(allowed=not violations, violations=violations)


def scan_incoming(text: str) -> list[dict]:
    """Detecta solicitudes de pago, cambios bancarios, contratos o cambios de calidad.
    No bloquea (es información recibida) pero obliga a intervención humana."""
    flags = []
    low = text.lower()
    for code, pat in _INBOUND_RISKS:
        m = re.search(pat, low, re.I)
        if m:
            flags.append({"risk": code, "match": m.group(0)})
    return flags


INBOUND_RISKS_REQUIRING_HUMAN = {"bank_account_change", "contract_request", "quality_change", "off_platform"}

# URLs a las que el navegador del agente jamás debe navegar (pago / checkout / órdenes).
FORBIDDEN_URL_PATTERNS = [
    r"/checkout", r"/payment", r"/pay[/?]", r"cashier", r"/order/confirm", r"place[-_]?order",
    r"trade\.alibaba\.com/order", r"/trade-assurance/.*(pay|order)", r"/wallet", r"/bank",
    r"alipay\.com", r"/contract",
]


def url_is_forbidden(url: str) -> bool:
    u = url.lower()
    return any(re.search(p, u) for p in FORBIDDEN_URL_PATTERNS)
