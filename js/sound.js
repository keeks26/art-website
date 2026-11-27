/**
 * Tiny procedural sound manager (Web Audio, no audio files).
 *
 * Off by default; the on/off choice is persisted in localStorage under "kirtana-sound" ("on" | "off").
 * The AudioContext is created lazily and unlocked on the first user gesture.
 * Sound is never the only signal for anything.
 *
 * Usage:
 *   import { sound, mountSoundToggle } from './js/sound.js';
 *   mountSoundToggle();            // wires every [data-sound-toggle] button
 *   sound.play('tap');             // 'tap' | 'paper' | 'switch'
 *
 * Only short one-shot sounds; nothing plays continuously.
 *
 * @typedef {'tap'|'paper'|'switch'} SoundName
 */

const STORAGE_KEY = 'kirtana-sound';
const MASTER_GAIN = 0.45;

/** @type {AudioContext|null} */
let ctx = null;
/** @type {GainNode|null} */
let master = null;
let enabled = readStored();
/** @type {Set<(on: boolean) => void>} */
const listeners = new Set();
/** @type {Record<string, AudioBuffer>} */
const buffers = {};

function readStored() {
  try { return localStorage.getItem(STORAGE_KEY) === 'on'; } catch { return false; }
}
function store(on) {
  try { localStorage.setItem(STORAGE_KEY, on ? 'on' : 'off'); } catch { /* private mode */ }
}

function context() {
  if (!ctx) {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return null;
    ctx = new AC();
    master = ctx.createGain();
    master.gain.value = MASTER_GAIN;
    const limiter = ctx.createDynamicsCompressor();
    limiter.threshold.value = -12;
    limiter.ratio.value = 8;
    master.connect(limiter).connect(ctx.destination);
  }
  if (ctx.state === 'suspended' && !document.hidden) ctx.resume().catch(() => {});
  return ctx;
}

// Unlock on the first gesture (needed when "on" was restored from storage).
function unlockOnce() {
  if (enabled) context();
}
['pointerdown', 'keydown', 'touchend'].forEach((type) =>
  window.addEventListener(type, unlockOnce, { once: true, capture: true, passive: true })
);
document.addEventListener('visibilitychange', () => {
  if (!ctx) return;
  if (document.hidden) ctx.suspend().catch(() => {});
  else if (enabled) ctx.resume().catch(() => {});
});

/* ---------- noise sources ---------- */

function noiseBuffer(kind) {
  if (buffers[kind]) return buffers[kind];
  const seconds = 4;
  const length = ctx.sampleRate * seconds;
  const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
  const data = buffer.getChannelData(0);
  if (kind === 'white') {
    for (let i = 0; i < length; i++) data[i] = Math.random() * 2 - 1;
  } else { // pink (Paul Kellet, economy)
    let b0 = 0, b1 = 0, b2 = 0;
    for (let i = 0; i < length; i++) {
      const w = Math.random() * 2 - 1;
      b0 = 0.99765 * b0 + w * 0.0990460;
      b1 = 0.96300 * b1 + w * 0.2965164;
      b2 = 0.57000 * b2 + w * 1.0526913;
      data[i] = (b0 + b1 + b2 + w * 0.1848) * 0.2;
    }
  }
  buffers[kind] = buffer;
  return buffer;
}

function noise(kind) {
  const src = ctx.createBufferSource();
  src.buffer = noiseBuffer(kind);
  return src;
}

function filter(type, frequency, Q = 0.7) {
  const f = ctx.createBiquadFilter();
  f.type = type;
  f.frequency.value = frequency;
  f.Q.value = Q;
  return f;
}

/** Short decaying envelope on a fresh gain node. */
function envelope(t, peak, attack, decay) {
  const g = ctx.createGain();
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(peak, t + attack);
  g.gain.exponentialRampToValueAtTime(0.0001, t + attack + decay);
  return g;
}

/* ---------- one-shots ---------- */

/** Burst of filtered noise; used by taps and the light switch. */
function noiseBurst(dest, t, { type = 'bandpass', freq = 1000, Q = 1, peak = 0.2, attack = 0.002, decay = 0.05, offset = 0 }) {
  const src = noise('white');
  const f = filter(type, freq, Q);
  const env = envelope(t, peak, attack, decay);
  src.connect(f).connect(env).connect(dest);
  src.start(t, offset, attack + decay + 0.02);
}

const oneShots = {
  // A soft felt knock: low thump plus a muffled contact noise.
  tap(t) {
    const o = ctx.createOscillator();
    o.type = 'sine';
    o.frequency.setValueAtTime(165, t);
    o.frequency.exponentialRampToValueAtTime(82, t + 0.09);
    const env = envelope(t, 0.55, 0.004, 0.16);
    o.connect(env).connect(master);
    o.start(t);
    o.stop(t + 0.22);
    noiseBurst(master, t, { type: 'lowpass', freq: 700, Q: 0.5, peak: 0.22, decay: 0.045 });
  },
  // A very soft paper swish.
  paper(t) {
    const src = noise('pink');
    const bp = filter('bandpass', 700, 0.9);
    bp.frequency.setValueAtTime(700, t);
    bp.frequency.exponentialRampToValueAtTime(2600, t + 0.2);
    const hp = filter('highpass', 350);
    const env = ctx.createGain();
    env.gain.setValueAtTime(0.0001, t);
    env.gain.exponentialRampToValueAtTime(0.32, t + 0.07);
    env.gain.exponentialRampToValueAtTime(0.0001, t + 0.28);
    src.connect(hp).connect(bp).connect(env).connect(master);
    src.start(t, Math.random() * 3, 0.32);
  },
  // A small mechanical light-switch click.
  switch(t) {
    noiseBurst(master, t, { freq: 2400, Q: 3, peak: 0.35, decay: 0.018 });
    noiseBurst(master, t + 0.035, { freq: 1500, Q: 2, peak: 0.18, decay: 0.03 });
  },
};

/* ---------- public API ---------- */

export const sound = {
  /** @returns {boolean} whether sound is on */
  get enabled() { return enabled; },

  /**
   * Turn sound on or off (persisted). Must be called from a user gesture to unlock audio.
   * @param {boolean} on
   */
  setEnabled(on) {
    enabled = Boolean(on);
    store(enabled);
    if (enabled) context();
    listeners.forEach((fn) => fn(enabled));
  },

  /** Flip on/off. @returns {boolean} the new state */
  toggle() {
    sound.setEnabled(!enabled);
    return enabled;
  },

  /**
   * Play a short sound if sound is on. Names: 'tap' (felt knock), 'paper' (soft swish), 'switch' (light switch).
   * @param {SoundName} name
   */
  play(name) {
    if (!enabled || !oneShots[name] || !context()) return;
    oneShots[name](ctx.currentTime + 0.005);
  },

  /**
   * Subscribe to on/off changes.
   * @param {(on: boolean) => void} fn
   * @returns {() => void} unsubscribe
   */
  onChange(fn) {
    listeners.add(fn);
    return () => listeners.delete(fn);
  },
};

/**
 * Wire every `[data-sound-toggle]` button under `root`: keeps aria-pressed and the
 * `.sound-toggle__state` text ("on"/"off") in sync and toggles on click.
 * @param {ParentNode} [root=document]
 */
export function mountSoundToggle(root = document) {
  const buttons = [...root.querySelectorAll('[data-sound-toggle]')];
  const render = (on) => buttons.forEach((b) => {
    b.setAttribute('aria-pressed', String(on));
    const state = b.querySelector('.sound-toggle__state');
    if (state) state.textContent = on ? 'on' : 'off';
  });
  buttons.forEach((b) => b.addEventListener('click', () => {
    const on = sound.toggle();
    if (on) sound.play('paper');
  }));
  sound.onChange(render);
  render(enabled);
}

export default sound;
