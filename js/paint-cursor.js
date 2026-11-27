// Paint drops: every primary mouse/pen press leaves a short-lived acrylic splatter where it landed.
// The brush cursor itself is pure CSS (css/paint-cursor.css).
//
// Splatters come from Paint Engine (js/vendor/paint-engine.js, MIT), loaded on the first mouse/pen
// move or press so it stays off the critical path. One engine paints into a small detached "stamp"
// canvas; each drop copies the stamp into its own little canvas at the press point, and that canvas
// is faded by the compositor (Web Animations on opacity/transform) and then removed. So a drop costs
// one splat render plus one small drawImage; nothing repaints the full viewport, and the engine's
// sprite pool is built once instead of per drop.

// Her palette: cobalt, pastel purple, lilac, gold leaf, ink, monstera green. Ink and cobalt vanish on
// dark sections (the Rooms band, the footer), so presses there pick from the light colours only.
const PALETTE = ['#1D3B78', '#C8B4E8', '#A98BD6', '#B08A3E', '#12161F', '#5E8C61'];
const PALETTE_ON_DARK = ['#C8B4E8', '#A98BD6', '#B08A3E', '#5E8C61'];
const IGNORE = [
  'input', 'textarea', 'select', 'option', '[contenteditable]:not([contenteditable="false"])',
  '[data-paint-ignore]', '.room', 'dialog[open]', '.nl-dialog',
].join(',');
const STAMP = 288; // CSS px: the stamp canvas, room for the largest drop and its flung droplets
const SIZE_MIN = 28, SIZE_MAX = 50; // diameter of a drop's body, CSS px
const ENGINE_SIZE = 0.7; // engine `size` per px of body diameter (measured on screen)
const HOLD = 1000, DRY = 1000, MAX_DROPS = 12; // ms at full colour, ms fading out
const OPACITY = 0.75; // a drop's full colour

const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
const drops = [];
let layer = null;
let stamp = null; // { engine, canvas }
let loading = null;
let pending = [];

const rand = (a, b) => a + Math.random() * (b - a);
const pickColor = (palette, not) => {
  let c;
  do c = palette[Math.floor(Math.random() * palette.length)]; while (c === not);
  return c;
};

// Is the first opaque background behind `el` dark?
function onDark(el) {
  for (; el; el = el.parentElement) {
    const [r, g, b, a = 1] = getComputedStyle(el).backgroundColor.match(/[\d.]+/g) || [];
    if (+a > 0.5) return 0.2126 * r + 0.7152 * g + 0.0722 * b < 90;
  }
  return false;
}

function load() {
  loading ||= import('./vendor/paint-engine.js').then(() => {
    const canvas = document.createElement('canvas');
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const engine = globalThis.PaintEngine.createPaintEngine({ canvas, palette: PALETTE, paper: false, dpr });
    engine.resize(STAMP, STAMP);
    stamp = { engine, canvas };
    for (const p of pending) drop(p.x, p.y, p.dark);
    pending = [];
  }).catch(() => { pending = null; }); // no paint then; the page keeps working
  return loading;
}

function drop(x, y, dark) {
  const { engine, canvas } = stamp;
  const palette = dark ? PALETTE_ON_DARK : PALETTE;
  const c = STAMP / 2;
  const d = rand(SIZE_MIN, SIZE_MAX);
  const color = pickColor(palette);
  engine.clear();
  engine.splat(c, c, { size: d * ENGINE_SIZE, color, seed: (Math.random() * 1e9) | 0 });
  // Mostly one colour; now and then a smaller second colour lands in the first.
  if (Math.random() < 0.2) {
    const a = Math.random() * Math.PI * 2, r = d * 0.18;
    engine.splat(c + Math.cos(a) * r, c + Math.sin(a) * r, {
      size: d * ENGINE_SIZE * 0.45, color: pickColor(palette, color), seed: (Math.random() * 1e9) | 0,
    });
  }
  engine.flush(); // composite now, so the stamp holds the finished pixels

  const el = document.createElement('canvas');
  el.className = 'paint-drop';
  el.width = canvas.width; el.height = canvas.height;
  el.style.width = el.style.height = STAMP + 'px';
  el.getContext('2d').drawImage(canvas, 0, 0);
  const at = `translate(${x - c}px, ${y - c}px)`;
  el.style.transform = at;

  if (!layer) {
    layer = document.createElement('div');
    layer.className = 'paint-drops';
    layer.setAttribute('aria-hidden', 'true');
  }
  if (!layer.isConnected) document.body.append(layer);
  layer.append(el);
  drops.push(el);
  while (drops.length > MAX_DROPS) remove(drops[0]);

  const reduce = reducedMotion.matches;
  const fade = reduce ? 200 : DRY;
  const frames = reduce
    ? [{ opacity: OPACITY }, { opacity: OPACITY, offset: HOLD / (HOLD + fade) }, { opacity: 0 }]
    : [
        { opacity: OPACITY, transform: `${at} scale(1)` },
        { opacity: OPACITY, transform: `${at} scale(1)`, offset: HOLD / (HOLD + fade) },
        { opacity: 0, transform: `${at} scale(0.86)` },
      ];
  el.animate(frames, { duration: HOLD + fade, easing: 'linear', fill: 'forwards' })
    .finished.then(() => remove(el), () => {});
}

function remove(el) {
  const i = drops.indexOf(el);
  if (i < 0) return;
  drops.splice(i, 1);
  el.remove();
  el.width = el.height = 0; // release the backing store now
}

function eligible(e) {
  return e.isTrusted && (e.pointerType === 'mouse' || e.pointerType === 'pen');
}

function onMove(e) {
  if (!eligible(e)) return;
  window.removeEventListener('pointermove', onMove, true);
  load();
}

function onDown(e) {
  if (!eligible(e) || e.button !== 0 || !e.isPrimary) return;
  load();
  // Presses on the scrollbar land on <html> outside its client box.
  const root = document.documentElement;
  if (e.clientX >= root.clientWidth || e.clientY >= root.clientHeight) return;
  const t = e.target;
  if (!(t instanceof Element) || t.closest(IGNORE) || document.querySelector('dialog[open], .room.is-open')) return;
  const dark = onDark(t);
  if (stamp) drop(e.clientX, e.clientY, dark);
  else pending?.push({ x: e.clientX, y: e.clientY, dark });
}

// Capture + passive: we only watch; nothing here can delay or cancel the press.
window.addEventListener('pointermove', onMove, { capture: true, passive: true });
window.addEventListener('pointerdown', onDown, { capture: true, passive: true });
