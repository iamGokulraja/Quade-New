"""
Phase 15 Verification Tests: Separate HR Login & Dashboard from Admin.
Verifies:
  - POST /api/v1/auth/login returns `roles: ["HR"]` for HR users
  - POST /api/v1/auth/switch-role with {"role": "HR"} succeeds for HR (-> /dashboard/hr) and blocks Engineer (403)
  - GET /api/v1/hr/reports/dashboard-summary allows HR & ADMIN (200) and blocks ENGINEER & CLIENT (403)
  - Dashboard summary returns KPIs, 7-day attendance trend, pending leaves, and new hires (last 30 days)
"""

import uuid
from datetime import date, timedelta

from fastapi.testclient import TestClient

from app.core.database import SessionLocal
from app.core.security import create_access_token, get_password_hash
from app.main import app
from app.models.hr_social import LeaveRequest
from app.models.user import User, UserRole

client = TestClient(app)


def _mk_user(db, *, role: UserRole, org_id: str, name: str, password: str = "TestPass123!"):
    uid = str(uuid.uuid4())
    email = f"p15_{uid[:8]}@quade.test"
    u = User(
        id=uid,
        name=name,
        email=email,
        phone=f"+1999{uid[:7]}",
        password_hash=get_password_hash(password),
        role=role,
        organization_id=org_id,
        is_verified=True,
        is_active=True,
    )
    db.add(u)
    db.flush()
    tok = create_access_token(data={"sub": u.id, "role": u.role.value, "org_id": org_id})
    return u, email, {"Authorization": f"Bearer {tok}"}


def test_phase15_hr_login_switch_role_and_dashboard_summary():
    db = SessionLocal()
    org_id = f"org-p15-{uuid.uuid4().hex[:8]}"
    try:
        hr_u, hr_email, hdr_hr = _mk_user(db, role=UserRole.HR, org_id=org_id, name="Hannah HR")
        adm_u, _, hdr_adm = _mk_user(db, role=UserRole.ADMIN, org_id=org_id, name="Adam Admin")
        eng_u, _, hdr_eng = _mk_user(db, role=UserRole.ENGINEER, org_id=org_id, name="Evan Eng")
        cli_u, _, hdr_cli = _mk_user(db, role=UserRole.CLIENT, org_id=org_id, name="Cathy Client")

        lv = LeaveRequest(
            id=str(uuid.uuid4()),
            user_id=eng_u.id,
            leave_type="Casual",
            start_date=date.today() + timedelta(days=1),
            end_date=date.today() + timedelta(days=2),
            reason="Personal errand",
            status="pending",
        )
        db.add(lv)
        db.commit()

        # 1. Login as HR returns roles: ["HR"]
        r_login = client.post(
            "/api/v1/auth/login",
            json={"identifier": hr_email, "password": "TestPass123!"},
        )
        assert r_login.status_code == 200
        login_data = r_login.json()
        assert login_data["roles"] == ["HR"]

        # 2. Switch role: HR -> /dashboard/hr (200); Engineer trying HR -> 403
        r_sw = client.post(
            "/api/v1/auth/switch-role",
            json={"role": "HR"},
            headers={"Authorization": f"Bearer {login_data['access_token']}"},
        )
        assert r_sw.status_code == 200
        assert r_sw.json()["role"] == "HR"
        assert r_sw.json()["dashboard_url"] == "/dashboard/hr"

        r_forbid = client.post(
            "/api/v1/auth/switch-role",
            json={"role": "HR"},
            headers=hdr_eng,
        )
        assert r_forbid.status_code == 403

        # 3. HR Dashboard Summary RBAC: HR (200), ADMIN (200), ENGINEER (403), CLIENT (403)
        r_sum = client.get("/api/v1/hr/reports/dashboard-summary", headers=hdr_hr)
        assert r_sum.status_code == 200
        summary = r_sum.json()
        assert summary["total_employees"] == 3  # HR + Admin + Eng (excludes Client)
        assert summary["pending_leaves_count"] >= 1
        assert len(summary["attendance_trend_7d"]) == 7
        assert any(p["id"] == lv.id for p in summary["pending_leave_requests"])
        assert len(summary["new_hires"]) >= 3

        assert client.get("/api/v1/hr/reports/dashboard-summary", headers=hdr_adm).status_code == 200
        assert client.get("/api/v1/hr/reports/dashboard-summary", headers=hdr_eng).status_code == 403
        assert client.get("/api/v1/hr/reports/dashboard-summary", headers=hdr_cli).status_code == 403
    finally:
        db.rollback()
        db.query(LeaveRequest).filter(LeaveRequest.user_id.in_([hr_u.id, adm_u.id, eng_u.id, cli_u.id])).delete()
        db.query(User).filter(User.organization_id == org_id).delete()
        db.commit()
        db.close()
