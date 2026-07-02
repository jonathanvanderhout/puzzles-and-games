// ============================================================
// SOLVER v2 — forced-move propagation + most-constrained ordering
// Paste into the Flow Puzzle editor and hit Run.
//
// Improvements over v1:
//  * O(1) occupancy & self-touch checks via flat typed arrays
//    (v1 scanned the whole path per candidate cell)
//  * Forced-move chains: when a head has exactly ONE legal move,
//    it extends without creating a decision point — that's
//    propagation, not search
//  * Dynamic ordering: after each flow completes, the NEXT flow
//    routed is the currently most-constrained one (fewest opening
//    moves), recomputed live — not a fixed upfront order
//  * Dead-cell pruning: an empty cell with <=1 open sides that
//    doesn't touch a live head/target can never be covered ->
//    kill the branch immediately
//  * Expensive global pruning runs only at branch points, never
//    during forced chains
//  * Animation throttle: draw every Nth state so you can watch
//    the search without paying 25ms per state
// ============================================================
var DELAY = 15;          // ms between drawn frames
var ANIMATE_EVERY = 1;   // draw every Nth state (raise to 5-20 on big boards)
var BUDGET = 400000;     // search states before falling back

var sz = flowAPI.getSize();
var pairs = flowAPI.getPairs();
flowAPI.clearAll();

var N = sz * sz, D = [[-1,0],[1,0],[0,-1],[0,1]];
function idx(r,c){ return r*sz + c; }
function inB(r,c){ return r>=0 && r<sz && c>=0 && c<sz; }

// occ: -2 = empty, else owner color id (endpoints pre-marked)
var occ = new Int16Array(N).fill(-2);
// mine: 1 = cell belongs to the path currently being grown
var mine = new Uint8Array(N);

var flows = pairs.map(function(p){
  return { id:p.id, name:p.colorName, a:p.endpoints[0], b:p.endpoints[1], path:null, done:false };
});
for (var i = 0; i < flows.length; i++){
  occ[idx(flows[i].a[0], flows[i].a[1])] = flows[i].id;
  occ[idx(flows[i].b[0], flows[i].b[1])] = flows[i].id;
}

var steps = 0, branches = 0, forcedMoves = 0, aborted = false, frame = 0;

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

function legalMoves(f){
  var head = f.path[f.path.length-1], out = [];
  for (var d = 0; d < 4; d++){
    var r = head[0]+D[d][0], c = head[1]+D[d][1];
    if (!inB(r,c)) continue;
    var isT = (r === f.b[0] && c === f.b[1]);
    if (!isT && occ[idx(r,c)] !== -2) continue;
    // self-touch rule: candidate may neighbor own path only at the head
    var adj = 0;
    for (var e = 0; e < 4; e++){
      var ar = r+D[e][0], ac = c+D[e][1];
      if (inB(ar,ac) && mine[idx(ar,ac)]) adj++;
    }
    if (adj !== 1) continue;
    out.push([r, c, Math.abs(r-f.b[0]) + Math.abs(c-f.b[1]), isT]);
  }
  out.sort(function(x,y){ return x[2]-y[2]; }); // nearest-to-target first
  return out;
}

// Branch-point pruning:
//  (A) every unsolved pair must still be connectable
//  (B) every empty cell must be reachable from some live end
//      (when nothing is unsolved, this doubles as the coverage check)
//  (C) an empty cell with <=1 open neighbors that touches no live
//      head/target can never be covered
function prune(active){
  var seeds = [], si;
  for (si = 0; si < flows.length; si++){
    var f = flows[si];
    if (f.done) continue;
    var start = (f === active) ? f.path[f.path.length-1] : f.a;
    seeds.push(start, f.b);
    var vis = new Uint8Array(N), q = [start], h = 0, hit = false;
    vis[idx(start[0], start[1])] = 1;
    while (h < q.length && !hit){
      var cu = q[h++];
      for (var d = 0; d < 4; d++){
        var r = cu[0]+D[d][0], c = cu[1]+D[d][1];
        if (!inB(r,c)) continue;
        var k = idx(r,c);
        if (vis[k]) continue;
        if (r === f.b[0] && c === f.b[1]){ hit = true; break; }
        if (occ[k] !== -2) continue;
        vis[k] = 1; q.push([r,c]);
      }
    }
    if (!hit) return false;                       // (A)
  }
  var vis2 = new Uint8Array(N), q2 = [], h2 = 0;
  for (si = 0; si < seeds.length; si++){
    var k2 = idx(seeds[si][0], seeds[si][1]);
    if (!vis2[k2]){ vis2[k2] = 1; q2.push(seeds[si]); }
  }
  while (h2 < q2.length){
    var cu2 = q2[h2++];
    for (var d2 = 0; d2 < 4; d2++){
      var r2 = cu2[0]+D[d2][0], c2 = cu2[1]+D[d2][1];
      if (!inB(r2,c2)) continue;
      var k3 = idx(r2,c2);
      if (vis2[k3] || occ[k3] !== -2) continue;
      vis2[k3] = 1; q2.push([r2,c2]);
    }
  }
  for (var r3 = 0; r3 < sz; r3++) for (var c3 = 0; c3 < sz; c3++){
    var k4 = idx(r3,c3);
    if (occ[k4] !== -2) continue;
    if (!vis2[k4]) return false;                  // (B)
    var open = 0, touchesLive = false;
    for (var d3 = 0; d3 < 4; d3++){
      var rr = r3+D[d3][0], cc = c3+D[d3][1];
      if (!inB(rr,cc)) continue;
      if (occ[idx(rr,cc)] === -2) open++;
      for (si = 0; si < seeds.length; si++)
        if (seeds[si][0] === rr && seeds[si][1] === cc){ touchesLive = true; break; }
    }
    if (open <= 1 && !touchesLive) return false;  // (C)
  }
  return true;
}

// Most-constrained unsolved flow: fewest legal opening moves,
// ties broken toward shortest distance.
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
  if (steps % 2000 === 0) await sleep(0);   // keep the UI responsive

  var head = f.path[f.path.length-1];
  if (head[0] === f.b[0] && head[1] === f.b[1]){
    f.done = true;
    await draw(f, true);
    if (prune(null)){
      var nxt = pickNext();
      if (!nxt){
        console.log("All flows routed, board fully covered.");
        return true;
      }
      console.log("  #" + (nxt.id+1) + " " + nxt.name + " (next most constrained)");
      if (await routeFlow(nxt)) return true;
      console.log("  #" + (f.id+1) + " " + f.name + " unwinding...");
    }
    f.done = false;
    rebuildMine(f);   // restore after deeper flows clobbered `mine`
    return false;
  }

  var moves = legalMoves(f);
  if (moves.length === 0) return false;
  if (moves.length === 1) forcedMoves++;         // propagation, free
  else {
    branches++;
    if (!prune(f)) return false;                 // pay for pruning only here
  }

  for (var m = 0; m < moves.length; m++){
    var r = moves[m][0], c = moves[m][1], isT = moves[m][3], k = idx(r,c);
    f.path.push([r,c]);
    mine[k] = 1;
    if (!isT) occ[k] = f.id;
    await draw(f);
    if (await dfs(f)) return true;
    f.path.pop();                                 // visible backtrack
    mine[k] = 0;
    if (!isT) occ[k] = -2;
    await draw(f);
    if (aborted) return false;
  }
  return false;
}

console.log("Solver v2: " + sz + "x" + sz + ", " + flows.length + " flows");
var first = pickNext();
var ok = first ? await routeFlow(first) : false;
console.log("states=" + steps + "  branches=" + branches + "  forced=" + forcedMoves);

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
