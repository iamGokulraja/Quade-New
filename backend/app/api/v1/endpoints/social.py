"""
Phase 9: Advanced Spotlight & Social Collaboration Router (FastAPI + Neon PostgreSQL + AWS S3).
Strict 3-Zone S3 Isolation: Spotlight media lives under `spotlight/`, Moments under `moments/`.

Endpoints:
  - GET    /api/v1/social/storage-zones
  - POST   /api/v1/social/upload-url
  - POST   /api/v1/social/upload
  - GET    /api/v1/social/spotlight/files
  - DELETE /api/v1/social/spotlight/files
  - GET    /api/v1/social/spotlight                     (pagination, search, category, author, date range, sort)
  - POST   /api/v1/social/spotlight                     (up to 10 image_urls)
  - PATCH  /api/v1/social/spotlight/{post_id}           (edit own post, or Admin/HR)
  - DELETE /api/v1/social/spotlight/{post_id}           (delete post + S3 cleanup)
  - POST   /api/v1/social/spotlight/{post_id}/like      (toggle like/unlike + SPOTLIGHT_MENTION notification)
  - GET    /api/v1/social/spotlight/{post_id}/likes     (list likers)
  - GET    /api/v1/social/spotlight/{post_id}/comments  (threaded comments)
  - POST   /api/v1/social/spotlight/{post_id}/comments  (add comment/reply + SPOTLIGHT_COMMENT notification)
  - PATCH  /api/v1/social/spotlight/comments/{comment_id}
  - DELETE /api/v1/social/spotlight/comments/{comment_id}
  - POST   /api/v1/social/moments
  - GET    /api/v1/social/moments
"""

import json
import os
import uuid
from datetime import date as date_type, datetime, timezone
from pathlib import Path
from typing import Any, Dict, List, Optional
from urllib.parse import urlparse

from fastapi import APIRouter, Depends, File, Form, HTTPException, Query, UploadFile, status
from fastapi.responses import FileResponse
from pydantic import BaseModel, Field
from sqlalchemy import func
from sqlalchemy.orm import Session

from app.api.v1.endpoints.auth import get_current_user
from app.dependencies.auth import require_internal_user
from app.api.v1.endpoints.notifications import create_unified_notification
from app.core.database import get_db
from app.dependencies.auth import _normalize_role
from app.models.hr_social import Moment, SpotlightComment, SpotlightLike, SpotlightPost
from app.models.user import User, UserRole
from app.services.s3_service import (
    S3_ZONE_CLIENT_INPUTS,
    S3_ZONE_ENGINEER_SUBMITTALS,
    S3_ZONE_MOMENTS,
    S3_ZONE_SPOTLIGHT,
    UPLOAD_EXPIRES_SECONDS,
    _clean_segment,
    _get_s3_config,
    build_moments_s3_key,
    build_spotlight_s3_key,
    generate_presigned_download_url,
    get_s3_client,
)

router = APIRouter(prefix="/social", tags=["Social Collaboration (Spotlight & Moments)"])

BASE_LOCAL_UPLOADS = Path("/tmp/uploads") if os.getenv("VERCEL") else (Path(__file__).resolve().parents[4] / "uploads")
LOCAL_SPOTLIGHT_DIR = BASE_LOCAL_UPLOADS / S3_ZONE_SPOTLIGHT
LOCAL_MOMENTS_DIR = BASE_LOCAL_UPLOADS / S3_ZONE_MOMENTS
ALLOWED_IMAGE_TYPES = {"image/jpeg", "image/png", "image/webp", "image/gif"}
MAX_SPOTLIGHT_IMAGES = 10
ADMIN_HR_ROLES = {"admin", "hr"}


class SocialPresignPayload(BaseModel):
    file_name: str = Field(..., min_length=1, max_length=255)
    content_type: str = Field(default="image/png", max_length=120)
    scope: str = Field(default="spotlight", max_length=32)
    category: str = Field(default="general", max_length=80)


class SpotlightCreatePayload(BaseModel):
    category: str = Field(default="General Updates", max_length=80)
    content: str = Field(default="", max_length=4000)
    image_url: Optional[str] = Field(default=None, max_length=1024)
    image_urls: Optional[List[str]] = None


class SpotlightUpdatePayload(BaseModel):
    category: Optional[str] = Field(default=None, max_length=80)
    content: Optional[str] = Field(default=None, max_length=4000)


class CommentCreatePayload(BaseModel):
    content: str = Field(..., min_length=1, max_length=2000)
    parent_id: Optional[str] = None


class CommentUpdatePayload(BaseModel):
    content: str = Field(..., min_length=1, max_length=2000)


class MomentCreatePayload(BaseModel):
    category: str = Field(default="Team Moments", max_length=80)
    caption: str = Field(..., min_length=2, max_length=2000)
    image_url: Optional[str] = Field(default=None, max_length=1024)


def _has_real_s3(cfg: Dict[str, Optional[str]]) -> bool:
    ak = cfg.get("access_key") or ""
    return bool(ak) and "EXAMPLE" not in ak


def _parse_image_urls(post: SpotlightPost) -> List[str]:
    urls: List[str] = []
    if post.image_urls:
        try:
            parsed = json.loads(post.image_urls)
            if isinstance(parsed, list):
                urls = [str(u).strip() for u in parsed if u and str(u).strip()]
        except Exception:
            pass
    if not urls and post.image_url:
        urls = [post.image_url]
    return urls


def _extract_spotlight_s3_key(url_or_key: str) -> Optional[str]:
    if not url_or_key:
        return None
    raw = url_or_key.strip()
    if raw.startswith(f"{S3_ZONE_SPOTLIGHT}/"):
        return raw
    parsed = urlparse(raw)
    path = (parsed.path or "").lstrip("/")
    idx = path.find(f"{S3_ZONE_SPOTLIGHT}/")
    if idx >= 0:
        return path[idx:]
    return None


def _delete_spotlight_media_urls(urls: List[str]) -> None:
    """Best-effort delete Spotlight post images from S3 (`spotlight/`) or local fallback."""
    cfg = _get_s3_config()
    use_s3 = _has_real_s3(cfg)
    s3 = get_s3_client() if use_s3 else None
    bucket = cfg.get("bucket") or "quade-dev-files"

    for u in urls:
        key = _extract_spotlight_s3_key(u)
        if key and s3:
            try:
                s3.delete_object(Bucket=bucket, Key=key)
            except Exception:
                pass
        if "/api/v1/social/media/spotlight/" in u:
            fname = os.path.basename(urlparse(u).path)
            local_path = LOCAL_SPOTLIGHT_DIR / fname
            if local_path.exists() and local_path.is_file():
                try:
                    local_path.unlink()
                except Exception:
                    pass


def _serialize_post(
    post: SpotlightPost,
    author: User,
    *,
    likes_count: int,
    comments_count: int,
    liked_by_me: bool,
    current_user: User,
) -> Dict[str, Any]:
    urls = _parse_image_urls(post)
    role_key = _normalize_role(current_user.role)
    return {
        "id": post.id,
        "author_id": post.author_id,
        "author_name": author.name,
        "author_role": getattr(author.role, "value", str(author.role)),
        "author_avatar": getattr(author, "avatar_url", None),
        "category": post.category,
        "content": post.content,
        "image_url": urls[0] if urls else None,
        "image_urls": urls,
        "likes_count": likes_count,
        "comments_count": comments_count,
        "liked_by_me": liked_by_me,
        "can_edit": post.author_id == current_user.id or role_key in ADMIN_HR_ROLES,
        "created_at": post.created_at.isoformat() if post.created_at else None,
        "updated_at": post.updated_at.isoformat() if post.updated_at else None,
    }


@router.get("/storage-zones")
def get_storage_zones(current_user: User = Depends(get_current_user)) -> Dict[str, Any]:
    cfg = _get_s3_config()
    return {
        "bucket": cfg.get("bucket") or "quade-dev-files",
        "s3_connected": _has_real_s3(cfg),
        "zones": [
            {
                "id": "client_inputs",
                "label": "Client Input Files",
                "s3_prefix": f"{S3_ZONE_CLIENT_INPUTS}/",
                "isolated": True,
                "description": "Dedicated location for Client Intake & reference documents only.",
            },
            {
                "id": "engineer_submittals",
                "label": "Engineer Submittals",
                "s3_prefix": f"{S3_ZONE_ENGINEER_SUBMITTALS}/",
                "isolated": True,
                "description": "Dedicated location for Engineer shop drawings & WBS submittals only.",
            },
            {
                "id": "spotlight",
                "label": "Spotlight Media Folder",
                "s3_prefix": f"{S3_ZONE_SPOTLIGHT}/",
                "isolated": True,
                "description": "Dedicated location for Company Spotlight photos & media assets only.",
            },
        ],
    }


@router.post("/upload-url")
def create_social_presigned_upload_url(
    payload: SocialPresignPayload,
    current_user: User = Depends(get_current_user),
) -> Dict[str, Any]:
    scope = "moments" if (payload.scope or "").strip().lower() == "moments" else "spotlight"
    safe_file = _clean_segment(os.path.basename(payload.file_name), "image.png")
    unique_file = f"{uuid.uuid4().hex[:10]}_{safe_file}"

    if scope == "moments":
        s3_key = build_moments_s3_key(file_name=unique_file, user_id=current_user.id)
    else:
        s3_key = build_spotlight_s3_key(
            file_name=unique_file,
            user_id=current_user.id,
            category=payload.category or "general",
        )

    cfg = _get_s3_config()
    bucket = cfg["bucket"] or "quade-dev-files"
    content_type = payload.content_type or "image/png"

    s3 = get_s3_client()
    upload_url = s3.generate_presigned_url(
        ClientMethod="put_object",
        Params={"Bucket": bucket, "Key": s3_key, "ContentType": content_type},
        ExpiresIn=UPLOAD_EXPIRES_SECONDS,
    )
    view_url = str(generate_presigned_download_url(s3_key, expires_in=3600))
    return {
        "upload_url": upload_url,
        "image_url": view_url,
        "s3_key": s3_key,
        "zone": S3_ZONE_MOMENTS if scope == "moments" else S3_ZONE_SPOTLIGHT,
        "bucket": bucket,
        "content_type": content_type,
        "expires_in": UPLOAD_EXPIRES_SECONDS,
    }


@router.post("/upload", status_code=status.HTTP_201_CREATED)
async def upload_social_image(
    file: UploadFile = File(...),
    scope: str = Form(default="spotlight"),
    category: str = Form(default="general"),
    current_user: User = Depends(get_current_user),
) -> Dict[str, Any]:
    content_type = (file.content_type or "image/png").lower()
    if content_type not in ALLOWED_IMAGE_TYPES:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Only JPEG, PNG, WEBP, and GIF images are supported.",
        )
    data = await file.read()
    if len(data) > 5 * 1024 * 1024:
        raise HTTPException(status_code=400, detail="Image size exceeds 5 MB limit.")

    clean_scope = "moments" if scope.strip().lower() == "moments" else "spotlight"
    safe_name = _clean_segment(os.path.basename(file.filename or "photo.png"), "photo.png")
    unique_name = f"{uuid.uuid4().hex[:10]}_{safe_name}"

    if clean_scope == "moments":
        s3_key = build_moments_s3_key(file_name=unique_name, user_id=current_user.id)
        local_dir = LOCAL_MOMENTS_DIR
    else:
        s3_key = build_spotlight_s3_key(
            file_name=unique_name,
            user_id=current_user.id,
            category=category or "general",
        )
        local_dir = LOCAL_SPOTLIGHT_DIR

    cfg = _get_s3_config()
    if _has_real_s3(cfg):
        try:
            s3 = get_s3_client()
            bucket = cfg["bucket"] or "quade-dev-files"
            s3.put_object(Bucket=bucket, Key=s3_key, Body=data, ContentType=content_type)
            view_url = str(generate_presigned_download_url(s3_key, expires_in=86400))
            return {"image_url": view_url, "s3_key": s3_key, "zone": clean_scope, "storage": "s3"}
        except Exception:
            pass

    local_dir.mkdir(parents=True, exist_ok=True)
    local_path = local_dir / unique_name
    local_path.write_bytes(data)
    return {
        "image_url": f"/api/v1/social/media/{clean_scope}/{unique_name}",
        "s3_key": s3_key,
        "zone": clean_scope,
        "storage": "local",
    }


@router.get("/media/{scope}/{filename}")
def serve_scoped_social_media(scope: str, filename: str):
    clean_scope = "moments" if scope == "moments" else "spotlight"
    safe = os.path.basename(filename)
    base = LOCAL_MOMENTS_DIR if clean_scope == "moments" else LOCAL_SPOTLIGHT_DIR
    path = base / safe
    if not path.exists():
        raise HTTPException(status_code=404, detail="Media file not found.")
    return FileResponse(path)


@router.get("/spotlight/files")
def list_spotlight_folder_files(current_user: User = Depends(get_current_user)) -> Dict[str, Any]:
    files: List[Dict[str, Any]] = []
    cfg = _get_s3_config()
    seen_keys = set()

    if _has_real_s3(cfg):
        try:
            s3 = get_s3_client()
            bucket = cfg["bucket"] or "quade-dev-files"
            resp = s3.list_objects_v2(Bucket=bucket, Prefix=f"{S3_ZONE_SPOTLIGHT}/", MaxKeys=200)
            for obj in resp.get("Contents", []):
                key = obj["Key"]
                if key.endswith("/"):
                    continue
                seen_keys.add(key)
                parts = key.split("/")
                cat = parts[1] if len(parts) > 2 else "general"
                files.append(
                    {
                        "s3_key": key,
                        "file_name": os.path.basename(key),
                        "category": cat,
                        "size_bytes": obj.get("Size", 0),
                        "last_modified": obj["LastModified"].isoformat() if obj.get("LastModified") else None,
                        "preview_url": str(generate_presigned_download_url(key, expires_in=3600)),
                        "storage": "s3",
                    }
                )
        except Exception:
            pass

    if LOCAL_SPOTLIGHT_DIR.exists():
        for p in sorted(LOCAL_SPOTLIGHT_DIR.iterdir(), key=lambda x: x.stat().st_mtime, reverse=True):
            if not p.is_file():
                continue
            key = f"{S3_ZONE_SPOTLIGHT}/local/{p.name}"
            if key in seen_keys:
                continue
            st = p.stat()
            files.append(
                {
                    "s3_key": key,
                    "file_name": p.name,
                    "category": "spotlight",
                    "size_bytes": st.st_size,
                    "last_modified": datetime.fromtimestamp(st.st_mtime, tz=timezone.utc).isoformat(),
                    "preview_url": f"/api/v1/social/media/spotlight/{p.name}",
                    "storage": "local",
                }
            )

    return {"zone": S3_ZONE_SPOTLIGHT, "s3_prefix": f"{S3_ZONE_SPOTLIGHT}/", "total": len(files), "items": files}


@router.delete("/spotlight/files")
def delete_spotlight_folder_file(
    s3_key: str = Query(..., min_length=5),
    current_user: User = Depends(get_current_user),
) -> Dict[str, Any]:
    clean_key = s3_key.strip().lstrip("/")
    if not clean_key.startswith(f"{S3_ZONE_SPOTLIGHT}/"):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Access denied: only files inside the dedicated 'spotlight/' folder can be managed here.",
        )

    deleted = False
    cfg = _get_s3_config()
    if _has_real_s3(cfg):
        try:
            s3 = get_s3_client()
            bucket = cfg["bucket"] or "quade-dev-files"
            s3.delete_object(Bucket=bucket, Key=clean_key)
            deleted = True
        except Exception:
            pass

    local_candidate = LOCAL_SPOTLIGHT_DIR / os.path.basename(clean_key)
    if local_candidate.exists() and local_candidate.is_file():
        local_candidate.unlink()
        deleted = True

    if not deleted:
        raise HTTPException(status_code=404, detail="Spotlight file not found.")

    return {"deleted": True, "s3_key": clean_key, "zone": S3_ZONE_SPOTLIGHT}


# ── ADVANCED SPOTLIGHT POSTS, LIKES & THREADED COMMENTS ──────────────────────

@router.post("/spotlight", status_code=status.HTTP_201_CREATED)
def create_spotlight_post(
    payload: SpotlightCreatePayload,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
) -> Dict[str, Any]:
    raw_urls = [u.strip() for u in (payload.image_urls or []) if u and u.strip()]
    if not raw_urls and payload.image_url and payload.image_url.strip():
        raw_urls = [payload.image_url.strip()]

    if len(raw_urls) > MAX_SPOTLIGHT_IMAGES:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Maximum {MAX_SPOTLIGHT_IMAGES} images allowed per Spotlight post.",
        )

    content = (payload.content or "").strip()
    if not content and not raw_urls:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Provide post content or at least one image.",
        )

    post = SpotlightPost(
        author_id=current_user.id,
        category=payload.category.strip() or "General Updates",
        content=content,
        image_url=raw_urls[0] if raw_urls else None,
        image_urls=json.dumps(raw_urls) if raw_urls else None,
    )
    db.add(post)
    db.flush()

    peers_q = db.query(User).filter(
        User.is_active == True,  # noqa: E712
        User.id != current_user.id,
        User.role != UserRole.CLIENT,
    )
    if current_user.organization_id:
        peers_q = peers_q.filter(User.organization_id == current_user.organization_id)
    for peer in peers_q.limit(25).all():
        create_unified_notification(
            db,
            user_id=peer.id,
            notif_type="SPOTLIGHT_MENTION",
            title=f"New Spotlight ({post.category}) by {current_user.name}",
            message=(post.content or "Shared new photos")[:180],
            entity_type="spotlight_post",
            entity_id=post.id,
            action_url="/dashboard/collaboration/spotlight",
        )
    db.commit()
    db.refresh(post)
    return _serialize_post(
        post,
        current_user,
        likes_count=0,
        comments_count=0,
        liked_by_me=False,
        current_user=current_user,
    )


@router.get("/spotlight")
def list_spotlight_posts(
    skip: int = Query(default=0, ge=0),
    limit: int = Query(default=10, ge=1, le=50),
    category: Optional[str] = Query(default=None),
    q: Optional[str] = Query(default=None),
    author_id: Optional[str] = Query(default=None),
    date_from: Optional[date_type] = Query(default=None),
    date_to: Optional[date_type] = Query(default=None),
    sort: str = Query(default="newest"),
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
) -> Dict[str, Any]:
    query = db.query(SpotlightPost, User).join(User, User.id == SpotlightPost.author_id)
    if category and category.strip():
        query = query.filter(SpotlightPost.category == category.strip())
    if q and q.strip():
        like = f"%{q.strip()}%"
        query = query.filter(SpotlightPost.content.ilike(like) | User.name.ilike(like))
    if author_id and author_id.strip():
        query = query.filter(SpotlightPost.author_id == author_id.strip())
    if date_from:
        query = query.filter(SpotlightPost.created_at >= datetime.combine(date_from, datetime.min.time()))
    if date_to:
        query = query.filter(SpotlightPost.created_at <= datetime.combine(date_to, datetime.max.time()))

    total = query.count()
    order_col = SpotlightPost.created_at.asc() if sort.lower() == "oldest" else SpotlightPost.created_at.desc()
    rows = query.order_by(order_col).offset(skip).limit(limit).all()

    post_ids = [p.id for p, _ in rows]
    like_counts: Dict[str, int] = {}
    comment_counts: Dict[str, int] = {}
    my_liked_ids = set()

    if post_ids:
        for pid, cnt in (
            db.query(SpotlightLike.post_id, func.count(SpotlightLike.id))
            .filter(SpotlightLike.post_id.in_(post_ids))
            .group_by(SpotlightLike.post_id)
            .all()
        ):
            like_counts[pid] = int(cnt)
        for pid, cnt in (
            db.query(SpotlightComment.post_id, func.count(SpotlightComment.id))
            .filter(SpotlightComment.post_id.in_(post_ids))
            .group_by(SpotlightComment.post_id)
            .all()
        ):
            comment_counts[pid] = int(cnt)
        my_liked_ids = {
            r[0]
            for r in db.query(SpotlightLike.post_id)
            .filter(SpotlightLike.post_id.in_(post_ids), SpotlightLike.user_id == current_user.id)
            .all()
        }

    items = [
        _serialize_post(
            p,
            u,
            likes_count=like_counts.get(p.id, 0),
            comments_count=comment_counts.get(p.id, 0),
            liked_by_me=p.id in my_liked_ids,
            current_user=current_user,
        )
        for p, u in rows
    ]
    return {
        "items": items,
        "total": total,
        "skip": skip,
        "limit": limit,
        "has_more": (skip + len(items)) < total,
    }


@router.patch("/spotlight/{post_id}")
def update_spotlight_post(
    post_id: str,
    payload: SpotlightUpdatePayload,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
) -> Dict[str, Any]:
    post = db.get(SpotlightPost, post_id)
    if not post:
        raise HTTPException(status_code=404, detail="Spotlight post not found.")
    if post.author_id != current_user.id and _normalize_role(current_user.role) not in ADMIN_HR_ROLES:
        raise HTTPException(status_code=403, detail="Only the post author or Admin/HR can edit this post.")

    if payload.content is not None:
        post.content = payload.content.strip()
    if payload.category is not None and payload.category.strip():
        post.category = payload.category.strip()
    post.updated_at = datetime.now(timezone.utc)
    db.commit()
    db.refresh(post)

    author = db.get(User, post.author_id) or current_user
    likes_count = db.query(SpotlightLike).filter(SpotlightLike.post_id == post.id).count()
    comments_count = db.query(SpotlightComment).filter(SpotlightComment.post_id == post.id).count()
    liked_by_me = (
        db.query(SpotlightLike)
        .filter(SpotlightLike.post_id == post.id, SpotlightLike.user_id == current_user.id)
        .first()
        is not None
    )
    return _serialize_post(
        post,
        author,
        likes_count=likes_count,
        comments_count=comments_count,
        liked_by_me=liked_by_me,
        current_user=current_user,
    )


@router.delete("/spotlight/{post_id}")
def delete_spotlight_post(
    post_id: str,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
) -> Dict[str, Any]:
    post = db.get(SpotlightPost, post_id)
    if not post:
        raise HTTPException(status_code=404, detail="Spotlight post not found.")
    if post.author_id != current_user.id and _normalize_role(current_user.role) not in ADMIN_HR_ROLES:
        raise HTTPException(status_code=403, detail="Only the post author or Admin/HR can delete this post.")

    urls = _parse_image_urls(post)
    db.delete(post)
    db.commit()
    if urls:
        _delete_spotlight_media_urls(urls)
    return {"deleted": True, "id": post_id}


@router.post("/spotlight/{post_id}/like")
def toggle_spotlight_like(
    post_id: str,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
) -> Dict[str, Any]:
    post = db.get(SpotlightPost, post_id)
    if not post:
        raise HTTPException(status_code=404, detail="Spotlight post not found.")

    existing = (
        db.query(SpotlightLike)
        .filter(SpotlightLike.post_id == post_id, SpotlightLike.user_id == current_user.id)
        .first()
    )
    if existing:
        db.delete(existing)
        liked = False
    else:
        db.add(SpotlightLike(post_id=post_id, user_id=current_user.id))
        liked = True
        if post.author_id != current_user.id:
            create_unified_notification(
                db,
                user_id=post.author_id,
                notif_type="SPOTLIGHT_MENTION",
                title=f"{current_user.name} liked your Spotlight post",
                message=(post.content or post.category)[:160],
                entity_type="spotlight_post",
                entity_id=post.id,
                action_url="/dashboard/collaboration/spotlight",
            )

    db.commit()
    likes_count = db.query(SpotlightLike).filter(SpotlightLike.post_id == post_id).count()
    return {"post_id": post_id, "liked": liked, "likes_count": likes_count}


@router.get("/spotlight/{post_id}/likes")
def list_spotlight_likes(
    post_id: str,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
) -> Dict[str, Any]:
    rows = (
        db.query(SpotlightLike, User)
        .join(User, User.id == SpotlightLike.user_id)
        .filter(SpotlightLike.post_id == post_id)
        .order_by(SpotlightLike.created_at.desc())
        .all()
    )
    items = [
        {
            "user_id": u.id,
            "name": u.name,
            "role": getattr(u.role, "value", str(u.role)),
            "avatar_url": getattr(u, "avatar_url", None),
            "created_at": lk.created_at.isoformat() if lk.created_at else None,
        }
        for lk, u in rows
    ]
    return {"post_id": post_id, "total": len(items), "items": items}


@router.get("/spotlight/{post_id}/comments")
def list_spotlight_comments(
    post_id: str,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
) -> Dict[str, Any]:
    rows = (
        db.query(SpotlightComment, User)
        .join(User, User.id == SpotlightComment.user_id)
        .filter(SpotlightComment.post_id == post_id)
        .order_by(SpotlightComment.created_at.asc())
        .all()
    )
    role_key = _normalize_role(current_user.role)
    by_id: Dict[str, Dict[str, Any]] = {}
    roots: List[Dict[str, Any]] = []

    for c, u in rows:
        item = {
            "id": c.id,
            "post_id": c.post_id,
            "user_id": c.user_id,
            "user_name": u.name,
            "user_role": getattr(u.role, "value", str(u.role)),
            "user_avatar": getattr(u, "avatar_url", None),
            "parent_id": c.parent_id,
            "content": c.content,
            "can_edit": c.user_id == current_user.id or role_key in ADMIN_HR_ROLES,
            "created_at": c.created_at.isoformat() if c.created_at else None,
            "updated_at": c.updated_at.isoformat() if c.updated_at else None,
            "replies": [],
        }
        by_id[c.id] = item

    for item in by_id.values():
        pid = item["parent_id"]
        if pid and pid in by_id:
            by_id[pid]["replies"].append(item)
        else:
            roots.append(item)

    return {"post_id": post_id, "total": len(by_id), "items": roots}


@router.post("/spotlight/{post_id}/comments", status_code=status.HTTP_201_CREATED)
def create_spotlight_comment(
    post_id: str,
    payload: CommentCreatePayload,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
) -> Dict[str, Any]:
    post = db.get(SpotlightPost, post_id)
    if not post:
        raise HTTPException(status_code=404, detail="Spotlight post not found.")

    parent_comment = None
    if payload.parent_id:
        parent_comment = db.get(SpotlightComment, payload.parent_id)
        if not parent_comment or parent_comment.post_id != post_id:
            raise HTTPException(status_code=404, detail="Parent comment not found.")

    comment = SpotlightComment(
        post_id=post_id,
        user_id=current_user.id,
        parent_id=payload.parent_id,
        content=payload.content.strip(),
    )
    db.add(comment)
    db.flush()

    notified = set()
    if post.author_id != current_user.id:
        create_unified_notification(
            db,
            user_id=post.author_id,
            notif_type="SPOTLIGHT_COMMENT",
            title=f"{current_user.name} commented on your Spotlight post",
            message=comment.content[:180],
            entity_type="spotlight_comment",
            entity_id=comment.id,
            action_url="/dashboard/collaboration/spotlight",
        )
        notified.add(post.author_id)

    if parent_comment and parent_comment.user_id != current_user.id and parent_comment.user_id not in notified:
        create_unified_notification(
            db,
            user_id=parent_comment.user_id,
            notif_type="SPOTLIGHT_COMMENT",
            title=f"{current_user.name} replied to your Spotlight comment",
            message=comment.content[:180],
            entity_type="spotlight_comment",
            entity_id=comment.id,
            action_url="/dashboard/collaboration/spotlight",
        )

    db.commit()
    db.refresh(comment)
    return {
        "id": comment.id,
        "post_id": comment.post_id,
        "user_id": comment.user_id,
        "user_name": current_user.name,
        "user_role": getattr(current_user.role, "value", str(current_user.role)),
        "user_avatar": getattr(current_user, "avatar_url", None),
        "parent_id": comment.parent_id,
        "content": comment.content,
        "can_edit": True,
        "created_at": comment.created_at.isoformat() if comment.created_at else None,
        "updated_at": comment.updated_at.isoformat() if comment.updated_at else None,
        "replies": [],
    }


@router.patch("/spotlight/comments/{comment_id}")
def update_spotlight_comment(
    comment_id: str,
    payload: CommentUpdatePayload,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
) -> Dict[str, Any]:
    comment = db.get(SpotlightComment, comment_id)
    if not comment:
        raise HTTPException(status_code=404, detail="Comment not found.")
    if comment.user_id != current_user.id and _normalize_role(current_user.role) not in ADMIN_HR_ROLES:
        raise HTTPException(status_code=403, detail="Only the comment author or Admin/HR can edit this comment.")

    comment.content = payload.content.strip()
    comment.updated_at = datetime.now(timezone.utc)
    db.commit()
    db.refresh(comment)
    return {
        "id": comment.id,
        "post_id": comment.post_id,
        "content": comment.content,
        "updated_at": comment.updated_at.isoformat() if comment.updated_at else None,
    }


@router.delete("/spotlight/comments/{comment_id}")
def delete_spotlight_comment(
    comment_id: str,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
) -> Dict[str, Any]:
    comment = db.get(SpotlightComment, comment_id)
    if not comment:
        raise HTTPException(status_code=404, detail="Comment not found.")
    if comment.user_id != current_user.id and _normalize_role(current_user.role) not in ADMIN_HR_ROLES:
        raise HTTPException(status_code=403, detail="Only the comment author or Admin/HR can delete this comment.")

    db.delete(comment)
    db.commit()
    return {"deleted": True, "id": comment_id}


# ── PRIVATE MOMENTS ──────────────────────────────────────────────────────────

@router.post("/moments", status_code=status.HTTP_201_CREATED)
def create_moment(
    payload: MomentCreatePayload,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_internal_user),
) -> Dict[str, Any]:
    m = Moment(
        user_id=current_user.id,
        category=payload.category.strip() or "Team Moments",
        caption=payload.caption.strip(),
        image_url=(payload.image_url or "").strip() or None,
    )
    db.add(m)
    db.commit()
    db.refresh(m)
    return {
        "id": m.id,
        "user_id": m.user_id,
        "category": m.category,
        "caption": m.caption,
        "image_url": m.image_url,
        "created_at": m.created_at.isoformat() if m.created_at else None,
    }


@router.get("/moments")
def list_my_moments(
    category: Optional[str] = Query(default=None),
    db: Session = Depends(get_db),
    current_user: User = Depends(require_internal_user),
) -> Dict[str, Any]:
    query = db.query(Moment).filter(Moment.user_id == current_user.id)
    all_mine = query.all()
    if category and category.strip():
        query = query.filter(Moment.category == category.strip())
    rows = query.order_by(Moment.created_at.desc()).limit(60).all()

    return {
        "stats": {
            "total": len(all_mine),
            "celebrations": sum(1 for x in all_mine if "celebration" in (x.category or "").lower()),
            "appreciations": sum(1 for x in all_mine if "appreciation" in (x.category or "").lower()),
        },
        "items": [
            {
                "id": m.id,
                "user_id": m.user_id,
                "category": m.category,
                "caption": m.caption,
                "image_url": m.image_url,
                "created_at": m.created_at.isoformat() if m.created_at else None,
            }
            for m in rows
        ],
    }
