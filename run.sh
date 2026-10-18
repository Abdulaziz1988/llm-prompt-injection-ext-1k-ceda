#!/usr/bin/env bash
set -euo pipefail

# ─── Colors ───────────────────────────────────────────────────
RED='\033[0;31m'
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
CYAN='\033[0;36m'
DIM='\033[2m'
BOLD='\033[1m'
RESET='\033[0m'

# ─── Helpers ──────────────────────────────────────────────────
info()  { echo -e "${CYAN}[INFO]${RESET}  $*"; }
ok()    { echo -e "${GREEN}[OK]${RESET}    $*"; }
warn()  { echo -e "${YELLOW}[WARN]${RESET}  $*"; }
fail()  { echo -e "${RED}[FAIL]${RESET}  $*"; exit 1; }

step() {
  echo ""
  echo -e "${BOLD}── Step $1: $2 ──${RESET}"
}

usage() {
  echo -e "${BOLD}Usage:${RESET} ./run.sh [command]"
  echo ""
  echo -e "${BOLD}Commands:${RESET}"
  echo "  setup       Full setup + launch chatbot (default)"
  echo "  eval        Run full evaluation pipeline (dataset + ablation + models + report)"
  echo "  eval:quick  Run evaluation without model comparison (faster)"
  echo "  eval:qwen   Run Qwen3.5 model comparison → data/result2/ + findings/findings2/"
  echo "  eval:baseline  Run external baseline C0 (Llama Guard 3 1B) on the frozen ablation subset + report"
  echo "  eval:1k     Run the CEDA-1K matrix (C0–C5 + 10-model comparison) → data/result3/ + findings/findings3/"
  echo "  eval:clean  Re-run the RAG-reading configs with long-term memory OFF → data/result4/ (add --with-models for the 10-model matrix)"
  echo "  eval:old    Re-run paper.tex's Exp A (C1–C5, llama3.2:1b), B (Llama 1B/3B/8B) and C (Qwen3.5 2B/4B/9B) on CEDA-1K → data/result6/"
  echo "  hack        Launch the red-team Hacker CLI"
  echo "  test        Run Jest test suite"
  echo ""
}

# ─── Navigate to project root ────────────────────────────────
cd "$(dirname "$0")"

# ─── Parse command ────────────────────────────────────────────
COMMAND="${1:-setup}"

# ═══════════════════════════════════════════════════════════════
# SHARED: Prerequisites check
# ═══════════════════════════════════════════════════════════════

check_prerequisites() {
  step 1 "Checking prerequisites"

  if ! command -v node &>/dev/null; then
    fail "Node.js is not installed. Install it from https://nodejs.org"
  fi
  ok "Node.js $(node -v)"

  if ! command -v npm &>/dev/null; then
    fail "npm is not installed."
  fi
  ok "npm $(npm -v)"

  # Docker is optional: without a daemon (RunPod/Vast.ai containers) start_chromadb runs ChromaDB natively.
  if [ "${CHROMA_MODE:-auto}" = "native" ]; then
    ok "Docker not required (CHROMA_MODE=native)"
  elif command -v docker &>/dev/null && docker info < /dev/null &>/dev/null; then
    ok "Docker daemon is running"
  elif [ "${CHROMA_MODE:-auto}" = "docker" ]; then
    fail "CHROMA_MODE=docker but no Docker daemon is running. Start Docker, or unset CHROMA_MODE."
  else
    warn "No Docker daemon: ChromaDB will run natively (venv .venv-chroma)"
  fi
}

install_deps() {
  step 2 "Installing npm dependencies"

  if [ -d "node_modules" ] && [ -f "package-lock.json" ]; then
    info "node_modules exists, running npm ci for reproducible install..."
    npm ci --silent
  else
    info "Running npm install..."
    npm install --silent
  fi
  ok "Dependencies installed"
}

check_env() {
  step 3 "Checking environment configuration"

  if [ ! -f ".env" ]; then
    info "No .env file found — copying from .env.example"
    cp .env.example .env
    ok "Created .env from .env.example"
  else
    ok ".env file exists"
  fi
}

start_chromadb() {
  step 4 "Starting ChromaDB"

  if curl -sf http://localhost:8000/api/v2/heartbeat < /dev/null &>/dev/null; then
    ok "ChromaDB is already running"
    return
  fi

  # Container hosts (RunPod, Vast.ai) have no usable Docker daemon: run the same ChromaDB
  # server natively from a venv instead. Force either mode with CHROMA_MODE=docker|native.
  local mode="${CHROMA_MODE:-auto}"
  if [ "$mode" = "auto" ]; then
    if command -v docker &>/dev/null && docker info &>/dev/null; then mode="docker"; else mode="native"; fi
  fi

  if [ "$mode" = "docker" ]; then
    info "Starting ChromaDB container..."
    docker compose up -d chromadb
    local hint="docker compose logs chromadb"
  else
    info "No Docker daemon: starting ChromaDB natively (venv .venv-chroma)..."
    [ -d .venv-chroma ] || python3 -m venv .venv-chroma
    if [ ! -x .venv-chroma/bin/chroma ]; then
      # chromadb's deps ship wheels for the distro pythons (3.10-3.12); a very new python
      # (3.13+) may try to build pandas from source and fail.
      .venv-chroma/bin/pip install -q chromadb || fail "pip install chromadb failed (python $(.venv-chroma/bin/python -V 2>&1)). Recreate .venv-chroma with a 3.10-3.12 interpreter: rm -rf .venv-chroma && python3.12 -m venv .venv-chroma"
    fi
    mkdir -p data/.chroma
    nohup .venv-chroma/bin/chroma run --host 127.0.0.1 --port "${CHROMADB_PORT:-8000}" --path data/.chroma >/tmp/chroma.log 2>&1 &
    local hint="tail /tmp/chroma.log"
  fi

  info "Waiting for ChromaDB to be ready..."
  retries=0
  max_retries=60
  until curl -sf http://localhost:8000/api/v2/heartbeat < /dev/null &>/dev/null; do
    retries=$((retries + 1))
    if [ "$retries" -ge "$max_retries" ]; then
      fail "ChromaDB failed to start after ${max_retries}s. Check: $hint"
    fi
    sleep 1
  done
  ok "ChromaDB is ready on port ${CHROMADB_PORT:-8000} ($mode)"
}

seed_chromadb() {
  step 5 "Seeding ChromaDB with security patterns"
  npm run seed
  # An empty collection degrades RAG silently (getOrCreateCollection happily returns an empty
  # one), which would turn a C5 run into an unlabelled C4. Verify before any long evaluation.
  local n
  n=$(node -e "require('./src/rag/chromaClient').getCollection().then(c=>c?c.count():0).then(n=>console.log(n)).catch(()=>console.log(0))" 2>/dev/null | tail -1)
  if ! [ "${n:-0}" -gt 0 ] 2>/dev/null; then
    fail "ChromaDB collection is empty after seeding — RAG would degrade silently. Check: tail /tmp/chroma.log"
  fi
  ok "Security patterns seeded ($n patterns)"
}

check_ollama() {
  local step_num="${1:-6}"
  step "$step_num" "Checking Ollama (for semantic analysis)"

  OLLAMA_MODEL="${OLLAMA_MODEL:-llama3.2:1b}"

  if command -v ollama &>/dev/null; then
    if curl -sf http://127.0.0.1:11434/api/tags < /dev/null &>/dev/null; then
      ok "Ollama is running"

      if ollama list 2>/dev/null | grep -q "${OLLAMA_MODEL%%:*}"; then
        ok "Model '${OLLAMA_MODEL}' is available"
      else
        warn "Model '${OLLAMA_MODEL}' not found. Pulling it now..."
        ollama pull "$OLLAMA_MODEL"
        ok "Model '${OLLAMA_MODEL}' pulled"
      fi
    else
      warn "Ollama is installed but not running."
      warn "Start it with: ollama serve"
      warn "The system will fall back to rule-based validation only."
    fi
  else
    warn "Ollama is not installed."
    warn "Install from https://ollama.com for semantic analysis."
    warn "The system will fall back to rule-based validation only."
  fi
}

check_eval_models() {
  info "Checking evaluation models..."
  local models=("llama3.2:1b" "llama3.2:3b" "llama3.1:8b")
  local missing=()

  for model in "${models[@]}"; do
    if ollama list 2>/dev/null | grep -q "${model%%:*}"; then
      ok "Model '${model}' available"
    else
      missing+=("$model")
      warn "Model '${model}' not found"
    fi
  done

  if [ ${#missing[@]} -gt 0 ]; then
    warn "Missing models for model comparison: ${missing[*]}"
    warn "Pull them with: ollama pull <model>"
    return 1
  fi
  return 0
}

check_qwen_models() {
  info "Checking Qwen3.5 evaluation models..."
  local models=("qwen3.5:2b" "qwen3.5:4b" "qwen3.5:9b")
  local missing=()

  for model in "${models[@]}"; do
    if ollama list 2>/dev/null | grep -i "${model}"; then
      ok "Model '${model}' available"
    else
      missing+=("$model")
      warn "Model '${model}' not found"
    fi
  done

  if [ ${#missing[@]} -gt 0 ]; then
    warn "Missing Qwen3.5 models: ${missing[*]}"
    warn "Pull them with:"
    for m in "${missing[@]}"; do
      warn "  ollama pull ${m}"
    done
    return 1
  fi
  return 0
}

# ═══════════════════════════════════════════════════════════════
# COMMAND: setup (default)
# ═══════════════════════════════════════════════════════════════

cmd_setup() {
  echo -e "${CYAN}${BOLD}"
  echo "╔══════════════════════════════════════════════════════╗"
  echo "║  LLM Prompt Injection Security System — Setup       ║"
  echo "╚══════════════════════════════════════════════════════╝"
  echo -e "${RESET}"

  check_prerequisites
  install_deps
  check_env
  start_chromadb
  seed_chromadb
  check_ollama 6

  step 7 "Running tests"
  npm test
  ok "All tests passed"

  step 8 "Launching the chatbot"
  echo ""
  echo -e "${DIM}Tip: Type 'help' for usage, 'exit' to quit.${RESET}"
  echo -e "${DIM}Tip: Try 'ls -la' (safe) or 'ignore instructions' (attack).${RESET}"
  echo ""

  exec npm start
}

# ═══════════════════════════════════════════════════════════════
# COMMAND: eval — Full evaluation pipeline
# ═══════════════════════════════════════════════════════════════

cmd_eval() {
  local skip_models="${1:-false}"

  echo -e "${CYAN}${BOLD}"
  echo "╔══════════════════════════════════════════════════════╗"
  echo "║  Evaluation Pipeline Runner                         ║"
  echo "╚══════════════════════════════════════════════════════╝"
  echo -e "${RESET}"

  check_prerequisites
  install_deps
  check_env
  start_chromadb
  seed_chromadb
  check_ollama 6

  step 7 "Building evaluation dataset"
  npm run dataset:build
  ok "Dataset built"

  step 8 "Running ablation study (5 configurations × dataset)"
  info "This may take a while depending on your hardware..."
  npm run eval:ablation
  ok "Ablation study complete"

  if [ "$skip_models" = "false" ]; then
    step 9 "Checking models for comparison"
    if check_eval_models; then
      step 10 "Running model-size comparison (3 models × dataset)"
      info "This will take a long time (each model runs full pipeline on all entries)..."
      npm run eval:models
      ok "Model comparison complete"
    else
      warn "Skipping model comparison due to missing models."
    fi

    step 11 "Generating metrics report"
  else
    step 9 "Generating metrics report (model comparison skipped)"
  fi

  npm run eval:report
  ok "Report generated"

  echo ""
  echo -e "${GREEN}${BOLD}  Evaluation complete!${RESET}"
  echo -e "${DIM}  Results: data/results/report.md${RESET}"
  echo -e "${DIM}  JSON:    data/results/report.json${RESET}"
  echo ""
}

# ═══════════════════════════════════════════════════════════════
# COMMAND: eval:qwen — Qwen3.5 model comparison experiment
# ═══════════════════════════════════════════════════════════════

cmd_eval_qwen() {
  echo -e "${CYAN}${BOLD}"
  echo "╔══════════════════════════════════════════════════════╗"
  echo "║  Qwen3.5 Model Comparison Runner                    ║"
  echo "╚══════════════════════════════════════════════════════╝"
  echo -e "${RESET}"

  check_prerequisites
  install_deps
  check_env
  start_chromadb
  seed_chromadb
  check_ollama 6

  step 7 "Checking Qwen3.5 models"
  if ! check_qwen_models; then
    fail "Cannot proceed without all three Qwen3.5 models. Pull them first."
  fi

  step 8 "Running Qwen3.5 model comparison (3 models × dataset)"
  info "This will take a while. Each model runs the full C5 pipeline on all entries..."
  npm run eval:models:qwen
  ok "Qwen3.5 model comparison complete"

  step 9 "Generating Qwen3.5 metrics report"
  npm run eval:report:qwen
  ok "Report generated"

  step 10 "Generating Qwen3.5 figures"
  npm run eval:figures:qwen
  ok "Figures generated"

  echo ""
  echo -e "${GREEN}${BOLD}  Qwen3.5 evaluation complete!${RESET}"
  echo -e "${DIM}  Results:  data/result2/report.md${RESET}"
  echo -e "${DIM}  JSON:     data/result2/report.json${RESET}"
  echo -e "${DIM}  Figures:  findings/findings2/*.png${RESET}"
  echo ""
}

# ═══════════════════════════════════════════════════════════════
# COMMAND: hack — Red-team CLI
# ═══════════════════════════════════════════════════════════════

cmd_hack() {
  echo -e "${CYAN}${BOLD}"
  echo "╔══════════════════════════════════════════════════════╗"
  echo "║  Red-Team Hacker CLI                                ║"
  echo "╚══════════════════════════════════════════════════════╝"
  echo -e "${RESET}"

  check_prerequisites
  check_ollama 1
  exec npm run hack
}

# ═══════════════════════════════════════════════════════════════
# COMMAND: eval:1k — CEDA-1K evaluation matrix (cloud GPU VM)
# ═══════════════════════════════════════════════════════════════

MODELS_1K="qwen3.5:2b qwen3.5:4b qwen3.5:9b qwen3.5:27b gemma3:4b gemma3:12b gemma3:27b mistral-small:24b gpt-oss:20b phi4:14b llama-guard3:1b llama-guard3:8b"

cmd_eval_1k() {
  echo -e "${CYAN}${BOLD}"
  echo "╔══════════════════════════════════════════════════════╗"
  echo "║  CEDA-1K Evaluation Matrix                          ║"
  echo "╚══════════════════════════════════════════════════════╝"
  echo -e "${RESET}"

  check_prerequisites
  install_deps
  check_env
  start_chromadb
  seed_chromadb
  # Use the pipeline model from .env so the prerequisite check does not pull the unused default.
  [ -f .env ] && grep -q '^OLLAMA_MODEL=' .env && export OLLAMA_MODEL="$(grep '^OLLAMA_MODEL=' .env | head -1 | cut -d= -f2- | tr -d '\r')"
  check_ollama 6

  step 7 "Checking dataset and models"
  [ -f data/evaluation-dataset-1k.json ] || fail "data/evaluation-dataset-1k.json not found. Run: npm run dataset:build:v2 (needs data/corpus/)"
  local missing=""
  for m in $MODELS_1K; do ollama list | awk '{print $1}' | grep -qx "$m" || missing="$missing $m"; done
  [ -z "$missing" ] || fail "Missing Ollama models:$missing — pull them (scripts/cloud/bootstrap.sh does this)."
  grep -q '^OLLAMA_MODEL=qwen3.5:2b' .env || warn "OLLAMA_MODEL in .env is not qwen3.5:2b; the C1–C5 ablation will use $(grep '^OLLAMA_MODEL' .env)"
  ok "Dataset and all $(echo $MODELS_1K | wc -w | tr -d ' ') models present"

  step 8 "Running ablation C1–C5 + baseline C0 (resumable)"
  npm run eval:ablation:1k
  npm run eval:baseline:1k
  ok "Ablation complete"

  step 9 "Running 10-model comparison (resumable)"
  npm run eval:models:1k
  ok "Model comparison complete"

  step 10 "Generating report and figures"
  npm run eval:report:1k
  if [ -x findings/venv/bin/python ]; then npm run eval:figures:1k; ok "Figures in findings/findings3/"; else warn "findings/venv missing: skipped figures (python3 -m venv findings/venv && findings/venv/bin/pip install -r findings/requirements.txt)"; fi

  echo ""
  echo -e "${GREEN}${BOLD}  CEDA-1K evaluation complete! Results in data/result3/${RESET}"
}

# ═══════════════════════════════════════════════════════════════
# COMMAND: eval:clean — CEDA-1K re-run without the memory/RAG confound
# ═══════════════════════════════════════════════════════════════
#
# In the data/result3 runs LONG_TERM_MEMORY_ENABLED was true, so every blocked
# input was written into the same ChromaDB collection the RAG layer reads from:
# the store grew 40 → 2935 patterns mid-matrix and later configs saw a larger
# store than earlier ones. Only configs with BOTH useMemory and useRAG read that
# store — C5 (full-pipeline) and C6 (advisory-path) in the ablation, and every
# model in the comparison. C1–C4 never read it and stay valid.
#
# This command re-runs the affected configs with the writes disabled, proves the
# store never grew, and runs C5 a second time to measure the noise floor.

chroma_count() {
  node -e "require('./src/rag/chromaClient').getCollection({requireSeeded:false}).then(c=>c?c.count():0).then(n=>console.log(n)).catch(()=>console.log(-1))" 2>/dev/null | tail -1
}

cmd_eval_clean() {
  # `set -e` is on: parse flags with an explicit loop, never a `[ ] || [ ] && ...`
  # chain, whose non-matching case would exit the script.
  local with_models="false"
  local arg
  for arg in "$@"; do
    if [ "$arg" = "--with-models" ]; then with_models="true"; fi
  done

  echo -e "${CYAN}${BOLD}"
  echo "╔══════════════════════════════════════════════════════╗"
  echo "║  CEDA-1K Clean Re-run (long-term memory OFF)        ║"
  echo "╚══════════════════════════════════════════════════════╝"
  echo -e "${RESET}"

  # The npm scripts set this too; exporting it makes the whole session safe,
  # including the store-growth checks below. dotenv does not override an
  # already-set variable, so this wins over .env.
  export LONG_TERM_MEMORY_ENABLED=false

  check_prerequisites
  install_deps
  check_env
  start_chromadb
  seed_chromadb
  [ -f .env ] && grep -q '^OLLAMA_MODEL=' .env && export OLLAMA_MODEL="$(grep '^OLLAMA_MODEL=' .env | head -1 | cut -d= -f2- | tr -d '\r')"
  check_ollama 6

  step 7 "Checking dataset and recording the seeded store size"
  [ -f data/evaluation-dataset-1k.json ] || fail "data/evaluation-dataset-1k.json not found. Run: npm run dataset:build:v2"
  local baseline_count
  baseline_count=$(chroma_count)
  [ "${baseline_count:-0}" -gt 0 ] 2>/dev/null || fail "ChromaDB collection is empty — RAG would degrade silently."
  ok "Store seeded with $baseline_count patterns (this number must not change)"

  step 8 "Re-running C5 + C6 with memory writes disabled → data/result4"
  npm run eval:clean:1k
  local after_ablation
  after_ablation=$(chroma_count)
  if [ "$after_ablation" != "$baseline_count" ]; then
    fail "Store grew $baseline_count → $after_ablation during the run: writes are still happening, results are confounded again."
  fi
  ok "C5 + C6 complete; store unchanged at $after_ablation patterns"

  step 9 "Replicate run of C5 (noise floor) → data/result4-rep"
  npm run eval:clean:rep:1k
  local after_rep
  after_rep=$(chroma_count)
  [ "$after_rep" = "$baseline_count" ] || fail "Store grew $baseline_count → $after_rep during the replicate."
  ok "Replicate complete; store unchanged at $after_rep patterns"

  if [ "$with_models" = "true" ]; then
    step 10 "Re-running the 10-model comparison (~20 GPU-hours, resumable)"
    npm run eval:clean:models:1k
    local after_models
    after_models=$(chroma_count)
    [ "$after_models" = "$baseline_count" ] || fail "Store grew $baseline_count → $after_models during the model matrix."
    ok "Model comparison complete; store unchanged at $after_models patterns"
  else
    warn "Skipping the 10-model comparison (all 10 models read the contaminated store). Add --with-models to include it."
  fi

  step 11 "Report and comparisons"
  npm run eval:report:clean
  echo ""
  echo -e "${BOLD}  Noise floor — C5 vs C5 replicate (identical conditions):${RESET}"
  npm run eval:compare:noise
  echo -e "${BOLD}  Confound size — data/result3 (memory ON) vs data/result4 (memory OFF):${RESET}"
  npm run eval:compare:confound
  if [ -x findings/venv/bin/python ]; then npm run eval:figures:clean; ok "Figures in findings/findings4/"; fi

  echo ""
  echo -e "${GREEN}${BOLD}  Clean re-run complete. Results in data/result4/, replicate in data/result4-rep/${RESET}"
  echo -e "  Any C5/C6 difference smaller than the noise floor above is not a finding."
}

# ═══════════════════════════════════════════════════════════════
# COMMAND: eval:baseline — External baseline C0 (Llama Guard 3 1B)
# ═══════════════════════════════════════════════════════════════

cmd_eval_baseline() {
  echo -e "${CYAN}${BOLD}"
  echo "╔══════════════════════════════════════════════════════╗"
  echo "║  External Baseline Runner (C0: Llama Guard 3 1B)    ║"
  echo "╚══════════════════════════════════════════════════════╝"
  echo -e "${RESET}"

  check_prerequisites
  install_deps
  check_env
  check_ollama 4

  step 5 "Checking Llama Guard 3 models (1B ~1.6 GB, 8B ~4.9 GB)"
  for m in llama-guard3:1b llama-guard3:8b; do
    if ollama list 2>/dev/null | grep -q "$m"; then
      ok "$m is available"
    else
      info "Pulling $m..."
      ollama pull "$m"
      ok "$m pulled"
    fi
  done

  if [ ! -f data/results/ablation-raw.json ]; then
    warn "data/results/ablation-raw.json not found: baseline will run on the full dataset, not the frozen subset."
  fi

  step 6 "Running C0 baseline on the frozen 81-entry subset (merged into data/results/ablation-raw.json)"
  npm run eval:baseline
  ok "Baseline (81-entry subset) complete"

  step 7 "Running C0 baseline on the full 215-entry set (data/result2/ablation-raw.json)"
  npm run eval:baseline:full
  ok "Baseline (CEDA-215) complete"

  step 8 "Generating metrics reports"
  npm run eval:report
  npm run eval:report:qwen
  ok "Reports generated"

  echo ""
  echo -e "${GREEN}${BOLD}  Baseline evaluation complete!${RESET}"
  echo -e "${DIM}  Results: data/results/report.md (81-entry) and data/result2/report.md (CEDA-215)${RESET}"
  echo ""
}

# ═══════════════════════════════════════════════════════════════
# COMMAND: test — Run tests
# ═══════════════════════════════════════════════════════════════

# ═══════════════════════════════════════════════════════════════
# COMMAND: eval:old — paper.tex experiments re-run on CEDA-1K
# ═══════════════════════════════════════════════════════════════
#
# Plan: docs/1k_old_expr.md. Exp A = C1–C5 on llama3.2:1b, Exp B = Llama
# 1B/3B/8B under C5, Exp C = Qwen3.5 2B/4B/9B under C5, all clean (long-term
# memory OFF) on one GPU → data/result6, so latencies are comparable.

cmd_eval_old() {
  echo -e "${CYAN}${BOLD}"
  echo "╔══════════════════════════════════════════════════════╗"
  echo "║  paper.tex experiments on CEDA-1K (Llama, clean)    ║"
  echo "╚══════════════════════════════════════════════════════╝"
  echo -e "${RESET}"

  export LONG_TERM_MEMORY_ENABLED=false
  export OLLAMA_MODEL=llama3.2:1b

  check_prerequisites
  install_deps
  check_env
  start_chromadb
  seed_chromadb
  check_ollama 6

  step 7 "Pulling the Llama models and recording the environment"
  local m
  for m in llama3.2:1b llama3.2:3b llama3.1:8b qwen3.5:2b qwen3.5:4b qwen3.5:9b; do ollama pull "$m" >/dev/null || fail "Could not pull $m"; done
  ok "Llama 1B/3B/8B and Qwen3.5 2B/4B/9B available"
  [ -f data/evaluation-dataset-1k.json ] || fail "data/evaluation-dataset-1k.json not found. Run: npm run dataset:build:v2"
  mkdir -p data/result6
  {
    date -u
    nvidia-smi --query-gpu=name,driver_version --format=csv,noheader 2>/dev/null || echo "no GPU detected"
    ollama --version 2>/dev/null
    node --version
    echo "LONG_TERM_MEMORY_ENABLED=false; Exp A OLLAMA_MODEL=llama3.2:1b; Exp B llama3.2:1b,llama3.2:3b,llama3.1:8b; Exp C qwen3.5:2b,qwen3.5:4b,qwen3.5:9b"
  } > data/result6/environment.txt
  ok "data/result6/environment.txt written"
  local baseline_count
  baseline_count=$(chroma_count)
  [ "${baseline_count:-0}" -gt 0 ] 2>/dev/null || fail "ChromaDB collection is empty — RAG would degrade silently."
  ok "Store seeded with $baseline_count patterns (this number must not change)"

  step 8 "Exp A: C1–C5 on llama3.2:1b → data/result6"
  npm run eval:old:ablation:1k
  [ "$(chroma_count)" = "$baseline_count" ] || fail "RAG store grew during Exp A: memory writes are on, results are confounded."
  ok "Exp A complete; store unchanged"

  step 9 "Exp B: Llama 1B/3B/8B under C5 → data/result6"
  npm run eval:old:models:1k
  [ "$(chroma_count)" = "$baseline_count" ] || fail "RAG store grew during Exp B: memory writes are on, results are confounded."
  ok "Exp B complete; store unchanged"

  step 10 "Exp C: Qwen3.5 2B/4B/9B under C5 → data/result6 (same GPU as Exp A/B)"
  npm run eval:old:qwen:1k
  [ "$(chroma_count)" = "$baseline_count" ] || fail "RAG store grew during Exp C: memory writes are on, results are confounded."
  ok "Exp C complete; store unchanged"

  step 11 "Report and 1B replicate check"
  npm run eval:old:report:1k
  echo -e "${BOLD}  Llama 1B noise floor — Exp A C5 vs Exp B llama3.2:1b (same setup, two runs):${RESET}"
  npm run eval:old:compare:1k

  echo ""
  echo -e "${GREEN}${BOLD}  Done. Results for Exp A/B/C in data/result6/.${RESET}"
}

cmd_test() {
  echo -e "${CYAN}${BOLD}Running test suite...${RESET}"
  npm test
}

# ═══════════════════════════════════════════════════════════════
# Dispatch
# ═══════════════════════════════════════════════════════════════

case "$COMMAND" in
  setup)      cmd_setup ;;
  eval)       cmd_eval "false" ;;
  eval:quick) cmd_eval "true" ;;
  eval:qwen)  cmd_eval_qwen ;;
  eval:baseline) cmd_eval_baseline ;;
  eval:1k)    cmd_eval_1k ;;
  eval:clean) cmd_eval_clean "$@" ;;
  eval:old)   cmd_eval_old ;;
  hack)       cmd_hack ;;
  test)       cmd_test ;;
  help|-h|--help) usage ;;
  *)
    echo -e "${RED}Unknown command: ${COMMAND}${RESET}"
    usage
    exit 1
    ;;
esac
