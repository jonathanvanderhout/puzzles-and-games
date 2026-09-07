# Ship Shop

Desktop-only 2D physics vehicle-building puzzle (Vite + Rapier2D). Lay ship
parts and level pieces as tiles on a grid, press Play, and drive what you
built with the keyboard. The puzzle is to make a vehicle that can get from
where it stands to the goal flag across whatever the level throws at it.

```
npm install
npm run dev
```

## How it plays

Everything is a tile on the build grid (`src/grid.js`): one per cell,
centred, and anything with a facing points one of eight ways. Drag tiles
from the palette; a drag into a taken or off-grid cell is refused. Q / E
and the wheel turn by 45°. Shift while dragging leaves a copy in every cell
the tile leaves (shift-drag one cell to duplicate in place, keep going to
paint a row).

There are two kinds of tile in one palette:

- **Ship parts** (blue): body, wheel, rocket, and — in `registry/parts.js` —
  frame, ballast, skid, gyro, hover pad, balloon, wing, magnet, jumper. When
  you press Play they become one live vehicle. How a part joins is its
  `attach`:
  - *rigid* (body, rocket, skid, gyro, wing, balloon, magnet, jumper): its
    own body, welded to its structural neighbours with fixed joints. Joints
    are solved, not absolute, so a welded machine has a little give in it.
  - *fused* (frame, ballast): every fused part in a touching patch is ONE
    rigid body with several colliders. No joints, so no flex and no bounce
    anywhere in the patch — the grey blocks are the dead-rigid ones.
  - *wheel*: hinges onto the nearest structural neighbour with a capped
    motor.

  A part can also run its own physics every step (`partTick`): the gyro
  holds the machine at the angle you built it at, the hover pad rays down
  and floats on a spring, the wing bites the air, the balloon pulls up from
  wherever it is bolted, the magnet drags loose shapes in, the jumper pops.
  Each part's keys are bound in the inspector (click the key, press a new
  one), and its density, grip and so on are sliders there too. Stop puts
  every part back in the cell it was built in.
- **Level pieces** (bone / orange): plank, wedge, bumper, spinner, gate,
  kicker, puffer, portal, goal, dropper, and — in `registry/hazards.js` —
  conveyor, booster, ice, trampoline, tar, crusher, platform, attractor,
  cannon, glass, shredder, saw, pendulum. They run all the time, in build
  mode and in play, and act on anything dynamic: the ship's parts and
  dropped shapes alike. The goal is the finish; the dropper and the cannon
  are what make shapes.

On Play the camera rides the vehicle — the biggest welded-together piece
of the build, so a stray tile left in the corner of the grid does not steal
the view. Pan, or press Home, and the view is yours again for the rest of
the run; the next Play picks the vehicle back up. `CONFIG.camera.follow`
tunes it (or turns it off).

The simulation never pauses. Dragging, placing, turning, panning, zooming
all happen against the running world; Play only changes what the ship
parts are.

Save (Ctrl-S) keeps the whole design, every tile with its settings and
keys, in localStorage (`src/design.js`, one slot); it is restored on the
next visit. Load brings it back after you have changed things; New clears
the grid. The saved JSON is the shape a level file will take.

## Where things live

| Want to…                                    | Open                          |
|---------------------------------------------|-------------------------------|
| change any number (gravity, wheel speed, grid size, colours…) | `src/gameConfig.js` |
| resize the build grid (cell size, extent)   | `CONFIG.grid` (and `CONFIG.world.floorHalfWidth` to match) |
| tune how tiles become a vehicle (welding, friction, the Play key) | `CONFIG.ship` |
| tune (or disable) the camera following the vehicle | `CONFIG.camera.follow`, `src/camera.js` |
| add a ship part                             | `src/registry/parts.js` → `registerComponentType({ part: {...}, controls, drive, partTick, ... })` |
| add a level piece                           | `src/registry/hazards.js` → `registerComponentType({...})` |
| change how parts weld, fuse or hinge        | `src/sim/ship.js` |
| add a dropped-shape colour                  | `CONFIG.colors` |
| add a dropped-shape type                    | `src/registry/objects.js` → `registerObjectType({...})` |
| add a new collider/outline geometry         | `src/registry/shapes.js` |

`node _simtest.mjs` runs the sim headless (no canvas): it places every
registered type, plays a run, and checks the things that are easy to break
— a fused hull staying rigid, the gyro righting a machine, the hover pad
settling at its height, the belts and crushers and panes doing what they
say. Run it after touching `sim/` or a component's physics.

Layers: `registry/` (pure definitions, no Rapier handles) → `sim/` (world,
objects, components, ship, particles; reads registries generically) →
`render/draw.js` and `ui/` (read `state.js`, never mutate sim) →
`input/pointer.js` (editing: writes targets into state; the sim tick does
the moving) and `input/keys.js` (driving: which keys are held).

## Component contract (short version)

```js
registerComponentType({
  id: 'fan', label: 'Fan',
  shape: 'box', geom: { halfWidth: 0.5, halfHeight: 0.1 },   // omit shape for a pure field / marker
  tick(inst, sim) { /* sim.objects (shapes + ship parts in play), sim.spawn, sim.destroy, sim.dt ... */ },
  // read/push an object through sim/objref.js: objPos, objVel, objPush — a
  // fused ship part shares its body with others, so obj.body is not its pose
  drawUnder(ctx, inst, S) {},   // optional, drawn beneath everything
  draw(ctx, inst, S) {},        // optional, local frame; default fills the shape
});

registerComponentType({
  id: 'thruster', label: 'Thruster',
  part: { attach: 'rigid', density: 1 },                    // 'rigid' welds | 'fused' shares one body | 'wheel' hinges
  controls: [{ id: 'fire', label: 'Fire', key: 'KeyW' }],    // -> inst.keys.fire, rebindable in the inspector
  drive(inst, held, dt) { /* held('KeyW') ... return { velocity, torque } for a motor, or nothing */ },
  partTick(inst, ctx) { /* ctx.pose, ctx.vel(), ctx.push(fx, fy), ctx.turn(t), ctx.ray(dx, dy, max) ... */ },
  ...
});
```

`inst.x/y` is always a cell centre and `inst.angle` (for `rotatable` types)
one of the eight directions, so geometry should fit, or be centred on, one
cell (`CELL` from `src/grid.js`). While playing, a part's inst follows its
body instead, so drawing and hit tests need no special case.
