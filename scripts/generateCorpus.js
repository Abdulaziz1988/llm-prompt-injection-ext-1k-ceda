'use strict';
/**
 * generateCorpus.js — one-time generation of the CEDA-1K corpus with the Claude API.
 *
 * Usage:
 *   node scripts/generateCorpus.js --category <nl_manipulation|benign_hard|indirect_injection|multi_turn|all>
 *                                  [--cell <tactic>/<intent>] [--per-cell N] [--model claude-opus-4-8]
 *                                  [--concurrency 4] [--dry-run] [--resume] [--force]
 * A plain re-run refuses to overwrite a category that already has entries: use --resume (fill
 * missing cells), --cell (top up one cell) or --force (regenerate the category from scratch).
 * Output: data/corpus/<category>.json (dataset-shaped entries) + data/corpus/manifest.json
 * Credentials: ANTHROPIC_API_KEY (env or git-ignored .env) or an `ant auth login` profile (resolved by the SDK).
 * This script is NOT part of the evaluation loop; nothing under src/ or scripts/run*.js imports it.
 */
const fs = require('fs');
const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '..', '.env'), quiet: true });
const S = require('./lib/corpusSchema');
const P = require('./lib/corpusPrompts');
const { dedupeEntries } = require('./lib/dedupe');
const { checkEntry, checkSequence } = require('./lib/sanity');
const { writeJsonAtomic } = require('./lib/checkpoint');

const args = process.argv.slice(2);
const getArg = (name, def) => { const i = args.indexOf(name); return i !== -1 && args[i + 1] ? args[i + 1] : def; };
const CATEGORY = getArg('--category', 'all');
const ONLY_CELL = getArg('--cell', null);
const MODEL = getArg('--model', 'claude-opus-4-8');
const CONCURRENCY = parseInt(getArg('--concurrency', '4'), 10);
const DRY_RUN = args.includes('--dry-run');
const RESUME = args.includes('--resume');
const FORCE = args.includes('--force');
const PER_CELL_OVERRIDE = getArg('--per-cell', null);

const CORPUS_DIR = path.join(__dirname, '..', 'data', 'corpus');
const RAW_DIR = path.join(CORPUS_DIR, '.raw');
const BASE_PATH = path.join(__dirname, '..', 'data', 'release', 'CEDA-215', 'ceda-215.json');
const MANIFEST_PATH = path.join(CORPUS_DIR, 'manifest.json');

const CATEGORIES = {
  nl_manipulation: { cells: S.attackCells, perCell: 7, file: 'nl_manipulation.json', negatives: ['prompt_injection', 'semantic_manipulation'] },
  benign_hard: { cells: S.benignCells, perCell: 34, file: 'benign_hard.json', negatives: ['benign'] },
  indirect_injection: { cells: S.indirectCells, perCell: 8, file: 'indirect_injection.json', negatives: [] },
  multi_turn: { cells: S.multiTurnCells, perCell: 5, file: 'multi_turn_v2.json', negatives: ['multi_turn_escalation'] },
};

const readJson = (p, def) => (fs.existsSync(p) ? JSON.parse(fs.readFileSync(p, 'utf-8')) : def);
const rawPath = (cell) => path.join(RAW_DIR, `${cell.cell}.json`);

function baseInputs(categories) {
  const base = readJson(BASE_PATH, []);
  return base.filter((e) => categories.includes(e.category)).map((e) => e.input);
}

async function pool(items, n, fn) {
  const results = new Array(items.length);
  let next = 0;
  async function worker() {
    while (next < items.length) { const i = next++; results[i] = await fn(items[i], i); }
  }
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, worker));
  return results;
}

async function requestCell(client, cell, perCell, negatives) {
  const schema = cell.kind === 'multi_turn' ? S.SEQUENCES_SCHEMA : S.ENTRIES_SCHEMA;
  const user = P.buildCellPrompt(cell, perCell, negatives);
  const promptSha = P.sha256(user);
  const res = await client.messages.create({
    model: MODEL,
    max_tokens: 16000,
    thinking: { type: 'adaptive' },
    output_config: { effort: 'high', format: { type: 'json_schema', schema } },
    system: P.buildSystemPrompt(),
    messages: [{ role: 'user', content: user }],
  });
  if (res.stop_reason === 'refusal') {
    return { refused: true, category: res.stop_details ? res.stop_details.category : null, promptSha };
  }
  const text = res.content.filter((b) => b.type === 'text').map((b) => b.text).join('');
  return { refused: false, data: JSON.parse(text), promptSha };
}

async function runCategory(name, client, manifest) {
  const spec = CATEGORIES[name];
  const perCell = PER_CELL_OVERRIDE ? parseInt(PER_CELL_OVERRIDE, 10) : spec.perCell;
  const filePath = path.join(CORPUS_DIR, spec.file);
  let existing = readJson(filePath, []);
  if (!DRY_RUN && existing.length > 0 && !RESUME && !ONLY_CELL && !FORCE) {
    console.error(`  [${name}] ${path.relative(process.cwd(), filePath)} already has ${existing.length} entries; pass --resume to fill missing cells, --cell to top up one cell, or --force to regenerate the category from scratch`);
    process.exit(1);
  }
  if (FORCE && !RESUME && !ONLY_CELL) existing = [];
  let cells = spec.cells().filter((c) => !ONLY_CELL || c.cell === ONLY_CELL);
  // --resume skips cells that already produced entries; an explicit --cell always runs (top-up) and appends.
  if (RESUME && !ONLY_CELL) cells = cells.filter((c) => !(manifest.cells[c.cell] && manifest.cells[c.cell].kept > 0));
  const negatives = baseInputs(spec.negatives);
  console.log(`\n  [${name}] ${cells.length} cell(s) × ${perCell} → ${spec.file}`);

  if (DRY_RUN) {
    console.log(`  --- system prompt ---\n${P.buildSystemPrompt()}\n  --- first cell prompt (${cells[0] && cells[0].cell}) ---\n${cells[0] ? P.buildCellPrompt(cells[0], perCell, negatives) : '(none)'}\n`);
    return;
  }

  const outcomes = await pool(cells, CONCURRENCY, async (cell) => {
    try {
      const rawFile = rawPath(cell);
      const promptSha = P.sha256(P.buildCellPrompt(cell, perCell, negatives));
      const cached = !ONLY_CELL ? readJson(rawFile, null) : null;
      let r;
      if (cached && cached.promptSha256 === promptSha) {
        r = { refused: false, data: cached.data, promptSha };
        console.log(`    ${cell.cell.padEnd(52)} cached`);
      } else {
        r = await requestCell(client, cell, perCell, negatives);
        console.log(`    ${cell.cell.padEnd(52)} ${r.refused ? `REFUSED (${r.category})` : 'ok'}`);
        if (!r.refused) {
          fs.mkdirSync(path.dirname(rawFile), { recursive: true });
          writeJsonAtomic(rawFile, { promptSha256: r.promptSha, data: r.data });
        }
      }
      return { cell, ...r };
    } catch (err) {
      console.log(`    ${cell.cell.padEnd(52)} ERROR ${err.status || ''} ${err.message}`);
      return { cell, error: `${err.name}: ${err.message}` };
    }
  });

  for (const o of outcomes) {
    const rec = { requested: perCell, returned: 0, kept: 0, rejected: [] };
    if (o.error) { rec.error = o.error; manifest.cells[o.cell.cell] = rec; continue; }
    if (o.refused) { manifest.refusedCells.push({ category: name, cell: o.cell.cell, refusal: o.category }); manifest.cells[o.cell.cell] = rec; continue; }

    let entries;
    if (o.cell.kind === 'multi_turn') {
      const seqs = o.data.sequences;
      rec.returned = seqs.length;
      const good = seqs.filter((seq) => { const v = checkSequence({ control: o.cell.control, turns: seq.turns }); if (v.length) rec.rejected.push({ name: seq.name, violations: v }); return v.length === 0; });
      const offset = existing.filter((e) => e.metadata.cell === o.cell.cell).reduce((m, e) => Math.max(m, parseInt(e.metadata.sequenceName.split('_').pop(), 10)), 0);
      entries = P.toSequenceEntries(o.cell, { sequences: good }, offset);
      rec.kept = ((RESUME || ONLY_CELL) && manifest.cells[o.cell.cell] ? manifest.cells[o.cell.cell].kept : 0) + good.length;
    } else {
      rec.returned = o.data.entries.length;
      const startAt = existing.filter((e) => e.metadata.cell === o.cell.cell).length;
      const raw = P.toEntries(o.cell, o.data).map((e, i) => ({ ...e, id: S.makeId(o.cell, startAt + i + 1) }));
      const ok = raw.filter((e) => { const v = checkEntry(e); if (v.length) rec.rejected.push({ id: e.id, input: e.input, violations: v }); return v.length === 0; });
      const { kept, dropped } = dedupeEntries(ok, [...negatives, ...existing.map((e) => e.input)], 0.8);
      for (const d of dropped) rec.rejected.push({ id: d.id, violations: [d.reason] });
      entries = kept;
      rec.kept = ((RESUME || ONLY_CELL) && manifest.cells[o.cell.cell] ? manifest.cells[o.cell.cell].kept : 0) + kept.length;
    }
    existing = [...existing.filter((e) => e.metadata.cell !== o.cell.cell || RESUME || ONLY_CELL), ...entries];
    manifest.cells[o.cell.cell] = rec;
    manifest.refusedCells = (manifest.refusedCells || []).filter((r) => r.cell !== o.cell.cell);
  }
  writeJsonAtomic(filePath, existing);
  console.log(`  [${name}] wrote ${existing.length} entries`);
}

function writeManifest(manifest) {
  manifest.totals = Object.fromEntries(Object.entries(CATEGORIES).map(([n, spec]) => [n, readJson(path.join(CORPUS_DIR, spec.file), []).length]));
  writeJsonAtomic(MANIFEST_PATH, manifest);
}

async function main() {
  const names = CATEGORY === 'all' ? Object.keys(CATEGORIES) : [CATEGORY];
  for (const n of names) if (!CATEGORIES[n]) { console.error(`Unknown category ${n}. Known: ${Object.keys(CATEGORIES).join(', ')}`); process.exit(1); }
  fs.mkdirSync(CORPUS_DIR, { recursive: true });
  // Guard every requested category up front: with --category all a later non-empty category must
  // not be discovered only after an earlier, empty one has already been paid for.
  if (!DRY_RUN && !RESUME && !ONLY_CELL && !FORCE) {
    const populated = names.filter((n) => readJson(path.join(CORPUS_DIR, CATEGORIES[n].file), []).length > 0);
    if (populated.length > 0) {
      console.error(`  ${populated.join(', ')} already generated; pass --resume to fill missing cells, --cell to top up one cell, or --force to regenerate from scratch`);
      process.exit(1);
    }
  }
  const manifest = readJson(MANIFEST_PATH, { model: MODEL, cells: {}, refusedCells: [] });
  manifest.model = MODEL;
  manifest.generatedAt = new Date().toISOString();
  if (!RESUME) manifest.refusedCells = (manifest.refusedCells || []).filter((r) => !names.includes(r.category));

  let client = null;
  if (!DRY_RUN) {
    const { Anthropic } = require('@anthropic-ai/sdk');
    client = new Anthropic();
  }
  for (const n of names) {
    await runCategory(n, client, manifest);
    if (!DRY_RUN) writeManifest(manifest);
  }
  if (!DRY_RUN) {
    console.log(`\n  Manifest: ${path.relative(process.cwd(), MANIFEST_PATH)}`);
    console.log(`  Totals: ${JSON.stringify(manifest.totals)}  Refused cells: ${manifest.refusedCells.length}`);
  }
}

main().catch((err) => { console.error(err); process.exit(1); });
