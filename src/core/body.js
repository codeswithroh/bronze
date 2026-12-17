// Body: rolling state built from SmartSpectra packets, plus the personal
// baseline taken while the patina sets. Every threshold the referee uses is
// relative to *your* baseline, never a population number.

import { faceGeometry, headPose } from './signals.js';

export const median = (xs) => {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};
export const quantile = (xs, q) => {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  const i = Math.min(s.length - 1, Math.max(0, Math.round(q * (s.length - 1))));
  return s[i];
};
const std = (xs) => {
  if (xs.length < 2) return 0;
  const m = xs.reduce((a, b) => a + b, 0) / xs.length;
  return Math.sqrt(xs.reduce((a, b) => a + (b - m) ** 2, 0) / (xs.length - 1));
};
const clamp01 = (x) => Math.max(0, Math.min(1, x));

export const RULES = Object.freeze({
  pulseBandBpm: 5,          // calm band above baseline: max(5 bpm, 7%)
  pulseBandPct: 7,
  pulseMaxAgeMs: 6000,      // an older pulse reading counts as no reading
  pulseRangeBpm: [40, 110], // SDK model-card valid range
  smileFloor: 55,           // HAPPY confidence that always counts as a smile...
  smileOverBaseline: 35,    // ...or this far above your resting p90, whichever is higher
  smileHoldMs: 350,
  motionFloorIod: 0.22,     // head shift, in eye-widths, that always counts as moving
  motionNoiseMult: 3,
  motionCapIod: 0.6,        // a fidgety casting can't buy a line looser than this
  motionHoldMs: 250,
  flinchMult: 1.5,          // a jerk this far past your line...
  flinchHoldMs: 60,         // ...counts almost at once (two camera frames, so one bad reading can't)
  motionTauMs: 2500,
  motionGapMs: 2000,        // landmarks missing this long: the next one is a new starting point
  rotTauMs: 6000,           // how fast a new head angle becomes the new normal
  // turning, nodding and tilting count too, converted to eye-width equivalents:
  // ~10° of tilt or ~15° of turn crosses the default line
  rollToIod: 1.8, yawToIod: 0.9, pitchToIod: 0.9,
  talkHoldMs: 700,
  breathHoldRatio: 0.3,     // chest-trace swing below 30% of your normal...
  breathHoldWindowMs: 10000,
  calibrationMinPulse: 8,   // stable readings needed for a pulse baseline
});

export class Body {
  constructor(rules = RULES) {
    this.rules = rules;
    this.latestT = null;
    this.pulse = null;        // latest pulse sample
    this.breathRate = null;
    this.chest = [];          // last ~30 s of chest trace
    this.blink = [];          // last ~10 s
    this.talk = [];
    this.expression = [];
    this.face = null;         // latest face geometry
    this.faceT = null;
    this.noseEma = null;
    this.motion = [];         // {t, d} displacement in eye-widths
    this.baseline = null;
    this.cal = null;
  }

  // ---- ingest ---------------------------------------------------------------
  ingest(flat) {
    const bump = (t) => { if (t != null && (this.latestT == null || t > this.latestT)) this.latestT = t; };
    const keep = (arr, ms) => {
      if (this.latestT == null) return arr;
      const cut = this.latestT - ms;
      let i = 0;
      while (i < arr.length && arr[i].t < cut) i++;
      return i ? arr.slice(i) : arr;
    };
    for (const s of flat.pulse) {
      bump(s.t);
      const [lo, hi] = this.rules.pulseRangeBpm;
      if (s.bpm >= lo && s.bpm <= hi) this.pulse = s;
      if (this.cal && s.stable && s.bpm >= lo && s.bpm <= hi) this.cal.pulse.push(s.bpm);
    }
    for (const s of flat.breathRate) {
      bump(s.t);
      this.breathRate = s;
      if (this.cal && s.stable) this.cal.breath.push(s.bpm);
    }
    for (const s of flat.chest) { bump(s.t); this.chest.push(s); }
    for (const s of flat.blink) { bump(s.t); this.blink.push(s); }
    for (const s of flat.talk) { bump(s.t); this.talk.push(s); }
    for (const s of flat.expression) {
      bump(s.t);
      this.expression.push(s);
      if (this.cal && s.stable) this.cal.happy.push(s.happy);
    }
    for (const l of flat.landmarks) {
      bump(l.t);
      const g = faceGeometry(l.pts);
      if (!g) continue;
      this.face = g;
      this.faceT = l.t;
      const pose = headPose(g);
      // After a gap (face lost, then found) start afresh: where you sat before says nothing about now.
      if (!this.noseEma || l.reset || l.t - this.noseEma.t > this.rules.motionGapMs) {
        this.noseEma = { x: g.nose.x, y: g.nose.y, t: l.t };
        this.poseEma = { ...pose };
        continue;
      }
      const dt = Math.max(0, l.t - this.noseEma.t);
      const a = 1 - Math.exp(-dt / this.rules.motionTauMs);
      const shift = Math.hypot(g.nose.x - this.noseEma.x, g.nose.y - this.noseEma.y) / g.iod;
      const R = this.rules, pe = this.poseEma;
      const turn = Math.max(Math.abs(pose.roll - pe.roll) * R.rollToIod, Math.abs(pose.yaw - pe.yaw) * R.yawToIod, Math.abs(pose.pitch - pe.pitch) * R.pitchToIod);
      const d = Math.max(shift, turn);
      const ar = 1 - Math.exp(-dt / R.rotTauMs);
      for (const k of ['yaw', 'pitch', 'roll']) pe[k] += ar * (pose[k] - pe[k]);
      this.motion.push({ t: l.t, d });
      if (this.cal) this.cal.motion.push(d);
      this.noseEma = { x: this.noseEma.x + a * (g.nose.x - this.noseEma.x), y: this.noseEma.y + a * (g.nose.y - this.noseEma.y), t: l.t };
    }
    this.chest = keep(this.chest, 30000);
    this.blink = keep(this.blink, 10000);
    this.talk = keep(this.talk, 10000);
    this.expression = keep(this.expression, 10000);
    this.motion = keep(this.motion, 10000);
  }

  // ---- calibration (the patina) --------------------------------------------
  startCalibration() {
    this.cal = { pulse: [], breath: [], happy: [], motion: [], startT: this.latestT };
  }

  /** Progress of each baseline, 0..1, for the patina screen. */
  calibrationProgress() {
    const c = this.cal;
    if (!c) return { pulse: 0, face: 0, breath: 0 };
    return {
      pulse: clamp01(c.pulse.length / this.rules.calibrationMinPulse),
      face: clamp01(Math.min(c.happy.length, c.motion.length) / 40),
      breath: clamp01(c.breath.length / 3),
    };
  }

  finishCalibration() {
    const c = this.cal || { pulse: [], breath: [], happy: [], motion: [] };
    const pulse = c.pulse.length >= this.rules.calibrationMinPulse ? median(c.pulse) : null;
    const breath = c.breath.length ? median(c.breath) : null;
    const happyP90 = c.happy.length ? quantile(c.happy, 0.9) : 0;
    const motionP95 = c.motion.length ? quantile(c.motion, 0.95) : 0;
    // Typical chest swing: std of the trace over the calibration window.
    const chestVals = this.chest.filter((s) => c.startT == null || s.t >= c.startT).map((s) => s.v);
    const chestStd = chestVals.length > 30 ? std(chestVals) : null;
    this.baseline = {
      pulse, breath, happyP90, motionP95, chestStd,
      pulseReadings: c.pulse.length, breathReadings: c.breath.length,
    };
    this.cal = null;
    return this.baseline;
  }

  // ---- thresholds -----------------------------------------------------------
  smileLimit() {
    const b = this.baseline?.happyP90 ?? 0;
    return Math.min(90, Math.max(this.rules.smileFloor, b + this.rules.smileOverBaseline));
  }
  motionLimit() {
    const n = this.baseline?.motionP95 ?? 0;
    return Math.max(this.rules.motionFloorIod, Math.min(this.rules.motionCapIod, n * this.rules.motionNoiseMult));
  }
  pulseBand() {
    const b = this.baseline?.pulse;
    if (b == null) return null;
    return b + Math.max(this.rules.pulseBandBpm, (b * this.rules.pulseBandPct) / 100);
  }

  // ---- live readings --------------------------------------------------------
  freshPulse() {
    if (!this.pulse || this.latestT == null) return null;
    if (this.latestT - this.pulse.t > this.rules.pulseMaxAgeMs) return null;
    return this.pulse.stable ? this.pulse : null;
  }

  isTalking(windowMs = 800) {
    if (this.latestT == null) return false;
    return this.talk.some((s) => s.on && s.t >= this.latestT - windowMs);
  }

  /** Is the chest trace nearly flat (breath held) over the last window? */
  breathHeld() {
    const ref = this.baseline?.chestStd;
    if (!ref || this.latestT == null) return { known: false, held: false, ratio: null };
    const w = this.chest.filter((s) => s.t >= this.latestT - this.rules.breathHoldWindowMs);
    if (w.length < 30 || (w.at(-1).t - w[0].t) < this.rules.breathHoldWindowMs * 0.8) return { known: false, held: false, ratio: null };
    if (!w.some((s) => s.stable)) return { known: false, held: false, ratio: null };
    if (this.isTalking(this.rules.breathHoldWindowMs)) return { known: false, held: false, ratio: null };
    const ratio = std(w.map((s) => s.v)) / ref;
    return { known: true, held: ratio < this.rules.breathHoldRatio, ratio };
  }

  /**
   * Calm, 0..1, and what it was made of. Components that have no trustworthy
   * reading are left out rather than guessed.
   */
  calm() {
    const parts = {};
    const p = this.freshPulse();
    const band = this.pulseBand();
    if (p && band != null) {
      const over = p.bpm - band;
      const span = band - this.baseline.pulse;
      parts.pulse = over <= 0 ? 1 : clamp01(1 - over / (2 * span));
    }
    const br = this.breathRate;
    if (br && br.stable && this.baseline?.breath != null && this.latestT - br.t < 8000) {
      const over = br.bpm - (this.baseline.breath + 1);
      parts.breath = over <= 0 ? 1 : clamp01(1 - over / 7);
    }
    const recent = this.motion.filter((s) => this.latestT != null && s.t >= this.latestT - 2000);
    if (recent.length) {
      const m = Math.max(...recent.map((s) => s.d));
      parts.still = clamp01(1 - m / (this.motionLimit() * 1.5));
    }
    const w = { pulse: 0.45, breath: 0.25, still: 0.3 };
    let num = 0, den = 0;
    for (const k of Object.keys(parts)) { num += parts[k] * w[k]; den += w[k]; }
    return { value: den ? num / den : null, parts };
  }

  // ---- windows: did something happen since signal-time t0? ------------------
  /** Longest run of samples matching `pred`, in ms, since t0. */
  static longestRun(samples, t0, pred) {
    let best = 0, start = null, peak = null;
    for (const s of samples) {
      if (s.t < t0) continue;
      if (pred(s)) {
        if (start == null) start = s.t;
        best = Math.max(best, s.t - start);
        peak = s;
      } else {
        start = null;
      }
    }
    return { ms: best, last: peak };
  }

  smiledSince(t0) {
    const limit = this.smileLimit();
    const xs = this.expression.filter((s) => s.t >= t0 && s.stable);
    const peak = xs.reduce((m, s) => Math.max(m, s.happy), 0);
    const run = Body.longestRun(xs, t0, (s) => s.happy >= limit);
    // A single over-the-line sample on its own isn't a smile; two in a row is.
    const overCount = xs.filter((s) => s.happy >= limit).length;
    const cracked = run.ms >= this.rules.smileHoldMs || (overCount >= 2 && run.ms > 0);
    return { cracked, peak, limit, samples: xs.length };
  }

  /**
   * What the crowd can see right now (last windowMs): how far over your lines
   * your head, smile and voice are. 0 = within the line; 1 = twice the line.
   */
  tells(windowMs = 500) {
    if (this.latestT == null) return { motion: 0, smile: 0, talk: 0 };
    const t0 = this.latestT - windowMs;
    const m = this.motion.reduce((a, s) => (s.t >= t0 ? Math.max(a, s.d) : a), 0);
    const h = this.expression.reduce((a, s) => (s.t >= t0 && s.stable ? Math.max(a, s.happy) : a), 0);
    const talk = this.talk.some((s) => s.t >= t0 && s.on);
    const over = (v, lim) => (v > lim ? Math.min(1, (v - lim) / lim) + 0.15 : 0);
    return { motion: over(m, this.motionLimit()), smile: over(h, this.smileLimit()), talk: talk ? 0.6 : 0, rawMotion: m };
  }

  movedSince(t0) {
    const limit = this.motionLimit();
    const xs = this.motion.filter((s) => s.t >= t0);
    const peak = xs.reduce((m, s) => Math.max(m, s.d), 0);
    const run = Body.longestRun(xs, t0, (s) => s.d >= limit);
    const jerk = Body.longestRun(xs, t0, (s) => s.d >= limit * this.rules.flinchMult);
    return { cracked: run.ms >= this.rules.motionHoldMs || jerk.ms >= this.rules.flinchHoldMs, peak, limit, samples: xs.length };
  }

  talkedSince(t0) {
    const xs = this.talk.filter((s) => s.t >= t0);
    const run = Body.longestRun(xs, t0, (s) => s.on);
    return { cracked: run.ms >= this.rules.talkHoldMs, ms: run.ms, samples: xs.length };
  }

  blinkedSince(t0) {
    const xs = this.blink.filter((s) => s.t >= t0);
    return { blinked: xs.some((s) => s.on), samples: xs.length };
  }
}
