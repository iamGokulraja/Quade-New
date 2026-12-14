"""
Phase 5: Unified Notifications Router (`GET /api/v1/notifications/unified`).
Aggregates unread alerts across Leave, Spotlight, Chat, QC Rejections, and Task Assignments.
"""

from typing import Any, Dict, Optional

from fastapi import APIRouter, Depends, Query
from sqlalchemy.orm import Session

from app.api.v1.endpoints.auth import get_current_user
from app.core.database import get_db
from app.models.notification import Notification
from app.models.user import User

router = APIRouter(tags=["Unified Notifications"])


def create_unified_notification(
    db: Session,
    *,
    user_id: str,
    notif_type: str,
    title: str,
    message: Optional[str] = None,
    entity_type: Optional[str] = None,
    entity_id: Optional[str] = None,
    action_url: Optional[str] = None,
) -> Notification:
    """Create a notification row inside the caller's transaction."""
    n = Notification(
        user_id=user_id,
        type=notif_type,
        title=title[:255],
        message=message,
        entity_type=entity_type,
        entity_id=entity_id,
        action_url=action_url,
        is_read=False,
    )
    db.add(n)
    return n


def _categorize_type(notif_type: Optional[str]) -> str:
    t = (notif_type or "").lower()
    if "leave" in t:
        return "leave"
    if "spotlight" in t or "moment" in t:
        return "spotlight"
    if "chat" in t or "message" in t:
        return "chat"
    if "reject" in t or "qc" in t:
        return "qc_rejection"
    if "task" in t or "assign" in t or "work_order" in t:
        return "task_assignment"
    return "general"


@router.get("/notifications/unified")
def get_unified_notifications(
    include_read: bool = Query(default=False),
    limit: int = Query(default=30, ge=1, le=100),
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
) -> Dict[str, Any]:
    """Return unread (or all recent) notifications across Leave, Spotlight, Chat, QC & Tasks."""
    base_q = db.query(Notification).filter(Notification.user_id == current_user.id)
    unread_count = base_q.filter(Notification.is_read == False).count()  # noqa: E712

    q = base_q if include_read else base_q.filter(Notification.is_read == False)  # noqa: E712
    rows = q.order_by(Notification.created_at.desc()).limit(limit).all()

    by_category: Dict[str, int] = {
        "leave": 0,
        "spotlight": 0,
        "chat": 0,
        "qc_rejection": 0,
        "task_assignment": 0,
        "general": 0,
    }
    items = []
    for n in rows:
        cat = _categorize_type(n.type)
        by_category[cat] = by_category.get(cat, 0) + 1
        items.append(
            {
                "id": n.id,
                "type": n.type,
                "category": cat,
                "title": n.title,
                "message": n.message,
                "entity_type": n.entity_type,
                "entity_id": n.entity_id,
                "action_url": n.action_url,
                "is_read": bool(n.is_read),
                "created_at": n.created_at.isoformat() if n.created_at else None,
            }
        )

    return {
        "unread_count": unread_count,
        "by_category": by_category,
        "items": items,
    }
