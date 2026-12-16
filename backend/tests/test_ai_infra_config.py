"""Tests for Production AI Infrastructure setup (vLLM AWQ + SGLang Vision + bge-m3-lite)."""

import asyncio
import os

from app.core.config import settings
from app.models.user import UserRole
from app.services.ai_gateway_service import (
    call_sglang_vision_precheck,
    compute_remote_bge_m3_embedding,
)


def test_ai_infra_files_exist():
    repo_root = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
    compose_path = os.path.join(repo_root, "infra", "ai", "docker-compose.ai.yml")
    script_path = os.path.join(repo_root, "infra", "ai", "setup_models.sh")
    assert os.path.isfile(compose_path)
    assert os.path.isfile(script_path)

    compose_txt = open(compose_path, encoding="utf-8").read()
    assert "Llama-3.3-70B-Instruct-AWQ" in compose_txt
    assert "--enable-prefix-caching" in compose_txt
    assert "sglang.launch_server" in compose_txt
    assert "Qwen/Qwen2.5-VL-7B-Instruct" in compose_txt
    assert "BAAI/bge-m3" in compose_txt


def test_ai_infra_settings_and_graceful_fallbacks(monkeypatch):
    monkeypatch.delenv("EMBEDDING_SERVICE_URL", raising=False)
    monkeypatch.delenv("SGLANG_VISION_URL", raising=False)
    assert compute_remote_bge_m3_embedding("test millwork query") is None
    assert asyncio.run(call_sglang_vision_precheck("inspect drawing")) is None
    assert bool(settings.VLLM_MODEL)
    assert "Qwen2.5-VL" in settings.SGLANG_VISION_MODEL
    assert "bge-m3" in settings.EMBEDDING_MODEL


def test_ai_infra_health_endpoint(client, make_user_headers):
    _, admin_hdr = make_user_headers("ai-infra-admin@quade.io", UserRole.ADMIN, name="AI Infra Admin")
    res = client.get("/api/v1/ai/infra/health", headers=admin_hdr)
    assert res.status_code == 200, res.text
    services = res.json()["services"]
    assert set(services.keys()) == {"vllm_chatbot", "sglang_vision", "bge_m3_lite"}
    for svc in services.values():
        assert svc["status"] in {"healthy", "offline", "unconfigured"} or str(svc["status"]).startswith("http_")
