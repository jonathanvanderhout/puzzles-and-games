// Which keys are down right now, by KeyboardEvent.code, for driving the
// ship. Ship parts bind their controls to codes ('ArrowUp', 'KeyW', ...);
// sim/ship.js asks `held(code)` every tick. Also the key-capture used by
// the inspector's control binder: captureKey(cb) hands the next keydown's
// code to cb instead of anyone else.
const down = new Set();
let capture = null;

export function held(code) { return down.has(code); }

// Press or release a key from code (the headless tests drive a ship this way).
export function setHeld(code, on) { if (on) down.add(code); else down.delete(code); }

export function captureKey(cb) { capture = cb; }
export function cancelCapture() { capture = null; }
export function isCapturing() { return capture !== null; }

// A readable name for a code: 'KeyW' -> 'W', 'ArrowUp' -> '↑', 'Space' -> 'space'.
export function keyLabel(code) {
  if (!code) return '—';
  const arrows = { ArrowUp: '↑', ArrowDown: '↓', ArrowLeft: '←', ArrowRight: '→' };
  if (arrows[code]) return arrows[code];
  if (code.startsWith('Key')) return code.slice(3);
  if (code.startsWith('Digit')) return code.slice(5);
  if (code === 'Space') return 'space';
  return code.replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase();
}

export function initKeys() {
  window.addEventListener('keydown', (e) => {
    if (e.target instanceof HTMLInputElement) return;   // typing a name, not driving
    if (capture) {
      e.preventDefault();
      if (e.code === 'Escape') { capture = null; return; }
      const cb = capture; capture = null; cb(e.code);
      return;
    }
    down.add(e.code);
  }, true);   // capture phase: sees the key before the editing shortcuts do
  window.addEventListener('keyup', (e) => down.delete(e.code));
  window.addEventListener('blur', () => down.clear());
}
