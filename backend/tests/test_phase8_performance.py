"""
Phase 8 Verification Tests: Production Performance Hardening (PgBouncer NullPool, /health/db, Gunicorn config).
"""

import importlib.util
from pathlib import Path

from fastapi.testclient import TestClient
from sqlalchemy.pool import NullPool

from app.core.database import _is_pgbouncer_url, _to_async_url, async_engine
from app.main import app

client = TestClient(app)


def test_pgbouncer_nullpool_and_async_connect_args():
    assert _is_pgbouncer_url("postgresql://u:p@ep-bitter-river-pooler.ap-southeast-1.aws.neon.tech/neondb") is True
    assert _is_pgbouncer_url("postgresql://u:p@db.example.com:6543/app") is True
    assert _is_pgbouncer_url("postgresql://u:p@localhost:5432/quade_db") is False

    url, connect_args = _to_async_url(
        "postgresql://u:p@ep-bitter-river-pooler.ap-southeast-1.aws.neon.tech/neondb?sslmode=require&channel_binding=require"
    )
    assert url.startswith("postgresql+asyncpg://")
    assert connect_args["statement_cache_size"] == 0
    assert connect_args["prepared_statement_cache_size"] == 0
    assert connect_args["timeout"] == 30
    assert connect_args["ssl"] == "require"
    assert isinstance(async_engine.pool, NullPool)


def test_health_db_endpoint_returns_latency():
    r = client.get("/health/db")
    assert r.status_code == 200
    data = r.json()
    assert data["status"] == "healthy"
    assert isinstance(data["latency_ms"], (int, float))
    assert data["latency_ms"] >= 0


def test_gunicorn_conf_values():
    conf_path = Path(__file__).resolve().parents[1] / "gunicorn_conf.py"
    spec = importlib.util.spec_from_file_location("gunicorn_conf", conf_path)
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    assert mod.workers >= 2
    assert mod.worker_class == "uvicorn_worker.UvicornWorker"
    assert mod.bind == "0.0.0.0:8000"
    assert mod.timeout == 120
