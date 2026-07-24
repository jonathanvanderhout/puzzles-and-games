// World construction and level loading: builds the RAPIER world from the current
// level/mode (walls, polygons, enemy balls, pegs, the axolotl), procedurally
// generates the endless fling/fly content, and reset() wires it all together for
// a fresh attempt.
import RAPIER from '@dimforge/rapier2d-compat';
import { G, ALL } from '../state.js';
import { P } from '../config/params.js';
import { mx, my, baseMX, baseMY, camClampX, camClampY, DT, START, FLY, GROUPS, trunksFor } from '../core.js';
import { Tree, BIOMES } from '../render/tree.js';
import { MATERIALS } from '../render/art.js';
import { triangulate, polyCentroid } from './geometry.js';
import { attach } from './mechanics.js';
import { beginAttempt, endReplay } from './replay.js';
import { trackEvent, currentLevelRef } from '../net/tracking.js';
import { recordPlay } from './progress.js';
import { updateHud } from '../ui/hud.js';

// spinner: any pinned dynamic shape (driven by a motor or swinging free). Its
// shape colliders join GROUPS.spinner so they pass through fixed polys + walls.
function isSpinner(def){
  return def.body==='dynamic' && !!def.pin;
}
// collision group for a designer poly/ball shape: spinners phase through fixed
// polys + boundary walls; fixed polys carry the `phase` bit; else world.
function shapeGroup(def, isPoly){
  if(isSpinner(def)) return GROUPS.spinner;
  if(isPoly && def.body!=='dynamic' && def.body!=='kinematic') return GROUPS.phase;
  return GROUPS.world;
}

export function makeWorld(){
  G.world = new RAPIER.World({x:0, y:P.gravity});
  G.world.timestep = DT;
  G.wallColliders = [];
  const wall = (x,y,hw,hh,mat,bound)=>{
    const M = mat && MATERIALS[mat];
    const b = G.world.createRigidBody(RAPIER.RigidBodyDesc.fixed().setTranslation(x,y));
    const desc = RAPIER.ColliderDesc.cuboid(hw,hh)
      .setCollisionGroups(bound ? GROUPS.phase : GROUPS.world)
      .setRestitution(M ? M.restitution : P.restitution)
      .setFriction(M ? M.friction : P.floorFriction)
      .setFrictionCombineRule(M && M.fRule==='min'
        ? RAPIER.CoefficientCombineRule.Min : RAPIER.CoefficientCombineRule.Max);
    if(M && M.rRule==='max') desc.setRestitutionCombineRule(RAPIER.CoefficientCombineRule.Max);
    const c = G.world.createCollider(desc, b);
    G.wallColliders.push({col:c, mat: M ? mat : null});   // material blocks follow their own sliders
  };
  const t = 0.5;
  if(G.gameMode==='endless'){
    // width is lvlW (fly mode widens it); the sky is open, walls run 1000 m up
    wall(G.lvlW/2, baseMY+t, G.lvlW/2, t, null, true);      // floor only
    if(G.endlessKind==='fly'){
      // fly mode: half-screen-thick side walls — the playable shaft is inset
      // so the camera never clamps and the axolotl never drifts off-centre
      const p = FLY.WALL_PAD;
      wall(p/2, baseMY-500, p/2, 501, null, true);            // left wall
      wall(G.lvlW-p/2, baseMY-500, p/2, 501, null, true);     // right wall
    } else {
      wall(-t, baseMY-500, t, 501, null, true);           // left wall
      wall(G.lvlW+t, baseMY-500, t, 501, null, true);       // right wall
    }
  } else {
    wall(G.lvlW/2, -t, G.lvlW/2, t, null, true);          // top
    wall(G.lvlW/2, G.lvlH+t, G.lvlW/2, t, null, true);      // bottom
    wall(-t, G.lvlH/2, t, G.lvlH/2, null, true);          // left
    wall(G.lvlW+t, G.lvlH/2, t, G.lvlH/2, null, true);      // right
    for(const b of G.blocks) wall(b.x, b.y, b.hw, b.hh, b.mat);
  }

  // designer polygons: any shape, any material, static/dynamic/kinematic
  G.polyBodies = [];
  for(const pl of G.polys){
    if(!pl.verts || pl.verts.length < 3) continue;
    const M = MATERIALS[pl.mat] || MATERIALS.stone;
    const c = polyCentroid(pl.verts);
    const local = pl.verts.map(p=>({x:p.x-c.x, y:p.y-c.y}));
    const bd = pl.body==='dynamic'   ? RAPIER.RigidBodyDesc.dynamic().setLinearDamping(0.05).setAngularDamping(0.2)
             : pl.body==='kinematic' ? RAPIER.RigidBodyDesc.kinematicPositionBased()
             : RAPIER.RigidBodyDesc.fixed();
    bd.setTranslation(c.x, c.y);
    const body = G.world.createRigidBody(bd);
    const grp = shapeGroup(pl, true);
    for(const tri of triangulate(local)){
      const desc = RAPIER.ColliderDesc.triangle(tri[0], tri[1], tri[2])
        .setCollisionGroups(grp)
        .setRestitution(M.restitution)
        .setFriction(M.friction)
        .setDensity(M.density || 1)
        .setFrictionCombineRule(M.fRule==='min'
          ? RAPIER.CoefficientCombineRule.Min : RAPIER.CoefficientCombineRule.Max);
      if(M.rRule==='max') desc.setRestitutionCombineRule(RAPIER.CoefficientCombineRule.Max);
      G.world.createCollider(desc, body);
    }
    G.polyBodies.push({body, def:pl, local, base:c});
  }

  // material balls: circles that follow the polygon conventions — any
  // material, static/dynamic/kinematic, patrols, spinner pins
  G.ballBodies = [];
  for(const bl of G.balls) G.ballBodies.push(makeBallBody(bl));

  // spinner pins: a dynamic shape with a `pin` is bolted to that fixed world
  // point by a revolute joint — it swings/spins freely about the pin, or is
  // driven at a constant rate when a motor is set (speed in turns/s).
  // With an `att` attachment point, a rigid invisible arm links pin→att and
  // the shape hangs from a second revolute joint at att (Ferris-wheel style);
  // each joint is independently free or driven (def.motor / def.attMotor).
  const pinJoint = (body, base, def)=>{
    const pin = def.pin;
    const motor = (def.motor && def.motor.speed) ? def.motor : null;
    const att = def.att && Math.hypot(def.att.x-pin.x, def.att.y-pin.y) > 1e-6 ? def.att : null;
    const attMotor = (att && def.attMotor && def.attMotor.speed) ? def.attMotor : null;
    const anchor = G.world.createRigidBody(
      RAPIER.RigidBodyDesc.fixed().setTranslation(pin.x, pin.y));
    if(!att){
      const jd = RAPIER.JointData.revolute({x:0, y:0}, {x:pin.x-base.x, y:pin.y-base.y});
      const j = G.world.createImpulseJoint(jd, anchor, body, true);
      if(motor){
        j.configureMotorVelocity(motor.speed*Math.PI*2, 30);
        body.setGravityScale(0, true);   // driven spinners don't sag — uniform speed at any size
      } else {
        // free pendulums keep their energy: damping would bleed the swing
        // (linear damping too — the COM of a swinging body has linear velocity)
        body.setLinearDamping(0);
        body.setAngularDamping(0);
      }
      return;
    }
    // the arm: a light rigid link that collides with nothing — only the two
    // joints make it matter. Weightless so the shape alone sets the swing.
    const dx = att.x-pin.x, dy = att.y-pin.y;
    const arm = G.world.createRigidBody(RAPIER.RigidBodyDesc.dynamic()
      .setTranslation(pin.x, pin.y).setGravityScale(0));
    G.world.createCollider(RAPIER.ColliderDesc.capsule(Math.hypot(dx,dy)/2, 0.05)
      .setTranslation(dx/2, dy/2).setRotation(Math.atan2(dy, dx) - Math.PI/2)
      .setCollisionGroups(0), arm);
    const fullyDriven = motor && attMotor;
    const j1 = G.world.createImpulseJoint(
      RAPIER.JointData.revolute({x:0, y:0}, {x:0, y:0}), anchor, arm, true);
    // a motor that still carries gravity load (the other joint hangs free)
    // needs far more authority than 30 or big shapes stall it short of the top
    if(motor) j1.configureMotorVelocity(motor.speed*Math.PI*2, fullyDriven ? 30 : 2000);
    const j2 = G.world.createImpulseJoint(
      RAPIER.JointData.revolute({x:dx, y:dy}, {x:att.x-base.x, y:att.y-base.y}), arm, body, true);
    if(attMotor) j2.configureMotorVelocity(attMotor.speed*Math.PI*2, fullyDriven ? 30 : 2000);
    if(fullyDriven) body.setGravityScale(0, true);   // both joints driven → uniform motion
    body.setLinearDamping(0);    // any free joint in the chain keeps its swing energy
    body.setAngularDamping(0);
  };
  for(const pb of G.polyBodies)
    if(pb.def.body==='dynamic' && pb.def.pin) pinJoint(pb.body, pb.base, pb.def);
  for(const bb of G.ballBodies)
    if(bb.def.body==='dynamic' && bb.def.pin) pinJoint(bb.body, bb.base, bb.def);

  // enemy balls: dynamic circles, tuned per kind (behaviours in enemies.js).
  // Ghosts float (no gravity) and collide with nothing — they pass through
  // walls and the player alike; the kill check is distance-based anyway.
  // Jumpers get heavy damping so they sit and wait instead of rolling off.
  G.circleBodies = [];
  for(const cd of G.circles) G.circleBodies.push(makeCircleBody(cd));

  // wood pegs get an enemy-only collider so rolling balls can be blocked,
  // parked on, or ramped by them (endless mode has no enemies — skip)
  G.pegBodies = [];
  if(G.gameMode!=='endless'){
    for(const p of G.pegs){
      if(p.type!=='wood') continue;
      const bd = (p.patrol ? RAPIER.RigidBodyDesc.kinematicPositionBased()
                           : RAPIER.RigidBodyDesc.fixed()).setTranslation(p.x, p.y);
      const body = G.world.createRigidBody(bd);
      G.world.createCollider(RAPIER.ColliderDesc.ball(0.2)
        .setCollisionGroups(GROUPS.peg)
        .setFriction(0.9).setRestitution(0.3), body);
      G.pegBodies.push({peg:p, body});
    }
  }

  // the axolotl starts hanging BELOW its apple (gravity is +y = down)
  const start = G.pegs[0];
  const bd = RAPIER.RigidBodyDesc.dynamic()
    .setTranslation(start.x, start.y + P.hang)
    .setLinearDamping(P.ropeDamp)
    .setAngularDamping(P.rollResist);
  G.head = G.world.createRigidBody(bd);
  G.headCollider = G.world.createCollider(
    RAPIER.ColliderDesc.ball(P.headRadius).setCollisionGroups(GROUPS.world)
      .setRestitution(P.restitution).setFriction(P.friction), G.head);
}

// physics body for one material-ball def. Shared by makeWorld and the endless
// fly generator, which keeps spawning hazards while the world is live; the
// `spawned` mark is what tells spawnGenerated a def already has its body.
function makeBallBody(bl){
  const M = MATERIALS[bl.mat] || MATERIALS.stone;
  const bd = bl.body==='dynamic'   ? RAPIER.RigidBodyDesc.dynamic().setLinearDamping(0.05).setAngularDamping(0.2)
           : bl.body==='kinematic' ? RAPIER.RigidBodyDesc.kinematicPositionBased()
           : RAPIER.RigidBodyDesc.fixed();
  bd.setTranslation(bl.x, bl.y);
  const body = G.world.createRigidBody(bd);
  const desc = RAPIER.ColliderDesc.ball(bl.r || 0.6)
    .setCollisionGroups(shapeGroup(bl, false))
    .setRestitution(M.restitution)
    .setFriction(M.friction)
    .setDensity(M.density || 1)
    .setFrictionCombineRule(M.fRule==='min'
      ? RAPIER.CoefficientCombineRule.Min : RAPIER.CoefficientCombineRule.Max);
  if(M.rRule==='max') desc.setRestitutionCombineRule(RAPIER.CoefficientCombineRule.Max);
  G.world.createCollider(desc, body);
  bl.spawned = true;
  return {body, def:bl, base:{x:bl.x, y:bl.y}, portLock:null};
}

// physics body for one enemy-ball def (see makeBallBody on why it's shared)
function makeCircleBody(cd){
  const kind = cd.kind || 'passive';
  const bd = RAPIER.RigidBodyDesc.dynamic().setTranslation(cd.x, cd.y);
  if(kind==='ghost') bd.setGravityScale(0);
  else bd.setLinearDamping(kind==='jumper' ? 0.2 : 0.05)
         .setAngularDamping(kind==='jumper' ? 2.0 : 0.05);
  const body = G.world.createRigidBody(bd);
  G.world.createCollider(RAPIER.ColliderDesc.ball(cd.r || 0.45)
    .setCollisionGroups(kind==='ghost' ? 0 : GROUPS.enemy)
    .setRestitution(0.35).setFriction(1.1).setDensity(1.3), body);
  cd.spawned = true;
  return {body, def:cd, portLock:null, jump:null};
}

// endless fly spawns enemies mid-run: any def the generator added after
// makeWorld built the world gets its body here. (reset's pre-world generation
// pass is covered by makeWorld itself, which marks every def it builds.)
export function spawnGenerated(){
  for(const cd of G.circles) if(!cd.spawned) G.circleBodies.push(makeCircleBody(cd));
  for(const bl of G.balls) if(!bl.spawned) G.ballBodies.push(makeBallBody(bl));
}

export function genPegsUpTo(yLimit){
  while(G.genY > yLimit){
    // dense at the start, thinning out over the first ~60 m of climb
    const h = Math.max(0, START.y - G.genY);      // meters above the start apple
    const sparse = Math.min(h/60, 1);           // 0 → 1 difficulty ramp
    const n = Math.random() < 0.8 - sparse*0.6 ? 2 : 1;
    for(let i=0;i<n;i++){
      // most pegs are apples (one shot, then they fall); some are wood
      // stubs that stay put forever, and a few are wind apples that
      // recharge the tap-puff
      const roll = Math.random();
      const p = {x:1.5+Math.random()*(G.lvlW-3), y:G.genY+(Math.random()-0.5), lit:false,
                 type: roll<0.15 ? 'wood' : roll<0.24 ? 'wind' : 'apple'};
      G.pegs.push(p);
      G.branches.push(Tree.makeBranch(p, G.TRUNKS));
    }
    G.genY -= 1.2 + sparse*2.2 + Math.random()*(0.8 + sparse*1.4);
  }
}

// Fly mode: warm up with a stretch of blue coins and no danger, then spawn spike
// rows with a gap to thread (hugging a wall or floating mid-shaft) and a coin
// trail up the gap; past ENEMY_START some rows also get a ghost or a sweeping
// thorn sentry. Everything here is driven by the FLY constants up top. genY
// climbs upward (decreasing); h is metres climbed above the start. This runs
// incrementally as the player climbs (loop.js calls it just ahead of the
// camera), so the world is only ever generated a screen or so at a time.
export function genFlyUpTo(yLimit){
  const x0 = FLY.WALL_PAD, x1 = G.lvlW - FLY.WALL_PAD;   // playable shaft edges
  const playW = x1 - x0;
  while(G.genY > yLimit){
    const h = Math.max(0, START.y - G.genY);
    // --- warm-up zone: blue coins only, so the player learns to fly first ---
    if(h < FLY.SAFE_HEIGHT){
      const cx = x0 + 1 + Math.random()*(playW - 2);
      G.coins.push({x:cx, y:G.genY, type:'wind', base:{x:cx, y:G.genY}, dead:false, fade:0, vy:0});
      G.genY -= FLY.SAFE_COIN_GAP;
      continue;
    }
    // --- danger zone: difficulty ramps over DIFF_RAMP metres past the warm-up ---
    const diff = Math.min((h - FLY.SAFE_HEIGHT) / FLY.DIFF_RAMP, 1);
    const y = G.genY;
    const gap = FLY.GAP - (FLY.GAP - FLY.GAP_MIN)*diff;
    // where the gap sits: hugging a wall (classic) or floating mid-shaft
    const gc = Math.random() < FLY.MID_CHANCE
      ? x0 + gap/2 + Math.random()*(playW - gap)
      : (Math.random() < 0.5 ? x0 + gap/2 : x1 - gap/2);
    const hh = 0.3 + Math.random()*0.3;
    // spike blocks fill the row either side of the gap (a wall-hugging gap
    // leaves one side empty); at most one slides toward the gap — never
    // sealing it fully
    const moving = Math.random() < FLY.MOVE_CHANCE + FLY.MOVE_RAMP*diff;
    const amp = gap * FLY.MOVE_AMP;
    const sides = [];
    const lw = (gc - gap/2) - x0;                   // left block width
    if(lw > 0.1) sides.push({cx: x0 + lw/2, hw: lw/2, dir: 1});
    const rw = x1 - (gc + gap/2);                   // right block width
    if(rw > 0.1) sides.push({cx: x1 - rw/2, hw: rw/2, dir: -1});
    const mover = moving && sides.length ? Math.floor(Math.random()*sides.length) : -1;
    sides.forEach((sd, i)=>{
      const patrol = i===mover
        ? {pts:[{dx: sd.dir*amp, dy:0}], speed: 0.8 + diff*1.4, loop:false}
        : null;
      G.spikes.push({x:sd.cx, y, hw:sd.hw, hh, base:{x:sd.cx, y}, patrol});
    });
    // a trail of (mostly blue) coins runs up through the gap
    for(let k=0; k<FLY.COINS_PER_ROW; k++){
      const cy = y - 0.15 - k*FLY.COIN_SPACING;
      const mid = k === (FLY.COINS_PER_ROW>>1);
      G.coins.push({x:gc, y:cy, type: (mid && Math.random()<FLY.RED_CHANCE) ? 'red' : 'wind',
        base:{x:gc, y:cy}, dead:false, fade:0, vy:0});
    }
    const step = FLY.ROW_GAP + Math.random()*FLY.ROW_GAP_RAND - diff*FLY.ROW_TIGHTEN;
    // sometimes a lone red floats out in the open between rows — a detour
    if(Math.random() < FLY.RED_BONUS){
      const bx = x0 + 0.8 + Math.random()*(playW - 1.6);
      const by = y - step*0.5;
      G.coins.push({x:bx, y:by, type:'red', base:{x:bx, y:by}, dead:false, fade:0, vy:0});
    }
    // --- enemies, past ENEMY_START: ghosts drift in through the walls; thorn
    // sentries sweep the shaft just below the next row. Their bodies are made
    // by spawnGenerated (mid-run) or makeWorld (the pre-world pass in reset).
    if(h > FLY.SAFE_HEIGHT + FLY.ENEMY_START){
      if(Math.random() < FLY.GHOST_CHANCE + FLY.GHOST_RAMP*diff
         && G.circles.length < FLY.GHOST_MAX){
        const gx = Math.random() < 0.5 ? x0 - 1 : x1 + 1;   // emerges from a wall
        G.circles.push({x:gx, y: y - 2, r:0.4, kind:'ghost'});
      }
      if(Math.random() < FLY.SENTRY_CHANCE + FLY.SENTRY_RAMP*diff){
        const r = 0.42, sweep = playW - 2*r - 0.4;
        const fromLeft = Math.random() < 0.5;               // vary the phase a little
        G.balls.push({x: fromLeft ? x0 + r + 0.2 : x1 - r - 0.2, y: y - step + 1.0,
          r, mat:'thorns', body:'kinematic',
          patrol:{pts:[{dx: fromLeft ? sweep : -sweep, dy:0}],
                  speed: 1.0 + diff*1.2 + Math.random()*0.6, loop:false}});
      }
    }
    G.genY -= step;
  }
}

export function reset(){
  // every attempt starts at tick 0 so the sim is a pure function of the level
  // plus per-tick input: patrol phases always begin from the rest pose (they
  // used to carry the phase of wall-time-since-load across resets), and replay
  // event stamps share the same origin
  G.ticks = 0;
  beginAttempt();   // arm the input recorder (levels mode; no-op during replay)
  G.spikes = [];
  G.spikeBase = baseMY;        // ground thorns start at the floor (rise in fling)
  G.shots = 0; G.windsSent = 0; G.startT = performance.now();   // per-attempt stats for the win screen
  if(G.gameMode==='endless'){
    const fly = G.endlessKind==='fly';
    // fly mode widens the shaft (and scrolls horizontally to follow the player)
    G.lvlW = fly ? baseMX*FLY.WIDTH_MULT : baseMX;
    G.lvlH = baseMY; G.TRUNKS = trunksFor(G.lvlW);
    // every endless run climbs a different biome (style only)
    const bk = Object.keys(BIOMES);
    G.biome = bk[Math.floor(Math.random()*bk.length)];
    // fling starts on an apple; fly starts on a neutral wood ledge (no scoring),
    // centred in the wider shaft
    G.pegs = [{...START, x: fly ? G.lvlW/2 : START.x, lit:false, type: fly ? 'wood' : undefined}];
    G.exit = null; G.blocks = []; G.polys = []; G.balls = []; G.circles = []; G.portals = []; G.coins = []; G.texts = []; G.redCoinTotal = 0;
    G.branches = [Tree.makeBranch(G.pegs[0], G.TRUNKS)];
    G.genY = START.y - 2.5;
    G.baseY = START.y + P.hang; G.minY = G.baseY; G.lastShownH = -1;
    if(fly) genFlyUpTo(-15); else genPegsUpTo(-15);
    G.apples = 0;
    G.camY = G.camTarget = camClampY(0, G.lvlH);
    // frame horizontally on the start (0 for the single-screen fling shaft)
    G.camX = G.camTargetX = camClampX(G.pegs[0].x - mx()/2, G.lvlW);
  } else {
    G.level = Math.min(G.level, ALL().length-1);
    const L = G.testing ? G.testLevel : (G.communityLevel ? G.communityLevel.data : ALL()[G.level]);
    // campaign is fetched async — nothing to play yet (offline or still loading)
    if(!L){
      G.pegs = [{...START, lit:false}]; G.exit = null;
      G.blocks = []; G.polys = []; G.balls = []; G.circles = []; G.portals = []; G.coins = []; G.texts = []; G.redCoinTotal = 0;
      G.lvlW = baseMX; G.lvlH = baseMY; G.TRUNKS = [baseMX/2]; G.biome = 'orchard';
      G.branches = [Tree.makeBranch(G.pegs[0], G.TRUNKS)];
      G.camX = G.camTargetX = 0; G.camY = G.camTarget = 0;
      makeWorld(); G.pegs[0].lit = true; attach(G.pegs[0], true);
      G.cooldown = 0; G.stallFrames = 0; G.aim = null; G.aimPrev = null; G.headLock.p = null;
      G.autoPlan = null; G.autoWait = -1; G.autoPuffAt = 0; G.trail = []; G.particles = []; G.winds = []; G.shards = []; G.rings = []; G.puffs = 0;
      G.outro = null;
      updateHud();
      document.getElementById('msg').style.display = 'none';
      return;
    }
    G.lvlW = L.w || baseMX; G.lvlH = L.h || baseMY;
    G.TRUNKS = L.trunks || [G.lvlW/2];
    G.biome = L.biome || 'orchard';
    G.pegs = L.pegs.map(p=>({...p, lit:false, base:{x:p.x, y:p.y}}));
    G.exit = L.exit;
    G.blocks = L.blocks || [];
    G.polys = L.polys || [];
    G.balls = (L.balls || []).map(b=>({...b}));
    G.circles = (L.circles || []).map(c=>({...c}));
    G.portals = (L.portals || []).map(q=>({a:{...q.a}, b:{...q.b}}));
    G.coins = (L.coins || []).map(c=>({x:c.x, y:c.y, type: c.type==='wind' ? 'wind' : 'red',
      patrol:c.patrol, base:{x:c.x, y:c.y}, dead:false, fade:0, vy:0}));
    G.texts = L.texts || [];
    G.redCoinTotal = G.coins.filter(c=>c.type==='red').length;
    // patrolling pegs float free — a tree branch can't follow them
    G.branches = G.pegs.filter(p=>!p.patrol).map(p=>Tree.makeBranch(p, G.TRUNKS));
    // open framed on the start apple, clamped inside the level
    G.camX = G.camTargetX = camClampX(G.pegs[0].x - mx()/2, G.lvlW);
    G.camY = G.camTarget  = camClampY(G.pegs[0].y + P.hang - my()*0.5, G.lvlH);
  }
  makeWorld();
  G.pegs[0].lit = true;
  attach(G.pegs[0], true);
  G.cooldown = 0; G.stallFrames = 0; G.aim = null; G.aimPrev = null; G.headLock.p = null;
  G.autoPlan = null; G.autoWait = -1; G.autoPuffAt = 0;
  G.trail = []; G.particles = []; G.winds = [];
  G.shards = []; G.rings = [];
  G.puffs = 0;
  G.outro = null;
  G.camParked = false;                 // a fresh attempt re-centres on the axolotl
  updateHud();
  document.getElementById('msg').style.display = 'none';
}

// explicit restart (button / R key): records a 'reset' outcome for the attempt
export function manualReset(){
  if(G.replaying){ endReplay(); reset(); return; }   // just bail out of the replay
  trackEvent('reset', {timeMs: performance.now() - G.startT,
                       stats: {apples: G.apples, shots: G.shots, winds: G.windsSent}});
  recordPlay(currentLevelRef());   // an abandoned attempt still marks it "played"
  reset();
}
