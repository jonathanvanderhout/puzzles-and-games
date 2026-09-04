# Chaos Sort

Desktop-only 2D physics sorting game (Vite + Rapier2D). Coloured circles drop
from the top of an unbounded world; steer them into the matching bin. Wrong
bin incinerates. One object of every colour across all bins = one spendable
set, which buys components.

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
| add a sortable object type                  | `src/registry/objects.js` → `registerObjectType({...})` |
| add a component (active or passive)         | `src/registry/components.js` → `registerComponentType({...})`, then give it a price in `CONFIG.economy.inventory` |
| add a new collider/outline geometry         | `src/registry/shapes.js` |

Layers: `registry/` (pure definitions, no Rapier handles) → `sim/` (world,
objects, bins, components, particles; reads registries generically) →
`render/draw.js` and `ui/` (read `state.js`, never mutate sim) →
`input/pointer.js` (writes targets into state; the sim tick does the moving).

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
