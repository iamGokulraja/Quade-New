"""
Phase 6: HR & Admin CSV Reporting Router (FastAPI + Python built-in `csv`).
Endpoints:
  - GET /api/v1/hr/reports/attendance?month={m}&year={y}
  - GET /api/v1/hr/reports/kpi?month={m}&year={y}
  - GET /api/v1/hr/reports/qc-grades?month={m}&year={y}
"""

import calendar
import csv
import io
from datetime import date, datetime, timedelta, timezone
from typing import Optional

from fastapi import APIRouter, Depends, Query
from fastapi.responses import StreamingResponse
from sqlalchemy.orm import Session

from app.api.v1.endpoints.hr_kpi import KPI_SCORE_ROLES, calculate_employee_kpi, compute_grade, get_or_default_kpi_settings
from app.core.database import get_db
from app.dependencies.auth import require_role
from app.models.hr_social import AttendanceLog, LeaveRequest
from app.models.user import User, UserRole

router = APIRouter(prefix="/hr/reports", tags=["HR Reports & CSV Exports"])

IST = timezone(timedelta(hours=5, minutes=30))


def _resolve_period(month: Optional[int], year: Optional[int]) -> tuple[int, int]:
    today = datetime.now(IST).date()
    return month or today.month, year or today.year


def _csv_response(buf: io.StringIO, filename: str) -> StreamingResponse:
    buf.seek(0)
    return StreamingResponse(
        iter([buf.getvalue()]),
        media_type="text/csv; charset=utf-8",
        headers={"Content-Disposition": f'attachment; filename="{filename}"'},
    )


def _internal_users_query(db: Session, current_user: User):
    q = db.query(User).filter(User.is_active == True, User.role.in_(KPI_SCORE_ROLES))  # noqa: E712
    if current_user.organization_id:
        q = q.filter(User.organization_id == current_user.organization_id)
    return q.order_by(User.name.asc()).all()


@router.get("/attendance")
def export_attendance_csv(
    month: Optional[int] = Query(default=None, ge=1, le=12),
    year: Optional[int] = Query(default=None, ge=2020, le=2100),
    db: Session = Depends(get_db),
    current_user: User = Depends(require_role(["admin", "hr"])),
) -> StreamingResponse:
    m, y = _resolve_period(month, year)
    last_day = calendar.monthrange(y, m)[1]
    start_d = date(y, m, 1)
    end_d = date(y, m, last_day)

    users = _internal_users_query(db, current_user)
    buf = io.StringIO()
    writer = csv.writer(buf)
    writer.writerow(["Name", "Email", "Total Days Present", "Late Days", "Total Hours Logged"])

    user_ids = [u.id for u in users]
    logs_by_user: dict[str, list[AttendanceLog]] = {uid: [] for uid in user_ids}
    if user_ids:
        all_logs = (
            db.query(AttendanceLog)
            .filter(
                AttendanceLog.user_id.in_(user_ids),
                AttendanceLog.date >= start_d,
                AttendanceLog.date <= end_d,
            )
            .all()
        )
        for row in all_logs:
            logs_by_user.setdefault(row.user_id, []).append(row)

    for u in users:
        logs = logs_by_user.get(u.id, [])
        present_logs = [a for a in logs if a.check_in_time is not None]
        late_days = sum(1 for a in present_logs if (a.status or "").strip().lower() == "late")
        total_hours = round(sum(float(a.total_hours or 0.0) for a in present_logs), 2)
        writer.writerow([u.name, u.email, len(present_logs), late_days, total_hours])

    return _csv_response(buf, f"quade_attendance_report_{y}_{m:02d}.csv")


@router.get("/kpi")
def export_kpi_csv(
    month: Optional[int] = Query(default=None, ge=1, le=12),
    year: Optional[int] = Query(default=None, ge=2020, le=2100),
    db: Session = Depends(get_db),
    current_user: User = Depends(require_role(["admin", "hr"])),
) -> StreamingResponse:
    m, y = _resolve_period(month, year)
    users = _internal_users_query(db, current_user)

    buf = io.StringIO()
    writer = csv.writer(buf)
    writer.writerow([
        "Name",
        "Overall KPI Score",
        "Attendance Score",
        "On-Time Score",
        "Task Score",
        "QC Score",
        "Ownership Score",
        "Status",
    ])

    cfg = get_or_default_kpi_settings(db, current_user.organization_id)
    for u in users:
        kpi = calculate_employee_kpi(db, u, m, y, cfg=cfg)
        writer.writerow([
            kpi["user_name"],
            kpi["overall_score"],
            kpi["attendance_score"],
            kpi["on_time_score"],
            kpi["task_score"],
            kpi["qc_score"],
            kpi["ownership_score"],
            "LOCKED" if kpi["is_locked"] else "LIVE",
        ])

    return _csv_response(buf, f"quade_kpi_report_{y}_{m:02d}.csv")


@router.get("/qc-grades")
def export_qc_grades_csv(
    month: Optional[int] = Query(default=None, ge=1, le=12),
    year: Optional[int] = Query(default=None, ge=2020, le=2100),
    db: Session = Depends(get_db),
    current_user: User = Depends(require_role(["admin", "hr"])),
) -> StreamingResponse:
    m, y = _resolve_period(month, year)
    users = _internal_users_query(db, current_user)

    cfg = get_or_default_kpi_settings(db, current_user.organization_id)
    qc_weight = float(cfg.get("qc_quality_weight", 25.0)) or 25.0

    buf = io.StringIO()
    writer = csv.writer(buf)
    writer.writerow([
        "Name",
        "Email",
        "Role",
        "Total Assigned WOs",
        "QC Approved Reviews",
        "Total QC Reviews",
        "Error Count",
        f"QC Score ({qc_weight:g})",
        "Grade",
    ])

    for u in users:
        kpi = calculate_employee_kpi(db, u, m, y, cfg=cfg)
        qc_score = float(kpi["qc_score"])
        pct = (qc_score / qc_weight) * 100.0
        grade = compute_grade(pct, cfg)
        metrics = kpi["metrics"]
        writer.writerow([
            u.name,
            u.email,
            kpi["user_role"],
            metrics["total_assigned_work_orders"],
            metrics["qc_approved_reviews"],
            metrics["total_qc_reviews"],
            int(getattr(u, "error_count", 0) or 0),
            qc_score,
            grade,
        ])

    return _csv_response(buf, f"quade_qc_grades_{y}_{m:02d}.csv")


@router.get("/dashboard-summary")
def get_hr_dashboard_summary(
    db: Session = Depends(get_db),
    current_user: User = Depends(require_role(["HR", "ADMIN"])),
):
    """Phase 15: Dedicated HR Dashboard summary — KPIs, 7-day attendance trend, pending leaves, and new hires."""
    today = datetime.now(IST).date()
    seven_days_ago = today - timedelta(days=6)
    thirty_days_ago = datetime.now(timezone.utc) - timedelta(days=30)

    users = _internal_users_query(db, current_user)
    user_ids = [u.id for u in users]
    user_by_id = {u.id: u for u in users}

    # 7-day attendance logs
    att_logs = (
        db.query(AttendanceLog)
        .filter(
            AttendanceLog.user_id.in_(user_ids) if user_ids else False,
            AttendanceLog.date >= seven_days_ago,
            AttendanceLog.date <= today,
        )
        .all()
        if user_ids
        else []
    )

    # Approved leaves overlapping the 7-day window
    approved_leaves = (
        db.query(LeaveRequest)
        .filter(
            LeaveRequest.user_id.in_(user_ids) if user_ids else False,
            LeaveRequest.status.ilike("approved"),
            LeaveRequest.start_date <= today,
            LeaveRequest.end_date >= seven_days_ago,
        )
        .all()
        if user_ids
        else []
    )

    # Pending leave requests
    pending_leaves_rows = (
        db.query(LeaveRequest)
        .filter(
            LeaveRequest.user_id.in_(user_ids) if user_ids else False,
            LeaveRequest.status.ilike("pending"),
        )
        .order_by(LeaveRequest.created_at.desc())
        .all()
        if user_ids
        else []
    )

    # Build 7-day trend
    trend = []
    for offset in range(6, -1, -1):
        d = today - timedelta(days=offset)
        day_logs = [a for a in att_logs if a.date == d]
        present_cnt = sum(1 for a in day_logs if (a.status or "").lower() == "present")
        late_cnt = sum(1 for a in day_logs if (a.status or "").lower() == "late")
        leave_user_ids = {
            lv.user_id for lv in approved_leaves if lv.start_date <= d <= lv.end_date
        }
        trend.append(
            {
                "date": d.isoformat(),
                "label": d.strftime("%a %d"),
                "present": present_cnt,
                "late": late_cnt,
                "on_leave": len(leave_user_ids),
            }
        )

    today_stats = trend[-1] if trend else {"present": 0, "late": 0, "on_leave": 0}
    present_today = today_stats["present"] + today_stats["late"]
    on_leave_today = today_stats["on_leave"]

    pending_leave_requests = []
    for lv in pending_leaves_rows:
        u = user_by_id.get(lv.user_id)
        pending_leave_requests.append(
            {
                "id": lv.id,
                "user_id": lv.user_id,
                "user_name": u.name if u else "Employee",
                "user_role": (u.role.value if u and hasattr(u.role, "value") else (str(u.role) if u else "")),
                "leave_type": lv.leave_type,
                "start_date": lv.start_date.isoformat() if lv.start_date else None,
                "end_date": lv.end_date.isoformat() if lv.end_date else None,
                "reason": lv.reason,
                "status": lv.status,
            }
        )

    # New Hires (users created in the last 30 days)
    def _created_at_utc(u: User) -> datetime:
        dt = u.created_at
        if dt is None:
            return datetime.min.replace(tzinfo=timezone.utc)
        return dt.replace(tzinfo=timezone.utc) if dt.tzinfo is None else dt

    new_hires = []
    for u in sorted(users, key=_created_at_utc, reverse=True):
        if u.created_at is None:
            continue
        created = _created_at_utc(u)
        if created >= thirty_days_ago:
            new_hires.append(
                {
                    "id": u.id,
                    "name": u.name,
                    "email": u.email,
                    "role": u.role.value if hasattr(u.role, "value") else str(u.role),
                    "created_at": created.isoformat(),
                }
            )

    return {
        "total_employees": len(users),
        "present_today": present_today,
        "on_leave_today": on_leave_today,
        "pending_leaves_count": len(pending_leave_requests),
        "attendance_trend_7d": trend,
        "pending_leave_requests": pending_leave_requests,
        "new_hires": new_hires,
    }
