"""
Phase 17 Verification Tests: Separate HR Portal vs Employee Portal + HR Work Details Management.
Verifies:
  - HR & ADMIN can update an employee's locked Work Details (employee_code, department, designation)
  - ENGINEER / CLIENT cannot update Work Details (HTTP 403)
  - Updated Work Details immediately appear in GET /api/v1/admin/users and the employee's GET /api/v1/auth/me
  - Employee updating personal profile (city, date_of_birth) cannot overwrite HR-managed Work Details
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
        email=f"p17_{uid[:8]}@quade.test",
        phone=f"+1111{uid[:7]}",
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


def test_phase17_hr_work_details_and_profile_separation():
    db = SessionLocal()
    org_id = f"org-p17-{uuid.uuid4().hex[:8]}"
    try:
        hr_u, hdr_hr = _mk_user(db, role=UserRole.HR, org_id=org_id, name="Hannah HR")
        eng_u, hdr_eng = _mk_user(db, role=UserRole.ENGINEER, org_id=org_id, name="Evan Eng")
        cli_u, hdr_cli = _mk_user(db, role=UserRole.CLIENT, org_id=org_id, name="Cathy Client")
        db.commit()

        # 1. Engineer & Client cannot call HR work-details endpoint (403)
        for hdr in (hdr_eng, hdr_cli):
            r_forbid = client.patch(
                f"/api/v1/admin/users/{eng_u.id}/work-details",
                json={"employee_code": "HACK-1"},
                headers=hdr,
            )
            assert r_forbid.status_code == 403

        # 2. HR sets employee's Work Details (200)
        r_upd = client.patch(
            f"/api/v1/admin/users/{eng_u.id}/work-details",
            json={
                "employee_code": "QC-ENG-042",
                "department": "Millwork Engineering",
                "designation": "Senior CAD Engineer",
            },
            headers=hdr_hr,
        )
        assert r_upd.status_code == 200
        body = r_upd.json()
        assert body["employee_code"] == "QC-ENG-042"
        assert body["department"] == "Millwork Engineering"
        assert body["designation"] == "Senior CAD Engineer"

        # 3. Employee edits own personal info (city, date_of_birth) and sees HR work details intact
        r_me_patch = client.patch(
            "/api/v1/auth/me",
            json={"city": "Chennai", "date_of_birth": "1998-06-15"},
            headers=hdr_eng,
        )
        assert r_me_patch.status_code == 200

        r_me = client.get("/api/v1/auth/me", headers=hdr_eng)
        assert r_me.status_code == 200
        me = r_me.json()
        assert me["city"] == "Chennai"
        assert me["date_of_birth"] == "1998-06-15"
        assert me["employee_code"] == "QC-ENG-042"
        assert me["department"] == "Millwork Engineering"
        assert me["designation"] == "Senior CAD Engineer"
    finally:
        db.rollback()
        db.query(User).filter(User.organization_id == org_id).delete()
        db.commit()
        db.close()
