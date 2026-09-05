// Fixed-timestep simulation driven by requestAnimationFrame. The sim
// NEVER pauses: dragging, panning, placing, zooming all happen against a
// world that keeps stepping. A long frame is capped to maxStepsPerFrame so
// a hitch slows the world rather than freezing the tab.
import { CONFIG } from './gameConfig.js';
import { G } from './state.js';
import { tickObjectDrag, tickReap, tickRememberPositions } from './sim/objects.js';
import { tickSatellite } from './sim/satellite.js';
import { tickRings } from './sim/rings.js';
import { tickShips } from './sim/ships.js';
import { tickComponents, settleComponents } from './sim/components.js';
import { tickBins } from './sim/bins.js';
import { tickParticles } from './sim/particles.js';
import { render } from './render/draw.js';
import { refreshHud } from './ui/hud.js';
import { refreshPalette } from './ui/palette.js';
import { refreshInspector } from './ui/inspector.js';
import { cv } from './core.js';

const DT = CONFIG.physics.dt;

export function tick() {
  tickSatellite();         // drift around its home point
  tickRings(DT);           // belts refill
  tickShips(DT);           // ferry asteroids; unloading drops new objects
  tickObjectDrag(DT);      // steer the held object toward the cursor
  tickComponents(DT);      // sync kinematic poses + run component effects
  tickRememberPositions();
  G.world.step();
  settleComponents();      // hinged components: read back where the physics put them
  tickBins(DT);
  tickReap();
  tickParticles(DT);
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
  refreshPalette();
  refreshInspector();
  cv.className = G.pointer.panning ? 'panning' : G.pointer.drag ? 'grabbing' : G.pointer.hover ? 'grab' : '';
  requestAnimationFrame(frame);
}

export function startLoop() {
  last = performance.now();
  requestAnimationFrame(frame);
}
