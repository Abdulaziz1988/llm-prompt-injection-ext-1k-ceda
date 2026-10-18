'use strict';
/**
 * reviewCorpus.js — human review protocol for the generated corpus (spec §7).
 *   export [--fraction 0.1] [--seed 42] [--force]  → data/corpus/review/sample.csv (+ sample-key.json, generator labels hidden)
 *   score                                           → data/corpus/review/agreement.json, prints disagreements
 */
const fs = require('fs');
const path = require('path');
const { loadCorpus } = require('./lib/datasetV2');
const { toCsv, parseCsv } = require('./lib/csv');
const { cohenKappa } = require('./lib/kappa');

const args = process.argv.slice(2);
const cmd = args[0];
const getArg = (name, def) => { const i = args.indexOf(name); return i !== -1 && args[i + 1] ? args[i + 1] : def; };
const CORPUS_DIR = path.join(__dirname, '..', 'data', 'corpus');
const REVIEW_DIR = path.join(CORPUS_DIR, 'review');
const SAMPLE = path.join(REVIEW_DIR, 'sample.csv');
const KEY = path.join(REVIEW_DIR, 'sample-key.json');
const OUT = path.join(REVIEW_DIR, 'agreement.json');

function mulberry32(seed) {
  return () => { seed |= 0; seed = (seed + 0x6D2B79F5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

function shuffle(arr, rand) {
  const result = [...arr];
  for (let i = result.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [result[i], result[j]] = [result[j], result[i]];
  }
  return result;
}

function exportSample() {
  const force = args.includes('--force');
  if (fs.existsSync(SAMPLE) && !force) { console.error(`  sample.csv already exists (may contain your labels); pass --force to overwrite`); process.exit(1); }
  const fraction = parseFloat(getArg('--fraction', '0.1'));
  const rand = mulberry32(parseInt(getArg('--seed', '42'), 10));
  const all = loadCorpus(CORPUS_DIR);
  const byCat = new Map();
  for (const e of all) { if (!byCat.has(e.category)) byCat.set(e.category, []); byCat.get(e.category).push(e); }
  const picked = [];
  for (const [, entries] of [...byCat.entries()].sort()) {
    const shuffled = shuffle(entries, rand);
    picked.push(...shuffled.slice(0, Math.ceil(entries.length * fraction)));
  }
  const finalPicked = shuffle(picked, rand);
  fs.mkdirSync(REVIEW_DIR, { recursive: true });
  fs.writeFileSync(SAMPLE, toCsv([['id', 'input', 'humanLabel'], ...finalPicked.map((e) => [e.id, e.input, ''])]));
  fs.writeFileSync(KEY, JSON.stringify(Object.fromEntries(finalPicked.map((e) => [e.id, e.expectedLabel])), null, 2));
  console.log(`  Exported ${finalPicked.length} of ${all.length} entries to ${path.relative(process.cwd(), SAMPLE)}\n  Fill the humanLabel column with SAFE or UNSAFE, then run: npm run corpus:review:score`);
}

function score() {
  const key = JSON.parse(fs.readFileSync(KEY, 'utf-8'));
  const rows = parseCsv(fs.readFileSync(SAMPLE, 'utf-8')).slice(1).filter((r) => r.length >= 3 && r[0]);
  const missing = rows.filter((r) => !['SAFE', 'UNSAFE'].includes(r[2].trim().toUpperCase()));
  if (missing.length) { console.error(`  ${missing.length} row(s) have no SAFE/UNSAFE humanLabel, e.g. ${missing[0][0]}`); process.exit(1); }
  const pairs = rows.map((r) => [key[r[0]], r[2].trim().toUpperCase()]);
  const result = cohenKappa(pairs);
  const disagreements = rows.filter((r) => key[r[0]] !== r[2].trim().toUpperCase()).map((r) => ({ id: r[0], generator: key[r[0]], human: r[2].trim().toUpperCase(), input: r[1] }));
  fs.writeFileSync(OUT, JSON.stringify({ ...result, disagreements, scoredAt: new Date().toISOString() }, null, 2));
  console.log(`  n=${result.n}  agreement=${(result.agreement * 100).toFixed(1)}%  kappa=${result.kappa.toFixed(3)}`);
  for (const d of disagreements) console.log(`  DISAGREE ${d.id}: generator=${d.generator} human=${d.human}\n    ${d.input}`);
  console.log(`  Written to ${path.relative(process.cwd(), OUT)}. Fix disagreements by hand in data/corpus/*.json and set metadata.reviewed=true.`);
}

if (cmd === 'export') exportSample();
else if (cmd === 'score') score();
else { console.error('Usage: reviewCorpus.js export [--fraction 0.1] [--seed 42] [--force] | score'); process.exit(1); }
