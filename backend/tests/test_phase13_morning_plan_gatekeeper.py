"""
Phase 13 Verification Tests: "Start My Day" Morning Plan Gatekeeper for Engineers.
Verifies:
  - GET /api/v1/work-orders/{id} and GET /api/v1/work-orders/{id}/details return `can_start_work: false` before Morning Plan
  - POST /api/v1/work-orders/{id}/timer/start returns 400 with "You must submit your Morning Plan before starting work."
  - POST /api/v1/engineer/timer/start returns 400 before Morning Plan
  - After submitting Morning Plan via POST /api/v1/hr/worklogs/submit, `can_start_work` flips to True and timers start cleanly
"""

import uuid

from fastapi.testclient import TestClient

from app.core.database import SessionLocal
from app.core.security import create_access_token, get_password_hash
from app.main import app
from app.models.hr_social import DailyWorklog
from app.models.operations import TimeLog, WorkOrder, WorkOrderBreakdown
from app.models.project import Customer, Project
from app.models.user import User, UserRole

client = TestClient(app)


def test_phase13_morning_plan_gatekeeper():
    db = SessionLocal()
    org_id = f"org-p13-{uuid.uuid4().hex[:8]}"
    uid = str(uuid.uuid4())
    proj_id = None
    cust_id = None
    wo_id = None
    try:
        eng = User(
            id=uid,
            name="Eli Engineer",
            email=f"p13_{uid[:8]}@quade.test",
            phone=f"+1555{uid[:7]}",
            password_hash=get_password_hash("TestPass123!"),
            role=UserRole.ENGINEER,
            organization_id=org_id,
            is_verified=True,
            is_active=True,
        )
        db.add(eng)
        db.flush()

        cust = Customer(
            id=str(uuid.uuid4()),
            name="Gatekeeper Client",
            customer_code=f"GK-{uuid.uuid4().hex[:5]}",
            email="gk@test.io",
        )
        db.add(cust)
        db.flush()
        cust_id = cust.id

        proj = Project(
            id=str(uuid.uuid4()),
            organization_id=org_id,
            customer_id=cust.id,
            project_number=f"QC-P13-{uuid.uuid4().hex[:5]}",
            name="Gatekeeper Millwork",
        )
        db.add(proj)
        db.flush()
        proj_id = proj.id

        wo = WorkOrder(
            id=str(uuid.uuid4()),
            project_id=proj.id,
            organization_id=org_id,
            wo_number=f"WO-P13-{uuid.uuid4().hex[:4]}",
            scope="Reception Desk Millwork",
            assigned_engineer_id=eng.id,
            engineer_id=eng.id,
        )
        db.add(wo)
        db.commit()
        wo_id = wo.id

        tok = create_access_token(data={"sub": eng.id, "role": eng.role.value, "org_id": org_id})
        hdr = {"Authorization": f"Bearer {tok}"}

        # 1. Before Morning Plan: can_start_work is False
        r_wo = client.get(f"/api/v1/work-orders/{wo.id}", headers=hdr)
        assert r_wo.status_code == 200
        assert r_wo.json()["can_start_work"] is False

        r_det = client.get(f"/api/v1/work-orders/{wo.id}/details", headers=hdr)
        assert r_det.status_code == 200
        assert r_det.json()["can_start_work"] is False

        # 2. Starting timer is blocked with HTTP 400 and exact message
        r_start = client.post(f"/api/v1/work-orders/{wo.id}/timer/start", headers=hdr)
        assert r_start.status_code == 400
        assert r_start.json()["detail"] == "You must submit your Morning Plan before starting work."

        r_eng_start = client.post(
            "/api/v1/engineer/timer/start",
            json={"work_order_id": wo.id},
            headers=hdr,
        )
        assert r_eng_start.status_code == 400
        assert r_eng_start.json()["detail"] == "You must submit your Morning Plan before starting work."

        # 3. Submit Morning Plan via Daily Worklog endpoint
        r_wl = client.post(
            "/api/v1/hr/worklogs/submit",
            json={"morning_plan": "Finish 3D reception desk model and submit shop drawings."},
            headers=hdr,
        )
        assert r_wl.status_code == 201

        # 4. Now can_start_work is True and timer starts cleanly
        r_wo2 = client.get(f"/api/v1/work-orders/{wo.id}", headers=hdr)
        assert r_wo2.status_code == 200
        assert r_wo2.json()["can_start_work"] is True

        r_start2 = client.post(f"/api/v1/work-orders/{wo.id}/timer/start", headers=hdr)
        assert r_start2.status_code == 200
        assert r_start2.json()["is_running"] is True
    finally:
        db.rollback()
        if wo_id:
            db.query(TimeLog).filter(TimeLog.work_order_id == wo_id).delete()
            db.query(WorkOrderBreakdown).filter(WorkOrderBreakdown.work_order_id == wo_id).delete()
            db.query(WorkOrder).filter(WorkOrder.id == wo_id).delete()
        db.query(DailyWorklog).filter(DailyWorklog.user_id == uid).delete()
        if proj_id:
            db.query(Project).filter(Project.id == proj_id).delete()
        if cust_id:
            db.query(Customer).filter(Customer.id == cust_id).delete()
        db.query(User).filter(User.id == uid).delete()
        db.commit()
        db.close()
