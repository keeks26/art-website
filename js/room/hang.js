// Which work hangs on which wall (rooms.json v2 `walls[]` + `defaultHang`). Pure logic, no three.js.
// A hang is a Map(wallId → work); a work hangs at most once per room.

/** Floater frame adds 0.6 cm gap + 1.8 cm face per side (painting.js FRAME, local frame spec). */
export const FRAME_ADD_CM = 2 * (0.6 + 1.8);

/**
 * Overall framed size in cm: `framedCm` from data/works.json (written by tools/build-works.mjs);
 * computed the same way if absent: each panel's photo (`imageCm`) + 4.8 cm per axis, diptych
 * frames `gapCm` apart.
 */
export function framedSizeCm(work) {
  if (work.framedCm) return { w: work.framedCm[0], h: work.framedCm[1] };
  const sizes = work.panels.map((p) => p.imageCm ?? [p.widthCm, p.heightCm]);
  const w = sizes.reduce((s, [pw]) => s + pw + FRAME_ADD_CM, 0) + (work.gapCm || 0) * (sizes.length - 1);
  return { w, h: Math.max(...sizes.map(([, ph]) => ph)) + FRAME_ADD_CM };
}

/**
 * Does `work`, framed, fit the free area of `wall`? A wall with `minFramedM` [w, h] (a captured
 * picture to cover) only takes works at least that large.
 */
export function fits(work, wall) {
  const { w, h } = framedSizeCm(work);
  const [minW, minH] = wall.minFramedM ?? [0, 0];
  return w / 100 <= wall.maxWidthM + 1e-3 && h / 100 <= wall.maxHeightM + 1e-3 && w / 100 >= minW - 1e-3 && h / 100 >= minH - 1e-3;
}

const area = (wall) => wall.maxWidthM * wall.maxHeightM;

/**
 * Height (m) of a framed work's centre on `wall`: the wall's stated centre, moved up or down
 * just enough to keep the frame inside the wall's optional band (`minBottomM` = lowest bottom
 * edge, `maxTopM` = highest top edge, both world heights), so big works may hang low and small
 * ones stay at eye level. A work taller than the band is centred in it.
 */
export function hangCentreY(wall, heightM) {
  const lo = wall.minBottomM;
  const hi = wall.maxTopM;
  if (lo != null && hi != null && heightM > hi - lo) return (lo + hi) / 2;
  let y = wall.center[1];
  if (lo != null) y = Math.max(y, lo + heightM / 2);
  if (hi != null) y = Math.min(y, hi - heightM / 2);
  return y;
}

/** The fitting wall with the least spare room (callers make sure one fits). */
function bestWall(walls, work) {
  return walls.filter((w) => fits(work, w)).sort((a, b) => area(a) - area(b))[0];
}

/** Does `work`, framed, fit any wall of the room? A work that doesn't is never hung there. */
export function fitsRoom(cfg, work) {
  return cfg.walls.some((w) => fits(work, w));
}

/** "Above the bed" → "above the bed" for use mid-sentence. */
function inSentence(label) {
  return label ? label.charAt(0).toLowerCase() + label.slice(1) : "on another wall";
}

/**
 * Fill every empty wall: first the room's curated default (if unused and it fits), then the
 * next unused work by `order` that sits comfortably (framed height ≤ 80% of the wall's free
 * height), and only then the next one that merely fits.
 */
export function fillRoom(cfg, works, hang) {
  const out = new Map(hang);
  const used = new Set([...out.values()].map((w) => w.id));
  const empty = () => cfg.walls.filter((w) => !out.has(w.id));
  for (const wall of empty()) {
    const id = cfg.defaultHang?.find((d) => d.wall === wall.id)?.work;
    const work = works.find((w) => w.id === id);
    if (work && !used.has(work.id) && fits(work, wall)) {
      out.set(wall.id, work);
      used.add(work.id);
    }
  }
  const byOrder = [...works].sort((a, b) => a.order - b.order);
  const comfortable = (w, wall) => fits(w, wall) && framedSizeCm(w).h / 100 <= 0.8 * wall.maxHeightM;
  for (const wall of empty()) {
    const work = byOrder.find((w) => !used.has(w.id) && comfortable(w, wall)) ?? byOrder.find((w) => !used.has(w.id) && fits(w, wall));
    if (work) {
      out.set(wall.id, work);
      used.add(work.id);
    }
  }
  return out;
}

/** Is a wall's hanging point in a normal (≈74° wide, 58° tall) view from the room's spawn pose, facing it? */
export function visibleFromSpawn(cfg, wall, hfovDeg = 74, vfovDeg = 58) {
  const [px, py, pz] = cfg.spawn.position;
  const [tx, , tz] = cfg.spawn.target;
  const [cx, cy, cz] = wall.center;
  const vx = cx - px, vy = cy - py, vz = cz - pz;
  const [nx, , nz] = wall.normal;
  if (nx * vx + nz * vz >= 0) return false; // we'd be looking at its back
  const yaw = (x, z) => Math.atan2(x, z);
  let d = yaw(vx, vz) - yaw(tx - px, tz - pz);
  d = Math.atan2(Math.sin(d), Math.cos(d));
  const pitch = Math.atan2(vy, Math.hypot(vx, vz));
  const deg = 180 / Math.PI;
  return Math.abs(d * deg) < hfovDeg / 2 - 6 && Math.abs(pitch * deg) < vfovDeg / 2 - 4;
}

/**
 * Hang for entering a room with `work` in focus: it goes on walls[0] if it fits, else on the
 * first wall it fits. A small work that would cover < 15% of the hero wall goes instead on the
 * smallest fitting wall visible from the spawn pose, so the hero wall keeps its curated work.
 * With `salon`, the other walls are filled (see fillRoom). A work that fits no wall here isn't
 * hung (`misfit`): the room keeps its own arrangement (alone: just its hero wall's).
 * @returns {{ hang: Map<string, object>, wallId: string, misfit: boolean }}
 */
export function openingHang(cfg, works, work, salon) {
  const hero = cfg.walls[0];
  if (!fitsRoom(cfg, work)) {
    const room = fillRoom(cfg, works, new Map());
    const hang = salon ? room : new Map(room.has(hero.id) ? [[hero.id, room.get(hero.id)]] : []);
    return { hang, wallId: hero.id, misfit: true };
  }
  let first;
  if (fits(work, hero)) {
    const { w, h } = framedSizeCm(work);
    const cover = (w / 100) * (h / 100) / area(hero);
    first = hero;
    if (cover < 0.15) {
      const smaller = cfg.walls
        .filter((wl) => wl !== hero && fits(work, wl) && visibleFromSpawn(cfg, wl))
        .sort((a, b) => area(a) - area(b));
      if (smaller[0]) first = smaller[0];
    }
  } else {
    first = cfg.walls.find((wl) => fits(work, wl));
  }
  const hang = new Map([[first.id, work]]);
  return { hang: salon ? fillRoom(cfg, works, hang) : hang, wallId: first.id, misfit: false };
}

/**
 * Hang `work` on the selected wall, or — if it doesn't fit there — on the best-fitting wall,
 * with a quiet note. Moving a hung work vacates its old spot; in a salon, the painting it
 * displaces moves into that spot when it fits there. A work that fits no wall in the room
 * leaves the hang unchanged (`misfit`).
 * @returns {{ hang: Map<string, object>, wallId: string, note: string, misfit: boolean }}
 */
export function hangWork(cfg, hang, wallId, work, salon) {
  if (!fitsRoom(cfg, work)) return { hang, wallId, note: "", misfit: true };
  const selected = cfg.walls.find((w) => w.id === wallId) ?? cfg.walls[0];
  const target = fits(work, selected) ? selected : bestWall(cfg.walls, work);
  const { w, h } = framedSizeCm(work);
  const [minW, minH] = selected.minFramedM ?? [0, 0];
  const why = w / 100 < minW - 1e-3 || h / 100 < minH - 1e-3 ? "That wall is kept for larger works" : "Too large for that wall";
  const note = target === selected ? "" : `${why} — hung ${inSentence(target.label)}.`;
  if (!salon) return { hang: new Map([[target.id, work]]), wallId: target.id, note, misfit: false };

  const out = new Map(hang);
  const from = [...out].find(([, w]) => w.id === work.id)?.[0];
  const displaced = out.get(target.id);
  if (from) out.delete(from);
  out.set(target.id, work);
  const fromWall = cfg.walls.find((w) => w.id === from);
  if (fromWall && displaced && displaced.id !== work.id && fits(displaced, fromWall)) out.set(from, displaced);
  return { hang: out, wallId: target.id, note, misfit: false };
}
