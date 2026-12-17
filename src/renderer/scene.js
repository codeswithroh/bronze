// The plaza at dusk, in real-time 3D (three.js): your bronze bust on its
// plinth under a warm spotlight, gas lamps, falling snow, the passerby of the
// moment, the pigeon, a crowd that gathers when you're convincing, coins that
// arc into the hat, and a camera that directs the whole thing.

import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { makeSky, makeEnvironment, makeGround, makeBuildings, makeLamps, makeSnow, makePlinth, makeHat, makeFestoons, makeTree } from './three/world.js';
import { Bust } from './three/bust.js';
import { Crowd, makeVisitor, updateVisitor, Pigeon } from './three/people.js';
import { TAU, damp, lerp, smooth, clamp } from './three/kit.js';
import { Town } from './three/town.js';

const GradeShader = {
  uniforms: { tDiffuse: { value: null }, uFlash: { value: 0 }, uDim: { value: 0 }, uTime: { value: 0 }, uHit: { value: 0 } },
  vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }',
  fragmentShader: `
    uniform sampler2D tDiffuse; uniform float uFlash, uDim, uTime, uHit; varying vec2 vUv;
    float hash(vec2 p){ return fract(sin(dot(p, vec2(12.9898,78.233))) * 43758.5453); }
    void main(){
      vec2 uv = vUv;
      // a little chromatic split when the statue cracks
      vec2 off = (uv - 0.5) * 0.012 * uHit;
      vec3 c = vec3(texture2D(tDiffuse, uv + off).r, texture2D(tDiffuse, uv).g, texture2D(tDiffuse, uv - off).b);
      float l = dot(c, vec3(0.299, 0.587, 0.114));
      c = mix(c, vec3(l) * vec3(0.9, 0.95, 1.1), uDim * 0.6);
      float v = smoothstep(1.05, 0.25, length((uv - 0.5) * vec2(1.25, 1.0)));
      c *= mix(0.55, 1.0, v) * (1.0 - uDim * 0.3);
      c += (hash(uv * 900.0 + uTime) - 0.5) * 0.025;
      c = mix(c, vec3(6.0), uFlash);
      gl_FragColor = vec4(c, 1.0);
    }`,
};

// Tilt-shift: a sharp band through the statue, blurring toward the top and
// bottom of the frame, so the plaza reads as a lamplit miniature on a table.
const TiltShader = {
  uniforms: { tDiffuse: { value: null }, uRes: { value: new THREE.Vector2(1, 1) }, uFocus: { value: 0.5 }, uAmount: { value: 1 } },
  vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }',
  fragmentShader: `
    uniform sampler2D tDiffuse; uniform vec2 uRes; uniform float uFocus, uAmount; varying vec2 vUv;
    void main(){
      float d = abs(vUv.y - uFocus);
      float r = smoothstep(0.16, 0.5, d) * 7.0 * uAmount;
      vec4 c = texture2D(tDiffuse, vUv);
      if (r < 0.05) { gl_FragColor = c; return; }
      vec4 acc = c; float wsum = 1.0;
      for (int i = 0; i < 12; i++) {
        float a = float(i) * 2.39996;
        float rr = sqrt(float(i) + 0.5) / sqrt(12.0) * r;
        vec2 o = vec2(cos(a), sin(a)) * rr / uRes;
        acc += texture2D(tDiffuse, vUv + o); wsum += 1.0;
      }
      gl_FragColor = acc / wsum;
    }`,
};

const OFF = new Set(new URLSearchParams(location.search).get('off')?.split(',').filter(Boolean) ?? []);

// Pixels per CSS pixel while the camera is on (retina is 2, so this is half the work).
export const LIVE_DETAIL = 1.4;

export class Scene {
  constructor(canvas) {
    this.canvas = canvas;
    const r = this.renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance', preserveDrawingBuffer: false });
    r.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    r.toneMapping = THREE.ACESFilmicToneMapping;
    r.toneMappingExposure = 0.95;
    r.shadowMap.enabled = !OFF.has('shadows');
    r.shadowMap.type = THREE.PCFShadowMap;
    r.outputColorSpace = THREE.SRGBColorSpace;

    const s = this.scene = new THREE.Scene();
    s.fog = new THREE.FogExp2('#1c2848', 0.03);
    if (!OFF.has('env')) s.environment = makeEnvironment(r);
    s.environmentIntensity = 0.4;

    this.camera = new THREE.PerspectiveCamera(38, 1, 0.05, 600);
    this.camera.position.set(0, 2.2, 7);

    this.sky = makeSky(); s.add(this.sky.group);
    if (!OFF.has('ground')) s.add(makeGround());
    if (!OFF.has('buildings')) s.add(makeBuildings());
    this.lamps = makeLamps(); s.add(this.lamps.group);
    this.snow = makeSnow(); s.add(this.snow);
    if (!OFF.has('festoons')) { this.festoons = makeFestoons(); s.add(this.festoons.group); }
    if (!OFF.has('tree')) { this.tree = makeTree(); this.tree.group.position.set(-8.6, 0, -9.5); s.add(this.tree.group); }

    this.title = 'UNTITLED (YOU)';
    this.plinth = makePlinth(this.title); s.add(this.plinth.group);
    this.bust = new Bust();
    this.bust.group.position.y = this.plinth.top;
    s.add(this.bust.group);
    this.hat = makeHat();
    this.hat.group.position.set(-1.05, 0, 1.15);
    s.add(this.hat.group);

    // light: warm key spot on the statue, cool moon fill, purple sky bounce
    s.add(new THREE.HemisphereLight('#5a7ccc', '#16182a', 1.15));
    const moon = this.moon = new THREE.DirectionalLight('#a9c2ff', 1.15);
    moon.position.set(6, 12, -4);
    moon.castShadow = true;
    moon.shadow.mapSize.set(2048, 2048);
    Object.assign(moon.shadow.camera, { left: -9, right: 9, top: 9, bottom: -9, near: 1, far: 40 });
    moon.shadow.bias = -0.0008; moon.shadow.normalBias = 0.02;
    s.add(moon);
    const key = this.key = new THREE.SpotLight('#ffc98e', 26, 14, 0.36, 0.7, 1.4);
    key.position.set(-2.2, 5.4, 4.2);
    key.target.position.set(0, 2.05, 0);
    key.castShadow = true; key.shadow.mapSize.set(2048, 2048); key.shadow.bias = -0.0004; key.shadow.normalBias = 0.01;
    s.add(key, key.target);
    const rim = this.rim = new THREE.SpotLight('#8fb0ff', 38, 12, 0.5, 0.8, 1.4);
    rim.position.set(2.6, 4.2, -3.2); rim.target.position.set(0, 1.9, 0);
    s.add(rim, rim.target);
    const warmFill = new THREE.PointLight('#ff9a5a', 4, 6, 2); warmFill.position.set(1.5, 1.4, 2.2); s.add(warmFill);
    // the photographer's flash, and the molten glow while casting
    this.flashLight = new THREE.PointLight('#ffffff', 0, 12, 1.5); s.add(this.flashLight);
    this.castGlow = new THREE.PointLight('#ff7a2a', 0, 3, 2); s.add(this.castGlow);

    this.crowdView = new Crowd(OFF.has('crowd') ? 0 : 30); s.add(this.crowdView.group);
    this.pigeon = new Pigeon(); s.add(this.pigeon.group);

    this.visitor = null;
    this.flying = [];
    this.debris = [];
    this.sparks = this.makeSparks(); s.add(this.sparks.points);
    this.crowd = 2;
    this.paused = false;
    this.dim = 0;
    this.mode = 'intro';
    this.patina = 1;
    this.flashAt = -1e9;
    this.shakeAt = -1e9;
    this.shakeAmp = 0;
    this.hitAt = -1e9;
    this.camPos = this.camera.position.clone();
    this.camLook = new THREE.Vector3(0, 1.8, 0);
    this.clock = performance.now();
    this._hatCoins = 0;

    // post
    const size = new THREE.Vector2();
    r.getSize(size);
    const rt = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, samples: OFF.has('msaa') ? 0 : 4 });
    this.composer = new EffectComposer(r, rt);
    this.renderPass = new RenderPass(s, this.camera);
    this.composer.addPass(this.renderPass);
    this.bloom = new UnrealBloomPass(new THREE.Vector2(256, 256), 0.5, 0.5, 1.6);
    this.composer.addPass(this.bloom);
    this.tilt = new ShaderPass(TiltShader);
    this.tilt.enabled = !OFF.has('tilt');
    this.composer.addPass(this.tilt);
    this.grade = new ShaderPass(GradeShader);
    this.composer.addPass(this.grade);
    this.composer.addPass(new OutputPass());

    // speech bubble, positioned over the speaker's head each frame
    this.bubble = document.createElement('div');
    this.bubble.className = 'bubble3d';
    this.bubble.hidden = true;
    document.body.appendChild(this.bubble);
    // a murmur from the crowd when you nearly give yourself away
    this.murmurEl = document.createElement('div');
    this.murmurEl.className = 'bubble3d murmur';
    this.murmurEl.hidden = true;
    document.body.appendChild(this.murmurEl);
    this.murmurBy = null; this.murmurUntil = 0;
    this.suspicion = 0;
    this.detail = LIVE_DETAIL;

    this.resize();
  }

  /**
   * Live sessions share the renderer thread with the SmartSpectra frame
   * loop, which needs the camera kept above 25 fps. Lite mode trades the
   * expensive extras (retina pixels, MSAA, moon and crowd shadows) for that
   * headroom; the bust keeps its key-light shadow.
   */
  setLite(on) {
    if (this.lite === on) return;
    this.lite = on;
    const pr = on ? this.detail : Math.min(window.devicePixelRatio || 1, 2);
    this.renderer.setPixelRatio(pr); this.composer.setPixelRatio(pr);
    this.moon.castShadow = !on;
    this.key.shadow.mapSize.set(on ? 1024 : 2048, on ? 1024 : 2048);
    this.key.shadow.map?.dispose(); this.key.shadow.map = null;
    this.crowdView.group.traverse((o) => { if (o.isMesh) o.castShadow = !on; });
    this.tilt.enabled = !on && !OFF.has('tilt');
    for (const t of [this.composer.renderTarget1, this.composer.renderTarget2]) { t.samples = on || OFF.has('msaa') ? 0 : 4; t.dispose(); }
    this.resize();
  }

  get hatCoins() { return this._hatCoins; }
  set hatCoins(n) { if (n === 0) this.hat.reset(); this._hatCoins = n; }

  resize() {
    const W = this.canvas.clientWidth || window.innerWidth, H = this.canvas.clientHeight || window.innerHeight;
    this.renderer.setSize(W, H, false);
    this.composer.setSize(W, H);
    this.bloom.resolution.set(W / 2, H / 2);
    this.tilt.uniforms.uRes.value.set(W, H);
    this.camera.aspect = W / H;
    this.camera.updateProjectionMatrix();
    this.W = W; this.H = H;
  }

  setMode(mode) { this.mode = mode; }

  /**
   * Build the old town and compile its shaders while the Act II offer is up, so
   * climbing down doesn't stall the camera (the SDK gives up if it does).
   */
  prepareTown(walk) {
    this.dropNextTown();
    const t = this.nextTown = new Town(this.renderer, walk);
    const was = this.renderer.getRenderTarget();
    this.renderer.setRenderTarget(this.composer.renderTarget1); // programs depend on the target's colour space
    this.renderer.compileAsync(t.scene, this.camera).catch(() => {});
    this.renderer.compileAsync(this.bust.group, this.camera, t.scene).catch(() => {});
    this.renderer.setRenderTarget(was);
  }
  dropNextTown() { this.nextTown?.dispose(); this.nextTown = null; }

  /** Live only: fewer pixels when drawing fewer townsfolk isn't enough. */
  setDetail(k) {
    if (this.detail === k) return;
    this.detail = k;
    if (!this.lite) return;
    this.renderer.setPixelRatio(k); this.composer.setPixelRatio(k); this.resize();
  }

  /** Act II: the bust climbs down and the camera follows it into the old town. */
  enterTown(walk) {
    if (this.nextTown?.walk !== walk) this.prepareTown(walk);
    this.town?.dispose();
    this.town = this.nextTown;
    this.nextTown = null;
    this.town.scene.add(this.bust.group);
    this.renderPass.scene = this.town.scene;
    this.mode = 'walk';
    this.visitor && this.leave(this.visitor.key);
    this.bubble.hidden = true; this.murmurEl.hidden = true;
  }

  leaveTown() {
    if (!this.town) return;
    this.town.dispose();
    this.town = null;
    this.scene.add(this.bust.group);
    this.bust.group.position.set(0, this.plinth.top, 0);
    this.bust.group.rotation.set(0, 0, 0);
    this.bust.group.scale.setScalar(1);
    this.renderPass.scene = this.scene;
    this.tilt.uniforms.uFocus.value = 0.5;
  }
  setPatina(p) { this.patina = p; this.bust.patina = p; }
  setPose(p) { this.bust.setPose(p); }

  // ---- events from the game -------------------------------------------------
  arrive(key, who) {
    const now = performance.now();
    if (key === 'pigeon') { this.pigeon.arrive(now); return; }
    if (this.visitor) this.scene.remove(this.visitor.group);
    this.visitor = makeVisitor(key, who);
    Object.assign(this.visitor, { at: now, ms: 2500, text: null });
    this.scene.add(this.visitor.group);
  }
  phase(key, phase, ms, text) {
    const now = performance.now();
    if (key === 'pigeon') { this.pigeon.phase(phase, now, ms); return; }
    const v = this.visitor;
    if (!v) return;
    Object.assign(v, { phase, at: now, ms, text });
    if (phase === 'flash') this.flashAt = now;
    if (phase === 'bang') { this.shake(0.6); this.crowdView.react('flinch'); }
  }
  leave(key) {
    if (key === 'pigeon') { this.pigeon.leave(); return; }
    if (this.visitor) { this.scene.remove(this.visitor.group); this.visitor = null; this.bubble.hidden = true; }
  }
  crack() {
    this.shake(1);
    this.hitAt = performance.now();
    this.bust.shake();
    this.crowdView.react('laugh');
    this.spawnDebris();
  }
  held() { this.crowdView.react('cheer'); }
  /** Someone in the crowd says what they think they saw. */
  murmur(text) {
    const who = this.crowdView.someoneWatching();
    if (!who) return false;
    this.murmurBy = who; this.murmurUntil = performance.now() + 2200;
    this.murmurEl.textContent = text;
    this.murmurEl.classList.remove('pop'); void this.murmurEl.offsetWidth; this.murmurEl.classList.add('pop');
    return true;
  }
  setBreath(v) { this.bust.setBreath(v); }
  shake(a) { this.shakeAt = performance.now(); this.shakeAmp = a; }
  coin() {
    const thrower = this.crowdView.randomPresent();
    const from = new THREE.Vector3();
    if (thrower) { thrower.p.arms[1].userData.hand.getWorldPosition(from); thrower.cheer = Math.max(thrower.cheer, 0.4); }
    else from.set(Math.random() < 0.5 ? -4 : 4, 1.2, 3);
    const to = this.hat.group.position.clone(); to.y += 0.08;
    const mesh = new THREE.Mesh(this.hat.coinGeo, Math.random() < 0.33 ? this.hat.silver : this.hat.gold);
    mesh.castShadow = true;
    mesh.scale.setScalar(1.9);
    this.scene.add(mesh);
    const dist = from.distanceTo(to);
    this.flying.push({ mesh, from, to, at: performance.now(), ms: 550 + dist * 120, peak: 0.6 + dist * 0.22, spin: 10 + Math.random() * 10 });
  }

  spawnDebris() {
    const head = new THREE.Vector3();
    this.bust.head.getWorldPosition(head);
    const geo = new THREE.TetrahedronGeometry(0.018, 0);
    for (let i = 0; i < 22; i++) {
      const m = new THREE.Mesh(geo, this.bust.torsoMat.clone());
      m.material = new THREE.MeshStandardMaterial({ color: '#b07a3c', metalness: 1, roughness: 0.4 });
      m.position.copy(head).add(new THREE.Vector3((Math.random() - 0.5) * 0.22, 0.25 + (Math.random() - 0.5) * 0.3, 0.14));
      m.scale.setScalar(0.5 + Math.random() * 1.4);
      m.castShadow = true;
      this.scene.add(m);
      this.debris.push({ m, v: new THREE.Vector3((Math.random() - 0.5) * 1.6, 0.6 + Math.random() * 1.6, 0.6 + Math.random() * 1.4), spin: new THREE.Vector3(Math.random() * 9, Math.random() * 9, Math.random() * 9), life: 3 + Math.random() * 2 });
    }
    // a puff of dust from the crack
    for (let i = 0; i < 40; i++) this.sparks.emit(head.clone().add(new THREE.Vector3((Math.random() - 0.5) * 0.25, 0.25 + (Math.random() - 0.5) * 0.3, 0.16)), new THREE.Vector3((Math.random() - 0.5) * 0.8, Math.random() * 0.6, 0.3 + Math.random() * 0.5), 1.2, [0.9, 0.75, 0.55]);
  }

  makeSparks() {
    const N = 400;
    const pos = new Float32Array(N * 3), col = new Float32Array(N * 3), life = new Float32Array(N);
    const vel = Array.from({ length: N }, () => new THREE.Vector3());
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('color', new THREE.BufferAttribute(col, 3));
    g.setAttribute('life', new THREE.BufferAttribute(life, 1));
    const m = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, vertexColors: true,
      vertexShader: 'attribute float life; varying float vL; varying vec3 vC; void main(){ vL = life; vC = color; vec4 mv = modelViewMatrix * vec4(position,1.0); gl_PointSize = (6.0 * life + 1.0) * 3.0 / -mv.z * 6.0; gl_Position = projectionMatrix * mv; }',
      fragmentShader: 'varying float vL; varying vec3 vC; void main(){ float d = length(gl_PointCoord - 0.5); gl_FragColor = vec4(vC * 2.5, smoothstep(0.5, 0.0, d) * clamp(vL, 0.0, 1.0)); }',
    });
    const points = new THREE.Points(g, m);
    points.frustumCulled = false;
    let next = 0;
    const max = new Float32Array(N);
    return {
      points,
      emit(p, v, l = 1, c = [1, 0.55, 0.2]) { const i = next; next = (next + 1) % N; pos.set([p.x, p.y, p.z], i * 3); vel[i].copy(v); life[i] = l; max[i] = l; col.set(c, i * 3); },
      update(dt) {
        for (let i = 0; i < N; i++) {
          if (life[i] <= 0) continue;
          life[i] -= dt;
          vel[i].y -= dt * 0.6; vel[i].multiplyScalar(1 - dt * 0.8);
          pos[i * 3] += vel[i].x * dt; pos[i * 3 + 1] += vel[i].y * dt; pos[i * 3 + 2] += vel[i].z * dt;
        }
        g.attributes.position.needsUpdate = true; g.attributes.life.needsUpdate = true; g.attributes.color.needsUpdate = true;
      },
    };
  }

  // ---- camera direction ---------------------------------------------------------
  direct(t, dt, now) {
    let pos, look;
    const side = this.visitor ? this.visitor.side : 0;
    if (this.mode === 'intro') {
      const a = t * 0.07 + 0.3;
      pos = new THREE.Vector3(Math.sin(a) * 6.2, 2.6 + Math.sin(t * 0.21) * 0.3, Math.cos(a) * 6.2);
      look = new THREE.Vector3(0, 1.9, 0);
    } else if (this.mode === 'casting') {
      const a = Math.sin(t * 0.15) * 0.35;
      pos = new THREE.Vector3(Math.sin(a) * 2.5, 2.31 + Math.sin(t * 0.3) * 0.05, Math.cos(a) * 2.5);
      look = new THREE.Vector3(0, 2.14, 0);
    } else if (this.mode === 'over') {
      const a = t * 0.1;
      pos = new THREE.Vector3(Math.sin(a) * 5, 3.2, Math.cos(a) * 5);
      look = new THREE.Vector3(0, 1.76, 0);
    } else {
      // the show: a steady medium shot that leans toward whoever is performing at you
      const sway = Math.sin(t * 0.17) * 0.35;
      pos = new THREE.Vector3(sway - side * 0.7, 2.2 + Math.sin(t * 0.23) * 0.05, 5.0 - (this.pigeon.state ? 0.9 : 0));
      look = new THREE.Vector3(side * 0.45, this.pigeon.state ? 2.2 : 1.88, 0);
    }
    this.camPos.lerp(pos, 1 - Math.exp(-dt * (this.mode === 'show' ? 1.4 : 0.9)));
    this.camLook.lerp(look, 1 - Math.exp(-dt * 2));
    this.camera.position.copy(this.camPos);
    const sh = Math.max(0, 1 - (now - this.shakeAt) / 500) * this.shakeAmp;
    if (sh > 0) this.camera.position.add(new THREE.Vector3((Math.random() - 0.5) * 0.08 * sh, (Math.random() - 0.5) * 0.06 * sh, 0));
    this.camera.lookAt(this.camLook);
  }

  // ---- frame ------------------------------------------------------------------------
  draw(statueCanvas, _unused, now = performance.now()) {
    const dt = Math.min(0.1, (now - this.clock) / 1000);
    this.clock = now;
    const t = now / 1000;
    if (statueCanvas) this.bust.setCanvas(statueCanvas);
    if (this.mode === 'walk' && this.town) return this.drawTown(dt, t, now);

    this.dim = damp(this.dim, this.paused ? 1 : 0, 3, dt);
    this.sky.sky.material.uniforms.dim.value = this.dim;
    this.sky.stars.material.uniforms.time.value = t;
    this.snow.material.uniforms.time.value = t;
    this.snow.material.uniforms.scale.value = this.H;
    for (const l of this.lamps.lights) {
      const flick = this.dim > 0.05 ? 0.55 + 0.45 * Math.sin(t * 17 + l.phase) * Math.sin(t * 9.3) : 0.96 + 0.04 * Math.sin(t * 7 + l.phase);
      l.light.intensity = l.base * (1 - this.dim * 0.6) * flick;
    }
    this.lamps.glass.emissiveIntensity = 6 * (1 - this.dim * 0.6);
    this.key.intensity = 26 * (1 - this.dim * 0.65);
    if (this.festoons) this.festoons.mat.color.setScalar(1 - this.dim * 0.7);
    if (this.tree) this.tree.star.rotation.y = t * 0.6;

    this.bust.update(dt, t);
    this.castGlow.intensity = this.bust.heat * 2;
    if (this.bust.heat > 0.05 && this.patina < 1) {
      const by = this.bust.group.position.y + this.patina * 1.0;
      this.castGlow.position.set(0, by, 0.6);
      for (let i = 0; i < 3; i++) {
        const a = Math.random() * TAU;
        this.sparks.emit(new THREE.Vector3(Math.cos(a) * 0.32, by, Math.sin(a) * 0.2 + 0.1), new THREE.Vector3(Math.cos(a) * 0.3, 0.4 + Math.random() * 0.6, Math.sin(a) * 0.3), 0.8 + Math.random() * 0.6);
      }
    }

    // passerby + pigeon
    let speaker = null;
    const statuePos = new THREE.Vector3(0, 0, 0);
    if (this.visitor) speaker = updateVisitor(this.visitor, now, t, dt, statuePos);
    const perch = new THREE.Vector3();
    this.bust.perch.getWorldPosition(perch);
    this.pigeon.update(now, t, perch, this.bust.pose.yaw);

    // the crowd looks at whatever is going on
    const focus = this.visitor ? this.visitor.group.position.clone().lerp(statuePos, 0.6) : statuePos;
    this.crowdView.suspicion = damp(this.crowdView.suspicion, this.paused ? 0 : this.suspicion, 4, dt);
    this.crowdView.update(dt, t, this.crowd, focus);

    // coins in flight
    this.flying = this.flying.filter((c) => {
      const p = (now - c.at) / c.ms;
      if (p >= 1) {
        this.scene.remove(c.mesh);
        this.hat.addCoin(); this._hatCoins++;
        for (let i = 0; i < 8; i++) this.sparks.emit(c.to.clone(), new THREE.Vector3((Math.random() - 0.5) * 0.8, 0.6 + Math.random() * 0.5, (Math.random() - 0.5) * 0.8), 0.5, [1, 0.85, 0.4]);
        this.onCoinLand?.();
        return false;
      }
      c.mesh.position.lerpVectors(c.from, c.to, p);
      c.mesh.position.y += Math.sin(p * Math.PI) * c.peak;
      c.mesh.rotation.set(p * c.spin, p * c.spin * 0.6, 0);
      return true;
    });

    // crack debris: bounce off the plinth and the cobbles
    this.debris = this.debris.filter((d) => {
      d.life -= dt;
      if (d.life <= 0) { this.scene.remove(d.m); return false; }
      d.v.y -= 9.8 * dt;
      d.m.position.addScaledVector(d.v, dt);
      d.m.rotation.x += d.spin.x * dt; d.m.rotation.y += d.spin.y * dt;
      const onPlinth = Math.abs(d.m.position.x) < 0.76 && Math.abs(d.m.position.z) < 0.64;
      const floor = onPlinth ? 1.3 : 0.01;
      if (d.m.position.y < floor) { d.m.position.y = floor; d.v.y *= -0.35; d.v.x *= 0.6; d.v.z *= 0.6; d.spin.multiplyScalar(0.5); }
      if (d.life < 0.6) d.m.scale.multiplyScalar(0.96);
      return true;
    });
    this.sparks.update(dt);

    // photographer's flash
    const flash = Math.max(0, 1 - (now - this.flashAt) / 450);
    if (this.visitor?.who === 'photographer') { this.visitor.props.camera.getWorldPosition(this.flashLight.position); }
    this.flashLight.intensity = flash * 120;

    this.direct(t, dt, now);
    this.grade.uniforms.uFlash.value = Math.pow(flash, 3) * 0.35;
    this.grade.uniforms.uDim.value = this.dim;
    // the miniature look is strongest on the wide shots, gentle in close-up
    const tiltTarget = { intro: 1, over: 1, casting: 0.35, show: 0.7 }[this.mode] ?? 0.7;
    this.tilt.uniforms.uAmount.value = damp(this.tilt.uniforms.uAmount.value, tiltTarget, 2, dt);
    this.grade.uniforms.uTime.value = t % 100;
    this.grade.uniforms.uHit.value = Math.max(0, 1 - (now - this.hitAt) / 600);

    this.placeBubble(speaker, now);
    if (this.murmurBy && now < this.murmurUntil && this.mode === 'show') {
      const p = new THREE.Vector3();
      this.murmurBy.p.head.getWorldPosition(p); p.y += 0.32;
      p.project(this.camera);
      const off = p.z > 1 || Math.abs(p.x) > 0.95;
      this.murmurEl.hidden = off;
      if (!off) this.murmurEl.style.transform = `translate(${Math.round((p.x * 0.5 + 0.5) * this.W)}px, ${Math.round(Math.max(110, (-p.y * 0.5 + 0.5) * this.H))}px) translate(-50%, -100%)`;
    } else this.murmurEl.hidden = true;
    if (OFF.has('post')) this.renderer.render(this.scene, this.camera); else this.composer.render(dt);
  }

  drawTown(dt, t, now) {
    this.bust.update(dt, t);
    this.town.update(dt, t, now, this.bust, this.camera, this.W, this.H);
    this.dim = damp(this.dim, this.paused ? 1 : 0, 3, dt);
    this.grade.uniforms.uDim.value = this.dim;
    this.grade.uniforms.uFlash.value = 0;
    this.grade.uniforms.uTime.value = t % 100;
    this.grade.uniforms.uHit.value = Math.max(0, 1 - (now - this.hitAt) / 600);
    this.tilt.uniforms.uAmount.value = damp(this.tilt.uniforms.uAmount.value, 0.85, 2, dt);
    this.tilt.uniforms.uFocus.value = 0.42;
    if (OFF.has('post')) this.renderer.render(this.town.scene, this.camera); else this.composer.render(dt);
  }

  placeBubble(anchor, now) {
    const v = this.visitor;
    if (!v || !v.text || !anchor) { this.bubble.hidden = true; this.bubbleText = null; return; }
    if (this.bubbleText !== v.text) { this.bubble.textContent = v.text; this.bubbleText = v.text; this.bubble.classList.remove('pop'); void this.bubble.offsetWidth; this.bubble.classList.add('pop'); }
    const p = anchor.clone().project(this.camera);
    if (p.z > 1) { this.bubble.hidden = true; return; }
    this.bubble.hidden = false;
    const x = (p.x * 0.5 + 0.5) * this.W, y = (-p.y * 0.5 + 0.5) * this.H;
    this.bubble.style.transform = `translate(${Math.round(clamp(x, 180, this.W - 340))}px, ${Math.round(Math.max(120, y))}px) translate(-50%, -100%)`;
  }

  /** A PNG of the current frame, for the postcard. */
  snapshot() {
    this.composer.render(0);
    return this.renderer.domElement;
  }
}
