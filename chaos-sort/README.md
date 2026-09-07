# Chaos Sort

Desktop-only 2D physics tower-defence game (Vite + Rapier2D), set in space.
Ships haul asteroids from a belt orbiting the planet to a satellite, which
drops them onto the processing facility below; steer each one into the
matching bin. Wrong bin incinerates. One object of every colour across all
bins = one spendable set, which buys components and more ships.

Meanwhile raiders (enemy ships) fetch rocks from the same belts and drop
them at random over the building: the hall that houses the bins. The
building has health; a rock that reaches its floor, walls or bins is
absorbed with damage, and at zero the game is over. A rock that hits a tile
damages it (each tile has health and breaks for good) and bounces on; one
that lands on bare pad just lies there. Only turrets (tiles that shoot rocks
out of the air) can break a rock. Rocks are ordinary physics objects until
they are absorbed, so planks and kickers deflect them.

The simulation never pauses. Dragging, placing, turning, panning, zooming
all happen against the running world.

Components are tiles: each one sits centred in a cell of the build grid
(`src/grid.js`, sized by `CONFIG.grid`), one per cell, and anything with a
facing points in one of eight directions. A drag jumps from cell to cell and
is refused (the tile stays put, the cell is marked) when the target is off
the grid or already taken. Q / E and the wheel turn by 45°. Shift while
dragging leaves a paid copy in every cell the tile leaves: shift-drag one
cell to duplicate in place, keep going to paint a row.

```
npm install
npm run dev
```

## Where things live

| Want to…                                    | Open                          |
|---------------------------------------------|-------------------------------|
| change any number (gravity, spawn rate, bin size, prices, colours…) | `src/gameConfig.js` |
| add a colour (= new circle type + new bin + bigger sets) | `CONFIG.colors` in `gameConfig.js` |
| add a resource ring (altitude, stock, refill, what it yields) | `CONFIG.rings` in `gameConfig.js` (or `registerRing` in `src/registry/rings.js`) |
| add a ship class (speed, dwell, look)       | `src/registry/ships.js` → `registerShipType({...})`, tunables in `CONFIG.ships`, price in `CONFIG.economy.ships` |
| move the satellite's allowed band / drift   | `CONFIG.satellite` |
| building size / health, rock damage / toughness, component health, bullets | `CONFIG.building`, `CONFIG.defense` |
| raider waves (grace, growth, cap, drop height) | `CONFIG.enemies`; the raider ship itself is in `CONFIG.ships.raider` |
| resize the build grid (cell size, extent)   | `CONFIG.grid` |
| add a sortable object type                  | `src/registry/objects.js` → `registerObjectType({...})` |
| add a component (active or passive)         | `src/registry/components.js` → `registerComponentType({...})`, then give it a price in `CONFIG.economy.inventory` |
| add a new collider/outline geometry         | `src/registry/shapes.js` |

Layers: `registry/` (pure definitions, no Rapier handles) → `sim/` (world,
objects, bins, building, components, satellite, rings, ships, enemies,
bullets, impacts, particles; reads registries generically) →
`render/draw.js` and `ui/` (read `state.js`, never mutate sim) →
`input/pointer.js` (writes targets into state; the sim tick does the
moving).

Damage is contact-driven: hostile objects carry Rapier collision events,
`sim/world.js` maps bodies back to their owners, and `sim/impacts.js`
drains the event queue after each step to apply damage.

Rings and ships are plain data, never physics bodies. A ring is a stock of
typed asteroids in an arc band; a ship claims one, flies out, brings it to
the satellite's dock, and `sim/satellite.js` spawns the real object below the
hull. `spawnObject` is the only way an object enters the world.

## Component contract (short version)

```js
registerComponentType({
  id: 'fan', label: 'Fan',
  shape: 'box', geom: { halfWidth: 0.5, halfHeight: 0.1 },   // omit shape for a pure field
  tick(inst, sim) { /* sim.objects, sim.world, sim.RAPIER, sim.dt */ },
  drawUnder(ctx, inst, S) {},   // optional, drawn beneath everything
  draw(ctx, inst, S) {},        // optional, local frame; default fills the shape
});
```

`inst.x/y` is always a cell centre and `inst.angle` (for `rotatable` types)
one of the eight directions, so geometry should fit, or be centred on, one
cell (`CELL` from `src/grid.js`). Things that reach further (a spinner's bar,
a puffer's cone) sweep the cells around them; that is fine.
