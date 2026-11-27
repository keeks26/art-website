// GPU splat effects for the room: dissolve/condense between rooms, the
// "pigment" cloud built from the painting's pixels, and light-switch edits.
import * as THREE from "three";
import {
  SplatMesh,
  SplatEdit,
  SplatEditSdf,
  SplatEditSdfType,
  SplatEditRgbaBlendMode,
  dyno,
  fromHalf,
  unpackSplat,
} from "@sparkjsdev/spark";

const HASH_GLSL = dyno.unindent(/* glsl */ `
  float kHash(vec3 p) {
    p = fract(p * 0.3183099 + vec3(0.71, 0.113, 0.419));
    p *= 17.0;
    return fract(p.x * p.y * p.z * (p.x + p.y + p.z));
  }
  vec3 kHash3(vec3 p) {
    return vec3(kHash(p), kHash(p + vec3(19.19, 7.31, 3.77)), kHash(p + vec3(5.13, 41.7, 23.9)));
  }
`);

/**
 * Room dissolve. `amount` 0 = room intact, 1 = fully scattered into the air.
 * Splats lift off in a noisy order, drift toward the viewer, shrink to specks and fade.
 * Used forwards to dissolve the old room and backwards to condense the new one.
 */
export function attachDissolve(mesh) {
  const amount = dyno.dynoFloat(0);
  const cam = dyno.dynoVec3(new THREE.Vector3());
  mesh.worldModifier = dyno.dynoBlock({ gsplat: dyno.Gsplat }, { gsplat: dyno.Gsplat }, ({ gsplat }) => {
    const d = new dyno.Dyno({
      inTypes: { gsplat: dyno.Gsplat, amount: "float", cam: "vec3" },
      outTypes: { gsplat: dyno.Gsplat },
      globals: () => [HASH_GLSL],
      statements: ({ inputs, outputs }) =>
        dyno.unindentLines(/* glsl */ `
          ${outputs.gsplat} = ${inputs.gsplat};
          float t = ${inputs.amount};
          if (t > 0.0) {
            vec3 c = ${inputs.gsplat}.center;
            vec3 h = kHash3(floor(c * 113.0) + c * 7.0);
            vec3 toCam = ${inputs.cam} - c;
            float dist = length(toCam);
            // Noisy order with a gentle far-to-near wave.
            float order = 0.7 * h.x + 0.3 * (1.0 - clamp(dist / 7.0, 0.0, 1.0));
            float k = smoothstep(order * 0.55, order * 0.55 + 0.45, t);
            vec3 drift = toCam * (0.35 + 0.3 * h.y) + (h - 0.5) * 1.6 + vec3(0.0, 0.35 * h.z, 0.0);
            ${outputs.gsplat}.center = c + drift * k * k;
            ${outputs.gsplat}.scales = mix(${inputs.gsplat}.scales, min(${inputs.gsplat}.scales, vec3(0.004)), smoothstep(0.0, 0.6, k));
            ${outputs.gsplat}.rgba.a *= 1.0 - k;
          }
        `),
    });
    return { gsplat: d.apply({ gsplat, amount, cam }).gsplat };
  });
  mesh.updateGenerator();
  return {
    set(value, cameraPos) {
      // Unchanged: nothing to regenerate (the camera only matters mid-dissolve).
      if (value === amount.value && (value === 0 || cam.value.equals(cameraPos))) return;
      amount.value = value;
      cam.value.copy(cameraPos);
      mesh.updateVersion();
    },
    get value() {
      return amount.value;
    },
  };
}

/**
 * Build the pigment cloud: one splat per (downsampled) pixel of each panel's whole photo.
 * Splat centres hold layout coordinates: x,y in [-0.5,0.5] across the whole framed work
 * (`layout` from painting.js frameLayout), z = a per-splat random seed. The modifier
 * maps them between two "poses" (origin + right/up spans in world space).
 */
export async function createPigment(work, images, layout, { cols = 150 } = {}) {
  const W = layout.width;
  const H = layout.height;
  const step = W / cols; // metres per splat
  const samples = [];
  layout.panels.forEach((panel, i) => {
    const pc = Math.max(2, Math.round(panel.w / step));
    const pr = Math.max(2, Math.round(panel.h / step));
    const canvas = document.createElement("canvas");
    canvas.width = pc;
    canvas.height = pr;
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    ctx.drawImage(images[i], 0, 0, pc, pr);
    const data = ctx.getImageData(0, 0, pc, pr).data;
    for (let y = 0; y < pr; y++) {
      for (let x = 0; x < pc; x++) {
        const o = (y * pc + x) * 4;
        const cx = panel.cx + ((x + 0.5) / pc - 0.5) * panel.w;
        const cy = (0.5 - (y + 0.5) / pr) * panel.h;
        samples.push(cx / W, cy / H, data[o] / 255, data[o + 1] / 255, data[o + 2] / 255);
      }
    }
  });

  const n = samples.length / 5;
  const center = new THREE.Vector3();
  const scales = new THREE.Vector3(0.01, 0.01, 0.01);
  const quat = new THREE.Quaternion();
  const color = new THREE.Color();
  const mesh = new SplatMesh({
    constructSplats: (splats) => {
      for (let i = 0; i < n; i++) {
        const o = i * 5;
        center.set(samples[o], samples[o + 1], Math.random());
        color.setRGB(samples[o + 2], samples[o + 3], samples[o + 4]);
        splats.pushSplat(center, scales, quat, 1, color);
      }
    },
  });
  mesh.editable = false;
  mesh.raycastable = false;
  await mesh.initialized;

  const u = {
    t: dyno.dynoFloat(0),
    fade: dyno.dynoFloat(1),
    o0: dyno.dynoVec3(new THREE.Vector3()),
    r0: dyno.dynoVec3(new THREE.Vector3()),
    u0: dyno.dynoVec3(new THREE.Vector3()),
    o1: dyno.dynoVec3(new THREE.Vector3()),
    r1: dyno.dynoVec3(new THREE.Vector3()),
    u1: dyno.dynoVec3(new THREE.Vector3()),
    lift: dyno.dynoVec3(new THREE.Vector3(0, 1, 0)),
    s0: dyno.dynoFloat(0.003),
    s1: dyno.dynoFloat(0.003),
  };
  mesh.objectModifier = dyno.dynoBlock({ gsplat: dyno.Gsplat }, { gsplat: dyno.Gsplat }, ({ gsplat }) => {
    const d = new dyno.Dyno({
      inTypes: {
        gsplat: dyno.Gsplat, t: "float", fade: "float",
        o0: "vec3", r0: "vec3", u0: "vec3", o1: "vec3", r1: "vec3", u1: "vec3", lift: "vec3",
        s0: "float", s1: "float",
      },
      outTypes: { gsplat: dyno.Gsplat },
      globals: () => [HASH_GLSL],
      statements: ({ inputs: i, outputs }) =>
        dyno.unindentLines(/* glsl */ `
          ${outputs.gsplat} = ${i.gsplat};
          vec3 c = ${i.gsplat}.center;
          float seed = c.z;
          vec3 h = kHash3(vec3(c.xy * 97.0, seed * 13.0));
          // Pigment leaves in a soft diagonal sweep with per-grain jitter.
          float delay = 0.28 * seed + 0.12 * (0.5 - c.y) + 0.06 * (c.x + 0.5);
          float k = clamp((${i.t} - delay) / 0.54, 0.0, 1.0);
          float e = k < 0.5 ? 4.0 * k * k * k : 1.0 - pow(-2.0 * k + 2.0, 3.0) / 2.0;
          vec3 p0 = ${i.o0} + c.x * ${i.r0} + c.y * ${i.u0};
          vec3 p1 = ${i.o1} + c.x * ${i.r1} + c.y * ${i.u1};
          float arc = sin(3.14159265 * e);
          float span = length(p1 - p0);
          vec3 swirl = (h - 0.5) * (0.18 + 0.14 * span);
          ${outputs.gsplat}.center = mix(p0, p1, e) + swirl * arc + ${i.lift} * arc * (0.05 + 0.08 * h.y) * span;
          float s = mix(${i.s0}, ${i.s1}, e) * (1.0 + 0.7 * arc * h.z);
          ${outputs.gsplat}.scales = vec3(s);
          ${outputs.gsplat}.rgba.a = ${i.fade} * mix(1.0, 0.85, arc);
        `),
    });
    return { gsplat: d.apply({ gsplat, ...u }).gsplat };
  });
  mesh.updateGenerator();

  return {
    mesh,
    cols,
    /** pose: { origin, right, up } world-space; right/up span the full work. */
    setPoses(from, to) {
      u.o0.value.copy(from.origin);
      u.r0.value.copy(from.right);
      u.u0.value.copy(from.up);
      u.o1.value.copy(to.origin);
      u.r1.value.copy(to.right);
      u.u1.value.copy(to.up);
      // Splat sigma ≈ 0.55 × grain spacing so grains just touch.
      u.s0.value = (from.right.length() / cols) * 0.55;
      u.s1.value = (to.right.length() / cols) * 0.55;
      const lift = new THREE.Vector3().crossVectors(to.right, to.up).normalize();
      u.lift.value.copy(lift);
      mesh.updateVersion();
    },
    set(t, fade = 1) {
      u.t.value = t;
      u.fade.value = fade;
      mesh.updateVersion();
    },
    dispose() {
      mesh.removeFromParent();
      mesh.dispose();
    },
  };
}

/**
 * Light switch edits for one room (attached via mesh.edits, world space).
 * night 0 = scene as captured; 1 = near-night with warm pools around lamps.
 */
export function createLighting(mesh, lamps = []) {
  const dark = new SplatEditSdf({ type: SplatEditSdfType.ALL, color: new THREE.Color(1, 1, 1) });
  const darkEdit = new SplatEdit({ rgbaBlendMode: SplatEditRgbaBlendMode.MULTIPLY, sdfs: [dark] });

  const pools = [];
  const glows = [];
  for (const lamp of lamps) {
    const r = lamp.radius ?? 2;
    const pool = new SplatEditSdf({ type: SplatEditSdfType.SPHERE, radius: r * 0.45, color: new THREE.Color(1, 1, 1) });
    pool.position.fromArray(lamp.position);
    // Raw sRGB numbers (no linear conversion): splat colours are edited as stored.
    pool.userData.warm = new THREE.Color().setHex(parseInt((lamp.color || "#ffc98a").slice(1), 16), THREE.LinearSRGBColorSpace);
    pools.push(pool);
    const glow = new SplatEditSdf({ type: SplatEditSdfType.SPHERE, radius: 0.12, opacity: 0, color: new THREE.Color(0, 0, 0) });
    glow.position.fromArray(lamp.position);
    glow.userData.warm = pool.userData.warm;
    glows.push(glow);
  }
  const radius = lamps.length ? Math.max(...lamps.map((l) => l.radius ?? 2)) : 2;
  const poolEdit = new SplatEdit({
    rgbaBlendMode: SplatEditRgbaBlendMode.MULTIPLY,
    softEdge: radius * 0.9,
    sdfSmooth: 0.25,
    sdfs: pools,
  });
  const glowEdit = new SplatEdit({
    rgbaBlendMode: SplatEditRgbaBlendMode.ADD_RGBA,
    softEdge: 0.35,
    sdfSmooth: 0.1,
    sdfs: glows,
  });
  for (const o of [darkEdit, poolEdit, glowEdit, ...pools, ...glows]) o.updateMatrixWorld(true);
  mesh.edits = lamps.length ? [darkEdit, poolEdit, glowEdit] : [darkEdit];

  const NIGHT = new THREE.Color(0.11, 0.125, 0.19);
  const white = new THREE.Color(1, 1, 1);
  const tmp = new THREE.Color();
  const SMOOTH = 0.25;
  const SOFT = radius * 0.9;
  let value = -1;
  return {
    set(night) {
      if (night === value) return;
      value = night;
      dark.color.copy(white).lerp(NIGHT, night);
      // Inside a pool the darkening is undone and tinted warm.
      for (const p of pools) {
        tmp.copy(p.userData.warm).multiplyScalar(0.95 / 0.13);
        p.color.copy(white).lerp(tmp, night);
      }
      for (const g of glows) g.color.copy(g.userData.warm).multiplyScalar(0.55 * night);
      mesh.updateVersion();
    },
    get value() {
      return value;
    },
    /** The colour multiplier these edits apply at a world point (mirrors Spark's SDF blend). */
    multiplierAt(point) {
      const out = dark.color.clone();
      if (!pools.length) return out;
      let maxExp = -Infinity;
      const exps = pools.map((p) => {
        const e = -(point.distanceTo(p.position) - p.radius) / SMOOTH;
        maxExp = Math.max(maxExp, e);
        return e;
      });
      let sum = 0;
      const col = new THREE.Color(0, 0, 0);
      pools.forEach((p, i) => {
        const w = Math.exp(exps[i] - maxExp);
        sum += w;
        col.r += w * p.color.r;
        col.g += w * p.color.g;
        col.b += w * p.color.b;
      });
      col.multiplyScalar(1 / sum);
      const dist = -(Math.log(sum) + maxExp) * SMOOTH;
      const m = THREE.MathUtils.clamp(-dist / SOFT + 0.5, 0, 1);
      return out.multiply(white.clone().lerp(col, m));
    },
  };
}

/**
 * Estimate the light falling on the wall around `wall.center` from the splats
 * themselves, so the painting mesh can be lit to match the capture.
 * Returns a linear-ish RGB multiplier (≈1 = neutral bright gallery light).
 */
export function sampleWallLight(mesh, wall) {
  const packed = mesh.packedSplats;
  const arr = packed?.packedArray;
  const n = packed?.numSplats ?? 0;
  const fallback = new THREE.Color(0.95, 0.93, 0.9);
  if (!arr || !n) return fallback;
  mesh.updateMatrixWorld(true);
  const inv = mesh.matrixWorld.clone().invert();
  const c = new THREE.Vector3().fromArray(wall.center).applyMatrix4(inv);
  const nrm = new THREE.Vector3().fromArray(wall.normal).transformDirection(inv);
  const scale = mesh.scale.x || 1;
  const r = 0.75 / scale;
  const r2 = r * r;
  const slab = 0.12 / scale;
  const enc = packed.splatEncoding || {};
  const rgbMin = enc.rgbMin ?? 0;
  const rgbRange = (enc.rgbMax ?? 1) - rgbMin;
  const stride = Math.max(1, Math.floor(n / 600000));
  let sr = 0, sg = 0, sb = 0, sw = 0;
  for (let i = 0; i < n; i += stride) {
    const i4 = i * 4;
    const w1 = arr[i4 + 1];
    const x = fromHalf(w1 & 0xffff) - c.x;
    const y = fromHalf((w1 >>> 16) & 0xffff) - c.y;
    const z = fromHalf(arr[i4 + 2] & 0xffff) - c.z;
    if (x * x + y * y + z * z > r2) continue;
    if (Math.abs(x * nrm.x + y * nrm.y + z * nrm.z) > slab) continue;
    const w0 = arr[i4];
    const a = ((w0 >>> 24) & 0xff) / 255;
    if (a < 0.3) continue;
    sr += a * (rgbMin + ((w0 & 0xff) / 255) * rgbRange);
    sg += a * (rgbMin + (((w0 >>> 8) & 0xff) / 255) * rgbRange);
    sb += a * (rgbMin + (((w0 >>> 16) & 0xff) / 255) * rgbRange);
    sw += a;
  }
  if (sw < 5) return fallback;
  const avg = new THREE.Color(sr / sw, sg / sw, sb / sw);
  const lum = 0.2126 * avg.r + 0.7152 * avg.g + 0.0722 * avg.b;
  // Assume a light wall (albedo ≈ 0.78); keep only a hint of the wall's hue.
  const level = THREE.MathUtils.clamp(lum / 0.78, 0.35, 1.25);
  const hue = avg.clone().multiplyScalar(1 / Math.max(lum, 1e-3));
  return new THREE.Color(1, 1, 1).lerp(hue, 0.35).multiplyScalar(level);
}

/** The wall's own axes, as a painting hangs on it: x right, y up, n out of the wall. */
export function wallBasis(wall) {
  const n = new THREE.Vector3().fromArray(wall.normal).normalize();
  const up = new THREE.Vector3(0, 1, 0);
  if (Math.abs(n.dot(up)) > 0.95) up.set(0, 0, 1);
  const x = new THREE.Vector3().crossVectors(up, n).normalize();
  const y = new THREE.Vector3().crossVectors(n, x).normalize();
  return { x, y, n };
}

/**
 * Collect the splats lying on each hanging wall (centres within its free area plus a margin, and
 * ±25 cm of the stated plane) as ellipsoids in wall coordinates (metres: u right, v up, d out of
 * the wall), the same way Spark's raycaster models them (1σ, opacity ≥ 0.2). Used to find where
 * the captured surface really is behind each frame.
 * @returns {Map<string, { n: number, u: Float32Array, v: Float32Array, d: Float32Array, m: Float32Array, r: Float32Array }>}
 *   m = 6 quadric coefficients per splat (M11 M12 M13 M22 M23 M33), r = its largest radius.
 */
export function scanWalls(mesh, walls) {
  const packed = mesh.packedSplats;
  const arr = packed?.packedArray;
  const n = packed?.numSplats ?? 0;
  const out = new Map();
  if (!arr || !n) return out;
  mesh.updateMatrixWorld(true);
  const inv = mesh.matrixWorld.clone().invert();
  const scale = mesh.scale.x || 1;
  const SLAB = 0.3;
  const MARGIN = 0.5; // large wall splats centred well outside a frame can still cover it
  const rot = new THREE.Matrix3().setFromMatrix4(inv);
  const ws = walls.map((wall) => {
    const b = wallBasis(wall);
    const toObj = (v) => v.clone().applyMatrix3(rot).normalize();
    // Vertical extent: the free area around the centre, or the hanging band when it reaches further.
    const cy = wall.center[1];
    const vlo = Math.min(-wall.maxHeightM / 2, (wall.minBottomM ?? cy) - cy) - MARGIN;
    const vhi = Math.max(wall.maxHeightM / 2, (wall.maxTopM ?? cy) - cy) + MARGIN;
    return {
      id: wall.id,
      c: new THREE.Vector3().fromArray(wall.center).applyMatrix4(inv),
      x: toObj(b.x), y: toObj(b.y), nn: toObj(b.n),
      hw: (wall.maxWidthM / 2 + MARGIN) / scale,
      vlo: vlo / scale,
      vhi: vhi / scale,
      slab: SLAB / scale,
      u: [], v: [], d: [], m: [], r: [],
    };
  });
  const R = new THREE.Matrix3();
  const S = new THREE.Matrix3();
  const M = new THREE.Matrix3();
  const B = new THREE.Matrix3();
  const q = new THREE.Matrix4();
  for (let i = 0; i < n; i++) {
    const i4 = i * 4;
    if (((arr[i4] >>> 24) & 0xff) < 51) continue; // opacity < 0.2 (Spark's raycast threshold)
    const w1 = arr[i4 + 1];
    const px = fromHalf(w1 & 0xffff);
    const py = fromHalf((w1 >>> 16) & 0xffff);
    const pz = fromHalf(arr[i4 + 2] & 0xffff);
    for (const w of ws) {
      const rx = px - w.c.x, ry = py - w.c.y, rz = pz - w.c.z;
      const d = rx * w.nn.x + ry * w.nn.y + rz * w.nn.z;
      if (d > w.slab || d < -w.slab) continue;
      const u = rx * w.x.x + ry * w.x.y + rz * w.x.z;
      if (u > w.hw || u < -w.hw) continue;
      const v = rx * w.y.x + ry * w.y.y + rz * w.y.z;
      if (v > w.vhi || v < w.vlo) continue;
      // Ellipsoid quadric in wall space: M = Bw · R · diag(1/s²) · Rᵀ · Bwᵀ.
      const sp = unpackSplat(arr, i, packed.splatEncoding);
      const sx = sp.scales.x * scale, sy = sp.scales.y * scale, sz = sp.scales.z * scale;
      const smin = Math.max(sx, sy, sz) * 0.01;
      R.setFromMatrix4(q.makeRotationFromQuaternion(sp.quaternion));
      S.set(1 / Math.max(sx, smin) ** 2, 0, 0, 0, 1 / Math.max(sy, smin) ** 2, 0, 0, 0, 1 / Math.max(sz, smin) ** 2);
      M.multiplyMatrices(R, S).multiply(R.clone().transpose());
      B.set(w.x.x, w.x.y, w.x.z, w.y.x, w.y.y, w.y.z, w.nn.x, w.nn.y, w.nn.z);
      M.premultiply(B).multiply(B.clone().transpose());
      const e = M.elements; // column-major
      w.u.push(u * scale);
      w.v.push(v * scale);
      w.d.push(d * scale);
      w.m.push(e[0], e[3], e[6], e[4], e[7], e[8]);
      w.r.push(Math.max(sx, sy, sz));
    }
  }
  for (const w of ws) {
    out.set(w.id, {
      n: w.u.length,
      u: Float32Array.from(w.u), v: Float32Array.from(w.v), d: Float32Array.from(w.d),
      m: Float32Array.from(w.m), r: Float32Array.from(w.r),
    });
  }
  return out;
}

/**
 * The captured wall plane behind a frame of halfW × halfH (m) centred `vc` above the wall
 * point, as a viewer sees it: a 9 × 9 grid of rays fired straight at the wall over the frame's
 * footprint (+2 cm), each stopping at the first splat ellipsoid it enters (as Spark's raycaster
 * does). Hits within 2.5 cm of their median are fitted with a plane d = a + su·u + sv·v (u, v
 * from the footprint centre), so a big frame follows the wall's real lean instead of sinking
 * into it at one edge; `a` is the median of the de-leaned hits (robust to seams and relief).
 * Slopes are capped at ±0.035 (2°); a flat 0 when too few rays hit.
 * @returns {{ d: number, su: number, sv: number }} d = surface at the footprint centre, along
 *   the normal from the wall's stated centre.
 */
export function surfaceFit(scan, halfW, halfH, vc = 0) {
  const flat = { d: 0, su: 0, sv: 0 };
  if (!scan || !scan.n) return flat;
  const { u, v, d, m, r } = scan;
  const hits = [];
  const N = 9;
  for (let gx = 0; gx < N; gx++) {
    for (let gy = 0; gy < N; gy++) {
      const ru = (gx / (N - 1) - 0.5) * 2 * (halfW + 0.02);
      const rv = (gy / (N - 1) - 0.5) * 2 * (halfH + 0.02);
      const wv = vc + rv;
      let best = -Infinity;
      for (let i = 0; i < scan.n; i++) {
        const du = ru - u[i];
        const dv = wv - v[i];
        if (Math.abs(du) > r[i] || Math.abs(dv) > r[i]) continue;
        const k = i * 6;
        const A = m[k + 5];
        const Bq = m[k + 2] * du + m[k + 4] * dv;
        const C = m[k] * du * du + 2 * m[k + 1] * du * dv + m[k + 3] * dv * dv - 1;
        const disc = Bq * Bq - A * C;
        if (disc < 0) continue;
        // Entering from the room side (+n): the larger root along the normal.
        const z = d[i] + (-Bq + Math.sqrt(disc)) / A;
        if (z > best && z < 0.15 && z > -0.15) best = z;
      }
      if (best > -Infinity) hits.push([ru, rv, best]);
    }
  }
  if (hits.length < 12) return flat;
  const zs = hits.map((h) => h[2]).sort((a, b) => a - b);
  const med = zs[Math.floor(zs.length / 2)];
  const ok = hits.filter((h) => Math.abs(h[2] - med) < 0.025);
  if (ok.length < 12) return { ...flat, d: med };
  // Least squares for z = a + b·u + c·v (normal equations, 3 × 3).
  let n = 0, su = 0, sv = 0, suu = 0, svv = 0, suv = 0, sz = 0, suz = 0, svz = 0;
  for (const [x, y, z] of ok) {
    n++; su += x; sv += y; suu += x * x; svv += y * y; suv += x * y; sz += z; suz += x * z; svz += y * z;
  }
  const M = new THREE.Matrix3().set(n, su, sv, su, suu, suv, sv, suv, svv);
  if (Math.abs(M.determinant()) < 1e-12) return { ...flat, d: med };
  const [, b, c] = new THREE.Vector3(sz, suz, svz).applyMatrix3(M.invert()).toArray();
  const cap = (s) => THREE.MathUtils.clamp(s, -0.035, 0.035);
  const sU = cap(b), sV = cap(c);
  const rest = ok.map(([x, y, z]) => z - sU * x - sV * y).sort((p, q) => p - q);
  return { d: rest[Math.floor(rest.length / 2)], su: sU, sv: sV };
}
