// The keepsake: a bronze plaque engraved with your own breathing.
//
// Every ~200 ms of the show we note where you were in your breath (from the
// SDK's chest trace) and how calm the crowd thought you were. At curtain the
// plaque engraves that breath as one continuous line, with your real resting
// numbers underneath. Nothing is invented: a missing reading is left off.

export class Keepsake {
  constructor() { this.reset(); }
  reset() { this.breath = []; this.calm = []; this.at = 0; }
  sample(now, breath, calm) {
    if (now - this.at < 200) return;
    this.at = now;
    if (breath != null) this.breath.push(breath);
    if (calm != null) this.calm.push(calm);
  }
  calmShare() {
    if (!this.calm.length) return null;
    return this.calm.filter((c) => c >= 0.6).length / this.calm.length;
  }
}

const SERIF = '"Iowan Old Style", Palatino, Georgia, serif';

/**
 * Draw the plaque into ctx at (x, y, w, h).
 * d: { title, date, breath:number[], lines:string[] }
 */
export function drawPlaque(ctx, x, y, w, h, d) {
  ctx.save();
  ctx.translate(x, y);
  const r = Math.min(w, h) * 0.06;
  // cast bronze body with a bevelled rim
  const body = ctx.createLinearGradient(0, 0, w, h);
  body.addColorStop(0, '#d8a85c'); body.addColorStop(0.45, '#9a6630'); body.addColorStop(0.7, '#b8823e'); body.addColorStop(1, '#6e4420');
  ctx.fillStyle = body;
  roundRect(ctx, 0, 0, w, h, r); ctx.fill();
  ctx.lineWidth = Math.max(2, w * 0.006);
  ctx.strokeStyle = 'rgba(255,230,180,0.55)'; roundRect(ctx, 3, 3, w - 6, h - 6, r * 0.9); ctx.stroke();
  ctx.strokeStyle = 'rgba(40,20,4,0.6)'; roundRect(ctx, w * 0.035, h * 0.06, w * 0.93, h * 0.88, r * 0.5); ctx.stroke();
  // brushed-metal grain
  ctx.globalAlpha = 0.07;
  for (let i = 0; i < 260; i++) { ctx.fillStyle = i % 2 ? '#fff' : '#000'; ctx.fillRect(0, Math.random() * h, w, 1); }
  ctx.globalAlpha = 1;
  // four rivets
  for (const [px, py] of [[0.06, 0.12], [0.94, 0.12], [0.06, 0.88], [0.94, 0.88]]) {
    const g = ctx.createRadialGradient(px * w - 2, py * h - 2, 1, px * w, py * h, w * 0.014);
    g.addColorStop(0, '#ffe6b0'); g.addColorStop(1, '#5a3412');
    ctx.fillStyle = g; ctx.beginPath(); ctx.arc(px * w, py * h, w * 0.012, 0, Math.PI * 2); ctx.fill();
  }

  const engrave = (draw) => {
    ctx.save(); ctx.translate(1.5, 1.5); ctx.fillStyle = ctx.strokeStyle = 'rgba(255,236,190,0.55)'; draw(); ctx.restore();
    ctx.fillStyle = ctx.strokeStyle = '#2a1606'; draw();
  };
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  engrave(() => { ctx.font = `600 ${Math.round(h * 0.13)}px ${SERIF}`; ctx.fillText(d.title, w / 2, h * 0.2); });
  engrave(() => { ctx.font = `italic ${Math.round(h * 0.062)}px ${SERIF}`; ctx.fillText(d.date, w / 2, h * 0.32); });

  // the breath, as one engraved line
  const b = d.breath ?? [];
  if (b.length > 8) {
    const x0 = w * 0.1, x1 = w * 0.9, yc = h * 0.55, amp = h * 0.11;
    const path = () => {
      ctx.beginPath();
      b.forEach((v, i) => {
        const px = x0 + ((x1 - x0) * i) / (b.length - 1);
        const py = yc - (v - 0.5) * 2 * amp;
        if (i) ctx.lineTo(px, py); else ctx.moveTo(px, py);
      });
    };
    ctx.lineJoin = ctx.lineCap = 'round';
    ctx.lineWidth = Math.max(2, h * 0.012);
    engrave(() => { path(); ctx.stroke(); });
    engrave(() => { ctx.font = `${Math.round(h * 0.048)}px ${SERIF}`; ctx.fillText('your breathing, the whole show', w / 2, h * 0.71); });
  }
  engrave(() => {
    ctx.font = `${Math.round(h * 0.056)}px ${SERIF}`;
    (d.lines ?? []).forEach((l, i) => ctx.fillText(l, w / 2, h * (0.8 + i * 0.075)));
  });
  ctx.restore();
}

function roundRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath();
}
