"""Real SQLAlchemy-Aggregated Project Analytics API with 5-Minute Cache (Phase 19)."""

import json
from datetime import datetime, timedelta, timezone
from typing import Any, Dict, List, Optional

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy import and_, case, func, or_
from sqlalchemy.orm import Session

from app.api.v1.endpoints.auth import get_current_user
from app.core.database import get_db
from app.core.redis_client import redis_client
from app.dependencies.auth import _normalize_role, require_project_access
from app.models.operations import (
    Drawing,
    DrawingRevision,
    ProjectAnalyticsCache,
    QCChecklistCategory,
    QCChecklistItem,
    QCReviewResponse,
    WorkOrder,
    WorkOrderBreakdown,
    WorkOrderDocument,
)
from app.models.project import Project
from app.models.user import User

router = APIRouter()

ANALYTICS_CACHE_TTL_SECONDS = 300  # 5 minutes
ANALYTICS_REFRESH_ROLES = {"admin", "pm", "project_manager"}


def _analytics_cache_key(project_id: str) -> str:
    return f"project_analytics:{project_id}"


def invalidate_project_analytics_cache(db: Optional[Session], project_id: str) -> None:
    """Invalidate Redis/memory and DB cache entries for a project's analytics."""
    redis_client.delete(_analytics_cache_key(project_id))
    if db is not None:
        try:
            db.query(ProjectAnalyticsCache).filter(
                ProjectAnalyticsCache.project_id == project_id
            ).delete(synchronize_session=False)
        except Exception:
            pass


def _read_cached_analytics(db: Session, project_id: str) -> Optional[Dict[str, Any]]:
    # 1. Fast path: Redis (or in-memory TTL fallback)
    cached = redis_client.get_json(_analytics_cache_key(project_id))
    if isinstance(cached, dict):
        return cached

    # 2. Secondary path: PostgreSQL/SQLite `project_analytics_cache` table
    now = datetime.now(timezone.utc)
    try:
        row = db.get(ProjectAnalyticsCache, project_id)
        if row and row.expires_at:
            exp = row.expires_at
            if exp.tzinfo is None:
                exp = exp.replace(tzinfo=timezone.utc)
            if exp > now:
                payload = json.loads(row.payload_json)
                remaining_ttl = max(1, int((exp - now).total_seconds()))
                redis_client.set_json(_analytics_cache_key(project_id), payload, expiry_seconds=remaining_ttl)
                return payload
    except Exception:
        pass
    return None


def _write_cached_analytics(db: Session, project_id: str, payload: Dict[str, Any]) -> None:
    now = datetime.now(timezone.utc)
    expires_at = now + timedelta(seconds=ANALYTICS_CACHE_TTL_SECONDS)
    redis_client.set_json(
        _analytics_cache_key(project_id),
        payload,
        expiry_seconds=ANALYTICS_CACHE_TTL_SECONDS,
    )
    try:
        serialized = json.dumps(payload)
        existing = db.get(ProjectAnalyticsCache, project_id)
        if existing:
            existing.payload_json = serialized
            existing.computed_at = now
            existing.expires_at = expires_at
        else:
            db.add(
                ProjectAnalyticsCache(
                    project_id=project_id,
                    payload_json=serialized,
                    computed_at=now,
                    expires_at=expires_at,
                )
            )
        db.commit()
    except Exception:
        db.rollback()


def _compute_project_analytics(db: Session, project: Project) -> Dict[str, Any]:
    """Compute Project Completion, QC Rejection Reasons, and Engineer Workload using SQL aggregations."""
    today = datetime.now(timezone.utc).date()

    # 1. Single SQL aggregation query over WorkOrder (count, sum, avg, and status buckets)
    st_low = func.lower(func.trim(func.coalesce(WorkOrder.status, "")))
    qc_low = func.lower(func.trim(func.coalesce(WorkOrder.qc_status, "")))

    eng_est_expr = func.coalesce(
        func.nullif(WorkOrder.eng_estimated_hours, 0.0),
        func.nullif(WorkOrder.estimated_hours, 0.0),
        WorkOrder.budget_hours,
        0.0,
    )
    eng_act_expr = func.coalesce(
        func.nullif(WorkOrder.eng_actual_hours, 0.0),
        WorkOrder.actual_hours,
        0.0,
    )
    qc_est_expr = func.coalesce(
        func.nullif(WorkOrder.qc_estimated_hours, 0.0),
        WorkOrder.estimated_qc_hours,
        0.0,
    )
    qc_act_expr = func.coalesce(WorkOrder.qc_actual_hours, 0.0)

    is_rejected = or_(st_low == "rejected", qc_low == "rejected")
    is_completed = and_(
        ~is_rejected,
        or_(st_low.in_(["completed", "approved", "qc approved"]), qc_low == "approved"),
    )
    is_awaiting_qc = and_(
        ~is_rejected,
        ~is_completed,
        st_low.in_(["ready for qc", "qc", "qc_review"]),
    )
    is_blocked = and_(~is_rejected, ~is_completed, ~is_awaiting_qc, st_low == "blocked")
    is_in_progress = and_(
        ~is_rejected,
        ~is_completed,
        ~is_awaiting_qc,
        ~is_blocked,
        st_low == "in progress",
    )

    wo_agg = (
        db.query(
            func.count(WorkOrder.id).label("total_work_orders"),
            func.coalesce(func.sum(eng_est_expr), 0.0).label("eng_est_total"),
            func.coalesce(func.sum(eng_act_expr), 0.0).label("eng_act_total"),
            func.coalesce(func.sum(qc_est_expr), 0.0).label("qc_est_total"),
            func.coalesce(func.sum(qc_act_expr), 0.0).label("qc_act_total"),
            func.coalesce(func.avg(eng_est_expr), 0.0).label("avg_eng_est_hours"),
            func.coalesce(func.avg(eng_act_expr), 0.0).label("avg_eng_act_hours"),
            func.coalesce(func.sum(case((is_rejected, 1), else_=0)), 0).label("cnt_rejected"),
            func.coalesce(func.sum(case((is_completed, 1), else_=0)), 0).label("cnt_completed"),
            func.coalesce(func.sum(case((is_awaiting_qc, 1), else_=0)), 0).label("cnt_awaiting_qc"),
            func.coalesce(func.sum(case((is_blocked, 1), else_=0)), 0).label("cnt_blocked"),
            func.coalesce(func.sum(case((is_in_progress, 1), else_=0)), 0).label("cnt_in_progress"),
        )
        .filter(WorkOrder.project_id == project.id)
        .one()
    )

    total_work_orders = int(wo_agg.total_work_orders or 0)
    eng_est_total = float(wo_agg.eng_est_total or 0.0)
    eng_act_total = float(wo_agg.eng_act_total or 0.0)
    qc_est_total = float(wo_agg.qc_est_total or 0.0)
    qc_act_total = float(wo_agg.qc_act_total or 0.0)
    avg_eng_est_hours = float(wo_agg.avg_eng_est_hours or 0.0)
    avg_eng_act_hours = float(wo_agg.avg_eng_act_hours or 0.0)

    cnt_rejected = int(wo_agg.cnt_rejected or 0)
    cnt_completed = int(wo_agg.cnt_completed or 0)
    cnt_awaiting_qc = int(wo_agg.cnt_awaiting_qc or 0)
    cnt_blocked = int(wo_agg.cnt_blocked or 0)
    cnt_in_progress = int(wo_agg.cnt_in_progress or 0)
    cnt_not_started = max(
        0,
        total_work_orders - (cnt_rejected + cnt_completed + cnt_awaiting_qc + cnt_blocked + cnt_in_progress),
    )

    status_counts = {
        "Completed": cnt_completed,
        "In Progress": cnt_in_progress,
        "Awaiting QC": cnt_awaiting_qc,
        "Rejected": cnt_rejected,
        "Blocked": cnt_blocked,
        "Not Started": cnt_not_started,
    }

    # 2. WBS Completion Math via SQL aggregation: (Completed WBS Tasks / Total WBS Tasks) * 100
    b_st_low = func.lower(func.trim(func.coalesce(WorkOrderBreakdown.status, "")))
    parent_rejected_expr = or_(
        func.lower(func.coalesce(WorkOrder.status, "")) == "rejected",
        func.lower(func.coalesce(WorkOrder.qc_status, "")) == "rejected",
    )
    b_is_completed = and_(
        b_st_low.in_(["done", "completed", "approved"]),
        ~parent_rejected_expr,
    )
    b_is_overdue = and_(
        ~b_is_completed,
        WorkOrderBreakdown.planned_date.isnot(None),
        WorkOrderBreakdown.planned_date < today,
    )

    wbs_agg = (
        db.query(
            func.count(WorkOrderBreakdown.id).label("total_wbs_tasks"),
            func.coalesce(func.sum(case((b_is_completed, 1), else_=0)), 0).label("completed_wbs_tasks"),
            func.coalesce(func.sum(case((b_is_overdue, 1), else_=0)), 0).label("overdue_tasks_count"),
        )
        .join(WorkOrder, WorkOrder.id == WorkOrderBreakdown.work_order_id)
        .filter(WorkOrder.project_id == project.id)
        .one()
    )

    total_wbs_tasks = int(wbs_agg.total_wbs_tasks or 0)
    completed_wbs_tasks = int(wbs_agg.completed_wbs_tasks or 0)
    overdue_tasks_count = int(wbs_agg.overdue_tasks_count or 0)
    completion_percent = (
        round((completed_wbs_tasks / total_wbs_tasks) * 100.0, 1)
        if total_wbs_tasks > 0
        else 0.0
    )

    # 3. QC Rejection Reasons (Pie Chart) — aggregated from QCReviewResponse (Fail) + rejected WorkOrder.qc_notes
    rejection_map: Dict[str, int] = {}
    if total_work_orders > 0:
        failed_cat_rows = (
            db.query(QCChecklistCategory.name, func.count(QCReviewResponse.id))
            .join(QCChecklistItem, QCChecklistItem.category_id == QCChecklistCategory.id)
            .join(QCReviewResponse, QCReviewResponse.checklist_item_id == QCChecklistItem.id)
            .join(WorkOrder, WorkOrder.id == QCReviewResponse.work_order_id)
            .filter(
                WorkOrder.project_id == project.id,
                QCReviewResponse.status == "Fail",
            )
            .group_by(QCChecklistCategory.name)
            .all()
        )
        for cat_name, cnt in failed_cat_rows:
            rejection_map[cat_name] = rejection_map.get(cat_name, 0) + int(cnt)

        rejected_notes_rows = (
            db.query(WorkOrder.qc_notes)
            .filter(
                WorkOrder.project_id == project.id,
                or_(
                    func.lower(func.coalesce(WorkOrder.qc_status, "")) == "rejected",
                    func.lower(func.coalesce(WorkOrder.status, "")) == "rejected",
                ),
            )
            .all()
        )
        for (qc_notes,) in rejected_notes_rows:
            note_bucket = "General QC Redline"
            note_low = (qc_notes or "").lower()
            if "dimension" in note_low or "scribe" in note_low:
                note_bucket = "Dimensions"
            elif "veneer" in note_low or "finish" in note_low or "grain" in note_low:
                note_bucket = "Material/Finish"
            elif "countertop" in note_low or "overhang" in note_low:
                note_bucket = "Countertop"
            elif "hardware" in note_low or "hinge" in note_low:
                note_bucket = "Hardware"
            if note_bucket not in rejection_map:
                rejection_map[note_bucket] = 1

    qc_rejection_reasons: List[Dict[str, Any]] = [
        {"reason": k, "count": v}
        for k, v in sorted(rejection_map.items(), key=lambda x: x[1], reverse=True)
    ]

    # 4. Engineer Workload (Bar Chart) — SQL GROUP BY aggregation
    eng_id_expr = func.coalesce(
        WorkOrder.assigned_engineer_id,
        WorkOrder.engineer_id,
        WorkOrder.assigned_to,
        "unassigned",
    )
    wo_est_for_eng = func.coalesce(
        func.nullif(WorkOrder.eng_estimated_hours, 0.0),
        WorkOrder.estimated_hours,
        0.0,
    )
    wo_act_for_eng = func.coalesce(
        func.nullif(WorkOrder.eng_actual_hours, 0.0),
        WorkOrder.actual_hours,
        0.0,
    )
    wo_completed_for_eng = func.lower(func.coalesce(WorkOrder.status, "")).in_(
        ["completed", "approved", "qc approved"]
    )

    eng_rows = (
        db.query(
            eng_id_expr.label("engineer_id"),
            func.max(WorkOrder.assigned_lead).label("fallback_lead"),
            func.coalesce(func.sum(wo_est_for_eng), 0.0).label("estimated_hours"),
            func.coalesce(func.sum(wo_act_for_eng), 0.0).label("actual_hours"),
            func.count(WorkOrder.id).label("work_orders_count"),
            func.coalesce(func.sum(case((wo_completed_for_eng, 1), else_=0)), 0).label(
                "completed_work_orders"
            ),
        )
        .filter(WorkOrder.project_id == project.id)
        .group_by(eng_id_expr)
        .all()
    )

    real_user_ids = [r.engineer_id for r in eng_rows if r.engineer_id and r.engineer_id != "unassigned"]
    users_map = (
        {u.id: u for u in db.query(User).filter(User.id.in_(real_user_ids)).all()}
        if real_user_ids
        else {}
    )

    engineer_workload: List[Dict[str, Any]] = []
    for r in eng_rows:
        uid = r.engineer_id or "unassigned"
        uname = users_map[uid].name if uid in users_map else (r.fallback_lead or "Unassigned")
        engineer_workload.append(
            {
                "engineer_id": uid,
                "engineer_name": uname,
                "estimated_hours": round(float(r.estimated_hours or 0.0), 2),
                "actual_hours": round(float(r.actual_hours or 0.0), 2),
                "work_orders_count": int(r.work_orders_count or 0),
                "completed_work_orders": int(r.completed_work_orders or 0),
            }
        )
    engineer_workload.sort(key=lambda x: x["estimated_hours"], reverse=True)

    # 5. Revision counts
    revision_count = (
        db.query(func.count(WorkOrderDocument.id))
        .join(WorkOrder, WorkOrder.id == WorkOrderDocument.work_order_id)
        .filter(WorkOrder.project_id == project.id)
        .scalar()
        or 0
    )
    drawing_rev_count = (
        db.query(func.count(DrawingRevision.id))
        .join(Drawing, Drawing.id == DrawingRevision.drawing_id)
        .filter(Drawing.project_id == project.id)
        .scalar()
        or 0
    )

    return {
        "project_id": project.id,
        "project_number": project.project_number,
        "project_name": project.name,
        "completion_formula": "(Completed WBS Tasks / Total WBS Tasks) * 100",
        "completed_wbs_tasks": completed_wbs_tasks,
        "total_wbs_tasks": total_wbs_tasks,
        "completion_percent": completion_percent,
        "total_work_orders": total_work_orders,
        "status_breakdown": status_counts,
        "qc_rejection_reasons": qc_rejection_reasons,
        "engineer_workload": engineer_workload,
        "estimated_vs_actual": {
            "eng_estimated_hours": round(eng_est_total, 2),
            "eng_actual_hours": round(eng_act_total, 2),
            "qc_estimated_hours": round(qc_est_total, 2),
            "qc_actual_hours": round(qc_act_total, 2),
            "avg_eng_estimated_hours": round(avg_eng_est_hours, 2),
            "avg_eng_actual_hours": round(avg_eng_act_hours, 2),
            "total_estimated_hours": round(eng_est_total + qc_est_total, 2),
            "total_actual_hours": round(eng_act_total + qc_act_total, 2),
        },
        "overdue_tasks_count": overdue_tasks_count,
        "revision_count": int(revision_count + drawing_rev_count),
    }


@router.get("/projects/{project_id}/analytics")
async def get_project_analytics(
    project_id: str,
    project: Project = Depends(require_project_access),
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """Return cached (5-min TTL) or freshly aggregated Project Analytics."""
    cached = _read_cached_analytics(db, project.id)
    if cached is not None:
        return cached

    result = _compute_project_analytics(db, project)
    _write_cached_analytics(db, project.id, result)
    return result


@router.post("/projects/{project_id}/analytics/refresh")
async def refresh_project_analytics(
    project_id: str,
    project: Project = Depends(require_project_access),
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """Force recalculation of Project Analytics cache (Admin / PM only)."""
    if _normalize_role(current_user.role) not in ANALYTICS_REFRESH_ROLES:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Only Admins and Project Managers can force-refresh project analytics.",
        )

    invalidate_project_analytics_cache(db, project.id)
    result = _compute_project_analytics(db, project)
    _write_cached_analytics(db, project.id, result)
    return {**result, "refreshed": True}
