"""
Phase 3 Verification Tests: Daily Worklogs & 5-Component KPI Engine.
Verifies:
  - POST /api/v1/hr/worklogs/submit upsert & GET /api/v1/hr/worklogs/team-logs RBAC
  - 5-component KPI math (Attendance 15%, On-Time 10%, Task Delivery 30%, QC Quality 25%, Ownership 20%)
  - GET /api/v1/hr/kpi/my-score, GET /api/v1/hr/kpi/team-scores, POST /api/v1/hr/kpi/lock immutability
"""

import uuid
from datetime import date, datetime, timedelta, timezone

from fastapi.testclient import TestClient

from app.api.v1.endpoints.hr_kpi import _expected_working_days
from app.core.database import SessionLocal
from app.core.security import create_access_token, get_password_hash
from app.main import app
from app.models.hr_social import AttendanceLog, DailyWorklog, KpiScore
from app.models.operations import InternalQCResult, TimeLog, WorkOrder
from app.models.project import Customer, Project
from app.models.user import User, UserRole

client = TestClient(app)
IST = timezone(timedelta(hours=5, minutes=30))


def _mk_user(db, *, role: UserRole, org_id: str, name: str):
    uid = str(uuid.uuid4())
    u = User(
        id=uid,
        name=name,
        email=f"p3_{uid[:8]}@quade.test",
        phone=f"+1999{uid[:7]}",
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


def test_phase3_worklogs_and_5_component_kpi_engine():
    db = SessionLocal()
    org_id = f"org-p3-{uuid.uuid4().hex[:8]}"
    created_project_id = None
    created_customer_id = None
    try:
        hr_user, hdr_hr = _mk_user(db, role=UserRole.HR, org_id=org_id, name="Kavya HR")
        pm_user, hdr_pm = _mk_user(db, role=UserRole.PROJECT_MANAGER, org_id=org_id, name="Vikram PM")
        eng_user, hdr_eng = _mk_user(db, role=UserRole.ENGINEER, org_id=org_id, name="Rohan Eng")

        cust = Customer(
            id=str(uuid.uuid4()),
            name="Test Millwork Client",
            customer_code=f"CUST-{uuid.uuid4().hex[:6]}",
            email="c@test.io",
        )
        db.add(cust)
        db.flush()
        created_customer_id = cust.id

        proj = Project(
            id=str(uuid.uuid4()),
            organization_id=org_id,
            customer_id=cust.id,
            project_number=f"QC-P3-{uuid.uuid4().hex[:5]}",
            name="KPI Test Tower",
        )
        db.add(proj)
        db.flush()
        created_project_id = proj.id

        today = datetime.now(IST).date()
        m, y = today.month, today.year
        expected_days = _expected_working_days(m, y)

        # Seed 2 Attendance logs: 1 Present (08:10 IST), 1 Late (09:05 IST)
        d1 = date(y, m, 1)
        d2 = date(y, m, 2)
        db.add(
            AttendanceLog(
                user_id=eng_user.id,
                date=d1,
                check_in_time=datetime(y, m, 1, 8, 10, tzinfo=IST).astimezone(timezone.utc),
                status="Present",
                total_hours=8.5,
            )
        )
        db.add(
            AttendanceLog(
                user_id=eng_user.id,
                date=d2,
                check_in_time=datetime(y, m, 2, 9, 5, tzinfo=IST).astimezone(timezone.utc),
                status="Late",
                total_hours=7.5,
            )
        )

        # Seed 2 WorkOrders: 1 Completed on time + QC Approved, 1 Pending + QC Rejected
        wo1 = WorkOrder(
            id=str(uuid.uuid4()),
            project_id=proj.id,
            organization_id=org_id,
            wo_number=f"WO-P3A-{uuid.uuid4().hex[:4]}",
            scope="Lobby Desk",
            assigned_engineer_id=eng_user.id,
            eng_status="Completed",
            qc_status="Approved",
            due_date=date(y, m, 28),
        )
        wo2 = WorkOrder(
            id=str(uuid.uuid4()),
            project_id=proj.id,
            organization_id=org_id,
            wo_number=f"WO-P3B-{uuid.uuid4().hex[:4]}",
            scope="Reception Wall",
            assigned_engineer_id=eng_user.id,
            eng_status="In Progress",
            qc_status="Pending",
            due_date=date(y, m, 28),
        )
        db.add_all([wo1, wo2])
        db.flush()

        # Seed InternalQCResults: 3 Pass, 1 Fail
        for idx, st in enumerate(["Pass", "Pass", "Pass", "Fail"], start=1):
            db.add(
                InternalQCResult(
                    work_order_id=wo1.id,
                    item_key=f"chk_{idx}",
                    item_label=f"Check {idx}",
                    status=st,
                )
            )

        # Seed TimeLog: 480 mins (8.0h)
        db.add(
            TimeLog(
                project_id=proj.id,
                work_order_id=wo1.id,
                user_id=eng_user.id,
                organization_id=org_id,
                duration_minutes=480.0,
                hours=8.0,
                is_running=False,
            )
        )
        db.commit()

        # 1. Submit Daily Worklog (Morning Plan + EOD Pulse) & verify Team Logs RBAC
        r_wl = client.post(
            "/api/v1/hr/worklogs/submit",
            json={"morning_plan": "Draft Lobby Desk elevations", "eod_pulse": "Submitted WO-P3A"},
            headers=hdr_eng,
        )
        assert r_wl.status_code == 201
        assert r_wl.json()["morning_plan"] == "Draft Lobby Desk elevations"

        assert client.get("/api/v1/hr/worklogs/team-logs", headers=hdr_eng).status_code == 403
        r_team_wl = client.get("/api/v1/hr/worklogs/team-logs", headers=hdr_pm)
        assert r_team_wl.status_code == 200
        assert any(i["user_id"] == eng_user.id for i in r_team_wl.json()["items"])

        # 2. Verify 5-Component KPI Calculation for Engineer
        r_kpi = client.get(f"/api/v1/hr/kpi/my-score?month={m}&year={y}", headers=hdr_eng)
        assert r_kpi.status_code == 200
        kpi = r_kpi.json()

        # Expected Attendance: (2 / expected_days) * 15
        exp_att = round((2 / expected_days) * 15.0, 2)
        assert abs(kpi["attendance_score"] - exp_att) <= 0.05
        # Expected On-Time: (1 / 2) * 10 = 5.0
        assert kpi["on_time_score"] == 5.0
        # Expected Task Delivery: (1 / 2) * 30 = 15.0
        assert kpi["task_score"] == 15.0
        # Expected QC Quality: (3 internal pass + 1 wo approved) / (4 internal + 1 wo) * 25 = (4/5)*25 = 20.0
        assert kpi["qc_score"] == 20.0
        assert kpi["is_locked"] is False
        assert len(kpi["breakdown"]) == 5

        # 3. Team Scores RBAC
        assert client.get(f"/api/v1/hr/kpi/team-scores?month={m}&year={y}", headers=hdr_eng).status_code == 403
        r_team_kpi = client.get(f"/api/v1/hr/kpi/team-scores?month={m}&year={y}", headers=hdr_hr)
        assert r_team_kpi.status_code == 200
        assert any(i["user_id"] == eng_user.id for i in r_team_kpi.json()["items"])

        # 4. Lock KPI (403 for Engineer, 201 for HR) & verify immutability
        assert (
            client.post("/api/v1/hr/kpi/lock", json={"month": m, "year": y}, headers=hdr_eng).status_code == 403
        )
        r_lock = client.post(
            "/api/v1/hr/kpi/lock",
            json={"month": m, "year": y, "user_id": eng_user.id},
            headers=hdr_hr,
        )
        assert r_lock.status_code == 201
        assert r_lock.json()["newly_locked"] == 1
        frozen_overall = kpi["overall_score"]

        # Add extra attendance after locking — locked KPI must NOT change!
        db.add(
            AttendanceLog(
                user_id=eng_user.id,
                date=date(y, m, 3),
                check_in_time=datetime(y, m, 3, 8, 0, tzinfo=IST).astimezone(timezone.utc),
                status="Present",
                total_hours=8.0,
            )
        )
        db.commit()

        r_kpi_locked = client.get(f"/api/v1/hr/kpi/my-score?month={m}&year={y}", headers=hdr_eng)
        assert r_kpi_locked.status_code == 200
        assert r_kpi_locked.json()["is_locked"] is True
        assert r_kpi_locked.json()["overall_score"] == frozen_overall
    finally:
        db.rollback()
        for uid in (hr_user.id, pm_user.id, eng_user.id):
            db.query(AttendanceLog).filter(AttendanceLog.user_id == uid).delete()
            db.query(DailyWorklog).filter(DailyWorklog.user_id == uid).delete()
            db.query(KpiScore).filter(KpiScore.user_id == uid).delete()
            db.query(TimeLog).filter(TimeLog.user_id == uid).delete()
        if created_project_id:
            wo_ids = [w.id for w in db.query(WorkOrder).filter(WorkOrder.project_id == created_project_id).all()]
            if wo_ids:
                db.query(InternalQCResult).filter(InternalQCResult.work_order_id.in_(wo_ids)).delete(
                    synchronize_session=False
                )
            db.query(WorkOrder).filter(WorkOrder.project_id == created_project_id).delete()
            db.query(Project).filter(Project.id == created_project_id).delete()
        if created_customer_id:
            db.query(Customer).filter(Customer.id == created_customer_id).delete()
        db.query(User).filter(User.organization_id == org_id).delete()
        db.commit()
        db.close()
