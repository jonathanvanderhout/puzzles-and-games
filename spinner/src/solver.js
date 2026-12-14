// A brute-force player: proves a level can be beaten and hands back the run.
//
// Beam search over held inputs. A run is a sequence of SEG-tick segments,
// each holding D, A or nothing. Every depth expands each surviving run three
// ways (Rapier snapshots make the branching cheap), throws away runs that lost
// the ball or reached a state we have already seen, and keeps the BEAM runs
// whose ball is closest to the goal. The "already seen" set is what lets it
// find routes that must first move away from the goal: crowded states are
// pruned, so the beam spreads out instead of piling up in one corner.
//
// It is not optimal and can miss a solution; "not found" means "the search
// gave up", not "impossible". A found run is always re-verified from a fresh
// world before it is returned, so it is guaranteed to replay.
import { createSim, runInputs } from './sim.js';

// No single segment length suits every level: short segments allow fine
// timing, long ones reach far faster and survive the dedup better. So try a
// few passes, cheapest first, and stop at the first that finds a run.
const PASSES = [
  { seg: 10, beam: 160 },
  { seg: 20, beam: 500 },
  { seg: 14, beam: 800 },
  { seg: 30, beam: 800 },
];

export function solve(R, lvl, opt = {}) {
  const now = opt.now ?? (() => Date.now());
  const t0 = now(), budgetMs = opt.budgetMs ?? 30000;
  let explored = 0, last = null;
  for (const [i, pass] of PASSES.entries()) {
    const left = budgetMs - (now() - t0);
    if (left <= 0) break;
    last = searchPass(R, lvl, {
      ...pass, now, budgetMs: left,
      onProgress: (p) => opt.onProgress?.({ ...p, pass: i + 1, passes: PASSES.length, explored: explored + p.explored }),
    });
    explored += last.explored;
    if (last.found) break;
  }
  return { ...last, explored, ms: now() - t0, trivial: trivialWins(R, lvl) };
}

function searchPass(R, lvl, opt) {
  const SEG = opt.seg;
  const MAX_DEPTH = Math.ceil(1500 / SEG); // up to 25 s of play
  const BEAM = opt.beam;
  const { now, budgetMs } = opt;
  const t0 = now();

  const sim = createSim(R, lvl);
  const seen = new Set();
  let frontier = [{ snap: sim.snapshot(), parent: null, dir: 0, n: 0 }];
  let explored = 0;

  const inputsOf = (node, lastDir, lastTicks) => {
    const segs = [];
    for (let n = node; n.parent; n = n.parent) segs.push(n);
    const out = [];
    for (let i = segs.length - 1; i >= 0; i--) for (let k = 0; k < segs[i].n; k++) out.push(segs[i].dir);
    for (let k = 0; k < lastTicks; k++) out.push(lastDir);
    return out;
  };

  try {
    for (let depth = 0; depth < MAX_DEPTH; depth++) {
      const children = [];
      for (const node of frontier) {
        for (const dir of [1, -1, 0]) {
          sim.restore(node.snap);
          let k = 0;
          while (k < SEG && sim.status === 'running') { sim.step(dir); k++; }
          explored++;
          if (sim.status === 'won') {
            const inputs = inputsOf(node, dir, k);
            const check = runInputs(R, lvl, inputs);
            if (check.status === 'won') return { found: true, inputs, ticks: check.tick, explored, ms: now() - t0 };
            continue; // didn't reproduce from scratch: keep looking
          }
          if (sim.status === 'lost') continue;
          const key = cellKey(sim);
          if (seen.has(key)) continue;
          seen.add(key);
          const b = sim.ball();
          children.push({
            snap: sim.snapshot(), parent: node, dir, n: k,
            score: Math.hypot(b.x - lvl.goal.x, b.y - lvl.goal.y),
          });
        }
        node.snap = null; // parents only need their dir for reconstruction
      }
      if (!children.length) return { found: false, reason: 'exhausted', explored, ms: now() - t0 };
      children.sort((a, b) => a.score - b.score);
      frontier = children.slice(0, BEAM);
      opt.onProgress?.({ depth, explored, best: frontier[0].score });
      if (now() - t0 > budgetMs) return { found: false, reason: 'timeout', explored, ms: now() - t0 };
    }
    return { found: false, reason: 'too long', explored, ms: now() - t0 };
  } finally {
    sim.free();
  }
}

// Coarse fingerprint of a moment (ball cell + heading, piece states): sim.key().
const cellKey = (sim) => sim.key();

// Can the level be won without really playing it? Checks doing nothing, and
// holding one key the whole time. 'idle' is almost always a bug; a hold win
// can be fine for an early lesson, but worth knowing.
export function trivialWins(R, lvl, ticks = 1500) {
  const out = [];
  for (const [dir, name] of [[0, 'idle'], [1, 'hold D'], [-1, 'hold A']])
    if (runInputs(R, lvl, new Array(ticks).fill(dir)).status === 'won') out.push(name);
  return out;
}
