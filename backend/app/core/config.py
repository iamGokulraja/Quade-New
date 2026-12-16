import os
from pathlib import Path
from typing import List
from pydantic import BaseModel


def _load_dotenv() -> None:
    """Minimal .env loader (no extra dependency). Real environment variables win.
    Loads project-root `.env.local` (Neon CLI deploy output) and `backend/.env`.
    """
    backend_dir = Path(__file__).resolve().parents[2]
    project_root = backend_dir.parent
    # Load backend/.env first so explicit AWS S3 credentials & bucket win over Neon .env.local
    for env_file in (backend_dir / ".env", project_root / ".env.local"):
        if not env_file.exists():
            continue
        for raw in env_file.read_text(encoding="utf-8").splitlines():
            line = raw.strip()
            if not line or line.startswith("#") or "=" not in line:
                continue
            key, _, value = line.partition("=")
            k = key.strip()
            # Never let Neon .env.local's AWS_ENDPOINT_URL_S3 hijack an explicit AWS S3 bucket
            if k == "AWS_ENDPOINT_URL_S3" and os.environ.get("AWS_S3_BUCKET"):
                continue
            os.environ.setdefault(k, value.strip().strip('"').strip("'"))


_load_dotenv()

APP_ENV = os.getenv("APP_ENV", "development")
_INSECURE_DEV_SECRET = "dev-only-insecure-secret-change-me"


def _secret_key() -> str:
    key = os.getenv("SECRET_KEY", "")
    if key:
        return key
    if APP_ENV == "production":
        raise RuntimeError("SECRET_KEY must be set when APP_ENV=production")
    return _INSECURE_DEV_SECRET


class Settings(BaseModel):
    PROJECT_NAME: str = "QUADE CONNECT"
    API_V1_STR: str = "/api/v1"
    APP_ENV: str = APP_ENV

    # Secret Key for JWT (never hard-code a real key; set SECRET_KEY in the environment)
    SECRET_KEY: str = _secret_key()
    ALGORITHM: str = "HS256"
    ACCESS_TOKEN_EXPIRE_MINUTES: int = int(os.getenv("ACCESS_TOKEN_EXPIRE_MINUTES", "15"))
    REFRESH_TOKEN_EXPIRE_DAYS: int = int(os.getenv("REFRESH_TOKEN_EXPIRE_DAYS", "7"))

    # Database Configuration (PostgreSQL 16 + pgvector)
    POSTGRES_SERVER: str = os.getenv("POSTGRES_SERVER", "localhost")
    POSTGRES_USER: str = os.getenv("POSTGRES_USER", "quade_user")
    POSTGRES_PASSWORD: str = os.getenv("POSTGRES_PASSWORD", "quade_pass")
    POSTGRES_DB: str = os.getenv("POSTGRES_DB", "quade_db")
    POSTGRES_PORT: str = os.getenv("POSTGRES_PORT", "5432")

    # Monitoring (Sentry)
    SENTRY_DSN: str = os.getenv("SENTRY_DSN", "")

    @property
    def SQLALCHEMY_DATABASE_URI(self) -> str:
        custom_url = os.getenv("DATABASE_URL")
        if custom_url:
            return custom_url
        return f"postgresql://{self.POSTGRES_USER}:{self.POSTGRES_PASSWORD}@{self.POSTGRES_SERVER}:{self.POSTGRES_PORT}/{self.POSTGRES_DB}"

    # Redis Configuration
    REDIS_HOST: str = os.getenv("REDIS_HOST", "localhost")
    REDIS_PORT: int = int(os.getenv("REDIS_PORT", "6379"))
    OTP_EXPIRE_SECONDS: int = 300  # 5 minutes

    # Real-Time Email (SMTP / Gmail App Password / Resend / SendGrid)
    SMTP_HOST: str = os.getenv("SMTP_HOST", "")
    SMTP_PORT: int = int(os.getenv("SMTP_PORT", "587"))
    SMTP_USER: str = os.getenv("SMTP_USER", "")
    SMTP_PASSWORD: str = os.getenv("SMTP_PASSWORD", "")
    EMAILS_FROM_EMAIL: str = os.getenv("EMAILS_FROM_EMAIL", "notifications@quadeconnect.com")
    EMAILS_FROM_NAME: str = os.getenv("EMAILS_FROM_NAME", "QUADE CONNECT Security")

    # Google OAuth 2.0 Credentials (secret must come from the environment only)
    GOOGLE_CLIENT_ID: str = os.getenv("GOOGLE_CLIENT_ID", "")
    GOOGLE_CLIENT_SECRET: str = os.getenv("GOOGLE_CLIENT_SECRET", "")

    # Object storage (AWS S3 primary; falls back to Neon Object Storage only when AWS_S3_BUCKET is unset)
    STORAGE_PROVIDER: str = os.getenv("STORAGE_PROVIDER", "s3")
    S3_ENDPOINT_URL: str = os.getenv("S3_ENDPOINT_URL") or (
        "" if os.getenv("AWS_S3_BUCKET") else os.getenv("AWS_ENDPOINT_URL_S3", "")
    )
    S3_BUCKET: str = os.getenv("AWS_S3_BUCKET") or os.getenv("S3_BUCKET") or (
        "uploads" if os.getenv("AWS_ENDPOINT_URL_S3") else "quade-dev-files"
    )
    S3_REGION: str = os.getenv("S3_REGION") or os.getenv("AWS_REGION", "eu-north-1")
    S3_ACCESS_KEY: str = os.getenv("S3_ACCESS_KEY") or os.getenv("AWS_ACCESS_KEY_ID", "")
    S3_SECRET_KEY: str = os.getenv("S3_SECRET_KEY") or os.getenv("AWS_SECRET_ACCESS_KEY", "")
    UPLOAD_MAX_BYTES: int = int(os.getenv("UPLOAD_MAX_BYTES", str(2 * 1024 ** 3)))
    PRESIGN_VIEW_SECONDS: int = int(os.getenv("PRESIGN_VIEW_SECONDS", "300"))
    PRESIGN_UPLOAD_SECONDS: int = int(os.getenv("PRESIGN_UPLOAD_SECONDS", "900"))

    # Neon Platform Services (populated by `neon deploy` into `.env.local`)
    DATABASE_URL_UNPOOLED: str = os.getenv("DATABASE_URL_UNPOOLED", "")
    NEON_BRANCH: str = os.getenv("NEON_BRANCH", "")
    NEON_BRANCH_ID: str = os.getenv("NEON_BRANCH_ID", "")
    NEON_AUTH_BASE_URL: str = os.getenv("NEON_AUTH_BASE_URL", "")
    NEON_AUTH_JWKS_URL: str = os.getenv("NEON_AUTH_JWKS_URL", "")
    NEON_AI_GATEWAY_BASE_URL: str = os.getenv("NEON_AI_GATEWAY_BASE_URL", "")
    NEON_AI_GATEWAY_TOKEN: str = os.getenv("NEON_AI_GATEWAY_TOKEN", "")
    NEON_REALTIME_URL: str = os.getenv("NEON_REALTIME_URL", "")
    NEON_REALTIME_SECRET: str = os.getenv("NEON_REALTIME_SECRET", "")
    NEON_FUNCTION_HOST_SUFFIX: str = os.getenv("NEON_FUNCTION_HOST_SUFFIX", "")

    # Token encryption (Fernet base64 key; falls back to SHA-256(SECRET_KEY) in dev)
    TOKEN_ENCRYPTION_KEY: str = os.getenv("TOKEN_ENCRYPTION_KEY", "")

    # Box OAuth 2.0 integration
    BOX_CLIENT_ID: str = os.getenv("BOX_CLIENT_ID", "")

    # Production AI Inference Infrastructure (vLLM AWQ + SGLang Vision + bge-m3-lite)
    VLLM_BASE_URL: str = os.getenv("VLLM_BASE_URL", "")
    VLLM_MODEL: str = os.getenv("VLLM_MODEL", "meta-llama/Llama-3.3-70B-Instruct-AWQ")
    SGLANG_VISION_URL: str = os.getenv("SGLANG_VISION_URL", "")
    SGLANG_VISION_MODEL: str = os.getenv("SGLANG_VISION_MODEL", "Qwen/Qwen2.5-VL-7B-Instruct")
    EMBEDDING_SERVICE_URL: str = os.getenv("EMBEDDING_SERVICE_URL", "")
    EMBEDDING_MODEL: str = os.getenv("EMBEDDING_MODEL", "BAAI/bge-m3")
    BOX_CLIENT_SECRET: str = os.getenv("BOX_CLIENT_SECRET", "")
    BOX_ENTERPRISE_ID: str = os.getenv("BOX_ENTERPRISE_ID", "")
    BOX_REDIRECT_URI: str = os.getenv("BOX_REDIRECT_URI", "http://localhost:3000/dashboard/client")

    # LiveKit Audio/Video Calls (Phase 11)
    LIVEKIT_API_KEY: str = os.getenv("LIVEKIT_API_KEY", "")
    LIVEKIT_API_SECRET: str = os.getenv("LIVEKIT_API_SECRET", "")
    LIVEKIT_URL: str = os.getenv("LIVEKIT_URL", "ws://localhost:7880")

    # CORS (explicit origins only; no wildcards)
    BACKEND_CORS_ORIGINS: List[str] = (
        ["https://quadeconnect.com"]
        if APP_ENV == "production"
        else ["http://localhost:3000", "http://127.0.0.1:3000"]
    )

settings = Settings()
