// spot.js: spot-diagram inset. Plots the traced ray hits on the sensor plane, in micrometres.
const NICE = [20, 40, 80, 160, 320, 640, 1280, 2560, 5120];

export function niceWindow(maxUm) {
  for (const n of NICE) if (maxUm * 1.15 <= n) return n;
  return NICE[NICE.length - 1];
}

/**
 * hits: [{ y, z, lambda }] in mm (as returned by optics.spotDiagram); centre: [y, z] mm.
 * windowUm: half width of the plot in um.
 */
export function drawSpot(canvas, hits, centre, windowUm, { pixelPitchUm = 6 } = {}) {
  const ctx = canvas.getContext('2d');
  const W = canvas.width, H = canvas.height;
  ctx.clearRect(0, 0, W, H);
  ctx.fillStyle = '#05070b'; ctx.fillRect(0, 0, W, H);
  const c = W / 2;
  const scale = (W / 2 - 14) / windowUm; // px per um
  // pixel grid when it is resolvable
  if (pixelPitchUm * scale > 5) {
    ctx.strokeStyle = 'rgba(255,255,255,0.05)'; ctx.lineWidth = 1;
    const n = Math.ceil(windowUm / pixelPitchUm);
    ctx.beginPath();
    for (let i = -n; i <= n; i++) { const p = c + (i - 0.5) * pixelPitchUm * scale; ctx.moveTo(p, 0); ctx.lineTo(p, H); ctx.moveTo(0, p); ctx.lineTo(W, p); }
    ctx.stroke();
  }
  // rings
  ctx.strokeStyle = 'rgba(255,255,255,0.14)'; ctx.lineWidth = 1;
  for (const k of [0.5, 1]) { ctx.beginPath(); ctx.arc(c, c, windowUm * k * scale, 0, Math.PI * 2); ctx.stroke(); }
  ctx.beginPath(); ctx.moveTo(c, 6); ctx.lineTo(c, H - 6); ctx.moveTo(6, c); ctx.lineTo(W - 6, c); ctx.stroke();
  // hits: additive blending so overlapping red, green and blue rays read as white
  ctx.globalCompositeOperation = 'lighter';
  for (const h of hits) {
    const x = c + (h.z - centre[1]) * 1000 * scale;
    const y = c - (h.y - centre[0]) * 1000 * scale;
    const col = h.lambda < 0.5 ? 'rgba(90,140,255,0.85)' : h.lambda > 0.62 ? 'rgba(255,80,60,0.85)' : 'rgba(80,255,130,0.85)';
    ctx.fillStyle = col;
    ctx.beginPath(); ctx.arc(x, y, 2.4, 0, Math.PI * 2); ctx.fill();
  }
  ctx.globalCompositeOperation = 'source-over';
  // scale label
  ctx.fillStyle = 'rgba(233,237,243,0.78)'; ctx.font = '600 22px Inter, sans-serif'; ctx.textAlign = 'right';
  ctx.fillText(`\u00b1${windowUm} \u00b5m`, W - 10, H - 12);
}
