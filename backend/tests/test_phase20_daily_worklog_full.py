"""Phase 20 verification: Strict Hierarchy Daily Worklog
- ONLY Employees/Engineers, Team Leads, and Project Managers / Product Engineers are involved
- Admin, HR, and Client are blocked (403) from worklog endpoints
- Employee -> respective Team Lead (other Team Leads cannot see it)
- Team Lead -> respective Project Manager / Product Engineer
- Previous dates are queryable for both own worklogs and team worklogs
"""

from datetime import date, timedelta
from fastapi.testclient import TestClient

from app.main import app
from app.core.database import SessionLocal
from app.core.security import create_access_token, get_password_hash
from app.models.user import User, UserRole

client = TestClient(app)


def _ensure_user(email: str, name: str, role: UserRole, manager_id=None) -> User:
    db = SessionLocal()
    try:
        user = db.query(User).filter(User.email == email).first()
        if not user:
            user = User(
                name=name,
                email=email,
                phone=f"+9196{abs(hash(email)) % 100000000:08d}",
                password_hash=get_password_hash("testpass123"),
                role=role,
                manager_id=manager_id,
                is_active=True,
                is_verified=True,
            )
            db.add(user)
            db.commit()
            db.refresh(user)
        elif manager_id and user.manager_id != manager_id:
            user.manager_id = manager_id
            db.commit()
            db.refresh(user)
        return user
    finally:
        db.close()


def _headers(user: User) -> dict:
    token = create_access_token({"sub": user.id, "role": user.role.value})
    return {"Authorization": f"Bearer {token}"}


def test_admin_hr_client_excluded_from_worklog():
    admin = _ensure_user("p20_admin@quade.io", "P20 Admin", UserRole.ADMIN)
    hr = _ensure_user("p20_hr@quade.io", "P20 HR", UserRole.HR)
    cli = _ensure_user("p20_client@quade.io", "P20 Client", UserRole.CLIENT)

    for excluded in (admin, hr, cli):
        h = _headers(excluded)
        assert client.get("/api/v1/hr/worklogs/plan", headers=h).status_code == 403
        assert client.get("/api/v1/hr/worklogs/team-submissions", headers=h).status_code == 403


def test_hierarchy_employee_to_tl_and_tl_to_pm_with_previous_dates():
    pm = _ensure_user("p20_pm@quade.io", "P20 PM", UserRole.PROJECT_MANAGER)
    tl_a = _ensure_user("p20_tl_a@quade.io", "P20 TL A", UserRole.TEAM_LEAD, manager_id=pm.id)
    tl_b = _ensure_user("p20_tl_b@quade.io", "P20 TL B", UserRole.TEAM_LEAD)
    emp = _ensure_user("p20_emp@quade.io", "P20 Emp", UserRole.ENGINEER, manager_id=tl_a.id)

    prev_day = (date.today() - timedelta(days=3)).isoformat()
    next_day = (date.today() - timedelta(days=2)).isoformat()

    # 1. Employee submits worklog to Team Lead A
    r_emp_plan = client.post(
        "/api/v1/hr/worklogs/plan",
        json={
            "plan_date": prev_day,
            "submit": True,
            "rows": [
                {
                    "id": "emp-slot-1",
                    "start_time": "08:30",
                    "end_time": "12:30",
                    "task_name": "Reception Desk Drawings",
                    "deliverable": "Sheet A101",
                    "priority": "high",
                    "is_break": False,
                },
                {
                    "id": "emp-slot-2",
                    "start_time": "13:30",
                    "end_time": "17:30",
                    "task_name": "Hardware Schedule",
                    "deliverable": "Sheet A102",
                    "priority": "normal",
                    "is_break": False,
                },
            ],
        },
        headers=_headers(emp),
    )
    assert r_emp_plan.status_code == 201
    emp_plan_id = r_emp_plan.json()["id"]

    # Employee sees reporting_manager = Team Lead A & recent_dates includes prev_day
    r_emp_get = client.get(f"/api/v1/hr/worklogs/plan?plan_date={prev_day}", headers=_headers(emp))
    assert r_emp_get.status_code == 200
    assert r_emp_get.json()["reporting_manager"]["name"] == "P20 TL A"
    assert any(d["date"] == prev_day for d in r_emp_get.json()["recent_dates"])

    # 2. Team Lead A sees Employee's worklog & can acknowledge; Team Lead B does NOT see it
    r_tla = client.get(f"/api/v1/hr/worklogs/team-submissions?plan_date={prev_day}", headers=_headers(tl_a))
    assert r_tla.status_code == 200
    assert any(p["id"] == emp_plan_id for p in r_tla.json()["plans"])

    r_tlb = client.get(f"/api/v1/hr/worklogs/team-submissions?plan_date={prev_day}", headers=_headers(tl_b))
    assert r_tlb.status_code == 200
    assert not any(p["id"] == emp_plan_id for p in r_tlb.json()["plans"])

    # Team Lead B cannot acknowledge Team Lead A's employee
    assert (
        client.post(
            f"/api/v1/hr/worklogs/plans/{emp_plan_id}/acknowledge",
            json={"comment": "Unauthorized"},
            headers=_headers(tl_b),
        ).status_code
        == 403
    )

    # Team Lead A acknowledges Employee's worklog
    assert (
        client.post(
            f"/api/v1/hr/worklogs/plans/{emp_plan_id}/acknowledge",
            json={"comment": "Great work!"},
            headers=_headers(tl_a),
        ).status_code
        == 200
    )

    # 3. Team Lead A submits their own worklog to their Project Manager
    r_tl_plan = client.post(
        "/api/v1/hr/worklogs/plan",
        json={
            "plan_date": prev_day,
            "submit": True,
            "rows": [
                {
                    "id": "tl-slot-1",
                    "start_time": "08:30",
                    "end_time": "12:30",
                    "task_name": "Review Millwork Submittals",
                    "deliverable": "QC Signoff",
                    "priority": "high",
                    "is_break": False,
                }
            ],
        },
        headers=_headers(tl_a),
    )
    assert r_tl_plan.status_code == 201
    tl_plan_id = r_tl_plan.json()["id"]

    # 4. Project Manager sees Team Lead A's worklog (and previous dates) & acknowledges it
    r_pm = client.get(f"/api/v1/hr/worklogs/team-submissions?plan_date={prev_day}", headers=_headers(pm))
    assert r_pm.status_code == 200
    assert any(p["id"] == tl_plan_id for p in r_pm.json()["plans"])
    assert prev_day in r_pm.json()["recent_team_dates"]

    assert (
        client.post(
            f"/api/v1/hr/worklogs/plans/{tl_plan_id}/acknowledge",
            json={"comment": "Reviewed TL plan."},
            headers=_headers(pm),
        ).status_code
        == 200
    )

    # 5. Employee sends 10-sec pulse with 1 unfinished task -> carries forward to next_day
    r_pulse = client.post(
        "/api/v1/hr/worklogs/pulse",
        json={
            "plan_date": prev_day,
            "energy": "steady",
            "items": [
                {"row_id": "emp-slot-1", "done": True},
                {"row_id": "emp-slot-2", "done": False, "reason": "Waiting on client / RFI"},
            ],
        },
        headers=_headers(emp),
    )
    assert r_pulse.status_code == 200
    r_next = client.get(f"/api/v1/hr/worklogs/plan?plan_date={next_day}", headers=_headers(emp))
    assert any(c["task_name"] == "Hardware Schedule" for c in r_next.json()["carry_forward"])
