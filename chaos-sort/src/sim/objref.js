// Reading and pushing a dynamic "object" — a dropped shape, or a ship part
// handed to the level pieces by sim/ship.js.
//
// Most objects are one body: the body's pose IS the object's pose. A FUSED
// ship part is not: several parts share one rigid body, and each keeps a
// fixed offset (`local`) inside it. These four helpers are how a level
// piece asks where an object is and pushes on it without caring which of
// the two it has. Always use them; `obj.body.translation()` is only the
// truth for single-body objects.
//
// A leaf module on purpose: no imports, so both sim/ and registry/ can use it.

// world position of the object
export function objPos(obj) {
  const t = obj.body.translation();
  if (!obj.local) return { x: t.x, y: t.y };
  const a = obj.body.rotation(), c = Math.cos(a), s = Math.sin(a);
  return { x: t.x + obj.local.x * c - obj.local.y * s, y: t.y + obj.local.x * s + obj.local.y * c };
}

// world angle of the object
export function objAngle(obj) {
  return obj.body.rotation() + (obj.local ? obj.local.angle : 0);
}

// velocity of the point the object sits at (a spinning body's rim moves
// even when its centre does not)
export function objVel(obj) {
  const v = obj.body.linvel();
  if (!obj.local) return { x: v.x, y: v.y };
  const p = objPos(obj), t = obj.body.translation(), w = obj.body.angvel();
  return { x: v.x - w * (p.y - t.y), y: v.y + w * (p.x - t.x) };
}

// push it: at its own point, so a shove on the nose of a vehicle turns it
export function objPush(obj, ix, iy) {
  if (!obj.local) { obj.body.applyImpulse({ x: ix, y: iy }, true); return; }
  obj.body.applyImpulseAtPoint({ x: ix, y: iy }, objPos(obj), true);
}
