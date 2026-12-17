// Turns a decoded SmartSpectra `Metrics` payload into the small, flat shape the
// game uses. Everything downstream (detectors, the show, replays, tests) only
// ever sees this shape, so live, practice and replay sources are interchangeable.
//
// Timestamps in the payload are int64 microseconds; protobufjs may hand them
// back as numbers, strings or Long objects. We convert to milliseconds.

export const Expr = Object.freeze({
  ANGRY: 1, CONTEMPT: 2, DISGUST: 3, FEAR: 4, HAPPY: 5, NEUTRAL: 6, SAD: 7, SURPRISE: 8,
});

export function toMs(ts) {
  if (ts == null) return null;
  if (typeof ts === 'number') return ts / 1000;
  if (typeof ts === 'bigint') return Number(ts) / 1000;
  if (typeof ts === 'string') return Number(ts) / 1000;
  if (typeof ts.toNumber === 'function') return ts.toNumber() / 1000;
  if (typeof ts.low === 'number' && typeof ts.high === 'number') {
    return (ts.high * 4294967296 + (ts.low >>> 0)) / 1000;
  }
  return null;
}

const list = (x) => (Array.isArray(x) ? x : []);

/**
 * @returns {{
 *   pulse: {t:number, bpm:number, confidence:number, stable:boolean}[],
 *   breathRate: {t:number, bpm:number, confidence:number, stable:boolean}[],
 *   chest: {t:number, v:number, stable:boolean}[],
 *   blink: {t:number, on:boolean, stable:boolean}[],
 *   talk: {t:number, on:boolean, stable:boolean}[],
 *   expression: {t:number, happy:number, surprise:number, neutral:number, stable:boolean}[],
 *   landmarks: {t:number, pts:{x:number,y:number}[], stable:boolean, reset:boolean}[],
 * }}
 */
export function flattenMetrics(m) {
  const out = { pulse: [], breathRate: [], chest: [], blink: [], talk: [], expression: [], landmarks: [] };
  if (!m || typeof m !== 'object') return out;

  for (const s of list(m.cardio?.pulseRate)) {
    out.pulse.push({ t: toMs(s.timestamp), bpm: s.value, confidence: s.confidence ?? 0, stable: !!s.stable });
  }
  for (const s of list(m.breathing?.rate)) {
    out.breathRate.push({ t: toMs(s.timestamp), bpm: s.value, confidence: s.confidence ?? 0, stable: !!s.stable });
  }
  for (const s of list(m.breathing?.upperTrace)) {
    out.chest.push({ t: toMs(s.timestamp), v: s.value, stable: !!s.stable });
  }
  for (const s of list(m.face?.blinking)) {
    out.blink.push({ t: toMs(s.timestamp), on: !!s.detected, stable: !!s.stable });
  }
  for (const s of list(m.face?.talking)) {
    out.talk.push({ t: toMs(s.timestamp), on: !!s.detected, stable: !!s.stable });
  }
  for (const e of list(m.face?.expression)) {
    const score = (type) => {
      const hit = list(e.scores).find((x) => x.type === type);
      return hit ? hit.confidence : 0;
    };
    out.expression.push({
      t: toMs(e.timestamp),
      happy: score(Expr.HAPPY),
      surprise: score(Expr.SURPRISE),
      neutral: score(Expr.NEUTRAL),
      stable: !!e.stable,
    });
  }
  for (const l of list(m.face?.landmarks)) {
    out.landmarks.push({
      t: toMs(l.timestamp),
      pts: list(l.value).map((p) => ({ x: p.x, y: p.y })),
      stable: !!l.stable,
      reset: !!l.reset,
    });
  }
  for (const k of Object.keys(out)) out[k] = out[k].filter((s) => Number.isFinite(s.t));
  return out;
}

// MediaPipe face-mesh indices (the SDK emits the 478-point mesh).
export const LM = Object.freeze({ NOSE_TIP: 1, LEFT_EYE_OUTER: 33, RIGHT_EYE_OUTER: 263, FOREHEAD: 10, CHIN: 152 });

/** Face geometry used by the motion check and to place props (the pigeon) on your head. */
/** Rough head pose from three landmarks: yaw/pitch in face-relative units, roll in radians. */
export function headPose(g) {
  const [a, b] = g.le.x < g.re.x ? [g.le, g.re] : [g.re, g.le];
  const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
  const faceH = Math.max(1, Math.hypot(g.chin.x - mid.x, g.chin.y - mid.y));
  return {
    yaw: -((g.nose.x - mid.x) / g.iod) * 1.3,
    pitch: ((g.nose.y - mid.y) / faceH - 0.45) * 2.2,
    roll: Math.atan2(b.y - a.y, b.x - a.x),
  };
}

export function faceGeometry(pts) {
  if (!pts || pts.length < 264) return null;
  const nose = pts[LM.NOSE_TIP];
  const le = pts[LM.LEFT_EYE_OUTER];
  const re = pts[LM.RIGHT_EYE_OUTER];
  const top = pts[LM.FOREHEAD];
  const chin = pts[LM.CHIN];
  const iod = Math.hypot(re.x - le.x, re.y - le.y);
  if (!(iod > 1)) return null;
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  for (const p of pts) {
    if (p.x < minX) minX = p.x; if (p.x > maxX) maxX = p.x;
    if (p.y < minY) minY = p.y; if (p.y > maxY) maxY = p.y;
  }
  return { nose, le, re, iod, top, chin, box: { x: minX, y: minY, w: maxX - minX, h: maxY - minY } };
}
