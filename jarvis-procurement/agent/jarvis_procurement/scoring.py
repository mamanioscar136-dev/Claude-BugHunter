"""Evaluación de proveedores y comparación de cotizaciones equivalentes.

La puntuación usa SOLO datos observados en la plataforma o en la memoria comercial;
si un dato no existe, no suma puntos (no se inventa).
"""
from __future__ import annotations

from dataclasses import dataclass
from decimal import Decimal

D = Decimal

WEIGHTS = {
    "manufacturer": 20,     # fabricante > trading
    "verified": 15,         # verificación mostrada por la plataforma
    "trade_assurance": 10,
    "years": 15,            # antigüedad en plataforma (hasta 10 años)
    "response_rate": 10,
    "rating": 10,
    "price_fit": 15,        # precio publicado vs. máximo del propietario
    "moq_fit": 5,           # MOQ publicado <= menor volumen requerido
}


@dataclass
class SupplierSignals:
    supplier_type: str = "unknown"
    verified: bool = False
    trade_assurance: bool = False
    years: int | None = None
    response_rate_pct: float | None = None
    rating: float | None = None
    listed_price_min: Decimal | None = None
    listed_moq: int | None = None
    previously_discarded: bool = False
    past_quality_avg: float | None = None   # 1..5 de compras anteriores


def score_supplier(s: SupplierSignals, max_unit_price: Decimal, min_volume: int) -> tuple[float, dict]:
    if s.previously_discarded:
        return 0.0, {"discarded_in_memory": True}
    b: dict[str, float] = {}
    b["manufacturer"] = WEIGHTS["manufacturer"] * (1.0 if s.supplier_type == "manufacturer" else 0.4 if s.supplier_type == "trading_company" else 0.0)
    b["verified"] = WEIGHTS["verified"] if s.verified else 0.0
    b["trade_assurance"] = WEIGHTS["trade_assurance"] if s.trade_assurance else 0.0
    b["years"] = WEIGHTS["years"] * min((s.years or 0), 10) / 10
    b["response_rate"] = WEIGHTS["response_rate"] * (s.response_rate_pct or 0) / 100
    b["rating"] = WEIGHTS["rating"] * (s.rating or 0) / 5
    if s.listed_price_min is not None and max_unit_price:
        ratio = float(s.listed_price_min / max_unit_price)
        b["price_fit"] = WEIGHTS["price_fit"] * (1.0 if ratio <= 0.8 else max(0.0, (1.2 - ratio) / 0.4))
    else:
        b["price_fit"] = 0.0
    b["moq_fit"] = WEIGHTS["moq_fit"] if (s.listed_moq is not None and s.listed_moq <= min_volume) else 0.0
    total = sum(b.values())
    if s.past_quality_avg is not None:
        # Ajuste por calidad observada en compras reales: -10..+10
        adj = (s.past_quality_avg - 3) * 5
        b["past_quality_adjustment"] = adj
        total += adj
    return round(max(0.0, min(100.0, total)), 2), {k: round(v, 2) for k, v in b.items()}


@dataclass
class ComparableQuote:
    quote_id: int
    supplier_name: str
    incoterm: str
    unit_price: Decimal
    qty_from: int | None
    qty_to: int | None
    moq: int | None
    unit_landed: Decimal | None
    lead_time_days: int | None
    verified: bool


def applies_to_qty(q: ComparableQuote, qty: int) -> bool:
    if q.moq and qty < q.moq:
        return False
    if q.qty_from and qty < q.qty_from:
        return False
    if q.qty_to and qty > q.qty_to:
        return False
    return True


def compare(quotes: list[ComparableQuote], qty: int) -> list[dict]:
    """Ordena por costo puesto en Santa Cruz (si existe) y luego por precio unitario.
    Solo compara cotizaciones válidas para la cantidad dada (equivalencia)."""
    valid = [q for q in quotes if applies_to_qty(q, qty)]
    valid.sort(key=lambda q: (q.unit_landed is None, q.unit_landed or q.unit_price, q.unit_price))
    best = valid[0] if valid else None
    out = []
    for rank, q in enumerate(valid, 1):
        ref = (best.unit_landed or best.unit_price) if best else None
        val = q.unit_landed or q.unit_price
        out.append({
            "rank": rank, "quote_id": q.quote_id, "supplier": q.supplier_name, "incoterm": q.incoterm,
            "unit_price": str(q.unit_price), "unit_landed": None if q.unit_landed is None else str(q.unit_landed),
            "moq": q.moq, "lead_time_days": q.lead_time_days, "verified": q.verified,
            "delta_vs_best_pct": None if not ref else round(float((val - ref) / ref * 100), 2),
        })
    return out
