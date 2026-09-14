// What the player has picked: one piece (G.selected, the inspector shows
// it) or one empty peg (G.pegSel, the inspector offers what can be built
// there). Never both. Everything that changes the selection goes through
// here.
import { G } from './state.js';

export function select(comp) {
  G.selected = comp && !comp.removed ? comp : null;
  G.pegSel = null;
}

export function selectPeg(col, row) {
  G.selected = null;
  G.pegSel = { col, row };
}

export function clearSelection() { G.selected = null; G.pegSel = null; }

export function isSelected(comp) { return G.selected === comp; }

// Called by sim/components.js whenever a piece is removed.
export function dropFromSelection(comp) {
  if (G.selected === comp) G.selected = null;
}
