// The simulation: a Rapier world built from a level, advanced one fixed tick
// at a time by a single input, dir ∈ {-1, 0, 1} (A, nothing, D).
//
// It is deliberately a pure function of (level, inputs): no clocks, no
// randomness. The game, the replay player and the solver all drive this same
// object, so a replay is just the list of inputs, and a solution the solver
// finds is a run you can watch.
//
// Every piece kind builds its own bodies and runtime (see pieces/index.js);
// this file only owns the ball, the goal and the order of a tick:
//   pre (forces on the ball) → step (A/D drives pieces) → world.step → post
//   (hazards) → win / lost.
import { PX, GRAVITY, BALL_R, GOAL_R, lostBox, SLIDE_RATE, substepsFor } from './core.js';
import { DRAW_ORDER } from './pieces/index.js';
import { routeLength, routeAt, routeStep, m, MOSS_GRIP, MOSS_DRAG } from './pieces/common.js';

export function createSim(R, lvl, opts = {}) {
  const N = opts.substeps ?? substepsFor(lvl);
  let world = new R.World({ x: 0, y: GRAVITY });
  const LOST = lostBox(lvl.size ?? { w: 900, h: 460 });
  const queue = new R.EventQueue(true);
  const tags = new Map(); // collider handle → event name ('spring', 'bump')

  const ballBody = world.createRigidBody(
    R.RigidBodyDesc.dynamic().setTranslation(m(lvl.ball.x), m(lvl.ball.y)).setCcdEnabled(true).setCanSleep(false),
  );
  const ballH = ballBody.handle;
  const ballC = world.createCollider(R.ColliderDesc.ball(m(BALL_R)).setFriction(0.9), ballBody).handle;

  // pieces: [{kind, i, rt}] in draw order, so runtimes run in a stable order
  const pieces = [];
  for (const kind of DRAW_ORDER)
    lvl[kind.list].forEach((o, i) => {
      const rt = kind.build({ R, world, o, tag: (h, ev) => tags.set(h, ev) });
      if (rt) pieces.push({ kind: kind.key, list: kind.list, i, rt });
    });

  // Kinematic bodies (spinners, flippers, blocks...). Each tick a piece sets
  // where its body should be at the end of the tick; with substeps the world
  // steps N times in between, moving each body a fraction of the way, so a
  // fast spinner's tip never jumps more than 1/N of its per-tick travel.
  const kin = [];
  world.forEachRigidBody((b) => { if (b.isKinematic()) kin.push(b.handle); });

  // the goal can travel along a route like a block
  const g = lvl.goal, gL = g.path ? routeLength(g) : 0;

  // Everything outside Rapier that a tick depends on. Plain data, so a
  // snapshot is just this plus Rapier's own bytes.
  let s = {
    tick: 0,
    status: 'running', // running | won | lost
    goalD: g.path ? g.start * gL : 0,
    p: pieces.map((pc) => structuredClone(pc.rt.state ?? {})),
  };

  const W = {
    get world() { return world; },
    ballBody: () => world.getRigidBody(ballH),
    ballCollider: () => world.getCollider(ballC),
    ball: { x: 0, y: 0 },
  };
  const readBall = () => {
    const t = world.getRigidBody(ballH).translation();
    W.ball = { x: t.x * PX, y: t.y * PX };
    return W.ball;
  };

  const sim = {
    events: [], // what happened during the last tick ('spring', 'bump'), for sound

    get tick() { return s.tick; },
    get status() { return s.status; },

    step(dir) {
      sim.events.length = 0;
      if (s.status !== 'running') return;
      readBall();
      pieces.forEach((pc, k) => pc.rt.pre?.(W, s.p[k], dir));
      const from = N > 1 ? kin.map((h) => { const b = world.getRigidBody(h); return [b.translation(), b.rotation()]; }) : null;
      pieces.forEach((pc, k) => pc.rt.step?.(W, s.p[k], dir));
      if (gL && dir) s.goalD = routeStep(g, gL, s.goalD, dir, SLIDE_RATE);
      world.timestep = 1 / (60 * N);
      const to = N > 1 ? kin.map((h) => { const b = world.getRigidBody(h); return [b.nextTranslation(), b.nextRotation()]; }) : null;
      for (let k = 1; k <= N; k++) {
        if (N > 1)
          kin.forEach((h, j) => {
            const b = world.getRigidBody(h), [t0, r0] = from[j], [t1, r1] = to[j], f = k / N;
            let dr = r1 - r0;
            dr -= Math.round(dr / (2 * Math.PI)) * 2 * Math.PI;
            b.setNextKinematicTranslation({ x: t0.x + (t1.x - t0.x) * f, y: t0.y + (t1.y - t0.y) * f });
            b.setNextKinematicRotation(r0 + dr * f);
          });
        world.step(queue);
        queue.drainCollisionEvents((a, b, started) => {
          if (!started) return;
          const ev = tags.get(a) ?? tags.get(b);
          if (ev && !sim.events.includes(ev)) sim.events.push(ev);
        });
      }
      // moss: a rolling ball doesn't slip, so grip alone changes nothing; moss slows it instead
      {
        const bc = world.getCollider(ballC);
        let onMoss = false;
        world.contactPairsWith(bc, (c2) => {
          if (onMoss || c2.friction() !== MOSS_GRIP) return;
          world.contactPair(bc, c2, (man) => { if (man.numContacts() > 0) onMoss = true; });
        });
        if (onMoss) {
          const b = world.getRigidBody(ballH), v = b.linvel();
          b.setLinvel({ x: v.x * MOSS_DRAG, y: v.y * MOSS_DRAG }, true);
          b.setAngvel(b.angvel() * MOSS_DRAG, true);
        }
      }
      s.tick++;
      const p = readBall();
      const gp = sim.goal();
      if (Math.hypot(p.x - gp.x, p.y - gp.y) < GOAL_R) { s.status = 'won'; return; }
      if (p.y > LOST.bottom || p.x < LOST.left || p.x > LOST.right) { s.status = 'lost'; return; }
      for (let k = 0; k < pieces.length; k++)
        if (pieces[k].rt.post?.(W, s.p[k]) === 'lost') { s.status = 'lost'; sim.events.push('hazard'); return; }
    },

    // a: how far the ball has turned (radians), so it can be drawn rolling
    ball() {
      const b = world.getRigidBody(ballH), t = b.translation();
      return { x: t.x * PX, y: t.y * PX, a: b.rotation() };
    },
    ballVel() {
      const v = world.getRigidBody(ballH).linvel();
      return { x: v.x * PX, y: v.y * PX };
    },
    goal() { return gL ? routeAt(g, s.goalD) : { x: g.x, y: g.y }; },

    // everything the renderer needs: {ball, goal, pieces: {list: [pose]}}
    poses() {
      const out = { ball: sim.ball(), goal: sim.goal(), pieces: {} };
      pieces.forEach((pc, k) => ((out.pieces[pc.list] ??= [])[pc.i] = pc.rt.pose(W, s.p[k])));
      return out;
    },
    // a coarse fingerprint of the moving state, for the solver's dedup
    key() {
      const b = sim.ball(), v = sim.ballVel();
      const out = [Math.round(b.x / 10), Math.round(b.y / 10), Math.round(v.x / 80), Math.round(v.y / 80)];
      if (gL) out.push(Math.round(s.goalD / 12));
      pieces.forEach((pc, k) => pc.rt.key?.(s.p[k], out, W));
      return out.join(',');
    },

    snapshot() {
      return { bytes: world.takeSnapshot(), s: structuredClone(s) };
    },
    restore(snap) {
      world.free();
      world = R.World.restoreSnapshot(snap.bytes);
      s = structuredClone(snap.s);
    },
    free() { world.free(); queue.free(); },
  };
  return sim;
}

// Run a whole input list headlessly; returns the final status and tick.
export function runInputs(R, lvl, inputs) {
  const sim = createSim(R, lvl);
  for (const dir of inputs) {
    sim.step(dir);
    if (sim.status !== 'running') break;
  }
  const out = { status: sim.status, tick: sim.tick };
  sim.free();
  return out;
}

// Replays are stored run-length encoded: [[dir, ticks], ...].
export function rle(inputs) {
  const out = [];
  for (const d of inputs) {
    const last = out.at(-1);
    if (last && last[0] === d) last[1]++;
    else out.push([d, 1]);
  }
  return out;
}
export function unrle(runs) {
  const out = [];
  for (const [d, n] of runs) for (let i = 0; i < n; i++) out.push(d);
  return out;
}
