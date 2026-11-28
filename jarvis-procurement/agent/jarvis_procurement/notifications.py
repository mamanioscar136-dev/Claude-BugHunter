"""Notificaciones al administrador: tabla notifications + email SMTP + Telegram + webhook
(el webhook permite integrar ARUTNEV-GM PRO / OpenJarvis)."""
from __future__ import annotations

import json
import logging
import smtplib
import urllib.request
from email.message import EmailMessage

from . import db
from .config import settings

log = logging.getLogger(__name__)


def notify(subject: str, body: str, level: str = "info", link: str | None = None) -> None:
    nid = db.execute("INSERT INTO notifications (level, subject, body, link) VALUES (%s,%s,%s,%s)",
                     (level, subject[:255], body, link))
    ok = True
    full_link = f"{settings.panel_base_url}{link}" if link else ""
    text = f"[JARVIS Procurement] {subject}\n\n{body}\n{full_link}".strip()
    if settings.smtp_host and settings.notify_email_to:
        try:
            m = EmailMessage()
            m["From"], m["To"], m["Subject"] = settings.smtp_user, settings.notify_email_to, f"[JARVIS] {subject}"
            m.set_content(text)
            with smtplib.SMTP(settings.smtp_host, settings.smtp_port, timeout=30) as s:
                s.starttls()
                s.login(settings.smtp_user, settings.smtp_password)
                s.send_message(m)
        except Exception as e:
            ok = False
            log.warning("email de notificación falló: %s", e)
    if settings.telegram_bot_token and settings.telegram_chat_id:
        ok &= _post(f"https://api.telegram.org/bot{settings.telegram_bot_token}/sendMessage",
                    {"chat_id": settings.telegram_chat_id, "text": text[:4000]})
    if settings.notify_webhook_url:
        ok &= _post(settings.notify_webhook_url, {"event": "jarvis_procurement.notification", "level": level,
                                                   "subject": subject, "body": body, "link": full_link})
    db.execute("UPDATE notifications SET status=%s, sent_at=UTC_TIMESTAMP() WHERE id=%s",
               ("sent" if ok else "failed", nid))


def _post(url: str, payload: dict) -> bool:
    try:
        req = urllib.request.Request(url, data=json.dumps(payload).encode(), method="POST",
                                     headers={"Content-Type": "application/json"})
        with urllib.request.urlopen(req, timeout=20) as r:
            return 200 <= r.status < 300
    except Exception as e:
        log.warning("POST de notificación a %s falló: %s", url.split("?")[0][:60], e)
        return False
