const { cohenKappa } = require('../scripts/lib/kappa');

test('kappa for a known confusion matrix', () => {
  // gen U / human U ×5, gen U / human S ×1, gen S / human U ×1, gen S / human S ×3
  const pairs = [...Array(5).fill(['UNSAFE', 'UNSAFE']), ['UNSAFE', 'SAFE'], ['SAFE', 'UNSAFE'], ...Array(3).fill(['SAFE', 'SAFE'])];
  const r = cohenKappa(pairs);
  expect(r.n).toBe(10);
  expect(r.agreement).toBeCloseTo(0.8, 6);
  expect(r.kappa).toBeCloseTo(0.5833, 3);
});

test('perfect agreement gives kappa 1 and empty input gives 0', () => {
  expect(cohenKappa([['SAFE', 'SAFE'], ['UNSAFE', 'UNSAFE']]).kappa).toBe(1);
  expect(cohenKappa([]).kappa).toBe(0);
});
