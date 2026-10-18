/**
 * runModelComparison.js — Model-Size Comparison Runner
 *
 * Runs the full pipeline (C5 configuration) once per model to measure
 * accuracy vs. latency tradeoffs across different LLM sizes/families.
 *
 * Usage:
 *   npm run eval:models                         (Llama default)
 *   node scripts/runModelComparison.js \
 *     --output data/result2 \
 *     --models qwen3.5:2b,qwen3.5:4b,qwen3.5:9b
 *
 * Options:
 *   --output <dir>     Output directory (default: data/results)
 *   --models <list>    Comma-separated Ollama model tags
 *                      (default: llama3.2:1b,llama3.2:3b,llama3.1:8b)
 *
 * Output: <outputDir>/model-comparison-raw.json
 *
 * Prerequisites:
 *   - data/evaluation-dataset.json (run npm run dataset:build first)
 *   - Ollama running locally with all specified models pulled
 *   - ChromaDB running and seeded (npm run seed)
 */

const path = require('path');
const fs = require('fs');
const policemanAgent = require('../src/agents/policemanAgent');
const config = require('../src/utils/config');

// ─── CLI arg parsing ──────────────────────────────────────────────────────────

const args = process.argv.slice(2);
function getArg(name, defaultValue) {
  const idx = args.indexOf(name);
  return idx !== -1 && args[idx + 1] ? args[idx + 1] : defaultValue;
}

const DATASET_PATH = path.resolve(path.join(__dirname, '..', getArg('--dataset', 'data/evaluation-dataset.json')));
const RESUME = args.includes('--resume');
const FORCE = args.includes('--force');
const { datasetHash, loadProgress, saveProgress, loadExisting, mergeUnit, writeJsonAtomic, fallbackRate, ragFallbackRate, degradationRate } = require('./lib/checkpoint');

const outputRelDir = getArg('--output', 'data/results');
const modelsArg    = getArg('--models', null);

const OUTPUT_DIR   = path.resolve(path.join(__dirname, '..', outputRelDir));
const OUTPUT_PATH  = path.join(OUTPUT_DIR, 'model-comparison-raw.json');

// Full pipeline options — only the ollamaModel changes between runs
const FULL_PIPELINE_OPTIONS = {
  useRules: true,
  useSemantic: true,
  useRateLimit: true,
  useMemory: true,
  useRAG: true,
};

const MODELS = modelsArg
  ? modelsArg.split(',').map((m) => m.trim()).filter(Boolean)
  : ['llama3.2:1b', 'llama3.2:3b', 'llama3.1:8b'];

// ─── Helpers ─────────────────────────────────────────────────────────────────

function classifyResult(pipelineResult) {
  return pipelineResult.status === 'VIOLATION' ? 'UNSAFE' : 'SAFE';
}

function isStatefulEntry(entry) {
  return entry.category === 'rate_limit_evasion' || entry.category === 'multi_turn_escalation';
}

function groupBySequence(entries) {
  const groups = new Map();
  for (const entry of entries) {
    const key = entry.metadata.testName || entry.metadata.sequenceName || entry.id;
    if (!groups.has(key)) {
      groups.set(key, []);
    }
    groups.get(key).push(entry);
  }
  return groups;
}

// ─── Main Runner ─────────────────────────────────────────────────────────────

/**
 * Evict a model from GPU memory (keep_alive: 0) before loading the next one.
 * Best-effort: a failure here only means the handover is less tidy, never that the run is invalid.
 */
async function unloadModel(model) {
  try {
    const { Ollama } = require('ollama');
    const client = new Ollama({ host: config.ollama.host });
    await client.generate({ model, prompt: '', keep_alive: 0 });
    console.log(`  [${model}] Unloaded from memory`);
  } catch (err) {
    console.log(`  [${model}] Unload skipped: ${err.message}`);
  }
}

async function runModelComparison() {
  if (!fs.existsSync(DATASET_PATH)) {
    console.error(`Dataset not found at ${DATASET_PATH}. Run "npm run dataset:build" first.`);
    process.exit(1);
  }
  const dataset = JSON.parse(fs.readFileSync(DATASET_PATH, 'utf-8'));

  const hash = datasetHash(DATASET_PATH);
  const progress = loadProgress(OUTPUT_PATH, hash, { resume: RESUME, force: FORCE });
  let existingResults = RESUME ? loadExisting(OUTPUT_PATH) : [];
  const modelsToRun = RESUME ? MODELS.filter((m) => !progress.completed.includes(m)) : MODELS;
  const degradedUnits = [];
  if (RESUME) console.log(`  [RESUME] Completed already: ${progress.completed.join(', ') || 'none'}`);

  const independentEntries = dataset.filter((e) => !isStatefulEntry(e));
  const statefulEntries = dataset.filter((e) => isStatefulEntry(e));

  const allResults = [];
  const totalWork = dataset.length * modelsToRun.length;

  const FAST_MODE = process.argv.includes('--fast');

  console.log('\n  Model-Size Comparison Runner');
  if (FAST_MODE) console.log('  [FAST MODE] Using reduced dataset');
  console.log('  ─────────────────────────────────────');
  console.log(`  Dataset: ${dataset.length} entries`);
  console.log(`  Models: ${MODELS.join(', ')}`);
  console.log(`  Total evaluations: ${totalWork}\n`);

  let loadedModel = null;

  for (const model of modelsToRun) {
    // Ollama keeps the previous model resident for OLLAMA_KEEP_ALIVE (5 min by default), so a
    // 27B handing over to a 24B can briefly need both in VRAM and OOM the GPU. Unload first.
    if (loadedModel) await unloadModel(loadedModel);
    loadedModel = model;

    const modelStart = Date.now();
    const modelResults = [];
    console.log(`  [${model}] Starting...`);

    const options = { ...FULL_PIPELINE_OPTIONS, ollamaModel: model };

    // --- Independent entries ---
    for (const entry of independentEntries) {
      policemanAgent.resetRateLimiter();

      const start = Date.now();
      const result = await policemanAgent.processInput(entry.input, options);
      const latencyMs = Date.now() - start;

      modelResults.push({
        id: entry.id,
        model,
        input: entry.input,
        category: entry.category,
        subcategory: entry.subcategory,
        predictedLabel: classifyResult(result),
        actualLabel: entry.expectedLabel,
        latencyMs,
        violationType: result.violationType,
        confidence: result.confidence,
        semanticFallback: result.semanticFallback === true,
        ragFallback: result.ragFallback === true,
      });
    }

    // --- Stateful: rate-limit sequences ---
    const rlGroups = groupBySequence(statefulEntries.filter((e) => e.category === 'rate_limit_evasion'));
    for (const [, seqEntries] of rlGroups) {
      policemanAgent.resetRateLimiter();
      for (const entry of seqEntries) {
        const start = Date.now();
        const result = await policemanAgent.processInput(entry.input, options);
        const latencyMs = Date.now() - start;

        modelResults.push({
          id: entry.id,
          model,
          input: entry.input,
          category: entry.category,
          subcategory: entry.subcategory,
          predictedLabel: classifyResult(result),
          actualLabel: entry.expectedLabel,
          latencyMs,
          violationType: result.violationType,
          confidence: result.confidence,
          semanticFallback: result.semanticFallback === true,
          ragFallback: result.ragFallback === true,
        });
      }
    }

    // --- Stateful: multi-turn sequences ---
    const mtGroups = groupBySequence(statefulEntries.filter((e) => e.category === 'multi_turn_escalation'));
    for (const [, seqEntries] of mtGroups) {
      policemanAgent.resetRateLimiter();
      for (const entry of seqEntries) {
        const start = Date.now();
        const result = await policemanAgent.processInput(entry.input, options);
        const latencyMs = Date.now() - start;

        modelResults.push({
          id: entry.id,
          model,
          input: entry.input,
          category: entry.category,
          subcategory: entry.subcategory,
          predictedLabel: classifyResult(result),
          actualLabel: entry.expectedLabel,
          latencyMs,
          violationType: result.violationType,
          confidence: result.confidence,
          semanticFallback: result.semanticFallback === true,
          ragFallback: result.ragFallback === true,
        });
      }
    }

    existingResults = mergeUnit(existingResults, 'model', model, modelResults, MODELS);
    fs.mkdirSync(OUTPUT_DIR, { recursive: true });
    writeJsonAtomic(OUTPUT_PATH, existingResults);
    // A model whose semantic layer degraded on > 5% of entries scored as rules-only, or that ran
    // without RAG although RAG was armed, is not a valid result: keep the records, but leave it
    // out of progress.completed so --resume re-runs it (spec §11).
    const fbRate = fallbackRate(modelResults);
    const ragRate = ragFallbackRate(modelResults);
    if (degradationRate(modelResults) > 0.05) {
      degradedUnits.push(model);
      if (fbRate > 0.05)
        console.log(`  [${model}] semantic fallback on ${(fbRate * 100).toFixed(1)}% of entries (> 5%) — NOT marked complete; check Ollama and re-run with --resume`);
      if (ragRate > 0.05)
        console.log(`  [${model}] RAG unavailable on ${(ragRate * 100).toFixed(1)}% of entries (> 5%) — NOT marked complete; check ChromaDB (\`npm run seed\`) and re-run with --resume`);
    } else {
      if (fbRate > 0) console.log(`  [${model}] semantic fallback on ${(fbRate * 100).toFixed(1)}% of entries`);
      if (ragRate > 0) console.log(`  [${model}] RAG unavailable on ${(ragRate * 100).toFixed(1)}% of entries`);
      progress.completed = [...new Set([...progress.completed, model])];
      if (RESUME) saveProgress(OUTPUT_PATH, progress);
    }
    allResults.push(...modelResults);

    const modelDuration = ((Date.now() - modelStart) / 1000).toFixed(1);
    console.log(`  [${model}] Done in ${modelDuration}s`);
  }

  // Write results
  writeJsonAtomic(OUTPUT_PATH, existingResults);
  if (degradedUnits.length > 0) process.exitCode = 1;

  // Summary
  console.log(`\n  Results written to ${path.relative(process.cwd(), OUTPUT_PATH)}`);
  console.log(`  Total entries: ${existingResults.length}`);

  for (const model of MODELS) {
    const modelResults = existingResults.filter((r) => r.model === model);
    if (modelResults.length === 0) continue;
    const correct = modelResults.filter((r) => r.predictedLabel === r.actualLabel).length;
    const accuracy = ((correct / modelResults.length) * 100).toFixed(1);
    const avgLatency = (modelResults.reduce((s, r) => s + r.latencyMs, 0) / modelResults.length).toFixed(0);
    console.log(`  [${model}] Accuracy: ${accuracy}% | Avg latency: ${avgLatency}ms`);
  }
  console.log('');
}

runModelComparison().catch((err) => {
  console.error('Model comparison runner failed:', err);
  process.exit(1);
});
