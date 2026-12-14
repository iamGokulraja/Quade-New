"""Admin User Management API (Add / List / Activate / Deactivate internal employees)."""
import secrets
from typing import Dict, List, Optional

from fastapi import APIRouter, Depends, File, HTTPException, Request, UploadFile
from pydantic import BaseModel, Field
from sqlalchemy import func, or_
from sqlalchemy.orm import Session

from app.core.audit import log_audit_event
from app.core.database import get_db
from app.core.permissions import record_audit
from app.core.security import get_password_hash
from app.dependencies.auth import require_approver, require_role
from app.models.user import User, UserRole

router = APIRouter(prefix="/admin/users", tags=["Admin User Management"])

# Spec role inputs -> SQLAlchemy UserRole enum
ALLOWED_EMPLOYEE_ROLE_MAP: Dict[str, UserRole] = {
    "admin": UserRole.ADMIN,
    "product_engineer": UserRole.PRODUCT_ENGINEER,
    "team_lead": UserRole.TEAM_LEAD,
    "pm": UserRole.PROJECT_MANAGER,
    "project_manager": UserRole.PROJECT_MANAGER,
    "engineer": UserRole.ENGINEER,
    "qc": UserRole.QC_REVIEWER,
    "qc_reviewer": UserRole.QC_REVIEWER,
    "field": UserRole.FIELD,
    "hr": UserRole.HR,
    "sales": UserRole.SALES,
    "finance": UserRole.FINANCE,
}

# SQLAlchemy UserRole enum -> canonical short role name
ROLE_TO_SHORT: Dict[UserRole, str] = {
    UserRole.ADMIN: "admin",
    UserRole.PRODUCT_ENGINEER: "product_engineer",
    UserRole.TEAM_LEAD: "team_lead",
    UserRole.PROJECT_MANAGER: "pm",
    UserRole.ENGINEER: "engineer",
    UserRole.QC_REVIEWER: "qc",
    UserRole.FIELD: "field",
    UserRole.OPERATIONS_HEAD: "operations_head",
    UserRole.FINANCE: "finance",
    UserRole.SALES: "sales",
    UserRole.HR: "hr",
    UserRole.USER: "user",
    UserRole.CLIENT: "client",
}


class CreateEmployeePayload(BaseModel):
    name: str = Field(..., min_length=1, max_length=255)
    email: str = Field(..., min_length=3, max_length=255)
    password: str = Field(..., min_length=6, max_length=128)
    role: str = Field(..., min_length=2, max_length=50)
    phone: Optional[str] = None


class UpdateEmployeeStatusPayload(BaseModel):
    is_active: bool


class UpdateUserRolePayload(BaseModel):
    role: str = Field(..., min_length=2, max_length=50)


class UpdateWorkDetailsPayload(BaseModel):
    employee_code: Optional[str] = Field(default=None, max_length=64)
    department: Optional[str] = Field(default=None, max_length=120)
    designation: Optional[str] = Field(default=None, max_length=120)


def serialize_employee(user: User) -> dict:
    return {
        "id": user.id,
        "name": user.name,
        "email": user.email,
        "phone": user.phone,
        "role": ROLE_TO_SHORT.get(user.role, user.role.value.lower()),
        "role_enum": user.role.value,
        "organization_id": user.organization_id,
        "employee_code": getattr(user, "employee_code", None),
        "department": getattr(user, "department", None),
        "designation": getattr(user, "designation", None),
        "is_active": bool(user.is_active),
        "is_verified": bool(user.is_verified),
        "created_at": user.created_at.isoformat() if user.created_at else None,
    }


def _resolve_employee_role(raw_role: str) -> UserRole:
    key = (raw_role or "").strip().lower()
    if key == "client":
        raise HTTPException(
            status_code=400,
            detail="Cannot create a client account via Admin User Management.",
        )
    mapped = ALLOWED_EMPLOYEE_ROLE_MAP.get(key)
    if mapped is None:
        raise HTTPException(
            status_code=400,
            detail=(
                f"Invalid employee role '{raw_role}'. Allowed roles: "
                "admin, product_engineer, team_lead, pm, engineer, qc, field."
            ),
        )
    return mapped


def _allocate_unique_phone(db: Session, requested_phone: Optional[str]) -> str:
    cleaned = (requested_phone or "").strip()
    if cleaned:
        dup = db.query(User).filter(User.phone == cleaned).first()
        if dup:
            raise HTTPException(status_code=400, detail="An employee with this phone number already exists.")
        return cleaned
    while True:
        candidate = f"+1555{secrets.randbelow(9000000) + 1000000}"
        if not db.query(User).filter(User.phone == candidate).first():
            return candidate


@router.get("")
def list_employees(
    current_user: User = Depends(require_role(["admin", "hr", "product_engineer", "team_lead", "project_manager"])),
    db: Session = Depends(get_db),
) -> List[dict]:
    """Return all internal employees (excluding role='client')."""
    query = db.query(User).filter(User.role != UserRole.CLIENT)
    if current_user.organization_id:
        query = query.filter(
            or_(
                User.organization_id == current_user.organization_id,
                User.organization_id.is_(None),
            )
        )
    employees = query.order_by(User.created_at.desc(), User.name.asc()).all()
    return [serialize_employee(u) for u in employees]


@router.post("", status_code=201)
def create_employee(
    payload: CreateEmployeePayload,
    current_user: User = Depends(require_approver),
    db: Session = Depends(get_db),
) -> dict:
    """Create a new verified internal employee under the Admin's organization."""
    clean_email = payload.email.strip().lower()
    if "@" not in clean_email:
        raise HTTPException(status_code=400, detail="Please provide a valid email address.")

    existing = db.query(User).filter(func.lower(User.email) == clean_email).first()
    if existing:
        raise HTTPException(status_code=400, detail="An account with this email already exists.")

    resolved_role = _resolve_employee_role(payload.role)
    phone_val = _allocate_unique_phone(db, payload.phone)

    new_user = User(
        name=payload.name.strip(),
        email=clean_email,
        phone=phone_val,
        password_hash=get_password_hash(payload.password),
        role=resolved_role,
        organization_id=current_user.organization_id,
        is_verified=True,
        is_active=True,
    )
    db.add(new_user)
    db.flush()

    record_audit(
        db,
        current_user,
        action="admin.employee_created",
        entity_type="user",
        entity_id=new_user.id,
        detail={"email": new_user.email, "role": ROLE_TO_SHORT.get(new_user.role)},
    )
    db.commit()
    db.refresh(new_user)
    return serialize_employee(new_user)


@router.patch("/{user_id}/status")
def update_employee_status(
    user_id: str,
    payload: UpdateEmployeeStatusPayload,
    current_user: User = Depends(require_approver),
    db: Session = Depends(get_db),
) -> dict:
    """Activate or soft-deactivate an internal employee (prevents deactivating the last active admin)."""
    target = db.get(User, user_id)
    if target is None or target.role == UserRole.CLIENT:
        raise HTTPException(status_code=404, detail="Employee not found.")

    if not payload.is_active and target.role == UserRole.ADMIN and target.is_active:
        active_admins = (
            db.query(func.count(User.id))
            .filter(User.role == UserRole.ADMIN, User.is_active.is_(True))
            .scalar()
            or 0
        )
        if active_admins <= 1:
            raise HTTPException(
                status_code=400,
                detail="Cannot deactivate the last active admin.",
            )

    target.is_active = bool(payload.is_active)
    record_audit(
        db,
        current_user,
        action="admin.employee_status_updated",
        entity_type="user",
        entity_id=target.id,
        detail={"is_active": target.is_active},
    )
    db.commit()
    db.refresh(target)
    return serialize_employee(target)


@router.delete("/{user_id}")
def permanently_delete_employee(
    user_id: str,
    request: Request,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_role(["HR", "ADMIN"])),
) -> dict:
    """HR / Admin: permanently delete a person from QUADE CONNECT (hard delete, not deactivate)."""
    from sqlalchemy import text

    target = db.get(User, user_id)
    if not target:
        raise HTTPException(status_code=404, detail="Employee not found.")
    if target.id == current_user.id:
        raise HTTPException(status_code=400, detail="You cannot permanently delete your own account.")
    if current_user.organization_id and target.organization_id != current_user.organization_id:
        raise HTTPException(status_code=403, detail="Cross-tenant user deletion denied.")

    deleted_info = {
        "id": target.id,
        "name": target.name,
        "email": target.email,
        "role": target.role.value if hasattr(target.role, "value") else str(target.role),
    }

    # Safely nullify optional references and remove user-owned child records so PostgreSQL FKs never block hard delete
    cleanup_statements = [
        "UPDATE users SET manager_id = NULL WHERE manager_id = :uid",
        "UPDATE org_teams SET team_lead_id = NULL WHERE team_lead_id = :uid",
        "UPDATE projects SET manager_id = NULL WHERE manager_id = :uid",
        "UPDATE work_orders SET assigned_engineer_id = NULL WHERE assigned_engineer_id = :uid",
        "UPDATE leave_requests SET approved_by = NULL WHERE approved_by = :uid",
        "UPDATE worklog_plans SET ack_by = NULL WHERE ack_by = :uid",
        "UPDATE kpi_settings SET updated_by = NULL WHERE updated_by = :uid",
        "UPDATE qc_formula_settings SET updated_by = NULL WHERE updated_by = :uid",
        "UPDATE public_holidays SET created_by = NULL WHERE created_by = :uid",
        "DELETE FROM attendance_logs WHERE user_id = :uid",
        "DELETE FROM leave_requests WHERE user_id = :uid",
        "DELETE FROM daily_worklogs WHERE user_id = :uid",
        "DELETE FROM worklog_plans WHERE user_id = :uid",
        "DELETE FROM pm_worklog_entries WHERE user_id = :uid",
        "DELETE FROM kpi_scores WHERE user_id = :uid",
        "DELETE FROM assistant_messages WHERE user_id = :uid",
        "DELETE FROM assistant_conversations WHERE user_id = :uid",
        "DELETE FROM assistant_documents WHERE created_by = :uid",
        "DELETE FROM notifications WHERE user_id = :uid",
    ]
    for stmt in cleanup_statements:
        try:
            db.execute(text(stmt), {"uid": target.id})
        except Exception:
            db.rollback()

    target = db.get(User, user_id)
    if not target:
        raise HTTPException(status_code=404, detail="Employee not found.")

    db.delete(target)
    log_audit_event(
        db,
        current_user,
        action="hr.user_permanently_deleted",
        entity_type="user",
        entity_id=deleted_info["id"],
        request=request,
        detail=deleted_info,
    )
    db.commit()
    return {"deleted": True, **deleted_info}


@router.patch("/{user_id}/role")
def update_employee_role(
    user_id: str,
    payload: UpdateUserRolePayload,
    request: Request,
    current_user: User = Depends(require_role(["ADMIN"])),
    db: Session = Depends(get_db),
) -> dict:
    """Change a user's RBAC role (Admin only) and record a role-change audit event."""
    target = db.get(User, user_id)
    if target is None:
        raise HTTPException(status_code=404, detail="User not found.")

    resolved_role = _resolve_employee_role(payload.role)
    previous_role = target.role.value
    target.role = resolved_role

    log_audit_event(
        db,
        current_user,
        action="user.role_changed",
        entity_type="user",
        entity_id=target.id,
        request=request,
        detail={"old_role": previous_role, "new_role": resolved_role.value},
    )
    db.commit()
    db.refresh(target)
    return serialize_employee(target)


@router.delete("/{user_id}")
def permanently_delete_employee(
    user_id: str,
    request: Request,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_role(["HR", "ADMIN"])),
) -> dict:
    """HR / Admin: permanently delete a person from QUADE CONNECT (hard delete, not deactivate)."""
    from sqlalchemy import text

    target = db.get(User, user_id)
    if not target:
        raise HTTPException(status_code=404, detail="Employee not found.")
    if target.id == current_user.id:
        raise HTTPException(status_code=400, detail="You cannot permanently delete your own account.")
    if current_user.organization_id and target.organization_id != current_user.organization_id:
        raise HTTPException(status_code=403, detail="Cross-tenant user deletion denied.")

    deleted_info = {
        "id": target.id,
        "name": target.name,
        "email": target.email,
        "role": target.role.value if hasattr(target.role, "value") else str(target.role),
    }

    # Safely nullify optional references and remove user-owned child records so PostgreSQL FKs never block hard delete
    cleanup_statements = [
        "UPDATE users SET manager_id = NULL WHERE manager_id = :uid",
        "UPDATE org_teams SET team_lead_id = NULL WHERE team_lead_id = :uid",
        "UPDATE projects SET manager_id = NULL WHERE manager_id = :uid",
        "UPDATE work_orders SET assigned_engineer_id = NULL WHERE assigned_engineer_id = :uid",
        "UPDATE leave_requests SET approved_by = NULL WHERE approved_by = :uid",
        "UPDATE worklog_plans SET ack_by = NULL WHERE ack_by = :uid",
        "UPDATE kpi_settings SET updated_by = NULL WHERE updated_by = :uid",
        "UPDATE qc_formula_settings SET updated_by = NULL WHERE updated_by = :uid",
        "UPDATE public_holidays SET created_by = NULL WHERE created_by = :uid",
        "DELETE FROM attendance_logs WHERE user_id = :uid",
        "DELETE FROM leave_requests WHERE user_id = :uid",
        "DELETE FROM daily_worklogs WHERE user_id = :uid",
        "DELETE FROM worklog_plans WHERE user_id = :uid",
        "DELETE FROM pm_worklog_entries WHERE user_id = :uid",
        "DELETE FROM kpi_scores WHERE user_id = :uid",
        "DELETE FROM assistant_messages WHERE user_id = :uid",
        "DELETE FROM assistant_conversations WHERE user_id = :uid",
        "DELETE FROM assistant_documents WHERE created_by = :uid",
        "DELETE FROM notifications WHERE user_id = :uid",
    ]
    for stmt in cleanup_statements:
        try:
            db.execute(text(stmt), {"uid": target.id})
        except Exception:
            db.rollback()

    target = db.get(User, user_id)
    if not target:
        raise HTTPException(status_code=404, detail="Employee not found.")

    db.delete(target)
    log_audit_event(
        db,
        current_user,
        action="hr.user_permanently_deleted",
        entity_type="user",
        entity_id=deleted_info["id"],
        request=request,
        detail=deleted_info,
    )
    db.commit()
    return {"deleted": True, **deleted_info}


@router.delete("/{user_id}")
def permanently_delete_employee(
    user_id: str,
    request: Request,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_role(["HR", "ADMIN"])),
) -> dict:
    """HR / Admin: permanently delete a person from QUADE CONNECT (hard delete, not deactivate)."""
    from sqlalchemy import text

    target = db.get(User, user_id)
    if not target:
        raise HTTPException(status_code=404, detail="Employee not found.")
    if target.id == current_user.id:
        raise HTTPException(status_code=400, detail="You cannot permanently delete your own account.")
    if current_user.organization_id and target.organization_id != current_user.organization_id:
        raise HTTPException(status_code=403, detail="Cross-tenant user deletion denied.")

    deleted_info = {
        "id": target.id,
        "name": target.name,
        "email": target.email,
        "role": target.role.value if hasattr(target.role, "value") else str(target.role),
    }

    # Safely nullify optional references and remove user-owned child records so PostgreSQL FKs never block hard delete
    cleanup_statements = [
        "UPDATE users SET manager_id = NULL WHERE manager_id = :uid",
        "UPDATE org_teams SET team_lead_id = NULL WHERE team_lead_id = :uid",
        "UPDATE projects SET manager_id = NULL WHERE manager_id = :uid",
        "UPDATE work_orders SET assigned_engineer_id = NULL WHERE assigned_engineer_id = :uid",
        "UPDATE leave_requests SET approved_by = NULL WHERE approved_by = :uid",
        "UPDATE worklog_plans SET ack_by = NULL WHERE ack_by = :uid",
        "UPDATE kpi_settings SET updated_by = NULL WHERE updated_by = :uid",
        "UPDATE qc_formula_settings SET updated_by = NULL WHERE updated_by = :uid",
        "UPDATE public_holidays SET created_by = NULL WHERE created_by = :uid",
        "DELETE FROM attendance_logs WHERE user_id = :uid",
        "DELETE FROM leave_requests WHERE user_id = :uid",
        "DELETE FROM daily_worklogs WHERE user_id = :uid",
        "DELETE FROM worklog_plans WHERE user_id = :uid",
        "DELETE FROM pm_worklog_entries WHERE user_id = :uid",
        "DELETE FROM kpi_scores WHERE user_id = :uid",
        "DELETE FROM assistant_messages WHERE user_id = :uid",
        "DELETE FROM assistant_conversations WHERE user_id = :uid",
        "DELETE FROM assistant_documents WHERE created_by = :uid",
        "DELETE FROM notifications WHERE user_id = :uid",
    ]
    for stmt in cleanup_statements:
        try:
            db.execute(text(stmt), {"uid": target.id})
        except Exception:
            db.rollback()

    target = db.get(User, user_id)
    if not target:
        raise HTTPException(status_code=404, detail="Employee not found.")

    db.delete(target)
    log_audit_event(
        db,
        current_user,
        action="hr.user_permanently_deleted",
        entity_type="user",
        entity_id=deleted_info["id"],
        request=request,
        detail=deleted_info,
    )
    db.commit()
    return {"deleted": True, **deleted_info}


@router.get("/import-template")
def download_bulk_import_template(
    current_user: User = Depends(require_role(["admin", "hr"])),
):
    """Download a ready-to-fill Excel (.xlsx) onboarding template with temp_password column."""
    import io
    import openpyxl
    from openpyxl.styles import Font, PatternFill
    from fastapi.responses import StreamingResponse

    wb = openpyxl.Workbook()
    ws = wb.active
    ws.title = "Employees"

    headers = ["name", "email", "role", "phone", "temp_password"]
    ws.append(headers)
    header_fill = PatternFill(start_color="1E293B", end_color="1E293B", fill_type="solid")
    header_font = Font(bold=True, color="FFFFFF")
    for col_idx in range(1, len(headers) + 1):
        cell = ws.cell(row=1, column=col_idx)
        cell.fill = header_fill
        cell.font = header_font

    sample_rows = [
        ["Aarav Sharma", "aarav.sharma@quade.io", "engineer", "+919876543210", "Quade@4821"],
        ["Priya Nair", "priya.nair@quade.io", "team_lead", "+919876543211", "Quade@5932"],
        ["Vikram Rao", "vikram.rao@quade.io", "project_manager", "+919876543212", "Quade@6043"],
    ]
    for r in sample_rows:
        ws.append(r)

    col_widths = {"A": 22, "B": 28, "C": 18, "D": 18, "E": 18}
    for col_letter, width in col_widths.items():
        ws.column_dimensions[col_letter].width = width

    buf = io.BytesIO()
    wb.save(buf)
    buf.seek(0)
    return StreamingResponse(
        buf,
        media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        headers={
            "Content-Disposition": 'attachment; filename="quade_employee_onboarding_template.xlsx"'
        },
    )


@router.post("/bulk-import")
async def bulk_import_users(
    file: UploadFile = File(...),
    current_user: User = Depends(require_role(["admin", "hr"])),
    db: Session = Depends(get_db),
) -> dict:
    """Bulk-create internal employees from a CSV or Excel (.xlsx) file.
    Columns: name, email, role, phone (optional). Default password: Quade@2026.
    """
    import csv
    import io
    import re

    raw_bytes = await file.read()
    if not raw_bytes:
        raise HTTPException(status_code=400, detail="Uploaded file is empty.")

    filename = (file.filename or "").lower()
    rows: List[Dict[str, str]] = []

    if filename.endswith(".xlsx") or filename.endswith(".xls"):
        try:
            import openpyxl

            wb = openpyxl.load_workbook(io.BytesIO(raw_bytes), read_only=True, data_only=True)
            ws = wb.active
            raw_rows = list(ws.iter_rows(values_only=True))
            if raw_rows:
                headers = [str(h or "").strip().lower() for h in raw_rows[0]]
                for r in raw_rows[1:]:
                    row_dict = {
                        headers[i]: ("" if r[i] is None else str(r[i]).strip())
                        for i in range(min(len(headers), len(r)))
                        if headers[i]
                    }
                    if any(row_dict.values()):
                        rows.append(row_dict)
        except Exception as exc:
            raise HTTPException(status_code=400, detail=f"Could not parse Excel file: {exc}")
    else:
        try:
            text_data = raw_bytes.decode("utf-8-sig")
        except UnicodeDecodeError:
            text_data = raw_bytes.decode("latin-1")
        reader = csv.DictReader(io.StringIO(text_data))
        for raw_row in reader:
            cleaned = {
                (k or "").strip().lower(): (v or "").strip()
                for k, v in raw_row.items()
                if k
            }
            if any(cleaned.values()):
                rows.append(cleaned)

    if not rows:
        raise HTTPException(status_code=400, detail="No user rows found in file.")

    email_re = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")
    success_count = 0
    failed_count = 0
    errors: List[str] = []
    created_users: List[dict] = []
    credentials: List[dict] = []

    for idx, row in enumerate(rows, start=2):
        name = (row.get("name") or row.get("full_name") or "").strip()
        email = (row.get("email") or "").strip().lower()
        raw_role = (row.get("role") or "engineer").strip().lower()
        phone = (row.get("phone") or "").strip() or None
        raw_temp_pwd = (
            row.get("temp_password")
            or row.get("temporary_password")
            or row.get("password")
            or ""
        ).strip()

        if not name or not email:
            failed_count += 1
            errors.append(f"Row {idx}: Missing required name or email.")
            continue

        if not email_re.match(email):
            failed_count += 1
            errors.append(f"Row {idx}: Invalid email format: {email}")
            continue

        existing = db.query(User).filter(func.lower(User.email) == email).first()
        if existing:
            failed_count += 1
            errors.append(f"Email already exists: {email}")
            continue

        mapped_role = ALLOWED_EMPLOYEE_ROLE_MAP.get(raw_role)
        if mapped_role is None:
            failed_count += 1
            errors.append(f"Row {idx}: Invalid role '{raw_role}' for {email}")
            continue

        temp_password = raw_temp_pwd if len(raw_temp_pwd) >= 6 else f"Quade@{secrets.randbelow(9000) + 1000}"
        allocated_phone = _allocate_unique_phone(db, phone)
        user = User(
            name=name,
            email=email,
            phone=allocated_phone,
            password_hash=get_password_hash(temp_password),
            role=mapped_role,
            organization_id=current_user.organization_id,
            is_verified=True,
            is_active=True,
            must_change_password=True,
        )
        db.add(user)
        db.flush()
        success_count += 1
        created_users.append(serialize_employee(user))
        credentials.append(
            {
                "name": user.name,
                "email": user.email,
                "role": mapped_role.value,
                "temp_password": temp_password,
            }
        )

    db.commit()
    return {
        "success_count": success_count,
        "failed_count": failed_count,
        "errors": errors,
        "created_users": created_users,
        "credentials": credentials,
    }


@router.patch("/{user_id}/work-details")
def update_employee_work_details(
    user_id: str,
    payload: UpdateWorkDetailsPayload,
    request: Request,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_role(["HR", "ADMIN"])),
) -> dict:
    """HR / Admin: update HR-managed Work Details (employee_code, department, designation) shown locked on My Profile."""
    target = db.get(User, user_id)
    if not target:
        raise HTTPException(status_code=404, detail="Employee not found.")
    if current_user.organization_id and target.organization_id != current_user.organization_id:
        raise HTTPException(status_code=403, detail="Cross-tenant user update denied.")

    if payload.employee_code is not None:
        target.employee_code = payload.employee_code.strip() or None
    if payload.department is not None:
        target.department = payload.department.strip() or None
    if payload.designation is not None:
        target.designation = payload.designation.strip() or None

    log_audit_event(
        db,
        current_user,
        action="hr.work_details_updated",
        entity_type="user",
        entity_id=target.id,
        request=request,
        detail={
            "employee_code": target.employee_code,
            "department": target.department,
            "designation": target.designation,
        },
    )
    db.commit()
    db.refresh(target)
    return serialize_employee(target)


@router.delete("/{user_id}")
def permanently_delete_employee(
    user_id: str,
    request: Request,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_role(["HR", "ADMIN"])),
) -> dict:
    """HR / Admin: permanently delete a person from QUADE CONNECT (hard delete, not deactivate)."""
    from sqlalchemy import text

    target = db.get(User, user_id)
    if not target:
        raise HTTPException(status_code=404, detail="Employee not found.")
    if target.id == current_user.id:
        raise HTTPException(status_code=400, detail="You cannot permanently delete your own account.")
    if current_user.organization_id and target.organization_id != current_user.organization_id:
        raise HTTPException(status_code=403, detail="Cross-tenant user deletion denied.")

    deleted_info = {
        "id": target.id,
        "name": target.name,
        "email": target.email,
        "role": target.role.value if hasattr(target.role, "value") else str(target.role),
    }

    # Safely nullify optional references and remove user-owned child records so PostgreSQL FKs never block hard delete
    cleanup_statements = [
        "UPDATE users SET manager_id = NULL WHERE manager_id = :uid",
        "UPDATE org_teams SET team_lead_id = NULL WHERE team_lead_id = :uid",
        "UPDATE projects SET manager_id = NULL WHERE manager_id = :uid",
        "UPDATE work_orders SET assigned_engineer_id = NULL WHERE assigned_engineer_id = :uid",
        "UPDATE leave_requests SET approved_by = NULL WHERE approved_by = :uid",
        "UPDATE worklog_plans SET ack_by = NULL WHERE ack_by = :uid",
        "UPDATE kpi_settings SET updated_by = NULL WHERE updated_by = :uid",
        "UPDATE qc_formula_settings SET updated_by = NULL WHERE updated_by = :uid",
        "UPDATE public_holidays SET created_by = NULL WHERE created_by = :uid",
        "DELETE FROM attendance_logs WHERE user_id = :uid",
        "DELETE FROM leave_requests WHERE user_id = :uid",
        "DELETE FROM daily_worklogs WHERE user_id = :uid",
        "DELETE FROM worklog_plans WHERE user_id = :uid",
        "DELETE FROM pm_worklog_entries WHERE user_id = :uid",
        "DELETE FROM kpi_scores WHERE user_id = :uid",
        "DELETE FROM assistant_messages WHERE user_id = :uid",
        "DELETE FROM assistant_conversations WHERE user_id = :uid",
        "DELETE FROM assistant_documents WHERE created_by = :uid",
        "DELETE FROM notifications WHERE user_id = :uid",
    ]
    for stmt in cleanup_statements:
        try:
            db.execute(text(stmt), {"uid": target.id})
        except Exception:
            db.rollback()

    target = db.get(User, user_id)
    if not target:
        raise HTTPException(status_code=404, detail="Employee not found.")

    db.delete(target)
    log_audit_event(
        db,
        current_user,
        action="hr.user_permanently_deleted",
        entity_type="user",
        entity_id=deleted_info["id"],
        request=request,
        detail=deleted_info,
    )
    db.commit()
    return {"deleted": True, **deleted_info}
