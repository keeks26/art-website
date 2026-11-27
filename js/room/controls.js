// First-person look/walk for a captured room. Calm, damped motion; the camera
// stays inside the room's walkable box at standing eye height.
import * as THREE from "three";

const EASE = (t) => 1 - Math.pow(1 - t, 3);

export class RoomControls {
  constructor(camera, element, { onTap } = {}) {
    this.camera = camera;
    this.el = element;
    this.onTap = onTap;
    this.yaw = 0;
    this.pitch = 0;
    this.yawTarget = 0;
    this.pitchTarget = 0;
    this.position = new THREE.Vector3();
    this.target = new THREE.Vector3();
    this.bounds = new THREE.Box3(new THREE.Vector3(-1e3, -1e3, -1e3), new THREE.Vector3(1e3, 1e3, 1e3));
    this.keys = new Set();
    this.enabled = true;
    this.tween = null;
    this.pointers = new Map();
    this.pinchDist = 0;
    this.moved = 0;
    this.downAt = 0;

    this._onDown = this.onDown.bind(this);
    this._onMove = this.onMove.bind(this);
    this._onUp = this.onUp.bind(this);
    this._onWheel = this.onWheel.bind(this);
    this._onKey = this.onKey.bind(this);
    this._onKeyUp = this.onKeyUp.bind(this);
    this._onBlur = () => this.keys.clear();
    element.addEventListener("pointerdown", this._onDown);
    element.addEventListener("pointermove", this._onMove);
    element.addEventListener("pointerup", this._onUp);
    element.addEventListener("pointercancel", this._onUp);
    element.addEventListener("wheel", this._onWheel, { passive: false });
    window.addEventListener("keydown", this._onKey);
    window.addEventListener("keyup", this._onKeyUp);
    window.addEventListener("blur", this._onBlur);
  }

  setBounds(min, max) {
    this.bounds.min.fromArray(min);
    this.bounds.max.fromArray(max);
  }

  /** Jump (no animation) to a pose looking at `lookAt`. */
  setPose(position, lookAt) {
    this.tween = null;
    this.position.copy(position);
    this.target.copy(position);
    const { yaw, pitch } = anglesTo(position, lookAt);
    this.yaw = this.yawTarget = yaw;
    this.pitch = this.pitchTarget = pitch;
    this.apply();
  }

  /** Glide to a pose. Returns a promise resolved at the end. */
  glideTo(position, lookAt, duration = 0.9) {
    const to = anglesTo(position, lookAt);
    // Shortest way round.
    let dy = to.yaw - this.yaw;
    dy = Math.atan2(Math.sin(dy), Math.cos(dy));
    return new Promise((resolve) => {
      this.tween = {
        t: 0,
        duration,
        fromPos: this.position.clone(),
        toPos: position.clone(),
        fromYaw: this.yaw,
        toYaw: this.yaw + dy,
        fromPitch: this.pitch,
        toPitch: to.pitch,
        resolve,
      };
    });
  }

  clampToBounds(v) {
    return v.clamp(this.bounds.min, this.bounds.max);
  }

  /** Step along the view direction (horizontal), metres. */
  step(metres) {
    const dir = new THREE.Vector3(-Math.sin(this.yaw), 0, -Math.cos(this.yaw));
    this.target.addScaledVector(dir, metres);
    this.clampToBounds(this.target);
  }

  /** Walk toward a world point, stopping short of it. */
  walkToward(point, keep = 0.9) {
    const flat = new THREE.Vector3(point.x - this.position.x, 0, point.z - this.position.z);
    const len = flat.length();
    if (len < 0.05) return;
    const go = Math.max(0, Math.min(len - keep, 2.2));
    this.target.addScaledVector(flat.normalize(), go);
    this.clampToBounds(this.target);
  }

  onDown(e) {
    if (!this.enabled) return;
    this.el.setPointerCapture?.(e.pointerId);
    this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (this.pointers.size === 1) {
      this.moved = 0;
      this.downAt = performance.now();
    } else if (this.pointers.size === 2) {
      const [a, b] = [...this.pointers.values()];
      this.pinchDist = Math.hypot(a.x - b.x, a.y - b.y);
      this.moved = 999;
    }
    this.tween = null;
  }

  onMove(e) {
    const p = this.pointers.get(e.pointerId);
    if (!p || !this.enabled) return;
    const dx = e.clientX - p.x;
    const dy = e.clientY - p.y;
    p.x = e.clientX;
    p.y = e.clientY;
    if (this.pointers.size === 1) {
      this.moved += Math.abs(dx) + Math.abs(dy);
      // Grab-the-room: drag right turns the view left, like a photo sphere.
      const k = (this.camera.fov * Math.PI) / 180 / this.el.clientHeight;
      this.yawTarget += dx * k;
      this.pitchTarget = THREE.MathUtils.clamp(this.pitchTarget + dy * k, -1.2, 1.2);
    } else if (this.pointers.size === 2) {
      const [a, b] = [...this.pointers.values()];
      const d = Math.hypot(a.x - b.x, a.y - b.y);
      this.step((d - this.pinchDist) * 0.006);
      this.pinchDist = d;
    }
  }

  onUp(e) {
    if (!this.pointers.has(e.pointerId)) return;
    this.pointers.delete(e.pointerId);
    if (this.pointers.size === 0 && this.moved < 6 && performance.now() - this.downAt < 400) {
      this.onTap?.(e);
    }
  }

  onWheel(e) {
    if (!this.enabled) return;
    e.preventDefault();
    this.tween = null;
    const d = THREE.MathUtils.clamp(-e.deltaY * (e.deltaMode === 1 ? 0.05 : 0.0025), -0.6, 0.6);
    this.step(d);
  }

  onKey(e) {
    if (!this.enabled || e.metaKey || e.ctrlKey || e.altKey) return;
    if (e.target instanceof HTMLElement && e.target.closest("input, textarea, select")) return;
    const k = e.key.toLowerCase();
    if (["w", "a", "s", "d", "arrowup", "arrowdown", "arrowleft", "arrowright"].includes(k)) {
      // Arrow keys on a focused button (room switcher) keep their own meaning.
      if (k.startsWith("arrow") && e.target instanceof HTMLElement && e.target.closest("[data-keys-own]")) return;
      e.preventDefault();
      this.keys.add(k);
      this.tween = null;
    }
  }

  onKeyUp(e) {
    this.keys.delete(e.key.toLowerCase());
  }

  update(dt) {
    dt = Math.min(dt, 0.05);
    if (this.tween) {
      const tw = this.tween;
      tw.t = Math.min(1, tw.t + dt / tw.duration);
      const e = EASE(tw.t);
      this.position.lerpVectors(tw.fromPos, tw.toPos, e);
      this.target.copy(this.position);
      this.yaw = this.yawTarget = THREE.MathUtils.lerp(tw.fromYaw, tw.toYaw, e);
      this.pitch = this.pitchTarget = THREE.MathUtils.lerp(tw.fromPitch, tw.toPitch, e);
      if (tw.t >= 1) {
        this.tween = null;
        tw.resolve();
      }
      this.apply();
      return;
    }
    const k = this.keys;
    if (k.size) {
      const speed = 1.3 * dt;
      const fwd = (k.has("w") || k.has("arrowup") ? 1 : 0) - (k.has("s") || k.has("arrowdown") ? 1 : 0);
      const side = (k.has("d") || k.has("arrowright") ? 1 : 0) - (k.has("a") || k.has("arrowleft") ? 1 : 0);
      const f = new THREE.Vector3(-Math.sin(this.yaw), 0, -Math.cos(this.yaw));
      const r = new THREE.Vector3(Math.cos(this.yaw), 0, -Math.sin(this.yaw));
      this.target.addScaledVector(f, fwd * speed).addScaledVector(r, side * speed);
      this.clampToBounds(this.target);
    }
    const a = 1 - Math.exp(-dt * 9);
    this.position.lerp(this.target, a);
    this.yaw += (this.yawTarget - this.yaw) * (1 - Math.exp(-dt * 14));
    this.pitch += (this.pitchTarget - this.pitch) * (1 - Math.exp(-dt * 14));
    this.apply();
  }

  apply() {
    this.camera.position.copy(this.position);
    this.camera.rotation.set(this.pitch, this.yaw, 0, "YXZ");
    this.camera.updateMatrixWorld();
  }

  dispose() {
    const el = this.el;
    el.removeEventListener("pointerdown", this._onDown);
    el.removeEventListener("pointermove", this._onMove);
    el.removeEventListener("pointerup", this._onUp);
    el.removeEventListener("pointercancel", this._onUp);
    el.removeEventListener("wheel", this._onWheel);
    window.removeEventListener("keydown", this._onKey);
    window.removeEventListener("keyup", this._onKeyUp);
    window.removeEventListener("blur", this._onBlur);
  }
}

function anglesTo(from, to) {
  const d = new THREE.Vector3().subVectors(to, from);
  const yaw = Math.atan2(-d.x, -d.z);
  const pitch = Math.atan2(d.y, Math.hypot(d.x, d.z));
  return { yaw, pitch };
}
