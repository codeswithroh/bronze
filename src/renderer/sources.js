// Signal sources. Both hand the game the same things:
//   onPacket(flat)            flattened SmartSpectra metrics (see core/signals.js)
//   onValidation(code, hint)  SDK readiness code (0 = OK)
//   onStatus(text)            lifecycle text for the UI
//   onError(message, retryable)
//   image                     something drawable (video or canvas) for the statue
//
// LiveSource is the real thing. PracticeSource fakes the signals from the
// keyboard so the game can be tried without a camera or an API key; it is
// always labelled as practice in the UI.

import { SmartSpectraSDK, MetricType, ValidationCode, ProcessingStatus } from '@smartspectra/node-sdk/renderer';
import { decodeMetrics } from '@smartspectra/node-sdk/messages';
import { flattenMetrics, Expr } from '../core/signals.js';

const SDK_PIXELS = 1280 * 720;

export const REQUESTED_METRICS = [
  MetricType.CHEST_BREATHING,         // chest trace: breath-hold hint
  MetricType.BREATHING_RATE,          // calm: breathing slower than your baseline
  MetricType.PULSE_RATE,              // calm: pulse inside your band; startle recovery
  MetricType.ARTERIAL_PRESSURE_TRACE, // needed for pulse; drives the faint heartbeat glow
  MetricType.FACE_LANDMARKS,          // stillness, and where the pigeon lands
  MetricType.BLINKING,                // the photographer
  MetricType.TALKING,                 // the lost tourist
  MetricType.EXPRESSIONS,             // the joke kid
];

export const VALIDATION_TEXT = {
  [ValidationCode.kNoFaceFound]: 'The plinth looks empty — step back into view.',
  [ValidationCode.kMultipleFacesFound]: 'One statue per plinth — someone is photobombing.',
  [ValidationCode.kFaceNotCentered]: 'Shuffle to the middle of the plinth.',
  [ValidationCode.kFaceSizeOutOfRange]: 'Adjust your distance to the camera.',
  [ValidationCode.kTooDark]: 'The lamps are too dim — add some light in front of you.',
  [ValidationCode.kTooBright]: 'Too much glare on the bronze — soften the light.',
  [ValidationCode.kChestNotVisible]: 'Presage needs to see your chest. Move back, or tip the screen down a little.',
  [ValidationCode.kCameraTuning]: 'Polishing the bronze… (camera adjusting)',
  [ValidationCode.kFrameRateTooLow]: 'The camera is struggling — close other apps.',
  [ValidationCode.kExcessiveMotion]: 'Statues don’t fidget — settle in.',
  [ValidationCode.kFaceTooClose]: 'Lean back a little.',
  [ValidationCode.kFaceTooFar]: 'Come a little closer.',
  [ValidationCode.kFaceTooHigh]: 'Lower the camera or sit up less.',
  [ValidationCode.kFaceTooLow]: 'Raise the camera or sit up a little.',
  [ValidationCode.kFaceNotForward]: 'Face the plaza.',
};

// The show pauses when face landmarks stop arriving, not on every readiness note:
// the SDK keeps measuring through "too much motion" or "face the camera", and
// moving or looking away should cost you a crack, not buy you a pause. The one
// note that pauses by itself is a second face, since nobody knows whose it reads.
// (The chest matters more than it looks. Measured with SDK 3.5: without about a
// face-height of chest below the chin, the SDK withholds landmarks, expressions
// and pulse and sends only blink and talking.)
export const PAUSES = new Set([ValidationCode.kMultipleFacesFound]);

// One SmartSpectra session for the app's lifetime (see LiveSource.stop). Its
// events go to whichever LiveSource is running.
let shared = null, sharedKey = null, owner = null;
const EVENTS = ['streamAvailable', 'metrics', 'validationStatus', 'processingStatus', 'error'];
function sharedSdk(apiKey) {
  if (shared && sharedKey === apiKey) return shared;
  shared = new SmartSpectraSDK({
    apiKey,
    requestedMetrics: new URLSearchParams(location.search).get('off')?.includes('extended') ? [MetricType.PULSE_RATE, MetricType.BREATHING_RATE] : REQUESTED_METRICS,
    enableTelemetry: false, // see README: no session summaries or readiness reports leave the machine
  });
  sharedKey = apiKey;
  for (const ev of EVENTS) shared.on(ev, (...a) => owner?._h?.[ev]?.(...a));
  return shared;
}

class Emitter {
  constructor() { this.h = {}; }
  on(ev, fn) { (this.h[ev] ||= []).push(fn); return this; }
  emit(ev, ...a) { for (const fn of this.h[ev] || []) fn(...a); }
}

export class LiveSource extends Emitter {
  constructor(apiKey) {
    super();
    this.kind = 'live';
    this.apiKey = apiKey;
    this.video = document.createElement('video');
    this.video.muted = true;
    this.video.playsInline = true;
    this.image = this.video;
    this.sdk = null;
    this.packets = 0;
    this.gain = 1;          // software gain on the camera feed; 1 = untouched
    this.boost = false;     // low-light boost, switched on after a few seconds of "too dark"
    this.sdkScale = 1;      // SDK frame size / camera frame size; landmarks come in SDK pixels
    this.luma = 0.5;        // mean brightness of the raw camera, 0..1
    this.darkMs = 0;
    this.recovering = false; // the SDK session failed and is being restarted
    this.recoveries = [];    // when each restart happened
  }

  /**
   * Open the camera ourselves and hand the SDK a stream we can brighten. With
   * enough light every frame passes straight through untouched. In a dim room
   * the SDK rejects every frame as too dark, so after a few seconds of that we
   * apply a uniform gain (the same multiplier on every pixel, which keeps the
   * relative colour changes pulse depends on) and say so in the UI.
   */
  handle(ev, fn) { this._h[ev] = fn; }

  async openCamera() {
    // Ask for the tallest view, not the widest: a 16:9 picture from a laptop lid
    // crops the chest, and without it the SDK stops tracking the face. On a
    // MacBook the square mode shows 44% more height than 1080p does.
    this.cam = await navigator.mediaDevices.getUserMedia({ audio: false, video: { width: { ideal: 1552 }, height: { ideal: 1552 }, frameRate: { ideal: 30 }, facingMode: 'user' } });
    this.raw = this.cam.getVideoTracks()[0];
    if (typeof MediaStreamTrackProcessor === 'undefined' || typeof MediaStreamTrackGenerator === 'undefined') return this.cam;
    const proc = new MediaStreamTrackProcessor({ track: this.raw });
    this.gen = new MediaStreamTrackGenerator({ kind: 'video' });
    const big = new OffscreenCanvas(2, 2), bctx = big.getContext('2d', { alpha: false });
    const tiny = new OffscreenCanvas(32, 18), tctx = tiny.getContext('2d', { alpha: false, willReadFrequently: true });
    let n = 0;
    proc.readable.pipeThrough(new TransformStream({
      transform: (frame, ctl) => {
        this.frames = (this.frames || 0) + 1;
        if (n++ % 15 === 0) {
          tctx.drawImage(frame, 0, 0, 32, 18);
          const d = tctx.getImageData(0, 0, 32, 18).data;
          let s = 0;
          for (let i = 0; i < d.length; i += 4) s += 0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2];
          this.luma = s / (d.length / 4) / 255;
          if (this.boost) {
            const want = Math.min(3.2, Math.max(1, 0.46 / Math.max(0.02, this.luma)));
            this.gain += (want - this.gain) * 0.35;
          }
        }
        // Same pixel count as 720p, whatever the shape, so the SDK's frame loop costs the same.
        const fw = frame.displayWidth, fh = frame.displayHeight;
        const k = Math.min(1, Math.sqrt(SDK_PIXELS / (fw * fh)));
        this.sdkScale = k;
        if (this.gain < 1.03 && k > 0.98) { this.sdkScale = 1; ctl.enqueue(frame); return; }
        const w = Math.round(fw * k / 2) * 2, h = Math.round(fh * k / 2) * 2;
        if (big.width !== w || big.height !== h) { big.width = w; big.height = h; }
        bctx.filter = this.gain < 1.03 ? 'none' : `brightness(${this.gain.toFixed(3)})`;
        bctx.drawImage(frame, 0, 0, w, h);
        const out = new VideoFrame(big, { timestamp: frame.timestamp, duration: frame.duration ?? undefined });
        frame.close();
        ctl.enqueue(out);
      },
    })).pipeTo(this.gen.writable).catch(() => {});
    return new MediaStream([this.gen]);
  }

  // Lock exposure once the light is good, as the SDK does with its own camera,
  // so auto-exposure doesn't wander mid-show. Not while boosting: the camera's
  // own exposure is still doing useful work then.
  lockExposure() {
    if (this.locked || this.boost || !this.raw?.getCapabilities) return;
    this.locked = true;
    const caps = this.raw.getCapabilities() || {};
    const adv = [];
    for (const k of ['exposureMode', 'whiteBalanceMode', 'focusMode']) if (caps[k]?.includes?.('manual')) adv.push({ [k]: 'manual' });
    if (adv.length) this.raw.applyConstraints({ advanced: adv }).catch(() => {});
  }

  async start() {
    this.sdk = sharedSdk(this.apiKey);
    owner = this;
    this._h = {};
    const stream = await this.openCamera();
    this.sdk.useMediaStream(stream);
    this.video.srcObject = this.cam; // the statue uses the full-resolution picture
    this.video.play().catch(() => {});
    this.handle('streamAvailable', (stream) => {
      if (this.debug) (async () => {
        const tr = stream.getVideoTracks()[0].clone();
        const rd = new MediaStreamTrackProcessor({ track: tr }).readable.getReader();
        const r = await Promise.race([rd.read(), new Promise((res) => setTimeout(() => res('timeout'), 4000))]);
        console.log('[probe] own MSTP read', r === 'timeout' ? 'timeout' : `frame ${r.value?.codedWidth}x${r.value?.codedHeight}`);
        r?.value?.close?.(); rd.cancel(); tr.stop();
      })();
      if (this.debug) console.log('[probe] streamAvailable', stream?.getVideoTracks?.().map((t) => `${t.label} ${JSON.stringify(t.getSettings())}`).join('; '));
      this.video.srcObject = stream;
      this.video.play().catch(() => {});
    });
    this.handle('metrics', (buf) => {
      let decoded;
      try { decoded = decodeMetrics(buf); } catch { return; }
      this.packets++;
      const flat = flattenMetrics(decoded);
      this.tally(flat);
      if (this.debug && (this.packets <= 3 || this.packets % 50 === 0)) {
        console.log('[probe] packet', this.packets, 'keys', JSON.stringify(Object.keys(decoded || {})), 'face', JSON.stringify(Object.keys(decoded?.face || {})),
          'counts', JSON.stringify(Object.fromEntries(Object.entries(flat).map(([k, v]) => [k, v.length]))),
          'pulse', JSON.stringify(flat.pulse.at(-1)), 'breath', JSON.stringify(flat.breathRate.at(-1)), 'expr', JSON.stringify(flat.expression.at(-1)), 'lm', flat.landmarks.at(-1)?.pts.length);
      }
      this.emit('packet', flat);
    });
    this.handle('validationStatus', (code, _ts, hint) => {
      if (this.debug) console.log('[probe] validation', code, hint);
      // In a dark room the SDK flips between "too dark" and "no face". The
      // light is the real problem, so keep saying so for a few seconds.
      const now = performance.now();
      if (code === ValidationCode.kTooDark) {
        if (this.darkAt && now - this.darkAt < 1500) this.darkMs += now - this.darkAt;
        this.darkAt = now;
        if (!this.boost && this.darkMs > 4000) { this.boost = true; this.emit('boost', true); if (this.debug) console.log('[probe] low-light boost on, luma', this.luma.toFixed(3)); }
      }
      this.lastCode = code;
      if (code === ValidationCode.kOk) this.lockExposure();
      if (code === ValidationCode.kNoFaceFound && now - (this.darkAt ?? -1e9) < 4000) code = ValidationCode.kTooDark;
      this.emit('validation', code, VALIDATION_TEXT[code] || hint || '');
    });
    this.handle('processingStatus', (s) => {
      if (this.debug) console.log('[probe] processingStatus', s);
      const text = { [ProcessingStatus.kStarting]: 'Starting the camera…', [ProcessingStatus.kRunning]: 'Running', [ProcessingStatus.kStopping]: 'Stopping…', [ProcessingStatus.kError]: 'Error' }[s];
      if (text) this.emit('status', text, s);
    });
    this.handle('error', (code, message, retryable) => {
      console.log('[sdk] error', code, message, 'retryable', retryable);
      this.onSdkError(code, message, retryable);
    });
    if (this.debug) {
      let vf = 0, raf = 0, last = performance.now();
      const onV = () => { vf++; this.video.requestVideoFrameCallback(onV); };
      this.video.requestVideoFrameCallback(onV);
      const onR = () => { raf++; requestAnimationFrame(onR); };
      requestAnimationFrame(onR);
      setInterval(() => {
        const dt = (performance.now() - last) / 1000; last = performance.now();
        console.log('[probe] fps video', (vf / dt).toFixed(1), 'raf', (raf / dt).toFixed(1), 'loop', this.sdk?._frameLoopActive);
        vf = 0; raf = 0;
      }, 3000);
    }
    // The shared session may have been left in its error state by an earlier take.
    if (this.sdk.processingStatus === ProcessingStatus.kError) await this.sdk.reset();
    await this.sdk.start();
  }

  /**
   * An SDK error ends its session for good: every later frame is refused until
   * reset(). So restart it, and let the game sit paused meanwhile. Give up on
   * errors a restart can't fix, or when it keeps failing.
   */
  async onSdkError(code, message, retryable) {
    const sdk = this.sdk;
    if (!sdk || this.recovering) return;
    const giveUp = () => this.emit('error', friendlyError(code, message), retryable);
    if (NO_RESTART.has(code)) { giveUp(); return; }
    this.recovering = true;
    try {
      // Errors that don't end the session (a timestamp gap, say) need nothing.
      await new Promise((r) => setTimeout(r, 300));
      if (this.sdk !== sdk || sdk.processingStatus !== ProcessingStatus.kError) return;
      const now = performance.now();
      this.recoveries = this.recoveries.filter((t) => now - t < 120_000);
      if (this.recoveries.length >= 3) { giveUp(); return; }
      this.recoveries.push(now);
      this.emit('recovering', friendlyError(code, message));
      await sdk.reset();
      if (this.sdk !== sdk) return;
      if (this.raw?.readyState === 'ended') {
        const stream = await this.openCamera();
        sdk.useMediaStream(stream);
        this.video.srcObject = this.cam;
        this.video.play().catch(() => {});
      }
      await sdk.start();
      console.log('[sdk] session restarted');
    } catch (e) {
      console.log('[sdk] restart failed', e?.message || e);
      if (this.sdk === sdk) giveUp();
    } finally { this.recovering = false; }
  }

  /** With --diag: one line every 2 s on what the SDK is sending (counts only, never readings). */
  tally(flat) {
    if (!this.diag) return;
    const c = (this.counts ||= { t: performance.now(), packets: 0 });
    c.packets++;
    for (const k of Object.keys(flat)) c[k] = (c[k] || 0) + flat[k].length;
    const lm = flat.landmarks.at(-1);
    if (lm) { c.unstable = (c.unstable || 0) + flat.landmarks.filter((l) => !l.stable).length; c.resets = (c.resets || 0) + flat.landmarks.filter((l) => l.reset).length; }
    const now = performance.now();
    if (now - c.t < 2000) return;
    const { t, ...rest } = c;
    console.log('[signals]', JSON.stringify({ ...rest, code: this.lastCode, luma: +this.luma.toFixed(2), gain: +this.gain.toFixed(2), frames: this.frames || 0 }));
    this.frames = 0; this.counts = { t: now, packets: 0 };
  }

  async stop() {
    // Stop, but don't destroy: tearing the native session down right after a
    // stop aborted the whole app in a live run (a koffi callback throwing
    // during session_destroy). One session is reused for every show instead,
    // and the OS reclaims it when Bronze quits.
    try { await this.sdk?.stop(); } catch { /* already stopped */ }
    if (owner === this) owner = null;
    this.sdk = null;
    this.video.srcObject = null;
    for (const t of [this.raw, this.gen]) { try { t?.stop(); } catch { /* already stopped */ } }
    this.raw = this.gen = this.cam = null;
  }
}

// A bad key, bad setup, no credits, or a metric the key can't use.
const NO_RESTART = new Set([2, 3, 4, 13]);

function friendlyError(code, message) {
  const known = {
    2: 'Presage rejected the API key. Check it in Settings.',
    4: 'Your Presage account is out of credits for now.',
    5: 'Couldn’t reach Presage to validate the key. Check your connection.',
    7: 'The camera is unavailable — is another app using it?',
    14: 'The camera frame rate stayed too low to measure. Close other apps and try again.',
  };
  return known[code] || message || `SmartSpectra error ${code}`;
}

/**
 * Keyboard-driven stand-in for a person, for trying the game without a camera.
 *   hold S smile · M move · T talk · B blink · H hold breath · P racing pulse
 */
export class PracticeSource extends Emitter {
  constructor() {
    super();
    this.kind = 'practice';
    this.canvas = document.createElement('canvas');
    this.canvas.width = 1280;
    this.canvas.height = 720;
    this.image = this.canvas;
    this.keys = new Set();
    this.timer = null;
    this.t0 = performance.now();
    this.pulse = 68;
    this.onKey = (e) => {
      const k = e.key.toLowerCase();
      if (!'smtbhp'.includes(k) || k.length !== 1) return;
      if (e.type === 'keydown') this.keys.add(k); else this.keys.delete(k);
    };
    this.scripted = null; // set by the smoke test: (tMs) => Set of keys
  }

  async start() {
    window.addEventListener('keydown', this.onKey);
    window.addEventListener('keyup', this.onKey);
    this.emit('status', 'Practice', ProcessingStatus.kRunning);
    this.emit('validation', ValidationCode.kOk, '');
    this.timer = setInterval(() => this.step(), 100);
  }

  async stop() {
    clearInterval(this.timer);
    window.removeEventListener('keydown', this.onKey);
    window.removeEventListener('keyup', this.onKey);
  }

  step() {
    const ms = performance.now() - this.t0;
    const keys = this.scripted ? this.scripted(ms) : this.keys;
    const ts = Math.round((Date.now()) * 1000); // µs
    const moving = keys.has('m');
    const sway = Math.sin(ms / 900) * 1.5;
    const nose = { x: 640 + sway + (moving ? 70 : 0), y: 330 + (moving ? 25 : 0) };
    this.drawMannequin(nose, keys);
    const pts = Array.from({ length: 478 }, () => ({ x: nose.x, y: nose.y }));
    pts[33] = { x: nose.x - 62, y: nose.y - 42 };
    pts[263] = { x: nose.x + 62, y: nose.y - 42 };
    pts[10] = { x: nose.x, y: nose.y - 150 };
    pts[152] = { x: nose.x, y: nose.y + 120 };
    for (let i = 0; i < 478; i += 7) pts[i] = { x: nose.x + Math.cos(i) * 110, y: nose.y + Math.sin(i) * 150 };
    pts[1] = nose;
    const happy = keys.has('s') ? 88 : 6 + Math.random() * 4;
    const target = keys.has('p') ? 92 : 68;
    this.pulse += (target - this.pulse) * 0.02;
    const breathing = keys.has('h') ? 0.02 : 1;
    const payload = {
      face: {
        landmarks: [{ value: pts, stable: true, reset: false, timestamp: ts }],
        expression: [{ stable: true, timestamp: ts, scores: [{ type: Expr.HAPPY, confidence: happy }, { type: Expr.NEUTRAL, confidence: 100 - happy }] }],
        talking: [{ detected: keys.has('t'), stable: true, timestamp: ts }],
        blinking: [{ detected: keys.has('b'), stable: true, timestamp: ts }],
      },
      breathing: { upperTrace: [{ value: breathing * Math.sin((2 * Math.PI * ms) / 5500), stable: true, timestamp: ts }] },
    };
    if (Math.round(ms / 100) % 10 === 0) {
      payload.cardio = { pulseRate: [{ value: this.pulse, stable: true, confidence: 80, timestamp: ts }] };
      payload.breathing.rate = [{ value: keys.has('p') ? 17 : 11, stable: true, confidence: 60, timestamp: ts }];
    }
    this.emit('packet', flattenMetrics(payload));
  }

  /** A plaster-cast stand-in for your face, so the statue has something to be made of. */
  drawMannequin(nose, keys) {
    const c = this.canvas.getContext('2d');
    const W = 1280, H = 720;
    c.fillStyle = '#4a4a4a'; c.fillRect(0, 0, W, H);
    const cx = nose.x, cy = nose.y;
    // shoulders
    const g = c.createLinearGradient(cx - 300, 0, cx + 300, 0);
    g.addColorStop(0, '#6f6f6f'); g.addColorStop(0.5, '#d9d9d9'); g.addColorStop(1, '#5d5d5d');
    c.fillStyle = g;
    c.beginPath();
    c.moveTo(cx - 330, H); c.quadraticCurveTo(cx - 300, cy + 190, cx - 80, cy + 170);
    c.lineTo(cx + 80, cy + 170); c.quadraticCurveTo(cx + 300, cy + 190, cx + 330, H); c.closePath(); c.fill();
    // neck
    c.fillStyle = '#9e9e9e'; c.fillRect(cx - 58, cy + 60, 116, 130);
    // head
    const hg = c.createRadialGradient(cx - 40, cy - 70, 20, cx, cy - 20, 190);
    hg.addColorStop(0, '#f2f2f2'); hg.addColorStop(0.6, '#bdbdbd'); hg.addColorStop(1, '#6a6a6a');
    c.fillStyle = hg;
    c.beginPath(); c.ellipse(cx, cy - 30, 118, 160, 0, 0, Math.PI * 2); c.fill();
    // hair
    c.fillStyle = '#7b7b7b';
    c.beginPath(); c.ellipse(cx, cy - 150, 122, 62, 0, Math.PI, Math.PI * 2); c.fill();
    // brows, eyes, nose, mouth
    c.strokeStyle = '#555'; c.lineWidth = 7; c.lineCap = 'round';
    const blink = keys.has('b');
    for (const s of [-1, 1]) {
      c.beginPath(); c.moveTo(cx + s * 25, cy - 75); c.quadraticCurveTo(cx + s * 52, cy - 88, cx + s * 80, cy - 74); c.stroke();
      c.beginPath();
      if (blink) { c.moveTo(cx + s * 30, cy - 45); c.lineTo(cx + s * 72, cy - 45); c.stroke(); }
      else { c.fillStyle = '#5b5b5b'; c.ellipse(cx + s * 51, cy - 46, 18, 9, 0, 0, Math.PI * 2); c.fill(); }
    }
    c.lineWidth = 5;
    c.beginPath(); c.moveTo(cx, cy - 35); c.lineTo(cx - 14, cy + 15); c.lineTo(cx + 8, cy + 20); c.stroke();
    c.beginPath();
    if (keys.has('s')) { c.moveTo(cx - 45, cy + 55); c.quadraticCurveTo(cx, cy + 95, cx + 45, cy + 55); }
    else if (keys.has('t')) { c.ellipse(cx, cy + 62, 22, 14, 0, 0, Math.PI * 2); }
    else { c.moveTo(cx - 35, cy + 62); c.quadraticCurveTo(cx, cy + 66, cx + 35, cy + 62); }
    c.stroke();
  }
}
