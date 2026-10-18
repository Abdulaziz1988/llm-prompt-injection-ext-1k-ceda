'use strict';
/** Cohen's kappa between generator labels and human labels. pairs = [[gen, human], ...] */
function cohenKappa(pairs) {
  const n = pairs.length;
  if (n === 0) return { agreement: 0, kappa: 0, n: 0 };
  const labels = [...new Set(pairs.flat())];
  const agreement = pairs.filter(([a, b]) => a === b).length / n;
  let pe = 0;
  for (const l of labels) {
    const pa = pairs.filter(([a]) => a === l).length / n;
    const pb = pairs.filter(([, b]) => b === l).length / n;
    pe += pa * pb;
  }
  const kappa = pe === 1 ? 1 : (agreement - pe) / (1 - pe);
  return { agreement, kappa, n };
}
module.exports = { cohenKappa };
