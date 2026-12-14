"""
Phase 9 Verification Tests: Advanced Spotlight (Pagination, Multi-Image, Likes, Threaded Comments, Notifications).
"""

import uuid

from fastapi.testclient import TestClient

from app.core.database import SessionLocal
from app.core.security import create_access_token, get_password_hash
from app.main import app
from app.models.hr_social import SpotlightComment, SpotlightLike, SpotlightPost
from app.models.notification import Notification
from app.models.user import User, UserRole

client = TestClient(app)


def _mk_user(db, *, role: UserRole, org_id: str, name: str):
    uid = str(uuid.uuid4())
    u = User(
        id=uid,
        name=name,
        email=f"p9_{uid[:8]}@quade.test",
        phone=f"+1222{uid[:7]}",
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


def test_phase9_advanced_spotlight_end_to_end():
    db = SessionLocal()
    org_id = f"org-p9-{uuid.uuid4().hex[:8]}"
    try:
        alice, hdr_alice = _mk_user(db, role=UserRole.ENGINEER, org_id=org_id, name="Alice Author")
        bob, hdr_bob = _mk_user(db, role=UserRole.ENGINEER, org_id=org_id, name="Bob Peer")
        hr_u, hdr_hr = _mk_user(db, role=UserRole.HR, org_id=org_id, name="Hannah HR")
        db.commit()

        # 1. Validation: > 10 images rejected (400), empty rejected (400)
        assert (
            client.post(
                "/api/v1/social/spotlight",
                json={"category": "Celebrations", "content": "Too many", "image_urls": [f"https://x/{i}.png" for i in range(11)]},
                headers=hdr_alice,
            ).status_code
            == 400
        )
        assert (
            client.post(
                "/api/v1/social/spotlight",
                json={"category": "Celebrations", "content": "   ", "image_urls": []},
                headers=hdr_alice,
            ).status_code
            == 400
        )

        # 2. Create post with 5 images
        tag = uuid.uuid4().hex[:6]
        r_create = client.post(
            "/api/v1/social/spotlight",
            json={
                "category": "Employee Achievements",
                "content": f"Delivered zero-defect millwork package {tag}!",
                "image_urls": [f"https://cdn.test/spotlight/{i}.png" for i in range(5)],
            },
            headers=hdr_alice,
        )
        assert r_create.status_code == 201
        post_id = r_create.json()["id"]
        assert len(r_create.json()["image_urls"]) == 5

        # 3. Edit RBAC: Bob blocked (403), Alice allowed (200), HR allowed (200)
        assert (
            client.patch(f"/api/v1/social/spotlight/{post_id}", json={"content": "Hacked"}, headers=hdr_bob).status_code
            == 403
        )
        r_edit = client.patch(
            f"/api/v1/social/spotlight/{post_id}",
            json={"content": f"Updated zero-defect milestone {tag}!"},
            headers=hdr_alice,
        )
        assert r_edit.status_code == 200
        assert "Updated zero-defect" in r_edit.json()["content"]

        # 4. Like toggle & likers list + SPOTLIGHT_MENTION notification for Alice
        r_like = client.post(f"/api/v1/social/spotlight/{post_id}/like", headers=hdr_bob)
        assert r_like.status_code == 200
        assert r_like.json()["liked"] is True
        assert r_like.json()["likes_count"] == 1

        r_likers = client.get(f"/api/v1/social/spotlight/{post_id}/likes", headers=hdr_alice)
        assert r_likers.status_code == 200
        assert any(u["user_id"] == bob.id for u in r_likers.json()["items"])

        # 5. Threaded comments (root + reply) + edit/delete + SPOTLIGHT_COMMENT notification
        r_c1 = client.post(
            f"/api/v1/social/spotlight/{post_id}/comments",
            json={"content": "Congrats Alice!"},
            headers=hdr_bob,
        )
        assert r_c1.status_code == 201
        c1_id = r_c1.json()["id"]

        r_c2 = client.post(
            f"/api/v1/social/spotlight/{post_id}/comments",
            json={"content": "Thank you Bob!", "parent_id": c1_id},
            headers=hdr_alice,
        )
        assert r_c2.status_code == 201
        c2_id = r_c2.json()["id"]

        r_comments = client.get(f"/api/v1/social/spotlight/{post_id}/comments", headers=hdr_alice)
        assert r_comments.status_code == 200
        assert r_comments.json()["total"] == 2
        assert len(r_comments.json()["items"][0]["replies"]) == 1

        # Edit & delete own comment
        assert (
            client.patch(f"/api/v1/social/spotlight/comments/{c1_id}", json={"content": "Huge congrats!"}, headers=hdr_bob).status_code
            == 200
        )
        assert client.delete(f"/api/v1/social/spotlight/comments/{c2_id}", headers=hdr_alice).status_code == 200

        # 6. Feed pagination, search, likes_count, liked_by_me
        r_feed = client.get(f"/api/v1/social/spotlight?skip=0&limit=5&q={tag}", headers=hdr_bob)
        assert r_feed.status_code == 200
        item = r_feed.json()["items"][0]
        assert item["id"] == post_id
        assert item["likes_count"] == 1
        assert item["liked_by_me"] is True
        assert item["comments_count"] == 1

        # Verify Alice received SPOTLIGHT_MENTION & SPOTLIGHT_COMMENT notifications
        alice_notifs = db.query(Notification).filter(Notification.user_id == alice.id).all()
        types = {n.type for n in alice_notifs}
        assert "SPOTLIGHT_MENTION" in types
        assert "SPOTLIGHT_COMMENT" in types

        # 7. Delete post (HR allowed)
        assert client.delete(f"/api/v1/social/spotlight/{post_id}", headers=hdr_hr).status_code == 200
    finally:
        db.rollback()
        for uid in (alice.id, bob.id, hr_u.id):
            db.query(Notification).filter(Notification.user_id == uid).delete()
            db.query(SpotlightComment).filter(SpotlightComment.user_id == uid).delete()
            db.query(SpotlightLike).filter(SpotlightLike.user_id == uid).delete()
            db.query(SpotlightPost).filter(SpotlightPost.author_id == uid).delete()
        db.query(User).filter(User.organization_id == org_id).delete()
        db.commit()
        db.close()
