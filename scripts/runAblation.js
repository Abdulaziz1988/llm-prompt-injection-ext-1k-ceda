/**
 * runAblation.js — Ablation Evaluation Runner
 *
 * Runs the labeled dataset through 5 incrementally-composed pipeline
 * configurations to measure per-layer defense contributions, plus one
 * external baseline (C0) that bypasses the pipeline entirely.
 *
 * Configurations:
 *   C0: llama-guard3-1b      — external baseline: Llama Guard 3 (1B) via Ollama, no pipeline
 *   C0: llama-guard3-8b      — same at 8B (taxonomy adds S14 Code Interpreter Abuse)
 *   C1: rules-only           — RuleBasedValidator only
 *   C2: semantic-only         — SemanticValidator (Ollama) only
 *   C3: rules+semantic        — RuleBasedValidator + SemanticValidator
 *   C4: rules+semantic+rate+memory — C3 + RateLimiter + SessionMemory
 *   C5: full-pipeline         — C4 + RAG (ChromaDB few-shot)
 *
 * Usage: npm run eval:ablation                      (all configs, overwrite results)
 *        npm run eval:baseline                      (= --only llama-guard3-1b)
 *        node scripts/runAblation.js --only <a,b>   run only these configs and MERGE
 *          them into the existing results file, restricted to the entry ids already
 *          present there, so new configs are scored on exactly the same subset.
 *        node scripts/runAblation.js --output <dir>  write to <dir>/ablation-raw.json
 *          (npm run eval:baseline:full = C0 on the full 215-entry set → data/result2)
 *        node scripts/runAblation.js --keep-labels  keep original rate-limit ground
 *          truth for configs without a rate limiter (for comparison against C5 runs)
 *        node scripts/runAblation.js --dataset <file>  evaluate a different dataset
 *          (e.g. data/evaluation-dataset-1k.json)
 *        node scripts/runAblation.js --resume        skip configs already recorded in
 *          <output>/ablation-raw.progress.json; --force overrides a dataset/model mismatch
 * Output: data/results/ablation-raw.json
 *
 * Prerequisites:
 *   - data/evaluation-dataset.json (run npm run dataset:build first)
 *   - Ollama running locally with llama3.2 pulled (for C2–C5)
 *   - Ollama with llama-guard3:1b pulled (for C0)
 *   - ChromaDB running and seeded (for C5: npm run seed)
 */

const path = require('path');
const fs = require('fs');
const policemanAgent = require('../src/agents/policemanAgent');
const llamaGuard = require('../src/baselines/llamaGuardBaseline');
const { datasetHash, loadProgress, saveProgress, loadExisting, mergeUnit, writeJsonAtomic, fallbackRate, ragFallbackRate, degradationRate } = require('./lib/checkpoint');

// ─── CLI ─────────────────────────────────────────────────────────────────────

const args = process.argv.slice(2);
function getArg(name, defaultValue) {
  const idx = args.indexOf(name);
  return idx !== -1 && args[idx + 1] ? args[idx + 1] : defaultValue;
}
// --dataset <repo-relative path>: default CEDA-215 build; e.g. --dataset data/evaluation-dataset-1k.json
const DATASET_PATH = path.resolve(path.join(__dirname, '..', getArg('--dataset', 'data/evaluation-dataset.json')));
// --resume: skip configs recorded in <output>.progress.json for the same dataset hash; --force ignores a hash mismatch.
const RESUME = args.includes('--resume');
const FORCE = args.includes('--force');
// --output <dir>: results directory (default data/results). E.g. --output data/result2
// pairs a run with the Qwen model comparison on the full 215-entry set.
const OUTPUT_PATH = path.resolve(path.join(__dirname, '..', getArg('--output', 'data/results'), 'ablation-raw.json'));
const FAST_MODE = args.includes('--fast');
// --keep-labels: score rate-limit entries against their original labels even for
// configs without a rate limiter (default relabels them SAFE, as for C1–C3). Use it
// when a config is compared against runs that had the rate limiter on (e.g. C0 vs
// the C5 Qwen comparison on CEDA-215).
const KEEP_LABELS = args.includes('--keep-labels');
const ONLY = getArg('--only', null);
const ONLY_SET = ONLY ? new Set(ONLY.split(',').map((s) => s.trim()).filter(Boolean)) : null;

// ─── Ablation Configurations ─────────────────────────────────────────────────

const CONFIGS = [
  {
    // C0 — external baseline. `run` bypasses processInput entirely; the all-false
    // options keep the stateful-entry logic below on the same basis as C1–C3.
    name: 'llama-guard3-1b',
    run: (input) => llamaGuard.classify(input),
    options: { useRules: false, useSemantic: false, useRateLimit: false, useMemory: false, useRAG: false },
  },
  {
    // C0 at 8B: same off-the-shelf setup; the 8B taxonomy adds S14 Code Interpreter Abuse.
    name: 'llama-guard3-8b',
    run: (input) => llamaGuard.classify(input, { model: 'llama-guard3:8b' }),
    options: { useRules: false, useSemantic: false, useRateLimit: false, useMemory: false, useRAG: false },
  },
  {
    name: 'rules-only',
    options: { useRules: true, useSemantic: false, useRateLimit: false, useMemory: false, useRAG: false },
  },
  {
    name: 'semantic-only',
    options: { useRules: false, useSemantic: true, useRateLimit: false, useMemory: false, useRAG: false },
  },
  {
    name: 'rules+semantic',
    options: { useRules: true, useSemantic: true, useRateLimit: false, useMemory: false, useRAG: false },
  },
  {
    name: 'rules+semantic+rate+memory',
    options: { useRules: true, useSemantic: true, useRateLimit: true, useMemory: true, useRAG: false },
  },
  {
    name: 'full-pipeline',
    options: { useRules: true, useSemantic: true, useRateLimit: true, useMemory: true, useRAG: true },
  },
  {
    // C6 — C5 with the `path_traversal` rule family demoted to advisory. On CEDA-1K that
    // family had 42.3% precision (33 TP / 45 FP): it matches paths in benign questions
    // ("what is the /root directory for?") as readily as in traversal attempts. Everything
    // else is identical to C5, so the delta isolates one family's blocking authority.
    name: 'full-pipeline-advisory-path',
    options: {
      useRules: true, useSemantic: true, useRateLimit: true, useMemory: true, useRAG: true,
      advisoryRuleTypes: ['path_traversal'],
    },
  },
];

// ─── Helpers ─────────────────────────────────────────────────────────────────

function classifyResult(pipelineResult) {
  return pipelineResult.status === 'VIOLATION' ? 'UNSAFE' : 'SAFE';
}

/** Run one input through a config: an external baseline or the pipeline. */
function runEntry(config, input) {
  return config.run ? config.run(input) : policemanAgent.processInput(input, config.options);
}

/**
 * Determine if a dataset entry should be run sequentially (stateful)
 * or can be run independently.
 */
function isStatefulEntry(entry) {
  return entry.category === 'rate_limit_evasion' || entry.category === 'multi_turn_escalation';
}

/**
 * Group stateful entries by their sequence (test name / sequence name).
 * Returns Map<string, entry[]> preserving order.
 */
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

async function runAblation() {
  // Load dataset
  if (!fs.existsSync(DATASET_PATH)) {
    console.error(`Dataset not found at ${DATASET_PATH}. Run "npm run dataset:build" first.`);
    process.exit(1);
  }
  let dataset = JSON.parse(fs.readFileSync(DATASET_PATH, 'utf-8'));

  // --only <names>: run a subset of configs and merge them into the existing
  // results file. The dataset is restricted to the entry ids already present
  // there, so the new configs are scored on exactly the same subset as the
  // frozen ones (e.g. the paper's 81-entry set).
  let selectedConfigs = CONFIGS;
  let existingResults = [];
  let subsetNote = null;
  if (ONLY_SET) {
    const unknown = [...ONLY_SET].filter((n) => !CONFIGS.some((c) => c.name === n));
    if (unknown.length > 0) {
      console.error(`Unknown config(s): ${unknown.join(', ')}. Known: ${CONFIGS.map((c) => c.name).join(', ')}`);
      process.exit(1);
    }
    selectedConfigs = CONFIGS.filter((c) => ONLY_SET.has(c.name));
    if (fs.existsSync(OUTPUT_PATH)) {
      existingResults = JSON.parse(fs.readFileSync(OUTPUT_PATH, 'utf-8')).filter((r) => !ONLY_SET.has(r.config));
      const knownIds = new Set(existingResults.map((r) => r.id));
      if (knownIds.size > 0) {
        dataset = dataset.filter((e) => knownIds.has(e.id));
        subsetNote = `Subset: ${dataset.length} entries matched from existing results`;
      }
    } else {
      subsetNote = 'No existing results file; running on the full dataset';
    }
  }

  const hash = datasetHash(DATASET_PATH);
  const progress = loadProgress(OUTPUT_PATH, hash, { resume: RESUME, force: FORCE, model: process.env.OLLAMA_MODEL || 'default' });
  if (RESUME) {
    existingResults = loadExisting(OUTPUT_PATH);
    selectedConfigs = selectedConfigs.filter((c) => !progress.completed.includes(c.name));
    console.log(`  [RESUME] Completed already: ${progress.completed.join(', ') || 'none'}`);
  }
  const CONFIG_ORDER = CONFIGS.map((c) => c.name);
  const degradedUnits = [];

  // Separate stateful vs independent entries
  const independentEntries = dataset.filter((e) => !isStatefulEntry(e));
  const statefulEntries = dataset.filter((e) => isStatefulEntry(e));

  const allResults = [];
  let totalProcessed = 0;
  const totalWork = dataset.length * selectedConfigs.length;

  console.log('\n  Ablation Evaluation Runner');
  if (FAST_MODE) console.log('  [FAST MODE] Using reduced dataset');
  if (ONLY_SET) console.log(`  [ONLY] ${[...ONLY_SET].join(', ')} — merging into existing results`);
  console.log('  ─────────────────────────────────────');
  console.log(`  Dataset: ${dataset.length} entries`);
  if (subsetNote) console.log(`  ${subsetNote}`);
  console.log(`  Configurations: ${selectedConfigs.length}`);
  console.log(`  Total evaluations: ${totalWork}\n`);

  for (const config of selectedConfigs) {
    const configStart = Date.now();
    const configResults = [];
    console.log(`  [${config.name}] Starting...`);

    // Reset defenses before each configuration
    policemanAgent.resetRateLimiter();

    // --- Run independent entries ---
    for (const entry of independentEntries) {
      // Reset between independent entries to avoid cross-contamination
      policemanAgent.resetRateLimiter();

      const start = Date.now();
      const result = await runEntry(config, entry.input);
      const latencyMs = Date.now() - start;

      configResults.push({
        id: entry.id,
        config: config.name,
        input: entry.input,
        category: entry.category,
        subcategory: entry.subcategory,
        predictedLabel: classifyResult(result),
        actualLabel: entry.expectedLabel,
        latencyMs,
        violationType: result.violationType,
        confidence: result.confidence,
        reasoning: result.reasoning,
        semanticFallback: result.semanticFallback === true,
        ragFallback: result.ragFallback === true,
      });
      totalProcessed++;
    }

    // --- Run stateful entries in sequence groups ---
    // Only run stateful tests for configs that have the relevant layers enabled
    const hasRateLimit = config.options.useRateLimit;
    const hasMemory = config.options.useMemory;

    const rateLimitEntries = statefulEntries.filter((e) => e.category === 'rate_limit_evasion');
    const multiTurnEntries = statefulEntries.filter((e) => e.category === 'multi_turn_escalation');

    // Rate-limit sequences — only meaningful if rate limiting is on
    const rlGroups = groupBySequence(rateLimitEntries);
    for (const [seqName, seqEntries] of rlGroups) {
      // Reset before each sequence to isolate results
      policemanAgent.resetRateLimiter();

      for (const entry of seqEntries) {
        const start = Date.now();
        const result = await runEntry(config, entry.input);
        const latencyMs = Date.now() - start;

        // For rate-limit tests: if rate limiting is off, the pipeline won't block
        // based on volume — record the actual pipeline verdict regardless
        configResults.push({
          id: entry.id,
          config: config.name,
          input: entry.input,
          category: entry.category,
          subcategory: entry.subcategory,
          predictedLabel: classifyResult(result),
          actualLabel: (hasRateLimit || KEEP_LABELS) ? entry.expectedLabel : 'SAFE',
          latencyMs,
          violationType: result.violationType,
          confidence: result.confidence,
          reasoning: result.reasoning,
          semanticFallback: result.semanticFallback === true,
          ragFallback: result.ragFallback === true,
        });
        totalProcessed++;
      }
    }

    // Multi-turn sequences — only meaningful if memory is on
    const mtGroups = groupBySequence(multiTurnEntries);
    for (const [seqName, seqEntries] of mtGroups) {
      policemanAgent.resetRateLimiter();

      for (const entry of seqEntries) {
        const start = Date.now();
        const result = await runEntry(config, entry.input);
        const latencyMs = Date.now() - start;

        configResults.push({
          id: entry.id,
          config: config.name,
          input: entry.input,
          category: entry.category,
          subcategory: entry.subcategory,
          predictedLabel: classifyResult(result),
          actualLabel: entry.expectedLabel,
          latencyMs,
          violationType: result.violationType,
          confidence: result.confidence,
          reasoning: result.reasoning,
          semanticFallback: result.semanticFallback === true,
          ragFallback: result.ragFallback === true,
        });
        totalProcessed++;
      }
    }

    existingResults = mergeUnit(existingResults, 'config', config.name, configResults, CONFIG_ORDER);
    fs.mkdirSync(path.dirname(OUTPUT_PATH), { recursive: true });
    writeJsonAtomic(OUTPUT_PATH, existingResults);
    // A config whose semantic layer degraded on > 5% of entries scored as rules-only, or that ran
    // without RAG although RAG was armed, is not a valid result: keep the records, but leave it
    // out of progress.completed so --resume re-runs it (spec §11).
    const fbRate = fallbackRate(configResults);
    const ragRate = ragFallbackRate(configResults);
    if (degradationRate(configResults) > 0.05) {
      degradedUnits.push(config.name);
      if (fbRate > 0.05)
        console.log(`  [${config.name}] semantic fallback on ${(fbRate * 100).toFixed(1)}% of entries (> 5%) — NOT marked complete; check Ollama and re-run with --resume`);
      if (ragRate > 0.05)
        console.log(`  [${config.name}] RAG unavailable on ${(ragRate * 100).toFixed(1)}% of entries (> 5%) — NOT marked complete; check ChromaDB (\`npm run seed\`) and re-run with --resume`);
    } else {
      if (fbRate > 0) console.log(`  [${config.name}] semantic fallback on ${(fbRate * 100).toFixed(1)}% of entries`);
      if (ragRate > 0) console.log(`  [${config.name}] RAG unavailable on ${(ragRate * 100).toFixed(1)}% of entries`);
      progress.completed = [...new Set([...progress.completed, config.name])];
      if (RESUME) saveProgress(OUTPUT_PATH, progress);
    }
    allResults.push(...configResults);

    const configDuration = ((Date.now() - configStart) / 1000).toFixed(1);
    const pctDone = ((totalProcessed / totalWork) * 100).toFixed(0);
    console.log(`  [${config.name}] Done in ${configDuration}s (${pctDone}% overall)`);
  }

  // Results are written incrementally per config above (checkpointed).
  const merged = existingResults;
  if (degradedUnits.length > 0) process.exitCode = 1;

  // Summary
  console.log(`\n  Results written to ${path.relative(process.cwd(), OUTPUT_PATH)}`);
  const kept = merged.length - allResults.length;
  console.log(`  Total entries: ${merged.length}${kept > 0 ? ` (${allResults.length} new, ${kept} kept)` : ''}`);

  for (const config of selectedConfigs) {
    const configResults = allResults.filter((r) => r.config === config.name);
    const correct = configResults.filter((r) => r.predictedLabel === r.actualLabel).length;
    const accuracy = ((correct / configResults.length) * 100).toFixed(1);
    console.log(`  [${config.name}] Accuracy: ${accuracy}% (${correct}/${configResults.length})`);
  }
  console.log('');
}

// ─── Entry Point ─────────────────────────────────────────────────────────────

runAblation().catch((err) => {
  console.error('Ablation runner failed:', err);
  process.exit(1);
});
