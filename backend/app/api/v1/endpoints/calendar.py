"""
Phase 12: Unified Calendar API Router (Team Leave + Project Deadlines + Work Order Deadlines + Public Holidays).

Endpoints:
  - GET    /api/v1/calendar/events?month={m}&year={y}  (Unified JSON array of calendar events)
  - POST   /api/v1/calendar/holidays                   (Admin & HR: add a public holiday)
  - DELETE /api/v1/calendar/holidays/{holiday_id}      (Admin & HR: delete a public holiday)
"""

import calendar as py_calendar
from datetime import date as date_type, datetime, timezone
from typing import Any, Dict, List, Optional

from fastapi import APIRouter, Depends, HTTPException, Query, status
from pydantic import BaseModel, Field
from sqlalchemy import func, or_
from sqlalchemy.orm import Session

from app.api.v1.endpoints.auth import get_current_user
from app.core.database import get_db
from app.dependencies.auth import require_role
from app.models.hr_social import LeaveRequest, PublicHoliday
from app.models.operations import WorkOrder
from app.models.project import Project
from app.models.user import User

router = APIRouter(prefix="/calendar", tags=["Unified Calendar"])

COLOR_LEAVE = "#3b82f6"       # Blue
COLOR_PROJECT = "#ef4444"     # Red
COLOR_WORK_ORDER = "#f97316"  # Orange
COLOR_HOLIDAY = "#10b981"     # Green


class CreateHolidayPayload(BaseModel):
    name: str = Field(..., min_length=2, max_length=160)
    date: date_type
    description: Optional[str] = Field(default=None, max_length=500)


@router.get("/events")
def get_calendar_events(
    month: Optional[int] = Query(default=None, ge=1, le=12),
    year: Optional[int] = Query(default=None, ge=2000, le=2100),
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
) -> List[Dict[str, Any]]:
    """Return unified calendar events: Approved Leave (Blue), Project Deadlines (Red),
    Work Order Deadlines (Orange), and Public Holidays (Purple)."""
    now = datetime.now(timezone.utc)
    target_month = month or now.month
    target_year = year or now.year

    last_day = py_calendar.monthrange(target_year, target_month)[1]
    month_start = date_type(target_year, target_month, 1)
    month_end = date_type(target_year, target_month, last_day)

    events: List[Dict[str, Any]] = []

    # 1. Leave Events (Approved leaves overlapping the month) — Blue
    leave_q = (
        db.query(LeaveRequest, User.name)
        .join(User, User.id == LeaveRequest.user_id)
        .filter(
            func.lower(LeaveRequest.status) == "approved",
            LeaveRequest.start_date <= month_end,
            LeaveRequest.end_date >= month_start,
        )
    )
    if current_user.organization_id:
        leave_q = leave_q.filter(User.organization_id == current_user.organization_id)

    for leave, user_name in leave_q.all():
        events.append(
            {
                "id": f"leave:{leave.id}",
                "title": f"{user_name} - {leave.leave_type} Leave",
                "start": leave.start_date.isoformat(),
                "end": leave.end_date.isoformat(),
                "type": "leave",
                "color": COLOR_LEAVE,
                "link": "/dashboard/hr/leave",
            }
        )

    # 2. Project Deadlines (due_date within the month) — Red
    proj_q = db.query(Project).filter(
        Project.is_archived == False,  # noqa: E712
        Project.due_date.isnot(None),
        Project.due_date >= month_start,
        Project.due_date <= month_end,
    )
    if current_user.organization_id:
        proj_q = proj_q.filter(Project.organization_id == current_user.organization_id)

    for p in proj_q.all():
        due_iso = p.due_date.isoformat()
        events.append(
            {
                "id": f"project:{p.id}",
                "title": f"{p.name} - Final Delivery",
                "start": due_iso,
                "end": due_iso,
                "type": "project",
                "color": COLOR_PROJECT,
                "link": f"/projects/{p.id}/workspace",
            }
        )

    # 3. Work Order Deadlines (due_date or target_date within the month) — Orange
    wo_due_expr = func.coalesce(WorkOrder.due_date, WorkOrder.target_date)
    wo_q = db.query(WorkOrder).filter(
        wo_due_expr.isnot(None),
        wo_due_expr >= month_start,
        wo_due_expr <= month_end,
    )
    if current_user.organization_id:
        wo_q = wo_q.filter(WorkOrder.organization_id == current_user.organization_id)

    for wo in wo_q.all():
        eff_due = wo.due_date or wo.target_date
        if not eff_due:
            continue
        due_iso = eff_due.isoformat()
        wo_label = wo.code or wo.wo_number or "WO"
        events.append(
            {
                "id": f"work_order:{wo.id}",
                "title": f"{wo_label} - {wo.scope} Due",
                "start": due_iso,
                "end": due_iso,
                "type": "work_order",
                "color": COLOR_WORK_ORDER,
                "link": f"/projects/{wo.project_id}/work-orders/{wo.id}",
            }
        )

    # 4. Public Holidays — Green
    hol_q = db.query(PublicHoliday).filter(
        PublicHoliday.date >= month_start,
        PublicHoliday.date <= month_end,
    )
    if current_user.organization_id:
        hol_q = hol_q.filter(
            or_(
                PublicHoliday.organization_id == current_user.organization_id,
                PublicHoliday.organization_id.is_(None),
            )
        )

    for h in hol_q.order_by(PublicHoliday.date.asc()).all():
        d_iso = h.date.isoformat()
        events.append(
            {
                "id": f"holiday:{h.id}",
                "title": h.name,
                "start": d_iso,
                "end": d_iso,
                "type": "holiday",
                "color": COLOR_HOLIDAY,
                "link": None,
            }
        )

    events.sort(key=lambda e: (e["start"], e["type"], e["title"]))
    return events


@router.post("/holidays", status_code=status.HTTP_201_CREATED)
def create_public_holiday(
    payload: CreateHolidayPayload,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_role(["admin", "hr"])),
) -> Dict[str, Any]:
    """Admin & HR: add a public holiday to the unified calendar."""
    holiday = PublicHoliday(
        name=payload.name.strip(),
        date=payload.date,
        description=(payload.description or "").strip() or None,
        organization_id=current_user.organization_id,
        created_by=current_user.id,
    )
    db.add(holiday)
    db.commit()
    db.refresh(holiday)
    d_iso = holiday.date.isoformat()
    return {
        "id": f"holiday:{holiday.id}",
        "holiday_id": holiday.id,
        "name": holiday.name,
        "date": d_iso,
        "description": holiday.description,
        "title": holiday.name,
        "start": d_iso,
        "end": d_iso,
        "type": "holiday",
        "color": COLOR_HOLIDAY,
        "link": None,
    }


@router.delete("/holidays/{holiday_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_public_holiday(
    holiday_id: str,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_role(["admin", "hr"])),
):
    """Admin & HR: delete a public holiday."""
    clean_id = holiday_id.replace("holiday:", "")
    holiday = db.get(PublicHoliday, clean_id)
    if not holiday:
        raise HTTPException(status_code=404, detail="Public holiday not found.")
    db.delete(holiday)
    db.commit()
    return None
