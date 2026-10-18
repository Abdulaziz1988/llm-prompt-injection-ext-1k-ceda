'use strict';
/** Per-unit checkpointing for the evaluation runners (spec §12). A unit is one config or one model. */
const fs = require('fs');
const crypto = require('crypto');

function datasetHash(p) {
  return crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');
}
function progressPath(outputPath) {
  return outputPath.replace(/\.json$/, '.progress.json');
}
function writeJsonAtomic(p, data) {
  const tmp = `${p}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2));
  fs.renameSync(tmp, p);
}
function loadExisting(outputPath) {
  return fs.existsSync(outputPath) ? JSON.parse(fs.readFileSync(outputPath, 'utf-8')) : [];
}
function loadProgress(outputPath, hash, { resume, force, model = null }) {
  const p = progressPath(outputPath);
  if (!resume || !fs.existsSync(p)) return { datasetHash: hash, completed: [], ...(model ? { model } : {}) };
  const prog = JSON.parse(fs.readFileSync(p, 'utf-8'));
  if (prog.datasetHash !== hash && !force) {
    throw new Error(`--resume refused: ${p} was written for a different dataset (hash ${String(prog.datasetHash).slice(0, 12)}…, current ${hash.slice(0, 12)}…). Pass --force to override.`);
  }
  // Resuming under a different pipeline model would mix two models inside one config's records.
  if (model && prog.model && prog.model !== model && !force) {
    throw new Error(`--resume refused: ${p} was written with OLLAMA_MODEL=${prog.model}, current is ${model}. Pass --force to override.`);
  }
  return { datasetHash: hash, completed: prog.completed || [], ...(model ? { model } : {}) };
}
function saveProgress(outputPath, progress) {
  writeJsonAtomic(progressPath(outputPath), progress);
}
/** Replace every result of unit `name` (matched on `key`) with `results`; optionally re-sort by `order` (stable). */
function mergeUnit(existing, key, name, results, order) {
  const merged = [...existing.filter((r) => r[key] !== name), ...results];
  if (order) {
    const idx = new Map(order.map((n, i) => [n, i]));
    merged.sort((a, b) => (idx.get(a[key]) ?? 99) - (idx.get(b[key]) ?? 99));
  }
  return merged;
}

// Fraction of records whose semantic layer degraded to rules-only (Ollama down / unparsable).
// A unit above the spec's 5% threshold is written but never marked complete.
function fallbackRate(records) {
  if (!records || records.length === 0) return 0;
  return records.filter((r) => r.semanticFallback === true).length / records.length;
}

// Fraction of records that ran without RAG although RAG was armed (ChromaDB down / unseeded).
// Such a unit is really C4 wearing a C5 label, so it is gated by the same 5% threshold.
function ragFallbackRate(records) {
  if (!records || records.length === 0) return 0;
  return records.filter((r) => r.ragFallback === true).length / records.length;
}

// Worst-case degradation across both optional layers, for the completion gate.
function degradationRate(records) {
  return Math.max(fallbackRate(records), ragFallbackRate(records));
}

module.exports = { datasetHash, progressPath, writeJsonAtomic, loadExisting, loadProgress, saveProgress, mergeUnit, fallbackRate, ragFallbackRate, degradationRate };
