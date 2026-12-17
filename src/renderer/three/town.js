// Night Walk, in 3D: the old town behind the plaza after the crowd goes home.
// Lamplighter Lane, Market Row and Fountain Square, with the people still out
// (and their sightlines painted on the cobbles), bushes to duck into, empty
// pedestals to pose on, and the Mermaid waiting at the fountain.
//
// Positions come straight from src/core/walk.js: x across the street, z up
// it (negative = further from the plaza).

import * as THREE from 'three';
import { TAU, rng, matte, shadowed, damp, canvasTex } from './kit.js';
import { makeGround, makeSnow, makeEnvironment, facadeTextures, shopTexture, stoneMaterial, bronzeMat, makeFestoons } from './world.js';
import { makePerson, animate } from './people.js';
import { STREET_HALF_W } from '../../core/walk.js';

const ang = (a) => Math.atan2(Math.sin(a), Math.cos(a));

function coneGeometry(range, fov, segs = 24) {
  const pos = [0, 0, 0];
  for (let i = 0; i <= segs; i++) { const a = -fov + (2 * fov * i) / segs; pos.push(Math.sin(a) * range, 0, Math.cos(a) * range); }
  const idx = [];
  for (let i = 1; i <= segs; i++) idx.push(0, i, i + 1);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  // fade toward the edge of sight: a radial UV for the gradient texture
  const uv = [0, 0]; for (let i = 0; i <= segs; i++) uv.push(1, 0);
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  return g;
}
const coneTex = () => canvasTex(128, 4, (c, w, h) => {
  const g = c.createLinearGradient(0, 0, w, 0);
  g.addColorStop(0, 'rgba(255,255,255,0.95)'); g.addColorStop(0.75, 'rgba(255,255,255,0.45)'); g.addColorStop(1, 'rgba(255,255,255,0)');
  c.fillStyle = g; c.fillRect(0, 0, w, h);
}, { srgb: false });

const CONE = { away: new THREE.Color('#6d8fd6'), telegraph: new THREE.Color('#ffc24a'), looking: new THREE.Color('#ff4a3a'), asleep: new THREE.Color('#6d8fd6') };

export class Town {
  constructor(renderer, walk) {
    const s = this.scene = new THREE.Scene();
    s.fog = new THREE.FogExp2('#1a2444', 0.045);
    s.environment = makeEnvironment(renderer);
    s.environmentIntensity = 0.35;
    s.background = new THREE.Color('#0d1430');
    this.walk = walk;
    const L = walk.level;

    const ground = makeGround(); ground.position.z = -36; s.add(ground);
    this.snow = makeSnow(1000); s.add(this.snow);
    s.add(new THREE.HemisphereLight('#5a7ccc', '#16182a', 1.0));
    const moon = this.moon = new THREE.DirectionalLight('#a9c2ff', 1.0);
    moon.castShadow = true; moon.shadow.mapSize.set(1024, 1024);
    Object.assign(moon.shadow.camera, { left: -10, right: 10, top: 10, bottom: -10, near: 1, far: 40 });
    moon.shadow.bias = -0.0008; moon.shadow.normalBias = 0.02;
    s.add(moon, moon.target);

    this.buildStreet();
    this.buildProps(L);
    this.buildFountain(L.goal);
    this.watchers = L.watchers.map((w) => this.buildWatcher(w));
    this.markers = this.watchers.map(() => { const el = document.createElement('div'); el.className = 'seeMark'; el.hidden = true; document.body.appendChild(el); return el; });

    // the player's spot glow (where the bust is) and its warm key light
    this.key = new THREE.SpotLight('#ffc98e', 34, 10, 0.42, 0.6, 1.3);
    this.fill = new THREE.PointLight('#ff9a5a', 5, 4, 2); s.add(this.fill);
    this.key.castShadow = true; this.key.shadow.mapSize.set(1024, 1024);
    s.add(this.key, this.key.target);
    this.hop = 0; this.squash = 0; this.face = Math.PI; this.lastCaught = -1e9;
    this.camPos = new THREE.Vector3(0, 5, 6); this.camLook = new THREE.Vector3(0, 0.8, -3);
  }

  buildStreet() {
    const R = rng(91), s = this.scene;
    const walls = ['#34507c', '#2b4672', '#3f5282', '#2c5c7c', '#47497c', '#26476c', '#5a4a6a'];
    const place = (x, z, rotY, w, floors) => {
      const bays = Math.max(2, Math.round(w / 1.6)), h = floors * 3.1;
      const { map, emissiveMap } = facadeTextures(Math.floor(R() * 1e6), floors, bays, walls[Math.floor(R() * walls.length)]);
      const front = new THREE.MeshStandardMaterial({ map, emissiveMap, emissive: new THREE.Color('#ffffff'), emissiveIntensity: 2.2, roughness: 0.92 });
      const side = matte(walls[Math.floor(R() * walls.length)], 0.95);
      const b = new THREE.Group();
      const box = new THREE.Mesh(new THREE.BoxGeometry(w, h, 6), [side, side, side, side, front, side]); box.position.y = h / 2; b.add(box);
      const cor = new THREE.Mesh(new THREE.BoxGeometry(w + 0.3, 0.3, 6.3), matte('#1c2538', 0.9)); cor.position.y = h + 0.15; b.add(cor);
      if (R() < 0.6) {
        const roof = new THREE.Mesh(new THREE.ConeGeometry(Math.max(w, 6) * 0.72, 2.4 + R() * 2, 4, 1), matte('#18202f', 0.9));
        roof.rotation.y = Math.PI / 4; roof.scale.z = 6 / Math.max(w, 6); roof.position.y = h + 1.3; b.add(roof);
      }
      if (R() < 0.7) {
        const awn = new THREE.Mesh(new THREE.BoxGeometry(w * 0.6, 0.08, 1.0), matte(['#7a2f2f', '#2f5a4a', '#6a5a2a', '#7a4a2a'][Math.floor(R() * 4)], 0.8));
        awn.position.set(0, 2.7, 3.45); awn.rotation.x = 0.25; b.add(awn);
        const shop = new THREE.Mesh(new THREE.PlaneGeometry(w * 0.5, 1.9), new THREE.MeshBasicMaterial({ map: shopTexture(), color: new THREE.Color(1.5, 0.95, 0.55) }));
        shop.position.set(0, 1.2, 3.02); b.add(shop);
      }
      b.position.set(x, 0, z); b.rotation.y = rotY;
      shadowed(b, false, true);
      s.add(b);
    };
    const edge = STREET_HALF_W + 3;
    for (const side of [-1, 1]) {
      for (let z = 4; z > -80;) {
        const w = 4 + R() * 3.5;
        // leave the fountain square open on both sides
        if (!(z - w / 2 < -50 && z - w / 2 > -70)) place(side * edge, z - w / 2, side < 0 ? Math.PI / 2 : -Math.PI / 2, w, 2 + Math.floor(R() * 3));
        z -= w + 0.05;
      }
    }
    // the far end: a row closing the square, and the church tower
    for (let x = -14; x < 14;) { const w = 5 + R() * 3; place(x + w / 2, -79, 0, w, 3 + Math.floor(R() * 2)); x += w + 0.05; }
    // lamps: a few real lights, the rest just glow
    const metal = new THREE.MeshStandardMaterial({ color: '#1a1820', metalness: 0.7, roughness: 0.45 });
    this.glass = new THREE.MeshStandardMaterial({ color: '#ffd9a0', emissive: new THREE.Color('#ffbf73'), emissiveIntensity: 6, roughness: 0.3 });
    this.lampLights = [];
    let i = 0;
    for (let z = -3; z > -72; z -= 8, i++) {
      const x = (i % 2 ? 1 : -1) * (STREET_HALF_W + 0.4);
      const l = new THREE.Group();
      const post = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.08, 3.4, 10), metal); post.position.y = 1.7; l.add(post);
      const lantern = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.13, 0.44, 6), this.glass); lantern.position.y = 3.6; l.add(lantern);
      const capm = new THREE.Mesh(new THREE.ConeGeometry(0.28, 0.26, 6), metal); capm.position.y = 3.92; l.add(capm);
      if (i % 2 === 0) { const pl = new THREE.PointLight('#ffb46a', 40, 13, 1.6); pl.position.y = 3.5; l.add(pl); this.lampLights.push(pl); }
      l.position.set(x, 0, z);
      shadowed(l, true, false); lantern.castShadow = false;
      this.scene.add(l);
    }
    // bunting over Market Row
    const fest = makeFestoons();
    fest.group.scale.set(0.6, 1, 2.4); fest.group.position.set(0, 0.6, -36);
    this.scene.add(fest.group);
  }

  buildProps(L) {
    const s = this.scene;
    const stallCols = ['#b8452f', '#2f7a6a', '#d9a441', '#5a4a8a'];
    L.solids.forEach((o, i) => {
      if (o.round) return;
      const g = new THREE.Group();
      if (o.d < 0.5) { // bench
        const seat = new THREE.Mesh(new THREE.BoxGeometry(o.w * 2, 0.08, 0.45), matte('#5a3a22', 0.8)); seat.position.y = 0.45; g.add(seat);
        const back = new THREE.Mesh(new THREE.BoxGeometry(o.w * 2, 0.4, 0.06), matte('#5a3a22', 0.8)); back.position.set(0, 0.72, -0.2); g.add(back);
        for (const k of [-1, 1]) { const leg = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.45, 0.4), matte('#1a1820', 0.5)); leg.position.set(k * (o.w - 0.1), 0.22, 0); g.add(leg); }
        g.rotation.y = o.x < 0 ? Math.PI / 2 : -Math.PI / 2;
      } else { // market stall: counter, crates, striped canopy
        const counter = new THREE.Mesh(new THREE.BoxGeometry(o.w * 2, 0.9, o.d * 2), matte('#6a4a2e', 0.85)); counter.position.y = 0.45; g.add(counter);
        const goods = new THREE.Mesh(new THREE.BoxGeometry(o.w * 1.7, 0.18, o.d * 1.4), matte(['#c8603a', '#d9b24a', '#7aa04a', '#c84a5a'][i % 4], 0.7)); goods.position.y = 0.99; g.add(goods);
        for (const kx of [-1, 1]) for (const kz of [-1, 1]) { const p = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.035, 2.1, 6), matte('#3a2a1a')); p.position.set(kx * o.w * 0.95, 1.05, kz * o.d * 0.9); g.add(p); }
        const stripes = canvasTex(256, 64, (c, w, h) => { for (let k = 0; k < 8; k++) { c.fillStyle = k % 2 ? '#efe4cf' : stallCols[i % 4]; c.fillRect(k * w / 8, 0, w / 8, h); } });
        const canopy = new THREE.Mesh(new THREE.BoxGeometry(o.w * 2.3, 0.06, o.d * 2.5), new THREE.MeshStandardMaterial({ map: stripes, roughness: 0.8 }));
        canopy.position.y = 2.12; canopy.rotation.x = 0.12; g.add(canopy);
        const bulb = new THREE.Mesh(new THREE.SphereGeometry(0.07, 8, 6), new THREE.MeshBasicMaterial({ color: new THREE.Color(3, 2, 1) })); bulb.position.y = 1.95; g.add(bulb);
      }
      g.position.set(o.x, 0, o.z);
      shadowed(g, true, true); s.add(g);
    });
    // bushes: lumpy snowy shrubs you can duck into
    this.bushes = L.bushes.map((b, i) => {
      const g = new THREE.Group(); const R = rng(300 + i);
      const leaf = matte('#1f4a36', 0.9), snow = matte('#a9b8cf', 0.95);
      for (let k = 0; k < 6; k++) {
        const r = b.r * (0.45 + R() * 0.3);
        const m = new THREE.Mesh(new THREE.IcosahedronGeometry(r, 1), leaf);
        m.position.set((R() - 0.5) * b.r * 1.1, r * 0.8 + R() * 0.25, (R() - 0.5) * b.r * 1.1); g.add(m);
        if (R() < 0.6) { const c = new THREE.Mesh(new THREE.SphereGeometry(r * 0.55, 10, 6, 0, TAU, 0, Math.PI / 2), snow); c.position.copy(m.position); c.position.y += r * 0.55; g.add(c); }
      }
      g.position.set(b.x, 0, b.z); shadowed(g, true, true); s.add(g);
      return { g, b, rustle: 0 };
    });
    // empty pedestals: a statue on one of these is just a statue
    const stone = stoneMaterial(12, '#9a919b');
    this.pedestals = L.pedestals.map((p) => {
      const g = new THREE.Group();
      const base = new THREE.Mesh(new THREE.BoxGeometry(0.95, 0.12, 0.95), stone); base.position.y = 0.06; g.add(base);
      const die = new THREE.Mesh(new THREE.BoxGeometry(0.75, 0.42, 0.75), stone); die.position.y = 0.33; g.add(die);
      const top = new THREE.Mesh(new THREE.BoxGeometry(0.88, 0.07, 0.88), stone); top.position.y = 0.575; g.add(top);
      const ring = new THREE.Mesh(new THREE.RingGeometry(0.62, 0.7, 32), new THREE.MeshBasicMaterial({ color: new THREE.Color(1.6, 1.3, 0.6), transparent: true, opacity: 0.0, depthWrite: false }));
      ring.rotation.x = -Math.PI / 2; ring.position.y = 0.02; g.add(ring);
      g.position.set(p.x, 0, p.z); shadowed(g, true, true); this.scene.add(g);
      return { g, ring, p };
    });
    // the things to find: your hat, and a rose for the Mermaid
    this.items = L.items.map((it) => {
      const g = new THREE.Group();
      if (it.key === 'hat') {
        const m = matte('#1c1a20', 0.6);
        const brim = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.2, 0.015, 24), m); g.add(brim);
        const crown = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.13, 0.22, 20), m); crown.position.y = 0.11; g.add(crown);
        const band = new THREE.Mesh(new THREE.CylinderGeometry(0.132, 0.132, 0.03, 20), matte('#8a2a2a')); band.position.y = 0.03; g.add(band);
      } else {
        const stem = new THREE.Mesh(new THREE.CylinderGeometry(0.008, 0.008, 0.32, 6), matte('#2f6a3a')); stem.position.y = 0.16; g.add(stem);
        const bloom = new THREE.Mesh(new THREE.IcosahedronGeometry(0.06, 1), new THREE.MeshStandardMaterial({ color: '#d2283a', emissive: '#5a0010', roughness: 0.5 })); bloom.position.y = 0.34; g.add(bloom);
      }
      const halo = new THREE.Mesh(new THREE.RingGeometry(0.3, 0.36, 32), new THREE.MeshBasicMaterial({ color: new THREE.Color(2.2, 1.7, 0.7), transparent: true, opacity: 0.7, depthWrite: false }));
      halo.rotation.x = -Math.PI / 2; halo.position.y = -0.55; g.add(halo);
      g.position.set(it.x, 0.6, it.z); this.scene.add(g);
      return { g, it };
    });
  }

  buildFountain(goal) {
    const g = new THREE.Group();
    const stone = stoneMaterial(15, '#8d8590');
    const prof = [[0, 0], [2.3, 0], [2.3, 0.55], [2.05, 0.6], [2.0, 0.2], [0, 0.2]].map(([r, y]) => new THREE.Vector2(r, y));
    g.add(new THREE.Mesh(new THREE.LatheGeometry(prof, 48), stone));
    const water = new THREE.Mesh(new THREE.CircleGeometry(2.02, 48), new THREE.MeshStandardMaterial({ color: '#1d3f6a', emissive: '#0d2a50', metalness: 0.4, roughness: 0.08 }));
    water.rotation.x = -Math.PI / 2; water.position.y = 0.45; g.add(water);
    this.water = water;
    const rock = new THREE.Mesh(new THREE.DodecahedronGeometry(0.75, 0), stone); rock.scale.set(1, 0.7, 0.9); rock.position.y = 0.75; g.add(rock);
    // the Mermaid, in the same bronze as you
    const b = bronzeMat();
    const mer = new THREE.Group();
    // she sits on the rock, tail curling down and round into the water
    const curve = new THREE.CatmullRomCurve3([[0, 0.45, 0], [0.12, 0.18, 0.1], [0.35, 0.02, 0.22], [0.62, 0.02, 0.05], [0.78, 0.12, -0.18]].map((q) => new THREE.Vector3(...q)));
    const tailGeo = new THREE.TubeGeometry(curve, 40, 0.12, 12, false);
    const pa = tailGeo.attributes.position, tmp = new THREE.Vector3();
    for (let i = 0; i < pa.count; i++) { // taper toward the fin
      tmp.fromBufferAttribute(pa, i);
      const u = Math.floor(i / 13) / 40, c = curve.getPoint(u), k = 1 - u * 0.7;
      pa.setXYZ(i, c.x + (tmp.x - c.x) * k, c.y + (tmp.y - c.y) * k, c.z + (tmp.z - c.z) * k);
    }
    tailGeo.computeVertexNormals();
    mer.add(new THREE.Mesh(tailGeo, b));
    for (const k of [-1, 1]) { const fin = new THREE.Mesh(new THREE.ConeGeometry(0.11, 0.3, 4), b); fin.scale.z = 0.25; fin.position.set(0.86, 0.2 + k * 0.06, -0.24); fin.rotation.set(0, -0.6, -0.9 - k * 0.5); mer.add(fin); }
    const hips = new THREE.Mesh(new THREE.SphereGeometry(0.15, 16, 12), b); hips.scale.set(1, 0.8, 0.85); hips.position.y = 0.48; mer.add(hips);
    const torso = new THREE.Mesh(new THREE.CapsuleGeometry(0.13, 0.36, 4, 14), b); torso.scale.z = 0.8; torso.position.set(-0.02, 0.8, 0); torso.rotation.z = 0.06; mer.add(torso);
    const neck = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.055, 0.12, 10), b); neck.position.set(-0.04, 1.1, 0); mer.add(neck);
    const head = new THREE.Mesh(new THREE.SphereGeometry(0.115, 20, 16), b); head.position.set(-0.05, 1.24, 0.02); mer.add(head);
    const hair = new THREE.Mesh(new THREE.CapsuleGeometry(0.1, 0.42, 4, 12), b); hair.scale.z = 0.6; hair.position.set(-0.07, 1.02, -0.09); hair.rotation.x = 0.12; mer.add(hair);
    for (const k of [-1, 1]) { const arm = new THREE.Mesh(new THREE.CapsuleGeometry(0.035, 0.36, 4, 8), b); arm.position.set(k * 0.15, 0.78, 0.08); arm.rotation.set(-0.5, 0, k * 0.35); mer.add(arm); }
    mer.position.set(-0.1, 1.0, 0.1); mer.rotation.y = -0.35;
    g.add(mer);
    this.mermaid = mer;
    // a jet of water
    this.drops = new THREE.Points(new THREE.BufferGeometry(), new THREE.PointsMaterial({ color: '#bcd8ff', size: 0.06, transparent: true, opacity: 0.8, depthWrite: false }));
    const N = 160, dp = new Float32Array(N * 3); this.dropSeed = Array.from({ length: N }, () => Math.random());
    this.drops.geometry.setAttribute('position', new THREE.BufferAttribute(dp, 3));
    g.add(this.drops);
    const glow = new THREE.PointLight('#7fb0ff', 14, 8, 1.6); glow.position.set(0, 2.2, 1.5); g.add(glow);
    g.position.set(0, 0, -63);
    shadowed(g, true, true); this.drops.castShadow = false;
    this.scene.add(g);
    // the goal: a warm circle in front of her
    this.goalRing = new THREE.Mesh(new THREE.RingGeometry(goal.r * 0.75, goal.r, 48), new THREE.MeshBasicMaterial({ color: new THREE.Color(2.4, 1.6, 0.6), transparent: true, opacity: 0.6, depthWrite: false }));
    this.goalRing.rotation.x = -Math.PI / 2; this.goalRing.position.set(goal.x, 0.03, goal.z);
    this.scene.add(this.goalRing);
  }

  buildWatcher(w) {
    const grp = new THREE.Group();
    const view = { w, grp, figs: [], cone: null };
    if (w.kind === 'dog') {
      const fur = matte('#8a5a32', 0.9), dark = matte('#3a2414', 0.9);
      const dog = new THREE.Group();
      const torso = new THREE.Mesh(new THREE.CapsuleGeometry(0.15, 0.4, 4, 10), fur); torso.rotation.x = Math.PI / 2; torso.position.y = 0.35; dog.add(torso);
      const head = new THREE.Group(); head.position.set(0, 0.52, 0.32); dog.add(head);
      head.add(new THREE.Mesh(new THREE.SphereGeometry(0.12, 14, 10), fur));
      const snout = new THREE.Mesh(new THREE.CapsuleGeometry(0.055, 0.08, 4, 8), fur); snout.rotation.x = Math.PI / 2; snout.position.set(0, -0.03, 0.12); head.add(snout);
      const nose = new THREE.Mesh(new THREE.SphereGeometry(0.025, 8, 6), dark); nose.position.set(0, -0.02, 0.2); head.add(nose);
      for (const k of [-1, 1]) {
        const ear = new THREE.Mesh(new THREE.SphereGeometry(0.06, 8, 6), dark); ear.scale.set(0.5, 1.2, 0.8); ear.position.set(k * 0.09, 0.05, -0.02); ear.rotation.z = k * 0.4; head.add(ear);
        const eye = new THREE.Mesh(new THREE.SphereGeometry(0.018, 8, 6), matte('#111')); eye.position.set(k * 0.05, 0.03, 0.1); head.add(eye);
      }
      const legs = [];
      for (const [kx, kz] of [[-1, 1], [1, 1], [-1, -1], [1, -1]]) { const leg = new THREE.Mesh(new THREE.CapsuleGeometry(0.04, 0.22, 4, 6), fur); leg.position.set(kx * 0.08, 0.15, kz * 0.2); dog.add(leg); legs.push(leg); }
      const tail = new THREE.Mesh(new THREE.CapsuleGeometry(0.025, 0.2, 4, 6), fur); tail.position.set(0, 0.45, -0.32); tail.rotation.x = -0.8; dog.add(tail);
      const bed = new THREE.Mesh(new THREE.CylinderGeometry(0.42, 0.45, 0.08, 20), matte('#6a2f2f', 1)); bed.position.y = 0.04;
      grp.add(bed, dog);
      view.dog = { dog, head, tail, legs };
    } else {
      const looks = { couple: [{ coat: '#6b3b54', skin: '#f0c9a8', hair: '#4a2c1e', scarf: '#d9a441' }, { coat: '#2f4a6b', skin: '#c99b76', hat: 'bowler' }], sweeper: [{ coat: '#3d6a3a', skin: '#b98463', hat: 'cap', hatColor: '#d9a441', h: 1.78 }], guard: [{ coat: '#20283a', skin: '#e2b994', hat: 'bowler', hatColor: '#10141e', h: 1.85 }], warden: [{ coat: '#3a2a4a', skin: '#8a5a40', hat: 'beanie', hatColor: '#c8402f', scarf: '#e8dcc8', h: 1.8 }] }[w.key] || [{}];
      looks.forEach((o, i) => {
        const p = makePerson(o);
        if (w.key === 'couple') { p.root.position.x = (i ? 0.32 : -0.32); }
        grp.add(p.root); view.figs.push(p);
      });
      if (w.key === 'sweeper') {
        const broom = new THREE.Group();
        const handle = new THREE.Mesh(new THREE.CylinderGeometry(0.015, 0.015, 1.3, 6), matte('#7a5a3a')); broom.add(handle);
        const head = new THREE.Mesh(new THREE.ConeGeometry(0.12, 0.3, 8), matte('#c8a85a', 1)); head.position.y = -0.7; head.rotation.x = Math.PI; broom.add(head);
        broom.position.set(0.32, 0.55, 0.35); broom.rotation.x = 0.5; grp.add(broom);
        view.broom = broom;
      }
      if (w.lantern) {
        const lan = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.05, 0.14, 6), new THREE.MeshStandardMaterial({ color: '#ffd9a0', emissive: new THREE.Color('#ffbf73'), emissiveIntensity: 8 }));
        view.figs[0].arms[1].userData.hand.add(lan); lan.position.y = -0.1;
      }
      if (w.kind === 'glancer' && w.key === 'couple') {
        // they sit on the bench
        for (const p of view.figs) { p.hips.position.y = 0.55; p.legs.forEach((l) => { l.rotation.x = -1.4; }); }
      }
    }
    const cone = new THREE.Mesh(coneGeometry(w.range, w.fov), new THREE.MeshBasicMaterial({ map: this._coneTex || (this._coneTex = coneTex()), color: CONE.away, transparent: true, opacity: 0.35, depthWrite: false, blending: THREE.AdditiveBlending }));
    cone.position.y = 0.025; cone.renderOrder = 2;
    this.scene.add(cone);
    view.cone = cone;
    shadowed(grp, true, false);
    this.scene.add(grp);
    return view;
  }

  caught(now) { this.lastCaught = now; }

  /** One frame of the town. bust is the Bust, moved into this scene by Scene.enterTown. */
  update(dt, t, now, bust, camera, W, H) {
    const walk = this.walk, p = walk.player;
    this.snow.material.uniforms.time.value = t;
    this.snow.material.uniforms.scale.value = H;
    // the bust hops when it moves, squashes on landing, and turns to pose when it stops
    const moving = p.moving && walk.state === 'walk';
    this.hop = moving ? this.hop + dt * (p.quiet ? 5 : 9) : 0;
    const hopY = moving ? Math.abs(Math.sin(this.hop)) * (p.quiet ? 0.05 : 0.22) : 0;
    const want = moving ? p.heading : 0; // stopped: face the camera, like a statue posing
    this.face += ang(want - this.face) * Math.min(1, dt * (moving ? 10 : 4));
    const onPed = this.pedestals.find((q) => Math.hypot(p.x - q.p.x, p.z - q.p.z) < 0.6);
    const baseY = onPed && !moving ? 0.61 : 0;
    const hidden = walk.hidden;
    bust.group.position.set(p.x, damp(bust.group.position.y, baseY + hopY - (hidden ? 0.35 : 0), 18, dt), p.z);
    bust.group.rotation.y = this.face;
    const sq = moving ? 1 - Math.max(0, Math.cos(this.hop * 2)) * 0.06 : 1;
    bust.group.scale.set(0.9 / Math.sqrt(sq), 0.9 * sq, 0.9 / Math.sqrt(sq));
    const caughtK = Math.max(0, 1 - (now - this.lastCaught) / 900);
    if (caughtK > 0) bust.group.position.x += Math.sin(now * 0.09) * 0.05 * caughtK;

    // bushes rustle when you push in
    for (const b of this.bushes) {
      const inside = Math.hypot(p.x - b.b.x, p.z - b.b.z) < b.b.r + 0.2;
      b.rustle = damp(b.rustle, inside && moving ? 1 : 0, 8, dt);
      b.g.rotation.z = Math.sin(t * 22) * 0.04 * b.rustle;
      b.g.scale.setScalar(1 + (inside ? 0.04 : 0));
    }
    for (const q of this.pedestals) {
      const d = Math.hypot(p.x - q.p.x, p.z - q.p.z);
      q.ring.material.opacity = d < 2.5 ? (walk.posed && d < 0.6 ? 0.9 : 0.25 + 0.2 * Math.sin(t * 4)) : 0;
    }
    for (const it of this.items) {
      it.g.visible = !it.it.got;
      it.g.rotation.y = t * 1.5;
      it.g.position.y = 0.6 + Math.sin(t * 2.4) * 0.06;
    }
    const allGot = walk.level.items.every((i) => i.got);
    this.goalRing.material.opacity = allGot ? 0.55 + 0.35 * Math.sin(t * 5) : 0.15;
    this.goalRing.scale.setScalar(1 + (allGot ? Math.sin(t * 5) * 0.05 : 0));
    this.mermaid.rotation.z = Math.sin(t * 0.6) * 0.02;
    this.water.material.emissiveIntensity = 0.6 + Math.sin(t * 2) * 0.15;
    // fountain jet
    const arr = this.drops.geometry.attributes.position.array;
    for (let i = 0; i < this.dropSeed.length; i++) {
      const ph = (t * 0.7 + this.dropSeed[i]) % 1, a = this.dropSeed[i] * TAU * 7;
      const r = ph * 1.4;
      arr[i * 3] = Math.cos(a) * r; arr[i * 3 + 1] = 2.1 + ph * 1.6 - ph * ph * 3.2; arr[i * 3 + 2] = Math.sin(a) * r;
    }
    this.drops.geometry.attributes.position.needsUpdate = true;

    // watchers: pose, sightline, and the ? / ! marks over their heads
    this.watchers.forEach((v, i) => {
      const w = v.w;
      v.grp.position.set(w.x, 0, w.z);
      const el = this.markers[i];
      let mark = '';
      if (w.kind === 'dog') {
        const awake = w.state === 'awake';
        v.dog.dog.position.y = damp(v.dog.dog.position.y, awake ? 0.02 : -0.16, 8, dt);
        v.dog.dog.rotation.y = ang(w.dir);
        v.dog.head.rotation.x = awake ? -0.1 + Math.sin(t * 9) * 0.05 : 0.45;
        v.dog.tail.rotation.z = awake ? Math.sin(t * 14) * 0.6 : 0;
        for (const l of v.dog.legs) l.visible = awake;
        mark = awake ? '!' : 'z';
      } else {
        const walking = w.kind === 'patrol' && w.state === 'walking';
        v.grp.rotation.y = ang(w.dir);
        for (const f of v.figs) {
          const look = w.state === 'telegraph' ? Math.sin(t * 6) * 0.25 : 0;
          if (w.key === 'couple') { f.neck.rotation.y = look; f.neck.rotation.x = 0; animate(f, t, { walk: 0, headYaw: look, armL: -0.3, armR: -0.3 }); f.hips.position.y = 0.55; f.legs.forEach((l) => { l.rotation.x = -1.4; }); }
          else animate(f, t, { walk: walking ? 1 : 0, headYaw: look, gasp: walk.seenBy === w.key ? 1 : 0 });
        }
        if (v.broom) v.broom.rotation.z = walking ? Math.sin(t * 6) * 0.3 : 0;
        if (walk.seenBy === w.key) mark = '!';
        else if (w.state === 'telegraph') mark = '?';
      }
      // sightline on the cobbles
      const st = w.kind === 'dog' ? (w.state === 'awake' ? 'looking' : 'asleep') : w.kind === 'patrol' ? (w.state === 'walking' ? 'looking' : w.state) : w.state;
      v.cone.position.x = w.x; v.cone.position.z = w.z;
      v.cone.rotation.y = ang(w.dir);
      v.cone.material.color.lerp(walk.seenBy === w.key ? CONE.looking : CONE[st] || CONE.away, 1 - Math.exp(-dt * 10));
      const live = (w.kind === 'glancer' && w.state !== 'away') || (w.kind === 'patrol') || (w.kind === 'dog' && w.state === 'awake');
      const target = !live ? 0.12 : (walk.seenBy === w.key ? 0.85 : st === 'telegraph' ? 0.45 + 0.25 * Math.sin(t * 14) : 0.4);
      v.cone.material.opacity = damp(v.cone.material.opacity, target, 10, dt);
      // the mark
      if (mark) {
        const head = new THREE.Vector3(w.x, w.kind === 'dog' ? 1.0 : 2.4, w.z).project(camera);
        const off = head.z > 1 || Math.abs(head.x) > 1.05 || Math.abs(head.y) > 1.05;
        el.hidden = off;
        if (!off) {
          el.textContent = mark;
          el.className = `seeMark ${mark === '!' ? 'bang' : mark === '?' ? 'huh' : 'zzz'}`;
          el.style.transform = `translate(${Math.round((head.x * 0.5 + 0.5) * W)}px, ${Math.round((-head.y * 0.5 + 0.5) * H)}px) translate(-50%, -100%)`;
        }
      } else el.hidden = true;
    });

    // lights follow you along the street
    this.moon.position.set(p.x + 6, 12, p.z - 4); this.moon.target.position.set(p.x, 0, p.z);
    this.key.position.set(p.x - 1.6, 4.4, p.z + 3); this.key.target.position.set(p.x, 0.6, p.z);
    this.fill.position.set(p.x + 0.9, 1.2, p.z + 1.4);
    for (const l of this.lampLights) l.intensity = 40 * (0.96 + 0.04 * Math.sin(t * 7 + l.position.x));

    // camera: high three-quarter chase, looking up the street
    const pos = new THREE.Vector3(p.x * 0.65 + 1.5, 3.7, p.z + 5.0);
    const look = new THREE.Vector3(p.x * 0.85, 0.85, p.z - 2.6);
    this.camPos.lerp(pos, 1 - Math.exp(-dt * 3));
    this.camLook.lerp(look, 1 - Math.exp(-dt * 4));
    camera.position.copy(this.camPos);
    if (caughtK > 0) camera.position.add(new THREE.Vector3((Math.random() - 0.5) * 0.12 * caughtK, (Math.random() - 0.5) * 0.08 * caughtK, 0));
    camera.lookAt(this.camLook);
  }

  hideMarks() { for (const el of this.markers) el.hidden = true; }

  dispose() { this.hideMarks(); for (const el of this.markers) el.remove(); }
}

