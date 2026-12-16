"""FastAPI-native QUADE Assist backend powering the unified QUADE AI Assistant:
- Saved conversations & message history (Neon PostgreSQL)
- Document library upload & text extraction (PDF, DOCX, XLSX, CSV, TXT)
- Role-scoped live workspace context (Admin, HR, PM, PE, TL, Engineer, QC, Client)
- Bilingual English / Tamil support + Regenerate
"""

from __future__ import annotations

import csv
import io
import os
import re
import zipfile
from datetime import date, datetime, timezone
from pathlib import PurePath
from typing import Any, Dict, List, Optional

import httpx
from fastapi import APIRouter, Depends, File, HTTPException, UploadFile, status
from pydantic import BaseModel, Field
from sqlalchemy import or_
from sqlalchemy.orm import Session

from app.api.v1.endpoints.auth import get_current_user
from app.core.database import get_db
from app.services.ai_gateway_service import process_chat
from app.models.hr_social import (
    AssistantConversation,
    AssistantDocument,
    AssistantMessage,
    AttendanceLog,
    DailyWorklog,
    LeaveRequest,
    OrgTeam,
)
from app.models.operations import WorkOrder
from app.models.project import Customer, Project
from app.models.user import User

router = APIRouter()

MAX_DOCUMENT_BYTES = 4 * 1024 * 1024
MAX_EXTRACTED_CHARS = 60_000
MAX_DOCUMENTS_PER_MESSAGE = 3
SUPPORTED_EXTENSIONS = {".pdf", ".docx", ".xlsx", ".xlsm", ".csv", ".txt", ".md"}

ROLE_GUIDANCE = {
    "admin": "Help with portfolio oversight, project health, staffing workload, deadlines, and operational reports.",
    "project_manager": "Focus on projects assigned to this manager, team workload, delivery risks, and next steps.",
    "product_engineer": "Focus on engineering delivery, work orders, review queue, and team progress.",
    "team_lead": "Focus on team tasks, blockers, overdue work orders, and daily planning.",
    "engineer": "Focus on assigned work orders, My Day tasks, morning plan, deadlines, and millwork/CAD standards.",
    "user": "Focus on assigned tasks, attendance, leave, worklogs, and daily planning.",
    "hr": "Focus on people operations, onboarding, attendance, leave approvals, teams, KPI monitoring, and HR reports.",
    "qc": "Focus on pending QC reviews, 101 checklist inspections, QC formula settings, and quality reports.",
    "client": "Focus ONLY on this client's own projects, milestones, and released deliverables. Never expose internal staff data.",
}


def _norm_role(user: User) -> str:
    raw = user.role.value if hasattr(user.role, "value") else str(user.role or "")
    key = raw.strip().lower()
    if key == "qc_reviewer":
        return "qc"
    if key == "pm":
        return "project_manager"
    return key or "engineer"


def _extract_document_text(filename: str, content: bytes) -> tuple[str, str]:
    ext = PurePath(filename or "").suffix.lower()
    if ext not in SUPPORTED_EXTENSIONS:
        raise ValueError("Upload a PDF, DOCX, Excel workbook (XLSX/XLSM), CSV, or TXT file.")
    if not content:
        raise ValueError("The selected file is empty.")
    if len(content) > MAX_DOCUMENT_BYTES:
        raise ValueError("Each document must be 4 MB or smaller.")

    if ext in {".docx", ".xlsx", ".xlsm"}:
        try:
            with zipfile.ZipFile(io.BytesIO(content)) as archive:
                entries = archive.infolist()
                if len(entries) > 5000 or sum(item.file_size for item in entries) > 50 * 1024 * 1024:
                    raise ValueError("This Office file expands beyond the supported size.")
        except ValueError:
            raise
        except zipfile.BadZipFile as exc:
            raise ValueError("This Office file could not be read.") from exc

    extracted = ""
    if ext == ".pdf":
        try:
            from pypdf import PdfReader

            reader = PdfReader(io.BytesIO(content), strict=False)
            if reader.is_encrypted and not reader.decrypt(""):
                raise ValueError("Password-protected PDFs are not supported.")
            if len(reader.pages) > 100:
                raise ValueError("PDFs must have 100 pages or fewer.")
            extracted = "\n".join(page.extract_text() or "" for page in reader.pages)
        except ValueError:
            raise
        except ImportError:
            extracted = content.decode("latin-1", errors="ignore")
        except Exception as exc:
            raise ValueError("This PDF could not be read. Try exporting it again.") from exc
    elif ext == ".docx":
        try:
            from docx import Document as DocxDocument

            document = DocxDocument(io.BytesIO(content))
            parts = [p.text for p in document.paragraphs if p.text.strip()]
            for table in document.tables:
                parts.extend(" | ".join(cell.text.strip() for cell in row.cells) for row in table.rows)
            extracted = "\n".join(parts)
        except Exception as exc:
            raise ValueError("This DOCX file could not be read.") from exc
    elif ext in {".xlsx", ".xlsm"}:
        try:
            from openpyxl import load_workbook

            wb = load_workbook(io.BytesIO(content), read_only=True, data_only=True)
            parts: List[str] = []
            for sheet in wb.worksheets[:20]:
                parts.append(f"Sheet: {sheet.title}")
                for row in sheet.iter_rows(max_row=2000, values_only=True):
                    cells = [str(v).strip() for v in row if v is not None and str(v).strip()]
                    if cells:
                        parts.append(" | ".join(cells))
                    if sum(len(x) for x in parts) >= MAX_EXTRACTED_CHARS:
                        break
            wb.close()
            extracted = "\n".join(parts)
        except Exception as exc:
            raise ValueError("This Excel workbook could not be read.") from exc
    elif ext == ".csv":
        try:
            text = content.decode("utf-8-sig", errors="replace")
            rows = csv.reader(io.StringIO(text))
            extracted = "\n".join(" | ".join(c.strip() for c in row if c.strip()) for row in rows)
        except Exception as exc:
            raise ValueError("This CSV file could not be read.") from exc
    else:
        extracted = content.decode("utf-8-sig", errors="replace")

    extracted = re.sub(r"[\x00-\x08\x0b\x0c\x0e-\x1f]", " ", extracted)
    extracted = re.sub(r"\n{3,}", "\n\n", extracted).strip()
    if not extracted:
        raise ValueError("No readable text was found in this file.")
    return ext.lstrip("."), extracted[:MAX_EXTRACTED_CHARS]


def _build_live_context(db: Session, current_user: User) -> Dict[str, Any]:
    role = _norm_role(current_user)
    today = date.today()
    ctx: Dict[str, Any] = {
        "today": today.isoformat(),
        "user_name": current_user.name,
        "role": role,
    }

    if role == "client":
        cust_ids = [
            c.id for c in db.query(Customer).filter(Customer.email == current_user.email).all()
        ]
        filters = [Project.created_by == current_user.id]
        if cust_ids:
            filters.append(Project.customer_id.in_(cust_ids))
        my_projects = (
            db.query(Project)
            .filter(or_(*filters))
            .order_by(Project.updated_at.desc())
            .limit(20)
            .all()
        )
        ctx["projects"] = [
            {
                "code": p.project_number,
                "name": p.name,
                "status": p.workflow_state or str(p.status),
                "due_date": p.due_date.isoformat() if getattr(p, "due_date", None) else None,
            }
            for p in my_projects
        ]
        return ctx

    if role == "hr":
        total_staff = db.query(User).filter(User.is_active.is_(True)).count()
        present_today = db.query(AttendanceLog).filter(AttendanceLog.date == today).count()
        pending_leaves = db.query(LeaveRequest).filter(LeaveRequest.status == "Pending").limit(10).all()
        teams = db.query(OrgTeam).filter(OrgTeam.is_active == 1).limit(20).all()
        ctx["workforce"] = {
            "total_active_employees": total_staff,
            "present_today": present_today,
            "pending_leave_approvals": len(pending_leaves),
            "teams_count": len(teams),
            "team_names": [t.name for t in teams],
        }
        return ctx

    projects = db.query(Project).order_by(Project.updated_at.desc()).limit(20).all()
    overdue_projects = [
        p
        for p in projects
        if getattr(p, "due_date", None)
        and p.due_date < today
        and str(p.status or "").lower() not in {"completed", "closed", "closeout"}
    ]
    ctx["projects_summary"] = {
        "total_visible": len(projects),
        "overdue_count": len(overdue_projects),
        "recent_projects": [
            {
                "code": p.project_number,
                "name": p.name,
                "status": p.workflow_state or str(p.status),
                "due_date": p.due_date.isoformat() if getattr(p, "due_date", None) else None,
            }
            for p in projects[:8]
        ],
    }

    wo_query = db.query(WorkOrder)
    if role == "engineer":
        wo_query = wo_query.filter(WorkOrder.assigned_engineer_id == current_user.id)
    work_orders = wo_query.order_by(WorkOrder.updated_at.desc()).limit(25).all()
    pending_qc = [
        w
        for w in work_orders
        if "qc" in str(w.status or "").lower() or str(w.qc_status or "").lower() == "pending"
    ]
    rejected_wo = [
        w
        for w in work_orders
        if "reject" in str(w.status or "").lower() or "reject" in str(w.qc_status or "").lower()
    ]
    ctx["work_orders_summary"] = {
        "total_visible": len(work_orders),
        "pending_qc_count": len(pending_qc),
        "rejected_count": len(rejected_wo),
        "top_items": [
            {
                "code": w.code or w.wo_number,
                "scope": w.room_name or w.scope or "Work Order",
                "status": w.status,
                "qc_status": w.qc_status,
            }
            for w in work_orders[:8]
        ],
    }

    today_log = (
        db.query(DailyWorklog)
        .filter(DailyWorklog.user_id == current_user.id, DailyWorklog.date == today)
        .first()
    )
    ctx["today_worklog"] = {
        "morning_plan_submitted": bool(today_log and (today_log.morning_plan or "").strip()),
        "morning_plan": (today_log.morning_plan or "")[:200] if today_log else None,
    }
    return ctx


async def _call_llm_if_configured(
    system_prompt: str,
    history: List[Dict[str, str]],
    question: str,
    regenerate: bool = False,
) -> Optional[str]:
    """Delegate to the unified AI Gateway (vLLM/Groq -> Neon AI -> OpenAI -> Ollama) with diversity sampling."""
    answer, _provider, ok, _model = await process_chat(
        question=question,
        system_prompt=system_prompt,
        history=history,
        is_technical=False,
        regenerate=regenerate,
    )
    return answer if ok and answer else None


def _grounded_fallback_answer(
    question: str,
    language: str,
    ctx: Dict[str, Any],
    attached_docs: List[AssistantDocument],
) -> str:
    q = question.lower().strip()
    role = ctx.get("role", "engineer")
    is_ta = language == "ta"

    if attached_docs:
        terms = [
            w
            for w in re.findall(r"[a-zA-Z0-9\u0B80-\u0BFF]{3,}", q)
            if w not in {"what", "about", "this", "file", "document", "summarize", "please"}
        ]
        doc_sections: List[str] = []
        for doc in attached_docs:
            lines = [ln.strip() for ln in doc.extracted_text.splitlines() if ln.strip()]
            matched = [ln for ln in lines if any(t in ln.lower() for t in terms)] if terms else []
            excerpt = "\n".join((matched[:5] if matched else lines[:5]))[:600]
            doc_sections.append(f"**{doc.filename}** ({doc.file_type.upper()}):\n> {excerpt}")
        if is_ta:
            return (
                "நீங்கள் இணைத்த ஆவணங்களிலிருந்து முக்கிய விவரங்கள்:\n\n"
                + "\n\n".join(doc_sections)
                + "\n\nமேலும் குறிப்பிட்ட கேள்வி இருந்தால் கேளுங்கள்."
            )
        return (
            "Here is what I found in your attached document(s):\n\n"
            + "\n\n".join(doc_sections)
            + "\n\nAsk a specific question about any section or metric if you want more detail."
        )

    if q in {"hi", "hello", "hey", "good morning", "good morning!", "vanakkam", "வணக்கம்"}:
        if is_ta:
            return f"வணக்கம் {ctx.get('user_name', '')}! இன்றைய திட்டங்கள், பணிகள், அல்லது ஆவணங்கள் குறித்து எதை அறிய விரும்புகிறீர்கள்?"
        return f"Hello {ctx.get('user_name', '')}! How can I help with your projects, tasks, millwork specs, or uploaded documents today?"

    if role == "client":
        projs = ctx.get("projects", [])
        if not projs:
            return (
                "உங்கள் கணக்கில் தற்போது செயலில் உள்ள திட்டங்கள் எதுவும் இல்லை. புதிய கோரிக்கையை `/dashboard/client` பக்கத்தில் சமர்ப்பிக்கலாம்."
                if is_ta
                else "You don't have any active projects linked to your account yet. You can submit a new project request from `/dashboard/client`."
            )
        lines = [
            f"- **{p['code']} — {p['name']}**: {p['status']}"
            + (f" (Due: {p['due_date']})" if p.get("due_date") else "")
            for p in projs[:6]
        ]
        if is_ta:
            return "உங்கள் திட்டங்களின் தற்போதைய நிலை:\n\n" + "\n".join(lines)
        return "Here is the latest status of your projects:\n\n" + "\n".join(lines)

    if role == "hr":
        wf = ctx.get("workforce", {})
        if is_ta:
            return (
                f"**இன்றைய HR சுருக்கம் ({ctx['today']}):**\n\n"
                f"- செயலில் உள்ள ஊழியர்கள்: **{wf.get('total_active_employees', 0)}**\n"
                f"- இன்று வருகை பதிவு செய்தவர்கள்: **{wf.get('present_today', 0)}**\n"
                f"- நிலுவையில் உள்ள விடுப்பு கோரிக்கைகள்: **{wf.get('pending_leave_approvals', 0)}**\n"
                f"- குழுக்கள்: **{wf.get('teams_count', 0)}**\n\n"
                "விடுப்பு ஒப்புதல்களுக்கு `/dashboard/hr/leave` அல்லது குழுக்களுக்கு `/dashboard/hr/teams` பக்கத்திற்குச் செல்லவும்."
            )
        return (
            f"**HR Operations Summary ({ctx['today']}):**\n\n"
            f"- Active employees: **{wf.get('total_active_employees', 0)}**\n"
            f"- Checked in today: **{wf.get('present_today', 0)}**\n"
            f"- Pending leave approvals: **{wf.get('pending_leave_approvals', 0)}**\n"
            f"- Active teams: **{wf.get('teams_count', 0)}**\n\n"
            "Next step: review pending requests in `/dashboard/hr/leave` or check attendance in `/dashboard/hr/attendance`."
        )

    ps = ctx.get("projects_summary", {})
    ws = ctx.get("work_orders_summary", {})
    wl = ctx.get("today_worklog", {})

    if "qc" in q or role == "qc":
        if is_ta:
            return (
                f"**QC மதிப்பாய்வு நிலை ({ctx['today']}):**\n\n"
                f"- QC காத்திருக்கும் பணிகள்: **{ws.get('pending_qc_count', 0)}**\n"
                f"- திருத்தம் தேவைப்படும் பணிகள்: **{ws.get('rejected_count', 0)}**\n"
                f"- மொத்த Work Orders: **{ws.get('total_visible', 0)}**\n\n"
                "மதிப்பாய்வைத் தொடங்க `/dashboard/qc?tab=queue` பக்கத்திற்குச் செல்லவும்."
            )
        return (
            f"**QC Review Summary ({ctx['today']}):**\n\n"
            f"- Pending QC reviews: **{ws.get('pending_qc_count', 0)}**\n"
            f"- Rejected / rework items: **{ws.get('rejected_count', 0)}**\n"
            f"- Total visible work orders: **{ws.get('total_visible', 0)}**\n\n"
            "Next step: open `/dashboard/qc?tab=queue` or `/dashboard/qc/formula-settings`."
        )

    proj_lines = [
        f"- **{p['code']} — {p['name']}** ({p['status']})"
        + (f" · Due {p['due_date']}" if p.get("due_date") else "")
        for p in ps.get("recent_projects", [])[:5]
    ]
    wo_lines = [
        f"- **{w['code']}** — {w['scope']} (`{w['status']}`)"
        for w in ws.get("top_items", [])[:5]
    ]

    # Intent-aware grounded answers when external LLM providers are unavailable
    if any(k in q for k in ("overdue", "late", "delay", "deadline", "due")):
        overdue_n = ps.get("overdue_count", 0)
        if is_ta:
            return (
                f"**தாமதமான திட்டங்கள் ({ctx['today']}):** தற்போது **{overdue_n}** திட்டங்கள் காலக்கெடுவைத் தாண்டியுள்ளன.\n\n"
                + ("\n".join(proj_lines) if proj_lines else "செயலில் உள்ள திட்டங்கள் இல்லை.")
            )
        return (
            f"You currently have **{overdue_n}** overdue project(s) out of **{ps.get('total_visible', 0)}** visible projects.\n\n"
            + ("**Recent Projects & Due Dates:**\n" + "\n".join(proj_lines) if proj_lines else "No active projects found.")
        )

    if any(k in q for k in ("morning plan", "worklog", "today", "plan", "next")):
        plan_status = "Submitted" if wl.get("morning_plan_submitted") else "Not submitted yet"
        plan_note = f"\n> {wl['morning_plan']}" if wl.get("morning_plan") else ""
        if is_ta:
            return (
                f"**இன்றைய திட்டமிடல் ({ctx['today']}):**\n"
                f"- Morning Plan: **{'சமர்ப்பிக்கப்பட்டது' if wl.get('morning_plan_submitted') else 'நிலுவையில் உள்ளது'}**{plan_note}\n"
                f"- திறந்த Work Orders: **{ws.get('total_visible', 0)}** (QC நிலுவை: **{ws.get('pending_qc_count', 0)}**)"
            )
        return (
            f"**Today's Focus ({ctx['today']}):**\n"
            f"- Morning Plan status: **{plan_status}**{plan_note}\n"
            f"- Active Work Orders: **{ws.get('total_visible', 0)}** ({ws.get('pending_qc_count', 0)} pending QC, {ws.get('rejected_count', 0)} needing rework)\n\n"
            + ("**Top Work Orders:**\n" + "\n".join(wo_lines[:3]) if wo_lines else "No work orders assigned yet.")
        )

    if any(k in q for k in ("work order", "wo", "task", "open work", "assigned")):
        return (
            f"**Active Work Orders ({ws.get('total_visible', 0)} visible):**\n\n"
            + ("\n".join(wo_lines) if wo_lines else "No work orders assigned yet.")
            + f"\n\nPending QC: **{ws.get('pending_qc_count', 0)}** · Rework/Rejected: **{ws.get('rejected_count', 0)}**"
        )

    if is_ta:
        return (
            f"**இன்றைய பணி சுருக்கம் ({ctx['today']}):**\n\n"
            f"- மொத்த திட்டங்கள்: **{ps.get('total_visible', 0)}** (தாமதமானவை: **{ps.get('overdue_count', 0)}**)\n"
            f"- Work Orders: **{ws.get('total_visible', 0)}** (QC நிலுவை: **{ws.get('pending_qc_count', 0)}**, திருத்தம்: **{ws.get('rejected_count', 0)}**)\n"
            f"- இன்றைய Morning Plan: **{'சமர்ப்பிக்கப்பட்டது' if wl.get('morning_plan_submitted') else 'நிலுவையில் உள்ளது'}**\n\n"
            + ("**முக்கிய திட்டங்கள்:**\n" + "\n".join(proj_lines) + "\n\n" if proj_lines else "")
            + ("**சமீபத்திய பணிகள்:**\n" + "\n".join(wo_lines) if wo_lines else "")
        )

    return (
        f"**Workspace Summary ({ctx['today']}):**\n\n"
        f"- Visible projects: **{ps.get('total_visible', 0)}** (Overdue: **{ps.get('overdue_count', 0)}**)\n"
        f"- Work orders: **{ws.get('total_visible', 0)}** (Pending QC: **{ws.get('pending_qc_count', 0)}**, Rejected: **{ws.get('rejected_count', 0)}**)\n"
        f"- Today's Morning Plan: **{'Submitted' if wl.get('morning_plan_submitted') else 'Not submitted yet'}**\n\n"
        + ("**Recent Projects:**\n" + "\n".join(proj_lines) + "\n\n" if proj_lines else "")
        + ("**Active Work Orders:**\n" + "\n".join(wo_lines) if wo_lines else "No work orders assigned yet.")
    )


class AssistantChatPayload(BaseModel):
    message: str = Field(..., min_length=1, max_length=4000)
    conversation_id: Optional[str] = None
    document_ids: List[str] = Field(default_factory=list)
    language: str = "en"
    regenerate_message_id: Optional[str] = None


class ConversationLanguagePayload(BaseModel):
    language: str = "en"


@router.get("/conversations")
def list_conversations(
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    rows = (
        db.query(AssistantConversation)
        .filter(AssistantConversation.user_id == current_user.id)
        .order_by(AssistantConversation.updated_at.desc())
        .limit(40)
        .all()
    )
    return [
        {
            "id": r.id,
            "title": r.title,
            "language": r.language,
            "updated_at": r.updated_at.isoformat() if r.updated_at else None,
        }
        for r in rows
    ]


@router.patch("/conversations/{conversation_id}")
def update_conversation_language(
    conversation_id: str,
    payload: ConversationLanguagePayload,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    conv = (
        db.query(AssistantConversation)
        .filter(AssistantConversation.id == conversation_id, AssistantConversation.user_id == current_user.id)
        .first()
    )
    if not conv:
        raise HTTPException(status_code=404, detail="Conversation not found.")
    conv.language = "ta" if payload.language == "ta" else "en"
    conv.updated_at = datetime.now(timezone.utc)
    db.commit()
    return {"id": conv.id, "language": conv.language}


@router.delete("/conversations/{conversation_id}")
def delete_conversation(
    conversation_id: str,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    conv = (
        db.query(AssistantConversation)
        .filter(AssistantConversation.id == conversation_id, AssistantConversation.user_id == current_user.id)
        .first()
    )
    if not conv:
        raise HTTPException(status_code=404, detail="Conversation not found.")
    db.delete(conv)
    db.commit()
    return {"deleted": True, "id": conversation_id}


@router.get("/conversations/{conversation_id}/messages")
def list_conversation_messages(
    conversation_id: str,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    conv = (
        db.query(AssistantConversation)
        .filter(AssistantConversation.id == conversation_id, AssistantConversation.user_id == current_user.id)
        .first()
    )
    if not conv:
        raise HTTPException(status_code=404, detail="Conversation not found.")
    msgs = (
        db.query(AssistantMessage)
        .filter(AssistantMessage.conversation_id == conv.id, AssistantMessage.user_id == current_user.id)
        .order_by(AssistantMessage.created_at.asc())
        .limit(200)
        .all()
    )
    return [
        {
            "id": m.id,
            "conversation_id": m.conversation_id,
            "role": m.role,
            "content": m.content,
            "created_at": m.created_at.isoformat() if m.created_at else None,
        }
        for m in msgs
    ]


@router.get("/documents")
def list_assistant_documents(
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    docs = (
        db.query(AssistantDocument)
        .filter(AssistantDocument.created_by == current_user.id)
        .order_by(AssistantDocument.created_at.desc())
        .limit(30)
        .all()
    )
    return [
        {
            "id": d.id,
            "filename": d.filename,
            "file_type": d.file_type,
            "created_at": d.created_at.isoformat() if d.created_at else None,
        }
        for d in docs
    ]


@router.post("/documents", status_code=status.HTTP_201_CREATED)
async def upload_assistant_document(
    file: UploadFile = File(...),
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    content = await file.read()
    try:
        file_type, extracted = _extract_document_text(file.filename or "document.txt", content)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))

    doc = AssistantDocument(
        created_by=current_user.id,
        filename=(file.filename or "document")[:255],
        file_type=file_type,
        extracted_text=extracted,
    )
    db.add(doc)
    db.commit()
    db.refresh(doc)
    return {
        "id": doc.id,
        "filename": doc.filename,
        "file_type": doc.file_type,
        "created_at": doc.created_at.isoformat() if doc.created_at else None,
    }


@router.delete("/documents/{document_id}")
def delete_assistant_document(
    document_id: str,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    doc = (
        db.query(AssistantDocument)
        .filter(AssistantDocument.id == document_id, AssistantDocument.created_by == current_user.id)
        .first()
    )
    if not doc:
        raise HTTPException(status_code=404, detail="Document not found.")
    db.delete(doc)
    db.commit()
    return {"deleted": True, "id": document_id}


@router.post("/chat")
async def chat_with_assistant(
    payload: AssistantChatPayload,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    lang = "ta" if payload.language == "ta" else "en"
    question = payload.message.strip()
    if not question:
        raise HTTPException(status_code=400, detail="Message cannot be empty.")

    if payload.conversation_id:
        conv = (
            db.query(AssistantConversation)
            .filter(
                AssistantConversation.id == payload.conversation_id,
                AssistantConversation.user_id == current_user.id,
            )
            .first()
        )
        if not conv:
            raise HTTPException(status_code=404, detail="Conversation not found.")
    else:
        conv = AssistantConversation(
            user_id=current_user.id,
            title=question[:100],
            language=lang,
        )
        db.add(conv)
        db.commit()
        db.refresh(conv)

    prior_msgs = (
        db.query(AssistantMessage)
        .filter(AssistantMessage.conversation_id == conv.id, AssistantMessage.user_id == current_user.id)
        .order_by(AssistantMessage.created_at.asc())
        .limit(20)
        .all()
    )
    history = [{"role": m.role, "content": m.content} for m in prior_msgs[-12:]]

    if not payload.regenerate_message_id:
        user_msg = AssistantMessage(
            conversation_id=conv.id,
            user_id=current_user.id,
            role="user",
            content=question,
        )
        db.add(user_msg)
        db.commit()

    attached_docs: List[AssistantDocument] = []
    if payload.document_ids:
        doc_ids = payload.document_ids[:MAX_DOCUMENTS_PER_MESSAGE]
        attached_docs = (
            db.query(AssistantDocument)
            .filter(AssistantDocument.id.in_(doc_ids), AssistantDocument.created_by == current_user.id)
            .all()
        )

    ctx = _build_live_context(db, current_user)
    role = ctx["role"]

    # Phase 20: Search Intent Detection & Tanglish Support
    from app.services.ai_gateway_service import (
        build_tanglish_or_search_fallback,
        detect_search_intent,
        detect_tanglish,
        execute_ai_search,
    )

    is_tanglish = detect_tanglish(question)
    search_intent = detect_search_intent(question)
    search_results: List[Dict[str, Any]] = []
    if search_intent:
        search_results = execute_ai_search(
            db,
            user=current_user,
            query=search_intent["query"],
            entity_hint=search_intent.get("entity_hint"),
        )

    if is_tanglish:
        lang_label = "natural, friendly Tanglish (Tamil written in English script) while keeping technical terms, codes, and statuses accurate"
    elif lang == "ta":
        lang_label = "Tamil"
    else:
        lang_label = "clear, concise English"

    doc_block = "\n".join(
        f"[Document: {d.filename}]\n{d.extracted_text[:8000]}" for d in attached_docs
    )
    search_block = (
        "\n".join(
            f"- [{r['type'].upper()}] {r['title']}"
            + (f" (Status: {r['status']})" if r.get("status") else "")
            + f" -> {r['link']}"
            for r in search_results
        )
        if search_results
        else ""
    )
    system_prompt = (
        f"You are QUADE AI, an intelligent, conversational workplace copilot inside QUADE CONNECT. "
        f"Signed-in user: {current_user.name} (verified role: {role}). "
        f"Role guidance: {ROLE_GUIDANCE.get(role, '')} "
        f"Reply in {lang_label}. Format lists and headings cleanly in Markdown.\n\n"
        f"RESPONSE QUALITY RULES:\n"
        f"- Answer the user's SPECIFIC question directly rather than dumping a generic dashboard summary.\n"
        f"- Vary your wording, opening, and structure across turns; never repeat identical sentences or re-list facts already covered in the conversation unless asked.\n"
        f"- Use conversation history to maintain context and follow-up continuity.\n"
        f"- Understand and reply in Tanglish (Tamil written in English script, e.g., 'epdi iruka', 'work order status enna') whenever the user writes in Tanglish.\n"
        f"- When matched workspace search results are provided below, summarize them clearly and tell the user they can click the links below.\n"
        f"- Ground all workspace facts strictly in the authorized live context and attached documents below. Never fabricate project numbers, deadlines, or staff records.\n"
        f"- Strictly enforce role boundaries (clients may only see their own projects).\n\n"
        f"Live context: {ctx}\n\n"
        + (f"Matched workspace search results:\n{search_block}\n\n" if search_block else "")
        + (f"Attached documents:\n{doc_block}" if doc_block else "")
    )

    answer = await _call_llm_if_configured(
        system_prompt,
        history,
        question,
        regenerate=bool(payload.regenerate_message_id),
    )
    if not answer:
        smart_fallback = build_tanglish_or_search_fallback(
            question=question,
            is_tanglish=is_tanglish,
            search_results=search_results,
            search_query=search_intent["query"] if search_intent else None,
        )
        answer = smart_fallback or _grounded_fallback_answer(question, lang, ctx, attached_docs)

    if payload.regenerate_message_id:
        existing_msg = (
            db.query(AssistantMessage)
            .filter(
                AssistantMessage.id == payload.regenerate_message_id,
                AssistantMessage.conversation_id == conv.id,
                AssistantMessage.user_id == current_user.id,
                AssistantMessage.role == "assistant",
            )
            .first()
        )
        if existing_msg:
            existing_msg.content = answer
            assistant_msg = existing_msg
        else:
            assistant_msg = AssistantMessage(
                conversation_id=conv.id,
                user_id=current_user.id,
                role="assistant",
                content=answer,
            )
            db.add(assistant_msg)
    else:
        assistant_msg = AssistantMessage(
            conversation_id=conv.id,
            user_id=current_user.id,
            role="assistant",
            content=answer,
        )
        db.add(assistant_msg)

    conv.language = lang
    conv.updated_at = datetime.now(timezone.utc)
    db.commit()
    db.refresh(assistant_msg)

    return {
        "conversation_id": conv.id,
        "language": conv.language,
        "detected_language": "tanglish" if is_tanglish else conv.language,
        "search_results": search_results,
        "message": {
            "id": assistant_msg.id,
            "conversation_id": conv.id,
            "role": "assistant",
            "content": assistant_msg.content,
            "created_at": assistant_msg.created_at.isoformat() if assistant_msg.created_at else None,
        },
    }
