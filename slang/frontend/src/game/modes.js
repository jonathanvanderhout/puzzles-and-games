// modes.js — the continuous ("endless") game modes offered by the home screen's
// "Continuous" selector. Each is an infinite, procedurally-generated climb with
// its own world generator. (The hand-built campaign/community/your levels are a
// separate thing entirely — they live behind the "Levels" browser, not here.)
//
// ─── Adding a new continuous mode ───────────────────────────────────────────
//   1. Add an entry to CONTINUOUS_MODES below:
//        key    — the id stored in G.endlessKind; every branch keys off this
//        name   — card title in the selector
//        desc   — one-line card subtitle
//        sprite — sprite name for the card icon (see ui/sprites.js)
//        auto   — true if the auto-climber applies to this mode (fling-style)
//   2. Teach the world generator about the new key — both branch on
//      G.endlessKind today ('fly' vs. the fling default):
//        game/generate.js — builds the initial world for the mode
//        game/loop.js     — extends the world upward as you climb
//   3. (optional) add a matching sprite under the same key in ui/sprites.js.
//
//   The home "Continuous" selector and the mode toggle list these entries
//   automatically — no UI wiring per mode. Steps 1 & 3 are pure data; only
//   step 2 (the actual gameplay) needs real code.
// ────────────────────────────────────────────────────────────────────────────

export const CONTINUOUS_MODES = [
  { key:'fling', name:'Fling', sprite:'fling', auto:true,
    desc:'Sling apple to apple, climb forever' },
  { key:'fly',   name:'Fly',   sprite:'fly',
    desc:'Wall-climb through spikes, grab coins' },
];

// the mode entered by default (and the fallback for an unknown key)
export const DEFAULT_CONTINUOUS = CONTINUOUS_MODES[0].key;

// look up a mode entry by its key, falling back to the default mode
export function continuousMode(key){
  return CONTINUOUS_MODES.find(m => m.key === key) || CONTINUOUS_MODES[0];
}
