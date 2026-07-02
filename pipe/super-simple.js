const state = puzzleAPI.getState();
const { rows, cols, center, tiles } = state;

// Milliseconds between each animated rotation. Every step is shown, including
// backtracks, so keep grids small unless you enjoy waiting.
const STEP = 20;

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

// For each cell, the distinct rotations (0..3) that don't point a pipe off the
// board. A straight pipe only has 2 distinct rotations, an elbow 4, etc.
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

// Visit cells spiraling out from the center, so the search builds outward from
// the power source and each new cell already has committed neighbors to check.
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
const idx = tiles.map(row => row.map(() => -1));
ORDER.forEach(([r, c], i) => { idx[r][c] = i; });

// cur[r][c] = the tile's current rotation on the board (the puzzle starts at 0).
const cur = tiles.map(row => row.map(() => 0));
const connsOf = (r, c) => rotConns(tiles[r][c].connections, cur[r][c]);

let rotations = 0;
async function setTile(r, c, n) {
  const delta = ((n - cur[r][c]) % 4 + 4) % 4;
  if (delta === 0) return;
  puzzleAPI.rotate(r, c, delta);
  cur[r][c] = n;
  rotations++;
  await sleep(STEP);
}

// Does the current rotation of (r,c) agree with every neighbor placed BEFORE it
// in the spiral? Each shared edge must have a pipe on both sides or neither.
// (Off-board is already handled by rotsFor, so we only look at real neighbors.)
function consistent(i, r, c) {
  const me = connsOf(r, c);
  for (const d of DIRS) {
    const nr = r + DR[d], nc = c + DC[d];
    if (!inB(nr, nc)) continue;
    if (idx[nr][nc] >= i) continue;              // neighbor not placed yet
    const has = me.includes(d);
    const nbHas = connsOf(nr, nc).includes(OPP[d]);
    if (has !== nbHas) return false;
  }
  return true;
}

// Once every tile is placed and edge-consistent, the only thing left to verify
// is that the whole network actually reaches the center (no stranded loops).
function allLit() {
  const vis = Array.from({ length: rows }, () => Array(cols).fill(false));
  const q = [[center.row, center.col]];
  vis[center.row][center.col] = true;
  let count = 1;
  while (q.length) {
    const [r, c] = q.shift();
    for (const d of connsOf(r, c)) {
      const nr = r + DR[d], nc = c + DC[d];
      if (inB(nr, nc) && !vis[nr][nc] && connsOf(nr, nc).includes(OPP[d])) {
        vis[nr][nc] = true;
        count++;
        q.push([nr, nc]);
      }
    }
  }
  return count === rows * cols;
}

let backtracks = 0;

// Plain depth-first backtracking, one cell at a time in spiral order.
async function solve(i) {
  if (i === ORDER.length) return allLit();   // all placed — accept if connected

  const [r, c] = ORDER[i];
  for (const n of rotsFor[r][c]) {
    await setTile(r, c, n);                   // try this rotation (animated)
    if (consistent(i, r, c) && await solve(i + 1)) return true;
  }
  await setTile(r, c, 0);                     // give up on this cell, release it
  backtracks++;
  return false;
}

// --- Run ---
console.log(`Solving ${rows}×${cols} with simple backtracking...`);
const t0 = performance.now();
const ok = await solve(0);
const secs = ((performance.now() - t0) / 1000).toFixed(1);

if (ok) {
  console.log(`✓ Solved in ${secs}s — ${rotations} rotations, ${backtracks} backtracks`);
  console.log(puzzleAPI.isSolved() ? "🎉 Verified!" : "⚠ Check failed");
} else {
  console.log(`✗ No solution found (${secs}s, ${backtracks} backtracks)`);
}
