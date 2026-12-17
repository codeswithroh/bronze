// The Show: three minutes on the plinth. Passersby arrive one at a time, each
// with a test. The referee (Body) decides; the Show turns verdicts into cracks,
// coins and crowd. Pure logic: no DOM, no clock of its own (tick(dt) drives it).

export const SHOW_MS = 180_000;
export const MAX_CRACKS = 3;
// Stillness streak: hold still and every coin is worth more. Tiers in ms held.
export const STREAK_TIERS = [0, 10_000, 25_000, 45_000, 70_000];
export const FINALE_MS = 30_000;        // the last 30 s: double tips, sharper eyes
const SUSPICION_RATE = { motion: 0.45, smile: 0.38, talk: 0.42 }; // per second at full tell: ~2-3 s of tells to fill
const SUSPICION_DECAY = 0.12;           // per second while you're clean

export const JOKES = [
  ['Why are statues so good at keeping secrets?', 'Their lips are sealed. With bronze.'],
  ['What do you call a pigeon on a statue’s head?', 'A head of state.'],
  ['I asked a statue for directions.', 'It gave me the cold shoulder.'],
  ['What music do statues listen to?', 'Heavy metal. Mostly copper.'],
  ['Why did the statue get the job?', 'It really stood out in the interview.'],
  ['How does a statue say goodbye?', 'It doesn’t. It just… stays.'],
];
export const QUESTIONS = [
  'Excuse me — which way is the station?',
  'Are you real? Say something if you’re real!',
  'Can you take our photo? …Hello?',
  'Sorry, do you know what time it is?',
];

/** Encounter blueprints. A phase with `check` is a test window. */
export const ENCOUNTERS = {
  joker: {
    who: 'kid', label: 'The joke kid',
    phases: [
      { name: 'arrive', ms: 2500 },
      { name: 'setup', ms: 3500, say: 'setup' },
      { name: 'punchline', ms: 4500, say: 'punch', check: 'smile' },
      { name: 'leave', ms: 2500 },
    ],
  },
  pigeon: {
    who: 'pigeon', label: 'The pigeon',
    phases: [
      { name: 'arrive', ms: 1600 },
      { name: 'perch', ms: 6500, check: 'motion' },
      { name: 'leave', ms: 1300 },
    ],
  },
  photographer: {
    who: 'photographer', label: 'The photographer',
    phases: [
      { name: 'arrive', ms: 2500 },
      { name: 'countdown', ms: 3000, say: 'Hold it… three… two… one…', check: 'blink', checkFromMs: 1000 },
      { name: 'flash', ms: 600, check: 'blink' },
      { name: 'leave', ms: 2500 },
    ],
  },
  tourist: {
    who: 'tourist', label: 'The lost tourist',
    phases: [
      { name: 'arrive', ms: 2500 },
      { name: 'ask', ms: 5000, say: 'question', check: 'talk' },
      { name: 'leave', ms: 2500, say: 'Huh. Must be a real statue.' },
    ],
  },
  drummer: {
    who: 'drummer', label: 'The street drummer',
    phases: [
      { name: 'arrive', ms: 2000 },
      { name: 'bang', ms: 600, startle: true },
      { name: 'play', ms: 5000 },
      { name: 'leave', ms: 2000 },
    ],
  },
  admirers: {
    who: 'couple', label: 'Two quiet admirers',
    phases: [
      { name: 'arrive', ms: 2500 },
      { name: 'admire', ms: 7000, say: '…it’s beautiful.' },
      { name: 'leave', ms: 2500 },
    ],
  },
};

// Small seeded RNG so replays and tests are deterministic.
export function rng(seed = 1) {
  let s = seed >>> 0 || 1;
  return () => {
    s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; s >>>= 0;
    return s / 4294967296;
  };
}

export function planShow(random) {
  // A calm opener, then the tests in a shuffled order, with quiet stretches between.
  const tests = ['joker', 'pigeon', 'photographer', 'tourist', 'joker', 'drummer', 'pigeon', 'tourist'];
  const ok = (xs) => xs.every((x, i) => i === 0 || x !== xs[i - 1]);
  for (let tries = 0; tries < 200; tries++) {
    for (let i = tests.length - 1; i > 0; i--) {
      const j = Math.floor(random() * (i + 1));
      [tests[i], tests[j]] = [tests[j], tests[i]];
    }
    if (ok(tests)) break;
  }
  return ['admirers', ...tests];
}

const CHECKS = {
  smile: { fn: 'smiledSince', minSamples: 3, crack: true },
  motion: { fn: 'movedSince', minSamples: 5, crack: true },
  talk: { fn: 'talkedSince', minSamples: 3, crack: true },
  blink: { fn: 'blinkedSince', minSamples: 2, crack: false },
};

export class Show {
  constructor({ seed = Date.now() & 0xffff, emit = () => {}, durationMs = SHOW_MS } = {}) {
    this.durationMs = durationMs;
    this.random = rng(seed);
    this.emit = emit;
    this.plan = planShow(this.random);
    this.state = 'ready';
    this.elapsed = 0;          // active (unpaused) ms
    this.cracks = [];
    this.tips = 0;
    this.crowd = 2;
    this.peakCrowd = 2;
    this.notes = [];           // referee's notes, shown at the end
    this.enc = null;           // current encounter instance
    this.gapLeft = 4000;
    this.jokeIdx = Math.floor(this.random() * JOKES.length);
    this.qIdx = Math.floor(this.random() * QUESTIONS.length);
    this.coinAcc = 0;
    this.stillStreak = 0;
    this.bestStillStreak = 0;
    this.breathHeldMs = 0;
    this.breathHint = false;
    this.paused = false;
    this.startle = null;       // {pulseAtBang, signalT, recoveredAfterMs}
    this.calmValue = null;
    this.calmParts = {};
    this.suspicion = 0;        // 0..1: the crowd's growing hunch you're a person. 1 = caught
    this.caughtCooldown = 0;
    this.mult = 1;             // stillness streak multiplier
    this.finale = false;
    this.lastCount = null;
    this.tellNow = null;
  }

  start() { this.state = 'show'; this.emit('start', { plan: this.plan }); }

  timeLeft() { return Math.max(0, this.durationMs - this.elapsed); }

  /** dt: wall ms since last tick. ready: SDK says the face is measurable and data is flowing. */
  tick(dt, body, ready) {
    if (this.state !== 'show') return;
    if (!ready) {
      if (!this.paused) { this.paused = true; this.emit('pause', {}); }
      return;
    }
    if (this.paused) { this.paused = false; this.emit('resume', {}); }

    this.elapsed += dt;
    this.updateSuspicion(dt, body);
    if (this.state !== 'show') return;
    this.updateFinale();
    this.updateCrowd(dt, body);
    this.updateBreath(dt, body);
    this.updateStartle(body);

    if (this.enc) this.stepEncounter(dt, body);
    else {
      this.gapLeft -= dt;
      if (this.gapLeft <= 0 && this.plan.length && this.timeLeft() > 12000) this.beginEncounter(body);
    }

    if (this.timeLeft() <= 0 && !this.enc) this.finish('curtain');
    else if (this.timeLeft() <= 0 && this.enc && !this.enc.bp.phases[this.enc.phase]?.check) this.finish('curtain');
  }

  /**
   * The crowd is always watching, not just during a visitor's challenge. Any
   * tell (a head turn or tilt, a smile, a word) over your own line fills the
   * suspicion meter; it drains slowly while you're clean. Full meter: caught.
   */
  updateSuspicion(dt, body) {
    const t = body.tells();
    this.tellNow = t;
    const s = dt / 1000;
    const sharp = this.finale ? 1.4 : 1;
    const rise = (t.motion * SUSPICION_RATE.motion + t.smile * SUSPICION_RATE.smile + t.talk * SUSPICION_RATE.talk) * sharp;
    this.caughtCooldown = Math.max(0, this.caughtCooldown - dt);
    if (rise > 0 && this.caughtCooldown <= 0) this.suspicion = Math.min(1, this.suspicion + rise * s);
    else this.suspicion = Math.max(0, this.suspicion - SUSPICION_DECAY * s);
    const kind = t.motion >= t.smile && t.motion >= t.talk ? 'motion' : t.smile >= t.talk ? 'smile' : 'talk';
    if (rise > 0) this.lastTell = kind;
    if (this.suspicion >= 1) {
      this.suspicion = 0.25;
      this.caughtCooldown = 3500;
      this.crack({ bp: { label: 'The crowd' }, key: 'crowd' }, this.lastTell || 'motion', { peak: t.rawMotion ?? 0, limit: body.motionLimit(), caught: true });
    }
  }

  updateFinale() {
    const left = this.timeLeft();
    const fin = Math.min(FINALE_MS, this.durationMs / 4);
    if (!this.finale && left <= fin) { this.finale = true; this.emit('finale', { ms: fin }); }
    const sec = Math.ceil(left / 1000);
    if (sec <= 10 && sec >= 1 && sec !== this.lastCount) { this.lastCount = sec; this.emit('count', { sec }); }
  }

  updateCrowd(dt, body) {
    const calm = body.calm();
    this.calmValue = calm.value;
    this.calmParts = calm.parts;
    const c = calm.value ?? 0.5;
    const target = 2 + 26 * c * c - (this.breathHint ? 4 : 0) - this.suspicion * 8 + (this.finale ? 4 : 0);
    const rate = target > this.crowd ? 0.0009 : 0.0016; // people drift in slower than they leave
    this.crowd += (target - this.crowd) * Math.min(1, rate * dt);
    this.crowd = Math.max(1, this.crowd);
    this.peakCrowd = Math.max(this.peakCrowd, this.crowd);

    // Tips: watchers toss coins, more of them when more people are watching.
    this.coinAcc += (dt / 1000) * this.crowd * 0.045;
    while (this.coinAcc >= 1) {
      this.coinAcc -= 1;
      const amount = [0.1, 0.2, 0.5, 1, 2][Math.floor(this.random() ** 2 * 5)] * this.mult * (this.finale ? 2 : 1);
      this.tips = Math.round((this.tips + amount) * 100) / 100;
      this.emit('coin', { amount, tips: this.tips, mult: this.mult });
    }

    // the streak survives small sways but not a tell the crowd can see
    const clean = !(this.tellNow && (this.tellNow.motion > 0 || this.tellNow.smile > 0 || this.tellNow.talk > 0));
    if (clean) this.stillStreak += dt;
    else {
      if (this.mult >= 2) this.emit('streakLost', { mult: this.mult, ms: this.stillStreak });
      this.stillStreak = 0;
    }
    let tier = 1;
    for (let i = 1; i < STREAK_TIERS.length; i++) if (this.stillStreak >= STREAK_TIERS[i]) tier = i + 1;
    if (tier !== this.mult) {
      const up = tier > this.mult;
      this.mult = tier;
      if (up) this.emit('streak', { mult: tier, ms: this.stillStreak });
    }
    this.bestStillStreak = Math.max(this.bestStillStreak, this.stillStreak);
  }

  updateBreath(dt, body) {
    const b = body.breathHeld();
    if (b.known && b.held) this.breathHeldMs += dt; else this.breathHeldMs = 0;
    const hint = this.breathHeldMs > 2000; // the window itself already covers 10 s of flat trace
    if (hint !== this.breathHint) {
      this.breathHint = hint;
      this.emit(hint ? 'breathHeld' : 'breathing', { ratio: b.ratio });
      if (hint) this.note('—', 'Breath', 'hint', `Chest trace went flat (swing ${(b.ratio * 100).toFixed(0)}% of your usual). Statues breathe: slow and low.`);
    }
  }

  updateStartle(body) {
    const s = this.startle;
    if (!s || s.done) return;
    const p = body.freshPulse();
    const band = body.pulseBand();
    if (!p || band == null) return;
    if (p.t <= s.signalT) return;
    s.peak = Math.max(s.peak ?? 0, p.bpm);
    if (p.bpm <= band && body.latestT - s.signalT > 3000) {
      s.done = true;
      s.recoveredAfterMs = body.latestT - s.signalT;
      this.emit('recovered', { ms: s.recoveredAfterMs });
      this.note(s.label, 'Pulse', 'recovered',
        `Back inside your calm band (≤ ${band.toFixed(0)} bpm) ${(s.recoveredAfterMs / 1000).toFixed(0)} s after the bang. Peak ${s.peak.toFixed(0)} bpm.`);
    }
  }

  beginEncounter(body) {
    const key = this.plan.shift();
    const bp = ENCOUNTERS[key];
    const lines = {};
    if (key === 'joker') { const j = JOKES[this.jokeIdx++ % JOKES.length]; lines.setup = j[0]; lines.punch = j[1]; }
    if (key === 'tourist') lines.question = QUESTIONS[this.qIdx++ % QUESTIONS.length];
    this.enc = { key, bp, phase: -1, left: 0, lines, checkT0: null, verdict: null };
    this.emit('arrive', { key, who: bp.who, label: bp.label });
    this.nextPhase(body);
  }

  nextPhase(body) {
    const e = this.enc;
    const prev = e.bp.phases[e.phase];
    if (prev?.check) this.evaluate(body, prev.check, true);
    e.phase++;
    const ph = e.bp.phases[e.phase];
    if (!ph) {
      this.emit('leave', { key: e.key });
      this.enc = null;
      this.gapLeft = 5000 + this.random() * 6000;
      return;
    }
    e.left = ph.ms;
    e.phaseElapsed = 0;
    if (ph.check && e.checkT0 == null && !ph.checkFromMs) e.checkT0 = body.latestT;
    const text = ph.say === 'setup' ? e.lines.setup : ph.say === 'punch' ? e.lines.punch
      : ph.say === 'question' ? e.lines.question : ph.say;
    this.emit('phase', { key: e.key, phase: ph.name, text: text || null, who: e.bp.who, check: ph.check || null, ms: ph.ms });
    if (ph.startle) {
      const p = body.freshPulse();
      this.startle = { label: e.bp.label, signalT: body.latestT, pulseAtBang: p?.bpm ?? null, peak: p?.bpm ?? null };
      this.emit('startle', {});
    }
  }

  stepEncounter(dt, body) {
    const e = this.enc;
    const ph = e.bp.phases[e.phase];
    e.left -= dt;
    e.phaseElapsed += dt;
    if (ph?.check && ph.checkFromMs && e.checkT0 == null && e.phaseElapsed >= ph.checkFromMs) e.checkT0 = body.latestT;
    if (ph?.check && e.checkT0 != null && !e.verdict) this.evaluate(body, ph.check, false);
    if (e.left <= 0) this.nextPhase(body);
  }

  /** Early crack mid-window, or the final verdict when the window closes. */
  evaluate(body, check, final) {
    const e = this.enc;
    if (e.verdict || e.checkT0 == null) return;
    const spec = CHECKS[check];
    const r = body[spec.fn](e.checkT0);
    const failed = check === 'blink' ? r.blinked : r.cracked;
    if (failed) {
      e.verdict = 'failed';
      if (spec.crack) this.crack(e, check, r);
      else this.ruinPhoto(e, r);
      return;
    }
    if (!final) return;
    // Keep the photographer's countdown and flash as one blink window.
    if (check === 'blink' && e.bp.phases[e.phase + 1]?.check === 'blink') return;
    if (r.samples < spec.minSamples) {
      e.verdict = 'unseen';
      this.note(e.bp.label, label(check), 'unseen', 'Not enough stable readings in this window, so it didn’t count either way.');
      this.emit('unseen', { key: e.key, check });
      return;
    }
    e.verdict = 'held';
    // beating a visitor pays: the crowd tosses a bonus and a few more stop to watch
    const bonus = Math.round(2 * this.mult * (this.finale ? 2 : 1) * 100) / 100;
    this.tips = Math.round((this.tips + bonus) * 100) / 100;
    this.crowd += 3;
    this.suspicion = Math.max(0, this.suspicion - 0.3);
    this.emit('held', { key: e.key, check, bonus, tips: this.tips });
    this.note(e.bp.label, label(check), 'held', evidence(check, r, false));
  }

  crack(e, check, r) {
    this.cracks.push({ by: e.bp.label, check });
    this.crowd *= 0.6;
    this.caughtCooldown = Math.max(this.caughtCooldown, 3500); // one tell, one crack
    if (this.mult >= 2) this.emit('streakLost', { mult: this.mult, ms: this.stillStreak });
    this.stillStreak = 0; this.mult = 1;
    this.note(e.bp.label, label(check), 'cracked', r.caught ? caughtEvidence(check) : evidence(check, r, true));
    this.emit('crack', { key: e.key, check, n: this.cracks.length, caught: !!r.caught, text: r.caught ? caughtLine(check) : crackLine(check) });
    if (this.cracks.length >= MAX_CRACKS) this.finish('crumbled');
  }

  ruinPhoto(e, r) {
    const lost = Math.min(this.tips, 1);
    this.tips = Math.round((this.tips - lost) * 100) / 100;
    this.note(e.bp.label, 'Blink', 'blinked', `Blinked during the countdown. The photo’s ruined (−£${lost.toFixed(2)}), no crack — blinking is human.`);
    this.emit('photoRuined', { lost, tips: this.tips });
  }

  note(who, what, verdict, text) { this.notes.push({ at: this.elapsed, who, what, verdict, text }); }

  finish(reason) {
    if (this.state === 'over') return;
    this.state = 'over';
    this.emit('over', this.summary(reason));
  }

  summary(reason = 'curtain') {
    return {
      reason,
      tips: this.tips,
      peakCrowd: Math.round(this.peakCrowd),
      cracks: this.cracks,
      bestStillMs: this.bestStillStreak,
      elapsedMs: this.elapsed,
      notes: this.notes,
      startle: this.startle,
    };
  }
}

function label(check) {
  return { smile: 'Smile', motion: 'Stillness', talk: 'Silence', blink: 'Blink' }[check];
}
function caughtLine(check) {
  return {
    motion: 'The crowd saw that. “IT MOVED!” A crack splits your shoulder.',
    smile: '“It SMILED!” The whole front row points. Crack.',
    talk: '“It TALKED!” Someone drops their coffee. Crack.',
  }[check] || 'The crowd caught you.';
}
function caughtEvidence(check) {
  return { motion: 'Kept moving past your line (head shift, turn or tilt) until the suspicion meter filled.', smile: 'Kept smiling past your line until the suspicion meter filled.', talk: 'Kept talking until the suspicion meter filled.' }[check];
}
function crackLine(check) {
  return {
    smile: 'You smiled. The kid is delighted. Your bronze is not.',
    motion: 'You flinched. The pigeon is unimpressed.',
    talk: 'You spoke! The tourist screams. A crack runs up your cheek.',
  }[check];
}
function evidence(check, r, failed) {
  if (check === 'smile') return `Peak smile ${r.peak.toFixed(0)}% (your line: ${r.limit.toFixed(0)}%)${failed ? ', held long enough to count' : ''}.`;
  if (check === 'motion') return `Peak head shift ${r.peak.toFixed(2)} eye-widths (your line: ${r.limit.toFixed(2)})${!failed && r.peak >= r.limit ? ', too brief to count' : ''}.`;
  if (check === 'talk') return failed ? `Talking detected for ${(r.ms / 1000).toFixed(1)} s.` : 'Not a word.';
  if (check === 'blink') return 'Eyes open for the whole countdown.';
  return '';
}
