"""CLI del agente.

  python -m jarvis_procurement.cli worker   # bucle 24/7
  python -m jarvis_procurement.cli login    # el ADMIN inicia sesión en Alibaba (vía noVNC)
  python -m jarvis_procurement.cli check    # diagnóstico de configuración
  python -m jarvis_procurement.cli selftest-selectors "led strip"   # valida selectores (solo lectura)
"""
from __future__ import annotations

import argparse
import json
import logging
import sys


def main(argv=None):
    ap = argparse.ArgumentParser(prog="jarvis-procurement")
    sub = ap.add_subparsers(dest="cmd", required=True)
    sub.add_parser("worker")
    lp = sub.add_parser("login")
    lp.add_argument("--timeout", type=int, default=900)
    sub.add_parser("check")
    sp = sub.add_parser("selftest-selectors")
    sp.add_argument("query")
    a = ap.parse_args(argv)
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")

    if a.cmd == "worker":
        from .worker import run_forever
        run_forever()
    elif a.cmd == "login":
        from .connectors.alibaba_browser import AlibabaBrowserConnector
        c = AlibabaBrowserConnector(headless=False)
        ok = c.interactive_login(a.timeout)
        c.close()
        print("Sesión guardada." if ok else "Tiempo agotado sin sesión válida.")
        sys.exit(0 if ok else 1)
    elif a.cmd == "check":
        from . import db, llm
        from .config import settings
        report = {"connector": settings.connector, "send_mode": settings.send_mode,
                  "browser_tos_acknowledged": settings.browser_automation_acknowledged,
                  "openai_configured": llm.available()}
        try:
            report["db"] = "ok" if db.one("SELECT 1 ok")["ok"] == 1 else "error"
            report["open_interventions"] = db.one("SELECT COUNT(*) n FROM human_interventions WHERE status='open'")["n"]
            report["heartbeat"] = db.get_state("heartbeat")
        except Exception as e:
            report["db"] = f"error: {e}"
        print(json.dumps(report, indent=2, ensure_ascii=False, default=str))
    elif a.cmd == "selftest-selectors":
        from .connectors.alibaba_browser import AlibabaBrowserConnector
        c = AlibabaBrowserConnector()
        try:
            res = c.search_suppliers(a.query, 5)
            for r in res:
                print(json.dumps(r.__dict__, ensure_ascii=False, default=str))
        finally:
            c.close()


if __name__ == "__main__":
    main()
