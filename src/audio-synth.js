// Zero-file procedural Web Audio synthesizer, looping theme engine, WAV renderer & 16x8 Beat/Melody Studio.
// Chrome 61 / iOS WKWebView / RedNote MiniTool safe: zero network requests, zero audio files, zero URL literals.

import {
  SFX_IDS,
  MUSIC_THEMES,
  SONG_INSTRUMENTS,
  SONG_SCALES,
  VOICE_STYLES,
  getPlatform,
  registerSoundPlayerFactory,
} from './contracts.js';
import { icon, esc } from './art.js';

export { SFX_IDS, MUSIC_THEMES, SONG_INSTRUMENTS, SONG_SCALES, VOICE_STYLES };

const TAU = Math.PI * 2;
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const uid = () => Math.random().toString(36).slice(2, 10);

function getHost() {
  if (typeof window !== 'undefined') return window;
  if (typeof self !== 'undefined') return self;
  return {};
}

// 8-row scales (low -> high, row 0 = highest UI row or row 7 = highest; we store bit 0 = lowest note, bit 7 = highest note)
const SCALE_SEMITONES = {
  majorPent: [0, 2, 4, 7, 9, 12, 14, 16],     // C4 D4 E4 G4 A4 C5 D5 E5
  minorPent: [0, 3, 5, 7, 10, 12, 15, 17],    // C4 Eb4 F4 G4 Bb4 C5 Eb5 F5
  chiptune: [0, 4, 7, 11, 12, 16, 19, 24],    // Cmaj7 arp across 2 octaves
  dorian: [0, 2, 3, 5, 7, 9, 10, 12],         // Dorian mode (Dungeon / Lo-Fi)
};

function midiToHz(midi) {
  return 440 * Math.pow(2, (midi - 69) / 12);
}

function makeRng(seed) {
  let s = (seed | 0) || 2463534242;
  return function nextRand() {
    s ^= s << 13;
    s ^= s >>> 17;
    s ^= s << 5;
    return (s >>> 0) / 4294967296;
  };
}

// Built-in 6 theme patterns (16-step melody bitmasks + 16-step drum bitmasks: bit0=kick, bit1=snare, bit2=hat)
export const THEME_PRESETS = {
  meadow: {
    bpm: 108,
    inst: 'marimba',
    scale: 'majorPent',
    root: 60,
    notes: [17, 0, 4, 0, 34, 0, 8, 4, 17, 0, 64, 0, 32, 16, 8, 0],
    drums: [1, 0, 4, 0, 2, 0, 4, 0, 1, 0, 4, 1, 2, 0, 4, 0],
    bass: [0, -1, -1, -1, 4, -1, -1, -1, 5, -1, -1, -1, 3, -1, -1, -1],
  },
  sky: {
    bpm: 128,
    inst: 'chiptune',
    scale: 'chiptune',
    root: 62,
    notes: [1, 4, 16, 64, 2, 8, 32, 128, 1, 4, 32, 64, 16, 8, 4, 2],
    drums: [1, 4, 2, 4, 1, 4, 2, 4, 1, 4, 2, 5, 1, 4, 6, 4],
    bass: [0, -1, 0, -1, 3, -1, 3, -1, 4, -1, 4, -1, 2, -1, 4, -1],
  },
  starfield: {
    bpm: 122,
    inst: 'chiptune',
    scale: 'minorPent',
    root: 57,
    notes: [16, 0, 32, 64, 0, 32, 16, 8, 4, 0, 16, 32, 64, 0, 128, 64],
    drums: [1, 4, 4, 4, 3, 4, 1, 4, 1, 4, 4, 5, 3, 4, 4, 6],
    bass: [0, 0, 0, 0, 3, 3, 3, 3, 4, 4, 4, 4, 2, 2, 4, 4],
  },
  circuit: {
    bpm: 138,
    inst: 'chiptune',
    scale: 'minorPent',
    root: 55,
    notes: [33, 4, 16, 4, 66, 8, 32, 8, 129, 16, 64, 16, 66, 32, 16, 8],
    drums: [5, 4, 6, 4, 5, 4, 6, 4, 5, 4, 6, 5, 5, 6, 7, 4],
    bass: [0, 0, 7, 0, 3, 3, 5, 3, 4, 4, 7, 4, 5, 4, 3, 2],
  },
  dungeon: {
    bpm: 96,
    inst: 'kalimba',
    scale: 'dorian',
    root: 53,
    notes: [1, 0, 4, 8, 0, 4, 2, 0, 1, 0, 16, 8, 4, 0, 2, 0],
    drums: [1, 0, 4, 0, 1, 0, 2, 0, 1, 0, 4, 1, 0, 0, 2, 4],
    bass: [0, -1, -1, -1, 0, -1, 3, -1, 2, -1, -1, -1, 1, -1, -1, -1],
  },
  moonlight: {
    bpm: 78,
    inst: 'warmPad',
    scale: 'majorPent',
    root: 58,
    notes: [21, 0, 4, 8, 0, 16, 42, 0, 17, 0, 8, 32, 0, 16, 8, 4],
    drums: [1, 0, 4, 0, 2, 0, 4, 0, 1, 0, 0, 4, 2, 0, 4, 0],
    bass: [0, -1, -1, -1, 3, -1, -1, -1, 4, -1, -1, -1, 2, -1, -1, -1],
  },
};

export function makeDefaultSong(themeId = 'meadow') {
  const base = THEME_PRESETS[themeId] || THEME_PRESETS.meadow;
  return {
    v: 1,
    bpm: base.bpm,
    inst: base.inst,
    scale: base.scale,
    notes: base.notes.slice(0, 16),
    drums: base.drums.slice(0, 16),
  };
}

export function normalizeSong(raw) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const bpm = Math.round(clamp(Number(src.bpm) || 112, 72, 160));
  const inst = SONG_INSTRUMENTS.indexOf(src.inst) >= 0 ? src.inst : 'marimba';
  const scale = SONG_SCALES.indexOf(src.scale) >= 0 ? src.scale : 'majorPent';
  const notes = [];
  const drums = [];
  for (let i = 0; i < 16; i++) {
    const n = Array.isArray(src.notes) ? (Number(src.notes[i]) | 0) & 0xff : 0;
    const d = Array.isArray(src.drums) ? (Number(src.drums[i]) | 0) & 0x07 : 0;
    notes.push(n);
    drums.push(d);
  }
  return { v: 1, bpm, inst, scale, notes, drums };
}

// ---------------------------------------------------------------------------
// Shared Web Audio Context + iOS WKWebView Passive Gesture Unlocker
// ---------------------------------------------------------------------------

let _sharedCtx = null;
let _unlockInstalled = false;
let _noiseBufCache = new WeakMap();
let _splashBufCache = new WeakMap();

function getAudioContext() {
  if (_sharedCtx && _sharedCtx.state !== 'closed') return _sharedCtx;
  const host = getHost();
  const AC = host.AudioContext || host.webkitAudioContext;
  if (!AC) return null;
  try {
    _sharedCtx = new AC({ latencyHint: 'interactive' });
  } catch (e) {
    try {
      _sharedCtx = new AC();
    } catch (e2) {
      _sharedCtx = null;
    }
  }
  return _sharedCtx;
}

export function unlockWebAudio() {
  const ctx = getAudioContext();
  if (!ctx) return null;
  if (ctx.state === 'running') return ctx;
  try {
    if (ctx.state === 'suspended') {
      const p = ctx.resume();
      if (p && typeof p.catch === 'function') p.catch(function () {});
    }
    const silent = ctx.createBuffer(1, 1, 22050);
    const src = ctx.createBufferSource();
    src.buffer = silent;
    src.connect(ctx.destination);
    src.start(0);
  } catch (e) {}
  return ctx;
}

const _decodedAudioCache = new Map();

function base64DataUrlToArrayBuffer(src) {
  if (typeof src !== 'string') return null;
  const comma = src.indexOf(',');
  if (comma < 0) return null;
  const head = src.slice(0, comma).toLowerCase();
  if (head.indexOf('base64') < 0) return null;
  const clean = src.slice(comma + 1).replace(/\s+/g, '');
  let bin = '';
  try {
    if (typeof atob === 'function') bin = atob(clean);
    else if (typeof Buffer !== 'undefined') bin = Buffer.from(clean, 'base64').toString('binary');
    else return null;
  } catch (e) {
    return null;
  }
  const len = bin.length;
  const u8 = new Uint8Array(len);
  for (let i = 0; i < len; i++) u8[i] = bin.charCodeAt(i);
  return u8.buffer;
}

function decodeAudioDataUrl(ctx, src) {
  if (!ctx || typeof ctx.decodeAudioData !== 'function') return Promise.resolve(null);
  if (_decodedAudioCache.has(src)) return Promise.resolve(_decodedAudioCache.get(src));
  const buf = base64DataUrlToArrayBuffer(src);
  if (!buf) return Promise.resolve(null);
  return new Promise(function (resolve) {
    let settled = false;
    const done = function (decoded) {
      if (settled) return;
      settled = true;
      if (decoded) {
        if (_decodedAudioCache.size >= 24) {
          const oldest = _decodedAudioCache.keys().next().value;
          _decodedAudioCache.delete(oldest);
        }
        _decodedAudioCache.set(src, decoded);
      }
      resolve(decoded || null);
    };
    try {
      const ret = ctx.decodeAudioData(buf, done, function () { done(null); });
      if (ret && typeof ret.then === 'function') ret.then(done, function () { done(null); });
    } catch (e) {
      done(null);
    }
  });
}

function installGestureUnlocker() {
  if (_unlockInstalled || typeof document === 'undefined') return;
  _unlockInstalled = true;
  const events = ['touchend', 'pointerdown', 'keydown'];
  const handler = function () {
    const ctx = unlockWebAudio();
    if (ctx && ctx.state === 'running') {
      for (let i = 0; i < events.length; i++) {
        document.removeEventListener(events[i], handler, true);
      }
    }
  };
  for (let i = 0; i < events.length; i++) {
    document.addEventListener(events[i], handler, { capture: true, passive: true });
  }
}

function getNoiseBuffer(ctx) {
  if (_noiseBufCache.has(ctx)) return _noiseBufCache.get(ctx);
  const rate = ctx.sampleRate || 44100;
  const len = Math.floor(rate * 0.6);
  const buf = ctx.createBuffer(1, len, rate);
  const ch = buf.getChannelData(0);
  const rand = makeRng(918273);
  for (let i = 0; i < len; i++) ch[i] = rand() * 2 - 1;
  _noiseBufCache.set(ctx, buf);
  return buf;
}

// Adapted from SOUPLAB/rednote/src/xhs-audio-water.js: cyclic filtered noise + rising droplet grains
function getSplashBuffer(ctx) {
  if (_splashBufCache.has(ctx)) return _splashBufCache.get(ctx);
  const rate = 24000;
  const dur = 0.45;
  const len = Math.round(dur * rate);
  const rand = makeRng(31773);
  const noise = new Float32Array(len);
  for (let i = 0; i < len; i++) noise[i] = rand() * 2 - 1;
  const pcm = new Float32Array(len);
  const st = { a: 0, b: 0, c: 0 };
  for (let lap = 0; lap < 2; lap++) {
    for (let j = 0; j < len; j++) {
      const n = noise[j];
      st.a += (n - st.a) * 0.19;
      st.b += (n - st.a - st.b) * 0.28;
      st.c += (st.b - st.c) * 0.11;
      const env = Math.exp(-(j / len) * 4.2);
      if (lap === 1) pcm[j] = (st.b * 0.48 + st.c * 0.42) * env;
    }
  }
  for (let d = 0; d < 14; d++) {
    const startIdx = Math.floor(rand() * len * 0.55);
    const f0 = 280 + rand() * 680;
    const decay = 24 + rand() * 34;
    const amp = 0.08 + rand() * 0.1;
    const gSamples = Math.min(len - startIdx, Math.ceil(0.09 * rate));
    let phase = 0;
    for (let k = 0; k < gSamples; k++) {
      const t = k / rate;
      phase += (TAU * f0 * (1 + 1.8 * t)) / rate;
      pcm[startIdx + k] += Math.sin(phase) * Math.exp(-t * decay) * amp;
    }
  }
  const buf = ctx.createBuffer(1, len, rate);
  buf.getChannelData(0).set(pcm);
  _splashBufCache.set(ctx, buf);
  return buf;
}

// ---------------------------------------------------------------------------
// Procedural Instrument & Drum Voices (Web Audio)
// ---------------------------------------------------------------------------

function triggerVoice(ctx, dest, inst, freq, when, dur = 0.18, gainLevel = 0.08) {
  const osc = ctx.createOscillator();
  const g = ctx.createGain();
  const t0 = Math.max(ctx.currentTime, when);

  if (inst === 'chiptune') {
    osc.type = 'square';
    osc.frequency.setValueAtTime(freq, t0);
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.linearRampToValueAtTime(gainLevel * 0.65, t0 + 0.008);
    g.gain.exponentialRampToValueAtTime(0.0008, t0 + dur);
  } else if (inst === 'kalimba') {
    osc.type = 'sine';
    osc.frequency.setValueAtTime(freq * 2, t0);
    osc.frequency.exponentialRampToValueAtTime(freq, t0 + 0.018);
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.linearRampToValueAtTime(gainLevel * 1.1, t0 + 0.006);
    g.gain.exponentialRampToValueAtTime(0.0008, t0 + dur * 1.25);
  } else if (inst === 'warmPad') {
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(freq, t0);
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.linearRampToValueAtTime(gainLevel * 0.9, t0 + 0.035);
    g.gain.exponentialRampToValueAtTime(0.0008, t0 + dur * 1.6);
  } else {
    // marimba default
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(freq, t0);
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.linearRampToValueAtTime(gainLevel, t0 + 0.007);
    g.gain.exponentialRampToValueAtTime(0.0008, t0 + dur);
  }

  osc.connect(g);
  g.connect(dest);
  osc.start(t0);
  osc.stop(t0 + dur * 1.65 + 0.02);
}

function triggerDrum(ctx, dest, mask, when, gainScale = 1) {
  const t0 = Math.max(ctx.currentTime, when);
  // bit 0: Kick
  if (mask & 1) {
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.type = 'sine';
    o.frequency.setValueAtTime(135, t0);
    o.frequency.exponentialRampToValueAtTime(38, t0 + 0.11);
    g.gain.setValueAtTime(0.14 * gainScale, t0);
    g.gain.exponentialRampToValueAtTime(0.001, t0 + 0.13);
    o.connect(g);
    g.connect(dest);
    o.start(t0);
    o.stop(t0 + 0.14);
  }
  // bit 1: Snare / Clap
  if (mask & 2) {
    const src = ctx.createBufferSource();
    src.buffer = getNoiseBuffer(ctx);
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.setValueAtTime(1400, t0);
    bp.Q.setValueAtTime(0.9, t0);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.08 * gainScale, t0);
    g.gain.exponentialRampToValueAtTime(0.001, t0 + 0.11);
    src.connect(bp);
    bp.connect(g);
    g.connect(dest);
    src.start(t0);
    src.stop(t0 + 0.12);
  }
  // bit 2: Hi-hat
  if (mask & 4) {
    const src = ctx.createBufferSource();
    src.buffer = getNoiseBuffer(ctx);
    const hp = ctx.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.setValueAtTime(6200, t0);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.038 * gainScale, t0);
    g.gain.exponentialRampToValueAtTime(0.0008, t0 + 0.045);
    src.connect(hp);
    hp.connect(g);
    g.connect(dest);
    src.start(t0);
    src.stop(t0 + 0.05);
  }
}

// ---------------------------------------------------------------------------
// 23 Procedural SFX Presets (SFX_IDS)
// ---------------------------------------------------------------------------

function synthSfx(ctx, dest, preset, opts = {}) {
  const now = ctx.currentTime;
  const pitch = clamp(Number(opts.pitch) || 1, 0.25, 4);
  const vol = clamp(Number(opts.volume) || 1, 0, 2);

  const sweep = (type, f0, f1, dur, amp = 0.08, delay = 0) => {
    const t = now + delay;
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.type = type;
    o.frequency.setValueAtTime(Math.max(20, f0 * pitch), t);
    o.frequency.exponentialRampToValueAtTime(Math.max(20, f1 * pitch), t + dur);
    g.gain.setValueAtTime(Math.max(0.0005, amp * vol), t);
    g.gain.exponentialRampToValueAtTime(0.0008, t + dur);
    o.connect(g);
    g.connect(dest);
    o.start(t);
    o.stop(t + dur + 0.015);
  };

  const noiseShot = (filterType, f0, f1, dur, amp = 0.08, q = 1.2) => {
    const src = ctx.createBufferSource();
    src.buffer = getNoiseBuffer(ctx);
    const flt = ctx.createBiquadFilter();
    flt.type = filterType;
    flt.frequency.setValueAtTime(f0, now);
    flt.frequency.exponentialRampToValueAtTime(Math.max(40, f1), now + dur);
    flt.Q.setValueAtTime(q, now);
    const g = ctx.createGain();
    g.gain.setValueAtTime(Math.max(0.0005, amp * vol), now);
    g.gain.exponentialRampToValueAtTime(0.0008, now + dur);
    src.connect(flt);
    flt.connect(g);
    g.connect(dest);
    src.start(now);
    src.stop(now + dur + 0.02);
  };

  switch (preset) {
    case 'jump':
      sweep('triangle', 250, 560, 0.11, 0.085);
      break;
    case 'doubleJump':
      sweep('sine', 420, 720, 0.08, 0.075, 0);
      sweep('triangle', 620, 1040, 0.1, 0.075, 0.055);
      break;
    case 'dash':
      noiseShot('bandpass', 1100, 260, 0.13, 0.1, 1.4);
      sweep('sine', 160, 65, 0.09, 0.07);
      break;
    case 'land':
      sweep('sine', 135, 52, 0.075, 0.07);
      break;
    case 'collect':
      sweep('sine', 660, 665, 0.12, 0.075, 0);
      sweep('sine', 990, 995, 0.15, 0.075, 0.065);
      break;
    case 'coin':
      sweep('triangle', 988, 988, 0.075, 0.08, 0);
      sweep('triangle', 1319, 1319, 0.22, 0.085, 0.07);
      break;
    case 'merge': {
      const tier = clamp(Number(opts.tier) || 1, 1, 12);
      const ratio = Math.pow(2, (tier - 1) / 12);
      const base = 330 * ratio;
      sweep('sine', base * 0.85, base, 0.11, 0.09, 0);
      sweep('triangle', base * 1.25, base * 1.5, 0.16, 0.08, 0.045);
      sweep('sine', base * 2, base * 2.02, 0.18, 0.05, 0.08);
      break;
    }
    case 'powerup':
      [523.25, 659.25, 783.99, 1046.5].forEach((f, i) => sweep('triangle', f, f * 1.02, 0.11, 0.075, i * 0.055));
      break;
    case 'shoot':
      sweep('triangle', 340, 105, 0.08, 0.08);
      break;
    case 'spell':
      noiseShot('bandpass', 520, 2100, 0.22, 0.08, 1.5);
      [587.33, 880, 1174.66, 1567.98].forEach((f, i) => sweep('sine', f * 0.94, f * 1.06, 0.2, 0.055, i * 0.03));
      break;
    case 'laser':
      sweep('sawtooth', 880, 150, 0.12, 0.055);
      break;
    case 'swing':
      noiseShot('bandpass', 420, 1450, 0.1, 0.09, 1.8);
      break;
    case 'hit':
      sweep('square', 190, 58, 0.09, 0.065);
      noiseShot('lowpass', 1800, 300, 0.07, 0.07, 0.8);
      break;
    case 'parry':
      // Oathbound metallic blade chime (inharmonic bell partials)
      sweep('sine', 1046, 1042, 0.28, 0.08, 0);
      sweep('triangle', 1580, 1572, 0.22, 0.06, 0.005);
      sweep('sine', 2490, 2480, 0.18, 0.045, 0.01);
      break;
    case 'hurt':
      sweep('sawtooth', 165, 74, 0.19, 0.065);
      sweep('triangle', 130, 62, 0.2, 0.065, 0.02);
      break;
    case 'explode':
      noiseShot('lowpass', 950, 85, 0.38, 0.13, 0.7);
      sweep('sine', 115, 30, 0.32, 0.11);
      break;
    case 'unlock':
      sweep('square', 210, 220, 0.04, 0.05, 0);
      sweep('triangle', 523.25, 525, 0.14, 0.08, 0.05);
      sweep('triangle', 783.99, 786, 0.22, 0.085, 0.12);
      break;
    case 'portal':
      [392, 587.33, 783.99, 1174.66].forEach((f, i) => sweep('sine', f * 0.96, f, 0.28, 0.055, i * 0.04));
      break;
    case 'talk': {
      const jitter = 0.92 + ((Math.sin(now * 43.7) + 1) * 0.09);
      sweep('triangle', 390 * jitter, 470 * jitter, 0.065, 0.07, 0);
      sweep('sine', 520 * jitter, 440 * jitter, 0.06, 0.055, 0.055);
      break;
    }
    case 'splash': {
      const src = ctx.createBufferSource();
      src.buffer = getSplashBuffer(ctx);
      src.playbackRate.setValueAtTime(pitch, now);
      const g = ctx.createGain();
      g.gain.setValueAtTime(Math.max(0.001, 0.35 * vol), now);
      src.connect(g);
      g.connect(dest);
      src.start(now);
      break;
    }
    case 'bounce':
      sweep('sine', 190, 610, 0.14, 0.09, 0);
      sweep('triangle', 540, 420, 0.1, 0.05, 0.09);
      break;
    case 'win':
      [523.25, 659.25, 783.99, 987.77, 1046.5].forEach((f, i) => {
        sweep('triangle', f, f, i === 4 ? 0.36 : 0.14, 0.085, i * 0.085);
      });
      break;
    case 'lose':
      [329.63, 293.66, 261.63, 196.0].forEach((f, i) => {
        sweep('triangle', f, f * 0.97, i === 3 ? 0.38 : 0.16, 0.075, i * 0.12);
      });
      break;
    default:
      sweep('sine', 520, 660, 0.1, 0.07);
      break;
  }
}

// ---------------------------------------------------------------------------
// Pure-JS Offline Song -> WAV Encoder (22050 Hz, 16-bit mono RIFF PCM)
// Zero DOM / Web Audio dependency — works in Node tests & rf-bridge exports!
// ---------------------------------------------------------------------------

export function songToWavBytes(rawSong, opts = {}) {
  const song = normalizeSong(rawSong);
  const loops = clamp(Math.round(Number(opts.loops) || 1), 1, 4);
  const sampleRate = 22050;
  const stepSec = 60 / song.bpm / 4;
  const totalSteps = 16 * loops;
  const tailSec = 0.25;
  const totalSamples = Math.max(256, Math.ceil((totalSteps * stepSec + tailSec) * sampleRate));
  const pcm = new Float32Array(totalSamples);
  const semis = SCALE_SEMITONES[song.scale] || SCALE_SEMITONES.majorPent;
  const rootMidi = 60;
  const rand = makeRng(77193);

  for (let step = 0; step < totalSteps; step++) {
    const sIdx = step % 16;
    const startSample = Math.floor(step * stepSec * sampleRate);
    const noteMask = song.notes[sIdx];
    const drumMask = song.drums[sIdx];

    if (noteMask) {
      const noteSamples = Math.min(totalSamples - startSample, Math.ceil(stepSec * 1.45 * sampleRate));
      for (let row = 0; row < 8; row++) {
        if (!(noteMask & (1 << row))) continue;
        const freq = midiToHz(rootMidi + semis[row]);
        let phase = 0;
        const inc = (TAU * freq) / sampleRate;
        for (let i = 0; i < noteSamples; i++) {
          const t = i / sampleRate;
          phase += inc;
          let sample;
          if (song.inst === 'chiptune') {
            sample = Math.sin(phase) >= 0 ? 0.55 : -0.55;
          } else if (song.inst === 'kalimba') {
            sample = Math.sin(phase + 0.35 * Math.sin(phase * 2)) * 0.9;
          } else if (song.inst === 'warmPad') {
            const att = Math.min(1, t / 0.03);
            sample = (Math.sin(phase) * 0.7 + Math.sin(phase * 0.5) * 0.3) * att;
          } else {
            sample = (2 / Math.PI) * Math.asin(Math.sin(phase));
          }
          const decay = song.inst === 'warmPad' ? 5.5 : 11.5;
          pcm[startSample + i] += sample * Math.exp(-t * decay) * 0.22;
        }
      }
    }

    if (drumMask & 1) {
      const kLen = Math.min(totalSamples - startSample, Math.ceil(0.12 * sampleRate));
      let phase = 0;
      for (let i = 0; i < kLen; i++) {
        const t = i / sampleRate;
        const f = 42 + 95 * Math.exp(-t * 28);
        phase += (TAU * f) / sampleRate;
        pcm[startSample + i] += Math.sin(phase) * Math.exp(-t * 22) * 0.36;
      }
    }
    if (drumMask & 2) {
      const sLen = Math.min(totalSamples - startSample, Math.ceil(0.1 * sampleRate));
      for (let i = 0; i < sLen; i++) {
        const t = i / sampleRate;
        pcm[startSample + i] += (rand() * 2 - 1) * Math.exp(-t * 32) * 0.2;
      }
    }
    if (drumMask & 4) {
      const hLen = Math.min(totalSamples - startSample, Math.ceil(0.04 * sampleRate));
      let prev = 0;
      for (let i = 0; i < hLen; i++) {
        const t = i / sampleRate;
        const n = rand() * 2 - 1;
        const hp = n - prev;
        prev = n;
        pcm[startSample + i] += hp * Math.exp(-t * 65) * 0.09;
      }
    }
  }

  let peak = 0;
  for (let i = 0; i < totalSamples; i++) {
    const a = Math.abs(pcm[i]);
    if (a > peak) peak = a;
  }
  const norm = peak > 0.88 ? 0.88 / peak : 1;

  const dataByteLen = totalSamples * 2;
  const out = new Uint8Array(44 + dataByteLen);
  const dv = new DataView(out.buffer);
  const writeAscii = (off, str) => {
    for (let i = 0; i < str.length; i++) out[off + i] = str.charCodeAt(i);
  };
  writeAscii(0, 'RIFF');
  dv.setUint32(4, 36 + dataByteLen, true);
  writeAscii(8, 'WAVE');
  writeAscii(12, 'fmt ');
  dv.setUint32(16, 16, true);
  dv.setUint16(20, 1, true);
  dv.setUint16(22, 1, true);
  dv.setUint32(24, sampleRate, true);
  dv.setUint32(28, sampleRate * 2, true);
  dv.setUint16(32, 2, true);
  dv.setUint16(34, 16, true);
  writeAscii(36, 'data');
  dv.setUint32(40, dataByteLen, true);

  for (let i = 0; i < totalSamples; i++) {
    const s = clamp(pcm[i] * norm, -1, 1);
    dv.setInt16(44 + i * 2, s < 0 ? s * 0x8000 : s * 0x7fff, true);
  }
  return out;
}

function bytesToBase64(u8) {
  let bin = '';
  const chunk = 0x4000;
  for (let i = 0; i < u8.length; i += chunk) {
    bin += String.fromCharCode.apply(null, u8.subarray(i, i + chunk));
  }
  return typeof btoa === 'function' ? btoa(bin) : Buffer.from(u8).toString('base64');
}

export function songToWavDataUrl(song, opts) {
  return 'data:audio/wav;base64,' + bytesToBase64(songToWavBytes(song, opts));
}

// ---------------------------------------------------------------------------
// Runtime Sound Player (SFX + Looping Themes + Custom Songs + Legacy Audio)
// ---------------------------------------------------------------------------

export function createSoundPlayer(options = {}) {
  installGestureUnlocker();

  let muted = Boolean(options.muted);
  let destroyed = false;
  let loopTimer = null;
  let activeHtmlAudio = new Set();
  let activeBufferSources = new Set();
  let htmlMusic = null;
  let bufferMusicSource = null;
  let bufferMusicGain = null;
  let musicGen = 0;
  let currentPattern = null;
  let stepIndex = 0;
  let nextNoteTime = 0;

  const stopScheduler = () => {
    musicGen++;
    if (loopTimer !== null) {
      clearInterval(loopTimer);
      loopTimer = null;
    }
    currentPattern = null;
    if (htmlMusic) {
      try { htmlMusic.pause(); } catch (e) {}
      htmlMusic = null;
    }
    if (bufferMusicSource) {
      try { bufferMusicSource.stop(); } catch (e) {}
      try { bufferMusicSource.disconnect(); } catch (e) {}
      bufferMusicSource = null;
    }
    if (bufferMusicGain) {
      try { bufferMusicGain.disconnect(); } catch (e) {}
      bufferMusicGain = null;
    }
  };

  const scheduleTick = () => {
    if (destroyed || muted || !currentPattern) return;
    if (typeof document !== 'undefined' && document.hidden) return;
    const ctx = getAudioContext();
    if (!ctx || ctx.state !== 'running') return;

    const p = currentPattern;
    const stepDur = 60 / p.bpm / 4;
    const semis = SCALE_SEMITONES[p.scale] || SCALE_SEMITONES.majorPent;
    const rootMidi = p.root || 60;

    if (nextNoteTime < ctx.currentTime - 0.05) {
      nextNoteTime = ctx.currentTime + 0.01;
    }

    while (nextNoteTime < ctx.currentTime + 0.12) {
      const s = stepIndex % 16;
      const swingOffset = (s % 2 === 1 && p.swing) ? stepDur * 0.18 : 0;
      const when = nextNoteTime + swingOffset;
      const nMask = p.notes[s] || 0;
      const dMask = p.drums[s] || 0;

      if (nMask) {
        for (let r = 0; r < 8; r++) {
          if (nMask & (1 << r)) {
            triggerVoice(ctx, ctx.destination, p.inst, midiToHz(rootMidi + semis[r]), when, stepDur * 1.35, 0.048);
          }
        }
      }
      if (Array.isArray(p.bass) && p.bass[s] !== undefined && p.bass[s] >= 0) {
        const bSemi = semis[p.bass[s] % semis.length] || 0;
        triggerVoice(ctx, ctx.destination, 'warmPad', midiToHz(rootMidi - 12 + bSemi), when, stepDur * 1.8, 0.042);
      }
      if (dMask) {
        triggerDrum(ctx, ctx.destination, dMask, when, 0.55);
      }
      if (typeof p.onStep === 'function') {
        try { p.onStep(s); } catch (e) {}
      }

      nextNoteTime += stepDur;
      stepIndex = (stepIndex + 1) % 16;
    }
  };

  const onVisChange = () => {
    if (destroyed || typeof document === 'undefined') return;
    const ctx = _sharedCtx;
    if (document.hidden) {
      if (ctx) { try { if (ctx.state === 'running') ctx.suspend(); } catch (e) {} }
      if (htmlMusic) { try { htmlMusic.pause(); } catch (e) {} }
    } else if (!muted) {
      if (ctx) { try { if (ctx.state === 'suspended') ctx.resume(); } catch (e) {} }
      if (htmlMusic) { try { htmlMusic.play().catch(function () {}); } catch (e) {} }
    }
  };

  const playHtmlSfx = (src, vol) => {
    if (typeof Audio === 'undefined') return false;
    try {
      const au = new Audio(src);
      au.volume = clamp(vol, 0, 1);
      au.muted = muted;
      activeHtmlAudio.add(au);
      const cleanup = () => activeHtmlAudio.delete(au);
      au.onended = cleanup;
      au.onerror = cleanup;
      const p = au.play();
      if (p && typeof p.catch === 'function') p.catch(cleanup);
      return true;
    } catch (e) {
      return false;
    }
  };

  if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', onVisChange);
  }

  function playSfx(idOrAssetId, opts = {}, assets = []) {
    if (muted || destroyed || !idOrAssetId) return false;
    const raw = String(idOrAssetId);
    const cleanId = raw.indexOf('sfx:') === 0 ? raw.slice(4) : raw;

    if (SFX_IDS.indexOf(cleanId) >= 0) {
      const ctx = unlockWebAudio();
      if (!ctx) return false;
      try {
        synthSfx(ctx, ctx.destination, cleanId, opts);
        return true;
      } catch (e) {
        return false;
      }
    }

    const list = Array.isArray(assets) ? assets : [];
    const asset = list.find((a) => a && a.id === raw);
    if (!asset) return false;

    if (asset.kind === 'song' && asset.song) {
      const ctx = unlockWebAudio();
      if (!ctx) return false;
      const song = normalizeSong(asset.song);
      const semis = SCALE_SEMITONES[song.scale] || SCALE_SEMITONES.majorPent;
      const stepDur = 60 / song.bpm / 4;
      for (let s = 0; s < 4; s++) {
        const mask = song.notes[s];
        for (let r = 0; r < 8; r++) {
          if (mask & (1 << r)) {
            triggerVoice(ctx, ctx.destination, song.inst, midiToHz(60 + semis[r]), ctx.currentTime + s * stepDur, stepDur * 1.2, 0.06);
          }
        }
      }
      return true;
    }

    if (asset.kind === 'audio' && typeof asset.src === 'string') {
      const vol = clamp(Number(opts.volume) || 0.4, 0, 1);
      if (asset.src.indexOf('data:') === 0) {
        const ctx = unlockWebAudio();
        if (ctx && typeof ctx.decodeAudioData === 'function') {
          decodeAudioDataUrl(ctx, asset.src).then((buf) => {
            if (destroyed || muted) return;
            if (buf) {
              try {
                const srcNode = ctx.createBufferSource();
                const gain = ctx.createGain();
                gain.gain.value = vol;
                srcNode.buffer = buf;
                srcNode.connect(gain);
                gain.connect(ctx.destination);
                activeBufferSources.add(srcNode);
                srcNode.onended = () => activeBufferSources.delete(srcNode);
                srcNode.start(0);
              } catch (e) {}
            } else {
              playHtmlSfx(asset.src, vol);
            }
          });
          return true;
        }
      }
      return playHtmlSfx(asset.src, vol);
    }
    return false;
  }

  function startMusic(musicRef, assets = [], extra = {}) {
    stopScheduler();
    if (destroyed || !musicRef) return false;
    const ref = String(musicRef);
    const themeKey = ref.indexOf('theme:') === 0 ? ref.slice(6) : (MUSIC_THEMES.indexOf(ref) >= 0 ? ref : '');

    if (themeKey && THEME_PRESETS[themeKey]) {
      const preset = THEME_PRESETS[themeKey];
      currentPattern = {
        bpm: preset.bpm,
        inst: preset.inst,
        scale: preset.scale,
        root: preset.root,
        notes: preset.notes,
        drums: preset.drums,
        bass: preset.bass,
        swing: themeKey === 'moonlight',
        onStep: extra.onStep || null,
      };
    } else {
      const songId = ref.indexOf('song:') === 0 ? ref.slice(5) : ref;
      const list = Array.isArray(assets) ? assets : [];
      const asset = list.find((a) => a && a.id === songId);
      if (asset && asset.kind === 'song' && asset.song) {
        const s = normalizeSong(asset.song);
        currentPattern = {
          bpm: s.bpm,
          inst: s.inst,
          scale: s.scale,
          root: 60,
          notes: s.notes,
          drums: s.drums,
          bass: null,
          swing: Boolean(asset.song.swing),
          onStep: extra.onStep || null,
        };
      } else if (asset && asset.kind === 'audio' && typeof asset.src === 'string') {
        const playHtmlMusic = () => {
          if (typeof Audio === 'undefined' || destroyed) return false;
          try {
            htmlMusic = new Audio(asset.src);
            htmlMusic.loop = true;
            htmlMusic.volume = 0.22;
            htmlMusic.muted = muted;
            htmlMusic.onerror = () => { htmlMusic = null; };
            if (!muted) {
              const p = htmlMusic.play();
              if (p && typeof p.catch === 'function') p.catch(function () {});
            }
            return true;
          } catch (e) {
            htmlMusic = null;
            return false;
          }
        };
        if (asset.src.indexOf('data:') === 0) {
          const ctx = unlockWebAudio() || getAudioContext();
          if (ctx && typeof ctx.decodeAudioData === 'function') {
            const gen = musicGen;
            decodeAudioDataUrl(ctx, asset.src).then((buf) => {
              if (destroyed || gen !== musicGen) return;
              if (buf) {
                try {
                  const srcNode = ctx.createBufferSource();
                  const gain = ctx.createGain();
                  gain.gain.value = muted ? 0 : 0.22;
                  srcNode.buffer = buf;
                  srcNode.loop = true;
                  srcNode.connect(gain);
                  gain.connect(ctx.destination);
                  bufferMusicSource = srcNode;
                  bufferMusicGain = gain;
                  srcNode.start(0);
                } catch (e) {}
              } else {
                playHtmlMusic();
              }
            });
            return true;
          }
        }
        return playHtmlMusic();
      }
    }

    if (currentPattern) {
      const ctx = getAudioContext();
      stepIndex = 0;
      nextNoteTime = ctx ? ctx.currentTime + 0.02 : 0;
      loopTimer = setInterval(scheduleTick, 25);
      return true;
    }
    return false;
  }

  function setMuted(val) {
    muted = Boolean(val);
    if (bufferMusicGain) {
      bufferMusicGain.gain.value = muted ? 0 : 0.22;
    }
    if (htmlMusic) {
      htmlMusic.muted = muted;
      if (!muted && (typeof document === 'undefined' || !document.hidden)) {
        try {
          const p = htmlMusic.play();
          if (p && typeof p.catch === 'function') p.catch(function () {});
        } catch (e) {}
      }
    }
    activeHtmlAudio.forEach((a) => { a.muted = muted; });
    if (!muted && _sharedCtx && _sharedCtx.state === 'suspended') {
      try { _sharedCtx.resume().catch(function () {}); } catch (e) {}
    }
  }

  function synthVoiceChirp(ctx, dest, voice, stepIdx, opts) {
    if (!ctx || !dest) return;
    const o = opts || {};
    const vObj = typeof voice === 'string' ? { style: voice, pitch: 1 } : (voice || {});
    const style = VOICE_STYLES.indexOf(vObj.style) >= 0 ? vObj.style : 'cozy';
    if (style === 'none') return;
    const rawPitch = Number(vObj.pitch);
    const pitchMul = Number.isFinite(rawPitch) ? clamp(rawPitch, 0.5, 2.0) : 1.0;

    let cp = Number(o.charCode) || 0;
    if (!cp && typeof o.char === 'string' && o.char) {
      cp = o.char.codePointAt ? o.char.codePointAt(0) : o.char.charCodeAt(0);
    }
    const idx = cp > 0 ? cp : ((Number(stepIdx) || 0) * 131 + 17);
    const semiOffset = (idx % 7) - 3;
    const noteMul = Math.pow(2, semiOffset / 12);

    const cfgMap = {
      cozy:    { base: 440, wave: 'triangle', dur: 0.055, vol: 0.075, slide: 1.18, bp: 900 },
      chirp:   { base: 720, wave: 'sine',     dur: 0.048, vol: 0.065, slide: 1.38, bp: 1500 },
      robot:   { base: 280, wave: 'square',   dur: 0.052, vol: 0.042, slide: 0.92, bp: 750 },
      deep:    { base: 145, wave: 'sawtooth', dur: 0.068, vol: 0.055, slide: 0.88, bp: 420 },
      whisper: { base: 520, wave: 'sine',     dur: 0.045, vol: 0.032, slide: 1.05, bp: 1800 },
      bell:    { base: 680, wave: 'sine',     dur: 0.075, vol: 0.058, slide: 1.02, bp: 2200 },
    };
    const cfg = cfgMap[style] || cfgMap.cozy;
    const f0 = clamp(cfg.base * pitchMul * noteMul, 65, 3200);
    const f1 = clamp(f0 * cfg.slide, 65, 3400);
    const now = ctx.currentTime + (Number(o.delay) || 0);

    try {
      const osc = ctx.createOscillator();
      const filt = ctx.createBiquadFilter();
      const gain = ctx.createGain();
      osc.type = cfg.wave;
      osc.frequency.setValueAtTime(f0, now);
      osc.frequency.exponentialRampToValueAtTime(f1, now + cfg.dur * 0.75);
      filt.type = 'bandpass';
      filt.frequency.setValueAtTime(clamp(cfg.bp * pitchMul, 200, 4000), now);
      filt.Q.value = style === 'robot' ? 3.2 : 1.4;
      gain.gain.setValueAtTime(0.0001, now);
      gain.gain.linearRampToValueAtTime(cfg.vol, now + 0.008);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + cfg.dur);
      osc.connect(filt);
      filt.connect(gain);
      gain.connect(dest);
      osc.start(now);
      osc.stop(now + cfg.dur + 0.01);
      osc.onended = () => {
        try { osc.disconnect(); filt.disconnect(); gain.disconnect(); } catch (e) {}
      };
    } catch (e) { /* noop */ }
  }

  let _voiceGate = null;
  let _lastVoiceMs = 0;

  function ensureVoiceGate(ctx) {
    if (!ctx) return null;
    if (_voiceGate && _voiceGate.context === ctx) return _voiceGate;
    try {
      const g = ctx.createGain();
      g.gain.value = 1;
      g.connect(ctx.destination);
      _voiceGate = g;
      return g;
    } catch (e) {
      return ctx.destination;
    }
  }

  function playVoiceChirp(voice, stepIdx, opts) {
    if (muted || destroyed) return false;
    const vs = typeof voice === 'string' ? voice : (voice && voice.style);
    if (!vs || vs === 'none') return false;
    const nowMs = Date.now();
    if (nowMs - _lastVoiceMs < 45 && !(opts && opts.force)) return false;
    _lastVoiceMs = nowMs;
    const ctx = unlockWebAudio();
    if (!ctx) return false;
    const dest = ensureVoiceGate(ctx);
    if (!dest) return false;
    try {
      if (dest.gain && _voiceGate === dest) dest.gain.setValueAtTime(1, ctx.currentTime);
    } catch (e) {}
    return synthVoiceChirp(ctx, dest, voice, stepIdx, opts);
  }

  function stopVoice() {
    if (_voiceGate && _voiceGate.context) {
      try {
        const t = _voiceGate.context.currentTime;
        _voiceGate.gain.cancelScheduledValues(t);
        _voiceGate.gain.setValueAtTime(0.0001, t);
      } catch (e) {}
    }
  }

  function destroy() {
    destroyed = true;
    stopVoice();
    if (_voiceGate) {
      try { if (typeof _voiceGate.disconnect === 'function') _voiceGate.disconnect(); } catch (e) {}
      _voiceGate = null;
    }
    stopScheduler();
    activeBufferSources.forEach((s) => { try { s.stop(); } catch (e) {} });
    activeBufferSources.clear();
    activeHtmlAudio.forEach((a) => { try { a.pause(); } catch (e) {} });
    activeHtmlAudio.clear();
    if (typeof document !== 'undefined') {
      document.removeEventListener('visibilitychange', onVisChange);
    }
  }

  return {
    unlock: unlockWebAudio,
    playSfx,
    play: playSfx,
    playVoice: playVoiceChirp,
    stopVoice,
    startMusic,
    setTheme: startMusic,
    stopMusic: stopScheduler,
    setMuted,
    isMuted: () => muted,
    destroy,
  };
}

let _standaloneVoiceGate = null;
let _standaloneVoiceMs = 0;

export function stopVoice() {
  if (_standaloneVoiceGate && _standaloneVoiceGate.context) {
    try {
      const t = _standaloneVoiceGate.context.currentTime;
      _standaloneVoiceGate.gain.cancelScheduledValues(t);
      _standaloneVoiceGate.gain.setValueAtTime(0.0001, t);
    } catch (e) {}
  }
}

export function playVoiceChirp(ctx, dest, voice, stepIdx, opts) {
  if (!ctx || !dest) return false;
  const o = opts || {};
  const vObj = typeof voice === 'string' ? { style: voice, pitch: 1 } : (voice || {});
  const style = VOICE_STYLES.indexOf(vObj.style) >= 0 ? vObj.style : 'cozy';
  if (style === 'none') return false;
  const rawPitch = Number(vObj.pitch);
  const pitchMul = Number.isFinite(rawPitch) ? clamp(rawPitch, 0.5, 2.0) : 1.0;
  let cp = Number(o.charCode) || 0;
  if (!cp && typeof o.char === 'string' && o.char) {
    cp = o.char.codePointAt ? o.char.codePointAt(0) : o.char.charCodeAt(0);
  }
  const idx = cp > 0 ? cp : ((Number(stepIdx) || 0) * 131 + 17);
  const noteMul = Math.pow(2, ((idx % 7) - 3) / 12);
  const cfgMap = {
    cozy:    { base: 440, wave: 'triangle', dur: 0.055, vol: 0.075, slide: 1.18, bp: 900 },
    chirp:   { base: 720, wave: 'sine',     dur: 0.048, vol: 0.065, slide: 1.38, bp: 1500 },
    robot:   { base: 280, wave: 'square',   dur: 0.052, vol: 0.042, slide: 0.92, bp: 750 },
    deep:    { base: 145, wave: 'sawtooth', dur: 0.068, vol: 0.055, slide: 0.88, bp: 420 },
    whisper: { base: 520, wave: 'sine',     dur: 0.045, vol: 0.032, slide: 1.05, bp: 1800 },
    bell:    { base: 680, wave: 'sine',     dur: 0.075, vol: 0.058, slide: 1.02, bp: 2200 },
  };
  const cfg = cfgMap[style] || cfgMap.cozy;
  const f0 = clamp(cfg.base * pitchMul * noteMul, 65, 3200);
  const f1 = clamp(f0 * cfg.slide, 65, 3400);
  const now = ctx.currentTime + (Number(o.delay) || 0);
  try {
    const osc = ctx.createOscillator();
    const filt = ctx.createBiquadFilter();
    const gain = ctx.createGain();
    osc.type = cfg.wave;
    osc.frequency.setValueAtTime(f0, now);
    osc.frequency.exponentialRampToValueAtTime(f1, now + cfg.dur * 0.75);
    filt.type = 'bandpass';
    filt.frequency.setValueAtTime(clamp(cfg.bp * pitchMul, 200, 4000), now);
    filt.Q.value = style === 'robot' ? 3.2 : 1.4;
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(cfg.vol, now + 0.008);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + cfg.dur);
    osc.connect(filt); filt.connect(gain); gain.connect(dest);
    osc.start(now); osc.stop(now + cfg.dur + 0.01);
    osc.onended = () => { try { osc.disconnect(); filt.disconnect(); gain.disconnect(); } catch (e) {} };
    return true;
  } catch (e) { return false; }
}

export function playVoice(voice, opts) {
  const vs = typeof voice === 'string' ? voice : (voice && voice.style);
  if (!vs || vs === 'none') return false;
  const nowMs = Date.now();
  if (nowMs - _standaloneVoiceMs < 45 && !(opts && opts.force)) return false;
  _standaloneVoiceMs = nowMs;
  const ctx = unlockWebAudio();
  if (!ctx) return false;
  if (!_standaloneVoiceGate || _standaloneVoiceGate.context !== ctx) {
    try {
      const g = ctx.createGain();
      g.gain.value = 1;
      g.connect(ctx.destination);
      _standaloneVoiceGate = g;
    } catch (e) { _standaloneVoiceGate = ctx.destination; }
  }
  try {
    if (_standaloneVoiceGate && _standaloneVoiceGate.gain) {
      _standaloneVoiceGate.gain.setValueAtTime(1, ctx.currentTime);
    }
  } catch (e) {}
  return playVoiceChirp(ctx, _standaloneVoiceGate || ctx.destination, voice, (opts && opts.step) || 0, opts);
}

registerSoundPlayerFactory(createSoundPlayer);

// ---------------------------------------------------------------------------
// Interactive 16-Step x 8-Note Beat & Melody Sequencer + SFX Studio UI
// ---------------------------------------------------------------------------

const AUDIO_STUDIO_CSS = `
.sc-audio-studio{display:flex;flex-direction:column;color:#eaf8ff;font-family:inherit}
.sc-audio-tabs{display:flex;margin-bottom:10px}
.sc-audio-tabs button{flex:1;min-height:42px;border:1px solid rgba(110,224,245,0.25);background:rgba(16,32,44,0.85);color:#b9dce8;font-weight:700;font-size:13px;border-radius:10px;cursor:pointer}
.sc-audio-tabs button+button{margin-left:8px}
.sc-audio-tabs button.active{background:#52dcf0;color:#102b36;border-color:#52dcf0}
.sc-seq-top{display:flex;flex-wrap:wrap;align-items:center;margin-bottom:8px}
.sc-seq-top>*{margin:3px 6px 3px 0}
.sc-seq-select,.sc-seq-btn{min-height:40px;padding:6px 11px;border-radius:9px;border:1px solid rgba(125,220,240,0.28);background:rgba(20,38,52,0.92);color:#eaf8ff;font-size:12px;font-weight:600;cursor:pointer}
.sc-seq-btn.playing{background:#ff859d;color:#231018;border-color:#ff859d}
.sc-seq-grid-wrap{overflow-x:auto;padding:6px;border-radius:12px;background:rgba(11,22,31,0.9);border:1px solid rgba(120,220,240,0.18)}
.sc-seq-grid{display:grid;grid-template-columns:44px repeat(16,minmax(22px,1fr));grid-gap:3px;touch-action:none;user-select:none}
.sc-seq-label{font-size:10px;color:#93bac9;display:flex;align-items:center;justify-content:flex-end;padding-right:4px;font-weight:700}
.sc-seq-cell{height:24px;border-radius:5px;border:1px solid rgba(130,210,235,0.15);background:rgba(26,46,62,0.75);cursor:pointer;padding:0}
.sc-seq-cell.beat4{border-color:rgba(130,220,245,0.34)}
.sc-seq-cell.on-note{background:#56e1f5;border-color:#b8fbff;box-shadow:0 0 8px rgba(86,225,245,0.45)}
.sc-seq-cell.on-drum{background:#ffbe6b;border-color:#ffe8b8;box-shadow:0 0 8px rgba(255,190,107,0.45)}
.sc-seq-cell.playhead{outline:2px solid #ffffff}
.sc-seq-sep{grid-column:1 / -1;height:4px}
.sc-sfx-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(108px,1fr));grid-gap:8px;margin-top:8px}
.sc-sfx-chip{min-height:44px;border-radius:10px;border:1px solid rgba(120,220,240,0.24);background:rgba(20,38,52,0.88);color:#e6f7ff;font-size:12px;font-weight:600;padding:8px;cursor:pointer;display:flex;align-items:center;justify-content:center;text-align:center}
.sc-sfx-chip:active{background:#52dcf0;color:#102c38}
.sc-audio-footer{display:flex;flex-wrap:wrap;align-items:center;margin-top:12px}
.sc-audio-footer>*{margin:4px 8px 4px 0}
`;

function injectAudioCss() {
  if (typeof document === 'undefined' || document.getElementById('sc-studios-audio-css')) return;
  const st = document.createElement('style');
  st.id = 'sc-studios-audio-css';
  st.textContent = AUDIO_STUDIO_CSS;
  document.head.appendChild(st);
}

const NOTE_LABELS = ['E5', 'D5', 'C5', 'A4', 'G4', 'E4', 'D4', 'C4'];
const DRUM_LABELS = ['Hat', 'Snare', 'Kick'];
const DRUM_BITS = [4, 2, 1];

export function openAudioStudio(ctx = {}) {
  const {
    container = null,
    showModal = null,
    project = null,
    asset = null,
    onSave = null,
    change = null,
    toast = null,
    t = null,
    lang = 'en',
    close = null,
    exportFile = null,
  } = ctx;

  const isZh = (typeof lang === 'string' && lang.indexOf('zh') === 0) ||
    (typeof t === 'function' && t('create.audio.title') !== 'create.audio.title' && /[\u4e00-\u9fa5]/.test(t('create.audio.title')));
  const tr = (key, enText, zhText) => {
    if (typeof t === 'function') {
      const out = t(key);
      if (out && out !== key) return out;
    }
    return isZh ? zhText : enText;
  };

  injectAudioCss();

  const initialSong = asset && asset.song ? normalizeSong(asset.song) : makeDefaultSong('meadow');
  let song = normalizeSong(initialSong);
  let tab = 'seq';
  let playing = false;
  let playStep = -1;
  let paintMode = null;
  let mergePreviewTier = 1;
  const player = createSoundPlayer({ muted: false });

  const shellHtml = `
    <div class="sc-audio-studio">
      <div class="sc-audio-tabs">
        <button type="button" data-audio-tab="seq" class="active">${icon('music')} <span>${esc(tr('create.audio.sequencer', 'Beat & Melody', '节拍与旋律'))}</span></button>
        <button type="button" data-audio-tab="sfx">${icon('bolt')} <span>${esc(tr('create.audio.sfxBoard', 'Sound Effects (23)', '内置音效 (23)'))}</span></button>
      </div>
      <div id="sc-audio-seq-pane">
        <div class="sc-seq-top">
          <button type="button" id="sc-seq-play" class="sc-seq-btn">${icon('play')} <span>${esc(tr('create.audio.play', 'Play Loop', '播放循环'))}</span></button>
          <select id="sc-seq-inst" class="sc-seq-select" aria-label="${esc(tr('create.audio.instrument', 'Instrument', '音色'))}">
            ${[
              ['marimba', tr('create.audio.inst.marimba', 'Marimba', '马林巴琴')],
              ['chiptune', tr('create.audio.inst.chiptune', '8-Bit Synth', '像素合成器')],
              ['kalimba', tr('create.audio.inst.kalimba', 'Kalimba', '拇指琴')],
              ['warmPad', tr('create.audio.inst.warmPad', 'Warm Pad', '温暖弦垫')],
            ].map(([id, label]) => `<option value="${id}" ${song.inst === id ? 'selected' : ''}>${esc(label)}</option>`).join('')}
          </select>
          <select id="sc-seq-scale" class="sc-seq-select" aria-label="${esc(tr('create.audio.scale', 'Scale', '音阶'))}">
            ${[
              ['majorPent', tr('create.audio.scale.majorPent', 'Sunny Pentatonic', '明亮五声音阶')],
              ['minorPent', tr('create.audio.scale.minorPent', 'Starry Minor', '星空小调')],
              ['chiptune', tr('create.audio.scale.chiptune', 'Arcade Chord', '街机琶音')],
              ['dorian', tr('create.audio.scale.dorian', 'Dungeon Dorian', '地牢调式')],
            ].map(([id, label]) => `<option value="${id}" ${song.scale === id ? 'selected' : ''}>${esc(label)}</option>`).join('')}
          </select>
          <select id="sc-seq-theme" class="sc-seq-select" aria-label="${esc(tr('create.audio.preset', 'Starter Motif', '预设旋律'))}">
            <option value="">${esc(tr('create.audio.loadTheme', 'Load theme…', '载入主题旋律…'))}</option>
            ${[
              ['meadow', tr('create.music.meadow', 'Sunny Meadow', '晴朗草甸')],
              ['sky', tr('create.music.sky', 'Cloud Hop', '云端跳跃')],
              ['starfield', tr('create.music.starfield', 'Starfield Pulse', '星河脉冲')],
              ['circuit', tr('create.music.circuit', 'Neon Circuit', '霓虹回路')],
              ['dungeon', tr('create.music.dungeon', 'Sunken Torchlight', '地牢火光')],
              ['moonlight', tr('create.music.moonlight', 'Moonlit Lullaby', '月光摇篮曲')],
            ].map(([id, label]) => `<option value="${id}">${esc(label)}</option>`).join('')}
          </select>
          <button type="button" id="sc-seq-random" class="sc-seq-btn">${icon('wand')} ${esc(tr('create.audio.surprise', 'Surprise', '随机灵感'))}</button>
          <button type="button" id="sc-seq-clear" class="sc-seq-btn">${icon('trash')} ${esc(tr('create.audio.clear', 'Clear', '清空'))}</button>
        </div>
        <div class="range-row" style="margin-bottom:8px">
          <div class="range-label">
            <label for="sc-seq-bpm">${esc(tr('create.audio.tempo', 'Tempo (BPM)', '速度 (BPM)'))}</label>
            <output id="sc-seq-bpm-val">${song.bpm} BPM</output>
          </div>
          <input type="range" id="sc-seq-bpm" min="72" max="160" step="2" value="${song.bpm}">
        </div>
        <div class="sc-seq-grid-wrap">
          <div class="sc-seq-grid" id="sc-seq-grid"></div>
        </div>
        <label class="field-label" for="sc-seq-name" style="margin-top:10px;display:block">${esc(tr('create.audio.songName', 'Track name', '曲目名称'))}</label>
        <input id="sc-seq-name" class="text-input" value="${esc((asset && asset.name) || tr('create.audio.defaultName', 'My Chip Loop', '我的像素旋律'))}" maxlength="60">
        <div class="sc-audio-footer">
          <button type="button" id="sc-seq-wav" class="button">${icon('download')} WAV</button>
          <button type="button" id="sc-seq-save" class="button primary">${icon('check')} ${esc(tr('create.audio.saveSong', 'Save & Use Music', '保存并设为配乐'))}</button>
          ${close ? `<button type="button" id="sc-audio-close" class="button">${icon('close')} ${esc(tr('create.common.close', 'Close', '关闭'))}</button>` : ''}
        </div>
      </div>
      <div id="sc-audio-sfx-pane" hidden>
        <p class="dialog-note">${esc(tr('create.audio.sfxHint', 'Tap any procedural sound to preview. Zero external audio files needed!', '点击试听任意程序合成音效，无需外部音频文件！'))}</p>
        <div class="sc-sfx-grid">
          ${SFX_IDS.map((id) => `<button type="button" class="sc-sfx-chip" data-sfx-preview="${id}">${esc(id)}</button>`).join('')}
        </div>
      </div>
    </div>
  `;

  let root = container;
  if (!root && typeof showModal === 'function') {
    showModal(tr('create.audio.eyebrow', 'BEAT & MELODY STUDIO', '节拍与音效工坊'), shellHtml);
    root = typeof document !== 'undefined' ? document.querySelector('#modal-content') : null;
  } else if (root) {
    root.innerHTML = shellHtml;
  }
  if (!root) {
    player.destroy();
    return { destroy() {} };
  }

  const q = (s) => root.querySelector(s);
  const gridEl = q('#sc-seq-grid');

  const stopLoop = () => {
    playing = false;
    playStep = -1;
    player.stopMusic();
    const btn = q('#sc-seq-play');
    if (btn) {
      btn.classList.remove('playing');
      btn.innerHTML = `${icon('play')} <span>${esc(tr('create.audio.play', 'Play Loop', '播放循环'))}</span>`;
    }
    gridEl.querySelectorAll('.playhead').forEach((el) => el.classList.remove('playhead'));
  };

  const restartLoopIfPlaying = () => {
    if (!playing) return;
    const tempId = '__preview_song__';
    player.startMusic(tempId, [{ id: tempId, kind: 'song', song }], {
      onStep(s) {
        playStep = s;
        gridEl.querySelectorAll('[data-step]').forEach((cell) => {
          cell.classList.toggle('playhead', Number(cell.getAttribute('data-step')) === s);
        });
      },
    });
  };

  const renderGrid = () => {
    let html = '';
    // 8 melodic rows: display top = bit 7 (high) down to bit 0 (low)
    for (let disp = 0; disp < 8; disp++) {
      const bit = 7 - disp;
      html += `<div class="sc-seq-label">${NOTE_LABELS[disp]}</div>`;
      for (let s = 0; s < 16; s++) {
        const on = (song.notes[s] & (1 << bit)) !== 0;
        const b4 = s % 4 === 0 ? ' beat4' : '';
        const ph = s === playStep ? ' playhead' : '';
        html += `<button type="button" class="sc-seq-cell${b4}${on ? ' on-note' : ''}${ph}" data-kind="note" data-row="${bit}" data-step="${s}" aria-label="Note ${NOTE_LABELS[disp]} step ${s + 1}"></button>`;
      }
    }
    html += '<div class="sc-seq-sep"></div>';
    for (let d = 0; d < 3; d++) {
      const dBit = DRUM_BITS[d];
      html += `<div class="sc-seq-label">${DRUM_LABELS[d]}</div>`;
      for (let s = 0; s < 16; s++) {
        const on = (song.drums[s] & dBit) !== 0;
        const b4 = s % 4 === 0 ? ' beat4' : '';
        const ph = s === playStep ? ' playhead' : '';
        html += `<button type="button" class="sc-seq-cell${b4}${on ? ' on-drum' : ''}${ph}" data-kind="drum" data-row="${dBit}" data-step="${s}" aria-label="${DRUM_LABELS[d]} step ${s + 1}"></button>`;
      }
    }
    gridEl.innerHTML = html;
  };

  const toggleCell = (cell, forceState) => {
    if (!cell || !cell.getAttribute) return;
    const kind = cell.getAttribute('data-kind');
    const row = Number(cell.getAttribute('data-row'));
    const step = Number(cell.getAttribute('data-step'));
    if (!Number.isFinite(step) || step < 0 || step >= 16) return;

    const audioCtx = unlockWebAudio();
    if (kind === 'note') {
      const mask = 1 << row;
      const isOn = (song.notes[step] & mask) !== 0;
      const next = forceState !== undefined ? forceState : !isOn;
      if (next === isOn) return;
      song.notes[step] = next ? (song.notes[step] | mask) : (song.notes[step] & ~mask);
      cell.classList.toggle('on-note', next);
      if (next && audioCtx && !playing) {
        const semis = SCALE_SEMITONES[song.scale] || SCALE_SEMITONES.majorPent;
        triggerVoice(audioCtx, audioCtx.destination, song.inst, midiToHz(60 + semis[row]), audioCtx.currentTime, 0.16, 0.075);
      }
    } else if (kind === 'drum') {
      const isOn = (song.drums[step] & row) !== 0;
      const next = forceState !== undefined ? forceState : !isOn;
      if (next === isOn) return;
      song.drums[step] = next ? (song.drums[step] | row) : (song.drums[step] & ~row);
      cell.classList.toggle('on-drum', next);
      if (next && audioCtx && !playing) {
        triggerDrum(audioCtx, audioCtx.destination, row, audioCtx.currentTime, 0.8);
      }
    }
  };

  renderGrid();

  gridEl.onpointerdown = (e) => {
    const cell = e.target && e.target.closest ? e.target.closest('.sc-seq-cell') : null;
    if (!cell) return;
    e.preventDefault();
    const kind = cell.getAttribute('data-kind');
    const row = Number(cell.getAttribute('data-row'));
    const step = Number(cell.getAttribute('data-step'));
    const currentlyOn = kind === 'note' ? ((song.notes[step] & (1 << row)) !== 0) : ((song.drums[step] & row) !== 0);
    paintMode = !currentlyOn;
    toggleCell(cell, paintMode);
  };
  gridEl.onpointermove = (e) => {
    if (paintMode === null || typeof document === 'undefined') return;
    const hit = document.elementFromPoint(e.clientX, e.clientY);
    const cell = hit && hit.closest ? hit.closest('.sc-seq-cell') : null;
    if (cell && gridEl.contains(cell)) toggleCell(cell, paintMode);
  };
  const endPaint = () => { paintMode = null; };
  gridEl.onpointerup = endPaint;
  gridEl.onpointercancel = endPaint;

  root.querySelectorAll('[data-audio-tab]').forEach((btn) => {
    btn.onclick = () => {
      tab = btn.getAttribute('data-audio-tab');
      root.querySelectorAll('[data-audio-tab]').forEach((b) => b.classList.toggle('active', b === btn));
      q('#sc-audio-seq-pane').hidden = tab !== 'seq';
      q('#sc-audio-sfx-pane').hidden = tab !== 'sfx';
      if (tab !== 'seq') stopLoop();
    };
  });

  q('#sc-seq-play').onclick = () => {
    unlockWebAudio();
    if (playing) {
      stopLoop();
    } else {
      playing = true;
      q('#sc-seq-play').classList.add('playing');
      q('#sc-seq-play').innerHTML = `${icon('stop')} <span>${esc(tr('create.audio.stop', 'Stop', '停止'))}</span>`;
      restartLoopIfPlaying();
    }
  };

  q('#sc-seq-inst').onchange = (e) => {
    song.inst = e.target.value;
    restartLoopIfPlaying();
  };
  q('#sc-seq-scale').onchange = (e) => {
    song.scale = e.target.value;
    restartLoopIfPlaying();
  };
  q('#sc-seq-theme').onchange = (e) => {
    const val = e.target.value;
    if (!val || !THEME_PRESETS[val]) return;
    song = makeDefaultSong(val);
    q('#sc-seq-inst').value = song.inst;
    q('#sc-seq-scale').value = song.scale;
    q('#sc-seq-bpm').value = String(song.bpm);
    q('#sc-seq-bpm-val').textContent = `${song.bpm} BPM`;
    e.target.value = '';
    renderGrid();
    restartLoopIfPlaying();
  };
  q('#sc-seq-bpm').oninput = (e) => {
    song.bpm = Number(e.target.value) || 112;
    q('#sc-seq-bpm-val').textContent = `${song.bpm} BPM`;
    restartLoopIfPlaying();
  };
  q('#sc-seq-clear').onclick = () => {
    song.notes = new Array(16).fill(0);
    song.drums = new Array(16).fill(0);
    renderGrid();
  };
  q('#sc-seq-random').onclick = () => {
    const r = makeRng((Date.now() & 0x7fffffff) || 17);
    for (let s = 0; s < 16; s++) {
      song.notes[s] = (s % 2 === 0 || r() > 0.45) ? (1 << Math.floor(r() * 8)) : 0;
      song.drums[s] = (s % 4 === 0 ? 1 : 0) | (s % 8 === 4 ? 2 : 0) | (s % 2 === 0 || r() > 0.6 ? 4 : 0);
    }
    renderGrid();
    restartLoopIfPlaying();
  };

  root.querySelectorAll('[data-sfx-preview]').forEach((btn) => {
    btn.onclick = () => {
      const id = btn.getAttribute('data-sfx-preview');
      if (id === 'merge') {
        player.playSfx('merge', { tier: mergePreviewTier });
        mergePreviewTier = (mergePreviewTier % 9) + 1;
      } else {
        player.playSfx(id);
      }
    };
  });

  q('#sc-seq-wav').onclick = () => {
    const wavBytes = songToWavBytes(song, { loops: 2 });
    const blob = new Blob([wavBytes], { type: 'audio/wav' });
    const safeName = ((q('#sc-seq-name').value || 'song').trim().replace(/[^a-z0-9-_]+/gi, '-') || 'song') + '.wav';
    const exporter = exportFile || getPlatform().sdk.exportFile;
    if (typeof exporter === 'function') {
      exporter(blob, safeName);
    }
    if (typeof toast === 'function') toast(tr('create.audio.exportedWav', 'WAV loop ready!', 'WAV 音频已生成！'));
  };

  q('#sc-seq-save').onclick = () => {
    stopLoop();
    const entry = {
      id: (asset && asset.id) || uid(),
      name: (q('#sc-seq-name').value || '').trim().slice(0, 60) || tr('create.audio.defaultName', 'My Chip Loop', '我的像素旋律'),
      kind: 'song',
      song: normalizeSong(song),
    };
    if (typeof onSave === 'function') {
      const ok = onSave(entry);
      if (ok === false) return;
      player.destroy();
      return;
    }
    if (project && typeof change === 'function') {
      change(() => {
        project.assets = Array.isArray(project.assets) ? project.assets : [];
        const idx = project.assets.findIndex((a) => a.id === entry.id);
        if (idx >= 0) project.assets[idx] = entry;
        else project.assets.push(entry);
        project.music = entry.id;
      }, false);
    }
    player.destroy();
    if (typeof toast === 'function') toast(tr('create.audio.savedToast', 'Saved song & set as world music!', '旋律已保存并设为世界配乐！'));
    if (typeof close === 'function') close();
  };

  const closeBtn = q('#sc-audio-close');
  if (closeBtn && typeof close === 'function') {
    closeBtn.onclick = () => {
      stopLoop();
      player.destroy();
      close();
    };
  }

  return {
    destroy() {
      paintMode = null;
      stopLoop();
      player.destroy();
      if (gridEl) {
        gridEl.onpointerdown = null;
        gridEl.onpointermove = null;
        gridEl.onpointerup = null;
        gridEl.onpointercancel = null;
      }
    },
  };
}
