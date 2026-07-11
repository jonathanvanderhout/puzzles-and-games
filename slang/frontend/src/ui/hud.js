import { G, ALL } from '../state.js';
import { icon } from './icons.js';

// The canonical level score — the one number the HUD shows and unlock gates
// compare their cost against. Apples are the collectible pegs only (wood pegs
// are climbable structure); red coins score too: collected = total minus the
// ones still out there.
export function levelScore(){
  const applePegs = G.pegs.filter(p=>p.type!=='wood');
  const redLeft = G.coins.filter(c=>c.type==='red' && !c.dead).length;
  return {got: applePegs.filter(p=>p.lit).length + (G.redCoinTotal - redLeft),
          total: applePegs.length + G.redCoinTotal};
}

// The on-screen HUD tally. Endless shows apples + best height; levels show the
// lit-peg/red-coin score, the total, and the level indicator. Called from the
// game modules (mechanics/generate/loop) whenever a scored thing changes.
export function updateHud(){
  if(G.gameMode==='endless'){
    document.getElementById('apples').textContent = G.apples;
    document.getElementById('best').textContent = G.bestH;
  } else {
    const s = levelScore();
    document.getElementById('score').textContent = s.got;
    document.getElementById('total').textContent = s.total;
    document.getElementById('lvl').innerHTML =
      G.communityLevel ? icon('globe') : (G.testing ? 'TEST' : `${G.level+1}/${ALL().length}`);
  }
}
