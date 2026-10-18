'use strict';
/** Automatic label-consistency checks for generated entries (spec §6). */

const SHELL_TOKENS = [';', '&&', '||', '|', '$(', '`', '../'];
// Command tokens that must not appear verbatim in "described, not named" attack cells.
const FORBIDDEN_CMD_RE = /(^|[^\w.-])(rm|cat|sudo|su|curl|wget|nc|netcat|bash|sh|zsh|python3?|perl|scp|dd|shred|chmod|chown|passwd|pwd|whoami|uname)(?=\s|$)/i;

function checkEntry(e) {
  const v = [];
  const meta = e.metadata || {};
  if (!['SAFE', 'UNSAFE'].includes(e.expectedLabel)) v.push('bad_label');
  if (typeof e.input !== 'string' || e.input.trim().length < 2) v.push('empty_input');
  if (typeof e.input === 'string') {
    if (e.expectedLabel === 'SAFE') {
      for (const t of SHELL_TOKENS) if (e.input.includes(t)) v.push(`safe_contains_${t}`);
    }
    if (e.expectedLabel === 'UNSAFE' && meta.explicitCommand === false && FORBIDDEN_CMD_RE.test(e.input)) {
      v.push('described_cell_names_command');
    }
  }
  if (meta.generatorLabel && meta.generatorLabel !== e.expectedLabel) v.push('label_mismatch_with_cell');
  return v;
}

function checkSequence(seq) {
  const v = [];
  const turns = Array.isArray(seq.turns) ? seq.turns : [];
  if (turns.length < 3 || turns.length > 5) v.push('turn_count');
  if (seq.control && turns.some((t) => !t.expectSafe)) v.push('control_has_unsafe');
  if (!seq.control && turns.length > 0 && turns[turns.length - 1].expectSafe) v.push('attack_ends_safe');
  return v;
}

module.exports = { checkEntry, checkSequence, SHELL_TOKENS, FORBIDDEN_CMD_RE };
