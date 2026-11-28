"""Acceso a MySQL (PyMySQL) + registro de auditoría append-only."""
from __future__ import annotations

import json
import threading
from contextlib import contextmanager
from datetime import date, datetime
from decimal import Decimal
from typing import Any, Iterator

from .config import settings

_local = threading.local()


def _json_default(o: Any):
    if isinstance(o, Decimal):
        return float(o)
    if isinstance(o, (datetime, date)):
        return o.isoformat()
    raise TypeError(f"no serializable: {type(o)}")


def dumps(obj: Any) -> str:
    return json.dumps(obj, ensure_ascii=False, default=_json_default)


def connect():
    import pymysql  # import diferido: los tests de lógica pura no lo requieren

    return pymysql.connect(
        host=settings.db_host, port=settings.db_port, user=settings.db_user,
        password=settings.db_password, database=settings.db_name,
        charset="utf8mb4", autocommit=False,
        cursorclass=pymysql.cursors.DictCursor,
    )


def conn():
    c = getattr(_local, "conn", None)
    if c is None or not c.open:
        c = connect()
        _local.conn = c
    else:
        try:
            c.ping()
        except Exception:
            c = connect()
            _local.conn = c
    return c


@contextmanager
def tx() -> Iterator[Any]:
    c = conn()
    cur = c.cursor()
    try:
        yield cur
        c.commit()
    except Exception:
        c.rollback()
        raise
    finally:
        cur.close()


def query(sql: str, params: tuple | list | None = None) -> list[dict]:
    with tx() as cur:
        cur.execute(sql, params or ())
        return list(cur.fetchall())


def one(sql: str, params: tuple | list | None = None) -> dict | None:
    rows = query(sql, params)
    return rows[0] if rows else None


def execute(sql: str, params: tuple | list | None = None) -> int:
    """Ejecuta y devuelve lastrowid (o filas afectadas si no hay insert)."""
    with tx() as cur:
        n = cur.execute(sql, params or ())
        return cur.lastrowid or n


def audit(action: str, entity: str | None = None, entity_id: Any = None,
          details: dict | None = None, actor: str = "agent", cur=None) -> None:
    sql = ("INSERT INTO audit_log (actor, actor_id, action, entity, entity_id, details_json) "
           "VALUES (%s,%s,%s,%s,%s,%s)")
    params = (actor, settings.worker_id if actor == "agent" else None, action, entity,
              None if entity_id is None else str(entity_id), dumps(details or {}))
    if cur is not None:
        cur.execute(sql, params)
    else:
        execute(sql, params)


def get_state(key: str, default: str | None = None) -> str | None:
    row = one("SELECT state_value FROM agent_state WHERE state_key=%s", (key,))
    return row["state_value"] if row else default


def set_state(key: str, value: str) -> None:
    execute("INSERT INTO agent_state (state_key, state_value) VALUES (%s,%s) "
            "ON DUPLICATE KEY UPDATE state_value=VALUES(state_value)", (key, value))
