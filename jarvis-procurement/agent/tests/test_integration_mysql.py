"""Prueba de integración de extremo a extremo contra un MySQL real con el esquema cargado.

Se ejecuta solo si JP_IT_DB=1 (ver docs/INSTALACION_VPS.md §9). Usa un conector FALSO
(doble de prueba) que vive únicamente en tests/: nunca se usa en producción, y los datos
que genera se crean en una base de pruebas.
"""
import os
from datetime import datetime

import pytest

pytestmark = pytest.mark.skipif(os.getenv("JP_IT_DB") != "1", reason="requiere MySQL de prueba (JP_IT_DB=1)")

os.environ.setdefault("DB_HOST", "127.0.0.1")
os.environ.setdefault("DB_PORT", "3307")
os.environ.setdefault("DB_PASSWORD", "testpw")
os.environ["OPENAI_API_KEY"] = ""
os.environ["SEND_MODE"] = "approval"
os.environ["STORAGE_DIR"] = "/tmp/jp-it-storage"

from jarvis_procurement import db, worker  # noqa: E402
from jarvis_procurement.connectors.base import (Connector, HumanInterventionRequired, InboundMessage,  # noqa: E402
                                                SendResult, SupplierListing)


class FakeConnector(Connector):
    name, channel = "test_fake", "alibaba_message"

    def __init__(self):
        self.sent, self.inbox, self.raise_captcha = [], [], False

    def search_suppliers(self, query, limit):
        if self.raise_captcha:
            raise HumanInterventionRequired("captcha", "test captcha")
        return [SupplierListing(external_id=f"sup{i}", name=f"Test Supplier {i} Co", company_url=f"https://sup{i}.example",
                                product_url=f"https://p{i}.example", product_title="LED strip", supplier_type="manufacturer",
                                verified_flags=["Verified"] if i % 2 else [], years_on_platform=i, listed_price_min=3 + i * 0.2,
                                listed_moq=300) for i in range(1, 6)]

    def send_message(self, ref, body):
        self.sent.append((ref, body))
        return SendResult(thread_id=f"th-{ref['external_id']}", external_message_id=None, sent_at=datetime.utcnow())

    def fetch_new_messages(self, since):
        out, self.inbox = self.inbox, []
        return out


def drain(h, max_steps=200):
    for _ in range(max_steps):
        db.execute("UPDATE tasks SET run_after=UTC_TIMESTAMP() WHERE status='pending' AND type<>'poll_inbox'")
        t = worker.claim()
        if not t:
            return
        worker.run_one(h, t)


@pytest.fixture()
def env():
    tables = ["approvals", "import_cost_estimates", "negotiation_rounds", "attachments", "quotes", "messages", "conversations",
              "project_suppliers", "purchase_outcomes", "suppliers", "research_projects", "tasks", "human_interventions",
              "notifications", "agent_state", "admins"]
    with db.tx() as cur:
        cur.execute("SET FOREIGN_KEY_CHECKS=0")
        for t in tables:
            cur.execute(f"DELETE FROM {t}")
        cur.execute("SET FOREIGN_KEY_CHECKS=1")
    pid = db.execute("""INSERT INTO research_projects (title, product_query, volumes_json, target_unit_price, max_unit_price,
                         incoterms_json, unit_volume_cbm, max_suppliers, max_contacts, max_rounds, status)
                        VALUES ('IT','12V LED strip','[500,1000]',3.80,5.00,'["FOB"]',0.002,30,3,3,'queued')""")
    h = worker.Handlers()
    h._connector = FakeConnector()
    return pid, h


def test_full_flow(env):
    pid, h = env
    worker.enqueue("search", pid)
    drain(h)
    sups = db.query("SELECT * FROM project_suppliers WHERE project_id=%s ORDER BY score DESC", (pid,))
    assert len(sups) == 5
    assert sum(1 for s in sups if s["stage"] == "queued_contact") == 3
    pend = db.query("SELECT * FROM messages WHERE status='pending_approval'")
    assert len(pend) == 3 and not h.connector.sent           # nada sale sin aprobación
    assert all(worker.guardrails.NO_COMMITMENT_FOOTER in m["body_original"] for m in pend)

    # El admin aprueba un mensaje
    m = pend[0]
    db.execute("UPDATE messages SET status='approved' WHERE id=%s", (m["id"],))
    worker.enqueue("send_message", pid, None, {"message_id": m["id"]})
    drain(h)
    assert len(h.connector.sent) == 1
    ps_id = db.one("SELECT project_supplier_id FROM conversations WHERE id=%s", (m["conversation_id"],))["project_supplier_id"]
    assert db.one("SELECT stage FROM project_suppliers WHERE id=%s", (ps_id,))["stage"] == "contacted"

    # El proveedor responde (sin OpenAI → el admin carga la cotización manualmente)
    ext = db.one("SELECT s.external_id FROM project_suppliers ps JOIN suppliers s ON s.id=ps.supplier_id WHERE ps.id=%s", (ps_id,))["external_id"]
    h.connector.inbox = [InboundMessage(ext, f"th-{ext}", "m1", "Dear friend, FOB Ningbo USD 4.60/pc for 500 pcs, MOQ 500.",
                                        datetime.utcnow())]
    worker.enqueue("poll_inbox", pid)
    drain(h)
    assert db.one("SELECT stage FROM project_suppliers WHERE id=%s", (ps_id,))["stage"] == "replied"
    db.execute("""INSERT INTO quotes (project_supplier_id, source, verified_by_admin, incoterm, unit_price, currency, qty_from, moq)
                  VALUES (%s,'entered_admin',1,'FOB',4.60,'USD',500,500)""", (ps_id,))
    worker.enqueue("calc_costs", pid)
    worker.enqueue("negotiate", pid, ps_id)
    drain(h)
    counter = db.one("""SELECT m.* FROM messages m JOIN conversations c ON c.id=m.conversation_id
                        WHERE c.project_supplier_id=%s AND m.purpose='negotiation_round'""", (ps_id,))
    assert counter and counter["status"] == "pending_approval"
    assert "USD 4.05" in counter["body_original"]              # 4.60 * 0.88, dentro del máximo 5.00
    assert "more competitive quotations" not in counter["body_original"]   # no hay ofertas reales de otros
    est = db.query("SELECT * FROM import_cost_estimates WHERE project_id=%s", (pid,))
    assert {e["qty"] for e in est} == {500, 1000}
    assert all(e["unit_landed"] > 4.6 for e in est)

    # El admin edita el mensaje con un compromiso → bloqueado antes de enviar
    db.execute("UPDATE messages SET status='approved', body_original=CONCAT('We confirm the order. ', body_original) WHERE id=%s",
               (counter["id"],))
    worker.enqueue("send_message", pid, ps_id, {"message_id": counter["id"]})
    drain(h)
    assert db.one("SELECT status FROM messages WHERE id=%s", (counter["id"],))["status"] == "blocked"
    assert len(h.connector.sent) == 1
    assert db.one("SELECT COUNT(*) n FROM human_interventions WHERE reason='policy_block'")["n"] == 1

    # Mensaje con cambio de cuenta bancaria → riesgo de fraude
    h.connector.inbox = [InboundMessage(ext, f"th-{ext}", "m2", "Please note our new bank account for the deposit.", datetime.utcnow())]
    worker.enqueue("poll_inbox", pid)
    drain(h)
    assert db.one("SELECT COUNT(*) n FROM human_interventions WHERE reason='fraud_risk'")["n"] == 1

    # La auditoría es inmutable
    with pytest.raises(Exception):
        db.execute("DELETE FROM audit_log")


def test_captcha_suspends_task(env):
    pid, h = env
    h.connector.raise_captcha = True
    worker.enqueue("search", pid)
    drain(h)
    t = db.one("SELECT * FROM tasks WHERE type='search'")
    assert t["status"] == "waiting_human"
    assert db.one("SELECT status FROM research_projects WHERE id=%s", (pid,))["status"] == "waiting_human"
    assert db.one("SELECT COUNT(*) n FROM human_interventions WHERE reason='captcha' AND status='open'")["n"] == 1
