// Every sound is synthesised with WebAudio: no audio files, no microphone.

export class Sound {
  constructor() {
    this.ctx = null;
    this.muted = false;
    this.crowdGain = null;
  }

  unlock() {
    if (this.ctx) return;
    const C = window.AudioContext || window.webkitAudioContext;
    this.ctx = new C();
    this.master = this.ctx.createGain();
    this.master.gain.value = this.muted ? 0 : 0.8;
    this.master.connect(this.ctx.destination);
    this.startAmbience();
  }

  setMuted(m) {
    this.muted = m;
    if (this.master) this.master.gain.setTargetAtTime(m ? 0 : 0.8, this.ctx.currentTime, 0.05);
  }

  noiseBuffer(seconds = 2) {
    const b = this.ctx.createBuffer(1, this.ctx.sampleRate * seconds, this.ctx.sampleRate);
    const d = b.getChannelData(0);
    let last = 0;
    for (let i = 0; i < d.length; i++) { const w = Math.random() * 2 - 1; last = (last + 0.02 * w) / 1.02; d[i] = last * 3.5; } // brown-ish
    return b;
  }

  startAmbience() {
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer(4); src.loop = true;
    const bp = this.ctx.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = 500; bp.Q.value = 0.7;
    this.crowdGain = this.ctx.createGain(); this.crowdGain.gain.value = 0.02;
    src.connect(bp).connect(this.crowdGain).connect(this.master);
    src.start();
  }

  setCrowd(n) {
    if (!this.crowdGain) return;
    this.crowdGain.gain.setTargetAtTime(0.02 + Math.min(28, n) * 0.006, this.ctx.currentTime, 0.8);
  }

  tone(freq, dur, { type = 'sine', gain = 0.2, at = 0, glide = null } = {}) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime + at;
    const o = this.ctx.createOscillator(); o.type = type; o.frequency.setValueAtTime(freq, t);
    if (glide) o.frequency.exponentialRampToValueAtTime(glide, t + dur);
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(gain, t + 0.01);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g).connect(this.master); o.start(t); o.stop(t + dur + 0.05);
  }

  burst(dur, { freq = 2000, q = 1, gain = 0.3, type = 'highpass', at = 0 } = {}) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime + at;
    const s = this.ctx.createBufferSource(); s.buffer = this.noiseBuffer(1);
    const f = this.ctx.createBiquadFilter(); f.type = type; f.frequency.value = freq; f.Q.value = q;
    const g = this.ctx.createGain(); g.gain.setValueAtTime(gain, t); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    s.connect(f).connect(g).connect(this.master); s.start(t); s.stop(t + dur + 0.05);
  }

  coin() { this.tone(2400, 0.18, { gain: 0.08 }); this.tone(3600, 0.25, { gain: 0.05, at: 0.03 }); this.tone(5100, 0.12, { gain: 0.03, at: 0.06 }); }
  crack() { this.burst(0.35, { freq: 1800, gain: 0.5 }); this.tone(90, 0.4, { gain: 0.35, glide: 40 }); this.burst(0.15, { freq: 5000, gain: 0.2, at: 0.08 }); }
  shutter() { this.burst(0.05, { freq: 3000, gain: 0.4 }); this.burst(0.06, { freq: 2500, gain: 0.3, at: 0.09 }); this.tone(5800, 0.4, { gain: 0.03, at: 0.1, glide: 7000 }); }
  coo() { this.tone(420, 0.25, { gain: 0.07, glide: 340 }); this.tone(380, 0.35, { gain: 0.06, at: 0.3, glide: 300 }); }
  flap() { for (let i = 0; i < 5; i++) this.burst(0.06, { freq: 800, type: 'bandpass', q: 0.8, gain: 0.12, at: i * 0.07 }); }
  drum() { this.tone(140, 0.5, { gain: 0.6, glide: 45 }); this.burst(0.12, { freq: 1200, type: 'lowpass', gain: 0.4 }); }
  drumLoop(beats = 8, bpm = 132) { for (let i = 0; i < beats; i++) { const at = (i * 60) / bpm; this.tone(i % 2 ? 220 : 120, 0.18, { gain: 0.18, at, glide: 60 }); } }
  held() { this.tone(660, 0.6, { gain: 0.05 }); this.tone(990, 0.8, { gain: 0.03, at: 0.08 }); }
  /** A crowd 'ooh': two soft voices sliding up, for a murmur. */
  murmur() { this.tone(260, 0.5, { type: 'triangle', gain: 0.035, glide: 330 }); this.tone(330, 0.55, { type: 'triangle', gain: 0.025, at: 0.05, glide: 400 }); this.burst(0.4, { freq: 900, type: 'bandpass', q: 0.6, gain: 0.04 }); }
  heartbeat(gain = 0.25) { this.tone(58, 0.16, { gain, glide: 42 }); this.tone(52, 0.18, { gain: gain * 0.8, at: 0.2, glide: 38 }); }
  cheer() { this.applause(1.6); [392, 523, 659].forEach((f, i) => this.tone(f, 0.5, { type: 'triangle', gain: 0.04, at: i * 0.07 })); }
  groan() { this.tone(300, 0.7, { type: 'triangle', gain: 0.05, glide: 180 }); this.tone(240, 0.8, { type: 'triangle', gain: 0.04, at: 0.05, glide: 150 }); }
  sting() { [196, 247, 294, 392].forEach((f, i) => this.tone(f, 0.9, { type: 'sawtooth', gain: 0.025, at: i * 0.09 })); this.drum(); }
  tick(hi = false) { this.tone(hi ? 1320 : 990, 0.07, { gain: 0.07 }); }
  whoosh() { this.burst(0.35, { freq: 600, type: 'bandpass', q: 0.7, gain: 0.12 }); }
  laugh() { for (let i = 0; i < 4; i++) this.tone(520 - i * 30, 0.09, { type: 'triangle', gain: 0.05, at: i * 0.12 }); }
  applause(sec = 3) { for (let i = 0; i < sec * 25; i++) this.burst(0.04, { freq: 1500 + Math.random() * 3000, type: 'bandpass', q: 2, gain: 0.05 + Math.random() * 0.08, at: Math.random() * sec }); }
  chime() { [523, 659, 784].forEach((f, i) => this.tone(f, 1.2, { gain: 0.05, at: i * 0.12 })); }
}
