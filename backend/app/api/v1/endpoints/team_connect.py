"""
Phase 4: Team Connect Chat Router (FastAPI + SQLAlchemy).
Endpoints:
  - GET  /api/v1/chat/threads              (recent DMs & Group Chats for current user)
  - GET  /api/v1/chat/messages/{thread_id} (message history for a DM or Group thread)
  - POST /api/v1/chat/messages             (send a DM or Group message)
  - GET  /api/v1/chat/users                (list internal users to start a new chat)
"""

import re
import uuid
from datetime import datetime, timedelta, timezone
from typing import Any, Dict, List, Optional

from fastapi import APIRouter, Depends, HTTPException, Query, status
from pydantic import BaseModel, Field
from sqlalchemy import and_, func, or_
from sqlalchemy.orm import Session

from app.dependencies.auth import require_internal_user
from app.core.database import get_db
from app.models.hr_social import TeamMessage
from app.models.user import User, UserRole

router = APIRouter(prefix="/chat", tags=["Team Connect Chat"])

DEFAULT_GROUPS: List[Dict[str, str]] = [
    {"id": "group:general", "name": "# General", "description": "Company-wide announcements & chat"},
    {"id": "group:engineering", "name": "# Engineering", "description": "Millwork CAD, WBS & drafting desk"},
    {"id": "group:qc-updates", "name": "# QC Updates", "description": "Quality review alerts & redlines"},
]


class TeamMessageCreatePayload(BaseModel):
    thread_id: Optional[str] = None
    receiver_id: Optional[str] = None
    group_id: Optional[str] = None
    message: str = Field(..., min_length=1, max_length=4000)


class CreateGroupPayload(BaseModel):
    name: str = Field(..., min_length=2, max_length=80)
    description: Optional[str] = Field(default=None, max_length=200)
    member_ids: List[str] = Field(default_factory=list)


def _user_last_seen_map(db: Session, user_ids: List[str]) -> Dict[str, Optional[datetime]]:
    """Compute each user's latest chat activity timestamp for Last Seen / Online indicators."""
    if not user_ids:
        return {}
    rows = (
        db.query(TeamMessage.sender_id, func.max(TeamMessage.created_at))
        .filter(TeamMessage.sender_id.in_(user_ids))
        .group_by(TeamMessage.sender_id)
        .all()
    )
    return {uid: ts for uid, ts in rows}


def _iso_and_online(ts: Optional[datetime], fallback: Optional[datetime] = None) -> tuple[Optional[str], bool]:
    dt = ts or fallback
    if not dt:
        return None, False
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=timezone.utc)
    is_online = (datetime.now(timezone.utc) - dt) <= timedelta(minutes=5)
    return dt.isoformat(), is_online


def _serialize_message(m: TeamMessage, sender: Optional[User] = None) -> Dict[str, Any]:
    return {
        "id": m.id,
        "sender_id": m.sender_id,
        "sender_name": sender.name if sender else "Team Member",
        "sender_role": (
            sender.role.value if sender and hasattr(sender.role, "value") else (str(sender.role) if sender else "")
        ),
        "receiver_id": m.receiver_id,
        "group_id": m.group_id,
        "message": m.message,
        "created_at": m.created_at.isoformat() if m.created_at else None,
    }


@router.get("/users")
def list_chat_users(
    db: Session = Depends(get_db),
    current_user: User = Depends(require_internal_user),
) -> Dict[str, Any]:
    """Return active internal users available for starting a DM."""
    q = db.query(User).filter(
        User.is_active == True,  # noqa: E712
        User.id != current_user.id,
        User.role != UserRole.CLIENT,
    )
    if current_user.organization_id:
        q = q.filter(User.organization_id == current_user.organization_id)
    users = q.order_by(User.name.asc()).all()
    seen_map = _user_last_seen_map(db, [u.id for u in users])
    items = []
    for u in users:
        last_seen_iso, is_online = _iso_and_online(seen_map.get(u.id), getattr(u, "created_at", None))
        items.append(
            {
                "id": u.id,
                "name": u.name,
                "email": u.email,
                "role": u.role.value if hasattr(u.role, "value") else str(u.role),
                "designation": getattr(u, "designation", None),
                "avatar_url": getattr(u, "avatar_url", None),
                "last_seen": last_seen_iso,
                "is_online": is_online,
                "thread_id": f"dm:{u.id}",
            }
        )
    return {"items": items, "total": len(items)}


@router.post("/groups", status_code=status.HTTP_201_CREATED)
def create_chat_group(
    payload: CreateGroupPayload,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_internal_user),
) -> Dict[str, Any]:
    """Create a custom Team Connect group channel persisted in team_messages."""
    clean_name = payload.name.strip()
    slug = re.sub(r"[^a-z0-9]+", "-", clean_name.lower()).strip("-")[:32] or "group"
    gid = f"group:{slug}-{uuid.uuid4().hex[:6]}"
    desc = (payload.description or "").strip() or "Team group conversation"

    member_names: List[str] = []
    if payload.member_ids:
        members = db.query(User).filter(User.id.in_(payload.member_ids)).all()
        member_names = [m.name for m in members]
    member_note = f" · Members: {', '.join(member_names[:8])}" if member_names else ""
    intro = f"[GROUP:{clean_name}] {desc}{member_note}"

    msg = TeamMessage(
        sender_id=current_user.id,
        receiver_id=None,
        group_id=gid,
        message=intro,
    )
    db.add(msg)
    db.commit()
    db.refresh(msg)
    return {
        "thread_id": gid,
        "type": "group",
        "name": clean_name,
        "subtitle": desc,
        "last_message": intro,
        "last_message_at": msg.created_at.isoformat() if msg.created_at else None,
        "message_count": 1,
    }


@router.get("/search")
def search_chat_messages(
    q: str = Query(..., min_length=2, max_length=120),
    db: Session = Depends(get_db),
    current_user: User = Depends(require_internal_user),
) -> Dict[str, Any]:
    """Search group and personal DM messages visible to the current user."""
    term = f"%{q.strip()}%"
    rows = (
        db.query(TeamMessage)
        .filter(
            TeamMessage.message.ilike(term),
            or_(
                TeamMessage.group_id.isnot(None),
                TeamMessage.sender_id == current_user.id,
                TeamMessage.receiver_id == current_user.id,
            ),
        )
        .order_by(TeamMessage.created_at.desc())
        .limit(20)
        .all()
    )
    sender_ids = {r.sender_id for r in rows}
    sender_map = {u.id: u for u in db.query(User).filter(User.id.in_(sender_ids)).all()} if sender_ids else {}
    items = []
    for r in rows:
        tid = r.group_id if r.group_id else f"dm:{r.receiver_id if r.sender_id == current_user.id else r.sender_id}"
        items.append(
            {
                "id": r.id,
                "thread_id": tid,
                "sender_name": sender_map[r.sender_id].name if r.sender_id in sender_map else "Team Member",
                "message": r.message,
                "created_at": r.created_at.isoformat() if r.created_at else None,
            }
        )
    return {"items": items, "total": len(items)}


@router.get("/threads")
def list_chat_threads(
    db: Session = Depends(get_db),
    current_user: User = Depends(require_internal_user),
) -> Dict[str, Any]:
    """Return default group channels and recent DM threads for the current user."""
    threads: List[Dict[str, Any]] = []

    # 1. Default + custom group threads
    default_gids = {g["id"] for g in DEFAULT_GROUPS}
    for grp in DEFAULT_GROUPS:
        gid = grp["id"]
        last_msg = (
            db.query(TeamMessage)
            .filter(TeamMessage.group_id == gid)
            .order_by(TeamMessage.created_at.desc())
            .first()
        )
        msg_count = db.query(TeamMessage).filter(TeamMessage.group_id == gid).count()
        threads.append(
            {
                "thread_id": gid,
                "type": "group",
                "name": grp["name"],
                "subtitle": grp["description"],
                "last_message": last_msg.message if last_msg else None,
                "last_message_at": last_msg.created_at.isoformat() if last_msg and last_msg.created_at else None,
                "message_count": msg_count,
            }
        )

    custom_gids = [
        gid
        for (gid,) in db.query(TeamMessage.group_id)
        .filter(TeamMessage.group_id.isnot(None), TeamMessage.group_id.like("group:%"))
        .distinct()
        .all()
        if gid and gid not in default_gids
    ]
    for gid in custom_gids:
        first_msg = (
            db.query(TeamMessage)
            .filter(TeamMessage.group_id == gid)
            .order_by(TeamMessage.created_at.asc())
            .first()
        )
        last_msg = (
            db.query(TeamMessage)
            .filter(TeamMessage.group_id == gid)
            .order_by(TeamMessage.created_at.desc())
            .first()
        )
        msg_count = db.query(TeamMessage).filter(TeamMessage.group_id == gid).count()
        display_name = gid[6:].replace("-", " ").title()
        subtitle = "Custom team group"
        if first_msg and first_msg.message.startswith("[GROUP:"):
            m = re.match(r"^\[GROUP:([^\]]+)\]\s*(.*)$", first_msg.message)
            if m:
                display_name = m.group(1).strip() or display_name
                subtitle = m.group(2).strip()[:120] or subtitle
        threads.append(
            {
                "thread_id": gid,
                "type": "group",
                "name": display_name,
                "subtitle": subtitle,
                "last_message": last_msg.message if last_msg else None,
                "last_message_at": last_msg.created_at.isoformat() if last_msg and last_msg.created_at else None,
                "message_count": msg_count,
            }
        )

    # 2. DM threads involving current_user
    dm_msgs = (
        db.query(TeamMessage)
        .filter(
            TeamMessage.group_id.is_(None),
            or_(
                TeamMessage.sender_id == current_user.id,
                TeamMessage.receiver_id == current_user.id,
            ),
        )
        .order_by(TeamMessage.created_at.desc())
        .limit(500)
        .all()
    )

    partner_latest: Dict[str, TeamMessage] = {}
    partner_counts: Dict[str, int] = {}
    for m in dm_msgs:
        other_id = m.receiver_id if m.sender_id == current_user.id else m.sender_id
        if not other_id:
            continue
        partner_counts[other_id] = partner_counts.get(other_id, 0) + 1
        if other_id not in partner_latest:
            partner_latest[other_id] = m

    if partner_latest:
        partner_ids = list(partner_latest.keys())
        partners = {
            u.id: u
            for u in db.query(User).filter(User.id.in_(partner_ids)).all()
        }
        seen_map = _user_last_seen_map(db, partner_ids)
        for other_id, last_m in partner_latest.items():
            u = partners.get(other_id)
            if not u:
                continue
            last_seen_iso, is_online = _iso_and_online(seen_map.get(other_id), getattr(u, "created_at", None))
            threads.append(
                {
                    "thread_id": f"dm:{other_id}",
                    "type": "dm",
                    "peer_user_id": other_id,
                    "name": u.name,
                    "subtitle": u.role.value if hasattr(u.role, "value") else str(u.role),
                    "designation": getattr(u, "designation", None),
                    "avatar_url": getattr(u, "avatar_url", None),
                    "last_seen": last_seen_iso,
                    "is_online": is_online,
                    "last_message": last_m.message,
                    "last_message_at": last_m.created_at.isoformat() if last_m.created_at else None,
                    "message_count": partner_counts.get(other_id, 1),
                }
            )

    return {"items": threads, "total": len(threads)}


@router.get("/messages/{thread_id}")
def get_thread_messages(
    thread_id: str,
    limit: int = Query(default=50, ge=1, le=200),
    db: Session = Depends(get_db),
    current_user: User = Depends(require_internal_user),
) -> Dict[str, Any]:
    """Fetch the last `limit` messages (chronological order) for a Group (`group:*`, `project:*`) or DM."""
    tid = (thread_id or "").strip()
    if not tid:
        raise HTTPException(status_code=400, detail="thread_id is required.")

    if tid.startswith("group:") or tid.startswith("project:") or tid in ("general", "engineering", "qc-updates"):
        gid = tid if (tid.startswith("group:") or tid.startswith("project:")) else f"group:{tid}"
        rows = (
            db.query(TeamMessage)
            .filter(TeamMessage.group_id == gid)
            .order_by(TeamMessage.created_at.desc())
            .limit(limit)
            .all()
        )
        rows.reverse()
    else:
        other_id = tid[3:] if tid.startswith("dm:") else tid
        rows = (
            db.query(TeamMessage)
            .filter(
                TeamMessage.group_id.is_(None),
                or_(
                    and_(TeamMessage.sender_id == current_user.id, TeamMessage.receiver_id == other_id),
                    and_(TeamMessage.sender_id == other_id, TeamMessage.receiver_id == current_user.id),
                ),
            )
            .order_by(TeamMessage.created_at.desc())
            .limit(limit)
            .all()
        )
        rows.reverse()

    sender_ids = {r.sender_id for r in rows}
    sender_map = (
        {u.id: u for u in db.query(User).filter(User.id.in_(sender_ids)).all()}
        if sender_ids
        else {}
    )
    items = [_serialize_message(r, sender_map.get(r.sender_id)) for r in rows]
    return {"thread_id": tid, "items": items, "total": len(items)}


@router.post("/messages", status_code=status.HTTP_201_CREATED)
def send_team_message(
    payload: TeamMessageCreatePayload,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_internal_user),
) -> Dict[str, Any]:
    """Send a DM or Group message and persist it to `team_messages`."""
    text_body = payload.message.strip()
    if not text_body:
        raise HTTPException(status_code=400, detail="Message cannot be empty.")

    group_id = payload.group_id
    receiver_id = payload.receiver_id

    if payload.thread_id:
        tid = payload.thread_id.strip()
        if tid.startswith("group:") or tid.startswith("project:"):
            group_id = tid
            receiver_id = None
        elif tid.startswith("dm:"):
            receiver_id = tid[3:]
            group_id = None
        elif not group_id and not receiver_id:
            receiver_id = tid

    if not group_id and not receiver_id:
        raise HTTPException(
            status_code=400,
            detail="Provide either group_id, receiver_id, or thread_id.",
        )

    if receiver_id:
        target = db.get(User, receiver_id)
        if not target:
            raise HTTPException(status_code=404, detail="Recipient user not found.")

    msg = TeamMessage(
        sender_id=current_user.id,
        receiver_id=receiver_id,
        group_id=group_id,
        message=text_body,
    )
    db.add(msg)
    if receiver_id and receiver_id != current_user.id:
        from app.api.v1.endpoints.notifications import create_unified_notification

        create_unified_notification(
            db,
            user_id=receiver_id,
            notif_type="chat_message",
            title=f"New message from {current_user.name}",
            message=text_body[:180],
            entity_type="team_message",
            entity_id=msg.id,
            action_url="/dashboard/collaboration/team-connect",
        )
    db.commit()
    db.refresh(msg)
    return _serialize_message(msg, current_user)

