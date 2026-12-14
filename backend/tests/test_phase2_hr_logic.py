"""
Phase 2 HR Business Logic Verification Tests:
  - Attendance Engine:
      * 08:30 AM IST cutoff ('Present' vs 'Late')
      * Duplicate check-in rejected with HTTP 400
      * GET /today returns live check-in/check-out status
      * POST /check-out computes total_hours and blocks duplicate check-out (HTTP 400)
  - Leave Management:
      * POST /apply saves status='Pending' and computes total_days
      * GET /team-leaves lists pending requests for HR/Admin/Manager (403 for Engineer)
      * PATCH /{id}/approve accepts {"status": "Approved" | "Rejected"} with RBAC guard
"""

import uuid
from datetime import date, datetime, timedelta, timezone

from fastapi.testclient import TestClient

from app.api.v1.endpoints.hr_attendance import IST, _compute_attendance_status
from app.core.database import SessionLocal
from app.core.security import create_access_token, get_password_hash
from app.main import app
from app.models.hr_social import AttendanceLog, LeaveRequest
from app.models.user import User, UserRole

client = TestClient(app)


def _mk_user(db, *, role: UserRole, org_id: str, name: str):
    uid = str(uuid.uuid4())
    u = User(
        id=uid,
        name=name,
        email=f"p2_{uid[:8]}@quade.test",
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


def test_ist_cutoff_status_calculation():
    on_time = datetime(2026, 12, 10, 8, 15, 0, tzinfo=IST).astimezone(timezone.utc)
    exact_cutoff = datetime(2026, 12, 10, 8, 30, 0, tzinfo=IST).astimezone(timezone.utc)
    one_min_late = datetime(2026, 12, 10, 8, 31, 0, tzinfo=IST).astimezone(timezone.utc)

    assert _compute_attendance_status(on_time) == "Present"
    assert _compute_attendance_status(exact_cutoff) == "Present"
    assert _compute_attendance_status(one_min_late) == "Late"


def test_phase2_attendance_and_leave_business_logic():
    db = SessionLocal()
    org_id = f"org-p2-{uuid.uuid4().hex[:8]}"
    try:
        hr_user, hdr_hr = _mk_user(db, role=UserRole.HR, org_id=org_id, name="Priya HR")
        eng_user, hdr_eng = _mk_user(db, role=UserRole.ENGINEER, org_id=org_id, name="Arjun Eng")
        db.commit()

        # 1. GET /today before check-in
        r_today0 = client.get("/api/v1/hr/attendance/today", headers=hdr_eng)
        assert r_today0.status_code == 200
        assert r_today0.json()["checked_in"] is False
        assert r_today0.json()["checked_out"] is False

        # 2. Check-In succeeds and returns Present or Late
        r_ci = client.post(
            "/api/v1/hr/attendance/check-in",
            json={"lat": 13.0827, "lng": 80.2707},
            headers=hdr_eng,
        )
        assert r_ci.status_code == 201
        assert r_ci.json()["status"] in ("Present", "Late")
        assert r_ci.json()["check_in_lat"] == 13.0827

        # 3. Duplicate Check-In returns 400
        r_dup = client.post(
            "/api/v1/hr/attendance/check-in",
            json={"lat": 13.0827, "lng": 80.2707},
            headers=hdr_eng,
        )
        assert r_dup.status_code == 400

        # 4. GET /today shows checked_in=True, checked_out=False
        r_today1 = client.get("/api/v1/hr/attendance/today", headers=hdr_eng)
        assert r_today1.status_code == 200
        assert r_today1.json()["checked_in"] is True
        assert r_today1.json()["checked_out"] is False

        # 5. Check-Out succeeds and calculates total_hours
        r_co = client.post(
            "/api/v1/hr/attendance/check-out",
            json={"lat": 13.0830, "lng": 80.2710},
            headers=hdr_eng,
        )
        assert r_co.status_code == 200
        assert r_co.json()["check_out_time"] is not None
        assert r_co.json()["total_hours"] >= 0.0

        # Duplicate Check-Out returns 400
        assert (
            client.post("/api/v1/hr/attendance/check-out", json={}, headers=hdr_eng).status_code == 400
        )

        # 6. Leave Apply calculates total_days and sets status='Pending'
        start_d = date.today()
        end_d = start_d + timedelta(days=2)  # 3 inclusive days
        r_apply = client.post(
            "/api/v1/hr/leave/apply",
            json={
                "leave_type": "Annual",
                "start_date": start_d.isoformat(),
                "end_date": end_d.isoformat(),
                "reason": "Scheduled family trip",
            },
            headers=hdr_eng,
        )
        assert r_apply.status_code == 201
        leave_data = r_apply.json()
        assert leave_data["status"] == "Pending"
        assert leave_data["total_days"] == 3
        leave_id = leave_data["id"]

        # 7. GET /team-leaves: 403 for Engineer, 200 with pending item for HR
        assert client.get("/api/v1/hr/leave/team-leaves", headers=hdr_eng).status_code == 403
        r_team = client.get("/api/v1/hr/leave/team-leaves", headers=hdr_hr)
        assert r_team.status_code == 200
        assert any(item["id"] == leave_id for item in r_team.json()["items"])

        # 8. PATCH /{id}/approve with {"status": "Approved"}
        assert (
            client.patch(
                f"/api/v1/hr/leave/{leave_id}/approve",
                json={"status": "Approved"},
                headers=hdr_eng,
            ).status_code
            == 403
        )
        r_approve = client.patch(
            f"/api/v1/hr/leave/{leave_id}/approve",
            json={"status": "Approved"},
            headers=hdr_hr,
        )
        assert r_approve.status_code == 200
        assert r_approve.json()["status"] == "Approved"

        # No longer appears in pending /team-leaves
        r_team_after = client.get("/api/v1/hr/leave/team-leaves", headers=hdr_hr)
        assert r_team_after.status_code == 200
        assert not any(item["id"] == leave_id for item in r_team_after.json()["items"])
    finally:
        db.rollback()
        for uid in (hr_user.id, eng_user.id):
            db.query(AttendanceLog).filter(AttendanceLog.user_id == uid).delete()
            db.query(LeaveRequest).filter(LeaveRequest.user_id == uid).delete()
        db.query(User).filter(User.organization_id == org_id).delete()
        db.commit()
        db.close()
