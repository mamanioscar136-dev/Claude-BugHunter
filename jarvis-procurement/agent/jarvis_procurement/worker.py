"""Worker 24/7: consume la cola `tasks` y ejecuta el flujo de abastecimiento.

search → contact → (aprobación) → send_message → poll_inbox → extract_quotes
       → negotiate (rondas) → calc_costs → finalize_project (listo para revisión humana)

Ninguna tarea compra, paga ni confirma. La última palabra la tiene el administrador en el panel.
"""
from __future__ import annotations

import json
import logging
import os
import time
import traceback
from datetime import datetime, timedelta
from decimal import Decimal

from . import db, guardrails, llm, memory, negotiation
from .config import settings
from .connectors import get_connector
from .connectors.base import FeatureUnavailable, HumanInterventionRequired
from .import_cost import Param, QuoteInput, calculate
from .notifications import notify
from .scoring import SupplierSignals, score_supplier

log = logging.getLogger("jarvis.worker")
D = Decimal

ACTIVE_STAGES = ("queued_contact", "contacted", "replied", "negotiating")
NO_REPLY_DAYS = 7


# =========================================================================== cola
def enqueue(type_: str, project_id=None, ps_id=None, payload=None, delay_s: int = 0, cur=None) -> None:
    sql = ("INSERT INTO tasks (type, project_id, project_supplier_id, payload_json, run_after) "
           "VALUES (%s,%s,%s,%s, UTC_TIMESTAMP() + INTERVAL %s SECOND)")
    p = (type_, project_id, ps_id, db.dumps(payload or {}), int(delay_s))
    cur.execute(sql, p) if cur else db.execute(sql, p)


def claim() -> dict | None:
    with db.tx() as cur:
        cur.execute("""SELECT * FROM tasks WHERE status='pending' AND run_after<=UTC_TIMESTAMP()
                       ORDER BY run_after, id LIMIT 1 FOR UPDATE SKIP LOCKED""")
        t = cur.fetchone()
        if not t:
            return None
        cur.execute("UPDATE tasks SET status='running', locked_by=%s, locked_at=UTC_TIMESTAMP(), "
                    "attempts=attempts+1 WHERE id=%s", (settings.worker_id, t["id"]))
        t["payload"] = json.loads(t["payload_json"] or "{}")
        return t


def finish(task, status="done", error=None, retry_in: int | None = None):
    if status == "failed" and retry_in and task["attempts"] < task["max_attempts"]:
        db.execute("UPDATE tasks SET status='pending', last_error=%s, run_after=UTC_TIMESTAMP()+INTERVAL %s SECOND "
                   "WHERE id=%s", (error, retry_in, task["id"]))
        return
    db.execute("UPDATE tasks SET status=%s, last_error=%s WHERE id=%s", (status, error, task["id"]))


def open_intervention(task, reason, details, screenshot=None):
    iid = db.execute("""INSERT INTO human_interventions (task_id, project_id, reason, details, screenshot_path)
                        VALUES (%s,%s,%s,%s,%s)""",
                     (task["id"] if task else None, task.get("project_id") if task else None, reason, details, screenshot))
    db.audit("human_intervention_opened", "human_interventions", iid, {"reason": reason, "details": details})
    notify(f"Se requiere intervención humana: {reason}", details, "action_required", f"/interventions.php#i{iid}")
    return iid


def housekeeping():
    # Recuperar tareas colgadas (> 45 min en running)
    db.execute("UPDATE tasks SET status='pending', last_error='recovered stale lock' "
               "WHERE status='running' AND locked_at < UTC_TIMESTAMP() - INTERVAL 45 MINUTE")
    # Programar lectura de bandeja si hay negociaciones activas
    active = db.one("SELECT COUNT(*) n FROM project_suppliers WHERE stage IN ('contacted','replied','negotiating')")
    pending_poll = db.one("SELECT COUNT(*) n FROM tasks WHERE type='poll_inbox' AND status IN ('pending','running','waiting_human')")
    if active["n"] and not pending_poll["n"]:
        enqueue("poll_inbox", delay_s=settings.inbox_poll_minutes * 60)
    # Proveedores sin respuesta
    rows = db.query(f"""SELECT id, project_id FROM project_suppliers WHERE stage='contacted'
                        AND updated_at < UTC_TIMESTAMP() - INTERVAL {NO_REPLY_DAYS} DAY""")
    for r in rows:
        db.execute("UPDATE project_suppliers SET stage='stopped', stop_reason='no_reply' WHERE id=%s", (r["id"],))
        db.audit("supplier_no_reply", "project_suppliers", r["id"])
        maybe_finalize(r["project_id"])
    db.set_state("heartbeat", datetime.utcnow().isoformat())


# ====================================================================== helpers
def project(pid) -> dict:
    p = db.one("SELECT * FROM research_projects WHERE id=%s", (pid,))
    p["volumes"] = json.loads(p["volumes_json"])
    p["incoterms"] = json.loads(p["incoterms_json"])
    return p


def ps_row(ps_id) -> dict:
    return db.one("""SELECT ps.*, s.name supplier_name, s.external_id, s.company_url, s.contact_email, s.status supplier_status
                     FROM project_suppliers ps JOIN suppliers s ON s.id=ps.supplier_id WHERE ps.id=%s""", (ps_id,))


def ensure_conversation(ps_id: int, channel: str) -> dict:
    db.execute("INSERT IGNORE INTO conversations (project_supplier_id, channel) VALUES (%s,%s)", (ps_id, channel))
    return db.one("SELECT * FROM conversations WHERE project_supplier_id=%s AND channel=%s", (ps_id, channel))


def set_project_status(pid, status):
    db.execute("UPDATE research_projects SET status=%s WHERE id=%s AND status NOT IN ('closed','cancelled')", (status, pid))


def maybe_finalize(pid):
    r = db.one(f"SELECT COUNT(*) n FROM project_suppliers WHERE project_id=%s AND stage IN {ACTIVE_STAGES}", (pid,))
    if r["n"] == 0:
        exists = db.one("SELECT COUNT(*) n FROM tasks WHERE project_id=%s AND type='finalize_project' AND status='pending'", (pid,))
        if not exists["n"]:
            enqueue("calc_costs", project_id=pid)
            enqueue("finalize_project", project_id=pid, delay_s=30)


def draft_outgoing(task, p, ps, body: str, purpose: str, round_no: int | None, competitor_ok: bool, channel: str):
    """Pasa el borrador por el LLM (opcional) y por las barreras. Crea el mensaje en estado
    blocked | pending_approval | approved según corresponda."""
    polished = llm.polish_message(body)
    others = memory.other_supplier_names(p["id"], ps["id"])
    rep = guardrails.check_outgoing(polished, max_unit_price=p["max_unit_price"], other_supplier_names=others,
                                    competitor_offer_exists=competitor_ok)
    if not rep.allowed and polished != body:
        # El LLM introdujo algo no permitido: se vuelve a la plantilla determinista.
        rep2 = guardrails.check_outgoing(body, max_unit_price=p["max_unit_price"], other_supplier_names=others,
                                         competitor_offer_exists=competitor_ok)
        if rep2.allowed:
            db.audit("llm_output_rejected_by_guardrails", "project_suppliers", ps["id"], rep.as_dict())
            polished, rep = body, rep2
    conv = ensure_conversation(ps["id"], channel)
    if not rep.allowed:
        status = "blocked"
    elif settings.send_mode == "auto":
        status = "approved"
    else:
        status = "pending_approval"
    mid = db.execute("""INSERT INTO messages (conversation_id, direction, status, purpose, round_no, body_original,
                          lang_original, body_es, guardrail_report_json) VALUES (%s,'out',%s,%s,%s,%s,'en',%s,%s)""",
                     (conv["id"], status, purpose, round_no, polished, llm.translate(polished, "es"),
                      db.dumps(rep.as_dict())))
    db.audit(f"outgoing_message_{status}", "messages", mid, {"purpose": purpose, "ps": ps["id"],
                                                             "guardrails": rep.as_dict()})
    if status == "blocked":
        open_intervention(task, "policy_block",
                          f"Mensaje #{mid} a {ps['supplier_name']} bloqueado por barreras: {rep.violations}")
    elif status == "approved":
        enqueue("send_message", p["id"], ps["id"], {"message_id": mid})
    else:
        notify(f"Mensaje pendiente de aprobación para {ps['supplier_name']}",
               polished[:600], "action_required", f"/conversation.php?ps={ps['id']}")
    return mid, status


def ctx_for(p, ps) -> negotiation.NegotiationContext:
    quotes = db.query("""SELECT * FROM quotes WHERE project_supplier_id=%s AND currency='USD' ORDER BY created_at""",
                      (ps["id"],))
    min_vol = min(p["volumes"])
    pref = [i for i in p["incoterms"]] + ["FOB", "EXW", "CIF", "UNKNOWN"]

    def comparable(q):
        return (q["qty_from"] in (None, 0) or q["qty_from"] <= min_vol) and (q["qty_to"] in (None, 0) or q["qty_to"] >= min_vol)

    # Mejor precio por ronda para el incoterm preferido disponible
    chosen = next((inc for inc in pref if any(q["incoterm"] == inc for q in quotes)), None)
    history = []
    if chosen:
        by_round: dict[int, D] = {}
        for q in quotes:
            if q["incoterm"] == chosen and comparable(q):
                by_round[q["round_no"]] = min(by_round.get(q["round_no"], q["unit_price"]), q["unit_price"])
        history = [by_round[k] for k in sorted(by_round)]
    comp = None
    if chosen:
        r = db.one("""SELECT MIN(q.unit_price) m FROM quotes q JOIN project_suppliers ps ON ps.id=q.project_supplier_id
                      WHERE ps.project_id=%s AND ps.id<>%s AND q.is_current=1 AND q.incoterm=%s AND q.currency='USD'
                        AND (q.qty_from IS NULL OR q.qty_from<=%s)""", (p["id"], ps["id"], chosen, min_vol))
        comp = r["m"] if r else None
    kinds = {r["kind"] for r in db.query("SELECT DISTINCT kind FROM attachments WHERE project_supplier_id=%s", (ps["id"],))}
    missing = []
    tiers = {q["qty_from"] for q in quotes if q["is_current"]}
    if len(tiers) < min(len(p["volumes"]), 2):
        missing.append("tiers")
    if "photo" not in kinds:
        missing.append("photos")
    if "datasheet" not in kinds:
        missing.append("datasheet")
    if not any(q["certifications"] for q in quotes) and "certificate" not in kinds:
        missing.append("certifications")
    if p["request_samples"] and not any(q["sample_available"] is not None for q in quotes):
        missing.append("samples")
    if p["customization_text"] and not any(q["customization_notes"] for q in quotes):
        missing.append("customization")
    return negotiation.NegotiationContext(
        product=p["product_query"], volumes=p["volumes"], incoterms=p["incoterms"],
        max_unit_price=p["max_unit_price"], target_unit_price=p["target_unit_price"],
        max_rounds=p["max_rounds"], rounds_done=ps["rounds_done"], price_history=history,
        best_competing_price=comp, missing_info=missing, request_samples=bool(p["request_samples"]),
        customization=p["customization_text"])


# ===================================================================== handlers
class Handlers:
    def __init__(self):
        self._connector = None

    @property
    def connector(self):
        if self._connector is None:
            self._connector = get_connector(settings.connector)
        return self._connector

    # ---- búsqueda de proveedores
    def search(self, t):
        p = project(t["project_id"])
        set_project_status(p["id"], "searching")
        listings = self.connector.search_suppliers(p["product_query"], int(p["max_suppliers"]))
        db.audit("supplier_search_done", "research_projects", p["id"], {"found": len(listings), "connector": self.connector.name})
        min_vol = min(p["volumes"])
        for l in listings:
            s = memory.upsert_supplier(l, self.connector.name)
            sig = SupplierSignals(
                supplier_type=s["supplier_type"], verified=bool(l.verified_flags),
                trade_assurance=any("assurance" in f.lower() for f in l.verified_flags),
                years=l.years_on_platform, response_rate_pct=l.response_rate_pct, rating=l.rating,
                listed_price_min=D(str(l.listed_price_min)) if l.listed_price_min else None,
                listed_moq=l.listed_moq, previously_discarded=s["status"] == "discarded",
                past_quality_avg=memory.past_quality(s["id"]))
            score, br = score_supplier(sig, p["max_unit_price"], min_vol)
            db.execute("""INSERT INTO project_suppliers (project_id, supplier_id, product_url, product_title,
                            listed_price_min, listed_price_max, listed_moq, listed_moq_unit, score, score_breakdown_json, stage, stop_reason)
                          VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s)
                          ON DUPLICATE KEY UPDATE score=VALUES(score), score_breakdown_json=VALUES(score_breakdown_json)""",
                       (p["id"], s["id"], l.product_url, (l.product_title or "")[:500], l.listed_price_min,
                        l.listed_price_max, l.listed_moq, l.listed_moq_unit, score, db.dumps(br),
                        "discarded" if s["status"] == "discarded" else "found",
                        "discarded_in_memory" if s["status"] == "discarded" else None))
        top = db.query("""SELECT id FROM project_suppliers WHERE project_id=%s AND stage='found'
                          ORDER BY score DESC LIMIT %s""", (p["id"], int(p["max_contacts"])))
        for i, r in enumerate(top):
            db.execute("UPDATE project_suppliers SET stage='queued_contact' WHERE id=%s", (r["id"],))
            enqueue("contact", p["id"], r["id"], delay_s=i * 120)
        set_project_status(p["id"], "contacting")
        notify(f"Búsqueda completada: {p['title']}",
               f"{len(listings)} proveedores registrados; {len(top)} seleccionados para contacto.",
               "info", f"/project.php?id={p['id']}")

    # ---- primer contacto (RFQ)
    def contact(self, t):
        p, ps = project(t["project_id"]), ps_row(t["project_supplier_id"])
        if ps["supplier_status"] == "discarded":
            return
        ctx = ctx_for(p, ps)
        body = negotiation.initial_rfq_template(ctx, settings.buyer_company, settings.buyer_contact_name,
                                                settings.buyer_country, p["specs_text"])
        draft_outgoing(t, p, ps, body, "rfq_initial", 0, False, self.connector.channel)

    # ---- envío (solo mensajes 'approved')
    def send_message(self, t):
        m = db.one("""SELECT m.*, c.project_supplier_id, c.external_thread_id, c.id conv_id FROM messages m
                      JOIN conversations c ON c.id=m.conversation_id WHERE m.id=%s""", (t["payload"]["message_id"],))
        if not m or m["status"] != "approved" or m["direction"] != "out":
            db.audit("send_skipped_not_approved", "messages", t["payload"].get("message_id"))
            return
        p, ps = project(t["project_id"]), ps_row(m["project_supplier_id"])
        # Defensa en profundidad: el texto pudo ser editado en el panel → revalidar.
        others = memory.other_supplier_names(p["id"], ps["id"])
        competitor_ok = bool(db.one("""SELECT 1 x FROM quotes q JOIN project_suppliers x ON x.id=q.project_supplier_id
                                       WHERE x.project_id=%s AND x.id<>%s LIMIT 1""", (p["id"], ps["id"])))
        rep = guardrails.check_outgoing(m["body_original"], max_unit_price=p["max_unit_price"],
                                        other_supplier_names=others, competitor_offer_exists=competitor_ok)
        if not rep.allowed:
            db.execute("UPDATE messages SET status='blocked', guardrail_report_json=%s WHERE id=%s",
                       (db.dumps(rep.as_dict()), m["id"]))
            open_intervention(t, "policy_block", f"Mensaje #{m['id']} bloqueado antes de enviar: {rep.violations}")
            return
        sent_today = db.one("SELECT COUNT(*) n FROM messages WHERE direction='out' AND status='sent' "
                            "AND sent_at >= UTC_DATE()")["n"]
        if sent_today >= settings.max_messages_per_day:
            db.execute("UPDATE tasks SET status='pending', run_after=UTC_DATE()+INTERVAL 1 DAY+INTERVAL 1 HOUR, "
                       "attempts=attempts-1 WHERE id=%s", (t["id"],))
            t["_rescheduled"] = True
            return
        ref = {"external_id": ps["external_id"], "product_url": ps["product_url"], "company_url": ps["company_url"],
               "thread_id": m["external_thread_id"], "email": ps["contact_email"],
               "subject": f"RFQ: {p['product_query']}"}
        res = self.connector.send_message(ref, m["body_original"])
        with db.tx() as cur:
            cur.execute("UPDATE messages SET status='sent', sent_at=%s, external_message_id=%s WHERE id=%s",
                        (res.sent_at, res.external_message_id, m["id"]))
            if res.thread_id:
                cur.execute("UPDATE conversations SET external_thread_id=%s WHERE id=%s", (res.thread_id, m["conv_id"]))
            new_stage = "contacted" if ps["stage"] in ("found", "queued_contact") else ps["stage"]
            cur.execute("UPDATE project_suppliers SET stage=%s WHERE id=%s", (new_stage, ps["id"]))
            cur.execute("UPDATE suppliers SET last_contact_at=UTC_TIMESTAMP() WHERE id=%s", (ps["supplier_id"],))
            db.audit("message_sent", "messages", m["id"], {"connector": self.connector.name}, cur=cur)
        set_project_status(p["id"], "negotiating" if m["purpose"] != "rfq_initial" else "contacting")

    # ---- lectura de bandeja
    def poll_inbox(self, t):
        since = db.get_state("last_inbox_poll")
        msgs = self.connector.fetch_new_messages(datetime.fromisoformat(since) if since else None)
        stored = 0
        for im in msgs:
            ps_id = self._match(im)
            if not ps_id:
                db.audit("inbound_unmatched", None, None, {"from": im.supplier_external_id, "thread": im.thread_id})
                notify("Mensaje recibido sin proveedor asociado",
                       f"De: {im.supplier_external_id}\n\n{im.body[:800]}", "info", "/index.php")
                continue
            conv = ensure_conversation(ps_id, self.connector.channel)
            if not conv["external_thread_id"]:
                db.execute("UPDATE conversations SET external_thread_id=%s WHERE id=%s", (im.thread_id, conv["id"]))
            lang = llm.detect_language(im.body)
            risks = guardrails.scan_incoming(im.body)
            mid = db.execute("""INSERT IGNORE INTO messages (conversation_id, direction, status, body_original, lang_original,
                                  body_es, body_en, external_message_id, risk_flags_json, received_at)
                                VALUES (%s,'in','received',%s,%s,%s,%s,%s,%s,%s)""",
                             (conv["id"], im.body, lang, llm.translate(im.body, "es"),
                              llm.translate(im.body, "en") if lang == "zh" else None,
                              im.external_message_id, db.dumps(risks), im.received_at))
            if not mid:
                continue  # ya registrado
            stored += 1
            self._save_attachments(ps_id, mid, im)
            db.execute("UPDATE project_suppliers SET stage=IF(stage IN ('contacted','queued_contact'),'replied',stage) WHERE id=%s", (ps_id,))
            db.audit("message_received", "messages", mid, {"risks": risks})
            ps = ps_row(ps_id)
            if any(r["risk"] in guardrails.INBOUND_RISKS_REQUIRING_HUMAN for r in risks):
                reason = "fraud_risk" if any(r["risk"] in ("bank_account_change", "off_platform") for r in risks) else "authorization_needed"
                open_intervention({"id": t["id"], "project_id": ps["project_id"]}, reason,
                                  f"{ps['supplier_name']} (mensaje #{mid}): {risks}. El agente no responderá a esto.")
            enqueue("extract_quotes", ps["project_id"], ps_id, {"message_id": mid})
        db.set_state("last_inbox_poll", datetime.utcnow().isoformat())
        db.audit("inbox_polled", None, None, {"fetched": len(msgs), "stored": stored})
        enqueue("poll_inbox", delay_s=settings.inbox_poll_minutes * 60)

    def _match(self, im) -> int | None:
        r = db.one("""SELECT c.project_supplier_id FROM conversations c JOIN project_suppliers ps ON ps.id=c.project_supplier_id
                      WHERE c.external_thread_id=%s AND ps.stage NOT IN ('discarded') ORDER BY c.id DESC LIMIT 1""", (im.thread_id,))
        if r:
            return r["project_supplier_id"]
        key = im.supplier_external_id.strip().lower()
        r = db.one("""SELECT ps.id FROM project_suppliers ps JOIN suppliers s ON s.id=ps.supplier_id
                      WHERE ps.stage IN ('contacted','replied','negotiating')
                        AND (LOWER(s.contact_email)=%s OR LOWER(s.external_id)=%s OR LOWER(s.name)=%s
                             OR (CHAR_LENGTH(%s)>=6 AND LOWER(s.name) LIKE CONCAT('%%',%s,'%%')))
                      ORDER BY ps.updated_at DESC LIMIT 1""", (key, key, key, key, key))
        return r["id"] if r else None

    def _save_attachments(self, ps_id, mid, im):
        import hashlib
        import mimetypes
        dest = os.path.join(settings.storage_dir, "attachments", str(ps_id))
        files = list(im.attachment_files)
        for u in im.attachment_urls[:10]:
            fn = getattr(self.connector, "download", None)
            if fn:
                try:
                    f = fn(u, dest)
                    if f:
                        files.append(f)
                except Exception as e:
                    log.warning("descarga de adjunto falló: %s", e)
        for f in files:
            with open(f, "rb") as fh:
                sha = hashlib.sha256(fh.read()).hexdigest()
            mime = mimetypes.guess_type(f)[0] or "application/octet-stream"
            low = f.lower()
            kind = ("photo" if mime.startswith("image/") else
                    "certificate" if any(k in low for k in ("cert", "ce_", "rohs", "iso", "test")) else
                    "datasheet" if any(k in low for k in ("spec", "datasheet", "tds", "manual")) else
                    "quote" if any(k in low for k in ("quot", "price", "pi")) else
                    "catalog" if "catalog" in low else "other")
            db.execute("""INSERT INTO attachments (project_supplier_id, message_id, kind, file_path, original_name, mime_type, sha256)
                          VALUES (%s,%s,%s,%s,%s,%s,%s)""",
                       (ps_id, mid, kind, os.path.relpath(f, settings.storage_dir), os.path.basename(f), mime, sha))

    # ---- extracción de cotizaciones del mensaje
    def extract_quotes(self, t):
        m = db.one("SELECT * FROM messages WHERE id=%s", (t["payload"]["message_id"],))
        ps = ps_row(t["project_supplier_id"])
        text = m["body_en"] or m["body_original"]
        data = llm.extract_quotes(text)
        n = 0
        for q in data.get("quotes", []):
            with db.tx() as cur:
                cur.execute("""UPDATE quotes SET is_current=0 WHERE project_supplier_id=%s AND incoterm=%s
                               AND COALESCE(qty_from,0)=COALESCE(%s,0)""", (ps["id"], q.get("incoterm") or "UNKNOWN", q.get("qty_from")))
                cur.execute("""INSERT INTO quotes (project_supplier_id, source_message_id, source, round_no, incoterm, port,
                                 unit_price, currency, qty_from, qty_to, moq, lead_time_days, sample_available, sample_cost,
                                 certifications, customization_notes, packaging_notes, payment_terms_text, valid_until,
                                 extraction_confidence)
                               VALUES (%s,%s,'extracted_ai',%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s)""",
                            (ps["id"], m["id"], ps["rounds_done"], (q.get("incoterm") or "UNKNOWN").upper(), q.get("port"),
                             q["unit_price"], (q.get("currency") or "USD").upper()[:3], q.get("qty_from"), q.get("qty_to"),
                             q.get("moq"), q.get("lead_time_days"), q.get("sample_available"), q.get("sample_cost"),
                             q.get("certifications"), q.get("customization_notes"), q.get("packaging_notes"),
                             q.get("payment_terms_text"), q.get("valid_until"), q.get("confidence")))
                db.audit("quote_extracted", "quotes", cur.lastrowid, {"evidence": q.get("evidence"), "message": m["id"]}, cur=cur)
            n += 1
        if data.get("skipped") == "no_openai_key":
            notify("Cotización por cargar manualmente", f"Sin OpenAI: revise el mensaje #{m['id']} de {ps['supplier_name']} "
                   "y cargue la cotización en el panel.", "action_required", f"/conversation.php?ps={ps['id']}")
            return
        if data.get("requests_commitment") or data.get("proposes_quality_change"):
            db.execute("UPDATE project_suppliers SET stage='offer_final', stop_reason='authorization_needed' WHERE id=%s", (ps["id"],))
            open_intervention(t, "authorization_needed",
                              f"{ps['supplier_name']} solicita un compromiso (pago/PI/contrato) o propone cambio de calidad "
                              f"(mensaje #{m['id']}). El agente se detuvo con este proveedor.")
            maybe_finalize(ps["project_id"])
            return
        if n:
            enqueue("calc_costs", ps["project_id"])
        enqueue("negotiate", ps["project_id"], ps["id"], delay_s=60)

    # ---- ronda de negociación
    def negotiate(self, t):
        p, ps = project(t["project_id"]), ps_row(t["project_supplier_id"])
        if ps["stage"] in ("stopped", "offer_final", "discarded") and not t["payload"].get("admin_renegotiate"):
            return
        # No negociar si hay un mensaje nuestro aún sin enviar/aprobar
        pend = db.one("""SELECT COUNT(*) n FROM messages m JOIN conversations c ON c.id=m.conversation_id
                         WHERE c.project_supplier_id=%s AND m.direction='out' AND m.status IN ('pending_approval','approved','draft')""",
                      (ps["id"],))
        if pend["n"]:
            return
        ctx = ctx_for(p, ps)
        if t["payload"].get("admin_renegotiate"):
            ctx.max_rounds = ctx.rounds_done + 1
        d = negotiation.decide(ctx)
        rid = db.execute("""INSERT INTO negotiation_rounds (project_supplier_id, round_no, decision, counter_price,
                              best_price_before, rationale) VALUES (%s,%s,%s,%s,%s,%s)""",
                         (ps["id"], ps["rounds_done"] + 1, f"{d.action}:{d.reason}", d.counter_price,
                          ctx.price_history[-1] if ctx.price_history else None,
                          db.dumps({"history": ctx.price_history, "competitive_argument": d.use_competitive_argument,
                                    "asks": d.asks})))
        db.audit("negotiation_decision", "negotiation_rounds", rid, {"action": d.action, "reason": d.reason})
        if d.action == "stop":
            stage = "offer_final" if d.reason in ("competitive_offer", "max_rounds", "authorization_needed") else "stopped"
            db.execute("UPDATE project_suppliers SET stage=%s, stop_reason=%s WHERE id=%s", (stage, d.reason, ps["id"]))
            if d.reason == "authorization_needed":
                open_intervention(t, "authorization_needed", f"{ps['supplier_name']}: requiere autorización del administrador.")
            maybe_finalize(p["id"])
            return
        if d.action == "counter":
            body = negotiation.counter_template(ctx, d, settings.buyer_company, settings.buyer_contact_name)
            db.execute("UPDATE project_suppliers SET stage='negotiating', rounds_done=rounds_done+1 WHERE id=%s", (ps["id"],))
            purpose = "negotiation_round"
        else:
            body = negotiation.ask_info_template(ctx, d, settings.buyer_company, settings.buyer_contact_name)
            purpose = "follow_up"
        mid, _ = draft_outgoing(t, p, ps, body, purpose, ps["rounds_done"] + (1 if d.action == "counter" else 0),
                                d.use_competitive_argument, self.connector.channel)
        db.execute("UPDATE negotiation_rounds SET our_message_id=%s WHERE id=%s", (mid, rid))

    # ---- costos de importación
    def calc_costs(self, t):
        p = project(t["project_id"])
        rows = db.query("SELECT * FROM cost_parameters WHERE scope IN ('global', %s, %s) ORDER BY FIELD(scope,'global',%s,%s)",
                        (f"hs:{p['hs_code']}", f"project:{p['id']}", f"hs:{p['hs_code']}", f"project:{p['id']}"))
        params = {}
        for r in rows:  # scopes más específicos sobrescriben
            params[r["param_key"]] = Param(r["param_key"], r["value"], r["unit"], r["kind"], r["source"], str(r["source_date"]))
        quotes = db.query("""SELECT q.*, s.name supplier_name, m.received_at msg_date FROM quotes q
                             JOIN project_suppliers ps ON ps.id=q.project_supplier_id JOIN suppliers s ON s.id=ps.supplier_id
                             LEFT JOIN messages m ON m.id=q.source_message_id
                             WHERE ps.project_id=%s AND q.is_current=1""", (p["id"],))
        for q in quotes:
            for qty in p["volumes"]:
                if (q["moq"] and qty < q["moq"]) or (q["qty_from"] and qty < q["qty_from"]) or (q["qty_to"] and qty > q["qty_to"]):
                    continue
                warn = []
                if q["currency"] != "USD":
                    warn.append(f"Cotización en {q['currency']}: no convertida; compare con cuidado.")
                qi = QuoteInput(unit_price=q["unit_price"], incoterm=q["incoterm"], qty=qty,
                                verified=bool(q["verified_by_admin"]),
                                source=f"Cotización #{q['id']} de {q['supplier_name']} ({'mensaje #'+str(q['source_message_id']) if q['source_message_id'] else 'carga manual'})",
                                source_date=str((q["msg_date"] or q["created_at"]).date()),
                                unit_volume_cbm=p["unit_volume_cbm"], unit_weight_kg=p["unit_weight_kg"])
                res = calculate(qi, params)
                out = res.as_dict()
                with db.tx() as cur:
                    cur.execute("DELETE FROM import_cost_estimates WHERE quote_id=%s AND qty=%s", (q["id"], qty))
                    cur.execute("""INSERT INTO import_cost_estimates (project_id, quote_id, qty, lines_json, total_landed,
                                     unit_landed, confirmed_share, warnings_json) VALUES (%s,%s,%s,%s,%s,%s,%s,%s)""",
                                (p["id"], q["id"], qty, db.dumps(out["lines"]), out["total_landed"], out["unit_landed"],
                                 out["confirmed_share"], db.dumps(warn + out["warnings"])))

    # ---- cierre: listo para revisión humana
    def finalize_project(self, t):
        p = project(t["project_id"])
        best = db.query("""SELECT s.name, e.qty, e.unit_landed, q.unit_price, q.incoterm FROM import_cost_estimates e
                           JOIN quotes q ON q.id=e.quote_id JOIN project_suppliers ps ON ps.id=q.project_supplier_id
                           JOIN suppliers s ON s.id=ps.supplier_id WHERE e.project_id=%s AND e.qty=%s
                           ORDER BY e.unit_landed LIMIT 3""", (p["id"], min(p["volumes"])))
        set_project_status(p["id"], "ready_for_review")
        lines = [f"- {b['name']}: {b['incoterm']} {b['unit_price']} USD → puesto en SCZ ≈ {b['unit_landed']} USD/u (qty {b['qty']})"
                 for b in best] or ["- No se obtuvieron cotizaciones con precio."]
        notify(f"Investigación lista para revisión: {p['title']}",
               "Mejores opciones (estimación):\n" + "\n".join(lines) +
               "\n\nNinguna compra fue realizada. Revise y decida en el panel.", "action_required", f"/project.php?id={p['id']}")

    def notify(self, t):
        pl = t["payload"]
        notify(pl.get("subject", "Aviso"), pl.get("body", ""), pl.get("level", "info"), pl.get("link"))


# ======================================================================== loop
def run_forever():
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s: %(message)s")
    h = Handlers()
    log.info("JARVIS Procurement worker %s iniciado (conector=%s, send_mode=%s)",
             settings.worker_id, settings.connector, settings.send_mode)
    last_hk = 0.0
    while True:
        try:
            if time.time() - last_hk > 60:
                housekeeping()
                last_hk = time.time()
            t = claim()
            if not t:
                time.sleep(settings.worker_idle_seconds)
                continue
            run_one(h, t)
        except KeyboardInterrupt:
            break
        except Exception:
            log.exception("error en el bucle principal")
            time.sleep(30)
    if h._connector:
        h._connector.close()


def run_one(h: Handlers, t: dict):
    fn = getattr(h, t["type"], None)
    log.info("tarea #%s %s (proyecto=%s ps=%s)", t["id"], t["type"], t["project_id"], t["project_supplier_id"])
    try:
        if fn is None:
            raise FeatureUnavailable(f"tipo de tarea desconocido {t['type']}")
        fn(t)
        if not t.get("_rescheduled"):
            finish(t, "done")
    except HumanInterventionRequired as e:
        db.execute("UPDATE tasks SET status='waiting_human', last_error=%s WHERE id=%s", (str(e), t["id"]))
        if t.get("project_id"):
            set_project_status(t["project_id"], "waiting_human")
        open_intervention(t, e.reason, e.details, e.screenshot_path)
    except FeatureUnavailable as e:
        finish(t, "failed", str(e))
        open_intervention(t, "platform_limit", str(e))
    except Exception as e:
        log.exception("tarea #%s falló", t["id"])
        finish(t, "failed", f"{e}\n{traceback.format_exc()[-1500:]}", retry_in=300 * t["attempts"])
