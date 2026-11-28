"""Memoria comercial permanente: consultas sobre historial de proveedores."""
from __future__ import annotations

from . import db
from .connectors.base import SupplierListing


def upsert_supplier(l: SupplierListing, source: str) -> dict:
    db.execute(
        """INSERT INTO suppliers (platform, external_id, name, company_url, country, province, supplier_type,
               verified_flags_json, years_on_platform, response_rate_pct, rating, data_source, data_captured_at)
           VALUES ('alibaba',%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s)
           ON DUPLICATE KEY UPDATE name=VALUES(name), company_url=COALESCE(VALUES(company_url), company_url),
               country=COALESCE(VALUES(country), country),
               supplier_type=IF(VALUES(supplier_type)='unknown', supplier_type, VALUES(supplier_type)),
               verified_flags_json=VALUES(verified_flags_json),
               years_on_platform=COALESCE(VALUES(years_on_platform), years_on_platform),
               response_rate_pct=COALESCE(VALUES(response_rate_pct), response_rate_pct),
               rating=COALESCE(VALUES(rating), rating), data_source=VALUES(data_source),
               data_captured_at=VALUES(data_captured_at)""",
        (l.external_id, l.name[:255], l.company_url, l.country, l.province, l.supplier_type,
         db.dumps(l.verified_flags), l.years_on_platform, l.response_rate_pct, l.rating, source, l.captured_at))
    return db.one("SELECT * FROM suppliers WHERE platform='alibaba' AND external_id=%s", (l.external_id,))


def past_quality(supplier_id: int) -> float | None:
    r = db.one("SELECT AVG(quality_rating) q FROM purchase_outcomes WHERE supplier_id=%s AND quality_rating IS NOT NULL",
               (supplier_id,))
    return float(r["q"]) if r and r["q"] is not None else None


def last_negotiated(supplier_id: int, limit: int = 5) -> list[dict]:
    return db.query(
        """SELECT p.title, q.incoterm, q.unit_price, q.currency, q.qty_from, q.moq, q.round_no, q.created_at
           FROM quotes q JOIN project_suppliers ps ON ps.id=q.project_supplier_id
           JOIN research_projects p ON p.id=ps.project_id
           WHERE ps.supplier_id=%s ORDER BY q.created_at DESC LIMIT %s""", (supplier_id, limit))


def other_supplier_names(project_id: int, exclude_ps_id: int) -> list[str]:
    rows = db.query("""SELECT s.name, s.external_id FROM project_suppliers ps JOIN suppliers s ON s.id=ps.supplier_id
                       WHERE ps.project_id=%s AND ps.id<>%s""", (project_id, exclude_ps_id))
    names = []
    for r in rows:
        names += [r["name"], r["external_id"]]
    return [n for n in names if n]
