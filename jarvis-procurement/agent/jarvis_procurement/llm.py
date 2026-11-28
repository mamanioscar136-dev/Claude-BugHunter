"""Cliente OpenAI: redacción, traducción y extracción estructurada de cotizaciones.

Si no hay OPENAI_API_KEY, las funciones degradan con elegancia:
  - redacción: se usan las plantillas deterministas
  - traducción: se deja vacía (el panel muestra el original)
  - extracción: no se crea ninguna cotización automática (el admin la carga a mano)
Nunca se inventan datos: la extracción exige citar el fragmento literal de origen.
"""
from __future__ import annotations

import json
import logging

from .config import settings

log = logging.getLogger(__name__)

_client = None


def available() -> bool:
    return bool(settings.openai_api_key)


def client():
    global _client
    if _client is None:
        from openai import OpenAI
        _client = OpenAI(api_key=settings.openai_api_key)
    return _client


def _chat(system: str, user: str, *, json_mode: bool = False, temperature: float = 0.2) -> str:
    kwargs = {}
    if json_mode:
        kwargs["response_format"] = {"type": "json_object"}
    r = client().chat.completions.create(
        model=settings.openai_model, temperature=temperature,
        messages=[{"role": "system", "content": system}, {"role": "user", "content": user}], **kwargs)
    return r.choices[0].message.content or ""


POLISH_SYSTEM = """You are a professional B2B purchasing assistant writing to a supplier on Alibaba.com.
Rewrite the DRAFT into clear, polite, professional English. HARD RULES (never break them):
- Keep every number, quantity and price EXACTLY as in the draft. Do not add new prices.
- Never confirm, place or promise an order. Never mention payments being made or deposits.
- Never accept terms, contracts, proforma invoices, or changes of material/quality.
- Never mention or invent other suppliers or competing offers beyond what the draft says.
- Never mention bank accounts.
- Keep the final 'Note:' paragraph verbatim and last.
Return only the message text."""


def polish_message(draft: str) -> str:
    """Mejora la redacción. El resultado vuelve a pasar por las barreras; si el LLM falla, se usa el borrador."""
    if not available():
        return draft
    try:
        out = _chat(POLISH_SYSTEM, draft, temperature=0.3).strip()
        return out or draft
    except Exception as e:  # la red o la API no deben detener al agente
        log.warning("polish_message falló, se usa plantilla: %s", e)
        return draft


def translate(text: str, target_lang: str) -> str | None:
    """target_lang: 'es' o 'en'. Admite chino, inglés u otros como origen."""
    if not available() or not text.strip():
        return None
    lang = {"es": "Spanish", "en": "English", "zh": "Simplified Chinese"}[target_lang]
    try:
        return _chat(f"Translate the user's text to {lang}. Preserve numbers, units, prices, "
                     "product codes and line breaks exactly. Output only the translation.", text).strip()
    except Exception as e:
        log.warning("translate falló: %s", e)
        return None


def detect_language(text: str) -> str:
    cjk = sum(1 for ch in text if "一" <= ch <= "鿿")
    return "zh" if cjk > max(5, len(text) * 0.1) else "en"


EXTRACT_SYSTEM = """You extract supplier quotation data from a single supplier message.
Return JSON: {"quotes":[{"incoterm":"FOB|EXW|CIF|CFR|DDP|DAP|FCA|UNKNOWN","port":str|null,
"unit_price":number,"currency":"USD|CNY|EUR|...","qty_from":int|null,"qty_to":int|null,"moq":int|null,
"lead_time_days":int|null,"sample_available":bool|null,"sample_cost":number|null,
"certifications":str|null,"customization_notes":str|null,"packaging_notes":str|null,
"payment_terms_text":str|null,"valid_until":"YYYY-MM-DD"|null,
"evidence":"exact substring of the message that states this price","confidence":0..1}],
"requests_commitment":bool, "proposes_quality_change":bool, "refuses_discount":bool}
RULES: Only include prices EXPLICITLY stated in the message. If no explicit price, return "quotes":[].
'evidence' must be copied verbatim from the message. Never guess or compute prices.
requests_commitment = supplier asks us to pay, deposit, sign, confirm order or accept a PI."""


def extract_quotes(message_text: str) -> dict:
    if not available():
        return {"quotes": [], "requests_commitment": False, "proposes_quality_change": False,
                "refuses_discount": False, "skipped": "no_openai_key"}
    try:
        raw = _chat(EXTRACT_SYSTEM, message_text, json_mode=True, temperature=0)
        data = json.loads(raw)
    except Exception as e:
        log.warning("extract_quotes falló: %s", e)
        return {"quotes": [], "requests_commitment": False, "proposes_quality_change": False,
                "refuses_discount": False, "error": str(e)}
    # Verificación anti-alucinación: la evidencia debe existir literalmente en el mensaje.
    norm_msg = " ".join(message_text.split())
    kept = []
    for q in data.get("quotes", []):
        ev = " ".join(str(q.get("evidence", "")).split())
        if ev and ev in norm_msg and q.get("unit_price"):
            kept.append(q)
        else:
            log.info("cotización descartada por evidencia no literal: %s", q)
    data["quotes"] = kept
    return data
