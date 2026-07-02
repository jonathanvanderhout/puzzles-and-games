const state = puzzleAPI.getState();
const { rows, cols, center, tiles } = state;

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

let backtracks = 0;

function solve() {
  if (!propagate()) return false;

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
    G[br][bc].fixed = opt;
    G[br][bc].opts = [opt];
    if (solve()) return true;
    backtracks++;
  }

  restore(s);
  return false;
}

// Visit every cell starting at the center and walking a clockwise square
// spiral outward (E, S, W, N with segment lengths 1,1,2,2,3,3,...).
// Out-of-bounds steps are skipped, so this also covers non-square grids and
// off-center starting points — the spiral keeps expanding until all
// rows*cols in-bounds cells have been collected.
function spiralOrder() {
  const total = rows * cols;
  const inB = (r, c) => r >= 0 && r < rows && c >= 0 && c < cols;
  const steps = [[0, 1], [1, 0], [0, -1], [-1, 0]]; // E, S, W, N
  let r = center.row, c = center.col;
  const order = inB(r, c) ? [[r, c]] : [];
  let di = 0, len = 1;
  // Safety bound: a spiral covering the grid never needs a longer arm than
  // twice the largest dimension (plus the distance from center to an edge).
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

// --- Run ---
console.log(`Solving ${rows}×${cols} (${rows * cols} tiles)...`);
const t0 = performance.now();
const ok = solve();
const ms = (performance.now() - t0).toFixed(0);

if (ok) {
  console.log(`✓ Solved in ${ms}ms (${backtracks} backtracks)`);

  // Same solution as solve.js — only the animation order differs: emit the
  // rotations spiraling out from the center so the fix flows outward.
  const moves = [];
  for (const [r, c] of spiralOrder()) {
    const n = G[r][c].fixed.n;
    if (n > 0) moves.push([r, c, n]);
  }

  console.log(`Applying ${moves.length} rotations (spiral from center)...`);
  for (const [r, c, n] of moves) {
    puzzleAPI.rotate(r, c, n);
    await sleep(15);
  }
  console.log(puzzleAPI.isSolved() ? "🎉 Verified!" : "⚠ Check failed");
} else {
  console.log(`✗ No solution found (${ms}ms, ${backtracks} backtracks)`);
}
