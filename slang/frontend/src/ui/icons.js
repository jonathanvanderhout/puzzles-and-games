// One icon vocabulary for the whole app.
//
// Two kinds of icon, matching the two kinds of thing an icon can be here:
//   • CHROME  → Lucide line icons, rendered as inline <svg> that inherits the
//               button's colour (currentColor) and size (1em). Used for utility
//               affordances: settings, reset, close, tabs, sorts…  See `icon()`.
//   • GLYPHS  → the actual in-game art from render/art.js, rendered to a small
//               canvas so a menu apple is literally THE apple. See `spriteCanvas()`.
//
// HTML carries placeholders — <span data-icon="settings"></span> — and
// hydrateIcons() fills them on boot. JS that builds innerHTML strings calls
// icon('settings') directly.
import {
  ArrowLeft, RotateCcw, Bot, Settings, Volume2, VolumeX, Maximize, Minimize,
  Expand, Shrink,
  User, Menu, ChevronRight, ChevronUp, ChevronDown, Clapperboard, Upload,
  Download, Target, Globe, Star,
  Clock, Flame, Trophy, Skull, Save, Pencil, X, Plus, Trash2, Wind, Timer, Check,
  Video, Share2, Link, Sparkles, BarChart3, Play, ThumbsUp,
} from 'lucide';

// kebab-name → Lucide IconNode. Extend as new chrome icons are needed; keeping
// the registry explicit (vs. importing all of lucide) keeps the bundle small.
const NODES = {
  'arrow-left': ArrowLeft, 'rotate-ccw': RotateCcw, bot: Bot, settings: Settings,
  'volume-2': Volume2, 'volume-x': VolumeX, maximize: Maximize, minimize: Minimize,
  expand: Expand, shrink: Shrink,
  user: User, menu: Menu, 'chevron-right': ChevronRight, 'chevron-up': ChevronUp,
  'chevron-down': ChevronDown, play: Play, clapperboard: Clapperboard,
  upload: Upload, download: Download, target: Target, globe: Globe, star: Star,
  clock: Clock, flame: Flame, trophy: Trophy, skull: Skull, save: Save,
  pencil: Pencil, x: X, plus: Plus, 'trash-2': Trash2, wind: Wind, timer: Timer,
  check: Check, video: Video, 'share-2': Share2, link: Link,
  sparkles: Sparkles, 'bar-chart-3': BarChart3, 'thumbs-up': ThumbsUp,
};

const XMLNS = 'http://www.w3.org/2000/svg';
const esc = (s) => String(s).replace(/"/g, '&quot;');

// Inline <svg> string for a chrome icon. size is any CSS length ('1em' scales
// with the surrounding font-size); stroke=currentColor makes it take the text
// colour, so the same markup reads correctly on any surface.
export function icon(name, { size = '1em', stroke = 2, cls = '' } = {}) {
  const node = NODES[name];
  if (!node) { console.warn('icon: unknown name', name); return ''; }
  const kids = node.map(([tag, attrs]) => {
    const a = Object.entries(attrs).map(([k, v]) => `${k}="${esc(v)}"`).join(' ');
    return `<${tag} ${a}/>`;
  }).join('');
  return `<svg xmlns="${XMLNS}" class="icon ${cls}" width="${size}" height="${size}"`
    + ` viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="${stroke}"`
    + ` stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${kids}</svg>`;
}

// Render a game sprite into a crisp px×px canvas. `draw(ctx, px)` gets a context
// already scaled for devicePixelRatio, so callers draw in CSS pixels within a
// px×px box. The returned <canvas> can be dropped straight into a button.
export function spriteCanvas(px, draw, { dpr = window.devicePixelRatio || 1, cls = '' } = {}) {
  const cv = document.createElement('canvas');
  cv.width = Math.round(px * dpr);
  cv.height = Math.round(px * dpr);
  cv.style.width = px + 'px';
  cv.style.height = px + 'px';
  cv.className = ('icon sprite ' + cls).trim();
  cv.setAttribute('aria-hidden', 'true');
  const ctx = cv.getContext('2d');
  ctx.scale(dpr, dpr);
  draw(ctx, px);
  return cv;
}

// Fill every <span data-icon="name"> under `root` with its chrome SVG.
// Idempotent (marks done), so it is safe to re-run after inserting new DOM.
// Optional per-element overrides: data-icon-size, data-icon-stroke.
export function hydrateIcons(root = document) {
  for (const el of root.querySelectorAll('[data-icon]')) {
    if (el.dataset.iconDone) continue;
    el.innerHTML = icon(el.dataset.icon, {
      size: el.dataset.iconSize || '1em',
      stroke: el.dataset.iconStroke ? Number(el.dataset.iconStroke) : 2,
    });
    el.dataset.iconDone = '1';
  }
}
