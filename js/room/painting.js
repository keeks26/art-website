// A hung painting: true-size canvases in black floater frames (the whole photo shows, never
// cropped), a soft contact shadow on the wall and lighting that follows the light switch.
// Several can hang in one room, so the "room light" on each canvas is carried by its own
// materials (emissive = texture × measured wall light) rather than a scene-wide ambient light.
import * as THREE from "three";

/** Floater frame (local://frame-spec): metres. */
export const FRAME = {
  gap: 0.006, // dark shadow gap between canvas edge and frame
  face: 0.018, // frame face width per side
  depth: 0.04, // projection from the wall
  inset: 0.008, // canvas surface behind the frame face
};
const BORDER = FRAME.gap + FRAME.face;
const CANVAS_DEPTH = 0.022;
const SPOT_COLOR = new THREE.Color(0xffd9a8);

/**
 * Lay a work out as framed panels. Each frame hugs its photo (panel `imageCm`: the photo's own
 * aspect fitted inside the canvas — never cropped or stretched) with an even 0.6 cm shadow gap
 * and an even 1.8 cm face on all four sides, so framed = photo + 4.8 cm per axis (works.json
 * framedCm). `gapCm` separates the frames' outer edges.
 * @returns {{ width: number, height: number, panels: { cx: number, w: number, h: number, fw: number, fh: number }[] }}
 *   width/height = overall framed extent (m); per panel: photo centre x and size, and its frame's outer size (m).
 */
export function frameLayout(work, images) {
  const gap = (work.gapCm || 0) / 100;
  const panels = work.panels.map((p, i) => {
    let w, h;
    if (p.imageCm) {
      [w, h] = p.imageCm.map((v) => v / 100);
    } else {
      const cw = p.widthCm / 100;
      const ch = p.heightCm / 100;
      const a = images[i].naturalWidth / images[i].naturalHeight;
      [w, h] = cw / ch > a ? [ch * a, ch] : [cw, cw / a];
    }
    return { w, h, fw: w + 2 * BORDER, fh: h + 2 * BORDER };
  });
  const width = panels.reduce((s, p) => s + p.fw, 0) + gap * (panels.length - 1);
  const height = Math.max(...panels.map((p) => p.fh));
  let x = -width / 2;
  for (const p of panels) {
    p.cx = x + p.fw / 2;
    x += p.fw + gap;
  }
  return { width, height, panels };
}

/** Average colour of the outer ring of an image: used for the painted canvas edges. */
function edgeColor(img) {
  const c = document.createElement("canvas");
  c.width = 32;
  c.height = 32;
  const ctx = c.getContext("2d", { willReadFrequently: true });
  ctx.drawImage(img, 0, 0, 32, 32);
  const d = ctx.getImageData(0, 0, 32, 32).data;
  let r = 0, g = 0, b = 0, n = 0;
  for (let y = 0; y < 32; y++) {
    for (let x = 0; x < 32; x++) {
      if (x > 0 && x < 31 && y > 0 && y < 31) continue;
      const o = (y * 32 + x) * 4;
      r += d[o]; g += d[o + 1]; b += d[o + 2]; n++;
    }
  }
  return new THREE.Color().setRGB(r / n / 255, g / n / 255, b / n / 255, THREE.SRGBColorSpace).multiplyScalar(0.85);
}

let shadowTex = null;
function shadowTexture() {
  if (shadowTex) return shadowTex;
  const s = 128;
  const c = document.createElement("canvas");
  c.width = s;
  c.height = s;
  const ctx = c.getContext("2d");
  // Blur via shadowBlur (ctx.filter is not supported in Safari): draw the rect
  // off-canvas and let only its shadow land in view.
  ctx.shadowColor = "rgba(0,0,0,1)";
  ctx.shadowBlur = 16;
  ctx.shadowOffsetX = s * 2;
  ctx.fillStyle = "#000";
  ctx.fillRect(22 - s * 2, 22, s - 44, s - 44);
  shadowTex = new THREE.CanvasTexture(c);
  shadowTex.colorSpace = THREE.SRGBColorSpace;
  return shadowTex;
}

function photoTexture(img, renderer) {
  const tex = new THREE.Texture(img);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = renderer.capabilities.getMaxAnisotropy();
  tex.generateMipmaps = true;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.needsUpdate = true; // whole image, never cropped: the canvas has the photo's aspect
  return tex;
}

const frameColors = {
  face: new THREE.Color(0x151516),
  side: new THREE.Color(0x222224),
  highlight: new THREE.Color(0x3a3a3d), // outer top edge, catching light from above-left
  recess: new THREE.Color(0x0b0b0c),
};

/**
 * Build a framed painting in "wall space": +Z = out of the wall, +Y = up, origin = centre of
 * the whole work on the wall surface. `images` = one loaded <img> per panel.
 */
export function buildPainting(work, images, renderer) {
  const group = new THREE.Group();
  group.name = `painting ${work.id}`;
  const layout = frameLayout(work, images);
  const W = layout.width;
  const H = layout.height;
  const geometries = [];
  const fronts = []; // { material }
  const others = []; // { material, base: Color } — lit like the canvas
  const meshes = [];
  const std = (color, roughness) => {
    const material = new THREE.MeshStandardMaterial({ color, emissive: 0xffffff, roughness, metalness: 0, transparent: true });
    others.push({ material, base: color });
    return material;
  };
  const faceMat = std(frameColors.face, 0.55);
  const sideMat = std(frameColors.side, 0.6);
  const highlightMat = std(frameColors.highlight, 0.5);
  const recessMat = std(frameColors.recess, 0.9);
  const add = (geo, material, x, y, z) => {
    const mesh = new THREE.Mesh(geo, material);
    mesh.position.set(x, y, z);
    mesh.userData.isPainting = true;
    group.add(mesh);
    meshes.push(mesh);
    geometries.push(geo);
    return mesh;
  };
  const { face, depth, gap, inset } = FRAME;

  layout.panels.forEach((panel, i) => {
    const { cx, w, h, fw, fh } = panel;
    // Frame ring: inner edge = photo + 0.6 cm shadow gap, outer edge 1.8 cm further out, the
    // same on all four sides.
    const sideW = face;
    const topH = face;
    // BoxGeometry groups: +x, -x, +y, -y, +z (face), -z. The inward face of each bar borders the
    // shadow gap, so it is as dark as the recess.
    add(new THREE.BoxGeometry(fw, topH, depth), [sideMat, sideMat, highlightMat, recessMat, faceMat, sideMat], cx, fh / 2 - topH / 2, depth / 2);
    add(new THREE.BoxGeometry(fw, topH, depth), [sideMat, sideMat, recessMat, sideMat, faceMat, sideMat], cx, -fh / 2 + topH / 2, depth / 2);
    add(new THREE.BoxGeometry(sideW, fh - 2 * topH, depth), [recessMat, sideMat, sideMat, sideMat, faceMat, sideMat], cx - fw / 2 + sideW / 2, 0, depth / 2);
    add(new THREE.BoxGeometry(sideW, fh - 2 * topH, depth), [sideMat, recessMat, sideMat, sideMat, faceMat, sideMat], cx + fw / 2 - sideW / 2, 0, depth / 2);
    // The dark shadow gap behind the floating canvas.
    add(new THREE.PlaneGeometry(w + 2 * gap, h + 2 * gap), recessMat, cx, 0, 0.003);
    // The canvas: whole photo on the front, painted edges, surface 0.8 cm behind the frame face.
    const tex = photoTexture(images[i], renderer);
    const front = new THREE.MeshStandardMaterial({
      map: tex, emissiveMap: tex, emissive: 0xffffff, roughness: 0.92, metalness: 0, transparent: true,
    });
    fronts.push({ material: front });
    const edge = std(edgeColor(images[i]), 0.95);
    add(new THREE.BoxGeometry(w, h, CANVAS_DEPTH), [edge, edge, edge, edge, front, edge], cx, 0, depth - inset - CANVAS_DEPTH / 2);
  });

  // Contact shadow from the framed outline, slightly below (light comes from above).
  const shMat = new THREE.MeshBasicMaterial({ transparent: true, opacity: 0.48, depthWrite: false, color: 0x000000 });
  shMat.alphaMap = shadowTexture();
  const shGeo = new THREE.PlaneGeometry(W * 1.12 + 0.05, H * 1.1 + 0.05);
  const shadow = new THREE.Mesh(shGeo, shMat);
  shadow.position.set(0, -0.024, 0.001);
  shadow.renderOrder = -1;
  group.add(shadow);
  geometries.push(shGeo);

  // Picture light from above; a narrower warm spot only with the lights off.
  const spot = new THREE.SpotLight(SPOT_COLOR.clone(), 0, 3.2 + H, 0.55, 0.85, 1.6);
  spot.position.set(0, H / 2 + 0.55, 0.9 + 0.2 * H);
  spot.target.position.set(0, -H * 0.05, 0);
  const warm = new THREE.SpotLight(0xffc98a, 0, 3.2 + H, 0.42, 0.9, 1.6);
  warm.position.copy(spot.position);
  warm.target = spot.target;
  group.add(spot, warm, spot.target);

  let tint = new THREE.Color(0.95, 0.93, 0.9);
  let opacity = 1;
  const roomLight = new THREE.Color();

  const api = {
    work,
    group,
    /** Overall framed size (m). */
    width: W,
    height: H,
    layout,
    meshes,
    quality: null,
    /**
     * Place on a wall: frame back 3 mm in front of the captured surface and parallel to it.
     * `fit` = the wall plane measured behind the footprint (effects.surfaceFit: `d` along the
     * normal from the wall's stated centre, slopes `su`/`sv`); `dy` = how far the frame's centre
     * sits above that centre (see hang.js hangCentreY).
     */
    place(wall, fit = { d: 0, su: 0, sv: 0 }, dy = 0) {
      const n = new THREE.Vector3().fromArray(wall.normal).normalize();
      const up = new THREE.Vector3(0, 1, 0);
      if (Math.abs(n.dot(up)) > 0.95) up.set(0, 0, 1);
      const x0 = new THREE.Vector3().crossVectors(up, n).normalize();
      const y0 = new THREE.Vector3().crossVectors(n, x0).normalize();
      // The fitted plane's normal: d = a + su·u + sv·v leans the wall by (su, sv).
      const nf = n.clone().addScaledVector(x0, -fit.su).addScaledVector(y0, -fit.sv).normalize();
      const xAxis = new THREE.Vector3().crossVectors(up, nf).normalize();
      const yAxis = new THREE.Vector3().crossVectors(nf, xAxis).normalize();
      group.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(xAxis, yAxis, nf));
      group.position.fromArray(wall.center).addScaledVector(y0, dy).addScaledVector(n, fit.d).addScaledVector(nf, 0.003);
      group.updateMatrixWorld(true);
    },
    /** Pose of the front surface (for the pigment cloud). */
    pose() {
      group.updateMatrixWorld(true);
      const q = group.quaternion;
      return {
        origin: new THREE.Vector3(0, 0, FRAME.depth - FRAME.inset + 0.001).applyMatrix4(group.matrixWorld),
        right: new THREE.Vector3(W, 0, 0).applyQuaternion(q),
        up: new THREE.Vector3(0, H, 0).applyQuaternion(q),
      };
    },
    /** Swap in other photos (e.g. the full-resolution ones once this painting is selected). */
    setImages(next, quality) {
      fronts.forEach((f, i) => {
        const old = f.material.map;
        const tex = photoTexture(next[i], renderer);
        f.material.map = tex;
        f.material.emissiveMap = tex;
        f.material.needsUpdate = true;
        old?.dispose();
      });
      api.quality = quality;
    },
    /** `t` = light measured on the wall where it hangs (sRGB multiplier). */
    setTint(t) {
      tint = t.clone();
    },
    /**
     * `wallMult` = what the splat light-switch edits currently multiply the wall by around the
     * painting (sRGB). The whole painting light (room light + picture light) is scaled by that
     * same factor, so the canvas dims exactly like the wall around it; at night a small warm spot is added.
     */
    setLight(wallMult, night) {
      // Emissive = colour × emissiveMap in linear space, so an sRGB-specified colour reproduces
      // "texture × multiplier" as displayed, like the splats.
      roomLight.setRGB(tint.r * wallMult.r * 0.94, tint.g * wallMult.g * 0.94, tint.b * wallMult.b * 0.94, THREE.SRGBColorSpace);
      for (const f of fronts) f.material.emissive.copy(roomLight);
      for (const o of others) o.material.emissive.copy(roomLight).multiply(o.base);
      // Same factor for the picture light, in linear terms (lights add in linear space).
      const lin = new THREE.Color().setRGB(wallMult.r, wallMult.g, wallMult.b, THREE.SRGBColorSpace);
      spot.color.copy(SPOT_COLOR).multiply(lin);
      spot.intensity = 1.6 * opacity;
      warm.intensity = 0.12 * night * opacity;
    },
    setOpacity(o) {
      opacity = o;
      for (const m of [...fronts, ...others]) {
        m.material.opacity = o;
        m.material.transparent = o < 1;
        m.material.depthWrite = o > 0.5;
      }
      shMat.opacity = 0.48 * o;
      group.visible = o > 0.001;
      if (o <= 0.001) spot.intensity = warm.intensity = 0;
    },
    get opacity() {
      return opacity;
    },
    dispose() {
      group.removeFromParent();
      for (const g of geometries) g.dispose();
      for (const f of fronts) {
        f.material.map?.dispose();
        f.material.dispose();
      }
      for (const o of others) o.material.dispose();
      shMat.dispose();
      spot.dispose();
      warm.dispose();
    },
  };
  return api;
}

/** Release the shared shadow texture (when the room closes). */
export function disposeShared() {
  shadowTex?.dispose();
  shadowTex = null;
}
