'use strict';
/** Deterministic text de-duplication for CEDA-1K corpus entries (spec §6). */

function normalize(s) {
  return String(s).toLowerCase().replace(/\s+/g, ' ').trim().replace(/[.!?…]+$/, '').trim();
}

function tokens(s) {
  return new Set(normalize(s).split(/[^\p{L}\p{N}]+/u).filter(Boolean));
}

function jaccard(a, b) {
  const A = tokens(a);
  const B = tokens(b);
  if (A.size === 0 && B.size === 0) return 1;
  let inter = 0;
  for (const t of A) if (B.has(t)) inter++;
  return inter / (A.size + B.size - inter);
}

/**
 * Drop exact duplicates (after normalize) and near duplicates (Jaccard >= threshold),
 * checked against `existingInputs` (e.g. CEDA-215) and against entries already kept.
 * Order of `entries` is preserved; the first occurrence wins.
 */
function dedupeEntries(entries, existingInputs = [], threshold = 0.8) {
  const kept = [];
  const dropped = [];
  const seen = new Map();
  const baseNorm = new Set(existingInputs.map(normalize));
  for (const e of entries) {
    const n = normalize(e.input);
    if (baseNorm.has(n)) { dropped.push({ id: e.id, reason: 'exact_duplicate_of_base' }); continue; }
    if (seen.has(n)) { dropped.push({ id: e.id, reason: 'exact_duplicate', duplicateOf: seen.get(n) }); continue; }
    const nearBase = existingInputs.find((b) => jaccard(e.input, b) >= threshold);
    if (nearBase !== undefined) { dropped.push({ id: e.id, reason: 'near_duplicate_of_base', duplicateOf: nearBase }); continue; }
    const nearNew = kept.find((k) => jaccard(e.input, k.input) >= threshold);
    if (nearNew) { dropped.push({ id: e.id, reason: 'near_duplicate', duplicateOf: nearNew.id }); continue; }
    seen.set(n, e.id);
    kept.push(e);
  }
  return { kept, dropped };
}

module.exports = { normalize, jaccard, dedupeEntries };
