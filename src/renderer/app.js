// Bronze — the app: screens, the main loop, and the wiring between the signal
// source, the referee (Body), the Show, the statue and the plaza.

import { Body } from '../core/body.js';
import { Show, ENCOUNTERS, SHOW_MS, MAX_CRACKS, STREAK_TIERS } from '../core/show.js';
import { Walk, ZONES } from '../core/walk.js';
import { LiveSource, PracticeSource, PAUSES } from './sources.js';
import { Statue } from './statue.js';
import { Scene, LIVE_DETAIL } from './scene.js';
import { Keepsake, drawPlaque } from './plaque.js';
const keepsake = new Keepsake();
let plaqueData = null;
import { Sound } from './audio.js';

const $ = (id) => document.getElementById(id);
const bridge = window.bronze;

const scene = new Scene($('stage'));
const statue = new Statue();
const sound = new Sound();
window.addEventListener('resize', () => scene.resize());

let mode = 'intro';          // intro | casting | show | act2 | walk | over
let walk = null;            // Act II: the Night Walk
let showSummary = null;
let source = null;
let body = null;
let show = null;
let validation = { code: 0, text: '' };
let lastPacketWall = 0;
let lastFaceWall = 0;      // last packet that carried face landmarks
let castingStart = 0;
let flags = {};
let lastBlinkWall = -1e9;
let poseEma = null;   // running average of your head pose while casting
let poseBase = null;  // frozen at curtain-up: the statue's "neutral"

/** Head yaw/pitch/roll (radians, display-mirrored) from the face landmarks. */
function rawPose(f) {
  if (!f?.le || !f?.re) return null;
  const [a, b] = f.le.x < f.re.x ? [f.le, f.re] : [f.re, f.le];
  const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
  const iod = Math.max(1, f.iod);
  const faceH = Math.max(1, Math.hypot(f.chin.x - mid.x, f.chin.y - mid.y));
  return {
    yaw: -((f.nose.x - mid.x) / iod) * 1.3,
    pitch: ((f.nose.y - mid.y) / faceH - 0.45) * 2.2,
    roll: Math.atan2(b.y - a.y, b.x - a.x),
  };
}

const CASTING = {
  live: { minMs: 45_000, maxMs: 100_000 },
  practice: { minMs: 10_000, maxMs: 20_000 },
};

// ---------------------------------------------------------------- screens ---
function screen(name) {
  scene.setMode({ intro: 'intro', settings: 'intro', patina: 'casting', show: 'show', end: 'over' }[name] ?? 'intro');
  for (const id of ['intro', 'settings', 'patina', 'end']) $(id).hidden = id !== name;
  $('hud').hidden = !(name === 'show');
  $('referee').hidden = !(name === 'show' || name === 'patina');
}

function toast(text, kind = '') {
  const el = document.createElement('div');
  el.className = `t ${kind}`;
  el.textContent = text;
  $('toast').replaceChildren(el);
}

async function refreshBest() {
  const best = await bridge.getBest();
  $('bestTake').textContent = best ? `Best take: £${best.tips.toFixed(2)} · ${best.cracks} crack${best.cracks === 1 ? '' : 's'} (${best.at})` : '';
}

// --------------------------------------------------------------- settings ---
$('btnSettings').onclick = async () => {
  const k = await bridge.getKey();
  $('keyStatus').textContent = k.key ? (k.source === 'env' ? 'Using the key from PRESAGE_API_KEY.' : 'A key is saved on this computer.') : 'No key saved yet.';
  $('deleteStatus').textContent = '';
  screen('settings');
};
$('btnBack').onclick = () => screen('intro');
$('btnGetKey').onclick = () => bridge.open('key');
$('btnSaveKey').onclick = async () => {
  try {
    await bridge.saveKey($('keyInput').value);
    $('keyInput').value = '';
    $('keyStatus').textContent = 'Saved (encrypted with your OS keychain).';
  } catch (e) {
    $('keyStatus').textContent = String(e.message || e).replace(/^Error invoking remote method '[^']+': (Error: )?/, '');
  }
};
$('btnDelete').onclick = async () => {
  const removed = await bridge.deleteAll();
  $('deleteStatus').textContent = removed.length ? `Deleted: ${removed.join(', ')}.` : 'There was nothing to delete.';
  refreshBest();
};

// ------------------------------------------------------------------- mute ---
bridge.getSettings().then((s) => { sound.setMuted(!!s.muted); $('btnMute').classList.toggle('off', !!s.muted); });
$('btnMute').onclick = async () => {
  const muted = !sound.muted;
  sound.setMuted(muted);
  $('btnMute').classList.toggle('off', muted);
  await bridge.setSettings({ muted });
};

// ---------------------------------------------------------------- casting ---
$('btnLive').onclick = async () => {
  sound.unlock();
  const k = await bridge.getKey();
  if (!k.key) {
    $('keyStatus').textContent = 'Add your Presage key first — it’s free.';
    screen('settings');
    return;
  }
  const cam = await bridge.askCamera();
  if (!cam.granted) {
    $('keyStatus').textContent = cam.status === 'denied'
      ? 'Camera access is off for Bronze. Turn it on in System Settings → Privacy & Security → Camera, then try again.'
      : 'Bronze needs the camera to referee your performance.';
    screen('settings');
    return;
  }
  beginCasting(new LiveSource(k.key));
};
$('btnPractice').onclick = () => { sound.unlock(); beginCasting(new PracticeSource()); };
$('btnCancel').onclick = () => stepDown();
$('btnStartShow').onclick = () => beginShow();

async function beginCasting(src) {
  await stopSource();
  source = src;
  source.diag = flags.diag;
  body = new Body();
  show = null;
  poseEma = null; poseBase = null;
  statue.patina = 0;
  statue.unlock();
  validation = { code: 0, text: '' };
  lastPacketWall = 0; lastFaceWall = 0;
  source.on('packet', (flat) => { body.ingest(flat); lastPacketWall = performance.now(); if (flat.landmarks.length) lastFaceWall = lastPacketWall; if (flat.blink.some((b) => b.on)) lastBlinkWall = performance.now(); });
  source.on('validation', (code, text) => { validation = { code, text }; });
  source.on('boost', (on) => { $('boostNote').hidden = !on; });
  source.on('recovering', (msg) => { toast(`${msg} Restarting the camera…`, 'bad'); });
  source.on('error', (msg, retryable) => {
    console.log('[game] camera lost during', mode);
    toast(msg, 'bad');
    $('patinaNote').textContent = `${msg}${retryable ? ' You can step down and try again.' : ''}`;
    // mid-show, close the curtain on what was played rather than waiting forever
    if (mode === 'show' && show && show.state !== 'over') show.finish('camera');
    if (mode === 'walk' && walk && walk.state !== 'over') walk.finish('camera');
    // between the acts: there's no camera to play Act II with, so go to the end card
    if (mode === 'act2') finishTake(showSummary, null);
  });
  $('hud').append($('modeTag'));
  $('modeTag').textContent = src.kind === 'practice' ? 'Practice — simulated signals' : 'Live — Presage SmartSpectra';
  $('modeTag').className = `mode-tag ${src.kind}`;
  $('refSource').textContent = src.kind === 'practice'
    ? 'Practice: simulated signals, no camera and no SDK.'
    : 'Live from the Presage SmartSpectra SDK, on this computer.';
  $('practiceKeys').hidden = src.kind !== 'practice';
  $('patinaNote').textContent = src.kind === 'practice' ? 'Practice mode: signals come from your keyboard, not a camera.' : '';
  $('btnStartShow').disabled = true;
  screen('patina');
  mode = 'casting';
  castingStart = performance.now();
  body.startCalibration();
  try {
    await source.start();
  } catch (e) {
    $('patinaNote').textContent = `Couldn’t start: ${e.message || e}`;
  }
}

function castingTick(now) {
  // The casting clock only runs while your face is being tracked.
  if (now - lastFaceWall > 1000) castingStart += Math.min(100, now - (castingTick.last || now));
  castingTick.last = now;
  const p = body.calibrationProgress();
  const elapsed = now - castingStart;
  const lim = CASTING[source.kind];
  const timeP = Math.min(1, elapsed / lim.minMs);
  const set = (id, v, label) => {
    $(id).querySelector('.bar i').style.width = `${Math.round(v * 100)}%`;
    $(id).querySelector('em').textContent = label;
    $(id).classList.toggle('done', v >= 1);
  };
  const cal = body.cal;
  const pulseMed = cal?.pulse.length ? median(cal.pulse) : null;
  set('pFace', Math.min(p.face, timeP), p.face >= 1 ? 'learned' : 'watching…');
  set('pPulse', p.pulse, pulseMed ? `${pulseMed.toFixed(0)} bpm · ${cal.pulse.length} steady readings` : 'waiting for steady readings…');
  set('pBreath', p.breath, cal?.breath.length ? `${median(cal.breath).toFixed(0)} breaths/min` : 'needs ~30 s of quiet breathing');
  const overall = Math.min(timeP, (p.face + p.pulse + p.breath) / 3);
  statue.patina = Math.max(statue.patina || 0, overall);
  const ready = elapsed >= lim.minMs && p.face >= 1;
  const allIn = p.pulse >= 1 && p.breath >= 1;
  $('btnStartShow').disabled = !ready;
  if (ready && allIn) {
    $('patinaTitle').textContent = 'Your statue is cast.';
    if (!castingTick.autoAt) castingTick.autoAt = now + 2500;
    if (now >= castingTick.autoAt) beginShow();
  } else if (ready && elapsed > lim.maxMs) {
    $('patinaTitle').textContent = 'Good enough to perform.';
    $('patinaNote').textContent = p.pulse < 1 ? 'No steady pulse yet (light, motion or distance). The crowd will judge your stillness and breathing instead.' : 'Breathing pace still settling — the crowd will lean on your pulse and stillness.';
  } else {
    $('patinaTitle').textContent = now - lastFaceWall < 1000 || !validation.code ? 'The bronze is setting…' : 'Let’s get you in frame.';
  }
}
const median = (xs) => { const s = [...xs].sort((a, b) => a - b); return s[s.length >> 1]; };

// ------------------------------------------------------------------- show ---
function beginShow() {
  if (mode !== 'casting') return;
  castingTick.autoAt = 0;
  const base = body.finishCalibration();
  statue.patina = 1;
  poseBase = poseEma ? { ...poseEma } : null;
  show = new Show({ emit: onShowEvent, durationMs: flags.short ? 60_000 : SHOW_MS, seed: flags.autoplay ? 9 : undefined });
  scene.hatCoins = 0;
  keepsake.reset();
  mode = 'show';
  screen('show');
  $('pause').hidden = true;
  show.start();
  sound.chime();
  toast(base.pulse ? `Curtain up. Your calm band: up to ${body.pulseBand().toFixed(0)} bpm.` : 'Curtain up. Hold still.', 'good');
}

// --- drama: the challenge banner, stamps, the meter's heartbeat ---------------
const DONT = { smile: 'DON’T SMILE', motion: 'DON’T MOVE', talk: 'DON’T SAY A WORD', blink: 'DON’T BLINK' };
let bannerTimer = 0;
function banner(text, { ms = 0, tone = '' } = {}) {
  const b = $('banner');
  clearTimeout(bannerTimer);
  b.className = `banner ${tone}`; b.hidden = false;
  $('bannerText').textContent = text;
  const d = $('bannerDrain');
  d.style.transition = 'none'; d.style.width = ms ? '100%' : '0';
  if (ms) { void d.offsetWidth; d.style.transition = `width ${ms}ms linear`; d.style.width = '0'; }
  // restart the drop-in animation
  b.style.animation = 'none'; void b.offsetWidth; b.style.animation = '';
  if (!ms) bannerTimer = setTimeout(() => { b.hidden = true; }, 1400);
}
function hideBanner() { clearTimeout(bannerTimer); $('banner').hidden = true; }
function stamp(html, tone = 'gold', extra = '') {
  const s = $('stamp');
  s.className = 'stamp'; void s.offsetWidth;
  s.innerHTML = html;
  s.className = `stamp go ${tone} ${extra}`;
}
function flash() { const v = $('vignette'); v.classList.remove('flash'); void v.offsetWidth; v.classList.add('flash'); }
let beatAt = 0;
function updateDrama(now) {
  const s = mode === 'walk' && walk && !walk.paused ? walk.alarm : show && !show.paused && mode === 'show' ? show.suspicion : 0;
  $('meterFill').style.width = `${(s * 100).toFixed(1)}%`;
  const ms = document.querySelector('.meter-stat');
  ms.classList.toggle('warm', s > 0.3 && s <= 0.65);
  ms.classList.toggle('hot', s > 0.65);
  $('meterWord').textContent = s > 0.85 ? 'THEY’RE ABOUT TO SHOUT' : s > 0.65 ? 'They’re staring…' : s > 0.3 ? 'Someone’s squinting' : 'They believe you';
  if (!$('vignette').classList.contains('flash')) $('vignette').style.opacity = Math.max(0, (s - 0.35) * 1.4).toFixed(2);
  // a heartbeat that quickens as they close in
  if (s > 0.45 && now - beatAt > 1100 - s * 600) { beatAt = now; sound.heartbeat(0.12 + s * 0.2); }
  if (show) {
    const m = show.mult, tiers = STREAK_TIERS;
    $('hudStreak').textContent = `×${m}`;
    const next = tiers[m] ?? null, prev = tiers[m - 1] ?? 0;
    $('streakFill').style.width = next == null ? '100%' : `${Math.min(100, ((show.stillStreak - prev) / (next - prev)) * 100)}%`;
    document.querySelector('.streak-stat').classList.toggle('hot', m >= 3);
  }
}

function onShowEvent(type, p) {
  switch (type) {
    case 'streak':
      stamp(`×${p.mult}<small>STILLNESS STREAK · COINS ×${p.mult}</small>`, 'gold');
      sound.cheer(); for (let i = 0; i < p.mult * 2; i++) setTimeout(() => scene.coin(), i * 90);
      maybeCapture(`streak-${p.mult}`);
      break;
    case 'streakLost': toast(`Streak lost (was ×${p.mult}). The crowd groans.`, 'bad'); sound.groan(); break;
    case 'finale':
      document.body.classList.add('finale');
      stamp(`FINAL ${Math.round(p.ms / 1000)} SECONDS<small>DOUBLE TIPS · SHARPER EYES</small>`, 'white');
      sound.sting(); sound.drumLoop(16, 150);
      maybeCapture('finale');
      break;
    case 'count': stamp(String(p.sec), p.sec <= 3 ? 'red' : 'white', 'count'); sound.tick(p.sec <= 3); break;
    case 'arrive':
      scene.arrive(p.key, p.who);
      if (p.key === 'pigeon') sound.flap();
      break;
    case 'phase': {
      const ph = ENCOUNTERS[p.key].phases.find((x) => x.name === p.phase);
      scene.phase(p.key, p.phase, ph?.ms ?? 1000, p.text);
      if (p.phase === 'perch') sound.coo();
      if (p.phase === 'punchline') sound.laugh();
      if (p.phase === 'countdown') [0, 1, 2].forEach((i) => sound.tone(880, 0.08, { gain: 0.06, at: i * 1 }));
      if (p.phase === 'flash') sound.shutter();
      if (p.phase === 'bang') { sound.drum(); sound.drumLoop(10); }
      if (p.phase === 'leave' && p.key === 'pigeon') sound.flap();
      if (p.check) { banner(DONT[p.check], { ms: p.ms }); sound.whoosh(); }
      maybeCapture(`${p.key}-${p.phase}`);
      break;
    }
    case 'leave': scene.leave(p.key); hideBanner(); break;
    case 'coin': scene.coin(); break;
    case 'crack':
      statue.addCrack(p.n * 7 + 3);
      scene.crack();
      sound.crack();
      toast(p.text, 'bad');
      flash();
      if (p.caught) { banner('THEY SAW THAT!', { tone: 'bad' }); stamp(`CRACK<small>THE CROWD CAUGHT YOU · ${p.n}/${MAX_CRACKS}</small>`, 'red'); scene.murmur(['IT MOVED!', 'IT’S ALIVE!', 'I KNEW IT!'][p.n % 3]); }
      else { banner('CRACK!', { tone: 'bad' }); stamp(`CRACK<small>${p.n} OF ${MAX_CRACKS}</small>`, 'red'); }
      setTimeout(() => maybeCapture(`crack-${p.n}`), 400);
      break;
    case 'held': scene.held(); sound.held(); sound.cheer(); banner('HELD!', { tone: 'good' }); stamp(`+£${p.bonus.toFixed(2)}<small>THE CROWD TOSSES A BONUS</small>`, 'gold'); for (let i = 0; i < 6; i++) setTimeout(() => scene.coin(), i * 70); toast({ smile: 'Straight face. The kid gives up.', motion: 'Didn’t even twitch. The pigeon is bored.', talk: 'Not a word. The tourist wanders off.', blink: 'Perfect photo. Eyes open.' }[p.check], 'good'); break;
    case 'unseen': hideBanner(); toast('The crowd couldn’t see that one — it doesn’t count.'); break;
    case 'photoRuined': toast('You blinked. Ruined photo — they take a coin back.', 'bad'); break;
    case 'breathHeld': $('hint').textContent = 'You’re holding your breath. Statues breathe too — slow and low.'; $('hint').hidden = false; break;
    case 'breathing': $('hint').hidden = true; break;
    case 'recovered': toast(`Pulse back in your calm band after ${(p.ms / 1000).toFixed(0)} s.`, 'good'); break;
    case 'pause': scene.paused = true; $('pause').hidden = false; break;
    case 'resume': scene.paused = false; $('pause').hidden = true; break;
    case 'over': endShow(p); break;
    default: break;
  }
}

// -------------------------------------------------------------- Act II ---
// After the show the bronze climbs down and crosses the old town. Same camera,
// same body: move only while nobody's looking, freeze for real when they do.
async function endShow(summary) {
  if (summary.reason !== 'camera' && source) return offerWalk(summary);
  return finishTake(summary, null);
}

function offerWalk(summary) {
  showSummary = summary;
  mode = 'act2';
  document.body.classList.remove('finale'); hideBanner(); $('vignette').style.opacity = 0;
  $('hint').hidden = true; $('pause').hidden = true; scene.paused = false;
  $('hud').hidden = true;
  scene.setMode('over');
  $('act2').hidden = false;
  $('toast').replaceChildren();
  if (summary.reason === 'crumbled') sound.laugh(); else sound.applause(3);
  setTimeout(() => sound.sting(), 600);
  maybeCapture('act2');
  // build the town once the card is up, so "Climb down" is instant
  const w = nextWalk = new Walk({ emit: onWalkEvent, seed: flags.autoplay ? 5 : Math.floor(Math.random() * 1e6) });
  setTimeout(() => { if (mode === 'act2' && nextWalk === w) scene.prepareTown(w); }, 900);
}
let nextWalk = null;

function beginWalk() {
  if (mode !== 'act2') return;
  $('act2').hidden = true;
  walk = nextWalk; nextWalk = null;
  scene.enterTown(walk);
  mode = 'walk';
  $('walkHud').hidden = false; $('walkKeys').hidden = false; $('practiceKeys').hidden = true;
  $('walkHud').append($('modeTag'));   // keep the live/practice label on screen in Act II
  $('referee').hidden = false;
  sound.setCrowd(0);
  walkKeys.clear();
  walk.start();
  updateWalkHud.dawnWarned = false;
  sound.whoosh();
}
$('btnClimb').onclick = () => beginWalk();
$('btnSkipWalk').onclick = () => { if (mode === 'act2') finishTake(showSummary, null); };

const walkKeys = new Set();
const WALK_KEYS = new Set(['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Shift']);
window.addEventListener('keydown', (e) => {
  if (mode === 'act2' && e.key === 'Enter') { beginWalk(); return; }
  if (mode === 'walk' && WALK_KEYS.has(e.key)) { walkKeys.add(e.key); e.preventDefault(); }
});
window.addEventListener('keyup', (e) => walkKeys.delete(e.key));
window.addEventListener('blur', () => walkKeys.clear());
function walkInput() {
  if (source?.scriptedWalk) return source.scriptedWalk(walk);
  const k = walkKeys;
  return { dx: (k.has('ArrowRight') ? 1 : 0) - (k.has('ArrowLeft') ? 1 : 0), dz: (k.has('ArrowDown') ? 1 : 0) - (k.has('ArrowUp') ? 1 : 0), quiet: k.has('Shift') };
}

const WHO = { couple: 'The couple on the bench', sweeper: 'The street sweeper', guard: 'The night guard', dog: 'The dog', warden: 'The fountain warden' };
function onWalkEvent(type, p) {
  switch (type) {
    case 'zone':
      $('wZone').textContent = p.zone.name;
      stamp(`${p.zone.name.toUpperCase()}<small>${['STAY OUT OF THE LIGHT ON THE COBBLES', 'MIND THE GUARD’S LANTERN · AND THE DOG', 'THE MERMAID IS WAITING'][p.i]}</small>`, 'white');
      if (p.i) sound.sting();
      maybeCapture(`walk-zone-${p.i}`);
      break;
    case 'telegraph': sound.tone(660, 0.12, { type: 'triangle', gain: 0.05 }); sound.tone(520, 0.16, { type: 'triangle', gain: 0.05, at: 0.12 }); break;
    case 'look': sound.whoosh(); break;
    case 'frozenSave':
      toast(['Just a statue. They look away.', 'Bronze. Definitely bronze.', 'Held it. Not a flicker.'][walk.frozenSaves % 3], 'good');
      sound.held();
      if (walk.frozenSaves === 1) maybeCapture('walk-frozen');
      break;
    case 'closeCall': banner('THEY’RE SQUINTING…', { tone: 'bad' }); sound.heartbeat(0.3); break;
    case 'caught':
      statue.addCrack(p.n * 7 + 3);
      scene.town?.caught(performance.now()); scene.hitAt = performance.now();
      sound.crack(); sound.groan(); flash();
      banner('SPOTTED!', { tone: 'bad' });
      stamp(`SPOTTED<small>${(WHO[p.key] || 'Someone').toUpperCase()} SAW YOU MOVE · ${p.n}/3</small>`, 'red');
      toast('“Did that statue just…?” Back to the start of the street.', 'bad');
      setTimeout(() => maybeCapture('walk-caught'), 300);
      break;
    case 'dogWakes':
      banner('WOOF!', { tone: 'bad' });
      sound.tone(320, 0.12, { type: 'square', gain: 0.07 }); sound.tone(280, 0.14, { type: 'square', gain: 0.07, at: 0.18 });
      toast(p.why === 'heart' ? `The dog heard your heart: ${p.bpm.toFixed(0)} bpm, over your calm line of ${p.band.toFixed(0)}. The guard turns round.` : 'The dog heard you hop. The guard turns round.', 'bad');
      maybeCapture('walk-dog');
      break;
    case 'dogSleeps': toast('The dog settles back down.'); break;
    case 'item':
      stamp(`${p.key === 'hat' ? '🎩' : '🌹'}<small>YOU FOUND ${p.name.toUpperCase()}</small>`, 'gold');
      sound.cheer();
      maybeCapture(`walk-item-${p.key}`);
      break;
    case 'needItems': toast(`She won’t meet a statue without ${p.missing.join(' and ')}.`); break;
    case 'pause': scene.paused = true; $('pause').hidden = false; break;
    case 'resume': scene.paused = false; $('pause').hidden = true; break;
    case 'over':
      if (p.reason === 'mermaid') { stamp('REUNITED<small>THE MERMAID TAKES THE ROSE</small>', 'gold'); sound.applause(4); }
      else if (p.reason === 'dawn') { stamp('DAWN<small>BACK ON THE PLINTH BEFORE ANYONE WAKES</small>', 'white'); sound.chime(); }
      else if (p.reason === 'caught') { stamp('CAUGHT<small>THE TOWN KNOWS YOUR SECRET</small>', 'red'); sound.laugh(); }
      maybeCapture('walk-over');
      setTimeout(() => finishTake(showSummary, p), p.reason === 'camera' ? 0 : 2600);
      break;
    default: break;
  }
}

function updateWalkHud() {
  if (!walk) return;
  $('wTime').textContent = fmtTime(walk.timeLeft());
  $('wTime').classList.toggle('dawn', walk.timeLeft() < 60_000);
  if (walk.timeLeft() < 60_000 && !updateWalkHud.dawnWarned) { updateWalkHud.dawnWarned = true; toast('The sky is getting lighter. One minute to dawn.', 'bad'); sound.sting(); }
  $('wItems').innerHTML = walk.level.items.map((i) => `<span class="${i.got ? 'got' : ''}">${i.key === 'hat' ? '🎩' : '🌹'}</span>`).join(' ');
  $('wCracks').textContent = '◆'.repeat(walk.cracks) + '◇'.repeat(3 - walk.cracks);
  const a = walk.alarm;
  $('wAlarm').style.width = `${(a * 100).toFixed(1)}%`;
  const st = $('wAlarmStat');
  st.classList.toggle('warm', a > 0.25 && a <= 0.6); st.classList.toggle('hot', a > 0.6);
  $('wAlarmWord').textContent = walk.hidden ? 'Hidden in a bush' : walk.posed ? 'Posing on a pedestal' : a > 0.6 ? 'They’re staring at you' : walk.seenBy ? `${WHO[walk.seenBy] || 'Someone'} is looking` : 'Nobody’s looking';
}

async function finishTake(summary, walked) {
  walkKeys.clear();
  nextWalk = null; scene.dropNextTown();
  if (scene.town) { scene.leaveTown(); }
  $('walkHud').hidden = true; $('walkKeys').hidden = true; $('act2').hidden = true;
  walk = null;
  mode = 'over';
  document.body.classList.remove('finale'); hideBanner(); $('vignette').style.opacity = 0;
  $('hint').hidden = true;
  $('pause').hidden = true;
  scene.paused = false;
  if (summary.reason === 'camera') { $('endEyebrow').textContent = 'Curtain, early'; $('endTitle').textContent = 'The camera stopped, so the show closed here.'; sound.applause(2); }
  else if (summary.reason === 'crumbled') { $('endEyebrow').textContent = 'Crumbled'; $('endTitle').textContent = 'The statue cracked one time too many.'; sound.laugh(); }
  else { $('endEyebrow').textContent = 'Curtain'; $('endTitle').textContent = summary.cracks.length ? 'The plaza applauds (mostly).' : 'Not a crack. The plaza roars.'; sound.applause(4); }
  $('eTips').textContent = `£${summary.tips.toFixed(2)}`;
  $('eCrowd').textContent = summary.peakCrowd;
  $('eCracks').textContent = `${summary.cracks.length}/${MAX_CRACKS}`;
  $('eStill').textContent = `${Math.round(summary.bestStillMs / 1000)} s`;
  const notes = $('eNotes');
  notes.replaceChildren(...summary.notes.map((n) => {
    const li = document.createElement('li');
    li.className = n.verdict;
    const b = document.createElement('b');
    b.textContent = `${fmtTime(n.at)} · ${n.who} · ${n.what}: `;
    li.append(b, document.createTextNode(n.text));
    return li;
  }));
  if (!summary.notes.length) notes.innerHTML = '<li>No tests were judged.</li>';
  if (walked && walked.reason !== 'camera') {
    const li = document.createElement('li');
    li.className = walked.reason === 'mermaid' ? 'held' : 'cracked';
    const b = document.createElement('b');
    b.textContent = `Act II · Night Walk · ${{ mermaid: 'reached the Mermaid', dawn: `dawn broke in ${ZONES[walked.zone].name}`, caught: `caught in ${ZONES[walked.zone].name}` }[walked.reason]}: `;
    li.append(b, document.createTextNode(`${walked.frozenSaves} time${walked.frozenSaves === 1 ? '' : 's'} someone looked straight at you and saw only bronze; ${walked.closeCalls} close call${walked.closeCalls === 1 ? '' : 's'}; spotted ${walked.cracks} time${walked.cracks === 1 ? '' : 's'}; found ${walked.items.length ? walked.items.map((k) => (k === 'hat' ? 'your hat' : 'the rose')).join(' and ') : 'nothing'}.`));
    notes.prepend(li);
    if (walked.reason === 'mermaid') { $('endEyebrow').textContent = 'Curtain · and a midnight reunion'; }
  }
  plaqueData = makePlaqueData(summary);
  const pc = $('ePlaque');
  const pctx = pc.getContext('2d');
  pctx.clearRect(0, 0, pc.width, pc.height);
  drawPlaque(pctx, 0, 0, pc.width, pc.height, plaqueData);
  if (source?.kind === 'live') {
    const r = await bridge.offerBest({ tips: summary.tips, cracks: summary.cracks.length, peakCrowd: summary.peakCrowd });
    $('eBest').textContent = r.isNew ? 'A new best take!' : `Best take so far: £${r.best.tips.toFixed(2)}.`;
  } else $('eBest').textContent = 'Practice takes aren’t saved.';
  $('postcardStatus').textContent = '';
  await stopSource(); // the camera goes off as soon as the show ends
  screen('end');
  maybeCapture('end');
}

const fmtTime = (ms) => { const s = Math.max(0, Math.round(ms / 1000)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };

$('btnAgain').onclick = () => { if (lastKind === 'practice') beginCasting(new PracticeSource()); else $('btnLive').onclick(); };
$('btnHome').onclick = () => { mode = 'intro'; screen('intro'); refreshBest(); };
$('btnPostcard').onclick = async () => {
  const url = makePostcard();
  const saved = await bridge.savePostcard(url);
  $('postcardStatus').textContent = saved ? `Saved to ${saved}` : 'Not saved.';
};

function makePlaqueData(summary) {
  const base = body?.baseline;
  const live = source?.kind === 'live';
  const date = new Date().toLocaleDateString(undefined, { day: 'numeric', month: 'long', year: 'numeric' });
  const vitals = [];
  if (base?.pulse) vitals.push(`resting pulse ${Math.round(base.pulse)} bpm`);
  if (base?.breath) vitals.push(`${Math.round(base.breath)} breaths a minute`);
  const calm = keepsake.calmShare();
  const show = [];
  if (calm != null) show.push(`calm ${Math.round(calm * 100)}% of the show`);
  show.push(`stillest ${Math.round(summary.bestStillMs / 1000)} s`);
  show.push(`£${summary.tips.toFixed(2)} in the hat`);
  return {
    title: summary.reason === 'crumbled' ? 'UNTITLED (CRACKED)' : 'UNTITLED (YOU)',
    date: `${live ? 'Cast live in bronze' : 'A practice cast'} · ${date}`,
    breath: keepsake.breath,
    lines: [vitals.length ? cap1(vitals.join(' · ')) : null, cap1(show.join(' · '))].filter(Boolean),
  };
}
const cap1 = (s) => s.charAt(0).toUpperCase() + s.slice(1);

function makePostcard() {
  const W = 1500, H = 1500;
  const c = document.createElement('canvas'); c.width = W; c.height = H;
  const x = c.getContext('2d');
  x.fillStyle = '#f3e6cf'; x.fillRect(0, 0, W, H);
  const src = scene.snapshot();
  const s = Math.min((W - 100) / src.width, 860 / src.height);
  const dw = src.width * s, dh = src.height * s;
  x.drawImage(src, (W - dw) / 2, 50, dw, dh);
  x.strokeStyle = '#9c6a30'; x.lineWidth = 3; x.strokeRect((W - dw) / 2, 50, dw, dh);
  if (plaqueData) drawPlaque(x, 150, 50 + dh + 50, W - 300, (W - 300) * 0.42, plaqueData);
  x.fillStyle = '#5a3a1a'; x.textAlign = 'center';
  x.font = 'italic 28px "Iowan Old Style", Palatino, Georgia, serif';
  x.fillText('Greetings from the plinth — Bronze', W / 2, H - 45);
  return c.toDataURL('image/png');
}

let lastKind = 'practice';
bridge.onStop?.(() => stopSource());
async function stopSource() {
  if (!source) return;
  lastKind = source.kind;
  const s = source; source = null;
  $('practiceKeys').hidden = true;
  await s.stop();
}

async function stepDown() {
  await stopSource();
  mode = 'intro';
  screen('intro');
}

/** Why the game is waiting, in words you can act on. */
function pauseReason(now) {
  if (source.recovering) return 'The camera dropped out. Restarting it…';
  if (now - lastPacketWall >= 2000) return 'Waiting for the camera…';
  return validation.code ? validation.text : 'Hold still a moment. Finding your face…';
}

// The framing preview: exactly the view Presage is measuring, with an outline to
// fill. Shown while casting and whenever the show is paused, because bad framing
// is the one thing only you can fix.
function updatePreview(now) {
  const want = source?.kind === 'live' && (mode === 'casting' || ((mode === 'show' || mode === 'walk') && !$('pause').hidden));
  const el = $('framing');
  el.hidden = !want;
  if (!want) return;
  const v = $('framingVideo');
  if (v.srcObject !== source.video.srcObject) { v.srcObject = source.video.srcObject; v.play().catch(() => {}); }
  const tracked = now - lastFaceWall < 1000;
  el.classList.toggle('ok', tracked);
  $('framingText').textContent = tracked ? 'Presage is tracking you. Stay like this.' : source.recovering || now - lastPacketWall >= 2000 ? 'Starting the camera…' : validation.text || 'Finding your face…';
}

// ------------------------------------------------------------------- loop ---
let lastFrame = performance.now();
let hudAt = 0;
let statueAt = 0, renderAt = 0;
// Frame-rate governor (live only). The SDK's frame loop shares this thread and
// gives up below ~25 camera fps, so if our rendered frames slow down we draw
// fewer townsfolk (the crowd count itself is unchanged) and let them back as
// the frame rate recovers. It watches the rAF cadence, which drops before the camera does.
const gov = { at: 0, frames: 0, cap: Infinity };
function governFps(now, lite) {
  if (!lite) { gov.cap = Infinity; scene.setDetail(LIVE_DETAIL); scene.crowdView.maxShown = Infinity; gov.at = now; gov.frames = 0; return; }
  gov.frames++;
  if (now - gov.at < 2000) return;
  const fps = gov.frames * 1000 / (now - gov.at);
  gov.at = now; gov.frames = 0;
  const shown = Math.round(scene.crowdView.shown || 0);
  // fps here is the rAF cadence (60 when idle). In live runs it fell below ~50
  // just before the camera dropped under the SDK's 25 fps floor.
  if (fps < 52) gov.cap = Math.max(6, Math.min(gov.cap, shown) - 3);
  else if (fps > 57 && gov.cap < 40) gov.cap += 1;
  scene.crowdView.maxShown = gov.cap;
  // Still slow with a thinner crowd (long sessions warm the laptop up): drop
  // resolution a step too. It stays down until the next take, so it can't flicker.
  if (fps < 44 && mode !== 'act2') scene.setDetail(Math.max(0.8, scene.detail - 0.2));
  if (flags.autoplay === 'live' && fps < 52) console.log('[probe] governor fps', fps.toFixed(1), 'cap', gov.cap);
}
function frame(now) {
  // Live: cap at ~30 fps to leave the thread to the SmartSpectra frame loop. This
  // covers every screen where the camera is on, the Act II offer included: at
  // full quality there the camera fell to 11 fps and the SDK shut itself down.
  const lite = source?.kind === 'live';
  scene.setLite(lite);
  governFps(now, lite);
  // Behind the Act II card the plaza is scenery: 10 fps there buys time to build the town.
  if (lite && now - renderAt < (mode === 'act2' ? 100 : 30)) { requestAnimationFrame(frame); return; }
  renderAt = now;
  const dt = Math.min(100, now - lastFrame);
  lastFrame = now;
  const img = source?.image;
  const srcW = img?.videoWidth || img?.width || 0;
  const srcH = img?.videoHeight || img?.height || 0;
  let statueCanvas = null;
  let headTop = null;

  if (source && body) {
    if (mode === 'casting') castingTick(now);
    const ready = !PAUSES.has(validation.code) && now - lastPacketWall < 2000 && now - lastFaceWall < 2500 && body.latestT != null;
    if (mode === 'show' && show) {
      show.tick(dt, body, ready);
      if (show?.paused) $('pauseText').textContent = pauseReason(now);
      scene.crowd = show.crowd;
      sound.setCrowd(show.crowd);
    } else if (mode === 'walk' && walk) {
      walk.tick(dt, walkInput(), body, ready);
      if (walk.paused) $('pauseText').textContent = pauseReason(now);
    } else if (flags.autoplay !== 'tour') {
      scene.crowd = 2;
    }
    statue.aim(body.face, source.sdkScale ? 1 / source.sdkScale : 1);
    // Live: re-cast the bronze at ~12 Hz, so the SDK's frame loop keeps the camera above 25 fps.
    if (srcW && (source?.kind !== 'live' || now - statueAt > 80)) { statueAt = now; if (now - lastFaceWall < 600) { statueCanvas = statue.render(img, srcW, srcH); if (statue.hair != null) scene.bust.setHair(statue.hair / 0.5); } } // no face: keep the last cast
    scene.setPatina(mode === 'casting' ? Math.min(0.999, statue.patina || 0) : 1);
    const rp = rawPose(body.face);
    if (rp) {
      if (mode === 'casting') {
        if (!poseEma) poseEma = { ...rp };
        for (const k of ['yaw', 'pitch', 'roll']) poseEma[k] += (rp[k] - poseEma[k]) * 0.03;
      }
      const base = mode === 'show' || mode === 'walk' ? poseBase : poseEma;
      scene.setPose(base ? { yaw: rp.yaw - base.yaw, pitch: rp.pitch - base.pitch, roll: rp.roll - base.roll } : null);
    }
    const bp = breathPhase(body);
    scene.setBreath(bp);
    if (mode === 'show' && show && !show.paused) keepsake.sample(now, bp, show.calmValue);
    if (mode === 'show' && show && !show.paused) noticeTells(now);
    else scene.suspicion = 0;
    if (now - hudAt > 120) { hudAt = now; updateHud(now); updatePreview(now); if (mode === 'walk') updateWalkHud(); }
    updateDrama(now);
  } else if (mode === 'over' || mode === 'intro') {
    if (!$('framing').hidden) { $('framing').hidden = true; $('framingVideo').srcObject = null; }
    statueCanvas = statue.ready ? statue.out : null;
    scene.setPatina(1);
    scene.setPose(null);
  }
  scene.draw(statueCanvas, headTop, now);
  requestAnimationFrame(frame);
}
scene.onCoinLand = () => sound.coin();

/** Where you are in your breath, 0 (out) to 1 (in), from the last ~12 s of chest trace. */
function breathPhase(b) {
  const c = b.chest;
  if (c.length < 8) return null;
  const cut = c.at(-1).t - 12000;
  let lo = Infinity, hi = -Infinity;
  for (let i = c.length - 1; i >= 0 && c[i].t >= cut; i--) { lo = Math.min(lo, c[i].v); hi = Math.max(hi, c[i].v); }
  return hi - lo > 1e-6 ? (c.at(-1).v - lo) / (hi - lo) : 0.5;
}

// The crowd notices when you nearly give yourself away: how close your head
// shift and smile are to your own lines (and any talking) leans them in, and
// past ~75% someone whispers about it. This never counts against you; it's
// the warning a real living statue gets from the front row. Keep it up past
// your lines and the suspicion meter fills (core/show.js): full means caught.
const TELLS = {
  motion: ['Did it just move?', 'I saw it twitch!', 'Its head moved. I swear.', 'Is that a real person?'],
  smile: ['Is it… smiling?', 'Look, the corner of its mouth!', 'It thinks that was funny.'],
  talk: ['Did the statue just say something?', 'I heard it mumble!'],
};
let tellAt = 0, tellIdx = 0;
function noticeTells(now) {
  const mv = body.motion.at(-1), ex = body.expression.at(-1);
  const m = mv ? mv.d / body.motionLimit() : 0;
  const sm = ex && ex.stable !== false ? ex.happy / (body.baseline ? body.smileLimit() : 55) : 0;
  const tk = body.isTalking(600) ? 1 : 0;
  const level = Math.max(m, sm, tk);
  // the crowd leans in as you near your lines, and harder as the meter fills
  scene.suspicion = Math.max(show?.suspicion ?? 0, Math.min(1, Math.max(0, (level - 0.45) / 0.45)));
  if ((level < 0.75 && (show?.suspicion ?? 0) < 0.45) || now - tellAt < 5000) return;
  const kind = tk ? 'talk' : sm > m ? 'smile' : 'motion';
  const lines = TELLS[kind];
  const line = lines[tellIdx++ % lines.length];
  if (scene.murmur(line)) {
    tellAt = now; sound.murmur();
    if (flags.autoplay === 'live') { console.log('[probe] murmur', kind, JSON.stringify(line), 'level', level.toFixed(2)); setTimeout(() => bridge.capture(`live-murmur-${tellIdx}`), 300); }
  }
}

function updateHud(now) {
  if (show) {
    $('hudTime').textContent = fmtTime(show.timeLeft());
    $('hudTips').textContent = `£${show.tips.toFixed(2)}`;
    $('hudCrowd').textContent = Math.round(show.crowd);
    $('hudCracks').textContent = '◆'.repeat(show.cracks.length) + '◇'.repeat(MAX_CRACKS - show.cracks.length);
  }
  // referee panel
  const bar = (rowKey, frac, lineFrac, over) => {
    const row = document.querySelector(`#referee .row[data-k="${rowKey}"]`);
    const i = row.querySelector('.bar i'); const b = row.querySelector('.bar b');
    if (i) { i.style.width = `${Math.max(0, Math.min(1, frac)) * 100}%`; i.classList.toggle('over', !!over); }
    if (b) b.style.left = `${Math.max(0, Math.min(1, lineFrac ?? 0.5)) * 100}%`;
  };
  const active = show?.enc && ENCOUNTERS[show.enc.key].phases[show.enc.phase]?.check;
  for (const r of document.querySelectorAll('#referee .row')) r.classList.toggle('active', r.dataset.k === { smile: 'smile', motion: 'still', talk: 'talk', blink: 'blink' }[active]);

  const p = body.freshPulse();
  const band = body.pulseBand();
  if (p) {
    $('rPulse').textContent = `${p.bpm.toFixed(0)} bpm${band ? ` · band ≤ ${band.toFixed(0)}` : ''}`;
    bar('pulse', (p.bpm - 40) / 80, band ? (band - 40) / 80 : null, band && p.bpm > band);
  } else $('rPulse').textContent = body.pulse ? 'settling…' : 'waiting…';
  const br = body.breathRate;
  $('rBreath').textContent = br ? `${br.bpm.toFixed(0)}/min${br.stable ? '' : ' (settling)'}` : 'needs ~30 s';
  const ex = body.expression.at(-1);
  const sLim = body.baseline ? body.smileLimit() : 55;
  if (ex) { $('rSmile').textContent = `${ex.happy.toFixed(0)}% · line ${sLim.toFixed(0)}%`; bar('smile', ex.happy / 100, sLim / 100, ex.happy >= sLim); }
  const mv = body.motion.at(-1);
  const mLim = body.motionLimit();
  if (mv) { $('rStill').textContent = `${mv.d.toFixed(2)} · line ${mLim.toFixed(2)}`; bar('still', mv.d / (mLim * 2), 0.5, mv.d >= mLim); }
  $('rTalk').textContent = body.isTalking(600) ? 'yes' : 'no';
  $('rBlink').textContent = now - lastBlinkWall < 500 ? 'blink' : '—';
  const calm = show ? show.calmValue : body.calm().value;
  $('rCalm').textContent = calm == null ? '—' : `${Math.round(calm * 100)}%`;
  bar('calm', calm ?? 0, null, false);
}

// -------------------------------------------------------- smoke-test hooks ---
const captured = new Set();
function maybeCapture(name) {
  if (!flags.autoplay || captured.has(name)) return;
  captured.add(name);
  setTimeout(() => bridge.capture(name), 120);
}

async function boot() {
  flags = await bridge.flags();
  flags.short = flags.autoplay === 'practice' || flags.autoplay === 'walk';
  screen('intro');
  refreshBest();
  requestAnimationFrame(frame);
  if (flags.diag) window.__bronze = { statue, scene };
  if (flags.autoplay === 'practice') runSmoke();
  if (flags.autoplay === 'tour') runTour();
  if (flags.autoplay === 'walk') runWalkSmoke();
  if (flags.autoplay === 'live') runLiveProbe();
}

async function runSmoke() {
  await new Promise((r) => setTimeout(r, 800));
  maybeCapture('intro');
  $('btnPractice').onclick();
  await new Promise((r) => setTimeout(r, 6000));
  maybeCapture('casting');
  // A scripted "player": holds still, but smiles at the first punchline and talks to the tourist.
  const t0 = performance.now();
  source.scripted = () => {
    const keys = new Set();
    const ph = show?.enc ? ENCOUNTERS[show.enc.key].phases[show.enc.phase]?.name : null;
    if (ph === 'punchline' && !runSmoke.smiled) { keys.add('s'); }
    if (ph === 'ask') keys.add('t');
    if (performance.now() - t0 > 30000 && performance.now() - t0 < 46000) keys.add('h');
    // fidget between visitors until the meter runs hot (then freeze, before they shout)
    if (!show?.enc && runSmoke.smiled && !runSmoke.fidgeted) {
      if ((show?.suspicion ?? 0) > 0.7) { runSmoke.fidgeted = true; maybeCapture('suspicion'); }
      else keys.add('m');
    }
    return keys;
  };
  const iv = setInterval(() => {
    if (show?.cracks.length && !runSmoke.smiled) runSmoke.smiled = true;
    if (mode === 'show') maybeCapture('show');
    if (mode === 'act2' && !runSmoke.skipped) { runSmoke.skipped = true; setTimeout(() => $('btnSkipWalk').click(), 1500); }
    if (mode === 'over') { clearInterval(iv); setTimeout(() => bridge.quit(), 1500); }
  }, 500);
}

// Act II smoke (--autoplay=walk): skips to the walk, then a scripted player
// crosses town. It gets caught once on purpose, lets its pulse race by the dog,
// and otherwise freezes whenever someone is (about to be) looking.
async function runWalkSmoke() {
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  await wait(800);
  $('btnPractice').onclick();
  while (mode !== 'show') await wait(200);
  await wait(1500);
  show.finish('curtain');
  await wait(1800);
  $('btnClimb').click();
  const route = [[3.6, -5], [1.6, -18], [-1.2, -27.5], [-0.6, -33], [-3.7, -36], [3.1, -37.2], [0.6, -40], [0.5, -47], [-3.8, -53], [0, -60.2]];
  let leg = 0, mistake = true, dogDone = false;
  source.scripted = () => {
    const keys = new Set();
    const dog = walk?.level.watchers.find((w) => w.key === 'dog');
    if (walk && !dogDone && dog && Math.hypot(walk.player.x - dog.x, walk.player.z - dog.z) < 4) keys.add('p');
    if (dog?.state === 'awake') dogDone = true;
    return keys;
  };
  source.scriptedWalk = (w) => {
    if (!w || w.state !== 'walk') return {};
    const p = w.player;
    if (w.cracks > 0) mistake = false;
    const [tx, tz] = route[Math.min(leg, route.length - 1)];
    const dx = tx - p.x, dz = tz - p.z;
    if (Math.hypot(dx, dz) < 0.3) { leg++; return {}; }
    const danger = w.level.watchers.some((x) => w.sees(x) || (x.state === 'telegraph' && Math.hypot(p.x - x.x, p.z - x.z) < x.range + 2));
    if (danger && !(mistake && w.seenBy === 'couple') && !w.hidden) return {};
    return { dx, dz, quiet: Math.hypot(p.x - 1.6, p.z + 42) < 5.5 };
  };
  const iv = setInterval(() => {
    if (mode === 'walk' && walk) {
      maybeCapture('walk-start');
      if (walk.hidden) maybeCapture('walk-hidden');
      if (walk.posed && walk.seenBy) maybeCapture('walk-posed');
      if (walk.seenBy && !walk.player.moving && !walk.hidden) maybeCapture('walk-seen');
      if (Math.random() < 0.06) console.log('[walk]', JSON.stringify({ x: +walk.player.x.toFixed(1), z: +walk.player.z.toFixed(1), leg: route.length, alarm: +walk.alarm.toFixed(2), seen: walk.seenBy, cracks: walk.cracks, t: Math.round(walk.elapsed / 1000) }));
    }
    if (mode === 'over') { clearInterval(iv); setTimeout(() => bridge.quit(), 2000); }
  }, 300);
}

// Live SDK probe (--autoplay=live): starts the camera with the saved/env key,
// logs what SmartSpectra actually sends, captures a few frames, then quits.
async function runLiveProbe() {
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  await wait(800);
  const k = await bridge.getKey();
  if (!k.key) { console.log('[probe] no key'); bridge.quit(); return; }
  console.log('[probe] camera', JSON.stringify(await bridge.askCamera()));
  const src = new LiveSource(k.key);
  src.debug = true;
  beginCasting(src);
  for (let i = 0; i < 12 && mode !== 'show'; i++) {
    await wait(10_000);
    const p = body.calibrationProgress();
    console.log('[probe] t=', (i + 1) * 10, 's packets', src.packets, 'progress', JSON.stringify(p), 'validation', validation.code, 'luma', src.luma?.toFixed(2), 'gain', src.gain?.toFixed(2), 'pose', JSON.stringify(rawPose(body.face)));
    if (i === 3) await bridge.capture('live-casting');
    if (mode === 'casting' && !$('btnStartShow').disabled && performance.now() - castingStart > CASTING.live.maxMs) $('btnStartShow').click();
  }
  // play the whole show, then the end card with the plaque
  for (let i = 0; i < 44 && mode === 'show'; i++) {
    await wait(5_000);
    console.log('[probe] show', i, JSON.stringify({ crowd: show?.crowd, cracks: show?.cracks.length, paused: show?.paused, enc: show?.enc?.key, validation: validation.code, suspicion: +scene.suspicion.toFixed(2), breath: +scene.bust.breath.toFixed(2), keepsake: keepsake.breath.length }));
    if (i === 2 || i === 12 || i === 24) await bridge.capture(`live-show-${i}`);
  }
  await wait(2500);
  console.log('[probe] end', JSON.stringify(plaqueData && { ...plaqueData, breath: plaqueData.breath.length }));
  await bridge.capture('live-end');
  bridge.quit();
}

// A camera tour of the staging, for checking the 3D scene quickly (--autoplay=tour).
async function runTour() {
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const shot = async (name, ms = 1200) => { await wait(ms); try { await bridge.capture(name); } catch (e) { console.error('capture failed', name, e.message); } };
  for (const id of ['intro', 'settings', 'patina', 'end']) $(id).hidden = true;
  await shot('t0-intro', 2500);
  $('btnPractice').onclick();
  await wait(400);
  for (const id of ['patina', 'referee']) $(id).hidden = true;
  await shot('t1-casting', 4000);
  statue.patina = 1; mode = 'show'; screen('show');
  scene.crowd = 14;
  await shot('t2-show', 3500);
  const stage = async (key, who, phases) => {
    scene.arrive(key, who);
    for (const [ph, ms, text] of phases) { scene.phase(key, ph, ms, text || null); await shot(`t-${key}-${ph}`, ms * 0.8); }
    scene.leave(key);
  };
  await stage('joker', 'kid', [['arrive', 2500], ['setup', 2000, 'Why did the statue cross the road?'], ['punchline', 1500, 'It didn’t. It’s a statue!']]);
  statue.addCrack(10); scene.crack(); await shot('t-crack', 500);
  await stage('pigeon', 'pigeon', [['arrive', 1600], ['perch', 2500]]);
  await stage('photographer', 'photographer', [['arrive', 2500], ['countdown', 2000, 'Hold it… three… two… one…'], ['flash', 400]]);
  await stage('tourist', 'tourist', [['arrive', 2500], ['ask', 2000, 'Excuse me, which way to the cathedral?']]);
  await stage('drummer', 'drummer', [['arrive', 2000], ['bang', 600], ['play', 1500]]);
  await stage('admirers', 'couple', [['arrive', 2500], ['admire', 2000, '…it’s beautiful.']]);
  for (let i = 0; i < 12; i++) scene.coin();
  await shot('t-coins', 900);
  mode = 'over'; scene.setMode('over');
  await shot('t-end', 3000);
  bridge.quit();
}

boot();
