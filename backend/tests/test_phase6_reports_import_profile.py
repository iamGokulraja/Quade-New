"""
Phase 6 Verification Tests:
  - HR CSV Reports (`GET /api/v1/hr/reports/attendance`, `/kpi`, `/qc-grades`) + RBAC
  - Bulk User Import (`POST /api/v1/admin/users/bulk-import`) with valid, duplicate & invalid rows
  - User Profile Management (`PATCH /api/v1/auth/me` updating name, phone, bio, avatar_url)
"""

import uuid
from datetime import datetime, timedelta, timezone

from fastapi.testclient import TestClient

from app.core.database import SessionLocal
from app.core.security import create_access_token, get_password_hash
from app.main import app
from app.models.hr_social import AttendanceLog
from app.models.user import User, UserRole

client = TestClient(app)
IST = timezone(timedelta(hours=5, minutes=30))


def _mk_user(db, *, role: UserRole, org_id: str, name: str):
    uid = str(uuid.uuid4())
    u = User(
        id=uid,
        name=name,
        email=f"p6_{uid[:8]}@quade.test",
        phone=f"+1444{uid[:7]}",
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


def test_phase6_hr_reports_bulk_import_and_profile():
    db = SessionLocal()
    org_id = f"org-p6-{uuid.uuid4().hex[:8]}"
    created_bulk_emails = []
    try:
        hr_u, hdr_hr = _mk_user(db, role=UserRole.HR, org_id=org_id, name="Neha HR")
        eng_u, hdr_eng = _mk_user(db, role=UserRole.ENGINEER, org_id=org_id, name="Samir Eng")
        db.commit()

        today = datetime.now(IST).date()
        m, y = today.month, today.year

        # Seed one attendance record
        db.add(
            AttendanceLog(
                user_id=eng_u.id,
                date=today,
                check_in_time=datetime.now(timezone.utc),
                status="Present",
                total_hours=8.0,
            )
        )
        db.commit()

        # 1. HR Reports CSV endpoints (403 for Engineer, 200 text/csv for HR)
        assert client.get(f"/api/v1/hr/reports/attendance?month={m}&year={y}", headers=hdr_eng).status_code == 403

        r_att = client.get(f"/api/v1/hr/reports/attendance?month={m}&year={y}", headers=hdr_hr)
        assert r_att.status_code == 200
        assert "text/csv" in r_att.headers["content-type"]
        assert "Name,Email,Total Days Present,Late Days,Total Hours Logged" in r_att.text
        assert eng_u.email in r_att.text

        r_kpi = client.get(f"/api/v1/hr/reports/kpi?month={m}&year={y}", headers=hdr_hr)
        assert r_kpi.status_code == 200
        assert "Overall KPI Score" in r_kpi.text
        assert "Samir Eng" in r_kpi.text

        r_qc = client.get(f"/api/v1/hr/reports/qc-grades?month={m}&year={y}", headers=hdr_hr)
        assert r_qc.status_code == 200
        assert "QC Score (25),Grade" in r_qc.text

        # 2. Bulk User Import CSV (2 valid, 1 duplicate, 1 invalid email)
        tag = uuid.uuid4().hex[:6]
        e1 = f"bulk1_{tag}@quade.test"
        e2 = f"bulk2_{tag}@quade.test"
        created_bulk_emails.extend([e1, e2])

        csv_body = (
            "name,email,role,phone\n"
            f"Bulk One,{e1},engineer,\n"
            f"Bulk Two,{e2},qc,\n"
            f"Dup User,{eng_u.email},engineer,\n"
            "Bad Email,not-an-email,engineer,\n"
        ).encode("utf-8")

        assert (
            client.post(
                "/api/v1/admin/users/bulk-import",
                files={"file": ("users.csv", csv_body, "text/csv")},
                headers=hdr_eng,
            ).status_code
            == 403
        )

        r_imp = client.post(
            "/api/v1/admin/users/bulk-import",
            files={"file": ("users.csv", csv_body, "text/csv")},
            headers=hdr_hr,
        )
        assert r_imp.status_code == 200
        imp = r_imp.json()
        assert imp["success_count"] == 2
        assert imp["failed_count"] == 2
        assert any(f"Email already exists: {eng_u.email}" in err for err in imp["errors"])

        # 3. Profile Management (`PATCH /api/v1/auth/me`)
        r_prof = client.patch(
            "/api/v1/auth/me",
            json={
                "name": "Samir Lead Engineer",
                "bio": "Specializing in custom architectural millwork & WBS automation.",
                "avatar_url": "https://cdn.quade.test/avatars/samir.png",
            },
            headers=hdr_eng,
        )
        assert r_prof.status_code == 200
        prof = r_prof.json()
        assert prof["name"] == "Samir Lead Engineer"
        assert "millwork" in (prof["bio"] or "")
        assert prof["avatar_url"] == "https://cdn.quade.test/avatars/samir.png"
    finally:
        db.rollback()
        for uid in (hr_u.id, eng_u.id):
            db.query(AttendanceLog).filter(AttendanceLog.user_id == uid).delete()
        if created_bulk_emails:
            db.query(User).filter(User.email.in_(created_bulk_emails)).delete(synchronize_session=False)
        db.query(User).filter(User.organization_id == org_id).delete()
        db.commit()
        db.close()
