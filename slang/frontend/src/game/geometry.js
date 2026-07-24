// Pure geometry helpers — no game state, no rendering. Polygon point tests,
// ear-clipping triangulation (for concave polygon colliders), and the
// point-to-segment distance used for thorn/surface proximity checks.

export function polyCentroid(v){
  let x=0, y=0;
  for(const p of v){ x+=p.x; y+=p.y; }
  return {x:x/v.length, y:y/v.length};
}
export function pointInPoly(x, y, v){
  let inside = false;
  for(let i=0, j=v.length-1; i<v.length; j=i++){
    if((v[i].y>y) !== (v[j].y>y) &&
       x < (v[j].x-v[i].x)*(y-v[i].y)/(v[j].y-v[i].y) + v[i].x) inside = !inside;
  }
  return inside;
}
function pointInTri(px, py, a, b, c){
  const d1=(px-b.x)*(a.y-b.y)-(a.x-b.x)*(py-b.y);
  const d2=(px-c.x)*(b.y-c.y)-(b.x-c.x)*(py-c.y);
  const d3=(px-a.x)*(c.y-a.y)-(c.x-a.x)*(py-a.y);
  return !(((d1<0)||(d2<0)||(d3<0)) && ((d1>0)||(d2>0)||(d3>0)));
}
// ear clipping: a SIMPLE polygon becomes a fan of triangle colliders. Assumes
// no self-intersections — triangulate() below routes those cases elsewhere.
function earClip(vertsIn){
  let v = vertsIn.slice();
  let area = 0;
  for(let i=0;i<v.length;i++){ const j=(i+1)%v.length; area += v[i].x*v[j].y - v[j].x*v[i].y; }
  if(area < 0) v = v.slice().reverse();
  const idx = v.map((_,i)=>i), tris = [];
  let guard = 0;
  while(idx.length > 3 && guard++ < 500){
    let clipped = false;
    for(let i=0;i<idx.length;i++){
      const ia = idx[(i+idx.length-1)%idx.length], ib = idx[i], ic = idx[(i+1)%idx.length];
      const a=v[ia], b=v[ib], c=v[ic];
      if((b.x-a.x)*(c.y-a.y)-(b.y-a.y)*(c.x-a.x) <= 1e-9) continue;   // reflex/degenerate
      let ear = true;
      for(const k of idx){
        if(k===ia||k===ib||k===ic) continue;
        if(pointInTri(v[k].x, v[k].y, a, b, c)){ ear=false; break; }
      }
      if(ear){ tris.push([a,b,c]); idx.splice(i,1); clipped = true; break; }
    }
    if(!clipped) break;                       // shouldn't happen for simple polys
  }
  if(idx.length===3) tris.push([v[idx[0]],v[idx[1]],v[idx[2]]]);
  return tris;
}

// winding number of point p w.r.t. a closed polyline (nonzero-fill test — the
// same rule the canvas uses to fill the shape, so colliders match the art).
function windingNumber(p, poly){
  let wn = 0;
  for(let i=0;i<poly.length;i++){
    const a = poly[i], b = poly[(i+1)%poly.length];
    const isLeft = (b.x-a.x)*(p.y-a.y) - (p.x-a.x)*(b.y-a.y);
    if(a.y <= p.y){ if(b.y > p.y && isLeft > 0) wn++; }
    else          { if(b.y <= p.y && isLeft < 0) wn--; }
  }
  return wn;
}

// segment-segment proper/endpoint intersection point, or null. Params t,u must
// both land in [0,1] (endpoints included so T-junctions split too).
function segX(a, b, c, d){
  const rx=b.x-a.x, ry=b.y-a.y, sx=d.x-c.x, sy=d.y-c.y;
  const den = rx*sy - ry*sx;
  if(Math.abs(den) < 1e-12) return null;            // parallel/collinear: ignore
  const t = ((c.x-a.x)*sy - (c.y-a.y)*sx) / den;
  const u = ((c.x-a.x)*ry - (c.y-a.y)*rx) / den;
  if(t < -1e-9 || t > 1+1e-9 || u < -1e-9 || u > 1+1e-9) return null;
  return {x: a.x + t*rx, y: a.y + t*ry, t};
}

// Rebuild a self-intersecting polygon as a planar arrangement, then triangulate
// every face whose winding number is non-zero. This reproduces the nonzero-fill
// look the renderer draws, but as a set of physics-valid (simple) triangles.
function arrangementTriangles(verts){
  const n = verts.length;
  // 1. split every edge at all crossings with other edges
  const edgePts = [];          // per edge: list of {x,y,t} split points (incl ends)
  for(let i=0;i<n;i++){
    const a = verts[i], b = verts[(i+1)%n];
    edgePts.push([{x:a.x,y:a.y,t:0},{x:b.x,y:b.y,t:1}]);
  }
  for(let i=0;i<n;i++){
    const a = verts[i], b = verts[(i+1)%n];
    for(let j=i+1;j<n;j++){
      const c = verts[j], d = verts[(j+1)%n];
      const x = segX(a, b, c, d);
      if(!x) continue;
      edgePts[i].push({x:x.x, y:x.y, t:x.t});
      // recompute the param on edge j for the same point
      const dx=d.x-c.x, dy=d.y-c.y, l2=dx*dx+dy*dy;
      const uj = l2 ? ((x.x-c.x)*dx + (x.y-c.y)*dy)/l2 : 0;
      edgePts[j].push({x:x.x, y:x.y, t:uj});
    }
  }
  // 2. dedup points into nodes (keyed by rounded coords), build undirected edges
  const nodes = [], nodeKey = new Map();
  const key = p => Math.round(p.x*1e5)+','+Math.round(p.y*1e5);
  const nodeId = p => {
    const k = key(p);
    let id = nodeKey.get(k);
    if(id === undefined){ id = nodes.length; nodes.push({x:p.x, y:p.y, out:[]}); nodeKey.set(k, id); }
    return id;
  };
  const edgeSet = new Set(), halfEdges = [];
  const addHalf = (u, w) => {
    if(u === w) return;
    const ek = u+'-'+w;
    if(edgeSet.has(ek)) return;
    edgeSet.add(ek);
    const dx = nodes[w].x-nodes[u].x, dy = nodes[w].y-nodes[u].y;
    const he = {u, w, ang: Math.atan2(dy, dx), used:false};
    halfEdges.push(he);
    nodes[u].out.push(he);
  };
  for(const pts of edgePts){
    pts.sort((p,q)=>p.t-q.t);
    for(let i=0;i<pts.length-1;i++){
      const u = nodeId(pts[i]), w = nodeId(pts[i+1]);
      addHalf(u, w); addHalf(w, u);           // both directions (planar graph)
    }
  }
  // 3. sort out-edges CCW at each node, index them for the face-walk rule
  for(const nd of nodes){
    nd.out.sort((a,b)=>a.ang-b.ang);
    nd.out.forEach((he,i)=>{ he.idx = i; });
  }
  const heMap = new Map();
  for(const he of halfEdges) heMap.set(he.u+'-'+he.w, he);
  // 4. walk faces: next(u->w) = the out-edge at w just clockwise of the twin w->u
  const tris = [];
  for(const start of halfEdges){
    if(start.used) continue;
    const face = [];
    let he = start, guard = 0;
    while(he && !he.used && guard++ < 100000){
      he.used = true;
      face.push({x: nodes[he.u].x, y: nodes[he.u].y});
      const twin = heMap.get(he.w+'-'+he.u);
      const outs = nodes[he.w].out;
      he = outs[(twin.idx + outs.length - 1) % outs.length];
      if(he === start) break;
    }
    if(face.length < 3) continue;
    // signed area: this walk gives bounded faces CCW (>0); the lone outer face CW
    let sa = 0;
    for(let i=0;i<face.length;i++){ const j=(i+1)%face.length; sa += face[i].x*face[j].y - face[j].x*face[i].y; }
    if(sa <= 1e-9) continue;                   // outer face / degenerate sliver
    const faceTris = earClip(face);
    if(!faceTris.length) continue;
    // keep this face only if it lies inside the nonzero-fill region
    const s = faceTris[0];
    const mid = {x:(s[0].x+s[1].x+s[2].x)/3, y:(s[0].y+s[1].y+s[2].y)/3};
    if(windingNumber(mid, verts) !== 0) tris.push(...faceTris);
  }
  return tris;
}

// true if the closed polyline crosses itself (non-adjacent edges intersect)
function selfIntersects(v){
  const n = v.length;
  for(let i=0;i<n;i++){
    for(let j=i+1;j<n;j++){
      if(j===i || (j+1)%n===i || (i+1)%n===j) continue;   // skip shared-vertex neighbours
      if(segX(v[i], v[(i+1)%n], v[j], v[(j+1)%n])) return true;
    }
  }
  return false;
}

// concave polygons become fans of triangle colliders. Simple shapes ear-clip;
// self-intersecting shapes route through a planar arrangement so the physics
// colliders match the shape the canvas actually fills.
export function triangulate(vertsIn){
  if(vertsIn.length > 3 && selfIntersects(vertsIn)) return arrangementTriangles(vertsIn);
  return earClip(vertsIn);
}
export function polyWorldVerts(pb){
  const t = pb.body.translation(), rot = pb.body.rotation();
  const cr = Math.cos(rot), sr = Math.sin(rot);
  return pb.local.map(p=>({x:t.x + cr*p.x - sr*p.y, y:t.y + sr*p.x + cr*p.y}));
}
export function distToSeg(x, y, a, b){
  const dx=b.x-a.x, dy=b.y-a.y, l2=dx*dx+dy*dy;
  const t = l2 ? Math.min(Math.max(((x-a.x)*dx+(y-a.y)*dy)/l2, 0), 1) : 0;
  return Math.hypot(x-(a.x+t*dx), y-(a.y+t*dy));
}
