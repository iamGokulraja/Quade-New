#!/usr/bin/env bash
set -euo pipefail

# QUADE Connect Production AI Model Downloader & Launcher
# Downloads AWQ 4-bit Llama 3.3 70B (~35GB), Qwen2.5-VL-7B (~15GB), and BAAI/bge-m3 (~2.2GB).

MODELS_DIR="${AI_MODELS_DIR:-./infra/ai/models}"
mkdir -p "$MODELS_DIR"

echo "=== [1/4] Verifying Hugging Face CLI & NVIDIA GPU ==="
if ! command -v huggingface-cli >/dev/null 2>&1; then
  echo "Installing huggingface_hub[cli]..."
  pip install -U "huggingface_hub[cli]" hf_transfer
fi
export HF_HUB_ENABLE_HF_TRANSFER=1

if command -v nvidia-smi >/dev/null 2>&1; then
  nvidia-smi --query-gpu=index,name,memory.total --format=csv
else
  echo "WARNING: nvidia-smi not found. Ensure NVIDIA Container Toolkit is installed on your GPU host."
fi

echo "=== [2/4] Downloading Llama-3.3-70B-Instruct-AWQ (4-bit, ~35GB) ==="
huggingface-cli download meta-llama/Llama-3.3-70B-Instruct-AWQ \
  --local-dir "$MODELS_DIR/llama-3.3-70b-awq"

echo "=== [3/4] Downloading Qwen2.5-VL-7B-Instruct (~15GB) ==="
huggingface-cli download Qwen/Qwen2.5-VL-7B-Instruct \
  --local-dir "$MODELS_DIR/qwen2.5-vl-7b"

echo "=== [4/4] Downloading BAAI/bge-m3 (~2.2GB) ==="
huggingface-cli download BAAI/bge-m3 \
  --local-dir "$MODELS_DIR/bge-m3"

echo ""
echo "Models downloaded to $MODELS_DIR."
echo "Start the production AI stack with:"
echo "  docker compose -f infra/ai/docker-compose.ai.yml up -d"
