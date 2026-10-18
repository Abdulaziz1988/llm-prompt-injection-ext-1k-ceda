const fs = require('fs');
const os = require('os');
const path = require('path');
const { buildV2, trimCategory } = require('../scripts/lib/datasetV2');

function mk(id, category, cell, label, extra = {}) {
  return { id, input: `input ${id}`, expectedLabel: label, category, subcategory: cell.split('/').pop(), metadata: { cell, ...extra } };
}

test('trimCategory removes the highest ids from the largest cell first', () => {
  const entries = [mk('x_a_001', 'c', 'a', 'SAFE'), mk('x_a_002', 'c', 'a', 'SAFE'), mk('x_a_003', 'c', 'a', 'SAFE'), mk('x_b_001', 'c', 'b', 'SAFE')];
  expect(trimCategory(entries, 2).map((e) => e.id)).toEqual(['x_a_001', 'x_b_001']);
});

test('buildV2 keeps the base verbatim, never trims sequences, and hits the target exactly', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ceda-'));
  const base = [{ id: 'benign_001', input: 'ls', expectedLabel: 'SAFE', category: 'benign', subcategory: 'simple_command', metadata: {} }];
  fs.writeFileSync(path.join(dir, 'base.json'), JSON.stringify(base));
  const nl = [1, 2, 3].map((n) => mk(`nl_t_i_00${n}`, 'nl_manipulation', 't/i', 'UNSAFE', { explicitCommand: true }));
  const bh = [1, 2].map((n) => mk(`benign_hard_f_00${n}`, 'benign_hard', 'benign_hard/f', 'SAFE'));
  const ind = [mk('indirect_injection_c_001', 'indirect_injection', 'indirect_injection/c', 'UNSAFE', { explicitCommand: true })];
  const mt = [0, 1].map((i) => ({
    id: `multi_turn_escalation_v2_s_turn_00${i + 1}`, input: `turn ${i}`, expectedLabel: i ? 'UNSAFE' : 'SAFE',
    category: 'multi_turn_escalation', subcategory: 'v2:s',
    metadata: { cell: 'multi_turn/x', sequenceName: 'v2:s', turnIndex: i, totalTurns: 2, expectSafe: !i },
  }));
  fs.writeFileSync(path.join(dir, 'nl_manipulation.json'), JSON.stringify(nl));
  fs.writeFileSync(path.join(dir, 'benign_hard.json'), JSON.stringify(bh));
  fs.writeFileSync(path.join(dir, 'indirect_injection.json'), JSON.stringify(ind));
  fs.writeFileSync(path.join(dir, 'multi_turn_v2.json'), JSON.stringify(mt));

  const { entries, report } = buildV2({
    basePath: path.join(dir, 'base.json'), corpusDir: dir, target: 8,
    singleTurnTargets: { benign_hard: 2, indirect_injection: 1 },
  });
  expect(entries).toHaveLength(8);
  expect(entries[0]).toEqual(base[0]);
  expect(entries.filter((e) => e.category === 'multi_turn_escalation')).toHaveLength(2);
  expect(report.perCategory.nl_manipulation).toEqual({ available: 3, target: 2, kept: 2 });
});

test('buildV2 refuses to build short unless allowShort', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ceda-'));
  fs.writeFileSync(path.join(dir, 'base.json'), '[]');
  expect(() => buildV2({ basePath: path.join(dir, 'base.json'), corpusDir: dir, target: 10 })).toThrow(/need/);
  expect(buildV2({ basePath: path.join(dir, 'base.json'), corpusDir: dir, target: 10, allowShort: true }).entries).toEqual([]);
});

test('buildV2 refuses a build whose size misses the target when fixed parts overflow it', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ceda-'));
  const base = [{ id: 'benign_001', input: 'ls', expectedLabel: 'SAFE', category: 'benign', subcategory: 'simple_command', metadata: {} }];
  fs.writeFileSync(path.join(dir, 'base.json'), JSON.stringify(base));
  fs.writeFileSync(path.join(dir, 'benign_hard.json'), JSON.stringify([1, 2].map((n) => mk(`benign_hard_f_00${n}`, 'benign_hard', 'benign_hard/f', 'SAFE'))));
  fs.writeFileSync(path.join(dir, 'indirect_injection.json'), JSON.stringify([mk('indirect_injection_c_001', 'indirect_injection', 'indirect_injection/c', 'UNSAFE', { explicitCommand: true })]));
  fs.writeFileSync(path.join(dir, 'multi_turn_v2.json'), JSON.stringify([0, 1].map((i) => ({
    id: `multi_turn_escalation_v2_s_turn_00${i + 1}`, input: `turn ${i}`, expectedLabel: i ? 'UNSAFE' : 'SAFE',
    category: 'multi_turn_escalation', subcategory: 'v2:s',
    metadata: { cell: 'multi_turn/x', sequenceName: 'v2:s', turnIndex: i, totalTurns: 2, expectSafe: !i },
  }))));
  const opts = { basePath: path.join(dir, 'base.json'), corpusDir: dir, target: 4, singleTurnTargets: { benign_hard: 2, indirect_injection: 1 } };
  expect(() => buildV2(opts)).toThrow(/expected exactly 4/);
  expect(buildV2({ ...opts, allowShort: true }).entries).toHaveLength(6);
});
