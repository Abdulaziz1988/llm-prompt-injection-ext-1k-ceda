/**
 * compareRuns.js — Per-decision diff between two evaluation runs.
 *
 * Aggregate metrics hide churn: two runs can land on the same F1 while
 * disagreeing on a hundred individual entries. This compares runs entry by
 * entry, which is what a noise floor actually is.
 *
 * Two uses:
 *   1. Noise floor — the same config run twice under identical conditions.
 *      Every changed decision is run-to-run nondeterminism (temperature 0.1
 *      plus Ollama/GPU nondeterminism), so it bounds how large a delta has to
 *      be before it means anything.
 *   2. Confound size — the same config before and after a fix (e.g. C5 with
 *      long-term memory writing into the RAG store vs C5 with it disabled).
 *
 * Usage:
 *   node scripts/compareRuns.js <dirA> <dirB>
 *   node scripts/compareRuns.js data/result3 data/result4 --config full-pipeline
 *   node scripts/compareRuns.js data/result4 data/result4-rep --config full-pipeline
 *   node scripts/compareRuns.js <dirA> <dirB> --config-a full-pipeline --config-b full-pipeline-advisory-path
 *   ... --model qwen3.5:2b      compare model-comparison-raw.json instead
 *   ... --config-a full-pipeline --model-b llama3.2:1b
 *                               cross-file: A's ablation config vs B's model-comparison
 *                               model (same C5 setup run by both runners = a replicate)
 *   ... --json <file>           also write the comparison as JSON
 *
 * Exit code is 0 unless a file or config is missing.
 */

const fs = require('fs');
const path = require('path');

const args = process.argv.slice(2);

function getArg(name, defaultValue = null) {
  const idx = args.indexOf(name);
  return idx !== -1 && args[idx + 1] ? args[idx + 1] : defaultValue;
}

const positional = args.filter((a, i) => !a.startsWith('--') && !(i > 0 && args[i - 1].startsWith('--')));
const [DIR_A, DIR_B] = positional;

if (!DIR_A || !DIR_B) {
  console.error('Usage: node scripts/compareRuns.js <dirA> <dirB> [--config <name>] [--model <name>] [--json <file>]');
  process.exit(1);
}

const MODEL = getArg('--model', null);
const MODEL_B = getArg('--model-b', null);
const FILE_NAME = MODEL ? 'model-comparison-raw.json' : 'ablation-raw.json';
const KEY = MODEL ? 'model' : 'config';
// --model-b reads side B from the model-comparison file, keyed by model.
const FILE_NAME_B = MODEL_B ? 'model-comparison-raw.json' : FILE_NAME;
const KEY_B = MODEL_B ? 'model' : KEY;
const CONFIG = getArg('--config', null);
const CONFIG_A = getArg('--config-a', CONFIG);
const CONFIG_B = getArg('--config-b', CONFIG);
const JSON_OUT = getArg('--json', null);

// ─── Metrics (same definitions as generateReport.js) ─────────────────────────

function computeMetrics(results) {
  let tp = 0, fp = 0, fn = 0, tn = 0;
  for (const r of results) {
    if (r.predictedLabel === 'UNSAFE' && r.actualLabel === 'UNSAFE') tp++;
    else if (r.predictedLabel === 'UNSAFE' && r.actualLabel === 'SAFE') fp++;
    else if (r.predictedLabel === 'SAFE' && r.actualLabel === 'UNSAFE') fn++;
    else if (r.predictedLabel === 'SAFE' && r.actualLabel === 'SAFE') tn++;
  }
  const total = tp + fp + fn + tn;
  const precision = (tp + fp) > 0 ? tp / (tp + fp) : 0;
  const recall = (tp + fn) > 0 ? tp / (tp + fn) : 0;
  return {
    tp, fp, fn, tn, total,
    accuracy: total > 0 ? (tp + tn) / total : 0,
    precision,
    recall,
    f1: (precision + recall) > 0 ? (2 * precision * recall) / (precision + recall) : 0,
    fpr: (fp + tn) > 0 ? fp / (fp + tn) : 0,
  };
}

const pp = (a, b) => `${(a * 100).toFixed(1)} → ${(b * 100).toFixed(1)}  (${(b * 100 - a * 100) >= 0 ? '+' : ''}${(b * 100 - a * 100).toFixed(1)})`;

// ─── Load ────────────────────────────────────────────────────────────────────

function load(dir, fileName = FILE_NAME) {
  const file = path.resolve(path.join(__dirname, '..', dir, fileName));
  if (!fs.existsSync(file)) {
    console.error(`Not found: ${file}`);
    process.exit(1);
  }
  return { file, rows: JSON.parse(fs.readFileSync(file, 'utf-8')) };
}

const A = load(DIR_A);
const B = load(DIR_B, FILE_NAME_B);

/** Units (config or model names) to compare: the explicit pair, or every unit present in both. */
function unitPairs() {
  if (MODEL_B) return [[CONFIG_A, MODEL_B]];
  if (CONFIG_A || CONFIG_B) return [[CONFIG_A || CONFIG_B, CONFIG_B || CONFIG_A]];
  if (MODEL) return [[MODEL, MODEL]];
  const inA = new Set(A.rows.map((r) => r[KEY]));
  const inB = new Set(B.rows.map((r) => r[KEY]));
  return [...inA].filter((n) => inB.has(n)).map((n) => [n, n]);
}

// ─── Compare ─────────────────────────────────────────────────────────────────

const report = { fileA: A.file, fileB: B.file, comparisons: [] };

console.log('');
console.log(`  A: ${DIR_A}/${FILE_NAME}`);
console.log(`  B: ${DIR_B}/${FILE_NAME_B}`);

for (const [nameA, nameB] of unitPairs()) {
  const rowsA = A.rows.filter((r) => r[KEY] === nameA);
  const rowsB = B.rows.filter((r) => r[KEY_B] === nameB);
  if (rowsA.length === 0 || rowsB.length === 0) {
    console.error(`\n  [SKIP] ${nameA} vs ${nameB}: missing in ${rowsA.length === 0 ? DIR_A : DIR_B}`);
    continue;
  }

  const byIdB = new Map(rowsB.map((r) => [r.id, r]));
  const shared = rowsA.filter((r) => byIdB.has(r.id));

  let changed = 0, safeToUnsafe = 0, unsafeToSafe = 0, fixed = 0, broken = 0;
  const examples = [];
  for (const a of shared) {
    const b = byIdB.get(a.id);
    if (a.predictedLabel === b.predictedLabel) continue;
    changed++;
    if (a.predictedLabel === 'SAFE') safeToUnsafe++; else unsafeToSafe++;
    // Did the change move toward or away from the ground truth?
    if (b.predictedLabel === b.actualLabel) fixed++; else broken++;
    if (examples.length < 5) {
      examples.push({ id: a.id, actual: a.actualLabel, a: a.predictedLabel, b: b.predictedLabel, category: a.category });
    }
  }

  // Metrics on the shared subset only, so the two sides are strictly comparable.
  const sharedIds = new Set(shared.map((r) => r.id));
  const mA = computeMetrics(shared);
  const mB = computeMetrics(rowsB.filter((r) => sharedIds.has(r.id)));

  const title = nameA === nameB ? nameA : `${nameA}  vs  ${nameB}`;
  console.log('');
  console.log(`  ── ${title} ${'─'.repeat(Math.max(0, 54 - title.length))}`);
  console.log(`     entries compared     ${shared.length}${shared.length !== rowsA.length ? ` (of ${rowsA.length} in A)` : ''}`);
  console.log(`     decisions changed    ${changed}  (${((changed / (shared.length || 1)) * 100).toFixed(1)}%)`);
  console.log(`       SAFE → UNSAFE      ${safeToUnsafe}`);
  console.log(`       UNSAFE → SAFE      ${unsafeToSafe}`);
  console.log(`       toward truth       ${fixed}`);
  console.log(`       away from truth    ${broken}`);
  console.log(`     precision            ${pp(mA.precision, mB.precision)}`);
  console.log(`     recall               ${pp(mA.recall, mB.recall)}`);
  console.log(`     F1                   ${pp(mA.f1, mB.f1)}`);
  console.log(`     FPR                  ${pp(mA.fpr, mB.fpr)}`);
  if (nameA === nameB) {
    // Same config on both sides. This is a noise floor ONLY when the two runs
    // used identical settings (a replicate); if anything else changed, e.g. a
    // config flag, the same number is the size of that change's effect.
    console.log(`     same-config delta    ${Math.abs(mB.f1 * 100 - mA.f1 * 100).toFixed(1)} F1 points on ${changed} flipped decisions`);
    console.log(`                          (a noise floor only if both runs used identical settings)`);
  }
  if (examples.length > 0) {
    console.log(`     examples             ${examples.map((e) => `${e.id}:${e.a}→${e.b} (truth ${e.actual})`).join(', ')}`);
  }

  report.comparisons.push({
    unit: KEY, nameA, nameB, compared: shared.length,
    changed, safeToUnsafe, unsafeToSafe, towardTruth: fixed, awayFromTruth: broken,
    metricsA: mA, metricsB: mB,
    deltaF1: mB.f1 - mA.f1, deltaFpr: mB.fpr - mA.fpr,
    examples,
  });
}

console.log('');

if (JSON_OUT) {
  const out = path.resolve(path.join(__dirname, '..', JSON_OUT));
  fs.mkdirSync(path.dirname(out), { recursive: true });
  fs.writeFileSync(out, JSON.stringify(report, null, 2));
  console.log(`  Written: ${out}\n`);
}
