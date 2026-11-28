"""Interfaz común de conectores de plataforma.

Un conector solo expone operaciones de INVESTIGACIÓN y MENSAJERÍA.
Deliberadamente NO existen métodos para comprar, pagar, aceptar PI o confirmar órdenes.
"""
from __future__ import annotations

from abc import ABC, abstractmethod
from dataclasses import dataclass, field
from datetime import datetime


class HumanInterventionRequired(Exception):
    """CAPTCHA, login, MFA, página inesperada o límite de la plataforma.
    La tarea se suspende y se notifica al administrador. Nunca se intenta evadir."""

    def __init__(self, reason: str, details: str, screenshot_path: str | None = None):
        super().__init__(f"{reason}: {details}")
        self.reason = reason
        self.details = details
        self.screenshot_path = screenshot_path


class FeatureUnavailable(Exception):
    """La función no está disponible por restricciones de la plataforma o de credenciales."""


@dataclass
class SupplierListing:
    external_id: str
    name: str
    company_url: str | None
    product_url: str | None
    product_title: str | None
    country: str | None = None
    province: str | None = None
    supplier_type: str = "unknown"
    verified_flags: list[str] = field(default_factory=list)
    years_on_platform: int | None = None
    response_rate_pct: float | None = None
    rating: float | None = None
    listed_price_min: float | None = None
    listed_price_max: float | None = None
    listed_moq: int | None = None
    listed_moq_unit: str | None = None
    captured_at: datetime = field(default_factory=datetime.utcnow)


@dataclass
class InboundMessage:
    supplier_external_id: str
    thread_id: str
    external_message_id: str
    body: str
    received_at: datetime
    attachment_urls: list[str] = field(default_factory=list)
    attachment_files: list[str] = field(default_factory=list)  # rutas locales ya descargadas


@dataclass
class SendResult:
    thread_id: str | None
    external_message_id: str | None
    sent_at: datetime


class Connector(ABC):
    name = "base"
    channel = "manual"

    @abstractmethod
    def search_suppliers(self, query: str, limit: int) -> list[SupplierListing]: ...

    @abstractmethod
    def send_message(self, listing_ref: dict, body: str) -> SendResult:
        """listing_ref: {'external_id','product_url','company_url','thread_id','email'}"""

    @abstractmethod
    def fetch_new_messages(self, since: datetime | None) -> list[InboundMessage]: ...

    def submit_rfq(self, title: str, body: str, qty: int) -> SendResult:
        raise FeatureUnavailable("Este conector no permite publicar RFQ.")

    def close(self) -> None:
        pass
