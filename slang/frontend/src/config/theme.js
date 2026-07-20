// Dev-only style tuning. This is the visual counterpart to config/params.js:
// where PARAMS drives the physics sliders, STYLE drives the "Style" tab of the
// dev panel. Each entry names a CSS custom property from the token system in
// index.html — colours get a native swatch, numeric shape values get a slider.
// Editing writes straight to documentElement.style.setProperty(), re-theming
// the whole app live since every surface reads these via var().
//
// COLOURS are intentionally just six seeds. The rest of the palette (shades,
// lines, scrims, button/card colours) is derived from these in :root via
// color-mix(), so retuning one seed moves its whole ramp coherently — there is
// deliberately no dial for the derived tokens. SHAPE tokens (radii, borders,
// button/panel dimensions) are exposed directly. Nothing is baked in until you
// hit "Copy CSS" and paste the :root block back into index.html.
export const STYLE = {
  'Colours (seeds)': [
    {k:'--c-bg',      label:'Background',    type:'color'},
    {k:'--c-surface', label:'Surface',       type:'color'},
    {k:'--c-ink',     label:'Text',          type:'color'},
    {k:'--c-accent',  label:'Accent · green', type:'color'},
    {k:'--c-info',    label:'Primary · blue', type:'color'},
    {k:'--c-danger',  label:'Danger · red',  type:'color'},
  ],
  'Shape scale': [
    {k:'--r-sm',     label:'Radius small',  type:'range', min:0, max:20, step:1,   unit:'px'},
    {k:'--r-md',     label:'Radius medium', type:'range', min:0, max:24, step:1,   unit:'px'},
    {k:'--r-lg',     label:'Radius large',  type:'range', min:0, max:28, step:1,   unit:'px'},
    {k:'--r-pill',   label:'Radius pill',   type:'range', min:0, max:40, step:1,   unit:'px'},
    {k:'--border-w', label:'Border width',  type:'range', min:0, max:4,  step:0.5, unit:'px'},
  ],
  'Buttons': [
    {k:'--btn-radius', label:'Corner radius', type:'range', min:0,   max:24,  step:1,   unit:'px'},
    {k:'--btn-pad-y',  label:'Padding Y',     type:'range', min:2,   max:20,  step:1,   unit:'px'},
    {k:'--btn-pad-x',  label:'Padding X',     type:'range', min:4,   max:32,  step:1,   unit:'px'},
    {k:'--btn-font',   label:'Font size',     type:'range', min:10,  max:22,  step:1,   unit:'px'},
    {k:'--btn-weight', label:'Font weight',   type:'range', min:400, max:800, step:100, unit:''},
    {k:'--btn-bw',     label:'Border width',  type:'range', min:0,   max:4,   step:0.5, unit:'px'},
  ],
  'Containers': [
    {k:'--card-radius', label:'Corner radius', type:'range', min:0, max:28, step:1,   unit:'px'},
    {k:'--card-bw',     label:'Border width',  type:'range', min:0, max:4,  step:0.5, unit:'px'},
  ],
  'End panel': [
    {k:'--panel-alpha', label:'Transparency', type:'range', min:0, max:1,  step:0.02, unit:''},
    {k:'--panel-blur',  label:'Blur',         type:'range', min:0, max:12, step:0.5,  unit:'px'},
  ],
};

// One-click looks. Each preset sets every tunable token above (values carry
// their units so they can be written straight to :root). "Ocean Slate" is
// the shipped default, kept first as a way back after exploring.
export const PRESETS = [
  // Ocean Glass's water palette on Midnight Slate's shape/spacing scale — the
  // crisper corners and denser buttons without the heavy pill-rounding.
  {name:'Ocean Slate', values:{
    '--c-bg':'#0a1a2a','--c-surface':'#14324d','--c-ink':'#d8ecf7',
    '--c-accent':'#6fe3c1','--c-info':'#6fc2ff','--c-danger':'#e07a8b',
    '--r-sm':'8px','--r-md':'11px','--r-lg':'14px','--r-pill':'20px','--border-w':'1px',
    '--btn-radius':'8px','--btn-pad-y':'6px','--btn-pad-x':'12px','--btn-font':'13px','--btn-weight':'400','--btn-bw':'1px',
    '--card-radius':'14px','--card-bw':'1px',
    '--panel-alpha':'0.66','--panel-blur':'2.5px',
  }},
  {name:'Midnight Slate', values:{
    '--c-bg':'#0e1420','--c-surface':'#1a2740','--c-ink':'#cdd6e4',
    '--c-accent':'#8ef0a0','--c-info':'#5cdbff','--c-danger':'#d0687f',
    '--r-sm':'8px','--r-md':'11px','--r-lg':'14px','--r-pill':'20px','--border-w':'1px',
    '--btn-radius':'8px','--btn-pad-y':'6px','--btn-pad-x':'12px','--btn-font':'13px','--btn-weight':'400','--btn-bw':'1px',
    '--card-radius':'14px','--card-bw':'1px',
    '--panel-alpha':'0.66','--panel-blur':'2.5px',
  }},
  {name:'Ember Forge', values:{
    '--c-bg':'#16100c','--c-surface':'#2c1e13','--c-ink':'#eadfd2',
    '--c-accent':'#ffb454','--c-info':'#f2784b','--c-danger':'#e2495b',
    '--r-sm':'4px','--r-md':'6px','--r-lg':'8px','--r-pill':'12px','--border-w':'1.5px',
    '--btn-radius':'4px','--btn-pad-y':'8px','--btn-pad-x':'16px','--btn-font':'14px','--btn-weight':'700','--btn-bw':'1.5px',
    '--card-radius':'8px','--card-bw':'1.5px',
    '--panel-alpha':'0.8','--panel-blur':'1px',
  }},
  {name:'Arctic Mist', values:{
    '--c-bg':'#e8eef6','--c-surface':'#ffffff','--c-ink':'#24303f',
    '--c-accent':'#2f9e63','--c-info':'#2b6fd6','--c-danger':'#c9405a',
    '--r-sm':'10px','--r-md':'14px','--r-lg':'18px','--r-pill':'24px','--border-w':'1px',
    '--btn-radius':'10px','--btn-pad-y':'8px','--btn-pad-x':'18px','--btn-font':'13px','--btn-weight':'600','--btn-bw':'1px',
    '--card-radius':'18px','--card-bw':'1px',
    '--panel-alpha':'0.86','--panel-blur':'6px',
  }},
  {name:'Neon Arcade', values:{
    '--c-bg':'#05060f','--c-surface':'#141433','--c-ink':'#e6e6ff',
    '--c-accent':'#00ffa3','--c-info':'#00e5ff','--c-danger':'#ff2e63',
    '--r-sm':'2px','--r-md':'3px','--r-lg':'4px','--r-pill':'6px','--border-w':'2px',
    '--btn-radius':'2px','--btn-pad-y':'6px','--btn-pad-x':'14px','--btn-font':'12px','--btn-weight':'700','--btn-bw':'2px',
    '--card-radius':'4px','--card-bw':'2px',
    '--panel-alpha':'0.5','--panel-blur':'0px',
  }},
  {name:'Deep Forest', values:{
    '--c-bg':'#0c1510','--c-surface':'#17291d','--c-ink':'#d6e5d8',
    '--c-accent':'#9ee87f','--c-info':'#6fd6b0','--c-danger':'#d97862',
    '--r-sm':'12px','--r-md':'16px','--r-lg':'20px','--r-pill':'28px','--border-w':'1px',
    '--btn-radius':'16px','--btn-pad-y':'8px','--btn-pad-x':'18px','--btn-font':'13px','--btn-weight':'500','--btn-bw':'1px',
    '--card-radius':'20px','--card-bw':'1px',
    '--panel-alpha':'0.7','--panel-blur':'4px',
  }},
  {name:'Sunset Sherbet', values:{
    '--c-bg':'#241b2e','--c-surface':'#3a2a4a','--c-ink':'#f4e6f0',
    '--c-accent':'#ffd166','--c-info':'#ff7eb6','--c-danger':'#ff5c7a',
    '--r-sm':'14px','--r-md':'18px','--r-lg':'24px','--r-pill':'36px','--border-w':'0px',
    '--btn-radius':'24px','--btn-pad-y':'10px','--btn-pad-x':'22px','--btn-font':'14px','--btn-weight':'700','--btn-bw':'0px',
    '--card-radius':'24px','--card-bw':'0px',
    '--panel-alpha':'0.76','--panel-blur':'8px',
  }},
  {name:'Paper Press', values:{
    '--c-bg':'#f4f1ea','--c-surface':'#fffdf7','--c-ink':'#2a2722',
    '--c-accent':'#4a8f4f','--c-info':'#3a6ea5','--c-danger':'#b3423a',
    '--r-sm':'3px','--r-md':'4px','--r-lg':'6px','--r-pill':'10px','--border-w':'1px',
    '--btn-radius':'3px','--btn-pad-y':'7px','--btn-pad-x':'14px','--btn-font':'13px','--btn-weight':'500','--btn-bw':'1px',
    '--card-radius':'6px','--card-bw':'1px',
    '--panel-alpha':'0.9','--panel-blur':'0px',
  }},
  {name:'Royal Ultraviolet', values:{
    '--c-bg':'#120a24','--c-surface':'#241448','--c-ink':'#ded1f7',
    '--c-accent':'#c48bff','--c-info':'#7f6bff','--c-danger':'#ff5e8a',
    '--r-sm':'10px','--r-md':'14px','--r-lg':'18px','--r-pill':'28px','--border-w':'1px',
    '--btn-radius':'12px','--btn-pad-y':'8px','--btn-pad-x':'18px','--btn-font':'13px','--btn-weight':'600','--btn-bw':'1px',
    '--card-radius':'18px','--card-bw':'1px',
    '--panel-alpha':'0.6','--panel-blur':'6px',
  }},
  {name:'Terminal Green', values:{
    '--c-bg':'#050b06','--c-surface':'#0d1b0f','--c-ink':'#9dffa8',
    '--c-accent':'#38ff70','--c-info':'#4dffdd','--c-danger':'#ff5f45',
    '--r-sm':'0px','--r-md':'0px','--r-lg':'0px','--r-pill':'0px','--border-w':'1px',
    '--btn-radius':'0px','--btn-pad-y':'6px','--btn-pad-x':'14px','--btn-font':'13px','--btn-weight':'400','--btn-bw':'1px',
    '--card-radius':'0px','--card-bw':'1px',
    '--panel-alpha':'0.8','--panel-blur':'0px',
  }},
  // Drafting-table cyanotype: one deep engineering blue everywhere, chalk-pale
  // ink, near-square corners and hairline borders. Reads "technical drawing",
  // which suits a game about plotting trajectories.
  {name:'Blueprint', values:{
    '--c-bg':'#0d2b4e','--c-surface':'#16406e','--c-ink':'#dbe9f8',
    '--c-accent':'#8fe3b4','--c-info':'#9cc9ff','--c-danger':'#ff8f7d',
    '--r-sm':'2px','--r-md':'3px','--r-lg':'4px','--r-pill':'8px','--border-w':'1px',
    '--btn-radius':'3px','--btn-pad-y':'7px','--btn-pad-x':'15px','--btn-font':'13px','--btn-weight':'500','--btn-bw':'1px',
    '--card-radius':'4px','--card-bw':'1px',
    '--panel-alpha':'0.82','--panel-blur':'1px',
  }},
  // Warm light theme — the two shipped light looks are both cool/neutral.
  // Sun-baked sand and cream with olive/teal/brick pulled from desert pottery;
  // gently rounded so it feels handmade rather than clinical.
  {name:'Desert Clay', values:{
    '--c-bg':'#ecdfc8','--c-surface':'#faf3e4','--c-ink':'#453528',
    '--c-accent':'#5e7e31','--c-info':'#347a8c','--c-danger':'#b1442e',
    '--r-sm':'8px','--r-md':'12px','--r-lg':'16px','--r-pill':'22px','--border-w':'1px',
    '--btn-radius':'12px','--btn-pad-y':'8px','--btn-pad-x':'17px','--btn-font':'13px','--btn-weight':'600','--btn-bw':'1px',
    '--card-radius':'16px','--card-bw':'1px',
    '--panel-alpha':'0.88','--panel-blur':'3px',
  }},
  // Near-monochrome pencil greys — the only truly neutral dark (Midnight Slate
  // leans navy). Colour is rationed to the three semantic seeds, slightly
  // muted, so pegs and shots carry all the saturation on screen.
  {name:'Graphite', values:{
    '--c-bg':'#131417','--c-surface':'#212328','--c-ink':'#d6d8dd',
    '--c-accent':'#63cf83','--c-info':'#6ea7e8','--c-danger':'#d96e6e',
    '--r-sm':'5px','--r-md':'7px','--r-lg':'9px','--r-pill':'14px','--border-w':'1px',
    '--btn-radius':'6px','--btn-pad-y':'7px','--btn-pad-x':'14px','--btn-font':'13px','--btn-weight':'600','--btn-bw':'1px',
    '--card-radius':'9px','--card-bw':'1px',
    '--panel-alpha':'0.78','--panel-blur':'2px',
  }},
  // Loud flat comic print: cream page, white panels, heavy black keylines and
  // chunky type with saturated primary fills. The maximal take on the game's
  // flat-fill art rule, where Paper Press is the minimal one.
  {name:'Pop Print', values:{
    '--c-bg':'#f6efdb','--c-surface':'#ffffff','--c-ink':'#191621',
    '--c-accent':'#0e8a3e','--c-info':'#2456d6','--c-danger':'#e02540',
    '--r-sm':'8px','--r-md':'10px','--r-lg':'12px','--r-pill':'20px','--border-w':'2.5px',
    '--btn-radius':'10px','--btn-pad-y':'8px','--btn-pad-x':'18px','--btn-font':'14px','--btn-weight':'800','--btn-bw':'2.5px',
    '--card-radius':'12px','--card-bw':'2.5px',
    '--panel-alpha':'0.94','--panel-blur':'0px',
  }},
  {name:'Ocean Glass', values:{
    '--c-bg':'#0a1a2a','--c-surface':'#14324d','--c-ink':'#d8ecf7',
    '--c-accent':'#6fe3c1','--c-info':'#6fc2ff','--c-danger':'#e07a8b',
    '--r-sm':'12px','--r-md':'16px','--r-lg':'22px','--r-pill':'32px','--border-w':'0.5px',
    '--btn-radius':'20px','--btn-pad-y':'9px','--btn-pad-x':'20px','--btn-font':'13px','--btn-weight':'500','--btn-bw':'0.5px',
    '--card-radius':'22px','--card-bw':'0.5px',
    '--panel-alpha':'0.4','--panel-blur':'10px',
  }},
];
