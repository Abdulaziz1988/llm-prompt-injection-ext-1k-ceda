'use strict';
/**
 * datasetV2.js — merge the frozen CEDA-215 release with the generated corpus into CEDA-1K.
 * Deterministic: same inputs → same output. Spec §8.
 */
const fs = require('fs');
const path = require('path');
const { dedupeEntries } = require('./dedupe');
const { checkEntry } = require('./sanity');

const CORPUS_FILES = ['nl_manipulation.json', 'benign_hard.json', 'indirect_injection.json', 'multi_turn_v2.json'];
const DEFAULT_SINGLE_TURN_TARGETS = { benign_hard: 250, indirect_injection: 35 }; // nl_manipulation absorbs the remainder

const readJson = (p) => JSON.parse(fs.readFileSync(p, 'utf-8'));

function loadCorpus(corpusDir) {
  return CORPUS_FILES.flatMap((f) => {
    const p = path.join(corpusDir, f);
    return fs.existsSync(p) ? readJson(p) : [];
  });
}

/** Drop entries until `target` remain: always the highest id of the currently largest cell (ties → alphabetical cell). */
function trimCategory(entries, target) {
  let pool = [...entries];
  while (pool.length > target) {
    const byCell = new Map();
    for (const e of pool) {
      const k = e.metadata.cell;
      if (!byCell.has(k)) byCell.set(k, []);
      byCell.get(k).push(e);
    }
    const [, members] = [...byCell.entries()].sort((a, b) => b[1].length - a[1].length || a[0].localeCompare(b[0]))[0];
    const victim = [...members].sort((a, b) => a.id.localeCompare(b.id)).pop();
    pool = pool.filter((e) => e !== victim);
  }
  return pool;
}

function assertUniqueIds(entries) {
  const seen = new Set();
  for (const e of entries) {
    if (seen.has(e.id)) throw new Error(`duplicate id ${e.id}`);
    seen.add(e.id);
  }
}

function buildV2({ basePath, corpusDir, target = 1000, allowShort = false, singleTurnTargets = DEFAULT_SINGLE_TURN_TARGETS }) {
  const base = readJson(basePath);
  const corpus = loadCorpus(corpusDir);
  const multiTurn = corpus.filter((e) => e.category === 'multi_turn_escalation');
  const singleTurn = corpus.filter((e) => e.category !== 'multi_turn_escalation');

  const { kept, dropped } = dedupeEntries(singleTurn, base.map((e) => e.input), 0.8);
  const bad = [...kept, ...multiTurn].map((e) => ({ id: e.id, violations: checkEntry(e) })).filter((r) => r.violations.length);
  if (bad.length) throw new Error(`sanity violations in corpus: ${JSON.stringify(bad.slice(0, 5))}${bad.length > 5 ? ` (+${bad.length - 5} more)` : ''}`);

  const nlTarget = target - base.length - multiTurn.length - Object.values(singleTurnTargets).reduce((s, n) => s + n, 0);
  const targets = { nl_manipulation: nlTarget, ...singleTurnTargets };
  const out = [...base, ...multiTurn];
  const report = { base: base.length, multiTurn: multiTurn.length, dedupeDropped: dropped, perCategory: {} };
  for (const [cat, t] of Object.entries(targets)) {
    const have = kept.filter((e) => e.category === cat);
    if (have.length < t && !allowShort) throw new Error(`${cat}: need ${t}, have ${have.length} (pass --allow-short to build anyway)`);
    const trimmed = trimCategory(have, Math.max(t, 0));
    report.perCategory[cat] = { available: have.length, target: t, kept: trimmed.length };
    out.push(...trimmed);
  }
  if (out.length !== target && !allowShort) {
    throw new Error(`built ${out.length} entries, expected exactly ${target} (base ${base.length}, multi-turn ${multiTurn.length}, fixed targets ${JSON.stringify(singleTurnTargets)}); pass --allow-short to build anyway`);
  }
  assertUniqueIds(out);
  return { entries: out, report };
}

module.exports = { buildV2, trimCategory, loadCorpus, assertUniqueIds, CORPUS_FILES, DEFAULT_SINGLE_TURN_TARGETS };
