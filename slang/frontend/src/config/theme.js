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
