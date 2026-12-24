// Full-screen "Step inside" overlay: UI, loading, errors and lifecycle.
// The heavy three.js/Spark engine is imported only once the overlay opens.
// Rooms (rooms.json v2) have several walls; any work can hang on any wall it fits.

import { loadSite, loadWorks, setNumeric, formatSize, formatPrice, formatStatus } from "../data.js";
import { openingHang, hangWork, fillRoom, fitsRoom } from "./hang.js";
// Re-enable when checkout/payment is ready (the label's "Reserve" link, see below):
// import { reserveLink } from "./reserve.js";

const ROOMS_URL = "assets/splats/rooms.json";
const STORE_KEY = "kirtana.room";

function el(tag, attrs = {}, children = []) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v == null || v === false) continue;
    if (k === "class") node.className = v;
    else if (k === "text") node.textContent = v;
    else node.setAttribute(k, v === true ? "" : v);
  }
  for (const c of [].concat(children)) if (c) node.append(c);
  return node;
}

let webgl2 = null;
/** WebGL 2 support, checked once; the test context is released straight away. */
function hasWebGL2() {
  if (webgl2 === null) {
    try {
      const gl = document.createElement("canvas").getContext("webgl2");
      webgl2 = !!gl;
      gl?.getExtension("WEBGL_lose_context")?.loseContext();
    } catch {
      webgl2 = false;
    }
  }
  return webgl2;
}

function soundLabel(on) {
  return on ? "Sound on" : "Sound off";
}

function loadImg(src) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error(`Could not load ${src}`));
    img.src = src;
  });
}

/**
 * Open the room overlay.
 * @param {object} o
 * @param {object} o.work      work record from data/works.json (the page's painting)
 * @param {object} o.sound     sound manager (js/sound.js)
 * @param {Element[]} o.sourceImages  the page's framed painting element(s) for this work (pigment start)
 * @param {string} o.sizeLabel human size text, e.g. "≈ 90 × 61.5 cm"
 * @param {() => void} o.onRequestClose  called by Close / Esc; the page decides how to close
 */
export function openRoom({ work, sound, sourceImages = [], sizeLabel = "", onRequestClose }) {
  const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)").matches;
  let engine = null;
  let rooms = [];
  let works = [];
  let site = null;
  let index = 0;
  let lightsOn = true;
  let closed = false;
  let switching = false;
  // What hangs where in the current room, and which wall the visitor is working with.
  let hang = new Map();
  let selectedWall = null;
  let salon = true;
  let focusWork = work; // the painting the label is about (kept when its wall is emptied)
  let misfit = null; // a work the visitor wants to see that fits no wall of this room (not hung)
  let noteTimer = 0;

  // ---- DOM -------------------------------------------------------------
  const canvas = el("canvas", { class: "room__canvas", "aria-label": "A 3D-captured room with paintings by Kirtana. Drag to look around." });
  const progressBar = el("span");
  const progressText = el("span", { class: "room__pct", text: "" });
  const loadingLine = el("p", { class: "room__loading-line" }, [el("span", { text: "Preparing the room" }), progressText]);
  const loading = el("div", { class: "room__loading", role: "status", "aria-live": "polite" }, [
    loadingLine,
    el("div", { class: "room__bar" }, [progressBar]),
  ]);
  const closeBtn = el("button", { class: "room__btn room__close", type: "button", text: "Close" });
  const soundBtn = el("button", { class: "room__btn room__sound", type: "button", "aria-pressed": String(sound.enabled), text: soundLabel(sound.enabled) });
  const offSound = sound.onChange((on) => {
    soundBtn.setAttribute("aria-pressed", String(on));
    soundBtn.textContent = soundLabel(on);
  });
  const home = el("a", { class: "room__home", href: "index.html", "aria-label": "Kirtana — home" }, [
    el("img", { src: "assets/brand/signature-light.png", alt: "", width: "1200", height: "1124" }),
    el("span", { class: "room__home-text", text: "Kirtana" }),
  ]);
  home.querySelector("img").addEventListener("error", (e) => e.target.remove());
  const top = el("div", { class: "room__top" }, [home, el("div", { class: "room__top-right" }, [soundBtn, closeBtn])]);

  // Wall label for the selected painting.
  const labelTitle = el("p", { class: "room__title", text: work.title });
  const labelSize = el("p", { class: "room__size" });
  const labelPrice = el("span", { class: "room__price" });
  const labelStatus = el("span", { class: "status" });
  const labelSale = el("p", { class: "room__sale" }, [labelPrice, labelStatus]);
  // Re-enable when checkout/payment is ready ("Reserve / Buy" is "Coming soon" for now):
  // const reserveA = el("a", { class: "room__link room__link--primary", href: "#" });
  const openA = el("a", { class: "room__link", href: "#", text: "Open painting" });
  const labelActions = el("p", { class: "room__actions" }, [/* reserveA, */ openA]);
  // Quiet note when the wanted work fits no wall here, with the rooms where it does.
  const misfitText = el("p", { class: "room__misfit-text" });
  const misfitRooms = el("p", { class: "room__misfit-rooms" });
  const misfitBox = el("div", { class: "room__misfit", hidden: true }, [misfitText, misfitRooms]);
  const label = el("div", { class: "room__label", "aria-live": "polite" }, [labelTitle, labelSize, labelSale, labelActions, misfitBox]);
  if (sizeLabel) setNumeric(labelSize, `${sizeLabel} — hung at true size`);
  labelSale.hidden = labelActions.hidden = true;

  const prevBtn = el("button", { class: "room__btn room__arrow", type: "button", "aria-label": "Previous room", "data-keys-own": true, text: "←" });
  const nextBtn = el("button", { class: "room__btn room__arrow", type: "button", "aria-label": "Next room", "data-keys-own": true, text: "→" });
  const dots = el("ol", { class: "room__dots" });
  const roomStatus = el("p", { class: "room__switch-status", "aria-live": "polite" });
  const nav = el("nav", { class: "room__nav", "aria-label": "Rooms", hidden: true }, [prevBtn, dots, nextBtn, roomStatus]);

  // Painting picker.
  const pickerBtn = el("button", { class: "room__btn room__paintings", type: "button", "aria-expanded": "false", "aria-controls": "room-picker", text: "Paintings" });
  const fillBtn = el("button", { class: "room__seg", type: "button", "aria-pressed": "true", text: "Fill the room" });
  const onlyBtn = el("button", { class: "room__seg", type: "button", "aria-pressed": "false", text: "Only this painting" });
  const doneBtn = el("button", { class: "room__done", type: "button", text: "Done" });
  // One button per wall of the room: keyboard and touch users can choose a wall without aiming.
  const pickerWall = el("div", { class: "room__walls", role: "group", "aria-label": "Wall to hang on" });
  const note = el("p", { class: "room__note", role: "status", "aria-live": "polite" });
  const strip = el("div", { class: "room__strip", role: "toolbar", "aria-label": "Paintings to hang", "aria-orientation": "horizontal" });
  const picker = el("section", { class: "room__picker", id: "room-picker", "aria-label": "Choose a painting", hidden: true }, [
    el("div", { class: "room__picker-head" }, [
      el("div", { class: "room__segs", role: "group", "aria-label": "Paintings in the room" }, [fillBtn, onlyBtn]),
      doneBtn,
    ]),
    pickerWall,
    strip,
    note,
  ]);

  const faceBtn = el("button", { class: "room__btn room__face", type: "button", "aria-label": "Face the painting" }, [
    el("span", { class: "room__long", text: "Face the painting" }),
    el("span", { class: "room__short", text: "Face it", "aria-hidden": "true" }),
  ]);
  const lightsBtn = el("button", { class: "room__btn room__lights", type: "button", "aria-pressed": "true" }, [
    el("span", { class: "room__switch", "aria-hidden": "true" }),
    el("span", { class: "room__lights-text", text: "Lights on" }),
  ]);
  const tools = el("div", { class: "room__tools", hidden: true }, [pickerBtn, faceBtn, lightsBtn]);
  const credit = el("p", { class: "room__credit" });
  const hint = el("p", { class: "room__hint", "aria-hidden": "true" });
  const error = el("div", { class: "room__error", role: "alert", hidden: true });
  const ghost = el("div", { class: "room__ghost", "aria-hidden": "true" });

  const root = el(
    "div",
    { class: "room", role: "dialog", "aria-modal": "true", "aria-label": `${work.title} in a room` },
    [canvas, ghost, loading, top, label, nav, picker, tools, credit, hint, error],
  );

  // Pin a copy of the page image(s) where they are, so the pigment can take over seamlessly.
  let ghostRect = null;
  if (sourceImages.length) {
    const rects = sourceImages.map((img) => img.getBoundingClientRect());
    const left = Math.min(...rects.map((r) => r.left));
    const topY = Math.min(...rects.map((r) => r.top));
    const right = Math.max(...rects.map((r) => r.right));
    const bottom = Math.max(...rects.map((r) => r.bottom));
    if (right > left && bottom > topY && bottom > 0 && topY < innerHeight) {
      ghostRect = new DOMRect(left, topY, right - left, bottom - topY);
      rects.forEach((r, i) => {
        // A frozen copy of the framed painting (its sizes resolved, since the copy leaves the page layout).
        const src = sourceImages[i];
        const g = src.cloneNode(true);
        g.classList.add("room__ghost-item");
        g.style.padding = getComputedStyle(src).padding;
        const srcMat = src.querySelector(".work__mat");
        const mat = g.querySelector(".work__mat");
        if (srcMat && mat) mat.style.padding = getComputedStyle(srcMat).padding;
        g.querySelectorAll("img").forEach((im) => {
          im.style.viewTransitionName = "";
          im.removeAttribute("srcset");
          im.src = src.querySelector("img")?.currentSrc || im.src;
          im.alt = "";
        });
        Object.assign(g.style, { left: `${r.left}px`, top: `${r.top}px`, width: `${r.width}px`, height: `${r.height}px` });
        ghost.append(g);
      });
    }
  }

  const inerted = [...document.body.children].filter((n) => !n.inert && n.tagName !== "SCRIPT");
  inerted.forEach((n) => (n.inert = true));
  document.body.append(root);
  document.documentElement.classList.add("room-open");
  requestAnimationFrame(() => root.classList.add("is-open"));
  closeBtn.focus({ preventScroll: true });

  // ---- helpers -----------------------------------------------------------
  const cfg = () => rooms[index];
  const wallById = (id) => cfg()?.walls.find((w) => w.id === id);

  function setProgress(p, text) {
    progressBar.style.transform = `scaleX(${Math.max(0, Math.min(1, p))})`;
    progressText.textContent = text ?? `${Math.round(p * 100)}%`;
  }

  function showError(message) {
    loading.hidden = true;
    ghost.remove();
    nav.hidden = true;
    tools.hidden = true;
    picker.hidden = true;
    error.hidden = false;
    error.replaceChildren(
      el("p", { class: "room__error-title", text: "The room could not open here." }),
      el("p", { text: message }),
      el("button", { class: "room__btn", type: "button", text: "Back to the painting" }),
    );
    error.querySelector("button").addEventListener("click", () => onRequestClose?.());
    error.querySelector("button").focus();
    root.classList.add("has-error");
  }

  /** Build the room buttons once; later changes update them in place so keyboard focus stays put. */
  function buildNav() {
    dots.replaceChildren(
      ...rooms.map((r, i) => {
        const b = el("button", { type: "button", class: "room__dot", "data-keys-own": true }, [
          el("span", { class: "room__dot-mark", "aria-hidden": "true" }),
          el("span", { class: "room__dot-name", text: r.name }),
        ]);
        b.addEventListener("click", () => goTo(i));
        return el("li", {}, [b]);
      }),
    );
    nav.hidden = rooms.length < 2;
    updateNav();
  }

  function updateNav() {
    dots.querySelectorAll(".room__dot").forEach((b, i) => {
      if (i === index) b.setAttribute("aria-current", "true");
      else b.removeAttribute("aria-current");
    });
    // aria-disabled (not disabled) so a focused arrow keeps focus during a switch.
    for (const b of [prevBtn, nextBtn]) b.setAttribute("aria-disabled", String(rooms.length < 2 || switching));
  }

  function renderCredit(c0) {
    const c = c0.credit || {};
    credit.replaceChildren(
      el("span", { text: `${c0.name}: ` }),
      c.url
        ? el("a", { href: c.url, target: "_blank", rel: "noopener", text: c.title || "3D scan" })
        : el("span", { text: c.title || "3D scan" }),
      c.author ? el("span", { text: ` by ${c.author}` }) : null,
      c.license ? el("span", { text: `, ${c.license}` }) : null,
    );
  }

  /** The wall label follows the selected wall's painting. */
  function renderLabel() {
    const w = hang.get(selectedWall);
    if (w) focusWork = w;
    if (!w) {
      labelTitle.textContent = "Empty wall";
      labelSize.textContent = wallById(selectedWall)?.label ?? "";
      labelSale.hidden = labelActions.hidden = true;
      return;
    }
    labelTitle.textContent = w.title;
    setNumeric(labelSize, `${formatSize(w)} — hung at true size`);
    setNumeric(labelPrice, w.status === "sold" ? "Sold" : formatPrice(w, site));
    labelStatus.textContent = formatStatus(w);
    labelStatus.className = `status status--${w.status}`;
    labelStatus.hidden = w.status === "sold";
    // Re-enable when checkout/payment is ready:
    // const r = reserveLink(w, site);
    // reserveA.textContent = r.short;
    // reserveA.href = r.href;
    openA.href = `work.html?id=${encodeURIComponent(w.id)}`;
    openA.dataset.id = w.id;
    labelSale.hidden = labelActions.hidden = false;
  }

  /** "Birds (72 × 48 in) is larger than any free wall in the Hotel room." + where it does fit. */
  function misfitSentence(w) {
    return `${w.title} (${formatSize(w)}) is larger than any free wall in the ${cfg().name}.`;
  }

  function renderMisfit() {
    misfitBox.hidden = !misfit;
    if (!misfit) return;
    setNumeric(misfitText, misfitSentence(misfit));
    const where = rooms.filter((r) => r !== cfg() && fitsRoom(r, misfit));
    misfitRooms.hidden = !where.length;
    misfitRooms.replaceChildren(
      el("span", { text: "See it in" }),
      ...where.map((r) => {
        const b = el("button", { type: "button", class: "room__misfit-room", "data-keys-own": true, text: r.name });
        b.addEventListener("click", () => goTo(rooms.indexOf(r)));
        return b;
      }),
    );
  }

  /** Picker items are built once; their state is updated in place (keeps focus). */
  function buildStrip() {
    strip.replaceChildren(
      ...works.map((w, i) => {
        const b = el("button", {
          type: "button",
          class: "room__pick",
          "data-keys-own": true,
          "data-id": w.id,
          tabindex: i === 0 ? "0" : "-1",
          "aria-label": `${w.title}, ${formatSize(w)}`,
        }, [
          el("span", { class: "room__pick-art", "aria-hidden": "true" },
            w.panels.map((p) => el("img", { src: p.image.thumb, alt: "", loading: "lazy", width: p.image.px[0], height: p.image.px[1] }))),
          el("span", { class: "room__pick-title", "aria-hidden": "true", text: w.title }),
        ]);
        b.addEventListener("click", () => choose(w));
        return b;
      }),
    );
  }

  function updateStrip() {
    const onWall = hang.get(selectedWall)?.id;
    const hungIds = new Set([...hang.values()].map((w) => w.id));
    let roving = null;
    for (const b of strip.children) {
      const id = b.dataset.id;
      b.setAttribute("aria-pressed", String(id === onWall));
      b.classList.toggle("is-hung", hungIds.has(id) && id !== onWall);
      // Too large for every wall here: dimmed, still clickable (it explains where it fits).
      const tooLarge = !fitsRoom(cfg(), works.find((w) => w.id === id));
      b.classList.toggle("is-misfit", tooLarge);
      if (tooLarge) {
        b.setAttribute("aria-description", "Too large for this room");
        b.title = "Too large for this room";
      } else {
        b.removeAttribute("aria-description");
        b.removeAttribute("title");
      }
      if (id === onWall) roving = b;
    }
    // Roving tabindex: the painting on the selected wall (or the first item) is the tab stop.
    if (!strip.contains(document.activeElement)) {
      roving ??= strip.firstElementChild;
      for (const b of strip.children) b.tabIndex = b === roving ? 0 : -1;
    }
    for (const b of pickerWall.children) b.setAttribute("aria-pressed", String(b.dataset.wall === selectedWall));
    fillBtn.setAttribute("aria-pressed", String(salon));
    onlyBtn.setAttribute("aria-pressed", String(!salon));
  }

  /** Rebuilt per room (walls differ); the selection is kept in sync by updateStrip. */
  function buildWallButtons() {
    pickerWall.replaceChildren(
      el("span", { class: "room__walls-label", text: "Wall:" }),
      ...cfg().walls.map((w) => {
        const b = el("button", { type: "button", class: "room__wall", "data-wall": w.id, text: w.label || w.id });
        b.addEventListener("click", () => {
          selectWall(w.id);
          engine?.facePainting();
        });
        return b;
      }),
    );
  }

  function showNote(text) {
    clearTimeout(noteTimer);
    note.textContent = text;
    if (text) noteTimer = setTimeout(() => (note.textContent = ""), 6000);
  }

  function refreshUi() {
    renderLabel();
    renderMisfit();
    updateStrip();
  }

  /** Hang `w` on the selected wall (or the best-fitting one). */
  function choose(w) {
    if (!engine || switching || engine.busy) return;
    if (hang.get(selectedWall)?.id === w.id) return;
    const r = hangWork(cfg(), hang, selectedWall, w, salon);
    sound.play("tap");
    if (r.misfit) {
      // Not drawn over furniture or out of its wall: the room stays as it is, with a note.
      misfit = w;
      showNote(misfitSentence(w));
      renderMisfit();
      return;
    }
    misfit = null;
    hang = r.hang;
    selectedWall = r.wallId;
    focusWork = w;
    showNote(r.note);
    engine.setHang(hang, selectedWall);
    refreshUi();
  }

  function setSalon(on) {
    if (!engine || switching || engine.busy || on === salon) return;
    salon = on;
    if (on) hang = fillRoom(cfg(), works, hang);
    else {
      const keep = hang.get(selectedWall);
      if (keep) hang = new Map([[selectedWall, keep]]);
      else {
        const r = openingHang(cfg(), works, focusWork, false);
        hang = r.hang;
        selectedWall = r.wallId;
      }
    }
    sound.play("paper");
    engine.setHang(hang, selectedWall);
    refreshUi();
  }

  function selectWall(wallId) {
    if (!engine || wallId === selectedWall) return;
    selectedWall = wallId;
    engine.select(wallId);
    sound.play("tap");
    refreshUi();
  }

  function setPicker(open) {
    if (open === !picker.hidden) return;
    picker.hidden = !open;
    pickerBtn.setAttribute("aria-expanded", String(open));
    root.classList.toggle("is-picking", open);
    engine?.showMarkers(open);
    hint.classList.remove("is-visible");
    if (open) {
      updateStrip();
      const target = [...strip.children].find((b) => b.tabIndex === 0) ?? strip.firstElementChild;
      target?.focus({ preventScroll: true });
      target?.scrollIntoView({ block: "nearest", inline: "center" });
    } else {
      showNote("");
      pickerBtn.focus({ preventScroll: true });
    }
  }

  async function goTo(i) {
    if (!engine || switching || closed || engine.busy) return;
    const target = (i + rooms.length) % rooms.length;
    if (target === index) return;
    switching = true;
    updateNav();
    const next = rooms[target];
    roomStatus.textContent = `Loading ${next.name}…`;
    try {
      const loadedRoom = await engine.loadRoom(next, (p) => (roomStatus.textContent = `Loading ${next.name} — ${Math.round(p * 100)}%`));
      if (closed) return loadedRoom.mesh.dispose();
      roomStatus.textContent = next.name;
      // The painting in focus comes along (or the one that didn't fit the last room); the new
      // room's own arrangement fills the rest.
      const carry = misfit ?? hang.get(selectedWall) ?? focusWork;
      index = target;
      const r = openingHang(next, works, carry, salon);
      hang = r.hang;
      selectedWall = r.wallId;
      misfit = r.misfit ? carry : null;
      showNote("");
      updateNav();
      renderCredit(next);
      buildWallButtons();
      refreshUi();
      try { localStorage.setItem(STORE_KEY, next.key); } catch {}
      sound.play("paper");
      root.classList.add("is-moving");
      await engine.switchTo(loadedRoom, hang, selectedWall);
      root.classList.remove("is-moving");
      setTimeout(() => {
        if (roomStatus.textContent === next.name) roomStatus.textContent = "";
      }, 1500);
    } catch (err) {
      if (closed) return;
      console.warn("Room switch failed", err);
      roomStatus.textContent = `${next.name} didn't load. Try again, or pick another room.`;
    } finally {
      switching = false;
      updateNav();
    }
  }

  // ---- events --------------------------------------------------------------
  closeBtn.addEventListener("click", () => onRequestClose?.());
  soundBtn.addEventListener("click", () => sound.toggle());
  prevBtn.addEventListener("click", () => goTo(index - 1));
  nextBtn.addEventListener("click", () => goTo(index + 1));
  faceBtn.addEventListener("click", () => engine?.facePainting());
  pickerBtn.addEventListener("click", () => setPicker(picker.hidden));
  doneBtn.addEventListener("click", () => setPicker(false));
  fillBtn.addEventListener("click", () => setSalon(true));
  onlyBtn.addEventListener("click", () => setSalon(false));
  openA.addEventListener("click", (e) => {
    // The page behind already shows this painting: just step out of the room.
    if (openA.dataset.id === work.id) {
      e.preventDefault();
      onRequestClose?.();
    }
  });
  // Re-enable when checkout/payment is ready:
  // reserveA.addEventListener("click", () => sound.play("paper"));
  strip.addEventListener("keydown", (e) => {
    const items = [...strip.children];
    const at = items.indexOf(document.activeElement);
    if (at < 0) return;
    const to = { ArrowRight: at + 1, ArrowLeft: at - 1, Home: 0, End: items.length - 1 }[e.key];
    if (to == null) return;
    e.preventDefault();
    e.stopPropagation();
    const b = items[Math.max(0, Math.min(items.length - 1, to))];
    for (const x of items) x.tabIndex = x === b ? 0 : -1;
    b.focus({ preventScroll: true });
    b.scrollIntoView({ block: "nearest", inline: "nearest" });
  });
  lightsBtn.addEventListener("click", () => {
    if (!engine) return;
    lightsOn = !lightsOn;
    lightsBtn.setAttribute("aria-pressed", String(lightsOn));
    lightsBtn.querySelector(".room__lights-text").textContent = lightsOn ? "Lights on" : "Lights off";
    root.classList.toggle("is-night", !lightsOn);
    sound.play("switch");
    engine.setLights(lightsOn);
  });
  const onKey = (e) => {
    if (e.key === "Escape") {
      e.preventDefault();
      if (!picker.hidden) setPicker(false);
      else onRequestClose?.();
    } else if (root.matches(".is-entering, .is-moving")) {
      engine?.skip();
    } else if (!e.metaKey && !e.ctrlKey && !e.altKey && e.target.closest?.("input,textarea") == null) {
      if (e.key === "l" || e.key === "L") lightsBtn.click();
      else if (e.key === "f" || e.key === "F") faceBtn.click();
      else if (e.key === "p" || e.key === "P") pickerBtn.click();
    }
  };
  window.addEventListener("keydown", onKey);
  const onSkipPointer = () => {
    if (root.matches(".is-entering, .is-moving")) engine?.skip();
  };
  root.addEventListener("pointerdown", onSkipPointer);

  // ---- boot ----------------------------------------------------------------
  (async () => {
    if (!hasWebGL2()) {
      showError(`This browser can't show the 3D rooms (they need WebGL 2). For scale: ${work.title} measures ${sizeLabel || "as listed"}.`);
      return;
    }
    setProgress(0.02, "");
    try {
      const imagesP = Promise.all(work.panels.map((p) => loadImg(p.image.full)));
      const roomsP = fetch(ROOMS_URL).then((r) => {
        if (!r.ok) throw new Error(`rooms.json: HTTP ${r.status}`);
        return r.json();
      });
      const engineP = import("./engine.js");
      const [images, roomsDoc, mod, allWorks, siteData] = await Promise.all([imagesP, roomsP, engineP, loadWorks(), loadSite()]);
      if (closed) return;
      works = allWorks;
      site = siteData;
      // Rooms with at least one wall; which works fit each room is checked per work (fitsRoom).
      rooms = (roomsDoc.rooms || []).filter((r) => r.walls?.length);
      if (!rooms.length) throw new Error("No rooms configured");
      // A room named in the URL (e.g. from the landing teaser) wins; otherwise the remembered
      // room if the work fits there, else the first room where it does.
      const param = new URLSearchParams(location.search).get("room");
      let saved = null;
      try { saved = localStorage.getItem(STORE_KEY); } catch {}
      const fitting = rooms.filter((r) => fitsRoom(r, work));
      const start = rooms.find((r) => r.key === param)
        ?? fitting.find((r) => r.key === saved)
        ?? fitting[0]
        ?? rooms.find((r) => r.key === saved);
      index = Math.max(0, rooms.indexOf(start));
      setProgress(0.1);
      engine = await mod.createEngine({ canvas, work, images, reducedMotion, onSelect: selectWall });
      if (closed) return engine.dispose();
      // Start in the remembered room; if it fails to load, try the next ones before giving up.
      let room = null;
      for (let tries = 0; tries < rooms.length && !room; tries++) {
        const at = (index + tries) % rooms.length;
        try {
          room = await engine.loadRoom(rooms[at], (p) => setProgress(0.1 + 0.9 * p));
          index = at;
        } catch (err) {
          if (closed) return;
          console.warn(`Room "${rooms[at].key}" failed to load`, err);
          setProgress(0.1);
        }
      }
      if (closed) return room?.mesh.dispose();
      if (!room) throw new Error("no room could be loaded");
      const r = openingHang(cfg(), works, work, salon);
      hang = r.hang;
      selectedWall = r.wallId;
      misfit = r.misfit ? work : null;
      renderCredit(cfg());
      buildNav();
      buildStrip();
      buildWallButtons();
      refreshUi();

      loading.classList.add("is-done");
      root.classList.add("is-live", "is-entering");
      // Hand over from the pinned page image once Spark draws the pigment in its place.
      await engine.enter(room, hang, selectedWall, reducedMotion ? null : ghostRect, { onShown: () => ghost.classList.add("is-gone") });
      root.classList.remove("is-entering");
      tools.hidden = false;
      showHint();
      setTimeout(() => ghost.remove(), 400);
    } catch (err) {
      if (closed) return;
      console.warn("Room failed to open", err);
      engine?.dispose();
      engine = null;
      canvas.hidden = true;
      showError(`The room didn't load this time, which usually means a slow or interrupted connection. Please try again in a moment. For scale: ${work.title} measures ${sizeLabel || "as listed"}.`);
    }
  })();

  function showHint() {
    const touch = matchMedia("(pointer: coarse)").matches;
    hint.textContent = touch
      ? "Drag to look around · Tap the floor to step · Tap a painting to choose it"
      : "Drag to look around · W A S D to walk · Click a painting to choose it, again to face it";
    hint.classList.add("is-visible");
    setTimeout(() => hint.classList.remove("is-visible"), 6000);
  }

  return {
    get element() {
      return root;
    },
    close() {
      if (closed) return;
      closed = true;
      clearTimeout(noteTimer);
      window.removeEventListener("keydown", onKey);
      offSound();
      inerted.forEach((n) => (n.inert = false));
      document.documentElement.classList.remove("room-open");
      root.classList.remove("is-open");
      const finish = () => {
        engine?.dispose();
        engine = null;
        root.remove();
      };
      if (reducedMotion) finish();
      else setTimeout(finish, 320);
    },
  };
}
