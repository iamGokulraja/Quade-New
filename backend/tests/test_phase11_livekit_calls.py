"""
Phase 11 Verification Tests: LiveKit Audio/Video Calls in Team Connect Chat.
Verifies:
  - Auth guard on POST /api/v1/chat/calls/token
  - LiveKit JWT AccessToken generation with room_join grant and { token, url } payload
  - Incoming call signaling (GET /api/v1/chat/calls/incoming + POST /api/v1/chat/calls/{id}/status)
"""

import os
import uuid

import jwt
from fastapi.testclient import TestClient

from app.core.database import SessionLocal
from app.core.security import create_access_token, get_password_hash
from app.main import app
from app.models.user import User, UserRole

client = TestClient(app)


def _mk_user(db, *, org_id: str, name: str):
    uid = str(uuid.uuid4())
    u = User(
        id=uid,
        name=name,
        email=f"p11_{uid[:8]}@quade.test",
        phone=f"+1444{uid[:7]}",
        password_hash=get_password_hash("TestPass123!"),
        role=UserRole.ENGINEER,
        organization_id=org_id,
        is_verified=True,
        is_active=True,
    )
    db.add(u)
    db.flush()
    tok = create_access_token(data={"sub": u.id, "role": u.role.value, "org_id": org_id})
    return u, {"Authorization": f"Bearer {tok}"}


def test_phase11_livekit_token_and_call_signaling(monkeypatch):
    monkeypatch.setenv("LIVEKIT_API_KEY", "test_lk_key")
    monkeypatch.setenv("LIVEKIT_API_SECRET", "test_lk_secret_0123456789abcdef0123456789")
    monkeypatch.setenv("LIVEKIT_URL", "wss://livekit.quade.test")

    # 1. Unauthenticated request blocked
    r_unauth = client.post(
        "/api/v1/chat/calls/token",
        json={"room_name": "quade-general", "participant_name": "Anon"},
    )
    assert r_unauth.status_code in (401, 403)

    db = SessionLocal()
    org_id = f"org-p11-{uuid.uuid4().hex[:8]}"
    try:
        alice, hdr_alice = _mk_user(db, org_id=org_id, name="Alice Caller")
        bob, hdr_bob = _mk_user(db, org_id=org_id, name="Bob Callee")
        db.commit()

        room_name = f"quade-dm-{uuid.uuid4().hex[:8]}"
        r_tok = client.post(
            "/api/v1/chat/calls/token",
            json={
                "room_name": room_name,
                "participant_name": "Alice Caller",
                "thread_id": f"dm:{bob.id}",
                "thread_title": "Bob Callee",
            },
            headers=hdr_alice,
        )
        assert r_tok.status_code == 200
        data = r_tok.json()
        assert data["url"] == "wss://livekit.quade.test"
        assert data["room_name"] == room_name
        assert data["participant_name"] == "Alice Caller"
        assert data["call_id"]

        # 2. Verify JWT signature and LiveKit room_join grants
        decoded = jwt.decode(
            data["token"],
            os.environ["LIVEKIT_API_SECRET"],
            algorithms=["HS256"],
        )
        assert decoded["iss"] == "test_lk_key"
        assert decoded["sub"] == "Alice Caller"
        assert decoded["name"] == "Alice Caller"
        assert decoded["video"]["roomJoin"] is True
        assert decoded["video"]["room"] == room_name

        # 3. Callee sees incoming ringing call
        r_inc = client.get("/api/v1/chat/calls/incoming", headers=hdr_bob)
        assert r_inc.status_code == 200
        invites = r_inc.json()["items"]
        assert any(i["call_id"] == data["call_id"] and i["caller_name"] == "Alice Caller" for i in invites)

        # 4. Ending call clears incoming invite
        r_end = client.post(
            f"/api/v1/chat/calls/{data['call_id']}/status",
            json={"status": "ended"},
            headers=hdr_bob,
        )
        assert r_end.status_code == 200
        assert r_end.json()["updated"] is True

        r_inc2 = client.get("/api/v1/chat/calls/incoming", headers=hdr_bob)
        assert r_inc2.status_code == 200
        assert not any(i["call_id"] == data["call_id"] for i in r_inc2.json()["items"])
    finally:
        db.rollback()
        db.query(User).filter(User.organization_id == org_id).delete()
        db.commit()
        db.close()
