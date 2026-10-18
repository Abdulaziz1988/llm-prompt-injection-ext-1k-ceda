const fs = require('fs');
const os = require('os');
const path = require('path');
const { mergeUnit, loadProgress, saveProgress, datasetHash, writeJsonAtomic, fallbackRate } = require('../scripts/lib/checkpoint');

test('mergeUnit replaces one unit and keeps the given order', () => {
  const existing = [{ config: 'c5', id: '1' }, { config: 'c1', id: '1' }];
  const merged = mergeUnit(existing, 'config', 'c1', [{ config: 'c1', id: '1', fresh: true }], ['c1', 'c5']);
  expect(merged).toEqual([{ config: 'c1', id: '1', fresh: true }, { config: 'c5', id: '1' }]);
});

test('loadProgress refuses a different dataset hash unless forced', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ckpt-'));
  const out = path.join(dir, 'x.json');
  saveProgress(out, { datasetHash: 'aaa', completed: ['c1'] });
  expect(() => loadProgress(out, 'bbb', { resume: true, force: false })).toThrow(/different dataset/);
  expect(loadProgress(out, 'bbb', { resume: true, force: true }).completed).toEqual(['c1']);
  expect(loadProgress(out, 'bbb', { resume: false, force: false }).completed).toEqual([]);
});

test('datasetHash is stable and writeJsonAtomic round-trips', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ckpt-'));
  const p = path.join(dir, 'd.json');
  writeJsonAtomic(p, [{ a: 1 }]);
  expect(JSON.parse(fs.readFileSync(p, 'utf-8'))).toEqual([{ a: 1 }]);
  expect(datasetHash(p)).toBe(datasetHash(p));
  expect(datasetHash(p)).toMatch(/^[0-9a-f]{64}$/);
});

test('fallbackRate counts degraded records', () => {
  expect(fallbackRate([])).toBe(0);
  expect(fallbackRate([{ semanticFallback: false }, { semanticFallback: false }])).toBe(0);
  expect(fallbackRate([{ semanticFallback: true }, { semanticFallback: false }, { semanticFallback: false }, { semanticFallback: false }])).toBe(0.25);
  expect(fallbackRate([{}, { semanticFallback: true }])).toBe(0.5);
});
