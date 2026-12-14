"""
Phase 2: HR Attendance Engine (FastAPI + SQLAlchemy).
Endpoints:
  - POST /api/v1/hr/attendance/check-in   (after 08:30 AM IST -> 'Late', else 'Present'; 400 on duplicate)
  - POST /api/v1/hr/attendance/check-out  (records check_out_time, lat/lng, computes total_hours)
  - GET  /api/v1/hr/attendance/today      (returns user's current attendance status for today)
  - GET  /api/v1/hr/attendance/my-logs    (user's 60-day history & monthly summary)
  - GET  /api/v1/hr/attendance/today-all  (Admin / HR / Manager team overview)
"""

from datetime import date, datetime, timedelta, timezone
from typing import Any, Dict, Optional

from fastapi import APIRouter, Depends, HTTPException, status
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from app.api.v1.endpoints.auth import get_current_user
from app.api.v1.endpoints.hr_kpi import (
    _ensure_kpi_and_attendance_columns,
    _parse_cutoff_minutes,
    get_or_default_kpi_settings,
)
from app.core.database import get_db
from app.dependencies.auth import require_role
from app.models.hr_social import AttendanceLog
from app.models.user import User

router = APIRouter(prefix="/hr/attendance", tags=["HR Attendance"])

IST = timezone(timedelta(hours=5, minutes=30))
LATE_HOUR_IST = 8
LATE_MINUTE_IST = 30


class AttendancePunchPayload(BaseModel):
    lat: Optional[float] = Field(default=None, ge=-90.0, le=90.0)
    lng: Optional[float] = Field(default=None, ge=-180.0, le=180.0)
    location: Optional[str] = Field(default=None, max_length=240)


def _resolve_location_name(
    lat: Optional[float],
    lng: Optional[float],
    provided_location: Optional[str],
) -> Optional[str]:
    """Use client-identified place name or reverse-geocode lat/lng via OpenStreetMap Nominatim (free, no key)."""
    cleaned = (provided_location or "").strip()
    if cleaned:
        return cleaned[:240]
    if lat is None or lng is None:
        return None
    try:
        import httpx

        with httpx.Client(timeout=3.0) as client:
            resp = client.get(
                "https://nominatim.openstreetmap.org/reverse",
                params={"format": "jsonv2", "zoom": 14, "addressdetails": 1, "lat": lat, "lon": lng},
                headers={"User-Agent": "QUADE-CONNECT-Attendance/1.0", "Accept-Language": "en"},
            )
            if resp.status_code == 200:
                data = resp.json()
                addr = data.get("address") or {}
                place = (
                    addr.get("city")
                    or addr.get("town")
                    or addr.get("village")
                    or addr.get("suburb")
                    or addr.get("hamlet")
                    or addr.get("municipality")
                    or addr.get("county")
                    or addr.get("state_district")
                    or addr.get("state")
                )
                state = addr.get("state")
                if place and state and state.lower() != str(place).lower():
                    return f"{place}, {state}"[:240]
                if place:
                    return str(place)[:240]
                display = (data.get("display_name") or "").split(",")[0].strip()
                if display:
                    return display[:240]
    except Exception:
        pass
    return f"{lat:.5f}, {lng:.5f}"


def _map_url(lat: Optional[float], lng: Optional[float]) -> Optional[str]:
    if lat is None or lng is None:
        return None
    return f"https://www.google.com/maps?q={lat},{lng}"


def _today_ist() -> date:
    return datetime.now(IST).date()


def _compute_attendance_status(
    now_utc: datetime,
    cutoff_minutes: Optional[int] = None,
) -> str:
    """Check-in after configured IST cutoff (+ grace minutes, default 08:30 AM IST) is 'Late', else 'Present'."""
    now_ist = now_utc.astimezone(IST)
    effective_cutoff = (
        cutoff_minutes
        if cutoff_minutes is not None
        else (LATE_HOUR_IST * 60 + LATE_MINUTE_IST)
    )
    current_minutes = now_ist.hour * 60 + now_ist.minute
    if current_minutes > effective_cutoff or (current_minutes == effective_cutoff and now_ist.second > 0):
        return "Late"
    return "Present"


def _resolve_org_cutoff_minutes(db: Session, organization_id: Optional[str]) -> int:
    """Read live late_cutoff_time + grace_minutes from KpiSettings so Attendance & KPI stay in sync."""
    try:
        cfg = get_or_default_kpi_settings(db, organization_id)
        return _parse_cutoff_minutes(
            str(cfg.get("late_cutoff_time", "08:30")),
            int(cfg.get("grace_minutes", 0) or 0),
        )
    except Exception:
        db.rollback()
        return LATE_HOUR_IST * 60 + LATE_MINUTE_IST


def _iso_utc(dt: Optional[datetime]) -> Optional[str]:
    if not dt:
        return None
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=timezone.utc)
    return dt.isoformat()


def _serialize_log(log: AttendanceLog, user_name: Optional[str] = None) -> Dict[str, Any]:
    return {
        "id": log.id,
        "user_id": log.user_id,
        "user_name": user_name,
        "date": log.date.isoformat() if log.date else None,
        "check_in_time": _iso_utc(log.check_in_time),
        "check_in_lat": log.check_in_lat,
        "check_in_lng": log.check_in_lng,
        "check_in_location": log.check_in_location,
        "check_in_map_url": _map_url(log.check_in_lat, log.check_in_lng),
        "check_out_time": _iso_utc(log.check_out_time),
        "check_out_lat": log.check_out_lat,
        "check_out_lng": log.check_out_lng,
        "check_out_location": log.check_out_location,
        "check_out_map_url": _map_url(log.check_out_lat, log.check_out_lng),
        "status": log.status,
        "total_hours": round(float(log.total_hours or 0.0), 2),
    }


@router.post("/check-in", status_code=status.HTTP_201_CREATED)
def check_in(
    payload: AttendancePunchPayload,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
) -> Dict[str, Any]:
    _ensure_kpi_and_attendance_columns(db)
    today = _today_ist()
    existing = (
        db.query(AttendanceLog)
        .filter(AttendanceLog.user_id == current_user.id, AttendanceLog.date == today)
        .first()
    )
    if existing and existing.check_in_time:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Already checked in for today.",
        )

    now_utc = datetime.now(timezone.utc)
    cutoff_minutes = _resolve_org_cutoff_minutes(db, current_user.organization_id)
    computed_status = _compute_attendance_status(now_utc, cutoff_minutes=cutoff_minutes)

    log = existing or AttendanceLog(user_id=current_user.id, date=today)
    log.check_in_time = now_utc
    log.check_in_lat = payload.lat
    log.check_in_lng = payload.lng
    log.check_in_location = _resolve_location_name(payload.lat, payload.lng, payload.location)
    log.status = computed_status

    if not existing:
        db.add(log)
    db.commit()
    db.refresh(log)
    return _serialize_log(log, current_user.name)


@router.post("/check-out")
def check_out(
    payload: AttendancePunchPayload,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
) -> Dict[str, Any]:
    _ensure_kpi_and_attendance_columns(db)
    today = _today_ist()
    log = (
        db.query(AttendanceLog)
        .filter(AttendanceLog.user_id == current_user.id, AttendanceLog.date == today)
        .first()
    )
    if not log or not log.check_in_time:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="You must check in before checking out.",
        )
    if log.check_out_time:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Already checked out for today.",
        )

    now_utc = datetime.now(timezone.utc)
    ci = log.check_in_time
    if ci.tzinfo is None:
        ci = ci.replace(tzinfo=timezone.utc)
    hours = max(0.0, (now_utc - ci).total_seconds() / 3600.0)

    log.check_out_time = now_utc
    log.check_out_lat = payload.lat
    log.check_out_lng = payload.lng
    log.check_out_location = _resolve_location_name(payload.lat, payload.lng, payload.location)
    log.total_hours = round(hours, 2)

    db.commit()
    db.refresh(log)
    return _serialize_log(log, current_user.name)


@router.get("/today")
def get_today_attendance(
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
) -> Dict[str, Any]:
    today = _today_ist()
    log = (
        db.query(AttendanceLog)
        .filter(AttendanceLog.user_id == current_user.id, AttendanceLog.date == today)
        .first()
    )
    if not log:
        return {
            "date": today.isoformat(),
            "checked_in": False,
            "checked_out": False,
            "status": None,
            "check_in_time": None,
            "check_out_time": None,
            "total_hours": 0.0,
            "log": None,
        }
    serialized = _serialize_log(log, current_user.name)
    return {
        "date": today.isoformat(),
        "checked_in": bool(log.check_in_time),
        "checked_out": bool(log.check_out_time),
        "status": log.status,
        "check_in_time": serialized["check_in_time"],
        "check_out_time": serialized["check_out_time"],
        "total_hours": serialized["total_hours"],
        "log": serialized,
    }


@router.get("/my-logs")
def get_my_attendance_logs(
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
) -> Dict[str, Any]:
    _ensure_kpi_and_attendance_columns(db)
    rows = (
        db.query(AttendanceLog)
        .filter(AttendanceLog.user_id == current_user.id)
        .order_by(AttendanceLog.date.desc())
        .limit(62)
        .all()
    )
    today_str = _today_ist().isoformat()
    month_prefix = today_str[:7]
    serialized = [_serialize_log(r, current_user.name) for r in rows]
    today_log = next((r for r in serialized if r["date"] == today_str), None)
    month_rows = [r for r in serialized if (r["date"] or "").startswith(month_prefix)]
    month_hours = round(sum(r["total_hours"] for r in month_rows), 2)

    return {
        "today": today_log,
        "month_days_present": len(month_rows),
        "month_total_hours": month_hours,
        "logs": serialized,
    }


@router.get("/today-all")
def get_today_all_attendance(
    db: Session = Depends(get_db),
    current_user: User = Depends(require_role(["admin", "hr", "product_engineer", "project_manager"])),
) -> Dict[str, Any]:
    today = _today_ist()
    q = (
        db.query(AttendanceLog, User.name)
        .join(User, User.id == AttendanceLog.user_id)
        .filter(AttendanceLog.date == today)
    )
    if current_user.organization_id:
        q = q.filter(User.organization_id == current_user.organization_id)
    rows = q.order_by(AttendanceLog.check_in_time.desc()).all()
    return {
        "date": today.isoformat(),
        "total_checked_in": len(rows),
        "items": [_serialize_log(log, name) for log, name in rows],
    }
