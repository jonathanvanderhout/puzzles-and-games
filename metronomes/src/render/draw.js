// Canvas rendering. Everything physical is drawn from the Rapier bodies'
// actual positions and rotations (board, pendulums), and the cans from the
// exact rolling kinematics the sim uses. The scene is to scale: the board's
// motion is about a millimetre, so it's small on screen too (the chart and
// the magnifier show it enlarged, and say by how much).
//
// Art direction: "strangers become a choir".
//  - PHASE COLOUR: each metronome's weight, trail and ripple are coloured by
//    where it is in its swing relative to the group's average (a hue wheel).
//    A random start is a rainbow; as they lock, the rainbow drains into one
//    colour. That's the order parameter, made visible.
//  - Instrument craft: walnut pyramid cases with a recessed slot carrying the
//    calibrated tempo scale, brass weight and pivot cap, steel rod, and an
//    "x-ray" porthole showing the bob a real metronome hides in its case.
//  - Motion: afterimage trails, a ripple off the case on every tick.
//  - Set: wood-grain board, can ends with a pull tab (so the roll shows),
//    a tabletop with a measuring-tape edge, a soft stage spotlight.
// Small racks get full detail; big ones (low px per cm) drop the fine detail.
import { heightAt, tempoAt } from '../sim/calibrate.js';
import { DEPTH, BOARD_DEPTH, caseBackSprite, caseFrontSprite, rackSprite, stamp, drawEscapeWheel, drawCan as drawCan3D } from './props.js';
import { BOB_R } from '../sim/pendulum.js';
import { measuredTpm, phaseOf, orderParam, ticking, swinging, DEG, canEffMass } from '../sim/world.js';

// ---- theme: colours come from the page's tokens (index.html)
let C = null;
export function refreshTheme(){
  const cs = getComputedStyle(document.documentElement), v = k => cs.getPropertyValue(k).trim();
  C = {};
  for(const k of ['bg','surface','surface-2','surface-3','border','border-hover','text','text-2','text-3',
                  'accent','accent-dim','red','yellow','wood','wood-edge','case','case-hi','case-slot','case-edge',
                  'brass','brass-hi','steel','table','table-edge','tape','can','can-in','spot','phase-s','phase-l'])
    C[k] = v('--' + k);
  C.font = v('--sans') || 'system-ui, sans-serif';
  C.mono = v('--mono') || 'monospace';
  C.light = document.documentElement.dataset.theme === 'light';
  spotCache = null;
}
// panel swatches: neutral (the canvas colours are by phase, not by column)
export const cssColorOf = () => 'var(--text-3)';

// phase colour: Δ = this metronome's phase minus the group's mean phase.
// Δ = 0 (in step with the group) is the accent violet; the wheel runs from there.
const BASE_HUE = 255;
function phaseColor(delta, alpha = 1){
  const h = (BASE_HUE + delta/(2*Math.PI)*360 + 360) % 360;
  return alpha === 1 ? `hsl(${h.toFixed(0)} ${C['phase-s']} ${C['phase-l']})`
                     : `hsl(${h.toFixed(0)} ${C['phase-s']} ${C['phase-l']} / ${alpha})`;
}
const wrap = a => Math.atan2(Math.sin(a), Math.cos(a));

const SCALE_TEMPOS = [40, 50, 60, 72, 84, 96, 108, 120, 138, 160, 184, 208, 240];
const STRIP_H = 150;
let spotCache = null;

// presentation mode (main.js toggles it): a title card opens each run;
// paused + hover drive the drag-to-pose hint and highlight
const show = {on:false, paused:false, hover:null, strain:null, snap:null, held:null, tip:null};
export function setPresent(on){ show.on = on; }
// readouts you can click for an explanation: {key, x, y, w, h}, rebuilt each
// frame; main.js opens the matching text (see EXPLAIN there). A small ⓘ marks
// each one, left out of presentation mode (it's for recording).
let info = [];
function infoSpot(ctx, key, box, mx, my){
  info.push({key, ...box});
  if(show.on) return;
  ctx.save();
  ctx.strokeStyle = C['text-3']; ctx.fillStyle = C['text-3']; ctx.lineWidth = 1;
  ctx.beginPath(); ctx.arc(mx, my, 5.5, 0, Math.PI*2); ctx.stroke();
  ctx.font = `600 8px ${C.font}`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.fillText('i', mx, my + 0.5);
  ctx.restore();
}
export function setPauseUI(paused, hover){ show.paused = paused; show.hover = hover; }
// the easter egg: {i, v: 0..1, dir} while a rod is being bent past its stop
export function setStrain(st){ show.strain = st; }
// an experiment's "what to watch for" line, shown as the caption for a while
export function setHint(text){ show.hint = text ? {text, wall:performance.now()} : null; }
// the funny line after the board falls off its cans (set from draw, once per run)
const TIP_LINES = [
  'Gravity: 1. Metronomes: 0.',
  'That\u2019s not what we meant by a wobbly board.',
  'Somebody\u2019s going to have to explain this to the lab manager.',
  'The board has left the cans.',
  'Physics 101: what goes rolling, comes tumbling.',
];
// the funny line after a snap (null clears it)
export function setSnapMessage(text){ show.snap = text ? {text, wall:performance.now()} : null; }
// the broken-off piece while it's still in your hand
export function setHeld(piece){ show.held = piece; }
// click a metronome or a can: a live card of facts about it. {type:'met', i}
// or {type:'can', j}, or null (main.js sets it; clicking empty space clears it)
export function setSelected(sel){ show.sel = sel; show.selPos = null; }   // each click places it afresh
let avoid = [];                                  // the story block and magnifier, for placing the card

// a phone held upright: the story and the magnifier sit ABOVE the scene, so
// the scene doesn't keep side margins for them
let tallLayout = false;
export function draw(ctx, W, H, sim, P, hist, flashes, wallT){
  if(!C) refreshTheme();
  // On a tall screen (a phone held upright) the width sets the scene's scale,
  // leaving height the scene can't use: give it to the charts instead.
  // a short screen (a phone held sideways): the charts give the scene room
  let stripH = H < 420 ? Math.max(110, Math.round(H*0.3)) : STRIP_H;
  tallLayout = H > W*1.25;
  if(tallLayout){
    const {spanX, topY} = sceneSpan(sim, P);
    const kW = W/spanX, storyEst = Math.min(270, 130 + W*0.22);
    stripH = Math.max(STRIP_H, Math.min(H*0.5, H - storyEst - (topY + 9)*kW));
  }
  const sceneH = H - stripH;
  info = [];
  const o = orderParam(sim.mets, P);
  if(sim.fallen && !sim._tipShown){
    sim._tipShown = true;
    show.tip = {text: TIP_LINES[Math.floor(Math.random()*TIP_LINES.length)], wall: wallT};
  }
  if(!sim.fallen && show.tip) show.tip = null;          // a restart cleared it
  const sync = trackSync(sim, P, hist, wallT, o);
  const geo = drawScene(ctx, W, sceneH, sim, P, flashes, wallT, o);
  drawStory(ctx, W, sceneH, sim, P, hist, sync, wallT, geo, o);
  drawInspect(ctx, W, sceneH, sim, P, o, geo);
  // the broken-off piece in your hand, on top of everything
  if(show.held){
    const h = show.held, k = geo.k, ux = -Math.sin(h.ang), uy = -Math.cos(h.ang);   // screen: up the rod
    drawPiece(ctx, h.hold.x - ux*h.wOff*k, h.hold.y - uy*h.wOff*k, h.ang, k, h.len, h.wOff, k >= 6);
  }
  drawStrip(ctx, 0, sceneH, W, stripH, sim, P, hist, o, sync);
  geo.info = info;
  return geo;
}

// ------------------------------------------------------------------ sync moment
// "In sync" = agreement averaged over the last 3 s above 0.95 (with at least
// two metronomes ticking). Lost again below 0.8. Purely a reading of the
// sim's own order parameter; nothing here feeds back.
function recentR(hist, secs){
  if(!hist.length) return 0;
  const t1 = hist[hist.length-1].t; let s = 0, n = 0;
  for(let i = hist.length-1; i >= 0 && hist[i].t > t1 - secs; i--){ s += hist[i].r; n++; }
  return n ? s/n : 0;
}
function trackSync(sim, P, hist, wallT, o){
  const st = sim._sync || (sim._sync = {at:null, wall:0});
  // paused: history isn't moving, so judge the pose as it stands (a dragged
  // pendulum can break the sync while time is stopped)
  if(show.paused){ if(st.at !== null && (o.r < 0.8 || !sim.mets.every(m => m.ticking))) st.at = null; return st; }
  // in sync = everyone ticking AND in step. Lost if agreement drops, or if
  // someone stops ticking for more than 1.5 s (so one stumble of half a swing
  // doesn't make the banner flicker)
  const all = sim.mets.every(m => m.ticking);
  if(!all) st.notAllSince = st.notAllSince ?? sim.t; else st.notAllSince = null;
  const r3 = recentR(hist, 3);
  if(st.at === null && all && sim.n >= 2 && sim.t > 3 && r3 > 0.95){ st.at = sim.t; st.wall = wallT; }
  else if(st.at !== null && (r3 < 0.8 || (st.notAllSince != null && sim.t - st.notAllSince > 1.5))){ st.at = null; }
  return st;
}

// ------------------------------------------------------------------ scene

// how big the scene is in cm: its height (to the labels) and its width (the
// board plus the pendulums' reach and the props' depth)
function sceneSpan(sim, P){
  const K = sim.consts, labels = sim.n <= 24;
  const topY = sim.boardY + (sim.rows-1)*sim.shelfGap + K.BOARD_T/2 + K.PIVOT_H + P.rodTop + (labels ? 4.5 : 2);
  const swing = P.rodTop*Math.sin(55*DEG);
  return {topY, swing, labels, spanX: sim.boardLen + 2*swing + 4 + DEPTH.x*BOARD_DEPTH};
}

function drawScene(ctx, W, H, sim, P, flashes, wallT, o){
  const {consts:K, R} = sim;
  const {topY, swing, labels, spanX} = sceneSpan(sim, P);
  // a tall rack sits between the story (left) and the magnifier (right);
  // a single board is short enough to sit below them, using the full width
  const side = sim.rows > 1 && !tallLayout ? Math.min(W*0.26, 450) : 0;
  const k = Math.min((W - 2*side)/spanX, H/(topY + 4));    // px per cm
  const fine = k >= 6;                                     // full detail?
  const bt = sim.board.translation();
  const bx = sim.boardX();
  // the camera follows the system's centre of mass, which only moves when
  // momentum changes (friction, a hand), never with the swing's recoil; a
  // touch of easing smooths the small jumps an edit can cause
  const cm = sim.cmX();
  sim.camX = sim.camX == null ? cm : sim.camX + (cm - sim.camX)*0.15;
  const ox = W/2 - sim.camX*k, oy = H - 3.2*k;             // world (0,0) = tabletop under the board's start
  const X = x => ox + x*k, Y = y => oy - y*k;

  // backdrop: background + stage spotlight behind the rack. Painting a
  // full-screen gradient every frame is expensive without a GPU, so it's
  // rendered once into an offscreen canvas (again on resize / theme change)
  // and copied in with one drawImage.
  const cyRack = Y((sim.boardY + topY)/2);
  const dpr = ctx.getTransform().a;
  const key = `${W}|${H}|${cyRack|0}|${dpr}|${C.bg}`;
  if(!spotCache || spotCache.key !== key){
    const cv = document.createElement('canvas');
    cv.width = Math.ceil(W*dpr); cv.height = Math.ceil((H + STRIP_H)*dpr);
    const c2 = cv.getContext('2d'); c2.scale(dpr, dpr);
    c2.fillStyle = C.bg; c2.fillRect(0, 0, W, H + STRIP_H);
    const g = c2.createRadialGradient(W/2, cyRack, 0, W/2, cyRack, Math.max(W, H)*0.62);
    g.addColorStop(0, C.spot); g.addColorStop(1, 'rgba(0,0,0,0)');
    c2.fillStyle = g; c2.fillRect(0, 0, W, oy);
    spotCache = {key, cv};
  }
  ctx.drawImage(spotCache.cv, 0, 0, W, H + STRIP_H);

  drawTable(ctx, W, H, k, X, oy, sim, fine);

  // cans: centre moves at half the board's displacement, spin = −Δx / 2R.
  // Drawn before the board: they lie under it, their far ends behind it.
  if(sim.fallen) sim.canBodies.forEach((cb, j) => { const t = cb.translation(); drawCan3D(ctx, X(t.x), Y(t.y), R*k, k, cb.rotation(), C, j, fine); });
  else sim.cans.forEach((cx0, j) => drawCan3D(ctx, X(cx0 + bx/2), Y(R), R*k, k, -bx/(2*R), C, j, fine));

  // board, rack, then each metronome
  const bxp = X(bt.x), byp = Y(bt.y);
  // everything fixed to the board is drawn in the board's own frame: on the
  // rail it's level (this is the identity), after a fall it tilts and drops
  const br = sim.board.rotation(), cb = Math.cos(br), sb = Math.sin(br);
  const inBoard = fn => { ctx.save(); ctx.translate(bxp, byp); ctx.rotate(-br); fn(); ctx.restore(); };
  const toScr = (lx, ly) => [bxp + lx*cb + ly*sb, byp - lx*sb + ly*cb];
  // static props come from cached sprites (rebuilt only when the scale,
  // the theme, the layout or the calibrated tempo scale changes)
  const scaleYs = SCALE_TEMPOS.map(t => [t, heightAt(P, t)]).filter(([,y]) => y != null && y < P.rodTop - 0.6);
  const spr = sprites(sim, K, P, k, dpr, scaleYs);
  inBoard(() => stamp(ctx, spr.rack, 0, 0));
  const hits = [];                                         // weight positions, for drag-to-pose
  if(!fine){
    drawRackBatched(ctx, sim, P, K, k, inBoard, X, Y, o, flashes, wallT, hits, spr);
  } else for(const m of sim.mets){
    const tick = ticking(m), swing = swinging(m), counted = m.counted;
    const delta = o.k ? wrap(phaseOf(m) - o.psi) : 0;
    const col = counted ? phaseColor(delta) : C.wood;                         // brown = not ticking (stopped included)
    const caseLX = m.x*k, caseLY = -(m.r*sim.shelfGap + K.BOARD_T/2)*k;   // case base, board frame px
    const t = m.body.translation(), a = m.body.rotation();
    const px = X(t.x), py = Y(t.y);

    inBoard(() => { stamp(ctx, spr.back, caseLX, caseLY); drawEscapeWheel(ctx, caseLX, caseLY, k, K, P, C, m.ticks); });

    if(counted) drawSweep(ctx, px, py, a, m.w, P, k, delta, 8, 0.11, m.broken ?? P.rodTop);

    const since0 = flashes[m.i] ? wallT - flashes[m.i] : -1;
    const pulse = since0 >= 0 && since0 < 260 ? 1 - since0/260 : 0;
    drawPendulum(ctx, px, py, a, k, P, m.s, col, counted && m.broken == null ? phaseColor(delta, 0.22 + 0.18*pulse) : null, fine, pulse, pendOpts(m, P));
    if(m.broken == null) hits.push(weightHit(m, px, py, a, k));
    inBoard(() => stamp(ctx, spr.front, caseLX, caseLY));

    // tick ripple: two little arcs off the top of the case
    const since = flashes[m.i] ? wallT - flashes[m.i] : -1;
    if(since >= 0 && since < 420){
      const f = since/420, rr = (0.6 + 2.2*f)*k, top = caseLY - K.CASE_H*k;
      inBoard(() => {
        ctx.strokeStyle = tick ? phaseColor(delta, 0.55*(1 - f)) : C['text-3'];
        ctx.lineWidth = Math.max(1, 0.12*k);
        ctx.beginPath(); ctx.arc(caseLX, top, rr, -Math.PI*0.95, -Math.PI*0.6); ctx.stroke();
        ctx.beginPath(); ctx.arc(caseLX, top, rr, -Math.PI*0.4, -Math.PI*0.05); ctx.stroke();
      });
    }

    if(!labels) continue;
    const tpm = measuredTpm(m);
    ctx.fillStyle = col;
    ctx.font = `500 ${Math.round(Math.max(11, Math.min(13, k*0.7)))}px ${C.mono}`;
    ctx.textAlign = 'center';
    const lbl = P.escOn !== 'on' ? (swing ? 'swinging' : 'stopped')        // no escapement, no ticks
              : tick ? (tpm ? `${tpm.toFixed(1)}/min` : '\u2026')
              : sim.t < 3 ? '\u2026' : swing ? 'not ticking' : 'stopped';
    ctx.fillText(lbl, ...toScr(caseLX, caseLY - (K.PIVOT_H + P.rodTop + 3)*k));
  }
  ctx.textAlign = 'left';
  // geometry the story layer needs
  // broken-off pieces in the physics world, and the one still in your hand
  for(const pc of sim.pieces){
    const t = pc.body.translation();
    drawPiece(ctx, X(t.x), Y(t.y), pc.body.rotation(), k, pc.len, pc.wOff, fine);
  }
  if(show.hover != null && hits.find(h => h.i === show.hover)){
    const h = hits.find(h => h.i === show.hover);
    ctx.strokeStyle = C.text; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.arc(h.x, h.y, h.r, 0, Math.PI*2); ctx.stroke();
  }
  // the board's rest position (its centre of mass, which the camera holds
  // still): the magnifier's leader line points here, not at the jiggle
  const restX = X(bt.x - sim.recoil());
  // the space the rack occupies on screen (with the pendulums' reach and the
  // labels), so text can keep out of it
  const reach = P.rodTop*Math.sin(55*DEG)*k;
  // (from the board's REST position: the wiggle mustn't make text layout flicker)
  const restP = X(bt.x - sim.recoil());
  const rackBox = {x: restP - sim.boardLen*k/2 - reach, y: Y(topY) - 4, w: sim.boardLen*k + 2*reach, h: oy - Y(topY) + 4};
  // click targets: each metronome (case + rod's reach) and each can
  const metBoxes = sim.mets.map(m => {
    const t = m.body.translation(), px = X(t.x), py = Y(t.y), hw = P.spacing*0.42*k;
    return {i:m.i, px, py, x: px - hw, y: py - (P.rodTop + 1)*k, w: 2*hw, h: (P.rodTop + 1 + K.PIVOT_H)*k};
  });
  const canHits = sim.fallen ? sim.canBodies.map((cb, j) => { const t = cb.translation(); return {j, x:X(t.x), y:Y(t.y), r:R*k}; })
                             : sim.cans.map((cx0, j) => ({j, x:X(cx0 + bx/2), y:Y(R), r:R*k}));
  return {k, ox, oy, hits, metBoxes, canHits, rackBox, boardRight:[restX + sim.boardLen*k/2, byp], rackTop:Y(topY), rackMid:[W/2, (Y(topY) + oy)/2],
          rackR:Math.hypot(sim.boardLen*k/2, (oy - Y(topY))/2)};
}

// where a metronome's sliding weight is on screen (drag target)
function weightHit(m, px, py, a, k){
  return {i:m.i, px, py, x: px - Math.sin(a)*m.s*k, y: py - Math.cos(a)*m.s*k, r: Math.max(10, 1.3*k)};
}

// Motion blur: the band the top of the rod sweeps through over the last
// ~45 ms of real time, reconstructed from its current angle and angular
// speed (angle(t − s) ≈ a − ω·s), so it's smooth and doesn't depend on the
// frame rate. Fades from `alpha` at the rod to nothing at the far edge.
const BLUR_S = 0.045;
function drawSweep(ctx, px, py, a, w, P, k, delta, slices, alpha, top){
  let span = w*BLUR_S*Math.min(P.speed, 3);
  span = Math.max(-0.5, Math.min(0.5, span));
  if(Math.abs(span) < 0.01) return;
  const r1 = 0.5*top*k, r2 = top*k;
  const pt = (ang, r) => [px - Math.sin(ang)*r, py - Math.cos(ang)*r];
  for(let j = 0; j < slices; j++){
    const a0 = a - span*j/slices, a1 = a - span*(j + 1)/slices;
    ctx.fillStyle = phaseColor(delta, alpha*Math.pow(1 - j/slices, 1.6));
    ctx.beginPath();
    ctx.moveTo(...pt(a0, r1)); ctx.lineTo(...pt(a0, r2)); ctx.lineTo(...pt(a1, r2)); ctx.lineTo(...pt(a1, r1));
    ctx.closePath(); ctx.fill();
  }
}

// ------------------------------------------------------------------ story layer

// how many are actually ticking / still swinging, for honest wording
function counts(sim){
  let tick = 0, swing = 0;
  for(const m of sim.mets){ if(m.ticking) tick++; if(m.swinging) swing++; }
  return {tick, swing, n:sim.n, quiet:sim.n - tick};
}

function caption(sim, P, sync, r){
  if(show.strain) return 'Careful, you will break it!';
  if(sim.fallen) return `${show.tip ? show.tip.text + ' ' : ''}The board rolled off a can and crashed onto the table. Restart (R) to set it back up.`;
  if(show.hint && performance.now() - show.hint.wall < 16000) return show.hint.text;
  if(sim.t - sim.lastStopHit < 6){
    const kick = P.escapement === 'energy' ? 'Kick energy' : 'Kick strength';
    return `Some pendulums are hitting their end stops (70\u00b0): the swing is too big. Raise Pivot damping, or lower ${kick} (Escapement).`;
  }
  if(show.snap && performance.now() - show.snap.wall < 12000)
    return `${show.snap.text} Its stub ticks on, faster now. Restart (R) to glue it back together.`;
  const live = counts(sim).tick, quiet = sim.n - live;
  const allOff = P.escOn === 'off' && P.pivotFricOn === 'off' && P.rollFricOn === 'off';
  if(allOff) return 'No kicks, no friction: pure pendulums. They trade energy back and forth, but never settle.';
  if(P.escOn === 'off') return live ? 'Escapement off: nothing replaces the energy friction takes, so they\u2019re running down.'
                                    : 'Escapement off: with nothing to keep them going, they\u2019ve run down.';
  if(sim.t > 4 && live === 0) return 'They\u2019ve run down: the swing no longer reaches the kick angle.';
  if(sim.n === 1) return 'One metronome on its own. Add more to watch them talk.';
  if(P.platform === 'fixed') return 'The board is fixed to the table: no wiggle, so no way to talk. They stay strangers.';
  if(sync.at !== null && quiet > 0 && sim.t > 4)
    return `In step, except ${quiet} that ${quiet === 1 ? 'has' : 'have'} stopped ticking: the shared wiggle can hold some below the kick angle.`;
  if(sync.at !== null) return 'In step. Nobody was in charge: the wiggling board did it.';
  if(quiet > 0 && sim.t > 4 && r > 0.6)
    return `${live} ticking, ${quiet} stopped (${quiet === 1 ? 'it' : 'they'} may start again if the board nudges ${quiet === 1 ? 'it' : 'them'} past the kick angle).`;
  if(sim.t < 4) return `${sim.n} metronomes, ${P.startMode === 'random' ? 'started at random' : P.startMode === 'alternating' ? 'started on opposite sides' : 'started nearly together'}. Each ticks its own way.`;
  if(r > 0.6) return 'Each swing nudges the board, and the board nudges everyone. They\u2019re falling into step\u2026';
  return 'Every swing shoves the board a tiny bit. Watch the magnifier: that wiggle is how they hear each other.';
}

// ---- text layout: every message goes in clear space if there is any
// (away from the story block, the magnifier and the rack), and gets a
// slightly see-through backing when there isn't
const overlaps = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
function backdrop(ctx, box){
  ctx.save(); ctx.globalAlpha *= 0.84; ctx.fillStyle = C.bg;
  roundRect(ctx, box.x, box.y, box.w, box.h, 12); ctx.fill(); ctx.restore();
}
// the clear spot nearest preferY (top edge), trying the screen centre and
// then the gap between the story and the magnifier; null if there's none
function findSpace(w, h, preferY, obstacles, W, H, pad, xs){
  const ys = [];
  for(let y = pad; y + h <= H - pad; y += 8) ys.push(y);
  ys.sort((a, b) => Math.abs(a - preferY) - Math.abs(b - preferY));
  for(const y of ys) for(const cx of xs){
    const box = {x: Math.min(W - pad - w, Math.max(pad, cx - w/2)), y, w, h};
    if(!obstacles.some(o => overlaps(box, o))) return box;
  }
  return null;
}
function lines(ctx, text, maxW){
  const out = []; let line = '';
  for(const w of text.split(' ')){
    const t = line ? line + ' ' + w : w;
    if(ctx.measureText(t).width > maxW && line){ out.push(line); line = w; } else line = t;
  }
  if(line) out.push(line);
  return out;
}

function drawStory(ctx, W, H, sim, P, hist, sync, wallT, geo, o){
  const pad = Math.max(16, W*0.018);
  const r = show.paused ? o.r : recentR(hist, 1);     // paused: the pose as it stands
  const big = Math.round(Math.min(46, Math.max(26, W*0.03)));
  ctx.textBaseline = 'alphabetic';

  // the magnifier's footprint (drawn further down), for the layout
  const lensOn = sim.rolling && !sim.fallen;
  const LR = Math.round(Math.min(96, H*0.17, W*0.08));
  const lensBox = lensOn ? {x: W - pad - 2*LR - 10, y: pad - 4, w: 2*LR + 20, h: 2*LR + 58} : null;

  // ---- top-left story block: measure it first, so it can be backed if it collides
  const pct = `${Math.round(r*100)}%`, cn = counts(sim);
  const label = P.escOn !== 'on' ? (cn.swing < cn.n ? `in step · of the ${cn.swing} swinging` : 'in step')
              : cn.tick < cn.n ? `in step · of the ${cn.tick} ticking` : 'in step';
  ctx.font = `600 ${big}px ${C.font}`; const pw = ctx.measureText(pct).width;
  const lblSize = Math.max(12, Math.round(big*0.36));
  ctx.font = `500 ${lblSize}px ${C.font}`; const lw = ctx.measureText(label).width;
  const bw = Math.min(320, W*0.26), by = pad + big + 12;
  const capSize = Math.round(Math.min(17, Math.max(13, W*0.0115))), capLH = Math.round(capSize*1.45);
  ctx.font = `400 ${capSize}px ${C.font}`;
  const capW = Math.min(430, W*0.34), capLines = lines(ctx, caption(sim, P, sync, r), capW);
  const settledPill = sync.at !== null && (wallT - sync.wall)/1000 >= 4.8;
  const storyBox = {x: pad - 12, y: pad - 10,
    w: Math.max(pw + 10 + lw, bw + (settledPill ? 130 : 0), ...capLines.map(l => ctx.measureText(l).width)) + 24,
    h: (by + 32 + (capLines.length - 1)*capLH + 10) - (pad - 10)};
  // backing behind the story when it runs into the rack or the lens: on as
  // soon as they touch, off only once there's 16 px of clear space, and faded
  // either way (so nothing on the boundary can make it flicker)
  const grow = (b, m) => ({x: b.x - m, y: b.y - m, w: b.w + 2*m, h: b.h + 2*m});
  const hitNow = b => overlaps(storyBox, b) , clearOf = b => !overlaps(grow(storyBox, 16), b);
  const others = [geo.rackBox, ...(lensBox ? [lensBox] : [])];
  avoid = [storyBox, ...(lensBox ? [lensBox] : [])];
  sim._storyBg = sim._storyBg ?? 0;
  const want = others.some(hitNow) ? 1 : others.every(clearOf) ? 0 : (sim._storyBg > 0.5 ? 1 : 0);
  sim._storyBg += (want - sim._storyBg)*0.12;
  if(sim._storyBg > 0.01){ ctx.save(); ctx.globalAlpha = sim._storyBg; backdrop(ctx, storyBox); ctx.restore(); }

  ctx.font = `600 ${big}px ${C.font}`;
  ctx.fillStyle = sync.at !== null ? C.accent : C.text;
  ctx.fillText(pct, pad, pad + big);
  ctx.font = `500 ${lblSize}px ${C.font}`; ctx.fillStyle = C['text-2'];
  ctx.fillText(label, pad + pw + 10, pad + big);
  infoSpot(ctx, 'pct', {x: pad - 8, y: pad - 4, w: pw + 10 + lw + 30, h: big + 12},
           pad + pw + 10 + lw + 12, pad + big - lblSize*0.36);
  ctx.fillStyle = C['surface-3']; roundRect(ctx, pad, by, bw, 6, 3); ctx.fill();
  ctx.fillStyle = C.accent; roundRect(ctx, pad, by, Math.max(6, bw*r), 6, 3); ctx.fill();
  ctx.font = `400 ${capSize}px ${C.font}`; ctx.fillStyle = C['text-2'];
  capLines.forEach((l, j) => ctx.fillText(l, pad, by + 32 + j*capLH));

  const obstacles = [storyBox, geo.rackBox, ...(lensBox ? [lensBox] : [])];
  const xs = [W/2, (storyBox.x + storyBox.w + (lensBox ? lensBox.x : W))/2];
  // a centred title + subtitle, placed in clear space (or backed if there's none)
  const titleBlock = (title, titleSize, titleColor, sub, subSize, alpha) => {
    ctx.font = `700 ${titleSize}px ${C.font}`; const tw = ctx.measureText(title).width;
    ctx.font = `600 ${subSize}px ${C.font}`; const sw = ctx.measureText(sub).width;
    const w = Math.max(tw, sw) + 40, h = titleSize + subSize + 30;
    let box = findSpace(w, h, geo.rackTop - h - 12, obstacles, W, H, pad, xs), backed = false;
    if(!box){ box = {x: W/2 - w/2, y: Math.max(pad, geo.rackTop - h - 12), w, h}; backed = true; }
    obstacles.push(box);                             // a later title stacks clear of this one
    ctx.globalAlpha = alpha;
    if(backed) backdrop(ctx, box);
    ctx.textAlign = 'center';
    ctx.font = `700 ${titleSize}px ${C.font}`; ctx.fillStyle = titleColor;
    ctx.fillText(title, box.x + w/2, box.y + 12 + titleSize*0.9);
    ctx.font = `600 ${subSize}px ${C.font}`; ctx.fillStyle = C.text;
    ctx.fillText(sub, box.x + w/2, box.y + 12 + titleSize + 8 + subSize*0.85);
    ctx.textAlign = 'left'; ctx.globalAlpha = 1;
  };

  // ---- the sync moment: title, then a badge; plus one ring of light
  if(sync.at !== null){
    const age = (wallT - sync.wall)/1000;
    if(age < 1.4){
      const f = age/1.4;
      ctx.strokeStyle = C.accent; ctx.globalAlpha = 0.5*(1 - f); ctx.lineWidth = 3;
      ctx.beginPath(); ctx.arc(geo.rackMid[0], geo.rackMid[1], geo.rackR*(0.2 + 1.1*f), 0, Math.PI*2); ctx.stroke();
      ctx.globalAlpha = 1;
    }
    const titleA = age < 0.5 ? age/0.5 : age < 4 ? 1 : Math.max(0, 1 - (age - 4)/0.8);
    const q = counts(sim).quiet;
    if(titleA > 0) titleBlock('In sync', Math.round(big*1.25), C.accent,
      `in step after ${sync.at.toFixed(0)} s${q ? ` · ${q} not ticking` : ''}`, Math.round(big*0.4), titleA);
    else {
      // settled: a small pill beside the agreement bar
      const txt = `in sync · ${sync.at.toFixed(0)} s`;
      ctx.font = `600 12px ${C.font}`;
      const tw = ctx.measureText(txt).width + 18;
      ctx.fillStyle = C['accent-dim']; roundRect(ctx, pad + bw + 12, by - 7, tw, 20, 10); ctx.fill();
      ctx.fillStyle = C.accent; ctx.fillText(txt, pad + bw + 21, by + 7);
    }
  }

  // ---- top-right: the magnifier on the board's wiggle
  if(lensOn) drawLens(ctx, W, H, sim, geo, pad, hist);

  // ---- the board fell off its cans
  if(sim.fallen && show.tip){
    const age = (wallT - show.tip.wall)/1000;
    const a = age < 0.25 ? age/0.25 : age < 3.6 ? 1 : Math.max(0, 1 - (age - 3.6)/0.8);
    if(a > 0) titleBlock('Timber!', Math.round(big*1.1), C.yellow || C.red, show.tip.text, Math.round(big*0.5), a);
  }

  // ---- the easter egg's punchline
  if(show.snap){
    const age = (wallT - show.snap.wall)/1000;
    const a = age < 0.25 ? age/0.25 : age < 3.2 ? 1 : Math.max(0, 1 - (age - 3.2)/0.8);
    if(a > 0) titleBlock('Snap!', Math.round(big*0.95), C.red, show.snap.text, Math.round(big*0.5), a);
  }

  // ---- the warning, by your hand: above it if that's clear, else below or
  // beside; always on a solid backing (it lives over the busy rack)
  if(show.strain){
    const h = geo.hits.find(h => h.i === show.strain.i);
    if(h){
      const txt = 'Careful, you will break it!';
      ctx.font = `700 14px ${C.font}`;
      const tw = ctx.measureText(txt).width + 24, th = 26;
      const spots = [[h.x - tw/2, h.y - h.r - th - 14], [h.x - tw/2, h.y + h.r + 14],
                     [h.x - h.r - tw - 14, h.y - th/2], [h.x + h.r + 14, h.y - th/2]]
        .map(([x, y]) => ({x: Math.min(W - tw - 8, Math.max(8, x)), y: Math.min(H - th - 8, Math.max(8, y)), w: tw, h: th}));
      const box = spots.find(b => !overlaps(b, storyBox) && !(lensBox && overlaps(b, lensBox))) || spots[0];
      ctx.fillStyle = C.surface; ctx.globalAlpha = 0.92; roundRect(ctx, box.x, box.y, tw, th, 13); ctx.fill();
      ctx.globalAlpha = 1; ctx.strokeStyle = C.red; ctx.lineWidth = 1.5 + 1.5*show.strain.v;
      roundRect(ctx, box.x, box.y, tw, th, 13); ctx.stroke();
      ctx.fillStyle = C.red; ctx.fillText(txt, box.x + 12, box.y + 18);
    }
  }

  // ---- paused: say what you can do
  if(show.paused && !show.held && !show.strain){
    const txt = 'Paused \u00b7 drag a sliding weight to move its pendulum, then press Play (Space)';
    ctx.font = `500 13px ${C.font}`;
    const tw = ctx.measureText(txt).width + 28;
    ctx.fillStyle = C['surface-3']; roundRect(ctx, (W - tw)/2, H - 40, tw, 28, 14); ctx.fill();
    ctx.fillStyle = C.text; ctx.textAlign = 'center'; ctx.fillText(txt, W/2, H - 21); ctx.textAlign = 'left';
  }

  // ---- presentation: a title card over the first seconds of each run
  if(show.on){
    if(sim._title == null) sim._title = wallT;
    const age = (wallT - sim._title)/1000;
    const a = age < 3.2 ? 1 : Math.max(0, 1 - (age - 3.2)/1.2);
    if(a > 0) drawTitle(ctx, W, H, sim, P, a);
  }
}

function drawTitle(ctx, W, H, sim, P, a){
  ctx.globalAlpha = 0.86*a; ctx.fillStyle = C.bg; ctx.fillRect(0, 0, W, H); ctx.globalAlpha = a;
  const big = Math.round(Math.min(64, W*0.045));
  ctx.textAlign = 'center';
  ctx.font = `700 ${big}px ${C.font}`; ctx.fillStyle = C.text;
  const n = sim.n, what = n === 1 ? 'One metronome.' : `${n} metronomes.`;
  ctx.fillText(what, W/2, H*0.40);
  ctx.fillStyle = C.accent;
  ctx.fillText(P.platform === 'fixed' ? 'A board bolted down.' : 'One wobbly board.', W/2, H*0.40 + big*1.15);
  ctx.font = `500 ${Math.round(big*0.5)}px ${C.font}`; ctx.fillStyle = C['text-2'];
  ctx.fillText(n === 1 ? 'Watch it keep time.' : 'Can they agree on a beat?', W/2, H*0.40 + big*2.2);
  ctx.font = `400 ${Math.round(big*0.27)}px ${C.font}`; ctx.fillStyle = C['text-3'];
  ctx.fillText('Real physics, simulated live: rigid pendulums on a board that can roll. Nothing else connects them.', W/2, H*0.40 + big*3.1);
  ctx.textAlign = 'left'; ctx.globalAlpha = 1;
}

function drawLens(ctx, W, H, sim, geo, pad, hist){
  const R = Math.round(Math.min(96, H*0.17, W*0.08));
  const cx = W - pad - R, cy = pad + R + 18;
  // A fixed scale, from the physics: the recoil can never exceed what it is
  // with every pendulum at the extreme of its swing at once,
  //   Σ mᵢ·dᵢ·sin(65°) / M_total
  // (65°: strongly coupled racks swing wider than a lone metronome's ~45°)
  // so the lens is sized to that (rounded up to a half millimetre) and stays
  // put; it only changes if you change the masses. (It used to re-fit to the
  // recent wiggle, and the changing scale read as the lens sliding.)
  let md = 0, M = sim.board.mass();
  for(const m of sim.mets){ md += m.props.m*Math.max(0, m.props.d); M += m.props.m; }
  const range = Math.max(0.5, Math.ceil(md*Math.sin(65*DEG)/M*10*1.08*2)/2);   // mm either side
  const pxPerMm = R/range;
  const mag = pxPerMm/(geo.k/10);                     // vs the scene's own scale
  const wig = sim.recoil()*10;                        // mm: the board's recoil from the swing (exact)

  // leader line from the lens to the board's right end
  const [ex, ey] = geo.boardRight;
  ctx.strokeStyle = C['border-hover']; ctx.lineWidth = 1; ctx.setLineDash([3, 4]);
  ctx.beginPath(); ctx.moveTo(cx - R*0.6, cy + R*0.8); ctx.lineTo(ex, ey); ctx.stroke(); ctx.setLineDash([]);
  ctx.strokeStyle = C['text-3'];
  ctx.beginPath(); ctx.arc(ex, ey, 6, 0, Math.PI*2); ctx.stroke();

  ctx.save();
  ctx.beginPath(); ctx.arc(cx, cy, R, 0, Math.PI*2); ctx.clip();
  ctx.fillStyle = C['surface-2']; ctx.fillRect(cx - R, cy - R, 2*R, 2*R);
  // the table's millimetre scale (fixed)
  const sy = cy + R*0.18;
  ctx.fillStyle = C['table']; ctx.fillRect(cx - R, sy, 2*R, R);
  ctx.fillStyle = C['text-3'];
  ctx.font = `10px ${C.mono}`; ctx.textAlign = 'center';
  const step = range > 4 ? 0.5 : range > 1.5 ? 0.25 : 0.1;
  for(let mm = -Math.floor(range); mm <= range + 1e-9; mm += step){
    const x = cx + mm*pxPerMm, major = Math.abs(mm - Math.round(mm)) < 1e-9;
    ctx.fillRect(Math.round(x), sy, 1, major ? 14 : 6);
    // number every mm, or every 2 mm when the lens is small and the numbers would crowd
    const every = range > 5 || (R < 80 && range > 2.5) ? 2 : 1;
    if(major && Math.round(mm) % every === 0) ctx.fillText(String(Math.round(mm)), x, sy + 26);
  }
  ctx.fillText('mm', cx, sy + 40);
  // the board's end, magnified, sliding over it
  const edge = cx + wig*pxPerMm;
  ctx.fillStyle = C.wood; ctx.fillRect(cx - R*2, sy - R*0.42, edge - (cx - R*2), R*0.36);
  ctx.fillStyle = C['wood-edge']; ctx.fillRect(edge - 3, sy - R*0.42, 3, R*0.36);
  ctx.fillStyle = C.accent;
  ctx.beginPath(); ctx.moveTo(edge, sy - 1); ctx.lineTo(edge - 5, sy - 9); ctx.lineTo(edge + 5, sy - 9); ctx.closePath(); ctx.fill();
  ctx.restore();
  // rim + labels
  ctx.strokeStyle = C['brass']; ctx.lineWidth = 3;
  ctx.beginPath(); ctx.arc(cx, cy, R, 0, Math.PI*2); ctx.stroke();
  ctx.textAlign = 'center'; ctx.fillStyle = C['text-2'];
  ctx.font = `600 12px ${C.font}`;
  const lt = `board wiggle  ×${Math.round(mag)}`, ltw = ctx.measureText(lt).width;
  ctx.fillText(lt, Math.min(cx, W - 6 - ltw/2), cy - R - 8);               // kept on screen
  ctx.font = `500 12px ${C.mono}`; ctx.fillStyle = C.text;
  ctx.fillText(`${wig >= 0 ? '+' : '\u2212'}${Math.abs(wig).toFixed(2)} mm`, cx, cy + R + 18);
  ctx.textAlign = 'left';
}

function wrapText(ctx, text, x, y, maxW, lh){
  const words = text.split(' '); let line = '';
  for(const w of words){
    const t = line ? line + ' ' + w : w;
    if(ctx.measureText(t).width > maxW && line){ ctx.fillText(line, x, y); y += lh; line = w; }
    else line = t;
  }
  if(line) ctx.fillText(line, x, y);
}

// Big racks: the same scene, drawn in a few batched paths (one fill for all
// case bodies, one for all slots, ...) instead of hundreds of small ones.
// Big racks: the same props, stamped from the cached sprites; pendulums drawn
// in between (behind the case fronts, in front of the backs).
function drawRackBatched(ctx, sim, P, K, k, inBoard, X, Y, o, flashes, wallT, hits, spr){
  const base = m => [m.x*k, -(m.r*sim.shelfGap + K.BOARD_T/2)*k];     // board frame
  inBoard(() => { for(const m of sim.mets){ const [cx, cy] = base(m); stamp(ctx, spr.back, cx, cy); } });
  for(const m of sim.mets){
    const counted = m.counted;
    const delta = o.k ? wrap(phaseOf(m) - o.psi) : 0;
    const col = counted ? phaseColor(delta) : C.wood;                         // brown = not ticking (stopped included)
    const t = m.body.translation(), a = m.body.rotation();
    const px = X(t.x), py = Y(t.y);
    if(counted) drawSweep(ctx, px, py, a, m.w, P, k, delta, 3, 0.09, m.broken ?? P.rodTop);
    const since = flashes[m.i] ? wallT - flashes[m.i] : -1;
    drawPendulum(ctx, px, py, a, k, P, m.s, col, null, false, since >= 0 && since < 260 ? 1 - since/260 : 0, pendOpts(m, P));
    if(m.broken == null) hits.push(weightHit(m, px, py, a, k));
  }
  inBoard(() => { for(const m of sim.mets){ const [cx, cy] = base(m); stamp(ctx, spr.front, cx, cy); } });
}

// cached prop sprites, keyed on everything that changes how they look
let sprCache = null;
function sprites(sim, K, P, k, dpr, scaleYs){
  const kk = Math.round(k*100)/100;
  const key = [kk, dpr, C.case, C.wood, C.light, P.bobDist, scaleYs.map(s => s[1].toFixed(2)).join(','),
               sim.boardLen, sim.rows, sim.shelfGap].join('|');
  if(!sprCache || sprCache.key !== key){
    sprCache = {key,
      back: caseBackSprite(K, P, C, kk, dpr, scaleYs),
      front: caseFrontSprite(K, P, C, kk, dpr),
      rack: rackSprite(sim, K, C, kk, dpr)};
  }
  return sprCache;
}

function drawTable(ctx, W, H, k, X, oy, sim, fine){
  // the tabletop: a surface receding from the front edge (drawn with the
  // props' depth, so the cans and board sit ON something), lighter far away
  const depth = DEPTH.y*36*k;
  const tg = ctx.createLinearGradient(0, oy - depth, 0, oy);
  tg.addColorStop(0, C.bg); tg.addColorStop(0.35, C.table); tg.addColorStop(1, C.table);
  ctx.fillStyle = tg; ctx.fillRect(0, oy - depth, W, depth);
  // front edge: a lit lip, then the edge face (a real thickness: below it is
  // just the room, which matters when the scene is lifted on a tall screen)
  const edgeB = Math.min(H, oy + 3.2*k);
  ctx.fillStyle = C.table; ctx.fillRect(0, oy, W, edgeB - oy);
  ctx.fillStyle = C['border-hover']; ctx.fillRect(0, oy, W, Math.max(1, 0.12*k));
  ctx.fillStyle = C['table-edge']; ctx.fillRect(0, oy + 1.1*k, W, edgeB - oy - 1.1*k);
  // measuring tape along the front edge: a mark per cm, numbers every 10
  const tapeY = oy + 1.1*k, tapeH = Math.min(1.4*k, H - tapeY - 2);
  ctx.fillStyle = C.tape; ctx.globalAlpha = C.light ? 0.25 : 0.18;
  ctx.fillRect(0, tapeY, W, tapeH); ctx.globalAlpha = 1;
  ctx.fillStyle = C['text-3'];
  const x0 = Math.floor((sim.camX - W/2/k)/1);
  for(let x = x0; X(x) < W; x += 1){
    const major = x % 10 === 0, mid = x % 5 === 0;
    if(!fine && !mid) continue;
    ctx.fillRect(Math.round(X(x)), tapeY, 1, (major ? 0.7 : mid ? 0.45 : 0.25)*tapeH);
    if(major && fine){
      ctx.font = `${Math.round(Math.min(11, 0.55*k))}px ${C.mono}`;
      ctx.fillText(String(x), X(x) + 3, tapeY + tapeH*0.85);
    }
  }
}

// per-pendulum drawing options: a snapped stub, or a rod being bent past its stop
function pendOpts(m, P){
  return {top: m.broken ?? P.rodTop, broken: m.broken != null,
          bend: show.strain && show.strain.i === m.i ? show.strain.v*show.strain.dir : 0};
}

function drawPendulum(ctx, px, py, a, k, P, s, col, halo, fine, pulse = 0, opt = {}){
  const top = opt.top ?? P.rodTop, bend = opt.bend || 0;
  ctx.save(); ctx.translate(px, py); ctx.rotate(-a);
  // steel rod (from the bob up to the tip); on a big rack, where the weights
  // are only a few pixels, the rod itself carries the phase colour
  const rw = Math.max(1.4, 0.17*k);
  // a rod bent past its stop bows away from the pull (cantilever: the bow
  // grows with the square of the height); a snapped one ends in a jagged tip
  const off = y => -bend*0.32*top*k*(y/top)**2;
  if(bend){
    ctx.strokeStyle = fine ? C.steel : col; ctx.lineWidth = rw; ctx.lineCap = 'butt';
    ctx.beginPath(); ctx.moveTo(0, P.bobDist*k);
    for(let j = 0; j <= 12; j++){ const y = top*j/12; ctx.lineTo(off(y), -y*k); }
    ctx.stroke();
  } else {
    ctx.fillStyle = fine ? C.steel : col;
    ctx.fillRect(-rw/2, -top*k, rw, (top + P.bobDist)*k);
  }
  if(opt.broken) drawJag(ctx, 0, -top*k, rw, fine ? C.steel : col, -1);
  // soft halo round the weight, in its phase colour; it swells on each tick
  if(halo){
    ctx.fillStyle = halo;
    ctx.beginPath(); ctx.arc(0, -s*k, Math.max(5, 1.5*k)*(1 + 0.45*pulse), 0, Math.PI*2); ctx.fill();
  }
  // fixed bob (mostly hidden behind the case front; seen through the porthole)
  ctx.fillStyle = C.brass;
  ctx.beginPath(); ctx.arc(0, P.bobDist*k, BOB_R*k, 0, Math.PI*2); ctx.fill();
  if(opt.broken){ ctx.restore(); return; }            // its weight went with the broken-off top
  ctx.translate(off(s), 0);
  // the sliding weight, enamelled in its phase colour, with brass trim
  const ww = Math.max(4, 1.6*k), wh = Math.max(3, 1.05*k), wy = -s*k - wh/2;
  ctx.fillStyle = col;
  ctx.beginPath();
  ctx.moveTo(-ww/2, wy + wh); ctx.lineTo(ww/2, wy + wh);
  ctx.lineTo(ww*0.34, wy); ctx.lineTo(-ww*0.34, wy);
  ctx.closePath(); ctx.fill();
  if(bend){
    // strain heats it toward red
    ctx.fillStyle = C.red ? C.red : 'red'; ctx.globalAlpha = 0.65*Math.abs(bend);
    ctx.beginPath();
    ctx.moveTo(-ww/2, wy + wh); ctx.lineTo(ww/2, wy + wh); ctx.lineTo(ww*0.34, wy); ctx.lineTo(-ww*0.34, wy);
    ctx.closePath(); ctx.fill(); ctx.globalAlpha = 1;
  }
  if(fine){
    ctx.fillStyle = C.brass;
    ctx.fillRect(-ww/2, wy + wh - Math.max(1, 0.16*k), ww, Math.max(1, 0.16*k));
    ctx.fillStyle = C['brass-hi'];
    ctx.fillRect(-ww*0.34, wy, ww*0.68, Math.max(1, 0.12*k));
  }
  ctx.restore();
}

// a broken rod end: a little zig-zag. dir −1 = the break faces up (the stub),
// +1 = faces down (the broken-off piece)
function drawJag(ctx, x, y, rw, color, dir){
  ctx.fillStyle = color;
  const w = rw*1.15, h = Math.max(2, rw*1.4);
  ctx.beginPath();
  ctx.moveTo(x - w/2, y); ctx.lineTo(x - w*0.25, y + dir*h); ctx.lineTo(x, y + dir*h*0.35);
  ctx.lineTo(x + w*0.2, y + dir*h*1.1); ctx.lineTo(x + w/2, y); ctx.closePath(); ctx.fill();
}

// the broken-off top: rod from the break up, with the weight on it.
// (x, y) = the break end on screen, a = rod angle (same convention as a pendulum)
function drawPiece(ctx, x, y, a, k, len, wOff, fine){
  const rw = Math.max(1.4, 0.17*k);
  ctx.save(); ctx.translate(x, y); ctx.rotate(-a);
  ctx.fillStyle = C.steel; ctx.fillRect(-rw/2, -len*k, rw, len*k);
  drawJag(ctx, 0, 0, rw, C.steel, 1);
  const ww = Math.max(4, 1.6*k), wh = Math.max(3, 1.05*k), wy = -wOff*k - wh/2;
  ctx.fillStyle = C['text-3'];
  ctx.beginPath(); ctx.moveTo(-ww/2, wy + wh); ctx.lineTo(ww/2, wy + wh); ctx.lineTo(ww*0.34, wy); ctx.lineTo(-ww*0.34, wy);
  ctx.closePath(); ctx.fill();
  if(fine){ ctx.fillStyle = C.brass; ctx.fillRect(-ww/2, wy + wh - Math.max(1, 0.16*k), ww, Math.max(1, 0.16*k)); }
  ctx.restore();
}

// ------------------------------------------------------------------ strip

function drawStrip(ctx, x0, y0, W, H, sim, P, hist, o, sync){
  ctx.fillStyle = C.surface; ctx.fillRect(x0, y0, W, H);
  ctx.fillStyle = C.border; ctx.fillRect(x0, y0, W, 1);
  const pad = 14, tall = H > 240;
  const dial = tall ? Math.min(H - 2*pad - 10, W*0.42) : H - 2*pad;

  // phase dial: each ticking metronome at its phase relative to the group
  const cx = x0 + pad + dial/2, cy = y0 + H/2 + 4, rr = dial/2 - 10;
  // the colour key: a faint wheel of the phase colours (top = in step with the group)
  for(let s = 0; s < 48; s++){
    const a0 = s/48*2*Math.PI, a1 = (s + 1.1)/48*2*Math.PI;
    ctx.strokeStyle = phaseColor(wrap(a0), 0.28); ctx.lineWidth = 5;
    ctx.beginPath(); ctx.arc(cx, cy, rr, a0 - Math.PI/2, a1 - Math.PI/2); ctx.stroke();
  }
  for(const m of sim.mets){
    if(!m.swinging) continue;                    // a stopped pendulum has no phase
    const d = o.k ? wrap(phaseOf(m) - o.psi) : 0, ph = d - Math.PI/2;
    ctx.fillStyle = m.counted ? phaseColor(d) : C.wood;          // brown = not ticking
    ctx.strokeStyle = C.surface; ctx.lineWidth = 1.5;
    ctx.beginPath(); ctx.arc(cx + rr*Math.cos(ph), cy + rr*Math.sin(ph), sim.n > 24 ? 3.5 : 5.5, 0, Math.PI*2); ctx.fill(); ctx.stroke();
  }
  // the group's arrow: as long as they agree
  ctx.strokeStyle = C.text; ctx.lineWidth = 2; ctx.lineCap = 'round';
  ctx.beginPath(); ctx.moveTo(cx, cy); ctx.lineTo(cx, cy - (rr - 8)*o.r); ctx.stroke();
  ctx.fillStyle = C.text; ctx.textAlign = 'center';
  ctx.font = `600 13px ${C.mono}`;
  ctx.fillText(`${Math.round(o.r*100)}%`, cx, cy + 18);
  const quiet = sim.mets.filter(m => !m.counted).length;
  if(quiet){ ctx.font = `11px ${C.font}`; ctx.fillStyle = C.wood; ctx.fillText(`${quiet} ${P.escOn === 'on' ? 'not ticking' : 'stopped'}`, cx, cy + 32); }
  ctx.textAlign = 'left';
  ctx.fillStyle = C['text-3']; ctx.font = `11px ${C.font}`;
  ctx.fillText('who\u2019s where in the swing', x0 + pad, y0 + pad - 2);
  { const tw = ctx.measureText('who\u2019s where in the swing').width;
    infoSpot(ctx, 'dial', {x: x0, y: y0, w: Math.max(dial, tw + 20) + pad, h: H}, x0 + pad + tw + 10, y0 + pad - 6); }

  // two charts: agreement r(t), and board displacement
  if(tall){
    // phone: the two charts stacked to the right of a bigger dial
    const gx = x0 + pad*2 + dial, gw = W - gx - pad, gh = (H - 4*pad)/2;
    chart(ctx, gx, y0 + pad + 4, gw, gh, hist, 'r', 0, 1, 'in step', C.accent,
          {info:'chart', fill:true, line:0.95, lineLabel:false, mark:sync.at, second:{key:'q', color:C.wood, label:'not ticking'}});
    const xs2 = hist.map(h => h.x), mx2 = Math.max(0.05, ...xs2.map(Math.abs));
    chart(ctx, gx, y0 + 2*pad + 8 + gh, gw, gh, hist, 'x', -mx2, mx2, 'board wiggle', C['wood'], {zero:true, info:'wiggle'});
    return;
  }
  // charts start after the dial, or after its title and ⓘ when the dial is small (short screens)
  ctx.font = `11px ${C.font}`;
  const dialTitleW = ctx.measureText('who\u2019s where in the swing').width;
  const gx = x0 + pad*2 + Math.max(dial, dialTitleW + 20), gw = (W - gx - pad*2)/2;
  if(gw < 60) return;
  const narrow = W < 760 || gw < 330;                      // phones: short titles
  chart(ctx, gx, y0 + pad, gw, H - 2*pad, hist, 'r', 0, 1, narrow ? 'in step' : 'in step over time (of those ticking)', C.accent,
        {info:'chart', fill:true, line:0.95, lineLabel:!narrow, mark:sync.at, second:{key:'q', color:C.wood, label:'not ticking'}});
  const xs = hist.map(h => h.x);
  const mx = Math.max(0.05, ...xs.map(Math.abs));
  chart(ctx, gx + gw + pad, y0 + pad, gw, H - 2*pad, hist, 'x', -mx, mx,
        narrow ? 'board wiggle' : `board wiggle (±${mx.toFixed(2)} mm)`, C['wood'], {zero:true, info:'wiggle'});
}

function chart(ctx, x, y, w, h, hist, key, lo, hi, title, color, opt = {}){
  ctx.fillStyle = C['text-3']; ctx.font = `11px ${C.font}`;
  ctx.fillText(title, x, y - 2);
  if(opt.info) infoSpot(ctx, opt.info, {x, y: y - 16, w, h: h + 16}, x + ctx.measureText(title).width + 10, y - 6);
  const top = y + 4, ht = h - 5;
  ctx.fillStyle = C['surface-2']; roundRect(ctx, x, top, w, ht, 6); ctx.fill();
  const Ypx = v => top + ht*(1 - (v - lo)/(hi - lo));
  if(opt.line != null){
    ctx.strokeStyle = C['text-3']; ctx.setLineDash([3, 4]); ctx.lineWidth = 1;
    ctx.beginPath(); ctx.moveTo(x, Ypx(opt.line)); ctx.lineTo(x + w, Ypx(opt.line)); ctx.stroke(); ctx.setLineDash([]);
    if(opt.lineLabel !== false) ctx.fillText('in sync', x + 6, Ypx(opt.line) + 12);   // under its line: above it is the title
  }
  if(opt.zero){ ctx.fillStyle = C['border-hover']; ctx.fillRect(x, Math.round(Ypx(0)), w, 1); }
  if(hist.length < 2) return;
  const t1 = hist[hist.length-1].t, t0 = Math.max(hist[0].t, t1 - 120);
  const span = Math.max(10, t1 - t0);
  const Xpx = t => x + (t - (t1 - span))/span*w;
  ctx.beginPath();
  let first = true, lastX = x;
  for(const s of hist){
    if(s.t < t1 - span) continue;
    const px = Xpx(s.t), py = Ypx(s[key]);
    if(first){ ctx.moveTo(px, py); first = false; } else ctx.lineTo(px, py);
    lastX = px;
  }
  ctx.strokeStyle = color; ctx.lineWidth = 1.5; ctx.stroke();
  if(opt.fill){
    ctx.lineTo(lastX, top + ht); ctx.lineTo(Xpx(Math.max(hist[0].t, t1 - span)), top + ht); ctx.closePath();
    ctx.fillStyle = C['accent-dim']; ctx.fill();
  }
  if(opt.second && hist.some(h => h[opt.second.key] > 0)){
    // a second series on the same axis (the brown "not ticking" share)
    const k2 = opt.second.key;
    ctx.beginPath(); let f2 = true;
    for(const s2 of hist){
      if(s2.t < t1 - span) continue;
      const px = Xpx(s2.t), py = Ypx(s2[k2] ?? 0);
      if(f2){ ctx.moveTo(px, py); f2 = false; } else ctx.lineTo(px, py);
    }
    ctx.strokeStyle = opt.second.color; ctx.lineWidth = 1.5; ctx.stroke();
    ctx.font = `11px ${C.font}`; ctx.fillStyle = opt.second.color;
    // labelled where it ends, just above it, clear of the time label in the corner
    const qEnd = hist[hist.length-1][k2] ?? 0;
    ctx.textAlign = 'right'; ctx.fillText(opt.second.label, x + w - 40, Math.min(Ypx(qEnd) - 5, top + ht - 5)); ctx.textAlign = 'left';
  }
  if(opt.mark != null && opt.mark >= t1 - span){
    const mx = Xpx(opt.mark);
    ctx.fillStyle = C.accent; ctx.fillRect(Math.round(mx), top, 1.5, ht);
    ctx.font = `600 11px ${C.font}`;
    ctx.fillText(`${opt.mark.toFixed(0)} s`, Math.min(mx + 5, x + w - 34), top + 14);
  }
  ctx.fillStyle = C['text-3']; ctx.font = `11px ${C.font}`;
  ctx.fillText(`${span.toFixed(0)} s`, x + w - 28, y + h - 4);
}

function roundRect(ctx, x, y, w, h, r){
  r = Math.min(r, w/2, h/2);
  ctx.beginPath();
  ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath();
}

// ------------------------------------------------------------------ inspector
// A card of live facts about the clicked metronome or can. Everything on it
// is read from the sim as it runs; nothing here changes anything.
const ordinal = n => n + (n % 10 === 1 && n % 100 !== 11 ? 'st' : n % 10 === 2 && n % 100 !== 12 ? 'nd' : n % 10 === 3 && n % 100 !== 13 ? 'rd' : 'th');
const signed = (v, d) => (v >= 0 ? '+' : '−') + Math.abs(v).toFixed(d);

function metFacts(sim, P, o, m){
  const rows = [], n = sim.n;
  const own = tempoAt(P, m.s);
  rows.push(['Sliding weight', `${m.s.toFixed(2)} cm up the rod`]);
  if(own.tpm && !own.stalls){
    let set = `${own.tpm.toFixed(1)}/min`;
    if(n > 1){
      const all = sim.mets.map(q => tempoAt(P, q.s).tpm || 0);
      const mean = all.reduce((a, b) => a + b, 0)/n, d = (own.tpm - mean)/mean*100;
      const faster = all.filter(t => t > own.tpm + 1e-6).length, same = all.every(t => Math.abs(t - all[0]) < 1e-6);
      set += same ? ', same as the rest' : ` · ${faster === 0 ? 'fastest' : faster === n - 1 ? 'slowest' : ordinal(faster + 1) + ' fastest'} of ${n}`;
      if(!same) rows.push(['Set to', set], ['vs the average', `${signed(d, 2)}%`]);
      else rows.push(['Set to', set]);
    } else rows.push(['Set to', set]);
  } else rows.push(['Set to', 'too slow to keep ticking']);
  const tpm = measuredTpm(m);
  const status = m.broken != null ? null : P.escOn !== 'on' ? (m.swinging ? 'swinging freely' : 'stopped')
               : m.ticking ? null : m.swinging ? 'swinging, not ticking' : 'stopped';
  if(status) rows.push(['Now', status]);
  else if(tpm){
    let run = `${tpm.toFixed(1)}/min`;
    if(own.tpm && !own.stalls && m.broken == null) run += ` (${signed((tpm - own.tpm)/own.tpm*100, 1)}%)`;
    rows.push(['Running at', run]);
  }
  rows.push(['Swing', `±${(m.amp/DEG).toFixed(0)}°`]);
  let phase = null, dot = m.counted ? null : C.wood;
  if(m.counted && n > 1 && o.k > 1){
    const d = wrap(phaseOf(m) - o.psi), deg = d/DEG;
    dot = phaseColor(d);
    phase = Math.abs(deg) < 4 ? 'level with the group' : Math.abs(deg) > 165 ? 'swinging opposite the group'
          : `${Math.abs(deg).toFixed(0)}° ${deg > 0 ? 'ahead of' : 'behind'} the group`;
    rows.push(['Where', phase]);
  }
  let note;
  if(m.broken != null) note = `Its rod snapped ${m.broken.toFixed(1)} cm up. What’s left is shorter and lighter on top, so it ticks faster.`;
  else if(n === 1) note = 'On its own there’s nothing to agree with; it just keeps its own time.';
  else note = 'On a fixed table it would tick at the set tempo. The difference from the running tempo is the board’s shoves at work.';
  return {title: sim.rows > 1 ? `Metronome ${m.i + 1} · shelf ${sim.rows - m.r}` : `Metronome ${m.i + 1}`, rows, dot, note};
}

function canFacts(sim, P, j){
  const R = sim.R, bx = sim.boardX();
  const title = sim.cans.length === 2 ? (j === 0 ? 'Left can' : 'Right can') : 'Can';
  const rows = [['Empty drink can', `${P.canMass} g, ${(2*R).toFixed(1)} cm across`]];
  if(sim.fallen) return {title, rows, note: 'The board rolled off the cans and fell. Restart to set it back up.'};
  rows.push(['Board moved', `${signed(bx*10, 2)} mm`],
            ['Can turned', `${signed(-bx/(2*R)/DEG, 2)}°`],
            ['Adds', `${canEffMass(P).toFixed(1)} g of inertia to the board`],
            ['Rolling friction', P.rollFricOn === 'on' ? `µ = ${P.rollResist.toPrecision(2)}` : 'off']);
  return {title, rows,
    note: 'It rolls without slipping on the table and under the board, so its centre moves half as far as the board. That’s what lets the board wiggle.'};
}

function drawInspect(ctx, W, H, sim, P, o, geo){
  const sel = show.sel;
  if(!sel) return;
  let f, anchor;
  if(sel.type === 'met'){
    const m = sim.mets[sel.i], b = geo.metBoxes[sel.i];
    if(!m || !b) return;
    f = metFacts(sim, P, o, m); anchor = b;
    ctx.strokeStyle = C.accent; ctx.globalAlpha = 0.55; ctx.lineWidth = 1.5;
    roundRect(ctx, b.x, b.y, b.w, b.h, 10); ctx.stroke(); ctx.globalAlpha = 1;
  } else {
    const c = geo.canHits[sel.j];
    if(!c) return;
    f = canFacts(sim, P, sel.j); anchor = {x: c.x - c.r, y: c.y - c.r, w: 2*c.r, h: 2*c.r};
    ctx.strokeStyle = C.accent; ctx.globalAlpha = 0.55; ctx.lineWidth = 1.5;
    ctx.beginPath(); ctx.arc(c.x, c.y, c.r + 5, 0, Math.PI*2); ctx.stroke(); ctx.globalAlpha = 1;
  }
  // layout: label column + value column, then a wrapped note
  const pad = 14, w = Math.min(300, W - 24), lh = 19;
  ctx.font = `12px ${C.font}`;
  const labW = Math.max(...f.rows.map(r => ctx.measureText(r[0]).width)) + 12;
  ctx.font = `11.5px ${C.font}`;
  const noteLines = lines(ctx, f.note, w - 2*pad);
  const h = pad + 18 + 8 + f.rows.length*lh + 6 + noteLines.length*16 + pad - 4;
  // beside the object (right, left, above, below), clear of the story and magnifier
  const spots = [[anchor.x + anchor.w + 12, anchor.y + anchor.h/2 - h/2], [anchor.x - w - 12, anchor.y + anchor.h/2 - h/2],
                 [anchor.x + anchor.w/2 - w/2, anchor.y - h - 12], [anchor.x + anchor.w/2 - w/2, anchor.y + anchor.h + 12]]
    .map(([x, y]) => ({x: Math.min(W - w - 8, Math.max(8, x)), y: Math.min(H - h - 8, Math.max(8, y)), w, h}));
  const clear = b => !avoid.some(a => overlaps(a, b)) && !overlaps(b, anchor);
  // placed once, where the object is when it's clicked, then held still so it
  // can be read (the object swings and rolls; the card doesn't follow). Placed
  // again only for a new selection or a resized window.
  const key = `${sel.type}${sel.i ?? sel.j}|${W}x${H}`;
  if(!show.selPos || show.selPos.key !== key){
    const b0 = spots.find(clear) || spots.find(b => !overlaps(b, anchor)) || spots[0];
    show.selPos = {key, x: b0.x, y: b0.y};
  }
  const box = {x: show.selPos.x, y: Math.min(H - h - 8, show.selPos.y), w, h};   // rows can come and go: keep it on screen
  ctx.save();
  ctx.shadowColor = 'rgba(0,0,0,0.18)'; ctx.shadowBlur = 18; ctx.shadowOffsetY = 4;
  ctx.fillStyle = C.surface; roundRect(ctx, box.x, box.y, w, h, 12); ctx.fill();
  ctx.restore();
  ctx.strokeStyle = C.border; ctx.lineWidth = 1; roundRect(ctx, box.x + 0.5, box.y + 0.5, w - 1, h - 1, 12); ctx.stroke();
  let y = box.y + pad + 13;
  ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
  ctx.font = `600 14px ${C.font}`; ctx.fillStyle = C.text;
  ctx.fillText(f.title, box.x + pad, y);
  if(f.dot){ const tw = ctx.measureText(f.title).width; ctx.fillStyle = f.dot; ctx.beginPath(); ctx.arc(box.x + pad + tw + 10, y - 5, 4.5, 0, Math.PI*2); ctx.fill(); }
  ctx.fillStyle = C['text-3']; ctx.font = `13px ${C.font}`; ctx.textAlign = 'right';
  ctx.fillText('×', box.x + w - pad + 2, y - 1); ctx.textAlign = 'left';
  y += 8;
  for(const [lab, val] of f.rows){
    y += lh;
    ctx.font = `12px ${C.font}`; ctx.fillStyle = C['text-3']; ctx.fillText(lab, box.x + pad, y);
    ctx.font = `500 12px ${C.font}`; ctx.fillStyle = C.text;
    const vw = w - 2*pad - labW; let v = val;
    while(ctx.measureText(v).width > vw && v.length > 4) v = v.slice(0, -2) + '…';
    ctx.fillText(v, box.x + pad + labW, y);
  }
  y += 6;
  ctx.font = `11.5px ${C.font}`; ctx.fillStyle = C['text-2'];
  for(const l of noteLines){ y += 16; ctx.fillText(l, box.x + pad, y); }
}
