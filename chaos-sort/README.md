# Pegboard

Desktop-only 2D physics tower defence on a plinko board (Vite + Rapier2D).
Balls drop from the spout at the top and rattle down through the pegs to
the vault at the bottom. Blue balls are good guys: one that reaches the
vault pays you coins. Brown balls are enemies: one that reaches the vault
takes its toll out of your purse, and when the purse cannot cover it the
vault loses a heart. Five hearts and it is over.

Coins are the defence. You spend them on pieces built onto pegs, and the
pieces either move balls (sorting good guys toward the money and enemies
toward the pain), make more coins, or hurt enemies. Every piece can be
upgraded in place through a few tiers, and sold back for half of what you
put into it.

Good guys drop steadily the whole game. Enemies come in waves, each bigger,
faster and tougher than the last, with a breather in between to build
(Call wave / space skips it). The simulation never pauses: building,
dragging, upgrading, panning and zooming all happen against the running
world.

```
npm install
npm run dev
node _simtest.mjs             # headless: every piece buys / upgrades / sells, waves play out, the vault falls with an empty purse
```

## Playing

- **Click an empty peg** to pick it: the inspector lists what you can build there with prices. Or **drag a piece from the shelf** onto the board.
- **Click a piece** to see how it works, its tier, its settings; **Upgrade** buys the next tier, **Sell** gives back half of everything spent.
- **Drag a piece** to another peg. **Q / E** or the wheel turn one that has a facing. **U** upgrades, **Delete** sells, right-click for the same two.
- **Space** calls the next wave early. **1× / 2×** runs the world faster. **H** frames the board.

## Pieces

| Family  | Piece   | What it does                                                        |
|---------|---------|---------------------------------------------------------------------|
| Flow    | Bumper  | Solid pad; kicks the team it is set to straight away from itself    |
| Flow    | Puffer  | Blows the team it is set to along its facing (a field: the peg stays)|
| Flow    | Spinner | A bar turning about its peg; flings whatever lands on it            |
| Flow    | Gate    | A hinged arm that swings aside when its team is the majority nearby |
| Flow    | Kicker  | A paddle that snaps out at the team it is set to                    |
| Flow    | Magnet  | Pulls (or pushes) one team toward its peg                           |
| Flow    | Portal  | In one ring, out the other; drag the exit ring where you want it    |
| Income  | Mint    | Pays coins every time a good guy touches it                         |
| Defense | Zapper  | Wears down every enemy inside its ring (a field: the peg stays)     |
| Defense | Spike   | Hurts an enemy every time it touches                                |

Every enemy has hit points that grow with the wave; a destroyed one pays a
bounty.

## Where things live

| Want to…                                          | Open                                    |
|---------------------------------------------------|-----------------------------------------|
| change any number (gravity, board size, prices, waves, colours…) | `src/gameConfig.js`      |
| resize the board, move the spout, deepen the vault | `CONFIG.board`                         |
| tune the economy (start coins, tolls, bounty, hearts, refund) | `CONFIG.economy`            |
| change how waves grow                             | `CONFIG.waves` (count / interval / hp / toll are functions of the wave number) |
| add a piece                                       | `src/registry/components.js` → `registerComponentType({...})`, tunables in `CONFIG.components` |
| add a team of ball                                | `CONFIG.teams`                          |
| add a new collider/outline geometry               | `src/registry/shapes.js`                |

Layers: `registry/` (pure definitions, no Rapier handles) → `sim/` (world,
board, objects, components, waves, economy, particles; reads the registries
generically) → `render/draw.js` and `ui/` (read `state.js`, never mutate
the sim) → `input/pointer.js` (writes targets into state; the sim tick does
the moving). `game.js` starts and restarts a game.

## Piece contract (short version)

```js
registerComponentType({
  id: 'bumper', label: 'Bumper', family: 'flow',      // flow | income | defense
  cost: 12,
  tiers: [                                             // upgrades in place
    { label: 'Stock',  cost: 0,  set: { kick: 4 } },   // tier 0 = as built
    { label: 'Hard',   cost: 15, set: { kick: 8 } },
    { label: 'Brutal', cost: 25, set: { kick: 14 } },
  ],
  shape: 'circle', geom: { radius: 0.42 },             // omit shape for a pure field
  settings: [ /* grades and selects the player picks freely */ ],
  tick(inst, sim) { /* sim.objects, sim.hurt(obj, dmg), sim.pay(coins, x, y), sim.burst, sim.dt, sim.time */ },
  draw(ctx, inst, S) {},                               // local frame; default fills the shape
  drawUnder(ctx, inst, S) {},                          // optional, beneath everything (fields)
});
```

`inst.x/y` is always a peg centre (`src/grid.js`) and `inst.angle`, for
rotatable types, one of eight directions. A piece with a `shape` replaces
the peg it is built on (its collider is switched off); a field leaves the
peg there. Fields a tier sets are shown in the inspector but not picked:
Upgrade is how they change. Per-ball transient state (cooldowns) belongs in
a module `WeakMap`, not on `inst`.
