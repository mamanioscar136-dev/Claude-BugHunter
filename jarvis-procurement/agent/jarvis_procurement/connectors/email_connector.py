"""Canal de correo electrónico (IMAP/SMTP) — alternativa autorizada.

Se usa con proveedores que facilitaron un correo corporativo (campo suppliers.contact_email).
No hace búsqueda de proveedores (eso lo hace otro conector o la carga manual).
"""
from __future__ import annotations

import email
import imaplib
import os
import smtplib
from datetime import datetime
from email.message import EmailMessage
from email.utils import make_msgid, parseaddr, parsedate_to_datetime

from ..config import settings
from .base import Connector, FeatureUnavailable, InboundMessage, SendResult, SupplierListing


class EmailConnector(Connector):
    name = "email"
    channel = "email"

    def __init__(self):
        if not (settings.imap_host and settings.imap_user and settings.smtp_host):
            raise FeatureUnavailable("Configure IMAP_HOST/IMAP_USER/IMAP_PASSWORD y SMTP_* para el canal email.")

    def search_suppliers(self, query: str, limit: int) -> list[SupplierListing]:
        raise FeatureUnavailable("El canal email no busca proveedores; cárguelos en el panel o use otro conector.")

    def send_message(self, listing_ref: dict, body: str) -> SendResult:
        to = listing_ref.get("email")
        if not to:
            raise FeatureUnavailable("El proveedor no tiene correo registrado.")
        msg = EmailMessage()
        msg["From"] = settings.smtp_user
        msg["To"] = to
        msg["Subject"] = listing_ref.get("subject") or "Request for quotation"
        mid = make_msgid(domain=settings.smtp_user.split("@")[-1] or "localhost")
        msg["Message-ID"] = mid
        if listing_ref.get("thread_id"):
            msg["In-Reply-To"] = listing_ref["thread_id"]
            msg["References"] = listing_ref["thread_id"]
        msg.set_content(body)
        with smtplib.SMTP(settings.smtp_host, settings.smtp_port, timeout=60) as s:
            s.starttls()
            s.login(settings.smtp_user, settings.smtp_password)
            s.send_message(msg)
        return SendResult(thread_id=listing_ref.get("thread_id") or mid, external_message_id=mid,
                          sent_at=datetime.utcnow())

    def fetch_new_messages(self, since: datetime | None) -> list[InboundMessage]:
        out: list[InboundMessage] = []
        with imaplib.IMAP4_SSL(settings.imap_host) as m:
            m.login(settings.imap_user, settings.imap_password)
            m.select("INBOX")
            _, data = m.search(None, "UNSEEN")
            for num in (data[0].split() if data and data[0] else [])[:100]:
                _, raw = m.fetch(num, "(RFC822)")
                msg = email.message_from_bytes(raw[0][1])
                frm = parseaddr(msg.get("From", ""))[1].lower()
                body, files = "", []
                dest = os.path.join(settings.storage_dir, "email", datetime.utcnow().strftime("%Y%m"))
                for part in msg.walk():
                    if part.get_content_maintype() == "multipart":
                        continue
                    fn = part.get_filename()
                    if fn:
                        payload = part.get_payload(decode=True) or b""
                        if len(payload) <= 25 * 1024 * 1024:
                            os.makedirs(dest, exist_ok=True)
                            safe = "".join(c if c.isalnum() or c in "._-" else "_" for c in fn)[:80]
                            p = os.path.join(dest, f"{num.decode()}_{safe}")
                            with open(p, "wb") as f:
                                f.write(payload)
                            files.append(p)
                    elif part.get_content_type() == "text/plain" and not body:
                        body = (part.get_payload(decode=True) or b"").decode(part.get_content_charset() or "utf-8", "replace")
                try:
                    received = parsedate_to_datetime(msg.get("Date"))
                except Exception:
                    received = datetime.utcnow()
                refs = (msg.get("References") or msg.get("In-Reply-To") or msg.get("Message-ID") or "").split()
                out.append(InboundMessage(supplier_external_id=frm, thread_id=refs[0] if refs else frm,
                                          external_message_id=msg.get("Message-ID") or f"imap-{num.decode()}",
                                          body=body, received_at=received, attachment_files=files))
        return out
