"""
Phase 5 Verification Tests:
  - Global RBAC Search (`GET /api/v1/search?q=...`)
  - Unified Notifications (`GET /api/v1/notifications/unified`) triggered by Leave, Spotlight & Chat
  - Project Board Chat (`group_id = project:{project_id}`)
  - Cross-zone S3 upload blocking in `project_workspace.py`
"""

import uuid
from datetime import date

from fastapi.testclient import TestClient

from app.core.database import Base, SessionLocal, engine
from app.core.security import create_access_token, get_password_hash
from app.main import app
from app.models.hr_social import LeaveRequest, SpotlightPost, TeamMessage
from app.models.notification import Notification
from app.models.operations import ProjectDocument, WorkOrder
from app.models.project import Customer, CustomerUser, Project, ProjectMember, ProjectRole
from app.models.user import User, UserRole

client = TestClient(app)


def _mk_user(db, *, role: UserRole, org_id: str, name: str):
    uid = str(uuid.uuid4())
    u = User(
        id=uid,
        name=name,
        email=f"p5_{uid[:8]}@quade.test",
        phone=f"+1555{uid[:7]}",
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


def test_phase5_global_search_unified_notifications_board_chat_and_s3_guards():
    Base.metadata.create_all(bind=engine)
    db = SessionLocal()
    org_id = f"org-p5-{uuid.uuid4().hex[:8]}"
    created_project_ids = []
    created_customer_ids = []
    try:
        admin_u, hdr_admin = _mk_user(db, role=UserRole.ADMIN, org_id=org_id, name="Zara Admin")
        eng_u, hdr_eng = _mk_user(db, role=UserRole.ENGINEER, org_id=org_id, name="Devon Engineer")
        cli_u, hdr_cli = _mk_user(db, role=UserRole.CLIENT, org_id=org_id, name="Clara Client")

        c1 = Customer(id=str(uuid.uuid4()), name="Client One", customer_code=f"C1-{uuid.uuid4().hex[:5]}", email="c1@test.io")
        c2 = Customer(id=str(uuid.uuid4()), name="Client Two", customer_code=f"C2-{uuid.uuid4().hex[:5]}", email="c2@test.io")
        db.add_all([c1, c2])
        db.flush()
        created_customer_ids.extend([c1.id, c2.id])

        db.add(CustomerUser(id=str(uuid.uuid4()), customer_id=c1.id, user_id=cli_u.id))

        tag = uuid.uuid4().hex[:6]
        p1 = Project(
            id=str(uuid.uuid4()),
            organization_id=org_id,
            customer_id=c1.id,
            project_number=f"QC-P5A-{tag}",
            name=f"Skyline Lobby {tag}",
        )
        p2 = Project(
            id=str(uuid.uuid4()),
            organization_id=org_id,
            customer_id=c2.id,
            project_number=f"QC-P5B-{tag}",
            name=f"Skyline Secret {tag}",
        )
        db.add_all([p1, p2])
        db.flush()
        created_project_ids.extend([p1.id, p2.id])

        db.add(ProjectMember(project_id=p1.id, user_id=eng_u.id, project_role=ProjectRole.ENGINEER, is_active=True))

        wo1 = WorkOrder(
            id=str(uuid.uuid4()),
            project_id=p1.id,
            organization_id=org_id,
            wo_number=f"WO-{tag}",
            code=f"WO-{tag}",
            room_name=f"Skyline Desk {tag}",
            scope="Custom millwork",
            assigned_engineer_id=eng_u.id,
        )
        db.add(wo1)
        db.add(
            ProjectDocument(
                id=str(uuid.uuid4()),
                project_id=p1.id,
                folder_type="input",
                file_name=f"Skyline_Arch_{tag}.pdf",
                s3_key=f"client_inputs/test/Skyline_Arch_{tag}.pdf",
                uploaded_by=cli_u.id,
            )
        )
        db.commit()

        # 1. Global Search RBAC: Admin sees both projects & internal users; Client sees ONLY p1 and 0 users
        r_adm_search = client.get(f"/api/v1/search?q={tag}", headers=hdr_admin)
        assert r_adm_search.status_code == 200
        adm_data = r_adm_search.json()
        assert len(adm_data["projects"]) == 2
        assert len(adm_data["tasks"]) == 1
        assert len(adm_data["files"]) == 1

        r_cli_search = client.get(f"/api/v1/search?q={tag}", headers=hdr_cli)
        assert r_cli_search.status_code == 200
        cli_data = r_cli_search.json()
        assert len(cli_data["projects"]) == 1
        assert cli_data["projects"][0]["id"] == p1.id
        assert cli_data["users"] == []
        assert cli_data["spotlight"] == []

        # 2. Project Board Chat (`group_id = project:{p1.id}`)
        r_bc_post = client.post(
            "/api/v1/chat/messages",
            json={"group_id": f"project:{p1.id}", "message": "Kickoff millwork drafting!"},
            headers=hdr_eng,
        )
        assert r_bc_post.status_code == 201
        r_bc_get = client.get(f"/api/v1/chat/messages/project:{p1.id}", headers=hdr_admin)
        assert r_bc_get.status_code == 200
        assert any("Kickoff millwork drafting!" in m["message"] for m in r_bc_get.json()["items"])

        # 3. Unified Notifications triggered by Leave + Spotlight + Chat DM
        today_s = date.today().isoformat()
        client.post(
            "/api/v1/hr/leave/apply",
            json={"leave_type": "Casual", "start_date": today_s, "end_date": today_s, "reason": "Errand"},
            headers=hdr_eng,
        )
        client.post(
            "/api/v1/social/spotlight",
            json={"category": "Company Events", "content": f"Town hall {tag}"},
            headers=hdr_eng,
        )
        client.post(
            "/api/v1/chat/messages",
            json={"receiver_id": admin_u.id, "message": "Ping admin"},
            headers=hdr_eng,
        )

        r_notif = client.get("/api/v1/notifications/unified", headers=hdr_admin)
        assert r_notif.status_code == 200
        ndata = r_notif.json()
        assert ndata["unread_count"] >= 3
        assert ndata["by_category"]["leave"] >= 1
        assert ndata["by_category"]["spotlight"] >= 1
        assert ndata["by_category"]["chat"] >= 1

        # 4. Cross-zone S3 upload guards in project_workspace.py
        # Client cannot upload to project_files (engineer_submittals/)
        r_cross_cli = client.post(
            f"/api/v1/projects/{p1.id}/files/upload?folder_type=project_files&sheet_id=A-101",
            content=b"%PDF-1.4 dummy",
            headers={**hdr_cli, "X-File-Name": "bad.pdf", "Content-Type": "application/octet-stream"},
        )
        assert r_cross_cli.status_code == 403

        # Engineer cannot upload to input (client_inputs/)
        r_cross_eng = client.post(
            f"/api/v1/projects/{p1.id}/files/upload?folder_type=input",
            content=b"%PDF-1.4 dummy",
            headers={**hdr_eng, "X-File-Name": "bad.pdf", "Content-Type": "application/octet-stream"},
        )
        assert r_cross_eng.status_code == 403
    finally:
        db.rollback()
        for uid in (admin_u.id, eng_u.id, cli_u.id):
            db.query(Notification).filter(Notification.user_id == uid).delete()
            db.query(LeaveRequest).filter(LeaveRequest.user_id == uid).delete()
            db.query(SpotlightPost).filter(SpotlightPost.author_id == uid).delete()
            db.query(TeamMessage).filter(
                (TeamMessage.sender_id == uid) | (TeamMessage.receiver_id == uid)
            ).delete(synchronize_session=False)
            db.query(CustomerUser).filter(CustomerUser.user_id == uid).delete()
            db.query(ProjectMember).filter(ProjectMember.user_id == uid).delete()
        for pid in created_project_ids:
            db.query(ProjectDocument).filter(ProjectDocument.project_id == pid).delete()
            db.query(WorkOrder).filter(WorkOrder.project_id == pid).delete()
            db.query(Project).filter(Project.id == pid).delete()
        for cid in created_customer_ids:
            db.query(Customer).filter(Customer.id == cid).delete()
        db.query(User).filter(User.organization_id == org_id).delete()
        db.commit()
        db.close()
