// Tunable parameters. `PARAMS` groups drive the tuning-panel sliders; `P` is the
// flat table of live values that the whole game reads at use-site (mutated in
// place by the sliders, so importers see edits live). `DEFAULTS` snapshots the
// starting values for the "reset to defaults" button.
//
// The `materials` group is generated from MATERIALS (art.js) — those sliders
// write back into MATERIALS itself, which is the source of truth for material
// physics shared with the level designer.
import { MATERIALS } from '../render/art.js';

export const PARAMS = {
  physics: [
    {k:'gravity',      label:'Gravity',         v:14,   min:0,   max:30,  step:0.1},
    {k:'restitution',  label:'Bounciness',      v:0.3,  min:0,   max:1,   step:0.01},
    {k:'friction',     label:'Skin friction',   v:0.8,  min:0,   max:2,   step:0.01},
    {k:'floorFriction',label:'Floor friction',  v:1.0,  min:0,   max:2,   step:0.01},
    {k:'rollResist',   label:'Roll resist',     v:1.2,  min:0,   max:5,   step:0.05},
    {k:'airDrag',      label:'Air drag',        v:0.05, min:0,   max:3,   step:0.01},
    {k:'headRadius',   label:'Axolotl size',    v:0.3,  min:0.15,max:0.8, step:0.01},
  ],
  sling: [
    {k:'launch',      label:'Launch power',   v:7.5,  min:1,   max:16,  step:0.1},
    {k:'maxStretch',  label:'Max stretch',    v:2.5,  min:0.5, max:5,   step:0.05},
    {k:'hang',        label:'Tongue length',  v:0.8,  min:0.2, max:2,   step:0.01},
    {k:'ropeK',       label:'Tongue stiffness',v:40,  min:5,   max:200, step:1},
    {k:'ropeDamp',    label:'Tongue damping', v:1.6,  min:0,   max:5,   step:0.05},
    {k:'grabRadius',  label:'Grab radius',    v:1.0,  min:0.3, max:2,   step:0.05},
  ],
  wind: [
    {k:'puffForce', label:'Puff strength',  v:7.3, min:0,   max:10,  step:0.1},
    {k:'puffDead',  label:'Puff dead zone', v:1.5, min:0.5, max:4,   step:0.05},
    {k:'puffPer',   label:'Puffs per apple',v:10,  min:1,   max:30,  step:1},
  ],
  endless: [
    {k:'spikeRise', label:'Thorn rise (m/s)', v:0.5, min:0, max:3, step:0.05},
  ],
  assist: [
    {k:'attachPad',   label:'Apple catch pad',v:0.4,  min:0,   max:1.5, step:0.01},
    {k:'cooldown',    label:'Re-grab delay',  v:10,   min:0,   max:40,  step:1},
    {k:'exitRadius',  label:'Vortex radius',  v:0.7,  min:0.3, max:2,   step:0.05},
    {k:'settle',      label:'Settle→grab (s)',v:0.4,  min:0.1, max:3,   step:0.1},
  ],
  // one friction/bounce/density trio per material — MATERIALS (art.js) is
  // the source of truth, these sliders write back into it live
  materials: Object.entries(MATERIALS).flatMap(([mk, M])=>[
    {k:`mat_${mk}_friction`,    label:`${M.label} friction`, v:M.friction,    min:0,   max:2, step:0.01},
    {k:`mat_${mk}_restitution`, label:`${M.label} bounce`,   v:M.restitution, min:0,   max:1, step:0.01},
    {k:`mat_${mk}_density`,     label:`${M.label} density`,  v:M.density,     min:0.1, max:5, step:0.1},
  ]),
};
export const P = {};   // flat live values
for(const g of Object.values(PARAMS)) for(const p of g) P[p.k] = p.v;
export const DEFAULTS = {...P};
