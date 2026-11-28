"""Motor de negociación: la DECISIÓN es determinista y auditable; el LLM solo redacta.

Reglas:
  * Nunca contraofertar por encima de max_unit_price.
  * Nunca prometer pedidos ni aceptar nada (las barreras lo verifican de nuevo).
  * Solo se menciona "hemos recibido ofertas más competitivas" si EXISTE en la base
    una cotización real de otro proveedor, comparable y más baja; nunca se nombra al
    proveedor ni se revela su precio exacto.
  * Se detiene cuando: oferta <= objetivo, máximo de rondas, sin movimiento de precio
    en 2 rondas, o el proveedor pide un compromiso (requiere autorización humana).
"""
from __future__ import annotations

from dataclasses import dataclass, field
from decimal import ROUND_HALF_UP, Decimal

from .guardrails import NO_COMMITMENT_FOOTER

D = Decimal


@dataclass
class NegotiationContext:
    product: str
    volumes: list[int]
    incoterms: list[str]
    max_unit_price: Decimal
    target_unit_price: Decimal | None
    max_rounds: int
    rounds_done: int
    # Historial de "mejor precio" del proveedor por ronda (más antiguo primero), mismo incoterm/volumen
    price_history: list[Decimal]
    # Mejor cotización REAL de OTRO proveedor comparable (o None). Nunca se revela el valor.
    best_competing_price: Decimal | None = None
    supplier_requested_commitment: bool = False
    missing_info: list[str] = field(default_factory=list)  # ej. ["tiers","samples","certifications","photos"]
    request_samples: bool = True
    customization: str | None = None


@dataclass
class Decision:
    action: str            # counter | ask_info | stop
    reason: str
    counter_price: Decimal | None = None
    use_competitive_argument: bool = False
    asks: list[str] = field(default_factory=list)


def _q(x: Decimal) -> Decimal:
    return x.quantize(D("0.01"), rounding=ROUND_HALF_UP)


def decide(ctx: NegotiationContext) -> Decision:
    if ctx.supplier_requested_commitment:
        return Decision("stop", "authorization_needed")

    current = ctx.price_history[-1] if ctx.price_history else None

    if current is None:
        # Sin precio todavía: pedir la información base.
        asks = ctx.missing_info or ["tiers"]
        return Decision("ask_info", "no_price_yet", asks=asks)

    if ctx.target_unit_price is not None and current <= ctx.target_unit_price:
        return Decision("stop", "competitive_offer")

    if ctx.rounds_done >= ctx.max_rounds:
        return Decision("stop", "max_rounds")

    if len(ctx.price_history) >= 3 and ctx.price_history[-1] >= ctx.price_history[-2] >= ctx.price_history[-3]:
        return Decision("stop", "no_movement")

    # Precio objetivo de la contraoferta: escalonado según la ronda.
    # Ronda 1: pedir ~12% menos; ronda 2: ~8%; ronda 3+: ~5%. Nunca bajo el objetivo
    # (no tiene sentido pedir menos de lo que ya satisface al propietario) y nunca sobre el máximo.
    step = {0: D("0.12"), 1: D("0.08")}.get(ctx.rounds_done, D("0.05"))
    proposal = current * (D(1) - step)
    if ctx.target_unit_price is not None:
        proposal = max(proposal, ctx.target_unit_price)
    proposal = min(proposal, ctx.max_unit_price)
    if proposal >= current:
        # El precio actual ya está por debajo de nuestra propuesta posible: no hay margen para contraofertar.
        return Decision("stop", "competitive_offer")

    competitive = (ctx.best_competing_price is not None and ctx.best_competing_price < current)
    asks = [a for a in ctx.missing_info if a != "tiers"]
    return Decision("counter", "price_above_target", counter_price=_q(proposal),
                    use_competitive_argument=competitive, asks=asks)


# ----------------------------------------------------------------------------
# Redacción con plantillas (se usa si no hay OpenAI o como base para el LLM)
# ----------------------------------------------------------------------------
ASK_TEXT = {
    "tiers": "unit prices for each of these quantities: {volumes} pcs",
    "incoterms": "prices under {incoterms} terms (please state the port of loading)",
    "moq": "your MOQ and production lead time",
    "photos": "real product photos (not renderings) and the packaging photos",
    "datasheet": "the technical datasheet / specification sheet",
    "certifications": "copies of available certifications (e.g. CE, RoHS, ISO, test reports)",
    "samples": "sample availability, sample cost and sample lead time",
    "customization": "options and cost for customization: {customization}",
    "packaging": "packaging details (inner/outer carton, units per carton, carton size and gross weight)",
}


def render_asks(asks: list[str], ctx: NegotiationContext) -> list[str]:
    out = []
    for a in asks:
        tpl = ASK_TEXT.get(a)
        if not tpl:
            continue
        if a == "customization" and not ctx.customization:
            continue
        out.append(tpl.format(volumes=", ".join(str(v) for v in ctx.volumes),
                              incoterms=" / ".join(ctx.incoterms), customization=ctx.customization or ""))
    return out


def initial_rfq_template(ctx: NegotiationContext, buyer_company: str, buyer_name: str,
                         buyer_country: str, specs: str | None) -> str:
    asks = ["tiers", "incoterms", "moq", "photos", "datasheet", "certifications", "packaging"]
    if ctx.request_samples:
        asks.append("samples")
    if ctx.customization:
        asks.append("customization")
    lines = [
        "Hello,",
        "",
        f"We are {buyer_company}, an importer based in {buyer_country}. We are evaluating suppliers for: {ctx.product}.",
    ]
    if specs:
        lines += ["", f"Required specifications: {specs}"]
    lines += ["", "Could you please send us:"]
    lines += [f"  {i}. {t}" for i, t in enumerate(render_asks(asks, ctx), 1)]
    lines += ["", "Thank you, we look forward to your quotation.", "", f"Best regards,\n{buyer_name}\n{buyer_company}",
              "", NO_COMMITMENT_FOOTER]
    return "\n".join(lines)


def counter_template(ctx: NegotiationContext, d: Decision, buyer_company: str, buyer_name: str) -> str:
    lines = ["Hello,", "", "Thank you for your quotation."]
    if d.use_competitive_argument:
        lines.append("We have received more competitive quotations for comparable specifications, "
                     "so we would like to ask whether you can improve your price.")
    else:
        lines.append("Your offer is currently above our budget for this project.")
    lines.append(f"Would it be possible to reach USD {d.counter_price} per unit"
                 f" (for the {', '.join(str(v) for v in ctx.volumes)} pcs quantities, please indicate the price for each)?")
    lines.append("We would also appreciate any additional discount for larger volumes, and please keep the same "
                 "specifications and quality level as quoted.")
    extra = render_asks(d.asks, ctx)
    if extra:
        lines += ["", "In addition, please send:"] + [f"  - {t}" for t in extra]
    lines += ["", f"Best regards,\n{buyer_name}\n{buyer_company}", "", NO_COMMITMENT_FOOTER]
    return "\n".join(lines)


def ask_info_template(ctx: NegotiationContext, d: Decision, buyer_company: str, buyer_name: str) -> str:
    lines = ["Hello,", "", "Thank you for your reply. To complete our evaluation, could you please send:"]
    lines += [f"  - {t}" for t in render_asks(d.asks, ctx)]
    lines += ["", f"Best regards,\n{buyer_name}\n{buyer_company}", "", NO_COMMITMENT_FOOTER]
    return "\n".join(lines)
