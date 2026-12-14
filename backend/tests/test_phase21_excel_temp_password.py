"""Phase 21 verification: HR Excel Bulk Onboarding with Temporary Password + Mandatory First-Login Password Change."""

import uuid
from fastapi.testclient import TestClient

from app.main import app
from app.core.database import SessionLocal
from app.core.security import create_access_token, get_password_hash
from app.models.user import User, UserRole

client = TestClient(app)


def _ensure_hr() -> User:
    db = SessionLocal()
    try:
        user = db.query(User).filter(User.email == "p21_hr@quade.io").first()
        if not user:
            user = User(
                name="P21 HR",
                email="p21_hr@quade.io",
                phone="+919500000021",
                password_hash=get_password_hash("hrpass123"),
                role=UserRole.HR,
                is_active=True,
                is_verified=True,
            )
            db.add(user)
            db.commit()
            db.refresh(user)
        return user
    finally:
        db.close()


def test_hr_excel_temp_password_and_first_login_change():
    hr = _ensure_hr()
    hr_token = create_access_token({"sub": hr.id, "role": hr.role.value})
    hr_headers = {"Authorization": f"Bearer {hr_token}"}

    tag = uuid.uuid4().hex[:6]
    email1 = f"onboard1_{tag}@quade.io"
    email2 = f"onboard2_{tag}@quade.io"
    csv_data = (
        "name,email,phone,role,temp_password\n"
        f"New Eng One,{email1},+919511{tag[:4]}01,engineer,TempExcel@99\n"
        f"New TL Two,{email2},+919511{tag[:4]}02,team_lead,\n"
    ).encode("utf-8")

    # 1. HR bulk-imports employees with explicit & auto-generated temporary passwords
    r_imp = client.post(
        "/api/v1/admin/users/bulk-import",
        files={"file": ("onboard.csv", csv_data, "text/csv")},
        headers=hr_headers,
    )
    assert r_imp.status_code == 200
    body = r_imp.json()
    assert body["success_count"] == 2
    creds = {c["email"]: c["temp_password"] for c in body["credentials"]}
    assert creds[email1] == "TempExcel@99"
    assert creds[email2].startswith("Quade@")

    # 2. First login with temporary password -> must_change_password = True
    r_login1 = client.post(
        "/api/v1/auth/login",
        json={"identifier": email1, "password": "TempExcel@99"},
    )
    assert r_login1.status_code == 200
    login1_data = r_login1.json()
    assert login1_data["must_change_password"] is True
    assert login1_data["user"]["must_change_password"] is True
    first_token = login1_data["access_token"]

    # 3. Employee changes password to their own permanent password
    r_chg = client.post(
        "/api/v1/auth/change-password",
        json={"current_password": "TempExcel@99", "new_password": "MyNewSecure@2026"},
        headers={"Authorization": f"Bearer {first_token}"},
    )
    assert r_chg.status_code == 200
    assert r_chg.json()["must_change_password"] is False

    # 4. Old temp password no longer works; new password logs in normally
    assert (
        client.post(
            "/api/v1/auth/login",
            json={"identifier": email1, "password": "TempExcel@99"},
        ).status_code
        == 401
    )
    r_login2 = client.post(
        "/api/v1/auth/login",
        json={"identifier": email1, "password": "MyNewSecure@2026"},
    )
    assert r_login2.status_code == 200
    assert r_login2.json()["must_change_password"] is False

    # 5. HR permanently deletes the onboarded employee -> 200 & account no longer exists (404 on login)
    created_id = next(u["id"] for u in body["created_users"] if u["email"] == email1)
    r_del = client.delete(f"/api/v1/admin/users/{created_id}", headers=hr_headers)
    assert r_del.status_code == 200
    assert r_del.json()["deleted"] is True

    r_login_after = client.post(
        "/api/v1/auth/login",
        json={"identifier": email1, "password": "MyNewSecure@2026"},
    )
    assert r_login_after.status_code == 404
