// Fixed-timestep simulation driven by requestAnimationFrame. The sim
// NEVER pauses: dragging, panning, placing, zooming all happen against a
// world that keeps stepping; Play only changes what the ship parts are. A
// long frame is capped to maxStepsPerFrame so a hitch slows the world
// rather than freezing the tab.
import { CONFIG } from './gameConfig.js';
import { G } from './state.js';
import { tickObjectDrag, tickReap, tickRememberPositions } from './sim/objects.js';
import { tickComponents, settleComponents } from './sim/components.js';
import { tickShip, settleShip } from './sim/ship.js';
import { tickParticles } from './sim/particles.js';
import { tickCamera } from './camera.js';
import { render } from './render/draw.js';
import { refreshHud } from './ui/hud.js';
import { refreshInspector } from './ui/inspector.js';
import { tickLevel } from './level.js';
import { refreshResults } from './ui/results.js';
import { cv } from './core.js';

const DT = CONFIG.physics.dt;

export function tick() {
  tickObjectDrag(DT);      // steer the held shape toward the cursor
  tickShip(DT);            // keyboard -> wheel motors
  tickComponents(DT);      // sync kinematic poses + run level-piece effects (on shapes and the ship)
  tickRememberPositions();
  G.world.step();
  settleComponents();      // hinged pieces: read back where the physics put them
  settleShip();            // part tiles follow their bodies
  tickReap();
  tickParticles(DT);
  tickCamera(DT);          // the view rides the vehicle while playing
  tickLevel(DT);           // a job's verdict: flag reached, or machine lost
  G.time += DT; G.ticks++;
}

let acc = 0, last = performance.now();

function frame(now) {
  acc += Math.min((now - last) / 1000, 0.25);
  last = now;
  let steps = 0;
  while (acc >= DT && steps < CONFIG.physics.maxStepsPerFrame) { tick(); acc -= DT; steps++; }
  if (steps === CONFIG.physics.maxStepsPerFrame) acc = 0;   // drop the backlog, never spiral
  render();
  refreshHud();
  refreshInspector();
  refreshResults();
  cv.className = G.pointer.panning ? 'panning' : G.pointer.drag ? 'grabbing' : G.pointer.hover ? 'grab' : '';
  requestAnimationFrame(frame);
}

export function startLoop() {
  last = performance.now();
  requestAnimationFrame(frame);
}
