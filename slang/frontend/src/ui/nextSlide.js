// nextSlide.js — shorts-style level advance from the win screen.
//
// After a win the end screen sits over the frozen scene; this module lets the
// player pull the whole pane away (wheel / drag / arrows — the same gestures
// as the Watch feed) and slide the queue's neighbouring level straight in.
// It works exactly like the watch feed's transition: the outgoing game frame
// is frozen onto #playSnap (the win card, being DOM, slides along live on top
// of it), which frees the real canvas to stage the incoming level — loaded
// for real, held on its first frame via G.holdSim — behind #playPeek, an
// opaque cover with the level's name that goes transparent once the level is
// staged. So what you're pulling in is the actual next level, already built.
//
// A committed slide just releases the hold — the level is already current. A
// cancelled drag restages the level that was won (fresh — the won pose can't
// be rebuilt) and re-shows the win card over the parked frozen frame, so
// nothing looks or acts different: Try again / Next / Watch replay all still
// work (the run's recording is stashed and restored across the gesture).
//
// Everything happens inside #canvasWrap, so the desktop wide view needs no
// special casing — pane height is just the wrap's current height.
import { G } from '../state.js';

const SLIDE_MS = 240;         // matches the .pnSlide transition in index.html

// cfg (see main.js for the queue logic behind these):
//   begin() → {ctx, steps:{1: step|null, -1: step|null}} | null
//       ctx: what's loaded now (opaque to this module, handed back to restage);
//       steps: the queue's neighbours, resolved up front — staging moves G,
//       so they can't be derived mid-gesture
//   stage(step) → bool        — synchronously load that level (false = its
//                               json isn't in state yet)
//   ensureData(step) → Promise<bool> — fetch the level json into state
//   restage(ctx) → void       — put the pre-gesture level back (fresh world)
export function createNextSlide(cfg){
  const wrap = document.getElementById('canvasWrap');
  const canvas = document.getElementById('c');
  const msg = document.getElementById('msg');
  const snap = document.getElementById('playSnap');
  const peek = document.getElementById('playPeek');
  const peekTitle = peek.querySelector('.peekTitle');
  const peekBy = peek.querySelector('.peekBy');

  let animating = false;
  let drag = null;      // {id, y0, t0, on, dir, ok} while a pointer is down
  let gest = null;      // {ctx, steps, token, touched, pending} for the gesture
  let parked = false;   // after a cancelled slide: the frozen won frame stays
                        // over the restaged (fresh, held) world until the win
                        // card goes away — so the outro scene never "rewinds"

  // the gesture only exists while the win screen is up — never on death, and
  // the watch feed / designer never show it
  const armed = ()=> msg.style.display !== 'none' && msg.classList.contains('win')
                     && !G.watching;
  const paneH = ()=> wrap.clientHeight || 1;

  // freeze the outgoing frame so the live canvas is free to restage; a parked
  // snap already holds the won scene — don't overwrite it with the held world
  function freeze(){
    if(!parked){
      snap.width = canvas.width; snap.height = canvas.height;
      snap.getContext('2d').drawImage(canvas, 0, 0);
    }
    parked = false;
    snap.style.display = 'block';
    snap.style.transform = 'translateY(0px)';
    wrap.classList.add('pnSliding');
  }

  function fillPeek(dir, step){
    peekBy.textContent = dir > 0 ? 'Up next' : 'Previous level';
    peekTitle.textContent = (step && step.title) || 'Untitled level';
    peek.classList.remove('loaded');
    peek.style.display = 'flex';
  }

  // load the neighbour on the live canvas, frozen on its first frame; uncover
  // the peek the moment it's staged. Staging resets the world, which hides the
  // win card — re-show it, it's the outgoing pane's UI and slides out with it.
  function stageIncoming(dir){
    const step = gest.steps[dir];
    fillPeek(dir, step);
    G.holdSim = true;
    const t = ++gest.token;
    if(cfg.stage(step)){
      gest.touched = true;
      gest.pending = null;
      msg.style.display = 'flex';
      peek.classList.add('loaded');
      return;
    }
    // the level json isn't in state yet (community neighbour whose prefetch
    // hasn't landed) — fetch it, then stage; the peek stays opaque meanwhile
    gest.pending = cfg.ensureData(step).then(()=>{
      if(!gest || t !== gest.token) return false;   // flipped away / cancelled
      if(!cfg.stage(step)) return false;
      gest.touched = true;
      msg.style.display = 'flex';
      peek.classList.add('loaded');
      return true;
    }).catch(()=> false);
  }

  // ok=true: outgoing (snap+msg) at dy, incoming (canvas+peek) one pane away.
  // ok=false (no neighbour that way): everything resists together at dy/3.
  function position(dy, dir, ok){
    if(!ok){
      const d = dy/3;
      snap.style.transform = msg.style.transform =
        canvas.style.transform = `translateY(${d}px)`;
      return;
    }
    const off = dy + dir*paneH();
    snap.style.transform = msg.style.transform = `translateY(${dy}px)`;
    canvas.style.transform = peek.style.transform = `translateY(${off}px)`;
  }

  const panes = [snap, msg, canvas, peek];
  // park=true keeps the frozen frame up (cancelled gesture, world restaged)
  function cleanup(park){
    for(const el of panes){ el.classList.remove('pnSlide'); el.style.transform = ''; }
    peek.style.display = 'none';
    peek.style.opacity = '';
    peek.classList.remove('loaded');
    wrap.classList.remove('pnSliding');
    snap.style.display = park ? 'block' : 'none';
    parked = park;
    if(!park) G.holdSim = false;
    animating = false;
    gest = null;
  }
  // the parked frame (and the hold behind it) lasts exactly as long as the win
  // card: any action that dismisses it (Try again / Levels / a new slide)
  // reveals the live world again
  function unpark(){
    if(!parked) return;
    parked = false;
    snap.style.display = 'none';
    G.holdSim = false;
  }

  // animate out from fromDy; on landing the staged level is simply released
  function commit(dir, fromDy){
    animating = true;
    position(fromDy, dir, true);
    void peek.offsetHeight;               // commit start positions before transitioning
    for(const el of panes) el.classList.add('pnSlide');
    snap.style.transform = msg.style.transform = `translateY(${-dir*paneH()}px)`;
    canvas.style.transform = peek.style.transform = 'translateY(0px)';
    setTimeout(async ()=>{
      const ok = gest.pending ? await gest.pending : true;
      if(ok){
        G.holdSim = false;                // in full view — the level goes live
        msg.style.display = 'none';
        peek.style.opacity = '0';         // fade the name off the fresh level
        setTimeout(()=> cleanup(false), 180);
      } else {
        // the neighbour never loaded, so the world was never touched: putting
        // the win screen back is just clearing the slide
        cleanup(false);
      }
    }, SLIDE_MS);
  }

  // released short of the threshold: settle back and put the original back
  function cancel(dy, dir, ok){
    animating = true;
    const touched = !!(gest && gest.touched);
    if(gest) gest.token++;                // orphan any in-flight staging
    for(const el of panes) el.classList.add('pnSlide');
    peek.classList.remove('loaded');      // opaque again — masks the restage
    snap.style.transform = msg.style.transform = 'translateY(0px)';
    if(ok) canvas.style.transform = peek.style.transform = `translateY(${dir*paneH()}px)`;
    else canvas.style.transform = 'translateY(0px)';
    if(touched){
      cfg.restage(gest.ctx);              // fresh original, held behind the snap
      msg.style.display = 'flex';
    }
    setTimeout(()=> cleanup(touched), SLIDE_MS);
  }

  function slideTo(dir){
    if(!armed() || animating || drag) return false;
    const g = cfg.begin();
    if(!g || !g.steps[dir]) return false;
    gest = {...g, token: 0, touched: false, pending: null};
    freeze();
    stageIncoming(dir);
    commit(dir, 0);
    return true;
  }

  // ---- gestures on the win screen (it covers the whole pane) ------------
  let lastWheel = 0;
  msg.addEventListener('wheel', e=>{
    if(!armed() || animating) return;
    if(msg.scrollHeight > msg.clientHeight + 4) return;   // the card needs its scroll
    e.preventDefault();
    const now = performance.now();
    if(now - lastWheel < 450) return;     // one step per flick, not per wheel notch
    lastWheel = now;
    slideTo(e.deltaY > 0 ? 1 : -1);
  }, {passive: false});

  msg.addEventListener('pointerdown', e=>{
    if(!armed() || animating) return;
    if(e.target && e.target.closest && e.target.closest('button')) return;
    drag = {id: e.pointerId, y0: e.clientY, t0: performance.now(), on: false, dir: 0, ok: false};
    try{ msg.setPointerCapture(e.pointerId); }catch(_){ /* touch may be gone already */ }
  });
  msg.addEventListener('pointermove', e=>{
    if(!drag || e.pointerId !== drag.id) return;
    const dy = e.clientY - drag.y0;
    if(!drag.on){
      if(Math.abs(dy) < 6) return;        // a little slop before the panes follow
      const g = cfg.begin();
      if(!g){ drag = null; return; }
      drag.on = true;
      gest = {...g, token: 0, touched: false, pending: null};
      freeze();
    }
    e.preventDefault();
    const dir = dy < 0 ? 1 : -1;          // dragging up pulls the next one in
    if(dir !== drag.dir){                 // first move, or the drag crossed zero
      drag.dir = dir;
      drag.ok = !!gest.steps[dir];
      if(drag.ok) stageIncoming(dir);
      else { peek.style.display = 'none'; peek.style.transform = ''; }
    }
    position(dy, dir, drag.ok);
  });
  function endDrag(e, cancelled){
    if(!drag || e.pointerId !== drag.id) return;
    const d = drag; drag = null;
    if(!d.on) return;
    const dy = e.clientY - d.y0, dt = performance.now() - d.t0;
    const flick = dt < 600 && Math.abs(dy) > 48;
    const far = Math.abs(dy) > paneH()*0.25;
    if(!cancelled && d.ok && (flick || far)) commit(d.dir, dy);
    else cancel(dy, d.dir, d.ok);
  }
  msg.addEventListener('pointerup', e=> endDrag(e, false));
  msg.addEventListener('pointercancel', e=> endDrag(e, true));

  window.addEventListener('keydown', e=>{
    if(!armed() || (e.target && /INPUT|SELECT|TEXTAREA/.test(e.target.tagName))) return;
    if(e.key==='ArrowDown' || e.key==='PageDown' || e.key==='j'){ if(slideTo(1)) e.preventDefault(); }
    else if(e.key==='ArrowUp' || e.key==='PageUp' || e.key==='k'){ if(slideTo(-1)) e.preventDefault(); }
  });

  // touch drags must reach the pointer handlers above (touch-action:none), but
  // if the card actually overflows (short landscape screens) native scrolling
  // matters more than the gesture — re-checked whenever the screen changes.
  // The same observer releases a parked frame when the win card goes away.
  function onMsgChange(){
    if(msg.style.display === 'none'){
      if(!animating && !drag) unpark();
      return;
    }
    const want = msg.scrollHeight <= msg.clientHeight + 4 ? 'none' : '';
    if(msg.style.touchAction !== want) msg.style.touchAction = want;
  }
  new MutationObserver(onMsgChange).observe(msg, {attributes:true, attributeFilter:['style','class']});
  window.addEventListener('resize', onMsgChange);
  // leaving the play view (level browser, watch feed borrowing the canvas…)
  // must never leave a parked snap covering whatever comes next
  new MutationObserver(()=>{ if(document.body.dataset.view !== 'play') unpark(); })
    .observe(document.body, {attributes:true, attributeFilter:['data-view']});

  return { slideTo };
}
