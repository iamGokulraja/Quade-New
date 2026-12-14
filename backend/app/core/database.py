import os
import socket
from pathlib import Path
from urllib.parse import parse_qsl, urlencode, urlparse, urlunparse

from sqlalchemy import create_engine, event
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine
from sqlalchemy.orm import Session, declarative_base, sessionmaker
from sqlalchemy.pool import NullPool

from app.core.config import settings

Base = declarative_base()

BACKEND_DIR = Path(__file__).resolve().parents[2]
_SQLITE_PATH = Path("/tmp/quade_connect.db") if os.getenv("VERCEL") else (BACKEND_DIR / "quade_connect.db")
DEFAULT_SQLITE_URL = f"sqlite:///{_SQLITE_PATH.as_posix()}"
DEFAULT_ASYNC_PG_URL = "postgresql+asyncpg://quade_user:quade_pass@localhost:5432/quade_db"


def _tcp_reachable(host: str, port: int, timeout: float = 0.2) -> bool:
    try:
        with socket.create_connection((host, port), timeout=timeout):
            return True
    except OSError:
        return False


def _is_pgbouncer_url(url: str) -> bool:
    """Detect Neon PgBouncer pooled endpoints (-pooler host or port 6543)."""
    parsed = urlparse(url)
    host = (parsed.hostname or "").lower()
    return (
        "-pooler" in host
        or parsed.port == 6543
        or os.getenv("USE_NULL_POOL", "").strip().lower() in ("1", "true", "yes")
    )


def _to_sync_url(url: str) -> str:
    if url.startswith("postgresql+asyncpg://"):
        return url.replace("postgresql+asyncpg://", "postgresql+psycopg2://", 1)
    if url.startswith("postgresql+psycopg://"):
        return url.replace("postgresql+psycopg://", "postgresql+psycopg2://", 1)
    if url.startswith("postgres://"):
        return url.replace("postgres://", "postgresql+psycopg2://", 1)
    if url.startswith("postgresql://"):
        return url.replace("postgresql://", "postgresql+psycopg2://", 1)
    return url


def _to_async_url(url: str) -> tuple[str, dict]:
    """Convert a Postgres URL (including Neon PgBouncer pooled URLs) for asyncpg compatibility."""
    connect_args: dict = {
        "timeout": 30,
        "statement_cache_size": 0,
        "prepared_statement_cache_size": 0,
    }
    if url.startswith("postgresql://"):
        url = url.replace("postgresql://", "postgresql+asyncpg://", 1)
    elif url.startswith("postgres://"):
        url = url.replace("postgres://", "postgresql+asyncpg://", 1)
    parsed = urlparse(url)
    if parsed.query:
        params = dict(parse_qsl(parsed.query))
        sslmode = params.pop("sslmode", None)
        params.pop("channel_binding", None)
        if sslmode and sslmode.lower() in ("require", "verify-ca", "verify-full"):
            connect_args["ssl"] = "require"
        url = urlunparse(parsed._replace(query=urlencode(params)))
    return url, connect_args


ENV_DATABASE_URL = os.getenv("DATABASE_URL", "").strip()
RAW_DATABASE_URL = ENV_DATABASE_URL or DEFAULT_ASYNC_PG_URL
SYNC_DATABASE_URL = _to_sync_url(RAW_DATABASE_URL)
USING_PGBOUNCER_NULLPOOL = False

# Primary PostgreSQL sync engine (NullPool when behind Neon PgBouncer to prevent double-pooling).
# Use SQLite fallback only during local development and tests.
try:
    if "postgresql" in SYNC_DATABASE_URL:
        parsed = urlparse(SYNC_DATABASE_URL)
        pg_host = parsed.hostname or settings.POSTGRES_SERVER
        pg_port = parsed.port or int(settings.POSTGRES_PORT)
        if not ENV_DATABASE_URL and not _tcp_reachable(pg_host, pg_port, timeout=0.2):
            raise ConnectionError("PostgreSQL port unreachable")

        if _is_pgbouncer_url(SYNC_DATABASE_URL):
            # NullPool opens a fresh connection per checkout, so pool_pre_ping would only add an extra SELECT 1 RTT
            engine = create_engine(
                SYNC_DATABASE_URL,
                poolclass=NullPool,
                connect_args={"connect_timeout": 15},
            )
            USING_PGBOUNCER_NULLPOOL = True
        else:
            engine = create_engine(
                SYNC_DATABASE_URL,
                pool_size=5,
                max_overflow=10,
                pool_pre_ping=True,
                pool_recycle=300,
                connect_args={"connect_timeout": 15},
            )
        # Skip eager startup probe on Vercel serverless to avoid cold-start cross-region RTT
        if not os.getenv("VERCEL"):
            with engine.connect():
                pass
    else:
        engine = create_engine(SYNC_DATABASE_URL, connect_args={"check_same_thread": False})
except Exception:
    if settings.APP_ENV.lower() == "production":
        raise
    engine = create_engine(DEFAULT_SQLITE_URL, connect_args={"check_same_thread": False})
    USING_PGBOUNCER_NULLPOOL = False

SessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=engine)

# Async PostgreSQL + pgvector engine (PgBouncer-safe: NullPool + statement_cache_size=0)
if "postgresql" in RAW_DATABASE_URL or RAW_DATABASE_URL.startswith("postgres://"):
    ASYNC_DATABASE_URL, _async_connect_args = _to_async_url(RAW_DATABASE_URL)
else:
    ASYNC_DATABASE_URL, _async_connect_args = DEFAULT_ASYNC_PG_URL, {
        "timeout": 30,
        "statement_cache_size": 0,
        "prepared_statement_cache_size": 0,
    }

async_engine = create_async_engine(
    ASYNC_DATABASE_URL,
    poolclass=NullPool,
    connect_args=_async_connect_args,
)


@event.listens_for(async_engine.sync_engine, "connect")
def _register_pgvector_codec(dbapi_connection, connection_record) -> None:
    """Register pgvector codec on every new asyncpg PostgreSQL connection."""
    try:
        from pgvector.asyncpg import register_vector

        if hasattr(dbapi_connection, "await_") and hasattr(dbapi_connection, "driver_connection"):
            dbapi_connection.await_(register_vector(dbapi_connection.driver_connection))
        else:
            register_vector(dbapi_connection)
    except Exception:
        pass


AsyncSessionLocal = async_sessionmaker(
    bind=async_engine,
    class_=AsyncSession,
    expire_on_commit=False,
)


def get_db():
    db: Session = SessionLocal()
    try:
        yield db
    finally:
        db.close()


async def get_async_db():
    async with AsyncSessionLocal() as session:
        yield session
