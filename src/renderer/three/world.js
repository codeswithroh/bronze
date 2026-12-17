// The plaza at dusk, in 3D: a gradient sky with stars and a low moon, wet
// cobbles that catch the lamplight, a ring of old façades with lit windows,
// four gas lamps, falling snow, and the plinth with its bronze plaque and the
// hat for tips. Everything is generated in code: no downloaded assets.

import * as THREE from 'three';
import { TAU, rng, canvasTex, matte, shadowed, textCanvas } from './kit.js';

// Blue hour: a deep cobalt sky that warms only at the horizon, so the gas lamps
// and lit windows read as the warm accents (the diorama palette).
const SKY = { top: new THREE.Color(0.004, 0.01, 0.045), mid: new THREE.Color(0.025, 0.055, 0.19), low: new THREE.Color(0.1, 0.15, 0.36), horizon: new THREE.Color(0.75, 0.42, 0.4) };

export function makeSky() {
  const g = new THREE.SphereGeometry(300, 48, 24);
  const m = new THREE.ShaderMaterial({
    side: THREE.BackSide, depthWrite: false, fog: false,
    uniforms: { top: { value: SKY.top }, mid: { value: SKY.mid }, low: { value: SKY.low }, hor: { value: SKY.horizon }, dim: { value: 0 } },
    vertexShader: 'varying vec3 vP; void main(){ vP = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }',
    fragmentShader: `
      varying vec3 vP; uniform vec3 top, mid, low, hor; uniform float dim;
      void main(){
        float y = vP.y;
        vec3 c = mix(hor, low, smoothstep(-0.02, 0.06, y));
        c = mix(c, mid, smoothstep(0.05, 0.22, y));
        c = mix(c, top, smoothstep(0.2, 0.7, y));
        // warm glow toward the setting sun, behind the statue's left shoulder
        float sun = pow(max(0.0, dot(vP, normalize(vec3(-0.5, 0.04, -1.0)))), 18.0);
        c += vec3(1.0, 0.55, 0.3) * sun * 0.6;
        c *= 1.0 - dim * 0.35;
        gl_FragColor = vec4(c, 1.0);
      }`,
  });
  const sky = new THREE.Mesh(g, m);
  sky.renderOrder = -10;

  // stars
  const r = rng(11);
  const n = 900, pos = new Float32Array(n * 3), size = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const th = r() * TAU, y = 0.12 + Math.pow(r(), 0.7) * 0.88;
    const rr = Math.sqrt(1 - y * y);
    pos.set([Math.cos(th) * rr * 280, y * 280, Math.sin(th) * rr * 280], i * 3);
    size[i] = 0.6 + r() * r() * 2.6;
  }
  const sg = new THREE.BufferGeometry();
  sg.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  sg.setAttribute('size', new THREE.BufferAttribute(size, 1));
  const sm = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, fog: false, blending: THREE.AdditiveBlending,
    uniforms: { time: { value: 0 } },
    vertexShader: 'attribute float size; uniform float time; varying float vA; void main(){ vA = 0.55 + 0.45 * sin(time * 1.3 + position.x * 0.7 + position.z); gl_PointSize = size * 1.6; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }',
    fragmentShader: 'varying float vA; void main(){ float d = length(gl_PointCoord - 0.5); gl_FragColor = vec4(vec3(1.0,0.95,0.85), smoothstep(0.5, 0.0, d) * vA); }',
  });
  const stars = new THREE.Points(sg, sm);
  stars.renderOrder = -9;

  // moon
  const moonTex = canvasTex(256, 256, (c, w, h) => {
    const g2 = c.createRadialGradient(w / 2, h / 2, 0, w / 2, h / 2, w / 2);
    g2.addColorStop(0, 'rgba(255,246,225,1)'); g2.addColorStop(0.32, 'rgba(255,240,210,1)'); g2.addColorStop(0.36, 'rgba(255,220,180,0.35)'); g2.addColorStop(1, 'rgba(255,200,160,0)');
    c.fillStyle = g2; c.fillRect(0, 0, w, h);
    c.fillStyle = 'rgba(200,180,160,0.25)';
    for (const [x, y, rad] of [[110, 120, 12], [140, 100, 8], [125, 150, 10], [100, 95, 6]]) { c.beginPath(); c.arc(x, y, rad, 0, TAU); c.fill(); }
  });
  const moon = new THREE.Sprite(new THREE.SpriteMaterial({ map: moonTex, fog: false, depthWrite: false, transparent: true }));
  moon.position.set(70, 95, -230); moon.scale.set(55, 55, 1);
  moon.renderOrder = -8;

  const grp = new THREE.Group();
  grp.add(sky, stars, moon);
  return { group: grp, sky, stars };
}

/** A blurred copy of the dusk for metal to reflect (PMREM). */
export function makeEnvironment(renderer) {
  const env = new THREE.Scene();
  const sky = makeSky();
  sky.group.remove(sky.stars);
  env.add(sky.group);
  const glow = new THREE.MeshBasicMaterial({ color: new THREE.Color(5, 3.6, 2.2) });
  for (const [x, z] of [[-6, 3], [6, 3], [-8, -6], [8, -6], [0, 9]]) {
    const b = new THREE.Mesh(new THREE.SphereGeometry(0.9, 16, 8), glow);
    b.position.set(x, 4, z); env.add(b);
  }
  const ground = new THREE.Mesh(new THREE.CircleGeometry(60, 32), new THREE.MeshBasicMaterial({ color: '#0e1424' }));
  ground.rotation.x = -Math.PI / 2; env.add(ground);
  const pm = new THREE.PMREMGenerator(renderer);
  const rt = pm.fromScene(env, 0.03);
  pm.dispose();
  return rt.texture;
}

export function makeGround() {
  const R = rng(5);
  const S = 1024;
  // Albedo, roughness (puddles are glossy) and height for the cobbles.
  const stones = [];
  const rows = 22;
  for (let row = 0; row < rows; row++) {
    const h = S / rows;
    let x = -((row % 2) * 0.5) * 48;
    while (x < S) {
      const w = 34 + R() * 26;
      stones.push({ x, y: row * h, w, h, tone: R(), puddle: 0 });
      x += w;
    }
  }
  const puddles = Array.from({ length: 7 }, () => ({ x: R() * S, y: R() * S, r: 60 + R() * 120 }));
  const wet = (x, y) => Math.max(0, ...puddles.map((p) => 1 - Math.hypot(x - p.x, y - p.y) / p.r));
  const paintStones = (c, fill) => {
    for (const s of stones) {
      for (const dx of [-S, 0, S]) for (const dy of [-S, 0, S]) {
        c.fillStyle = fill(s);
        const pad = 2.5;
        c.beginPath();
        c.roundRect(s.x + dx + pad, s.y + dy + pad, s.w - pad * 2, s.h - pad * 2, 9);
        c.fill();
      }
    }
  };
  const map = canvasTex(S, S, (c) => {
    c.fillStyle = '#1c2030'; c.fillRect(0, 0, S, S);
    paintStones(c, (s) => { const k = 60 + s.tone * 42; return `rgb(${k},${k + 2},${k + 12})`; });
    // grime
    for (let i = 0; i < 4000; i++) { c.fillStyle = `rgba(0,0,0,${R() * 0.12})`; c.fillRect(R() * S, R() * S, 2 + R() * 4, 2 + R() * 4); }
  }, { repeat: [9, 9] });
  const rough = canvasTex(S, S, (c) => {
    c.fillStyle = '#f2f2f2'; c.fillRect(0, 0, S, S);
    paintStones(c, (s) => { const w = wet(s.x + s.w / 2, s.y + s.h / 2); const k = Math.round(150 - w * 125 + s.tone * 30); return `rgb(${k},${k},${k})`; });
  }, { srgb: false, repeat: [9, 9] });
  const bump = canvasTex(S, S, (c) => {
    c.fillStyle = '#000'; c.fillRect(0, 0, S, S);
    paintStones(c, () => '#fff');
    // soften the edges once, so the cobbles read as rounded
    const tmp = document.createElement('canvas'); tmp.width = S; tmp.height = S;
    const t = tmp.getContext('2d', { willReadFrequently: true });
    t.filter = 'blur(5px)'; t.drawImage(c.canvas, 0, 0);
    c.drawImage(tmp, 0, 0);
  }, { srgb: false, repeat: [9, 9] });
  const mat = new THREE.MeshStandardMaterial({ map, roughnessMap: rough, roughness: 1, bumpMap: bump, bumpScale: 3, metalness: 0.0, envMapIntensity: 0.9 });
  const g = new THREE.Mesh(new THREE.CircleGeometry(60, 64), mat);
  g.rotation.x = -Math.PI / 2;
  g.receiveShadow = true;
  return g;
}

export function facadeTextures(seed, floors, bays, wall) {
  const R = rng(seed);
  const W = 64 * bays, H = 96 * floors;
  const lit = [];
  const draw = (c, emissive) => {
    c.fillStyle = emissive ? '#000' : wall; c.fillRect(0, 0, W, H);
    if (!emissive) {
      for (let i = 0; i < 600; i++) { c.fillStyle = `rgba(0,0,0,${R() * 0.07})`; c.fillRect(R() * W, R() * H, 6 + R() * 20, 2 + R() * 6); }
      c.fillStyle = 'rgba(255,255,255,0.05)';
      for (let f = 1; f < floors; f++) c.fillRect(0, H - f * 96 - 4, W, 6); // string courses
    }
    for (let f = 0; f < floors; f++) {
      for (let b = 0; b < bays; b++) {
        const x = b * 64 + 18, y = f * 96 + 22, w = 28, h = 50;
        const k = f * bays + b;
        if (lit[k] == null) lit[k] = R() < (f === floors - 1 ? 0.15 : 0.4) ? 0.55 + R() * 0.45 : 0;
        if (emissive) {
          if (lit[k]) {
            const warm = R();
            c.fillStyle = `rgba(255,${Math.round(170 + warm * 60)},${Math.round(90 + warm * 60)},${lit[k]})`;
            c.fillRect(x, y, w, h);
            c.fillStyle = 'rgba(0,0,0,0.5)'; c.fillRect(x + w / 2 - 1, y, 2, h); c.fillRect(x, y + h * 0.45, w, 2);
          }
        } else {
          c.fillStyle = '#0c1220'; c.fillRect(x - 3, y - 3, w + 6, h + 6);
          c.fillStyle = lit[k] ? '#f0b060' : '#141c30'; c.fillRect(x, y, w, h);
          c.fillStyle = 'rgba(255,255,255,0.06)'; c.fillRect(x - 6, y + h + 3, w + 12, 4); // sill
        }
      }
    }
  };
  const map = canvasTex(W, H, (c) => draw(c, false));
  const emissiveMap = canvasTex(W, H, (c) => draw(c, true));
  return { map, emissiveMap };
}

export function shopTexture() {
  return canvasTex(256, 128, (c, w, h) => {
    const g = c.createLinearGradient(0, 0, 0, h);
    g.addColorStop(0, '#5a3418'); g.addColorStop(1, '#2a160a');
    c.fillStyle = g; c.fillRect(0, 0, w, h);
    c.fillStyle = 'rgba(255,200,120,0.35)';
    for (let i = 0; i < 7; i++) c.fillRect(10 + i * 36, 70 - (i % 3) * 14, 20, 50 + (i % 3) * 14); // shelves of goods
    c.fillStyle = '#120a06';
    for (let x = 0; x <= w; x += 64) c.fillRect(x - 3, 0, 6, h);
    c.fillRect(0, 0, w, 6); c.fillRect(0, h - 6, w, 6);
  });
}

export function makeBuildings() {
  const grp = new THREE.Group();
  const R = rng(21);
  const walls = ['#34507c', '#2b4672', '#3f5282', '#2c5c7c', '#47497c', '#26476c'];
  const place = (x, z, rotY, w, floors) => {
    const bays = Math.max(2, Math.round(w / 1.6));
    const h = floors * 3.1;
    const { map, emissiveMap } = facadeTextures(Math.floor(R() * 1e6), floors, bays, walls[Math.floor(R() * walls.length)]);
    const front = new THREE.MeshStandardMaterial({ map, emissiveMap, emissive: new THREE.Color('#ffffff'), emissiveIntensity: 2.4, roughness: 0.92 });
    const side = matte(walls[Math.floor(R() * walls.length)], 0.95);
    const box = new THREE.Mesh(new THREE.BoxGeometry(w, h, 8), [side, side, side, side, front, side]);
    box.position.set(0, h / 2, 0);
    const b = new THREE.Group();
    b.add(box);
    // cornice + roof
    const cor = new THREE.Mesh(new THREE.BoxGeometry(w + 0.4, 0.35, 8.4), matte('#1c2538', 0.9));
    cor.position.y = h + 0.17; b.add(cor);
    if (R() < 0.55) {
      const roof = new THREE.Mesh(new THREE.ConeGeometry(Math.max(w, 8) * 0.72, 2.6 + R() * 2, 4, 1), matte('#18202f', 0.9));
      roof.rotation.y = Math.PI / 4; roof.scale.z = 8 / Math.max(w, 8);
      roof.position.y = h + 1.4; b.add(roof);
    }
    if (R() < 0.5) {
      const ch = new THREE.Mesh(new THREE.BoxGeometry(0.6, 1.6, 0.6), matte('#222a3a'));
      ch.position.set((R() - 0.5) * w * 0.6, h + 1.2, -1); b.add(ch);
    }
    // a shopfront glow at street level
    if (R() < 0.6) {
      const awn = new THREE.Mesh(new THREE.BoxGeometry(w * 0.6, 0.08, 1.2), matte(['#7a2f2f', '#2f5a4a', '#6a5a2a'][Math.floor(R() * 3)], 0.8));
      awn.position.set(0, 2.9, 4.5); awn.rotation.x = 0.25; b.add(awn);
      const shop = new THREE.Mesh(new THREE.PlaneGeometry(w * 0.5, 2.0), new THREE.MeshBasicMaterial({ map: shopTexture(), color: new THREE.Color(1.6, 1.0, 0.55) }));
      shop.position.set(0, 1.3, 4.02); b.add(shop);
    }
    b.position.set(x, 0, z);
    b.rotation.y = rotY;
    shadowed(b, false, true);
    grp.add(b);
  };
  // back row behind the statue
  for (let x = -30; x < 30;) { const w = 5 + R() * 4; place(x + w / 2, -17, 0, w, 3 + Math.floor(R() * 3)); x += w + 0.05; }
  // flanks
  for (let z = -12; z < 12;) { const w = 5 + R() * 4; place(-19, z + w / 2, Math.PI / 2, w, 3 + Math.floor(R() * 2)); z += w + 0.05; }
  for (let z = -12; z < 12;) { const w = 5 + R() * 4; place(19, z + w / 2, -Math.PI / 2, w, 3 + Math.floor(R() * 2)); z += w + 0.05; }
  // a church tower on the skyline
  const tower = new THREE.Group();
  const t1 = new THREE.Mesh(new THREE.BoxGeometry(4, 22, 4), matte('#2c3650', 0.95));
  t1.position.y = 11; tower.add(t1);
  const spire = new THREE.Mesh(new THREE.ConeGeometry(3.1, 9, 4), matte('#1a2236', 0.9));
  spire.position.y = 26.5; spire.rotation.y = Math.PI / 4; tower.add(spire);
  const clock = new THREE.Mesh(new THREE.CircleGeometry(1.1, 32), new THREE.MeshBasicMaterial({ color: new THREE.Color(2.5, 2.0, 1.2) }));
  clock.position.set(0, 18, 2.01); tower.add(clock);
  tower.position.set(-9, 0, -26);
  grp.add(tower);
  return grp;
}

export function makeLamps() {
  const grp = new THREE.Group();
  const lights = [];
  const metal = new THREE.MeshStandardMaterial({ color: '#1a1820', metalness: 0.7, roughness: 0.45 });
  const glass = new THREE.MeshStandardMaterial({ color: '#ffd9a0', emissive: new THREE.Color('#ffbf73'), emissiveIntensity: 6, roughness: 0.3 });
  const spots = [[-3.6, 1.4], [3.6, 1.4], [-6.5, -5], [6.5, -5]];
  for (const [i, [x, z]] of spots.entries()) {
    const l = new THREE.Group();
    const post = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.09, 3.6, 12), metal);
    post.position.y = 1.8; l.add(post);
    const foot = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.26, 0.4, 12), metal);
    foot.position.y = 0.2; l.add(foot);
    const cap = new THREE.Mesh(new THREE.ConeGeometry(0.32, 0.3, 6), metal);
    cap.position.y = 4.15; l.add(cap);
    const lantern = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.14, 0.48, 6), glass);
    lantern.position.y = 3.82; l.add(lantern);
    const ring = new THREE.Mesh(new THREE.TorusGeometry(0.2, 0.025, 6, 12), metal);
    ring.rotation.x = Math.PI / 2; ring.position.y = 3.58; l.add(ring);
    const light = new THREE.PointLight('#ffb46a', 70, 18, 1.6);
    light.position.y = 3.8;
    l.add(light);
    l.position.set(x, 0, z);
    shadowed(l, true, false);
    lantern.castShadow = false;
    grp.add(l);
    lights.push({ light, glass: lantern, base: 70, phase: i * 1.7 });
  }
  return { group: grp, lights, glass };
}

export function makeSnow(count = 1400) {
  const R = rng(99);
  const pos = new Float32Array(count * 3), seed = new Float32Array(count);
  for (let i = 0; i < count; i++) { pos.set([(R() - 0.5) * 24, R() * 12, (R() - 0.5) * 18 + 1], i * 3); seed[i] = R(); }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('seed', new THREE.BufferAttribute(seed, 1));
  const m = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false,
    uniforms: { time: { value: 0 }, scale: { value: 300 } },
    vertexShader: `
      attribute float seed; uniform float time; uniform float scale; varying float vA;
      void main(){
        vec3 p = position;
        p.y = mod(p.y - time * (0.35 + seed * 0.35), 12.0);
        p.x += sin(time * 0.6 + seed * 20.0) * 0.4;
        p.z += cos(time * 0.5 + seed * 13.0) * 0.3;
        vec4 mv = modelViewMatrix * vec4(p, 1.0);
        gl_PointSize = (1.2 + seed * 2.2) * scale / -mv.z * 0.02;
        vA = smoothstep(12.0, 9.0, p.y) * smoothstep(0.0, 0.6, p.y);
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: 'varying float vA; void main(){ float d = length(gl_PointCoord - 0.5); gl_FragColor = vec4(1.0, 0.97, 0.94, smoothstep(0.5, 0.1, d) * 0.75 * vA); }',
  });
  const pts = new THREE.Points(g, m);
  pts.frustumCulled = false;
  return pts;
}

export function stoneMaterial(seed, base = '#8d8590') {
  const R = rng(seed);
  const map = canvasTex(512, 512, (c, w, h) => {
    c.fillStyle = base; c.fillRect(0, 0, w, h);
    for (let i = 0; i < 3500; i++) { const k = R(); c.fillStyle = k < 0.5 ? `rgba(0,0,0,${R() * 0.08})` : `rgba(255,255,255,${R() * 0.06})`; c.beginPath(); c.arc(R() * w, R() * h, R() * 4, 0, TAU); c.fill(); }
    c.strokeStyle = 'rgba(0,0,0,0.12)'; c.lineWidth = 1;
    for (let i = 0; i < 12; i++) { c.beginPath(); let x = R() * w, y = R() * h; c.moveTo(x, y); for (let j = 0; j < 8; j++) { x += (R() - 0.5) * 40; y += (R() - 0.5) * 40; c.lineTo(x, y); } c.stroke(); }
  });
  return new THREE.MeshStandardMaterial({ map, roughness: 0.82, metalness: 0, bumpMap: map, bumpScale: 1.2 });
}

/** The plinth: base step, die with the plaque, cornice cap, and a socle for the bust. */
export function makePlinth(title) {
  const grp = new THREE.Group();
  const stone = stoneMaterial(3, '#9a919b');
  const dark = stoneMaterial(4, '#7b7380');
  const add = (geo, mat, y) => { const m = new THREE.Mesh(geo, mat); m.position.y = y; grp.add(m); return m; };
  add(new THREE.BoxGeometry(1.7, 0.16, 1.4), dark, 0.08);
  add(new THREE.BoxGeometry(1.5, 0.1, 1.22), stone, 0.21);
  add(new THREE.BoxGeometry(1.2, 0.86, 0.98), stone, 0.69);
  add(new THREE.BoxGeometry(1.42, 0.08, 1.18), stone, 1.16);
  add(new THREE.BoxGeometry(1.52, 0.1, 1.28), dark, 1.25);
  // a turned socle: foot, waist, collar, like the stand under a museum bust
  const prof = [[0, 0], [0.3, 0], [0.3, 0.045], [0.26, 0.07], [0.15, 0.11], [0.105, 0.16], [0.105, 0.2], [0.14, 0.225], [0.2, 0.245], [0.2, 0.28], [0, 0.28]].map(([r, y]) => new THREE.Vector2(r, y));
  const socle = add(new THREE.LatheGeometry(prof, 64), stoneMaterial(5, '#3a3440'), 1.3);
  socle.name = 'socle';
  const plaqueCanvas = textCanvas(1024, 512, (c, w, h) => paintPlaque(c, w, h, title));
  const plaqueTex = new THREE.CanvasTexture(plaqueCanvas);
  plaqueTex.colorSpace = THREE.SRGBColorSpace; plaqueTex.anisotropy = 8;
  const plaque = new THREE.Mesh(new THREE.BoxGeometry(0.74, 0.37, 0.02), [
    bronzeMat(), bronzeMat(), bronzeMat(), bronzeMat(),
    new THREE.MeshStandardMaterial({ map: plaqueTex, bumpMap: plaqueTex, bumpScale: 2, metalness: 1, roughness: 0.32, color: '#ffffff' }),
    bronzeMat(),
  ]);
  plaque.position.set(0, 0.72, 0.5);
  grp.add(plaque);
  shadowed(grp, true, true);
  return { group: grp, top: 1.58 };
}

function paintPlaque(c, w, h, title) {
  const g = c.createLinearGradient(0, 0, w, h);
  g.addColorStop(0, '#d8a85c'); g.addColorStop(0.5, '#9a6630'); g.addColorStop(1, '#c99650');
  c.fillStyle = g; c.fillRect(0, 0, w, h);
  c.strokeStyle = '#4a2a0e'; c.lineWidth = 10; c.strokeRect(26, 26, w - 52, h - 52);
  c.strokeStyle = 'rgba(255,230,170,0.5)'; c.lineWidth = 3; c.strokeRect(42, 42, w - 84, h - 84);
  c.fillStyle = '#2a1606'; c.textAlign = 'center'; c.textBaseline = 'middle';
  c.font = '600 92px "Iowan Old Style", Palatino, Georgia, serif';
  c.fillText(title, w / 2, h * 0.42);
  c.font = 'italic 46px "Iowan Old Style", Palatino, Georgia, serif';
  c.fillText('bronze, breath & a pulse · 2026', w / 2, h * 0.7);
}

let _bronze;
export function bronzeMat() {
  if (!_bronze) _bronze = new THREE.MeshStandardMaterial({ color: '#b07a3c', metalness: 1, roughness: 0.38 });
  return _bronze;
}

/** The performer's hat, upturned on the cobbles, and the coins inside it. */
export function makeHat() {
  const grp = new THREE.Group();
  const felt = new THREE.MeshStandardMaterial({ color: '#1d1a24', roughness: 0.95, side: THREE.DoubleSide });
  const pts = [];
  // profile of an upturned top hat: brim at the ground, crown cup rising
  const prof = [[0.0, 0.0], [0.15, 0.0], [0.17, 0.02], [0.17, 0.2], [0.16, 0.22], [0.27, 0.22], [0.3, 0.24], [0.28, 0.25], [0.15, 0.235], [0.155, 0.03], [0.0, 0.03]];
  for (const [x, y] of prof) pts.push(new THREE.Vector2(x, y));
  const hat = new THREE.Mesh(new THREE.LatheGeometry(pts, 40), felt);
  hat.rotation.x = Math.PI; hat.position.y = 0.25; // brim down... flip so the opening faces up
  hat.rotation.x = 0;
  grp.add(hat);
  const band = new THREE.Mesh(new THREE.CylinderGeometry(0.172, 0.172, 0.04, 40, 1, true), matte('#6b2d2d', 0.7, { side: THREE.DoubleSide }));
  band.position.y = 0.19; grp.add(band);
  const coinGeo = new THREE.CylinderGeometry(0.028, 0.028, 0.006, 20);
  const gold = new THREE.MeshStandardMaterial({ color: '#f0c060', metalness: 1, roughness: 0.3, emissive: '#6a4400', emissiveIntensity: 0.6 });
  const silver = new THREE.MeshStandardMaterial({ color: '#d6dbe2', metalness: 1, roughness: 0.3, emissive: '#3a3c44', emissiveIntensity: 0.6 });
  const MAX = 80;
  const coins = [new THREE.InstancedMesh(coinGeo, gold, MAX), new THREE.InstancedMesh(coinGeo, silver, MAX)];
  for (const c of coins) { c.count = 0; c.castShadow = true; grp.add(c); }
  let n = 0;
  const R = rng(77);
  const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler(), v = new THREE.Vector3(), s = new THREE.Vector3(1, 1, 1);
  const addCoin = () => {
    if (n >= MAX * 2) return;
    let which = n % 3 === 0 ? 1 : 0;
    if (coins[which].count >= MAX) which = 1 - which; // two gold to one silver fills the gold pile first
    const inst = coins[which];
    const a = R() * TAU, rr = Math.sqrt(R()) * 0.12;
    const layer = Math.floor(n / 14);
    v.set(Math.cos(a) * rr, 0.035 + layer * 0.012 + R() * 0.006, Math.sin(a) * rr);
    e.set((R() - 0.5) * 0.5, R() * TAU, (R() - 0.5) * 0.5); q.setFromEuler(e);
    m4.compose(v, q, s);
    inst.setMatrixAt(inst.count, m4); inst.count++; inst.instanceMatrix.needsUpdate = true;
    n++;
  };
  const reset = () => { n = 0; for (const c of coins) { c.count = 0; c.instanceMatrix.needsUpdate = true; } };
  shadowed(grp, true, true);
  return { group: grp, addCoin, reset, coinGeo, gold, silver };
}

/**
 * Festoon lights: strings of warm bulbs sagging between the lamp posts and the
 * façades, the thing every winter square at night has. One instanced mesh for
 * every bulb, emissive only (bloom does the glow), so they cost no lights.
 */
export function makeFestoons() {
  const grp = new THREE.Group();
  const top = (x, z, y = 4.05) => new THREE.Vector3(x, y, z);
  const strands = [
    [top(-3.6, 1.4), top(3.6, 1.4), 0.55],
    [top(-3.6, 1.4), top(-6.5, -5), 0.6],
    [top(3.6, 1.4), top(6.5, -5), 0.6],
    [top(-6.5, -5), top(6.5, -5), 0.9],
    [top(-3.6, 1.4), top(6.5, -5), 1.0],
    [top(3.6, 1.4), top(-6.5, -5), 1.0],
    [top(-6.5, -5), top(-9.5, -10, 7), 0.7],
    [top(6.5, -5), top(9.5, -10, 7), 0.7],
    [top(-6.5, -5), top(-11, 2, 6.5), 0.8],
    [top(6.5, -5), top(11, 2, 6.5), 0.8],
  ];
  const pts = [];
  const wire = [];
  for (const [a, b, sag] of strands) {
    const n = Math.max(8, Math.round(a.distanceTo(b) / 0.55));
    for (let i = 0; i <= n; i++) {
      const t = i / n;
      const p = a.clone().lerp(b, t);
      p.y -= Math.sin(Math.PI * t) * sag;
      wire.push(p);
      if (i > 0 && i < n) pts.push(p.clone().add(new THREE.Vector3(0, -0.06, 0)));
    }
    wire.push(new THREE.Vector3(NaN, NaN, NaN));
  }
  // the wire: one line per strand
  let seg = [];
  const wireMat = new THREE.LineBasicMaterial({ color: '#0c0c12', transparent: true, opacity: 0.7 });
  for (const p of wire) {
    if (Number.isNaN(p.x)) { grp.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(seg), wireMat)); seg = []; } else seg.push(p);
  }
  const bulbMat = new THREE.MeshBasicMaterial({ color: '#ffffff' });
  const bulbs = new THREE.InstancedMesh(new THREE.SphereGeometry(0.026, 8, 6), bulbMat, pts.length);
  const m = new THREE.Matrix4();
  const warm = [new THREE.Color(2.2, 1.35, 0.6), new THREE.Color(2.4, 1.6, 0.8), new THREE.Color(2.0, 1.0, 0.42)];
  pts.forEach((p, i) => { m.makeTranslation(p.x, p.y, p.z); bulbs.setMatrixAt(i, m); bulbs.setColorAt(i, warm[i % 3]); });
  grp.add(bulbs);
  return { group: grp, bulbs, mat: bulbMat };
}

/** A tall fir at the back of the square, snow on its tiers, bulbs and a star. */
export function makeTree() {
  const grp = new THREE.Group();
  const R = rng(77);
  const fir = matte('#1d4a3a', 0.9), snow = matte('#9fb0c8', 0.95);
  const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.26, 1.2, 10), matte('#3a2618', 0.95));
  trunk.position.y = 0.6; grp.add(trunk);
  const tiers = 5;
  for (let i = 0; i < tiers; i++) {
    const r = 2.0 - i * 0.36, h = 2.0 - i * 0.18, y = 1.2 + i * 1.15;
    const c = new THREE.Mesh(new THREE.ConeGeometry(r, h, 14), fir); c.position.y = y + h / 2; grp.add(c);
    const s = new THREE.Mesh(new THREE.ConeGeometry(r * 0.42, h * 0.2, 14), snow); s.position.y = y + h * 0.92; grp.add(s);
  }
  const n = 90;
  const bulbs = new THREE.InstancedMesh(new THREE.SphereGeometry(0.06, 8, 6), new THREE.MeshBasicMaterial({ color: '#ffffff' }), n);
  const m = new THREE.Matrix4();
  const cols = [new THREE.Color(2.4, 1.5, 0.6), new THREE.Color(2.6, 0.7, 0.45), new THREE.Color(2.0, 1.8, 1.0)];
  for (let i = 0; i < n; i++) {
    const f = i / n, y = 1.4 + f * 5.6, rad = (2.0 - f * 1.75) * (0.92 + R() * 0.06), a = i * 2.4 + R() * 0.3;
    m.makeTranslation(Math.cos(a) * rad * 0.82, y, Math.sin(a) * rad * 0.82); bulbs.setMatrixAt(i, m); bulbs.setColorAt(i, cols[i % 3]);
  }
  grp.add(bulbs);
  const star = new THREE.Mesh(new THREE.OctahedronGeometry(0.28, 0), new THREE.MeshBasicMaterial({ color: new THREE.Color(3.2, 2.4, 0.9) }));
  star.position.y = 7.7; grp.add(star);
  shadowed(grp, true, false);
  bulbs.castShadow = false; star.castShadow = false;
  return { group: grp, star };
}
