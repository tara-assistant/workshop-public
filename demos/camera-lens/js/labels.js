// labels.js: leader-line labels (desktop) and numbered pins (phone) anchored to 3D points.
// Labels sit in a row above or below the model, are spread so they never overlap, and stay inside the free viewport.
import * as THREE from 'three';

const SVGNS = 'http://www.w3.org/2000/svg';

export class Labels {
  constructor({ container, svg, items, onSelect }) {
    this.container = container;
    this.svg = svg;
    this.items = items.map((it, i) => ({ ...it, num: i + 1 }));
    this.onSelect = onSelect;
    this.selected = null;
    this.visible = true;
    this.els = new Map();
    for (const it of this.items) {
      const el = document.createElement('div');
      el.className = 'lab';
      el.setAttribute('role', 'button');
      el.tabIndex = 0;
      el.dataset.id = it.id;
      el.innerHTML = `<i>${it.num}</i><span>${it.short}</span><small>${it.sub ?? ''}</small>`;
      el.addEventListener('click', () => this.onSelect(it.id));
      el.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); this.onSelect(it.id); } });
      this.container.appendChild(el);
      const path = document.createElementNS(SVGNS, 'path');
      const dot = document.createElementNS(SVGNS, 'circle');
      dot.setAttribute('r', '3.2');
      this.svg.appendChild(path); this.svg.appendChild(dot);
      this.els.set(it.id, { el, path, dot });
    }
  }

  setVisible(v) {
    this.visible = v;
    for (const { el, path, dot } of this.els.values()) { el.style.display = v ? '' : 'none'; path.style.display = v ? '' : 'none'; dot.style.display = v ? '' : 'none'; }
  }

  select(id) {
    this.selected = id;
    for (const [k, { el, path, dot }] of this.els) {
      el.classList.toggle('sel', k === id);
      path.classList.toggle('sel', k === id); dot.classList.toggle('sel', k === id);
    }
  }

  /**
   * anchors: id -> world Vector3. bounds: world Vector3[] used to find the model's screen box.
   * free: { left, right, top, bottom } viewport rectangle not covered by panels (px).
   */
  update(camera, anchorsWorld, boundsWorld, free, compact) {
    if (!this.visible) return;
    const w = this.container.clientWidth, h = this.container.clientHeight;
    const proj = (v) => { const p = v.clone().project(camera); return { x: (p.x * 0.5 + 0.5) * w, y: (-p.y * 0.5 + 0.5) * h, z: p.z }; };
    // screen box of the model
    let minY = Infinity, maxY = -Infinity, minX = Infinity, maxX = -Infinity;
    for (const b of boundsWorld) { const p = proj(b); minY = Math.min(minY, p.y); maxY = Math.max(maxY, p.y); minX = Math.min(minX, p.x); maxX = Math.max(maxX, p.x); }
    const pts = this.items.map((it) => ({ it, a: proj(anchorsWorld[it.id]) }));
    if (compact) {
      // pins: keep each next to its part but push neighbours apart so the numbers never overlap
      const R = 15, P = pts.map(({ it, a }) => ({ it, a, x: a.x, y: a.y }));
      for (let iter = 0; iter < 60; iter++) {
        let moved = false;
        for (let i = 0; i < P.length; i++) for (let j = i + 1; j < P.length; j++) {
          let dx = P[j].x - P[i].x, dy = P[j].y - P[i].y; const d = Math.hypot(dx, dy);
          if (d < 2 * R + 4) { if (d < 0.01) { dx = 1; dy = 0; } const k = (2 * R + 4 - d) / 2 / (d || 1); P[i].x -= dx * k; P[i].y -= dy * k; P[j].x += dx * k; P[j].y += dy * k; moved = true; }
        }
        for (const q of P) { q.x = Math.min(free.right - R, Math.max(free.left + R, q.x)); q.y = Math.min(free.bottom - R, Math.max(free.top + R, q.y)); }
        if (!moved) break;
      }
      for (const q of P) {
        const rec = this.els.get(q.it.id), el = rec.el;
        el.classList.add('pin'); el.classList.remove('lab'); el.classList.remove('right');
        el.innerHTML = `${q.it.num}`;
        el.style.left = `${q.x}px`; el.style.top = `${q.y}px`; el.style.transform = 'none';
        const off = Math.hypot(q.x - q.a.x, q.y - q.a.y);
        rec.path.setAttribute('d', off > 6 ? `M${q.a.x.toFixed(1)},${q.a.y.toFixed(1)} L${q.x.toFixed(1)},${q.y.toFixed(1)}` : '');
        rec.dot.setAttribute('cx', q.a.x.toFixed(1)); rec.dot.setAttribute('cy', q.a.y.toFixed(1)); rec.dot.setAttribute('r', off > 6 ? '2.5' : '0');
      }
      return;
    }
    // desktop layout: top row for items marked top, bottom row for the rest
    const rows = { top: [], bottom: [] };
    for (const p of pts) rows[p.it.side].push(p);
    const yTop = Math.max(free.top + 18, minY - 54);
    const yBottom = Math.min(free.bottom - 18, maxY + 54);
    for (const [side, list] of Object.entries(rows)) {
      list.sort((a, b) => a.a.x - b.a.x);
      const widths = list.map(({ it }) => this._width(it));
      // desired x = anchor x; resolve overlaps left to right then re-centre
      const gap = 10;
      const xs = list.map((p) => p.a.x);
      for (let i = 0; i < list.length; i++) {
        const half = widths[i] / 2;
        let minLeft = i === 0 ? free.left + half : xs[i - 1] + widths[i - 1] / 2 + gap + half;
        xs[i] = Math.max(xs[i], minLeft);
      }
      // push back from the right edge
      for (let i = list.length - 1; i >= 0; i--) {
        const half = widths[i] / 2;
        const maxRight = i === list.length - 1 ? free.right - half : xs[i + 1] - widths[i + 1] / 2 - gap - half;
        xs[i] = Math.min(xs[i], maxRight);
      }
      list.forEach((p, i) => {
        const rec = this.els.get(p.it.id);
        const el = rec.el;
        if (el.classList.contains('pin')) { el.className = 'lab'; el.innerHTML = `<i>${p.it.num}</i><span>${p.it.short}</span><small>${p.it.sub ?? ''}</small>`; if (p.it.id === this.selected) el.classList.add('sel'); }
        const y = side === 'top' ? yTop : yBottom;
        el.style.left = `${xs[i] - widths[i] / 2}px`; el.style.top = `${y}px`; el.style.transform = 'translate(0,-50%)';
        const edgeY = side === 'top' ? y + 15 : y - 15;
        const ex = Math.min(Math.max(p.a.x, xs[i] - widths[i] / 2 + 14), xs[i] + widths[i] / 2 - 14);
        rec.path.setAttribute('d', `M${p.a.x.toFixed(1)},${p.a.y.toFixed(1)} L${ex.toFixed(1)},${edgeY.toFixed(1)}`);
        rec.dot.setAttribute('cx', p.a.x.toFixed(1)); rec.dot.setAttribute('cy', p.a.y.toFixed(1)); rec.dot.setAttribute('r', '3.2');
      });
    }
  }

  _width(it) {
    const rec = this.els.get(it.id);
    if (!rec._w) rec._w = rec.el.offsetWidth || 150;
    const w = rec.el.offsetWidth;
    if (w) rec._w = w;
    return rec._w;
  }
}
