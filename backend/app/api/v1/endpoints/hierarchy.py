"""
Phase 7: Visual Org-Chart Reporting Hierarchy Router (Admin & HR Only — FastAPI + SQLAlchemy).
Tree: Admin -> (HR, Quality Control, Project Managers) -> Team Leads -> Teams -> Employees.
Moving people ONLY updates `manager_id` / `team_id` and NEVER deletes project history, tasks, or QC records.

Endpoints:
  - GET   /api/v1/hierarchy                    (Full org-chart tree using SQLAlchemy selectinload + active projects)
  - PATCH /api/v1/hierarchy/move               (Move Employee or Team Lead with circular-dependency & role-rank guards)
  - POST  /api/v1/hierarchy/teams              (Create a named Team / Squad under an optional Team Lead)
  - PATCH /api/v1/hierarchy/teams/{id}/lead    (Change a Team's Team Lead)
"""

from typing import Any, Dict, List, Optional

from fastapi import APIRouter, Depends, HTTPException, Request, status
from pydantic import BaseModel, Field
from sqlalchemy import or_, select
from sqlalchemy.orm import Session, selectinload

from app.core.audit import log_audit_event
from app.core.database import get_db
from app.core.redis_client import redis_client
from app.dependencies.auth import _normalize_role, require_role
from app.models.hr_social import OrgTeam
from app.models.project import Project, ProjectMember
from app.models.user import User, UserRole

router = APIRouter(prefix="/hierarchy", tags=["Reporting Hierarchy (Admin & HR)"])

PM_ROLES = {"project_manager", "pm", "product_engineer", "operations_head"}
TL_ROLES = {"team_lead", "tl"}
QC_ROLES = {"qc", "qc_reviewer"}
CLOSED_PROJECT_STATUSES = {"completed", "cancelled", "closed", "archived"}

# Strictly ordered reporting tiers: a user can only report to a manager in a higher tier.
ROLE_TIER: Dict[str, int] = {
    "admin": 4,
    "hr": 4,
    "operations_head": 4,
    "project_manager": 3,
    "pm": 3,
    "product_engineer": 3,
    "team_lead": 2,
    "tl": 2,
    "engineer": 1,
    "qc": 1,
    "qc_reviewer": 1,
    "employee": 1,
    "user": 1,
    "field": 1,
    "sales": 1,
    "finance": 1,
}


def _role_tier(role: Any) -> int:
    return ROLE_TIER.get(_normalize_role(role), 1)


class MoveUserPayload(BaseModel):
    user_id: str
    new_manager_id: Optional[str] = None
    team_id: Optional[str] = None
    cascade_team_id: bool = False


class CreateTeamPayload(BaseModel):
    name: str = Field(..., min_length=2, max_length=120)
    team_lead_id: Optional[str] = None


class SetTeamLeadPayload(BaseModel):
    team_lead_id: Optional[str] = None


def _user_projects_map(db: Session, user_ids: List[str]) -> Dict[str, List[Dict[str, Any]]]:
    """Fetch active projects via a single SQL outerjoin across Project.manager_id and ProjectMember."""
    if not user_ids:
        return {}

    out: Dict[str, Dict[str, Dict[str, Any]]] = {}

    def _add(uid: str, pid: str, pnum: str, pname: str, pstatus: Any) -> None:
        st_str = pstatus.value if hasattr(pstatus, "value") else str(pstatus or "")
        if st_str.lower() in CLOSED_PROJECT_STATUSES:
            return
        out.setdefault(uid, {})[pid] = {
            "id": pid,
            "project_number": pnum,
            "name": pname,
            "status": st_str,
        }

    uid_set = set(user_ids)
    rows = (
        db.query(
            Project.manager_id,
            ProjectMember.user_id,
            Project.id,
            Project.project_number,
            Project.name,
            Project.status,
        )
        .outerjoin(
            ProjectMember,
            (ProjectMember.project_id == Project.id) & (ProjectMember.is_active == True),  # noqa: E712
        )
        .filter(
            Project.is_archived == False,  # noqa: E712
            or_(
                Project.manager_id.in_(user_ids),
                ProjectMember.user_id.in_(user_ids),
            ),
        )
        .all()
    )
    for mgr_id, member_uid, pid, pnum, pname, pstatus in rows:
        if mgr_id and mgr_id in uid_set:
            _add(mgr_id, pid, pnum, pname, pstatus)
        if member_uid and member_uid in uid_set:
            _add(member_uid, pid, pnum, pname, pstatus)

    return {uid: list(proj_map.values()) for uid, proj_map in out.items()}


def _serialize_node(
    u: User,
    projects_by_user: Dict[str, List[Dict[str, Any]]],
) -> Dict[str, Any]:
    role_val = u.role.value if hasattr(u.role, "value") else str(u.role)
    return {
        "id": u.id,
        "name": u.name,
        "email": u.email,
        "role": role_val,
        "role_key": _normalize_role(u.role),
        "manager_id": u.manager_id,
        "manager_name": u.manager.name if u.manager else None,
        "team_id": u.team_id,
        "team_name": u.team.name if u.team else None,
        "avatar_url": getattr(u, "avatar_url", None),
        "active_projects": projects_by_user.get(u.id, []),
    }


def _dedupe_projects(nodes: List[Dict[str, Any]]) -> List[Dict[str, Any]]:
    seen: Dict[str, Dict[str, Any]] = {}
    for n in nodes:
        for p in n.get("active_projects", []):
            seen[p["id"]] = p
    return list(seen.values())


@router.get("")
def get_reporting_hierarchy(
    db: Session = Depends(get_db),
    current_user: User = Depends(require_role(["admin", "hr"])),
) -> Dict[str, Any]:
    """Return full visual org-chart tree using selectinload(User.manager, User.team) + active projects."""
    stmt = (
        select(User)
        .options(selectinload(User.manager), selectinload(User.team))
        .where(User.is_active == True, User.role != UserRole.CLIENT)  # noqa: E712
    )
    if current_user.organization_id:
        stmt = stmt.where(User.organization_id == current_user.organization_id)
    users = list(db.scalars(stmt.order_by(User.name.asc())).all())

    teams_q = db.query(OrgTeam).filter(OrgTeam.is_active == 1)
    if current_user.organization_id:
        teams_q = teams_q.filter(OrgTeam.organization_id == current_user.organization_id)
    teams = teams_q.order_by(OrgTeam.name.asc()).all()

    user_ids = [u.id for u in users]
    projects_by_user = _user_projects_map(db, user_ids)

    admins: List[Dict[str, Any]] = []
    hrs: List[Dict[str, Any]] = []
    qcs: List[Dict[str, Any]] = []
    pms: List[User] = []
    tls: List[User] = []
    emps: List[User] = []

    for u in users:
        rk = _normalize_role(u.role)
        if rk == "admin":
            admins.append(_serialize_node(u, projects_by_user))
        elif rk == "hr":
            hrs.append(_serialize_node(u, projects_by_user))
        elif rk in QC_ROLES:
            if u.team_id:
                emps.append(u)
            else:
                qcs.append(_serialize_node(u, projects_by_user))
        elif rk in PM_ROLES:
            pms.append(u)
        elif rk in TL_ROLES:
            tls.append(u)
        else:
            emps.append(u)

    pm_ids = {u.id for u in pms}
    tl_ids = {u.id for u in tls}
    team_ids = {t.id for t in teams}
    team_by_id = {t.id: t for t in teams}

    # Group employees by team_id AND by manager_id
    emps_by_team: Dict[str, List[Dict[str, Any]]] = {}
    emps_by_manager: Dict[str, List[Dict[str, Any]]] = {}
    unassigned_employees: List[Dict[str, Any]] = []

    for e in emps:
        node = _serialize_node(e, projects_by_user)
        placed = False
        if e.team_id and e.team_id in team_ids:
            emps_by_team.setdefault(e.team_id, []).append(node)
            placed = True
            t_lead = team_by_id[e.team_id].team_lead_id
            if t_lead and t_lead in tl_ids:
                emps_by_manager.setdefault(t_lead, []).append(node)
        elif e.manager_id and (e.manager_id in tl_ids or e.manager_id in pm_ids):
            emps_by_manager.setdefault(e.manager_id, []).append(node)
            placed = True
        if not placed:
            unassigned_employees.append(node)

    # Serialize Teams grouped by team_lead_id
    teams_by_lead: Dict[str, List[Dict[str, Any]]] = {}
    leadless_teams: List[Dict[str, Any]] = []
    all_team_options: List[Dict[str, Any]] = []
    user_name_map = {u.id: u.name for u in users}

    for t in teams:
        t_emps = emps_by_team.get(t.id, [])
        t_dict = {
            "id": t.id,
            "name": t.name,
            "team_lead_id": t.team_lead_id,
            "team_lead_name": user_name_map.get(t.team_lead_id) if t.team_lead_id else None,
            "employees": t_emps,
            "active_projects": _dedupe_projects(t_emps),
        }
        all_team_options.append(
            {
                "id": t.id,
                "name": t.name,
                "team_lead_id": t.team_lead_id,
                "team_lead_name": t_dict["team_lead_name"],
            }
        )
        if t.team_lead_id and t.team_lead_id in tl_ids:
            teams_by_lead.setdefault(t.team_lead_id, []).append(t_dict)
        else:
            leadless_teams.append(t_dict)

    # Build Team Lead nodes grouped under their PM via manager_id
    tls_by_pm: Dict[str, List[Dict[str, Any]]] = {}
    unassigned_team_leads: List[Dict[str, Any]] = []
    all_tl_options: List[Dict[str, Any]] = []

    for tl in tls:
        tl_node = _serialize_node(tl, projects_by_user)
        tl_teams = teams_by_lead.get(tl.id, [])
        in_named_team_ids = {emp["id"] for tm in tl_teams for emp in tm["employees"]}
        direct_under_tl = [
            emp for emp in emps_by_manager.get(tl.id, []) if emp["id"] not in in_named_team_ids
        ]
        tl_node["teams"] = tl_teams
        tl_node["employees"] = emps_by_manager.get(tl.id, [])
        tl_node["direct_employees"] = direct_under_tl
        all_tl_options.append({"id": tl.id, "name": tl.name, "role": tl_node["role"]})
        if tl.manager_id and tl.manager_id in pm_ids:
            tls_by_pm.setdefault(tl.manager_id, []).append(tl_node)
        else:
            unassigned_team_leads.append(tl_node)

    # Build Project Manager nodes
    pm_tree: List[Dict[str, Any]] = []
    all_pm_options: List[Dict[str, Any]] = []
    for pm in pms:
        pm_node = _serialize_node(pm, projects_by_user)
        pm_node["team_leads"] = tls_by_pm.get(pm.id, [])
        pm_node["direct_employees"] = emps_by_manager.get(pm.id, [])
        pm_tree.append(pm_node)
        all_pm_options.append({"id": pm.id, "name": pm.name, "role": pm_node["role"]})

    return {
        "stats": {
            "admins_hr": len(admins) + len(hrs),
            "admins": len(admins),
            "hr": len(hrs),
            "qc": len(qcs),
            "project_managers": len(pms),
            "team_leads": len(tls),
            "teams": len(teams),
            "employees": len(emps),
            "unassigned_team_leads": len(unassigned_team_leads),
            "unassigned_employees": len(unassigned_employees),
        },
        "admins": admins,
        "hrs": hrs,
        "qcs": qcs,
        "admins_hr": admins + hrs,
        "tree": pm_tree,
        "leadless_teams": leadless_teams,
        "unassigned_team_leads": unassigned_team_leads,
        "unassigned_employees": unassigned_employees,
        "manager_options": {
            "project_managers": all_pm_options,
            "team_leads": all_tl_options,
            "teams": all_team_options,
        },
    }


@router.post("/teams", status_code=status.HTTP_201_CREATED)
def create_org_team(
    payload: CreateTeamPayload,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_role(["admin", "hr"])),
) -> Dict[str, Any]:
    """Create a named Team / Squad (e.g., Engineering Team, CAD Team) under an optional Team Lead."""
    tl_id = (payload.team_lead_id or "").strip() or None
    if tl_id and not db.get(User, tl_id):
        raise HTTPException(status_code=404, detail="Team Lead not found.")
    team = OrgTeam(
        name=payload.name.strip(),
        team_lead_id=tl_id,
        organization_id=current_user.organization_id,
        is_active=1,
    )
    db.add(team)
    db.commit()
    db.refresh(team)
    return {"id": team.id, "name": team.name, "team_lead_id": team.team_lead_id}

class UpdateTeamPayload(BaseModel):
    name: Optional[str] = None
    team_lead_id: Optional[str] = None
    member_ids: Optional[List[str]] = None


@router.patch("/teams/{team_id}")
def update_org_team(
    team_id: str,
    payload: UpdateTeamPayload,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_role(["admin", "hr"])),
) -> Dict[str, Any]:
    """Edit an existing team's name, Team Lead, and member roster."""
    team = db.get(OrgTeam, team_id)
    if not team:
        raise HTTPException(status_code=404, detail="Team not found.")

    if payload.name is not None:
        cleaned_name = payload.name.strip()
        if not cleaned_name:
            raise HTTPException(status_code=400, detail="Team name cannot be empty.")
        team.name = cleaned_name

    if payload.team_lead_id is not None:
        tl_id = payload.team_lead_id.strip() or None
        if tl_id and not db.get(User, tl_id):
            raise HTTPException(status_code=404, detail="Target Team Lead not found.")
        team.team_lead_id = tl_id

    if payload.member_ids is not None:
        target_ids = {uid for uid in payload.member_ids if uid and uid != team.team_lead_id}
        # Clear team_id from users previously in this team who are no longer selected
        current_members = db.query(User).filter(User.team_id == team.id).all()
        for cm in current_members:
            if cm.id not in target_ids:
                cm.team_id = None
        # Assign selected members to this team (and align manager_id to team_lead_id if set)
        if target_ids:
            selected_users = db.query(User).filter(User.id.in_(target_ids)).all()
            for u in selected_users:
                u.team_id = team.id
                if team.team_lead_id:
                    u.manager_id = team.team_lead_id
    else:
        # Still sync manager_id for existing members if lead changed
        members = db.query(User).filter(User.team_id == team.id).all()
        for m in members:
            m.manager_id = team.team_lead_id

    db.commit()
    db.refresh(team)
    updated_members = db.query(User).filter(User.team_id == team.id).all()
    return {
        "id": team.id,
        "name": team.name,
        "team_lead_id": team.team_lead_id,
        "member_ids": [m.id for m in updated_members],
    }


@router.delete("/teams/{team_id}")
def delete_org_team(
    team_id: str,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_role(["admin", "hr"])),
) -> Dict[str, Any]:
    """Delete an organization team and unassign its members' team_id."""
    team = db.get(OrgTeam, team_id)
    if not team:
        raise HTTPException(status_code=404, detail="Team not found.")
    members = db.query(User).filter(User.team_id == team.id).all()
    for m in members:
        m.team_id = None
    db.delete(team)
    db.commit()
    return {"deleted": True, "id": team_id}


@router.patch("/teams/{team_id}/lead")
def set_org_team_lead(
    team_id: str,
    payload: SetTeamLeadPayload,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_role(["admin", "hr"])),
) -> Dict[str, Any]:
    """Change the Team Lead of a Team without touching project history."""
    team = db.get(OrgTeam, team_id)
    if not team:
        raise HTTPException(status_code=404, detail="Team not found.")
    tl_id = (payload.team_lead_id or "").strip() or None
    if tl_id and not db.get(User, tl_id):
        raise HTTPException(status_code=404, detail="Target Team Lead not found.")
    team.team_lead_id = tl_id
    members = db.query(User).filter(User.team_id == team.id).all()
    for m in members:
        m.manager_id = tl_id
    db.commit()
    db.refresh(team)
    return {"id": team.id, "name": team.name, "team_lead_id": team.team_lead_id}


class UpdateTeamPayload(BaseModel):
    name: Optional[str] = None
    team_lead_id: Optional[str] = None
    member_ids: Optional[List[str]] = None


@router.patch("/teams/{team_id}")
def update_org_team(
    team_id: str,
    payload: UpdateTeamPayload,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_role(["admin", "hr"])),
) -> Dict[str, Any]:
    """Edit an existing team's name, Team Lead, and member roster."""
    team = db.get(OrgTeam, team_id)
    if not team:
        raise HTTPException(status_code=404, detail="Team not found.")

    if payload.name is not None:
        cleaned_name = payload.name.strip()
        if not cleaned_name:
            raise HTTPException(status_code=400, detail="Team name cannot be empty.")
        team.name = cleaned_name

    if payload.team_lead_id is not None:
        tl_id = payload.team_lead_id.strip() or None
        if tl_id and not db.get(User, tl_id):
            raise HTTPException(status_code=404, detail="Target Team Lead not found.")
        team.team_lead_id = tl_id

    if payload.member_ids is not None:
        target_ids = {uid for uid in payload.member_ids if uid and uid != team.team_lead_id}
        # Clear team_id from users previously in this team who are no longer selected
        current_members = db.query(User).filter(User.team_id == team.id).all()
        for cm in current_members:
            if cm.id not in target_ids:
                cm.team_id = None
        # Assign selected members to this team (and align manager_id to team_lead_id if set)
        if target_ids:
            selected_users = db.query(User).filter(User.id.in_(target_ids)).all()
            for u in selected_users:
                u.team_id = team.id
                if team.team_lead_id:
                    u.manager_id = team.team_lead_id
    else:
        # Still sync manager_id for existing members if lead changed
        members = db.query(User).filter(User.team_id == team.id).all()
        for m in members:
            m.manager_id = team.team_lead_id

    db.commit()
    db.refresh(team)
    updated_members = db.query(User).filter(User.team_id == team.id).all()
    return {
        "id": team.id,
        "name": team.name,
        "team_lead_id": team.team_lead_id,
        "member_ids": [m.id for m in updated_members],
    }


@router.delete("/teams/{team_id}")
def delete_org_team(
    team_id: str,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_role(["admin", "hr"])),
) -> Dict[str, Any]:
    """Delete an organization team and unassign its members' team_id."""
    team = db.get(OrgTeam, team_id)
    if not team:
        raise HTTPException(status_code=404, detail="Team not found.")
    members = db.query(User).filter(User.team_id == team.id).all()
    for m in members:
        m.team_id = None
    db.delete(team)
    db.commit()
    return {"deleted": True, "id": team_id}


def _detect_circular_dependency(db: Session, user_id: str, new_manager_id: str) -> bool:
    """Walk the ancestor chain from new_manager_id upwards to reject A -> A and A -> ... -> A cycles."""
    if user_id == new_manager_id:
        return True
    visited = {user_id}
    cursor_id: Optional[str] = new_manager_id
    depth = 0
    while cursor_id and depth < 50:
        if cursor_id in visited:
            return True
        visited.add(cursor_id)
        mgr = db.get(User, cursor_id)
        if not mgr:
            break
        cursor_id = mgr.manager_id
        depth += 1
    return False


def _validate_role_hierarchy(target: User, new_manager: User) -> None:
    """Ensure the new manager holds a strictly higher reporting tier (or is a QC Lead for a QC Engineer)."""
    target_rk = _normalize_role(target.role)
    mgr_rk = _normalize_role(new_manager.role)
    # Allow QC Engineers to report to a designated QC Lead within Quality Control
    if target_rk in QC_ROLES and mgr_rk in QC_ROLES:
        return
    target_tier = _role_tier(target.role)
    manager_tier = _role_tier(new_manager.role)
    if manager_tier <= target_tier:
        target_role = target.role.value if hasattr(target.role, "value") else str(target.role)
        mgr_role = new_manager.role.value if hasattr(new_manager.role, "value") else str(new_manager.role)
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=(
                f"Invalid reporting hierarchy: {target.name} ({target_role}) cannot report to "
                f"{new_manager.name} ({mgr_role}). The new manager must have a higher role "
                "(e.g., Team Lead -> Project Manager, Employee -> Team Lead)."
            ),
        )


@router.patch("/move")
def move_user_in_hierarchy(
    payload: MoveUserPayload,
    request: Request,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_role(["admin", "hr"])),
) -> Dict[str, Any]:
    """Update a user's `manager_id` and/or `team_id` without touching project history, tasks, or QC records."""
    target = db.get(User, payload.user_id)
    if not target:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="User not found.")

    new_team_id = payload.team_id.strip() if isinstance(payload.team_id, str) else None
    if new_team_id == "":
        new_team_id = None

    new_mgr_id = (payload.new_manager_id or "").strip() or None
    if new_team_id:
        team = db.get(OrgTeam, new_team_id)
        if not team:
            raise HTTPException(status_code=404, detail="Target team not found.")
        if not new_mgr_id and team.team_lead_id:
            new_mgr_id = team.team_lead_id

    new_mgr_name: Optional[str] = None
    if new_mgr_id is not None:
        new_mgr = db.get(User, new_mgr_id)
        if not new_mgr:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Target manager not found.")
        if _detect_circular_dependency(db, target.id, new_mgr.id):
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Circular reporting hierarchy detected: a user cannot report to themselves or one of their own reports.",
            )
        _validate_role_hierarchy(target, new_mgr)
        new_mgr_name = new_mgr.name

    old_mgr_id = target.manager_id
    target.manager_id = new_mgr_id
    if payload.team_id is not None:
        target.team_id = new_team_id

    cascaded_count = 0
    if payload.cascade_team_id and payload.team_id is not None:
        direct_reports = db.query(User).filter(User.manager_id == target.id).all()
        for rep in direct_reports:
            rep.team_id = target.team_id
            cascaded_count += 1

    log_audit_event(
        db,
        current_user,
        action="hierarchy.user_moved",
        entity_type="user",
        entity_id=target.id,
        request=request,
        detail={
            "old_manager_id": old_mgr_id,
            "new_manager_id": new_mgr_id,
            "team_id": target.team_id,
            "cascaded_reports": cascaded_count,
        },
    )
    db.commit()
    db.refresh(target)

    return {
        "moved": True,
        "user_id": target.id,
        "user_name": target.name,
        "old_manager_id": old_mgr_id,
        "new_manager_id": target.manager_id,
        "new_manager_name": new_mgr_name,
        "team_id": target.team_id,
        "cascaded_reports": cascaded_count,
    }
