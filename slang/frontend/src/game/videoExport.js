// Shareable video of the saved replay — an OFFLINE render, not a screen
// recording. The replay is a deterministic function of tick number, so the
// export steps the sim tick by tick as fast as the machine will go and builds
// both tracks from the same tick clock:
//
//   video — after each tick, the canvas (backing store raised to the export
//     resolution) is composited into a 9:16 short-form frame that becomes
//     one VideoFrame stamped exactly tick/60 s, fed to a
//     WebCodecs VideoEncoder. Every tick is a frame: no compositor timing, no
//     dropped frames, no realtime jitter — perfectly smooth 60 fps regardless
//     of how the machine performs during the export.
//   audio — the sfx module is retargeted (setSfxTarget) at an
//     OfflineAudioContext whose clock reads G.ticks/60, so each sound the
//     replayed run fires is synthesized at the exact second of the tick that
//     fired it. Audio/video sync is exact by construction.
//
// The two encodings meet in an in-memory mp4 (mp4-muxer), offered through the
// OS share sheet (Web Share API) or a download. While the export runs, the
// play canvas shows the run fast-forwarding under a RENDERING badge.
import { Muxer, ArrayBufferTarget } from 'mp4-muxer';
import { G } from '../state.js';
import { cv, ctx, W, H } from '../core.js';
import { setSfxTarget } from '../audio/sfx.js';
import { startReplay, endReplay, hasReplay, onReplayEnd, replayTicks } from './replay.js';
import { manualReset } from './generate.js';
import { tick } from './loop.js';
import { draw } from '../render/draw.js';

const recBadge = document.getElementById('recBadge');
const recLabel = document.getElementById('recLabel');
const readyRow = document.getElementById('videoReady');
const shareBtn = document.getElementById('videoShareBtn');
const saveBtn  = document.getElementById('videoSaveBtn');

const FPS = 60;                     // one sim tick = one video frame
const TAIL_TICKS = 96;              // run past the ending: outro beat + jingle tail
const SR = 48000;                   // offline audio sample rate

export function videoSupported(){
  return typeof VideoEncoder !== 'undefined' && typeof AudioEncoder !== 'undefined'
      && typeof OfflineAudioContext !== 'undefined';
}

// The game world is 3:5 (nav chrome owns the rest of a phone screen), but
// short-form sites want full-bleed 9:16 — so the encoded frame is 9:16 with
// a black title band on top and the game render filling the rest.
//
// Prefer a 3× render (1440×2400 in a 1440×2560 frame) — the flat art is all
// hard colour edges, and 4:2:0 chroma subsampling smears colour across 2×2
// blocks at those edges; more luma pixels shrinks that smear below visibility.
// 3× needs h.264/vp9 level 5.1, so fall back to 2.25× (1080×1800 in exactly
// 1080×1920) at level 4.2 where the encoder can't go there.
// Bitrates hold ~0.11–0.15 bits/pixel so hard edges don't macroblock.
// contentHint 'detail' asks the encoder to spend bits on sharpness over motion.
const frameSize = (scale) => {
  const fw = W*scale, fh = Math.round(fw*16/9);
  return {fw, fh, pad: fh - H*scale};   // pad = the title band's height
};
const LADDER = [
  {scale: 3, bitrate: 22_000_000,
   codecs: [['avc1.640033','avc'], ['avc1.4d4033','avc'], ['vp09.00.51.08','vp9']]},
  {scale: 2.25, bitrate: 16_000_000,
   codecs: [['avc1.64002a','avc'], ['avc1.4d402a','avc'], ['vp09.00.41.08','vp9']]},
];
async function pickVideoConfig(){
  for(const {scale, bitrate, codecs} of LADDER){
    const {fw, fh} = frameSize(scale);
    const base = {width: fw, height: fh, bitrate, framerate: FPS,
                  contentHint: 'detail'};
    for(const [codec, mux] of codecs){
      try{
        if((await VideoEncoder.isConfigSupported({...base, codec})).supported)
          return {cfg: {...base, codec}, mux, scale};
      }catch(e){/* malformed for this browser — try the next */}
    }
  }
  return null;
}
async function pickAudioConfig(){
  for(const [codec, mux] of [['mp4a.40.2','aac'], ['opus','opus']]){
    const cfg = {codec, sampleRate: SR, numberOfChannels: 1, bitrate: 96_000};
    try{
      if((await AudioEncoder.isConfigSupported(cfg)).supported) return {cfg, mux};
    }catch(e){/* try the next */}
  }
  return null;
}

let job = null;     // the in-flight export
let video = null;   // {file, url} of the last finished one

const raf = () => new Promise(requestAnimationFrame);

export async function exportReplayVideo(){
  if(job || !hasReplay() || !videoSupported()) return;
  job = {aborted: false, ended: false};
  hideVideoReady();
  recLabel.textContent = 'RENDERING';
  recBadge.style.display = '';
  let file = null;
  try{ file = await render(); }
  catch(e){ console.error('video export failed:', e); }
  job = null;
  recBadge.style.display = 'none';
  if(!file) return;
  if(video) URL.revokeObjectURL(video.url);
  video = {file, url: URL.createObjectURL(file)};
  // the OS share sheet only where the browser can hand a file to it
  shareBtn.style.display =
    (navigator.canShare && navigator.canShare({files: [video.file]})) ? '' : 'none';
  readyRow.style.display = '';
}

// leaving the play view discards the export
export function abortExport(){ if(job) job.aborted = true; }
// clicking the RENDERING badge cancels in place: abort the job and hand the
// player a fresh attempt (the replay bail inside manualReset ends the tape,
// which the onReplayEnd hook below turns into job.aborted as well)
recBadge.onclick = ()=> { abortExport(); if(G.replaying) manualReset(); };

async function render(){
  const total = replayTicks() + TAIL_TICKS;
  const [vc, ac] = await Promise.all([pickVideoConfig(), pickAudioConfig()]);
  if(!vc || !ac) return null;

  const {fw, fh, pad} = frameSize(vc.scale);
  const target = new ArrayBufferTarget();
  const muxer = new Muxer({
    target,
    video: {codec: vc.mux, width: fw, height: fh},
    audio: {codec: ac.mux, numberOfChannels: 1, sampleRate: SR},
    fastStart: 'in-memory',
  });
  let encErr = null;
  const venc = new VideoEncoder({
    output: (chunk, meta) => muxer.addVideoChunk(chunk, meta),
    error: e => { encErr = e; },
  });
  venc.configure(vc.cfg);
  const aenc = new AudioEncoder({
    output: (chunk, meta) => muxer.addAudioChunk(chunk, meta),
    error: e => { encErr = e; },
  });
  aenc.configure(ac.cfg);

  // all sfx the replay fires land here, each at its own tick's second
  const oac = new OfflineAudioContext(1, Math.ceil((total/FPS + 1.5) * SR), SR);
  setSfxTarget({ctx: oac, dest: oac.destination, now: () => G.ticks/FPS});

  // raise the backing store to the export resolution (CSS owns the on-screen
  // size, so the player just sees a sharper canvas during the render)
  const liveW = cv.width, liveH = cv.height, liveScale = cv.width / W;
  cv.width = W*vc.scale; cv.height = H*vc.scale;
  ctx.setTransform(vc.scale, 0, 0, vc.scale, 0, 0);

  // the 9:16 frame the encoder actually sees: a black title band across the
  // top (game title in white, like the app's own chrome), game render below
  const fc = new OffscreenCanvas(fw, fh);
  const fctx = fc.getContext('2d', {alpha: false});
  fctx.fillStyle = '#000';
  fctx.fillRect(0, 0, fw, pad);
  fctx.fillStyle = '#fff';
  fctx.font = `700 ${Math.round(pad*0.38)}px system-ui,Segoe UI,Roboto,sans-serif`;
  fctx.textAlign = 'center';
  fctx.textBaseline = 'middle';
  fctx.fillText('Axolotl Apple Climb', fw/2, pad/2 + pad*0.03);
  const composite = () => fctx.drawImage(cv, 0, pad);

  // a bail (R / reset) or divergence ends the replay without reaching 'done' —
  // nothing worth sharing on that tape
  onReplayEnd(() => {
    if(!job) return;
    job.ended = true;
    if(G.state.mode !== 'done') job.aborted = true;
  });

  G.exporting = true;   // frame() stands down: this loop owns tick+draw now
  startReplay();
  try{
    for(let t = 0; t < total && !job.aborted; t++){
      tick();
      draw(t * 1000/FPS);   // deterministic cosmetic clock, one frame per tick
      composite();
      const vf = new VideoFrame(fc, {
        timestamp: Math.round(t * 1e6/FPS),
        duration: Math.round(1e6/FPS),
      });
      // sparse keyframes: intra frames cost ~10× a predicted frame, and these
      // clips are watched start-to-finish, so spend the bits on quality instead
      venc.encode(vf, {keyFrame: t % 300 === 0});
      vf.close();
      if(encErr) throw encErr;
      // keep the page breathing and the badge honest; also lets the encoder
      // queue drain rather than piling raw frames into memory
      if(venc.encodeQueueSize > 8 || t % 15 === 0){
        recLabel.textContent = `RENDERING ${Math.round(t/total*100)}%`;
        await raf();
        while(venc.encodeQueueSize > 8){ await raf(); if(encErr) throw encErr; }
      }
    }
    if(job.aborted) return null;
    // the run never reached its ending inside the tick budget (a diverged
    // sim) — clean up and share nothing
    if(!job.ended){ endReplay(); return null; }
    recLabel.textContent = 'ENCODING';
    await venc.flush();

    // now realize the soundtrack the run scheduled, and encode it
    setSfxTarget(null);
    const abuf = await oac.startRendering();
    const data = abuf.getChannelData(0);
    for(let off = 0; off < data.length; off += SR){
      const n = Math.min(SR, data.length - off);
      aenc.encode(new AudioData({
        format: 'f32-planar', sampleRate: SR, numberOfChannels: 1,
        numberOfFrames: n, timestamp: Math.round(off/SR * 1e6),
        data: data.subarray(off, off + n),
      }));
      if(encErr) throw encErr;
    }
    await aenc.flush();

    muxer.finalize();
    return new File([target.buffer], 'axolotl-run.mp4', {type: 'video/mp4'});
  } finally {
    G.exporting = false;
    setSfxTarget(null);
    if(G.replaying) endReplay();
    try{ venc.close(); aenc.close(); }catch(e){/* already closed */}
    cv.width = liveW; cv.height = liveH;
    ctx.setTransform(liveScale, 0, 0, liveScale, 0, 0);
  }
}

// fresh end screens hide the stale "video ready" row (winScreen hides it too,
// via its own element handle, to stay import-cycle-free)
export function hideVideoReady(){ readyRow.style.display = 'none'; }

shareBtn.onclick = async ()=>{
  if(!video) return;
  try{ await navigator.share({files: [video.file]}); }
  catch(e){ /* user dismissed the sheet */ }
};
saveBtn.onclick = ()=>{
  if(!video) return;
  const a = document.createElement('a');
  a.href = video.url;
  a.download = video.file.name;
  a.click();
};
