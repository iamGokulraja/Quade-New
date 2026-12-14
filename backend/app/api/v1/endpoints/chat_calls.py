"""
Phase 11: LiveKit Audio/Video Calls Router for Team Connect Chat (FastAPI + LiveKit Python SDK).

Endpoints:
  - POST /api/v1/chat/calls/token            (Generate LiveKit JWT AccessToken with room_join grants)
  - GET  /api/v1/chat/calls/incoming         (Poll active incoming call invites for the current user)
  - POST /api/v1/chat/calls/{call_id}/status (Update call state: ringing -> in_call -> ended/declined)
"""

import os
import threading
import time
import uuid
from datetime import timedelta
from typing import Any, Dict, List, Literal, Optional

from fastapi import APIRouter, Depends, HTTPException, status
from livekit import api as livekit_api
from pydantic import BaseModel, Field

from app.core.config import settings
from app.core.redis_client import redis_client
from app.dependencies.auth import require_internal_user
from app.models.user import User

router = APIRouter(prefix="/chat/calls", tags=["Team Connect Audio/Video Calls"])

# Redis-backed call signaling (with automatic in-memory TTL fallback via redis_client)
_CALLS_LOCK = threading.Lock()
_RING_TTL_SECONDS = 60
_CALL_KEY_PREFIX = "tc:call:"
_CALLEE_INDEX_PREFIX = "tc:callee_calls:"


class CallTokenRequest(BaseModel):
    room_name: str = Field(..., min_length=1, max_length=128)
    participant_name: Optional[str] = Field(default=None, max_length=128)
    callee_id: Optional[str] = Field(default=None, max_length=64)
    thread_id: Optional[str] = Field(default=None, max_length=128)
    thread_title: Optional[str] = Field(default=None, max_length=128)


class CallStatusUpdate(BaseModel):
    status: Literal["ringing", "in_call", "ended", "declined"]


def _save_call_record(rec: Dict[str, Any], ttl_seconds: int = _RING_TTL_SECONDS) -> None:
    call_id = rec["call_id"]
    callee_id = rec.get("callee_id")
    with _CALLS_LOCK:
        redis_client.set_otp(f"{_CALL_KEY_PREFIX}{call_id}", rec, expiry_seconds=ttl_seconds)
        if callee_id:
            idx_key = f"{_CALLEE_INDEX_PREFIX}{callee_id}"
            idx = redis_client.get_otp(idx_key) or {"call_ids": []}
            ids: List[str] = [cid for cid in idx.get("call_ids", []) if cid != call_id]
            ids.append(call_id)
            redis_client.set_otp(idx_key, {"call_ids": ids[-20:]}, expiry_seconds=max(ttl_seconds, 90))


def _load_call_record(call_id: str) -> Optional[Dict[str, Any]]:
    return redis_client.get_otp(f"{_CALL_KEY_PREFIX}{call_id}")


def _list_callee_calls(callee_id: str) -> List[Dict[str, Any]]:
    idx_key = f"{_CALLEE_INDEX_PREFIX}{callee_id}"
    idx = redis_client.get_otp(idx_key)
    if not idx:
        return []
    active: List[Dict[str, Any]] = []
    live_ids: List[str] = []
    for cid in idx.get("call_ids", []):
        rec = _load_call_record(cid)
        if rec and rec.get("status") == "ringing":
            active.append(rec)
            live_ids.append(cid)
    if len(live_ids) != len(idx.get("call_ids", [])):
        if live_ids:
            redis_client.set_otp(idx_key, {"call_ids": live_ids}, expiry_seconds=90)
        else:
            redis_client.delete_otp(idx_key)
    return active


def _get_livekit_config() -> tuple[str, str, str]:
    api_key = (os.getenv("LIVEKIT_API_KEY") or settings.LIVEKIT_API_KEY or "").strip()
    api_secret = (os.getenv("LIVEKIT_API_SECRET") or settings.LIVEKIT_API_SECRET or "").strip()
    url = (os.getenv("LIVEKIT_URL") or settings.LIVEKIT_URL or "").strip()
    if not api_key or not api_secret or not url:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="LiveKit is not configured. Set LIVEKIT_API_KEY, LIVEKIT_API_SECRET, and LIVEKIT_URL in backend/.env.",
        )
    return api_key, api_secret, url


@router.post("/token")
def create_call_token(
    payload: CallTokenRequest,
    current_user: User = Depends(require_internal_user),
) -> Dict[str, Any]:
    """Generate a signed LiveKit AccessToken with room_join grants for audio/video calls."""
    api_key, api_secret, livekit_url = _get_livekit_config()

    room_name = payload.room_name.strip()
    participant_name = (payload.participant_name or current_user.name or current_user.email).strip()

    grants = livekit_api.VideoGrants(
        room_join=True,
        room=room_name,
        can_publish=True,
        can_subscribe=True,
        can_publish_data=True,
    )
    token = (
        livekit_api.AccessToken(api_key, api_secret)
        .with_identity(participant_name)
        .with_name(participant_name)
        .with_grants(grants)
        .with_ttl(timedelta(hours=2))
        .to_jwt()
    )

    call_id: Optional[str] = None
    if payload.callee_id or (payload.thread_id and payload.thread_id.startswith("dm:")):
        callee_id = payload.callee_id
        if not callee_id and payload.thread_id and payload.thread_id.startswith("dm:"):
            callee_id = payload.thread_id.split("dm:", 1)[1].strip() or None
        if callee_id and callee_id != str(current_user.id):
            now = time.time()
            call_id = str(uuid.uuid4())
            _save_call_record(
                {
                    "call_id": call_id,
                    "room_name": room_name,
                    "thread_id": payload.thread_id or f"dm:{callee_id}",
                    "thread_title": payload.thread_title or current_user.name,
                    "caller_id": str(current_user.id),
                    "caller_name": current_user.name,
                    "callee_id": callee_id,
                    "organization_id": current_user.organization_id,
                    "status": "ringing",
                    "created_at": now,
                    "updated_at": now,
                },
                ttl_seconds=_RING_TTL_SECONDS,
            )

    return {
        "token": token,
        "url": livekit_url,
        "room_name": room_name,
        "participant_name": participant_name,
        "call_id": call_id,
    }


@router.get("/incoming")
def list_incoming_calls(
    current_user: User = Depends(require_internal_user),
) -> Dict[str, Any]:
    """Return active ringing calls targeting the current user (Redis-backed across workers)."""
    uid = str(current_user.id)
    records = _list_callee_calls(uid)
    items: List[Dict[str, Any]] = [
        {
            "call_id": rec["call_id"],
            "room_name": rec["room_name"],
            "thread_id": rec["thread_id"],
            "thread_title": rec["thread_title"],
            "caller_id": rec["caller_id"],
            "caller_name": rec["caller_name"],
            "status": rec["status"],
        }
        for rec in records
        if rec.get("callee_id") == uid and rec.get("status") == "ringing"
    ]
    return {"items": items}


@router.post("/{call_id}/status")
def update_call_status(
    call_id: str,
    payload: CallStatusUpdate,
    current_user: User = Depends(require_internal_user),
) -> Dict[str, Any]:
    """Update a call's signaling state (ringing -> in_call -> ended / declined)."""
    now = time.time()
    uid = str(current_user.id)
    rec = _load_call_record(call_id)
    if not rec:
        return {"call_id": call_id, "status": payload.status, "updated": False}
    if uid not in (rec.get("caller_id"), rec.get("callee_id")):
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Not a participant in this call.")
    rec["status"] = payload.status
    rec["updated_at"] = now
    if payload.status in ("ended", "declined"):
        redis_client.delete_otp(f"{_CALL_KEY_PREFIX}{call_id}")
    else:
        _save_call_record(rec, ttl_seconds=3600)
    return {"call_id": call_id, "status": payload.status, "updated": True}
