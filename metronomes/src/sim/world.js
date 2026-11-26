// The physical setup, all in Rapier (CGS units, y up):
//
//   board (dynamic, free to slide horizontally) carries a rigid rack of
//   P.rows shelves (row 0 is the board itself) and N metronome cases (a case
//   sits on the board without slipping, so it's rigidly part of the board
//   body), and each pendulum is its own dynamic body on a revolute joint at
//   its case's pivot. No colliders: see setBoardMass / setPendulumMass.
//
// Nothing couples the metronomes except the board: there is no coupling term
// anywhere in this file. The pendulums swing, the joint reactions push the
// board, the board moves, and that motion shakes every other pivot.
// Synchronization, if it happens, comes out of that.
//
// THE CANS. Two cans that roll without slipping between the floor and the
// board are an exact kinematic constraint: each can's centre moves at half the
// board's speed and it spins at v/2R. So instead of handing Rapier two discs
// held in place by friction contacts (its friction solver creeps a little
// every step, and with forces this small the creep ratchets: the board
// wanders off by itself; see experiments/cantest.mjs), the board slides on a frictionless
// horizontal rail and the cans enter as exactly what they physically add:
//   - inertia: a can of mass m has KE ½m(v/2)² + ½I(v/2R)², i.e. it adds
//     m/2 to the board's moving mass for an empty can (I = mR²) or 3m/8 for a
//     solid one (I = ½mR²);
//   - rolling friction: a Coulomb force µ·N·sign(v) against the board's
//     motion, N = the weight resting on the floor through the cans (the model
//     Goldsztein et al. measured, µ = 6.5e-4).
// The renderer draws the cans from that same kinematics, so what you see
// rolling is exactly what the sim integrates.
//
// The other two things Rapier doesn't model are internal forces, applied as
// equal-and-opposite pairs on pendulum and case:
//  - Escapement: when |θ| passes θc on the way out, the pendulum gets a kick
//    in its direction of motion; the mainspring lives in the case, so the
//    case (the board) gets the reaction. Two kick models (P.escapement):
//      'impulse': a fixed angular impulse J (Goldsztein et al. 2022)
//      'energy':  a fixed amount of energy per tick (the spring pushes the
//                 pallet through a fixed angle), which keeps slow settings
//                 swinging about as wide as fast ones
//  - Pivot friction: viscous torque −c·(ω_pend − ω_board), c = 2βI, so a free
//    pendulum's amplitude decays as e^(−βt).
import RAPIER from '@dimforge/rapier2d-compat';
import { pendulumParts, pendulumProps, ROD_HW, SLIDER_HW, SLIDER_HH } from './pendulum.js';

const BOARD_T = 1.0;        // board thickness (cm)
const BOARD_MARGIN = 3;     // board overhang past the outer metronomes (cm)
const CASE_W = 5, CASE_TOP_W = 1.8, CASE_H = 11;   // case trapezoid (cm)
const PIVOT_H = 3.2;        // pivot height above the board top (cm)

// tiny seeded PRNG so a restart with the same seed replays the same start
export function rng(seed){
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = a;
    t = Math.imul(t ^ t >>> 15, t | 1);
    t ^= t + Math.imul(t ^ t >>> 7, t | 61);
    return ((t ^ t >>> 14) >>> 0) / 4294967296;
  };
}

export const DEG = Math.PI/180;
// A real metronome's pendulum can't swing through its own case: past about
// 70° the rod meets the case. Every pendulum's joint has end stops there
// (and dragging bends the rod past the same angle, see main.js).
export const STOP = 70*DEG;

// effective translating mass each rolling can adds to the board
export const canEffMass = P => P.canShape==='shell' ? P.canMass/2 : P.canMass*3/8;

export function createSim(P, heights, seed = 1){
  const cols = P.cols, rows = P.rows, n = cols*rows;
  if(heights.length !== n) throw new Error(`need ${n} heights, got ${heights.length}`);
  const world = new RAPIER.World({x:0, y:-P.gravity*100});
  world.timestep = 1/P.rate;
  world.integrationParameters.numSolverIterations = P.iters;
  const rolling = P.platform === 'rolling';

  const R = P.canRadius;
  const boardLen = (cols-1)*P.spacing + CASE_W + 2*BOARD_MARGIN;
  const boardY = rolling ? 2*R + BOARD_T/2 : BOARD_T/2;   // on the cans, or flat on the table

  const ground = world.createRigidBody(RAPIER.RigidBodyDesc.fixed());

  // ---- board (+ the metronome cases riding on it)
  // On the rail: free along x only. Done as body-level locks (Rapier drops
  // those degrees of freedom outright), not a prismatic joint: holding a light
  // board level with a JOINT against 144 pendulums pushing on lever arms up to
  // 2 m tall (a 12-shelf rack) was ill-conditioned and blew up when the cases
  // were light (experiments/lighttest.mjs).
  const board = world.createRigidBody(
    (rolling ? RAPIER.RigidBodyDesc.dynamic().lockRotations().enabledTranslations(true, false)
             : RAPIER.RigidBodyDesc.fixed())
      .setTranslation(0, boardY).setCanSleep(false));

  // NO COLLIDERS anywhere: nothing in this world collides, so colliders would
  // only be carrying mass, and Rapier pays to track every one of them each
  // step (3× slower with 144 metronomes). Bodies get their mass properties
  // directly instead; the same numbers Rapier would compute from the shapes.
  //
  // The board, the rack's shelves (all rigid, so one body with the board; the
  // board rides a rail, so it can't rock; a real tall rack on cans could,
  // which this leaves out), every metronome case, and the cans' effective
  // rolling mass. On the rail only the total mass matters.
  setBoardMass(board, P, n, rows, boardLen, rolling);

  const xs = Array.from({length:cols}, (_,c)=> (c-(cols-1)/2)*P.spacing);
  const slots = Array.from({length:n}, (_,i)=> ({r:Math.floor(i/cols), c:i%cols, x:xs[i%cols],
                                               base:Math.floor(i/cols)*P.shelfGap}));

  // cans sit under the board near its ends (positions are for drawing; their
  // dynamics are the effective mass + rolling friction above)
  const canX0 = Math.max(boardLen/2 - R - 1, R*1.1);
  const cans = rolling ? [-canX0, canX0] : [];

  // ---- pendulums
  const rand = rng(seed);
  const mets = slots.map(({x, r, c, base}, i) => {
    const pivotLocal = {x, y: base + BOARD_T/2 + PIVOT_H};
    const body = world.createRigidBody(
      RAPIER.RigidBodyDesc.dynamic().setTranslation(x, boardY + pivotLocal.y).setCanSleep(false));
    const joint = world.createImpulseJoint(
      RAPIER.JointData.revolute(pivotLocal, {x:0, y:0}), board, body, true);
    joint.setLimits(-STOP, STOP);
    const props = pendulumProps(P, heights[i]);
    setPendulumMass(body, props);
    return {i, r, c, x, pivotLocal, body, s:heights[i], props,
            prevTh:0, tickTimes:[], peak:0, amp:0, prevW:0, th:0, w:0,
            lastTick:null, lastTurn:0, ticking:P.escOn === 'on', swinging:true, counted:true, reached:P.amp0 >= P.thetaC};
  });

  // ---- starting state: each pendulum somewhere on its own swing
  const A = P.amp0*DEG;
  mets.forEach((m, i) => {
    const phi = P.startMode==='random'      ? rand()*2*Math.PI
              : P.startMode==='alternating' ? (i%2 ? Math.PI : 0) + (rand()-0.5)*0.3
              :                               (rand()-0.5)*0.6;
    const th = A*Math.cos(phi), w = -A*m.props.omega*Math.sin(phi);
    m.body.setRotation(th, true);
    m.prevTh = m.th = th; m.w = w;
    m.startW = w;
  });
  // Like Pantaleone, start with the whole system's centre of mass at rest:
  // the swinging pendulums carry horizontal momentum, so give the board the
  // small recoil velocity that cancels it. (Masses from the part list: Rapier
  // applies new mass properties during a step.)
  let pPend = 0, mPend = 0;
  for(const m of mets){
    const c = comOffset(m);
    pPend += m.props.m * (-m.startW * c.y);
    mPend += m.props.m;
  }
  const mBoard = P.boardMass + (rows-1)*P.shelfMass + n*P.caseMass + 2*canEffMass(P);
  const vb = rolling ? -pPend / (mBoard + mPend) : 0;
  if(rolling) board.setLinvel({x:vb, y:0}, true);
  for(const m of mets){
    const c = comOffset(m);
    m.body.setLinvel({x: vb - m.startW*c.y, y: m.startW*c.x}, true);
    m.body.setAngvel(m.startW, true);
  }

  const sim = {
    world, board, mets, rolling, cans, canX0,
    fallen: false, canBodies: [], ground,
    n, cols, rows, shelfGap:P.shelfGap, R, boardLen, boardY, xs, t:0, steps:0,
    board0x: 0,
    events:[],                // ticks since the renderer last drained them: {i, t, side}
    consts: {BOARD_T, CASE_W, CASE_TOP_W, CASE_H, PIVOT_H},
    step(){ stepSim(sim, P); },
    boardX(){ return board.translation().x - sim.board0x; },
    // The board's position splits exactly into the whole system's centre of
    // mass plus the recoil from the pendulums' swing (Pantaleone's eq. 5):
    //   x_board = x_cm − Σ mᵢ·dᵢ·sin θᵢ / M_total
    // (the pivots' own offsets cancel: equal masses, symmetric layout). The
    // recoil is the "wiggle": no filtering, no lag. The centre of mass only
    // moves when momentum changes (rolling friction, a hand), so it's what
    // the camera follows.
    recoil(){
      if(!rolling || sim.fallen) return 0;
      let s = 0, M = board.mass();
      for(const m of mets){ s += m.props.m*m.props.d*Math.sin(m.th); M += m.props.m; }
      return -s/M;
    },
    cmX(){ return rolling ? sim.boardX() - sim.recoil() : 0; },
    // after a fall: where the board is (it can also have moved vertically)
    boardPose(){ const t = board.translation(); return {x:t.x - sim.board0x, y:t.y, a:board.rotation()}; },
    // ---- the easter egg: snap a rod
    pieces: [],
    knocks: [],                 // landing impacts since last drained: {t, strength, x}
    stopHits: [],               // pendulums slamming into their end stops: {t, i, strength}
    lastStopHit: -1e9,
    // Break pendulum i's rod `y` cm above its pivot. The stub stays on the
    // pivot (bob + short rod, no weight: it really does tick faster); the
    // broken-off top is handed back as a description until it's released.
    breakAt(i, y){
      const m = mets[i];
      if(m.broken != null) return null;
      m.broken = y;
      m.props = pendulumProps(P, m.s, y);
      setPendulumMass(m.body, m.props);
      const len = P.rodTop - y;
      return {i, len, wOff: m.s - y,
              rodMass: P.rodMass*len/(P.rodTop + P.bobDist), sliderMass: P.sliderMass};
    },
    // Let go of a broken-off piece: it becomes a real body at (x, y) cm (its
    // break end), angle `ang`, with the throw velocity, and falls onto the
    // board / table. Its impacts push the board like anything else would.
    releasePiece(desc, x, y, ang, vx, vy){
      ensureEnvironment(sim, P);
      const body = world.createRigidBody(RAPIER.RigidBodyDesc.dynamic()
        .setTranslation(x, y).setRotation(ang).setLinvel(vx, vy).setAngvel(-vx*0.08)
        .setCcdEnabled(true).setCanSleep(false));
      world.createCollider(RAPIER.ColliderDesc.cuboid(Math.max(ROD_HW, 0.1), desc.len/2)
        .setTranslation(0, desc.len/2).setMass(Math.max(0.05, desc.rodMass))
        .setFriction(0.6).setRestitution(0.25).setCollisionGroups(GROUP_PIECE), body);
      world.createCollider(RAPIER.ColliderDesc.cuboid(SLIDER_HW, SLIDER_HH)
        .setTranslation(0, desc.wOff).setMass(Math.max(0.05, desc.sliderMass))
        .setFriction(0.6).setRestitution(0.25).setCollisionGroups(GROUP_PIECE), body);
      const piece = {...desc, body, vyPrev: vy};
      sim.pieces.push(piece);
      return piece;
    },
    // drag-to-pose (paused): set pendulum i's angle, at rest relative to the
    // board, without disturbing the joint (it turns about its own pivot)
    setAngle(i, th){
      const m = mets[i], vb = board.linvel();
      m.body.setRotation(board.rotation() + th, true);
      m.body.setAngvel(board.angvel(), true);
      // its centre of mass rides with the board, nothing more
      m.body.setLinvel({x:vb.x, y:vb.y}, true);
      m.th = m.prevTh = th; m.w = m.prevW = 0;
      m.amp = m.peak = Math.abs(th); m.lastTurn = sim.t;
      m.reached = m.amp >= P.thetaC*DEG;          // posed past the kick angle: it'll kick on the way back out
      updateStatus(m, sim.t, P);
    },
    // after a live edit: zero the net momentum on the next step (Rapier
    // applies new mass properties during a step, so wait for that)
    steady(){ sim.needZero = true; },
    needZero: false,
    setHeight(i, s){
      const m = mets[i];
      if(m.broken != null) return;              // no weight left to slide
      m.s = s;
      m.props = pendulumProps(P, s);
      setPendulumMass(m.body, m.props);
    },
    // live-applied parameters (see PARAMS: everything without rebuild:true)
    apply(k){
      const reprops = () => mets.forEach(m => { m.props = pendulumProps(P, m.s, m.broken); setPendulumMass(m.body, m.props); });
      switch(k){
        case 'gravity': world.gravity = {x:0, y:-P.gravity*100}; reprops(); break;
        case 'rate': world.timestep = 1/P.rate; break;
        case 'iters': world.integrationParameters.numSolverIterations = P.iters; break;
        case 'boardMass': case 'shelfMass': case 'caseMass': case 'canMass': case 'canShape':
          setBoardMass(board, P, n, rows, boardLen, rolling); break;
        case 'bobMass': case 'rodMass': reprops(); break;
        case 'sliderMass': reprops(); break;
      }
    },
  };
  sim.board0x = board.translation().x;
  return sim;
}

// Colliders exist only once a broken piece needs something to land on: the
// table, the board and shelves, and the cases, all massless (density 0, so
// the board's mass is untouched) and colliding with pieces only. Until then
// the world has no colliders at all (that's the fast path).
// collision groups (membership << 16 | filter): table, board (+ shelves and
// cases), cans, broken pieces. Board and cans only ever touch once the board
// has fallen off its rail (see tip()); before that neither has colliders.
const G_FLOOR = 1, G_BOARD = 2, G_CAN = 4, G_PIECE = 8;
const grp = (m, f) => (m << 16) | f;
const GROUP_FLOOR = grp(G_FLOOR, G_BOARD | G_CAN | G_PIECE);
const GROUP_BOARDC = grp(G_BOARD, G_FLOOR | G_CAN | G_PIECE);
const GROUP_CAN = grp(G_CAN, G_FLOOR | G_BOARD | G_PIECE);
const GROUP_PIECE = grp(G_PIECE, G_FLOOR | G_BOARD | G_CAN | G_PIECE);
function ensureEnvironment(sim, P){
  if(sim._env) return;
  sim._env = true;
  const {world, board} = sim, K = sim.consts;
  world.createCollider(RAPIER.ColliderDesc.cuboid(5000, 10).setTranslation(0, -10)
    .setFriction(0.7).setCollisionGroups(GROUP_FLOOR), sim.ground);
  const shelf = y => world.createCollider(RAPIER.ColliderDesc.cuboid(sim.boardLen/2, K.BOARD_T/2)
    .setTranslation(0, y).setDensity(0).setFriction(0.6).setCollisionGroups(GROUP_BOARDC), board);
  for(let r=0;r<sim.rows;r++) shelf(r*sim.shelfGap);
  for(const m of sim.mets){
    const y0 = m.r*sim.shelfGap + K.BOARD_T/2, x = m.x;
    const pts = new Float32Array([x-K.CASE_W/2, y0, x+K.CASE_W/2, y0,
                                  x+K.CASE_TOP_W/2, y0+K.CASE_H, x-K.CASE_TOP_W/2, y0+K.CASE_H]);
    world.createCollider(RAPIER.ColliderDesc.convexHull(pts).setDensity(0).setFriction(0.5)
      .setCollisionGroups(GROUP_BOARDC), board);
  }
}

// ---- off the cans
// The rail model ("two cans rolling without slipping under the board") is
// exact only while both cans are under the board. Each can's centre moves at
// half the board's speed, so the board walks off a can after travelling
// 2·(distance from the can to the board's end). The moment a can's contact
// reaches the end, that constraint stops being true, so hand over to full
// rigid-body physics: the board becomes free (rotation and vertical motion),
// with its real centre of mass and inertia, the cans become real rolling
// discs where they are, and everything gets colliders. It tips, the pendulums
// ride it down, and it crashes onto the table.
function canIsOff(sim){
  const bx = sim.boardX();
  for(const x0 of sim.cans){
    const canRel = (x0 + bx/2) - bx;                     // can centre relative to board centre
    if(Math.abs(canRel) > sim.boardLen/2) return true;
  }
  return false;
}
function tip(sim, P){
  if(sim.fallen) return;
  sim.fallen = true;
  ensureEnvironment(sim, P);
  const {world, board} = sim, R = sim.R, bx = sim.boardX(), vb = board.linvel().x;
  // the cans, exactly where and how fast the rolling kinematics had them
  for(const x0 of sim.cans){
    const body = world.createRigidBody(RAPIER.RigidBodyDesc.dynamic()
      .setTranslation(sim.board0x + x0 + bx/2, R).setRotation(-bx/(2*R))
      .setLinvel(vb/2, 0).setAngvel(-vb/(2*R)).setCanSleep(false));
    const I = P.canShape === 'shell' ? P.canMass*R*R : P.canMass*R*R/2;
    world.createCollider(RAPIER.ColliderDesc.ball(R).setMassProperties(P.canMass, {x:0, y:0}, I)
      .setFriction(0.9).setCollisionGroups(GROUP_CAN), body);
    sim.canBodies.push(body);
  }
  // the board: free now, with its true mass layout (no more can-mass stand-in)
  setBoardMassFull(sim, P);
  board.lockRotations(false, true);
  board.setEnabledTranslations(true, true, true);
  world.integrationParameters.numSolverIterations = Math.max(P.iters, 8);   // contacts + joints on a moving board
  sim.fallenAt = sim.t;
  sim.knocksBoard = {vyPrev: 0};
}

// The board's real mass layout, for when it's free to tip: plank, shelves and
// cases as boxes, centre of mass and inertia about it. (On the rail only the
// total mass mattered.) Body origin = the middle of the bottom plank.
function setBoardMassFull(sim, P){
  const K = sim.consts, L = sim.boardLen, T = K.BOARD_T;
  const parts = [{m:P.boardMass, x:0, y:0, w:L, h:T}];
  for(let r=1;r<sim.rows;r++) parts.push({m:P.shelfMass, x:0, y:r*sim.shelfGap, w:L, h:T});
  const cy = K.CASE_H*(K.CASE_W + 2*K.CASE_TOP_W)/(3*(K.CASE_W + K.CASE_TOP_W));   // trapezoid centroid
  for(const m of sim.mets) parts.push({m:P.caseMass, x:m.x, y:m.r*sim.shelfGap + T/2 + cy, w:(K.CASE_W + K.CASE_TOP_W)/2, h:K.CASE_H});
  let M = 0, mx = 0, my = 0;
  for(const p of parts){ M += p.m; mx += p.m*p.x; my += p.m*p.y; }
  const c = {x:mx/M, y:my/M};
  let I = 0;
  for(const p of parts) I += p.m*((p.w*p.w + p.h*p.h)/12 + (p.x - c.x)**2 + (p.y - c.y)**2);
  sim.board.setAdditionalMassProperties(M, c, I, true);
}

// a falling piece that suddenly loses most of its downward speed just hit something
function detectKnocks(sim){
  for(const pc of sim.pieces){
    const v = pc.body.linvel();
    if(pc.vyPrev < -12 && v.y > pc.vyPrev*0.4)
      sim.knocks.push({t:sim.t, strength:Math.min(1, -pc.vyPrev/150), x:pc.body.translation().x});
    pc.vyPrev = v.y;
  }
}

// A pendulum's mass, centre of mass and inertia, from its part list
// (pendulumProps integrates bob disk + rod + sliding weight exactly as Rapier
// would from those shapes). Body origin = the pivot; COM sits d below it.
function setPendulumMass(body, props){
  body.setAdditionalMassProperties(props.m, {x:0, y:-props.d}, props.I - props.m*props.d*props.d, true);
}

// Everything that moves with the board, as one mass. On the rail the board
// can't rotate, so its inertia never enters; it gets a plausible value anyway.
function setBoardMass(board, P, n, rows, boardLen, rolling){
  const m = P.boardMass + (rows-1)*P.shelfMass + n*P.caseMass + (rolling ? 2*canEffMass(P) : 0);
  board.setAdditionalMassProperties(m, {x:0, y:0}, m*boardLen*boardLen/12, true);
}

// A live edit (moving a weight, changing a mass) is a hand reaching in, and
// it can leave the whole system coasting sideways; on a board with little
// rolling friction it would roll away. Like steadying the board with a hand,
// remove the net horizontal momentum: subtract the same velocity from every
// body (a change of reference frame), so every relative motion, and the swing,
// is untouched.
function zeroMomentum(sim){
  if(!sim.rolling || sim.fallen) return;
  const bodies = [sim.board, ...sim.mets.map(m => m.body)];
  let p = 0, M = 0;
  for(const b of bodies){ p += b.mass()*b.linvel().x; M += b.mass(); }
  const dv = p/M;
  for(const b of bodies){ const v = b.linvel(); b.setLinvel({x:v.x - dv, y:v.y}, true); }
}

// pendulum COM relative to its pivot, in world axes: local (0, −d) rotated by θ
function comOffset(m){
  const th = m.body.rotation(), d = m.props.d;
  return {x: d*Math.sin(th), y: -d*Math.cos(th)};
}

function stepSim(sim, P){
  const {world, board, mets, rolling} = sim;
  const dt = world.timestep;
  const wb = board.angvel();

  // pivot friction, internal pair on pendulum and case
  if(P.pivotFricOn === 'on') for(const m of mets){
    const c = 2*P.dampBeta*m.props.I;
    const imp = -c*(m.body.angvel() - wb)*dt;
    m.body.applyTorqueImpulse(imp, true);
    if(rolling) board.applyTorqueImpulse(-imp, true);
  }

  // rolling friction on the board through the cans: Coulomb, so it can stop
  // the board but never push it backwards (the impulse is capped at what
  // brings it to rest)
  if(rolling && !sim.fallen && canIsOff(sim)) tip(sim, P);
  if(rolling && !sim.fallen && P.rollFricOn === 'on' && P.rollResist > 0){
    const v = board.linvel().x;
    if(v !== 0){
      const M = board.mass() + mets.reduce((a,m)=>a + m.body.mass(), 0);
      const N = (M + 2*P.canMass)*P.gravity*100;      // everything on the floor via the cans
      const imp = Math.min(P.rollResist*N*dt, Math.abs(v)*board.mass());
      board.applyImpulse({x:-Math.sign(v)*imp, y:0}, true);
    }
  }

  world.step();
  sim.t += dt; sim.steps++;
  if(sim.pieces.length) detectKnocks(sim);
  if(sim.fallen){
    // the board landing on the table: a big wooden crash
    const vy = board.linvel().y, kb = sim.knocksBoard;
    if(kb.vyPrev < -8 && vy > kb.vyPrev*0.4)
      sim.knocks.push({t:sim.t, strength:Math.min(1, -kb.vyPrev/60), x:board.translation().x, big:true});
    kb.vyPrev = vy;
  }
  if(sim.needZero){ zeroMomentum(sim); sim.needZero = false; }

  // escapement: kick on the way out through ±θc
  const thc = P.thetaC*DEG, rb = board.rotation(), wb2 = board.angvel();
  for(const m of mets){
    const th = m.body.rotation() - rb;
    let w = m.body.angvel() - wb2;
    if(P.escOn === 'on' && Math.abs(m.prevTh) < thc && Math.abs(th) >= thc && th*w > 0){
      const dir = Math.sign(th);
      let j;
      if(P.escapement === 'energy'){
        // add ΔE of swing energy: ½I(w+Δw)² = ½Iw² + ΔE  →  j = I·Δw
        const I = m.props.I, dE = P.kickE*10;          // µJ → erg (g·cm²/s²)
        j = dir*I*(Math.sqrt(w*w + 2*dE/I) - Math.abs(w));
      } else {
        j = dir*P.kickJ;
      }
      m.body.applyTorqueImpulse(j, true);
      if(rolling) board.applyTorqueImpulse(-j, true);
      // when inside this step it crossed θc (linear interpolation), so tick
      // times aren't snapped to the 1/rate grid (that grid was audible as a buzz)
      const f = (Math.abs(th) - thc)/Math.max(1e-9, Math.abs(th) - Math.abs(m.prevTh));
      const tt = sim.t - Math.min(1, Math.max(0, f))*dt;
      sim.events.push({i:m.i, t:tt, side:dir});
      m.tickTimes.push(tt);
      if(m.tickTimes.length > 9) m.tickTimes.shift();
      m.lastTick = tt;
      m.ticks = (m.ticks || 0) + 1;              // the escape wheel advances a tooth per tick (drawn in the porthole)
    }
    // amplitude: the turning point of each half-swing. A pendulum at rest has
    // no turning points, so if none for a while its amplitude is just how far
    // it's sitting off centre (otherwise the last swing's value would go stale)
    m.peak = Math.max(m.peak, Math.abs(th));
    if(w*m.prevW < 0){
      // a turnaround ends a half-swing: did it get past the kick angle?
      // (the escapement fires exactly when it does, on the way out)
      m.reached = m.peak >= P.thetaC*DEG;
      m.amp = m.peak; m.peak = 0; m.lastTurn = sim.t;
    }
    else if(sim.t - m.lastTurn > 1.5){ m.amp = m.peak; }
    // slammed into an end stop? (it was swinging out, now it's at the stop
    // and stopped or bounced): a clack, and the readouts give advice
    if(Math.abs(th) > STOP - 0.5*DEG && th*m.prevW > 0 && Math.abs(w) < Math.abs(m.prevW)*0.5){
      sim.stopHits.push({t:sim.t, i:m.i, strength:Math.min(1, Math.abs(m.prevW)/15)});
      sim.lastStopHit = sim.t;
    }
    m.prevTh = th; m.prevW = w;
    m.th = th; m.w = w;
    updateStatus(m, sim.t, P);
  }
}

// Status from what actually happened, not guessed from one number:
//  swinging = still oscillating (its phase means something): swing ≥ 2°
//  ticking  = its last half-swing (turnaround to turnaround) got past the kick
//             angle on the way out, which is exactly when the escapement
//             fires. Judged at every turnaround, so a stall shows up within
//             half a swing. No turnarounds for 1.5 s = sitting still = not
//             ticking. A stopped pendulum the board is nudging back toward
//             life counts as swinging but not ticking until it really gets
//             past the kick angle again. Escapement off: ticking = swinging.
const SWING_MIN = 2*DEG;
function updateStatus(m, t, P){
  m.swinging = m.amp >= SWING_MIN && t - m.lastTurn < 1.5;
  // with the escapement switched off nothing ticks: they're just pendulums.
  // Their phases still mean something, so "% in step" is measured over the
  // swinging ones then (m.counted), but nobody is "ticking" and there's no
  // "in sync" claim.
  m.ticking = P.escOn === 'on' && m.reached && t - m.lastTurn < 1.5;
  m.counted = P.escOn === 'on' ? m.ticking : m.swinging;
}

// ---- measurements for the readouts (pure reads, no physics)

// measured ticks per minute from the last few tick intervals
export function measuredTpm(m){
  const t = m.tickTimes;
  if(t.length < 3) return 0;
  return 60*(t.length-1)/(t[t.length-1]-t[0]);
}

// phase from the swing itself: θ ≈ A cos φ, θ' ≈ −Aω sin φ
export function phaseOf(m){
  return Math.atan2(-m.w/(m.props.omega||1), m.th);
}

// status flags, kept up to date every step (see updateStatus)
export const ticking = m => m.ticking;
export const swinging = m => m.swinging;

// Kuramoto order parameter r ∈ [0,1]: 1 = all in step, ~0 = spread out.
// Measured over the metronomes that are TICKING (keeping time), or, with the
// escapement off, the ones still swinging (m.counted); the rest are reported
// separately. k says how many it's over.
export function orderParam(mets){
  let cx = 0, cy = 0, k = 0;
  for(const m of mets){
    if(!m.counted) continue;
    const p = phaseOf(m); cx += Math.cos(p); cy += Math.sin(p); k++;
  }
  return k ? {r:Math.hypot(cx,cy)/k, psi:Math.atan2(cy,cx), k} : {r:0, psi:0, k:0};
}
