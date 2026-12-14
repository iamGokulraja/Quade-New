"""
Phase 7 Verification Tests: Reporting Hierarchy (Admin & HR Only — FastAPI + SQLAlchemy).
Verifies:
  - RBAC: Admin & HR allowed, Engineer blocked (HTTP 403)
  - GET /api/v1/hierarchy returns PM -> TL -> Employee tree with active projects
  - PATCH /api/v1/hierarchy/move updates manager_id safely without deleting project_members or work_orders
  - Circular dependency detection rejects self-reporting and A -> B -> A cycles with HTTP 400
"""

import uuid

from fastapi.testclient import TestClient

from app.core.database import SessionLocal
from app.core.security import create_access_token, get_password_hash
from app.main import app
from app.models.hr_social import OrgTeam
from app.models.operations import WorkOrder
from app.models.project import Customer, Project, ProjectMember, ProjectRole
from app.models.user import User, UserRole

client = TestClient(app)


def _mk_user(db, *, role: UserRole, org_id: str, name: str):
    uid = str(uuid.uuid4())
    u = User(
        id=uid,
        name=name,
        email=f"p7_{uid[:8]}@quade.test",
        phone=f"+1333{uid[:7]}",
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


def test_phase7_reporting_hierarchy_and_circular_guard():
    db = SessionLocal()
    org_id = f"org-p7-{uuid.uuid4().hex[:8]}"
    created_project_id = None
    created_customer_id = None
    try:
        hr_u, hdr_hr = _mk_user(db, role=UserRole.HR, org_id=org_id, name="Hannah HR")
        pm_u, _ = _mk_user(db, role=UserRole.PROJECT_MANAGER, org_id=org_id, name="Paul PM")
        tl_u, _ = _mk_user(db, role=UserRole.TEAM_LEAD, org_id=org_id, name="Tina TL")
        eng_u, hdr_eng = _mk_user(db, role=UserRole.ENGINEER, org_id=org_id, name="Evan Eng")

        cust = Customer(
            id=str(uuid.uuid4()),
            name="Hierarchy Client",
            customer_code=f"HC-{uuid.uuid4().hex[:5]}",
            email="hc@test.io",
        )
        db.add(cust)
        db.flush()
        created_customer_id = cust.id

        proj = Project(
            id=str(uuid.uuid4()),
            organization_id=org_id,
            customer_id=cust.id,
            manager_id=pm_u.id,
            project_number=f"QC-P7-{uuid.uuid4().hex[:5]}",
            name="Tower Millwork",
        )
        db.add(proj)
        db.flush()
        created_project_id = proj.id

        db.add(ProjectMember(project_id=proj.id, user_id=eng_u.id, project_role=ProjectRole.ENGINEER, is_active=True))
        wo = WorkOrder(
            id=str(uuid.uuid4()),
            project_id=proj.id,
            organization_id=org_id,
            wo_number=f"WO-P7-{uuid.uuid4().hex[:4]}",
            scope="Lobby Paneling",
            assigned_engineer_id=eng_u.id,
        )
        db.add(wo)
        db.commit()

        # 1. RBAC: Engineer cannot access hierarchy or move users
        assert client.get("/api/v1/hierarchy", headers=hdr_eng).status_code == 403
        assert (
            client.patch(
                "/api/v1/hierarchy/move",
                json={"user_id": eng_u.id, "new_manager_id": tl_u.id},
                headers=hdr_eng,
            ).status_code
            == 403
        )

        # 2. Move TL under PM, and Employee under TL
        r_m1 = client.patch(
            "/api/v1/hierarchy/move",
            json={"user_id": tl_u.id, "new_manager_id": pm_u.id},
            headers=hdr_hr,
        )
        assert r_m1.status_code == 200
        assert r_m1.json()["new_manager_id"] == pm_u.id

        r_m2 = client.patch(
            "/api/v1/hierarchy/move",
            json={"user_id": eng_u.id, "new_manager_id": tl_u.id},
            headers=hdr_hr,
        )
        assert r_m2.status_code == 200
        assert r_m2.json()["new_manager_id"] == tl_u.id

        # 3. Circular dependency guards (self-report & ancestor cycle PM -> Eng)
        assert (
            client.patch(
                "/api/v1/hierarchy/move",
                json={"user_id": pm_u.id, "new_manager_id": pm_u.id},
                headers=hdr_hr,
            ).status_code
            == 400
        )
        assert (
            client.patch(
                "/api/v1/hierarchy/move",
                json={"user_id": pm_u.id, "new_manager_id": eng_u.id},
                headers=hdr_hr,
            ).status_code
            == 400
        )

        # 3b. Role hierarchy guard: higher-role cannot report to lower-role (PM -> TL, TL -> Eng)
        assert (
            client.patch(
                "/api/v1/hierarchy/move",
                json={"user_id": pm_u.id, "new_manager_id": tl_u.id},
                headers=hdr_hr,
            ).status_code
            == 400
        )
        assert (
            client.patch(
                "/api/v1/hierarchy/move",
                json={"user_id": tl_u.id, "new_manager_id": eng_u.id},
                headers=hdr_hr,
            ).status_code
            == 400
        )

        # 4. GET /api/v1/hierarchy returns PM -> TL -> Eng with PM & Eng active projects intact
        r_tree = client.get("/api/v1/hierarchy", headers=hdr_hr)
        assert r_tree.status_code == 200
        tree_data = r_tree.json()
        pm_node = next(n for n in tree_data["tree"] if n["id"] == pm_u.id)
        assert any(p["id"] == proj.id for p in pm_node["active_projects"])
        tl_node = next(t for t in pm_node["team_leads"] if t["id"] == tl_u.id)
        assert tl_node["manager_name"] == pm_u.name
        eng_node = next(e for e in tl_node["employees"] if e["id"] == eng_u.id)
        assert eng_node["manager_name"] == tl_u.name
        assert any(p["id"] == proj.id for p in eng_node["active_projects"])

        # 5. Create a Team under TL, move employee into Team, and verify Teams tree & project preservation
        r_team = client.post(
            "/api/v1/hierarchy/teams",
            json={"name": "Engineering Team", "team_lead_id": tl_u.id},
            headers=hdr_hr,
        )
        assert r_team.status_code == 201
        team_id = r_team.json()["id"]

        r_emp_team = client.patch(
            "/api/v1/hierarchy/move",
            json={"user_id": eng_u.id, "team_id": team_id},
            headers=hdr_hr,
        )
        assert r_emp_team.status_code == 200
        assert r_emp_team.json()["team_id"] == team_id

        r_tree2 = client.get("/api/v1/hierarchy", headers=hdr_hr)
        assert r_tree2.status_code == 200
        assert r_tree2.json()["stats"]["teams"] >= 1

        # 6. Verify existing project membership & work order were NOT deleted
        assert db.query(ProjectMember).filter(ProjectMember.user_id == eng_u.id).count() == 1
        assert db.query(WorkOrder).filter(WorkOrder.id == wo.id).count() == 1
    finally:
        db.rollback()
        db.query(OrgTeam).filter(OrgTeam.organization_id == org_id).delete()
        for uid in (hr_u.id, pm_u.id, tl_u.id, eng_u.id):
            db.query(ProjectMember).filter(ProjectMember.user_id == uid).delete()
        if created_project_id:
            db.query(WorkOrder).filter(WorkOrder.project_id == created_project_id).delete()
            db.query(Project).filter(Project.id == created_project_id).delete()
        if created_customer_id:
            db.query(Customer).filter(Customer.id == created_customer_id).delete()
        db.query(User).filter(User.organization_id == org_id).delete()
        db.commit()
        db.close()
