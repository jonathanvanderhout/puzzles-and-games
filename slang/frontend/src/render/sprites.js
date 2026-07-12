// -------------------------------------------------------------------
// Sprite cache — small repeated sprites (coins, apples, pegs…) are expensive
// to rebuild from paths + gradients on every frame when a level has dozens of
// them. makeSprite pre-renders the vector art once into offscreen canvas
// cells and the per-frame cost drops to one drawImage per instance.
//   render(c, r, phase)  the vector draw, centred on (0,0); phase in [0,TAU)
//   r                    art radius in px (same value the vector call used)
//   pad                  cell half-size as a multiple of r (covers overhang
//                        like stems, leaves and the coin's milled edge)
//   frames               >1 bakes a looping animation; draw() quantizes the
//                        continuous phase onto the nearest cell
// Cells render lazily on first use, at the canvas's device-pixel density so
// blits stay as crisp as the direct vector art.
// -------------------------------------------------------------------
const TAU = Math.PI*2;
const dpr = Math.min(window.devicePixelRatio || 1, 2);

export function makeSprite(render, {r, pad=1.6, frames=1}){
  const half = Math.ceil(r*pad);
  const cells = new Array(frames).fill(null);
  const cell = i => cells[i] || (cells[i] = (()=>{
    const c = document.createElement('canvas');
    c.width = c.height = half*2*dpr;
    const cc = c.getContext('2d');
    cc.scale(dpr, dpr);
    cc.translate(half, half);
    render(cc, r, i/frames*TAU);
    return c;
  })());
  return {
    // o.spin picks the animation cell; o.fade/o.angle handle the pickup
    // tumble at blit time so faders don't need cells of their own
    draw(ctx, x, y, o={}){
      const i = frames>1
        ? ((Math.round((o.spin||0)/TAU*frames) % frames) + frames) % frames
        : 0;
      if(o.fade !== undefined || o.angle){
        ctx.save();
        ctx.translate(x, y);
        if(o.angle) ctx.rotate(o.angle);
        if(o.fade !== undefined) ctx.globalAlpha = Math.max(0, Math.min(1, o.fade));
        ctx.drawImage(cell(i), -half, -half, half*2, half*2);
        ctx.restore();
      } else {
        ctx.drawImage(cell(i), x-half, y-half, half*2, half*2);
      }
    },
  };
}
