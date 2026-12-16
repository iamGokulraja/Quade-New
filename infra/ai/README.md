# QUADE Connect — Production AI Infrastructure (vLLM + SGLang + bge-m3-lite)

Production inference stack designed for **100+ concurrent users** with low latency and high throughput.

## Architecture

| Service | Engine | Model | Port | Key Optimizations |
|---|---|---|---|---|
| **Chatbot** | vLLM OpenAI Server | `meta-llama/Llama-3.3-70B-Instruct-AWQ` | `8001` | AWQ 4-bit (~35GB VRAM), `--enable-prefix-caching`, `--enable-chunked-prefill`, continuous batching (`--max-num-seqs 128`) |
| **Drawing Vision** | SGLang | `Qwen/Qwen2.5-VL-7B-Instruct` | `8002` | RadixAttention KV caching, chunked prefill for multi-page shop drawings |
| **RAG Embeddings** | HuggingFace TEI (`bge-m3-lite`) | `BAAI/bge-m3` | `8003` | FP16 GPU/ONNX batched inference (`max-batch-tokens 16384`), OpenAI `/v1/embeddings` API |

## Quick Start (GPU Host)

1. **Authenticate & Download Models**:
   ```bash
   huggingface-cli login
   bash infra/ai/setup_models.sh
   ```

2. **Launch All 3 Inference Servers**:
   ```bash
   export HF_TOKEN=hf_xxx
   export LLM_API_KEY=quade-prod-ai-secret
   docker compose -f infra/ai/docker-compose.ai.yml up -d
   ```

3. **Configure `backend/.env`**:
   ```env
   VLLM_BASE_URL=http://<gpu-host>:8001/v1
   VLLM_MODEL=meta-llama/Llama-3.3-70B-Instruct-AWQ
   LLM_API_KEY=quade-prod-ai-secret

   SGLANG_VISION_URL=http://<gpu-host>:8002/v1
   SGLANG_VISION_MODEL=Qwen/Qwen2.5-VL-7B-Instruct

   EMBEDDING_SERVICE_URL=http://<gpu-host>:8003
   EMBEDDING_MODEL=BAAI/bge-m3
   ```

4. **Verify Health**:
   ```bash
   curl http://localhost:8000/api/v1/ai/infra/health -H "Authorization: Bearer <admin-jwt>"
   ```
