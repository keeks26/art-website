/**
 * Shared data layer for the Kirtana site.
 * Reads `data/works.json` and `data/site.json` (generated/edited by tools/build-works.mjs).
 * All paths in the data are relative to the site root; both index.html and work.html live there.
 *
 * @typedef {{ full: string, wall: string, wallSm?: string, thumb: string,
 *   px: [number, number], wallPx?: [number, number], wallSmPx?: [number, number] }} WorkImage
 * @typedef {{ image: WorkImage, widthCm: number, heightCm: number }} Panel
 * @typedef {{
 *   id: string, slug: string, title: string, sizeClass: 'large'|'medium'|'small',
 *   rank: number, order: number, widthCm: number, heightCm: number, sizeConfirmed: boolean,
 *   sizeUnit: 'cm'|'in', widthIn?: number, heightIn?: number, framedCm?: [number, number], model?: string,
 *   medium: string|null, year: number|null, price: number|null, currency: string,
 *   status: 'available'|'reserved'|'sold', description: string, panels: Panel[], gapCm: number
 * }} Work
 * @typedef {{ formAction: string, method: string, emailField: string, privacyUrl: string, termsUrl: string }} NewsletterConfig
 *   formAction "" → sign-up falls back to a mailto: to site.email (see js/newsletter.js)
 * @typedef {{ instagram?: string, youtube?: string, facebook?: string }} Socials  empty = not shown (js/footer.js)
 * @typedef {{ artist: string, email: string, intro: string, about: string[], shipping: string, currency: string,
 *   newsletter?: NewsletterConfig, socials?: Socials }} Site
 */

/** @type {Promise<Work[]>|null} */
let worksPromise = null;
/** @type {Promise<Site>|null} */
let sitePromise = null;

async function fetchJson(path) {
  const res = await fetch(path, { cache: 'no-cache' });
  if (!res.ok) throw new Error(`Could not load ${path} (${res.status})`);
  return res.json();
}

/**
 * All works in global display order (Large by rank, then Medium, then Small). Cached per page load.
 * @returns {Promise<Work[]>}
 */
export function loadWorks() {
  worksPromise ??= fetchJson('data/works.json').then((data) =>
    [...data.works].sort((a, b) => a.order - b.order)
  );
  return worksPromise;
}

/**
 * Site-wide copy and settings. Cached per page load.
 * @returns {Promise<Site>}
 */
export function loadSite() {
  sitePromise ??= fetchJson('data/site.json');
  return sitePromise;
}

/**
 * One work by id (e.g. "large-1"), or `undefined` if unknown.
 * @param {string} id
 * @returns {Promise<Work|undefined>}
 */
export async function getWork(id) {
  const works = await loadWorks();
  return works.find((w) => w.id === id);
}

/**
 * Previous and next work in display order, wrapping around at the ends.
 * @param {string} id
 * @returns {Promise<{ prev: Work|undefined, next: Work|undefined }>}
 */
export async function neighbors(id) {
  const works = await loadWorks();
  const i = works.findIndex((w) => w.id === id);
  if (i === -1 || works.length < 2) return { prev: undefined, next: undefined };
  return {
    prev: works[(i - 1 + works.length) % works.length],
    next: works[(i + 1) % works.length],
  };
}

const cmFormat = new Intl.NumberFormat('en-GB', { maximumFractionDigits: 1 });
const inFormat = new Intl.NumberFormat('en-GB', { maximumFractionDigits: 2 });
const wholeFormat = new Intl.NumberFormat('en-GB', { maximumFractionDigits: 0 });
const CM_PER_IN = 2.54;

const PANEL_WORDS = ['', 'One panel', 'Two panels', 'Three panels', 'Four panels'];

/** @param {{ heightIn?: number, widthIn?: number, heightCm: number, widthCm: number }} s */
const inches = (s) => [s.heightIn ?? s.heightCm / CM_PER_IN, s.widthIn ?? s.widthCm / CM_PER_IN];

/**
 * What a label measures: the work itself, or — for multi-panel works whose panels are all the same
 * size — one panel (shown with " each"), since an overall width including the hanging gap is not
 * a canvas size she stated.
 * @param {Work} work
 */
function sizeSubject(work) {
  const ps = work.panels ?? [];
  const same = ps.length > 1 && ps.every((p) => p.widthCm === ps[0].widthCm && p.heightCm === ps[0].heightCm);
  return same ? { s: ps[0], each: ' each' } : { s: work, each: '' };
}

/**
 * Size as a gallery label writes it: height × width, in the unit she gave it (`sizeUnit`):
 * inches ("72 × 48 in") or cm ("90 × 61.5 cm"). Prefixed with "≈ " while `sizeConfirmed` is false.
 * Multi-panel works with equal panels give one panel's size + " each" ("24 × 18 in each") and add
 * the panel count unless `panels: false`.
 * For display, put it on the page with `setNumeric(el, formatSize(work))` (tabular digits without
 * the digit-wide decimal point); use the plain string as-is for aria-labels, mail subjects, canvas text.
 * @param {Work} work
 * @param {{ panels?: boolean }} [options] panels: append ", two panels" for multi-panel works (default true)
 * @returns {string} e.g. "72 × 48 in", "≈ 90 × 61.5 cm" or "24 × 18 in each, two panels"
 */
export function formatSize(work, { panels = true } = {}) {
  const approx = work.sizeConfirmed ? '' : '≈ ';
  const { s, each } = sizeSubject(work);
  let text;
  if (work.sizeUnit === 'in') {
    const [h, w] = inches(s);
    text = `${approx}${inFormat.format(h)} × ${inFormat.format(w)} in${each}`;
  } else {
    text = `${approx}${cmFormat.format(s.heightCm)} × ${cmFormat.format(s.widthCm)} cm${each}`;
  }
  const note = formatPanels(work);
  if (panels && note) text += `, ${note.toLowerCase()}`;
  return text;
}

/**
 * The same size in the other unit, for secondary display next to `formatSize` (height × width):
 * inch works give whole cm ("183 × 122 cm"); cm works give inches rounded to the nearest 0.5
 * ("≈ 35.5 × 24 in"). Equal-panel works give one panel + " each", like `formatSize`.
 * Prefixed with "≈ " while `sizeConfirmed` is false; no panel note.
 * Display it with `setNumeric`/`appendNumeric` like `formatSize`.
 * @param {Work} work
 * @returns {string} e.g. "183 × 122 cm", "61 × 46 cm each" or "≈ 22 × 16.5 in"
 */
export function formatSizeAlt(work) {
  const approx = work.sizeConfirmed ? '' : '≈ ';
  const { s, each } = sizeSubject(work);
  if (work.sizeUnit === 'in') return `${approx}${wholeFormat.format(s.heightCm)} × ${wholeFormat.format(s.widthCm)} cm${each}`;
  const half = (cm) => cmFormat.format(Math.round((cm / CM_PER_IN) * 2) / 2);
  return `${approx}${half(s.heightCm)} × ${half(s.widthCm)} in${each}`;
}

/**
 * Panel note for multi-panel works ("Two panels"), or "" for single canvases.
 * @param {Work} work
 * @returns {string}
 */
export function formatPanels(work) {
  const n = work.panels?.length ?? 1;
  return n > 1 ? (PANEL_WORDS[n] ?? `${n} panels`) : '';
}

/**
 * Price with currency symbol, or "Price on request" when no price is set.
 * @param {Work} work
 * @param {Site} [site] used for the default currency
 * @returns {string} e.g. "€480" or "Price on request"
 */
export function formatPrice(work, site) {
  if (work.price == null || work.price === '' || Number.isNaN(Number(work.price))) return 'Price on request';
  const currency = work.currency || site?.currency || 'EUR';
  return new Intl.NumberFormat('en-GB', {
    style: 'currency', currency, maximumFractionDigits: 0,
  }).format(Number(work.price));
}

/**
 * Human status word for the status dot ("Available", "Reserved", "Sold").
 * @param {Work} work
 * @returns {string}
 */
export function formatStatus(work) {
  return { available: 'Available', reserved: 'Reserved', sold: 'Sold' }[work.status] ?? 'Available';
}

/**
 * True when a string is still a placeholder she has to fill in (starts with or contains "TODO:").
 * @param {unknown} text
 * @returns {boolean}
 */
export function isTodo(text) {
  return typeof text === 'string' && text.includes('TODO:');
}

/**
 * Usable email address from site.json, or null while it is still a TODO placeholder.
 * @param {Site} site
 * @returns {string|null}
 */
export function siteEmail(site) {
  const email = site?.email?.trim();
  return email && !isTodo(email) && email.includes('@') ? email : null;
}

/**
 * Appends `text` to `parent`, wrapping any "TODO: …" part in <span class="todo"> so placeholders
 * stay visible but muted. Text before "TODO:" is rendered normally.
 * @param {HTMLElement} parent
 * @param {string} text
 */
export function appendWithTodo(parent, text) {
  const i = text.indexOf('TODO:');
  if (i === -1) { parent.append(text); return; }
  if (i > 0) parent.append(text.slice(0, i));
  const span = document.createElement('span');
  span.className = 'todo';
  span.textContent = text.slice(i);
  parent.append(span);
}

/**
 * Appends a size/price string for display with tabular digits (parent should have class `num`),
 * wrapping "." and "," in <span class="num-sep"> so they keep their normal width
 * (Schibsted Grotesk's tabular full stop is digit-wide: "61 . 5").
 * @param {HTMLElement} parent
 * @param {string} text e.g. formatSize(work)
 */
export function appendNumeric(parent, text) {
  for (const part of text.split(/([.,])/)) {
    if (part === '.' || part === ',') {
      const sep = document.createElement('span');
      sep.className = 'num-sep';
      sep.textContent = part;
      parent.append(sep);
    } else if (part) {
      parent.append(part);
    }
  }
}

/**
 * Replaces `el`'s content with a size or price for display: adds class `num` (tabular digits)
 * and keeps "." and "," at their normal width. Use instead of `el.textContent = formatSize(work)`.
 * @param {HTMLElement} el
 * @param {string} text e.g. formatSize(work) or formatPrice(work, site)
 */
export function setNumeric(el, text) {
  el.classList.add('num');
  el.textContent = '';
  appendNumeric(el, text);
}
