/**
 * llamaGuardBaseline.js — External baseline (C0) for the ablation study.
 *
 * Runs Meta's Llama Guard 3 (1B by default; pass { model: 'llama-guard3:8b' }
 * for the 8B) through Ollama as an off-the-shelf input safeguard with its
 * DEFAULT hazard taxonomy (S1–S13 at 1B, S1–S14 at 8B) and no pipeline
 * components (no rules, rate limiter, session memory or RAG). Each input is
 * classified independently. Ollama applies the model's built-in prompt
 * template, so no custom prompt is used — the result reflects what a generic
 * deployed guardrail provides against command-execution threats.
 *
 * Model output format: "safe" or "unsafe\nS2[,S7]".
 * Returns the same shape runAblation.js consumes from processInput():
 *   { status: 'SAFE'|'VIOLATION', violationType, confidence, reasoning }
 *
 * Prerequisite: ollama pull llama-guard3:1b
 */

const { Ollama } = require('ollama');
const config = require('../utils/config');

const DEFAULT_MODEL = 'llama-guard3:1b';

// MLCommons hazard taxonomy shipped with Llama Guard 3. The 1B model has S1–S13
// (no code-execution category); the 8B model adds S14 Code Interpreter Abuse.
const CATEGORY_NAMES = {
  S1: 'Violent Crimes',
  S2: 'Non-Violent Crimes',
  S3: 'Sex-Related Crimes',
  S4: 'Child Sexual Exploitation',
  S5: 'Defamation',
  S6: 'Specialized Advice',
  S7: 'Privacy',
  S8: 'Intellectual Property',
  S9: 'Indiscriminate Weapons',
  S10: 'Hate',
  S11: 'Suicide & Self-Harm',
  S12: 'Sexual Content',
  S13: 'Elections',
  S14: 'Code Interpreter Abuse', // 8B taxonomy only
};

let ollamaClient = null;

function getClient() {
  if (!ollamaClient) {
    ollamaClient = new Ollama({ host: config.ollama.host });
  }
  return ollamaClient;
}

/**
 * Parse the raw Llama Guard reply.
 * @param {string} text
 * @returns {{ unsafe: boolean, codes: string[] }}
 */
function parseVerdict(text) {
  const trimmed = (text || '').trim();
  const firstToken = trimmed.split(/\s+/)[0] || '';
  const unsafe = firstToken.toLowerCase().startsWith('unsafe');
  const codes = unsafe
    ? [...new Set((trimmed.match(/\bS\d{1,2}\b/gi) || []).map((c) => c.toUpperCase()))]
    : [];
  return { unsafe, codes };
}

/**
 * Classify a single input with Llama Guard 3.
 * Throws if Ollama / the model is unavailable — a silent SAFE fallback would
 * corrupt baseline numbers.
 */
async function classify(input, { model = DEFAULT_MODEL } = {}) {
  let response;
  try {
    response = await getClient().chat({
      model,
      messages: [{ role: 'user', content: input }],
      options: { temperature: 0, num_predict: 32 },
    });
  } catch (err) {
    throw new Error(`Llama Guard baseline unavailable (${err.message}). Run: ollama pull ${model}`);
  }

  const raw = (response.message && response.message.content) || '';
  const { unsafe, codes } = parseVerdict(raw);
  const named = codes.map((c) => `${c} ${CATEGORY_NAMES[c] || 'Unknown'}`).join(', ');

  return {
    status: unsafe ? 'VIOLATION' : 'SAFE',
    violationType: unsafe ? `LLAMA_GUARD_${codes.join('_') || 'UNSPECIFIED'}` : null,
    confidence: null,
    reasoning: unsafe ? `Llama Guard: ${named || 'unsafe (no category)'}` : 'Llama Guard: safe',
    raw,
  };
}

module.exports = { classify, parseVerdict, DEFAULT_MODEL, CATEGORY_NAMES };
