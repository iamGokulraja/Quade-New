"""
Phase 3: HR Daily Worklogs Router (FastAPI + SQLAlchemy).
Endpoints:
  - POST /api/v1/hr/worklogs/submit     (Upsert morning_plan & eod_pulse for today)
  - GET  /api/v1/hr/worklogs/my-logs    (User's recent daily worklogs + today's state)
  - GET  /api/v1/hr/worklogs/team-logs  (PM, TL, HR, Admin: current week's team worklogs)
"""

from datetime import date as date_type, datetime, timedelta, timezone
from typing import Any, Dict, Optional

from fastapi import APIRouter, Depends, HTTPException, status
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from app.api.v1.endpoints.auth import get_current_user
from app.core.database import get_db
from app.dependencies.auth import _normalize_role, require_role
from app.models.hr_social import DailyWorklog
from app.models.user import User

router = APIRouter(prefix="/hr/worklogs", tags=["HR Daily Worklogs"])

IST = timezone(timedelta(hours=5, minutes=30))
MORNING_CUTOFF_HOUR_IST = 12
MORNING_DUE_TIME_LABEL = "9:00 AM IST"
EOD_UNLOCK_HOUR_IST = 16
WORKLOG_ALLOWED_ROLES = [
    "engineer",
    "user",
    "qc_reviewer",
    "qc",
    "team_lead",
    "project_manager",
    "pm",
    "product_engineer",
]
WORKLOG_MANAGER_ROLES = ["team_lead", "project_manager", "pm", "product_engineer"]
TEAM_VIEWER_ROLES = set(WORKLOG_MANAGER_ROLES)


def _get_direct_reports(db: Session, current_user: User) -> list[User]:
    """Return active users who directly report to `current_user` in the org hierarchy.
    - PM / Product Engineer -> their reporting Team Leads (and any direct reports via manager_id)
    - Team Lead -> their reporting Employees / QC (via manager_id or OrgTeam.team_lead_id)
    - QC Lead (qc_reviewer with direct reports) -> their reporting QC reviewers
    - Regular Employee / QC -> []
    """
    from app.models.hr_social import OrgTeam

    my_role = _normalize_role(current_user.role)
    if my_role not in set(WORKLOG_ALLOWED_ROLES):
        return []

    users_q = db.query(User).filter(User.is_active.is_(True))
    if current_user.organization_id:
        users_q = users_q.filter(User.organization_id == current_user.organization_id)
    all_active = users_q.order_by(User.name.asc()).all()

    if my_role in {"project_manager", "pm", "product_engineer"}:
        return [
            u
            for u in all_active
            if u.id != current_user.id
            and u.manager_id == current_user.id
            and _normalize_role(u.role) in set(WORKLOG_ALLOWED_ROLES)
        ]

    led_team_ids = {
        t.id
        for t in db.query(OrgTeam).filter(OrgTeam.team_lead_id == current_user.id).all()
    }

    if my_role == "team_lead":
        return [
            u
            for u in all_active
            if u.id != current_user.id
            and _normalize_role(u.role) in {"engineer", "user", "qc_reviewer", "qc"}
            and (u.manager_id == current_user.id or (u.team_id and u.team_id in led_team_ids))
        ]

    if my_role in {"qc_reviewer", "qc"}:
        return [
            u
            for u in all_active
            if u.id != current_user.id
            and _normalize_role(u.role) in {"qc_reviewer", "qc"}
            and (u.manager_id == current_user.id or (u.team_id and u.team_id in led_team_ids))
        ]

    return []


class WorklogSubmitPayload(BaseModel):
    date: Optional[date_type] = None
    morning_plan: Optional[str] = Field(default=None, max_length=4000)
    eod_pulse: Optional[str] = Field(default=None, max_length=2000)


def _now_ist() -> datetime:
    return datetime.now(IST)


def has_submitted_morning_plan_today(db: Session, user: User) -> bool:
    """Return True if the user has submitted a non-empty morning_plan in daily_worklogs for today."""
    today_ist = _now_ist().date()
    wl = (
        db.query(DailyWorklog)
        .filter(DailyWorklog.user_id == user.id, DailyWorklog.date == today_ist)
        .first()
    )
    return bool(wl and (wl.morning_plan or "").strip())


def require_morning_plan_for_work(db: Session, user: User) -> None:
    """Phase 13 Gatekeeper: block starting a work timer until today's Morning Plan is submitted."""
    if not has_submitted_morning_plan_today(db, user):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="You must submit your Morning Plan before starting work.",
        )


def _serialize_worklog(
    w: DailyWorklog,
    user_name: Optional[str] = None,
    user_role: Optional[str] = None,
) -> Dict[str, Any]:
    return {
        "id": w.id,
        "user_id": w.user_id,
        "user_name": user_name,
        "user_role": user_role,
        "date": w.date.isoformat() if w.date else None,
        "morning_plan": w.morning_plan,
        "eod_pulse": w.eod_pulse,
        "created_at": w.created_at.isoformat() if w.created_at else None,
        "updated_at": w.updated_at.isoformat() if w.updated_at else None,
    }


@router.post("/submit", status_code=status.HTTP_201_CREATED)
def submit_daily_worklog(
    payload: WorklogSubmitPayload,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_role(WORKLOG_ALLOWED_ROLES)),
) -> Dict[str, Any]:
    now_ist = _now_ist()
    target_date = payload.date or now_ist.date()
    is_before_noon = now_ist.hour < MORNING_CUTOFF_HOUR_IST

    existing = (
        db.query(DailyWorklog)
        .filter(DailyWorklog.user_id == current_user.id, DailyWorklog.date == target_date)
        .first()
    )

    morning_saved = False
    if existing:
        # Save morning_plan if before 12:00 PM IST, or if morning_plan was not yet submitted
        if payload.morning_plan is not None and (is_before_noon or not existing.morning_plan):
            existing.morning_plan = payload.morning_plan.strip() or existing.morning_plan
            morning_saved = True
        if payload.eod_pulse is not None:
            existing.eod_pulse = payload.eod_pulse.strip()
        db.commit()
        db.refresh(existing)
        res = _serialize_worklog(existing, current_user.name)
        res["morning_plan_saved"] = morning_saved
        res["is_before_noon_ist"] = is_before_noon
        return res

    wl = DailyWorklog(
        user_id=current_user.id,
        date=target_date,
        morning_plan=(payload.morning_plan or "").strip() or None,
        eod_pulse=(payload.eod_pulse or "").strip() or None,
    )
    db.add(wl)
    db.commit()
    db.refresh(wl)
    res = _serialize_worklog(wl, current_user.name)
    res["morning_plan_saved"] = bool(wl.morning_plan)
    res["is_before_noon_ist"] = is_before_noon
    return res


@router.get("/my-logs")
def get_my_worklogs(
    db: Session = Depends(get_db),
    current_user: User = Depends(require_role(WORKLOG_ALLOWED_ROLES)),
) -> Dict[str, Any]:
    now_ist = _now_ist()
    today_str = now_ist.date().isoformat()
    role = _normalize_role(current_user.role)

    rows = (
        db.query(DailyWorklog)
        .filter(DailyWorklog.user_id == current_user.id)
        .order_by(DailyWorklog.date.desc())
        .limit(31)
        .all()
    )
    serialized = [_serialize_worklog(r, current_user.name) for r in rows]
    today_log = next((r for r in serialized if r["date"] == today_str), None)

    return {
        "today": today_log,
        "today_date": today_str,
        "can_edit_morning_plan": now_ist.hour < MORNING_CUTOFF_HOUR_IST or not (today_log and today_log.get("morning_plan")),
        "can_submit_eod": now_ist.hour >= EOD_UNLOCK_HOUR_IST,
        "can_view_team": role in TEAM_VIEWER_ROLES,
        "items": serialized,
        "total": len(serialized),
    }


@router.get("/team-logs")
def get_team_worklogs(
    db: Session = Depends(get_db),
    current_user: User = Depends(require_role(WORKLOG_MANAGER_ROLES)),
) -> Dict[str, Any]:
    """Return team worklogs for the current week (Monday -> Sunday IST)."""
    today_ist = _now_ist().date()
    week_start = today_ist - timedelta(days=today_ist.weekday())
    week_end = week_start + timedelta(days=6)

    q = (
        db.query(DailyWorklog, User.name, User.role)
        .join(User, User.id == DailyWorklog.user_id)
        .filter(DailyWorklog.date >= week_start, DailyWorklog.date <= week_end)
    )
    if current_user.organization_id:
        q = q.filter(User.organization_id == current_user.organization_id)

    rows = q.order_by(DailyWorklog.date.desc(), DailyWorklog.updated_at.desc()).limit(200).all()
    items = [
        _serialize_worklog(
            wl,
            uname,
            urole.value if hasattr(urole, "value") else str(urole),
        )
        for wl, uname, urole in rows
    ]
    return {
        "week_start": week_start.isoformat(),
        "week_end": week_end.isoformat(),
        "items": items,
        "total": len(items),
    }


# ══════════════════════════════════════════════════════════════════════════════
# QUADE CONNECT Structured Daily Worklog (Plan Sheet + 10-Sec Pulse + PM Worklog + Team Ack)
# ══════════════════════════════════════════════════════════════════════════════


class WorklogSlotRow(BaseModel):
    id: Optional[str] = None
    start_time: str = "08:30"
    end_time: str = "10:30"
    project_id: Optional[str] = None
    project_name: Optional[str] = None
    task_name: str = ""
    deliverable: Optional[str] = ""
    priority: str = "normal"  # urgent | high | normal | low
    notes: Optional[str] = ""
    is_break: bool = False
    carried_over: bool = False
    done: bool = False
    not_done_reason: Optional[str] = None


class WorklogPlanSavePayload(BaseModel):
    plan_date: Optional[date_type] = None
    rows: list[WorklogSlotRow] = Field(default_factory=list)
    submit: bool = False


class PulseItemPayload(BaseModel):
    row_id: str
    done: bool = False
    reason: Optional[str] = None


class WorklogPulsePayload(BaseModel):
    plan_date: Optional[date_type] = None
    energy: Optional[str] = None
    items: list[PulseItemPayload] = Field(default_factory=list)


class WorklogAckPayload(BaseModel):
    comment: Optional[str] = Field(default=None, max_length=240)


class PmWorklogEntryPayload(BaseModel):
    work_date: Optional[date_type] = None
    project_id: Optional[str] = None
    project_name: Optional[str] = None
    activity: str = Field(..., min_length=1, max_length=200)
    description: str = Field(..., min_length=1, max_length=4000)
    estimated_hours: float = Field(..., gt=0, le=24)
    actual_hours: float = Field(default=0.0, ge=0, le=24)
    status: str = Field(default="planned")  # planned | in_progress | completed | blocked
    blockers: Optional[str] = Field(default=None, max_length=2000)


def _serialize_plan(
    plan,
    user_name: Optional[str] = None,
    user_role: Optional[str] = None,
    ack_by_name: Optional[str] = None,
) -> Dict[str, Any]:
    import json

    try:
        rows = json.loads(plan.rows_json or "[]")
    except Exception:
        rows = []
    return {
        "id": plan.id,
        "user_id": plan.user_id,
        "user_name": user_name,
        "user_role": user_role,
        "plan_date": plan.plan_date.isoformat() if plan.plan_date else None,
        "status": plan.status,
        "rows": rows,
        "energy": plan.energy,
        "submitted_at": plan.submitted_at.isoformat() if plan.submitted_at else None,
        "pulse_sent_at": plan.pulse_sent_at.isoformat() if plan.pulse_sent_at else None,
        "ack_by": plan.ack_by,
        "ack_by_name": ack_by_name,
        "ack_at": plan.ack_at.isoformat() if plan.ack_at else None,
        "ack_comment": plan.ack_comment,
        "updated_at": plan.updated_at.isoformat() if plan.updated_at else None,
    }


def _serialize_pm_entry(entry, user_name: Optional[str] = None, user_role: Optional[str] = None) -> Dict[str, Any]:
    return {
        "id": entry.id,
        "user_id": entry.user_id,
        "user_name": user_name,
        "user_role": user_role,
        "work_date": entry.work_date.isoformat() if entry.work_date else None,
        "project_id": entry.project_id,
        "project_name": entry.project_name,
        "activity": entry.activity,
        "description": entry.description,
        "estimated_hours": entry.estimated_hours,
        "actual_hours": entry.actual_hours,
        "status": entry.status,
        "blockers": entry.blockers,
        "created_at": entry.created_at.isoformat() if entry.created_at else None,
        "updated_at": entry.updated_at.isoformat() if entry.updated_at else None,
    }


@router.get("/plan")
def get_my_worklog_plan(
    plan_date: Optional[date_type] = None,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_role(WORKLOG_ALLOWED_ROLES)),
) -> Dict[str, Any]:
    """Return user's structured daily plan sheet, previous plan, carry-forward tasks, recent dates, and reporting manager."""
    import json
    from app.models.hr_social import OrgTeam, WorklogPlan

    target_date = plan_date or _now_ist().date()
    plan = (
        db.query(WorklogPlan)
        .filter(WorklogPlan.user_id == current_user.id, WorklogPlan.plan_date == target_date)
        .first()
    )

    prev = (
        db.query(WorklogPlan)
        .filter(WorklogPlan.user_id == current_user.id, WorklogPlan.plan_date < target_date)
        .order_by(WorklogPlan.plan_date.desc())
        .first()
    )

    recent_rows = (
        db.query(WorklogPlan.plan_date, WorklogPlan.status)
        .filter(WorklogPlan.user_id == current_user.id)
        .order_by(WorklogPlan.plan_date.desc())
        .limit(14)
        .all()
    )
    recent_dates = [
        {"date": r[0].isoformat(), "status": r[1]} for r in recent_rows if r[0]
    ]

    # Resolve reporting manager from hierarchy (manager_id or OrgTeam.team_lead_id)
    manager_user = None
    if current_user.manager_id:
        manager_user = db.query(User).filter(User.id == current_user.manager_id).first()
    if not manager_user and current_user.team_id:
        team = db.query(OrgTeam).filter(OrgTeam.id == current_user.team_id).first()
        if team and team.team_lead_id and team.team_lead_id != current_user.id:
            manager_user = db.query(User).filter(User.id == team.team_lead_id).first()

    carry_forward = []
    if not plan and prev and prev.pulse_sent_at:
        try:
            prev_rows = json.loads(prev.rows_json or "[]")
        except Exception:
            prev_rows = []
        for r in prev_rows:
            if not r.get("is_break") and not r.get("done") and (r.get("task_name") or "").strip():
                carry_forward.append(
                    {
                        "project_id": r.get("project_id"),
                        "project_name": r.get("project_name"),
                        "task_name": r.get("task_name"),
                        "deliverable": r.get("deliverable") or "",
                        "priority": r.get("priority") or "normal",
                        "notes": r.get("not_done_reason") or r.get("notes") or "",
                        "carried_over": True,
                    }
                )

    ack_name = None
    if plan and plan.ack_by:
        ack_user = db.query(User).filter(User.id == plan.ack_by).first()
        ack_name = ack_user.name if ack_user else None

    direct_reports = _get_direct_reports(db, current_user)
    my_role = _normalize_role(current_user.role)
    can_view_team = my_role in TEAM_VIEWER_ROLES or len(direct_reports) > 0

    return {
        "today_date": _now_ist().date().isoformat(),
        "plan_date": target_date.isoformat(),
        "morning_due_time": MORNING_DUE_TIME_LABEL,
        "can_view_team": can_view_team,
        "direct_reports_count": len(direct_reports),
        "reporting_manager": (
            {
                "id": manager_user.id,
                "name": manager_user.name,
                "role": _normalize_role(manager_user.role),
            }
            if manager_user
            else None
        ),
        "recent_dates": recent_dates,
        "plan": _serialize_plan(plan, current_user.name, _normalize_role(current_user.role), ack_name) if plan else None,
        "previous_plan": _serialize_plan(prev, current_user.name) if prev else None,
        "carry_forward": carry_forward,
    }


@router.post("/plan", status_code=status.HTTP_201_CREATED)
def save_my_worklog_plan(
    payload: WorklogPlanSavePayload,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_role(WORKLOG_ALLOWED_ROLES)),
) -> Dict[str, Any]:
    """Save draft or submit the 8:30-5:30 plan sheet. Submitting also updates DailyWorklog.morning_plan."""
    import json
    import uuid
    from app.models.hr_social import WorklogPlan
    from app.models.project import Project

    target_date = payload.plan_date or _now_ist().date()
    plan = (
        db.query(WorklogPlan)
        .filter(WorklogPlan.user_id == current_user.id, WorklogPlan.plan_date == target_date)
        .first()
    )
    if plan and plan.pulse_sent_at:
        raise HTTPException(status_code=400, detail="This day is closed because your 10-second pulse was already sent.")

    # Resolve project names for any referenced project_ids
    proj_ids = list({r.project_id for r in payload.rows if r.project_id})
    proj_map: Dict[str, str] = {}
    if proj_ids:
        for p in db.query(Project).filter(Project.id.in_(proj_ids)).all():
            proj_map[p.id] = p.name

    normalized_rows = []
    for r in payload.rows:
        row_dict = r.model_dump()
        if not row_dict.get("id"):
            row_dict["id"] = str(uuid.uuid4())
        if row_dict.get("project_id") and not row_dict.get("project_name"):
            row_dict["project_name"] = proj_map.get(row_dict["project_id"])
        normalized_rows.append(row_dict)

    work_rows = [r for r in normalized_rows if not r.get("is_break") and (r.get("task_name") or "").strip()]
    if payload.submit and not work_rows:
        raise HTTPException(status_code=400, detail="Add at least one work task before submitting your plan.")

    now_utc = datetime.now(timezone.utc)
    if not plan:
        plan = WorklogPlan(
            user_id=current_user.id,
            plan_date=target_date,
            status="submitted" if payload.submit else "draft",
            rows_json=json.dumps(normalized_rows),
            submitted_at=now_utc if payload.submit else None,
        )
        db.add(plan)
    else:
        plan.rows_json = json.dumps(normalized_rows)
        if payload.submit:
            plan.status = "submitted"
            plan.submitted_at = plan.submitted_at or now_utc

    # Sync with DailyWorklog.morning_plan on submit so Phase 13 Gatekeeper & KPI bonus stay in sync
    if payload.submit:
        summary_lines = [
            f"{r['start_time']}-{r['end_time']} {r['task_name']}"
            + (f" ({r['deliverable']})" if r.get("deliverable") else "")
            for r in work_rows
        ]
        morning_text = "; ".join(summary_lines)[:3900]
        wl = (
            db.query(DailyWorklog)
            .filter(DailyWorklog.user_id == current_user.id, DailyWorklog.date == target_date)
            .first()
        )
        if wl:
            wl.morning_plan = morning_text
        else:
            db.add(DailyWorklog(user_id=current_user.id, date=target_date, morning_plan=morning_text))

    db.commit()
    db.refresh(plan)
    return _serialize_plan(plan, current_user.name, _normalize_role(current_user.role))


@router.post("/pulse")
def send_ten_second_pulse(
    payload: WorklogPulsePayload,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_role(WORKLOG_ALLOWED_ROLES)),
) -> Dict[str, Any]:
    """Send 10-second EOD pulse: mark tasks done/unfinished with reasons + Day Energy, closing the day."""
    import json
    from app.models.hr_social import WorklogPlan

    target_date = payload.plan_date or _now_ist().date()
    plan = (
        db.query(WorklogPlan)
        .filter(WorklogPlan.user_id == current_user.id, WorklogPlan.plan_date == target_date)
        .first()
    )
    if not plan or plan.status != "submitted":
        raise HTTPException(status_code=400, detail="Submit your daily plan before sending your 10-second pulse.")
    if plan.pulse_sent_at:
        raise HTTPException(status_code=400, detail="Pulse has already been sent for this day.")

    try:
        rows = json.loads(plan.rows_json or "[]")
    except Exception:
        rows = []

    item_map = {item.row_id: item for item in payload.items}
    done_count = 0
    unfinished_count = 0
    for r in rows:
        if r.get("is_break"):
            continue
        pulse_item = item_map.get(r.get("id"))
        if pulse_item and pulse_item.done:
            r["done"] = True
            r["not_done_reason"] = None
            done_count += 1
        else:
            r["done"] = False
            reason = (pulse_item.reason or "").strip() if pulse_item else ""
            if not reason:
                raise HTTPException(
                    status_code=400,
                    detail=f"Please provide a short reason for unfinished task: {r.get('task_name') or 'Task'}.",
                )
            r["not_done_reason"] = reason
            unfinished_count += 1

    plan.rows_json = json.dumps(rows)
    plan.energy = payload.energy or None
    plan.pulse_sent_at = datetime.now(timezone.utc)

    # Sync summary to DailyWorklog.eod_pulse
    eod_text = f"10-Sec Pulse: {done_count} done, {unfinished_count} carried forward" + (
        f" · Energy: {payload.energy}" if payload.energy else ""
    )
    wl = (
        db.query(DailyWorklog)
        .filter(DailyWorklog.user_id == current_user.id, DailyWorklog.date == target_date)
        .first()
    )
    if wl:
        wl.eod_pulse = eod_text
    else:
        db.add(DailyWorklog(user_id=current_user.id, date=target_date, eod_pulse=eod_text))

    db.commit()
    db.refresh(plan)
    return {
        "done": done_count,
        "unfinished": unfinished_count,
        "plan": _serialize_plan(plan, current_user.name, _normalize_role(current_user.role)),
    }


@router.get("/team-submissions")
def get_team_worklog_submissions(
    plan_date: Optional[date_type] = None,
    role_filter: Optional[str] = None,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_role(WORKLOG_ALLOWED_ROLES)),
) -> Dict[str, Any]:
    """Strict hierarchy-scoped team worklog submissions:
    - PM -> their reporting Team Leads
    - Team Lead -> their reporting Employees / QC
    - QC Lead -> their reporting QC reviewers
    Admin, HR, Client, and non-lead Employees/QC are excluded."""
    from app.models.hr_social import PmWorklogEntry, WorklogPlan

    target_date = plan_date or _now_ist().date()
    my_role = _normalize_role(current_user.role)
    visible_users = _get_direct_reports(db, current_user)
    if my_role not in TEAM_VIEWER_ROLES and not visible_users:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Only managers and leads can view team worklog submissions.",
        )

    user_map = {u.id: u for u in visible_users}
    user_map[current_user.id] = current_user

    if role_filter and role_filter.lower() != "all":
        rf = role_filter.strip().lower()
        visible_users = [u for u in visible_users if _normalize_role(u.role) == rf]

    visible_ids = [u.id for u in visible_users]
    plans_rows = (
        db.query(WorklogPlan)
        .filter(
            WorklogPlan.plan_date == target_date,
            WorklogPlan.user_id.in_(visible_ids),
        )
        .order_by(WorklogPlan.submitted_at.desc())
        .all()
        if visible_ids
        else []
    )

    recent_team_dates_rows = (
        db.query(WorklogPlan.plan_date)
        .filter(
            WorklogPlan.user_id.in_(visible_ids),
            WorklogPlan.status == "submitted",
        )
        .distinct()
        .order_by(WorklogPlan.plan_date.desc())
        .limit(14)
        .all()
        if visible_ids
        else []
    )
    recent_team_dates = [r[0].isoformat() for r in recent_team_dates_rows if r[0]]

    submitted_user_ids = {p.user_id for p in plans_rows if p.status == "submitted"}
    serialized_plans = []
    for p in plans_rows:
        if p.status != "submitted":
            continue
        u = user_map.get(p.user_id)
        ack_u = user_map.get(p.ack_by) if p.ack_by else None
        serialized_plans.append(
            _serialize_plan(
                p,
                u.name if u else "Team Member",
                _normalize_role(u.role) if u else "engineer",
                ack_u.name if ack_u else None,
            )
        )

    pm_entries_rows = (
        db.query(PmWorklogEntry)
        .filter(
            PmWorklogEntry.work_date == target_date,
            PmWorklogEntry.user_id.in_(visible_ids),
        )
        .order_by(PmWorklogEntry.created_at.desc())
        .all()
        if visible_ids
        else []
    )
    pm_submitted_ids = {e.user_id for e in pm_entries_rows}
    serialized_pm_entries = [
        _serialize_pm_entry(
            e,
            user_map[e.user_id].name if e.user_id in user_map else "Project Manager",
            _normalize_role(user_map[e.user_id].role) if e.user_id in user_map else "project_manager",
        )
        for e in pm_entries_rows
    ]

    not_submitted = [
        {"id": u.id, "name": u.name, "role": _normalize_role(u.role)}
        for u in visible_users
        if u.id not in submitted_user_ids and u.id not in pm_submitted_ids
    ]

    return {
        "plan_date": target_date.isoformat(),
        "recent_team_dates": recent_team_dates,
        "plans": serialized_plans,
        "pm_entries": serialized_pm_entries,
        "not_submitted": not_submitted,
    }


@router.get("/history")
def get_worklog_history(
    scope: str = "all",
    member_id: Optional[str] = None,
    days: int = 30,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_role(WORKLOG_ALLOWED_ROLES)),
) -> Dict[str, Any]:
    """Structured previous worklog history table.
    - Employee / non-lead QC: ONLY their own worklogs.
    - Team Lead / QC Lead / PM: their own worklogs AND their direct reports' submitted worklogs.
    - Admin, HR, Client: rejected (403)."""
    import json
    from app.models.hr_social import WorklogPlan

    days_clamped = max(1, min(int(days or 30), 90))
    cutoff_date = _now_ist().date() - timedelta(days=days_clamped)

    direct_reports = _get_direct_reports(db, current_user)
    my_role = _normalize_role(current_user.role)
    can_view_team = my_role in TEAM_VIEWER_ROLES or len(direct_reports) > 0

    report_ids = {u.id for u in direct_reports}
    allowed_ids = {current_user.id} | report_ids

    req_scope = (scope or "all").strip().lower()
    if not can_view_team:
        req_scope = "mine"

    if member_id and member_id != "all":
        if member_id not in allowed_ids:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="You are not authorized to view this user's worklog history.",
            )
        target_ids = [member_id]
    elif req_scope == "mine":
        target_ids = [current_user.id]
    elif req_scope == "team":
        target_ids = list(report_ids)
    else:
        target_ids = list(allowed_ids)

    plans = (
        db.query(WorklogPlan)
        .filter(
            WorklogPlan.user_id.in_(target_ids),
            WorklogPlan.plan_date >= cutoff_date,
        )
        .order_by(WorklogPlan.plan_date.desc(), WorklogPlan.updated_at.desc())
        .limit(250)
        .all()
        if target_ids
        else []
    )

    user_map: Dict[str, User] = {u.id: u for u in direct_reports}
    user_map[current_user.id] = current_user
    ack_ids = {p.ack_by for p in plans if p.ack_by and p.ack_by not in user_map}
    if ack_ids:
        for au in db.query(User).filter(User.id.in_(ack_ids)).all():
            user_map[au.id] = au

    def _to_min(t: Optional[str]) -> Optional[int]:
        if not t or ":" not in t:
            return None
        try:
            hh, mm = t.split(":")[:2]
            return int(hh) * 60 + int(mm)
        except Exception:
            return None

    items = []
    for p in plans:
        is_mine = p.user_id == current_user.id
        # Direct reports' drafts remain private until submitted
        if not is_mine and p.status != "submitted":
            continue
        owner = user_map.get(p.user_id)
        ack_u = user_map.get(p.ack_by) if p.ack_by else None
        try:
            rows = json.loads(p.rows_json or "[]")
        except Exception:
            rows = []
        work_rows = [r for r in rows if not r.get("is_break") and (r.get("task_name") or "").strip()]
        planned_min = 0
        for r in work_rows:
            a, b = _to_min(r.get("start_time")), _to_min(r.get("end_time"))
            if a is not None and b is not None and b > a:
                planned_min += b - a
        done_count = sum(1 for r in work_rows if r.get("done"))
        task_names = [str(r.get("task_name")).strip() for r in work_rows if r.get("task_name")]
        summary_text = "; ".join(task_names[:3]) + (f" (+{len(task_names) - 3} more)" if len(task_names) > 3 else "")

        items.append(
            {
                "id": p.id,
                "user_id": p.user_id,
                "user_name": owner.name if owner else "Team Member",
                "user_role": _normalize_role(owner.role) if owner else "engineer",
                "is_mine": is_mine,
                "plan_date": p.plan_date.isoformat() if p.plan_date else None,
                "status": p.status or "draft",
                "task_count": len(work_rows),
                "done_count": done_count,
                "planned_minutes": planned_min,
                "tasks_summary": summary_text or "—",
                "energy": p.energy,
                "submitted_at": p.submitted_at.isoformat() if p.submitted_at else None,
                "pulse_sent_at": p.pulse_sent_at.isoformat() if p.pulse_sent_at else None,
                "ack_by_name": ack_u.name if ack_u else None,
                "ack_at": p.ack_at.isoformat() if p.ack_at else None,
                "ack_comment": p.ack_comment,
                "rows": rows,
            }
        )

    members = (
        [{"id": current_user.id, "name": f"{current_user.name} (Me)", "role": my_role}]
        + [{"id": u.id, "name": u.name, "role": _normalize_role(u.role)} for u in direct_reports]
        if can_view_team
        else []
    )

    return {
        "can_view_team": can_view_team,
        "scope": req_scope,
        "members": members,
        "items": items,
        "total": len(items),
    }


@router.post("/plans/{plan_id}/acknowledge")
def acknowledge_worklog_plan(
    plan_id: str,
    payload: WorklogAckPayload,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_role(WORKLOG_ALLOWED_ROLES)),
) -> Dict[str, Any]:
    """Acknowledge a direct report's submitted daily plan / 10-second pulse with an optional comment."""
    from app.models.hr_social import WorklogPlan

    plan = db.query(WorklogPlan).filter(WorklogPlan.id == plan_id).first()
    if not plan:
        raise HTTPException(status_code=404, detail="Worklog plan not found.")
    direct_report_ids = {u.id for u in _get_direct_reports(db, current_user)}
    if plan.user_id not in direct_report_ids:
        raise HTTPException(
            status_code=403,
            detail="You can only acknowledge worklogs of members reporting to you in the hierarchy.",
        )
    owner = db.query(User).filter(User.id == plan.user_id).first()
    plan.ack_by = current_user.id
    plan.ack_at = datetime.now(timezone.utc)
    plan.ack_comment = (payload.comment or "").strip() or None
    db.commit()
    db.refresh(plan)
    return _serialize_plan(
        plan,
        owner.name if owner else None,
        _normalize_role(owner.role) if owner else None,
        current_user.name,
    )


@router.get("/pm-entries")
def list_pm_worklog_entries(
    start_date: Optional[date_type] = None,
    end_date: Optional[date_type] = None,
    project_id: Optional[str] = None,
    status_filter: Optional[str] = None,
    all_users: bool = False,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_role(["project_manager", "pm", "product_engineer"])),
) -> Dict[str, Any]:
    """List Project Manager actual-work entries (daily/weekly view, project & status filters)."""
    from app.models.hr_social import PmWorklogEntry

    my_role = _normalize_role(current_user.role)
    q = db.query(PmWorklogEntry)
    if not (all_users and my_role in {"admin", "hr"}):
        q = q.filter(PmWorklogEntry.user_id == current_user.id)
    if start_date:
        q = q.filter(PmWorklogEntry.work_date >= start_date)
    if end_date:
        q = q.filter(PmWorklogEntry.work_date <= end_date)
    if project_id and project_id != "all":
        q = q.filter(PmWorklogEntry.project_id == project_id)
    if status_filter and status_filter != "all":
        q = q.filter(PmWorklogEntry.status == status_filter)

    rows = q.order_by(PmWorklogEntry.work_date.desc(), PmWorklogEntry.created_at.desc()).limit(200).all()
    uids = list({r.user_id for r in rows})
    umap = {u.id: u for u in db.query(User).filter(User.id.in_(uids)).all()} if uids else {}

    items = [
        _serialize_pm_entry(
            r,
            umap[r.user_id].name if r.user_id in umap else current_user.name,
            _normalize_role(umap[r.user_id].role) if r.user_id in umap else my_role,
        )
        for r in rows
    ]
    return {
        "items": items,
        "total_estimated_hours": round(sum(r.estimated_hours or 0 for r in rows), 2),
        "total_actual_hours": round(sum(r.actual_hours or 0 for r in rows), 2),
    }


@router.post("/pm-entries", status_code=status.HTTP_201_CREATED)
def create_pm_worklog_entry(
    payload: PmWorklogEntryPayload,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_role(["project_manager", "pm", "product_engineer"])),
) -> Dict[str, Any]:
    from app.models.hr_social import PmWorklogEntry
    from app.models.project import Project

    proj_name = payload.project_name
    if payload.project_id and not proj_name:
        p = db.query(Project).filter(Project.id == payload.project_id).first()
        proj_name = p.name if p else None

    entry = PmWorklogEntry(
        user_id=current_user.id,
        work_date=payload.work_date or _now_ist().date(),
        project_id=payload.project_id or None,
        project_name=proj_name,
        activity=payload.activity.strip(),
        description=payload.description.strip(),
        estimated_hours=float(payload.estimated_hours),
        actual_hours=float(payload.actual_hours),
        status=payload.status,
        blockers=(payload.blockers or "").strip() or None,
    )
    db.add(entry)
    db.commit()
    db.refresh(entry)
    return _serialize_pm_entry(entry, current_user.name, _normalize_role(current_user.role))


@router.put("/pm-entries/{entry_id}")
def update_pm_worklog_entry(
    entry_id: str,
    payload: PmWorklogEntryPayload,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_role(["project_manager", "pm", "product_engineer"])),
) -> Dict[str, Any]:
    from app.models.hr_social import PmWorklogEntry
    from app.models.project import Project

    entry = db.query(PmWorklogEntry).filter(PmWorklogEntry.id == entry_id).first()
    if not entry:
        raise HTTPException(status_code=404, detail="Worklog entry not found.")
    if entry.user_id != current_user.id and _normalize_role(current_user.role) != "admin":
        raise HTTPException(status_code=403, detail="You can only edit your own worklog entries.")

    proj_name = payload.project_name
    if payload.project_id and not proj_name:
        p = db.query(Project).filter(Project.id == payload.project_id).first()
        proj_name = p.name if p else None

    entry.work_date = payload.work_date or entry.work_date
    entry.project_id = payload.project_id or None
    entry.project_name = proj_name
    entry.activity = payload.activity.strip()
    entry.description = payload.description.strip()
    entry.estimated_hours = float(payload.estimated_hours)
    entry.actual_hours = float(payload.actual_hours)
    entry.status = payload.status
    entry.blockers = (payload.blockers or "").strip() or None
    db.commit()
    db.refresh(entry)
    return _serialize_pm_entry(entry, current_user.name, _normalize_role(current_user.role))


@router.delete("/pm-entries/{entry_id}")
def delete_pm_worklog_entry(
    entry_id: str,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_role(["project_manager", "pm", "product_engineer"])),
) -> Dict[str, Any]:
    from app.models.hr_social import PmWorklogEntry

    entry = db.query(PmWorklogEntry).filter(PmWorklogEntry.id == entry_id).first()
    if not entry:
        raise HTTPException(status_code=404, detail="Worklog entry not found.")
    if entry.user_id != current_user.id and _normalize_role(current_user.role) != "admin":
        raise HTTPException(status_code=403, detail="You can only delete your own worklog entries.")
    db.delete(entry)
    db.commit()
    return {"deleted": True, "id": entry_id}
