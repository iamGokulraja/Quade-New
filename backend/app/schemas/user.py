from typing import List, Optional
from datetime import datetime
from pydantic import BaseModel, ConfigDict, field_validator
from app.models.user import UserRole

class UserBase(BaseModel):
    name: str
    email: str
    phone: str
    role: UserRole = UserRole.USER

class UserCreate(UserBase):
    password: str

class UserResponse(UserBase):
    id: str
    is_verified: bool
    must_change_password: bool = False
    bio: Optional[str] = None
    avatar_url: Optional[str] = None
    date_of_birth: Optional[str] = None
    city: Optional[str] = None
    employee_code: Optional[str] = None
    department: Optional[str] = None
    designation: Optional[str] = None
    roles: List[str] = []
    created_at: Optional[datetime] = None

    @field_validator("roles", mode="before")
    @classmethod
    def _coerce_roles(cls, v):
        return v if isinstance(v, list) else []

    model_config = ConfigDict(from_attributes=True)
