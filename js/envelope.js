/**
 * Floating paper envelope at the right edge of the screen. It drifts gently, gives one short shake
 * every two minutes, and calls `onOpen` when clicked (the newsletter popup). Styles: css/newsletter.css.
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

const ICON = `
  <svg class="envelope__art" viewBox="0 0 68 48" width="68" height="48" aria-hidden="true" focusable="false">
    <rect class="envelope__paper" x="1" y="1" width="66" height="46" rx="2" />
    <path class="envelope__fold" d="M1.5 46.5 26 25M66.5 46.5 42 25" />
    <path class="envelope__flap" d="M1.5 2 34 28 66.5 2" />
    <rect class="envelope__stamp" x="52" y="6.5" width="9" height="11" />
  </svg>`;

/**
 * @param {{ onOpen: () => void, avoid?: string, keepClear?: string, debugShake?: boolean }} options
 *   onOpen: called on click / Enter / Space;
 *   avoid: selector list of elements the envelope must not cover on phones;
 *   keepClear: selector list of elements the envelope keeps at least 24px away from, at any size;
 *   debugShake: shake after a second, then every few seconds (for screenshots and testing).
 * @returns {{ element: HTMLButtonElement, shake: () => void }}
 */
export function mountEnvelope({ onOpen, avoid = '', keepClear = '', debugShake = false }) {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'envelope';
  button.setAttribute('aria-label', 'Subscribe to the newsletter');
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
