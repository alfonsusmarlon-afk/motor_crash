/**
 * Visualisasi Real-Time:
 * 1. Grafik Sparkline kemiringan 30 detik terakhir dengan garis ambang MIRING & JATUH.
 * 2. Artificial-horizon / SVG bike tilt indicator.
 */

export class TiltChart {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas ? canvas.getContext('2d') : null;
    this.samples = [];
    this.maxSamples = 120;
  }

  push(tiltDeg, state) {
    this.samples.push({
      tilt: Math.max(-90, Math.min(90, Number(tiltDeg) || 0)),
      state,
      t: Date.now(),
    });
    if (this.samples.length > this.maxSamples) {
      this.samples.shift();
    }
  }

  clear() {
    this.samples = [];
  }

  draw(ambangMiring = 30, ambangJatuh = 55) {
    if (!this.canvas || !this.ctx) return;

    const dpr = window.devicePixelRatio || 1;
    const rect = this.canvas.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0) return;

    const targetW = Math.round(rect.width * dpr);
    const targetH = Math.round(rect.height * dpr);
    if (this.canvas.width !== targetW || this.canvas.height !== targetH) {
      this.canvas.width = targetW;
      this.canvas.height = targetH;
    }

    const ctx = this.ctx;
    const w = this.canvas.width;
    const h = this.canvas.height;
    const padY = 14 * dpr;

    ctx.clearRect(0, 0, w, h);

    const mapY = (deg) => {
      const clamped = Math.max(-90, Math.min(90, deg));
      const ratio = (90 - clamped) / 180;
      return padY + ratio * (h - padY * 2);
    };

    // Zona bahaya atas/bawah
    ctx.fillStyle = 'rgba(239, 68, 68, 0.08)';
    ctx.fillRect(0, 0, w, mapY(ambangJatuh));
    ctx.fillRect(0, mapY(-ambangJatuh), w, h - mapY(-ambangJatuh));

    // Garis nol derajat
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.25)';
    ctx.lineWidth = 1 * dpr;
    ctx.beginPath();
    ctx.moveTo(0, mapY(0));
    ctx.lineTo(w, mapY(0));
    ctx.stroke();

    // Garis ambang MIRING (amber dashed)
    ctx.save();
    ctx.setLineDash([5 * dpr, 4 * dpr]);
    ctx.strokeStyle = 'rgba(245, 158, 11, 0.55)';
    for (const deg of [ambangMiring, -ambangMiring]) {
      const y = mapY(deg);
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(w, y);
      ctx.stroke();
    }

    // Garis ambang JATUH (crimson dashed)
    ctx.strokeStyle = 'rgba(239, 68, 68, 0.7)';
    for (const deg of [ambangJatuh, -ambangJatuh]) {
      const y = mapY(deg);
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(w, y);
      ctx.stroke();
    }
    ctx.restore();

    if (this.samples.length < 2) return;

    const latest = this.samples[this.samples.length - 1];
    const strokeColor =
      latest.state === 'JATUH'
        ? '#ef4444'
        : latest.state === 'MIRING'
          ? '#f59e0b'
          : '#10b981';

    ctx.strokeStyle = strokeColor;
    ctx.lineWidth = 2.2 * dpr;
    ctx.lineJoin = 'round';
    ctx.beginPath();

    const stepX = w / (this.maxSamples - 1);
    const startIdx = this.maxSamples - this.samples.length;

    this.samples.forEach((pt, idx) => {
      const x = (startIdx + idx) * stepX;
      const y = mapY(pt.tilt);
      if (idx === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    });
    ctx.stroke();
  }
}

export function updateHorizonGauge(svgEl, tiltDeg, state) {
  if (!svgEl) return;
  const bikeGroup = svgEl.querySelector('#gauge-bike-group');
  const arcGlow = svgEl.querySelector('#gauge-status-ring');
  const clamped = Math.max(-85, Math.min(85, Number(tiltDeg) || 0));

  if (bikeGroup) {
    bikeGroup.setAttribute('transform', `rotate(${clamped.toFixed(1)} 110 110)`);
  }

  if (arcGlow) {
    const color =
      state === 'JATUH' ? '#ef4444' : state === 'MIRING' ? '#f59e0b' : '#10b981';
    arcGlow.setAttribute('stroke', color);
  }
}
