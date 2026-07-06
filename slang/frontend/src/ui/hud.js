import { G, ALL } from '../state.js';

// The on-screen HUD tally. Endless shows apples + best height; levels show the
// lit-peg/red-coin score, the total, and the level indicator. Called from the
// game modules (mechanics/generate/loop) whenever a scored thing changes.
export function updateHud(){
  if(G.gameMode==='endless'){
    document.getElementById('apples').textContent = G.apples;
    document.getElementById('best').textContent = G.bestH;
  } else {
    // red coins are apples too: count collected ones (total minus those still
    // out there) and fold them into both sides of the 🍎 X/Y tally
    const redLeft = G.coins.filter(c=>c.type==='red' && !c.dead).length;
    document.getElementById('score').textContent =
      G.pegs.filter(p=>p.lit).length + (G.redCoinTotal - redLeft);
    document.getElementById('total').textContent = G.pegs.length + G.redCoinTotal;
    document.getElementById('lvl').textContent =
      G.communityLevel ? '🌐' : (G.testing ? 'TEST' : `${G.level+1}/${ALL().length}`);
  }
}
