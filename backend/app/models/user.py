import uuid
from datetime import datetime, timezone
import enum
from sqlalchemy import Column, String, Boolean, DateTime, Enum, ForeignKey, Integer, Text
from sqlalchemy.orm import relationship
from app.core.database import Base

class UserRole(str, enum.Enum):
    ADMIN = "ADMIN"
    CLIENT = "CLIENT"
    USER = "USER"
    PROJECT_MANAGER = "PROJECT_MANAGER"
    OPERATIONS_HEAD = "OPERATIONS_HEAD"
    ENGINEER = "ENGINEER"
    QC_REVIEWER = "QC_REVIEWER"
    FIELD = "FIELD"
    FINANCE = "FINANCE"
    # Stage 2 roles (database.sql: sales | product_engineer | team_lead | hr)
    PRODUCT_ENGINEER = "PRODUCT_ENGINEER"
    TEAM_LEAD = "TEAM_LEAD"
    SALES = "SALES"
    HR = "HR"

class User(Base):
    __tablename__ = "users"

    id = Column(String(36), primary_key=True, default=lambda: str(uuid.uuid4()))
    name = Column(String(255), nullable=False)
    email = Column(String(255), unique=True, index=True, nullable=False)
    phone = Column(String(50), unique=True, index=True, nullable=False)
    password_hash = Column(String(255), nullable=False)
    role = Column(Enum(UserRole), default=UserRole.USER, nullable=False)
    organization_id = Column(String(36), nullable=True, index=True)
    is_verified = Column(Boolean, default=False, nullable=False)
    is_active = Column(Boolean, default=True, nullable=False)
    must_change_password = Column(Boolean, default=False, nullable=False)
    error_count = Column(Integer, default=0, nullable=False)
    bio = Column(Text, nullable=True)
    avatar_url = Column(String(512), nullable=True)
    date_of_birth = Column(String(32), nullable=True)
    city = Column(String(120), nullable=True)
    employee_code = Column(String(64), nullable=True)
    department = Column(String(120), nullable=True)
    designation = Column(String(120), nullable=True)
    manager_id = Column(String(36), ForeignKey("users.id", ondelete="SET NULL"), nullable=True, index=True)
    team_id = Column(String(36), nullable=True, index=True)
    created_at = Column(DateTime, default=lambda: datetime.now(timezone.utc))
    updated_at = Column(DateTime, default=lambda: datetime.now(timezone.utc), onupdate=lambda: datetime.now(timezone.utc))

    manager = relationship(
        "User",
        remote_side=[id],
        foreign_keys=[manager_id],
        backref="direct_reports",
    )
    team = relationship(
        "OrgTeam",
        primaryjoin="foreign(User.team_id) == OrgTeam.id",
        viewonly=True,
    )

