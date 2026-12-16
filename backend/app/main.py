import asyncio
from contextlib import asynccontextmanager
import os
from datetime import date, datetime, timedelta, timezone
from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.middleware.gzip import GZipMiddleware
from fastapi.responses import JSONResponse
import sentry_sdk
from slowapi import _rate_limit_exceeded_handler
from slowapi.errors import RateLimitExceeded
from slowapi.middleware import SlowAPIMiddleware
from app.core.config import settings
from app.core.rate_limit import limiter
from app.core.tenancy import (
    clear_current_request_ip,
    clear_current_tenant_org_id,
    register_tenant_listeners,
    set_current_request_ip,
)
from app.core.database import engine, Base, SessionLocal
from app.core.security import get_password_hash
from app.models.user import User, UserRole
from app.models.workspace import Workspace
from app.models.board import Board
from app.models.group import Group
from app.models.item import Item
from app.models.column_value import ColumnValue
from app.models.channel import Channel
from app.models.message import Message
import app.models  # noqa: F401 - register all ORM models before create_all
from app.models.project import Customer, Project, ProjectMember, ProjectPriority, ProjectRole, ProjectStatus
from app.models.document import Document, DocumentVersion, UploadStatus
from app.models.rbac import Permission, Role, RolePermission, UserRoleAssignment
from app.models.operations import Drawing, DrawingRevision, RateHistory, WorkOrder
from app.api.v1.router import api_router

# Initialize global multi-tenant ORM filters
register_tenant_listeners()

# On Vercel serverless with external PostgreSQL (Neon), skip import-time DDL & seed queries
# to avoid 20-30s cold-start latency across regions; schema & seed already exist in Neon.
_SKIP_STARTUP_DDL = bool(os.getenv("VERCEL")) and bool(os.getenv("DATABASE_URL"))
if not _SKIP_STARTUP_DDL:
    Base.metadata.create_all(bind=engine)

def _ensure_phase9_columns() -> None:
    """Idempotently add Phase 9 columns (e.g., users.error_count) on existing databases."""
    from sqlalchemy import inspect as sa_inspect, text
    try:
        insp = sa_inspect(engine)
        if "users" in insp.get_table_names():
            cols = {c["name"] for c in insp.get_columns("users")}
            if "error_count" not in cols:
                with engine.begin() as conn:
                    conn.execute(text("ALTER TABLE users ADD COLUMN error_count INTEGER NOT NULL DEFAULT 0"))
    except Exception:
        pass

if not _SKIP_STARTUP_DDL:
    _ensure_phase9_columns()

def seed_initial_data():
    db = SessionLocal()
    try:
        # Check if admin exists
        admin = db.query(User).filter(User.email == "admin@quade.io").first()
        if not admin:
            admin = User(
                name="Marcus Vance",
                email="admin@quade.io",
                phone="+19876543210",
                password_hash=get_password_hash("admin123"),
                role=UserRole.ADMIN,
                is_verified=True
            )
            db.add(admin)
            db.commit()
            db.refresh(admin)

        # Seed default HR Portal account idempotently
        hr_user = db.query(User).filter(User.email == "hr@quade.io").first()
        if not hr_user:
            hr_user = User(
                name="Hannah HR",
                email="hr@quade.io",
                phone="+19876543211",
                password_hash=get_password_hash("hr123456"),
                role=UserRole.HR,
                employee_code="QC-HR-001",
                department="Human Resources",
                designation="HR Manager",
                is_verified=True,
                is_active=True,
            )
            db.add(hr_user)
            db.commit()
            db.refresh(hr_user)

        is_test_run = (
            os.getenv("TESTING", "").lower() in ("1", "true", "yes")
            or "quade_test_" in settings.SQLALCHEMY_DATABASE_URI
            or "test_" in settings.SQLALCHEMY_DATABASE_URI
        )
        if not is_test_run:
            _seed_phase1_demo_data(db, admin)
    finally:
        db.close()


def _seed_phase1_demo_data(db, admin: User) -> None:
    """Populate Phase 1 RBAC catalog and trade pay rates only (no demo projects or customers)."""
    # Seed RBAC roles & permissions idempotently
    role_specs = [
        ("ADMIN", "Platform administrator with full permissions", True),
        ("PROJECT_MANAGER", "Manages projects, approvals, teams, and schedules", True),
        ("TEAM_LEAD", "Leads assigned teams and manages work orders", True),
        ("HR", "Manages people operations, attendance, leave, and KPIs", True),
        ("QC_REVIEWER", "Inspects shop drawings and quality submittals", True),
        ("ENGINEER", "Employee handling engineering work orders and shop drawings", True),
        ("CLIENT", "External client scoped to shared customer projects", True),
    ]
    perm_specs = [
        ("project:create", "Create projects and customers"),
        ("project:read", "View authorized projects"),
        ("project:manage", "Update projects, transitions, and team members"),
        ("finance:view", "View contract value, budgets, and trade pay rates"),
        ("documents:upload", "Initialize and complete presigned S3 uploads"),
        ("documents:download", "Generate presigned download URLs"),
        ("work_order:manage", "Create and transition work orders"),
        ("drawing:manage", "Manage shop drawings and revisions"),
        ("box:oauth", "Manage Box OAuth 2.0 integration"),
    ]
    roles_by_name = {r.name: r for r in db.query(Role).all()}
    for name, desc, is_sys in role_specs:
        if name not in roles_by_name:
            role_obj = Role(name=name, description=desc, is_system=is_sys)
            db.add(role_obj)
            db.flush()
            roles_by_name[name] = role_obj

    perms_by_code = {p.code: p for p in db.query(Permission).all()}
    for code, desc in perm_specs:
        if code not in perms_by_code:
            p_obj = Permission(code=code, description=desc)
            db.add(p_obj)
            db.flush()
            perms_by_code[code] = p_obj

    if not db.query(RolePermission).first():
        admin_role = roles_by_name["ADMIN"]
        for p_obj in perms_by_code.values():
            db.add(RolePermission(role_id=admin_role.id, permission_id=p_obj.id))
        db.add(UserRoleAssignment(user_id=admin.id, role_id=admin_role.id))

    if not db.query(RateHistory).first():
        eff = date(2026, 1, 1)
        rates = [
            RateHistory(role_name="Project manager", hourly_rate=45.0, budget_hours=120.0, effective_from=eff, created_by=admin.id),
            RateHistory(role_name="Senior drafter", hourly_rate=38.0, budget_hours=80.0, effective_from=eff, created_by=admin.id),
            RateHistory(role_name="Cabinet maker", hourly_rate=35.0, budget_hours=160.0, effective_from=eff, created_by=admin.id),
            RateHistory(role_name="CNC operator", hourly_rate=32.0, budget_hours=64.0, effective_from=eff, created_by=admin.id),
            RateHistory(role_name="Field installer", hourly_rate=40.0, budget_hours=96.0, effective_from=eff, created_by=admin.id),
        ]
        db.add_all(rates)

    db.commit()

if not _SKIP_STARTUP_DDL:
    seed_initial_data()

if settings.SENTRY_DSN:
    sentry_sdk.init(
        dsn=settings.SENTRY_DSN,
        environment=settings.APP_ENV,
        traces_sample_rate=0.2,
    )

async def _nightly_kpi_scheduler_loop() -> None:
    """Phase 19 (Fix 5): Background end-of-day (23:55 IST) KPI recalculation scheduler."""
    ist = timezone(timedelta(hours=5, minutes=30))
    while True:
        try:
            now_ist = datetime.now(ist)
            next_run = now_ist.replace(hour=23, minute=55, second=0, microsecond=0)
            if next_run <= now_ist:
                next_run += timedelta(days=1)
            sleep_seconds = max(60.0, (next_run - now_ist).total_seconds())
            await asyncio.sleep(sleep_seconds)

            from app.api.v1.endpoints.hr_kpi import run_nightly_kpi_recalculation

            db = SessionLocal()
            try:
                run_nightly_kpi_recalculation(db)
            finally:
                db.close()
        except asyncio.CancelledError:
            break
        except Exception:
            await asyncio.sleep(300)


@asynccontextmanager
async def _app_lifespan(_app: FastAPI):
    is_test_or_serverless = (
        os.getenv("TESTING", "").lower() in ("1", "true", "yes")
        or bool(os.getenv("VERCEL"))
    )
    scheduler_task = None
    if not is_test_or_serverless:
        scheduler_task = asyncio.create_task(_nightly_kpi_scheduler_loop())
    try:
        yield
    finally:
        if scheduler_task is not None:
            scheduler_task.cancel()
            try:
                await scheduler_task
            except asyncio.CancelledError:
                pass


app = FastAPI(
    title=settings.PROJECT_NAME,
    version="1.0.0",
    description="QUADE CONNECT — Enterprise Local-First Work Management Platform API",
    lifespan=_app_lifespan,
)

app.state.limiter = limiter
app.add_exception_handler(RateLimitExceeded, _rate_limit_exceeded_handler)
app.add_middleware(SlowAPIMiddleware)
app.add_middleware(GZipMiddleware, minimum_size=1000)


@app.middleware("http")
async def _tenant_and_ip_context_middleware(request: Request, call_next):
    forwarded = request.headers.get("x-forwarded-for")
    client_ip = forwarded.split(",")[0].strip() if forwarded else (request.client.host if request.client else None)
    set_current_request_ip(client_ip)
    try:
        return await call_next(request)
    finally:
        clear_current_tenant_org_id()
        clear_current_request_ip()


@app.exception_handler(Exception)
async def global_exception_handler(request: Request, exc: Exception):
    """Log unhandled errors to Sentry without leaking internal stack traces."""
    sentry_sdk.capture_exception(exc)
    return JSONResponse(
        status_code=500,
        content={"detail": "Internal server error. Please contact support."},
    )

# CORS Middleware (explicit dev/prod origins only; no wildcards)
app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.BACKEND_CORS_ORIGINS,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

# Mount API v1 router
app.include_router(api_router, prefix=settings.API_V1_STR)

# Prometheus Metrics Instrumentation (/metrics)
try:
    from prometheus_fastapi_instrumentator import Instrumentator

    Instrumentator(
        should_group_status_codes=False,
        should_ignore_untemplated=True,
        excluded_handlers=["/metrics", "/health"],
    ).instrument(app).expose(app, endpoint="/metrics", include_in_schema=False)
except Exception:
    pass


@app.get("/health", tags=["System"])
def healthcheck():
    return {
        "status": "healthy",
        "service": settings.PROJECT_NAME,
        "environment": settings.APP_ENV,
        "api_version": "v1",
    }


@app.get("/health/detailed", tags=["System"])
def detailed_healthcheck():
    """Deep readiness check across PostgreSQL/DB, Redis, and AWS S3."""
    from sqlalchemy import text

    checks: dict[str, dict] = {}
    overall_ok = True
    degraded = False

    # 1. Database check
    db = SessionLocal()
    try:
        db.execute(text("SELECT 1"))
        pool = getattr(engine, "pool", None)
        pool_info = {}
        if pool is not None and hasattr(pool, "checkedout"):
            try:
                pool_info = {
                    "checked_out": pool.checkedout(),
                    "size": pool.size() if hasattr(pool, "size") else None,
                }
            except Exception:
                pool_info = {}
        checks["database"] = {"status": "healthy", **pool_info}
    except Exception as exc:
        overall_ok = False
        checks["database"] = {"status": "unhealthy", "error": str(exc)[:200]}
    finally:
        db.close()

    # 2. Redis check
    try:
        import redis as redis_lib

        r = redis_lib.Redis(
            host=settings.REDIS_HOST,
            port=settings.REDIS_PORT,
            socket_connect_timeout=1.5,
            socket_timeout=1.5,
        )
        r.ping()
        checks["redis"] = {"status": "healthy", "host": settings.REDIS_HOST, "port": settings.REDIS_PORT}
    except Exception as exc:
        degraded = True
        checks["redis"] = {"status": "degraded", "error": str(exc)[:160]}

    # 3. S3 check
    try:
        if settings.S3_ACCESS_KEY and settings.S3_SECRET_KEY and settings.S3_BUCKET:
            from app.services.s3_service import get_s3_client

            s3 = get_s3_client()
            if s3 is not None:
                s3.head_bucket(Bucket=settings.S3_BUCKET)
                checks["s3"] = {"status": "healthy", "bucket": settings.S3_BUCKET}
            else:
                degraded = True
                checks["s3"] = {"status": "degraded", "detail": "S3 client not initialized"}
        else:
            checks["s3"] = {"status": "local_fallback", "bucket": settings.S3_BUCKET}
    except Exception as exc:
        degraded = True
        checks["s3"] = {"status": "degraded", "error": str(exc)[:160]}

    status_label = "unhealthy" if not overall_ok else ("degraded" if degraded else "healthy")
    payload = {
        "status": status_label,
        "service": settings.PROJECT_NAME,
        "environment": settings.APP_ENV,
        "sentry_enabled": bool(settings.SENTRY_DSN),
        "checks": checks,
    }
    return JSONResponse(status_code=200 if overall_ok else 503, content=payload)


@app.get("/health/db", tags=["System"])
def health_db():
    """Run SELECT 1 against the active database and return round-trip latency in milliseconds."""
    import time
    from sqlalchemy import text
    from app.core.database import USING_PGBOUNCER_NULLPOOL, engine as db_engine

    t0 = time.perf_counter()
    db = SessionLocal()
    try:
        db.execute(text("SELECT 1"))
        latency_ms = round((time.perf_counter() - t0) * 1000.0, 2)
        return {
            "status": "healthy",
            "driver": db_engine.url.drivername,
            "poolclass": type(db_engine.pool).__name__,
            "pgbouncer_nullpool": USING_PGBOUNCER_NULLPOOL,
            "latency_ms": latency_ms,
        }
    except Exception as exc:
        latency_ms = round((time.perf_counter() - t0) * 1000.0, 2)
        return JSONResponse(
            status_code=503,
            content={
                "status": "unhealthy",
                "latency_ms": latency_ms,
                "error": str(exc)[:200],
            },
        )
    finally:
        db.close()

