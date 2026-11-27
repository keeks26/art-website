// three.js + Spark scene for the room overlay. Loaded lazily by room.js.
// A room has several hanging walls (rooms.json v2 `walls[]`); any work can hang on any wall
// it fits. The hang is a Map(wallId → work); room.js decides it, the engine shows it.
import * as THREE from "three";
import { SparkRenderer, SplatMesh, SplatEdit, SplatEditSdf, SplatEditSdfType, SplatEditRgbaBlendMode } from "@sparkjsdev/spark";
import { RoomControls } from "./controls.js";
import { buildPainting, disposeShared, frameLayout, FRAME } from "./painting.js";
import { attachDissolve, createLighting, createPigment, sampleWallLight, scanWalls, surfaceFit, wallBasis } from "./effects.js";
import { hangCentreY } from "./hang.js";

const NIGHT_BG = 0x0a0c11;
const LEAF = 0xb08a3e;
const smooth = (t) => t * t * (3 - 2 * t);
const easeOut = (t) => 1 - Math.pow(1 - t, 3);
const clamp01 = (t) => THREE.MathUtils.clamp(t, 0, 1);

function loadImg(src) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.decoding = "async";
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error(`Could not load ${src}`));
    img.src = src;
  });
}

/**
 * @param {object} o
 * @param {HTMLCanvasElement} o.canvas
 * @param {object} o.work          the work the visitor came from (pigment entrance)
 * @param {HTMLImageElement[]} o.images  its full-size panel images
 * @param {boolean} o.reducedMotion
 * @param {(wallId: string) => void} o.onSelect  a wall was chosen in the room (tap on a painting or marker)
 */
export async function createEngine({ canvas, work: openingWork, images: openingImages, reducedMotion, onSelect }) {
  // MSAA: the frames' thin straight mouldings stair-step badly without it (splats are soft anyway;
  // tile-based mobile GPUs resolve it on chip).
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: "high-performance" });
  renderer.setClearColor(NIGHT_BG, 1);
  const mobile = matchMedia("(pointer: coarse)").matches;
  renderer.setPixelRatio(Math.min(devicePixelRatio || 1, mobile ? 1.25 : 1.5));
  const previewQuality = mobile ? "wallSm" : "wall";

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(62, 1, 0.03, 200);
  scene.add(camera);
  const spark = new SparkRenderer({ renderer, maxStdDev: mobile ? Math.sqrt(6) : Math.sqrt(8) });
  scene.add(spark);

  const pigment = await createPigment(openingWork, openingImages, frameLayout(openingWork, openingImages), { cols: mobile ? 110 : 150 });
  pigment.mesh.visible = false;
  scene.add(pigment.mesh);

  // Image cache: `${id}:${quality}` → Promise<img[]> (one per panel).
  const imageCache = new Map([[`${openingWork.id}:full`, Promise.resolve(openingImages)]]);
  function images(work, quality) {
    const key = `${work.id}:${quality}`;
    if (!imageCache.has(key)) {
      const p = Promise.all(work.panels.map((panel) => loadImg(panel.image[quality] || panel.image.wall)));
      p.catch(() => imageCache.delete(key));
      imageCache.set(key, p);
    }
    return imageCache.get(key);
  }

  let current = null; // active room instance
  let paintings = new Map(); // wallId → painting (current room)
  let markers = new Map(); // wallId → { group, frame, fill, setColor }
  let markersOn = false;
  let selectedWall = null;
  let night = 0;
  let nightAnim = null;
  const anims = new Set();
  let disposed = false;
  let framesRendered = 0;
  const frameWaiters = [];
  const live = new Set(); // every painting built and not yet disposed
  let busy = false;
  let skipping = false;
  let skipList = [];
  let hangToken = 0;

  const raycaster = new THREE.Raycaster();
  const controls = new RoomControls(camera, canvas, {
    onTap: (e) => {
      if (busy) return;
      const rect = canvas.getBoundingClientRect();
      const ndc = new THREE.Vector2(((e.clientX - rect.left) / rect.width) * 2 - 1, -((e.clientY - rect.top) / rect.height) * 2 + 1);
      raycaster.setFromCamera(ndc, camera);
      const targets = [...paintings.values()].filter((p) => p.group.visible).flatMap((p) => p.meshes);
      if (markersOn) for (const m of markers.values()) if (m.fill.visible) targets.push(m.fill);
      const hit = raycaster.intersectObjects(targets, false)[0];
      if (hit) {
        let o = hit.object;
        while (o && !o.userData.wallId) o = o.parent;
        const wallId = o?.userData.wallId;
        if (wallId === selectedWall && !markersOn) api.facePainting();
        else if (wallId) onSelect?.(wallId);
        return;
      }
      const hits = current ? raycaster.intersectObject(current.mesh, false) : [];
      const point = hits[0]?.point ?? raycaster.ray.at(2, new THREE.Vector3());
      controls.walkToward(point);
    },
  });

  function resize() {
    const w = canvas.clientWidth || innerWidth;
    const h = canvas.clientHeight || innerHeight;
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    // Keep a ~74° horizontal view on portrait phones.
    const vFromH = THREE.MathUtils.radToDeg(2 * Math.atan(Math.tan(THREE.MathUtils.degToRad(37)) / camera.aspect));
    camera.fov = THREE.MathUtils.clamp(Math.max(58, vFromH), 58, 92);
    camera.updateProjectionMatrix();
  }
  const ro = new ResizeObserver(resize);
  ro.observe(canvas);
  resize();

  let last = performance.now();
  renderer.setAnimationLoop((now) => {
    const dt = Math.min(0.1, (now - last) / 1000);
    last = now;
    for (const a of [...anims]) a(dt);
    controls.update(dt);
    if (current) current.dissolve.set(current.dissolve.value, camera.position);
    updateSky();
    renderer.render(scene, camera);
    framesRendered++;
    while (frameWaiters.length && frameWaiters[0].at <= framesRendered) frameWaiters.shift().resolve();
  });

  function frames(n) {
    return new Promise((resolve) => frameWaiters.push({ at: framesRendered + n, resolve }));
  }

  /** Resolve once Spark has sorted and is displaying the current set of splats. */
  async function settled(maxMs = 2500) {
    const start = performance.now();
    let calm = 0;
    while (calm < 2 && performance.now() - start < maxMs) {
      await frames(1);
      calm = !spark.sorting && spark.display === spark.current ? calm + 1 : 0;
    }
  }

  /** Run fn(t) for t: 0→1 over `seconds`; returns { promise, finish } (finish jumps to the end). */
  function animate(seconds, fn) {
    if (skipping) seconds = 0;
    let t = 0;
    let resolve;
    const promise = new Promise((r) => (resolve = r));
    const tick = (dt) => {
      t = seconds <= 0 ? 1 : Math.min(1, t + dt / seconds);
      fn(t);
      if (t >= 1) {
        anims.delete(tick);
        resolve();
      }
    };
    anims.add(tick);
    return {
      promise,
      finish() {
        if (!anims.has(tick)) return;
        t = 1;
        fn(1);
        anims.delete(tick);
        resolve();
      },
    };
  }

  /** Load a room's splats (not yet shown). */
  async function loadRoom(cfg, onProgress) {
    const mesh = new SplatMesh({
      url: cfg.file,
      onProgress: (ev) => {
        if (ev.lengthComputable && ev.total) onProgress?.(ev.loaded / ev.total);
      },
    });
    const t = cfg.transform || {};
    if (t.position) mesh.position.fromArray(t.position);
    if (t.quaternion) mesh.quaternion.fromArray(t.quaternion);
    if (t.scale != null) mesh.scale.setScalar(t.scale);
    mesh.updateMatrixWorld(true);
    try {
      await mesh.initialized;
    } catch (err) {
      mesh.dispose();
      throw err;
    }
    if (disposed) {
      mesh.dispose();
      throw new Error("disposed");
    }
    onProgress?.(1);
    const dissolve = attachDissolve(mesh);
    const lighting = createLighting(mesh, cfg.lighting?.lamps ?? []);
    // Light falling on each wall, measured from the capture, so canvases match their wall.
    const tints = new Map(cfg.walls.map((w) => [w.id, sampleWallLight(mesh, w)]));
    // Where each captured wall surface really is, so frames sit on it (not in it, not in front).
    const scans = scanWalls(mesh, cfg.walls);
    // Splats inside a hung frame's volume (and any `hideBoxes` from rooms.json) are hidden.
    const hideEdit = new SplatEdit({ rgbaBlendMode: SplatEditRgbaBlendMode.MULTIPLY, sdfs: [] });
    const fixedHides = (cfg.hideBoxes ?? []).map((b) => hideBox(b.center, b.halfSize, b.quaternion));
    hideEdit.sdfs = fixedHides;
    mesh.edits = [...(mesh.edits ?? []), hideEdit];
    return { cfg, mesh, dissolve, lighting, tints, scans, hideEdit, fixedHides };
  }

  function hideBox(center, halfSize, quaternion) {
    const sdf = new SplatEditSdf({ type: SplatEditSdfType.BOX, opacity: 0, color: new THREE.Color(1, 1, 1) });
    sdf.position.fromArray(center);
    if (quaternion) sdf.quaternion.fromArray(quaternion);
    sdf.scale.fromArray(halfSize);
    sdf.updateMatrixWorld(true);
    return sdf;
  }

  /** Hide the captured splats inside each hung frame's volume (they would draw over the canvas). */
  function syncHides(room, set) {
    const boxes = [...set.values()].flatMap((p) => {
      p.group.updateMatrixWorld(true);
      const q = p.group.quaternion.toArray();
      const at = (z) => new THREE.Vector3(0, 0, z).applyMatrix4(p.group.matrixWorld).toArray();
      return [
        // The frame's own volume (from 1 cm behind its back to its face), 3 cm wider so bumps of
        // the captured wall don't notch its outer edges.
        hideBox(at(0.0155), [p.width / 2 + 0.03, p.height / 2 + 0.03, 0.0255], q),
        // A ring 8 cm wide around it, only from 6 mm in front of its back to its face: wall
        // seams, relief and stones standing proud there would otherwise cut into the moulding,
        // while the wall surface itself (≈3 mm behind the back) stays.
        hideBox(at(0.0233), [p.width / 2 + 0.08, p.height / 2 + 0.08, 0.0173], q),
        // The air in front of it, a little wider than the frame, where stray splats would
        // otherwise streak across the canvas or notch its edges. It starts at the frame face,
        // so the captured wall around the frame is untouched.
        hideBox(at(0.15), [p.width / 2 + 0.08, p.height / 2 + 0.08, 0.11], q),
      ];
    });
    room.hideEdit.sdfs = [...room.fixedHides, ...boxes];
    room.mesh.updateVersion();
  }

  /**
   * Captured wall plane behind a footprint of w × h on a wall, `dy` above its stated centre
   * (see effects.surfaceFit).
   */
  function surfaceFor(room, wallId, w, h, dy = 0) {
    return surfaceFit(room.scans.get(wallId), w / 2, h / 2, dy);
  }

  const wallOf = (room, id) => room.cfg.walls.find((w) => w.id === id);

  /**
   * Spawn pose. The view is aimed at the wall holding the painting in focus when that isn't the
   * hero wall, and always on portrait screens (whose narrow view would otherwise miss it).
   */
  function spawnPose(cfg, wallId) {
    const position = new THREE.Vector3().fromArray(cfg.spawn.position);
    const target = new THREE.Vector3().fromArray(cfg.spawn.target);
    const wall = cfg.walls.find((w) => w.id === wallId) ?? cfg.walls[0];
    if (wall && (camera.aspect < 1 || wall !== cfg.walls[0])) {
      target.fromArray(wall.center);
    }
    return { position, target };
  }

  // ---- sky (optional per room: rooms.json `sky: { zenith, horizon }`) ------------------------
  const skyMat = new THREE.ShaderMaterial({
    uniforms: {
      zenith: { value: new THREE.Color() },
      horizon: { value: new THREE.Color() },
      bg: { value: new THREE.Color(NIGHT_BG) },
      nightTint: { value: new THREE.Color(0.11, 0.125, 0.19) },
      night: { value: 0 },
      fade: { value: 0 },
    },
    vertexShader: /* glsl */ `
      varying vec3 vDir;
      void main() {
        vDir = normalize(position);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }`,
    fragmentShader: /* glsl */ `
      uniform vec3 zenith; uniform vec3 horizon; uniform vec3 bg; uniform vec3 nightTint;
      uniform float night; uniform float fade;
      varying vec3 vDir;
      void main() {
        float h = clamp(vDir.y, -0.2, 1.0);
        vec3 c = mix(horizon, zenith, smoothstep(-0.05, 0.6, h));
        c = mix(c, c * nightTint, night);
        gl_FragColor = vec4(mix(bg, c, fade), 1.0);
        #include <colorspace_fragment>
      }`,
    side: THREE.BackSide,
    depthWrite: false,
  });
  const sky = new THREE.Mesh(new THREE.SphereGeometry(60, 32, 16), skyMat);
  sky.renderOrder = -10;
  sky.frustumCulled = false;
  sky.visible = false;
  scene.add(sky);
  const shownRooms = new Set(); // rooms whose splats are in the scene (two during a switch)

  /** The sky belongs to the most present room that has one; it fades with dissolve and dims at night. */
  function updateSky() {
    let best = null;
    let bestFade = 0;
    for (const r of shownRooms) {
      if (!r.cfg.sky) continue;
      const f = (1 - r.dissolve.value) * r.mesh.opacity;
      if (f > bestFade) {
        best = r;
        bestFade = f;
      }
    }
    sky.visible = !!best && bestFade > 0.001;
    if (!sky.visible) return;
    skyMat.uniforms.zenith.value.set(best.cfg.sky.zenith);
    skyMat.uniforms.horizon.value.set(best.cfg.sky.horizon);
    skyMat.uniforms.night.value = night;
    skyMat.uniforms.fade.value = bestFade;
    sky.position.copy(camera.position);
  }

  /**
   * The edits' colour multiplier around a canvas: its centre and corners plus a ring 10 cm
   * outside the frame, i.e. what the visible wall around it gets.
   */
  function wallMultiplier(room, p) {
    const g = p.group;
    g.updateMatrixWorld(true);
    const sum = new THREE.Color(0, 0, 0);
    const rx = 0.5 + 0.1 / p.width;
    const ry = 0.5 + 0.1 / p.height;
    const pts = [
      [0, 0], [-0.5, -0.5], [0.5, -0.5], [-0.5, 0.5], [0.5, 0.5],
      [-rx, 0], [rx, 0], [0, -ry], [0, ry], [-rx, -ry], [rx, -ry], [-rx, ry], [rx, ry],
    ];
    for (const [x, y] of pts) {
      const v = new THREE.Vector3(x * p.width, y * p.height, 0).applyMatrix4(g.matrixWorld);
      sum.add(room.lighting.multiplierAt(v));
    }
    return sum.multiplyScalar(1 / pts.length);
  }

  /** Same night value for the splats (edits) and every canvas in `set` (lights matched to its wall). */
  function applyLight(room, set = paintings) {
    room.lighting.set(night);
    for (const [wallId, p] of set) {
      p.setTint(room.tints.get(wallId) ?? new THREE.Color(0.95, 0.93, 0.9));
      p.setLight(wallMultiplier(room, p), night);
    }
  }

  function setOpacity(room, p, o) {
    p.setOpacity(o);
    p.setLight(wallMultiplier(room, p), night);
  }

  /** Build (or reuse) painting objects for a hang in `room`; resolves once their images are loaded. */
  async function buildHang(room, hang, reuse = new Map()) {
    const out = new Map();
    await Promise.all(
      [...hang].map(async ([wallId, work]) => {
        let p = reuse.get(work.id);
        if (!p) {
          const quality = work.id === openingWork.id ? "full" : previewQuality;
          let imgs;
          try {
            imgs = await images(work, quality);
          } catch (err) {
            console.warn(`"${work.title}" could not be hung`, err);
            return; // the wall stays empty rather than failing the room
          }
          if (disposed) return;
          p = buildPainting(work, imgs, renderer);
          p.quality = quality;
          live.add(p);
          const dispose = p.dispose;
          p.dispose = () => {
            live.delete(p);
            dispose();
          };
        }
        for (const m of p.meshes) m.userData.wallId = wallId;
        p.group.userData.wallId = wallId;
        const wall = wallOf(room, wallId);
        const dy = hangCentreY(wall, p.height) - wall.center[1];
        p.place(wall, surfaceFor(room, wallId, p.width, p.height, dy), dy);
        out.set(wallId, p);
      }),
    );
    return out;
  }

  // ---- wall markers (shown while choosing paintings) -------------------------------------

  function buildMarkers(room) {
    for (const m of markers.values()) disposeMarker(m);
    markers = new Map();
    for (const wall of room.cfg.walls) {
      const group = new THREE.Group();
      const frameMat = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.75, depthWrite: false });
      const fillMat = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.12, depthWrite: false });
      const unit = new THREE.PlaneGeometry(1, 1);
      const bars = [0, 1, 2, 3].map(() => new THREE.Mesh(unit, frameMat));
      const fill = new THREE.Mesh(unit, fillMat);
      fill.userData.wallId = wall.id;
      group.add(fill, ...bars);
      group.userData.wallId = wall.id;
      group.visible = false;
      // Orient like a painting on this wall, just proud of the frame face.
      const { x: xA, y: yA, n } = wallBasis(wall);
      group.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(xA, yA, n));
      const surface = surfaceFor(room, wall.id, Math.min(wall.maxWidthM, 0.7), Math.min(wall.maxHeightM, 0.9)).d;
      group.position.fromArray(wall.center).addScaledVector(n, surface + FRAME.depth + 0.006);
      group.renderOrder = 2;
      scene.add(group);
      markers.set(wall.id, {
        group, fill, bars, frameMat, fillMat, unit,
        /** Frame of w×h metres (thickness t), filled when the wall is empty. */
        layout(w, h, empty) {
          const t = 0.012;
          const [top, bottom, left, right] = bars;
          top.scale.set(w + 2 * t, t, 1); top.position.set(0, h / 2 + t / 2, 0);
          bottom.scale.set(w + 2 * t, t, 1); bottom.position.set(0, -h / 2 - t / 2, 0);
          left.scale.set(t, h, 1); left.position.set(-w / 2 - t / 2, 0, 0);
          right.scale.set(t, h, 1); right.position.set(w / 2 + t / 2, 0, 0);
          fill.scale.set(w, h, 1);
          fill.visible = empty;
        },
      });
    }
    refreshMarkers();
  }

  function disposeMarker(m) {
    m.group.removeFromParent();
    m.frameMat.dispose();
    m.fillMat.dispose();
    m.unit.dispose();
  }

  function refreshMarkers() {
    if (!current) return;
    for (const wall of current.cfg.walls) {
      const m = markers.get(wall.id);
      if (!m) continue;
      const p = paintings.get(wall.id);
      if (p && p.group.visible) m.layout(p.width + 0.04, p.height + 0.04, false);
      else m.layout(Math.min(wall.maxWidthM, 0.7), Math.min(wall.maxHeightM, 0.9), true);
      const selected = wall.id === selectedWall;
      m.frameMat.color.set(selected ? LEAF : 0xffffff);
      m.frameMat.opacity = selected ? 0.95 : 0.6;
      m.fillMat.opacity = selected ? 0.2 : 0.1;
      m.group.visible = markersOn && !busy;
    }
  }

  /** Selected paintings get their full-resolution photos. */
  async function upgradeSelected() {
    const p = paintings.get(selectedWall);
    if (!p || p.quality === "full") return;
    const work = p.work;
    try {
      const imgs = await images(work, "full");
      if (disposed || paintings.get(selectedWall) !== p) return;
      p.setImages(imgs, "full");
    } catch (err) {
      console.warn("Full-size image unavailable", err);
    }
  }

  function disposeSet(set) {
    for (const p of set.values()) p.dispose();
  }

  function poseFromRect(rect) {
    camera.updateMatrixWorld(true);
    const w = canvas.clientWidth;
    const h = canvas.clientHeight;
    const depth = 1.0;
    const fwd = new THREE.Vector3();
    camera.getWorldDirection(fwd);
    const at = (px, py) => {
      const p = new THREE.Vector3((px / w) * 2 - 1, -(py / h) * 2 + 1, 0.5).unproject(camera);
      const dir = p.sub(camera.position).normalize();
      return camera.position.clone().addScaledVector(dir, depth / dir.dot(fwd));
    };
    const cx = rect.left + rect.width / 2;
    const cy = rect.top + rect.height / 2;
    return {
      origin: at(cx, cy),
      right: at(rect.right, cy).sub(at(rect.left, cy)),
      up: at(cx, rect.top).sub(at(cx, rect.bottom)),
    };
  }

  const openingEntry = (set) => [...set].find(([, p]) => p.work.id === openingWork.id);

  const api = {
    get current() {
      return current;
    },
    get busy() {
      return busy;
    },
    loadRoom,

    /**
     * First entry: the room condenses in while the opening work's pigment flies onto its wall;
     * the rest of the salon fades in with the room.
     */
    async enter(room, hang, wallId, fromRect, { onShown } = {}) {
      busy = true;
      skipping = false;
      current = room;
      selectedWall = wallId;
      paintings = await buildHang(room, hang);
      for (const p of paintings.values()) {
        p.setOpacity(0);
        scene.add(p.group);
      }
      buildMarkers(room);
      scene.add(room.mesh);
      shownRooms.add(room);
      syncHides(room, paintings);
      controls.setBounds(room.cfg.bounds.min, room.cfg.bounds.max);
      const sp = spawnPose(room.cfg, wallId);
      controls.setPose(sp.position, sp.target);
      applyLight(room);
      const hero = openingEntry(paintings)?.[1];

      if (reducedMotion || !fromRect || !hero) {
        room.mesh.opacity = 0;
        await settled();
        onShown?.();
        const a = animate(reducedMotion ? 0.35 : 0.8, (t) => {
          room.mesh.opacity = smooth(t);
          for (const p of paintings.values()) setOpacity(room, p, smooth(t));
        });
        skipList = [a];
        await a.promise;
      } else {
        room.dissolve.set(1, camera.position);
        pigment.setPoses(poseFromRect(fromRect), hero.pose());
        pigment.set(0, 1);
        pigment.mesh.visible = true;
        // Swap from the DOM image only once Spark actually draws the pigment.
        await settled();
        onShown?.();
        const roomIn = animate(1.45, (t) => {
          room.dissolve.set(1 - easeOut(t), camera.position);
          for (const p of paintings.values()) if (p !== hero) setOpacity(room, p, smooth(clamp01((t - 0.6) / 0.4)));
        });
        const fly = animate(1.5, (t) => {
          pigment.set(t, 1 - smooth(clamp01((t - 0.8) / 0.2)));
          setOpacity(room, hero, smooth(clamp01((t - 0.78) / 0.22)));
        });
        skipList = [roomIn, fly];
        await Promise.all([roomIn.promise, fly.promise]);
        pigment.mesh.visible = false;
      }
      for (const p of paintings.values()) setOpacity(room, p, 1);
      busy = skipping = false;
      refreshMarkers();
      upgradeSelected();
    },

    /**
     * Rehang the current room (picker / salon toggle). Paintings that stay keep their place,
     * moved ones are reused; changes fade out and in.
     */
    async setHang(hang, wallId) {
      if (!current) return;
      const room = current;
      const token = ++hangToken;
      selectedWall = wallId;
      const byWork = new Map([...paintings].map(([, p]) => [p.work.id, p]));
      const keep = new Map();
      const changedOld = new Set();
      for (const [w, p] of paintings) {
        if (hang.get(w)?.id === p.work.id) keep.set(w, p);
        else changedOld.add(p);
      }
      const toBuild = new Map([...hang].filter(([w]) => !keep.has(w)));
      const built = await buildHang(room, toBuild, new Map([...byWork].filter(([, p]) => changedOld.has(p))));
      if (disposed || token !== hangToken || current !== room) {
        const inUse = new Set(paintings.values());
        for (const p of built.values()) if (!inUse.has(p)) p.dispose();
        return;
      }
      // Moved paintings were re-placed by buildHang; show them fading in at the new spot.
      const reused = new Set(built.values());
      const leaving = [...changedOld].filter((p) => !reused.has(p));
      paintings = new Map([...keep, ...built]);
      for (const p of built.values()) {
        if (!p.group.parent) scene.add(p.group);
        p.setOpacity(0);
      }
      applyLight(room);
      syncHides(room, paintings);
      refreshMarkers();
      const out = animate(reducedMotion ? 0 : 0.25, (t) => {
        for (const p of leaving) p.setOpacity(1 - t);
      });
      await out.promise;
      for (const p of leaving) p.dispose();
      const inn = animate(reducedMotion ? 0 : 0.4, (t) => {
        for (const p of built.values()) setOpacity(room, p, smooth(t));
      });
      await inn.promise;
      refreshMarkers();
      upgradeSelected();
    },

    select(wallId) {
      selectedWall = wallId;
      refreshMarkers();
      upgradeSelected();
    },

    showMarkers(on) {
      markersOn = on;
      refreshMarkers();
    },

    /** Dissolve the current room, condense the next; the opening work travels as pigment. */
    async switchTo(next, hang, wallId) {
      const prev = current;
      if (!prev || next === prev) return;
      busy = true;
      skipping = false;
      hangToken++;
      refreshMarkers();
      const oldSet = paintings;
      const newSet = await buildHang(next, hang);
      if (disposed) return;
      next.dissolve.set(1, camera.position);
      scene.add(next.mesh);
      shownRooms.add(next);
      syncHides(next, newSet);
      next.lighting.set(night);
      for (const p of newSet.values()) {
        p.setOpacity(0);
        scene.add(p.group);
      }
      const sp = spawnPose(next.cfg, wallId);
      const fromHero = openingEntry(oldSet)?.[1];
      const toHero = openingEntry(newSet)?.[1];
      const fly = !reducedMotion && fromHero && toHero;

      const swapRoom = () => {
        current = next;
        paintings = newSet;
        selectedWall = wallId;
        buildMarkers(next);
        applyLight(next);
      };

      if (reducedMotion) {
        next.dissolve.set(0, camera.position);
        next.mesh.opacity = 0;
        const a = animate(0.4, (t) => {
          prev.mesh.opacity = 1 - t;
          next.mesh.opacity = t;
          for (const p of oldSet.values()) p.setOpacity(Math.max(0, 1 - t * 2));
          if (t >= 0.5 && current !== next) {
            swapRoom();
            controls.setBounds(next.cfg.bounds.min, next.cfg.bounds.max);
            controls.setPose(sp.position, sp.target);
          }
          if (current === next) for (const p of newSet.values()) setOpacity(next, p, (t - 0.5) * 2);
        });
        skipList = [a];
        await a.promise;
      } else {
        if (fly) {
          pigment.setPoses(fromHero.pose(), toHero.pose());
          pigment.set(0, 1);
          pigment.mesh.visible = true;
          await settled(); // pigment drawn over the canvas before the canvas goes
          fromHero.setOpacity(0);
        }
        controls.setBounds(
          prev.cfg.bounds.min.map((v, i) => Math.min(v, next.cfg.bounds.min[i])),
          prev.cfg.bounds.max.map((v, i) => Math.max(v, next.cfg.bounds.max[i])),
        );
        const out = animate(1.0, (t) => {
          prev.dissolve.set(easeOut(t), camera.position);
          for (const p of oldSet.values()) if (p !== fromHero) p.setOpacity(1 - smooth(clamp01(t / 0.5)));
        });
        const glide = controls.glideTo(sp.position, sp.target, skipping ? 0.01 : 1.7);
        const delayed = animate(0.45, () => {});
        const flight = animate(fly ? 1.7 : 0, (t) => {
          if (!fly) return;
          pigment.set(t, 1 - smooth(clamp01((t - 0.82) / 0.18)));
          setOpacity(next, toHero, smooth(clamp01((t - 0.8) / 0.2)));
        });
        swapRoom();
        skipList = [out, delayed, flight];
        await delayed.promise;
        const inAnim = animate(1.25, (t) => {
          next.dissolve.set(1 - easeOut(t), camera.position);
          for (const p of newSet.values()) if (p !== toHero || !fly) setOpacity(next, p, smooth(clamp01((t - 0.6) / 0.4)));
        });
        skipList.push(inAnim);
        await Promise.all([out.promise, flight.promise, inAnim.promise, glide]);
        pigment.mesh.visible = false;
        controls.setBounds(next.cfg.bounds.min, next.cfg.bounds.max);
      }
      for (const p of newSet.values()) setOpacity(next, p, 1);
      disposeSet(oldSet);
      prev.mesh.removeFromParent();
      shownRooms.delete(prev);
      prev.mesh.dispose();
      skipping = false;
      busy = false;
      refreshMarkers();
      upgradeSelected();
    },

    /** Jump any running entrance/transition to its end. */
    skip() {
      if (!busy) return;
      skipping = true;
      for (const a of skipList) a.finish();
      if (controls.tween) {
        controls.tween.t = 1;
        controls.update(0);
      }
    },

    setLights(on, seconds = 0.6) {
      const from = night;
      const to = on ? 0 : 1;
      nightAnim?.finish();
      nightAnim = animate(reducedMotion ? 0 : seconds, (t) => {
        night = from + (to - from) * smooth(t);
        if (current) applyLight(current);
      });
      return nightAnim.promise;
    },

    /** Glide to the selected wall's viewing pose (rooms.json `camera`). */
    facePainting() {
      if (!current) return Promise.resolve();
      const wall = wallOf(current, selectedWall) ?? current.cfg.walls[0];
      const n = new THREE.Vector3().fromArray(wall.normal).normalize();
      const c = new THREE.Vector3().fromArray(wall.center).addScaledVector(n, FRAME.depth);
      let pos;
      let look = c;
      if (wall.camera) {
        pos = new THREE.Vector3().fromArray(wall.camera.position);
        look = new THREE.Vector3().fromArray(wall.camera.target);
        // Look at the painting's own centre when its size moved it up or down the wall.
        const p = paintings.get(wall.id);
        if (p) look.y += p.group.position.y - wall.center[1];
      } else {
        const p = paintings.get(wall.id);
        const size = p ? Math.max(p.width, p.height) : 0.8;
        pos = c.clone().addScaledVector(n, THREE.MathUtils.clamp(size * 1.7 + 0.7, 1.3, 3.2));
        pos.y = current.cfg.spawn.position[1];
        controls.clampToBounds(pos);
      }
      return controls.glideTo(pos, look, reducedMotion ? 0.01 : 1.1);
    },

    dispose() {
      disposed = true;
      renderer.setAnimationLoop(null);
      ro.disconnect();
      controls.dispose();
      anims.clear();
      // The current room plus, mid-transition, the one dissolving away.
      for (const o of [...scene.children]) {
        if (o instanceof SplatMesh && o !== pigment.mesh) {
          o.removeFromParent();
          o.dispose();
        }
      }
      // Every canvas still alive (current hang and any mid-transition set).
      for (const p of [...live]) p.dispose();
      for (const m of markers.values()) disposeMarker(m);
      markers.clear();
      imageCache.clear();
      disposeShared();
      pigment.dispose();
      shownRooms.clear();
      sky.geometry.dispose();
      skyMat.dispose();
      spark.removeFromParent();
      spark.dispose?.();
      renderer.dispose();
      renderer.forceContextLoss();
    },
  };
  return api;
}
