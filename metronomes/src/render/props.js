// The props, drawn for realism: metronome cases, the board and its rack, and
// the drink cans.
//
// A touch of depth. The physics is 2D (a side view) and every moving part is
// drawn exactly where the physics puts it. The props alone get a gentle
// "cabinet" oblique: each centimetre of depth is drawn DEPTH.x right and
// DEPTH.y up. So a case shows its side face and top, the board its top face,
// and a can, lying under the board with its axis pointing away from you,
// shows its lid AND its body going back into the scene (which is what makes
// it read as a can rather than a disc).
//
// Static parts (cases, rack) are rendered once into offscreen sprites per
// scale/theme and stamped each frame with drawImage; only the moving bits
// (pendulums, cans, the escape wheel) are drawn live.

export const DEPTH = {x: 0.39, y: 0.19};        // screen cm per cm of depth (y up): ~26° above horizontal
export const BOARD_DEPTH = 12;                   // the board, front to back (cm)
const CASE_DEPTH = 4.4, CASE_TOP_DEPTH = 1.6;    // a square pyramid: depth tapers like width
export const CAN_LEN = 12.2;                     // a 12 oz can

// tempo markings printed on a real metronome's plate (ticks per minute)
const MARKINGS = [['Largo', 40, 60], ['Larghetto', 60, 66], ['Adagio', 66, 76], ['Andante', 76, 108],
                  ['Moderato', 108, 120], ['Allegro', 120, 168], ['Presto', 168, 200], ['Prestissimo', 200, 208]];

// ---- sprite helper: draw in cm (y up) into an offscreen canvas
function sprite(x0, x1, y0, y1, k, dpr, draw){
  const cv = document.createElement('canvas');
  cv.width = Math.max(1, Math.ceil((x1 - x0)*k*dpr)); cv.height = Math.max(1, Math.ceil((y1 - y0)*k*dpr));
  const c = cv.getContext('2d'); c.scale(dpr, dpr);
  const X = x => (x - x0)*k, Y = y => (y1 - y)*k;
  draw(c, X, Y);
  return {cv, x0, y1, w: (x1 - x0)*k, h: (y1 - y0)*k};
}
// stamp a sprite with its local origin at screen (sx, sy)
export function stamp(ctx, sp, sx, sy){ ctx.drawImage(sp.cv, sx + sp.x0*sp.k, sy - sp.y1*sp.k, sp.w, sp.h); }

const poly = (c, pts) => { c.beginPath(); pts.forEach(([x, y], i) => i ? c.lineTo(x, y) : c.moveTo(x, y)); c.closePath(); };
const mix = (a, b, t) => {                       // mix two #rrggbb colours
  const p = h => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16));
  const A = p(a), B = p(b);
  return `rgb(${A.map((v, i) => Math.round(v + (B[i] - v)*t)).join(',')})`;
};

// ------------------------------------------------------------------ cases

// geometry the scene needs too (case-local: x from the centre, y up from the base)
export function caseGeom(K, P){
  const PL = 0.6;                                // plinth height
  const hw = y => (K.CASE_W + (K.CASE_TOP_W - K.CASE_W)*y/K.CASE_H)/2;
  const dp = y => CASE_DEPTH + (CASE_TOP_DEPTH - CASE_DEPTH)*y/K.CASE_H;
  // porthole: round the bob, but its rim stays clear of the plinth so the
  // bezel closes on the wooden panel instead of running into the base
  const top = K.PIVOT_H - P.bobDist*0.8 + Math.min(1.55, P.bobDist*0.95);
  const bot = Math.max(PL + 0.18, K.PIVOT_H - P.bobDist*0.8 - Math.min(1.55, P.bobDist*0.95));
  const wy = (top + bot)/2, wr = (top - bot)/2;
  return {PL, hw, dp, wy, wr};
}

// Back sprite: everything behind the pendulum. Body with grain and lacquer,
// side face with the winding key, top and cap, plinth, the recessed front
// with the brass scale plate, and the dark interior behind the porthole.
export function caseBackSprite(K, P, C, k, dpr, scale){
  const g = caseGeom(K, P), {PL, hw, dp} = g, H = K.CASE_H;
  const x0 = -K.CASE_W/2 - 0.5, x1 = K.CASE_W/2 + DEPTH.x*CASE_DEPTH + 1.2;
  const y0 = -0.05, y1 = H + DEPTH.y*CASE_TOP_DEPTH + 1.0;
  const sp = sprite(x0, x1, y0, y1, k, dpr, (c, X, Y) => {
    const D = (x, y, d) => [X(x + DEPTH.x*d), Y(y + DEPTH.y*d)];
    // plinth: a slightly wider foot, front + side + top lip
    const pw = K.CASE_W/2 + 0.28, pd = CASE_DEPTH + 0.35;
    c.fillStyle = C['case-edge'];
    poly(c, [[X(pw), Y(0)], D(pw, 0, pd), D(pw, PL, pd), [X(pw), Y(PL)]]); c.fill();
    c.fillStyle = mix(C['case'], '#000000', 0.15);
    c.fillRect(X(-pw), Y(PL), 2*pw*k, PL*k);
    c.fillStyle = C['case-hi'];
    poly(c, [[X(-pw), Y(PL)], [X(pw), Y(PL)], D(pw, PL, pd), D(-pw, PL, pd)]); c.fill();
    // side face (right): the pyramid's flank, in shadow
    const sg = c.createLinearGradient(X(hw(PL)), 0, X(hw(PL) + DEPTH.x*CASE_DEPTH), 0);
    sg.addColorStop(0, mix(C['case'], '#000000', 0.35)); sg.addColorStop(1, mix(C['case'], '#000000', 0.55));
    c.fillStyle = sg;
    poly(c, [[X(hw(PL)), Y(PL)], D(hw(PL), PL, dp(PL)), D(hw(H), H, dp(H)), [X(hw(H)), Y(H)]]); c.fill();
    // the winding key, on the flank
    const kx = hw(3) + DEPTH.x*dp(3)*0.5, ky = 3 + DEPTH.y*dp(3)*0.5;
    c.strokeStyle = C['brass']; c.lineWidth = Math.max(1, 0.18*k);
    c.beginPath(); c.moveTo(X(kx), Y(ky)); c.lineTo(X(kx + 0.55), Y(ky)); c.stroke();
    c.fillStyle = C['brass'];
    c.beginPath(); c.ellipse(X(kx + 0.75), Y(ky + 0.35), 0.16*k, 0.42*k, 0.25, 0, Math.PI*2); c.fill();
    c.beginPath(); c.ellipse(X(kx + 0.75), Y(ky - 0.35), 0.16*k, 0.42*k, -0.25, 0, Math.PI*2); c.fill();
    // top face + a domed cap
    c.fillStyle = C['case-hi'];
    poly(c, [[X(-hw(H)), Y(H)], [X(hw(H)), Y(H)], D(hw(H), H, dp(H)), D(-hw(H), H, dp(H))]); c.fill();
    const capX = X(DEPTH.x*dp(H)/2), capY = Y(H + DEPTH.y*dp(H)/2);
    c.fillStyle = C['case-edge'];
    c.beginPath(); c.ellipse(capX, capY, 0.62*k, 0.36*k, 0, Math.PI, 0); c.fill();
    c.fillStyle = C['case-hi'];
    c.beginPath(); c.ellipse(capX - 0.15*k, capY - 0.12*k, 0.22*k, 0.1*k, 0, 0, Math.PI*2); c.fill();
    // front face: lacquered wood, lit from the left
    const face = [[X(-hw(PL)), Y(PL)], [X(hw(PL)), Y(PL)], [X(hw(H)), Y(H)], [X(-hw(H)), Y(H)]];
    const fg = c.createLinearGradient(X(-hw(PL)), 0, X(hw(PL)), 0);
    fg.addColorStop(0, C['case-hi']); fg.addColorStop(0.45, C['case']); fg.addColorStop(1, mix(C['case'], '#000000', 0.2));
    c.fillStyle = fg; poly(c, face); c.fill();
    woodGrain(c, X, Y, hw, PL, H, C, k);
    // lacquer: a soft vertical gloss streak
    c.save(); poly(c, face); c.clip();
    const gl = c.createLinearGradient(X(-hw(PL)*0.7), 0, X(-hw(PL)*0.25), 0);
    gl.addColorStop(0, 'rgba(255,255,255,0)'); gl.addColorStop(0.5, 'rgba(255,255,255,0.09)'); gl.addColorStop(1, 'rgba(255,255,255,0)');
    c.fillStyle = gl; c.fillRect(X(-hw(PL)), Y(H), 2*hw(PL)*k, (H - PL)*k);
    c.restore();
    // the open front: a recess with a bevelled edge, the brass scale plate in it
    const r0 = K.PIVOT_H + 0.45, r1 = H - 0.75, rw0 = 0.88, rw1 = 0.5;
    c.fillStyle = C['case-slot'];
    poly(c, [[X(-rw0), Y(r0)], [X(rw0), Y(r0)], [X(rw1), Y(r1)], [X(-rw1), Y(r1)]]); c.fill();
    c.strokeStyle = mix(C['case'], '#000000', 0.45); c.lineWidth = Math.max(1, 0.1*k);
    c.beginPath(); c.moveTo(X(-rw0), Y(r0)); c.lineTo(X(-rw1), Y(r1)); c.lineTo(X(rw1), Y(r1)); c.stroke();
    c.strokeStyle = C['case-hi'];
    c.beginPath(); c.moveTo(X(rw1), Y(r1)); c.lineTo(X(rw0), Y(r0)); c.lineTo(X(-rw0), Y(r0)); c.stroke();
    const pi = 0.16, p0 = r0 + 0.2, p1 = r1 - 0.2;
    const plate = [[X(-rw0 + pi), Y(p0)], [X(rw0 - pi), Y(p0)], [X(rw1 - pi), Y(p1)], [X(-rw1 + pi), Y(p1)]];
    const pg = c.createLinearGradient(0, Y(p1), 0, Y(p0));
    pg.addColorStop(0, C['brass-hi']); pg.addColorStop(0.55, C['brass']); pg.addColorStop(1, mix(C['brass'], '#000000', 0.25));
    c.fillStyle = pg; poly(c, plate); c.fill();
    // engraved marks at the calibrated heights, numbers left, markings right
    c.save(); poly(c, plate); c.clip();
    const ink = mix(C['case-slot'], '#000000', 0.2);
    c.fillStyle = ink; c.strokeStyle = ink;
    const fs = Math.max(6, Math.min(0.36*k, 12));
    c.font = `600 ${fs}px ui-monospace, Menlo, monospace`; c.textBaseline = 'middle';
    for(const [tpm, h] of scale){
      const y = K.PIVOT_H + h; if(y < p0 + 0.15 || y > p1 - 0.15) continue;
      const half = (rw0 + (rw1 - rw0)*(y - p0)/(p1 - p0)) - pi;
      c.fillRect(X(-half*0.15), Y(y) - Math.max(0.5, 0.03*k), half*0.55*k, Math.max(1, 0.06*k));
      if(k >= 9){ c.textAlign = 'right'; c.fillText(String(tpm), X(-half*0.22), Y(y)); }
    }
    if(k >= 15){
      c.font = `italic ${Math.max(6, Math.min(0.27*k, 10))}px Georgia, serif`; c.textAlign = 'left';
      for(const [name, a, b] of MARKINGS){
        const ha = scale.find(s => s[0] === a)?.[1], hb = scale.find(s => s[0] === b)?.[1];
        const h = ha != null && hb != null ? (ha + hb)/2 : ha ?? hb;
        if(h == null) continue;
        const y = K.PIVOT_H + h; if(y < p0 + 0.3 || y > p1 - 0.3) continue;
        c.fillText(name, X(0.48), Y(y));
      }
    }
    c.restore();
    // the dark interior, seen through the porthole (the front sprite has the glass)
    const ig = c.createRadialGradient(X(-0.3), Y(g.wy + 0.4), 0, X(0), Y(g.wy), g.wr*k);
    ig.addColorStop(0, mix(C['case-slot'], '#ffffff', 0.06)); ig.addColorStop(1, '#050302');
    c.fillStyle = ig;
    c.beginPath(); c.arc(X(0), Y(g.wy), g.wr*k, 0, Math.PI*2); c.fill();
  });
  sp.k = k;
  return sp;
}

function woodGrain(c, X, Y, hw, y0, y1, C, k){
  if(k < 5) return;
  c.save();
  c.strokeStyle = mix(C['case'], '#000000', 0.4); c.globalAlpha = 0.28; c.lineWidth = Math.max(0.5, 0.05*k);
  for(let j = 0; j < 9; j++){
    const f = (j + 0.5)/9*2 - 1;                 // −1..1 across the face
    c.beginPath();
    for(let s = 0; s <= 16; s++){
      const y = y0 + (y1 - y0)*s/16;
      const x = f*hw(y)*0.92 + Math.sin(s*0.9 + j*2.1)*0.06 + Math.sin(s*2.7 + j)*0.03;
      s ? c.lineTo(X(x), Y(y)) : c.moveTo(X(x), Y(y));
    }
    c.stroke();
  }
  c.restore();
}

// Front sprite: what's in front of the pendulum. The lower panel with the
// porthole, its glass and brass bezel, and the brass pivot cap.
export function caseFrontSprite(K, P, C, k, dpr){
  const g = caseGeom(K, P), {PL, hw} = g, top = K.PIVOT_H - 0.25;
  const x0 = -K.CASE_W/2 - 0.1, x1 = K.CASE_W/2 + 0.1, y0 = PL - 0.05, y1 = K.PIVOT_H + 0.6;
  const sp = sprite(x0, x1, y0, y1, k, dpr, (c, X, Y) => {
    const panel = [[X(-hw(PL)), Y(PL)], [X(hw(PL)), Y(PL)], [X(hw(top)), Y(top)], [X(-hw(top)), Y(top)]];
    c.save();
    c.beginPath(); poly(c, panel);
    c.moveTo(X(g.wr), Y(g.wy)); c.arc(X(0), Y(g.wy), g.wr*k, 0, Math.PI*2, true);
    c.clip('evenodd');
    const fg = c.createLinearGradient(X(-hw(PL)), 0, X(hw(PL)), 0);
    fg.addColorStop(0, C['case-hi']); fg.addColorStop(0.45, C['case']); fg.addColorStop(1, mix(C['case'], '#000000', 0.2));
    c.fillStyle = fg; c.fillRect(X(x0), Y(y1), (x1 - x0)*k, (y1 - y0)*k);
    woodGrain(c, X, Y, hw, PL, top, C, k);
    c.restore();
    // the panel's top edge catches the light
    c.strokeStyle = C['case-hi']; c.lineWidth = Math.max(1, 0.08*k);
    c.beginPath(); c.moveTo(X(-hw(top)), Y(top)); c.lineTo(X(hw(top)), Y(top)); c.stroke();
    if(k >= 4){
      // glass: a faint tint, a reflection arc and a diagonal sheen
      c.save(); c.beginPath(); c.arc(X(0), Y(g.wy), g.wr*k, 0, Math.PI*2); c.clip();
      c.fillStyle = 'rgba(200,220,255,0.06)'; c.fillRect(X(-g.wr), Y(g.wy + g.wr), 2*g.wr*k, 2*g.wr*k);
      c.fillStyle = 'rgba(255,255,255,0.10)';
      poly(c, [[X(-g.wr), Y(g.wy + 0.2)], [X(-g.wr + 0.55), Y(g.wy + g.wr)], [X(-g.wr + 0.95), Y(g.wy + g.wr)], [X(-g.wr), Y(g.wy - 0.25)]]);
      c.fill();
      c.restore();
      c.strokeStyle = 'rgba(255,255,255,0.4)'; c.lineWidth = Math.max(1, 0.07*k);
      c.beginPath(); c.arc(X(0), Y(g.wy), g.wr*0.78*k, Math.PI*1.08, Math.PI*1.42); c.stroke();
    }
    // brass bezel
    c.strokeStyle = C['brass']; c.lineWidth = Math.max(1, 0.16*k);
    c.beginPath(); c.arc(X(0), Y(g.wy), g.wr*k, 0, Math.PI*2); c.stroke();
    c.strokeStyle = C['brass-hi']; c.lineWidth = Math.max(0.5, 0.05*k);
    c.beginPath(); c.arc(X(0), Y(g.wy), (g.wr + 0.05)*k, Math.PI*1.0, Math.PI*1.5); c.stroke();
    // brass pivot cap
    const pr = Math.max(2, 0.36*k);
    const cg = c.createRadialGradient(X(-0.1), Y(K.PIVOT_H + 0.1), 0, X(0), Y(K.PIVOT_H), pr);
    cg.addColorStop(0, C['brass-hi']); cg.addColorStop(1, C['brass']);
    c.fillStyle = cg; c.beginPath(); c.arc(X(0), Y(K.PIVOT_H), pr, 0, Math.PI*2); c.fill();
  });
  sp.k = k;
  return sp;
}

// The escape wheel, glimpsed through the porthole: a brass gear that steps
// one tooth for every tick of that metronome. Drawn live (it moves).
export function drawEscapeWheel(ctx, cx, cy, k, K, P, C, ticks){
  const g = caseGeom(K, P);
  const wx = cx + 0.55*k, wy = cy - (g.wy + 0.35)*k, r = 0.95*k, teeth = 15;
  ctx.save();
  ctx.beginPath(); ctx.arc(cx, cy - g.wy*k, g.wr*k, 0, Math.PI*2); ctx.clip();
  ctx.translate(wx, wy); ctx.rotate((ticks || 0)*Math.PI/teeth);
  ctx.fillStyle = mix(C['brass'], '#000000', 0.55);
  ctx.beginPath();
  for(let i = 0; i < teeth; i++){
    const a0 = i/teeth*2*Math.PI, a1 = (i + 0.55)/teeth*2*Math.PI, a2 = (i + 1)/teeth*2*Math.PI;
    ctx.lineTo(Math.cos(a0)*r*0.8, Math.sin(a0)*r*0.8);
    ctx.lineTo(Math.cos(a1)*r, Math.sin(a1)*r);
    ctx.lineTo(Math.cos(a2)*r*0.8, Math.sin(a2)*r*0.8);
  }
  ctx.closePath(); ctx.fill();
  ctx.fillStyle = '#050302';
  ctx.beginPath(); ctx.arc(0, 0, r*0.45, 0, Math.PI*2); ctx.fill();
  ctx.fillStyle = mix(C['brass'], '#000000', 0.4);
  ctx.beginPath(); ctx.arc(0, 0, r*0.14, 0, Math.PI*2); ctx.fill();
  ctx.restore();
}

// ------------------------------------------------------------------ rack

// The board and any shelves (board-local: x from the middle, y up from the
// board's centre line): front faces with grain, lit top faces going back,
// end grain, and the rack's posts.
export function rackSprite(sim, K, C, k, dpr){
  const L = sim.boardLen, T = K.BOARD_T, BD = BOARD_DEPTH;
  const topS = (sim.rows - 1)*sim.shelfGap;
  const x0 = -L/2 - 1.2, x1 = L/2 + DEPTH.x*BD + 1.2, y0 = -T/2 - 0.2, y1 = topS + T/2 + DEPTH.y*BD + 0.5;
  const sp = sprite(x0, x1, y0, y1, k, dpr, (c, X, Y) => {
    const D = (x, y) => [X(x + DEPTH.x*BD), Y(y + DEPTH.y*BD)];
    const woodTop = mix(C['wood'], '#ffffff', 0.12);
    // the rack's four corner posts: slim square columns (PW × PW), the back
    // pair behind the shelves, the front pair in front of them
    const PW = 0.9;
    const posts = (depth) => {
      const off = (x, y) => [X(x + DEPTH.x*depth), Y(y + DEPTH.y*depth)];
      const offD = (x, y) => [X(x + DEPTH.x*(depth + PW)), Y(y + DEPTH.y*(depth + PW))];
      for(const px of [-L/2, L/2 - PW]){
        const yb = T/2, yt = topS + T/2;
        c.fillStyle = mix(C['wood-edge'], '#000000', 0.25);                 // right face
        poly(c, [off(px + PW, yb), offD(px + PW, yb), offD(px + PW, yt), off(px + PW, yt)]); c.fill();
        c.fillStyle = mix(C['wood'], '#ffffff', 0.05);                      // top
        poly(c, [off(px, yt), off(px + PW, yt), offD(px + PW, yt), offD(px, yt)]); c.fill();
        c.fillStyle = C['wood-edge'];                                       // front face
        const [fx, fy] = off(px, yt);
        c.fillRect(fx, fy, PW*k, topS*k);
      }
    };
    if(sim.rows > 1) posts(BD - PW);               // the back pair, behind the shelves
    for(let r = sim.rows - 1; r >= 0; r--){
      const yc = r*sim.shelfGap, yb = yc - T/2, yt = yc + T/2;
      // top face (lit), end grain (shade), front face
      c.fillStyle = woodTop;
      poly(c, [[X(-L/2), Y(yt)], [X(L/2), Y(yt)], D(L/2, yt), D(-L/2, yt)]); c.fill();
      if(k >= 4){
        c.strokeStyle = C['wood-edge']; c.globalAlpha = 0.25; c.lineWidth = 1;
        for(let j = 1; j < 5; j++){
          const f = j/5;
          c.beginPath(); c.moveTo(X(-L/2 + DEPTH.x*BD*f), Y(yt + DEPTH.y*BD*f));
          c.lineTo(X(L/2 + DEPTH.x*BD*f), Y(yt + DEPTH.y*BD*f)); c.stroke();
        }
        c.globalAlpha = 1;
      }
      c.fillStyle = C['wood-edge'];
      poly(c, [[X(L/2), Y(yb)], D(L/2, yb), D(L/2, yt), [X(L/2), Y(yt)]]); c.fill();
      const fg = c.createLinearGradient(0, Y(yt), 0, Y(yb));
      fg.addColorStop(0, woodTop); fg.addColorStop(1, mix(C['wood'], '#000000', 0.18));
      c.fillStyle = fg; c.fillRect(X(-L/2), Y(yt), L*k, T*k);
      if(k >= 4){
        c.strokeStyle = C['wood-edge']; c.globalAlpha = 0.35; c.lineWidth = 1;
        for(let gi = 0; gi < 3; gi++){
          const gy = yb + T*(0.25 + 0.25*gi);
          c.beginPath(); c.moveTo(X(-L/2), Y(gy));
          for(let s = 1; s <= 24; s++) c.lineTo(X(-L/2 + L*s/24), Y(gy + Math.sin(s*1.3 + gi*2 + r)*T*0.06));
          c.stroke();
        }
        c.globalAlpha = 1;
      }
    }
    if(sim.rows > 1) posts(0);                     // the front pair, in front of the shelves
  });
  sp.k = k;
  return sp;
}

// ------------------------------------------------------------------ cans

// Two generic soft-drink cans (no brands): label colour + stripe colour.
const CAN_LABELS = [['#c8323c', '#f4efe6'], ['#1f8a78', '#f4efe6']];

// A can lying under the board, its axis going back into the scene. (cx, cy)
// = the centre of its front end on screen, r = its radius in px, angle = how
// far it has rolled (radians, the sim's sign convention), which turns both
// the lid and the label.
export function drawCan(ctx, cx, cy, r, k, angle, C, which, fine){
  const Tx = DEPTH.x*CAN_LEN*k, Ty = -DEPTH.y*CAN_LEN*k;          // screen vector, front → back
  const tl = Math.hypot(Tx, Ty), ux = Tx/tl, uy = Ty/tl;
  const nx = -uy, ny = ux;                                         // across the body
  const [lab, stripe] = CAN_LABELS[which % CAN_LABELS.length];
  const hull = s => [[cx + nx*r*s, cy + ny*r*s], [cx + Tx + nx*r*s, cy + Ty + ny*r*s]];
  // back end (mostly hidden) then the body, aluminium-shaded across its width
  ctx.fillStyle = mix(C['can'] || '#9aa3b2', '#000000', 0.35);
  ctx.beginPath(); ctx.arc(cx + Tx, cy + Ty, r, 0, Math.PI*2); ctx.fill();
  const body = () => {
    const [a0, a1] = hull(1), [b1, b0] = [hull(-1)[1], hull(-1)[0]];
    ctx.beginPath(); ctx.moveTo(...a0); ctx.lineTo(...a1); ctx.lineTo(...b1); ctx.lineTo(...b0); ctx.closePath();
  };
  const shade = (base) => {
    const g = ctx.createLinearGradient(cx + nx*r, cy + ny*r, cx - nx*r, cy - ny*r);
    g.addColorStop(0, mix(base, '#000000', 0.45)); g.addColorStop(0.28, mix(base, '#ffffff', 0.35));
    g.addColorStop(0.42, base); g.addColorStop(1, mix(base, '#000000', 0.5));
    return g;
  };
  ctx.fillStyle = shade('#b9c0cc'); body(); ctx.fill();
  // the printed label (between the rims), with stripes that roll with the can.
  // A point at angle α on the can sits at r·(cos α, −sin α) from the axis on
  // screen; the half facing us is the half on the far side from "back".
  const l0 = 0.12, l1 = 0.9;
  ctx.save();
  ctx.beginPath();
  const P0 = s => [cx + Tx*l0 + nx*r*s, cy + Ty*l0 + ny*r*s], P1 = s => [cx + Tx*l1 + nx*r*s, cy + Ty*l1 + ny*r*s];
  ctx.moveTo(...P0(1)); ctx.lineTo(...P1(1)); ctx.lineTo(...P1(-1)); ctx.lineTo(...P0(-1)); ctx.closePath();
  ctx.clip();
  ctx.fillStyle = shade(lab); ctx.fillRect(Math.min(cx, cx + Tx) - r*2, Math.min(cy, cy + Ty) - r*2, Math.abs(Tx) + r*4, Math.abs(Ty) + r*4);
  if(fine){
    for(let j = 0; j < 3; j++){
      // a stripe at angle α: its offset across the body is r·cos(α − across)
      const a = angle + j*2*Math.PI/3, across = Math.atan2(-ny, nx);
      const s1 = Math.cos(a - across), s2 = Math.cos(a + 0.45 - across);
      const facing = Math.sin(a + 0.22 - across) < 0;          // on the half that faces us
      if(!facing) continue;
      ctx.fillStyle = stripe; ctx.globalAlpha = 0.85;
      ctx.beginPath(); ctx.moveTo(...P0(s1)); ctx.lineTo(...P1(s1)); ctx.lineTo(...P1(s2)); ctx.lineTo(...P0(s2)); ctx.closePath(); ctx.fill();
      ctx.globalAlpha = 1;
    }
    // shading over the print, so it wraps round the cylinder
    const g = ctx.createLinearGradient(cx + nx*r, cy + ny*r, cx - nx*r, cy - ny*r);
    g.addColorStop(0, 'rgba(0,0,0,0.35)'); g.addColorStop(0.28, 'rgba(255,255,255,0.18)');
    g.addColorStop(0.45, 'rgba(255,255,255,0)'); g.addColorStop(1, 'rgba(0,0,0,0.4)');
    ctx.fillStyle = g; ctx.fillRect(Math.min(cx, cx + Tx) - r*2, Math.min(cy, cy + Ty) - r*2, Math.abs(Tx) + r*4, Math.abs(Ty) + r*4);
  }
  ctx.restore();
  // the front end: rolled rim, countersink groove, lid panel, opening, tab, rivet
  ctx.fillStyle = '#d7dde6';
  ctx.beginPath(); ctx.arc(cx, cy, r, 0, Math.PI*2); ctx.fill();
  ctx.strokeStyle = 'rgba(0,0,0,0.25)'; ctx.lineWidth = Math.max(1, r*0.03);
  ctx.beginPath(); ctx.arc(cx, cy, r*0.99, 0, Math.PI*2); ctx.stroke();
  ctx.strokeStyle = '#7d8696'; ctx.lineWidth = Math.max(1, r*0.05);
  ctx.beginPath(); ctx.arc(cx, cy, r*0.84, 0, Math.PI*2); ctx.stroke();
  const lg = ctx.createRadialGradient(cx - r*0.25, cy - r*0.25, 0, cx, cy, r*0.82);
  lg.addColorStop(0, '#c9cfd8'); lg.addColorStop(1, '#9ca5b3');
  ctx.fillStyle = lg; ctx.beginPath(); ctx.arc(cx, cy, r*0.8, 0, Math.PI*2); ctx.fill();
  ctx.save(); ctx.translate(cx, cy); ctx.rotate(-angle);
  if(fine){
    // the opening score: a teardrop by the rim
    ctx.strokeStyle = 'rgba(40,45,55,0.55)'; ctx.lineWidth = Math.max(1, r*0.03);
    ctx.beginPath(); ctx.ellipse(0, -r*0.5, r*0.2, r*0.16, 0, 0, Math.PI*2); ctx.stroke();
    // the stay-on tab, from the rivet toward the far side
    ctx.fillStyle = '#e3e7ed'; ctx.strokeStyle = 'rgba(60,65,75,0.5)'; ctx.lineWidth = Math.max(1, r*0.02);
    const tw = r*0.34, tlen = r*0.72;
    ctx.beginPath(); ctx.ellipse(0, r*0.12, tw/2, tlen/2, 0, 0, Math.PI*2); ctx.fill(); ctx.stroke();
    ctx.fillStyle = '#9ca5b3';
    ctx.beginPath(); ctx.ellipse(0, r*0.3, tw*0.26, tlen*0.16, 0, 0, Math.PI*2); ctx.fill();
  }
  ctx.fillStyle = '#7d8696';
  ctx.beginPath(); ctx.arc(0, -r*0.05, Math.max(1, r*0.07), 0, Math.PI*2); ctx.fill();
  ctx.restore();
  // a highlight on the rim
  ctx.strokeStyle = 'rgba(255,255,255,0.55)'; ctx.lineWidth = Math.max(1, r*0.05);
  ctx.beginPath(); ctx.arc(cx, cy, r*0.92, Math.PI*1.1, Math.PI*1.45); ctx.stroke();
}
