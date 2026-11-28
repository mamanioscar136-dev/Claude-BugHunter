from __future__ import annotations

from .base import Connector, FeatureUnavailable


def get_connector(name: str) -> Connector:
    if name == "alibaba_browser":
        from .alibaba_browser import AlibabaBrowserConnector
        return AlibabaBrowserConnector()
    if name == "alibaba_openapi":
        from .alibaba_openapi import AlibabaOpenApiConnector
        return AlibabaOpenApiConnector()
    if name == "email":
        from .email_connector import EmailConnector
        return EmailConnector()
    raise FeatureUnavailable(f"Conector desconocido o deshabilitado: {name}")
