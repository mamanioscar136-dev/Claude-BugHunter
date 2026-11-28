"""Configuración del agente leída desde variables de entorno (ver .env.example)."""
from __future__ import annotations

import os
from dataclasses import dataclass, field


def _bool(name: str, default: bool = False) -> bool:
    v = os.getenv(name)
    if v is None:
        return default
    return v.strip().lower() in {"1", "true", "yes", "si", "sí", "on"}


def _int(name: str, default: int) -> int:
    try:
        return int(os.getenv(name, default))
    except ValueError:
        return default


@dataclass(frozen=True)
class Settings:
    db_host: str = field(default_factory=lambda: os.getenv("DB_HOST", "mysql"))
    db_port: int = field(default_factory=lambda: _int("DB_PORT", 3306))
    db_name: str = field(default_factory=lambda: os.getenv("DB_NAME", "jarvis_procurement"))
    db_user: str = field(default_factory=lambda: os.getenv("DB_USER", "jarvis"))
    db_password: str = field(default_factory=lambda: os.getenv("DB_PASSWORD", ""))

    openai_api_key: str = field(default_factory=lambda: os.getenv("OPENAI_API_KEY", ""))
    openai_model: str = field(default_factory=lambda: os.getenv("OPENAI_MODEL", "gpt-4.1-mini"))

    # Conector de plataforma: "alibaba_browser" | "alibaba_openapi" | "email" | "none"
    connector: str = field(default_factory=lambda: os.getenv("PLATFORM_CONNECTOR", "alibaba_browser"))
    # Modo de envío: "approval" (cada mensaje saliente espera aprobación en el panel) | "auto"
    send_mode: str = field(default_factory=lambda: os.getenv("SEND_MODE", "approval"))
    # El propietario debe aceptar explícitamente los términos de la plataforma para automatizar el navegador.
    browser_automation_acknowledged: bool = field(
        default_factory=lambda: _bool("ALIBABA_BROWSER_TOS_ACKNOWLEDGED", False))

    browser_profile_dir: str = field(default_factory=lambda: os.getenv("BROWSER_PROFILE_DIR", "/data/browser-profile"))
    browser_headless: bool = field(default_factory=lambda: _bool("BROWSER_HEADLESS", False))
    storage_dir: str = field(default_factory=lambda: os.getenv("STORAGE_DIR", "/data/storage"))
    selectors_file: str = field(default_factory=lambda: os.getenv(
        "ALIBABA_SELECTORS_FILE", os.path.join(os.path.dirname(__file__), "connectors", "alibaba_selectors.json")))

    # Límites de cortesía / seguridad operacional
    max_messages_per_day: int = field(default_factory=lambda: _int("MAX_MESSAGES_PER_DAY", 25))
    min_seconds_between_actions: int = field(default_factory=lambda: _int("MIN_SECONDS_BETWEEN_ACTIONS", 20))
    inbox_poll_minutes: int = field(default_factory=lambda: _int("INBOX_POLL_MINUTES", 30))
    worker_idle_seconds: int = field(default_factory=lambda: _int("WORKER_IDLE_SECONDS", 15))

    buyer_company: str = field(default_factory=lambda: os.getenv("BUYER_COMPANY_NAME", "our company"))
    buyer_contact_name: str = field(default_factory=lambda: os.getenv("BUYER_CONTACT_NAME", "Purchasing Team"))
    buyer_country: str = field(default_factory=lambda: os.getenv("BUYER_COUNTRY", "Bolivia"))

    # Notificaciones
    smtp_host: str = field(default_factory=lambda: os.getenv("SMTP_HOST", ""))
    smtp_port: int = field(default_factory=lambda: _int("SMTP_PORT", 587))
    smtp_user: str = field(default_factory=lambda: os.getenv("SMTP_USER", ""))
    smtp_password: str = field(default_factory=lambda: os.getenv("SMTP_PASSWORD", ""))
    notify_email_to: str = field(default_factory=lambda: os.getenv("NOTIFY_EMAIL_TO", ""))
    notify_webhook_url: str = field(default_factory=lambda: os.getenv("NOTIFY_WEBHOOK_URL", ""))
    telegram_bot_token: str = field(default_factory=lambda: os.getenv("TELEGRAM_BOT_TOKEN", ""))
    telegram_chat_id: str = field(default_factory=lambda: os.getenv("TELEGRAM_CHAT_ID", ""))
    panel_base_url: str = field(default_factory=lambda: os.getenv("PANEL_BASE_URL", "http://localhost:8080"))

    # Canal de correo (alternativa autorizada)
    imap_host: str = field(default_factory=lambda: os.getenv("IMAP_HOST", ""))
    imap_user: str = field(default_factory=lambda: os.getenv("IMAP_USER", ""))
    imap_password: str = field(default_factory=lambda: os.getenv("IMAP_PASSWORD", ""))

    worker_id: str = field(default_factory=lambda: os.getenv("WORKER_ID", os.getenv("HOSTNAME", "worker-1")))


settings = Settings()
