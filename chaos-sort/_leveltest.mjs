// Headless check of the jobs: every level parses, has a bench and a flag,
// and its reference solution (levels.js: `solution`) actually reaches the
// flag when built on the bench and driven by the scripted keys. No canvas,
// no DOM: just enough of `window`/`document` for core.js to import.
//   node _leveltest.mjs            all levels
//   node _leveltest.mjs the-gap    one level, with a position trace
import './_domstub.mjs';   // imports are hoisted: the stubs must be a module of their own
import RAPIER from '@dimforge/rapier2d-compat';
import './src/registry/objects.js';
import './src/registry/components.js';
import './src/registry/parts.js';
import './src/registry/hazards.js';
import { G } from './src/state.js';
import { initWorld } from './src/sim/world.js';
import { tickComponents, settleComponents } from './src/sim/components.js';
import { tickObjectDrag, tickReap, tickRememberPositions } from './src/sim/objects.js';
import { tickShip, settleShip, followTarget } from './src/sim/ship.js';
import { tickParticles } from './src/sim/particles.js';
import { setHeld } from './src/input/keys.js';
import { LEVELS } from './src/levels/levels.js';
import { parseMap } from './src/levels/parse.js';
import { loadLevel, requestPlay, tickLevel, openMenu, partsLeft, canAddParts } from './src/level.js';
import { restoreShip, serializeShip } from './src/blueprint.js';

const DT = 1 / 60;
await RAPIER.init();
initWorld(RAPIER);

const only = process.argv[2];
const fail = [];
const check = (name, ok, extra = '') => { console.log(`${ok ? 'ok  ' : 'FAIL'}  ${name} ${extra}`); if (!ok) fail.push(name); };

function step() {
  tickObjectDrag(DT); tickShip(DT); tickComponents(DT); tickRememberPositions();
  G.world.step(); settleComponents(); settleShip(); tickReap(); tickParticles(DT); tickLevel(DT);
  G.time += DT; G.ticks++;
}

for (const def of LEVELS) {
  if (only && def.id !== only) continue;
  console.log(`\n== ${def.title} (${def.id})`);
  let map;
  try { map = parseMap(def.map, def.legend); } catch (e) { check('parses', false, String(e)); continue; }
  check('parses', true, `${map.width}x${map.height}, ${map.tiles.length} tiles`);
  check('has a bench', !!map.zone, map.zone ? `${map.zone.col1 - map.zone.col0 + 1}x${map.zone.row1 - map.zone.row0 + 1}` : '');
  check('has a flag', map.tiles.some((t) => t.kind === 'goal'));
  check('has a par', typeof def.par === 'number' && def.par > 0);
  check('issues parts', def.parts && Object.keys(def.parts).length > 0);
  if (!def.solution) { check('has a solution', false); continue; }

  loadLevel(def.id);
  check('loaded', G.mode === 'level' && G.level?.def === def && G.components.length === map.tiles.length);

  // the solution, in the blueprint frame
  const ship = { version: 1, tiles: def.solution.tiles.map(([kind, dc, dr, inst = {}]) => ({ kind, dc, dr, inst })) };
  const r = restoreShip(ship, { canAdd: (kind) => canAddParts([{ kind }]) });
  check('solution fits the bench and budget', r.skipped === 0 && r.placed === ship.tiles.length, `${r.placed} placed, ${r.skipped} skipped`);
  check('solution respects the budget', Object.keys(def.parts).every((k) => partsLeft(k) >= 0));
  const back = serializeShip();
  check('ship round-trips through the blueprint frame', back.tiles.length === ship.tiles.length &&
    back.tiles.every((t) => ship.tiles.some((u) => u.kind === t.kind && u.dc === t.dc && u.dr === t.dr)));

  // drive it
  const keys = [...def.solution.keys].sort((a, b) => a[0] - b[0]);
  let ki = 0;
  requestPlay();
  check('run started', G.playing && G.run && !G.run.result);
  const limit = Math.max(30, def.par * 4);
  let t = 0, trace = [];
  while (t < limit) {
    while (ki < keys.length && keys[ki][0] <= t) { setHeld(keys[ki][1], keys[ki][2]); ki++; }
    step();
    t += DT;
    if (only && Math.round(t * 60) % 30 === 0 && t < 12) { const f = followTarget(); const a = G.ship?.parts[0]?.body.rotation() ?? 0; if (f) trace.push(`${t.toFixed(1)}s (${f.x.toFixed(1)}, ${f.y.toFixed(1)}) ${(a * 180 / Math.PI).toFixed(0)}°`); }
    if (G.run?.result) break;
  }
  for (const k of keys) setHeld(k[1], false);
  if (only) console.log('   ' + trace.join('  '));
  const res = G.run?.result;
  check('solution reaches the flag', res === 'win', res === 'win' ? `in ${G.run.time.toFixed(1)} s (par ${def.par})` : res === 'fail' ? `LOST: ${G.run.why}` : `still going after ${limit} s`);
  if (res === 'win') check('par is reachable', G.run.time <= def.par * 1.15, `${G.run.time.toFixed(1)} s vs par ${def.par}`);
  openMenu();
}

console.log(fail.length ? `\n${fail.length} failing: ${fail.join(', ')}` : '\nall good');
process.exit(fail.length ? 1 : 0);
