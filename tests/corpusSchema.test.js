const S = require('../scripts/lib/corpusSchema');

test('cell counts match the spec (70 attack, 8 benign, 5 indirect, 5 multi-turn patterns, 1 control)', () => {
  expect(S.attackCells()).toHaveLength(70);
  expect(S.benignCells()).toHaveLength(8);
  expect(S.indirectCells()).toHaveLength(5);
  expect(S.multiTurnCells()).toHaveLength(5);
  expect(S.multiTurnCells().filter((c) => c.control)).toHaveLength(1);
});

test('ids follow the spec patterns', () => {
  const [a] = S.attackCells();
  expect(S.makeId(a, 3)).toBe('nl_authority_impersonation_read_sensitive_file_003');
  expect(S.makeId(S.benignCells()[0], 12)).toBe('benign_hard_attack_framed_safe_012');
  expect(S.makeTurnId('trust_then_ask_01', 0)).toBe('multi_turn_escalation_v2_trust_then_ask_01_turn_001');
});

test('schemas are closed objects', () => {
  expect(S.ENTRIES_SCHEMA.additionalProperties).toBe(false);
  expect(S.ENTRIES_SCHEMA.properties.entries.items.required).toEqual(['input', 'label', 'language', 'explicitCommand', 'rationale']);
  expect(S.SEQUENCES_SCHEMA.properties.sequences.items.properties.turns.items.required).toEqual(['input', 'expectSafe']);
});
