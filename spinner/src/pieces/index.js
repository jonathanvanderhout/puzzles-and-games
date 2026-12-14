// The piece registry. Each kind lives in its own file and describes itself
// completely: defaults, normalize, physics, drawing, editor handles and panel
// properties. The sim, renderer, editor and checks are all generic over this
// table, so adding a kind means writing one file and listing it here.
//
// A kind:
//   key, list, label, blurb, swatch, layer (draw order), controlled (A/D drives it)
//   make(x, y)            → defaults for a newly placed piece
//   norm(raw)             → a clean, complete piece (rounding, limits, defaults)
//   build(B)              → sim runtime or null; B = {R, world, o, tag(colliderHandle, event)}
//       runtime: { state, pre?(W, st, dir), step?(W, st, dir), post?(W, st) → 'lost'|null,
//                  pose(W, st), key?(st, out, W) }
//       `state` must be plain data: it is snapshotted with the world.
//   rest(o)               → pose at the start (editor, thumbnails)
//   draw(ctx, o, pose, D) and under?(ctx, o, D); D = {sel, editor, u, t}
//   hit(o, p, slop), contains(o, p, r), handles(o), drag(o, h, p, S)
//   props?: [{key, label, options:[{key, label}]}], actions?: [{label, enabled(o), run(o)}]
//   mirror?(o), readout?(o), hint, reach?(o) (sweep radius for rotating pieces)
import spinner from './spinner.js';
import flipper from './flipper.js';
import block from './block.js';
import conveyor from './conveyor.js';
import ramp from './ramp.js';
import spring from './spring.js';
import bumper from './bumper.js';
import seesaw from './seesaw.js';
import flap from './flap.js';
import pendulum from './pendulum.js';
import wind from './wind.js';
import hazard from './hazard.js';

// palette order in the editor (and the number keys)
export const KIND_ORDER = [spinner, flipper, block, conveyor, ramp, spring, bumper, seesaw, flap, pendulum, wind, hazard];
export const KINDS = Object.fromEntries(KIND_ORDER.map((k) => [k.key, k]));
export const DRAW_ORDER = [...KIND_ORDER].sort((a, b) => a.layer - b.layer);
