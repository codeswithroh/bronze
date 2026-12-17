// Your bust, in 3D. A sculpted head, neck and shoulders whose front surface is
// your live camera picture, cast in bronze: the picture becomes the colour, the
// bump (fine relief) and a real displacement of the metal, so the lamps rake
// across your face as they would across a cast. The head turns when you turn
// yours (from the face landmarks), which is exactly what you're trying not to do.

import * as THREE from 'three';
import { clamp, damp, smooth } from './kit.js';

// Where the statue canvas lands on the bust. The canvas is the crop around your
// face from statue.js, already registered: eyes at y≈0.365, chin at y≈0.61.
const POSE_LIM = { yaw: 0.5, pitch: 0.26, roll: 0.2 };
const HEAD_C = 0.312;                // head centre above the neck pivot (m)
const CROP_H = 0.9;                 // metres of bust per canvas height (head)
const CROP_W = CROP_H * 420 / 520;   // metres per canvas width

const BASE = new THREE.Color('#8a5a2c');
const _v = new THREE.Vector3();

function bronzeMaterial(tex, { disp = 0.006, bump = 0.9 } = {}) {
  const m = new THREE.MeshStandardMaterial({
    map: tex, bumpMap: tex, bumpScale: bump, displacementMap: tex, displacementScale: disp, displacementBias: -disp * 0.45,
    metalness: 1, roughness: 0.4, color: '#ffffff', envMapIntensity: 1.0,
  });
  m.userData.uniforms = { uBase: { value: BASE.clone() }, uHeat: { value: 0 }, uSeam: { value: -1 }, uHair: { value: new THREE.Vector2(1, 0) } };
  m.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, m.userData.uniforms);
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nattribute float aFront;\nvarying float vFront;\nvarying float vY;\nvarying vec3 vObj;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvFront = aFront;\nvObj = position;\nvY = (modelMatrix * vec4(position, 1.0)).y;')
      .replace('#include <displacementmap_vertex>', `
        #ifdef USE_DISPLACEMENTMAP
          transformed += normalize( objectNormal ) * ( texture2D( displacementMap, vDisplacementMapUv ).x * displacementScale + displacementBias ) * aFront;
        #endif`);
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying float vFront;\nvarying float vY;\nvarying vec3 vObj;\nuniform vec2 uHair;\nuniform vec3 uBase;\nuniform float uHeat;\nuniform float uSeam;')
      .replace('#include <bumpmap_pars_fragment>', THREE.ShaderChunk.bumpmap_pars_fragment.replace(/bumpScale \* texture2D/g, 'bumpScale * vFront * texture2D'))
      .replace('#include <map_fragment>', `#include <map_fragment>
        // dark parts of you (hair, glasses) stay dark metal, but never a black hole
        vec3 castCol = max(diffuseColor.rgb, uBase * 0.2);
        // uHair: (tone, on): the back and crown of the head take the tone of your hair
        float hair = uHair.y * smoothstep(${(HEAD_C - 0.02).toFixed(3)}, ${(HEAD_C + 0.09).toFixed(3)}, vObj.y + max(0.0, -vObj.z) * 0.9);
        vec3 bare = uBase * mix(1.0, uHair.x * (0.85 + 0.3 * sin(vObj.x * 260.0 + sin(vObj.y * 70.0) * 2.0)), hair);
        diffuseColor.rgb = mix(bare, castCol, smoothstep(0.0, 1.0, vFront));
        // above the seam the cast is still white plaster
        float plaster = smoothstep(uSeam - 0.01, uSeam + 0.01, vY);
        float pl = dot(diffuseColor.rgb, vec3(0.333));
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.42, 0.4, 0.38) * (0.5 + pl * 0.8), plaster);`)
      .replace('#include <metalnessmap_fragment>', '#include <metalnessmap_fragment>\nmetalnessFactor *= 1.0 - plaster;')
      .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>\n// the face is satin, not polished: a hot spot on the forehead would hide your eyes\nroughnessFactor = mix(roughnessFactor, 0.6, vFront * smoothstep(${(HEAD_C - 0.1).toFixed(3)}, ${(HEAD_C + 0.02).toFixed(3)}, vObj.y));\nroughnessFactor = mix(roughnessFactor, 0.92, plaster);`)
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
        // the molten line while the bronze sets
        float seam = 1.0 - smoothstep(0.0, 0.035, abs(vY - uSeam));
        totalEmissiveRadiance += vec3(4.0, 1.5, 0.35) * seam * uHeat;`);
  };
  m.customProgramCacheKey = () => 'bronze-bust';
  return m;
}

/** Planar UVs from the front plus a "how much does this face the camera" weight. */
function projectUV(geo, mapPt, frontLo, frontHi) {
  const pos = geo.attributes.position, nor = geo.attributes.normal;
  const uv = new Float32Array(pos.count * 2), front = new Float32Array(pos.count);
  const p = new THREE.Vector3();
  for (let i = 0; i < pos.count; i++) {
    p.fromBufferAttribute(pos, i);
    const [u, v] = mapPt(p);
    uv[i * 2] = u; uv[i * 2 + 1] = v;
    front[i] = smooth((nor.getZ(i) - frontLo) / (frontHi - frontLo));
  }
  geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  geo.setAttribute('aFront', new THREE.BufferAttribute(front, 1));
}

// Skull profile by height (-1 chin … 1 crown): half-width, depth to the front, depth to the back, in metres.
const SKULL = [
  [-1, 0.02, 0.07, 0.0], [-0.94, 0.052, 0.128, 0.03], [-0.85, 0.072, 0.142, 0.05], [-0.7, 0.096, 0.15, 0.08], [-0.45, 0.122, 0.157, 0.12], [-0.15, 0.139, 0.164, 0.15],
  [0.15, 0.147, 0.168, 0.168], [0.4, 0.146, 0.163, 0.17], [0.65, 0.126, 0.138, 0.15], [0.85, 0.088, 0.095, 0.105], [0.96, 0.046, 0.05, 0.055], [1, 0.0, 0.0, 0.0],
];
function skull(y) {
  let i = 0;
  while (i < SKULL.length - 2 && y > SKULL[i + 1][0]) i++;
  const a = SKULL[Math.max(0, i - 1)], b = SKULL[i], c = SKULL[i + 1], d = SKULL[Math.min(SKULL.length - 1, i + 2)];
  const t = clamp((y - b[0]) / (c[0] - b[0]), 0, 1), h = c[0] - b[0];
  return [1, 2, 3].map((k) => { // cubic Hermite, so the profile has no facets
    const m0 = (c[k] - a[k]) / Math.max(1e-6, c[0] - a[0]) * h, m1 = (d[k] - b[k]) / Math.max(1e-6, d[0] - b[0]) * h;
    const t2 = t * t, t3 = t2 * t;
    return Math.max(0, (2 * t3 - 3 * t2 + 1) * b[k] + (t3 - 2 * t2 + t) * m0 + (3 * t2 - 2 * t3) * c[k] + (t3 - t2) * m1);
  });
}
const bell = (x, y, cx, cy, sx, sy) => Math.exp(-(((x - cx) / sx) ** 2) - (((y - cy) / sy) ** 2));

// A sculpted head. Its eyes, nose, mouth and chin sit exactly where statue.js
// puts yours (REG), so the live picture falls on matching relief.
function headGeometry() {
  const g = new THREE.SphereGeometry(1, 220, 180);
  const pos = g.attributes.position;
  const v = new THREE.Vector3();
  const H = 0.225, EYE = 0.022;
  for (let i = 0; i < pos.count; i++) {
    v.fromBufferAttribute(pos, i);
    const r = Math.max(1e-5, Math.hypot(v.x, v.z));
    const [w, df, db] = skull(v.y);
    const cx = v.x / r, cz = v.z / r;
    let x = cx * w, z = cz * (cz > 0 ? df : db);
    const y = v.y * H;
    if (cz > 0) {
      const f = smooth(cz / 0.35), ax = Math.abs(x);
      let up = 0;
      up += 0.007 * bell(ax, y, 0.045, EYE + 0.03, 0.04, 0.012);        // brow
      up -= 0.014 * bell(ax, y, 0.052, EYE, 0.026, 0.017);              // eye socket
      up += 0.007 * bell(ax, y, 0.052, EYE - 0.001, 0.016, 0.009);      // eyelid
      const n = clamp((EYE + 0.012 - y) / 0.092, 0, 1);                 // nose: bridge 0 … tip 1
      const under = smooth((y - (EYE - 0.102)) / 0.016);
      up += (0.004 + 0.031 * n * n) * Math.exp(-((x / (0.01 + 0.008 * n)) ** 2)) * under * smooth((EYE + 0.03 - y) / 0.02);
      up += 0.011 * bell(ax, y, 0.017, EYE - 0.085, 0.009, 0.009);      // nostrils
      up += 0.006 * bell(ax, y, 0.072, EYE - 0.06, 0.03, 0.026);        // cheekbones
      up += 0.009 * bell(x, y, 0, EYE - 0.134, 0.034, 0.017);           // lips
      up -= 0.004 * bell(x, y, 0, EYE - 0.134, 0.03, 0.0028);           // between them
      up -= 0.005 * bell(x, y, 0, EYE - 0.163, 0.03, 0.008);            // under the lip
      up += 0.009 * bell(x, y, 0, EYE - 0.195, 0.028, 0.018);           // chin
      z += up * f;
    }
    pos.setXYZ(i, x, y + HEAD_C, z);
  }
  g.computeVertexNormals();
  projectUV(g, (p) => [0.5 + p.x / CROP_W, 1 - (0.39 + (HEAD_C - p.y) / CROP_H)], 0.02, 0.4);
  return g;
}

function earGeometry(side) {
  const g = new THREE.SphereGeometry(1, 40, 32);
  const pos = g.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
    // a flattened shell: fuller at the top, a hollow on the outside, a lobe below
    const hollow = x * side > 0 ? 0.55 * Math.exp(-((y - 0.1) ** 2 + (z * 1.2) ** 2) / 0.22) : 0;
    pos.setXYZ(i, side * (0.147 + 0.014 * (x * side - hollow) + 0.004 * y), HEAD_C - 0.006 + y * 0.036, -0.008 - 0.006 * y + z * 0.02 * (1 + 0.22 * y));
  }
  g.computeVertexNormals();
  g.setAttribute('aFront', new THREE.BufferAttribute(new Float32Array(pos.count), 1));
  return g;
}

function neckGeometry() {
  const g = new THREE.CylinderGeometry(0.082, 0.112, 0.26, 64, 24, true);
  g.translate(0, 0.08, -0.01);
  g.computeVertexNormals();
  projectUV(g, (p) => [0.5 + p.x / CROP_W, 1 - (0.39 + (HEAD_C - p.y) / CROP_H)], 0.1, 0.8);
  return g;
}

function torsoGeometry() {
  const prof = [[0.0, 0], [0.28, 0], [0.34, 0.02], [0.38, 0.07], [0.405, 0.15], [0.425, 0.25], [0.44, 0.33], [0.445, 0.38], [0.44, 0.42], [0.415, 0.45], [0.35, 0.475], [0.25, 0.495], [0.155, 0.512], [0.095, 0.525], [0.0, 0.53]]
    .map(([r, y]) => new THREE.Vector2(r, y));
  const g = new THREE.LatheGeometry(prof, 128);
  const pos = g.attributes.position;
  const v = new THREE.Vector3();
  for (let i = 0; i < pos.count; i++) {
    v.fromBufferAttribute(pos, i);
    const front = v.z > 0 ? 1 : 0;
    // squash front-to-back, a chest that's fuller than the back, sloped shoulders
    // a chest that comes forward, a flatter back, and the classic rounded cut at the base
    v.z *= front ? 0.58 : 0.46;
    v.y -= 0.05 * Math.pow(Math.abs(v.x) / 0.42, 2) * smooth(v.y / 0.4);
    // the classic angled cut under the arms: narrower toward the base
    v.x *= 0.86 + 0.14 * smooth(v.y / 0.3);
    // the cut curves up under the arms, so the base reads as a carved bust, not a bowl
    if (v.y < 0.26) v.y += 0.14 * Math.pow(Math.min(1, Math.abs(v.x) / 0.4), 2.2) * (1 - v.y / 0.26);
    // pectorals: a soft swell either side of the sternum
    if (v.z > 0) v.z += 0.018 * Math.exp(-(((Math.abs(v.x) - 0.13) / 0.08) ** 2) - (((v.y - 0.3) / 0.08) ** 2));
    pos.setXYZ(i, v.x, v.y, v.z);
  }
  g.computeVertexNormals();
  projectUV(g, (p) => [0.5 + p.x / 0.86, 1 - (0.72 + ((0.52 - p.y) / 0.52) * 0.3)], -0.1, 0.55);
  return g;
}

export class Bust {
  constructor() {
    this.group = new THREE.Group();
    this.canvas = defaultCanvas();
    this.tex = new THREE.CanvasTexture(this.canvas);
    this.tex.colorSpace = THREE.SRGBColorSpace;
    this.tex.anisotropy = 8;
    this.tex.wrapS = this.tex.wrapT = THREE.ClampToEdgeWrapping;
    this.mat = bronzeMaterial(this.tex);
    this.torsoMat = bronzeMaterial(this.tex, { disp: 0.006, bump: 0.7 });
    this.torso = new THREE.Mesh(torsoGeometry(), this.torsoMat);
    this.neckPivot = new THREE.Group();
    this.neckPivot.position.set(0, 0.47, 0);
    this.head = new THREE.Mesh(headGeometry(), this.mat);
    this.neck = new THREE.Mesh(neckGeometry(), this.mat);
    this.ears = [-1, 1].map((s) => new THREE.Mesh(earGeometry(s), this.mat));
    this.neckPivot.add(this.head, this.neck, ...this.ears);
    this.group.add(this.torso, this.neckPivot);
    for (const m of [this.torso, this.head, this.neck, ...this.ears]) { m.castShadow = true; m.receiveShadow = true; }
    // a point on top of the skull, in head space, for the pigeon to stand on
    this.perch = new THREE.Object3D();
    this.perch.position.set(0, HEAD_C + 0.235, -0.01);
    this.neckPivot.add(this.perch);
    this.pose = { yaw: 0, pitch: 0, roll: 0 };
    this.target = { yaw: 0, pitch: 0, roll: 0 };
    this.jolt = 0;
    this.patina = 1;
    this.heat = 0;
    this.breath = 0.5;   // 0..1, your own chest trace
    this._breath = 0.5;
  }

  /** tone: how bright your hair casts, 0..1, against bare metal. */
  setHair(tone) { this.mat.userData.uniforms.uHair.value.set(clamp(tone, 0.22, 1.1), 1); }

  /** Point the cast at a new picture (the statue canvas). */
  setCanvas(canvas) {
    if (canvas !== this.canvas) {
      this.canvas = canvas;
      this.tex.image = canvas;
    }
    this.tex.needsUpdate = true;
  }

  setPose(p) { if (p) Object.assign(this.target, p); else Object.assign(this.target, { yaw: 0, pitch: 0, roll: 0 }); }
  shake() { this.jolt = 1; }
  /** Where you are in your breath (0 out, 1 in), from the SDK's chest trace. */
  setBreath(v) { if (v != null) this.breath = clamp(v, 0, 1); }

  update(dt, t) {
    // soft limits (a bronze neck only goes so far): you can turn, nod a little, tilt less
    for (const k of ['yaw', 'pitch', 'roll']) { const lim = POSE_LIM[k]; this.pose[k] = damp(this.pose[k], lim * Math.tanh(this.target[k] / lim), 8, dt); }
    this.jolt = Math.max(0, this.jolt - dt * 2.2);
    const j = this.jolt * this.jolt;
    this.neckPivot.rotation.set(this.pose.pitch + Math.sin(t * 61) * 0.02 * j, this.pose.yaw + Math.sin(t * 47) * 0.03 * j, this.pose.roll);
    this.group.position.x = Math.sin(t * 53) * 0.012 * j;
    // the bronze breathes with you: the chest swells and the head rides up a little
    this._breath = damp(this._breath, this.breath, 6, dt);
    const b = this._breath - 0.5;
    this.torso.scale.set(1 + b * 0.022, 1 + b * 0.03, 1 + b * 0.045);
    this.neckPivot.position.y = 0.47 + b * 0.014;
    // the molten seam rises up the bust while the patina sets
    const base = this.group.getWorldPosition(_v).y;
    const seamY = this.patina >= 1 ? 100 : base - 0.02 + 1.25 * this.patina;
    this.heat = damp(this.heat, this.patina < 1 ? 1 : 0, 3, dt);
    for (const m of [this.mat, this.torsoMat]) {
      m.userData.uniforms.uSeam.value = seamY;
      m.userData.uniforms.uHeat.value = this.heat;
    }
  }
}

function defaultCanvas() {
  const c = document.createElement('canvas');
  c.width = 420; c.height = 520;
  const x = c.getContext('2d');
  const g = x.createRadialGradient(210, 200, 20, 210, 240, 320);
  g.addColorStop(0, '#d9a85e'); g.addColorStop(0.6, '#8f5c2a'); g.addColorStop(1, '#3f2410');
  x.fillStyle = g; x.fillRect(0, 0, 420, 520);
  // an anonymous sculpted face: closed eyes, a calm mouth
  x.strokeStyle = 'rgba(40,20,6,0.55)'; x.lineWidth = 5; x.lineCap = 'round';
  for (const ex of [168, 252]) { x.beginPath(); x.arc(ex, 205, 18, 0.15 * Math.PI, 0.85 * Math.PI); x.stroke(); }
  x.beginPath(); x.moveTo(210, 220); x.lineTo(203, 262); x.lineTo(214, 266); x.stroke();
  x.beginPath(); x.moveTo(184, 296); x.quadraticCurveTo(210, 304, 236, 296); x.stroke();
  x.fillStyle = 'rgba(255,230,170,0.35)';
  x.beginPath(); x.ellipse(196, 150, 50, 22, -0.3, 0, Math.PI * 2); x.fill();
  return c;
}
