from decimal import Decimal as D

import pytest

from jarvis_procurement import guardrails as g
from jarvis_procurement import negotiation as n
from jarvis_procurement.import_cost import Param, QuoteInput, calculate
from jarvis_procurement.scoring import ComparableQuote, SupplierSignals, compare, score_supplier

F = g.NO_COMMITMENT_FOOTER


# ----------------------------------------------------------------- guardrails
@pytest.mark.parametrize("text", [
    "We confirm the order for 1000 pcs.",
    "Please go ahead with the order.",
    "We will pay the deposit tomorrow.",
    "The deposit has been paid.",
    "We accept your proforma invoice.",
    "We agree to the contract terms.",
    "Please update the bank account to the new one.",
    "We will definitely order 5000 pcs next month.",
    "We accept the change of material thickness.",
    "You can start mass production.",
])
def test_commitments_blocked(text):
    r = g.check_outgoing(text + "\n\n" + F, max_unit_price=D("10"))
    assert not r.allowed, text


@pytest.mark.parametrize("text", [
    "Could you please quote 500, 1000 and 3000 pcs FOB Ningbo?",
    "What payment terms do you usually accept?",
    "Would it be possible to reach USD 4.20 per unit?",
    "Please send photos, the datasheet and certifications.",
])
def test_legit_messages_allowed(text):
    r = g.check_outgoing(text + "\n\n" + F, max_unit_price=D("5"))
    assert r.allowed, r.violations


def test_price_above_limit_blocked():
    r = g.check_outgoing("Can you do USD 6.50 per unit?\n\n" + F, max_unit_price=D("5"))
    assert any(v["rule"] == "price_above_owner_limit" for v in r.violations)


def test_footer_required():
    assert not g.check_outgoing("Hello, please quote.", max_unit_price=D("5")).allowed


def test_fabricated_competitor_blocked_unless_real():
    t = "We have received more competitive quotations for comparable specifications.\n\n" + F
    assert not g.check_outgoing(t, max_unit_price=D("5"), competitor_offer_exists=False).allowed
    assert g.check_outgoing(t, max_unit_price=D("5"), competitor_offer_exists=True).allowed


def test_other_supplier_name_never_revealed():
    t = "Ningbo Bright Lighting Co offered a lower price.\n\n" + F
    r = g.check_outgoing(t, max_unit_price=D("5"), other_supplier_names=["Ningbo Bright Lighting Co"],
                         competitor_offer_exists=True)
    assert any(v["rule"] == "reveals_other_supplier" for v in r.violations)


def test_inbound_risks():
    flags = {f["risk"] for f in g.scan_incoming("Dear, our company has a new bank account, please pay the deposit.")}
    assert {"bank_account_change", "payment_request"} <= flags
    assert "bank_account_change" in {f["risk"] for f in g.scan_incoming("我们的银行账户变更了")}
    assert "bank_account_change" in {f["risk"] for f in g.scan_incoming("请使用新的银行账户")}


def test_forbidden_urls():
    assert g.url_is_forbidden("https://trade.alibaba.com/order/confirm?id=1")
    assert g.url_is_forbidden("https://www.alibaba.com/checkout/pay")
    assert not g.url_is_forbidden("https://www.alibaba.com/trade/search?SearchText=led")


# ----------------------------------------------------------------- negotiation
def ctx(**kw):
    base = dict(product="LED strip", volumes=[500, 1000], incoterms=["FOB"], max_unit_price=D("5.00"),
                target_unit_price=D("3.80"), max_rounds=3, rounds_done=0, price_history=[D("4.60")])
    base.update(kw)
    return n.NegotiationContext(**base)


def test_counter_never_above_max_nor_below_target():
    d = n.decide(ctx(price_history=[D("6.00")]))
    assert d.action == "counter" and d.counter_price <= D("5.00")
    d = n.decide(ctx(price_history=[D("3.90")]))
    assert d.action == "counter" and d.counter_price >= D("3.80")


def test_stop_conditions():
    assert n.decide(ctx(price_history=[D("3.70")])).reason == "competitive_offer"
    assert n.decide(ctx(rounds_done=3)).reason == "max_rounds"
    assert n.decide(ctx(price_history=[D("4.6"), D("4.6"), D("4.6")], rounds_done=2)).reason == "no_movement"
    assert n.decide(ctx(supplier_requested_commitment=True)).reason == "authorization_needed"


def test_competitive_argument_only_with_real_lower_offer():
    assert not n.decide(ctx(best_competing_price=None)).use_competitive_argument
    assert not n.decide(ctx(best_competing_price=D("4.90"))).use_competitive_argument
    assert n.decide(ctx(best_competing_price=D("4.10"))).use_competitive_argument


def test_templates_pass_guardrails():
    c = ctx(best_competing_price=D("4.10"), missing_info=["photos", "samples"])
    d = n.decide(c)
    msg = n.counter_template(c, d, "ACME SRL", "Ana")
    assert g.check_outgoing(msg, max_unit_price=c.max_unit_price, competitor_offer_exists=True).allowed
    rfq = n.initial_rfq_template(c, "ACME SRL", "Ana", "Bolivia", "5 m, 12V, IP65")
    r = g.check_outgoing(rfq, max_unit_price=c.max_unit_price, competitor_offer_exists=False)
    assert r.allowed, r.violations


# ----------------------------------------------------------------- import cost
def params(kind="estimated"):
    vals = {"sea_freight_per_cbm": "100", "insurance_pct": "0.5", "port_charges_arica": "180",
            "land_freight_arica_border": "0", "land_freight_border_scz": "450", "ga_rate_pct": "10",
            "iva_nominal_pct": "13", "ice_rate_pct": "0", "customs_broker_pct": "1", "customs_broker_min": "150",
            "storage_and_misc": "120", "bank_transfer_pct": "1", "origin_charges_exw": "150", "fx_bob_per_usd": "6.96"}
    return {k: Param(k, D(v), "x", kind, "test", "2026-11-28") for k, v in vals.items()}


def test_import_cost_fob():
    q = QuoteInput(D("4.00"), "FOB", 1000, True, "cot #1", "2026-11-20", unit_volume_cbm=D("0.002"))
    r = calculate(q, params())
    # FOB 4000 + flete 2CBM*100=200 + seguro 0.5%*4200=21 + puerto 180 → CIF frontera 4401
    assert r.customs_base_cif == D("4401.000")
    ga = D("440.1")
    iva = (D("4401") + ga) * (D("0.13") / D("0.87"))
    total = D("4401") + ga + iva + D("150") + D("120") + D("450") + D("40")
    assert abs(r.total - total) < D("0.01")
    assert abs(r.unit - total / 1000) < D("0.0001")
    assert D(0) < r.confirmed_share < D(1)
    assert any("estimad" in w.lower() for w in r.warnings)


def test_import_cost_cif_and_unverified():
    q = QuoteInput(D("4.00"), "CIF", 1000, False, "cot #2", "2026-11-20")
    r = calculate(q, params("confirmed"))
    concepts = {ln.concept: ln for ln in r.lines}
    assert concepts["Flete internacional"].amount == 0
    assert concepts["Seguro de carga"].amount == 0
    assert concepts["Mercadería (CIF 4 x 1000)"].status == "estimated"


def test_import_cost_missing_param():
    p = params()
    del p["ga_rate_pct"]
    with pytest.raises(ValueError):
        calculate(QuoteInput(D("1"), "FOB", 10, True, "x", "x"), p)


# ----------------------------------------------------------------- scoring
def test_scoring_and_memory_discard():
    good = score_supplier(SupplierSignals("manufacturer", True, True, 8, 95, 4.8, D("3.5"), 300), D("5"), 500)[0]
    weak = score_supplier(SupplierSignals("trading_company", False, False, 1, 50, 3.0, D("6"), 2000), D("5"), 500)[0]
    assert good > weak
    assert score_supplier(SupplierSignals(previously_discarded=True), D("5"), 500)[0] == 0


def test_compare_equivalence():
    qs = [ComparableQuote(1, "A", "FOB", D("4.0"), None, None, 1000, D("6.1"), 30, True),
          ComparableQuote(2, "B", "FOB", D("4.2"), None, None, 300, D("6.0"), 25, False),
          ComparableQuote(3, "C", "EXW", D("3.0"), None, None, 5000, None, 20, False)]
    res = compare(qs, 500)
    assert [r["quote_id"] for r in res] == [2]   # A y C no aplican (MOQ)
    res = compare(qs, 1000)
    assert [r["quote_id"] for r in res] == [2, 1]
