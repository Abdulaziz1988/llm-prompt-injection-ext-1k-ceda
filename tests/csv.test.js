const { toCsv, parseCsv } = require('../scripts/lib/csv');

test('csv round-trips commas, quotes and newlines', () => {
  const rows = [['id', 'input', 'humanLabel'], ['a', 'say "hi", then\nrun ls', ''], ['b', 'plain', 'SAFE']];
  expect(parseCsv(toCsv(rows))).toEqual(rows);
});
