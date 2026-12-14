"""
Phase 12 Verification Tests: Unified Calendar (Leave + Project Deadlines + Work Order Deadlines + Holidays).
Verifies:
  - GET /api/v1/calendar/events?month={m}&year={y} returns unified array [{ id, title, start, end, type, color, link }]
  - Only Approved leave requests are returned (Pending/Rejected excluded) with Blue color
  - Project deadlines return Red color and Workspace link
  - Work Order deadlines return Orange color and Work Order detail link
  - POST /api/v1/calendar/holidays is Admin/HR only (Engineer -> 403) and persists holidays into events feed
"""

import uuid
from datetime import date

from fastapi.testclient import TestClient

from app.core.database import SessionLocal
from app.core.security import create_access_token, get_password_hash
from app.main import app
from app.models.hr_social import LeaveRequest, PublicHoliday
from app.models.operations import WorkOrder
from app.models.project import Customer, Project
from app.models.user import User, UserRole

client = TestClient(app)


def _mk_user(db, *, role: UserRole, org_id: str, name: str):
    uid = str(uuid.uuid4())
    u = User(
        id=uid,
        name=name,
        email=f"p12_{uid[:8]}@quade.test",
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


def test_phase12_unified_calendar_events_and_holidays():
    db = SessionLocal()
    org_id = f"org-p12-{uuid.uuid4().hex[:8]}"
    proj_id = None
    cust_id = None
    wo_id = None
    try:
        hr_u, hdr_hr = _mk_user(db, role=UserRole.HR, org_id=org_id, name="Hannah HR")
        eng_u, hdr_eng = _mk_user(db, role=UserRole.ENGINEER, org_id=org_id, name="Evan Eng")

        # Approved leave overlapping May 2026
        lv_ok = LeaveRequest(
            id=str(uuid.uuid4()),
            user_id=eng_u.id,
            leave_type="Annual",
            start_date=date(2026, 5, 10),
            end_date=date(2026, 5, 12),
            reason="Family trip",
            status="approved",
        )
        # Pending leave should NOT appear
        lv_pending = LeaveRequest(
            id=str(uuid.uuid4()),
            user_id=eng_u.id,
            leave_type="Sick",
            start_date=date(2026, 5, 15),
            end_date=date(2026, 5, 15),
            reason="Pending",
            status="pending",
        )
        db.add_all([lv_ok, lv_pending])

        cust = Customer(
            id=str(uuid.uuid4()),
            name="Cal Client",
            customer_code=f"CC-{uuid.uuid4().hex[:5]}",
            email="cc@test.io",
        )
        db.add(cust)
        db.flush()
        cust_id = cust.id

        proj = Project(
            id=str(uuid.uuid4()),
            organization_id=org_id,
            customer_id=cust.id,
            project_number=f"QC-P12-{uuid.uuid4().hex[:5]}",
            name="Atrium Millwork",
            due_date=date(2026, 5, 20),
        )
        db.add(proj)
        db.flush()
        proj_id = proj.id

        wo = WorkOrder(
            id=str(uuid.uuid4()),
            project_id=proj.id,
            organization_id=org_id,
            wo_number=f"WO-P12-{uuid.uuid4().hex[:4]}",
            scope="Lobby Reception Desk",
            due_date=date(2026, 5, 18),
            assigned_engineer_id=eng_u.id,
        )
        db.add(wo)
        db.commit()
        wo_id = wo.id

        # 1. Engineer cannot create a public holiday (403)
        r_forbid = client.post(
            "/api/v1/calendar/holidays",
            json={"name": "Unauthorized Day", "date": "2026-05-01"},
            headers=hdr_eng,
        )
        assert r_forbid.status_code == 403

        # 2. HR creates a public holiday (201)
        r_hol = client.post(
            "/api/v1/calendar/holidays",
            json={"name": "May Day", "date": "2026-05-01", "description": "Company holiday"},
            headers=hdr_hr,
        )
        assert r_hol.status_code == 201
        hol_id = r_hol.json()["holiday_id"]

        # 3. GET /api/v1/calendar/events?month=5&year=2026 returns all 4 types properly color-coded
        r_ev = client.get("/api/v1/calendar/events?month=5&year=2026", headers=hdr_eng)
        assert r_ev.status_code == 200
        events = r_ev.json()
        assert isinstance(events, list)

        by_id = {e["id"]: e for e in events}
        assert f"leave:{lv_ok.id}" in by_id
        assert f"leave:{lv_pending.id}" not in by_id
        assert by_id[f"leave:{lv_ok.id}"]["type"] == "leave"
        assert by_id[f"leave:{lv_ok.id}"]["color"] == "#3b82f6"
        assert by_id[f"leave:{lv_ok.id}"]["link"] == "/dashboard/hr/leave"

        assert f"project:{proj.id}" in by_id
        assert by_id[f"project:{proj.id}"]["type"] == "project"
        assert by_id[f"project:{proj.id}"]["color"] == "#ef4444"
        assert by_id[f"project:{proj.id}"]["link"] == f"/projects/{proj.id}/workspace"

        assert f"work_order:{wo.id}" in by_id
        assert by_id[f"work_order:{wo.id}"]["type"] == "work_order"
        assert by_id[f"work_order:{wo.id}"]["color"] == "#f97316"
        assert by_id[f"work_order:{wo.id}"]["link"] == f"/projects/{proj.id}/work-orders/{wo.id}"

        assert f"holiday:{hol_id}" in by_id
        assert by_id[f"holiday:{hol_id}"]["type"] == "holiday"
        assert by_id[f"holiday:{hol_id}"]["color"] == "#10b981"
        assert by_id[f"holiday:{hol_id}"]["link"] is None
    finally:
        db.rollback()
        db.query(PublicHoliday).filter(PublicHoliday.organization_id == org_id).delete()
        db.query(LeaveRequest).filter(LeaveRequest.user_id.in_([hr_u.id, eng_u.id])).delete()
        if wo_id:
            db.query(WorkOrder).filter(WorkOrder.id == wo_id).delete()
        if proj_id:
            db.query(Project).filter(Project.id == proj_id).delete()
        if cust_id:
            db.query(Customer).filter(Customer.id == cust_id).delete()
        db.query(User).filter(User.organization_id == org_id).delete()
        db.commit()
        db.close()
