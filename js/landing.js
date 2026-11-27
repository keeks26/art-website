/**
 * Landing page: intro copy, the true-scale Wall, the List (checklist) view, rooms teaser and
 * "Meet the artist". Data from data/works.json + data/site.json via js/data.js. Contact is its own page.
 */
import {
  loadWorks, loadSite, formatSize, formatSizeAlt, formatPanels, formatPrice, formatStatus, appendWithTodo, appendNumeric,
} from './data.js';
import { sound, mountSoundToggle } from './sound.js';
import { mountSocials } from './footer.js';

const BANDS = [
  { key: 'large', title: 'Large' },
  { key: 'medium', title: 'Medium' },
  { key: 'small', title: 'Small' },
];
/** Which room's still the Rooms teaser shows when no room has a `teaser` render (calmest first). */
const TEASER_ROOM_ORDER = ['bedroom', 'living', 'cafe', 'gallery'];
const VIEW_KEY = 'kirtana-view';

const $ = (sel, root = document) => root.querySelector(sel);
const el = (tag, className, text) => {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text != null) node.textContent = text;
  return node;
};
/** Element with tabular digits whose punctuation keeps its normal width. */
const numEl = (tag, className, text) => {
  const node = el(tag, `${className} num`);
  appendNumeric(node, text);
  return node;
};
const workUrl = (work) => `work.html?id=${encodeURIComponent(work.id)}`;

/* ---------- header ---------- */

mountSoundToggle();
const header = $('.site-header');
const onScroll = () => header.classList.toggle('is-scrolled', window.scrollY > 8);
window.addEventListener('scroll', onScroll, { passive: true });
onScroll();
$('[data-year]').textContent = String(new Date().getFullYear());

/* ---------- intro signature: drawn once the image has loaded ---------- */

const introSig = $('.intro__signature img');

/** Hold the CSS `sign-wipe` until the signature image is decoded, so the stroke never starts on a blank image. */
async function drawSignature() {
  if (!introSig || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const wipe = introSig.getAnimations().find((a) => a.animationName === 'sign-wipe');
  if (!wipe) return;
  wipe.pause();
  try { await introSig.decode(); } catch { /* broken image: still reveal */ }
  wipe.play();
}
drawSignature();

/* ---------- intro name: load the watercolour swash only when someone can hover it ---------- */

// The paint image (~100 KB) is fetched on the first mouse/pen entry into the intro, just before the
// pointer can reach the name; touch screens never show the swash, so they never download it.
if (window.matchMedia('(hover: hover)').matches) {
  const intro = $('.intro');
  intro?.addEventListener('pointerenter', () => intro.classList.add('has-swash'), { once: true });
}

/* ---------- site copy ---------- */

function renderSite(site) {
  const intro = $('[data-site="intro"]');
  // Only replace changed copy, so the name's hover swash span isn't rebuilt needlessly.
  if (site.intro && site.intro !== intro.textContent) {
    intro.textContent = '';
    appendIntro(intro, site.intro, site.artist);
  }

  const about = $('[data-site="about"]');
  about.textContent = '';
  for (const paragraph of site.about ?? []) {
    const p = el('p');
    appendWithTodo(p, paragraph);
    about.append(p);
  }
}

/** Intro line with the artist's name wrapped in `.intro__name` (a watercolour swash blooms behind it on hover). */
function appendIntro(parent, text, name) {
  const at = name ? text.indexOf(name) : -1;
  if (at < 0) { appendWithTodo(parent, text); return; }
  if (at > 0) appendWithTodo(parent, text.slice(0, at));
  parent.append(el('span', 'intro__name', name));
  appendWithTodo(parent, text.slice(at + name.length));
}

/* ---------- wall geometry ---------- */

/**
 * Black floater frame, in real centimetres (shared spec with the work page and the 3D rooms):
 * a 0.6 cm shadow gap around the painting, a 1.8 cm frame face, 4 cm deep. Nothing of the painting
 * is covered, and the frame hugs the photo, so the face and gap are even on all four sides.
 */
const FRAME = { gapCm: 0.6, faceCm: 1.8, depthCm: 4 };
const FRAME_ADD_CM = 2 * (FRAME.gapCm + FRAME.faceCm); // added to each dimension

/**
 * The painting's displayed size in cm: the photo's exact aspect fitted ("contain") inside the true
 * canvas size, never cropped or stretched. Uses `panel.imageCm` from works.json (shared with the 3D
 * rooms and AR, so all surfaces match); computes the same fit from `image.px` if it is missing.
 */
function photoFitCm(panel) {
  if (panel.imageCm) return { w: panel.imageCm[0], h: panel.imageCm[1] };
  const [pw, ph] = panel.image.px;
  const photo = pw / ph;
  return photo > panel.widthCm / panel.heightCm
    ? { w: panel.widthCm, h: panel.widthCm / photo }
    : { w: panel.heightCm * photo, h: panel.heightCm };
}

/** Overall framed width in cm (each panel framed around its photo, `gapCm` between the frames). */
const framedWidthCm = (work) =>
  work.panels.reduce((sum, p) => sum + photoFitCm(p).w + FRAME_ADD_CM, 0) + (work.gapCm || 0) * (work.panels.length - 1);
/** Overall framed height in cm. */
const framedHeightCm = (work) => Math.max(...work.panels.map((p) => photoFitCm(p).h)) + FRAME_ADD_CM;

/**
 * One px-per-cm factor for the whole wall, computed from FRAMED sizes (true relative scale).
 * Desktop: the widest framed work spans ~34vw, capped so the tallest still fits the viewport under
 * the header. Phones: the widest framed work spans the full wall width (the largest scale possible
 * without anything overflowing). The widest work may take a row of its own; labels sit beside each
 * work when two typical Large works plus their labels fit a row, else below.
 */
function wallMetrics(works, wallWidth) {
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const mobile = vw < 720;
  const gap = mobile ? 16 : Math.round(Math.min(72, Math.max(40, wallWidth * 0.045)));
  const widest = Math.max(...works.map(framedWidthCm));
  const tallest = Math.max(...works.map(framedHeightCm));
  const largeWidths = works.filter((w) => w.sizeClass === 'large').map(framedWidthCm).sort((a, b) => b - a);
  // second-widest Large: the widest one may hang alone, the rest should pair up
  const typicalLarge = largeWidths[1] ?? largeWidths[0] ?? 1;
  let pxPerCm;
  if (mobile) {
    pxPerCm = wallWidth / widest;
  } else {
    const share = vw < 1000 ? 0.4 : 0.34;
    const header = 72;
    pxPerCm = Math.min((share * vw) / widest, (0.9 * (Math.max(vh, 600) - header)) / tallest);
  }
  const labelGap = 20;
  const besideWidth = 140;
  const besideSlot = labelGap + besideWidth;
  const beside = !mobile
    && 2 * (typicalLarge * pxPerCm + besideSlot) + gap <= wallWidth
    && widest * pxPerCm + besideSlot <= wallWidth;
  return {
    mobile, beside, gap, pxPerCm, labelGap,
    labelWidth: beside ? besideWidth : mobile ? 100 : 140,
  };
}

/** Width of a work's slot in the row, including its label when the label sits beside it. */
function slotWidth(work, m) {
  const art = framedWidthCm(work) * m.pxPerCm;
  return m.beside ? art + m.labelGap + m.labelWidth : Math.max(art, m.labelWidth);
}

/**
 * Splits works (already in rank order) into rows that fit `available`, then rebalances them so
 * rows have similar widths (contiguous partition minimising the widest row).
 */
function hangRows(works, m, available, maxPerRow) {
  const widths = works.map((w) => slotWidth(w, m));
  const rowWidth = (i, j) => widths.slice(i, j).reduce((s, w) => s + w, 0) + (j - i - 1) * m.gap;

  let count = 0;
  for (let i = 0; i < works.length;) {
    let j = i + 1;
    while (j < works.length && j - i < maxPerRow && rowWidth(i, j + 1) <= available) j++;
    count++;
    i = j;
  }

  const n = works.length;
  // best[k][i] = minimal widest-row for works[i..] split into k rows
  const best = Array.from({ length: count + 1 }, () => new Array(n + 1).fill(Infinity));
  const cut = Array.from({ length: count + 1 }, () => new Array(n + 1).fill(-1));
  best[0][n] = 0;
  for (let k = 1; k <= count; k++) {
    for (let i = n - 1; i >= 0; i--) {
      for (let j = i + 1; j <= n && j - i <= maxPerRow; j++) {
        const width = rowWidth(i, j);
        if (width > available && j - i > 1) break;
        const score = Math.max(width, best[k - 1][j]);
        if (score < best[k][i]) { best[k][i] = score; cut[k][i] = j; }
      }
    }
  }
  const rows = [];
  for (let k = count, i = 0; k > 0 && i < n; k--) {
    const j = cut[k][i] > 0 ? cut[k][i] : n;
    rows.push(works.slice(i, j));
    i = j;
  }
  return rows;
}

/* ---------- wall rendering ---------- */

/** srcset across the three encodes (≤700 px, ≤1200 px, full); the browser picks by rendered width. */
function wallSrc(image) {
  const sources = [
    image.wallSm && image.wallSmPx && `${image.wallSm} ${image.wallSmPx[0]}w`,
    image.wallPx ? `${image.wall} ${image.wallPx[0]}w`
      : `${image.wall} ${Math.round(image.px[0] * Math.min(1, 1200 / Math.max(...image.px)))}w`,
    `${image.full} ${image.px[0]}w`,
  ].filter(Boolean);
  return { src: image.wallSm || image.wall, srcset: sources.join(', ') };
}

function buildLabel(work, site) {
  const label = el('figcaption', 'label');
  // The artwork link is the tab stop; these label links are for pointer users.
  const labelLink = (text) => {
    const a = el('a', null, text);
    a.href = workUrl(work);
    a.tabIndex = -1;
    return a;
  };
  const title = el('p', 'label__title');
  title.append(labelLink(work.title));
  label.append(title);
  const facts = [work.year, work.medium].filter(Boolean).join(', ');
  if (facts) label.append(el('p', 'label__facts num', facts));
  label.append(numEl('p', 'label__size', formatSize(work, { panels: false })));
  // Sizes she gave in inches also show cm (the site's prices and shipping are European).
  if (work.sizeUnit === 'in') label.append(numEl('p', 'label__size-alt', formatSizeAlt(work)));
  const panels = formatPanels(work);
  if (panels) label.append(el('p', 'label__panels', panels));
  const price = el('p', 'label__price num');
  const priceLink = labelLink('');
  appendNumeric(priceLink, formatPrice(work, site));
  price.append(priceLink);
  label.append(price);
  label.append(el('p', `label__status status status--${work.status}`, formatStatus(work)));
  return label;
}

function buildPiece(work, site, m) {
  const fig = el('figure', 'piece');
  fig.dataset.id = work.id;
  const art = el('a', 'work');
  art.href = workUrl(work);
  art.setAttribute('aria-label', `${work.title}, ${formatSize(work)}, ${formatPrice(work, site)}, ${formatStatus(work)}`);
  art.style.gap = `${(work.gapCm || 0) * m.pxPerCm}px`;
  const multi = work.panels.length > 1;
  for (const panel of work.panels) {
    // frame (face) > shadow gap > canvas (the painting, exactly its own size, never cropped)
    const frame = el('span', 'frame');
    const recess = el('span', 'frame__gap');
    const canvas = el('span', 'canvas');
    // The frame hugs the photo (+ 2.4 cm per side): the face (1.8 cm) and gap (0.6 cm) are even.
    const fit = photoFitCm(panel);
    frame.style.width = `${(fit.w + FRAME_ADD_CM) * m.pxPerCm}px`;
    frame.style.height = `${(fit.h + FRAME_ADD_CM) * m.pxPerCm}px`;
    const w = fit.w * m.pxPerCm;
    const h = fit.h * m.pxPerCm;
    canvas.style.width = `${w}px`;
    canvas.style.height = `${h}px`;
    const { src, srcset } = wallSrc(panel.image);
    const img = el('img', 'canvas__img');
    img.alt = multi ? '' : work.title;
    img.width = panel.image.px[0];
    img.height = panel.image.px[1];
    img.loading = 'lazy';
    img.decoding = 'async';
    img.sizes = `${Math.ceil(w)}px`;
    img.srcset = srcset;
    img.src = src;
    if (!multi) img.dataset.vt = `work-${work.id}`;
    canvas.append(img, el('span', 'canvas__rake'));
    recess.append(canvas);
    frame.append(recess);
    art.append(frame);
  }
  if (multi) art.dataset.vt = `work-${work.id}`;
  art.style.width = `${framedWidthCm(work) * m.pxPerCm}px`;
  art.style.height = `${framedHeightCm(work) * m.pxPerCm}px`;
  fig.append(art, buildLabel(work, site));
  return fig;
}

function renderWall(works, site) {
  const wall = $('#wall-hang');
  const inner = wall.clientWidth - parseFloat(getComputedStyle(wall).paddingLeft) * 2;
  const m = wallMetrics(works, inner);
  // frame parts and depth in px, from the same scale (the frame's cast shadow scales with its depth)
  wall.style.setProperty('--frame-gap', `${FRAME.gapCm * m.pxPerCm}px`);
  wall.style.setProperty('--frame-depth', `${FRAME.depthCm * m.pxPerCm}px`);
  wall.style.setProperty('--gap', `${m.gap}px`);
  wall.style.setProperty('--label-w', `${m.labelWidth}px`);
  wall.style.setProperty('--label-gap', `${m.labelGap}px`);
  wall.classList.toggle('wall--beside', m.beside);
  wall.classList.toggle('wall--below', !m.beside);

  const frag = document.createDocumentFragment();
  for (const band of BANDS) {
    const bandWorks = works.filter((w) => w.sizeClass === band.key).sort((a, b) => a.rank - b.rank);
    if (!bandWorks.length) continue;
    const section = el('section', `band band--${band.key}`);
    section.setAttribute('aria-labelledby', `band-${band.key}`);
    const title = el('h3', 'band__title', band.title);
    title.id = `band-${band.key}`;
    section.append(title);
    const maxPerRow = m.mobile && band.key === 'large' ? 1 : Infinity;
    for (const row of hangRows(bandWorks, m, inner, maxPerRow)) {
      // Every work's centre sits on the row's hanging line; labels below flow after the art.
      const rowArtH = Math.max(...row.map(framedHeightCm)) * m.pxPerCm;
      const rowEl = el('div', 'hang-row');
      rowEl.style.setProperty('--line', `${rowArtH / 2}px`);
      rowEl.style.minHeight = `${rowArtH}px`;
      for (const work of row) {
        const slot = el('div', 'slot');
        slot.style.width = `${slotWidth(work, m)}px`;
        slot.style.paddingTop = `${(rowArtH - framedHeightCm(work) * m.pxPerCm) / 2}px`;
        slot.append(buildPiece(work, site, m));
        rowEl.append(slot);
      }
      section.append(rowEl);
    }
    frag.append(section);
  }
  wall.replaceChildren(frag);
}

/* ---------- raking light ---------- */

function addRelief(canvas) {
  if (canvas.querySelector('.canvas__relief')) return;
  const img = canvas.querySelector('.canvas__img');
  const relief = el('img', 'canvas__relief');
  relief.alt = '';
  relief.setAttribute('aria-hidden', 'true');
  relief.decoding = 'async';
  relief.src = img.currentSrc || img.src;
  canvas.insertBefore(relief, canvas.querySelector('.canvas__rake'));
}

function wireWall(wall) {
  const prime = (e) => {
    const work = e.target.closest?.('.work');
    if (work) work.querySelectorAll('.canvas').forEach(addRelief);
  };
  wall.addEventListener('pointerover', prime);
  wall.addEventListener('focusin', prime);
  wall.addEventListener('pointerdown', (e) => {
    if (e.target.closest('.work, .label a')) sound.play('tap');
  });
}

/* ---------- list (checklist) ---------- */

function renderList(works, site) {
  const table = $('.checklist');
  table.querySelectorAll('tbody').forEach((b) => b.remove());
  const hasMedium = works.some((w) => w.medium);
  table.classList.toggle('checklist--no-medium', !hasMedium);
  for (const band of BANDS) {
    const bandWorks = works.filter((w) => w.sizeClass === band.key);
    if (!bandWorks.length) continue;
    const body = el('tbody');
    const groupRow = el('tr', 'checklist__group');
    const groupCell = el('th', null, band.title);
    groupCell.scope = 'rowgroup';
    groupCell.colSpan = 6;
    groupRow.append(groupCell);
    body.append(groupRow);
    for (const work of bandWorks) {
      const tr = el('tr', 'checklist__row');
      const thumbCell = el('td', 'checklist__thumb');
      // Each thumbnail is framed like the wall, at its own small scale (css: .checklist__panels).
      const thumbs = el('span', 'checklist__panels');
      thumbs.style.setProperty('--h-cm', Math.max(...work.panels.map((p) => photoFitCm(p).h)));
      thumbs.style.setProperty('--gap-cm', work.gapCm || 0);
      for (const panel of work.panels) {
        const frame = el('span', 'checklist__frame');
        const img = el('img');
        img.src = panel.image.thumb;
        img.alt = '';
        img.loading = 'lazy';
        img.decoding = 'async';
        img.width = panel.image.px[0];
        img.height = panel.image.px[1];
        const fit = photoFitCm(panel);
        frame.style.setProperty('--fit-w-cm', fit.w);
        frame.style.setProperty('--fit-h-cm', fit.h);
        frame.append(img);
        thumbs.append(frame);
      }
      if (work.panels.length === 1) thumbs.querySelector('img').dataset.vt = `work-${work.id}`;
      else thumbs.dataset.vt = `work-${work.id}`;
      thumbCell.append(thumbs);
      const titleCell = el('td', 'checklist__title');
      const a = el('a', null, work.title);
      a.href = workUrl(work);
      titleCell.append(a);
      if (work.year) titleCell.append(el('span', 'checklist__year num', `, ${work.year}`));
      const sizeCell = numEl('td', 'checklist__size', formatSize(work));
      if (work.sizeUnit === 'in') sizeCell.append(numEl('span', 'checklist__size-alt', formatSizeAlt(work)));
      const mediumCell = el('td', 'checklist__medium', work.medium || '—');
      mediumCell.dataset.col = 'medium';
      const priceCell = numEl('td', 'checklist__price', formatPrice(work, site));
      const statusCell = el('td', 'checklist__status');
      statusCell.append(el('span', `status status--${work.status}`, formatStatus(work)));
      tr.append(thumbCell, titleCell, sizeCell, mediumCell, priceCell, statusCell);
      tr.addEventListener('click', (e) => {
        if (e.target.closest('a')) return;
        sound.play('tap');
        window.location.href = workUrl(work);
      });
      body.append(tr);
    }
    table.append(body);
  }
  table.addEventListener('pointerdown', (e) => { if (e.target.closest('a')) sound.play('tap'); });
}

/* ---------- view toggle + view-transition names ---------- */

function applyTransitionNames(view) {
  // Names must be unique on the page, so only the visible view carries them.
  document.querySelectorAll('[data-vt]').forEach((node) => {
    const inView = node.closest(view === 'list' ? '#checklist' : '#wall-hang');
    node.style.viewTransitionName = inView ? node.dataset.vt : '';
  });
}

function setView(view, { silent = false } = {}) {
  const isList = view === 'list';
  $('#wall-hang').hidden = isList;
  $('#checklist').hidden = !isList;
  document.querySelectorAll('.view-toggle [data-view]').forEach((b) =>
    b.setAttribute('aria-pressed', String(b.dataset.view === view)));
  applyTransitionNames(view);
  try { sessionStorage.setItem(VIEW_KEY, view); } catch { /* ignore */ }
  if (!silent) sound.play('paper');
}

/* ---------- rooms teaser ---------- */

/** "a living room, a bedroom, a gallery or a café" */
function listRooms(names) {
  const withArticle = names.map((n) => `${/^[aeiou]/i.test(n) ? 'an' : 'a'} ${n}`);
  return withArticle.length === 1 ? withArticle[0]
    : `${withArticle.slice(0, -1).join(', ')} or ${withArticle.at(-1)}`;
}

/**
 * Points the "Step inside" pill at `work` in the 3D room overlay (#room), in the room given by
 * ?room=<key> (the room the teaser shows). The visible label stays "Step inside"; the accessible
 * name says which painting and room open.
 */
function setRoomsLink(work, roomKey, roomName) {
  const link = $('[data-rooms-link]');
  const room = roomKey ? `&room=${encodeURIComponent(roomKey)}` : '';
  link.href = `${workUrl(work)}${room}#room`;
  const where = roomName ? ` in the ${roomName.toLowerCase()}` : '';
  link.setAttribute('aria-label', `Step inside: see ${work.title}${where}`);
}

/** Resolves with the decoded image, or null if the file is missing or broken. */
async function loadStill(src, alt) {
  if (!src) return null;
  const still = new Image();
  still.className = 'rooms__still';
  still.decoding = 'async';
  still.alt = alt;
  still.src = src;
  try { await still.decode(); return still; } catch { return null; }
}

/**
 * Rooms teaser. Prefers a room with a `teaser` render (a still with `teaserWorkId` hung in it),
 * bedroom first; the link then opens that same work. Without teasers it shows a room poster.
 * If the teaser file fails, that room's poster is shown instead; if nothing loads, the CSS room stays.
 */
async function renderRooms(works) {
  let feature = works[0];
  if (!feature) return;
  setRoomsLink(feature);
  // CSS fallback room, shown until (or unless) a real room still loads.
  const img = $('[data-rooms-img]');
  img.src = feature.panels[0].image.wallSm || feature.panels[0].image.wall;
  const piece = $('.rooms__piece');
  piece.style.aspectRatio = `${feature.widthCm} / ${feature.heightCm}`;
  piece.style.setProperty('--h-cm', feature.heightCm);

  let rooms;
  try {
    const res = await fetch('assets/splats/rooms.json', { cache: 'no-cache' });
    if (!res.ok) return;
    ({ rooms } = await res.json());
  } catch { return; /* rooms not published yet; the teaser line stands on its own */ }
  rooms = (rooms ?? []).filter((r) => r?.name);
  if (!rooms.length) return;

  $('[data-room-names]').textContent = `Choose ${listRooms(rooms.map((r) => r.name.toLowerCase()))}.`;

  const withTeaser = rooms.filter((r) => r.teaser);
  const order = (r) => TEASER_ROOM_ORDER.indexOf(r.key) >>> 0;
  const room = withTeaser.find((r) => r.key === 'bedroom') ?? withTeaser[0]
    ?? rooms.filter((r) => r.poster).sort((a, b) => order(a) - order(b))[0];
  if (!room) return;

  const teaserWork = room.teaserWorkId && works.find((w) => w.id === room.teaserWorkId);
  if (teaserWork) feature = teaserWork;
  setRoomsLink(feature, room.key, room.name);
  const roomName = room.name.toLowerCase();
  const still = (teaserWork && await loadStill(room.teaser,
      `${feature.title} by Kirtana hanging in the ${roomName}, a real room captured in 3D`))
    ?? await loadStill(room.poster, `The ${roomName}, a real room captured in 3D`);
  if (!still) return; // keep the CSS room
  const view = $('.rooms__view');
  view.removeAttribute('aria-hidden');
  view.classList.add('rooms__view--photo');
  view.replaceChildren(still);
  if (room.credit) renderCredit($('.rooms__credit'), room);
}

/** CC BY attribution line, e.g. Room: "The Grange Library" by artfletch, CC BY 4.0. */
function renderCredit(slot, room) {
  const { title, author, authorUrl, url, license, licenseUrl } = room.credit;
  const linkOrText = (text, href) => {
    if (!href) return document.createTextNode(text);
    const a = el('a', null, text);
    a.href = href;
    a.rel = 'noopener';
    return a;
  };
  slot.replaceChildren(
    'Room: ',
    linkOrText(`“${title}”`, url),
    ' by ',
    linkOrText(author, authorUrl),
    ', ',
    linkOrText(license, licenseUrl),
  );
  slot.hidden = false;
}

/* ---------- boot ---------- */

async function main() {
  let works, site;
  try {
    [works, site] = await Promise.all([loadWorks(), loadSite()]);
  } catch (err) {
    $('#wall-hang').replaceChildren(el('p', 'wall__fallback', 'The paintings could not be loaded. Please reload the page.'));
    throw err;
  }

  renderSite(site);
  renderWall(works, site);
  renderList(works, site);
  wireWall($('#wall-hang'));
  renderRooms(works);
  mountSocials(site);

  let saved = 'wall';
  try { saved = sessionStorage.getItem(VIEW_KEY) || 'wall'; } catch { /* ignore */ }
  setView(saved === 'list' ? 'list' : 'wall', { silent: true });
  document.querySelector('.view-toggle').addEventListener('click', (e) => {
    const button = e.target.closest('[data-view]');
    if (button && button.getAttribute('aria-pressed') !== 'true') setView(button.dataset.view);
  });

  let lastWidth = window.innerWidth;
  let lastHeight = window.innerHeight;
  let frame = 0;
  window.addEventListener('resize', () => {
    // Ignore mobile toolbar show/hide; relayout on real width or large height changes.
    if (window.innerWidth === lastWidth && Math.abs(window.innerHeight - lastHeight) < 140) return;
    lastWidth = window.innerWidth;
    lastHeight = window.innerHeight;
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(() => {
      renderWall(works, site);
      applyTransitionNames($('#checklist').hidden ? 'wall' : 'list');
    });
  });
}

main();
