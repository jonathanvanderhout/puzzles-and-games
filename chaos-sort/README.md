# Chaos Sort

Desktop-only 2D physics sorting game (Vite + Rapier2D), set in space. Ships
haul asteroids from a belt orbiting the planet to a satellite, which drops
them onto the processing facility below; steer each one into the matching
bin. Wrong bin incinerates. One object of every colour across all bins = one
spendable set, which buys components and more ships.

The simulation never pauses. Dragging, placing, rotating, panning, zooming
all happen against the running world.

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
| add a sortable object type                  | `src/registry/objects.js` → `registerObjectType({...})` |
| add a component (active or passive)         | `src/registry/components.js` → `registerComponentType({...})`, then give it a price in `CONFIG.economy.inventory` |
| add a new collider/outline geometry         | `src/registry/shapes.js` |

Layers: `registry/` (pure definitions, no Rapier handles) → `sim/` (world,
objects, bins, components, satellite, rings, ships, particles; reads
registries generically) → `render/draw.js` and `ui/` (read `state.js`, never
mutate sim) → `input/pointer.js` (writes targets into state; the sim tick
does the moving).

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
