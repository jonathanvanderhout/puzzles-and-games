const state = puzzleAPI.getState();
const { rows, cols, center, tiles } = state;

// Milliseconds between each animated board rotation. Lower = faster.
const STEP = 1;

const DIRS = ["N", "E", "S", "W"];
const ROT = { N: "E", E: "S", S: "W", W: "N" };
const OPP = { N: "S", S: "N", E: "W", W: "E" };
const DR = { N: -1, E: 0, S: 1, W: 0 };
const DC = { N: 0, E: 1, S: 0, W: -1 };

const inB = (r, c) => r >= 0 && r < rows && c >= 0 && c < cols;

function rotConns(conns, n) {
  let c = [...conns];
  for (let i = 0; i < n % 4; i++) c = c.map(d => ROT[d]);
  return c;
}

// --- Build grid: each cell's distinct, in-bounds-legal orientations ---------
// (a straight pipe has 2 unique orientations, an elbow 4, etc.) Options that
// would point a pipe out of the grid are dropped up front.
const G = tiles.map((row, r) => row.map((t, c) => {
  const seen = new Set();
  const opts = [];
  for (let n = 0; n < 4; n++) {
    const cn = rotConns(t.connections, n);
    const key = [...cn].sort().join();
    if (seen.has(key)) continue;
    seen.add(key);
    if (cn.every(d => inB(r + DR[d], c + DC[d]))) opts.push({ n, cn });
  }
  return { opts, fixed: null };
}));

// --- AC-3 arc-consistency propagation ---------------------------------------
// For every directed edge A->B, drop any orientation of A whose "does a pipe
// cross this edge?" has no matching support on the B side. Fixing a cell to a
// single option re-queues its edges. This deduces everything forced; the
// search only kicks in where the puzzle genuinely branches.
function propagate() {
  const queue = [];
  for (let r = 0; r < rows; r++)
    for (let c = 0; c < cols; c++)
      for (const d of DIRS) queue.push([r, c, d]);

  while (queue.length) {
    const [r, c, d] = queue.shift();
    const nr = r + DR[d], nc = c + DC[d];
    if (!inB(nr, nc)) continue;

    const A = G[r][c], B = G[nr][nc], od = OPP[d];
    const before = A.opts.length;

    A.opts = A.opts.filter(({ cn }) => {
      const has = cn.includes(d);
      if (B.fixed) return has === B.fixed.cn.includes(od);
      return B.opts.some(o => o.cn.includes(od) === has);
    });

    if (A.opts.length === 0) return false;
    if (A.opts.length === 1 && !A.fixed) A.fixed = A.opts[0];
    if (A.opts.length < before)
      for (const d2 of DIRS) queue.push([r, c, d2]);
  }
  return true;
}

// --- Which FIXED cells are currently wired back to the center? ---------------
// BFS over committed connections only (both endpoints must agree). This is the
// live "lit network": it both steers the search AND — in this build — drives
// the animation, so the board only ever shows tiles truly connected to center.
function centerComponent() {
  const inComp = Array.from({ length: rows }, () => Array(cols).fill(false));
  if (!G[center.row][center.col].fixed) return inComp;
  const q = [[center.row, center.col]];
  inComp[center.row][center.col] = true;
  while (q.length) {
    const [r, c] = q.shift();
    for (const d of G[r][c].fixed.cn) {
      const nr = r + DR[d], nc = c + DC[d];
      if (inB(nr, nc) && !inComp[nr][nc]
        && G[nr][nc].fixed && G[nr][nc].fixed.cn.includes(OPP[d])) {
        inComp[nr][nc] = true;
        q.push([nr, nc]);
      }
    }
  }
  return inComp;
}

// --- Option-aware optimistic connectivity prune -----------------------------
// Can EVERY cell still, in the best case, reach the center? A cell may relay a
// connection in direction d only if it could actually have a pipe there:
//   fixed   -> the committed orientation includes d
//   unfixed -> some surviving option includes d
// An edge is traversable only when both endpoints could carry it. Stronger
// than "unfixed cells connect any which way", so a sealed-off loop fails the
// moment it closes instead of much later at the final check.
function canStillBeConnected() {
  const out = (cell) => cell.fixed
    ? cell.fixed.cn
    : [...new Set(cell.opts.flatMap(o => o.cn))];

  const vis = Array.from({ length: rows }, () => Array(cols).fill(false));
  const q = [[center.row, center.col]];
  vis[center.row][center.col] = true;
  let count = 1;

  while (q.length) {
    const [r, c] = q.shift();
    for (const d of out(G[r][c])) {
      const nr = r + DR[d], nc = c + DC[d];
      if (!inB(nr, nc) || vis[nr][nc]) continue;
      const nb = G[nr][nc], od = OPP[d];
      const accepts = nb.fixed
        ? nb.fixed.cn.includes(od)
        : nb.opts.some(o => o.cn.includes(od));
      if (accepts) { vis[nr][nc] = true; count++; q.push([nr, nc]); }
    }
  }
  return count === rows * cols;
}

// --- Forced-connectivity bridge inference -----------------------------------
// AC-3 alone can't see the global "everything must reach the center" rule, so
// almost every puzzle would otherwise need a guess. This recovers most of that
// for free: build the optimistic reachability graph and, for any cell whose
// power could only ever arrive through a SINGLE edge, force that pipe (it's a
// bridge — mandatory). Forcing it constrains the cell, which can expose more
// bridges, so iterate to a fixpoint. Returns false on contradiction.
function forceBridges() {
  const out = (cell) => cell.fixed
    ? cell.fixed.cn
    : [...new Set(cell.opts.flatMap(o => o.cn))];

  let again = true, changed = false;
  while (again) {
    again = false;
    const vis = Array.from({ length: rows }, () => Array(cols).fill(false));
    const supports = Array.from({ length: rows }, () =>
      Array.from({ length: cols }, () => new Set()));
    const q = [[center.row, center.col]];
    vis[center.row][center.col] = true;

    while (q.length) {
      const [r, c] = q.shift();
      for (const d of out(G[r][c])) {
        const nr = r + DR[d], nc = c + DC[d];
        if (!inB(nr, nc)) continue;
        const nb = G[nr][nc], od = OPP[d];
        const accepts = nb.fixed
          ? nb.fixed.cn.includes(od)
          : nb.opts.some(o => o.cn.includes(od));
        if (!accepts) continue;
        supports[nr][nc].add(od);
        if (!vis[nr][nc]) { vis[nr][nc] = true; q.push([nr, nc]); }
      }
    }

    for (let r = 0; r < rows; r++)
      for (let c = 0; c < cols; c++) {
        if (r === center.row && c === center.col) continue;
        const sup = supports[r][c];
        if (sup.size !== 1) continue;        // 0 -> caught by connectivity prune
        const [od] = sup;
        const cell = G[r][c];
        const before = cell.opts.length;
        cell.opts = cell.opts.filter(o => o.cn.includes(od));
        if (cell.opts.length === 0) return false;
        if (cell.opts.length < before) {
          changed = again = true;
          if (cell.opts.length === 1) cell.fixed = cell.opts[0];
        }
      }
  }
  return changed ? "changed" : true;
}

// --- Final, exact connectivity check ----------------------------------------
function isConnected() {
  const vis = Array.from({ length: rows }, () => Array(cols).fill(false));
  const q = [[center.row, center.col]];
  vis[center.row][center.col] = true;
  let count = 1;
  while (q.length) {
    const [r, c] = q.shift();
    for (const d of G[r][c].fixed.cn) {
      const nr = r + DR[d], nc = c + DC[d];
      if (inB(nr, nc) && !vis[nr][nc]
        && G[nr][nc].fixed && G[nr][nc].fixed.cn.includes(OPP[d])) {
        vis[nr][nc] = true;
        count++;
        q.push([nr, nc]);
      }
    }
  }
  return count === rows * cols;
}

// --- Save / restore ---------------------------------------------------------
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

// --- Memoize dead states (sound: fixed orientations fully determine opts) ----
const dead = new Set();
function hashState() {
  return G.map(row => row.map(c => (c.fixed ? c.fixed.n : "?")).join("")).join("|");
}

// --- Variable ordering: frontier-biased MRV ---------------------------------
// Prefer an unfixed cell touching the lit blob (so the solution grows outward
// from the center, not in scattered islands), then most-constrained, then
// nearest the center. Frontier-local guesses are validated immediately, so a
// bad guess is undone in a tiny subtree instead of unwinding good work.
function pickCell(comp) {
  let best = null, bF = 2, bN = 5, bD = Infinity;
  for (let r = 0; r < rows; r++)
    for (let c = 0; c < cols; c++) {
      if (G[r][c].fixed) continue;
      const n = G[r][c].opts.length;
      let frontier = 0;
      for (const d of DIRS) {
        const nr = r + DR[d], nc = c + DC[d];
        if (inB(nr, nc) && comp[nr][nc]) { frontier = 1; break; }
      }
      const f = frontier ? 0 : 1;
      const dist = Math.abs(r - center.row) + Math.abs(c - center.col);
      if (f < bF || (f === bF && (n < bN || (n === bN && dist < bD)))) {
        best = [r, c]; bF = f; bN = n; bD = dist;
      }
    }
  return best;
}

// --- Value ordering: connect into the center blob first ----------------------
// Score each orientation by how many of its pipes meet a cell already wired to
// the center (a committed neighbor must reciprocate). Trying the highest score
// first finds the "obvious" connected solution without guessing into dead loops.
function orderOptions(r, c, opts, comp) {
  const score = (o) => {
    let s = 0;
    for (const d of o.cn) {
      const nr = r + DR[d], nc = c + DC[d];
      if (!inB(nr, nc) || !comp[nr][nc]) continue;
      if (!G[nr][nc].fixed || G[nr][nc].fixed.cn.includes(OPP[d])) s++;
    }
    return s;
  };
  return [...opts].sort((a, b) => score(b) - score(a));
}

// --- Spiral order (animation tie-break) -------------------------------------
function spiralOrder() {
  const total = rows * cols;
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

// --- Live board mirroring: CONNECTIVITY-DRIVEN ------------------------------
// boardN[r][c] = the tile's current orientation on the board (rotations from
// its original scrambled state). shown[r][c] = what's currently displayed:
// either its solved orientation (if lit) or null (shown in its raw scramble).
const boardN = tiles.map(row => row.map(() => 0));
const shown = tiles.map(row => row.map(() => null));
let boardRotations = 0;

async function setTileN(r, c, targetN) {
  const delta = ((targetN - boardN[r][c]) % 4 + 4) % 4;
  if (delta === 0) return;
  puzzleAPI.rotate(r, c, delta);
  boardN[r][c] = targetN;
  boardRotations++;
  await sleep(STEP);
}

// The visual-appeal rule: a tile only spins to its solved orientation once it
// is actually part of the lit network reaching the center. Tiles the solver
// has *committed* but not yet *connected* stay in their raw scramble, so the
// board never shows a "solved-looking" pipe that isn't really powered. When a
// backtrack severs part of the network, those tiles spin back to scramble.
// Updates walk the spiral so the lit front radiates out from the center.
async function syncToModel() {
  const comp = centerComponent();
  for (const [r, c] of SPIRAL) {
    const lit = comp[r][c];                       // truly wired to center?
    const desired = lit ? G[r][c].fixed.n : null; // else show it unsolved
    if (desired === shown[r][c]) continue;
    shown[r][c] = desired;
    await setTileN(r, c, desired === null ? 0 : desired);
  }
}

// --- Search -----------------------------------------------------------------
let backtracks = 0;

async function solve() {
  if (!propagate()) { await syncToModel(); return false; }

  // Deduce mandatory connectivity bridges, then re-propagate the consequences.
  const fb = forceBridges();
  if (fb === false) { await syncToModel(); return false; }
  if (fb === "changed" && !propagate()) { await syncToModel(); return false; }

  await syncToModel();
  if (!canStillBeConnected()) return false;

  const key = hashState();
  if (dead.has(key)) return false;

  const comp = centerComponent();
  const cell = pickCell(comp);
  if (!cell) return isConnected();

  const [r, c] = cell;
  const options = orderOptions(r, c, G[r][c].opts, comp);
  const s = save();

  for (const opt of options) {
    restore(s);
    await syncToModel();
    G[r][c].fixed = opt;
    G[r][c].opts = [opt];
    if (await solve()) return true;
    backtracks++;
  }

  restore(s);
  await syncToModel();
  dead.add(key);
  return false;
}

// --- Run --------------------------------------------------------------------
console.log(`Solving ${rows}×${cols} (${rows * cols} tiles) — lighting up the network from the center...`);
const t0 = performance.now();
const ok = await solve();
const secs = ((performance.now() - t0) / 1000).toFixed(1);

if (ok) {
  await syncToModel();
  console.log(`✓ Solved in ${secs}s — ${boardRotations} board rotations, ${backtracks} backtracks`);
  console.log(puzzleAPI.isSolved() ? "🎉 Verified!" : "⚠ Check failed");
} else {
  console.log(`✗ No solution found (${secs}s, ${backtracks} backtracks)`);
}
