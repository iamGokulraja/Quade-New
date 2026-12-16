"""Phase 20: QUADE AI Assist — Search Links & Tanglish Support Tests."""

import uuid

from app.models.operations import ProjectDocument, WorkOrder
from app.models.project import Customer, Project, ProjectStatus
from app.models.user import UserRole
from app.services.ai_gateway_service import detect_search_intent, detect_tanglish


def test_detect_search_intent_english_and_tanglish():
    r1 = detect_search_intent("search Project IT Park")
    assert r1 is not None
    assert r1["triggered"] is True
    assert r1["query"] == "IT Park"
    assert r1["entity_hint"] == "project"

    r2 = detect_search_intent("find Work Order A-101")
    assert r2 is not None
    assert r2["query"] == "A-101"
    assert r2["entity_hint"] == "work_order"

    r3 = detect_search_intent("where is Employee Diviya?")
    assert r3 is not None
    assert r3["query"] == "Diviya"
    assert r3["entity_hint"] == "user"

    r4 = detect_search_intent("IT Park project enga iruku")
    assert r4 is not None
    assert r4["query"] == "IT Park"

    r5 = detect_search_intent("Hello how are you doing today")
    assert r5 is None


def test_detect_tanglish():
    assert detect_tanglish("epdi iruka") is True
    assert detect_tanglish("work order status enna") is True
    assert detect_tanglish("IT Park project link kudu") is True
    assert detect_tanglish("What is the Blum soft-close hinge clearance?") is False


def test_ai_chat_and_assistant_search_links_and_tanglish(client, db_session, make_user_headers):
    admin_id, admin_hdr = make_user_headers("p20-admin@quade.io", UserRole.ADMIN, name="Diviya Admin")
    tag = uuid.uuid4().hex[:6].upper()

    cust = Customer(name="IT Park Client", customer_code=f"CUS-P20-{tag}")
    db_session.add(cust)
    db_session.flush()
    proj = Project(
        project_number=f"QC-P20-{tag}",
        customer_id=cust.id,
        name=f"IT Park {tag}",
        status=ProjectStatus.ENGINEERING,
        review_status="approved",
        workflow_state="in_progress",
        created_by=admin_id,
    )
    db_session.add(proj)
    db_session.flush()
    wo = WorkOrder(
        project_id=proj.id,
        wo_number=f"WO-101-{tag}",
        code=f"WO-101-{tag}",
        title="Reception Desk",
        room_name="Reception Desk",
        scope=f"IT Park {tag} Reception Desk",
        status="In Progress",
        created_by=admin_id,
    )
    db_session.add(wo)
    db_session.add(
        ProjectDocument(
            project_id=proj.id,
            folder_type="project_files",
            sheet_id=f"A101-{tag}",
            file_name=f"ITPark_{tag}_Plan.pdf",
            s3_key=f"engineer_submittals/ITPark_{tag}_Plan.pdf",
            uploaded_by=admin_id,
        )
    )
    db_session.commit()

    # 1. /api/v1/ai/chat with search intent returns clickable search_results
    res_ai = client.post(
        "/api/v1/ai/chat",
        headers=admin_hdr,
        json={"question": f"find Project IT Park {tag}"},
    )
    assert res_ai.status_code == 200, res_ai.text
    body_ai = res_ai.json()
    assert "search_results" in body_ai
    links = [item["link"] for item in body_ai["search_results"]]
    assert f"/projects/{proj.id}/workspace" in links
    assert f"/projects/{proj.id}/work-orders/{wo.id}" in links

    # 2. /api/v1/assistant/chat with Tanglish search returns Tanglish + search_results
    res_assist = client.post(
        "/api/v1/assistant/chat",
        headers=admin_hdr,
        json={"message": f"WO-101-{tag} status enna", "language": "en"},
    )
    assert res_assist.status_code == 200, res_assist.text
    body_assist = res_assist.json()
    assert body_assist["detected_language"] == "tanglish"
    assert any(
        item["type"] == "work_order" and item["link"] == f"/projects/{proj.id}/work-orders/{wo.id}"
        for item in body_assist["search_results"]
    )

    # 3. /api/v1/ai/chat with Tanglish greeting detects Tanglish
    res_tan = client.post(
        "/api/v1/ai/chat",
        headers=admin_hdr,
        json={"question": "epdi iruka"},
    )
    assert res_tan.status_code == 200, res_tan.text
    body_tan = res_tan.json()
    assert body_tan["detected_language"] == "tanglish"
    assert body_tan["answer"].strip()
