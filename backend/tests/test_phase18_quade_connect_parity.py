"""Phase 18 verification: QUADE CONNECT feature parity endpoints
- GET /api/v1/documents (Company Documents Center)
- GET/PUT/POST /api/v1/qc/formula-settings (QC Formula Settings + RBAC + threshold validation)
- GET /api/v1/engagement/quote (Daily Motivational Quote)
"""

from fastapi.testclient import TestClient

from app.main import app
from app.core.database import SessionLocal
from app.core.security import create_access_token, get_password_hash
from app.models.user import User, UserRole

client = TestClient(app)


def _ensure_user(email: str, name: str, role: UserRole) -> User:
    db = SessionLocal()
    try:
        user = db.query(User).filter(User.email == email).first()
        if not user:
            user = User(
                name=name,
                email=email,
                phone=f"+9198{abs(hash(email)) % 100000000:08d}",
                password_hash=get_password_hash("testpass123"),
                role=role,
                is_active=True,
                is_verified=True,
            )
            db.add(user)
            db.commit()
            db.refresh(user)
        return user
    finally:
        db.close()


def _auth_headers(user: User) -> dict:
    token = create_access_token({"sub": user.id, "role": user.role.value})
    return {"Authorization": f"Bearer {token}"}


def test_documents_center_and_daily_quote():
    admin = _ensure_user("phase18_admin@quade.io", "Phase18 Admin", UserRole.ADMIN)
    headers = _auth_headers(admin)

    res_docs = client.get("/api/v1/documents", headers=headers)
    assert res_docs.status_code == 200
    body = res_docs.json()
    assert "documents" in body and "categories" in body and "total" in body

    res_quote = client.get("/api/v1/engagement/quote", headers=headers)
    assert res_quote.status_code == 200
    q = res_quote.json()
    assert q.get("text") and q.get("author")


def test_qc_formula_settings_crud_and_rbac():
    qc_user = _ensure_user("phase18_qc@quade.io", "Phase18 QC", UserRole.QC_REVIEWER)
    eng_user = _ensure_user("phase18_eng@quade.io", "Phase18 Eng", UserRole.ENGINEER)

    # Engineer is blocked
    res_eng = client.get("/api/v1/qc/formula-settings", headers=_auth_headers(eng_user))
    assert res_eng.status_code == 403

    # QC can read defaults
    qc_headers = _auth_headers(qc_user)
    res_get = client.get("/api/v1/qc/formula-settings", headers=qc_headers)
    assert res_get.status_code == 200
    data = res_get.json()
    assert data["basic_weight"] >= 0
    assert "error_categories" in data

    # Invalid thresholds rejected (A+ >= A)
    bad_payload = {
        "name": "Bad Formula",
        "basic_categories": ["rfi_conflict_errors"],
        "basic_weight": 1.0,
        "critical_weight": 3.0,
        "density_method": "standard",
        "density_scale_max": 4.0,
        "decimal_precision": 2,
        "a_plus_max": 2.0,
        "a_max": 1.0,
        "b_max": 2.5,
        "c_max": 4.0,
        "grade_score_map": {"A+": 100, "A": 90, "B": 75, "C": 55, "D": 35},
        "project_agg_method": "equal_average",
        "revision_month_rule": "latest_approved",
    }
    res_bad = client.put("/api/v1/qc/formula-settings", json=bad_payload, headers=qc_headers)
    assert res_bad.status_code == 400

    # Valid update succeeds
    good_payload = {**bad_payload, "name": "QUADE QC Formula Custom", "a_plus_max": 0.4, "a_max": 1.2, "reason": "Test update"}
    res_ok = client.put("/api/v1/qc/formula-settings", json=good_payload, headers=qc_headers)
    assert res_ok.status_code == 200
    assert res_ok.json()["name"] == "QUADE QC Formula Custom"
    assert res_ok.json()["a_plus_max"] == 0.4

    # Reset restores defaults
    res_reset = client.post("/api/v1/qc/formula-settings/reset", headers=qc_headers)
    assert res_reset.status_code == 200
    assert res_reset.json()["a_plus_max"] == 0.5
