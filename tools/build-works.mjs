#!/usr/bin/env node
// build-works.mjs — builds data/works.json and resized images from assets/paintings.
//
// USAGE (from the project root, macOS):
//   node tools/build-works.mjs            # incremental: only changed images are re-encoded
//   node tools/build-works.mjs --force    # re-encode every image
//
// HOW IT WORKS
//   1. Scans assets/paintings/{Large,Medium,Small}/ (folder names are case-insensitive).
//      Each file is named "<rank> <Title>.<ext>", e.g. "3 Bridge.jpg". Rank 1 is shown first
//      within its size band. Ranks like "5.1" / "5.2" are the panels of ONE multi-panel work
//      (a trailing "Part 1"/"part 2" is stripped from the title).
//   2. For every panel, writes assets/works/<id>/full.jpg (2400px long edge), wall.jpg (1200px),
//      wall-sm.jpg (700px, for small-screen srcset)
//      and thumb.jpg (480px) using macOS `sips`. Multi-panel works get p1-full.jpg, p2-full.jpg …
//      Images whose output is newer than the source are skipped, so reruns are fast.
//      All camera metadata (EXIF incl. GPS location, XMP) is stripped; only the ICC profile is kept.
//   3. Estimates sizes (real sizes are unknown) from the photo's aspect ratio:
//      long side Large 90 cm, Medium 56 cm, Small 30 cm, rounded to 0.5 cm, sizeConfirmed:false.
//   4. Merges data/overrides.json over the generated values (keyed by id, e.g. "medium-3"),
//      then writes data/works.json. Work ids are "<sizeClass>-<integer rank>".
//   5. Writes assets/works/<id>/model.glb per work (for phone AR, e.g. Android Scene Viewer /
//      model-viewer ar-placement="wall"), in metres: each panel's photo at true scale, textured with
//      its wall.jpg (whole image, uncropped), in a black floater frame (0.6 cm shadow gap, 1.8 cm
//      face, 4 cm deep, photo 0.8 cm behind the frame front). Back of the frame at z=0, centred
//      on x/y; multi-panel works are framed separately with gapCm between the frames' outer edges.
//      works.json gets panels[].imageCm: [w, h] — the photo fitted "contain" (own aspect, centred,
//      never cropped or stretched) inside the stated canvas size, so it is ≤ widthCm × heightCm —
//      and framedCm: [w, h] = the frame's outer size. The frame HUGS the photo with even faces on
//      all four sides: per panel imageCm + 2 × (0.6 gap + 1.8 face) = + 4.8 cm per axis; panels
//      side by side with gapCm between frames. widthCm/heightCm (and …In) stay her stated size.
//      Rebuilt when a wall.jpg, overrides.json or this script is newer than the model.
//
// EDITING
//   - Add a painting: drop "<rank> <Title>.jpg" into the right folder, rerun.
//   - Delete a painting: remove its file, rerun (stale assets/works/<id> folders are removed).
//   - Re-rank: rename the file's number, rerun. NOTE: ids follow the rank, so move any
//     overrides entry to the new id as well.
//   - Real size / price / medium / year / status / description / title: edit data/overrides.json.
//     Sizes in cm (widthCm/heightCm) or inches (widthIn/heightIn, converted exactly ×2.54; the work
//     then gets sizeUnit:"in" plus widthIn/heightIn so the site shows inches). Giving a size marks
//     sizeConfirmed:true unless you set "sizeConfirmed": false.
//     For a diptych give per-panel sizes: "panels": [{ "heightIn": 24, "widthIn": 18 }, …] (or …Cm),
//     plus "gapCm"; the work's overall size is computed and panels[] keep their own …In values.
//
// No npm dependencies. Requires Node 18+ and macOS `sips`.

import { readdir, readFile, writeFile, mkdir, stat, rm } from 'node:fs/promises';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const run = promisify(execFile);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SRC = path.join(ROOT, 'assets/paintings');
const OUT = path.join(ROOT, 'assets/works');
const DATA = path.join(ROOT, 'data');
const FORCE = process.argv.includes('--force');

const CLASSES = [
  { key: 'large', longCm: 90 },
  { key: 'medium', longCm: 56 },
  { key: 'small', longCm: 30 },
];
// key = field in works.json panels[].image; file = output name; px = field holding its [w, h]
const VARIANTS = [
  { key: 'full', file: 'full', edge: 2400, quality: 86, px: 'px' },
  { key: 'wall', file: 'wall', edge: 1200, quality: 84, px: 'wallPx' },
  { key: 'wallSm', file: 'wall-sm', edge: 700, quality: 72, px: 'wallSmPx' },
  { key: 'thumb', file: 'thumb', edge: 480, quality: 80 },
];
const IMAGE_EXT = /\.(jpe?g|png|heic|heif|tiff?|webp)$/i;
const GAP_CM = 4;
const EDITABLE = ['title', 'slug', 'medium', 'year', 'price', 'currency', 'status', 'description'];
const CM_PER_IN = 2.54;
const exact = (n) => Math.round(n * 1e6) / 1e6; // strips float noise (72 × 2.54 → 182.88), keeps precision

const half = (n) => Math.round(n * 2) / 2;
const rel = (p) => path.relative(ROOT, p).split(path.sep).join('/');
const slugify = (s) =>
  s.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
    .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'untitled';

async function mtime(p) {
  try { return (await stat(p)).mtimeMs; } catch { return 0; }
}

async function sipsProps(file) {
  const { stdout } = await run('sips', ['-g', 'pixelWidth', '-g', 'pixelHeight', '-g', 'orientation', file]);
  const get = (k) => (stdout.match(new RegExp(`${k}:\\s*(\\S+)`)) || [])[1];
  return { w: Number(get('pixelWidth')), h: Number(get('pixelHeight')), orientation: Number(get('orientation')) || 1 };
}

// EXIF orientations 3/6/8 are baked into the pixels so browsers and WebGL agree;
// all metadata (EXIF incl. GPS/camera, XMP, IPTC, comments) is then stripped from the output.
const ROTATION = { 3: 180, 6: 90, 8: 270 };

// Rewrites a JPEG keeping only image data, JFIF (APP0) and the ICC colour profile (APP2).
async function stripJpegMetadata(file) {
  const buf = await readFile(file);
  if (buf[0] !== 0xff || buf[1] !== 0xd8) throw new Error(`${rel(file)} is not a JPEG`);
  const parts = [buf.subarray(0, 2)];
  let i = 2;
  while (i < buf.length) {
    if (buf[i] !== 0xff) throw new Error(`${rel(file)}: bad JPEG marker at ${i}`);
    const marker = buf[i + 1];
    if (marker === 0xda) { parts.push(buf.subarray(i)); break; } // start of scan: rest is image data
    const len = buf.readUInt16BE(i + 2);
    const seg = buf.subarray(i, i + 2 + len);
    const isIcc = marker === 0xe2 && seg.subarray(4, 15).toString('latin1') === 'ICC_PROFILE';
    const isMeta = (marker >= 0xe1 && marker <= 0xef && !isIcc) || marker === 0xfe;
    if (!isMeta) parts.push(seg);
    i += 2 + len;
  }
  await writeFile(file, Buffer.concat(parts));
}

async function encode(src, dest, edge, quality, srcProps) {
  const rot = ROTATION[srcProps.orientation];
  const long = Math.max(srcProps.w, srcProps.h);
  const args = ['-s', 'format', 'jpeg', '-s', 'formatOptions', String(quality)];
  if (rot) args.push('-r', String(rot));
  args.push('-Z', String(Math.min(edge, long)), src, '--out', dest); // never upscale
  await run('sips', args);
  await stripJpegMetadata(dest);
}

async function findClassDirs() {
  const entries = await readdir(SRC, { withFileTypes: true });
  const dirs = {};
  for (const e of entries) {
    if (!e.isDirectory()) continue;
    const cls = CLASSES.find((c) => c.key === e.name.toLowerCase());
    if (cls) dirs[cls.key] = path.join(SRC, e.name);
  }
  return dirs;
}

function parseName(file) {
  const base = file.replace(IMAGE_EXT, '');
  const m = base.match(/^(\d+)(?:\.(\d+))?\s+(.+)$/);
  if (!m) return null;
  const title = m[3].replace(/\s+part\s*\d+\s*$/i, '').trim();
  return { rank: Number(m[1]), panel: m[2] ? Number(m[2]) : 1, title };
}

async function loadJSON(p, fallback) {
  try { return JSON.parse(await readFile(p, 'utf8')); } catch (err) {
    if (err.code === 'ENOENT') return fallback;
    throw new Error(`Cannot parse ${rel(p)}: ${err.message}`);
  }
}

// ---------------------------------------------------------------------------------------------
// Minimal glTF 2.0 binary writer. Per panel: the canvas (front = wall.jpg, never cropped) in a
// black floater frame: 0.6 cm shadow gap, 1.8 cm face, 4 cm deep, canvas surface 0.8 cm behind the
// frame front. Back of the frame at z = 0, model centred on x/y, metres.
const FRAME = { gap: 0.006, face: 0.018, depth: 0.04, inset: 0.008 };
const FRAME_ADD_CM = 2 * (FRAME.gap + FRAME.face) * 100; // 4.8 cm added per axis
const toLinear = (c) => { c /= 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
const solid = (name, hex, roughness) => ({
  name,
  pbrMetallicRoughness: {
    baseColorFactor: [...[0, 2, 4].map((k) => toLinear(parseInt(hex.slice(k, k + 2), 16))), 1],
    metallicFactor: 0, roughnessFactor: roughness,
  },
});
const MAT = { frame: 0, frameSide: 1, gap: 2 };
const BASE_MATERIALS = [
  solid('frame', '151516', 0.55), // satin black face
  solid('frame-side', '222222', 0.55), // slightly lighter outer sides so it reads as a moulding
  solid('shadow-gap', '0b0b0c', 0.9), // recess between canvas and frame
];

// Box faces as CCW quads seen from outside; [x,y,z] picks 0 = min, 1 = max per axis.
// Order: +z, -z, +x, -x, +y, -y.
const BOX_FACES = [
  { n: [0, 0, 1], c: [[0, 0, 1], [1, 0, 1], [1, 1, 1], [0, 1, 1]] },
  { n: [0, 0, -1], c: [[1, 0, 0], [0, 0, 0], [0, 1, 0], [1, 1, 0]] },
  { n: [1, 0, 0], c: [[1, 0, 1], [1, 0, 0], [1, 1, 0], [1, 1, 1]] },
  { n: [-1, 0, 0], c: [[0, 0, 0], [0, 0, 1], [0, 1, 1], [0, 1, 0]] },
  { n: [0, 1, 0], c: [[0, 1, 1], [1, 1, 1], [1, 1, 0], [0, 1, 0]] },
  { n: [0, -1, 0], c: [[0, 0, 0], [1, 0, 0], [1, 0, 1], [0, 0, 1]] },
];
const FRONT_UV = [[0, 1], [1, 1], [1, 0], [0, 0]]; // glTF UV origin is top-left

// Framed outer size of a work in cm: the frame hugs each photo (imageCm + 4.8 per axis, even faces),
// panels separated by gapCm between frames. Requires panels[].imageCm.
const framedCm = (work) => [
  work.panels.reduce((s, p) => s + p.imageCm[0] + FRAME_ADD_CM, 0) + work.gapCm * (work.panels.length - 1),
  Math.max(...work.panels.map((p) => p.imageCm[1])) + FRAME_ADD_CM,
].map(exact);

// Displayed image size inside a panel's stated canvas: the photo fitted with "contain" at its own
// aspect (never cropped, never stretched); the frame is then built around this, not the canvas.
const imageCm = (panel) => {
  const a = panel.image.px[0] / panel.image.px[1];
  return (a >= panel.widthCm / panel.heightCm
    ? [panel.widthCm, panel.widthCm / a]
    : [panel.heightCm * a, panel.heightCm]).map(exact);
};

async function buildGlb(work) {
  const chunks = [];
  let byteLength = 0;
  const bufferViews = [], accessors = [];
  const addView = (buf, target) => {
    const pad = (4 - (byteLength % 4)) % 4;
    if (pad) { chunks.push(Buffer.alloc(pad)); byteLength += pad; }
    bufferViews.push({ buffer: 0, byteOffset: byteLength, byteLength: buf.length, ...(target && { target }) });
    chunks.push(buf); byteLength += buf.length;
    return bufferViews.length - 1;
  };
  const addAccessor = (arr, type, componentType, target, minmax) => {
    const bufferView = addView(Buffer.from(arr.buffer, arr.byteOffset, arr.byteLength), target);
    const size = { SCALAR: 1, VEC2: 2, VEC3: 3 }[type];
    const acc = { bufferView, componentType, count: arr.length / size, type };
    if (minmax) {
      acc.min = [...Array(size)].map((_, k) => Math.min(...arr.filter((_, i) => i % size === k)));
      acc.max = [...Array(size)].map((_, k) => Math.max(...arr.filter((_, i) => i % size === k)));
    }
    accessors.push(acc);
    return accessors.length - 1;
  };

  // Geometry is collected per material, then emitted as one primitive per material.
  const buckets = new Map(); // material index -> { pos, nrm, uv, idx, textured }
  const bucket = (mat, textured = false) => {
    if (!buckets.has(mat)) buckets.set(mat, { pos: [], nrm: [], uv: [], idx: [], textured });
    return buckets.get(mat);
  };
  // box = [[x0,x1],[y0,y1],[z0,z1]]; mats[i] = material for BOX_FACES[i], null = face omitted.
  const addBox = (box, mats, texturedMat) => {
    BOX_FACES.forEach((f, i) => {
      const mat = mats[i];
      if (mat == null) return;
      const textured = mat === texturedMat;
      const b = bucket(mat, textured);
      const base = b.pos.length / 3;
      f.c.forEach((c, k) => {
        b.pos.push(box[0][c[0]], box[1][c[1]], box[2][c[2]]);
        b.nrm.push(...f.n);
        if (textured) b.uv.push(...FRONT_UV[k]);
      });
      b.idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
    });
  };

  const materials = [...BASE_MATERIALS];
  const images = [], textures = [];
  const { frame: F, frameSide: S, gap: G } = MAT;
  const ring = FRAME.gap + FRAME.face, D = FRAME.depth;
  const totalW = framedCm(work)[0] / 100;
  let x = -totalW / 2 + ring; // left edge of the first photo
  for (const [i, p] of work.panels.entries()) {
    const [iw, ih] = p.imageCm.map((v) => v / 100);
    images.push({ name: `panel-${i + 1}`, mimeType: 'image/jpeg', bufferView: addView(await readFile(path.join(ROOT, p.image.wall))) });
    textures.push({ sampler: 0, source: images.length - 1 });
    materials.push({
      name: `painting-${i + 1}`,
      pbrMetallicRoughness: { baseColorTexture: { index: textures.length - 1 }, metallicFactor: 0, roughnessFactor: 0.85 },
    });
    const P = materials.length - 1;

    // the frame hugs the photo: even 0.6 cm shadow gap and 1.8 cm face on all four sides
    const cx = [x, x + iw], cy = [-ih / 2, ih / 2]; // visible photo, uncropped
    const ix = [cx[0] - FRAME.gap, cx[1] + FRAME.gap], iy = [cy[0] - FRAME.gap, cy[1] + FRAME.gap];
    const ox = [cx[0] - ring, cx[1] + ring], oy = [cy[0] - ring, cy[1] + ring];
    const z = [0, D];
    // photo: textured front 0.8 cm behind the frame front, dark sides inside the shadow gap
    addBox([cx, cy, [0.002, D - FRAME.inset]], [P, null, G, G, G, G], P);
    // backing board: dark floor of the shadow gap (front) and closed back
    addBox([ix, iy, [0, 0.001]], [G, F, null, null, null, null]);
    // frame bars: front/back black, outer sides lighter, inner walls dark
    addBox([ox, [iy[1], oy[1]], z], [F, F, S, S, S, null]); // top
    addBox([ox, [oy[0], iy[0]], z], [F, F, S, S, null, S]); // bottom
    addBox([[ox[0], ix[0]], iy, z], [F, F, G, S, null, null]); // left
    addBox([[ix[1], ox[1]], iy, z], [F, F, S, G, null, null]); // right
    addBox([ix, [iy[1], iy[1]], z], [null, null, null, null, null, G]); // top bar inner wall
    addBox([ix, [iy[0], iy[0]], z], [null, null, null, null, G, null]); // bottom bar inner wall
    x += iw + 2 * ring + work.gapCm / 100;
  }

  const primitives = [];
  for (const [mat, b] of [...buckets].sort((a, c) => a[0] - c[0])) {
    const prim = { attributes: {
      POSITION: addAccessor(new Float32Array(b.pos), 'VEC3', 5126, 34962, true),
      NORMAL: addAccessor(new Float32Array(b.nrm), 'VEC3', 5126, 34962),
    } };
    if (b.textured) prim.attributes.TEXCOORD_0 = addAccessor(new Float32Array(b.uv), 'VEC2', 5126, 34962);
    prim.indices = addAccessor(new Uint16Array(b.idx), 'SCALAR', 5123, 34963);
    prim.material = mat;
    primitives.push(prim);
  }
  const pad = (4 - (byteLength % 4)) % 4;
  if (pad) { chunks.push(Buffer.alloc(pad)); byteLength += pad; }
  const bin = Buffer.concat(chunks);

  const gltf = {
    asset: { version: '2.0', generator: 'art-shop tools/build-works.mjs' },
    scene: 0, scenes: [{ name: work.title, nodes: [0] }],
    nodes: [{ name: work.title, mesh: 0 }],
    meshes: [{ name: work.id, primitives }],
    materials, textures, images,
    samplers: [{ magFilter: 9729, minFilter: 9987, wrapS: 33071, wrapT: 33071 }],
    accessors, bufferViews, buffers: [{ byteLength: bin.length }],
  };
  let json = Buffer.from(JSON.stringify(gltf), 'utf8');
  const jpad = (4 - (json.length % 4)) % 4;
  if (jpad) json = Buffer.concat([json, Buffer.alloc(jpad, 0x20)]);

  const header = Buffer.alloc(12), jh = Buffer.alloc(8), bh = Buffer.alloc(8);
  header.writeUInt32LE(0x46546c67, 0); header.writeUInt32LE(2, 4);
  header.writeUInt32LE(12 + 8 + json.length + 8 + bin.length, 8);
  jh.writeUInt32LE(json.length, 0); jh.writeUInt32LE(0x4e4f534a, 4);
  bh.writeUInt32LE(bin.length, 0); bh.writeUInt32LE(0x004e4942, 4);
  return Buffer.concat([header, jh, json, bh, bin]);
}

async function main() {
  const t0 = Date.now();
  const dirs = await findClassDirs();
  const overrides = await loadJSON(path.join(DATA, 'overrides.json'), {});
  const works = [];
  let encoded = 0;

  for (const cls of CLASSES) {
    const dir = dirs[cls.key];
    if (!dir) continue;
    const groups = new Map();
    for (const file of (await readdir(dir)).sort()) {
      if (file.startsWith('.') || !IMAGE_EXT.test(file)) continue;
      const parsed = parseName(file);
      if (!parsed) { console.warn(`! skipped "${cls.key}/${file}" (expected "<rank> <Title>.jpg")`); continue; }
      if (!groups.has(parsed.rank)) groups.set(parsed.rank, { title: parsed.title, files: [] });
      groups.get(parsed.rank).files.push({ file: path.join(dir, file), panel: parsed.panel });
    }

    for (const [rank, g] of [...groups].sort((a, b) => a[0] - b[0])) {
      const id = `${cls.key}-${rank}`;
      const outDir = path.join(OUT, id);
      await mkdir(outDir, { recursive: true });
      g.files.sort((a, b) => a.panel - b.panel);
      const multi = g.files.length > 1;

      const panels = [];
      for (const [i, p] of g.files.entries()) {
        const srcProps = await sipsProps(p.file);
        const srcTime = await mtime(p.file);
        const image = {};
        for (const v of VARIANTS) {
          const dest = path.join(outDir, `${multi ? `p${i + 1}-` : ''}${v.file}.jpg`);
          if (FORCE || (await mtime(dest)) < srcTime) { await encode(p.file, dest, v.edge, v.quality, srcProps); encoded++; }
          image[v.key] = rel(dest);
        }
        const sized = VARIANTS.filter((v) => v.px);
        const dims = await Promise.all(sized.map((v) => sipsProps(path.join(ROOT, image[v.key]))));
        sized.forEach((v, k) => { image[v.px] = [dims[k].w, dims[k].h]; });
        const [fw, fh] = image.px;
        const aspect = fw / fh;
        const widthCm = half(aspect >= 1 ? cls.longCm : cls.longCm * aspect);
        const heightCm = half(aspect >= 1 ? cls.longCm / aspect : cls.longCm);
        panels.push({ image, widthCm, heightCm });
      }

      const gapCm = multi ? GAP_CM : 0;
      works.push({
        id, slug: slugify(g.title), title: g.title, sizeClass: cls.key, rank, order: 0,
        widthCm: half(panels.reduce((s, p) => s + p.widthCm, 0) + gapCm * (panels.length - 1)),
        heightCm: Math.max(...panels.map((p) => p.heightCm)),
        sizeConfirmed: false, sizeUnit: 'cm',
        medium: null, year: null, price: null, currency: 'EUR', status: 'available',
        description: '',
        panels, gapCm,
      });
    }
  }

  // Merge overrides
  for (const w of works) {
    const o = overrides[w.id];
    if (!o) continue;
    for (const k of EDITABLE) if (k in o) w[k] = o[k];
    if ('title' in o && !('slug' in o)) w.slug = slugify(o.title);
    if ('gapCm' in o) w.gapCm = o.gapCm;
    // sizes: inches (…In) are converted exactly to cm (…Cm); the unit she used is kept for display
    let sized = false, usedIn = false;
    const take = (src, axis) => {
      if (src[`${axis}In`] != null) { usedIn = true; sized = true; return exact(src[`${axis}In`] * CM_PER_IN); }
      if (src[`${axis}Cm`] != null) { sized = true; return src[`${axis}Cm`]; }
      return null;
    };
    if (Array.isArray(o.panels)) {
      o.panels.forEach((po, i) => {
        if (!w.panels[i]) return;
        const pw = take(po, 'width'), ph = take(po, 'height');
        if (pw != null) w.panels[i].widthCm = pw;
        if (ph != null) w.panels[i].heightCm = ph;
        if (po.widthIn != null) w.panels[i].widthIn = po.widthIn;
        if (po.heightIn != null) w.panels[i].heightIn = po.heightIn;
      });
      w.widthCm = exact(w.panels.reduce((s, p) => s + p.widthCm, 0) + w.gapCm * (w.panels.length - 1));
      w.heightCm = Math.max(...w.panels.map((p) => p.heightCm));
    }
    const ow = take(o, 'width'), oh = take(o, 'height');
    if (ow != null) w.widthCm = ow;
    if (oh != null) w.heightCm = oh;
    if ((ow != null || oh != null) && w.panels.length === 1) { w.panels[0].widthCm = w.widthCm; w.panels[0].heightCm = w.heightCm; }
    if (sized) {
      w.sizeUnit = usedIn ? 'in' : 'cm';
      if (usedIn) {
        w.widthIn = exact(w.widthCm / CM_PER_IN); w.heightIn = exact(w.heightCm / CM_PER_IN);
        for (const p of w.panels) { p.widthIn ??= exact(p.widthCm / CM_PER_IN); p.heightIn ??= exact(p.heightCm / CM_PER_IN); }
      }
    }
    w.sizeConfirmed = 'sizeConfirmed' in o ? Boolean(o.sizeConfirmed) : sized;
  }
  for (const id of Object.keys(overrides)) {
    if (!id.startsWith('_') && !works.some((w) => w.id === id)) console.warn(`! overrides.json: no work with id "${id}"`);
  }

  works.forEach((w, i) => { w.order = i + 1; });

  // AR models (after overrides, so they use the final sizes)
  const modelInputs = [path.join(DATA, 'overrides.json'), fileURLToPath(import.meta.url)];
  let modelsBuilt = 0;
  for (const w of works) {
    for (const p of w.panels) p.imageCm = imageCm(p);
    const dest = path.join(OUT, w.id, 'model.glb');
    const deps = [...modelInputs, ...w.panels.map((p) => path.join(ROOT, p.image.wall))];
    const newest = Math.max(...(await Promise.all(deps.map(mtime))));
    if (FORCE || (await mtime(dest)) < newest) { await writeFile(dest, await buildGlb(w)); modelsBuilt++; }
    w.framedCm = framedCm(w);
    w.model = rel(dest);
  }

  // Remove derivative folders of works that no longer exist
  const ids = new Set(works.map((w) => w.id));
  for (const e of await readdir(OUT, { withFileTypes: true }).catch(() => [])) {
    if (e.isDirectory() && !ids.has(e.name)) { await rm(path.join(OUT, e.name), { recursive: true }); console.log(`- removed assets/works/${e.name}`); }
  }

  await mkdir(DATA, { recursive: true });
  const out = { generated: new Date().toISOString(), works };
  await writeFile(path.join(DATA, 'works.json'), JSON.stringify(out, null, 2) + '\n');
  console.log(`✓ ${works.length} works (${works.reduce((s, w) => s + w.panels.length, 0)} panels), ${encoded} images encoded, ${modelsBuilt} models built, ${Date.now() - t0} ms → data/works.json`);
}

main().catch((err) => { console.error(err); process.exit(1); });
