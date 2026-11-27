// "See it on your wall": a true-size model of the painting for phone AR.
// The GLB is prebuilt per work by tools/build-works.mjs (`work.model`, a real file, so Android
// Scene Viewer can fetch it); <model-viewer> turns it into a USDZ for iOS Quick Look on its own.
// On desktop a QR code carries the visitor to this page on their phone with #ar.

const MODEL_VIEWER = 'https://unpkg.com/@google/model-viewer@4.4.0/dist/model-viewer.min.js';

let modelViewerReady = null;
function loadModelViewer() {
  modelViewerReady ??= customElements.get('model-viewer')
    ? Promise.resolve()
    : import(MODEL_VIEWER).then(() => customElements.whenDefined('model-viewer'));
  return modelViewerReady;
}

function el(tag, attrs = {}, children = []) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v == null || v === false) continue;
    if (k === 'class') node.className = v;
    else if (k === 'text') node.textContent = v;
    else node.setAttribute(k, v === true ? '' : v);
  }
  for (const c of [].concat(children)) if (c) node.append(c);
  return node;
}

/**
 * @param {{ work: object, sizeLabel: string, auto?: boolean, onClose?: () => void }} o
 *   auto: opened from a #ar link (phone scanned the QR) — try to launch AR right away.
 */
export function openAR({ work, sizeLabel, auto = false, onClose }) {
  const touch = matchMedia('(pointer: coarse)').matches;
  const status = el('p', { class: 'ar__status', role: 'status', text: 'Preparing a life-size model…' });
  const stage = el('div', { class: 'ar__stage' }, [status]);
  const arBtn = el('button', { class: 'ar__go', type: 'button', hidden: true, text: 'View on your wall' });
  const qr = el('div', { class: 'ar__qr', hidden: true });
  const closeBtn = el('button', { class: 'ar__close', type: 'button', text: 'Close' });
  const body = el('div', { class: 'ar__body' }, [
    el('h2', { class: 'ar__title', id: 'ar-title', text: 'See it on your wall' }),
    el('p', { class: 'ar__lead', text: `${work.title}, ${sizeLabel}. Your phone places it on the wall at its real size; walk up to it, step back, try another wall.` }),
    arBtn,
    qr,
  ]);
  const dialog = el('dialog', { class: 'ar', 'aria-labelledby': 'ar-title' }, [closeBtn, stage, body]);
  document.body.append(dialog);
  dialog.showModal();

  let closed = false;
  const close = () => {
    if (closed) return;
    closed = true;
    dialog.close();
    dialog.remove();
    onClose?.();
  };
  closeBtn.addEventListener('click', close);
  dialog.addEventListener('cancel', (e) => { e.preventDefault(); close(); });
  dialog.addEventListener('click', (e) => { if (e.target === dialog) close(); });

  const note = (text) => body.append(el('p', { class: 'ar__note', text }));

  const showQr = async () => {
    try {
      const { renderSVG } = await import('uqr');
      const link = `${location.origin}${location.pathname}${location.search}#ar`;
      qr.innerHTML = renderSVG(link, { pixelSize: 6, blackColor: '#12161F', whiteColor: '#F7F7F3' });
      qr.querySelector('svg').setAttribute('role', 'img');
      qr.querySelector('svg').setAttribute('aria-label', 'QR code linking to this page on your phone');
      qr.append(el('p', { text: 'Scan with your phone’s camera. It opens this painting ready to place on your wall (Android with ARCore, or iPhone/iPad).' }));
      qr.hidden = false;
    } catch (err) {
      console.warn('QR code unavailable', err);
      qr.replaceChildren(el('p', { text: 'Open this page on your phone and tap “See it on your wall”.' }));
      qr.hidden = false;
    }
  };

  (async () => {
    try {
      if (!work.model) throw new Error('no AR model for this work');
      await loadModelViewer();
      if (closed) return;
      const mv = el('model-viewer', {
        src: work.model,
        alt: `${work.title}, a true-size 3D model of the painting`,
        ar: true,
        'ar-modes': 'webxr scene-viewer quick-look',
        'ar-placement': 'wall',
        'ar-scale': 'fixed',
        'camera-controls': true,
        'camera-orbit': '0deg 90deg auto',
        'min-camera-orbit': '-60deg 40deg auto',
        'max-camera-orbit': '60deg 140deg auto',
        'interaction-prompt': 'none',
        'shadow-intensity': '0.6',
        exposure: '1',
        'environment-image': 'neutral',
      });
      // We provide our own button; hide model-viewer's default one.
      mv.append(el('span', { slot: 'ar-button', hidden: true }));
      mv.addEventListener('ar-status', (e) => {
        if (e.detail.status === 'failed') note('The camera view couldn’t start on this device.');
      });
      mv.addEventListener('error', () => {
        status.textContent = 'The wall preview couldn’t load. Please try again in a moment.';
        showQr();
      }, { once: true });
      mv.addEventListener('load', () => {
        status.remove();
        if (mv.canActivateAR) {
          arBtn.hidden = false;
          arBtn.addEventListener('click', () => mv.activateAR());
          if (auto) {
            // Browsers may require a tap before opening the camera; the button stays as the fallback.
            try { mv.activateAR(); } catch { /* button remains */ }
          }
        } else {
          if (touch) note('This phone or browser can’t place 3D models on walls. Try Chrome on Android or Safari on iPhone.');
          showQr();
        }
      }, { once: true });
      stage.append(mv);
    } catch (err) {
      console.warn('AR preview failed', err);
      status.textContent = 'The wall preview couldn’t be prepared here.';
      showQr();
    }
  })();

  return { close };
}
