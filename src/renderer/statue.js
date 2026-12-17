// Turns the camera picture into a cast-bronze face, about 12 times a second, on
// the CPU. The picture is first registered to the sculpture (your eyes and chin
// on its eyes and chin), then luminance → contrast stretch → emboss (relief
// lighting) → bronze palette, with verdigris in the creases and cracks on top.

const OUT_W = 420;
const OUT_H = 520;
// Where the sculpture keeps its features, in canvas pixels (see three/bust.js):
// the midpoint between the outer eye corners, how far apart they are, and how
// far below them the chin sits.
export const REG = { x: 210, y: 190, iod: 104, drop: 128 };
const PLAIN = 0.5;  // the tone of bare bronze
const CROWN = Float32Array.from({ length: 150 }, (_, y) => { const t = Math.max(0, (y - 105) / 45); return t * t * (3 - 2 * t); });

function hex(h) { return [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)]; }
function buildLut(stops) {
  const lut = new Uint8ClampedArray(256 * 3);
  for (let i = 0; i < 256; i++) {
    const x = i / 255;
    let k = 0;
    while (k < stops.length - 2 && x > stops[k + 1][0]) k++;
    const [x0, c0] = stops[k], [x1, c1] = stops[k + 1];
    const f = Math.min(1, Math.max(0, (x - x0) / (x1 - x0)));
    for (let j = 0; j < 3; j++) lut[i * 3 + j] = c0[j] + (c1[j] - c0[j]) * f;
  }
  return lut;
}
const BRONZE = buildLut([
  [0, hex('#0e0703')], [0.22, hex('#3a200e')], [0.48, hex('#7a4a22')],
  [0.7, hex('#b8803f')], [0.86, hex('#e2b66c')], [1, hex('#fff0c2')],
]);
const VERDIGRIS = hex('#3d7d6a');

export class Statue {
  constructor() {
    this.out = document.createElement('canvas');
    this.out.width = OUT_W; this.out.height = OUT_H;
    this.octx = this.out.getContext('2d', { willReadFrequently: true });
    this.src = document.createElement('canvas');
    this.src.width = OUT_W; this.src.height = OUT_H;
    this.sctx = this.src.getContext('2d', { willReadFrequently: true });
    this.lum = new Float32Array(OUT_W * OUT_H);
    const { m, face } = buildMask();
    this.mask = m; this.face = face;
    this.hist = new Uint32Array(256);
    this.hair = null;       // tone of your hair on the metal, 0..1
    this.prev = null;       // the last cast's luminance, for steadying
    this.reg = null;        // picture → sculpture: {x, y, s, r}, null until a face is found
    this.lastFace = null;
    this.noise = blotches();
    this.lo = this.hi = null;
    this.cracks = [];
  }

  get width() { return OUT_W; }
  get height() { return OUT_H; }

  /**
   * Register the picture to the sculpture: find the similarity (move, scale,
   * un-tilt) that puts your eyes and chin on the bust's eyes and chin, every
   * time the landmarks update. So the cast stays on the statue wherever you sit,
   * and the bust's own neck does the turning and tilting.
   * `scale` converts landmark pixels (SDK frame) to pixels of the picture.
   */
  aim(face, scale = 1) {
    if (!face || face === this.lastFace) return;
    this.lastFace = face;
    const [a, b] = face.le.x < face.re.x ? [face.le, face.re] : [face.re, face.le];
    const ex = (a.x + b.x) / 2 * scale, ey = (a.y + b.y) / 2 * scale;
    const roll = Math.atan2(b.y - a.y, b.x - a.x);
    const iod = face.iod * scale, drop = Math.hypot(face.chin.x * scale - ex, face.chin.y * scale - ey);
    // A turned head shortens the eye line and a nod shortens the drop; take the larger.
    const px = Math.max(iod / REG.iod, drop / REG.drop);
    // When you turn, the middle of your face is between the eyes and the cheeks.
    const t = { x: ex, y: ey, s: px, r: roll };
    if (!this.reg) { this.reg = t; return; }
    const jump = Math.hypot(t.x - this.reg.x, t.y - this.reg.y) / (REG.iod * px);
    const k = jump > 0.6 ? 1 : 0.35 + Math.min(0.5, jump * 2); // steady when you're still, quick when you move
    for (const q of ['x', 'y', 's', 'r']) this.reg[q] += (t[q] - this.reg[q]) * k;
  }
  get ready() { return !!this.reg; }
  unlock() { this.reg = null; this.lastFace = null; this.prev = null; this.hair = null; this.cracks = []; }

  addCrack(seed) {
    let s = seed * 9301 + 49297;
    const r = () => ((s = (s * 9301 + 49297) % 233280) / 233280);
    const startX = OUT_W * (0.32 + r() * 0.36), startY = OUT_H * (0.18 + r() * 0.3);
    const branches = [];
    const walk = (x, y, ang, len, depth) => {
      const pts = [[x, y]];
      for (let i = 0; i < len; i++) {
        ang += (r() - 0.5) * 0.9;
        x += Math.cos(ang) * (6 + r() * 7); y += Math.sin(ang) * (6 + r() * 7);
        pts.push([x, y]);
        if (depth < 2 && r() < 0.12) walk(x, y, ang + (r() - 0.5) * 2, len * 0.5, depth + 1);
      }
      branches.push({ pts, w: 3.2 - depth });
    };
    walk(startX, startY, Math.PI / 2 + (r() - 0.5), 16 + r() * 10, 0);
    walk(startX, startY, -Math.PI / 2 + (r() - 0.5), 8 + r() * 6, 1);
    this.cracks.push({ branches, born: performance.now() });
  }

  /** Cast the current picture. Until a face has been found, the statue keeps its sculpted one. */
  render(image, srcW, srcH) {
    if (!srcW || !srcH || !this.reg) return null;
    const { x: ex, y: ey, s: px, r } = this.reg;
    const s = this.sctx;
    const k = 1 / px;                    // canvas pixels per picture pixel
    s.setTransform(1, 0, 0, 1, 0, 0);
    s.clearRect(0, 0, OUT_W, OUT_H);
    s.imageSmoothingQuality = 'high';
    // mirror · move the eyes to their place · scale · un-tilt
    s.translate(REG.x, REG.y); s.scale(-k, k); s.rotate(-r); s.translate(-ex, -ey);
    s.drawImage(image, 0, 0, srcW, srcH);
    s.setTransform(1, 0, 0, 1, 0, 0);
    const img = s.getImageData(0, 0, OUT_W, OUT_H);
    const d = img.data, L = this.lum, M = this.mask, N = OUT_W * OUT_H;

    // Luminance, averaged with the last cast: camera noise would sparkle on metal.
    const prev = this.prev;
    for (let i = 0, p = 0; i < N; i++, p += 4) {
      const l = d[p + 3] < 250 ? -1 : 0.34 * d[p] + 0.56 * d[p + 1] + 0.1 * d[p + 2];
      L[i] = l < 0 ? -1 : prev && prev[i] >= 0 ? prev[i] * 0.5 + l * 0.5 : l;
    }
    (this.prev ||= new Float32Array(N)).set(L);

    // Contrast stretch on the face alone, so a bright wall can't grey it out.
    const hist = this.hist.fill(0);
    let total = 0;
    for (let i = 0; i < N; i += 2) if (this.face[i] && L[i] >= 0) { hist[L[i] | 0]++; total++; }
    if (total > 1000) {
      let acc = 0, lo = 0, hi = 255;
      for (let i = 0; i < 256; i++) { acc += hist[i]; if (acc > total * 0.02) { lo = i; break; } }
      acc = 0;
      for (let i = 255; i >= 0; i--) { acc += hist[i]; if (acc > total * 0.015) { hi = i; break; } }
      const a = this.lo == null ? 1 : 0.12;
      this.lo = (this.lo ?? 0) + (lo - (this.lo ?? 0)) * a;
      this.hi = (this.hi ?? 0) + (Math.max(hi, lo + 40) - (this.hi ?? 0)) * a;
    }
    const lo = this.lo ?? 30, scale = 1 / Math.max(30, (this.hi ?? 220) - lo);

    // the tone of your hair, from just above the forehead
    let hs = 0, hn = 0;
    for (let y = 84; y < 112; y += 2) for (let x = REG.x - 34; x < REG.x + 34; x += 2) { const l = L[y * OUT_W + x]; if (l >= 0) { hs += l; hn++; } }
    if (hn > 100) { const t = Math.max(0.1, Math.min(0.75, 0.12 + 0.8 * (hs / hn - lo) * scale)); this.hair = this.hair == null ? t : this.hair + (t - this.hair) * 0.1; }
    const hairV = this.hair ?? PLAIN, cosR = Math.cos(r), sinR = Math.sin(r);

    for (let y = 0; y < OUT_H; y++) {
      // how far inside the picture we are, so its edge fades instead of showing as a line
      for (let x = 0; x < OUT_W; x++) {
        const i = y * OUT_W + x, p = i * 4;
        const ux = (REG.x - x) * px, uy = (y - REG.y) * px; // back to picture pixels
        const qx = ux * cosR - uy * sinR + ex, qy = ux * sinR + uy * cosR + ey;
        const edge = Math.min(1, Math.max(0, Math.min(qx, qy, srcW - qx, srcH - qy) * k / 55));
        // Outside your head and shoulders, or past the edge of the picture: plain metal.
        const m = L[i] < 0 ? 0 : M[i] * edge * edge * (3 - 2 * edge);
        // the crown carries on in the tone of your hair
        let v = y < 150 ? hairV + (PLAIN - hairV) * CROWN[y] : PLAIN;
        if (m > 0) {
          const a = L[Math.max(0, y - 2) * OUT_W + Math.max(0, x - 2)];
          const b = L[Math.min(OUT_H - 1, y + 2) * OUT_W + Math.min(OUT_W - 1, x + 2)];
          let c = (L[i] - lo) * scale;
          c = 0.12 + 0.8 * c + (a < 0 || b < 0 ? 0 : (a - b) * scale * 0.45); // relief: light from top-left
          c = c < 0 ? 0 : c > 1 ? 1 : c;
          c = c * 0.45 + c * c * (3 - 2 * c) * 0.55; // a soft S-curve: metal has punchy midtones
          v += (c - v) * m;
        }
        const li = (v * 255) | 0;
        let cr = BRONZE[li * 3], g = BRONZE[li * 3 + 1], bl = BRONZE[li * 3 + 2];
        if (v < 0.3) { // verdigris settles in the dark creases
          const q = (0.3 - v) * 1.1 * this.noise[i];
          cr += (VERDIGRIS[0] - cr) * q; g += (VERDIGRIS[1] - g) * q; bl += (VERDIGRIS[2] - bl) * q;
        }
        d[p] = cr; d[p + 1] = g; d[p + 2] = bl; d[p + 3] = 255;
      }
    }
    this.octx.putImageData(img, 0, 0);
    this.drawCracks();
    return this.out;
  }

  drawCracks() {
    const c = this.octx;
    const now = performance.now();
    c.save();
    c.globalCompositeOperation = 'source-atop';
    c.lineJoin = 'round'; c.lineCap = 'round';
    for (const cr of this.cracks) {
      const grow = Math.min(1, (now - cr.born) / 350);
      for (const br of cr.branches) {
        const n = Math.max(2, Math.floor(br.pts.length * grow));
        c.beginPath();
        br.pts.slice(0, n).forEach(([x, y], i) => (i ? c.lineTo(x, y) : c.moveTo(x, y)));
        c.strokeStyle = 'rgba(255,226,170,0.55)'; c.lineWidth = br.w + 1.5; c.stroke();
        c.translate(1, 1);
        c.strokeStyle = '#120802'; c.lineWidth = br.w; c.stroke();
        c.translate(-1, -1);
      }
    }
    c.restore();
  }
}

// How much of the picture lands on the metal: your face, hair and neck, then
// the collar and chest, feathered out before the wall behind you shows.
function buildMask() {
  const m = new Float32Array(OUT_W * OUT_H), face = new Uint8Array(OUT_W * OUT_H);
  const soft = (e0, e1, x) => { const t = Math.max(0, Math.min(1, (x - e0) / (e1 - e0))); return t * t * (3 - 2 * t); };
  for (let y = 0; y < OUT_H; y++) {
    for (let x = 0; x < OUT_W; x++) {
      const dx = x - REG.x, i = y * OUT_W + x;
      const oval = Math.hypot(dx / 86, (y - 206) / 132);
      const head = 1 - soft(0.82, 1.04, oval);
      const neck = (1 - soft(34, 52, Math.abs(dx))) * soft(270, 310, y) * (1 - soft(400, 440, y));
      const chest = 0.7 * (1 - soft(0.55, 1, Math.hypot(dx / 190, (y - 520) / 150)));
      m[i] = Math.max(head, neck, chest);
      face[i] = oval < 0.8 && y > 130 ? 1 : 0;
    }
  }
  return { m, face };
}

// Low-frequency patches of verdigris rather than per-pixel speckle.
function blotches() {
  const n = new Float32Array(OUT_W * OUT_H);
  const spots = Array.from({ length: 26 }, () => ({ x: Math.random() * OUT_W, y: Math.random() * OUT_H, r: 20 + Math.random() * 60 }));
  for (let y = 0; y < OUT_H; y++) for (let x = 0; x < OUT_W; x++) {
    let v = 0;
    for (const s of spots) { const d = Math.hypot(x - s.x, y - s.y) / s.r; if (d < 1) v = Math.max(v, 1 - d * d); }
    n[y * OUT_W + x] = v * 0.8;
  }
  return n;
}
