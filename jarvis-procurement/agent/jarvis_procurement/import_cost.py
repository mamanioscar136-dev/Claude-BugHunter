"""Calculadora de costo real de importación puesto en Santa Cruz (Bolivia).

Cada línea indica: monto, si es CONFIRMADO o ESTIMADO, la fuente y la fecha del dato.
La base imponible aduanera en Bolivia es el valor CIF frontera; sobre ella se aplica el
Gravamen Arancelario (GA) y sobre (CIF + GA + ICE) el IVA de importación (13% nominal,
que equivale a ~14,94% efectivo por ser un impuesto "incluido").

IMPORTANTE: los parámetros por defecto son estimaciones de partida (ver db/seed.sql).
Reemplácelos con cotizaciones reales de su forwarder/despachante y el arancel NANDINA vigente.
"""
from __future__ import annotations

from dataclasses import asdict, dataclass, field
from decimal import ROUND_HALF_UP, Decimal

D = Decimal


@dataclass
class Param:
    key: str
    value: Decimal
    unit: str
    kind: str          # confirmed | estimated
    source: str
    source_date: str


@dataclass
class QuoteInput:
    unit_price: Decimal
    incoterm: str      # FOB | EXW | CIF | CFR | ...
    qty: int
    verified: bool     # True si el administrador verificó la cotización
    source: str        # ej. "Mensaje #123 del proveedor X (2026-11-20)"
    source_date: str
    unit_volume_cbm: Decimal | None = None
    unit_weight_kg: Decimal | None = None


@dataclass
class Line:
    concept: str
    amount: Decimal
    status: str
    source: str
    source_date: str
    formula: str

    def as_dict(self):
        d = asdict(self)
        d["amount"] = str(_q(self.amount))
        return d


@dataclass
class Result:
    lines: list[Line]
    total: Decimal
    unit: Decimal
    confirmed_share: Decimal
    customs_base_cif: Decimal
    warnings: list[str] = field(default_factory=list)
    total_bob: Decimal | None = None

    def as_dict(self):
        return {
            "lines": [ln.as_dict() for ln in self.lines],
            "total_landed": str(_q(self.total)),
            "unit_landed": str(_q(self.unit, "0.0001")),
            "confirmed_share": str(self.confirmed_share.quantize(D("0.0001"))),
            "customs_base_cif": str(_q(self.customs_base_cif)),
            "total_bob": None if self.total_bob is None else str(_q(self.total_bob)),
            "warnings": self.warnings,
        }


def _f(x: Decimal) -> str:
    """Formato legible sin ceros sobrantes ni notación científica."""
    s = format(D(x).normalize(), "f")
    return s

def _q(x: Decimal, exp: str = "0.01") -> Decimal:
    return D(x).quantize(D(exp), rounding=ROUND_HALF_UP)


REQUIRED = ["sea_freight_per_cbm", "insurance_pct", "port_charges_arica", "land_freight_arica_border",
            "land_freight_border_scz", "ga_rate_pct", "iva_nominal_pct", "ice_rate_pct",
            "customs_broker_pct", "customs_broker_min", "storage_and_misc", "bank_transfer_pct",
            "origin_charges_exw"]


def calculate(q: QuoteInput, params: dict[str, Param], *, freight_included_to_port: bool | None = None) -> Result:
    missing = [k for k in REQUIRED if k not in params]
    if missing:
        raise ValueError(f"Faltan parámetros de costo: {', '.join(missing)}")
    p = params
    warnings: list[str] = []
    lines: list[Line] = []
    inc = q.incoterm.upper()

    def add(concept, amount, prm: Param | None, formula, status=None, source=None, date=None):
        lines.append(Line(concept, D(amount),
                          status or (prm.kind if prm else "estimated"),
                          source or (prm.source if prm else "cálculo"),
                          date or (prm.source_date if prm else ""), formula))

    goods = q.unit_price * q.qty
    q_status = "confirmed" if q.verified else "estimated"
    if not q.verified:
        warnings.append("La cotización aún no fue verificada por el administrador: se trata como estimación.")
    add(f"Mercadería ({inc} {_f(q.unit_price)} x {q.qty})", goods, None,
        "precio unitario x cantidad", status=q_status, source=q.source, date=q.source_date)

    if inc == "EXW":
        prm = p["origin_charges_exw"]
        add("Gastos en origen (EXW→FOB)", prm.value, prm, "monto fijo")
    if inc in ("CIF", "CFR"):
        freight_included = True if freight_included_to_port is None else freight_included_to_port
    elif inc in ("DDP", "DAP"):
        warnings.append(f"Incoterm {inc}: verifique qué tramos incluye; el cálculo asume entrega en puerto de destino.")
        freight_included = True
    else:
        freight_included = False
    fob = sum((ln.amount for ln in lines), D(0))

    # Flete internacional
    if freight_included:
        freight = D(0)
        add("Flete internacional", D(0), None, "incluido en la cotización " + inc,
            status=q_status, source=q.source, date=q.source_date)
    else:
        prm = p["sea_freight_per_cbm"]
        if q.unit_volume_cbm:
            cbm = max(q.unit_volume_cbm * q.qty, D(1))
            freight = prm.value * cbm
            add("Flete marítimo internacional", freight, prm, f"{_f(prm.value)} USD/CBM x {_q(cbm,'0.001')} CBM (mín. 1)")
        else:
            freight = prm.value
            warnings.append("Volumen unitario desconocido: flete calculado como 1 CBM. Solicite medidas de cartón.")
            add("Flete marítimo internacional", freight, prm, f"{_f(prm.value)} USD x 1 CBM (volumen no informado)")

    # Seguro
    if inc == "CIF":
        insurance = D(0)
        add("Seguro de carga", D(0), None, "incluido en CIF", status=q_status, source=q.source, date=q.source_date)
    else:
        prm = p["insurance_pct"]
        insurance = (fob + freight) * prm.value / D(100)
        add("Seguro de carga", insurance, prm, f"{_f(prm.value)}% x (FOB + flete)")

    prm = p["port_charges_arica"]
    add("Gastos portuarios (Arica / ASP-B)", prm.value, prm, "monto fijo")
    prm = p["land_freight_arica_border"]
    add("Transporte Arica → frontera", prm.value, prm, "monto fijo")

    cif_border = sum((ln.amount for ln in lines), D(0))

    prm_ga = p["ga_rate_pct"]
    ga = cif_border * prm_ga.value / D(100)
    add("Gravamen Arancelario (GA)", ga, prm_ga, f"{_f(prm_ga.value)}% x CIF frontera ({_q(cif_border)})")

    prm_ice = p["ice_rate_pct"]
    ice = cif_border * prm_ice.value / D(100)
    if ice:
        add("ICE", ice, prm_ice, f"{_f(prm_ice.value)}% x CIF frontera")

    prm_iva = p["iva_nominal_pct"]
    nominal = prm_iva.value / D(100)
    eff = nominal / (D(1) - nominal)
    iva = (cif_border + ga + ice) * eff
    add("IVA importación", iva, prm_iva,
        f"{_f(prm_iva.value)}% nominal → {_q(eff*100,'0.01')}% efectivo x (CIF + GA + ICE)")

    prm_b = p["customs_broker_pct"]; prm_bm = p["customs_broker_min"]
    broker = max(cif_border * prm_b.value / D(100), prm_bm.value)
    add("Despachante de aduana", broker, prm_b if broker != prm_bm.value else prm_bm,
        f"max({_f(prm_b.value)}% x CIF, mínimo {_f(prm_bm.value)})")

    prm = p["storage_and_misc"]
    add("Almacenaje y gastos varios", prm.value, prm, "monto fijo")
    prm = p["land_freight_border_scz"]
    add("Transporte hasta Santa Cruz", prm.value, prm, "monto fijo")
    prm = p["bank_transfer_pct"]
    bank = goods * prm.value / D(100)
    add("Comisión bancaria transferencia", bank, prm, f"{_f(prm.value)}% x mercadería")

    total = sum((ln.amount for ln in lines), D(0))
    confirmed = sum((ln.amount for ln in lines if ln.status == "confirmed"), D(0))
    share = (confirmed / total) if total else D(0)
    total_bob = None
    if "fx_bob_per_usd" in p:
        total_bob = total * p["fx_bob_per_usd"].value
        if p["fx_bob_per_usd"].kind != "confirmed":
            warnings.append("Tipo de cambio BOB/USD estimado: confirme el tipo de cambio real de su operación.")
    est = [ln.concept for ln in lines if ln.status != "confirmed"]
    if est:
        warnings.append("Conceptos estimados (no confirmados): " + ", ".join(est))
    return Result(lines, total, total / q.qty, share, cif_border, warnings, total_bob)
