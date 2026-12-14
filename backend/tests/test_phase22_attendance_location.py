"""Phase 22 verification: Attendance GPS + Location Identification on Check-In and Check-Out."""

import uuid
from fastapi.testclient import TestClient

from app.main import app
from app.core.database import SessionLocal
from app.core.security import create_access_token, get_password_hash
from app.models.user import User, UserRole

client = TestClient(app)


def test_attendance_checkin_checkout_location_identification():
    db = SessionLocal()
    try:
        tag = uuid.uuid4().hex[:6]
        user = User(
            name="Location Tester",
            email=f"loc_{tag}@quade.io",
            phone=f"+9194{tag[:6]}12",
            password_hash=get_password_hash("pass1234"),
            role=UserRole.ENGINEER,
            is_active=True,
            is_verified=True,
        )
        db.add(user)
        db.commit()
        db.refresh(user)
        token = create_access_token({"sub": user.id, "role": user.role.value})
    finally:
        db.close()

    headers = {"Authorization": f"Bearer {token}"}

    # 1. Check-in with identified location & coordinates
    r_in = client.post(
        "/api/v1/hr/attendance/check-in",
        json={"lat": 13.0827, "lng": 80.2707, "location": "Chennai, Tamil Nadu"},
        headers=headers,
    )
    assert r_in.status_code == 201
    d_in = r_in.json()
    assert d_in["check_in_location"] == "Chennai, Tamil Nadu"
    assert d_in["check_in_map_url"] == "https://www.google.com/maps?q=13.0827,80.2707"

    # 2. Check-out with identified location & coordinates
    r_out = client.post(
        "/api/v1/hr/attendance/check-out",
        json={"lat": 13.085, "lng": 80.275, "location": "Egmore, Tamil Nadu"},
        headers=headers,
    )
    assert r_out.status_code == 200
    d_out = r_out.json()
    assert d_out["check_out_location"] == "Egmore, Tamil Nadu"
    assert d_out["check_out_map_url"] == "https://www.google.com/maps?q=13.085,80.275"

    # 3. Persisted in /my-logs
    r_logs = client.get("/api/v1/hr/attendance/my-logs", headers=headers)
    assert r_logs.status_code == 200
    today_row = r_logs.json()["today"]
    assert today_row["check_in_location"] == "Chennai, Tamil Nadu"
    assert today_row["check_out_location"] == "Egmore, Tamil Nadu"
