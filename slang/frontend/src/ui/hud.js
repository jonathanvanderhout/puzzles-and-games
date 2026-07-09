import { G, ALL } from '../state.js';
import { icon } from './icons.js';

// The on-screen HUD tally. Endless shows apples + best height; levels show the
// lit-peg/red-coin score, the total, and the level indicator. Called from the
// game modules (mechanics/generate/loop) whenever a scored thing changes.
export function updateHud(){
  if(G.gameMode==='endless'){
    document.getElementById('apples').textContent = G.apples;
    document.getElementById('best').textContent = G.bestH;
  } else {
    // apples are the collectible pegs only (wood pegs are climbable structure).
    // red coins are apples too: count collected ones (total minus those still
    // out there) and fold them into both sides of the 🍎 X/Y tally
    const applePegs = G.pegs.filter(p=>p.type!=='wood');
    const redLeft = G.coins.filter(c=>c.type==='red' && !c.dead).length;
    document.getElementById('score').textContent =
      applePegs.filter(p=>p.lit).length + (G.redCoinTotal - redLeft);
    document.getElementById('total').textContent = applePegs.length + G.redCoinTotal;
    document.getElementById('lvl').innerHTML =
      G.communityLevel ? icon('globe') : (G.testing ? 'TEST' : `${G.level+1}/${ALL().length}`);
  }
}
