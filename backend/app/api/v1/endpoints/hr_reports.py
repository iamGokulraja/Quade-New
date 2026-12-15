"""
Phase 6: HR & Admin Excel Reporting Router (FastAPI + openpyxl).
Endpoints:
  - GET /api/v1/hr/reports/attendance?month={m}&year={y}
  - GET /api/v1/hr/reports/kpi?month={m}&year={y}
  - GET /api/v1/hr/reports/leaves?month={m}&year={y}
  - GET /api/v1/hr/reports/qc-grades?month={m}&year={y}
  - GET /api/v1/hr/reports/dashboard-summary
"""

import calendar
import io
from datetime import date, datetime, timedelta, timezone
from typing import Any, Optional, Sequence

from fastapi import APIRouter, Depends, Query
from fastapi.responses import StreamingResponse
from openpyxl import Workbook
from openpyxl.styles import Alignment, Border, Font, PatternFill, Side
from openpyxl.utils import get_column_letter
from sqlalchemy.orm import Session

from app.api.v1.endpoints.hr_kpi import (
    KPI_SCORE_ROLES,
    _ensure_kpi_and_attendance_columns,
    calculate_employee_kpi,
    compute_grade,
    get_or_default_kpi_settings,
    get_team_kpi_scores,
)
from app.core.database import get_db
from app.dependencies.auth import require_role
from app.models.hr_social import AttendanceLog, LeaveRequest
from app.models.user import User, UserRole

router = APIRouter(prefix="/hr/reports", tags=["HR Reports & Excel Exports"])

IST = timezone(timedelta(hours=5, minutes=30))

ROLE_DISPLAY_MAP = {
    "admin": "Admin",
    "hr": "HR",
    "project_manager": "Project Manager",
    "pm": "Project Manager",
    "team_lead": "Team Lead",
    "qc_reviewer": "QC",
    "qc": "QC",
    "engineer": "Employee",
    "employee": "Employee",
    "client": "Client",
}


def _resolve_period(month: Optional[int], year: Optional[int]) -> tuple[int, int]:
    today = datetime.now(IST).date()
    return month or today.month, year or today.year


def _format_role(role: Any) -> str:
    raw = (role.value if hasattr(role, "value") else str(role or "")).strip().lower()
    return ROLE_DISPLAY_MAP.get(raw, raw.replace("_", " ").title() or "Employee")


def _format_ist_dt(val: Any) -> str:
    if not val:
        return "—"
    if isinstance(val, str):
        try:
            dt = datetime.fromisoformat(val.replace("Z", "+00:00"))
        except ValueError:
            return val
    elif isinstance(val, datetime):
        dt = val
    elif isinstance(val, date):
        return val.strftime("%d %b %Y")
    else:
        return str(val)
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=timezone.utc)
    return dt.astimezone(IST).strftime("%d %b %Y, %I:%M %p")


def _build_styled_workbook(
    sheet_name: str,
    title: str,
    subtitle: str,
    headers: Sequence[str],
    rows: Sequence[Sequence[Any]],
    summary_rows: Optional[Sequence[tuple[str, Any]]] = None,
) -> Workbook:
    wb = Workbook()
    ws = wb.active
    ws.title = sheet_name[:31]

    num_cols = max(len(headers), 2)
    last_col_letter = get_column_letter(num_cols)

    title_fill = PatternFill(start_color="1E1B3A", end_color="1E1B3A", fill_type="solid")
    subtitle_fill = PatternFill(start_color="2A2650", end_color="2A2650", fill_type="solid")
    header_fill = PatternFill(start_color="4C3D8F", end_color="4C3D8F", fill_type="solid")
    zebra_fill = PatternFill(start_color="F6F5FC", end_color="F6F5FC", fill_type="solid")
    summary_hdr_fill = PatternFill(start_color="31295E", end_color="31295E", fill_type="solid")
    summary_row_fill = PatternFill(start_color="EDE9FA", end_color="EDE9FA", fill_type="solid")

    thin_side = Side(border_style="thin", color="D5D2E6")
    border = Border(left=thin_side, right=thin_side, top=thin_side, bottom=thin_side)

    # Row 1: Title Banner
    ws.merge_cells(f"A1:{last_col_letter}1")
    c_title = ws["A1"]
    c_title.value = title
    c_title.font = Font(name="Calibri", size=14, bold=True, color="FFFFFF")
    c_title.fill = title_fill
    c_title.alignment = Alignment(horizontal="left", vertical="center", indent=1)
    ws.row_dimensions[1].height = 28

    # Row 2: Subtitle
    ws.merge_cells(f"A2:{last_col_letter}2")
    c_sub = ws["A2"]
    c_sub.value = subtitle
    c_sub.font = Font(name="Calibri", size=10, italic=True, color="DDD8F5")
    c_sub.fill = subtitle_fill
    c_sub.alignment = Alignment(horizontal="left", vertical="center", indent=1)
    ws.row_dimensions[2].height = 20

    # Row 3: Blank spacer
    ws.row_dimensions[3].height = 8

    # Row 4: Table Headers
    ws.row_dimensions[4].height = 24
    for col_idx, h in enumerate(headers, start=1):
        cell = ws.cell(row=4, column=col_idx, value=h)
        cell.font = Font(name="Calibri", size=11, bold=True, color="FFFFFF")
        cell.fill = header_fill
        cell.alignment = Alignment(horizontal="center", vertical="center", wrap_text=True)
        cell.border = border

    # Data rows
    start_data_row = 5
    for r_idx, row_vals in enumerate(rows, start=start_data_row):
        ws.row_dimensions[r_idx].height = 20
        is_zebra = (r_idx - start_data_row) % 2 == 1
        for col_idx, val in enumerate(row_vals, start=1):
            cell = ws.cell(row=r_idx, column=col_idx, value=val)
            cell.font = Font(name="Calibri", size=10, color="1F2430")
            cell.border = border
            if is_zebra:
                cell.fill = zebra_fill
            if isinstance(val, (int, float)):
                cell.alignment = Alignment(horizontal="right", vertical="center")
                if isinstance(val, float):
                    cell.number_format = "0.00"
            else:
                cell.alignment = Alignment(horizontal="left", vertical="center", wrap_text=False)

    if not rows:
        ws.merge_cells(f"A{start_data_row}:{last_col_letter}{start_data_row}")
        empty_cell = ws.cell(row=start_data_row, column=1, value="No records found for the selected period.")
        empty_cell.font = Font(name="Calibri", size=10, italic=True, color="6B7280")
        empty_cell.alignment = Alignment(horizontal="center", vertical="center")
        ws.row_dimensions[start_data_row].height = 22
        next_row = start_data_row + 2
    else:
        next_row = start_data_row + len(rows) + 1

    # Summary block at the bottom
    if summary_rows:
        ws.merge_cells(f"A{next_row}:{last_col_letter}{next_row}")
        s_hdr = ws.cell(row=next_row, column=1, value="SUMMARY")
        s_hdr.font = Font(name="Calibri", size=11, bold=True, color="FFFFFF")
        s_hdr.fill = summary_hdr_fill
        s_hdr.alignment = Alignment(horizontal="left", vertical="center", indent=1)
        ws.row_dimensions[next_row].height = 23

        for offset, (label, val) in enumerate(summary_rows, start=1):
            r = next_row + offset
            ws.row_dimensions[r].height = 20
            c_lbl = ws.cell(row=r, column=1, value=label)
            c_lbl.font = Font(name="Calibri", size=10, bold=True, color="1E1B3A")
            c_lbl.fill = summary_row_fill
            c_lbl.alignment = Alignment(horizontal="left", vertical="center", indent=1)
            c_lbl.border = border

            c_val = ws.cell(row=r, column=2, value=val)
            c_val.font = Font(name="Calibri", size=10, bold=True, color="1E1B3A")
            c_val.fill = summary_row_fill
            if isinstance(val, (int, float)):
                c_val.alignment = Alignment(horizontal="right", vertical="center")
                if isinstance(val, float):
                    c_val.number_format = "0.00"
            else:
                c_val.alignment = Alignment(horizontal="left", vertical="center")
            c_val.border = border

            for extra_c in range(3, num_cols + 1):
                ec = ws.cell(row=r, column=extra_c, value=None)
                ec.fill = summary_row_fill
                ec.border = border

    # Auto-fit column widths (skip merged title/subtitle rows 1-3)
    for col_idx in range(1, num_cols + 1):
        col_letter = get_column_letter(col_idx)
        max_len = len(str(headers[col_idx - 1])) if col_idx <= len(headers) else 12
        for row_idx in range(4, ws.max_row + 1):
            val = ws.cell(row=row_idx, column=col_idx).value
            if val is None:
                continue
            # Ignore merged full-width banners
            if row_idx in (1, 2) or str(val) == "SUMMARY" or str(val).startswith("No records found"):
                continue
            max_len = max(max_len, len(str(val)))
        ws.column_dimensions[col_letter].width = max(14, min(max_len + 5, 48))

    ws.freeze_panes = "A5"
    return wb


def _xlsx_response(wb: Workbook, filename: str) -> StreamingResponse:
    buf = io.BytesIO()
    wb.save(buf)
    buf.seek(0)
    return StreamingResponse(
        buf,
        media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        headers={
            "Content-Disposition": f'attachment; filename="{filename}"',
            "Access-Control-Expose-Headers": "Content-Disposition",
        },
    )


def _internal_users_query(db: Session, current_user: User, include_all_staff: bool = False):
    if include_all_staff:
        q = db.query(User).filter(User.is_active == True, User.role != UserRole.CLIENT)  # noqa: E712
    else:
        q = db.query(User).filter(User.is_active == True, User.role.in_(KPI_SCORE_ROLES))  # noqa: E712
    if current_user.organization_id:
        q = q.filter(User.organization_id == current_user.organization_id)
    return q.order_by(User.name.asc()).all()


@router.get("/attendance")
def export_attendance_excel(
    month: Optional[int] = Query(default=None, ge=1, le=12),
    year: Optional[int] = Query(default=None, ge=2020, le=2100),
    db: Session = Depends(get_db),
    current_user: User = Depends(require_role(["admin", "hr"])),
) -> StreamingResponse:
    _ensure_kpi_and_attendance_columns(db)
    m, y = _resolve_period(month, year)
    month_label = f"{calendar.month_name[m]} {y}"
    last_day = calendar.monthrange(y, m)[1]
    start_d = date(y, m, 1)
    end_d = date(y, m, last_day)

    users = _internal_users_query(db, current_user, include_all_staff=True)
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

    rows = []
    total_present_org = 0
    total_late_org = 0
    total_hours_org = 0.0

    for u in users:
        logs = logs_by_user.get(u.id, [])
        present_logs = [a for a in logs if a.check_in_time is not None]
        days_present = len(present_logs)
        late_days = sum(1 for a in present_logs if (a.status or "").strip().lower() == "late")
        total_hours = round(sum(float(a.total_hours or 0.0) for a in present_logs), 2)
        avg_hours_day = round(total_hours / days_present, 2) if days_present > 0 else 0.0

        total_present_org += days_present
        total_late_org += late_days
        total_hours_org += total_hours

        rows.append([
            u.name,
            u.email,
            _format_role(u.role),
            days_present,
            late_days,
            total_hours,
            avg_hours_day,
        ])

    emp_count = len(users)
    mean_days_present = round(total_present_org / emp_count, 2) if emp_count > 0 else 0.0
    mean_late_days = round(total_late_org / emp_count, 2) if emp_count > 0 else 0.0
    mean_hours_emp = round(total_hours_org / emp_count, 2) if emp_count > 0 else 0.0
    mean_hours_per_day = round(total_hours_org / total_present_org, 2) if total_present_org > 0 else 0.0

    summary_rows = [
        ("Total Employees", emp_count),
        ("Total Days Present (All Employees)", total_present_org),
        ("Total Late Days (All Employees)", total_late_org),
        ("Total Hours Logged (All Employees)", round(total_hours_org, 2)),
        ("Average Days Present per Employee", mean_days_present),
        ("Average Late Days per Employee", mean_late_days),
        ("Average Hours Logged per Employee", mean_hours_emp),
        ("Average Hours per Present Day", mean_hours_per_day),
    ]

    wb = _build_styled_workbook(
        sheet_name="Attendance Report",
        title=f"QUADE Connect — Monthly Attendance Report ({month_label})",
        subtitle=f"Generated on {_format_ist_dt(datetime.now(IST))} IST",
        headers=[
            "Employee",
            "Email",
            "Role",
            "Total Days Present",
            "Late Days",
            "Total Hours Logged",
            "Avg Hours / Present Day",
        ],
        rows=rows,
        summary_rows=summary_rows,
    )
    return _xlsx_response(wb, f"quade_attendance_report_{y}_{m:02d}.xlsx")


@router.get("/kpi")
def export_kpi_excel(
    month: Optional[int] = Query(default=None, ge=1, le=12),
    year: Optional[int] = Query(default=None, ge=2020, le=2100),
    db: Session = Depends(get_db),
    current_user: User = Depends(require_role(["admin", "hr"])),
) -> StreamingResponse:
    _ensure_kpi_and_attendance_columns(db)
    m, y = _resolve_period(month, year)
    month_label = f"{calendar.month_name[m]} {y}"

    # Reuse exact Team KPI Scores payload so columns match the UI table 1:1
    data = get_team_kpi_scores(
        month=m,
        year=y,
        employee_id=None,
        role_filter=None,
        team_id=None,
        project_id=None,
        db=db,
        current_user=current_user,
    )
    items = data.get("items", [])

    rows = []
    for item in items:
        prev_score = item.get("previous_month_score")
        prev_display: Any = round(float(prev_score), 1) if prev_score is not None else "—"

        trend_raw = (item.get("trend") or "new").lower()
        trend_pct = item.get("trend_percent")
        if trend_raw == "new":
            trend_display = "New"
        elif trend_raw == "unchanged":
            trend_display = "Unchanged (0.0%)"
        elif trend_pct is not None:
            sign = "+" if float(trend_pct) > 0 else ""
            trend_display = f"{sign}{float(trend_pct):.1f}%"
        else:
            trend_display = trend_raw.title()

        rows.append([
            item.get("user_name") or "—",
            _format_role(item.get("user_role")),
            item.get("team_name") or "—",
            item.get("project_name") or "—",
            round(float(item.get("overall_score") or 0.0), 1),
            prev_display,
            trend_display,
            item.get("classification") or "Critical Risk",
            _format_ist_dt(item.get("last_updated")),
        ])

    scores = [float(i.get("overall_score") or 0.0) for i in items]
    emp_count = len(items)
    team_avg = round(float(data.get("team_average") or 0.0), 2)
    highest = round(max(scores), 2) if scores else 0.0
    lowest = round(min(scores), 2) if scores else 0.0
    locked_cnt = int(data.get("locked_count") or 0)

    summary_rows = [
        ("Total Employees Evaluated", emp_count),
        ("Team Average KPI Score", team_avg),
        ("Highest KPI Score", highest),
        ("Lowest KPI Score", lowest),
        ("Locked KPI Records", locked_cnt),
    ]

    wb = _build_styled_workbook(
        sheet_name="KPI Scores",
        title=f"QUADE Connect — Monthly KPI Score Report ({month_label})",
        subtitle=f"Team Avg: {team_avg} / 100  |  Generated on {_format_ist_dt(datetime.now(IST))} IST",
        headers=[
            "Employee",
            "Role",
            "Team",
            "Project",
            "Current KPI",
            "Previous Month",
            "Trend",
            "Performance Status",
            "Last Updated",
        ],
        rows=rows,
        summary_rows=summary_rows,
    )
    return _xlsx_response(wb, f"quade_kpi_report_{y}_{m:02d}.xlsx")


@router.get("/leaves")
def export_leaves_excel(
    month: Optional[int] = Query(default=None, ge=1, le=12),
    year: Optional[int] = Query(default=None, ge=2020, le=2100),
    db: Session = Depends(get_db),
    current_user: User = Depends(require_role(["admin", "hr"])),
) -> StreamingResponse:
    m, y = _resolve_period(month, year)
    month_label = f"{calendar.month_name[m]} {y}"
    last_day = calendar.monthrange(y, m)[1]
    start_d = date(y, m, 1)
    end_d = date(y, m, last_day)

    org_users = _internal_users_query(db, current_user, include_all_staff=True)
    user_by_id = {u.id: u for u in org_users}
    user_ids = list(user_by_id.keys())

    # Include ALL leave requests overlapping the selected month (Approved, Rejected, Pending)
    leave_rows = (
        db.query(LeaveRequest)
        .filter(
            LeaveRequest.user_id.in_(user_ids),
            LeaveRequest.start_date <= end_d,
            LeaveRequest.end_date >= start_d,
        )
        .order_by(LeaveRequest.start_date.asc(), LeaveRequest.created_at.asc())
        .all()
        if user_ids
        else []
    )

    # Resolve any approvers not already in user_by_id
    approver_ids = {lv.approved_by for lv in leave_rows if lv.approved_by and lv.approved_by not in user_by_id}
    if approver_ids:
        for ap in db.query(User).filter(User.id.in_(approver_ids)).all():
            user_by_id[ap.id] = ap

    rows = []
    approved_count = 0
    rejected_count = 0
    pending_count = 0
    approved_days = 0
    rejected_days = 0
    pending_days = 0
    total_days_all = 0

    for lv in leave_rows:
        emp = user_by_id.get(lv.user_id)
        approver = user_by_id.get(lv.approved_by) if lv.approved_by else None
        days = max(1, (lv.end_date - lv.start_date).days + 1) if (lv.start_date and lv.end_date) else 1
        status_clean = (lv.status or "pending").strip().lower()

        total_days_all += days
        if status_clean == "approved":
            approved_count += 1
            approved_days += days
        elif status_clean == "rejected":
            rejected_count += 1
            rejected_days += days
        else:
            pending_count += 1
            pending_days += days

        rows.append([
            emp.name if emp else "Employee",
            _format_role(emp.role) if emp else "Employee",
            lv.leave_type or "Casual",
            lv.start_date.strftime("%d %b %Y") if lv.start_date else "—",
            lv.end_date.strftime("%d %b %Y") if lv.end_date else "—",
            days,
            lv.reason or "—",
            status_clean.title(),
            approver.name if approver else "—",
            _format_ist_dt(lv.created_at),
        ])

    total_requests = len(leave_rows)
    mean_days_all = round(total_days_all / total_requests, 2) if total_requests > 0 else 0.0
    mean_days_approved = round(approved_days / approved_count, 2) if approved_count > 0 else 0.0
    approval_rate = round((approved_count / total_requests) * 100.0, 1) if total_requests > 0 else 0.0

    summary_rows = [
        ("Total Leave Requests", total_requests),
        ("Approved Leave Requests", approved_count),
        ("Rejected Leave Requests", rejected_count),
        ("Pending Leave Requests", pending_count),
        ("Total Approved Leave Days", approved_days),
        ("Total Rejected Leave Days", rejected_days),
        ("Total Leave Days (All Requests)", total_days_all),
        ("Average Days per Leave Request", mean_days_all),
        ("Average Days per Approved Leave", mean_days_approved),
        ("Approval Rate (%)", approval_rate),
    ]

    wb = _build_styled_workbook(
        sheet_name="Monthly Leave Report",
        title=f"QUADE Connect — Monthly Leave Report ({month_label})",
        subtitle=f"Includes Approved, Rejected & Pending Leaves  |  Generated on {_format_ist_dt(datetime.now(IST))} IST",
        headers=[
            "Employee",
            "Role",
            "Leave Type",
            "Start Date",
            "End Date",
            "Total Days",
            "Reason",
            "Status",
            "Approver",
            "Applied On",
        ],
        rows=rows,
        summary_rows=summary_rows,
    )
    return _xlsx_response(wb, f"quade_leave_report_{y}_{m:02d}.xlsx")


@router.get("/qc-grades")
def export_qc_grades_excel(
    month: Optional[int] = Query(default=None, ge=1, le=12),
    year: Optional[int] = Query(default=None, ge=2020, le=2100),
    db: Session = Depends(get_db),
    current_user: User = Depends(require_role(["admin", "hr"])),
) -> StreamingResponse:
    _ensure_kpi_and_attendance_columns(db)
    m, y = _resolve_period(month, year)
    month_label = f"{calendar.month_name[m]} {y}"
    users = _internal_users_query(db, current_user)

    cfg = get_or_default_kpi_settings(db, current_user.organization_id)
    qc_weight = float(cfg.get("qc_quality_weight", 25.0)) or 25.0

    rows = []
    total_wos = 0
    total_approved = 0
    total_reviews = 0
    total_errors = 0
    qc_scores: list[float] = []

    for u in users:
        kpi = calculate_employee_kpi(db, u, m, y, cfg=cfg)
        qc_score = float(kpi["qc_score"])
        pct = (qc_score / qc_weight) * 100.0
        grade = compute_grade(pct, cfg)
        metrics = kpi["metrics"]
        err_cnt = int(getattr(u, "error_count", 0) or 0)

        total_wos += int(metrics["total_assigned_work_orders"])
        total_approved += int(metrics["qc_approved_reviews"])
        total_reviews += int(metrics["total_qc_reviews"])
        total_errors += err_cnt
        qc_scores.append(qc_score)

        rows.append([
            u.name,
            u.email,
            _format_role(kpi["user_role"]),
            metrics["total_assigned_work_orders"],
            metrics["qc_approved_reviews"],
            metrics["total_qc_reviews"],
            err_cnt,
            round(qc_score, 2),
            grade,
        ])

    emp_count = len(users)
    mean_qc_score = round(sum(qc_scores) / emp_count, 2) if emp_count > 0 else 0.0
    summary_rows = [
        ("Total Employees Evaluated", emp_count),
        ("Total Assigned Work Orders", total_wos),
        ("Total QC Approved Reviews", total_approved),
        ("Total QC Reviews", total_reviews),
        ("Total Error Count", total_errors),
        (f"Average QC Score (out of {qc_weight:g})", mean_qc_score),
    ]

    wb = _build_styled_workbook(
        sheet_name="QC Grades",
        title=f"QUADE Connect — Monthly QC Grades Report ({month_label})",
        subtitle=f"Generated on {_format_ist_dt(datetime.now(IST))} IST",
        headers=[
            "Employee",
            "Email",
            "Role",
            "Total Assigned WOs",
            "QC Approved Reviews",
            "Total QC Reviews",
            "Error Count",
            f"QC Score ({qc_weight:g})",
            "Grade",
        ],
        rows=rows,
        summary_rows=summary_rows,
    )
    return _xlsx_response(wb, f"quade_qc_grades_{y}_{m:02d}.xlsx")


@router.get("/dashboard-summary")
def get_hr_dashboard_summary(
    db: Session = Depends(get_db),
    current_user: User = Depends(require_role(["HR", "ADMIN"])),
):
    """Phase 15: Dedicated HR Dashboard summary — KPIs, 7-day attendance trend, pending leaves, and new hires."""
    _ensure_kpi_and_attendance_columns(db)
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
