// Fixed-timestep simulation driven by requestAnimationFrame. The sim NEVER
// pauses: dragging, placing, turning, panning, zooming all happen against a
// world that keeps stepping. G.speed steps the world more than once per
// real step (the 2× button). A long frame is capped so a hitch slows the
// world rather than freezing the tab.
import { CONFIG } from './gameConfig.js';
import { G } from './state.js';
import { tickReap, tickRememberPositions } from './sim/objects.js';
import { tickComponents, settleComponents } from './sim/components.js';
import { tickBoard } from './sim/board.js';
import { tickWaves } from './sim/waves.js';
import { tickEconomy } from './sim/economy.js';
import { tickParticles } from './sim/particles.js';
import { render } from './render/draw.js';
import { refreshHud } from './ui/hud.js';
import { refreshInspector } from './ui/inspector.js';
import { refreshPalette } from './ui/palette.js';
import { cv } from './core.js';

const DT = CONFIG.physics.dt;

export function tick() {
  tickWaves(DT);           // the spout drops balls
  tickComponents(DT);      // sync kinematic poses + run piece effects
  tickRememberPositions();
  G.world.step();
  settleComponents();      // hinged pieces: read back where the physics put them
  tickBoard(DT);           // pegs on/off under pieces; balls that reached the vault
  tickReap();
  tickEconomy(DT);
  tickParticles(DT);
  G.time += DT; G.ticks++;
}

let acc = 0, last = performance.now();

function frame(now) {
  acc += Math.min((now - last) / 1000, 0.25);
  last = now;
  let steps = 0;
  const cap = CONFIG.physics.maxStepsPerFrame * G.speed;
  while (acc >= DT && steps < cap) { for (let i = 0; i < G.speed; i++) tick(); acc -= DT; steps++; }
  if (steps >= cap) acc = 0;   // drop the backlog, never spiral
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
