// Tiny procedural sound engine. No audio files: everything is synthesized with WebAudio.

export class AudioManager {
  constructor() {
    this.ctx = null;
    this.master = null;
    this.volume = 0.65;
    this.listener = null;
    this.listenerRight = null;
    this.last = new Map();
    this.noiseBuffer = null;
    this.windStarted = false;
    this.ready = false;
  }

  init() {
    if (this.ready) {
      if (this.ctx.state === 'suspended') this.ctx.resume().catch(() => {});
      return;
    }
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    try {
      this.ctx = new AC();
    } catch {
      return;
    }
    this.master = this.ctx.createGain();
    this.master.gain.value = this.volume;
    this.master.connect(this.ctx.destination);
    this.noiseBuffer = this.makeNoise(1.2);
    this.ready = true;
    this.startWind();
    if (this.ctx.state === 'suspended') this.ctx.resume().catch(() => {});
  }

  setVolume(v) {
    this.volume = Math.max(0, Math.min(1, v));
    if (this.master) this.master.gain.setTargetAtTime(this.volume, this.ctx.currentTime, 0.03);
  }

  setListener(pos, right) {
    this.listener = pos;
    this.listenerRight = right;
  }

  makeNoise(seconds) {
    const rate = this.ctx.sampleRate;
    const len = Math.floor(rate * seconds);
    const buf = this.ctx.createBuffer(1, len, rate);
    const data = buf.getChannelData(0);
    let last = 0;
    for (let i = 0; i < len; i++) {
      const white = Math.random() * 2 - 1;
      // Slightly brown-tinted noise keeps gunshots from sounding too hissy.
      last = last * 0.35 + white * 0.65;
      data[i] = last * 0.7;
    }
    return buf;
  }

  startWind() {
    if (this.windStarted || !this.ctx) return;
    this.windStarted = true;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    src.loop = true;
    const filter = this.ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = 380;
    filter.Q.value = 0.4;
    const gain = this.ctx.createGain();
    gain.gain.value = 0.028;
    // slow, gentle wind swell
    const lfo = this.ctx.createOscillator();
    lfo.frequency.value = 0.09;
    const lfoGain = this.ctx.createGain();
    lfoGain.gain.value = 0.012;
    lfo.connect(lfoGain).connect(gain.gain);
    src.connect(filter).connect(gain).connect(this.master);
    src.start();
    lfo.start();
    this.ambient = { src, gain, filter };
  }

  panFor(pos) {
    if (!pos || !this.listener || !this.listenerRight) return 0;
    const dx = pos.x - this.listener.x;
    const dz = pos.z - this.listener.z;
    const dist = Math.hypot(dx, dz, (pos.y || 0) - this.listener.y);
    if (dist < 0.01) return 0;
    const pan = (dx * this.listenerRight.x + dz * this.listenerRight.z) / dist;
    return Math.max(-1, Math.min(1, pan));
  }

  attenuationFor(pos) {
    if (!pos || !this.listener) return { gain: 1, pan: 0 };
    const dx = pos.x - this.listener.x;
    const dy = (pos.y || 0) - this.listener.y;
    const dz = pos.z - this.listener.z;
    const dist = Math.hypot(dx, dy, dz);
    const gain = Math.max(0, 1 - dist / 70);
    return { gain: gain * gain, pan: this.panFor(pos) };
  }

  play(name, opts = {}) {
    if (!this.ready || !this.ctx) return;
    const ctx = this.ctx;
    const now = ctx.currentTime;
    const pos = opts.pos || null;
    const attr = this.attenuationFor(pos);
    if (pos && attr.gain < 0.01) return;
    const gateKey = (opts.id || '') + '|' + name;
    const minGap = SoundGap[name] ?? 0.02;
    const prev = this.last.get(gateKey) ?? -100;
    if (now - prev < minGap) return;
    this.last.set(gateKey, now);
    const vol = (opts.volume ?? 1) * (opts.farGain ?? 1) * (pos ? attr.gain : 1);
    if (vol <= 0.0005) return;
    const dest = ctx.createGain();
    dest.gain.value = vol;
    if (pos && ctx.createStereoPanner) {
      const p = ctx.createStereoPanner();
      p.pan.value = attr.pan * 0.8;
      dest.connect(p).connect(this.master);
    } else {
      dest.connect(this.master);
    }
    const t0 = now + (opts.delay || 0);
    const f = SOUNDS[name];
    if (f) f(this, dest, t0, opts);
  }

  noise(dest, t0, { duration = 0.15, gain = 0.6, filter = 'lowpass', freq = 1000, endFreq = null, q = 0.7, attack = 0.002, release = null, rate = 1 } = {}) {
    const ctx = this.ctx;
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    src.playbackRate.value = rate;
    const biquad = ctx.createBiquadFilter();
    biquad.type = filter;
    biquad.Q.value = q;
    biquad.frequency.setValueAtTime(freq, t0);
    if (endFreq) biquad.frequency.exponentialRampToValueAtTime(Math.max(30, endFreq), t0 + duration);
    const env = ctx.createGain();
    env.gain.setValueAtTime(0.0001, t0);
    env.gain.exponentialRampToValueAtTime(gain, t0 + attack);
    env.gain.exponentialRampToValueAtTime(0.0001, t0 + (release ?? duration));
    src.connect(biquad).connect(env).connect(dest);
    src.start(t0);
    src.stop(t0 + duration + 0.05);
  }

  tone(dest, t0, { freq = 440, endFreq = null, type = 'sine', duration = 0.2, gain = 0.3, attack = 0.005, release = null, vibrato = 0 } = {}) {
    const ctx = this.ctx;
    const osc = ctx.createOscillator();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, t0);
    if (endFreq) osc.frequency.exponentialRampToValueAtTime(Math.max(20, endFreq), t0 + duration);
    const env = ctx.createGain();
    env.gain.setValueAtTime(0.0001, t0);
    env.gain.exponentialRampToValueAtTime(gain, t0 + attack);
    env.gain.exponentialRampToValueAtTime(0.0001, t0 + (release ?? duration));
    if (vibrato) {
      const lfo = ctx.createOscillator();
      lfo.frequency.value = vibrato;
      const lg = ctx.createGain();
      lg.gain.value = freq * 0.02;
      lfo.connect(lg).connect(osc.frequency);
      lfo.start(t0);
      lfo.stop(t0 + duration);
    }
    osc.connect(env).connect(dest);
    osc.start(t0);
    osc.stop(t0 + duration + 0.05);
  }
}

const SoundGap = {
  pistol: 0.05, smg: 0.04, minigun: 0.055, shotgun: 0.08, rocket: 0.09, grenade: 0.1,
  sticky: 0.1, revolver: 0.1, flame: 0.07, medigun: 0.22, syringe: 0.04, melee: 0.08,
  footstep: 0.22, hurt: 0.05, hit: 0.03, explosion: 0.06, jump: 0.2, pickup: 0.08,
  sapper: 0.1, build: 0.1, capture: 0.5, flag: 0.15, uber: 0.5, death: 0.1,
};

const SOUNDS = {
  shotgun: (a, d, t) => {
    a.noise(d, t, { duration: 0.24, gain: 0.75, filter: 'lowpass', freq: 1700, endFreq: 500, q: 0.6 });
    a.noise(d, t, { duration: 0.07, gain: 0.4, filter: 'highpass', freq: 2200 });
    a.tone(d, t, { type: 'sine', freq: 120, endFreq: 45, duration: 0.16, gain: 0.38 });
  },
  pistol: (a, d, t) => {
    a.noise(d, t, { duration: 0.11, gain: 0.45, filter: 'bandpass', freq: 1700, endFreq: 700, q: 0.7 });
    a.tone(d, t, { type: 'triangle', freq: 220, endFreq: 80, duration: 0.07, gain: 0.22 });
  },
  smg: (a, d, t) => {
    a.noise(d, t, { duration: 0.075, gain: 0.32, filter: 'bandpass', freq: 1600, endFreq: 600, q: 0.8 });
    a.tone(d, t, { type: 'square', freq: 140, endFreq: 70, duration: 0.05, gain: 0.1 });
  },
  minigun: (a, d, t) => {
    a.noise(d, t, { duration: 0.09, gain: 0.38, filter: 'lowpass', freq: 1300, endFreq: 550, q: 0.9 });
    a.tone(d, t, { type: 'sawtooth', freq: 95, endFreq: 55, duration: 0.08, gain: 0.16 });
  },
  rocket: (a, d, t) => {
    a.noise(d, t, { duration: 0.42, gain: 0.55, filter: 'bandpass', freq: 380, endFreq: 1500, q: 1.2 });
    a.tone(d, t, { type: 'sawtooth', freq: 90, endFreq: 45, duration: 0.2, gain: 0.28 });
  },
  grenade: (a, d, t) => {
    a.noise(d, t, { duration: 0.14, gain: 0.5, filter: 'bandpass', freq: 500, endFreq: 220, q: 1.5 });
    a.tone(d, t, { type: 'sine', freq: 140, endFreq: 60, duration: 0.2, gain: 0.34 });
  },
  sticky: (a, d, t) => {
    a.noise(d, t, { duration: 0.18, gain: 0.35, filter: 'bandpass', freq: 250, endFreq: 800, q: 2 });
    a.tone(d, t, { type: 'triangle', freq: 170, endFreq: 70, duration: 0.14, gain: 0.24 });
  },
  revolver: (a, d, t) => {
    a.noise(d, t, { duration: 0.2, gain: 0.65, filter: 'lowpass', freq: 1450, endFreq: 400, q: 0.7 });
    a.tone(d, t, { type: 'sine', freq: 150, endFreq: 50, duration: 0.15, gain: 0.35 });
  },
  syringe: (a, d, t) => {
    a.tone(d, t, { type: 'triangle', freq: 650, endFreq: 260, duration: 0.07, gain: 0.18 });
    a.noise(d, t, { duration: 0.05, gain: 0.15, filter: 'highpass', freq: 1800 });
  },
  flame: (a, d, t) => {
    a.noise(d, t, { duration: 0.24, gain: 0.28, filter: 'bandpass', freq: 480, endFreq: 640, q: 0.6 });
  },
  sniper: (a, d, t) => {
    a.noise(d, t, { duration: 0.36, gain: 0.9, filter: 'bandpass', freq: 1300, endFreq: 260, q: 0.9 });
    a.noise(d, t, { duration: 0.07, gain: 0.45, filter: 'highpass', freq: 2400 });
    a.tone(d, t, { type: 'sine', freq: 95, endFreq: 38, duration: 0.28, gain: 0.45 });
  },
  medigun: (a, d, t) => {
    a.tone(d, t, { type: 'sine', freq: 540, endFreq: 600, duration: 0.2, gain: 0.06 });
    a.tone(d, t, { type: 'sine', freq: 810, endFreq: 900, duration: 0.2, gain: 0.035 });
  },
  melee: (a, d, t) => {
    a.noise(d, t, { duration: 0.17, gain: 0.3, filter: 'bandpass', freq: 620, endFreq: 200, q: 1.4 });
    a.tone(d, t, { type: 'triangle', freq: 110, endFreq: 55, duration: 0.11, gain: 0.2 });
  },
  explosion: (a, d, t) => {
    a.noise(d, t, { duration: 0.75, gain: 0.95, filter: 'lowpass', freq: 900, endFreq: 170, q: 0.8 });
    a.noise(d, t, { duration: 0.2, gain: 0.5, filter: 'highpass', freq: 900 });
    a.tone(d, t, { type: 'sine', freq: 82, endFreq: 31, duration: 0.5, gain: 0.55 });
  },
  hit: (a, d, t) => {
    a.tone(d, t, { type: 'triangle', freq: 800, endFreq: 1200, duration: 0.045, gain: 0.2 });
    a.noise(d, t, { duration: 0.04, gain: 0.18, filter: 'highpass', freq: 2600 });
  },
  crit: (a, d, t) => {
    a.tone(d, t, { type: 'square', freq: 1200, endFreq: 1700, duration: 0.1, gain: 0.18 });
    a.tone(d, t, { type: 'triangle', freq: 1700, endFreq: 900, duration: 0.2, gain: 0.12, });
  },
  hurt: (a, d, t) => {
    a.tone(d, t, { type: 'sawtooth', freq: 150, endFreq: 70, duration: 0.16, gain: 0.28 });
    a.noise(d, t, { duration: 0.12, gain: 0.25, filter: 'lowpass', freq: 650 });
  },
  death: (a, d, t) => {
    a.tone(d, t, { type: 'sawtooth', freq: 240, endFreq: 45, duration: 0.6, gain: 0.3 });
    a.noise(d, t, { duration: 0.25, gain: 0.25, filter: 'lowpass', freq: 500 });
  },
  jump: (a, d, t) => {
    a.tone(d, t, { type: 'sine', freq: 210, endFreq: 400, duration: 0.11, gain: 0.15 });
  },
  footstep: (a, d, t) => {
    a.noise(d, t, { duration: 0.085, gain: 0.22, filter: 'lowpass', freq: 260, endFreq: 110, q: 0.8 });
  },
  pickup: (a, d, t) => {
    a.tone(d, t, { type: 'triangle', freq: 620, endFreq: 880, duration: 0.14, gain: 0.3 });
    a.tone(d, t + 0.1, { type: 'triangle', freq: 880, endFreq: 1250, duration: 0.18, gain: 0.25 });
  },
  sapper: (a, d, t) => {
    a.tone(d, t, { type: 'square', freq: 900, endFreq: 420, duration: 0.16, gain: 0.12 });
    a.noise(d, t, { duration: 0.1, gain: 0.14, filter: 'highpass', freq: 2200 });
  },
  build: (a, d, t) => {
    a.tone(d, t, { type: 'triangle', freq: 190, endFreq: 100, duration: 0.14, gain: 0.32 });
    a.noise(d, t, { duration: 0.09, gain: 0.25, filter: 'bandpass', freq: 900, q: 1.2 });
  },
  capture: (a, d, t) => {
    const notes = [392, 523, 659, 784];
    notes.forEach((f, i) => a.tone(d, t + i * 0.11, { type: 'triangle', freq: f, duration: 0.28, gain: 0.25 }));
    a.noise(d, t, { duration: 0.6, gain: 0.18, filter: 'highpass', freq: 3000 });
  },
  flag: (a, d, t) => {
    a.tone(d, t, { type: 'triangle', freq: 700, endFreq: 980, duration: 0.12, gain: 0.25 });
    a.tone(d, t + 0.1, { type: 'triangle', freq: 980, duration: 0.22, gain: 0.2 });
  },
  uber: (a, d, t) => {
    a.tone(d, t, { type: 'sawtooth', freq: 130, endFreq: 1100, duration: 1.1, gain: 0.18 });
    a.tone(d, t, { type: 'triangle', freq: 400, endFreq: 1600, duration: 1.0, gain: 0.12 });
    a.noise(d, t, { duration: 0.8, gain: 0.16, filter: 'highpass', freq: 3200 });
  },
  teleport: (a, d, t) => {
    a.tone(d, t, { type: 'sine', freq: 280, endFreq: 1400, duration: 0.22, gain: 0.25 });
    a.noise(d, t, { duration: 0.24, gain: 0.2, filter: 'bandpass', freq: 1800, q: 0.8 });
  },
  jump: (a, d, t) => {
    a.tone(d, t, { type: 'sine', freq: 250, endFreq: 420, duration: 0.1, gain: 0.13 });
  },
  victory: (a, d, t) => {
    const notes = [392, 523, 659, 784, 1047];
    notes.forEach((f, i) => a.tone(d, t + i * 0.15, { type: 'triangle', freq: f, duration: 0.5, gain: 0.26 }));
  },
  defeat: (a, d, t) => {
    const notes = [440, 349, 294, 196];
    notes.forEach((f, i) => a.tone(d, t + i * 0.18, { type: 'triangle', freq: f, duration: 0.55, gain: 0.24 }));
  },
  click: (a, d, t) => {
    a.tone(d, t, { type: 'triangle', freq: 520, endFreq: 760, duration: 0.06, gain: 0.1 });
  },
};
