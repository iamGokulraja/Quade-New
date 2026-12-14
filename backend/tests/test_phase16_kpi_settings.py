"""
Phase 16 Verification Tests: Configurable KPI Settings & Live KPI Engine Integration.
Verifies:
  - RBAC: HR & ADMIN allowed (200); ENGINEER & CLIENT blocked (403)
  - Validation: rejects weights != 100 (400) and non-descending grade thresholds (400)
  - Updating weights dynamically changes live GET /api/v1/hr/kpi/my-score calculation
  - Frozen monthly kpi_scores remain immutable when settings change
  - Resetting settings restores defaults (15/10/30/25/20, 08:30, mon_fri, 95/85/70/50)
"""

import uuid
from datetime import date, datetime, timezone

from fastapi.testclient import TestClient

from app.core.database import SessionLocal
from app.core.security import create_access_token, get_password_hash
from app.main import app
from app.models.hr_social import AttendanceLog, KpiScore, KpiSettings
from app.models.user import User, UserRole

client = TestClient(app)


def _mk_user(db, *, role: UserRole, org_id: str, name: str):
    uid = str(uuid.uuid4())
    u = User(
        id=uid,
        name=name,
        email=f"p16_{uid[:8]}@quade.test",
        phone=f"+1222{uid[:7]}",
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


def test_phase16_kpi_settings_rbac_validation_and_dynamic_scoring():
    db = SessionLocal()
    org_id = f"org-p16-{uuid.uuid4().hex[:8]}"
    try:
        hr_u, hdr_hr = _mk_user(db, role=UserRole.HR, org_id=org_id, name="Hannah HR")
        adm_u, hdr_adm = _mk_user(db, role=UserRole.ADMIN, org_id=org_id, name="Adam Admin")
        eng_u, hdr_eng = _mk_user(db, role=UserRole.ENGINEER, org_id=org_id, name="Evan Eng")
        cli_u, hdr_cli = _mk_user(db, role=UserRole.CLIENT, org_id=org_id, name="Cathy Client")

        # Seed 1 on-time attendance log for Engineer in April 2026 (08:15 AM IST = 02:45 AM UTC)
        att = AttendanceLog(
            id=str(uuid.uuid4()),
            user_id=eng_u.id,
            date=date(2026, 4, 6),
            check_in_time=datetime(2026, 4, 6, 2, 45, 0, tzinfo=timezone.utc),
            status="present",
            total_hours=8.0,
        )
        db.add(att)
        db.add(KpiScore(
            id=str(uuid.uuid4()), user_id=eng_u.id, month=3, year=2026,
            attendance_score=8.0, on_time_score=5.0, task_score=0.0,
            qc_score=0.0, ownership_score=7.0, overall_score=20.0,
        ))
        db.commit()

        # Non-scoring roles have no personal KPI, while HR/Admin see only eligible workers.
        assert client.get("/api/v1/hr/kpi/my-score?month=4&year=2026", headers=hdr_adm).status_code == 403
        assert client.get("/api/v1/hr/kpi/my-score?month=4&year=2026", headers=hdr_hr).status_code == 403
        assert client.get("/api/v1/hr/kpi/my-score?month=4&year=2026", headers=hdr_cli).status_code == 403
        r_monitor = client.get("/api/v1/hr/kpi/team-scores?month=4&year=2026", headers=hdr_hr)
        assert r_monitor.status_code == 200
        assert [item["user_id"] for item in r_monitor.json()["items"]] == [eng_u.id]
        assert r_monitor.json()["items"][0]["previous_month_score"] == 20.0
        assert r_monitor.json()["items"][0]["trend_percent"] is not None
        assert r_monitor.json()["items"][0]["trend"] in {"improved", "declined", "unchanged"}
        r_legacy = client.get("/api/v1/analytics/all-employees-kpi", headers=hdr_adm)
        assert r_legacy.status_code == 200
        assert all(row["user_id"] not in {adm_u.id, hr_u.id, cli_u.id} for row in r_legacy.json()["employees"])

        # 1. RBAC: HR & ADMIN allowed; ENGINEER & CLIENT blocked (403)
        assert client.get("/api/v1/hr/kpi/settings", headers=hdr_hr).status_code == 200
        assert client.get("/api/v1/hr/kpi/settings", headers=hdr_adm).status_code == 200
        assert client.get("/api/v1/hr/kpi/settings", headers=hdr_eng).status_code == 403
        assert client.get("/api/v1/hr/kpi/settings", headers=hdr_cli).status_code == 403

        # 2. Validation: weights != 100 -> 400
        r_bad_w = client.put(
            "/api/v1/hr/kpi/settings",
            json={
                "attendance_weight": 50,
                "on_time_weight": 20,
                "task_delivery_weight": 20,
                "qc_quality_weight": 20,
                "ownership_weight": 20,
                "late_cutoff_time": "08:30",
                "grace_minutes": 0,
                "working_days_mode": "mon_fri",
                "worklog_points": 0.5,
                "rework_penalty_points": 2.0,
                "grade_a_plus_min": 95,
                "grade_a_min": 85,
                "grade_b_min": 70,
                "grade_c_min": 50,
            },
            headers=hdr_hr,
        )
        assert r_bad_w.status_code == 400

        # Validation: non-descending grades -> 400
        r_bad_g = client.put(
            "/api/v1/hr/kpi/settings",
            json={
                "attendance_weight": 15,
                "on_time_weight": 10,
                "task_delivery_weight": 30,
                "qc_quality_weight": 25,
                "ownership_weight": 20,
                "late_cutoff_time": "08:30",
                "grace_minutes": 0,
                "working_days_mode": "mon_fri",
                "worklog_points": 0.5,
                "rework_penalty_points": 2.0,
                "grade_a_plus_min": 80,
                "grade_a_min": 85,
                "grade_b_min": 70,
                "grade_c_min": 50,
            },
            headers=hdr_hr,
        )
        assert r_bad_g.status_code == 400

        # 3. Default live KPI score: on_time_weight = 10 -> 10.0 on_time_score
        r_before = client.get("/api/v1/hr/kpi/my-score?month=4&year=2026", headers=hdr_eng)
        assert r_before.status_code == 200
        assert r_before.json()["on_time_score"] == 10.0

        # Update settings: raise on_time_weight to 25 (lowering task_delivery to 15)
        r_upd = client.put(
            "/api/v1/hr/kpi/settings",
            json={
                "attendance_weight": 15,
                "on_time_weight": 25,
                "task_delivery_weight": 15,
                "qc_quality_weight": 25,
                "ownership_weight": 20,
                "late_cutoff_time": "08:30",
                "grace_minutes": 5,
                "working_days_mode": "mon_fri",
                "worklog_points": 0.5,
                "rework_penalty_points": 2.0,
                "grade_a_plus_min": 95,
                "grade_a_min": 85,
                "grade_b_min": 70,
                "grade_c_min": 50,
            },
            headers=hdr_adm,
        )
        assert r_upd.status_code == 200
        assert r_upd.json()["on_time_weight"] == 25.0

        # Live score reflects new 25.0 on_time_weight immediately
        r_after = client.get("/api/v1/hr/kpi/my-score?month=4&year=2026", headers=hdr_eng)
        assert r_after.status_code == 200
        assert r_after.json()["on_time_score"] == 25.0

        # 4. Lock April 2026 -> reset settings -> frozen April score stays 25.0!
        r_lock = client.post(
            "/api/v1/hr/kpi/lock",
            json={"month": 4, "year": 2026, "user_id": eng_u.id},
            headers=hdr_hr,
        )
        assert r_lock.status_code == 201

        r_reset = client.post("/api/v1/hr/kpi/settings/reset", headers=hdr_hr)
        assert r_reset.status_code == 200
        assert r_reset.json()["on_time_weight"] == 10.0
        assert r_reset.json()["is_default"] is True

        r_frozen = client.get("/api/v1/hr/kpi/my-score?month=4&year=2026", headers=hdr_eng)
        assert r_frozen.status_code == 200
        assert r_frozen.json()["is_locked"] is True
        assert r_frozen.json()["on_time_score"] == 25.0
    finally:
        db.rollback()
        db.query(KpiSettings).filter(KpiSettings.organization_id == org_id).delete()
        db.query(KpiScore).filter(KpiScore.user_id.in_([hr_u.id, adm_u.id, eng_u.id, cli_u.id])).delete()
        db.query(AttendanceLog).filter(AttendanceLog.user_id.in_([hr_u.id, adm_u.id, eng_u.id, cli_u.id])).delete()
        db.query(User).filter(User.organization_id == org_id).delete()
        db.commit()
        db.close()
