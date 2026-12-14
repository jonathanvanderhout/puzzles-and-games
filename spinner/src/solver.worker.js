// Runs the solver off the main thread so the editor stays responsive.
import R from '@dimforge/rapier2d-compat';
import { solve } from './solver.js';

const ready = R.init();
self.onmessage = async ({ data }) => {
  await ready;
  let last = 0;
  const done = solve(R, data.level, {
    budgetMs: 30000,
    onProgress: (p) => {
      const t = Date.now();
      if (t - last > 150) { last = t; self.postMessage({ progress: p }); }
    },
  });
  self.postMessage({ done });
};
