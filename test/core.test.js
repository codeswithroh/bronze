import { test } from 'node:test';
import assert from 'node:assert/strict';
import { flattenMetrics, toMs, Expr } from '../src/core/signals.js';
import { Body } from '../src/core/body.js';
import { Show, planShow, rng, ENCOUNTERS, MAX_CRACKS } from '../src/core/show.js';

// --- helpers: build decoded-Metrics-shaped payloads --------------------------
const us = (ms) => ms * 1000;
function face(ms, { nose = [640, 360], happy = 5, talk = false, blink = false, stable = true, tilt = 0 } = {}) {
  const pts = Array.from({ length: 478 }, () => ({ x: 640, y: 360 }));
  pts[1] = { x: nose[0], y: nose[1] };
  // eyes, rotated about the nose by `tilt` radians (a head tilt barely moves the nose)
  const c = Math.cos(tilt), sn = Math.sin(tilt);
  const rot = (dx, dy) => ({ x: nose[0] + dx * c - dy * sn, y: nose[1] + dx * sn + dy * c });
  pts[33] = rot(-60, -40);
  pts[263] = rot(60, -40);
  pts[10] = { x: nose[0], y: nose[1] - 120 };
  pts[152] = { x: nose[0], y: nose[1] + 110 };
  return {
    face: {
      landmarks: [{ value: pts, stable, reset: false, timestamp: us(ms) }],
      expression: [{ stable, timestamp: us(ms), scores: [{ type: Expr.HAPPY, confidence: happy }, { type: Expr.NEUTRAL, confidence: 100 - happy }] }],
      talking: [{ detected: talk, stable, timestamp: us(ms) }],
      blinking: [{ detected: blink, stable, timestamp: us(ms) }],
    },
  };
}
const pulse = (ms, bpm, stable = true) => ({ cardio: { pulseRate: [{ value: bpm, stable, confidence: 80, timestamp: us(ms) }] } });
const chest = (ms, v) => ({ breathing: { upperTrace: [{ value: v, stable: true, timestamp: us(ms) }] } });
const breath = (ms, bpm) => ({ breathing: { rate: [{ value: bpm, stable: true, confidence: 60, timestamp: us(ms) }] } });

function feed(body, payload) { body.ingest(flattenMetrics(payload)); }

/** 60 s of a calm, still, breathing person at 10 Hz. */
function calibrate(body, { bpm = 70, br = 12 } = {}) {
  body.startCalibration();
  for (let ms = 0; ms <= 60000; ms += 100) {
    feed(body, face(ms, { nose: [640 + Math.sin(ms / 900) * 2, 360], happy: 4 + (ms % 7) }));
    feed(body, chest(ms, Math.sin((2 * Math.PI * ms) / 5000)));
    if (ms % 1000 === 0) feed(body, pulse(ms, bpm + Math.sin(ms / 7000)));
    if (ms % 5000 === 0 && ms >= 30000) feed(body, breath(ms, br));
  }
  return body.finishCalibration();
}

// --- signals -----------------------------------------------------------------
test('toMs handles numbers, strings and Long-like objects', () => {
  assert.equal(toMs(5000), 5);
  assert.equal(toMs('5000'), 5);
  assert.equal(toMs({ toNumber: () => 7000 }), 7);
  assert.equal(toMs({ low: 1000, high: 0 }), 1);
  assert.equal(toMs(null), null);
});

test('flattenMetrics reads every signal the game uses', () => {
  const f = flattenMetrics({ ...face(1000, { happy: 70, talk: true }), ...pulse(1000, 72) });
  assert.equal(f.expression[0].happy, 70);
  assert.equal(f.talk[0].on, true);
  assert.equal(f.pulse[0].bpm, 72);
  assert.equal(f.landmarks[0].pts.length, 478);
});

test('flattenMetrics tolerates empty and raw-buffer payloads', () => {
  assert.deepEqual(flattenMetrics(null).pulse, []);
  assert.deepEqual(flattenMetrics({}).expression, []);
});

// --- body / baseline ------------------------------------------------------------
test('baseline uses the median of stable pulse readings and your resting smile', () => {
  const b = new Body();
  const base = calibrate(b, { bpm: 70 });
  assert.ok(Math.abs(base.pulse - 70) < 1.5, `pulse baseline ${base.pulse}`);
  assert.ok(base.happyP90 < 15);
  assert.equal(b.smileLimit(), 55); // resting smile is low, so the floor applies
  assert.ok(base.chestStd > 0.5);
});

test('no pulse baseline without enough stable readings (honest fallback)', () => {
  const b = new Body();
  b.startCalibration();
  for (let ms = 0; ms < 20000; ms += 1000) feed(b, pulse(ms, 70, false));
  assert.equal(b.finishCalibration().pulse, null);
  assert.equal(b.pulseBand(), null);
  assert.equal(b.calm().parts.pulse, undefined);
});

test('a held smile cracks; a flicker does not', () => {
  const b = new Body(); calibrate(b);
  const t0 = 61000;
  feed(b, face(t0, { happy: 80 }));
  for (let ms = t0 + 100; ms < t0 + 1000; ms += 100) feed(b, face(ms, { happy: 8 }));
  assert.equal(b.smiledSince(t0).cracked, false, 'one frame is a flicker');
  const t1 = 63000;
  for (let ms = t1; ms < t1 + 800; ms += 100) feed(b, face(ms, { happy: 85 }));
  const r = b.smiledSince(t1);
  assert.equal(r.cracked, true);
  assert.equal(r.peak, 85);
});

test('unstable expression frames never count', () => {
  const b = new Body(); calibrate(b);
  const t0 = 61000;
  for (let ms = t0; ms < t0 + 1000; ms += 100) feed(b, face(ms, { happy: 95, stable: false }));
  assert.equal(b.smiledSince(t0).cracked, false);
});

test('a head jerk cracks, normal sway does not', () => {
  const b = new Body(); calibrate(b);
  const t0 = 61000;
  for (let ms = t0; ms < t0 + 2000; ms += 100) feed(b, face(ms, { nose: [640 + Math.sin(ms / 900) * 2, 360] }));
  assert.equal(b.movedSince(t0).cracked, false);
  const t1 = 64000;
  for (let ms = t1; ms < t1 + 600; ms += 50) feed(b, face(ms, { nose: [700, 380] }));
  assert.equal(b.movedSince(t1).cracked, true);
});

test('coming back somewhere else after the face was lost is not a flinch', () => {
  const b = new Body();
  for (let t = 0; t <= 3000; t += 33) feed(b, face(t, { nose: [640, 330] }));
  // the camera loses you for four seconds and finds you a whole face to the left
  for (let t = 7000; t <= 9000; t += 33) feed(b, face(t, { nose: [420, 330] }));
  assert.equal(b.movedSince(6500).cracked, false);
});

test('a head tilt cracks even though the nose barely moves', () => {
  const b = new Body(); calibrate(b);
  const t1 = 62000;
  for (let ms = t1; ms < t1 + 800; ms += 50) feed(b, face(ms, { tilt: 0.3 }));
  const r = b.movedSince(t1);
  assert.equal(r.cracked, true);
});

test('talking for most of a second cracks', () => {
  const b = new Body(); calibrate(b);
  const t0 = 61000;
  for (let ms = t0; ms < t0 + 1200; ms += 100) feed(b, face(ms, { talk: true }));
  assert.equal(b.talkedSince(t0).cracked, true);
});

test('a flat chest trace reads as a held breath', () => {
  const b = new Body(); calibrate(b);
  for (let ms = 61000; ms < 75000; ms += 100) { feed(b, chest(ms, 0.01 * Math.sin(ms))); feed(b, face(ms)); }
  const h = b.breathHeld();
  assert.equal(h.known, true);
  assert.equal(h.held, true);
});

test('calm drops when pulse climbs above your band', () => {
  const b = new Body(); calibrate(b, { bpm: 70 });
  feed(b, pulse(61000, 70)); feed(b, face(61000));
  const calmAtRest = b.calm().parts.pulse;
  feed(b, pulse(62000, 90)); feed(b, face(62000));
  const calmRaised = b.calm().parts.pulse;
  assert.equal(calmAtRest, 1);
  assert.ok(calmRaised < 0.5, `calm at 90 bpm ${calmRaised}`);
});

test('stale pulse readings are ignored', () => {
  const b = new Body(); calibrate(b);
  feed(b, pulse(61000, 70));
  feed(b, face(70000));
  assert.equal(b.freshPulse(), null);
});

// --- show ------------------------------------------------------------------------
test('plan opens quietly and never repeats a visitor back-to-back', () => {
  for (let s = 1; s < 50; s++) {
    const p = planShow(rng(s));
    assert.equal(p[0], 'admirers');
    for (let i = 1; i < p.length; i++) assert.ok(p[i] in ENCOUNTERS);
    for (let i = 2; i < p.length; i++) assert.notEqual(p[i], p[i - 1], `seed ${s}: ${p}`);
  }
});

/** Run a whole show against a simulated person. misbehave(key, phase) -> overrides. */
function runShow({ seed = 7, misbehave = () => ({}) } = {}) {
  const b = new Body(); calibrate(b);
  const events = [];
  let current = { key: null, phase: null };
  const show = new Show({ seed, emit: (type, p) => {
    events.push({ type, ...p });
    if (type === 'phase') current = { key: p.key, phase: p.phase };
    if (type === 'leave') current = { key: null, phase: null };
  } });
  show.start();
  let t = 61000;
  while (show.state === 'show' && t < 61000 + 400000) {
    const o = misbehave(current.key, current.phase) || {};
    feed(b, face(t, { nose: o.nose || [640 + Math.sin(t / 900) * 2, 360], happy: o.happy ?? 6, talk: !!o.talk, blink: !!o.blink }));
    feed(b, chest(t, Math.sin((2 * Math.PI * t) / 5000)));
    if (t % 1000 === 0) feed(b, pulse(t, 70));
    show.tick(100, b, true);
    t += 100;
  }
  return { show, events };
}

test('a perfect statue finishes the show with no cracks and some tips', () => {
  const { show, events } = runShow();
  assert.equal(show.state, 'over');
  assert.equal(show.cracks.length, 0);
  assert.ok(show.tips > 0);
  assert.equal(events.at(-1).reason, 'curtain');
  assert.ok(show.notes.some((n) => n.verdict === 'held'));
});

test('smiling at every punchline crumbles the statue', () => {
  const { show, events } = runShow({
    seed: 3,
    misbehave: (key, phase) => (phase === 'punchline' ? { happy: 90 } : phase === 'perch' ? { nose: [720, 400] } : phase === 'ask' ? { talk: true } : {}),
  });
  assert.equal(show.cracks.length, MAX_CRACKS);
  assert.equal(events.at(-1).reason, 'crumbled');
});

test('blinking for the photo costs tips, not a crack', () => {
  const { show } = runShow({ seed: 11, misbehave: (key, phase) => (phase === 'flash' ? { blink: true } : {}) });
  assert.equal(show.cracks.length, 0);
  assert.ok(show.notes.some((n) => n.verdict === 'blinked'));
});

test('the show pauses (and the clock stops) while the face is not measurable', () => {
  const b = new Body(); calibrate(b);
  const show = new Show({ seed: 1 });
  show.start();
  show.tick(1000, b, true);
  const before = show.elapsed;
  for (let i = 0; i < 50; i++) show.tick(100, b, false);
  assert.equal(show.elapsed, before);
  assert.equal(show.paused, true);
});

test('windows with no stable readings are marked unseen, never penalised', () => {
  const b = new Body(); calibrate(b);
  const show = new Show({ seed: 5 });
  show.plan = ['joker'];
  show.gapLeft = 0;
  show.start();
  // feed nothing but chest + pulse: no face samples at all
  let t = 61000;
  while (show.state === 'show' && t < 61000 + 200000) {
    feed(b, chest(t, Math.sin(t / 800)));
    if (t % 1000 === 0) feed(b, pulse(t, 70));
    show.tick(100, b, true);
    t += 100;
  }
  assert.equal(show.cracks.length, 0);
  assert.ok(show.notes.some((n) => n.verdict === 'unseen'));
});

test('fidgeting between visitors fills the suspicion meter and the crowd catches you', () => {
  const b = new Body(); calibrate(b);
  const events = [];
  const show = new Show({ seed: 5, emit: (type, p) => events.push({ type, ...p }) });
  show.start();
  let t = 61000;
  // first visitor arrives after 4 s; fidget hard from the first second
  for (; t < 61000 + 3500; t += 100) {
    feed(b, face(t, { nose: [640, 360], tilt: (Math.floor(t / 400) % 2) * 0.35 }));
    show.tick(100, b, true);
  }
  const caught = events.find((e) => e.type === 'crack' && e.caught);
  assert.ok(caught, 'the crowd should catch a statue that keeps tilting');
  assert.equal(show.cracks[0].by, 'The crowd');
});

test('holding still builds a streak multiplier; the finale fires in the last 30 s', () => {
  const b = new Body(); calibrate(b);
  const events = [];
  const show = new Show({ seed: 1, emit: (type, p) => events.push({ type, ...p }) });
  show.start();
  for (let t = 61000; show.state === 'show' && t < 61000 + 400000; t += 100) {
    feed(b, face(t, { nose: [640 + Math.sin(t / 900) * 2, 360], happy: 6 }));
    feed(b, chest(t, Math.sin((2 * Math.PI * t) / 5000)));
    if (t % 1000 === 0) feed(b, pulse(t, 70));
    show.tick(100, b, true);
  }
  assert.ok(events.some((e) => e.type === 'streak' && e.mult >= 3));
  assert.ok(events.some((e) => e.type === 'finale'));
  assert.ok(events.some((e) => e.type === 'count' && e.sec === 1));
  assert.ok(events.some((e) => e.type === 'held' && e.bonus > 0));
});

test('a hard jerk counts as a flinch even when it is over in a tenth of a second', () => {
  const at = (ds) => { const b = new Body(); b.motion = ds.map((d, i) => ({ t: 1000 + i * 33, d })); return b.movedSince(0); };
  const line = new Body().motionLimit();
  const still = Array(8).fill(0.02);
  assert.equal(at([...still, line * 2, line * 2, line * 2, ...still]).cracked, true);
  assert.equal(at([...still, line * 2, ...still]).cracked, false, 'one stray reading never counts');
  assert.equal(at([...still, line * 1.1, line * 1.1, line * 1.1, ...still]).cracked, false, 'a small wobble still needs to last');
});
