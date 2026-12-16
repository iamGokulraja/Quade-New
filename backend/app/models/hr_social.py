"""
Phase 1 Re-Platforming: HR & Social Collaboration SQLAlchemy Models (FastAPI + Neon PostgreSQL).
All primary keys are String(36) UUIDs linked to `users.id` on Neon PostgreSQL / SQLite.
"""

import uuid
from datetime import datetime, timezone

from sqlalchemy import Boolean, Column, Date, DateTime, Float, ForeignKey, Integer, String, Text, UniqueConstraint

from app.core.database import Base


def _uuid() -> str:
    return str(uuid.uuid4())


def _now() -> datetime:
    return datetime.now(timezone.utc)


class AttendanceLog(Base):
    __tablename__ = "attendance_logs"

    id = Column(String(36), primary_key=True, default=_uuid)
    user_id = Column(String(36), ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True)
    date = Column(Date, nullable=False, index=True)
    check_in_time = Column(DateTime, nullable=True)
    check_in_lat = Column(Float, nullable=True)
    check_in_lng = Column(Float, nullable=True)
    check_in_location = Column(String(255), nullable=True)
    check_out_time = Column(DateTime, nullable=True)
    check_out_lat = Column(Float, nullable=True)
    check_out_lng = Column(Float, nullable=True)
    check_out_location = Column(String(255), nullable=True)
    status = Column(String(32), nullable=False, default="present", index=True)  # present, late, on_leave
    total_hours = Column(Float, nullable=False, default=0.0)
    created_at = Column(DateTime, default=_now, nullable=False)


class LeaveRequest(Base):
    __tablename__ = "leave_requests"

    id = Column(String(36), primary_key=True, default=_uuid)
    user_id = Column(String(36), ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True)
    leave_type = Column(String(64), nullable=False, default="Casual")
    start_date = Column(Date, nullable=False, index=True)
    end_date = Column(Date, nullable=False)
    reason = Column(Text, nullable=False)
    status = Column(String(32), nullable=False, default="pending", index=True)  # pending, approved, rejected
    approved_by = Column(String(36), ForeignKey("users.id", ondelete="SET NULL"), nullable=True)
    created_at = Column(DateTime, default=_now, nullable=False)


class DailyWorklog(Base):
    __tablename__ = "daily_worklogs"

    id = Column(String(36), primary_key=True, default=_uuid)
    user_id = Column(String(36), ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True)
    date = Column(Date, nullable=False, index=True)
    morning_plan = Column(Text, nullable=True)
    eod_pulse = Column(Text, nullable=True)
    created_at = Column(DateTime, default=_now, nullable=False)
    updated_at = Column(DateTime, default=_now, onupdate=_now, nullable=False)


class SpotlightPost(Base):
    __tablename__ = "spotlight_posts"

    id = Column(String(36), primary_key=True, default=_uuid)
    author_id = Column(String(36), ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True)
    category = Column(String(80), nullable=False, default="General Updates", index=True)
    content = Column(Text, nullable=False, default="")
    image_url = Column(String(512), nullable=True)
    image_urls = Column(Text, nullable=True)  # JSON array of S3/media URLs (max 10)
    created_at = Column(DateTime, default=_now, nullable=False)
    updated_at = Column(DateTime, default=_now, onupdate=_now, nullable=True)


class SpotlightLike(Base):
    __tablename__ = "spotlight_likes"
    __table_args__ = (
        UniqueConstraint("post_id", "user_id", name="uq_spotlight_like_post_user"),
    )

    id = Column(String(36), primary_key=True, default=_uuid)
    post_id = Column(String(36), ForeignKey("spotlight_posts.id", ondelete="CASCADE"), nullable=False, index=True)
    user_id = Column(String(36), ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True)
    created_at = Column(DateTime, default=_now, nullable=False)


class SpotlightComment(Base):
    __tablename__ = "spotlight_comments"

    id = Column(String(36), primary_key=True, default=_uuid)
    post_id = Column(String(36), ForeignKey("spotlight_posts.id", ondelete="CASCADE"), nullable=False, index=True)
    user_id = Column(String(36), ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True)
    parent_id = Column(String(36), ForeignKey("spotlight_comments.id", ondelete="CASCADE"), nullable=True, index=True)
    content = Column(Text, nullable=False)
    created_at = Column(DateTime, default=_now, nullable=False)
    updated_at = Column(DateTime, default=_now, onupdate=_now, nullable=False)


class Moment(Base):
    __tablename__ = "moments"

    id = Column(String(36), primary_key=True, default=_uuid)
    user_id = Column(String(36), ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True)
    category = Column(String(80), nullable=False, default="Team Moments", index=True)
    caption = Column(Text, nullable=False)
    image_url = Column(String(512), nullable=True)
    created_at = Column(DateTime, default=_now, nullable=False)


class KpiScore(Base):
    __tablename__ = "kpi_scores"

    id = Column(String(36), primary_key=True, default=_uuid)
    user_id = Column(String(36), ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True)
    month = Column(Integer, nullable=False, index=True)
    year = Column(Integer, nullable=False, index=True)
    attendance_score = Column(Float, nullable=False, default=0.0)
    on_time_score = Column(Float, nullable=False, default=0.0)
    task_score = Column(Float, nullable=False, default=0.0)
    qc_score = Column(Float, nullable=False, default=0.0)
    ownership_score = Column(Float, nullable=False, default=0.0)
    overall_score = Column(Float, nullable=False, default=0.0)
    is_locked = Column(Boolean, nullable=False, default=True, server_default="1")
    cached_payload_json = Column(Text, nullable=True)
    updated_at = Column(DateTime, default=_now, onupdate=_now, nullable=True)
    created_at = Column(DateTime, default=_now, nullable=False)


class TeamMessage(Base):
    __tablename__ = "team_messages"

    id = Column(String(36), primary_key=True, default=_uuid)
    sender_id = Column(String(36), ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True)
    receiver_id = Column(String(36), ForeignKey("users.id", ondelete="SET NULL"), nullable=True, index=True)
    group_id = Column(String(80), nullable=True, index=True)
    message = Column(Text, nullable=False)
    created_at = Column(DateTime, default=_now, nullable=False, index=True)


class OrgTeam(Base):
    __tablename__ = "org_teams"

    id = Column(String(36), primary_key=True, default=_uuid)
    name = Column(String(120), nullable=False)
    team_lead_id = Column(String(36), ForeignKey("users.id", ondelete="SET NULL"), nullable=True, index=True)
    organization_id = Column(String(36), nullable=True, index=True)
    is_active = Column(Integer, nullable=False, default=1)
    created_at = Column(DateTime, default=_now, nullable=False)


class PublicHoliday(Base):
    __tablename__ = "public_holidays"

    id = Column(String(36), primary_key=True, default=_uuid)
    name = Column(String(160), nullable=False)
    date = Column(Date, nullable=False, index=True)
    description = Column(Text, nullable=True)
    organization_id = Column(String(36), nullable=True, index=True)
    created_by = Column(String(36), ForeignKey("users.id", ondelete="SET NULL"), nullable=True)
    created_at = Column(DateTime, default=_now, nullable=False)


class KpiSettings(Base):
    __tablename__ = "kpi_settings"

    id = Column(String(36), primary_key=True, default=_uuid)
    organization_id = Column(String(36), nullable=True, unique=True, index=True)
    attendance_weight = Column(Float, nullable=False, default=15.0)
    on_time_weight = Column(Float, nullable=False, default=10.0)
    task_delivery_weight = Column(Float, nullable=False, default=30.0)
    qc_quality_weight = Column(Float, nullable=False, default=25.0)
    ownership_weight = Column(Float, nullable=False, default=20.0)
    late_cutoff_time = Column(String(5), nullable=False, default="08:30")
    grace_minutes = Column(Integer, nullable=False, default=0)
    working_days_mode = Column(String(16), nullable=False, default="mon_fri")
    worklog_points = Column(Float, nullable=False, default=0.5)
    rework_penalty_points = Column(Float, nullable=False, default=2.0)
    grade_a_plus_min = Column(Float, nullable=False, default=95.0)
    grade_a_min = Column(Float, nullable=False, default=85.0)
    grade_b_min = Column(Float, nullable=False, default=70.0)
    grade_c_min = Column(Float, nullable=False, default=50.0)
    performance_excellent_min = Column(Float, nullable=False, default=90.0)
    performance_good_min = Column(Float, nullable=False, default=75.0)
    performance_average_min = Column(Float, nullable=False, default=60.0)
    performance_at_risk_min = Column(Float, nullable=False, default=40.0)
    updated_by = Column(String(36), ForeignKey("users.id", ondelete="SET NULL"), nullable=True)
    updated_at = Column(DateTime, default=_now, onupdate=_now, nullable=False)


class QcFormulaSettings(Base):
    __tablename__ = "qc_formula_settings"

    id = Column(String(36), primary_key=True, default=_uuid)
    organization_id = Column(String(36), nullable=True, unique=True, index=True)
    name = Column(String(160), nullable=False, default="QUADE QC Formula v1")
    basic_categories_json = Column(
        Text,
        nullable=False,
        default='["rfi_conflict_errors","drawing_mismatch_errors"]',
    )
    basic_weight = Column(Float, nullable=False, default=1.0)
    critical_weight = Column(Float, nullable=False, default=3.0)
    density_method = Column(String(32), nullable=False, default="standard")
    density_scale_max = Column(Float, nullable=False, default=4.0)
    decimal_precision = Column(Integer, nullable=False, default=2)
    a_plus_max = Column(Float, nullable=False, default=0.5)
    a_max = Column(Float, nullable=False, default=1.0)
    b_max = Column(Float, nullable=False, default=2.0)
    c_max = Column(Float, nullable=False, default=4.0)
    grade_score_map_json = Column(
        Text,
        nullable=False,
        default='{"A+":100,"A":90,"B":75,"C":55,"D":35}',
    )
    project_agg_method = Column(String(32), nullable=False, default="equal_average")
    revision_month_rule = Column(String(32), nullable=False, default="latest_approved")
    reason = Column(Text, nullable=True)
    updated_by = Column(String(36), ForeignKey("users.id", ondelete="SET NULL"), nullable=True)
    updated_at = Column(DateTime, default=_now, onupdate=_now, nullable=False)


class AssistantConversation(Base):
    __tablename__ = "assistant_conversations"

    id = Column(String(36), primary_key=True, default=_uuid)
    user_id = Column(String(36), ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True)
    title = Column(String(160), nullable=False, default="New chat")
    language = Column(String(8), nullable=False, default="en")
    created_at = Column(DateTime, default=_now, nullable=False)
    updated_at = Column(DateTime, default=_now, onupdate=_now, nullable=False)


class AssistantMessage(Base):
    __tablename__ = "assistant_messages"

    id = Column(String(36), primary_key=True, default=_uuid)
    conversation_id = Column(
        String(36), ForeignKey("assistant_conversations.id", ondelete="CASCADE"), nullable=False, index=True
    )
    user_id = Column(String(36), ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True)
    role = Column(String(16), nullable=False)  # "user" | "assistant"
    content = Column(Text, nullable=False)
    created_at = Column(DateTime, default=_now, nullable=False)


class AssistantDocument(Base):
    __tablename__ = "assistant_documents"

    id = Column(String(36), primary_key=True, default=_uuid)
    created_by = Column(String(36), ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True)
    filename = Column(String(255), nullable=False)
    file_type = Column(String(16), nullable=False)
    extracted_text = Column(Text, nullable=False)
    created_at = Column(DateTime, default=_now, nullable=False)


class WorklogPlan(Base):
    __tablename__ = "worklog_plans"
    __table_args__ = (
        UniqueConstraint("user_id", "plan_date", name="uq_worklog_plan_user_date"),
    )

    id = Column(String(36), primary_key=True, default=_uuid)
    user_id = Column(String(36), ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True)
    plan_date = Column(Date, nullable=False, index=True)
    status = Column(String(20), nullable=False, default="draft")  # draft | submitted
    rows_json = Column(Text, nullable=False, default="[]")
    energy = Column(String(24), nullable=True)  # energized | steady | stretched | drained
    submitted_at = Column(DateTime, nullable=True)
    pulse_sent_at = Column(DateTime, nullable=True)
    ack_by = Column(String(36), ForeignKey("users.id", ondelete="SET NULL"), nullable=True)
    ack_at = Column(DateTime, nullable=True)
    ack_comment = Column(String(240), nullable=True)
    created_at = Column(DateTime, default=_now, nullable=False)
    updated_at = Column(DateTime, default=_now, onupdate=_now, nullable=False)


class PmWorklogEntry(Base):
    __tablename__ = "pm_worklog_entries"

    id = Column(String(36), primary_key=True, default=_uuid)
    user_id = Column(String(36), ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True)
    work_date = Column(Date, nullable=False, index=True)
    project_id = Column(String(36), ForeignKey("projects.id", ondelete="SET NULL"), nullable=True, index=True)
    project_name = Column(String(200), nullable=True)
    activity = Column(String(200), nullable=False)
    description = Column(Text, nullable=False)
    estimated_hours = Column(Float, nullable=False, default=1.0)
    actual_hours = Column(Float, nullable=False, default=0.0)
    status = Column(String(24), nullable=False, default="planned")  # planned | in_progress | completed | blocked
    blockers = Column(Text, nullable=True)
    created_at = Column(DateTime, default=_now, nullable=False)
    updated_at = Column(DateTime, default=_now, onupdate=_now, nullable=False)
