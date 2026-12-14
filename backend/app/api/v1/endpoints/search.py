"""
Phase 5: Global RBAC Search Router (`GET /api/v1/search?q={query}`).
Searches across projects, users, work orders (tasks), project files, and spotlight posts
while strictly enforcing Role-Based Access Control (clients only see their own projects/files).
"""

from typing import Any, Dict, List

from fastapi import APIRouter, Depends, Query
from sqlalchemy import or_
from sqlalchemy.orm import Session

from app.api.v1.endpoints.auth import get_current_user
from app.core.database import get_db
from app.dependencies.auth import _normalize_role
from app.models.hr_social import SpotlightPost
from app.models.operations import ProjectDocument, WorkOrder
from app.models.project import CustomerUser, Project, ProjectClientShare
from app.models.user import User, UserRole

router = APIRouter(tags=["Global Search"])


def _get_client_project_ids(db: Session, user_id: str) -> List[str]:
    customer_ids = [
        r[0] for r in db.query(CustomerUser.customer_id).filter(CustomerUser.user_id == user_id).all()
    ]
    share_col = getattr(ProjectClientShare, "client_user_id", None) or getattr(
        ProjectClientShare, "user_id", None
    )
    shared_ids = (
        [r[0] for r in db.query(ProjectClientShare.project_id).filter(share_col == user_id).all()]
        if share_col is not None
        else []
    )
    q = db.query(Project.id)
    conds = []
    if customer_ids:
        conds.append(Project.customer_id.in_(customer_ids))
    if shared_ids:
        conds.append(Project.id.in_(shared_ids))
    if not conds:
        return []
    return [r[0] for r in q.filter(or_(*conds)).all()]


@router.get("/search")
def global_search(
    q: str = Query(default="", max_length=200),
    limit: int = Query(default=8, ge=1, le=25),
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
) -> Dict[str, Any]:
    term = (q or "").strip()
    if not term:
        return {"query": "", "projects": [], "users": [], "tasks": [], "files": [], "spotlight": []}

    like = f"%{term}%"
    role = _normalize_role(current_user.role)
    is_client = role == "client"
    org_id = current_user.organization_id

    # 1. Projects
    proj_q = db.query(Project).filter(
        or_(Project.name.ilike(like), Project.project_number.ilike(like))
    )
    allowed_project_ids: List[str] = []
    if is_client:
        allowed_project_ids = _get_client_project_ids(db, current_user.id)
        if not allowed_project_ids:
            proj_rows = []
        else:
            proj_rows = proj_q.filter(Project.id.in_(allowed_project_ids)).limit(limit).all()
    else:
        if org_id:
            proj_q = proj_q.filter(Project.organization_id == org_id)
        proj_rows = proj_q.limit(limit).all()

    projects_out = [
        {
            "id": p.id,
            "project_number": p.project_number,
            "name": p.name,
            "status": p.status.value if hasattr(p.status, "value") else str(p.status),
            "url": f"/projects/{p.id}/workspace",
        }
        for p in proj_rows
    ]

    # 2. Users (clients cannot enumerate internal directory)
    if is_client:
        users_out = []
    else:
        u_q = db.query(User).filter(
            User.is_active == True,  # noqa: E712
            or_(User.name.ilike(like), User.email.ilike(like)),
        )
        if org_id:
            u_q = u_q.filter(User.organization_id == org_id)
        users_out = [
            {
                "id": u.id,
                "name": u.name,
                "email": u.email,
                "role": u.role.value if hasattr(u.role, "value") else str(u.role),
                "url": "/dashboard/collaboration/team-connect",
            }
            for u in u_q.limit(limit).all()
        ]

    # 3. Tasks (Work Orders)
    wo_q = db.query(WorkOrder).filter(
        or_(
            WorkOrder.wo_number.ilike(like),
            WorkOrder.code.ilike(like),
            WorkOrder.room_name.ilike(like),
            WorkOrder.scope.ilike(like),
            WorkOrder.title.ilike(like),
        )
    )
    if is_client:
        wo_rows = wo_q.filter(WorkOrder.project_id.in_(allowed_project_ids)).limit(limit).all() if allowed_project_ids else []
    else:
        if org_id:
            wo_q = wo_q.filter(WorkOrder.organization_id == org_id)
        wo_rows = wo_q.limit(limit).all()

    tasks_out = [
        {
            "id": w.id,
            "project_id": w.project_id,
            "code": w.code or w.wo_number,
            "title": w.room_name or w.title or w.scope,
            "status": w.status or w.eng_status,
            "url": f"/projects/{w.project_id}/work-orders/{w.id}",
        }
        for w in wo_rows
    ]

    # 4. Files (Project Documents — clients see input/ files on their own projects only)
    doc_q = db.query(ProjectDocument).filter(
        or_(
            ProjectDocument.file_name.ilike(like),
            ProjectDocument.sheet_id.ilike(like),
        )
    )
    if is_client:
        doc_rows = (
            doc_q.filter(
                ProjectDocument.project_id.in_(allowed_project_ids),
                ProjectDocument.folder_type == "input",
            )
            .limit(limit)
            .all()
            if allowed_project_ids
            else []
        )
    else:
        if org_id:
            doc_q = doc_q.join(Project, Project.id == ProjectDocument.project_id).filter(
                Project.organization_id == org_id
            )
        doc_rows = doc_q.limit(limit).all()

    files_out = [
        {
            "id": d.id,
            "project_id": d.project_id,
            "file_name": d.file_name,
            "folder_type": d.folder_type,
            "sheet_id": d.sheet_id,
            "url": f"/projects/{d.project_id}/workspace?tab=files",
        }
        for d in doc_rows
    ]

    # 5. Spotlight posts (internal staff only)
    if is_client:
        spotlight_out = []
    else:
        sp_rows = (
            db.query(SpotlightPost, User.name)
            .join(User, User.id == SpotlightPost.author_id)
            .filter(
                or_(
                    SpotlightPost.content.ilike(like),
                    SpotlightPost.category.ilike(like),
                )
            )
            .order_by(SpotlightPost.created_at.desc())
            .limit(limit)
            .all()
        )
        spotlight_out = [
            {
                "id": p.id,
                "category": p.category,
                "content": p.content[:140],
                "author_name": uname,
                "url": "/dashboard/collaboration/spotlight",
            }
            for p, uname in sp_rows
        ]

    return {
        "query": term,
        "projects": projects_out,
        "users": users_out,
        "tasks": tasks_out,
        "files": files_out,
        "spotlight": spotlight_out,
    }
