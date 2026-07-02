const state = puzzleAPI.getState();
const { rows, cols, center, tiles } = state;

const STEP = 1;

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

// --- Build grid ---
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

// --- AC-3 propagation ---
function propagate() {
  const queue = [];

  for (let r = 0; r < rows; r++)
    for (let c = 0; c < cols; c++)
      for (const d of DIRS)
        queue.push([r, c, d]);

  while (queue.length) {
    const [r, c, d] = queue.shift();
    const nr = r + DR[d], nc = c + DC[d];
    if (nr < 0 || nr >= rows || nc < 0 || nc >= cols) continue;

    const A = G[r][c];
    const B = G[nr][nc];
    const od = OPP[d];

    const before = A.opts.length;

    A.opts = A.opts.filter(({ cn }) => {
      const has = cn.includes(d);

      if (B.fixed) {
        return has === B.fixed.cn.includes(od);
      }

      return B.opts.some(o => o.cn.includes(od) === has);
    });

    if (A.opts.length === 0) return false;

    if (A.opts.length === 1 && !A.fixed) {
      A.fixed = A.opts[0];
    }

    if (A.opts.length < before) {
      for (const d2 of DIRS) queue.push([r, c, d2]);
    }
  }

  return true;
}

// --- Connectivity pruning (optimistic BFS) ---
function canStillBeConnected() {
  const vis = Array.from({ length: rows }, () => Array(cols).fill(false));
  const q = [[center.row, center.col]];
  vis[center.row][center.col] = true;
  let count = 1;

  while (q.length) {
    const [r, c] = q.shift();
    const cell = G[r][c];

    const dirs = cell.fixed ? cell.fixed.cn : DIRS;

    for (const d of dirs) {
      const nr = r + DR[d], nc = c + DC[d];
      if (nr < 0 || nr >= rows || nc < 0 || nc >= cols) continue;
      if (vis[nr][nc]) continue;

      const nb = G[nr][nc];
      const od = OPP[d];

      const canConnect = nb.fixed
        ? nb.fixed.cn.includes(od)
        : nb.opts.some(o => o.cn.includes(od));

      if (canConnect) {
        vis[nr][nc] = true;
        count++;
        q.push([nr, nc]);
      }
    }
  }

  return count === rows * cols;
}

// --- Final connectivity check ---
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
        && !vis[nr][nc]
        && G[nr][nc].fixed.cn.includes(OPP[d])) {
        vis[nr][nc] = true;
        count++;
        q.push([nr, nc]);
      }
    }
  }
  return count === rows * cols;
}

// --- Save / restore ---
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

// --- Memoization ---
const seen = new Set();
function hashState() {
  return G.map(row =>
    row.map(c => c.fixed ? c.fixed.n : '?').join('')
  ).join('|');
}

// --- Heuristic (MRV + center bias) ---
function pickCell() {
  let best = null, bestN = 5, bestDist = Infinity;

  for (let r = 0; r < rows; r++)
    for (let c = 0; c < cols; c++) {
      if (G[r][c].fixed) continue;
      const n = G[r][c].opts.length;
      const dist = Math.abs(r - center.row) + Math.abs(c - center.col);

      if (
        n < bestN ||
        (n === bestN && dist < bestDist)
      ) {
        best = [r, c];
        bestN = n;
        bestDist = dist;
      }
    }

  return best;
}

// --- Spiral animation (unchanged) ---
function spiralOrder() {
  const total = rows * cols;
  const inB = (r, c) => r >= 0 && r < rows && c >= 0 && c < cols;
  const steps = [[0,1],[1,0],[0,-1],[-1,0]];
  let r = center.row, c = center.col;
  const order = inB(r,c) ? [[r,c]] : [];
  let di = 0, len = 1;

  while (order.length < total) {
    for (let t = 0; t < 2; t++) {
      const [dr,dc] = steps[di++ % 4];
      for (let i = 0; i < len; i++) {
        r += dr; c += dc;
        if (inB(r,c)) order.push([r,c]);
      }
    }
    len++;
  }
  return order;
}

const SPIRAL = spiralOrder();

const boardN = tiles.map(row => row.map(() => 0));
const shown = tiles.map(row => row.map(() => null));
let boardRotations = 0;

async function setTileN(r,c,targetN){
  const delta=((targetN-boardN[r][c])%4+4)%4;
  if(!delta)return;
  puzzleAPI.rotate(r,c,delta);
  boardN[r][c]=targetN;
  boardRotations++;
  await sleep(STEP);
}

async function syncToModel(){
  for(const [r,c] of SPIRAL){
    const desired=G[r][c].fixed?G[r][c].fixed.n:null;
    if(desired===shown[r][c])continue;
    shown[r][c]=desired;
    await setTileN(r,c,desired===null?0:desired);
  }
}

let backtracks = 0;

async function solve() {
  const ok = propagate();
  await syncToModel();

  if (!ok || !canStillBeConnected()) return false;

  const key = hashState();
  if (seen.has(key)) return false;
  seen.add(key);

  const best = pickCell();
  if (!best) return isConnected();

  const [r, c] = best;
  const options = [...G[r][c].opts];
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
  return false;
}

// --- Run ---
const t0 = performance.now();
const ok = await solve();
const secs = ((performance.now() - t0) / 1000).toFixed(1);

if (ok) {
  await syncToModel();
  console.log(`✓ Solved in ${secs}s — ${boardRotations} rotations, ${backtracks} backtracks`);
} else {
  console.log(`✗ No solution (${secs}s, ${backtracks} backtracks)`);
}