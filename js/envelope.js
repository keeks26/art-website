/**
 * Floating kraft-paper envelope in the bottom-right corner of the screen. It drifts gently, gives one short
 * shake every two minutes, and calls `onOpen` when clicked (for now the "Newsletter coming soon"
 * note). Styles: css/newsletter.css.
 * Mounted by js/newsletter.js; page scripts don't need to call it.
 *
 * Reduced motion: no drift and no shake (CSS + the shake timer checks the media query).
 * Phones (≤720px): the envelope tucks away while any `avoid` element fills the lower three quarters
 * of the screen (the wall of paintings, the footer), so it never covers the art.
 * Any size: it also tucks away while a `keepClear` element (e.g. the work page's links and buttons)
 * comes within 24px of its resting place.
 */

const SHAKE_EVERY_MS = 2 * 60 * 1000;
const DEBUG_SHAKE_EVERY_MS = 3000; // ?shake=1: shake soon and often, for checking the animation
const CLEARANCE_PX = 24;

// Kraft paper: warm brown gradients, a fine grain (SVG noise clipped to the shape), the folds of
// the back flaps, a faint creased fold across the middle and a cream stamp with a postmark.
const ICON = `
  <svg class="envelope__art" viewBox="0 0 68 48" width="68" height="48" aria-hidden="true" focusable="false">
    <defs>
      <linearGradient id="env-kraft" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0" stop-color="#D3AF85" />
        <stop offset=".55" stop-color="#C69E71" />
        <stop offset="1" stop-color="#B58B5D" />
      </linearGradient>
      <linearGradient id="env-kraft-flap" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0" stop-color="#C9A378" />
        <stop offset="1" stop-color="#BC9366" />
      </linearGradient>
      <filter id="env-grain" x="0" y="0" width="100%" height="100%" color-interpolation-filters="sRGB">
        <feTurbulence type="fractalNoise" baseFrequency="1.3" numOctaves="2" seed="7" result="noise" />
        <feColorMatrix in="noise" type="matrix" values="0 0 0 0 .3  0 0 0 0 .2  0 0 0 0 .1  0 0 0 -.9 .5" result="specks" />
        <feComposite in="specks" in2="SourceGraphic" operator="in" result="grain" />
        <feMerge><feMergeNode in="SourceGraphic" /><feMergeNode in="grain" /></feMerge>
      </filter>
    </defs>
    <g filter="url(#env-grain)">
      <rect x="1" y="1" width="66" height="46" rx="2" fill="url(#env-kraft)" stroke="#7A5532" stroke-opacity=".6" />
      <path d="M1 31.5C18 30.6 44 32.4 67 31.2" fill="none" stroke="#6E4A28" stroke-opacity=".16" stroke-width=".8" />
      <path d="M1 32.3C18 31.4 44 33.2 67 32" fill="none" stroke="#FFF3DD" stroke-opacity=".28" stroke-width=".7" />
      <path d="M1.5 46.5 26 25M66.5 46.5 42 25" fill="none" stroke="#6E4A28" stroke-opacity=".38" />
      <path d="M2.6 46.5 26.6 25.8M65.4 46.5 41.4 25.8" fill="none" stroke="#FFF3DD" stroke-opacity=".22" stroke-width=".7" />
      <path d="M1.5 3 34 29.2 66.5 3" fill="none" stroke="#5E3E20" stroke-opacity=".18" stroke-width="1.6" />
      <path d="M1.5 2 34 28 66.5 2" fill="url(#env-kraft-flap)" stroke="#7A5532" stroke-opacity=".6" stroke-linejoin="round" />
      <path d="M5 4.2 34 27.1 63 4.2" fill="none" stroke="#FFF3DD" stroke-opacity=".2" stroke-width=".7" />
      <rect x="51.5" y="6" width="10" height="12" fill="#F1E7D4" stroke="#B08A3E" stroke-width=".8" stroke-dasharray="1.6 1.2" />
      <path d="M45 9.5q2.5-1.6 5 0t5 0t5 0M45 12.5q2.5-1.6 5 0t5 0t5 0" fill="none" stroke="#4A3320" stroke-opacity=".45" stroke-width=".7" />
    </g>
  </svg>`;

/**
 * @param {{ onOpen: () => void, onHide?: () => void, label?: string, avoid?: string,
 *   keepClear?: string, debugShake?: boolean }} options
 *   onOpen: called on click / Enter / Space;
 *   onHide: called when the envelope tucks away (e.g. to close what it opened);
 *   label: the button's accessible name;
 *   avoid: selector list of elements the envelope must not cover on phones;
 *   keepClear: selector list of elements the envelope keeps at least 24px away from, at any size;
 *   debugShake: shake after a second, then every few seconds (for screenshots and testing).
 * @returns {{ element: HTMLButtonElement, shake: () => void }}
 */
export function mountEnvelope({
  onOpen, onHide, label = 'Newsletter', avoid = '', keepClear = '', debugShake = false,
}) {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'envelope';
  button.setAttribute('aria-label', label);
  button.setAttribute('aria-haspopup', 'dialog');
  // .envelope__slide does the tuck-away, so the button's own box always marks its resting place
  button.innerHTML = `<span class="envelope__slide"><span class="envelope__float"><span class="envelope__shake">${ICON}</span></span></span>`;
  button.addEventListener('click', () => onOpen());
  document.body.append(button);

  const shaker = button.querySelector('.envelope__shake');
  const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
  const shake = () => {
    if (reduceMotion.matches || document.hidden || !button.classList.contains('is-visible')) return;
    shaker.classList.remove('is-shaking');
    void shaker.offsetWidth; // restart the animation if it is somehow still running
    shaker.classList.add('is-shaking');
  };
  shaker.addEventListener('animationend', () => shaker.classList.remove('is-shaking'));
  if (debugShake) window.setTimeout(() => { shake(); window.setInterval(shake, DEBUG_SHAKE_EVERY_MS); }, 1000);
  else window.setInterval(shake, SHAKE_EVERY_MS);

  const phone = window.matchMedia('(max-width: 720px)');
  let ticking = false;
  const update = () => {
    ticking = false;
    const overArt = phone.matches && avoid !== '' && [...document.querySelectorAll(avoid)].some((node) => {
      const r = node.getBoundingClientRect();
      return r.height > 0 && r.top < window.innerHeight && r.bottom > window.innerHeight * 0.25;
    });
    let crowded = false;
    if (!overArt && keepClear !== '') {
      const e = button.getBoundingClientRect();
      crowded = [...document.querySelectorAll(keepClear)].some((node) => {
        const r = node.getBoundingClientRect();
        return r.width > 0 && r.height > 0
          && r.left < e.right + CLEARANCE_PX && r.right > e.left - CLEARANCE_PX
          && r.top < e.bottom + CLEARANCE_PX && r.bottom > e.top - CLEARANCE_PX;
      });
    }
    const hide = overArt || crowded;
    if (hide && button.classList.contains('is-visible')) onHide?.();
    button.classList.toggle('is-visible', !hide);
    button.inert = hide; // tucked away: out of the tab order too
  };
  const schedule = () => {
    if (!ticking) { ticking = true; requestAnimationFrame(update); }
  };
  window.addEventListener('scroll', schedule, { passive: true });
  window.addEventListener('resize', schedule, { passive: true });
  phone.addEventListener('change', schedule);
  // content that renders late (the work page's label) moves things without a scroll
  new ResizeObserver(schedule).observe(document.body);
  // first paint off-screen, then slide in from the edge
  requestAnimationFrame(schedule);

  return { element: button, shake };
}
