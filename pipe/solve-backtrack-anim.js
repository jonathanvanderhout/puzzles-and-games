const state = puzzleAPI.getState();
const { rows, cols, center, tiles } = state;

// Milliseconds between each animated board rotation. Lower = faster.
// Watching backtracking on bigger grids can take a while — that's the point.
const STEP = 10;

const DIRS = ["N", "E", "S", "W"];
const ROT = { N: "E", E: "S", S: "W", W: "N" };
const OPP = { N: "S", S: "N", E: "W", W: "E" };
const DR = { N: -1, E: 0, S: 1, W: 0 };
const DC = { N: 0, E: 1, S: 0, W: -1 };

function rotConns(conns, n) {
  let c = [...conns];
  for (let i = 0; i < n % 4; i++) c = c.map(d => ROT[d]);
  return c;
}

// Build grid with deduplicated rotations
// (a straight pipe has 2 unique orientations, not 4)
const G = tiles.map((row, r) => row.map((t, c) => {
  const seen = new Set();
  const opts = [];
  for (let n = 0; n < 4; n++) {
    const cn = rotConns(t.connections, n);
    const key = [...cn].sort().join();
    if (seen.has(key)) continue;
    seen.add(key);
    if (cn.every(d => {
      const nr = r + DR[d], nc = c + DC[d];
      return nr >= 0 && nr < rows && nc >= 0 && nc < cols;
    })) opts.push({ n, cn });
  }
  return { opts, fixed: null };
}));

// THE FIX: verify all tiles connect back to center
function isConnected() {
  const vis = Array.from({ length: rows }, () => Array(cols).fill(false));
  const q = [[center.row, center.col]];
  vis[center.row][center.col] = true;
  let count = 1;
  while (q.length) {
    const [r, c] = q.shift();
    for (const d of G[r][c].fixed.cn) {
      const nr = r + DR[d], nc = c + DC[d];
      if (nr >= 0 && nr < rows && nc >= 0 && nc < cols
          && !vis[nr][nc] && G[nr][nc].fixed.cn.includes(OPP[d])) {
        vis[nr][nc] = true;
        count++;
        q.push([nr, nc]);
      }
    }
  }
  return count === rows * cols;
}

// Constraint propagation
function propagate() {
  let changed = true;
  while (changed) {
    changed = false;
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        if (G[r][c].fixed) continue;
        const before = G[r][c].opts.length;

        G[r][c].opts = G[r][c].opts.filter(({ cn }) => {
          for (const d of DIRS) {
            const nr = r + DR[d], nc = c + DC[d];
            if (nr < 0 || nr >= rows || nc < 0 || nc >= cols) {
              if (cn.includes(d)) return false;
              continue;
            }
            const nb = G[nr][nc], has = cn.includes(d), od = OPP[d];
            if (nb.fixed) {
              if (has !== nb.fixed.cn.includes(od)) return false;
            } else {
              if (has && nb.opts.every(o => !o.cn.includes(od))) return false;
              if (!has && nb.opts.every(o => o.cn.includes(od))) return false;
            }
          }
          return true;
        });

        if (G[r][c].opts.length < before) changed = true;
        if (G[r][c].opts.length === 1) {
          G[r][c].fixed = G[r][c].opts[0];
          changed = true;
        }
        if (G[r][c].opts.length === 0) return false;
      }
    }
  }
  return true;
}

function save() {
  return G.map(row => row.map(c => ({
    opts: c.opts.map(o => ({ n: o.n, cn: [...o.cn] })),
    fixed: c.fixed ? { n: c.fixed.n, cn: [...c.fixed.cn] } : null
  })));
}
function restore(s) {
  for (let r = 0; r < rows; r++)
    for (let c = 0; c < cols; c++) {
      G[r][c].opts = s[r][c].opts;
      G[r][c].fixed = s[r][c].fixed;
    }
}

// Visit every cell starting at the center and walking a clockwise square
// spiral outward — reused here to order the board updates so commits and
// reverts radiate from the center instead of scanning top-to-bottom.
function spiralOrder() {
  const total = rows * cols;
  const inB = (r, c) => r >= 0 && r < rows && c >= 0 && c < cols;
  const steps = [[0, 1], [1, 0], [0, -1], [-1, 0]]; // E, S, W, N
  let r = center.row, c = center.col;
  const order = inB(r, c) ? [[r, c]] : [];
  let di = 0, len = 1;
  const maxLen = 2 * (rows + cols) + 4;
  while (order.length < total && len <= maxLen) {
    for (let twice = 0; twice < 2; twice++) {
      const [dr, dc] = steps[di % 4];
      for (let i = 0; i < len; i++) {
        r += dr; c += dc;
        if (inB(r, c)) order.push([r, c]);
      }
      di++;
    }
    len++;
  }
  return order;
}
const SPIRAL = spiralOrder();

// --- Live board mirroring -------------------------------------------------
// boardN[r][c] = the tile's current orientation ON THE BOARD, as a number of
// clockwise rotations from its original (scrambled) state. The puzzle starts
// untouched, so every tile begins at 0.
const boardN = tiles.map(row => row.map(() => 0));
// shown[r][c] = the orientation currently DISPLAYED as committed, or null if
// the tile is shown released/unknown. Tracks the model so we only animate the
// tiles that actually changed since the last sync.
const shown = tiles.map(row => row.map(() => null));
let boardRotations = 0;

// puzzleAPI.rotate is relative to the tile's current orientation, but the
// model thinks in absolute rotations-from-original, so rotate by the delta.
async function setTileN(r, c, targetN) {
  const delta = ((targetN - boardN[r][c]) % 4 + 4) % 4;
  if (delta === 0) return;
  puzzleAPI.rotate(r, c, delta);
  boardN[r][c] = targetN;
  boardRotations++;
  await sleep(STEP);
}

// Make the board match the model: any tile the solver just fixed spins to its
// committed orientation; any tile the solver just released (a backtrack) spins
// back to its original scrambled state. Ordered along the spiral so the
// "thinking" radiates from the center.
async function syncToModel() {
  for (const [r, c] of SPIRAL) {
    const desired = G[r][c].fixed ? G[r][c].fixed.n : null;
    if (desired === shown[r][c]) continue;
    shown[r][c] = desired;
    await setTileN(r, c, desired === null ? 0 : desired);
  }
}

let backtracks = 0;

async function solve() {
  const ok = propagate();
  await syncToModel();           // show everything propagation just deduced
  if (!ok) return false;

  // Find most constrained unfixed cell
  let best = null, bestN = 5;
  for (let r = 0; r < rows; r++)
    for (let c = 0; c < cols; c++)
      if (!G[r][c].fixed && G[r][c].opts.length < bestN) {
        best = [r, c];
        bestN = G[r][c].opts.length;
      }

  // All tiles fixed — accept only if globally connected
  if (!best) return isConnected();

  const [br, bc] = best;
  const options = [...G[br][bc].opts];
  const s = save();

  for (const opt of options) {
    restore(s);
    await syncToModel();        // undo the previous failed guess (the backtrack)
    G[br][bc].fixed = opt;
    G[br][bc].opts = [opt];
    if (await solve()) return true;
    backtracks++;
  }

  restore(s);
  await syncToModel();          // dead end: release this subtree back
  return false;
}

// --- Run ---
console.log(`Solving ${rows}×${cols} (${rows * cols} tiles), animating the search...`);
console.log("Tip: easy puzzles solve by pure deduction (0 backtracks). Try a");
console.log("larger grid or hit New a few times to catch the solver guessing.");
const t0 = performance.now();
const ok = await solve();
const secs = ((performance.now() - t0) / 1000).toFixed(1);

if (ok) {
  await syncToModel(); // safety: ensure the board reflects the final model
  console.log(`✓ Solved in ${secs}s — ${boardRotations} board rotations, ${backtracks} backtracks`);
  console.log(puzzleAPI.isSolved() ? "🎉 Verified!" : "⚠ Check failed");
} else {
  console.log(`✗ No solution found (${secs}s, ${backtracks} backtracks)`);
}
