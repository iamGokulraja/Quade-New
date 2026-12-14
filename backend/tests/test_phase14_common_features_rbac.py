"""
Phase 14 Verification Tests: Common Features Role-Based Visibility & Access Control.
Verifies the Feature Access Matrix across Engineer, Admin, HR, PM, TL, QC, and CLIENT:
  - Spotlight:       All internal employee roles (200) AND CLIENT (200)
  - My Moments:      All internal employee roles (200), CLIENT blocked (403)
  - Team Connect:    All internal employee roles (200), CLIENT blocked (403)
  - Learning Center: All internal employee roles (200), CLIENT blocked (403)
"""

import uuid

from fastapi.testclient import TestClient

from app.core.database import SessionLocal
from app.core.security import create_access_token, get_password_hash
from app.main import app
from app.models.user import User, UserRole

client = TestClient(app)


def _mk_user(db, *, role: UserRole, org_id: str, name: str):
    uid = str(uuid.uuid4())
    u = User(
        id=uid,
        name=name,
        email=f"p14_{uid[:8]}@quade.test",
        phone=f"+1888{uid[:7]}",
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


def test_phase14_common_features_access_matrix():
    db = SessionLocal()
    org_id = f"org-p14-{uuid.uuid4().hex[:8]}"
    try:
        internal_roles = [
            UserRole.ADMIN,
            UserRole.HR,
            UserRole.PROJECT_MANAGER,
            UserRole.PRODUCT_ENGINEER,
            UserRole.TEAM_LEAD,
            UserRole.ENGINEER,
            UserRole.QC_REVIEWER,
        ]
        internal_headers = []
        for r in internal_roles:
            _, hdr = _mk_user(db, role=r, org_id=org_id, name=f"User {r.value}")
            internal_headers.append((r.value, hdr))

        _, hdr_client = _mk_user(db, role=UserRole.CLIENT, org_id=org_id, name="Client User")
        db.commit()

        # 1. All internal employee roles can access ALL 4 common features
        for role_name, hdr in internal_headers:
            assert client.get("/api/v1/social/spotlight", headers=hdr).status_code == 200, role_name
            assert client.get("/api/v1/social/moments", headers=hdr).status_code == 200, role_name
            assert client.get("/api/v1/chat/threads", headers=hdr).status_code == 200, role_name
            assert client.get("/api/v1/employee/learning/courses", headers=hdr).status_code == 200, role_name

        # 2. CLIENT can access Spotlight ONLY
        assert client.get("/api/v1/social/spotlight", headers=hdr_client).status_code == 200

        # 3. CLIENT is strictly blocked (HTTP 403) from Moments, Team Connect, Calls, and Learning Center
        assert client.get("/api/v1/social/moments", headers=hdr_client).status_code == 403
        assert (
            client.post(
                "/api/v1/social/moments",
                json={"caption": "Blocked", "category": "Team Moments"},
                headers=hdr_client,
            ).status_code
            == 403
        )
        assert client.get("/api/v1/chat/threads", headers=hdr_client).status_code == 403
        assert client.get("/api/v1/chat/users", headers=hdr_client).status_code == 403
        assert (
            client.post(
                "/api/v1/chat/calls/token",
                json={"room_name": "quade-general", "participant_name": "Client"},
                headers=hdr_client,
            ).status_code
            == 403
        )
        assert client.get("/api/v1/employee/learning/courses", headers=hdr_client).status_code == 403
    finally:
        db.rollback()
        db.query(User).filter(User.organization_id == org_id).delete()
        db.commit()
        db.close()


def test_phase14_real_accounts_engineer_admin_client():
    """Verify the actual seeded/registered Engineer, Admin, and Client accounts against the API matrix."""
    db = SessionLocal()
    try:
        eng = db.query(User).filter(User.email == "diviya@quade.io").first()
        adm = db.query(User).filter(User.email == "admin@quade.io").first()
        cli = db.query(User).filter(User.email == "shreelegha5@gmail.com").first()

        for acct in (eng, adm):
            if not acct:
                continue
            tok = create_access_token(
                data={"sub": acct.id, "role": acct.role.value, "org_id": acct.organization_id}
            )
            hdr = {"Authorization": f"Bearer {tok}"}
            assert client.get("/api/v1/social/spotlight", headers=hdr).status_code == 200
            assert client.get("/api/v1/social/moments", headers=hdr).status_code == 200
            assert client.get("/api/v1/chat/threads", headers=hdr).status_code == 200
            assert client.get("/api/v1/employee/learning/courses", headers=hdr).status_code == 200

        if cli:
            tok = create_access_token(
                data={"sub": cli.id, "role": cli.role.value, "org_id": cli.organization_id}
            )
            hdr = {"Authorization": f"Bearer {tok}"}
            assert client.get("/api/v1/social/spotlight", headers=hdr).status_code == 200
            assert client.get("/api/v1/social/moments", headers=hdr).status_code == 403
            assert client.get("/api/v1/chat/threads", headers=hdr).status_code == 403
            assert client.get("/api/v1/employee/learning/courses", headers=hdr).status_code == 403
    finally:
        db.close()
