"""Conector para la API oficial de Alibaba.com (Open Platform) — vía autorizada preferente.

Estado real (verificar con Alibaba): Alibaba.com Open Platform otorga APIs principalmente a
vendedores e ISV aprobados; el acceso a búsqueda de productos / mensajería del lado comprador
requiere una aplicación aprobada y permisos específicos. No existe en la documentación pública
una API general para que un comprador envíe consultas o negocie con proveedores.

Este conector queda preparado: cuando el propietario obtenga App Key/Secret y los permisos,
se implementan aquí los métodos con los endpoints concedidos. Mientras tanto, lanza
FeatureUnavailable con instrucciones, y el sistema ofrece las alternativas autorizadas:
  1. Conector 'email' (proveedores que entregan correo corporativo).
  2. Carga manual de cotizaciones en el panel (con adjuntos).
  3. Conector de navegador con aprobación humana de cada envío.
"""
from __future__ import annotations

import os
from datetime import datetime

from .base import Connector, FeatureUnavailable, InboundMessage, SendResult, SupplierListing

MSG = ("API oficial de Alibaba no configurada. Solicite acceso en https://openapi.alibaba.com/ "
       "(App Key, App Secret y permisos de buyer). Mientras tanto use PLATFORM_CONNECTOR=email o "
       "alibaba_browser con SEND_MODE=approval.")


class AlibabaOpenApiConnector(Connector):
    name = "alibaba_openapi"
    channel = "alibaba_message"

    def __init__(self):
        self.app_key = os.getenv("ALIBABA_APP_KEY")
        self.app_secret = os.getenv("ALIBABA_APP_SECRET")
        self.access_token = os.getenv("ALIBABA_ACCESS_TOKEN")
        if not (self.app_key and self.app_secret and self.access_token):
            raise FeatureUnavailable(MSG)

    def search_suppliers(self, query: str, limit: int) -> list[SupplierListing]:
        raise FeatureUnavailable("Implementar con el endpoint de búsqueda concedido a su App. " + MSG)

    def send_message(self, listing_ref: dict, body: str) -> SendResult:
        raise FeatureUnavailable("Implementar con el endpoint de mensajería concedido a su App. " + MSG)

    def fetch_new_messages(self, since: datetime | None) -> list[InboundMessage]:
        raise FeatureUnavailable(MSG)
