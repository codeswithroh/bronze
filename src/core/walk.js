// Night Walk: after the crowd goes home, the bronze climbs off its plinth and
// crosses the old town to visit the Mermaid at the fountain. Move only while
// nobody's looking; when someone turns your way, freeze for real (the camera
// checks your face holds still and doesn't smile). Pure rules, no rendering:
// scene code reads the state, tests drive it with fake bodies.
//
// World: the x/z ground plane, metres. The route runs from z = 0 (the plaza
// edge) toward negative z through three zones.

import { rng } from './show.js';

export const WALK_RULES = Object.freeze({
  hopSpeed: 2.4,          // m/s, arrow keys
  quietSpeed: 1.0,        // m/s, holding shift: no noise
  alarmMoveRate: 1.7,     // per second when seen moving (scaled by closeness)
  alarmTellRate: 0.55,    // per second when seen frozen but your face gives you away (at full tell)
  alarmDecay: 0.3,        // per second while nobody sees anything
  telegraphMs: 1100,      // the "Hm?" before someone turns around
  dogRadius: 4.2,         // the dog hears a racing heart this close
  noiseRadius: 3.2,       // a full hop is heard this far (pigeons scatter, the dog wakes)
  cracksToLose: 3,
  nightMs: 4 * 60_000,    // dawn comes after four minutes
});

export const ZONES = [
  { key: 'lane', name: 'Lamplighter Lane', z0: 0, z1: -24, start: { x: 0, z: -1.5 } },
  { key: 'market', name: 'Market Row', z0: -24, z1: -48, start: { x: 0, z: -25.5 } },
  { key: 'fountain', name: 'Fountain Square', z0: -48, z1: -72, start: { x: 0, z: -49.5 } },
];
export const STREET_HALF_W = 5;

/** The route: solid things, hiding spots, safe pedestals, pickups and watchers. */
export function makeLevel() {
  return {
    solids: [
      // Market Row stalls (x, z, half-width, half-depth)
      { x: -2.6, z: -30, w: 1.2, d: 0.8 }, { x: 2.8, z: -34, w: 1.2, d: 0.8 }, { x: -2.4, z: -40, w: 1.3, d: 0.8 }, { x: 2.6, z: -44.5, w: 1.1, d: 0.8 },
      // the fountain basin
      { x: 0, z: -63, w: 2.3, d: 2.3, round: true },
      // benches
      { x: -3.9, z: -10, w: 1.0, d: 0.35 }, { x: 3.9, z: -56, w: 1.0, d: 0.35 },
    ],
    bushes: [
      { x: 3.8, z: -5, r: 0.9 }, { x: -3.8, z: -16, r: 0.9 }, { x: 3.6, z: -20.5, r: 0.85 },
      { x: -3.7, z: -36, r: 0.8 }, { x: 3.7, z: -39, r: 0.8 },
      { x: -3.8, z: -53, r: 0.9 }, { x: 3.4, z: -68, r: 0.9 }, { x: -3.5, z: -69, r: 0.9 },
    ],
    pedestals: [{ x: 2.2, z: -13.5 }, { x: -1.2, z: -27.5 }, { x: 0.5, z: -47 }, { x: -2.6, z: -58.5 }],
    items: [
      { key: 'hat', name: 'your hat', x: 1.6, z: -18, got: false },
      { key: 'rose', name: 'a rose', x: 3.1, z: -37.2, got: false },
    ],
    goal: { x: 0, z: -60.2, r: 1.1 },   // in front of the Mermaid
    watchers: [
      // the couple on the bench: sit and glance around now and then
      { key: 'couple', kind: 'glancer', x: -3.9, z: -10.6, face: Math.PI * 0.5, range: 7, fov: 0.75, away: Math.PI * 1.5, cycle: [3500, 6500], look: [2200, 3600] },
      // the street sweeper: walks up and down the lane, looks where he walks
      { key: 'sweeper', kind: 'patrol', path: [{ x: 2.5, z: -6 }, { x: 2.5, z: -22 }], speed: 0.9, range: 5, fov: 0.6 },
      // the night guard: lantern cone, walks a loop through the market and checks behind him
      { key: 'guard', kind: 'patrol', path: [{ x: 0, z: -27 }, { x: 0.4, z: -46 }, { x: -0.6, z: -38 }], speed: 1.1, range: 7.5, fov: 0.5, glanceBack: [5000, 9000], lantern: true },
      // the dog: asleep by a stall, wakes for noise or a racing heart
      { key: 'dog', kind: 'dog', x: 1.6, z: -42, face: Math.PI, range: 4, fov: 1.2 },
      // the fountain square guard, who turns around more often
      { key: 'warden', kind: 'glancer', x: 3.9, z: -56.6, face: -Math.PI * 0.5, range: 8, fov: 0.6, away: Math.PI * 0.5, cycle: [2600, 5000], look: [2600, 4200], lantern: true },
    ],
  };
}

const ang = (a) => Math.atan2(Math.sin(a), Math.cos(a));
const dist = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);

export class Walk {
  constructor({ seed = 7, emit = () => {}, rules = WALK_RULES } = {}) {
    this.R = rules;
    this.random = rng(seed);
    this.emit = emit;
    this.level = makeLevel();
    this.state = 'ready';
    this.zone = 0;
    this.player = { ...ZONES[0].start, heading: Math.PI, moving: false, quiet: false, hop: 0 };
    this.alarm = 0;
    this.cracks = 0;
    this.elapsed = 0;
    this.seenBy = null;        // key of the watcher currently looking at you
    this.exposed = false;      // someone is looking right at you this tick
    this.hidden = false;       // in a bush
    this.posed = false;        // frozen on an empty pedestal
    this.closeCalls = 0;
    this.frozenSaves = 0;      // times someone looked straight at you and you held
    this.paused = false;
    this.cooldown = 0;
    for (const w of this.level.watchers) this.initWatcher(w);
  }

  initWatcher(w) {
    w.state = 'away';          // away | telegraph | looking | walking
    w.t = 0;
    w.wait = this.span(w.cycle || [4000, 7000]);
    if (w.kind === 'patrol') { w.x = w.path[0].x; w.z = w.path[0].z; w.leg = 1; w.face = 0; w.backWait = w.glanceBack ? this.span(w.glanceBack) : Infinity; w.state = 'walking'; }
    if (w.kind === 'glancer') w.dir = w.away;
    if (w.kind === 'dog') { w.state = 'asleep'; w.dir = w.face; }
    if (w.kind === 'patrol') w.dir = 0;
  }

  span([a, b]) { return a + this.random() * (b - a); }

  start() { this.state = 'walk'; this.emit('start', { zone: ZONES[0] }); this.emit('zone', { zone: ZONES[0], i: 0 }); }

  timeLeft() { return Math.max(0, this.R.nightMs - this.elapsed); }

  /**
   * input: { dx, dz } in -1..1 (screen-aligned: dz < 0 = up the street), quiet: bool.
   * ready: the camera can see your face (false pauses the walk, like the show).
   */
  tick(dt, input, body, ready) {
    if (this.state !== 'walk') return;
    if (!ready) { if (!this.paused) { this.paused = true; this.emit('pause', {}); } return; }
    if (this.paused) { this.paused = false; this.emit('resume', {}); }
    this.elapsed += dt;
    const s = dt / 1000;
    this.cooldown = Math.max(0, this.cooldown - dt);

    this.movePlayer(s, input);
    this.noise = this.player.moving && !this.player.quiet;
    for (const w of this.level.watchers) this.stepWatcher(w, dt, body);
    this.detect(s, body);
    this.pickups();

    if (this.state !== 'walk') return;
    if (this.timeLeft() <= 0) this.finish('dawn');
  }

  movePlayer(s, input) {
    const p = this.player;
    let { dx = 0, dz = 0 } = input || {};
    const len = Math.hypot(dx, dz);
    p.moving = len > 0.1;
    p.quiet = !!input?.quiet;
    if (!p.moving) return;
    dx /= len; dz /= len;
    const v = (p.quiet ? this.R.quietSpeed : this.R.hopSpeed) * s;
    p.heading = Math.atan2(dx, dz);
    const nx = Math.max(-STREET_HALF_W + 0.5, Math.min(STREET_HALF_W - 0.5, p.x + dx * v));
    const nz = Math.min(-0.5, Math.max(-71, p.z + dz * v));
    if (!this.blocked(nx, p.z)) p.x = nx;
    if (!this.blocked(p.x, nz)) p.z = nz;
    p.hop += v;
    // zones are entered, never left backward past the checkpoint gate
    const zi = ZONES.findIndex((zz) => p.z <= zz.z0 && p.z > zz.z1);
    if (zi > this.zone) { this.zone = zi; this.emit('zone', { zone: ZONES[zi], i: zi }); }
  }

  blocked(x, z) {
    for (const o of this.level.solids) {
      if (o.round ? Math.hypot(x - o.x, z - o.z) < o.w + 0.35 : Math.abs(x - o.x) < o.w + 0.35 && Math.abs(z - o.z) < o.d + 0.35) return true;
    }
    return false;
  }

  stepWatcher(w, dt, body) {
    w.t += dt;
    const p = this.player;
    if (w.kind === 'glancer') {
      if (w.state === 'away' && w.t >= w.wait) { w.state = 'telegraph'; w.t = 0; this.emit('telegraph', { key: w.key }); }
      else if (w.state === 'telegraph' && w.t >= this.R.telegraphMs) { w.state = 'looking'; w.t = 0; w.wait = this.span(w.look); this.emit('look', { key: w.key }); }
      else if (w.state === 'looking' && w.t >= w.wait) { w.state = 'away'; w.t = 0; w.wait = this.span(w.cycle); this.emit('lookAway', { key: w.key }); }
      const target = w.state === 'looking' ? w.face : w.away;
      w.dir += ang(target - w.dir) * Math.min(1, dt / 220);
    } else if (w.kind === 'patrol') {
      if (w.state === 'walking') {
        const tgt = w.path[w.leg];
        const d = dist(w, tgt);
        const step = w.speed * dt / 1000;
        if (d <= step) { w.x = tgt.x; w.z = tgt.z; w.leg = (w.leg + 1) % w.path.length; }
        else { w.x += ((tgt.x - w.x) / d) * step; w.z += ((tgt.z - w.z) / d) * step; }
        const want = Math.atan2(tgt.x - w.x, tgt.z - w.z);
        w.dir += ang(want - w.dir) * Math.min(1, dt / 300);
        w.backWait -= dt;
        if (w.backWait <= 0) { w.state = 'telegraph'; w.t = 0; this.emit('telegraph', { key: w.key }); }
      } else if (w.state === 'telegraph' && w.t >= this.R.telegraphMs) {
        w.state = 'looking'; w.t = 0; w.wait = 2600; w.lookDir = w.dir + Math.PI; this.emit('look', { key: w.key });
      } else if (w.state === 'looking') {
        w.dir += ang(w.lookDir - w.dir) * Math.min(1, dt / 220);
        if (w.t >= w.wait) { w.state = 'walking'; w.t = 0; w.backWait = this.span(w.glanceBack || [6000, 9000]); this.emit('lookAway', { key: w.key }); }
      }
    } else if (w.kind === 'dog') {
      const near = dist(w, p) < this.R.dogRadius;
      const loud = this.noise && dist(w, p) < this.R.noiseRadius;
      const p0 = body?.freshPulse?.(), band = body?.pulseBand?.();
      const racing = near && p0 && band != null && p0.bpm > band;
      if (w.state === 'asleep' && (loud || racing)) {
        w.state = 'awake'; w.t = 0; w.why = racing ? 'heart' : 'noise';
        this.emit('dogWakes', { why: w.why, bpm: p0?.bpm ?? null, band });
        // the dog's bark makes the nearest guard check this way
        const g = this.level.watchers.find((x) => x.key === 'guard');
        if (g && g.state === 'walking') { g.state = 'telegraph'; g.t = 0; this.emit('telegraph', { key: g.key, why: 'bark' }); }
      }
      if (w.state === 'awake') {
        w.dir += ang(Math.atan2(p.x - w.x, p.z - w.z) - w.dir) * Math.min(1, dt / 300);
        if (w.t > 5000) { w.state = 'asleep'; w.t = 0; w.dir = w.face; this.emit('dogSleeps', {}); }
      }
    }
  }

  /** Is the player inside this watcher's cone, in range, and not hidden? */
  sees(w) {
    if (w.kind === 'dog' && w.state !== 'awake') return false;
    if (w.kind === 'glancer' && w.state !== 'looking') return false;
    const p = this.player;
    const d = dist(w, p);
    if (d > w.range) return false;
    const a = Math.atan2(p.x - w.x, p.z - w.z);
    return Math.abs(ang(a - w.dir)) < w.fov;
  }

  detect(s, body) {
    const p = this.player;
    this.hidden = this.level.bushes.some((b) => Math.hypot(p.x - b.x, p.z - b.z) < b.r);
    const onPedestal = this.level.pedestals.some((q) => Math.hypot(p.x - q.x, p.z - q.z) < 0.6);
    const t = body?.tells?.() || { motion: 0, smile: 0, talk: 0 };
    const tell = Math.max(t.motion, t.smile, t.talk);
    this.posed = onPedestal && !p.moving && tell === 0;
    let watcher = null, rise = 0;
    for (const w of this.level.watchers) {
      if (this.hidden || !this.sees(w)) continue;
      const close = 1.4 - Math.min(1, dist(w, p) / w.range) * 0.8; // 0.6 far .. 1.4 close
      let r;
      if (p.moving) r = this.R.alarmMoveRate * close * (p.quiet ? 0.7 : 1);
      else if (this.posed) r = 0;                  // a statue on a pedestal: what's odd about that?
      else r = this.R.alarmTellRate * tell * close;
      if (r >= rise) { rise = r; watcher = w; }
    }
    const wasExposed = this.exposed;
    this.exposed = !!watcher && !this.hidden;
    this.seenBy = watcher?.key ?? null;
    // looked at straight on while frozen, and gave nothing away: a save
    if (this.exposed && !wasExposed && !p.moving) { this.frozenSaves++; this.emit('frozenSave', { key: watcher.key }); }
    if (rise > 0 && this.cooldown <= 0) this.alarm = Math.min(1, this.alarm + rise * s);
    else this.alarm = Math.max(0, this.alarm - this.R.alarmDecay * s);
    if (this.alarm > 0.7 && !this.nearMiss) { this.nearMiss = true; this.closeCalls++; this.emit('closeCall', { key: watcher?.key }); }
    if (this.alarm < 0.3) this.nearMiss = false;
    if (this.alarm >= 1) this.caught(watcher);
  }

  caught(w) {
    this.cracks++;
    this.alarm = 0;
    this.cooldown = 2500;
    this.emit('caught', { key: w?.key, n: this.cracks });
    if (this.cracks >= this.R.cracksToLose) { this.finish('caught'); return; }
    const z = ZONES[this.zone];
    Object.assign(this.player, z.start, { moving: false });
    for (const ww of this.level.watchers) if (ww.kind === 'glancer') { ww.state = 'away'; ww.t = 0; ww.dir = ww.away; }
  }

  pickups() {
    const p = this.player;
    for (const it of this.level.items) {
      if (!it.got && Math.hypot(p.x - it.x, p.z - it.z) < 0.7) { it.got = true; this.emit('item', { key: it.key, name: it.name }); }
    }
    const g = this.level.goal;
    if (Math.hypot(p.x - g.x, p.z - g.z) < g.r) {
      const missing = this.level.items.filter((i) => !i.got);
      if (!missing.length) this.finish('mermaid');
      else if (!this.toldMissing || this.elapsed - this.toldMissing > 6000) { this.toldMissing = this.elapsed; this.emit('needItems', { missing: missing.map((m) => m.name) }); }
    }
  }

  finish(reason) {
    if (this.state === 'over') return;
    this.state = 'over';
    this.emit('over', {
      reason, cracks: this.cracks, elapsedMs: this.elapsed, items: this.level.items.filter((i) => i.got).map((i) => i.key),
      closeCalls: this.closeCalls, frozenSaves: this.frozenSaves, zone: this.zone,
    });
  }
}
