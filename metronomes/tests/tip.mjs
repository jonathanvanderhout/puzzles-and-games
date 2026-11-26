// Off the cans: shove the board, it should roll off a can, tip, crash, stay sane.
import RAPIER from '@dimforge/rapier2d-compat';
import { P } from '../src/config/params.js';
import { createSim, DEG } from '../src/sim/world.js';
await RAPIER.init();
const check = (n, ok, x = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${n} ${x}`); if(!ok) process.exitCode = 1; };
function run(label, over, push, throwPiece, shouldFall){
  const Q = {...P, ...over}, n = Q.cols*Q.rows;
  const sim = createSim(Q, Array(n).fill(4.2), 1);
  for(let s=0;s<Q.rate*2;s++) sim.step();
  if(push) sim.board.setLinvel({x:push, y:0}, true);
  if(throwPiece){
    // as in the app: snap the middle one at its stop, throw the top at the board's end case
    const i = Math.floor(n/2); sim.setAngle(i, 1.22); const d = sim.breakAt(i, 2);
    const last = sim.mets[Q.cols-1].body.translation();
    sim.releasePiece(d, last.x + 25, last.y + 2, 1.5, -throwPiece, 0);
  }
  let fellAt = null, crash = null, bad = false;
  for(let s=0;s<Q.rate*14;s++){
    sim.step();
    if(sim.fallen && fellAt == null) fellAt = sim.t;
    for(const k of sim.knocks) if(k.big && !crash) crash = k;
    sim.knocks.length = 0;
    if(!isFinite(sim.board.translation().x) || sim.mets.some(m => !isFinite(m.body.angvel()) || Math.abs(m.body.angvel()) > 500)){ bad = true; break; }
  }
  check(`${label}: ${shouldFall ? 'falls' : 'stays on'}, stays finite`, !bad && (fellAt != null) === shouldFall);
  const pose = sim.boardPose();
  console.log(`${label}: ${bad ? 'BLEW UP' : 'stable'}; fell at ${fellAt?.toFixed(2) ?? '—'} s; crash ${crash ? `at ${crash.t.toFixed(2)} s, strength ${crash.strength.toFixed(2)}` : 'none'}; board rests tilted ${(pose.a/DEG).toFixed(1)}°, ${pose.x.toFixed(1)} cm along; still ticking ${sim.mets.filter(m=>m.ticking).length}/${n}`);
}
run('5x1, shoved at 20 cm/s', {}, 20, 0, true);
run('5x1, gentle 3 cm/s', {}, 3, 0, false);
run('12x12, shoved at 20 cm/s', {cols:12, rows:12}, 20, 0, true);
run('12x12 light cases, shoved', {cols:12, rows:12, caseMass:5, boardMass:5}, 20, 0, true);
run('5x1, a broken piece thrown at 400 cm/s', {}, 0, 400, true);
