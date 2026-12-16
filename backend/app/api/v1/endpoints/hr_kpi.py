"""
Phase 3: 5-Component Automated KPI Engine (FastAPI + SQLAlchemy).
Weighted Formula (100 points total):
  1. Attendance (15%):    (Days Present / Expected Working Days) * 15
  2. On-Time (10%):       (Days Checked-In Before 08:30 AM IST / Days Present) * 10
  3. Task Delivery (30%): (Completed Work Orders On Time / Total Assigned Work Orders) * 30
  4. QC Quality (25%):    (QC Approved Drawings/Checks / Total QC Reviews) * 25
  5. Ownership (20%):     clamp((Worklogs + Time Logged + Task Comments) - QC Rework Penalty, 0, 20)

Endpoints:
  - GET  /api/v1/hr/kpi/my-score?month={m}&year={y}
  - GET  /api/v1/hr/kpi/team-scores?month={m}&year={y}
  - POST /api/v1/hr/kpi/lock
"""

import calendar
import json
import re
from datetime import date, datetime, timedelta, timezone
from typing import Any, Dict, List, Literal, Optional

from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException, Query, Request, status
from pydantic import BaseModel, Field
from sqlalchemy import or_
from sqlalchemy.orm import Session, selectinload

from app.api.v1.endpoints.auth import get_current_user
from app.core.audit import log_audit_event
from app.core.database import SessionLocal, get_db
from app.core.redis_client import redis_client
from app.dependencies.auth import _normalize_role, require_role
from app.models.hr_social import AttendanceLog, DailyWorklog, KpiScore, KpiSettings
from app.models.operations import InternalQCResult, TimeLog, WorkOrder, WorkOrderBreakdown
from app.models.user import User, UserRole
from app.models.project import Project

router = APIRouter(prefix="/hr/kpi", tags=["HR 5-Component KPI Engine"])

IST = timezone(timedelta(hours=5, minutes=30))
LATE_CUTOFF_MINUTES_IST = 8 * 60 + 30  # 08:30 AM IST
KPI_CACHE_TTL_SECONDS = 86400  # 24h; refreshed by nightly EOD batch job
_KPI_DIRTY_USER_IDS: set[str] = set()


def _kpi_cache_key(user_id: str, year: int, month: int) -> str:
    return f"kpi_score:{user_id}:{year}:{month}"


def invalidate_user_kpi_cache(
    user_id: Optional[str] = None,
    month: Optional[int] = None,
    year: Optional[int] = None,
    db: Optional[Session] = None,
) -> None:
    """Invalidate cached KPI score(s) in Redis and unlocked `kpi_scores` rows."""
    if user_id:
        _KPI_DIRTY_USER_IDS.add(user_id)
        if month is not None and year is not None:
            redis_client.delete(_kpi_cache_key(user_id, year, month))
        else:
            redis_client.delete_prefix(f"kpi_score:{user_id}:")
    else:
        redis_client.delete_prefix("kpi_score:")

    if db is not None:
        try:
            q = db.query(KpiScore).filter(KpiScore.is_locked == False)  # noqa: E712
            if user_id:
                q = q.filter(KpiScore.user_id == user_id)
            if month is not None and year is not None:
                q = q.filter(KpiScore.month == month, KpiScore.year == year)
            q.update({KpiScore.cached_payload_json: None}, synchronize_session=False)
        except Exception:
            pass


def _save_kpi_to_db_cache(
    db: Session,
    user_id: str,
    month: int,
    year: int,
    result: Dict[str, Any],
) -> None:
    """Persist computed KPI into `kpi_scores` (preserving `is_locked=True` if already frozen)."""
    try:
        now = datetime.now(timezone.utc)
        existing = (
            db.query(KpiScore)
            .filter(KpiScore.user_id == user_id, KpiScore.month == month, KpiScore.year == year)
            .first()
        )
        serialized = json.dumps(result)
        if existing is not None:
            if not existing.is_locked:
                existing.attendance_score = float(result["attendance_score"])
                existing.on_time_score = float(result["on_time_score"])
                existing.task_score = float(result["task_score"])
                existing.qc_score = float(result["qc_score"])
                existing.ownership_score = float(result["ownership_score"])
                existing.overall_score = float(result["overall_score"])
            existing.cached_payload_json = serialized
            existing.updated_at = now
        else:
            db.add(
                KpiScore(
                    user_id=user_id,
                    month=month,
                    year=year,
                    attendance_score=float(result["attendance_score"]),
                    on_time_score=float(result["on_time_score"]),
                    task_score=float(result["task_score"]),
                    qc_score=float(result["qc_score"]),
                    ownership_score=float(result["ownership_score"]),
                    overall_score=float(result["overall_score"]),
                    is_locked=False,
                    cached_payload_json=serialized,
                    updated_at=now,
                )
            )
        db.commit()
    except Exception:
        db.rollback()


def get_cached_or_calculate_kpi(
    db: Session,
    user: User,
    month: int,
    year: int,
    cfg: Optional[Dict[str, Any]] = None,
    use_cache: bool = True,
) -> Dict[str, Any]:
    """Return cached KPI from Redis or `kpi_scores` (locked or fresh within 24h), else compute & save."""
    cache_key = _kpi_cache_key(user.id, year, month)
    if use_cache:
        cached = redis_client.get_json(cache_key)
        if isinstance(cached, dict):
            return dict(cached)

        # Check `kpi_scores` DB cache (locked OR updated within 24 hours)
        try:
            db_row = (
                db.query(KpiScore)
                .filter(KpiScore.user_id == user.id, KpiScore.month == month, KpiScore.year == year)
                .first()
            )
            if db_row is not None and db_row.cached_payload_json:
                ref_dt = db_row.updated_at or db_row.created_at
                if ref_dt is not None and ref_dt.tzinfo is None:
                    ref_dt = ref_dt.replace(tzinfo=timezone.utc)
                is_fresh = bool(
                    ref_dt is not None
                    and (datetime.now(timezone.utc) - ref_dt).total_seconds() < KPI_CACHE_TTL_SECONDS
                )
                if db_row.is_locked or is_fresh:
                    parsed = json.loads(db_row.cached_payload_json)
                    if isinstance(parsed, dict):
                        redis_client.set_json(cache_key, parsed, expiry_seconds=KPI_CACHE_TTL_SECONDS)
                        return dict(parsed)
        except Exception:
            pass

    result = calculate_employee_kpi(db, user, month, year, cfg=cfg)
    _save_kpi_to_db_cache(db, user.id, month, year, result)
    redis_client.set_json(cache_key, result, expiry_seconds=KPI_CACHE_TTL_SECONDS)
    return dict(result)


def run_nightly_kpi_recalculation(
    db: Session,
    month: Optional[int] = None,
    year: Optional[int] = None,
    only_dirty: bool = False,
) -> Dict[str, Any]:
    """Nightly EOD batch job: recalculate KPI scores and warm the cache without blocking QC rejections."""
    today = datetime.now(IST).date()
    m = month or today.month
    y = year or today.year

    q = (
        db.query(User)
        .options(selectinload(User.manager), selectinload(User.team))
        .filter(User.is_active == True, User.role.in_(KPI_SCORE_ROLES))  # noqa: E712
    )
    if only_dirty:
        dirty_ids = list(_KPI_DIRTY_USER_IDS)
        if not dirty_ids:
            return {
                "month": m,
                "year": y,
                "recalculated_count": 0,
                "ran_at": datetime.now(timezone.utc).isoformat(),
            }
        q = q.filter(User.id.in_(dirty_ids))

    users = q.all()
    cfg_by_org: Dict[Optional[str], Dict[str, Any]] = {}
    recalculated = 0
    for u in users:
        if u.organization_id not in cfg_by_org:
            cfg_by_org[u.organization_id] = get_or_default_kpi_settings(db, u.organization_id)
        try:
            res = calculate_employee_kpi(db, u, m, y, cfg=cfg_by_org[u.organization_id])
            redis_client.set_json(_kpi_cache_key(u.id, y, m), res, expiry_seconds=KPI_CACHE_TTL_SECONDS)
            _KPI_DIRTY_USER_IDS.discard(u.id)
            recalculated += 1
        except Exception:
            continue

    if not only_dirty:
        _KPI_DIRTY_USER_IDS.clear()

    return {
        "month": m,
        "year": y,
        "recalculated_count": recalculated,
        "ran_at": datetime.now(timezone.utc).isoformat(),
    }

DEFAULT_KPI_SETTINGS: Dict[str, Any] = {
    "attendance_weight": 15.0,
    "on_time_weight": 10.0,
    "task_delivery_weight": 30.0,
    "qc_quality_weight": 25.0,
    "ownership_weight": 20.0,
    "late_cutoff_time": "08:30",
    "grace_minutes": 0,
    "working_days_mode": "mon_fri",
    "worklog_points": 0.5,
    "rework_penalty_points": 2.0,
    "grade_a_plus_min": 95.0,
    "grade_a_min": 85.0,
    "grade_b_min": 70.0,
    "grade_c_min": 50.0,
    "performance_excellent_min": 90.0,
    "performance_good_min": 75.0,
    "performance_average_min": 60.0,
    "performance_at_risk_min": 40.0,
}

KPI_SCORE_ROLES = tuple(role for role in UserRole if role not in {UserRole.ADMIN, UserRole.HR, UserRole.CLIENT})


def classify_kpi_score(score: float, cfg: Dict[str, Any]) -> Dict[str, str]:
    thresholds = (
        ("Excellent", "green", float(cfg.get("performance_excellent_min", 90.0))),
        ("Good", "blue", float(cfg.get("performance_good_min", 75.0))),
        ("Average", "yellow", float(cfg.get("performance_average_min", 60.0))),
        ("At Risk", "orange", float(cfg.get("performance_at_risk_min", 40.0))),
    )
    for label, color, threshold in thresholds:
        if score >= threshold:
            return {"classification": label, "classification_color": color}
    return {"classification": "Critical Risk", "classification_color": "red"}


def _eligible_for_kpi(user: User) -> bool:
    return user.is_active and user.role in KPI_SCORE_ROLES


def _month_before(month: int, year: int) -> tuple[int, int]:
    return (12, year - 1) if month == 1 else (month - 1, year)

_HHMM_RE = re.compile(r"^([01]\d|2[0-3]):([0-5]\d)$")


class KpiSettingsUpdatePayload(BaseModel):
    attendance_weight: float = Field(..., ge=0.0, le=100.0)
    on_time_weight: float = Field(..., ge=0.0, le=100.0)
    task_delivery_weight: float = Field(..., ge=0.0, le=100.0)
    qc_quality_weight: float = Field(..., ge=0.0, le=100.0)
    ownership_weight: float = Field(..., ge=0.0, le=100.0)
    late_cutoff_time: str = Field(default="08:30", min_length=5, max_length=5)
    grace_minutes: int = Field(default=0, ge=0, le=120)
    working_days_mode: Literal["mon_fri", "mon_sat"] = "mon_fri"
    worklog_points: float = Field(default=0.5, ge=0.0, le=10.0)
    rework_penalty_points: float = Field(default=2.0, ge=0.0, le=20.0)
    grade_a_plus_min: float = Field(default=95.0, ge=1.0, le=100.0)
    grade_a_min: float = Field(default=85.0, ge=1.0, le=100.0)
    grade_b_min: float = Field(default=70.0, ge=1.0, le=100.0)
    grade_c_min: float = Field(default=50.0, ge=1.0, le=100.0)
    performance_excellent_min: float = Field(default=90.0, ge=1.0, le=100.0)
    performance_good_min: float = Field(default=75.0, ge=1.0, le=100.0)
    performance_average_min: float = Field(default=60.0, ge=1.0, le=100.0)
    performance_at_risk_min: float = Field(default=40.0, ge=0.0, le=100.0)


def _serialize_kpi_settings(row: Optional[KpiSettings], organization_id: Optional[str]) -> Dict[str, Any]:
    if not row:
        return {
            "id": None,
            "organization_id": organization_id,
            **DEFAULT_KPI_SETTINGS,
            "is_default": True,
            "updated_by": None,
            "updated_at": None,
        }
    return {
        "id": row.id,
        "organization_id": row.organization_id,
        "attendance_weight": float(row.attendance_weight),
        "on_time_weight": float(row.on_time_weight),
        "task_delivery_weight": float(row.task_delivery_weight),
        "qc_quality_weight": float(row.qc_quality_weight),
        "ownership_weight": float(row.ownership_weight),
        "late_cutoff_time": row.late_cutoff_time,
        "grace_minutes": int(row.grace_minutes or 0),
        "working_days_mode": row.working_days_mode or "mon_fri",
        "worklog_points": float(row.worklog_points),
        "rework_penalty_points": float(row.rework_penalty_points),
        "grade_a_plus_min": float(row.grade_a_plus_min),
        "grade_a_min": float(row.grade_a_min),
        "grade_b_min": float(row.grade_b_min),
        "grade_c_min": float(row.grade_c_min),
        "performance_excellent_min": float(row.performance_excellent_min),
        "performance_good_min": float(row.performance_good_min),
        "performance_average_min": float(row.performance_average_min),
        "performance_at_risk_min": float(row.performance_at_risk_min),
        "is_default": False,
        "updated_by": row.updated_by,
        "updated_at": row.updated_at.isoformat() if row.updated_at else None,
    }


_KPI_SCHEMA_CHECKED = False


def _ensure_kpi_and_attendance_columns(db: Session) -> None:
    """Idempotently add newer KPI & Attendance columns on existing Postgres/SQLite databases."""
    global _KPI_SCHEMA_CHECKED
    if _KPI_SCHEMA_CHECKED:
        return
    from sqlalchemy import text

    stmts = [
        "ALTER TABLE kpi_settings ADD COLUMN IF NOT EXISTS performance_excellent_min DOUBLE PRECISION NOT NULL DEFAULT 90.0",
        "ALTER TABLE kpi_settings ADD COLUMN IF NOT EXISTS performance_good_min DOUBLE PRECISION NOT NULL DEFAULT 75.0",
        "ALTER TABLE kpi_settings ADD COLUMN IF NOT EXISTS performance_average_min DOUBLE PRECISION NOT NULL DEFAULT 60.0",
        "ALTER TABLE kpi_settings ADD COLUMN IF NOT EXISTS performance_at_risk_min DOUBLE PRECISION NOT NULL DEFAULT 40.0",
        "ALTER TABLE attendance_logs ADD COLUMN IF NOT EXISTS check_in_location VARCHAR(255)",
        "ALTER TABLE attendance_logs ADD COLUMN IF NOT EXISTS check_out_location VARCHAR(255)",
        "ALTER TABLE kpi_scores ADD COLUMN IF NOT EXISTS is_locked BOOLEAN NOT NULL DEFAULT TRUE",
        "ALTER TABLE kpi_scores ADD COLUMN IF NOT EXISTS cached_payload_json TEXT",
        "ALTER TABLE kpi_scores ADD COLUMN IF NOT EXISTS updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP",
    ]
    for stmt in stmts:
        try:
            db.execute(text(stmt))
            db.commit()
        except Exception:
            db.rollback()
    _KPI_SCHEMA_CHECKED = True


def get_or_default_kpi_settings(db: Session, organization_id: Optional[str]) -> Dict[str, Any]:
    """Return the organization's saved KpiSettings or safe defaults (auto-heals missing columns)."""
    for attempt in range(2):
        try:
            if organization_id:
                row = db.query(KpiSettings).filter(KpiSettings.organization_id == organization_id).first()
            else:
                row = db.query(KpiSettings).filter(KpiSettings.organization_id.is_(None)).first()
            return _serialize_kpi_settings(row, organization_id)
        except Exception:
            db.rollback()
            if attempt == 0:
                _ensure_kpi_and_attendance_columns(db)
            else:
                return _serialize_kpi_settings(None, organization_id)
    return _serialize_kpi_settings(None, organization_id)


def compute_grade(score_pct: float, cfg: Dict[str, Any]) -> str:
    if score_pct >= float(cfg.get("grade_a_plus_min", 95.0)):
        return "A+"
    if score_pct >= float(cfg.get("grade_a_min", 85.0)):
        return "A"
    if score_pct >= float(cfg.get("grade_b_min", 70.0)):
        return "B"
    if score_pct >= float(cfg.get("grade_c_min", 50.0)):
        return "C"
    return "Needs Review"


def _parse_cutoff_minutes(hhmm: str, grace_minutes: int = 0) -> int:
    m = _HHMM_RE.match((hhmm or "").strip())
    if not m:
        return LATE_CUTOFF_MINUTES_IST + max(0, int(grace_minutes or 0))
    return int(m.group(1)) * 60 + int(m.group(2)) + max(0, int(grace_minutes or 0))

COMPLETED_WO_STATUSES = {
    "completed",
    "approved",
    "ready for qc",
    "ready_for_qc",
    "qc approved",
    "qc_approved",
    "done",
    "delivered",
}


class KpiLockPayload(BaseModel):
    month: int = Field(..., ge=1, le=12)
    year: int = Field(..., ge=2020, le=2100)
    user_id: Optional[str] = None


def _expected_working_days(month: int, year: int, mode: str = "mon_fri") -> int:
    """Count working days (Mon-Fri or Mon-Sat) in the given month/year."""
    max_day_idx = 6 if mode == "mon_sat" else 5
    cal = calendar.monthcalendar(year, month)
    workdays = sum(1 for week in cal for day_idx, day_num in enumerate(week) if day_num != 0 and day_idx < max_day_idx)
    return max(1, workdays)


def _month_date_bounds(month: int, year: int) -> tuple[date, date, datetime, datetime]:
    last_day = calendar.monthrange(year, month)[1]
    start_d = date(year, month, 1)
    end_d = date(year, month, last_day)
    start_dt = datetime(year, month, 1, 0, 0, 0)
    end_dt = datetime(year, month, last_day, 23, 59, 59)
    return start_d, end_d, start_dt, end_dt


def _is_on_time_attendance(log: AttendanceLog, cutoff_minutes: int = LATE_CUTOFF_MINUTES_IST) -> bool:
    if log.check_in_time:
        ci = log.check_in_time
        if ci.tzinfo is None:
            ci = ci.replace(tzinfo=timezone.utc)
        ci_ist = ci.astimezone(IST)
        ci_minutes = ci_ist.hour * 60 + ci_ist.minute
        if ci_minutes > cutoff_minutes or (ci_minutes == cutoff_minutes and ci_ist.second > 0):
            return False
        return True
    return (log.status or "").strip().lower() == "present"


def calculate_employee_kpi(
    db: Session,
    user: User,
    month: int,
    year: int,
    cfg: Optional[Dict[str, Any]] = None,
) -> Dict[str, Any]:
    """Calculate live 5-component KPI using org KpiSettings, or return frozen `KpiScore` if locked."""
    if not _eligible_for_kpi(user):
        raise HTTPException(status_code=403, detail="KPI scores are only available for internal employee, team lead, and QC roles.")
    settings_cfg = cfg or get_or_default_kpi_settings(db, user.organization_id)
    w_att = float(settings_cfg["attendance_weight"])
    w_ontime = float(settings_cfg["on_time_weight"])
    w_task = float(settings_cfg["task_delivery_weight"])
    w_qc = float(settings_cfg["qc_quality_weight"])
    w_own = float(settings_cfg["ownership_weight"])
    cutoff_str = str(settings_cfg["late_cutoff_time"])
    grace_mins = int(settings_cfg.get("grace_minutes", 0))
    cutoff_minutes = _parse_cutoff_minutes(cutoff_str, grace_mins)
    working_mode = str(settings_cfg.get("working_days_mode", "mon_fri"))
    worklog_pts = float(settings_cfg.get("worklog_points", 0.5))
    rework_pen = float(settings_cfg.get("rework_penalty_points", 2.0))

    expected_days = _expected_working_days(month, year, working_mode)
    start_d, end_d, start_dt, end_dt = _month_date_bounds(month, year)

    # 1. Attendance & 2. On-Time from `attendance_logs`
    att_logs = (
        db.query(AttendanceLog)
        .filter(
            AttendanceLog.user_id == user.id,
            AttendanceLog.date >= start_d,
            AttendanceLog.date <= end_d,
        )
        .all()
    )
    present_logs = [a for a in att_logs if a.check_in_time is not None]
    days_present = len(present_logs)
    on_time_days = sum(1 for a in present_logs if _is_on_time_attendance(a, cutoff_minutes))

    attendance_score = round(min(w_att, (days_present / expected_days) * w_att), 2) if w_att > 0 else 0.0
    on_time_score = round((on_time_days / days_present) * w_ontime, 2) if (days_present > 0 and w_ontime > 0) else 0.0

    # 3. Task Delivery (30%) from `work_orders`
    wos = (
        db.query(WorkOrder)
        .filter(
            or_(
                WorkOrder.assigned_engineer_id == user.id,
                WorkOrder.engineer_id == user.id,
                WorkOrder.assigned_to == user.id,
                WorkOrder.assigned_2d_engineer_id == user.id,
                WorkOrder.qc_id == user.id,
                WorkOrder.assigned_qc_id == user.id,
            )
        )
        .all()
    )
    # Scope to work orders created/updated/planned in the selected month if any match, otherwise all assigned
    month_wos = [
        w for w in wos
        if (w.created_at and start_dt <= w.created_at.replace(tzinfo=None) <= end_dt)
        or (w.updated_at and start_dt <= w.updated_at.replace(tzinfo=None) <= end_dt)
        or (w.due_date and start_d <= w.due_date <= end_d)
    ]
    active_wos = month_wos if month_wos else wos
    total_assigned_wos = len(active_wos)

    completed_on_time = 0
    for w in active_wos:
        st = (w.eng_status or w.status or "").strip().lower()
        qc_st = (w.qc_status or "").strip().lower()
        is_completed = st in COMPLETED_WO_STATUSES or qc_st in ("approved", "ready for qc", "passed")
        if not is_completed:
            continue
        deadline = w.due_date or w.eng_planned_date
        if deadline is None or w.updated_at is None:
            completed_on_time += 1
        elif w.updated_at.date() <= deadline:
            completed_on_time += 1

    task_score = (
        round((completed_on_time / total_assigned_wos) * w_task, 2)
        if (total_assigned_wos > 0 and w_task > 0)
        else 0.0
    )

    # 4. QC Quality (25%) from `internal_qc_results` + WorkOrder `qc_status`
    wo_ids = [w.id for w in active_wos]
    internal_qc_rows: List[InternalQCResult] = (
        db.query(InternalQCResult).filter(InternalQCResult.work_order_id.in_(wo_ids)).all()
        if wo_ids
        else []
    )
    iqc_pass = sum(1 for r in internal_qc_rows if (r.status or "").lower() == "pass")
    iqc_fail = sum(1 for r in internal_qc_rows if (r.status or "").lower() == "fail")

    wo_qc_approved = sum(1 for w in active_wos if (w.qc_status or "").lower() == "approved")
    wo_qc_rejected = sum(1 for w in active_wos if (w.qc_status or "").lower() == "rejected")

    qc_approved_total = iqc_pass + wo_qc_approved
    qc_reviews_total = iqc_pass + iqc_fail + wo_qc_approved + wo_qc_rejected
    qc_score = (
        round((qc_approved_total / qc_reviews_total) * w_qc, 2)
        if (qc_reviews_total > 0 and w_qc > 0)
        else 0.0
    )

    # 5. Ownership (20%): (Worklogs + Time Logged + Task Comments) - QC Rework Penalty
    worklogs_count = (
        db.query(DailyWorklog)
        .filter(
            DailyWorklog.user_id == user.id,
            DailyWorklog.date >= start_d,
            DailyWorklog.date <= end_d,
        )
        .count()
    )
    latest_worklog = (
        db.query(DailyWorklog.updated_at)
        .filter(DailyWorklog.user_id == user.id, DailyWorklog.date >= start_d, DailyWorklog.date <= end_d)
        .order_by(DailyWorklog.updated_at.desc())
        .first()
    )
    time_logs = (
        db.query(TimeLog)
        .filter(
            TimeLog.user_id == user.id,
            TimeLog.created_at >= start_dt,
            TimeLog.created_at <= end_dt,
        )
        .all()
    )
    hours_logged = round(sum(float(t.duration_minutes or 0.0) for t in time_logs) / 60.0, 2)

    comments_count = (
        db.query(WorkOrderBreakdown)
        .filter(
            WorkOrderBreakdown.assigned_engineer_id == user.id,
            WorkOrderBreakdown.comments.isnot(None),
            WorkOrderBreakdown.comments != "",
        )
        .count()
    )
    qc_rework_penalty_count = wo_qc_rejected + iqc_fail

    own_scale = (w_own / 20.0) if w_own > 0 else 0.0
    raw_ownership = (
        min(worklogs_count, expected_days) * worklog_pts
        + min(hours_logged, 160.0) * (8.0 / 160.0) * own_scale
        + min(comments_count, 8) * 0.5 * own_scale
        - qc_rework_penalty_count * rework_pen
    )
    ownership_score = round(max(0.0, min(w_own, raw_ownership)), 2) if w_own > 0 else 0.0

    overall_score = round(
        min(100.0, attendance_score + on_time_score + task_score + qc_score + ownership_score),
        2,
    )

    # Check if this month is locked in `kpi_scores`
    locked_row = (
        db.query(KpiScore)
        .filter(
            KpiScore.user_id == user.id,
            KpiScore.month == month,
            KpiScore.year == year,
            KpiScore.is_locked == True,  # noqa: E712
        )
        .first()
    )
    is_locked = locked_row is not None
    if locked_row is not None:
        attendance_score = round(float(locked_row.attendance_score), 2)
        on_time_score = round(float(locked_row.on_time_score), 2)
        task_score = round(float(locked_row.task_score), 2)
        qc_score = round(float(locked_row.qc_score), 2)
        ownership_score = round(float(locked_row.ownership_score), 2)
        overall_score = round(float(locked_row.overall_score), 2)

    role_val = user.role.value if hasattr(user.role, "value") else str(user.role)
    grade = compute_grade(overall_score, settings_cfg)

    def _pct(score_val: float, weight_val: float) -> float:
        return round((score_val / weight_val) * 100.0, 1) if weight_val > 0 else 0.0

    cutoff_label = f"{cutoff_str} IST" + (f" (+{grace_mins}m grace)" if grace_mins > 0 else "")
    source_updates = [
        value for value in [
            *(a.check_in_time for a in att_logs),
            *(w.updated_at for w in month_wos),
            *(r.updated_at for r in internal_qc_rows),
            *(t.created_at for t in time_logs),
            latest_worklog[0] if latest_worklog else None,
        ] if value is not None
    ]
    last_updated = locked_row.created_at if locked_row and locked_row.created_at else (
        max(source_updates, key=lambda value: value.replace(tzinfo=timezone.utc).timestamp()) if source_updates else None
    )

    breakdown = [
        {
            "key": "attendance",
            "label": "Attendance",
            "weight": round(w_att, 1),
            "score": attendance_score,
            "percentage": _pct(attendance_score, w_att),
            "formula_summary": f"{days_present}/{expected_days} working days present",
        },
        {
            "key": "on_time",
            "label": "On-Time",
            "weight": round(w_ontime, 1),
            "score": on_time_score,
            "percentage": _pct(on_time_score, w_ontime),
            "formula_summary": f"{on_time_days}/{days_present} check-ins by {cutoff_label}",
        },
        {
            "key": "task_delivery",
            "label": "Task Delivery",
            "weight": round(w_task, 1),
            "score": task_score,
            "percentage": _pct(task_score, w_task),
            "formula_summary": f"{completed_on_time}/{total_assigned_wos} work orders completed on time",
        },
        {
            "key": "qc_quality",
            "label": "QC Quality",
            "weight": round(w_qc, 1),
            "score": qc_score,
            "percentage": _pct(qc_score, w_qc),
            "formula_summary": f"{qc_approved_total}/{qc_reviews_total} QC checks & drawings approved",
        },
        {
            "key": "ownership",
            "label": "Ownership",
            "weight": round(w_own, 1),
            "score": ownership_score,
            "percentage": _pct(ownership_score, w_own),
            "formula_summary": f"{worklogs_count} worklogs · {hours_logged}h logged · {comments_count} comments · {qc_rework_penalty_count} rework penalty",
        },
    ]

    return {
        "user_id": user.id,
        "user_name": user.name,
        "user_email": user.email,
        "user_role": role_val,
        "manager_name": user.manager.name if getattr(user, "manager", None) else None,
        "team_name": user.team.name if getattr(user, "team", None) else None,
        "team_id": user.team_id,
        "month": month,
        "year": year,
        "is_locked": is_locked,
        "locked_at": locked_row.created_at.isoformat() if locked_row and locked_row.created_at else None,
        "attendance_score": attendance_score,
        "on_time_score": on_time_score,
        "task_score": task_score,
        "qc_score": qc_score,
        "ownership_score": ownership_score,
        "overall_score": overall_score,
        "grade": grade,
        **classify_kpi_score(overall_score, settings_cfg),
        "last_updated": last_updated.isoformat() if last_updated else None,
        "metrics": {
            "days_present": days_present,
            "expected_working_days": expected_days,
            "on_time_days": on_time_days,
            "completed_work_orders_on_time": completed_on_time,
            "total_assigned_work_orders": total_assigned_wos,
            "qc_approved_reviews": qc_approved_total,
            "total_qc_reviews": qc_reviews_total,
            "worklogs_submitted": worklogs_count,
            "hours_logged": hours_logged,
            "task_comments": comments_count,
            "qc_rework_penalties": qc_rework_penalty_count,
        },
        "breakdown": breakdown,
    }


@router.get("/my-score")
def get_my_kpi_score(
    month: Optional[int] = Query(default=None, ge=1, le=12),
    year: Optional[int] = Query(default=None, ge=2020, le=2100),
    use_cache: bool = Query(default=True),
    refresh: bool = Query(default=False),
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
) -> Dict[str, Any]:
    today = datetime.now(IST).date()
    m = month or today.month
    y = year or today.year
    role = _normalize_role(current_user.role)
    if role in {"admin", "hr", "client"} or not _eligible_for_kpi(current_user):
        raise HTTPException(status_code=403, detail="This role does not receive a personal KPI score.")
    result = get_cached_or_calculate_kpi(db, current_user, m, y, use_cache=(use_cache and not refresh))
    result["can_lock"] = role in {"admin", "hr"}
    result["can_view_team"] = role in {"admin", "hr"}
    return result


@router.get("/team-scores")
def get_team_kpi_scores(
    month: Optional[int] = Query(default=None, ge=1, le=12),
    year: Optional[int] = Query(default=None, ge=2020, le=2100),
    use_cache: bool = Query(default=True),
    employee_id: Optional[str] = Query(default=None),
    role_filter: Optional[str] = Query(default=None),
    team_id: Optional[str] = Query(default=None),
    project_id: Optional[str] = Query(default=None),
    db: Session = Depends(get_db),
    current_user: User = Depends(require_role(["admin", "hr"])),
) -> Dict[str, Any]:
    today = datetime.now(IST).date()
    m = month or today.month
    y = year or today.year

    q = (
        db.query(User)
        .options(selectinload(User.manager), selectinload(User.team))
        .filter(User.is_active == True, User.role.in_(KPI_SCORE_ROLES))  # noqa: E712
    )
    if current_user.organization_id:
        q = q.filter(User.organization_id == current_user.organization_id)
    caller_role = _normalize_role(current_user.role)
    if caller_role == "team_lead":
        q = q.filter(or_(User.team_id == current_user.team_id, User.id == current_user.id))
    if employee_id:
        q = q.filter(User.id == employee_id)
    if role_filter:
        normalized_filter = role_filter.strip().lower().replace(" ", "_")
        role_values = {
            "team_lead": [UserRole.TEAM_LEAD],
            "qc": [UserRole.QC_REVIEWER],
            "employee": [r for r in KPI_SCORE_ROLES if r not in {UserRole.TEAM_LEAD, UserRole.QC_REVIEWER}],
        }.get(normalized_filter)
        if role_values is None:
            raise HTTPException(status_code=400, detail="Role filter must be Employee, Team Lead, or QC.")
        q = q.filter(User.role.in_(role_values))
    if team_id:
        q = q.filter(User.team_id == team_id)
    if project_id:
        allowed_projects = db.query(Project.id).filter(Project.id == project_id)
        if current_user.organization_id:
            allowed_projects = allowed_projects.filter(Project.organization_id == current_user.organization_id)
        project_user_ids = db.query(WorkOrder.assigned_engineer_id).filter(WorkOrder.project_id.in_(allowed_projects)).union(
            db.query(WorkOrder.engineer_id).filter(WorkOrder.project_id.in_(allowed_projects)),
            db.query(WorkOrder.assigned_to).filter(WorkOrder.project_id.in_(allowed_projects)),
            db.query(WorkOrder.assigned_2d_engineer_id).filter(WorkOrder.project_id.in_(allowed_projects)),
            db.query(WorkOrder.qc_id).filter(WorkOrder.project_id.in_(allowed_projects)),
            db.query(WorkOrder.assigned_qc_id).filter(WorkOrder.project_id.in_(allowed_projects)),
        )
        q = q.filter(User.id.in_(project_user_ids))
    users = q.order_by(User.name.asc()).all()

    cfg = get_or_default_kpi_settings(db, current_user.organization_id)
    items = [get_cached_or_calculate_kpi(db, u, m, y, cfg=cfg, use_cache=use_cache) for u in users]
    prev_m, prev_y = _month_before(m, y)
    user_ids = [u.id for u in users]
    previous_rows = db.query(KpiScore).filter(
        KpiScore.user_id.in_(user_ids), KpiScore.month == prev_m, KpiScore.year == prev_y
    ).all() if user_ids else []
    previous_by_user = {row.user_id: row for row in previous_rows}
    project_query = db.query(
        WorkOrder.project_id, Project.name, WorkOrder.assigned_engineer_id, WorkOrder.engineer_id,
        WorkOrder.assigned_to, WorkOrder.assigned_2d_engineer_id, WorkOrder.qc_id, WorkOrder.assigned_qc_id
    ).join(Project, Project.id == WorkOrder.project_id)
    if user_ids:
        project_query = project_query.filter(or_(
            WorkOrder.assigned_engineer_id.in_(user_ids), WorkOrder.engineer_id.in_(user_ids),
            WorkOrder.assigned_to.in_(user_ids), WorkOrder.assigned_2d_engineer_id.in_(user_ids),
            WorkOrder.qc_id.in_(user_ids), WorkOrder.assigned_qc_id.in_(user_ids),
        ))
    else:
        project_query = project_query.filter(False)
    if current_user.organization_id:
        project_query = project_query.filter(Project.organization_id == current_user.organization_id)
    project_rows = project_query.all()
    projects_by_user: Dict[str, set[str]] = {}
    for row in project_rows:
        for assigned_id in row[2:]:
            if assigned_id:
                projects_by_user.setdefault(assigned_id, set()).add(row[1])
    for item in items:
        item["project_name"] = ", ".join(sorted(projects_by_user.get(item["user_id"], set()))) or "—"
        prev = previous_by_user.get(item["user_id"])
        item["previous_month_score"] = round(float(prev.overall_score), 2) if prev else None
        item["previous_month"] = prev_m
        item["previous_year"] = prev_y
        if prev is None or (float(prev.overall_score) == 0 and item["overall_score"] > 0):
            item["trend"], item["trend_percent"] = "new", None
        elif float(prev.overall_score) == 0:
            item["trend"], item["trend_percent"] = "unchanged", 0.0
        else:
            change = round(((item["overall_score"] - float(prev.overall_score)) / float(prev.overall_score)) * 100.0, 1)
            item["trend"] = "improved" if change > 0 else "declined" if change < 0 else "unchanged"
            item["trend_percent"] = change
    items.sort(key=lambda x: x["overall_score"], reverse=True)
    avg_score = round(sum(i["overall_score"] for i in items) / len(items), 2) if items else 0.0
    locked_count = sum(1 for i in items if i["is_locked"])

    return {
        "month": m,
        "year": y,
        "team_average": avg_score,
        "total_employees": len(items),
        "locked_count": locked_count,
        "items": items,
    }


@router.post("/lock", status_code=status.HTTP_201_CREATED)
def lock_monthly_kpi(
    payload: KpiLockPayload,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_role(["admin", "hr"])),
) -> Dict[str, Any]:
    """Freeze KPI scores for `(month, year)` into `kpi_scores` so they cannot be recalculated."""
    if payload.user_id:
        target_user = db.get(User, payload.user_id)
        if not target_user:
            raise HTTPException(status_code=404, detail="User not found.")
        if not _eligible_for_kpi(target_user):
            raise HTTPException(status_code=400, detail="This role is excluded from KPI scoring and cannot be locked.")
        if current_user.organization_id and target_user.organization_id != current_user.organization_id:
            raise HTTPException(status_code=403, detail="Cross-tenant KPI locking is not allowed.")
        targets = [target_user]
    else:
        q = db.query(User).filter(User.is_active == True, User.role.in_(KPI_SCORE_ROLES))  # noqa: E712
        if current_user.organization_id:
            q = q.filter(User.organization_id == current_user.organization_id)
        targets = q.all()

    newly_locked = 0
    already_locked = 0
    locked_items: List[Dict[str, Any]] = []

    for u in targets:
        existing = (
            db.query(KpiScore)
            .filter(KpiScore.user_id == u.id, KpiScore.month == payload.month, KpiScore.year == payload.year)
            .first()
        )
        if existing and existing.is_locked:
            already_locked += 1
            locked_items.append(calculate_employee_kpi(db, u, payload.month, payload.year))
            continue

        calc = calculate_employee_kpi(db, u, payload.month, payload.year)
        if existing is not None:
            existing.attendance_score = calc["attendance_score"]
            existing.on_time_score = calc["on_time_score"]
            existing.task_score = calc["task_score"]
            existing.qc_score = calc["qc_score"]
            existing.ownership_score = calc["ownership_score"]
            existing.overall_score = calc["overall_score"]
            existing.is_locked = True
            existing.cached_payload_json = json.dumps({**calc, "is_locked": True})
            existing.updated_at = datetime.now(timezone.utc)
        else:
            row = KpiScore(
                user_id=u.id,
                month=payload.month,
                year=payload.year,
                attendance_score=calc["attendance_score"],
                on_time_score=calc["on_time_score"],
                task_score=calc["task_score"],
                qc_score=calc["qc_score"],
                ownership_score=calc["ownership_score"],
                overall_score=calc["overall_score"],
                is_locked=True,
                cached_payload_json=json.dumps({**calc, "is_locked": True}),
                updated_at=datetime.now(timezone.utc),
            )
            db.add(row)
        newly_locked += 1

    db.commit()

    for u in targets:
        invalidate_user_kpi_cache(u.id, payload.month, payload.year)

    if newly_locked > 0:
        locked_items = [get_cached_or_calculate_kpi(db, u, payload.month, payload.year, use_cache=False) for u in targets]

    return {
        "month": payload.month,
        "year": payload.year,
        "newly_locked": newly_locked,
        "already_locked": already_locked,
        "total_locked": newly_locked + already_locked,
        "items": locked_items,
    }


@router.get("/settings")
def get_kpi_settings(
    db: Session = Depends(get_db),
    current_user: User = Depends(require_role(["HR", "ADMIN"])),
) -> Dict[str, Any]:
    """Return current KPI configuration for the organization (or defaults)."""
    return get_or_default_kpi_settings(db, current_user.organization_id)


@router.put("/settings")
def update_kpi_settings(
    payload: KpiSettingsUpdatePayload,
    request: Request,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_role(["HR", "ADMIN"])),
) -> Dict[str, Any]:
    """Validate and persist KPI weights, attendance rules, penalties, and grade thresholds."""
    total_weight = round(
        payload.attendance_weight
        + payload.on_time_weight
        + payload.task_delivery_weight
        + payload.qc_quality_weight
        + payload.ownership_weight,
        2,
    )
    if abs(total_weight - 100.0) > 0.01:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"KPI component weights must sum to 100.0% (got {total_weight}%).",
        )

    if not _HHMM_RE.match(payload.late_cutoff_time.strip()):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="late_cutoff_time must be in 24-hour HH:MM format (e.g. 08:30).",
        )

    if not (
        payload.grade_a_plus_min
        > payload.grade_a_min
        > payload.grade_b_min
        > payload.grade_c_min
        > 0
    ):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Grade thresholds must be strictly descending: A+ > A > B > C > 0.",
        )

    if not (
        payload.performance_excellent_min > payload.performance_good_min
        > payload.performance_average_min > payload.performance_at_risk_min >= 0
    ):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Performance thresholds must descend: Excellent > Good > Average > At Risk >= 0.",
        )

    org_id = current_user.organization_id
    if org_id:
        row = db.query(KpiSettings).filter(KpiSettings.organization_id == org_id).first()
    else:
        row = db.query(KpiSettings).filter(KpiSettings.organization_id.is_(None)).first()

    if not row:
        row = KpiSettings(organization_id=org_id)
        db.add(row)

    row.attendance_weight = payload.attendance_weight
    row.on_time_weight = payload.on_time_weight
    row.task_delivery_weight = payload.task_delivery_weight
    row.qc_quality_weight = payload.qc_quality_weight
    row.ownership_weight = payload.ownership_weight
    row.late_cutoff_time = payload.late_cutoff_time.strip()
    row.grace_minutes = payload.grace_minutes
    row.working_days_mode = payload.working_days_mode
    row.worklog_points = payload.worklog_points
    row.rework_penalty_points = payload.rework_penalty_points
    row.grade_a_plus_min = payload.grade_a_plus_min
    row.grade_a_min = payload.grade_a_min
    row.grade_b_min = payload.grade_b_min
    row.grade_c_min = payload.grade_c_min
    row.performance_excellent_min = payload.performance_excellent_min
    row.performance_good_min = payload.performance_good_min
    row.performance_average_min = payload.performance_average_min
    row.performance_at_risk_min = payload.performance_at_risk_min
    row.updated_by = current_user.id

    log_audit_event(
        db,
        current_user,
        action="kpi.settings_updated",
        entity_type="kpi_settings",
        entity_id=org_id or "global",
        request=request,
        detail=payload.model_dump(),
    )
    db.commit()
    db.refresh(row)
    invalidate_user_kpi_cache(db=db)
    db.commit()
    return _serialize_kpi_settings(row, org_id)


@router.post("/settings/reset")
def reset_kpi_settings(
    request: Request,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_role(["HR", "ADMIN"])),
) -> Dict[str, Any]:
    """Reset the organization's KPI settings back to platform defaults."""
    org_id = current_user.organization_id
    if org_id:
        row = db.query(KpiSettings).filter(KpiSettings.organization_id == org_id).first()
    else:
        row = db.query(KpiSettings).filter(KpiSettings.organization_id.is_(None)).first()

    if row:
        db.delete(row)

    log_audit_event(
        db,
        current_user,
        action="kpi.settings_reset",
        entity_type="kpi_settings",
        entity_id=org_id or "global",
        request=request,
        detail=DEFAULT_KPI_SETTINGS,
    )
    db.commit()
    invalidate_user_kpi_cache(db=db)
    db.commit()
    return _serialize_kpi_settings(None, org_id)


def _run_kpi_refresh_background(
    month: int,
    year: int,
    organization_id: Optional[str] = None,
) -> None:
    """Background task that invalidates unlocked caches and recalculates KPIs into `kpi_scores`."""
    bg_db = SessionLocal()
    try:
        invalidate_user_kpi_cache(month=month, year=year, db=bg_db)
        bg_db.commit()
        q = (
            bg_db.query(User)
            .options(selectinload(User.manager), selectinload(User.team))
            .filter(User.is_active == True, User.role.in_(KPI_SCORE_ROLES))  # noqa: E712
        )
        if organization_id:
            q = q.filter(User.organization_id == organization_id)
        users = q.all()
        cfg_by_org: Dict[Optional[str], Dict[str, Any]] = {}
        for u in users:
            if u.organization_id not in cfg_by_org:
                cfg_by_org[u.organization_id] = get_or_default_kpi_settings(bg_db, u.organization_id)
            try:
                get_cached_or_calculate_kpi(
                    bg_db,
                    u,
                    month,
                    year,
                    cfg=cfg_by_org[u.organization_id],
                    use_cache=False,
                )
            except Exception:
                continue
    finally:
        bg_db.close()


@router.post("/refresh")
def refresh_all_kpis(
    background_tasks: BackgroundTasks,
    month: Optional[int] = Query(default=None, ge=1, le=12),
    year: Optional[int] = Query(default=None, ge=2020, le=2100),
    current_user: User = Depends(require_role(["admin", "hr"])),
) -> Dict[str, Any]:
    """Force KPI recalculation for all eligible users as a background task (Admin / HR only)."""
    today = datetime.now(IST).date()
    m = month or today.month
    y = year or today.year
    background_tasks.add_task(_run_kpi_refresh_background, m, y, current_user.organization_id)
    return {
        "status": "processing",
        "month": m,
        "year": y,
        "message": "KPI recalculation started in the background.",
    }


@router.post("/recalculate-batch")
def trigger_nightly_kpi_batch(
    month: Optional[int] = Query(default=None, ge=1, le=12),
    year: Optional[int] = Query(default=None, ge=2020, le=2100),
    only_dirty: bool = Query(default=False),
    db: Session = Depends(get_db),
    current_user: User = Depends(require_role(["admin", "hr"])),
) -> Dict[str, Any]:
    """Run the nightly KPI recalculation batch job on demand (Admin / HR only)."""
    return run_nightly_kpi_recalculation(db, month=month, year=year, only_dirty=only_dirty)
