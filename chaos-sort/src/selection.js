// The set of selected components. G.selection is the truth; G.selected is
// derived from it: the single member when exactly one is selected (the
// inspector shows it), null otherwise (a group shows the group panel).
// Everything that changes the selection goes through here so the two
// never disagree.
import { G } from './state.js';

function sync() {
  G.selection = G.selection.filter((c) => !c.removed);
  G.selected = G.selection.length === 1 ? G.selection[0] : null;
}

export function select(comps) {
  G.selection = [...comps];
  sync();
}

export function clearSelection() { select([]); }

export function addToSelection(comps) {
  const s = new Set(G.selection);
  for (const c of comps) s.add(c);
  select([...s]);
}

// shift-click: in -> out, out -> in
export function toggleSelected(comp) {
  select(isSelected(comp) ? G.selection.filter((c) => c !== comp) : [...G.selection, comp]);
}

export function isSelected(comp) { return G.selection.includes(comp); }

// true when `comp` belongs to a selection of two or more, so an action on it
// should act on the whole group
export function inGroup(comp) { return G.selection.length > 1 && isSelected(comp); }

// the selection `comp` is part of: the group, or just itself
export function groupOf(comp) { return inGroup(comp) ? G.selection : [comp]; }

export function selectionCentroid(comps = G.selection) {
  let x = 0, y = 0;
  for (const c of comps) { x += c.inst.x; y += c.inst.y; }
  return { x: x / comps.length, y: y / comps.length };
}

// Called by sim/components.js whenever a component is removed.
export function dropFromSelection(comp) {
  if (isSelected(comp)) select(G.selection.filter((c) => c !== comp));
}

// Components whose origin lies inside the world-space rectangle. A level's
// own tiles are locked: they are scenery, never selected.
export function componentsInRect(x0, y0, x1, y1) {
  const lx = Math.min(x0, x1), hx = Math.max(x0, x1), ly = Math.min(y0, y1), hy = Math.max(y0, y1);
  return G.components.filter((c) => !c.locked && c.inst.x >= lx && c.inst.x <= hx && c.inst.y >= ly && c.inst.y <= hy);
}
