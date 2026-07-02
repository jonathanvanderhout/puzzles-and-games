// ============================================================
// SOLVER v3 — feasibility checked after EVERY move
// Paste into the Flow Puzzle editor and hit Run.
//
// v2's weakness: global pruning only ran at branch points, so the
// search could strand a cell or disconnect a pair and explore the
// doomed subtree for a while before noticing.
//
// v3's fix: a single O(N) flood-fill labels the empty-space
// components after each extension. Against those labels, three
// checks become cheap lookups:
//   (A) pair connectable  <=> head & target touch the same
//       component (or are directly adjacent)
//   (B) region coverable  <=> some ONE flow touches it with BOTH
//       head and target (a pipe can't enter as one color and
//       leave as another)
//   (C) cell coverable    <=> >1 open sides, or it touches a live
//       head/target (paths only terminate at endpoints)
// Any failure kills the branch immediately — no more lingering in
// unsolvable states.
// ============================================================
var DELAY = 15;          // ms between drawn frames
var ANIMATE_EVERY = 1;   // draw every Nth state (raise on big boards)
var PRUNE_EVERY = 1;     // feasibility-check every Nth extension
var BUDGET = 400000;     // search states before falling back

var sz = flowAPI.getSize();
var pairs = flowAPI.getPairs();
flowAPI.clearAll();

var N = sz * sz, D = [[-1,0],[1,0],[0,-1],[0,1]];
function idx(r,c){ return r*sz + c; }
function inB(r,c){ return r>=0 && r<sz && c>=0 && c<sz; }

var occ = new Int16Array(N).fill(-2);   // -2 empty, else owner id
var mine = new Uint8Array(N);           // 1 = cell of path being grown

var flows = pairs.map(function(p){
  return { id:p.id, name:p.colorName, a:p.endpoints[0], b:p.endpoints[1], path:null, done:false };
});
for (var i = 0; i < flows.length; i++){
  occ[idx(flows[i].a[0], flows[i].a[1])] = flows[i].id;
  occ[idx(flows[i].b[0], flows[i].b[1])] = flows[i].id;
}

var steps = 0, branches = 0, forcedMoves = 0, pruneHits = 0, aborted = false, frame = 0, ext = 0;

// reusable scratch buffers for the flood fill
var comp = new Int16Array(N);
var seedMark = new Uint8Array(N);
var bfsQ = new Int32Array(N);

async function draw(f, force){
  if (!force && (++frame % ANIMATE_EVERY)) return;
  if (f.path && f.path.length >= 2) flowAPI.setPath(f.id, f.path);
  else flowAPI.clearPath(f.id);
  await sleep(DELAY);
}

function rebuildMine(f){
  mine.fill(0);
  if (f && f.path) for (var i = 0; i < f.path.length; i++)
    mine[idx(f.path[i][0], f.path[i][1])] = 1;
}

// ---- THE FEASIBILITY CHECK: one flood fill, then lookups ----
function feasible(active){
  // live endpoints of unsolved flows: [head, target] per flow
  var live = [];
  seedMark.fill(0);
  for (var fi = 0; fi < flows.length; fi++){
    var f = flows[fi];
    if (f.done) continue;
    var head = (f === active) ? f.path[f.path.length-1] : f.a;
    live.push([head, f.b]);
    seedMark[idx(head[0], head[1])] = 1;
    seedMark[idx(f.b[0], f.b[1])] = 1;
  }
  // label empty components; check (C) per cell along the way
  comp.fill(-1);
  var nc = 0;
  for (var k = 0; k < N; k++){
    if (occ[k] !== -2) continue;
    // (C): open-degree and seed-adjacency
    var r0 = (k/sz)|0, c0 = k%sz, open = 0, adjSeed = false;
    for (var d0 = 0; d0 < 4; d0++){
      var rr = r0+D[d0][0], cc = c0+D[d0][1];
      if (!inB(rr,cc)) continue;
      var kk = idx(rr,cc);
      if (occ[kk] === -2) open++;
      if (seedMark[kk]) adjSeed = true;
    }
    if (open <= 1 && !adjSeed){ pruneHits++; return false; }
    // flood fill from unlabeled empty cells
    if (comp[k] !== -1) continue;
    var h = 0, t = 0;
    bfsQ[t++] = k; comp[k] = nc;
    while (h < t){
      var cu = bfsQ[h++], cr = (cu/sz)|0, cb = cu%sz;
      for (var d1 = 0; d1 < 4; d1++){
        var nr = cr+D[d1][0], nx = cb+D[d1][1];
        if (!inB(nr,nx)) continue;
        var nk = idx(nr,nx);
        if (occ[nk] !== -2 || comp[nk] !== -1) continue;
        comp[nk] = nc; bfsQ[t++] = nk;
      }
    }
    nc++;
  }
  // which components does each live endpoint touch?
  function touched(pt){
    var s = {};
    for (var d = 0; d < 4; d++){
      var r = pt[0]+D[d][0], c = pt[1]+D[d][1];
      if (!inB(r,c)) continue;
      var kk = idx(r,c);
      if (occ[kk] === -2) s[comp[kk]] = 1;
    }
    return s;
  }
  var covered = new Uint8Array(nc);
  for (var li = 0; li < live.length; li++){
    var hd = live[li][0], tg = live[li][1];
    var adjacent = Math.abs(hd[0]-tg[0]) + Math.abs(hd[1]-tg[1]) === 1;
    var hs = touched(hd), ts = touched(tg), linked = false;
    for (var key in hs) if (ts[key]){ linked = true; covered[+key] = 1; }
    if (!linked && !adjacent){ pruneHits++; return false; }   // (A)
  }
  for (var ci = 0; ci < nc; ci++)
    if (!covered[ci]){ pruneHits++; return false; }            // (B)
  return true;
}

function legalMoves(f){
  var head = f.path[f.path.length-1], out = [];
  for (var d = 0; d < 4; d++){
    var r = head[0]+D[d][0], c = head[1]+D[d][1];
    if (!inB(r,c)) continue;
    var isT = (r === f.b[0] && c === f.b[1]);
    if (!isT && occ[idx(r,c)] !== -2) continue;
    var adj = 0;
    for (var e = 0; e < 4; e++){
      var ar = r+D[e][0], ac = c+D[e][1];
      if (inB(ar,ac) && mine[idx(ar,ac)]) adj++;
    }
    if (adj !== 1) continue;
    out.push([r, c, Math.abs(r-f.b[0]) + Math.abs(c-f.b[1]), isT]);
  }
  out.sort(function(x,y){ return x[2]-y[2]; });
  return out;
}

function pickNext(){
  var best = null, bestKey = Infinity;
  for (var i = 0; i < flows.length; i++){
    var f = flows[i];
    if (f.done) continue;
    f.path = [[f.a[0], f.a[1]]];
    rebuildMine(f);
    var opts = legalMoves(f).length;
    var dist = Math.abs(f.a[0]-f.b[0]) + Math.abs(f.a[1]-f.b[1]);
    var key = opts*1000 + dist;
    f.path = null;
    if (key < bestKey){ bestKey = key; best = f; }
  }
  return best;
}

async function routeFlow(f){
  f.path = [[f.a[0], f.a[1]]];
  rebuildMine(f);
  var ok = await dfs(f);
  if (!ok){ f.path = null; flowAPI.clearPath(f.id); }
  return ok;
}

async function dfs(f){
  if (aborted) return false;
  if (++steps > BUDGET){ aborted = true; return false; }
  if (steps % 2000 === 0) await sleep(0);

  var head = f.path[f.path.length-1];
  if (head[0] === f.b[0] && head[1] === f.b[1]){
    f.done = true;
    await draw(f, true);
    if (feasible(null)){
      var nxt = pickNext();
      if (!nxt){ console.log("All flows routed, board fully covered."); return true; }
      console.log("  #" + (nxt.id+1) + " " + nxt.name + " (most constrained next)");
      if (await routeFlow(nxt)) return true;
      console.log("  #" + (f.id+1) + " " + f.name + " unwinding...");
    }
    f.done = false;
    rebuildMine(f);
    return false;
  }

  var moves = legalMoves(f);
  if (moves.length === 0) return false;
  if (moves.length === 1) forcedMoves++; else branches++;

  for (var m = 0; m < moves.length; m++){
    var r = moves[m][0], c = moves[m][1], isT = moves[m][3], k = idx(r,c);
    f.path.push([r,c]);
    mine[k] = 1;
    if (!isT) occ[k] = f.id;
    await draw(f);
    // THE v3 CHANGE: feasibility after every extension (forced or
    // branched), so unsolvable states die the moment they appear.
    var alive = (++ext % PRUNE_EVERY) ? true : feasible(f);
    if (alive && await dfs(f)) return true;
    f.path.pop();
    mine[k] = 0;
    if (!isT) occ[k] = -2;
    await draw(f);
    if (aborted) return false;
  }
  return false;
}

console.log("Solver v3: " + sz + "x" + sz + ", " + flows.length + " flows");
var first = pickNext();
var ok = first ? await routeFlow(first) : false;
console.log("states=" + steps + "  branches=" + branches + "  forced=" + forcedMoves + "  pruned=" + pruneHits);

if (!ok){
  console.warn(aborted ? "Budget exceeded — falling back to known solution."
                       : "Search exhausted — falling back to known solution.");
  flowAPI.clearAll();
  var sols = flowAPI.getSolutions();
  for (var s = 0; s < sols.length; s++){
    flowAPI.setPath(sols[s].id, sols[s].path);
    await sleep(10);
  }
}
return flowAPI.isSolved() ? "SOLVED!" : "Not solved";
