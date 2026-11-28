"""Conector Alibaba.com mediante Playwright con perfil de navegador PERSISTENTE.

Gestión de sesión:
  * El administrador inicia sesión UNA vez, él mismo, en el navegador del VPS
    (`python -m jarvis_procurement.cli login`, visible por noVNC a través de túnel SSH).
  * Las cookies quedan en BROWSER_PROFILE_DIR (volumen Docker con permisos 700).
    El agente nunca ve ni guarda la contraseña.

Lo que este conector NO hace, por diseño:
  * No resuelve ni evade CAPTCHA, MFA ni controles anti-bot. No usa "stealth", no falsea
    huellas del navegador, no rota IPs. Si aparece un control → HumanInterventionRequired.
  * No navega a páginas de pago, checkout, órdenes o contratos (bloqueo a nivel de red).
  * No hace clic en botones de compra / Trade Assurance order / "Start order".

Aviso de términos: los Términos de Uso de Alibaba.com restringen el acceso automatizado.
Por eso este conector requiere ALIBABA_BROWSER_TOS_ACKNOWLEDGED=true, aplica límites de ritmo
conservadores y, por defecto, cada mensaje saliente espera aprobación humana (SEND_MODE=approval).
"""
from __future__ import annotations

import hashlib
import json
import logging
import os
import re
import time
from datetime import datetime
from urllib.parse import quote_plus, urljoin

from ..config import settings
from ..guardrails import url_is_forbidden
from .base import (Connector, FeatureUnavailable, HumanInterventionRequired, InboundMessage,
                   SendResult, SupplierListing)

log = logging.getLogger(__name__)


def _num(text: str | None) -> float | None:
    if not text:
        return None
    m = re.search(r"([0-9]+(?:[.,][0-9]+)?)", text.replace(",", ""))
    return float(m.group(1)) if m else None


def _price_range(text: str | None) -> tuple[float | None, float | None]:
    if not text:
        return None, None
    nums = [float(x) for x in re.findall(r"[0-9]+(?:\.[0-9]+)?", text.replace(",", ""))]
    if not nums:
        return None, None
    return min(nums), max(nums)


class AlibabaBrowserConnector(Connector):
    name = "alibaba_browser"
    channel = "alibaba_message"

    def __init__(self, headless: bool | None = None):
        if not settings.browser_automation_acknowledged:
            raise FeatureUnavailable(
                "Automatización de navegador deshabilitada: el propietario debe revisar los Términos de "
                "Uso de Alibaba.com y fijar ALIBABA_BROWSER_TOS_ACKNOWLEDGED=true, o usar el conector "
                "'email' / carga manual. Ver docs/MANUAL.md §3.")
        with open(settings.selectors_file, encoding="utf-8") as f:
            self.sel = json.load(f)
        self.headless = settings.browser_headless if headless is None else headless
        self._pw = None
        self._ctx = None
        self._page = None
        self._last_action = 0.0

    # ------------------------------------------------------------------ sesión
    def _ensure(self):
        if self._page:
            return self._page
        from playwright.sync_api import sync_playwright

        os.makedirs(settings.browser_profile_dir, mode=0o700, exist_ok=True)
        self._pw = sync_playwright().start()
        self._ctx = self._pw.chromium.launch_persistent_context(
            settings.browser_profile_dir, headless=self.headless,
            viewport={"width": 1366, "height": 900}, locale="en-US",
            accept_downloads=True)
        self._ctx.route("**/*", self._route_guard)
        self._page = self._ctx.pages[0] if self._ctx.pages else self._ctx.new_page()
        return self._page

    def _route_guard(self, route):
        url = route.request.url
        if route.request.is_navigation_request() and url_is_forbidden(url):
            log.error("BLOQUEADO: navegación a URL prohibida %s", url)
            return route.abort("blockedbyclient")
        return route.continue_()

    def _pace(self):
        wait = settings.min_seconds_between_actions - (time.time() - self._last_action)
        if wait > 0:
            time.sleep(wait)
        self._last_action = time.time()

    def _screenshot(self, tag: str) -> str | None:
        try:
            d = os.path.join(settings.storage_dir, "screenshots")
            os.makedirs(d, exist_ok=True)
            p = os.path.join(d, f"{datetime.utcnow():%Y%m%dT%H%M%S}_{tag}.png")
            self._page.screenshot(path=p, full_page=False)
            return os.path.relpath(p, settings.storage_dir)
        except Exception:
            return None

    def _check_controls(self):
        """Detecta login, CAPTCHA y MFA. Nunca intenta resolverlos."""
        page = self._page
        for reason, key in (("captcha", "captcha_markers"), ("mfa", "mfa_markers"), ("login_required", "login_markers")):
            for s in self.sel.get(key, []):
                try:
                    if page.locator(s).first.is_visible(timeout=500):
                        shot = self._screenshot(reason)
                        raise HumanInterventionRequired(
                            reason, f"Control detectado en {page.url} (selector {s}). "
                                    "Resuelva manualmente vía noVNC y marque la intervención como resuelta.", shot)
                except HumanInterventionRequired:
                    raise
                except Exception:
                    continue
        if url_is_forbidden(page.url):
            raise HumanInterventionRequired("unexpected_page", f"El navegador terminó en una URL prohibida: {page.url}")

    def goto(self, url: str):
        if url_is_forbidden(url):
            raise HumanInterventionRequired("policy_block", f"Navegación prohibida por política: {url}")
        page = self._ensure()
        self._pace()
        page.goto(url, wait_until="domcontentloaded", timeout=60000)
        page.wait_for_timeout(1500)
        self._check_controls()
        return page

    def interactive_login(self, timeout_s: int = 900):
        """Abre la página de login y espera a que el administrador inicie sesión manualmente."""
        page = self._ensure()
        page.goto("https://login.alibaba.com/", wait_until="domcontentloaded")
        log.info("Inicie sesión manualmente en la ventana del navegador (noVNC). Esperando…")
        deadline = time.time() + timeout_s
        while time.time() < deadline:
            time.sleep(5)
            try:
                page.goto(self.sel["message_center"]["url"], wait_until="domcontentloaded")
                page.wait_for_timeout(2000)
                self._check_controls()
                log.info("Sesión válida detectada. Perfil guardado en %s", settings.browser_profile_dir)
                return True
            except HumanInterventionRequired:
                page.goto("https://login.alibaba.com/", wait_until="domcontentloaded")
                continue
        return False

    # ---------------------------------------------------------------- búsqueda
    def search_suppliers(self, query: str, limit: int) -> list[SupplierListing]:
        limit = min(limit, 30)
        s = self.sel["search"]
        results: dict[str, SupplierListing] = {}
        page_no = 1
        while len(results) < limit and page_no <= 3:
            page = self.goto(self.sel["search_url"].format(query=quote_plus(query), page=page_no))
            cards = page.locator(s["card"])
            n = cards.count()
            if n == 0:
                shot = self._screenshot("no_results")
                raise HumanInterventionRequired(
                    "unexpected_page", f"No se encontraron tarjetas de producto con los selectores configurados "
                                       f"(página {page.url}). Revise alibaba_selectors.json.", shot)
            for i in range(n):
                if len(results) >= limit:
                    break
                card = cards.nth(i)
                listing = self._parse_card(card, page.url)
                if listing and listing.external_id not in results:
                    results[listing.external_id] = listing
            page_no += 1
        return list(results.values())

    def _text(self, card, selector) -> str | None:
        try:
            loc = card.locator(selector).first
            if loc.count() == 0:
                return None
            return (loc.inner_text(timeout=1000) or "").strip() or None
        except Exception:
            return None

    def _href(self, card, selector, base) -> str | None:
        try:
            loc = card.locator(selector).first
            if loc.count() == 0:
                return None
            h = loc.get_attribute("href", timeout=1000)
            return urljoin(base, h) if h else None
        except Exception:
            return None

    def _parse_card(self, card, base) -> SupplierListing | None:
        s = self.sel["search"]
        product_url = self._href(card, s["product_link"], base)
        company_url = self._href(card, s["company_link"], base)
        company_name = self._text(card, s["company_link"])
        if not (company_url or company_name):
            return None
        m = re.search(r"//([a-z0-9-]+)\.en\.alibaba\.com", company_url or "")
        ext = m.group(1) if m else hashlib.sha1((company_url or company_name).encode()).hexdigest()[:16]
        pmin, pmax = _price_range(self._text(card, s["price"]))
        moq_txt = self._text(card, s["moq"])
        verified = []
        try:
            if card.locator(s["verified_badge"]).count() > 0:
                verified.append("Verified (badge visible en búsqueda)")
        except Exception:
            pass
        years = _num(self._text(card, s["years"]))
        title_text = (self._text(card, s["title"]) or "")
        stype = "manufacturer" if re.search(r"manufactur|factory", (company_name or "") + title_text, re.I) else "unknown"
        return SupplierListing(
            external_id=ext, name=company_name or ext, company_url=company_url, product_url=product_url,
            product_title=title_text or None, country=self._text(card, s["country"]),
            supplier_type=stype, verified_flags=verified,
            years_on_platform=int(years) if years else None,
            rating=_num(self._text(card, s["rating"])),
            listed_price_min=pmin, listed_price_max=pmax,
            listed_moq=int(_num(moq_txt)) if _num(moq_txt) else None,
            listed_moq_unit=(re.sub(r"[0-9.,\s]+", " ", moq_txt or "").strip() or None))

    # ---------------------------------------------------------------- mensajes
    def send_message(self, listing_ref: dict, body: str) -> SendResult:
        c = self.sel["contact"]
        target = listing_ref.get("product_url") or listing_ref.get("company_url")
        if not target:
            raise FeatureUnavailable("El proveedor no tiene URL de producto/empresa para contactarlo.")
        page = self.goto(target)
        btn = page.locator(c["contact_button"]).first
        if btn.count() == 0:
            raise HumanInterventionRequired("unexpected_page", f"No se encontró botón 'Contact supplier' en {page.url}",
                                            self._screenshot("no_contact_btn"))
        self._pace()
        try:
            # El formulario puede abrirse en una pestaña nueva o en la misma.
            with self._ctx.expect_page(timeout=8000) as newp:
                btn.click()
            self._page = newp.value
        except Exception:
            pass  # misma pestaña
        page = self._page
        page.wait_for_load_state("domcontentloaded")
        self._check_controls()
        ta = page.locator(c["message_textarea"]).first
        if ta.count() == 0:
            raise HumanInterventionRequired("unexpected_page", f"No se encontró el formulario de consulta en {page.url}",
                                            self._screenshot("no_textarea"))
        ta.fill(body)
        self._pace()
        send = page.locator(c["send_button"]).first
        if send.count() == 0:
            raise HumanInterventionRequired("unexpected_page", "No se encontró el botón de envío.",
                                            self._screenshot("no_send"))
        send.click()
        page.wait_for_timeout(3000)
        self._check_controls()
        return SendResult(thread_id=listing_ref.get("thread_id"), external_message_id=None, sent_at=datetime.utcnow())

    def fetch_new_messages(self, since: datetime | None) -> list[InboundMessage]:
        mc = self.sel["message_center"]
        page = self.goto(mc["url"])
        out: list[InboundMessage] = []
        items = page.locator(mc["conversation_item"])
        n = items.count()
        for i in range(min(n, 40)):
            item = items.nth(i)
            try:
                if item.locator(mc["conversation_unread"]).count() == 0:
                    continue
                name = self._text(item, mc["conversation_name"]) or f"conv-{i}"
                thread_id = item.get_attribute("data-session-id") or hashlib.sha1(name.encode()).hexdigest()[:16]
                self._pace()
                item.click()
                page.wait_for_timeout(2000)
                self._check_controls()
                msgs = page.locator(mc["message_from_them"])
                for j in range(msgs.count()):
                    m = msgs.nth(j)
                    text = self._text(m, mc["message_text"]) or ""
                    if not text:
                        continue
                    mid = m.get_attribute("data-msg-id") or hashlib.sha256((thread_id + text).encode()).hexdigest()[:32]
                    urls = []
                    for a in m.locator(mc["attachment_link"]).all():
                        h = a.get_attribute("href") or a.get_attribute("src")
                        if h:
                            urls.append(urljoin(page.url, h))
                    out.append(InboundMessage(supplier_external_id=name, thread_id=thread_id,
                                              external_message_id=mid, body=text,
                                              received_at=datetime.utcnow(), attachment_urls=urls))
            except HumanInterventionRequired:
                raise
            except Exception as e:
                log.warning("Error leyendo conversación %s: %s", i, e)
        return out

    def download(self, url: str, dest_dir: str) -> str | None:
        """Descarga un adjunto usando la sesión del navegador (solo dominios de Alibaba)."""
        if not re.match(r"https://([a-z0-9-]+\.)*(alibaba|alicdn|aliexpress)\.com/", url):
            log.warning("Adjunto fuera de dominios Alibaba ignorado: %s", url)
            return None
        self._ensure()
        self._pace()
        r = self._ctx.request.get(url, timeout=60000)
        if not r.ok:
            return None
        data = r.body()
        if len(data) > 25 * 1024 * 1024:
            return None
        os.makedirs(dest_dir, exist_ok=True)
        name = re.sub(r"[^A-Za-z0-9._-]", "_", url.split("?")[0].rsplit("/", 1)[-1])[:80] or "file"
        path = os.path.join(dest_dir, f"{hashlib.sha256(data).hexdigest()[:12]}_{name}")
        with open(path, "wb") as f:
            f.write(data)
        return path

    def submit_rfq(self, title: str, body: str, qty: int) -> SendResult:
        # El formulario RFQ de Alibaba ("Request for Quotation") cambia a menudo y suele exigir
        # verificación adicional. No se automatiza: se genera el texto para que el admin lo publique.
        raise FeatureUnavailable(
            "Publicación de RFQ no automatizada. El panel ofrece el texto RFQ listo para copiar en "
            "https://rfq.alibaba.com/ y luego las respuestas llegan al Message Center, que el agente sí lee.")

    def close(self):
        try:
            if self._ctx:
                self._ctx.close()
            if self._pw:
                self._pw.stop()
        finally:
            self._ctx = self._pw = self._page = None
