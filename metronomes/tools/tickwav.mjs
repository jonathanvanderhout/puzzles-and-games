// Render the tick to a .wav to listen to it outside the app: node tools/tickwav.mjs out.wav
import { writeFileSync } from 'fs';
import { renderTick } from '../src/audio/tick.js';
const sr = 48000, d = renderTick(sr), out = process.argv[2] || 'tick.wav';
// four ticks at 208/min so it sounds like a metronome, not one blip
const gap = Math.round(sr*60/208), total = gap*4;
const pcm = Buffer.alloc(44 + total*2);
pcm.write('RIFF',0); pcm.writeUInt32LE(36+total*2,4); pcm.write('WAVEfmt ',8); pcm.writeUInt32LE(16,16);
pcm.writeUInt16LE(1,20); pcm.writeUInt16LE(1,22); pcm.writeUInt32LE(sr,24); pcm.writeUInt32LE(sr*2,28);
pcm.writeUInt16LE(2,32); pcm.writeUInt16LE(16,34); pcm.write('data',36); pcm.writeUInt32LE(total*2,40);
for(let k=0;k<4;k++) d.forEach((v,i)=>pcm.writeInt16LE(Math.round(v*0.8*32767), 44 + (k*gap+i)*2));
writeFileSync(out, pcm);
const env=[]; const W=sr*0.005; for(let w=0;w<d.length;w+=W){ let e=0; for(let i=w;i<Math.min(d.length,w+W);i++) e+=d[i]*d[i]; env.push(Math.sqrt(e/W).toFixed(3)); }
console.log('wrote', out, '| rms per 5 ms:', env.join(' '));
