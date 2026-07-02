const state = puzzleAPI.getState();
const { rows, cols, center, tiles } = state;

// Milliseconds between each animated rotation. Every committed move is shown.
const STEP = 20;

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

// For each cell, the distinct rotations (0..3) that keep every pipe on the board.
const rotsFor = tiles.map((row, r) => row.map((t, c) => {
  const seen = new Set(), out = [];
  for (let n = 0; n < 4; n++) {
    const cn = rotConns(t.connections, n);
    const key = [...cn].sort().join();
    if (seen.has(key)) continue;
    seen.add(key);
    if (cn.every(d => inB(r + DR[d], c + DC[d]))) out.push(n);
  }
  return out;
}));

// Visit cells spiraling out from the center (the power source).
function spiralOrder() {
  const total = rows * cols;
  const steps = [[0, 1], [1, 0], [0, -1], [-1, 0]];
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
const ORDER = spiralOrder();

// cur[r][c] = the tile's current rotation on the board (puzzle starts at 0).
// conns[r][c] mirrors it so we can score candidates without touching the board.
const cur = tiles.map(row => row.map(() => 0));
const conns = tiles.map((row, r) => row.map((t, c) => rotConns(t.connections, 0)));

let rotations = 0;
async function setTile(r, c, n) {
  const delta = ((n - cur[r][c]) % 4 + 4) % 4;
  if (delta === 0) return;
  puzzleAPI.rotate(r, c, delta);
  cur[r][c] = n;
  conns[r][c] = rotConns(tiles[r][c].connections, n);
  rotations++;
  await sleep(STEP);
}

// How many tiles are lit right now: flood out from the center through edges that
// have a matching pipe on BOTH sides. This is the score the greedy maximizes.
function litCount() {
  const vis = Array.from({ length: rows }, () => Array(cols).fill(false));
  const q = [[center.row, center.col]];
  vis[center.row][center.col] = true;
  let count = 1;
  while (q.length) {
    const [r, c] = q.shift();
    for (const d of conns[r][c]) {
      const nr = r + DR[d], nc = c + DC[d];
      if (inB(nr, nc) && !vis[nr][nc] && conns[nr][nc].includes(OPP[d])) {
        vis[nr][nc] = true;
        count++;
        q.push([nr, nc]);
      }
    }
  }
  return count;
}

const TOTAL = rows * cols;

// --- Greedy hill-climb ------------------------------------------------------
// Sweep the grid over and over. For each tile, pick the rotation that lights
// the most tiles, given everything else as it currently stands, and commit it.
// Because every accepted move strictly raises the lit count, this can never
// loop — it always stops, either solved or stuck in a local optimum where no
// single tile can improve things (the reason real solvers need backtracking).
console.log(`Greedy sweep on ${rows}×${cols} (${TOTAL} tiles)...`);
const t0 = performance.now();

let sweeps = 0;
while (litCount() < TOTAL) {
  sweeps++;
  let changed = false;

  for (const [r, c] of ORDER) {
    let bestN = cur[r][c];
    let bestLit = litCount();

    for (const n of rotsFor[r][c]) {
      if (n === cur[r][c]) continue;
      const keep = conns[r][c];
      conns[r][c] = rotConns(tiles[r][c].connections, n);  // try it
      const lit = litCount();
      conns[r][c] = keep;                                  // undo the trial
      if (lit > bestLit) { bestLit = lit; bestN = n; }     // strictly better only
    }

    if (bestN !== cur[r][c]) {
      await setTile(r, c, bestN);   // commit the locally-best rotation (animated)
      changed = true;
    }
  }

  if (!changed) break;   // a full pass improved nothing — local optimum
}

const secs = ((performance.now() - t0) / 1000).toFixed(1);
const lit = litCount();

if (lit === TOTAL) {
  console.log(`✓ Solved in ${secs}s — ${sweeps} sweeps, ${rotations} rotations`);
  console.log(puzzleAPI.isSolved() ? "🎉 Verified!" : "⚠ Check failed");
} else {
  console.log(`✗ Stuck at ${lit}/${TOTAL} lit after ${sweeps} sweeps (${rotations} rotations, ${secs}s)`);
  console.log("Greedy hit a local optimum: no single tile can improve the count.");
  console.log("This is exactly why the real solver needs backtracking.");
}
