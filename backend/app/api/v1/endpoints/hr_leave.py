"""
Phase 2: HR Leave Management Router (FastAPI + SQLAlchemy).
Endpoints:
  - POST  /api/v1/hr/leave/apply              (creates Pending request + calculates total_days)
  - GET   /api/v1/hr/leave/my-leaves          (user's leave history; optional ?all=true for approvers)
  - GET   /api/v1/hr/leave/team-leaves        (pending requests for logged-in Manager / HR / Admin)
  - PATCH /api/v1/hr/leave/{leave_id}/approve (accepts {"status": "Approved" | "Rejected"})
"""

from datetime import date
from typing import Any, Dict, Optional

from fastapi import APIRouter, Depends, HTTPException, Query, status
from pydantic import BaseModel, Field
from sqlalchemy import func
from sqlalchemy.orm import Session

from app.api.v1.endpoints.auth import get_current_user
from app.core.database import get_db
from app.dependencies.auth import _normalize_role, require_role
from app.models.hr_social import LeaveRequest
from app.models.user import User

router = APIRouter(prefix="/hr/leave", tags=["HR Leave Management"])

APPROVER_ROLES = {"admin", "hr", "product_engineer", "team_lead", "project_manager"}


class LeaveApplyPayload(BaseModel):
    leave_type: str = Field(..., min_length=2, max_length=64)
    start_date: date
    end_date: date
    reason: str = Field(..., min_length=2, max_length=1000)


class LeaveApprovePayload(BaseModel):
    status: Optional[str] = None     # 'Approved' | 'Rejected'
    decision: Optional[str] = None   # legacy alias supported for backwards compatibility


def _calculate_total_days(start_date: Optional[date], end_date: Optional[date]) -> int:
    if not start_date or not end_date:
        return 1
    return max(1, (end_date - start_date).days + 1)


def _serialize_leave(
    req: LeaveRequest,
    user_name: Optional[str] = None,
    approver_name: Optional[str] = None,
    user_role: Optional[str] = None,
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
        "created_at": req.created_at.isoformat() if req.created_at else None,
    }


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
    # Notify HR/Admin approvers about the new leave application
    from app.api.v1.endpoints.notifications import create_unified_notification
    from app.models.user import UserRole

    approvers_q = db.query(User).filter(
        User.is_active == True,  # noqa: E712
        User.id != current_user.id,
        User.role.in_([UserRole.ADMIN, UserRole.HR]),
    )
    if current_user.organization_id:
        approvers_q = approvers_q.filter(User.organization_id == current_user.organization_id)
    for approver in approvers_q.limit(10).all():
        create_unified_notification(
            db,
            user_id=approver.id,
            notif_type="leave_applied",
            title=f"Leave Request from {current_user.name}",
            message=f"{req.leave_type} ({req.start_date} to {req.end_date}): {req.reason[:140]}",
            entity_type="leave_request",
            entity_id=req.id,
            action_url="/dashboard/hr/leave",
        )
    db.commit()
    db.refresh(req)
    role_val = current_user.role.value if hasattr(current_user.role, "value") else str(current_user.role)
    return _serialize_leave(req, current_user.name, user_role=role_val)


@router.get("/my-leaves")
def list_leaves(
    all_requests: bool = Query(default=False, alias="all"),
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
) -> Dict[str, Any]:
    role = _normalize_role(current_user.role)
    q = db.query(LeaveRequest, User.name, User.role).join(User, User.id == LeaveRequest.user_id)
    if all_requests and role in APPROVER_ROLES:
        if current_user.organization_id:
            q = q.filter(User.organization_id == current_user.organization_id)
    else:
        q = q.filter(LeaveRequest.user_id == current_user.id)

    rows = q.order_by(LeaveRequest.created_at.desc()).limit(100).all()
    approver_ids = {r.approved_by for r, _, _ in rows if r.approved_by}
    approver_map = (
        {u.id: u.name for u in db.query(User).filter(User.id.in_(approver_ids)).all()}
        if approver_ids
        else {}
    )
    items = [
        _serialize_leave(
            req,
            uname,
            approver_map.get(req.approved_by),
            urole.value if hasattr(urole, "value") else str(urole),
        )
        for req, uname, urole in rows
    ]
    return {"items": items, "total": len(items), "can_approve": role in APPROVER_ROLES}


@router.get("/team-leaves")
def get_team_pending_leaves(
    db: Session = Depends(get_db),
    current_user: User = Depends(
        require_role(["admin", "hr", "product_engineer", "team_lead", "project_manager"])
    ),
) -> Dict[str, Any]:
    """Return all pending leave requests for the logged-in Manager / HR / Admin."""
    q = (
        db.query(LeaveRequest, User.name, User.role)
        .join(User, User.id == LeaveRequest.user_id)
        .filter(func.lower(LeaveRequest.status) == "pending")
    )
    if current_user.organization_id:
        q = q.filter(User.organization_id == current_user.organization_id)

    rows = q.order_by(LeaveRequest.created_at.desc()).limit(100).all()
    items = [
        _serialize_leave(
            req,
            uname,
            None,
            urole.value if hasattr(urole, "value") else str(urole),
        )
        for req, uname, urole in rows
    ]
    return {"items": items, "total": len(items)}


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

    role = _normalize_role(current_user.role)
    is_assigned_approver = bool(req.approved_by and req.approved_by == current_user.id)
    if role not in APPROVER_ROLES and not is_assigned_approver:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Only the assigned approver or HR/Admin/Manager can approve or reject leave requests.",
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
    db.commit()
    db.refresh(req)

    emp = db.get(User, req.user_id)
    emp_role = (
        emp.role.value if emp and hasattr(emp.role, "value") else (str(emp.role) if emp else None)
    )
    return _serialize_leave(req, emp.name if emp else None, current_user.name, emp_role)
