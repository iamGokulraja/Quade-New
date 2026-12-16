"""Phase 19: Project Management Performance Optimization Verification Tests."""

import io
import os
import uuid
from datetime import datetime, timedelta, timezone

from reportlab.pdfgen import canvas
import sqlalchemy as sa

from app.api.v1.endpoints.hr_kpi import _KPI_DIRTY_USER_IDS, _kpi_cache_key
from app.core.redis_client import redis_client
from app.models.employee import AIDrawingInspection
from app.models.hr_social import TeamMessage
from app.models.operations import (
    ProjectAnalyticsCache,
    TimeLog,
    WorkOrder,
    WorkOrderBreakdown,
    WorkOrderDocument,
)
from app.models.project import Customer, Project, ProjectStatus
from app.models.user import UserRole


def _build_pdf_bytes() -> bytes:
    buf = io.BytesIO()
    c = canvas.Canvas(buf, pagesize=(1224, 792))
    c.drawString(60, 740, "PROJECT: PHASE19 PERF TOWER")
    c.drawString(60, 720, "ROOM: LOBBY 101")
    c.drawString(60, 700, "JOB #: 2026-999  MOD #: MOD-01  SHEET: A-101  REV: 01")
    c.drawString(60, 680, "ISSUE DATE: 12/16/2026  SUBMITTAL: SHOP DRAWINGS")
    c.showPage()
    c.save()
    return buf.getvalue()


def test_phase19_work_orders_summary_and_pagination(client, db_session, make_user_headers):
    admin_id, admin_hdr = make_user_headers("p19-admin@quade.io", UserRole.ADMIN, name="P19 Admin")
    eng_id, _ = make_user_headers("p19-eng@quade.io", UserRole.ENGINEER, name="P19 Eng")

    tag = uuid.uuid4().hex[:6].upper()
    cust = Customer(name="P19 Client", customer_code=f"CUS-P19-{tag}")
    db_session.add(cust)
    db_session.flush()
    proj = Project(
        project_number=f"QC-P19-{tag}",
        customer_id=cust.id,
        name="Phase 19 Perf Tower",
        status=ProjectStatus.ENGINEERING,
        review_status="approved",
        workflow_state="in_progress",
        created_by=admin_id,
    )
    db_session.add(proj)
    db_session.flush()

    for i in range(5):
        wo = WorkOrder(
            project_id=proj.id,
            wo_number=f"WO-P19-{tag}-{i:02d}",
            code=f"WO-P19-{tag}-{i:02d}",
            title=f"Millwork Package {i}",
            scope=f"Scope {i}",
            room_name=f"Room {i}",
            status="In Progress" if i % 2 == 0 else "Completed",
            eng_status="In Progress" if i % 2 == 0 else "Completed",
            estimated_hours=10.0,
            actual_hours=4.0,
            assigned_engineer_id=eng_id,
            created_by=admin_id,
        )
        db_session.add(wo)
        db_session.flush()
        db_session.add(
            WorkOrderBreakdown(
                work_order_id=wo.id,
                category="engineering",
                task_name="3D Creation",
                assigned_engineer_id=eng_id,
                estimated_hours=5.0,
                status="Completed" if i % 2 == 1 else "In Progress",
                sequence_order=1,
            )
        )
    db_session.commit()

    # Summary mode + pagination
    res = client.get(
        f"/api/v1/projects/{proj.id}/work-orders?summary=true&limit=2&skip=1",
        headers=admin_hdr,
    )
    assert res.status_code == 200, res.text
    items = res.json()
    assert len(items) == 2
    assert "breakdowns" not in items[0]
    assert items[0]["code"] == f"WO-P19-{tag}-01"
    assert items[1]["code"] == f"WO-P19-{tag}-02"

    # Full mode with selectinload
    full_res = client.get(
        f"/api/v1/projects/{proj.id}/work-orders?limit=2&skip=0",
        headers=admin_hdr,
    )
    assert full_res.status_code == 200, full_res.text
    full_items = full_res.json()
    assert len(full_items) == 2
    assert len(full_items[0]["breakdowns"]) == 1


def test_phase19_project_analytics_cache_and_refresh(client, db_session, make_user_headers):
    admin_id, admin_hdr = make_user_headers("p19-ana-admin@quade.io", UserRole.ADMIN, name="P19 Ana Admin")
    eng_id, eng_hdr = make_user_headers("p19-ana-eng@quade.io", UserRole.ENGINEER, name="P19 Ana Eng")

    tag = uuid.uuid4().hex[:6].upper()
    cust = Customer(name="P19 Ana Client", customer_code=f"CUS-P19A-{tag}")
    db_session.add(cust)
    db_session.flush()
    proj = Project(
        project_number=f"QC-P19A-{tag}",
        customer_id=cust.id,
        name="Analytics Cache Tower",
        status=ProjectStatus.ENGINEERING,
        review_status="approved",
        workflow_state="in_progress",
        created_by=admin_id,
    )
    db_session.add(proj)
    db_session.flush()
    wo = WorkOrder(
        project_id=proj.id,
        wo_number=f"WO-P19A-{tag}",
        code=f"WO-P19A-{tag}",
        scope="Lobby Desk",
        status="Completed",
        qc_status="Approved",
        estimated_hours=12.0,
        actual_hours=10.0,
        assigned_engineer_id=eng_id,
        created_by=admin_id,
    )
    db_session.add(wo)
    db_session.commit()

    # 1. First GET populates project_analytics_cache
    r1 = client.get(f"/api/v1/projects/{proj.id}/analytics", headers=admin_hdr)
    assert r1.status_code == 200, r1.text
    body1 = r1.json()
    assert body1["total_work_orders"] == 1
    assert body1["status_breakdown"]["Completed"] == 1
    assert body1["estimated_vs_actual"]["avg_eng_estimated_hours"] == 12.0

    cache_row = db_session.get(ProjectAnalyticsCache, proj.id)
    assert cache_row is not None

    # 2. Engineer cannot force-refresh (403)
    r_forbid = client.post(f"/api/v1/projects/{proj.id}/analytics/refresh", headers=eng_hdr)
    assert r_forbid.status_code == 403

    # 3. Admin can force-refresh (200)
    r_ref = client.post(f"/api/v1/projects/{proj.id}/analytics/refresh", headers=admin_hdr)
    assert r_ref.status_code == 200, r_ref.text
    assert r_ref.json()["refreshed"] is True


def test_phase19_background_precheck_and_db_cache(client, db_session, make_user_headers):
    admin_id, _ = make_user_headers("p19-pre-admin@quade.io", UserRole.ADMIN, name="P19 Pre Admin")
    qc_id, qc_hdr = make_user_headers("p19-pre-qc@quade.io", UserRole.QC_REVIEWER, name="P19 Pre QC")

    tag = uuid.uuid4().hex[:6].upper()
    cust = Customer(name="P19 Pre Client", customer_code=f"CUS-P19P-{tag}")
    db_session.add(cust)
    db_session.flush()
    proj = Project(
        project_number=f"QC-P19P-{tag}",
        customer_id=cust.id,
        name="Precheck Async Tower",
        status=ProjectStatus.ENGINEERING,
        review_status="approved",
        workflow_state="qc_review",
        created_by=admin_id,
    )
    db_session.add(proj)
    db_session.flush()
    wo = WorkOrder(
        project_id=proj.id,
        wo_number=f"WO-P19P-{tag}",
        code=f"WO-P19P-{tag}",
        scope="Reception",
        sheet_id="A-101",
        status="Ready for QC",
        qc_id=qc_id,
        created_by=admin_id,
    )
    db_session.add(wo)
    db_session.flush()

    doc_id = str(uuid.uuid4())
    fname = f"A-101_{tag}.pdf"
    backend_root = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
    drawings_dir = os.path.join(backend_root, "cloud_storage", "drawings")
    os.makedirs(drawings_dir, exist_ok=True)
    pdf_path = os.path.join(drawings_dir, f"{doc_id}_{fname}")
    with open(pdf_path, "wb") as fh:
        fh.write(_build_pdf_bytes())

    db_session.add(
        WorkOrderDocument(
            id=doc_id,
            work_order_id=wo.id,
            file_name=fname,
            s3_key=f"drawings/{doc_id}_{fname}",
            file_size=1024,
            mime_type="application/pdf",
            uploaded_by=admin_id,
        )
    )
    db_session.commit()

    # 1. Enqueue background precheck -> immediately returns processing + job_id
    r1 = client.post(f"/api/v1/qc-automation/work-orders/{wo.id}/precheck", headers=qc_hdr)
    assert r1.status_code == 200, r1.text
    j1 = r1.json()
    assert j1["status"] == "processing"
    assert j1["job_id"]

    # 2. Poll status -> completed and persisted in ai_drawing_inspections
    poll = client.get(f"/api/v1/qc-automation/precheck/status/{j1['job_id']}", headers=qc_hdr)
    assert poll.status_code == 200, poll.text
    pbody = poll.json()
    assert pbody["status"] == "completed"
    assert pbody["inspection_id"] is not None

    insp_count_1 = (
        db_session.query(AIDrawingInspection)
        .filter(AIDrawingInspection.work_order_id == wo.id)
        .count()
    )
    assert insp_count_1 == 1

    # 3. Calling precheck again hits ai_drawing_inspections cache (no recompute)
    r2 = client.post(f"/api/v1/qc-automation/work-orders/{wo.id}/precheck", headers=qc_hdr)
    assert r2.status_code == 200, r2.text
    j2 = r2.json()
    assert j2["cached"] is True
    assert j2["status"] == "completed"

    insp_count_2 = (
        db_session.query(AIDrawingInspection)
        .filter(AIDrawingInspection.work_order_id == wo.id)
        .count()
    )
    assert insp_count_2 == 1


def test_phase19_timer_index_and_duplicate_guard(db_session):
    inspector = sa.inspect(db_session.bind)
    idx_names = {idx["name"] for idx in inspector.get_indexes("time_logs")}
    assert "ix_time_logs_user_id_end_time" in idx_names
    assert "uq_time_logs_active_user" in idx_names


def test_phase19_qc_rejection_invalidates_kpi_cache_and_batch_recalculates(
    client, db_session, make_user_headers
):
    admin_id, admin_hdr = make_user_headers("p19-kpi-admin@quade.io", UserRole.ADMIN, name="P19 KPI Admin")
    qc_id, qc_hdr = make_user_headers("p19-kpi-qc@quade.io", UserRole.QC_REVIEWER, name="P19 KPI QC")
    eng_id, eng_hdr = make_user_headers("p19-kpi-eng@quade.io", UserRole.ENGINEER, name="P19 KPI Eng")

    tag = uuid.uuid4().hex[:6].upper()
    cust = Customer(name="P19 KPI Client", customer_code=f"CUS-P19K-{tag}")
    db_session.add(cust)
    db_session.flush()
    proj = Project(
        project_number=f"QC-P19K-{tag}",
        customer_id=cust.id,
        name="KPI Batch Tower",
        status=ProjectStatus.ENGINEERING,
        review_status="approved",
        workflow_state="qc_review",
        created_by=admin_id,
    )
    db_session.add(proj)
    db_session.flush()
    wo = WorkOrder(
        project_id=proj.id,
        wo_number=f"WO-P19K-{tag}",
        code=f"WO-P19K-{tag}",
        scope="Reception Millwork",
        status="Ready for QC",
        assigned_engineer_id=eng_id,
        qc_id=qc_id,
        created_by=admin_id,
    )
    db_session.add(wo)
    db_session.commit()

    # 1. Warm KPI cache for engineer
    kpi_r = client.get("/api/v1/hr/kpi/my-score", headers=eng_hdr)
    assert kpi_r.status_code == 200, kpi_r.text
    m, y = kpi_r.json()["month"], kpi_r.json()["year"]
    assert redis_client.get_json(_kpi_cache_key(eng_id, y, m)) is not None

    # 2. QC reject invalidates KPI cache and marks engineer dirty (no sync recalc)
    rej = client.post(
        f"/api/v1/qc-automation/work-orders/{wo.id}/reject",
        headers=qc_hdr,
        json={"redline_notes": "Fix title block dimension", "failed_rules": []},
    )
    assert rej.status_code == 200, rej.text
    assert redis_client.get_json(_kpi_cache_key(eng_id, y, m)) is None
    assert eng_id in _KPI_DIRTY_USER_IDS

    # 3. Nightly batch job recalculates and warms cache
    batch = client.post(
        "/api/v1/hr/kpi/recalculate-batch?only_dirty=true",
        headers=admin_hdr,
    )
    assert batch.status_code == 200, batch.text
    assert batch.json()["recalculated_count"] >= 1
    assert redis_client.get_json(_kpi_cache_key(eng_id, y, m)) is not None


def test_phase19_board_chat_last_50_messages(client, db_session, make_user_headers):
    eng_id, eng_hdr = make_user_headers("p19-chat-eng@quade.io", UserRole.ENGINEER, name="P19 Chat Eng")
    group_id = f"project:{uuid.uuid4().hex[:8]}"
    base_dt = datetime.now(timezone.utc) - timedelta(minutes=100)
    for i in range(65):
        db_session.add(
            TeamMessage(
                sender_id=eng_id,
                group_id=group_id,
                message=f"msg-{i:02d}",
                created_at=base_dt + timedelta(seconds=i),
            )
        )
    db_session.commit()

    res = client.get(f"/api/v1/chat/messages/{group_id}?limit=50", headers=eng_hdr)
    assert res.status_code == 200, res.text
    items = res.json()["items"]
    assert len(items) == 50
    # Must be the LAST 50 messages (15..64) in chronological order
    assert items[0]["message"] == "msg-15"
    assert items[-1]["message"] == "msg-64"


def test_fix3_kpi_db_cache_and_background_refresh(client, db_session, make_user_headers):
    import time
    from app.models.hr_social import KpiScore

    _, admin_hdr = make_user_headers("fix3-kpi-admin@quade.io", UserRole.ADMIN, name="Fix3 Admin")
    eng_id, eng_hdr = make_user_headers("fix3-kpi-eng@quade.io", UserRole.ENGINEER, name="Fix3 Eng")

    # 1. First call with use_cache=true calculates and saves unlocked cache row to kpi_scores
    r1 = client.get("/api/v1/hr/kpi/my-score?use_cache=true", headers=eng_hdr)
    assert r1.status_code == 200, r1.text
    m, y = r1.json()["month"], r1.json()["year"]
    assert r1.json()["is_locked"] is False

    db_row = (
        db_session.query(KpiScore)
        .filter(KpiScore.user_id == eng_id, KpiScore.month == m, KpiScore.year == y)
        .first()
    )
    assert db_row is not None
    assert db_row.is_locked is False
    assert db_row.cached_payload_json is not None

    # 2. Clear Redis so the next request proves DB cache hit from kpi_scores (< 500ms)
    redis_client.delete(_kpi_cache_key(eng_id, y, m))
    t0 = time.perf_counter()
    r2 = client.get("/api/v1/hr/kpi/my-score?use_cache=true", headers=eng_hdr)
    elapsed_ms = (time.perf_counter() - t0) * 1000.0
    assert r2.status_code == 200, r2.text
    assert elapsed_ms < 500.0

    # 3. Engineer cannot trigger POST /api/v1/hr/kpi/refresh (403)
    forbid = client.post("/api/v1/hr/kpi/refresh", headers=eng_hdr)
    assert forbid.status_code == 403

    # 4. Admin can trigger POST /api/v1/hr/kpi/refresh (background task)
    ref = client.post(f"/api/v1/hr/kpi/refresh?month={m}&year={y}", headers=admin_hdr)
    assert ref.status_code == 200, ref.text
    assert ref.json()["status"] == "processing"
