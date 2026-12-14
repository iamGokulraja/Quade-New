"""
Phase 1 HR & Social Re-Platforming Verification Tests (FastAPI + SQLAlchemy).
Covers:
  - HR Attendance: POST /check-in, POST /check-out, GET /my-logs, GET /today-all
  - HR Leave: POST /apply, GET /my-leaves, PATCH /{id}/approve
  - HR Worklogs: POST /submit, GET /my-logs
  - Social: POST/GET /spotlight, POST/GET /moments
"""

import uuid
from datetime import date

from fastapi.testclient import TestClient

from app.core.database import SessionLocal
from app.core.security import create_access_token, get_password_hash
from app.main import app
from app.models.hr_social import AttendanceLog, DailyWorklog, LeaveRequest, Moment, SpotlightPost
from app.models.user import User, UserRole

client = TestClient(app)


def _mk_user(db, *, role: UserRole, org_id: str, name: str):
    uid = str(uuid.uuid4())
    u = User(
        id=uid,
        name=name,
        email=f"hr_{uid[:8]}@quade.test",
        phone=f"+1777{uid[:7]}",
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


def test_hr_and_social_end_to_end():
    db = SessionLocal()
    org_id = f"org-hr-{uuid.uuid4().hex[:8]}"
    try:
        hr_user, hdr_hr = _mk_user(db, role=UserRole.HR, org_id=org_id, name="Hannah HR")
        eng_user, hdr_eng = _mk_user(db, role=UserRole.ENGINEER, org_id=org_id, name="Evan Eng")
        db.commit()

        # 1. Attendance Check-In -> Check-Out -> My Logs
        r_ci = client.post(
            "/api/v1/hr/attendance/check-in",
            json={"lat": 12.9716, "lng": 77.5946},
            headers=hdr_eng,
        )
        assert r_ci.status_code == 201
        assert r_ci.json()["check_in_lat"] == 12.9716

        r_co = client.post(
            "/api/v1/hr/attendance/check-out",
            json={"lat": 12.9718, "lng": 77.5950},
            headers=hdr_eng,
        )
        assert r_co.status_code == 200
        assert r_co.json()["check_out_time"] is not None

        r_logs = client.get("/api/v1/hr/attendance/my-logs", headers=hdr_eng)
        assert r_logs.status_code == 200
        assert len(r_logs.json()["logs"]) == 1

        # HR can view today-all
        r_all = client.get("/api/v1/hr/attendance/today-all", headers=hdr_hr)
        assert r_all.status_code == 200
        assert r_all.json()["total_checked_in"] >= 1

        # 2. Leave Apply -> List -> HR Approve
        today_s = date.today().isoformat()
        r_apply = client.post(
            "/api/v1/hr/leave/apply",
            json={"leave_type": "Casual", "start_date": today_s, "end_date": today_s, "reason": "Family event"},
            headers=hdr_eng,
        )
        assert r_apply.status_code == 201
        leave_id = r_apply.json()["id"]

        r_my_leaves = client.get("/api/v1/hr/leave/my-leaves", headers=hdr_eng)
        assert r_my_leaves.status_code == 200
        assert any(l["id"] == leave_id for l in r_my_leaves.json()["items"])

        # Engineer cannot approve own leave
        assert client.patch(f"/api/v1/hr/leave/{leave_id}/approve", json={"decision": "approved"}, headers=hdr_eng).status_code == 403
        # HR approves leave
        r_app = client.patch(f"/api/v1/hr/leave/{leave_id}/approve", json={"decision": "approved"}, headers=hdr_hr)
        assert r_app.status_code == 200
        assert r_app.json()["status"].lower() == "approved"

        # 3. Daily Worklogs
        r_wl = client.post(
            "/api/v1/hr/worklogs/submit",
            json={"morning_plan": "Finish elevations", "eod_pulse": "All done!"},
            headers=hdr_eng,
        )
        assert r_wl.status_code == 201
        assert client.get("/api/v1/hr/worklogs/my-logs", headers=hdr_eng).json()["total"] >= 1

        # 4. Social: Spotlight & Moments
        r_sp = client.post(
            "/api/v1/social/spotlight",
            json={"category": "Employee Achievements", "content": "Zero QC defects this week!"},
            headers=hdr_hr,
        )
        assert r_sp.status_code == 201
        r_sp_list = client.get("/api/v1/social/spotlight", headers=hdr_eng)
        assert r_sp_list.status_code == 200
        assert any("Zero QC defects" in p["content"] for p in r_sp_list.json()["items"])

        r_mom = client.post(
            "/api/v1/social/moments",
            json={"category": "Team Celebration", "caption": "Shipped Phase 1 HR & Social!"},
            headers=hdr_eng,
        )
        assert r_mom.status_code == 201
        r_mom_list = client.get("/api/v1/social/moments", headers=hdr_eng)
        assert r_mom_list.status_code == 200
        assert r_mom_list.json()["stats"]["celebrations"] >= 1
    finally:
        db.rollback()
        for uid in (hr_user.id, eng_user.id):
            db.query(AttendanceLog).filter(AttendanceLog.user_id == uid).delete()
            db.query(LeaveRequest).filter(LeaveRequest.user_id == uid).delete()
            db.query(DailyWorklog).filter(DailyWorklog.user_id == uid).delete()
            db.query(SpotlightPost).filter(SpotlightPost.author_id == uid).delete()
            db.query(Moment).filter(Moment.user_id == uid).delete()
        db.query(User).filter(User.organization_id == org_id).delete()
        db.commit()
        db.close()
