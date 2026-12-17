// The people of the plaza, built from capsules and spheres: a jointed figure
// that walks, waves, claps, laughs and flinches; the five passersby with their
// props; the crowd that gathers when you're convincing; and the pigeon.

import * as THREE from 'three';
import { TAU, rng, matte, shadowed, shared, damp, lerp, smooth, clamp } from './kit.js';

const SKINS = ['#f1c7a1', '#e2b994', '#c99b76', '#a8755a', '#8a5a40', '#f0d2b8', '#6e4632'];
// Warm, saturated winter coats that pop against the blue-hour plaza.
const COATS = ['#c8503a', '#d9a441', '#2f7f7a', '#2f3f7a', '#e8dcc0', '#5a6fb0', '#6a3a7a', '#3d6a3a', '#a8402f', '#1f5a6a', '#b8863a', '#40404a'];
const MITTENS = ['#e8dcc8', '#c8402f', '#2f5a8a', '#d9a441', '#3a6a5a'];
const PANTS = ['#26222e', '#2f3442', '#3a2f2a', '#1f2530'];

function cap(r, len, mat, segs = 10) {
  return new THREE.Mesh(new THREE.CapsuleGeometry(r, len, 4, segs), mat);
}

/**
 * A jointed figure facing +z. Returns the root and the joints to animate.
 * opts: { h, coat, skin, pants, hat: 'cap'|'beret'|'sun'|'beanie'|'bowler'|null, hair, kid, scarf, coatLong }
 */
export function makePerson(o = {}) {
  const h = o.h ?? 1.75, s = h / 1.75;
  const coatM = matte(o.coat ?? '#3d4a6b', 0.85);
  const skinM = matte(o.skin ?? '#e2b994', 0.6);
  const pantsM = matte(o.pants ?? '#26222e', 0.9);
  const shoeM = matte('#141118', 0.6);
  const root = new THREE.Group();
  const hips = new THREE.Group(); hips.position.y = 0.93 * s; root.add(hips);
  const legs = [-1, 1].map((k) => {
    const g = new THREE.Group(); g.position.set(k * 0.095 * s, 0, 0);
    const thigh = cap(0.07 * s, 0.72 * s, pantsM); thigh.position.y = -0.43 * s; g.add(thigh);
    const shoe = new THREE.Mesh(new THREE.CapsuleGeometry(0.055 * s, 0.13 * s, 4, 10), shoeM); shoe.rotation.x = Math.PI / 2; shoe.scale.y = 0.9; shoe.position.set(0, -0.885 * s, 0.045 * s); g.add(shoe);
    hips.add(g); return g;
  });
  const spine = new THREE.Group(); hips.add(spine);
  const torso = cap(0.18 * s, 0.36 * s, coatM, 14); torso.scale.z = 0.72; torso.position.y = 0.32 * s; spine.add(torso);
  if (o.coatLong !== false) {
    const skirt = new THREE.Mesh(new THREE.CylinderGeometry(0.19 * s, 0.24 * s, 0.38 * s, 14, 1, true), matte(o.coat ?? '#3d4a6b', 0.85, { side: THREE.DoubleSide }));
    skirt.scale.z = 0.75; skirt.position.y = -0.08 * s; spine.add(skirt);
  }
  const arms = [-1, 1].map((k) => {
    const g = new THREE.Group(); g.position.set(k * 0.23 * s, 0.56 * s, 0);
    const a = cap(0.055 * s, 0.48 * s, coatM); a.position.y = -0.27 * s; g.add(a);
    const hand = new THREE.Mesh(new THREE.SphereGeometry(0.056 * s, 12, 10), o.mitten ? matte(o.mitten, 0.95) : skinM); hand.position.y = -0.57 * s; g.add(hand);
    g.userData.hand = hand;
    spine.add(g); return g;
  });
  const neck = new THREE.Group(); neck.position.y = 0.66 * s; spine.add(neck);
  const nk = new THREE.Mesh(new THREE.CylinderGeometry(0.05 * s, 0.06 * s, 0.1 * s, 10), skinM); nk.position.y = 0.03 * s; neck.add(nk);
  const head = new THREE.Group(); head.position.y = 0.17 * s; neck.add(head);
  // Toy proportions: a big, round head reads from across the plaza and gives
  // every passerby a face you can read (the diorama look).
  head.scale.setScalar(o.kid ? 1.45 : 1.28); head.position.y = 0.2 * s;
  const skull = new THREE.Mesh(new THREE.SphereGeometry(0.115 * s, 24, 18), skinM); skull.scale.set(0.95, 1.02, 0.98); head.add(skull);
  const white = shared('eyeW', () => new THREE.MeshStandardMaterial({ color: '#f6f2ea', roughness: 0.35 }));
  const pupil = shared('eyeP', () => new THREE.MeshStandardMaterial({ color: '#15100c', roughness: 0.15 }));
  const glint = shared('eyeG', () => new THREE.MeshBasicMaterial({ color: new THREE.Color(3, 3, 3) }));
  const browM = matte(o.hair ?? '#2a1b12', 0.9);
  const cheekM = shared('cheek', () => new THREE.MeshStandardMaterial({ color: '#e0705a', roughness: 0.8, transparent: true, opacity: 0.45, depthWrite: false }));
  const eyes = [];
  for (const k of [-1, 1]) {
    const e = new THREE.Group(); e.position.set(k * 0.041 * s, 0.018 * s, 0.096 * s); head.add(e);
    const w = new THREE.Mesh(new THREE.SphereGeometry(0.022 * s, 12, 10), white); w.scale.set(1, 1.15, 0.6); e.add(w);
    const pp = new THREE.Mesh(new THREE.SphereGeometry(0.013 * s, 10, 8), pupil); pp.position.z = 0.009 * s; pp.scale.set(1, 1.15, 0.6); e.add(pp);
    const gl = new THREE.Mesh(new THREE.SphereGeometry(0.0045 * s, 6, 4), glint); gl.position.set(0.005 * s, 0.007 * s, 0.017 * s); e.add(gl);
    const br = new THREE.Mesh(new THREE.CapsuleGeometry(0.005 * s, 0.022 * s, 2, 6), browM); br.rotation.z = Math.PI / 2 + k * 0.15; br.position.set(0, 0.034 * s, 0.006 * s); e.add(br);
    const ch = new THREE.Mesh(new THREE.CircleGeometry(0.018 * s, 14), cheekM); ch.position.set(k * 0.022 * s, -0.04 * s, 0.006 * s); e.add(ch);
    eyes.push(e);
  }
  const nose = new THREE.Mesh(new THREE.SphereGeometry(0.019 * s, 10, 8), skinM); nose.scale.set(1, 0.85, 1); nose.position.set(0, -0.012 * s, 0.112 * s); head.add(nose);
  const mouth = new THREE.Mesh(new THREE.CapsuleGeometry(0.006 * s, 0.026 * s, 2, 8), matte('#6a2a26', 0.6)); mouth.rotation.z = Math.PI / 2; mouth.scale.z = 0.5; mouth.position.set(0, -0.05 * s, 0.103 * s); head.add(mouth);
  for (const k of [-1, 1]) { const ear = new THREE.Mesh(new THREE.SphereGeometry(0.024 * s, 10, 8), skinM); ear.scale.set(0.5, 1, 0.8); ear.position.set(k * 0.11 * s, 0, 0); head.add(ear); }
  const hairM = matte(o.hair ?? '#2a1b12', 0.9);
  const hair = new THREE.Mesh(new THREE.SphereGeometry(0.124 * s, 24, 14, 0, TAU, 0, Math.PI * 0.55), hairM);
  hair.rotation.x = -0.42; hair.position.set(0, 0.012 * s, -0.012 * s); head.add(hair);
  const back = new THREE.Mesh(new THREE.SphereGeometry(0.118 * s, 18, 12), hairM); back.scale.set(1, 0.9, 0.7); back.position.set(0, -0.005 * s, -0.04 * s); head.add(back);
  addHat(head, o.hat, s, o.hatColor);
  if (o.scarf) {
    const sm = matte(o.scarf, 1);
    const sc = new THREE.Mesh(new THREE.TorusGeometry(0.088 * s, 0.045 * s, 8, 18), sm); sc.rotation.x = Math.PI / 2; neck.add(sc);
    const tail = new THREE.Mesh(new THREE.BoxGeometry(0.07 * s, 0.24 * s, 0.03 * s), sm); tail.position.set(0.05 * s, -0.13 * s, 0.11 * s); tail.rotation.z = 0.12; neck.add(tail);
  }
  shadowed(root, true, false);
  return { root, hips, spine, legs, arms, neck, head, mouth, eyes, s, walk: 0, phase: Math.random() * TAU };
}

function addHat(head, kind, s, color) {
  if (!kind) return;
  const m = matte(color ?? { cap: '#c8402f', beret: '#2c2c33', sun: '#e9d9a7', beanie: '#3a6a8a', bowler: '#1c1a20' }[kind], 0.85);
  const g = new THREE.Group(); head.add(g);
  if (kind === 'cap') {
    const d = new THREE.Mesh(new THREE.SphereGeometry(0.125 * s, 18, 10, 0, TAU, 0, Math.PI / 2), m); d.position.y = 0.03 * s; g.add(d);
    const b = new THREE.Mesh(new THREE.CylinderGeometry(0.09 * s, 0.09 * s, 0.012 * s, 18, 1, false, -Math.PI / 2, Math.PI), m); b.position.set(0, 0.035 * s, 0.1 * s); b.scale.z = 1.2; g.add(b);
  } else if (kind === 'beret') {
    const d = new THREE.Mesh(new THREE.SphereGeometry(0.135 * s, 18, 10), m); d.scale.set(1, 0.35, 1); d.position.set(0.02 * s, 0.1 * s, -0.01 * s); d.rotation.z = -0.2; g.add(d);
  } else if (kind === 'sun') {
    const brim = new THREE.Mesh(new THREE.CylinderGeometry(0.24 * s, 0.24 * s, 0.012 * s, 24), m); brim.position.y = 0.07 * s; g.add(brim);
    const crown = new THREE.Mesh(new THREE.CylinderGeometry(0.1 * s, 0.12 * s, 0.09 * s, 18), m); crown.position.y = 0.11 * s; g.add(crown);
    const band = new THREE.Mesh(new THREE.CylinderGeometry(0.122 * s, 0.122 * s, 0.025 * s, 18), matte('#8a3a3a')); band.position.y = 0.085 * s; g.add(band);
  } else if (kind === 'beanie') {
    const d = new THREE.Mesh(new THREE.SphereGeometry(0.128 * s, 18, 10, 0, TAU, 0, Math.PI / 2), m); d.position.y = 0.015 * s; d.scale.y = 1.15; g.add(d);
    const p = new THREE.Mesh(new THREE.SphereGeometry(0.05 * s, 10, 8), matte('#efe8dc', 1)); p.position.y = 0.165 * s; g.add(p);
    const cuff = new THREE.Mesh(new THREE.TorusGeometry(0.122 * s, 0.026 * s, 8, 24), m); cuff.rotation.x = Math.PI / 2; cuff.position.y = 0.03 * s; g.add(cuff);
  } else if (kind === 'bowler') {
    const brim = new THREE.Mesh(new THREE.CylinderGeometry(0.17 * s, 0.17 * s, 0.012 * s, 24), m); brim.position.y = 0.065 * s; g.add(brim);
    const d = new THREE.Mesh(new THREE.SphereGeometry(0.115 * s, 18, 10, 0, TAU, 0, Math.PI / 2), m); d.position.y = 0.065 * s; d.scale.y = 1.1; g.add(d);
  }
}

/** Pose a figure for this frame. a: { walk 0..1, cheer, laugh, flinch, armL, armR, headYaw, headPitch } */
export function animate(p, t, a = {}) {
  const w = a.walk ?? 0;
  const ph = t * 7.5 + p.phase;
  const sw = Math.sin(ph) * 0.55 * w;
  p.legs[0].rotation.x = sw; p.legs[1].rotation.x = -sw;
  const bob = Math.abs(Math.cos(ph)) * 0.035 * w * p.s;
  const breathe = Math.sin(t * 1.6 + p.phase) * 0.006 * p.s;
  const laugh = a.laugh ?? 0, cheer = a.cheer ?? 0, flinch = a.flinch ?? 0;
  p.hips.position.y = 0.93 * p.s + bob + breathe + Math.abs(Math.sin(t * 18)) * 0.03 * laugh * p.s + Math.abs(Math.sin(t * 9 + p.phase)) * 0.05 * cheer * p.s;
  p.spine.rotation.x = 0.04 * w - 0.12 * flinch + Math.sin(t * 18) * 0.06 * laugh + (a.lean ?? 0) * 0.16;
  p.spine.rotation.z = Math.sin(ph) * 0.03 * w;
  const armIdle = Math.sin(t * 1.2 + p.phase) * 0.04;
  const clap = Math.sin(t * 22 + p.phase) * 0.35;
  p.arms[0].rotation.x = a.armL ?? (-sw * 0.8 + armIdle - cheer * (1.2 + clap) - flinch * 0.35);
  p.arms[1].rotation.x = a.armR ?? (sw * 0.8 - armIdle - cheer * (1.2 - clap) - flinch * 0.35);
  p.arms[0].rotation.z = a.armLz ?? (-0.08 - cheer * 0.35 - flinch * 0.55);
  p.arms[1].rotation.z = a.armRz ?? (0.08 + cheer * 0.35 + flinch * 0.55);
  p.neck.rotation.y = a.headYaw ?? Math.sin(t * 0.4 + p.phase * 3) * 0.15;
  p.neck.rotation.x = (a.headPitch ?? 0) - 0.15 * laugh;
  p.mouth.scale.y = 1 + (a.talk ? Math.abs(Math.sin(t * 16)) * 2.5 : 0) + laugh * 2.5 + (a.gasp ?? 0) * 3;
  // townsfolk blink every few seconds, and their eyes go wide when you twitch
  const blink = ((t + p.phase * 3) % (3.2 + (p.phase % 1.5))) < 0.12 ? 0.1 : 1;
  const wide = 1 + (a.gasp ?? 0) * 0.35;
  for (const e of p.eyes) e.scale.set(wide, blink * wide, 1);
}

// ----------------------------------------------------------------- crowd ---
export class Crowd {
  constructor(count = 30) {
    this.group = new THREE.Group();
    const R = rng(1234);
    this.people = [];
    const spots = [];
    // two arcs either side of the plinth, a few deeper back, and a foreground
    // row seen from behind, framing the shot.
    for (let i = 0; i < count; i++) {
      const side = i % 2 ? 1 : -1;
      const k = Math.floor(i / 2);
      let x, z;
      if (k < 9) { const a = -0.5 + (k / 8) * 1.35 + R() * 0.06; const rad = 2.9 + (k % 3) * 0.75 + R() * 0.3; x = side * Math.cos(a) * rad; z = Math.sin(a) * rad; if (Math.abs(x) < 1.9) x = side * (1.9 + R() * 0.3); }
      else if (k < 12) { x = side * (2.3 + (k - 9) * 0.8 + R() * 0.2); z = 2.9 + R() * 0.5; }
      else { x = side * (4.6 + R() * 1.5); z = -2.5 + R() * 3; }
      spots.push({ x, z });
    }
    for (let i = 0; i < count; i++) {
      const kid = R() < 0.12;
      const p = makePerson({
        h: kid ? 1.15 + R() * 0.15 : 1.58 + R() * 0.3, kid,
        mitten: R() < 0.5 ? MITTENS[Math.floor(R() * MITTENS.length)] : null,
        coat: COATS[Math.floor(R() * COATS.length)], skin: SKINS[Math.floor(R() * SKINS.length)], pants: PANTS[Math.floor(R() * PANTS.length)],
        hat: R() < 0.75 ? ['beanie', 'beanie', 'beanie', 'bowler', 'cap', 'beret'][Math.floor(R() * 6)] : null,
        hatColor: R() < 0.5 ? COATS[Math.floor(R() * COATS.length)] : undefined,
        hair: ['#2a1b12', '#5a3a22', '#1a1410', '#8a6a4a', '#b8b0a8'][Math.floor(R() * 5)],
        scarf: R() < 0.65 ? ['#d9a441', '#b8423a', '#3a6a5a', '#e0d8c8', '#c8402f'][Math.floor(R() * 5)] : null,
      });
      const home = new THREE.Vector3(spots[i].x, 0, spots[i].z);
      const away = new THREE.Vector3(Math.sign(home.x || 1) * (10 + R() * 3), 0, home.z + (R() - 0.5) * 3);
      p.root.position.copy(away);
      p.root.visible = false;
      this.group.add(p.root);
      this.people.push({ p, home, away, t: 0, present: false, cheer: 0, laugh: 0, flinch: 0, delay: R() * 0.6 });
    }
    this.shown = 0;
    this.suspicion = 0;   // 0..1: how close you are to giving yourself away
  }

  /** A present crowd member near the front, for a murmur. */
  someoneWatching() {
    const here = this.people.filter((c) => c.present && c.t >= 1 && c.home.z > 0);
    return here.length ? here[Math.floor(Math.random() * here.length)] : null;
  }

  /** The person whose hand a coin comes from. */
  randomPresent() {
    const here = this.people.filter((c) => c.present && c.t >= 1);
    return here.length ? here[Math.floor(Math.random() * here.length)] : null;
  }
  react(kind) {
    for (const c of this.people) if (c.present) c[kind] = 0.6 + Math.random() * 0.6 + c.delay;
  }

  update(dt, t, target, focus) {
    // maxShown: a frame-rate governor can cap how many are drawn (the HUD keeps the real count)
    this.shown = damp(this.shown, Math.min(target, this.maxShown ?? Infinity), 1.2, dt);
    const n = Math.round(this.shown);
    const tmp = new THREE.Vector3();
    this.people.forEach((c, i) => {
      const want = i < n;
      if (want !== c.present) { c.present = want; c.t = 1 - c.t; }
      c.t = Math.min(1, c.t + dt / 3.2);
      const from = c.present ? c.away : c.home, to = c.present ? c.home : c.away;
      const e = smooth(c.t);
      c.p.root.position.lerpVectors(from, to, e);
      const moving = c.t < 1;
      c.p.root.visible = c.present || moving;
      // face where you're walking, then the statue (or what's happening)
      if (moving) { tmp.subVectors(to, from); c.p.root.rotation.y = Math.atan2(tmp.x, tmp.z); }
      else {
        const look = focus ?? new THREE.Vector3(0, 0, 0);
        const yaw = Math.atan2(look.x - c.home.x, look.z - c.home.z);
        c.p.root.rotation.y = damp(c.p.root.rotation.y, yaw, 3, dt);
      }
      for (const k of ['cheer', 'laugh', 'flinch']) c[k] = Math.max(0, c[k] - dt);
      animate(c.p, t, { walk: moving ? 1 : 0, cheer: clamp(c.cheer, 0, 1), laugh: clamp(c.laugh, 0, 1), flinch: clamp(c.flinch * 2, 0, 1), gasp: moving ? 0 : this.suspicion * (0.6 + 0.4 * ((i * 0.37) % 1)), lean: moving ? 0 : this.suspicion });
    });
  }
}

// --------------------------------------------------------------- visitors ---
const SPOT = {
  joker: { x: -1.25, z: 1.0 }, photographer: { x: 2.0, z: 1.75 }, tourist: { x: 1.2, z: 1.05 },
  drummer: { x: -1.7, z: 1.25 }, admirers: { x: 1.45, z: 1.5 },
};

export function makeVisitor(key, who) {
  const grp = new THREE.Group();
  const v = { key, who, group: grp, figures: [], props: {}, phase: 'arrive', at: 0, ms: 2500, spot: SPOT[key] ?? { x: 1.3, z: 1.2 } };
  const side = Math.sign(v.spot.x);
  v.side = side;
  if (who === 'kid') {
    const p = makePerson({ h: 1.18, kid: true, coat: '#e0b13a', skin: '#f1c7a1', pants: '#33405c', hat: 'cap', coatLong: false, mitten: '#c8402f' });
    v.figures.push(p); grp.add(p.root);
  } else if (who === 'photographer') {
    const p = makePerson({ h: 1.78, coat: '#3f5a4c', skin: '#e2b994', hat: 'beret', scarf: '#d9a441' });
    const cam = new THREE.Group();
    const body = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.09, 0.07), matte('#121216', 0.4));
    const lens = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.04, 0.08, 16), matte('#2a2d36', 0.3)); lens.rotation.x = Math.PI / 2; lens.position.z = 0.07;
    const flash = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.025, 0.03), new THREE.MeshStandardMaterial({ color: '#ddd', emissive: '#ffffff', emissiveIntensity: 0 }));
    flash.position.set(-0.04, 0.06, 0.01);
    cam.add(body, lens, flash);
    p.arms[1].userData.hand.add(cam); cam.position.set(-0.05, -0.02, 0.06);
    v.props.camera = cam; v.props.flashBulb = flash;
    v.figures.push(p); grp.add(p.root);
  } else if (who === 'tourist') {
    const p = makePerson({ h: 1.72, coat: '#3d7fb8', skin: '#f0c3a0', hat: 'sun', pants: '#c8b48a' });
    const pack = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.4, 0.16), matte('#7b4b2a', 0.8)); pack.position.set(0, 0.32, -0.2); p.spine.add(pack);
    const mapTex = mapTexture();
    const map = new THREE.Mesh(new THREE.PlaneGeometry(0.42, 0.3), new THREE.MeshStandardMaterial({ map: mapTex, side: THREE.DoubleSide, roughness: 0.9 }));
    map.position.set(0, 0.35 * p.s + 0.93 * p.s, 0.32); map.rotation.x = -0.5; map.visible = false;
    p.root.add(map);
    v.props.map = map;
    v.figures.push(p); grp.add(p.root);
  } else if (who === 'drummer') {
    const p = makePerson({ h: 1.8, coat: '#8a3b3b', skin: '#b98463', hat: 'beanie', hatColor: '#d9a441' });
    const drum = new THREE.Group();
    const shell = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.22, 0.3, 28, 1, true), new THREE.MeshStandardMaterial({ color: '#7a2a1a', roughness: 0.5, metalness: 0.2, side: THREE.DoubleSide }));
    const skinTop = new THREE.Mesh(new THREE.CircleGeometry(0.22, 28), matte('#e8dcc0', 0.7)); skinTop.rotation.x = -Math.PI / 2; skinTop.position.y = 0.15;
    const rimM = new THREE.MeshStandardMaterial({ color: '#d8b060', metalness: 1, roughness: 0.3 });
    for (const y of [0.15, -0.15]) { const r = new THREE.Mesh(new THREE.TorusGeometry(0.222, 0.012, 6, 28), rimM); r.rotation.x = Math.PI / 2; r.position.y = y; drum.add(r); }
    drum.add(shell, skinTop);
    drum.position.set(0, 0.82, 0.3); drum.rotation.x = 0.25;
    p.root.add(drum);
    for (const arm of p.arms) { const st = new THREE.Mesh(new THREE.CylinderGeometry(0.008, 0.01, 0.36, 6), matte('#e8dcc0', 0.6)); st.rotation.x = Math.PI / 2; st.position.set(0, 0, 0.16); arm.userData.hand.add(st); }
    v.props.drum = drum;
    v.figures.push(p); grp.add(p.root);
  } else if (who === 'couple') {
    const a = makePerson({ h: 1.66, coat: '#6b3b54', skin: '#f0c9a8', hair: '#4a2c1e', scarf: '#d9a441' });
    const b = makePerson({ h: 1.8, coat: '#2f4a6b', skin: '#c99b76', hat: 'bowler' });
    a.root.position.x = -0.3; b.root.position.x = 0.3;
    v.figures.push(a, b); grp.add(a.root, b.root);
  }
  shadowed(grp, true, false);
  // start off-stage
  v.from = new THREE.Vector3(side * 9.5, 0, v.spot.z + 1.5);
  v.to = new THREE.Vector3(v.spot.x, 0, v.spot.z);
  grp.position.copy(v.from);
  return v;
}

function mapTexture() {
  const c = document.createElement('canvas'); c.width = 256; c.height = 180;
  const x = c.getContext('2d');
  x.fillStyle = '#efe4c4'; x.fillRect(0, 0, 256, 180);
  x.strokeStyle = '#7aa0c8'; x.lineWidth = 10; x.beginPath(); x.moveTo(0, 120); x.bezierCurveTo(80, 90, 140, 160, 256, 110); x.stroke();
  x.strokeStyle = '#b8a37a'; x.lineWidth = 3;
  for (let i = 0; i < 9; i++) { x.beginPath(); x.moveTo(Math.random() * 256, 0); x.lineTo(Math.random() * 256, 180); x.stroke(); }
  x.fillStyle = '#c0392b'; x.beginPath(); x.arc(150, 70, 8, 0, TAU); x.fill();
  x.strokeStyle = '#5a4a2a'; x.lineWidth = 2; x.strokeRect(4, 4, 248, 172);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

/** Per-frame staging for a passerby. Returns the world point their speech comes from. */
export function updateVisitor(v, now, t, dt, statuePos) {
  const p = Math.min(1, (now - v.at) / v.ms);
  const grp = v.group;
  let walk = 0;
  if (v.phase === 'arrive') { grp.position.lerpVectors(v.from, v.to, smooth(p)); walk = p < 0.97 ? 1 : 0; }
  else if (v.phase === 'leave') { grp.position.lerpVectors(v.to, v.from, smooth(p)); walk = 1; }
  else grp.position.copy(v.to);
  // face the direction of travel, or the statue
  const dir = v.phase === 'leave' ? v.from.clone().sub(v.to) : v.phase === 'arrive' && walk ? v.to.clone().sub(v.from) : statuePos.clone().sub(grp.position);
  grp.rotation.y = damp(grp.rotation.y, Math.atan2(dir.x, dir.z), 6, dt);
  const f = v.figures[0];
  const ph = v.phase;
  if (v.who === 'kid') {
    const talking = ph === 'setup' || ph === 'punchline';
    const hop = ph === 'punchline' ? Math.abs(Math.sin(t * 9)) * 0.08 : 0;
    animate(f, t, { walk, talk: talking, armR: talking ? -2.6 + Math.sin(t * 10) * 0.5 : undefined, armRz: talking ? 0.4 : undefined, laugh: ph === 'punchline' ? 0.5 : 0, headPitch: -0.2 });
    f.root.position.y = hop;
  } else if (v.who === 'photographer') {
    const shoot = ph === 'countdown' || ph === 'flash';
    animate(f, t, { walk, armR: shoot ? -1.55 : undefined, armRz: shoot ? -0.55 : undefined, armL: shoot ? -1.45 : undefined, armLz: shoot ? 0.55 : undefined, headPitch: shoot ? 0.1 : 0 });
    v.props.camera.rotation.set(shoot ? Math.PI / 2 - 0.05 : 0, 0, 0);
    v.props.flashBulb.material.emissiveIntensity = ph === 'flash' ? Math.max(0, 40 * (1 - p * 2)) : 0;
  } else if (v.who === 'tourist') {
    const ask = ph === 'ask';
    v.props.map.visible = ask;
    animate(f, t, { walk, talk: ask && p < 0.7, armR: ask ? -1.1 : undefined, armL: ask ? -1.1 : undefined, armRz: ask ? -0.25 : undefined, armLz: ask ? 0.25 : undefined, headYaw: ask ? Math.sin(t * 1.3) * 0.2 : undefined, headPitch: ask ? -0.25 : 0 });
    if (ph === 'leave') { f.arms[0].rotation.z = -0.6; f.arms[1].rotation.z = 0.6; }
  } else if (v.who === 'drummer') {
    const playing = ph === 'bang' || ph === 'play';
    const hit = playing ? Math.sin(t * (ph === 'bang' ? 30 : 22)) : 0;
    animate(f, t, { walk, armR: playing ? -0.9 + hit * 0.5 : -0.6, armL: playing ? -0.9 - hit * 0.5 : -0.6, armRz: -0.35, armLz: 0.35, laugh: ph === 'play' ? 0.3 : 0 });
    v.props.drum.position.y = 0.82 + (playing ? Math.abs(hit) * 0.01 : 0);
  } else if (v.who === 'couple') {
    const admire = ph === 'admire';
    animate(v.figures[0], t, { walk, armR: admire ? -1.6 : undefined, armRz: admire ? -0.3 : undefined, headPitch: admire ? -0.35 : 0, talk: admire && p < 0.3 });
    animate(v.figures[1], t + 0.3, { walk, armL: admire ? -0.2 : undefined, headPitch: admire ? -0.35 : 0, headYaw: admire ? Math.sin(t * 0.8) * 0.3 : undefined });
  }
  const head = new THREE.Vector3();
  (v.figures[0].head).getWorldPosition(head);
  head.y += 0.25;
  return head;
}

// ----------------------------------------------------------------- pigeon ---
export class Pigeon {
  constructor() {
    const g = new THREE.Group();
    const grey = matte('#8d93a8', 0.7), dark = matte('#4a4f60', 0.7);
    const neckM = new THREE.MeshStandardMaterial({ color: '#4f8a76', roughness: 0.35, metalness: 0.5 });
    const body = new THREE.Mesh(new THREE.SphereGeometry(0.09, 18, 14), grey); body.scale.set(0.85, 0.8, 1.35); g.add(body);
    const neck = new THREE.Mesh(new THREE.SphereGeometry(0.05, 14, 10), neckM); neck.position.set(0, 0.06, 0.08); neck.scale.set(1, 1.2, 1); g.add(neck);
    this.headG = new THREE.Group(); this.headG.position.set(0, 0.11, 0.1); g.add(this.headG);
    const head = new THREE.Mesh(new THREE.SphereGeometry(0.04, 14, 10), grey); this.headG.add(head);
    const beak = new THREE.Mesh(new THREE.ConeGeometry(0.011, 0.04, 8), matte('#2b2b2b', 0.5)); beak.rotation.x = Math.PI / 2; beak.position.set(0, -0.005, 0.048); this.headG.add(beak);
    const eyeM = new THREE.MeshStandardMaterial({ color: '#e07a3c', emissive: '#a03a10', emissiveIntensity: 0.5 });
    for (const k of [-1, 1]) { const e = new THREE.Mesh(new THREE.SphereGeometry(0.008, 8, 6), eyeM); e.position.set(k * 0.03, 0.01, 0.022); this.headG.add(e); }
    const tail = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.015, 0.12), dark); tail.position.set(0, 0.01, -0.15); tail.rotation.x = 0.25; g.add(tail);
    this.wings = [-1, 1].map((k) => {
      const w = new THREE.Group(); w.position.set(k * 0.06, 0.04, 0.0);
      const f = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.012, 0.15), matte('#767c91', 0.7)); f.position.x = k * 0.1; w.add(f);
      const bar = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.014, 0.03), dark); bar.position.set(k * 0.1, 0.001, -0.03); w.add(bar);
      g.add(w); return w;
    });
    for (const k of [-1, 1]) { const l = new THREE.Mesh(new THREE.CylinderGeometry(0.006, 0.006, 0.06, 6), matte('#d2735a')); l.position.set(k * 0.03, -0.09, 0.01); g.add(l); }
    shadowed(g, true, false);
    this.group = g;
    this.group.visible = false;
    this.state = null;
  }
  arrive(now) { this.state = { phase: 'arrive', at: now, ms: 1600 }; this.group.visible = true; this.start = new THREE.Vector3(-6, 4.5, 2.5); }
  phase(name, now, ms) { if (this.state) Object.assign(this.state, { phase: name, at: now, ms }); if (name === 'leave') this.end = new THREE.Vector3(7, 5.5, -3); }
  leave() { this.state = null; this.group.visible = false; }

  update(now, t, perch, headYaw) {
    if (!this.state) return;
    const st = this.state;
    const p = Math.min(1, (now - st.at) / st.ms);
    let flap = 0;
    if (st.phase === 'arrive') {
      const e = smooth(p);
      const mid = this.start.clone().lerp(perch, 0.5); mid.y += 1.2;
      const a = this.start.clone().lerp(mid, e), b = mid.clone().lerp(perch, e);
      this.group.position.copy(a.lerp(b, e));
      this.group.lookAt(perch.x + 0.0001, this.group.position.y, perch.z + 0.5);
      this.group.rotation.y = Math.atan2(perch.x - this.start.x, perch.z - this.start.z);
      flap = p < 0.92 ? 1 : (1 - p) * 8;
    } else if (st.phase === 'leave') {
      const e = p * p;
      this.group.position.lerpVectors(perch, this.end, e);
      this.group.position.y += Math.sin(p * Math.PI) * 0.4;
      this.group.rotation.y = Math.atan2(this.end.x - perch.x, this.end.z - perch.z);
      flap = 1;
    } else {
      this.group.position.copy(perch);
      // shuffle about, face the plaza, peck at your hair
      this.group.rotation.y = headYaw + Math.sin(t * 0.7) * 0.9;
      this.headG.rotation.x = Math.max(0, Math.sin(t * 3.8)) ** 6 * 0.9;
      this.headG.position.z = 0.1 + Math.sin(t * 7) * 0.008;
    }
    for (const [i, w] of this.wings.entries()) {
      const k = i ? 1 : -1;
      w.rotation.z = flap ? k * Math.sin(t * 38) * 1.0 * flap : k * -0.35;
      w.scale.x = flap ? 1 : 0.45;
    }
  }
}
