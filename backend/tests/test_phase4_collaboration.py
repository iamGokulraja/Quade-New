"""
Phase 4 Verification Tests: Team Connect Chat, Spotlight & Private Moments + S3 Presign.
"""

import uuid

from fastapi.testclient import TestClient

from app.core.database import Base, SessionLocal, engine
from app.core.security import create_access_token, get_password_hash
from app.main import app
from app.models.hr_social import Moment, SpotlightPost, TeamMessage
from app.models.user import User, UserRole

client = TestClient(app)


def _mk_user(db, *, role: UserRole, org_id: str, name: str):
    uid = str(uuid.uuid4())
    u = User(
        id=uid,
        name=name,
        email=f"p4_{uid[:8]}@quade.test",
        phone=f"+1666{uid[:7]}",
        password_hash=get_password_hash("TestPass123!"),
        role=role,
        organization_id=org_id,
        is_verified=True,
        is_active=True,
    )
    db.add(u)
    db.flush()
    tok = create_access_token(data={"sub": u.id, "role": u.role.value, "org_id": org_id})
    return u, {"Authorization": f"Bearer {tok}"}


def test_phase4_team_connect_spotlight_and_private_moments():
    # Ensure team_messages table exists on test SQLite DB too
    Base.metadata.create_all(bind=engine)
    db = SessionLocal()
    org_id = f"org-p4-{uuid.uuid4().hex[:8]}"
    try:
        alice, hdr_alice = _mk_user(db, role=UserRole.ENGINEER, org_id=org_id, name="Alice Eng")
        bob, hdr_bob = _mk_user(db, role=UserRole.QC_REVIEWER, org_id=org_id, name="Bob QC")
        ext_client, _ = _mk_user(db, role=UserRole.CLIENT, org_id=org_id, name="External Client")
        db.commit()

        # 1. GET /chat/users excludes self and clients
        r_users = client.get("/api/v1/chat/users", headers=hdr_alice)
        assert r_users.status_code == 200
        user_ids = {u["id"] for u in r_users.json()["items"]}
        assert bob.id in user_ids
        assert alice.id not in user_ids
        assert ext_client.id not in user_ids

        # 2. Send Group Message & DM
        r_grp = client.post(
            "/api/v1/chat/messages",
            json={"thread_id": "group:general", "message": "Hello everyone in General!"},
            headers=hdr_alice,
        )
        assert r_grp.status_code == 201
        assert r_grp.json()["group_id"] == "group:general"

        r_dm = client.post(
            "/api/v1/chat/messages",
            json={"thread_id": f"dm:{bob.id}", "message": "Hey Bob, can you check Sheet A-101?"},
            headers=hdr_alice,
        )
        assert r_dm.status_code == 201
        assert r_dm.json()["receiver_id"] == bob.id

        # 3. GET /chat/threads includes group:general and dm:bob
        r_threads = client.get("/api/v1/chat/threads", headers=hdr_alice)
        assert r_threads.status_code == 200
        thread_ids = {t["thread_id"] for t in r_threads.json()["items"]}
        assert "group:general" in thread_ids
        assert f"dm:{bob.id}" in thread_ids

        # 4. GET /chat/messages/{thread_id} works for both Alice and Bob on the DM
        r_dm_hist = client.get(f"/api/v1/chat/messages/dm:{alice.id}", headers=hdr_bob)
        assert r_dm_hist.status_code == 200
        assert any("Sheet A-101" in m["message"] for m in r_dm_hist.json()["items"])

        # 5. Verify 3 isolated S3 storage zones & Spotlight presigned upload URL
        r_zones = client.get("/api/v1/social/storage-zones", headers=hdr_alice)
        assert r_zones.status_code == 200
        zone_prefixes = {z["id"]: z["s3_prefix"] for z in r_zones.json()["zones"]}
        assert zone_prefixes == {
            "client_inputs": "client_inputs/",
            "engineer_submittals": "engineer_submittals/",
            "spotlight": "spotlight/",
        }

        r_presign = client.post(
            "/api/v1/social/upload-url",
            json={"file_name": "win_photo.png", "content_type": "image/png", "scope": "spotlight"},
            headers=hdr_alice,
        )
        assert r_presign.status_code == 200
        presign_data = r_presign.json()
        assert "upload_url" in presign_data and presign_data["s3_key"].startswith("spotlight/")

        # Spotlight folder delete strictly blocks touching client_inputs/ or engineer_submittals/
        assert (
            client.delete(
                "/api/v1/social/spotlight/files?s3_key=client_inputs/secret.pdf",
                headers=hdr_alice,
            ).status_code
            == 400
        )
        assert (
            client.delete(
                "/api/v1/social/spotlight/files?s3_key=engineer_submittals/drawing.pdf",
                headers=hdr_alice,
            ).status_code
            == 400
        )

        # 6. Spotlight post visible to both users
        r_sp = client.post(
            "/api/v1/social/spotlight",
            json={
                "category": "Employee Achievements",
                "content": "Completed 100% of Millwork WBS ahead of schedule!",
                "image_url": presign_data["image_url"],
            },
            headers=hdr_alice,
        )
        assert r_sp.status_code == 201
        r_sp_feed = client.get("/api/v1/social/spotlight", headers=hdr_bob)
        assert r_sp_feed.status_code == 200
        assert any("100% of Millwork WBS" in p["content"] for p in r_sp_feed.json()["items"])

        # 7. Private Moments: Alice's moment is NOT visible to Bob
        r_mom = client.post(
            "/api/v1/social/moments",
            json={"category": "Goal Achieved", "caption": "My private milestone note"},
            headers=hdr_alice,
        )
        assert r_mom.status_code == 201
        mom_id = r_mom.json()["id"]

        r_alice_moms = client.get("/api/v1/social/moments", headers=hdr_alice)
        assert any(m["id"] == mom_id for m in r_alice_moms.json()["items"])

        r_bob_moms = client.get("/api/v1/social/moments", headers=hdr_bob)
        assert not any(m["id"] == mom_id for m in r_bob_moms.json()["items"])
    finally:
        db.rollback()
        for uid in (alice.id, bob.id, ext_client.id):
            db.query(TeamMessage).filter(
                (TeamMessage.sender_id == uid) | (TeamMessage.receiver_id == uid)
            ).delete(synchronize_session=False)
            db.query(SpotlightPost).filter(SpotlightPost.author_id == uid).delete()
            db.query(Moment).filter(Moment.user_id == uid).delete()
        db.query(User).filter(User.organization_id == org_id).delete()
        db.commit()
        db.close()
