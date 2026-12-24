// The painting page: work.html?id=<id>
// "#room" opens the 3D room overlay (Back closes it).
// "Reserve / Buy" and "See it on your wall" are "Coming soon" (see work.html); their old wiring is
// kept below as comments.
import {
  loadSite, getWork, neighbors, formatSize, formatPrice, formatStatus, appendWithTodo, setNumeric,
} from './data.js';
import { sound, mountSoundToggle } from './sound.js';
import { mountSocials } from './footer.js';
import { reserveLabel } from './room/reserve.js';
// Re-enable when checkout/payment is ready:
// import { reserveLink } from './room/reserve.js';
import { FRAME_ADD_CM } from './room/hang.js';

const $ = (sel) => document.querySelector(sel);
const params = new URLSearchParams(location.search);
const id = params.get('id');

let work = null;
let room = null;      // open room controller
let pushedRoom = false; // whether we added the #room history entry ourselves
// Re-enable when AR is ready ("See it on your wall"; "#ar" opened it too):
// let ar = null;

mountSoundToggle();
init().catch((err) => {
  console.error(err);
  showMissing('The painting could not be loaded. Please try again in a moment.');
});

async function init() {
  const site = await loadSite();
  mountSocials(site);
  work = id ? await getWork(id) : undefined;
  if (!work) {
    showMissing(id ? 'This painting is not on the wall any more, or the link is mistyped.' : 'No painting was chosen.');
    return;
  }
  const { prev, next } = await neighbors(work.id);
  renderWork(work, site);
  renderPager(prev, next);
  $('#main').removeAttribute('aria-busy');

  $('#step-inside').addEventListener('click', () => {
    sound.play('tap');
    if (location.hash === '#room') openRoomOverlay();
    else {
      pushedRoom = true;
      location.hash = 'room';
    }
  });
  // Re-enable when AR is ready (and drop `disabled`, `aria-disabled`, the --soon class and the
  // "Coming soon" label from #see-on-wall in work.html). While disabled, ar.js and model-viewer
  // are never loaded.
  // $('#see-on-wall').addEventListener('click', () => {
  //   sound.play('tap');
  //   openAr(false);
  // });
  window.addEventListener('hashchange', syncHash);
  syncHash();
}

function showMissing(message) {
  document.title = 'Painting not found — Kirtana';
  const main = $('#main');
  main.removeAttribute('aria-busy');
  main.classList.add('work--missing');
  main.replaceChildren();
  const box = document.createElement('div');
  box.className = 'work__missing';
  const h = document.createElement('h1');
  h.className = 'work__title';
  h.textContent = 'Nothing hangs here';
  const p = document.createElement('p');
  p.textContent = message;
  const a = document.createElement('a');
  a.href = 'index.html#wall';
  a.textContent = 'See all paintings on the wall';
  box.append(h, p, a);
  main.append(box);
}

function renderWork(w, site) {
  document.title = `${w.title} — Kirtana`;
  const multi = w.panels.length > 1;

  // Image(s), each in a black floater frame (never cropped). Same view-transition name as on the landing wall.
  // Each frame hugs its photo (`imageCm`: its own aspect fitted inside the canvas, never cropped):
  // 0.6 cm gap + 1.8 cm face, even on all four sides, so framed = photo + 4.8 cm per axis.
  const photos = w.panels.map((panel) => {
    if (panel.imageCm) return { iw: panel.imageCm[0], ih: panel.imageCm[1] };
    const [px, py] = panel.image.px;
    const a = px / py;
    const [iw, ih] = panel.widthCm / panel.heightCm > a ? [panel.heightCm * a, panel.heightCm] : [panel.widthCm, panel.widthCm / a];
    return { iw, ih };
  });
  const framed = {
    w: photos.reduce((s, p) => s + p.iw + FRAME_ADD_CM, 0) + (w.gapCm || 0) * (photos.length - 1),
    h: Math.max(...photos.map((p) => p.ih)) + FRAME_ADD_CM,
  };
  const art = $('#work-art');
  art.classList.toggle('work__art--multi', multi);
  art.style.setProperty('--fw', framed.w);
  art.style.setProperty('--fh', framed.h);
  art.style.setProperty('--gap-cm', w.gapCm || 0);
  if (multi) art.style.viewTransitionName = `work-${w.id}`;
  w.panels.forEach((panel, i) => {
    const img = document.createElement('img');
    const image = panel.image;
    const [pw, ph] = image.px;
    img.src = image.wall;
    img.srcset = [
      image.wallSm && image.wallSmPx && `${image.wallSm} ${image.wallSmPx[0]}w`,
      `${image.wall} ${image.wallPx?.[0] ?? Math.round((pw * 1200) / ph)}w`,
      `${image.full} ${pw}w`,
    ].filter(Boolean).join(', ');
    // The stage is height-limited on desktop (see .work__art --frame-h): width = frame height × panel aspect.
    const aspect = ((photos[i].iw + FRAME_ADD_CM) / framed.h).toFixed(4);
    img.sizes = `(max-width: 720px) ${multi ? 46 : 92}vw, min(${multi ? 30 : 60}vw, calc(min(100vh - 184px, 980px) * ${aspect}))`;
    img.width = pw;
    img.height = ph;
    img.alt = multi ? `${w.title}, panel ${i + 1} of ${w.panels.length}` : `${w.title}, painting by Kirtana`;
    img.decoding = 'async';
    img.fetchPriority = 'high';
    img.className = 'work__img';
    if (!multi) img.style.viewTransitionName = `work-${w.id}`;
    const frame = document.createElement('span');
    frame.className = 'work__frame';
    frame.style.setProperty('--pfw', photos[i].iw + FRAME_ADD_CM);
    const mat = document.createElement('span');
    mat.className = 'work__mat';
    mat.append(img);
    frame.append(mat);
    art.append(frame);
  });
  const caption = document.createElement('figcaption');
  caption.className = 'visually-hidden';
  caption.textContent = `${w.title}, ${formatSize(w)}`;
  art.append(caption);

  // Wall label.
  $('#work-title').textContent = w.title;
  const meta = [w.medium, w.year].filter(Boolean).join(', ');
  $('#work-meta').textContent = meta;
  $('#work-meta').hidden = !meta;
  setNumeric($('#work-size'), formatSize(w));
  if (!w.sizeConfirmed) $('#work-size').title = 'Approximate size, to be confirmed';
  setNumeric($('#work-price'), w.status === 'sold' ? 'Sold' : formatPrice(w, site));
  const status = $('#work-status');
  status.textContent = formatStatus(w);
  status.classList.add(`status--${w.status}`);
  if (w.status === 'sold') status.hidden = true;

  // Primary action: a disabled "Coming soon" button; it does nothing when clicked.
  $('#work-buy-label').textContent = reserveLabel(w);
  // Re-enable when checkout/payment is ready (and turn #work-buy back into the <a> in work.html):
  // an email with the subject filled in; until her address is set, the contact page.
  // const buy = $('#work-buy');
  // const reserve = reserveLink(w, site);
  // buy.textContent = reserve.label;
  // buy.href = reserve.href;
  // buy.addEventListener('click', () => sound.play('paper'));

  // Shipping / certificate note.
  const ship = $('#work-shipping');
  if (site.shipping) appendWithTodo(ship, site.shipping);
  else ship.hidden = true;

  // Story.
  const story = $('#work-story');
  if (w.description && w.description.trim()) {
    w.description.split(/\n{2,}/).forEach((para) => {
      const p = document.createElement('p');
      appendWithTodo(p, para.trim());
      story.append(p);
    });
    story.hidden = false;
  }
}

function renderPager(prev, next) {
  const fill = (a, w, dir) => {
    if (!w) {
      a.hidden = true;
      return;
    }
    a.href = `work.html?id=${encodeURIComponent(w.id)}`;
    a.replaceChildren();
    const img = document.createElement('img');
    img.src = w.panels[0].image.thumb;
    img.alt = '';
    img.width = w.panels[0].image.px[0];
    img.height = w.panels[0].image.px[1];
    img.loading = 'lazy';
    const text = document.createElement('span');
    text.className = 'work__pager-text';
    const small = document.createElement('span');
    small.className = 'work__pager-dir';
    small.textContent = dir;
    const title = document.createElement('span');
    title.className = 'work__pager-title';
    title.textContent = w.title;
    text.append(small, title);
    a.append(img, text);
    a.addEventListener('click', () => sound.play('tap'));
  };
  fill($('#work-prev'), prev, 'Previous');
  fill($('#work-next'), next, 'Next');
}

/* ---------- #room (and #ar, see openAr) ---------- */

function syncHash() {
  if (!work) return;
  if (location.hash === '#room') openRoomOverlay();
  else closeRoomOverlay();
  // Re-enable when AR is ready:
  // if (location.hash === '#ar') openAr(true);
}

async function openRoomOverlay() {
  if (room) return;
  const stepBtn = $('#step-inside');
  stepBtn.setAttribute('aria-busy', 'true');
  const imgs = [...document.querySelectorAll('#work-art img')];
  // Make sure the page image is painted so the pigment can start from it.
  await Promise.all(imgs.map((img) => (img.complete ? null : img.decode().catch(() => null))));
  if (location.hash !== '#room' || room) {
    stepBtn.removeAttribute('aria-busy');
    return;
  }
  try {
    const { openRoom } = await import('./room/room.js');
    if (location.hash !== '#room' || room) return;
    room = openRoom({
      work,
      sound,
      // The framed paintings as shown on the page: the pigment starts from them.
      sourceImages: [...document.querySelectorAll('#work-art .work__frame')],
      sizeLabel: formatSize(work),
      onRequestClose: requestRoomClose,
    });
  } catch (err) {
    console.error(err);
    alertInline(stepBtn, 'The 3D room could not be loaded. Check your connection and try again.');
    history.replaceState(null, '', location.pathname + location.search);
  } finally {
    stepBtn.removeAttribute('aria-busy');
  }
}

function requestRoomClose() {
  if (pushedRoom && location.hash === '#room') {
    pushedRoom = false;
    history.back(); // hashchange → closeRoomOverlay
  } else {
    history.replaceState(null, '', location.pathname + location.search);
    closeRoomOverlay();
  }
}

function closeRoomOverlay() {
  if (!room) return;
  room.close();
  room = null;
  $('#step-inside').focus({ preventScroll: true });
}

// Re-enable when AR is ready: "See it on your wall" (loads js/ar.js, which loads model-viewer).
// async function openAr(fromLink) {
//   if (ar) return;
//   try {
//     const { openAR } = await import('./ar.js');
//     ar = openAR({
//       work,
//       sizeLabel: formatSize(work),
//       auto: fromLink,
//       onClose: () => {
//         ar = null;
//         if (location.hash === '#ar') history.replaceState(null, '', location.pathname + location.search);
//         $('#see-on-wall').focus({ preventScroll: true });
//       },
//     });
//   } catch (err) {
//     console.error(err);
//     alertInline($('#see-on-wall'), 'The wall preview could not be loaded. Check your connection and try again.');
//   }
// }

function alertInline(anchor, text) {
  let note = anchor.parentElement.querySelector('.work__alert');
  if (!note) {
    note = document.createElement('p');
    note.className = 'work__alert';
    note.setAttribute('role', 'alert');
    anchor.parentElement.append(note);
  }
  note.textContent = text;
}
