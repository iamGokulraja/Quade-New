"""
Phase 2: Hierarchy-Driven HR Leave Management Router (FastAPI + SQLAlchemy).
Approval Hierarchy:
  - Employee (engineer/user/field/sales/finance) -> Team Lead (manager_id or OrgTeam.team_lead_id)
  - Team Lead -> Project Manager (manager_id, fallback to PM/Admin)
  - QC Reviewer / QC Engineer (with QC Lead manager_id) -> QC Team Lead
  - QC Lead / QC Manager (top of QC) -> Admin
  - Project Manager -> Admin
  - HR -> Admin
  - HR can monitor ALL leave requests across the organization and receives notifications
    on every leave application and approval/rejection; approved leaves appear in Unified Calendar.

Endpoints:
  - POST  /api/v1/hr/leave/apply              (creates Pending request + notifies assigned approver & HR)
  - GET   /api/v1/hr/leave/my-leaves          (user's leave history + can_approve flag)
  - GET   /api/v1/hr/leave/team-leaves        (hierarchy-scoped pending approvals, or full org monitor for HR)
  - PATCH /api/v1/hr/leave/{leave_id}/approve (enforces hierarchy approver + notifies employee & HR)
"""

from datetime import date
from typing import Any, Dict, List, Optional, Tuple

from fastapi import APIRouter, Depends, HTTPException, Query, status
from pydantic import BaseModel, Field
from sqlalchemy import func
from sqlalchemy.orm import Session

from app.api.v1.endpoints.auth import get_current_user
from app.core.database import get_db
from app.dependencies.auth import _normalize_role
from app.models.hr_social import LeaveRequest, OrgTeam
from app.models.user import User, UserRole

router = APIRouter(prefix="/hr/leave", tags=["HR Leave Management"])

PM_ROLES = {"project_manager", "pm", "product_engineer", "operations_head"}
TL_ROLES = {"team_lead", "tl"}
QC_ROLES = {"qc", "qc_reviewer"}
EMPLOYEE_ROLES = {"engineer", "employee", "user", "field", "sales", "finance"}


class LeaveApplyPayload(BaseModel):
    leave_type: str = Field(..., min_length=2, max_length=64)
    start_date: date
    end_date: date
    reason: str = Field(..., min_length=2, max_length=1000)


class LeaveApprovePayload(BaseModel):
    status: Optional[str] = None     # 'Approved' | 'Rejected'
    decision: Optional[str] = None   # legacy alias


def _calculate_total_days(start_date: Optional[date], end_date: Optional[date]) -> int:
    if not start_date or not end_date:
        return 1
    return max(1, (end_date - start_date).days + 1)


def _is_qc_lead(db: Session, user: User) -> bool:
    """A QC user is a QC Lead if they have QC engineers reporting to them, or no QC manager above them."""
    if _normalize_role(user.role) not in QC_ROLES:
        return False
    if user.manager_id:
        mgr = db.get(User, user.manager_id)
        if mgr and _normalize_role(mgr.role) in QC_ROLES:
            return False
    has_qc_reports = (
        db.query(User.id)
        .filter(User.manager_id == user.id, User.is_active == True)  # noqa: E712
        .first()
        is not None
    )
    return has_qc_reports or not user.manager_id


def _resolve_required_approver(db: Session, applicant: User) -> Tuple[Optional[str], str, str]:
    """
    Strict hierarchy Approval Matrix:
      - Employee       -> Primary: Assigned Team Lead    | Fallback: HR Manager
      - QC Reviewer    -> Primary: Assigned QC Lead      | Fallback: HR Manager
      - QC Lead        -> Primary: CEO / Admin
      - Team Lead      -> Primary: Assigned Project Mgr  | Fallback: HR Manager
      - Project Mgr    -> Primary: HR Manager            | Fallback: CEO / Admin
      - HR             -> Primary: CEO / Admin
      - Admin          -> Primary: CEO / Admin
    Returns: (specific_approver_user_id_or_None, required_approver_label, required_approver_role_key)
    """
    rk = _normalize_role(applicant.role)

    def _has_active_hr() -> bool:
        q = db.query(User.id).filter(User.is_active == True, User.role == UserRole.HR, User.id != applicant.id)  # noqa: E712
        if applicant.organization_id:
            q = q.filter(User.organization_id == applicant.organization_id)
        return q.first() is not None

    # 1. HR or Admin -> CEO / Admin
    if rk == "hr" or rk == "admin":
        return None, "CEO / Admin", "admin"

    # 2. Project Manager -> HR Manager (Fallback: CEO / Admin if no HR exists)
    if rk in PM_ROLES:
        if _has_active_hr():
            return None, "HR Manager", "hr"
        return None, "CEO / Admin", "admin"

    # 3. QC roles:
    #    - QC Reviewer with assigned QC Lead (manager_id or team lead) -> that QC Lead
    #    - QC Lead (has direct reports) -> CEO / Admin
    #    - Unassigned QC Reviewer -> Fallback to HR Manager (NOT Admin)
    if rk in QC_ROLES:
        if applicant.manager_id and applicant.manager_id != applicant.id:
            mgr = db.get(User, applicant.manager_id)
            if mgr and mgr.is_active:
                mgr_rk = _normalize_role(mgr.role)
                if mgr_rk in QC_ROLES:
                    return mgr.id, f"{mgr.name} (QC Lead)", "qc_lead"
                if mgr_rk in TL_ROLES:
                    return mgr.id, f"{mgr.name} (Team Lead)", "team_lead"
                if mgr_rk in PM_ROLES:
                    return mgr.id, f"{mgr.name} (Project Manager)", "project_manager"
        if applicant.team_id:
            team = db.get(OrgTeam, applicant.team_id)
            if team and team.team_lead_id and team.team_lead_id != applicant.id:
                tl = db.get(User, team.team_lead_id)
                if tl and tl.is_active:
                    tl_rk = _normalize_role(tl.role)
                    lbl = "QC Lead" if tl_rk in QC_ROLES else "Team Lead"
                    return tl.id, f"{tl.name} ({lbl})", "qc_lead" if tl_rk in QC_ROLES else "team_lead"

        # If this QC user has direct reports, they are a QC Lead -> Admin approves
        has_reports = (
            db.query(User.id)
            .filter(User.manager_id == applicant.id, User.is_active == True)  # noqa: E712
            .first()
            is not None
        )
        if has_reports:
            return None, "CEO / Admin", "admin"

        # Check if there is a designated QC Lead in the org (another QC who has reports)
        qc_q = db.query(User).filter(
            User.is_active == True,  # noqa: E712
            User.id != applicant.id,
            User.role == UserRole.QC_REVIEWER,
        )
        if applicant.organization_id:
            qc_q = qc_q.filter(User.organization_id == applicant.organization_id)
        for peer in qc_q.all():
            peer_has_reports = (
                db.query(User.id)
                .filter(User.manager_id == peer.id, User.is_active == True)  # noqa: E712
                .first()
                is not None
            )
            if peer_has_reports:
                return peer.id, f"{peer.name} (QC Lead)", "qc_lead"

        # Fallback for unassigned QC Reviewer: HR Manager
        if _has_active_hr():
            return None, "HR Manager", "hr"
        return None, "CEO / Admin", "admin"

    # 4. Team Lead -> Assigned Project Manager (Fallback: HR Manager)
    if rk in TL_ROLES:
        if applicant.manager_id and applicant.manager_id != applicant.id:
            mgr = db.get(User, applicant.manager_id)
            if mgr and mgr.is_active and _normalize_role(mgr.role) in PM_ROLES:
                return mgr.id, f"{mgr.name} (Project Manager)", "project_manager"
        if _has_active_hr():
            return None, "HR Manager", "hr"
        return None, "Project Manager", "project_manager"

    # 5. Employee / Engineer -> Assigned Team Lead (via team.team_lead_id or manager_id), Fallback: HR Manager
    if applicant.team_id:
        team = db.get(OrgTeam, applicant.team_id)
        if team and team.team_lead_id and team.team_lead_id != applicant.id:
            tl = db.get(User, team.team_lead_id)
            if tl and tl.is_active:
                return tl.id, f"{tl.name} (Team Lead)", "team_lead"
    if applicant.manager_id and applicant.manager_id != applicant.id:
        mgr = db.get(User, applicant.manager_id)
        if mgr and mgr.is_active:
            mgr_rk = _normalize_role(mgr.role)
            if mgr_rk in TL_ROLES:
                return mgr.id, f"{mgr.name} (Team Lead)", "team_lead"
            if mgr_rk in PM_ROLES:
                return mgr.id, f"{mgr.name} (Project Manager)", "project_manager"

    # Fallback when employee has no assigned Team Lead: HR Manager
    if _has_active_hr():
        return None, "HR Manager", "hr"
    return None, "CEO / Admin", "admin"


def _can_user_approve_request(db: Session, approver: User, applicant: User) -> bool:
    """Enforce strict Approval Matrix: only the resolved approver (never self, no blanket Admin override)."""
    if approver.id == applicant.id:
        return False

    approver_rk = _normalize_role(approver.role)
    specific_id, _label, required_rk = _resolve_required_approver(db, applicant)

    # Exact assigned hierarchy approver (Assigned Team Lead, Project Manager, or QC Lead)
    if specific_id:
        return approver.id == specific_id

    # Role-tier approver (HR Manager fallback/PM approver, or CEO/Admin for HR/QC Lead/Admin)
    if required_rk == "admin":
        return approver_rk == "admin"
    if required_rk == "hr":
        return approver_rk == "hr"
    if required_rk == "project_manager":
        return approver_rk in PM_ROLES
    if required_rk == "team_lead":
        return approver_rk in TL_ROLES
    if required_rk == "qc_lead":
        return approver_rk in QC_ROLES and _is_qc_lead(db, approver)
    return False


def _user_has_approval_or_monitor_tab(db: Session, user: User) -> Tuple[bool, bool]:
    """Return (can_view_approvals_tab, is_hr_monitor_only)."""
    rk = _normalize_role(user.role)
    if rk == "hr":
        return True, True
    if rk == "admin" or rk in PM_ROLES or rk in TL_ROLES:
        return True, False
    if rk in QC_ROLES and _is_qc_lead(db, user):
        return True, False
    return False, False


def _serialize_leave(
    req: LeaveRequest,
    user_name: Optional[str] = None,
    approver_name: Optional[str] = None,
    user_role: Optional[str] = None,
    required_approver_name: Optional[str] = None,
    can_current_user_approve: bool = False,
) -> Dict[str, Any]:
    total_days = _calculate_total_days(req.start_date, req.end_date)
    return {
        "id": req.id,
        "user_id": req.user_id,
        "user_name": user_name,
        "user_role": user_role,
        "leave_type": req.leave_type,
        "start_date": req.start_date.isoformat() if req.start_date else None,
        "end_date": req.end_date.isoformat() if req.end_date else None,
        "total_days": total_days,
        "days": total_days,
        "reason": req.reason,
        "status": req.status,
        "approved_by": req.approved_by,
        "approver_name": approver_name,
        "required_approver_name": required_approver_name,
        "can_current_user_approve": can_current_user_approve,
        "created_at": req.created_at.isoformat() if req.created_at else None,
    }


def _notify_hr_monitors(
    db: Session,
    organization_id: Optional[str],
    exclude_ids: set[str],
    notif_type: str,
    title: str,
    message: str,
    leave_id: str,
) -> None:
    """Always notify HR monitors of leave applications and approval/rejection outcomes."""
    from app.api.v1.endpoints.notifications import create_unified_notification

    hr_q = db.query(User).filter(User.is_active == True, User.role == UserRole.HR)  # noqa: E712
    if organization_id:
        hr_q = hr_q.filter(User.organization_id == organization_id)
    for hr_user in hr_q.limit(10).all():
        if hr_user.id in exclude_ids:
            continue
        create_unified_notification(
            db,
            user_id=hr_user.id,
            notif_type=notif_type,
            title=title,
            message=message,
            entity_type="leave_request",
            entity_id=leave_id,
            action_url="/dashboard/hr/leave",
        )


@router.post("/apply", status_code=status.HTTP_201_CREATED)
def apply_leave(
    payload: LeaveApplyPayload,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
) -> Dict[str, Any]:
    if payload.end_date < payload.start_date:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="End date cannot be before start date.",
        )

    req = LeaveRequest(
        user_id=current_user.id,
        leave_type=payload.leave_type.strip(),
        start_date=payload.start_date,
        end_date=payload.end_date,
        reason=payload.reason.strip(),
        status="Pending",
    )
    db.add(req)
    db.flush()

    from app.api.v1.endpoints.notifications import create_unified_notification

    specific_approver_id, required_label, required_rk = _resolve_required_approver(db, current_user)
    notified_ids: set[str] = {current_user.id}

    # 1. Notify the hierarchy approver(s)
    if specific_approver_id:
        create_unified_notification(
            db,
            user_id=specific_approver_id,
            notif_type="leave_applied",
            title=f"Leave Approval Needed: {current_user.name}",
            message=f"{req.leave_type} ({req.start_date} to {req.end_date}): {req.reason[:140]}",
            entity_type="leave_request",
            entity_id=req.id,
            action_url="/dashboard/hr/leave",
        )
        notified_ids.add(specific_approver_id)
    else:
        target_roles = (
            [UserRole.ADMIN]
            if required_rk == "admin"
            else [UserRole.HR]
            if required_rk == "hr"
            else [UserRole.PROJECT_MANAGER]
            if required_rk == "project_manager"
            else [UserRole.TEAM_LEAD]
        )
        q = db.query(User).filter(
            User.is_active == True,  # noqa: E712
            User.id != current_user.id,
            User.role.in_(target_roles),
        )
        if current_user.organization_id:
            q = q.filter(User.organization_id == current_user.organization_id)
        for appr in q.limit(10).all():
            create_unified_notification(
                db,
                user_id=appr.id,
                notif_type="leave_applied",
                title=f"Leave Approval Needed: {current_user.name}",
                message=f"{req.leave_type} ({req.start_date} to {req.end_date}): {req.reason[:140]}",
                entity_type="leave_request",
                entity_id=req.id,
                action_url="/dashboard/hr/leave",
            )
            notified_ids.add(appr.id)

    # 2. Notify HR monitors of every leave application
    _notify_hr_monitors(
        db,
        current_user.organization_id,
        notified_ids,
        notif_type="leave_applied",
        title=f"Leave Applied: {current_user.name}",
        message=f"{req.leave_type} ({req.start_date} to {req.end_date}) — awaiting approval from {required_label}.",
        leave_id=req.id,
    )

    db.commit()
    db.refresh(req)
    role_val = current_user.role.value if hasattr(current_user.role, "value") else str(current_user.role)
    return _serialize_leave(
        req,
        current_user.name,
        user_role=role_val,
        required_approver_name=required_label,
        can_current_user_approve=False,
    )


@router.get("/my-leaves")
def list_leaves(
    all_requests: bool = Query(default=False, alias="all"),
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
) -> Dict[str, Any]:
    can_view_tab, is_hr_monitor = _user_has_approval_or_monitor_tab(db, current_user)
    q = db.query(LeaveRequest, User).join(User, User.id == LeaveRequest.user_id)
    if all_requests and can_view_tab:
        if current_user.organization_id:
            q = q.filter(User.organization_id == current_user.organization_id)
    else:
        q = q.filter(LeaveRequest.user_id == current_user.id)

    rows = q.order_by(LeaveRequest.created_at.desc()).limit(100).all()
    approver_ids = {r.approved_by for r, _ in rows if r.approved_by}
    approver_map = (
        {u.id: u.name for u in db.query(User).filter(User.id.in_(approver_ids)).all()}
        if approver_ids
        else {}
    )
    items = []
    for req, emp in rows:
        _, req_label, _ = _resolve_required_approver(db, emp)
        can_act = (
            (req.status or "").lower() == "pending"
            and _can_user_approve_request(db, current_user, emp)
        )
        items.append(
            _serialize_leave(
                req,
                emp.name,
                approver_map.get(req.approved_by),
                emp.role.value if hasattr(emp.role, "value") else str(emp.role),
                required_approver_name=req_label,
                can_current_user_approve=can_act,
            )
        )
    return {
        "items": items,
        "total": len(items),
        "can_approve": can_view_tab,
        "is_hr_monitor": is_hr_monitor,
    }


@router.get("/team-leaves")
def get_team_pending_leaves(
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
) -> Dict[str, Any]:
    """
    Return hierarchy-scoped pending leaves for Team Leads / PMs / QC Leads / Admins,
    or ALL organization leave requests (monitoring view) for HR.
    """
    can_view_tab, is_hr_monitor = _user_has_approval_or_monitor_tab(db, current_user)
    if not can_view_tab:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="You do not have leave approval or monitoring access.",
        )

    q = db.query(LeaveRequest, User).join(User, User.id == LeaveRequest.user_id)
    if not is_hr_monitor:
        q = q.filter(func.lower(LeaveRequest.status) == "pending")
    if current_user.organization_id:
        q = q.filter(User.organization_id == current_user.organization_id)

    rows = q.order_by(LeaveRequest.created_at.desc()).limit(150).all()
    approver_ids = {r.approved_by for r, _ in rows if r.approved_by}
    approver_map = (
        {u.id: u.name for u in db.query(User).filter(User.id.in_(approver_ids)).all()}
        if approver_ids
        else {}
    )

    items: List[Dict[str, Any]] = []
    for req, emp in rows:
        can_act = (
            (req.status or "").lower() == "pending"
            and _can_user_approve_request(db, current_user, emp)
        )
        # Non-HR approvers only see pending requests they are authorized to approve in the hierarchy
        if not is_hr_monitor and not can_act:
            continue
        _, req_label, _ = _resolve_required_approver(db, emp)
        items.append(
            _serialize_leave(
                req,
                emp.name,
                approver_map.get(req.approved_by),
                emp.role.value if hasattr(emp.role, "value") else str(emp.role),
                required_approver_name=req_label,
                can_current_user_approve=can_act,
            )
        )
    return {"items": items, "total": len(items), "is_hr_monitor": is_hr_monitor}


@router.patch("/{leave_id}/approve")
def approve_or_reject_leave(
    leave_id: str,
    payload: LeaveApprovePayload = LeaveApprovePayload(),
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
) -> Dict[str, Any]:
    req = db.get(LeaveRequest, leave_id)
    if not req:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Leave request not found.")

    emp = db.get(User, req.user_id)
    if not emp:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Applicant not found.")

    if not _can_user_approve_request(db, current_user, emp):
        _, required_label, _ = _resolve_required_approver(db, emp)
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail=f"Hierarchy policy: {emp.name}'s leave must be approved by {required_label}.",
        )

    raw_decision = (payload.status or payload.decision or "").strip().lower()
    if raw_decision not in ("approved", "rejected"):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Status must be 'Approved' or 'Rejected'.",
        )

    normalized_status = "Approved" if raw_decision == "approved" else "Rejected"
    req.status = normalized_status
    req.approved_by = current_user.id

    from app.api.v1.endpoints.notifications import create_unified_notification

    # 1. Notify the applicant
    create_unified_notification(
        db,
        user_id=req.user_id,
        notif_type=f"leave_{normalized_status.lower()}",
        title=f"Leave Request {normalized_status}",
        message=f"Your {req.leave_type} leave ({req.start_date} to {req.end_date}) was {normalized_status.lower()} by {current_user.name}.",
        entity_type="leave_request",
        entity_id=req.id,
        action_url="/dashboard/hr/leave",
    )

    # 2. Notify HR monitors so HR tracks every approval/rejection & sees approved leaves in Calendar
    _notify_hr_monitors(
        db,
        emp.organization_id,
        {current_user.id, req.user_id},
        notif_type=f"leave_{normalized_status.lower()}",
        title=f"Leave {normalized_status}: {emp.name}",
        message=f"{emp.name}'s {req.leave_type} leave ({req.start_date} to {req.end_date}) was {normalized_status.lower()} by {current_user.name}.",
        leave_id=req.id,
    )

    db.commit()
    db.refresh(req)

    emp_role = emp.role.value if hasattr(emp.role, "value") else str(emp.role)
    _, req_label, _ = _resolve_required_approver(db, emp)
    return _serialize_leave(
        req,
        emp.name,
        current_user.name,
        emp_role,
        required_approver_name=req_label,
        can_current_user_approve=False,
    )
