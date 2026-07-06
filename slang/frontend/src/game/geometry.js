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
// ear clipping: concave polygons become fans of triangle colliders
export function triangulate(vertsIn){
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
    if(!clipped) break;                       // self-intersecting — keep what we have
  }
  if(idx.length===3) tris.push([v[idx[0]],v[idx[1]],v[idx[2]]]);
  return tris;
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
