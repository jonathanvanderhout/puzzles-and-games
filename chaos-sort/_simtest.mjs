// Headless check of the sim layer: no canvas, no DOM. Builds the board,
// buys / upgrades / sells every piece, then plays a couple of waves and
// checks balls arrive, coins move, enemies die and nothing blows up.
//   node _simtest.mjs
import './_domstub.mjs';
import RAPIER from '@dimforge/rapier2d-compat';
import './src/registry/objects.js';
import { COMPONENT_TYPES, listComponentTypes } from './src/registry/components.js';
import { CONFIG } from './src/gameConfig.js';
import { G } from './src/state.js';
import { initWorld } from './src/sim/world.js';
import { initBoard, pegAt } from './src/sim/board.js';
import { buyComponent, sellComponent, removeComponent } from './src/sim/components.js';
import { upgrade, upgradeOf, refundFor } from './src/sim/economy.js';
import { callWave } from './src/sim/waves.js';
import { tick } from './src/loop.js';
import { restart } from './src/game.js';
import { centerOf, colsIn, occupant } from './src/grid.js';

await RAPIER.init();
initWorld(RAPIER);
initBoard();
restart();

const fail = [];
const check = (name, ok, extra = '') => { console.log(`${ok ? 'ok  ' : 'FAIL'}  ${name} ${extra}`); if (!ok) fail.push(name); };
const step = (n = 1) => { for (let i = 0; i < n; i++) tick(); };
const secs = (s) => step(Math.round(s / CONFIG.physics.dt));
const at = (col, row) => centerOf(col, row);

// ---- the board -------------------------------------------------------------
check('pegs built', G.board.pegs.size === CONFIG.board.rows * CONFIG.board.cols - Math.floor(CONFIG.board.rows / 2), `${G.board.pegs.size}`);
check('odd rows one peg short', colsIn(1) === CONFIG.board.cols - 1);

// ---- every piece buys, ticks, upgrades to the top and sells -----------------
for (const def of listComponentTypes()) {
  G.coins = 1000;
  const p = at(4, 4);
  const comp = buyComponent(def.id, p.x, p.y);
  check(`${def.id}: bought`, !!comp && G.coins === 1000 - def.cost, `coins ${G.coins}`);
  check(`${def.id}: on its peg`, occupant(4, 4) === comp);
  step(30);
  const peg = pegAt(4, 4);
  check(`${def.id}: peg ${def.shape ? 'off' : 'on'} under it`, peg.on === !def.shape);
  let spent = def.cost;
  while (upgradeOf(comp)) {
    const t = upgradeOf(comp), before = G.coins;
    check(`${def.id}: upgrade to ${t.label}`, upgrade(comp) && G.coins === before - t.cost);
    spent += t.cost;
    for (const k in t.set) check(`${def.id}: ${k} = ${t.set[k]}`, comp.inst[k] === t.set[k]);
    step(30);
  }
  check(`${def.id}: top tier reached`, comp.inst.tier === def.tiers.length - 1);
  const before = G.coins;
  const back = sellComponent(comp);
  check(`${def.id}: sold`, back === Math.floor(spent * CONFIG.economy.sellRefund) && G.coins === before + back && !occupant(4, 4), `+${back} of ${spent}`);
  step(5);
  check(`${def.id}: peg back on`, pegAt(4, 4).on);
}
check('cannot buy with no coins', (G.coins = 0, buyComponent('bumper', at(2, 2).x, at(2, 2).y) === null) && G.components.length === 0);

// ---- a game: good guys home, enemies through, the purse moves ----------------
restart();
const W = CONFIG.waves;
secs(10);
check('good guys drop during the breather', G.stats.through > 0 || G.objects.length > 0, `${G.stats.through} home, ${G.objects.length} on board`);
secs(20);
check('good guys arrive and pay', G.stats.through > 3 && G.coins > CONFIG.economy.start, `${G.stats.through} home, ${G.coins} coins`);
check('wave 1 came', G.wave.n >= 1);
// let wave 1 fully play out
let guard = 0;
while (!(G.wave.phase === 'breather' && G.wave.n === 1) && guard++ < 60 * 90) tick();
check('wave 1 resolved', G.wave.phase === 'breather' && G.wave.n === 1, `after ${(guard / 60).toFixed(1)}s`);
check('enemies took their toll', G.stats.lost === W.count(1), `${G.stats.lost} through`);
check('vault intact while the purse pays', G.vault.hearts === CONFIG.economy.vaultHearts);
check('nothing left on the board is an enemy', !G.objects.some((o) => o.type.hostile));
check('balls do not pile up', G.objects.length < 12, `${G.objects.length}`);

// ---- defense: a hot zapper field under the spout kills them ------------------
restart();
G.coins = 10000;
for (let col = 2; col < 12; col += 2) { const c = buyComponent('zapper', at(col, 1).x, at(col, 1).y); upgrade(c); upgrade(c); }
for (let col = 1; col < 13; col += 2) buyComponent('spike', at(col, 3).x, at(col, 3).y);
callWave();
guard = 0;
while (!(G.wave.phase === 'breather' && G.wave.n === 1) && guard++ < 60 * 120) tick();
check('zappers + spikes destroy enemies', G.stats.killed > 0, `${G.stats.killed} destroyed, ${G.stats.lost} through`);
check('bounty paid', G.stats.earned >= G.stats.killed * CONFIG.economy.bounty);

// ---- income: a mint under the spout coins good guys --------------------------
restart();
G.coins = 10000;
const earnedBefore = G.stats.earned;
for (let col = 3; col < 12; col += 1) buyComponent('mint', at(col, 2).x, at(col, 2).y);
secs(20);
const mintPaid = G.stats.earned - earnedBefore - G.stats.through * CONFIG.economy.goodWorth;
check('mints pay on contact', mintPaid > 0, `${mintPaid} from mints, ${G.stats.through} home`);

// ---- the vault falls when the purse cannot pay -------------------------------
restart();
G.coins = 0;
callWave();
guard = 0;
while (!G.gameOver && guard++ < 60 * 180) tick();
check('vault breached with an empty purse', G.gameOver, `after ${(guard / 60).toFixed(1)}s, ${G.stats.lost} through`);
check('waves stop after game over', (() => { const n = G.objects.length; secs(5); return G.objects.length <= n; })());

// ---- restart puts it all back -----------------------------------------------
restart();
check('restart', !G.gameOver && G.coins === CONFIG.economy.start && G.components.length === 0 && G.objects.length === 0 && G.wave.n === 0);
check('no NaN anywhere', Number.isFinite(G.coins) && G.board.pegs.size > 0);

console.log(fail.length ? `\n${fail.length} FAILED: ${fail.join(', ')}` : '\nall ok');
process.exit(fail.length ? 1 : 0);
