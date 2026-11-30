import { calculateHealthScore, getPortSummary } from './helpers.js';

const DELHI_CENTER = { lat: 28.625, lng: 77.185 };

const DELHI_LABELS = [
  { name: 'Narela', lat: 28.848, lng: 77.095 },
  { name: 'Rohini', lat: 28.723, lng: 77.115 },
  { name: 'North Campus', lat: 28.695, lng: 77.210 },
  { name: 'Shahdara', lat: 28.680, lng: 77.295 },
  { name: 'Connaught Place', lat: 28.632, lng: 77.216 },
  { name: 'Karol Bagh', lat: 28.651, lng: 77.188 },
  { name: 'Rajouri Garden', lat: 28.642, lng: 77.122 },
  { name: 'Dwarka', lat: 28.589, lng: 77.048 },
  { name: 'Aerocity / IGI', lat: 28.552, lng: 77.114 },
  { name: 'Hauz Khas / Saket', lat: 28.536, lng: 77.204 },
  { name: 'Nehru Place / Okhla', lat: 28.545, lng: 77.265 },
  { name: 'Mayur Vihar', lat: 28.610, lng: 77.298 },
  { name: 'Badarpur', lat: 28.497, lng: 77.300 },
];

const YAMUNA_PATH = [
  [28.86, 77.215],
  [28.78, 77.224],
  [28.71, 77.232],
  [28.665, 77.246],
  [28.625, 77.256],
  [28.585, 77.268],
  [28.54, 77.295],
  [28.485, 77.322],
];

// Web Mercator helpers (world coordinates in [0..1] at zoom 0)
function lngToWorldX(lng) {
  return (lng + 180) / 360;
}

function latToWorldY(lat) {
  const sin = Math.sin((lat * Math.PI) / 180);
  const clamped = Math.min(Math.max(sin, -0.9999), 0.9999);
  return 0.5 - Math.log((1 + clamped) / (1 - clamped)) / (4 * Math.PI);
}

export class DelhiInteractiveMap {
  constructor(containerEl, onSelectStation) {
    this.container = containerEl;
    this.onSelectStation = onSelectStation;
    this.stations = [];
    this.selectedId = null;
    this.routeLine = null;
    this.originPoint = null;
    this.highlightIds = new Set();

    // Web Mercator state
    this.centerLat = DELHI_CENTER.lat;
    this.centerLng = DELHI_CENTER.lng;
    this.zoom = 11.4;
    this.tileStyle = 'google_road'; // 'google_road' | 'google_hybrid' | 'dark_vector'

    this.tileCache = new Map();
    this.isDragging = false;
    this.dragMoved = false;
    this.lastMouse = { x: 0, y: 0 };
    this.hoveredStation = null;

    this._initDom();
    this._bindEvents();
  }

  _initDom() {
    this.container.innerHTML = `
      <canvas class="map-canvas"></canvas>
      <div class="map-style-bar" style="position:absolute;top:12px;left:12px;display:flex;gap:4px;z-index:5;background:rgba(6,10,19,0.88);padding:3px;border-radius:9px;border:1px solid #2d4166;">
        <button class="map-style-btn active" data-style="google_road" style="border:0;padding:4px 9px;border-radius:6px;font-size:11px;font-weight:600;cursor:pointer;background:#38bdf8;color:#041421;">Google Maps</button>
        <button class="map-style-btn" data-style="google_hybrid" style="border:0;padding:4px 9px;border-radius:6px;font-size:11px;font-weight:600;cursor:pointer;background:transparent;color:#cbd5e1;">Satellite</button>
        <button class="map-style-btn" data-style="dark_vector" style="border:0;padding:4px 9px;border-radius:6px;font-size:11px;font-weight:600;cursor:pointer;background:transparent;color:#cbd5e1;">Dark Vector</button>
      </div>
      <div class="map-controls">
        <button class="map-btn" data-zoom="in" title="Zoom In">+</button>
        <button class="map-btn" data-zoom="out" title="Zoom Out">−</button>
        <button class="map-btn" data-zoom="reset" title="Reset Delhi View">⌖</button>
      </div>
      <div class="map-legend">
        <span><i class="legend-dot" style="background:#10b981"></i>Available</span>
        <span><i class="legend-dot" style="background:#f59e0b"></i>Occupied</span>
        <span><i class="legend-dot" style="background:#f43f5e"></i>Out of Service</span>
        <span id="mapCountLabel" style="color:#94a3b8;border-left:1px solid #1f2e4a;padding-left:8px;">0 stations</span>
      </div>
      <div class="map-tooltip hidden"></div>
    `;
    this.canvas = this.container.querySelector('.map-canvas');
    this.ctx = this.canvas.getContext('2d');
    this.tooltip = this.container.querySelector('.map-tooltip');
    this.countLabel = this.container.querySelector('#mapCountLabel');
  }

  _bindEvents() {
    this.container.querySelectorAll('.map-style-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.tileStyle = btn.dataset.style;
        this.container.querySelectorAll('.map-style-btn').forEach((b) => {
          const active = b.dataset.style === this.tileStyle;
          b.style.background = active ? '#38bdf8' : 'transparent';
          b.style.color = active ? '#041421' : '#cbd5e1';
        });
        this.draw();
      });
    });

    this.container.querySelectorAll('.map-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        const action = btn.dataset.zoom;
        if (action === 'in') this.zoom = Math.min(17.5, this.zoom + 0.7);
        if (action === 'out') this.zoom = Math.max(9.5, this.zoom - 0.7);
        if (action === 'reset') {
          this.zoom = 11.4;
          this.centerLat = DELHI_CENTER.lat;
          this.centerLng = DELHI_CENTER.lng;
        }
        this.draw();
      });
    });

    this.canvas.addEventListener(
      'wheel',
      (e) => {
        e.preventDefault();
        const delta = e.deltaY < 0 ? 0.35 : -0.35;
        this.zoom = Math.min(17.5, Math.max(9.5, this.zoom + delta));
        this.draw();
      },
      { passive: false }
    );

    this.canvas.addEventListener('mousedown', (e) => {
      this.isDragging = true;
      this.dragMoved = false;
      this.lastMouse = { x: e.clientX, y: e.clientY };
    });

    window.addEventListener('mousemove', (e) => {
      if (this.isDragging) {
        const dx = e.clientX - this.lastMouse.x;
        const dy = e.clientY - this.lastMouse.y;
        if (Math.abs(dx) > 2 || Math.abs(dy) > 2) this.dragMoved = true;
        const worldSize = 256 * Math.pow(2, this.zoom);
        const cx = lngToWorldX(this.centerLng) * worldSize - dx;
        const cy = latToWorldY(this.centerLat) * worldSize - dy;
        this.centerLng = (cx / worldSize) * 360 - 180;
        const n = Math.PI - (2 * Math.PI * cy) / worldSize;
        this.centerLat = (180 / Math.PI) * Math.atan(0.5 * (Math.exp(n) - Math.exp(-n)));
        this.lastMouse = { x: e.clientX, y: e.clientY };
        this.draw();
      }
    });

    window.addEventListener('mouseup', () => {
      this.isDragging = false;
    });

    this.canvas.addEventListener('mousemove', (e) => {
      if (this.isDragging) return;
      const rect = this.canvas.getBoundingClientRect();
      const mx = e.clientX - rect.left;
      const my = e.clientY - rect.top;
      const hit = this._hitTest(mx, my);
      if (hit !== this.hoveredStation) {
        this.hoveredStation = hit;
        this.canvas.style.cursor = hit ? 'pointer' : 'grab';
        this.draw();
      }
      if (hit) {
        const avail = getPortSummary(hit);
        const health = calculateHealthScore(hit);
        this.tooltip.classList.remove('hidden');
        this.tooltip.style.left = `${Math.min(rect.width - 250, mx + 12)}px`;
        this.tooltip.style.top = `${Math.max(8, my - 12)}px`;
        this.tooltip.innerHTML = `
          <div style="font-weight:700;color:#f1f5f9;">${hit.name}</div>
          <div style="color:#94a3b8;margin-top:2px;">${hit.locality} • ${hit.maxKw} kW • Health ${health.score}/100</div>
          <div style="color:#6ee7b7;margin-top:3px;">${avail.available} Available / ${avail.occupied} Occupied / ${avail.outOfService} Out of Service</div>
        `;
      } else {
        this.tooltip.classList.add('hidden');
      }
    });

    this.canvas.addEventListener('mouseleave', () => {
      this.tooltip.classList.add('hidden');
    });

    this.canvas.addEventListener('click', (e) => {
      if (this.dragMoved) return;
      const rect = this.canvas.getBoundingClientRect();
      const hit = this._hitTest(e.clientX - rect.left, e.clientY - rect.top);
      if (hit && this.onSelectStation) {
        this.onSelectStation(hit.id);
      }
    });

    if (typeof ResizeObserver !== 'undefined') {
      this._ro = new ResizeObserver(() => this.draw());
      this._ro.observe(this.container);
    }
  }

  _latLngToPx(lat, lng, width, height) {
    const worldSize = 256 * Math.pow(2, this.zoom);
    const centerPxX = lngToWorldX(this.centerLng) * worldSize;
    const centerPxY = latToWorldY(this.centerLat) * worldSize;
    const ptX = lngToWorldX(lng) * worldSize;
    const ptY = latToWorldY(lat) * worldSize;
    return {
      x: width / 2 + (ptX - centerPxX),
      y: height / 2 + (ptY - centerPxY),
    };
  }

  _hitTest(mx, my) {
    const rect = this.canvas.getBoundingClientRect();
    let best = null;
    let bestDist = 14;
    for (let i = this.stations.length - 1; i >= 0; i--) {
      const st = this.stations[i];
      const pt = this._latLngToPx(st.lat, st.lng, rect.width, rect.height);
      const d = Math.hypot(pt.x - mx, pt.y - my);
      if (d < bestDist) {
        bestDist = d;
        best = st;
      }
    }
    return best;
  }

  _getTile(z, x, y, lyrs) {
    const key = `${lyrs}-${z}-${x}-${y}`;
    const existing = this.tileCache.get(key);
    if (existing) return existing;

    const img = new Image();
    img.crossOrigin = 'anonymous';
    const record = { img, loaded: false, failed: false };
    img.onload = () => {
      record.loaded = true;
      this.draw();
    };
    img.onerror = () => {
      record.failed = true;
    };
    const sub = (x + y) % 4;
    img.src = `https://mt${sub}.google.com/vt/lyrs=${lyrs}&x=${x}&y=${y}&z=${z}`;
    this.tileCache.set(key, record);
    return record;
  }

  update({ stations, selectedId, routeLine, originPoint, highlightIds }) {
    if (stations) this.stations = stations;
    if (selectedId !== undefined) this.selectedId = selectedId;
    if (routeLine !== undefined) this.routeLine = routeLine;
    if (originPoint !== undefined) this.originPoint = originPoint;
    if (highlightIds !== undefined) this.highlightIds = new Set(highlightIds || []);
    if (this.countLabel) {
      this.countLabel.textContent = `${this.stations.length} Delhi stations`;
    }
    this.draw();
  }

  draw() {
    if (!this.canvas || !this.ctx) return;
    const rect = this.container.getBoundingClientRect();
    const w = Math.max(300, rect.width);
    const h = Math.max(260, rect.height);
    const dpr = window.devicePixelRatio || 1;
    this.canvas.width = w * dpr;
    this.canvas.height = h * dpr;
    const ctx = this.ctx;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    // Base fill
    ctx.fillStyle = '#09101d';
    ctx.fillRect(0, 0, w, h);

    let drewAnyTile = false;
    if (this.tileStyle !== 'dark_vector') {
      const lyrs = this.tileStyle === 'google_hybrid' ? 'y' : 'm';
      const tileZ = Math.max(9, Math.min(18, Math.round(this.zoom)));
      const scale = Math.pow(2, this.zoom - tileZ);
      const tileScreenSize = 256 * scale;
      const numTiles = Math.pow(2, tileZ);

      const worldCenterX = lngToWorldX(this.centerLng) * numTiles;
      const worldCenterY = latToWorldY(this.centerLat) * numTiles;

      const minTx = Math.floor(worldCenterX - w / 2 / tileScreenSize) - 1;
      const maxTx = Math.floor(worldCenterX + w / 2 / tileScreenSize) + 1;
      const minTy = Math.floor(worldCenterY - h / 2 / tileScreenSize) - 1;
      const maxTy = Math.floor(worldCenterY + h / 2 / tileScreenSize) + 1;

      for (let tx = minTx; tx <= maxTx; tx++) {
        for (let ty = minTy; ty <= maxTy; ty++) {
          if (tx < 0 || ty < 0 || tx >= numTiles || ty >= numTiles) continue;
          const tile = this._getTile(tileZ, tx, ty, lyrs);
          if (tile.loaded && !tile.failed) {
            const dx = w / 2 + (tx - worldCenterX) * tileScreenSize;
            const dy = h / 2 + (ty - worldCenterY) * tileScreenSize;
            ctx.drawImage(tile.img, dx, dy, tileScreenSize + 0.6, tileScreenSize + 0.6);
            drewAnyTile = true;
          }
        }
      }
      if (drewAnyTile && this.tileStyle === 'google_road') {
        // Subtle contrast tint so colored pins & path pop crisply
        ctx.fillStyle = 'rgba(6, 10, 19, 0.14)';
        ctx.fillRect(0, 0, w, h);
      }
    }

    // Fallback vector geography if Dark Vector selected or tiles offline
    if (!drewAnyTile) {
      ctx.strokeStyle = 'rgba(31, 46, 74, 0.4)';
      ctx.lineWidth = 1;
      for (let x = 0; x < w; x += 44) {
        ctx.beginPath();
        ctx.moveTo(x, 0);
        ctx.lineTo(x, h);
        ctx.stroke();
      }
      for (let y = 0; y < h; y += 44) {
        ctx.beginPath();
        ctx.moveTo(0, y);
        ctx.lineTo(w, y);
        ctx.stroke();
      }
      ctx.save();
      ctx.beginPath();
      YAMUNA_PATH.forEach(([lat, lng], idx) => {
        const p = this._latLngToPx(lat, lng, w, h);
        if (idx === 0) ctx.moveTo(p.x, p.y);
        else ctx.lineTo(p.x, p.y);
      });
      ctx.strokeStyle = 'rgba(14, 165, 233, 0.3)';
      ctx.lineWidth = 12;
      ctx.lineCap = 'round';
      ctx.stroke();
      ctx.restore();

      ctx.font = '600 10.5px Inter, sans-serif';
      ctx.textAlign = 'center';
      DELHI_LABELS.forEach((lbl) => {
        const p = this._latLngToPx(lbl.lat, lbl.lng, w, h);
        ctx.fillStyle = 'rgba(148, 163, 184, 0.6)';
        ctx.fillText(lbl.name, p.x, p.y);
      });
    }

    // Path / Route polyline with directional arrows
    if (this.routeLine && this.routeLine.length >= 2) {
      ctx.save();
      const pts = this.routeLine.map(([lat, lng]) => this._latLngToPx(lat, lng, w, h));
      ctx.beginPath();
      pts.forEach((p, idx) => {
        if (idx === 0) ctx.moveTo(p.x, p.y);
        else ctx.lineTo(p.x, p.y);
      });
      ctx.strokeStyle = 'rgba(2, 132, 199, 0.45)';
      ctx.lineWidth = 9;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.stroke();

      ctx.beginPath();
      pts.forEach((p, idx) => {
        if (idx === 0) ctx.moveTo(p.x, p.y);
        else ctx.lineTo(p.x, p.y);
      });
      ctx.strokeStyle = '#0ea5e9';
      ctx.lineWidth = 3.5;
      ctx.setLineDash([9, 5]);
      ctx.stroke();
      ctx.setLineDash([]);

      for (let i = 0; i < pts.length - 1; i++) {
        const a = pts[i];
        const b = pts[i + 1];
        const mx = (a.x + b.x) / 2;
        const my = (a.y + b.y) / 2;
        const ang = Math.atan2(b.y - a.y, b.x - a.x);
        ctx.save();
        ctx.translate(mx, my);
        ctx.rotate(ang);
        ctx.beginPath();
        ctx.moveTo(7, 0);
        ctx.lineTo(-5, -5);
        ctx.lineTo(-5, 5);
        ctx.closePath();
        ctx.fillStyle = '#ffffff';
        ctx.fill();
        ctx.strokeStyle = '#0284c7';
        ctx.lineWidth = 1.5;
        ctx.stroke();
        ctx.restore();
      }
      ctx.restore();
    }

    // Origin / Driver Starting Location Pin
    if (this.originPoint) {
      const op = this._latLngToPx(this.originPoint.lat, this.originPoint.lng, w, h);
      ctx.save();
      ctx.beginPath();
      ctx.arc(op.x, op.y, 14, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(14, 165, 233, 0.28)';
      ctx.fill();
      ctx.beginPath();
      ctx.arc(op.x, op.y, 7, 0, Math.PI * 2);
      ctx.fillStyle = '#0284c7';
      ctx.fill();
      ctx.lineWidth = 2.4;
      ctx.strokeStyle = '#ffffff';
      ctx.stroke();
      ctx.font = '700 11px Inter, sans-serif';
      const lbl = this.originPoint.label || 'You';
      const tw = ctx.measureText(lbl).width + 12;
      ctx.fillStyle = 'rgba(6, 10, 19, 0.85)';
      ctx.fillRect(op.x - tw / 2, op.y - 28, tw, 17);
      ctx.fillStyle = '#e0f2fe';
      ctx.textAlign = 'center';
      ctx.fillText(lbl, op.x, op.y - 16);
      ctx.restore();
    }

    // Draw stations (selected on top)
    const ordered = [...this.stations].sort((a, b) =>
      a.id === this.selectedId ? 1 : b.id === this.selectedId ? -1 : 0
    );

    ordered.forEach((st) => {
      const p = this._latLngToPx(st.lat, st.lng, w, h);
      const avail = getPortSummary(st);
      const color = avail.available > 0 ? '#10b981' : avail.occupied > 0 ? '#f59e0b' : '#f43f5e';
      const isSelected = st.id === this.selectedId;
      const isHovered = this.hoveredStation && this.hoveredStation.id === st.id;
      const isHighlight = this.highlightIds.has(st.id);

      if (isSelected || isHighlight) {
        ctx.beginPath();
        ctx.arc(p.x, p.y, isSelected ? 13 : 11, 0, Math.PI * 2);
        ctx.fillStyle = isSelected ? 'rgba(16, 185, 129, 0.32)' : 'rgba(14, 165, 233, 0.28)';
        ctx.fill();
      }

      ctx.beginPath();
      ctx.arc(p.x, p.y, isSelected ? 7.8 : isHovered ? 7.2 : isHighlight ? 6.8 : 5.4, 0, Math.PI * 2);
      ctx.fillStyle = color;
      ctx.fill();
      ctx.lineWidth = isSelected ? 2.4 : 1.5;
      ctx.strokeStyle = isSelected ? '#ffffff' : isHighlight ? '#38bdf8' : '#050912';
      ctx.stroke();
    });
  }
}
