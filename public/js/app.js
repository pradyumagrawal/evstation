import {
  ALL_CONNECTORS,
  DELHI_HUBS,
  ISSUE_TAGS,
  VEHICLE_PROFILES,
  calculateHealthScore,
  escapeHtml,
  estimateCost,
  getPortSummary,
  haversineKm,
  planTripRoute,
  renderSvgChart,
} from './helpers.js';
import { DelhiInteractiveMap } from './map.js';

const state = {
  mode: 'driver', // 'driver' | 'operator'
  driverTab: 'discover', // 'discover' | 'trip' | 'session' | 'schedule'
  operatorTab: 'ocpp', // 'ocpp' | 'pricing' | 'maintenance' | 'fleet' | 'battery' | 'ocpi'
  server: null,
  selectedVehicleId: VEHICLE_PROFILES[0].id,
  selectedStationId: 'DEL-005',
  filters: {
    search: '',
    connector: 'ALL',
    minKw: 0,
    zone: 'ALL',
    network: 'ALL',
    onlyAvailable: false,
    only247: false,
    compatibleOnly: false,
  },
  trip: {
    originIdx: 0,
    destIdx: 3,
    batteryPct: 36,
    terrainFactor: 1.15,
    bufferPct: 15,
    roundTrip: true,
    result: null,
  },
  estimator: {
    kwh: 24,
    period: 'standard',
  },
  reservePortId: null,
  reserveDuration: 20,
  reservePayMethod: 'UPI',
  showCheckInForm: false,
  checkInPhotoUrl: null,
  activeSession: null,
  sessionPayMethod: 'UPI',
  opSelectedStationId: 'DEL-005',
  autoApproveTariff: false,
  lastTickAt: Date.now(),
  mapViewMode: 'interactive', // 'interactive' (Google Maps tiles + 202 pins + path) | 'google' (Google Maps iframe embed)
  showPathToStation: true,
  userOrigin: {
    lat: DELHI_HUBS[1].lat,
    lng: DELHI_HUBS[1].lng,
    label: DELHI_HUBS[1].name,
    hubIdx: 1,
  },
  authToken: localStorage.getItem('voltgrid_token') || null,
  user: null,
};

let mapInstance = null;
let tripMapInstance = null;

function getVehicle() {
  return VEHICLE_PROFILES.find((v) => v.id === state.selectedVehicleId) || VEHICLE_PROFILES[0];
}

function getVisibleStations() {
  if (!state.server) return [];
  const enabled = state.server.ocpiNetworks || {};
  return state.server.stations.filter((s) => enabled[s.networkGroup] !== false && !s.underMaintenance);
}

function getFilteredStations() {
  const vehicle = getVehicle();
  const f = state.filters;
  const q = f.search.trim().toLowerCase();
  return getVisibleStations().filter((st) => {
    if (q) {
      const hay = `${st.name} ${st.address} ${st.locality} ${st.pinCode} ${st.operator}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    if (f.connector !== 'ALL' && !st.connectors.includes(f.connector)) return false;
    if (st.maxKw < Number(f.minKw)) return false;
    if (f.zone !== 'ALL' && st.zone !== f.zone) return false;
    if (f.network !== 'ALL' && st.networkGroup !== f.network) return false;
    if (f.only247 && !st.is247) return false;
    if (f.onlyAvailable && !st.ports.some((p) => p.status === 'Available')) return false;
    if (f.compatibleOnly && !st.connectors.some((c) => vehicle.connectors.includes(c))) return false;
    return true;
  });
}

function showToast(msg, tone = 'info') {
  const container = document.getElementById('toastContainer');
  const el = document.createElement('div');
  el.className = 'toast';
  el.style.borderColor =
    tone === 'ok' ? 'rgba(16,185,129,0.5)' : tone === 'err' ? 'rgba(244,63,94,0.5)' : 'rgba(56,189,248,0.5)';
  el.textContent = msg;
  container.appendChild(el);
  setTimeout(() => el.remove(), 4200);
}

async function apiPost(url, body) {
  const headers = { 'Content-Type': 'application/json' };
  if (state.authToken) {
    headers['Authorization'] = `Bearer ${state.authToken}`;
  }
  const res = await fetch(url, {
    method: 'POST',
    headers,
    body: JSON.stringify(body),
  });
  const data = await res.json();
  if (!res.ok) {
    if (res.status === 401) {
      state.authToken = null;
      state.user = null;
      localStorage.removeItem('voltgrid_token');
      renderAuthSlot();
      openAuthModal('login');
    }
    throw new Error(data.message || data.detail || 'Request failed');
  }
  return data;
}

function renderAuthSlot() {
  const slot = document.getElementById('authSlot');
  if (!slot) return;
  if (state.user) {
    slot.innerHTML = `
      <span class="pill ${state.user.role === 'operator' ? 'pill-amber' : 'pill-emerald'}" title="${escapeHtml(state.user.email)}">
        ${escapeHtml(state.user.name)} • ${state.user.role === 'operator' ? 'Operator' : 'Driver'}
      </span>
      <button id="logoutBtn" class="btn-ghost-sm">Logout</button>
    `;
    document.getElementById('logoutBtn').addEventListener('click', async () => {
      try {
        await apiPost('/api/auth/logout', {});
      } catch (_) {}
      state.authToken = null;
      state.user = null;
      localStorage.removeItem('voltgrid_token');
      if (state.mode === 'operator') state.mode = 'driver';
      renderAuthSlot();
      renderAll();
      showToast('Signed out.', 'info');
    });
  } else {
    slot.innerHTML = `<button id="openAuthModalBtn" class="btn-sky" style="padding:5px 11px;font-size:12px;">Sign In</button>`;
    document.getElementById('openAuthModalBtn').addEventListener('click', () => openAuthModal('login'));
  }
}

function openAuthModal(tab = 'login') {
  const modal = document.getElementById('authModal');
  if (!modal) return;
  modal.classList.remove('hidden');
  setAuthTab(tab);
  const errBox = document.getElementById('authErrorBox');
  if (errBox) errBox.classList.add('hidden');
}

function closeAuthModal() {
  const modal = document.getElementById('authModal');
  if (modal) modal.classList.add('hidden');
}

function setAuthTab(tab) {
  document.querySelectorAll('[data-authtab]').forEach((b) => {
    b.classList.toggle('active', b.dataset.authtab === tab);
  });
  document.getElementById('loginForm')?.classList.toggle('hidden', tab !== 'login');
  document.getElementById('registerForm')?.classList.toggle('hidden', tab !== 'register');
}

async function fetchServerState(fullRender = false) {
  try {
    const res = await fetch('/api/state');
    const data = await res.json();
    state.server = data;
    updateSyncBanner();
    if (fullRender) {
      renderAll();
    } else {
      refreshLiveSections();
    }
  } catch (err) {
    console.error('Sync failed', err);
  }
}

function updateSyncBanner() {
  if (!state.server) return;
  const pill = document.getElementById('syncStatusPill');
  const text = document.getElementById('syncStatusText');
  const banner = document.getElementById('staleBanner');
  const staleBtn = document.getElementById('toggleStaleBtn');
  const ageSec = Math.max(0.2, ((state.server.serverNowMs - state.server.lastSyncMs) / 1000)).toFixed(1);
  const isStale = state.server.isDataStale || state.server.simulateStale;

  pill.className = `sync-pill ${isStale ? 'stale' : 'fresh'}`;
  text.textContent = isStale
    ? `Stale (${ageSec}s ago • >5s SLA)`
    : `Synced ${ageSec}s ago (${state.server.syncLatencyMs}ms • <5s SLA)`;

  banner.classList.toggle('hidden', !isStale);
  staleBtn.textContent = state.server.simulateStale ? 'Restore <5s Sync' : 'Simulate Lag';
}

function renderSubNav() {
  const nav = document.getElementById('subNav');
  if (!state.server) return;
  const activeResCount = state.server.reservations.filter((r) => r.status === 'Active').length;
  const openTickets = state.server.maintenanceTickets.filter((t) => t.status !== 'Resolved').length;

  if (state.mode === 'driver') {
    const tabs = [
      { id: 'discover', label: 'Discover & Map (FR-01, 02, 04, 05, 08, 09, 19)' },
      { id: 'trip', label: 'Trip & Range Planner (FR-03)' },
      {
        id: 'session',
        label: 'Live Session & Unified Pay (FR-06, 07, 18)',
        badge: state.activeSession ? 'LIVE' : activeResCount > 0 ? `${activeResCount} Hold` : null,
      },
      { id: 'schedule', label: 'Smart Off-Peak Scheduler (FR-10)' },
    ];
    nav.innerHTML = tabs
      .map(
        (t) =>
          `<button class="subnav-btn ${state.driverTab === t.id ? 'active' : ''}" data-dtab="${t.id}">
            ${escapeHtml(t.label)}
            ${t.badge ? `<span class="badge-count">${escapeHtml(t.badge)}</span>` : ''}
          </button>`
      )
      .join('');
    nav.querySelectorAll('[data-dtab]').forEach((b) =>
      b.addEventListener('click', () => {
        state.driverTab = b.dataset.dtab;
        renderAll();
      })
    );
  } else if (state.mode === 'operator') {
    const tabs = [
      { id: 'ocpp', label: 'OCPP Telemetry & Diagnostics (FR-11)' },
      { id: 'pricing', label: 'Dynamic Pricing & Load Balancing (FR-13)' },
      { id: 'maintenance', label: 'Maintenance Dispatch (FR-17)', badge: `${openTickets}` },
      { id: 'fleet', label: 'Fleet Operations & Invoicing (FR-12)' },
      { id: 'battery', label: 'Battery & BMS Analytics (FR-14)' },
      { id: 'ocpi', label: 'OCPI Aggregation & Host Portal (FR-15, 16)' },
    ];
    nav.innerHTML = tabs
      .map(
        (t) =>
          `<button class="subnav-btn ${state.operatorTab === t.id ? 'active' : ''}" data-otab="${t.id}">
            ${escapeHtml(t.label)}
            ${t.badge ? `<span class="badge-count">${escapeHtml(t.badge)}</span>` : ''}
          </button>`
      )
      .join('');
    nav.querySelectorAll('[data-otab]').forEach((b) =>
      b.addEventListener('click', () => {
        state.operatorTab = b.dataset.otab;
        renderAll();
      })
    );
  }
}

function renderAll() {
  if (!state.server) return;
  document.querySelectorAll('.mode-btn[data-mode]').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.mode === state.mode);
  });
  renderSubNav();

  const main = document.getElementById('mainContent');
  mapInstance = null;
  tripMapInstance = null;

  if (state.mode === 'driver') {
    if (state.driverTab === 'discover') renderDiscoverView(main);
    else if (state.driverTab === 'trip') renderTripView(main);
    else if (state.driverTab === 'session') renderSessionPayView(main);
    else renderScheduleView(main);
  } else {
    if (!state.user || state.user.role !== 'operator') {
      main.innerHTML = `
        <div class="panel" style="max-width:520px;margin:40px auto;text-align:center;padding:28px;">
          <span class="pill pill-amber">NFR-05 Role-Based Access Control</span>
          <h2 style="margin:12px 0 6px;font-size:18px;">Operator Authentication Required</h2>
          <p style="font-size:13px;color:var(--text-400);margin:0 0 16px;">
            OCPP charger controls, dynamic tariff adjustments, maintenance dispatch, and fleet invoicing require an authenticated <strong>Operator</strong> account.
          </p>
          <button id="gateOperatorLoginBtn" class="btn-primary">Sign In as Operator</button>
        </div>
      `;
      document.getElementById('gateOperatorLoginBtn').addEventListener('click', () => openAuthModal('login'));
      return;
    }
    if (state.operatorTab === 'ocpp') renderOcppView(main);
    else if (state.operatorTab === 'pricing') renderPricingLoadView(main);
    else if (state.operatorTab === 'maintenance') renderMaintenanceView(main);
    else if (state.operatorTab === 'fleet') renderFleetView(main);
    else if (state.operatorTab === 'battery') renderBatteryView(main);
    else renderOcpiHostView(main);
  }
}

function getRouteStats(st) {
  if (!st) return { roadKm: 0, etaMin: 0 };
  const straight = haversineKm(state.userOrigin.lat, state.userOrigin.lng, st.lat, st.lng);
  const roadKm = Math.max(0.4, Math.round(straight * 1.24 * 10) / 10);
  const etaMin = Math.max(2, Math.round((roadKm / 25) * 60));
  return { roadKm, etaMin };
}

function getGoogleEmbedUrl(st) {
  if (!st) return 'https://maps.google.com/maps?q=28.6139,77.2090&z=12&output=embed';
  return `https://maps.google.com/maps?q=${st.lat},${st.lng}&z=15&output=embed`;
}

function getGoogleDirectionsUrl(st) {
  return `https://www.google.com/maps/dir/?api=1&origin=${state.userOrigin.lat},${state.userOrigin.lng}&destination=${st.lat},${st.lng}&travelmode=driving`;
}

function updateDiscoverMapSurface(filtered, selected) {
  const pathLine =
    state.showPathToStation && selected
      ? [
          [state.userOrigin.lat, state.userOrigin.lng],
          [selected.lat, selected.lng],
        ]
      : null;

  if (mapInstance) {
    mapInstance.update({
      stations: filtered,
      selectedId: state.selectedStationId,
      originPoint: state.userOrigin,
      routeLine: pathLine,
    });
  }

  const gFrame = document.getElementById('googleMapIframe');
  if (gFrame && selected) {
    const nextUrl = getGoogleEmbedUrl(selected);
    if (gFrame.dataset.loadedUrl !== nextUrl) {
      gFrame.dataset.loadedUrl = nextUrl;
      gFrame.src = nextUrl;
    }
  }

  const statsEl = document.getElementById('routePathStats');
  if (statsEl && selected) {
    const { roadKm, etaMin } = getRouteStats(selected);
    statsEl.innerHTML = `
      <span>Path: <strong>${escapeHtml(state.userOrigin.label)}</strong> → <strong>${escapeHtml(selected.locality)}</strong></span>
      <span class="pill pill-sky mono">${roadKm} km • ~${etaMin} min drive</span>
      <a href="${getGoogleDirectionsUrl(selected)}" target="_blank" rel="noreferrer" class="btn-sky" style="padding:4px 10px;font-size:11.5px;text-decoration:none;">Open Turn-by-Turn ↗</a>
    `;
  }
}

function refreshLiveSections() {
  if (!state.server) return;
  renderSubNav();
  if (state.mode === 'driver' && state.driverTab === 'discover') {
    const filtered = getFilteredStations();
    const selected = filtered.find((s) => s.id === state.selectedStationId) || getVisibleStations().find((s) => s.id === state.selectedStationId);
    updateDiscoverMapSurface(filtered, selected);
    const listWrap = document.getElementById('discoverListContainer');
    const detailWrap = document.getElementById('discoverDetailContainer');
    const kpiWrap = document.getElementById('discoverKpiStrip');
    if (kpiWrap) kpiWrap.innerHTML = buildDiscoverKpisHtml(filtered);
    if (listWrap) {
      const nextIds = filtered.slice(0, 120).map((s) => s.id).join(',');
      if (listWrap.dataset.renderedIds === nextIds && nextIds.length > 0) {
        const byId = new Map(filtered.map((s) => [s.id, s]));
        listWrap.querySelectorAll('[data-sid]').forEach((card) => {
          const st = byId.get(card.dataset.sid);
          if (!st) return;
          card.classList.toggle('selected', st.id === state.selectedStationId);
          const pill = card.querySelector('.station-card-top .pill');
          if (pill) {
            const p = getPortSummary(st);
            pill.className = `pill ${p.available > 0 ? 'pill-emerald' : p.occupied > 0 ? 'pill-amber' : 'pill-rose'}`;
            pill.textContent = p.available > 0 ? `${p.available} Available` : p.occupied > 0 ? `${p.occupied} Occupied` : 'Out of Service';
          }
        });
      } else {
        const scroll = listWrap.scrollTop;
        listWrap.innerHTML = buildStationListHtml(filtered);
        listWrap.dataset.renderedIds = nextIds;
        listWrap.scrollTop = scroll;
        bindStationListClicks(listWrap);
      }
    }
    if (detailWrap && !state.showCheckInForm && !state.reservePortId) {
      const st = filtered.find((s) => s.id === state.selectedStationId) || getVisibleStations().find((s) => s.id === state.selectedStationId);
      if (st) {
        detailWrap.innerHTML = buildStationDetailHtml(st);
        bindStationDetailEvents(st);
      }
    }
  } else if (state.mode === 'driver' && state.driverTab === 'session') {
    const liveCard = document.getElementById('liveSessionCard');
    if (liveCard && state.activeSession) {
      liveCard.innerHTML = buildLiveSessionCardHtml();
      bindLiveSessionEvents();
    }
  }
}

function buildDiscoverKpisHtml(filtered) {
  const visible = getVisibleStations();
  let availPorts = 0;
  let occPorts = 0;
  let oosPorts = 0;
  visible.forEach((s) => {
    const p = getPortSummary(s);
    availPorts += p.available;
    occPorts += p.occupied;
    oosPorts += p.outOfService;
  });
  return `
    <div class="kpi-card">
      <div class="kpi-label">Active OCPI Stations</div>
      <div class="kpi-val">${visible.length} <span style="font-size:13px;color:#64748b">/ 202</span></div>
      <div class="kpi-sub">${filtered.length} matching current filters</div>
    </div>
    <div class="kpi-card">
      <div class="kpi-label">Available Ports</div>
      <div class="kpi-val" style="color:#10b981">${availPorts}</div>
      <div class="kpi-sub">Ready for instant charge or 15-30m hold</div>
    </div>
    <div class="kpi-card">
      <div class="kpi-label">Occupied Ports</div>
      <div class="kpi-val" style="color:#f59e0b">${occPorts}</div>
      <div class="kpi-sub">Active sessions &amp; holds</div>
    </div>
    <div class="kpi-card">
      <div class="kpi-label">Out of Service</div>
      <div class="kpi-val" style="color:#f43f5e">${oosPorts}</div>
      <div class="kpi-sub">Auto-flagged to Maintenance Dispatch</div>
    </div>
    <div class="kpi-card">
      <div class="kpi-label">Unified EV Wallet</div>
      <div class="kpi-val" style="color:#38bdf8">₹${state.server.walletBalanceInr.toFixed(0)}</div>
      <div class="kpi-sub">UPI • Cards • Wallet (OCPI Roaming)</div>
    </div>
  `;
}

function buildStationListHtml(filtered) {
  if (filtered.length === 0) {
    return `<div style="padding:24px;text-align:center;color:#94a3b8;">No stations match your active filters. Try clearing connector or power limits.</div>`;
  }
  const vehicle = getVehicle();
  return filtered
    .slice(0, 120)
    .map((st) => {
      const p = getPortSummary(st);
      const h = calculateHealthScore(st);
      const compat = st.connectors.some((c) => vehicle.connectors.includes(c));
      const statusPill =
        p.available > 0
          ? `<span class="pill pill-emerald">${p.available} Available</span>`
          : p.occupied > 0
          ? `<span class="pill pill-amber">${p.occupied} Occupied</span>`
          : `<span class="pill pill-rose">Out of Service</span>`;
      return `
        <div class="station-card ${st.id === state.selectedStationId ? 'selected' : ''}" data-sid="${st.id}">
          <div class="station-card-top">
            <div class="station-name">${escapeHtml(st.name)}</div>
            ${statusPill}
          </div>
          <div class="station-meta">${escapeHtml(st.locality)} • ${escapeHtml(st.zone)} • ${escapeHtml(st.networkGroup)}</div>
          <div style="display:flex;flex-wrap:wrap;gap:5px;margin-top:7px;">
            <span class="pill pill-slate">${st.maxKw} kW</span>
            <span class="pill ${h.pillClass}">Health ${h.score}/100</span>
            <span class="pill ${compat ? 'pill-sky' : 'pill-rose'}">${compat ? 'Compatible' : 'Incompatible'}</span>
            <span class="pill pill-slate">${escapeHtml(st.pricingRaw.split('(')[0].trim())}</span>
          </div>
        </div>
      `;
    })
    .join('') + (filtered.length > 120 ? `<div style="text-align:center;padding:8px;font-size:11px;color:#64748b;">Showing first 120 of ${filtered.length} stations. Refine search or click map pins.</div>` : '');
}

function buildStationDetailHtml(st) {
  const vehicle = getVehicle();
  const h = calculateHealthScore(st);
  const compat = st.connectors.some((c) => vehicle.connectors.includes(c));
  const est = estimateCost(st, state.estimator.kwh, state.estimator.period);
  const activeRes = state.server.reservations.filter((r) => r.stationId === st.id && r.status === 'Active');

  return `
    <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:10px;border-bottom:1px solid var(--border);padding-bottom:12px;">
      <div>
        <div style="display:flex;flex-wrap:wrap;gap:5px;margin-bottom:6px;">
          <span class="pill pill-slate mono">${st.id}</span>
          <span class="pill pill-sky">${escapeHtml(st.networkGroup)}</span>
          <span class="pill pill-slate">${escapeHtml(st.zone)} • ${escapeHtml(st.pinCode)}</span>
          <span class="pill ${compat ? 'pill-emerald' : 'pill-rose'}">${compat ? `Fits ${vehicle.name.split(' ')[0]}` : 'Connector Mismatch'}</span>
        </div>
        <h2 style="margin:0;font-size:16px;font-weight:700;">${escapeHtml(st.name)}</h2>
        <div style="font-size:12px;color:var(--text-400);margin-top:3px;">${escapeHtml(st.address)}</div>
        <div style="font-size:11.5px;color:var(--text-300);margin-top:6px;display:flex;flex-wrap:wrap;gap:10px;">
          <span>⚡ ${escapeHtml(st.chargingSpeedRaw)}</span>
          <span>🕒 ${escapeHtml(st.accessRaw)}</span>
          <span class="mono" style="color:var(--text-400)">${st.telemetry.ocppProtocol} / ${st.telemetry.ocpiVersion}</span>
        </div>
      </div>
      <div class="pill ${h.pillClass}" style="flex-direction:column;align-items:flex-end;padding:7px 11px;border-radius:11px;">
        <span style="font-size:13px;font-weight:700;">Health ${h.score}/100</span>
        <span style="font-size:10.5px;opacity:0.9;">${h.successRate}% 48h Check-Ins</span>
      </div>
    </div>

    <!-- FR-02 & FR-05 Ports -->
    <div class="section-box">
      <div class="panel-header" style="margin-bottom:8px;">
        <h3 class="panel-title">Individual Port Availability (FR-02) &amp; Slot Hold (FR-05)</h3>
        <span style="font-size:11px;color:var(--text-400)">${escapeHtml(st.chargerTypeRaw)}</span>
      </div>
      <div class="ports-grid">
        ${st.ports
          .map((port) => {
            const pCls =
              port.status === 'Available' ? 'pill-emerald' : port.status === 'Occupied' ? 'pill-amber' : 'pill-rose';
            const isYours = port.reservedBy === 'You (Driver)';
            return `
              <div class="port-card">
                <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:6px;">
                  <div>
                    <div style="font-weight:700;font-size:12.5px;">${escapeHtml(port.label)}</div>
                    <div style="font-size:11px;color:var(--text-400);margin-top:2px;">${escapeHtml(port.connector)} • <strong>${port.powerKw} kW</strong></div>
                  </div>
                  <span class="pill ${pCls}">${port.status}</span>
                </div>
                ${isYours ? `<div style="font-size:11px;color:#7dd3fc;">Reserved by you</div>` : ''}
                <div style="display:flex;gap:6px;flex-wrap:wrap;">
                  ${
                    port.status === 'Available' || isYours
                      ? `<button class="btn-primary" style="flex:1;padding:6px 8px;font-size:11.5px;" data-start-port="${port.id}">${isYours ? 'Plug In Now' : 'Start Session'}</button>`
                      : ''
                  }
                  ${
                    port.status === 'Available'
                      ? `<button class="btn-ghost-sm" data-open-reserve="${port.id}">Hold 15–30m</button>`
                      : ''
                  }
                </div>
                ${
                  state.reservePortId === port.id
                    ? `
                    <div style="border-top:1px solid var(--border);padding-top:8px;display:flex;flex-direction:column;gap:6px;">
                      <div style="font-size:11px;font-weight:600;color:var(--text-300)">Select Hold Period (₹25 Hold)</div>
                      <div style="display:flex;gap:4px;">
                        ${[15, 20, 25, 30]
                          .map(
                            (m) =>
                              `<button class="btn-ghost-sm" style="flex:1;justify-content:center;${state.reserveDuration === m ? 'background:#38bdf8;color:#041421;border-color:#38bdf8;' : ''}" data-res-mins="${m}">${m}m</button>`
                          )
                          .join('')}
                      </div>
                      <select id="reservePaySelect">
                        <option value="UPI" ${state.reservePayMethod === 'UPI' ? 'selected' : ''}>UPI (Instant)</option>
                        <option value="Digital Wallet" ${state.reservePayMethod === 'Digital Wallet' ? 'selected' : ''}>Digital Wallet (₹${state.server.walletBalanceInr})</option>
                        <option value="Credit / Debit Card" ${state.reservePayMethod === 'Credit / Debit Card' ? 'selected' : ''}>Credit / Debit Card</option>
                      </select>
                      <button class="btn-sky" style="padding:6px;" data-confirm-reserve="${port.id}">Confirm ${state.reserveDuration}-Min Hold</button>
                    </div>`
                    : ''
                }
              </div>
            `;
          })
          .join('')}
      </div>
      ${
        activeRes.length > 0
          ? activeRes
              .map(
                (r) => `
                <div style="margin-top:8px;padding:8px 10px;border-radius:9px;background:var(--sky-bg);border:1px solid rgba(56,189,248,0.3);display:flex;justify-content:space-between;align-items:center;font-size:11.5px;">
                  <span>Active Hold <strong>${r.id}</strong> • ${r.portLabel} (${r.durationMinutes}m • expires ${new Date(r.expiresAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })})</span>
                  <button class="btn-danger" data-cancel-res="${r.id}">Cancel</button>
                </div>`
              )
              .join('')
          : ''
      }
    </div>

    <!-- FR-08 Transparent Pricing -->
    <div class="section-box">
      <div class="panel-header" style="margin-bottom:8px;">
        <h3 class="panel-title">Transparent Pricing Estimator (FR-08)</h3>
        <span style="font-size:11px;color:var(--text-400)">CSV: ${escapeHtml(st.pricingRaw)}</span>
      </div>
      <div style="display:flex;align-items:center;justify-content:space-between;font-size:12px;margin-bottom:4px;">
        <span>Energy Needed: <strong class="mono" style="color:#10b981">${state.estimator.kwh} kWh</strong></span>
        <div style="display:flex;gap:4px;">
          ${['off-peak', 'standard', 'peak']
            .map(
              (p) =>
                `<button class="btn-ghost-sm" style="${state.estimator.period === p ? 'border-color:#10b981;color:#6ee7b7;' : ''}" data-est-period="${p}">${p}</button>`
            )
            .join('')}
        </div>
      </div>
      <input type="range" id="estKwhSlider" min="2" max="75" value="${state.estimator.kwh}" style="width:100%;padding:0;accent-color:#10b981;" />
      <div style="margin-top:8px;font-size:12px;display:grid;gap:4px;">
        <div style="display:flex;justify-content:space-between;color:var(--text-300);">
          <span>Rate (${state.estimator.period}${est.adj ? ` • grid adj ${est.adj > 0 ? '+' : ''}₹${est.adj}` : ''})</span>
          <span class="mono">₹${est.effectiveRate}/kWh</span>
        </div>
        <div style="display:flex;justify-content:space-between;color:var(--text-400);">
          <span>Energy + OCPI Fee (₹15) + GST (18%)</span>
          <span class="mono">₹${est.energySubtotal.toFixed(2)} + ₹15 + ₹${est.gst.toFixed(2)}</span>
        </div>
        <div style="display:flex;justify-content:space-between;font-weight:700;border-top:1px solid var(--border);padding-top:5px;">
          <span>Estimated Total Cost</span>
          <span class="mono" style="color:#10b981">₹${est.total.toFixed(2)}</span>
        </div>
      </div>
    </div>

    <!-- FR-09 Nearby Amenities -->
    <div class="section-box">
      <h3 class="panel-title" style="margin-bottom:8px;">Nearby Amenities (FR-09)</h3>
      <div class="amenities-grid">
        ${st.amenities
          .map(
            (am) => `
            <div style="display:flex;justify-content:space-between;align-items:center;padding:7px 9px;border-radius:9px;background:var(--bg-900);border:1px solid var(--border);font-size:11.5px;">
              <div>
                <div style="font-weight:600;">${escapeHtml(am.name)}</div>
                <div style="font-size:10.5px;color:var(--text-400);">${escapeHtml(am.type)}</div>
              </div>
              <span class="pill pill-slate mono">${am.walkMinutes}m walk</span>
            </div>`
          )
          .join('')}
      </div>
    </div>

    <!-- FR-04 & FR-19 Check-Ins & Component Issues -->
    <div class="section-box">
      <div class="panel-header" style="margin-bottom:8px;">
        <div>
          <h3 class="panel-title">Crowdsourced Check-Ins &amp; Issues (FR-04 / FR-19)</h3>
          <div style="font-size:11px;color:var(--text-400);">${st.checkIns48hSuccess} of ${st.checkIns48hTotal} successful check-ins in last 48h</div>
        </div>
        <button id="toggleCheckInBtn" class="btn-ghost-sm">${state.showCheckInForm ? 'Close' : '+ Check-In / Report'}</button>
      </div>
      <div style="display:flex;flex-wrap:wrap;gap:5px;margin-bottom:8px;">
        ${
          st.activeIssues.length > 0
            ? st.activeIssues.map((tag) => `<span class="pill pill-rose">🔧 ${escapeHtml(tag)}</span>`).join('')
            : `<span class="pill pill-emerald">✓ No active component faults reported</span>`
        }
      </div>

      ${
        state.showCheckInForm
          ? `
          <form id="checkInForm" style="display:grid;gap:8px;padding:10px;border-radius:10px;background:var(--bg-900);border:1px solid var(--border);margin-bottom:10px;">
            <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;">
              <input id="ciName" value="Pradyumna S." placeholder="Driver name" />
              <select id="ciOutcome">
                <option value="Success">Successful Check-In</option>
                <option value="Issue Reported">Report Component Fault</option>
              </select>
            </div>
            <select id="ciIssueTag" class="hidden">
              ${ISSUE_TAGS.map((t) => `<option value="${t}">Component Tag: ${t}</option>`).join('')}
            </select>
            <textarea id="ciNote" rows="2" placeholder="Share operational feedback, bay access, or fault details..."></textarea>
            <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;">
              <label class="btn-ghost-sm" style="cursor:pointer;">
                📷 Upload Photo
                <input id="ciPhotoInput" type="file" accept="image/*" style="display:none;" />
              </label>
              <button type="submit" class="btn-primary">Publish Check-In</button>
            </div>
            ${state.checkInPhotoUrl ? `<img src="${state.checkInPhotoUrl}" alt="Check-in upload" style="height:76px;border-radius:8px;border:1px solid var(--border);" />` : ''}
          </form>`
          : ''
      }

      <div style="display:grid;gap:6px;">
        ${st.recentCheckIns
          .slice(0, 4)
          .map(
            (ci) => `
            <div style="padding:8px 10px;border-radius:9px;background:var(--bg-900);border:1px solid var(--border);font-size:11.5px;">
              <div style="display:flex;justify-content:space-between;gap:8px;">
                <strong>${escapeHtml(ci.driverName)} <span style="color:var(--text-500);font-weight:400;">• ${escapeHtml(ci.vehicle)}</span></strong>
                <span style="color:${ci.outcome === 'Success' ? '#10b981' : '#f43f5e'};font-weight:600;">
                  ${escapeHtml(ci.issueTag || ci.outcome)} • ${ci.hoursAgo === 0 ? 'Just now' : `${ci.hoursAgo}h ago`}
                </span>
              </div>
              <div style="color:var(--text-400);margin-top:3px;">${escapeHtml(ci.note)}</div>
              ${ci.photoDataUrl ? `<img src="${ci.photoDataUrl}" alt="Station report" style="margin-top:6px;height:68px;border-radius:6px;border:1px solid var(--border);" />` : ''}
            </div>`
          )
          .join('')}
      </div>
    </div>
  `;
}

function renderDiscoverView(main) {
  const visible = getVisibleStations();
  const filtered = getFilteredStations();
  const zones = [...new Set(visible.map((s) => s.zone))].sort();
  const networks = [...new Set(visible.map((s) => s.networkGroup))].sort();
  const selected =
    filtered.find((s) => s.id === state.selectedStationId) ||
    visible.find((s) => s.id === state.selectedStationId) ||
    filtered[0] ||
    visible[0];
  if (selected) state.selectedStationId = selected.id;

  main.innerHTML = `
    <div id="discoverKpiStrip" class="kpi-strip">${buildDiscoverKpisHtml(filtered)}</div>
    <div class="discover-grid">
      <div class="panel">
        <div class="panel-header">
          <h2 class="panel-title">Filter Stations (FR-01)</h2>
          <button id="resetFiltersBtn" class="btn-ghost-sm">Reset</button>
        </div>
        <div class="filters-box">
          <input id="fSearch" class="full" placeholder="Search name, locality, PIN (e.g. Khan Market, 110001)..." value="${escapeHtml(state.filters.search)}" />
          <select id="fConnector">
            <option value="ALL">All Connectors</option>
            ${ALL_CONNECTORS.map((c) => `<option value="${c}" ${state.filters.connector === c ? 'selected' : ''}>${c}</option>`).join('')}
          </select>
          <select id="fMinKw">
            <option value="0" ${state.filters.minKw == 0 ? 'selected' : ''}>Any Power (kW)</option>
            <option value="7.4" ${state.filters.minKw == 7.4 ? 'selected' : ''}>≥ 7.4 kW (AC Fast)</option>
            <option value="15" ${state.filters.minKw == 15 ? 'selected' : ''}>≥ 15 kW (DC-001+)</option>
            <option value="22" ${state.filters.minKw == 22 ? 'selected' : ''}>≥ 22 kW</option>
            <option value="30" ${state.filters.minKw == 30 ? 'selected' : ''}>≥ 30 kW (Fast DC)</option>
            <option value="50" ${state.filters.minKw == 50 ? 'selected' : ''}>≥ 50 kW (Rapid DC)</option>
            <option value="60" ${state.filters.minKw == 60 ? 'selected' : ''}>≥ 60 kW</option>
            <option value="120" ${state.filters.minKw == 120 ? 'selected' : ''}>120 kW (Ultra-Fast)</option>
          </select>
          <select id="fZone">
            <option value="ALL">All Delhi Zones</option>
            ${zones.map((z) => `<option value="${escapeHtml(z)}" ${state.filters.zone === z ? 'selected' : ''}>${escapeHtml(z)}</option>`).join('')}
          </select>
          <select id="fNetwork">
            <option value="ALL">All CPO Networks</option>
            ${networks.map((n) => `<option value="${escapeHtml(n)}" ${state.filters.network === n ? 'selected' : ''}>${escapeHtml(n)}</option>`).join('')}
          </select>
          <label style="display:flex;align-items:center;gap:6px;font-size:11.5px;color:var(--text-300);cursor:pointer;">
            <input type="checkbox" id="fAvailOnly" ${state.filters.onlyAvailable ? 'checked' : ''} /> Available now
          </label>
          <label style="display:flex;align-items:center;gap:6px;font-size:11.5px;color:var(--text-300);cursor:pointer;">
            <input type="checkbox" id="fCompatOnly" ${state.filters.compatibleOnly ? 'checked' : ''} /> Fits my EV
          </label>
        </div>
        <div id="discoverListContainer" class="station-list">${buildStationListHtml(filtered)}</div>
      </div>

      <div>
        <div class="panel" style="margin-bottom:10px;padding:10px 12px;">
          <div style="display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:8px;">
            <div class="mode-switch" style="padding:2px;">
              <button class="mode-btn ${state.mapViewMode === 'interactive' ? 'active' : ''}" data-mapmode="interactive" style="padding:5px 10px;font-size:11.5px;">Google Maps + Path (${filtered.length})</button>
              <button class="mode-btn ${state.mapViewMode === 'google' ? 'active' : ''}" data-mapmode="google" style="padding:5px 10px;font-size:11.5px;">Google Pin Embed</button>
            </div>
            <div style="display:flex;flex-wrap:wrap;align-items:center;gap:6px;">
              <select id="userOriginSelect" style="max-width:190px;padding:5px 8px;font-size:11.5px;" aria-label="Starting Location">
                ${DELHI_HUBS.map((h, i) => `<option value="${i}" ${state.userOrigin.hubIdx === i ? 'selected' : ''}>From: ${escapeHtml(h.name)}</option>`).join('')}
                ${state.userOrigin.hubIdx === -1 ? `<option value="-1" selected>From: My GPS Location</option>` : ''}
              </select>
              <button id="useGpsBtn" class="btn-ghost-sm" title="Use browser GPS as starting point">📍 My GPS</button>
              <label style="display:flex;align-items:center;gap:5px;font-size:11.5px;color:var(--text-300);cursor:pointer;">
                <input type="checkbox" id="showPathToggle" ${state.showPathToStation ? 'checked' : ''} /> Show Path
              </label>
            </div>
          </div>
          <div id="routePathStats" style="margin-top:8px;padding-top:8px;border-top:1px solid var(--border);display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:8px;font-size:12px;color:var(--text-300);"></div>
        </div>

        <div id="googleMapWrap" class="map-wrap ${state.mapViewMode === 'google' ? '' : 'hidden'}" style="height:520px;">
          <iframe
            id="googleMapIframe"
            title="Google Maps EV Station &amp; Driving Path"
            style="width:100%;height:100%;border:0;background:#0b1220;"
            loading="lazy"
            referrerpolicy="no-referrer-when-downgrade"
            allowfullscreen
          ></iframe>
        </div>
        <div id="delhiMapContainer" class="map-wrap ${state.mapViewMode === 'interactive' ? '' : 'hidden'}" style="height:520px;"></div>
      </div>

      <div id="discoverDetailContainer" class="panel detail-col">
        ${selected ? buildStationDetailHtml(selected) : '<div style="color:#94a3b8">Select a station on the map or list.</div>'}
      </div>
    </div>
  `;

  mapInstance = new DelhiInteractiveMap(document.getElementById('delhiMapContainer'), (sid) => {
    state.selectedStationId = sid;
    state.reservePortId = null;
    state.showCheckInForm = false;
    refreshLiveSections();
  });
  updateDiscoverMapSurface(filtered, selected);

  main.querySelectorAll('[data-mapmode]').forEach((btn) =>
    btn.addEventListener('click', () => {
      state.mapViewMode = btn.dataset.mapmode;
      renderAll();
    })
  );

  document.getElementById('userOriginSelect').addEventListener('change', (e) => {
    const idx = Number(e.target.value);
    if (idx >= 0 && DELHI_HUBS[idx]) {
      state.userOrigin = {
        lat: DELHI_HUBS[idx].lat,
        lng: DELHI_HUBS[idx].lng,
        label: DELHI_HUBS[idx].name,
        hubIdx: idx,
      };
      refreshLiveSections();
    }
  });

  document.getElementById('useGpsBtn').addEventListener('click', () => {
    if (!navigator.geolocation) {
      showToast('Geolocation not supported in this browser.', 'err');
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        state.userOrigin = {
          lat: Math.round(pos.coords.latitude * 100000) / 100000,
          lng: Math.round(pos.coords.longitude * 100000) / 100000,
          label: 'Your GPS Location',
          hubIdx: -1,
        };
        showToast('Updated starting point to your GPS coordinates!', 'ok');
        renderAll();
      },
      () => {
        showToast('GPS permission denied or unavailable; using selected Delhi hub.', 'info');
      },
      { timeout: 6000 }
    );
  });

  document.getElementById('showPathToggle').addEventListener('change', (e) => {
    state.showPathToStation = e.target.checked;
    const curSel = getFilteredStations().find((s) => s.id === state.selectedStationId) || selected;
    updateDiscoverMapSurface(getFilteredStations(), curSel);
  });

  const applyFilters = () => {
    state.filters.search = document.getElementById('fSearch').value;
    state.filters.connector = document.getElementById('fConnector').value;
    state.filters.minKw = Number(document.getElementById('fMinKw').value);
    state.filters.zone = document.getElementById('fZone').value;
    state.filters.network = document.getElementById('fNetwork').value;
    state.filters.onlyAvailable = document.getElementById('fAvailOnly').checked;
    state.filters.compatibleOnly = document.getElementById('fCompatOnly').checked;
    const nextFiltered = getFilteredStations();
    if (nextFiltered.length > 0 && !nextFiltered.some((s) => s.id === state.selectedStationId)) {
      state.selectedStationId = nextFiltered[0].id;
    }
    refreshLiveSections();
  };

  ['fSearch', 'fConnector', 'fMinKw', 'fZone', 'fNetwork', 'fAvailOnly', 'fCompatOnly'].forEach((id) => {
    document.getElementById(id).addEventListener(id === 'fSearch' ? 'input' : 'change', applyFilters);
  });

  document.getElementById('resetFiltersBtn').addEventListener('click', () => {
    state.filters = { search: '', connector: 'ALL', minKw: 0, zone: 'ALL', network: 'ALL', onlyAvailable: false, only247: false, compatibleOnly: false };
    renderAll();
  });

  bindStationListClicks(document.getElementById('discoverListContainer'));
  if (selected) bindStationDetailEvents(selected);
}

function bindStationListClicks(listEl) {
  listEl.querySelectorAll('[data-sid]').forEach((card) => {
    card.addEventListener('click', () => {
      state.selectedStationId = card.dataset.sid;
      state.reservePortId = null;
      state.showCheckInForm = false;
      refreshLiveSections();
    });
  });
}

function bindStationDetailEvents(st) {
  const wrap = document.getElementById('discoverDetailContainer');
  if (!wrap) return;

  wrap.querySelectorAll('[data-open-reserve]').forEach((btn) =>
    btn.addEventListener('click', () => {
      state.reservePortId = state.reservePortId === btn.dataset.openReserve ? null : btn.dataset.openReserve;
      wrap.innerHTML = buildStationDetailHtml(st);
      bindStationDetailEvents(st);
    })
  );

  wrap.querySelectorAll('[data-res-mins]').forEach((btn) =>
    btn.addEventListener('click', () => {
      state.reserveDuration = Number(btn.dataset.resMins);
      wrap.innerHTML = buildStationDetailHtml(st);
      bindStationDetailEvents(st);
    })
  );

  const paySel = wrap.querySelector('#reservePaySelect');
  if (paySel) {
    paySel.addEventListener('change', () => {
      state.reservePayMethod = paySel.value;
    });
  }

  wrap.querySelectorAll('[data-confirm-reserve]').forEach((btn) =>
    btn.addEventListener('click', async () => {
      try {
        const res = await apiPost('/api/reserve', {
          stationId: st.id,
          portId: btn.dataset.confirmReserve,
          durationMinutes: state.reserveDuration,
          paymentMethod: state.reservePayMethod,
        });
        state.reservePortId = null;
        showToast(res.message, 'ok');
        await fetchServerState(true);
      } catch (e) {
        showToast(e.message, 'err');
      }
    })
  );

  wrap.querySelectorAll('[data-cancel-res]').forEach((btn) =>
    btn.addEventListener('click', async () => {
      await apiPost('/api/cancel-reservation', { reservationId: btn.dataset.cancelRes });
      showToast('Reservation cancelled and port released.', 'info');
      await fetchServerState(true);
    })
  );

  wrap.querySelectorAll('[data-start-port]').forEach((btn) =>
    btn.addEventListener('click', () => {
      const port = st.ports.find((p) => p.id === btn.dataset.startPort);
      if (!port) return;
      const vehicle = getVehicle();
      const speedKw = Math.min(port.powerKw, vehicle.maxAcceptKw);
      const rate = estimateCost(st, 1, 'standard').effectiveRate;
      state.activeSession = {
        id: `SES-${Math.floor(10000 + Math.random() * 90000)}`,
        stationId: st.id,
        stationName: st.name,
        locality: st.locality,
        networkGroup: st.networkGroup,
        portId: port.id,
        connector: port.connector,
        vehicleName: vehicle.name,
        startSoc: 24,
        currentSoc: 24,
        targetSoc: 85,
        batteryKwh: vehicle.batteryKwh,
        kwhDelivered: 0,
        nominalKw: speedKw,
        currentKw: speedKw,
        ratePerKwh: rate,
        elapsedSeconds: 0,
        status: 'Charging',
        curve: [{ label: '0s', y: speedKw }],
      };
      state.driverTab = 'session';
      showToast(`Live session started at ${st.name} (${speedKw} kW)`, 'ok');
      renderAll();
    })
  );

  const slider = wrap.querySelector('#estKwhSlider');
  if (slider) {
    slider.addEventListener('input', () => {
      state.estimator.kwh = Number(slider.value);
      wrap.innerHTML = buildStationDetailHtml(st);
      bindStationDetailEvents(st);
    });
  }

  wrap.querySelectorAll('[data-est-period]').forEach((btn) =>
    btn.addEventListener('click', () => {
      state.estimator.period = btn.dataset.estPeriod;
      wrap.innerHTML = buildStationDetailHtml(st);
      bindStationDetailEvents(st);
    })
  );

  const toggleCi = wrap.querySelector('#toggleCheckInBtn');
  if (toggleCi) {
    toggleCi.addEventListener('click', () => {
      state.showCheckInForm = !state.showCheckInForm;
      wrap.innerHTML = buildStationDetailHtml(st);
      bindStationDetailEvents(st);
    });
  }

  const ciForm = wrap.querySelector('#checkInForm');
  if (ciForm) {
    const ciOutcome = wrap.querySelector('#ciOutcome');
    const ciIssueTag = wrap.querySelector('#ciIssueTag');
    ciOutcome.addEventListener('change', () => {
      ciIssueTag.classList.toggle('hidden', ciOutcome.value !== 'Issue Reported');
    });
    const photoInput = wrap.querySelector('#ciPhotoInput');
    photoInput.addEventListener('change', (e) => {
      const file = e.target.files?.[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = () => {
        state.checkInPhotoUrl = reader.result;
        wrap.innerHTML = buildStationDetailHtml(st);
        bindStationDetailEvents(st);
      };
      reader.readAsDataURL(file);
    });
    ciForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      const outcome = ciOutcome.value;
      const res = await apiPost('/api/checkin', {
        stationId: st.id,
        driverName: wrap.querySelector('#ciName').value,
        vehicleName: getVehicle().name,
        outcome,
        issueTag: outcome === 'Issue Reported' ? ciIssueTag.value : null,
        note: wrap.querySelector('#ciNote').value,
        photoDataUrl: state.checkInPhotoUrl,
      });
      state.showCheckInForm = false;
      state.checkInPhotoUrl = null;
      showToast(
        res.ticketCreated
          ? `Issue reported! Station removed from customer view until Ticket ${res.ticketCreated.id} is resolved.`
          : 'Check-in published! 48h Station Health Score updated.',
        'ok'
      );
      await fetchServerState(true);
    });
  }
}

/* FR-03 Trip & Range Planner */
function renderTripView(main) {
  const vehicle = getVehicle();
  const origin = DELHI_HUBS[state.trip.originIdx];
  const dest = DELHI_HUBS[state.trip.destIdx];
  const plan = planTripRoute(
    getVisibleStations(),
    origin,
    dest,
    state.trip.batteryPct,
    vehicle,
    state.trip.terrainFactor,
    state.trip.bufferPct,
    state.trip.roundTrip
  );

  main.innerHTML = `
    <div class="grid-2">
      <div class="panel">
        <div class="panel-header">
          <h2 class="panel-title">Trip &amp; Range Planner (FR-03)</h2>
          <span class="pill pill-sky">${escapeHtml(vehicle.name)}</span>
        </div>
        <div style="display:grid;grid-template-columns:1fr 1fr;gap:10px;">
          <div>
            <label style="font-size:11px;color:var(--text-400);">Origin Locality</label>
            <select id="tripOrigin" style="width:100%;margin-top:4px;">
              ${DELHI_HUBS.map((h, i) => `<option value="${i}" ${i === state.trip.originIdx ? 'selected' : ''}>${escapeHtml(h.name)}</option>`).join('')}
            </select>
          </div>
          <div>
            <label style="font-size:11px;color:var(--text-400);">Destination Locality</label>
            <select id="tripDest" style="width:100%;margin-top:4px;">
              ${DELHI_HUBS.map((h, i) => `<option value="${i}" ${i === state.trip.destIdx ? 'selected' : ''}>${escapeHtml(h.name)}</option>`).join('')}
            </select>
          </div>
          <div>
            <label style="font-size:11px;color:var(--text-400);">Current Battery SoC: <strong style="color:#10b981">${state.trip.batteryPct}%</strong></label>
            <input id="tripBattery" type="range" min="10" max="100" value="${state.trip.batteryPct}" style="width:100%;padding:0;margin-top:6px;accent-color:#10b981;" />
          </div>
          <div>
            <label style="font-size:11px;color:var(--text-400);">Terrain / Traffic Profile</label>
            <select id="tripTerrain" style="width:100%;margin-top:4px;">
              <option value="1.0" ${state.trip.terrainFactor === 1.0 ? 'selected' : ''}>Flat Urban (1.0x)</option>
              <option value="1.15" ${state.trip.terrainFactor === 1.15 ? 'selected' : ''}>Ring Road Flyovers + AC (1.15x)</option>
              <option value="1.3" ${state.trip.terrainFactor === 1.3 ? 'selected' : ''}>Heavy Peak Congestion / Express (1.30x)</option>
            </select>
          </div>
          <div>
            <label style="font-size:11px;color:var(--text-400);">Minimum Safety Buffer SoC</label>
            <select id="tripBuffer" style="width:100%;margin-top:4px;">
              <option value="10" ${state.trip.bufferPct === 10 ? 'selected' : ''}>10% Buffer</option>
              <option value="15" ${state.trip.bufferPct === 15 ? 'selected' : ''}>15% Buffer (Recommended)</option>
              <option value="20" ${state.trip.bufferPct === 20 ? 'selected' : ''}>20% Conservative Buffer</option>
            </select>
          </div>
          <label style="display:flex;align-items:center;gap:8px;margin-top:18px;font-size:12px;cursor:pointer;">
            <input type="checkbox" id="tripRoundTrip" ${state.trip.roundTrip ? 'checked' : ''} /> Include Return Trip
          </label>
        </div>

        <div class="section-box" style="margin-top:14px;">
          <div style="display:flex;justify-content:space-between;align-items:center;">
            <div>
              <div style="font-size:12px;color:var(--text-400);">Trip Distance (${state.trip.roundTrip ? 'Round-Trip' : 'One-Way'})</div>
              <div style="font-size:20px;font-weight:700;">${plan.totalKm} km <span style="font-size:12px;color:var(--text-400)">• Safe Usable Range: ${plan.safeUsableKm} km</span></div>
            </div>
            <span class="pill ${plan.needsStop ? 'pill-amber' : 'pill-emerald'}">
              ${plan.needsStop ? 'Charging Stop Required' : `Direct Possible (${plan.arrivalWithoutChargePct}% at arrival)`}
            </span>
          </div>
        </div>

        <h3 class="panel-title" style="margin:14px 0 8px;">Optimal Compatible Charging Stops</h3>
        <div style="display:grid;gap:8px;">
          ${plan.recommended
            .map(
              (rec, idx) => `
              <div class="station-card" style="cursor:default;">
                <div class="station-card-top">
                  <div>
                    <div class="station-name">#${idx + 1} ${escapeHtml(rec.station.name)}</div>
                    <div class="station-meta">${escapeHtml(rec.station.locality)} • ${rec.dOrigin} km from origin • Detour +${rec.detourKm} km</div>
                  </div>
                  <span class="pill pill-emerald">Health ${rec.health}/100</span>
                </div>
                <div style="display:flex;flex-wrap:wrap;gap:6px;margin-top:8px;font-size:11.5px;">
                  <span class="pill pill-sky">Arrive ${rec.arriveSoc}% → Charge to ${rec.targetSoc}%</span>
                  <span class="pill pill-slate">${rec.kwhNeeded} kWh @ ${rec.chargeSpeed} kW (~${rec.estMinutes} min)</span>
                  <span class="pill pill-slate">Est. ₹${rec.estCost.toFixed(0)}</span>
                </div>
                <div style="margin-top:8px;">
                  <button class="btn-ghost-sm" data-trip-open="${rec.station.id}">Inspect &amp; Reserve Stop</button>
                </div>
              </div>`
            )
            .join('')}
        </div>
      </div>

      <div class="panel">
        <div class="panel-header">
          <h2 class="panel-title">Delhi Route &amp; Corridor Map</h2>
          <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
            <span class="pill pill-sky">${escapeHtml(origin.name)} → ${escapeHtml(dest.name)}</span>
            <a
              href="https://www.google.com/maps/dir/?api=1&origin=${origin.lat},${origin.lng}&destination=${dest.lat},${dest.lng}${plan.recommended[0] ? `&waypoints=${plan.recommended[0].station.lat},${plan.recommended[0].station.lng}` : ''}&travelmode=driving"
              target="_blank"
              rel="noreferrer"
              class="btn-sky"
              style="padding:4px 10px;font-size:11.5px;text-decoration:none;"
            >Open in Google Maps ↗</a>
          </div>
        </div>
        <div id="tripMapContainer" class="map-wrap" style="height:560px;"></div>
      </div>
    </div>
  `;

  const recIds = plan.recommended.map((r) => r.station.id);
  tripMapInstance = new DelhiInteractiveMap(document.getElementById('tripMapContainer'), (sid) => {
    state.selectedStationId = sid;
    state.driverTab = 'discover';
    renderAll();
  });
  tripMapInstance.update({
    stations: getVisibleStations(),
    selectedId: recIds[0] || null,
    originPoint: { lat: origin.lat, lng: origin.lng, label: 'Start' },
    routeLine: plan.polyline,
    highlightIds: recIds,
  });

  ['tripOrigin', 'tripDest', 'tripBattery', 'tripTerrain', 'tripBuffer', 'tripRoundTrip'].forEach((id) => {
    document.getElementById(id).addEventListener(id === 'tripBattery' ? 'input' : 'change', () => {
      state.trip.originIdx = Number(document.getElementById('tripOrigin').value);
      state.trip.destIdx = Number(document.getElementById('tripDest').value);
      state.trip.batteryPct = Number(document.getElementById('tripBattery').value);
      state.trip.terrainFactor = Number(document.getElementById('tripTerrain').value);
      state.trip.bufferPct = Number(document.getElementById('tripBuffer').value);
      state.trip.roundTrip = document.getElementById('tripRoundTrip').checked;
      renderAll();
    });
  });

  main.querySelectorAll('[data-trip-open]').forEach((b) =>
    b.addEventListener('click', () => {
      state.selectedStationId = b.dataset.tripOpen;
      state.driverTab = 'discover';
      renderAll();
    })
  );
}

/* FR-06, FR-07, FR-18 Live Session & Unified Pay */
function buildLiveSessionCardHtml() {
  const s = state.activeSession;
  if (!s) {
    const quickSt = getVisibleStations().find((st) => st.ports.some((p) => p.status === 'Available')) || getVisibleStations()[0];
    return `
      <div style="text-align:center;padding:24px 12px;">
        <div style="font-size:15px;font-weight:700;">No Active Charging Session</div>
        <div style="font-size:12.5px;color:var(--text-400);margin-top:4px;">Pick any Available port in Discover &amp; Map, or launch a live test session right now.</div>
        ${
          quickSt
            ? `<button id="quickStartDemoSession" class="btn-primary" style="margin-top:14px;">Start Live Session at ${escapeHtml(quickSt.name)}</button>`
            : ''
        }
      </div>
    `;
  }
  const runningTotal = Math.max(15, Math.round((s.kwhDelivered * s.ratePerKwh + 15) * 1.18 * 100) / 100);
  const mins = Math.floor(s.elapsedSeconds / 60);
  const secs = s.elapsedSeconds % 60;
  return `
    <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:10px;">
      <div>
        <span class="pill pill-emerald">${s.status} • ${s.id}</span>
        <h3 style="margin:6px 0 2px;font-size:16px;">${escapeHtml(s.stationName)}</h3>
        <div style="font-size:12px;color:var(--text-400);">${escapeHtml(s.vehicleName)} • ${escapeHtml(s.connector)} (${s.portId})</div>
      </div>
      <div style="text-align:right;">
        <div style="font-size:26px;font-weight:800;color:#10b981;">${s.currentSoc.toFixed(1)}%</div>
        <div style="font-size:11px;color:var(--text-400);">Target ${s.targetSoc}%</div>
      </div>
    </div>

    <div class="progress-track" style="margin:12px 0;">
      <div class="progress-fill" style="width:${Math.min(100, s.currentSoc)}%"></div>
    </div>

    <div class="grid-3" style="margin-bottom:12px;">
      <div class="kpi-card">
        <div class="kpi-label">Energy Gained</div>
        <div class="kpi-val">${s.kwhDelivered.toFixed(2)} <span style="font-size:12px">kWh</span></div>
        <div class="kpi-sub">+${(s.currentSoc - s.startSoc).toFixed(1)}% SoC added</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label">Charging Speed</div>
        <div class="kpi-val" style="color:#38bdf8">${s.currentKw.toFixed(1)} <span style="font-size:12px">kW</span></div>
        <div class="kpi-sub">Elapsed ${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label">Running Bill (incl. GST)</div>
        <div class="kpi-val" style="color:#10b981">₹${runningTotal.toFixed(2)}</div>
        <div class="kpi-sub">@ ₹${s.ratePerKwh}/kWh</div>
      </div>
    </div>

    <div class="section-box" style="margin-bottom:12px;">
      ${renderSvgChart(s.curve, { title: 'Live Charging Power Curve (kW)', unit: 'kW', color: '#10b981', maxY: Math.max(15, s.nominalKw + 10) })}
    </div>

    <!-- FR-18 Targeted Marketing & In-Vehicle Infotainment Upselling -->
    <div class="section-box" style="border-color:rgba(56,189,248,0.35);background:rgba(56,189,248,0.06);margin-bottom:12px;">
      <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;">
        <strong style="font-size:12.5px;color:#7dd3fc;">🚘 In-Vehicle Infotainment Offer (FR-18)</strong>
        <label style="font-size:11px;color:var(--text-300);cursor:pointer;">
          <input type="checkbox" id="promoConsentToggle" ${state.server.promoConsent ? 'checked' : ''} /> Promo Consent
        </label>
      </div>
      ${
        state.server.promoConsent
          ? `<div style="margin-top:6px;font-size:12px;color:var(--text-200);">
              While plugged in at <strong>${escapeHtml(s.locality)}</strong>: Enjoy <strong>20% off</strong> specialty coffee nearby &amp; book a complimentary 15-point EV battery health check at your nearest ${escapeHtml(s.vehicleName.split(' ')[0])} dealer!
            </div>`
          : `<div style="margin-top:6px;font-size:11.5px;color:var(--text-400);">Promotional offers &amp; dealer alerts paused per driver privacy preference (NFR-06).</div>`
      }
    </div>

    <div style="display:flex;flex-wrap:wrap;gap:8px;align-items:center;justify-content:space-between;">
      <select id="sessionPaySelect" style="flex:1;min-width:190px;">
        <option value="UPI" ${state.sessionPayMethod === 'UPI' ? 'selected' : ''}>Unified Pay: UPI (GPay / PhonePe / BHIM)</option>
        <option value="Digital Wallet" ${state.sessionPayMethod === 'Digital Wallet' ? 'selected' : ''}>Unified Pay: EV Wallet (₹${state.server.walletBalanceInr.toFixed(0)})</option>
        <option value="Credit / Debit Card" ${state.sessionPayMethod === 'Credit / Debit Card' ? 'selected' : ''}>Unified Pay: Credit / Debit Card</option>
      </select>
      <button id="stopAndPayBtn" class="btn-primary">Stop &amp; Pay ₹${runningTotal.toFixed(2)}</button>
    </div>
  `;
}

function bindLiveSessionEvents() {
  const quickBtn = document.getElementById('quickStartDemoSession');
  if (quickBtn) {
    quickBtn.addEventListener('click', () => {
      const st = getVisibleStations().find((x) => x.ports.some((p) => p.status === 'Available')) || getVisibleStations()[0];
      const port = st.ports.find((p) => p.status === 'Available') || st.ports[0];
      const v = getVehicle();
      const kw = Math.min(port.powerKw, v.maxAcceptKw);
      state.activeSession = {
        id: `SES-${Math.floor(10000 + Math.random() * 90000)}`,
        stationId: st.id,
        stationName: st.name,
        locality: st.locality,
        networkGroup: st.networkGroup,
        portId: port.id,
        connector: port.connector,
        vehicleName: v.name,
        startSoc: 24,
        currentSoc: 24,
        targetSoc: 85,
        batteryKwh: v.batteryKwh,
        kwhDelivered: 0,
        nominalKw: kw,
        currentKw: kw,
        ratePerKwh: estimateCost(st, 1, 'standard').effectiveRate,
        elapsedSeconds: 0,
        status: 'Charging',
        curve: [{ label: '0s', y: kw }],
      };
      renderAll();
    });
  }

  const paySel = document.getElementById('sessionPaySelect');
  if (paySel) {
    paySel.addEventListener('change', () => {
      state.sessionPayMethod = paySel.value;
    });
  }

  const promoToggle = document.getElementById('promoConsentToggle');
  if (promoToggle) {
    promoToggle.addEventListener('change', async () => {
      await apiPost('/api/promo-consent', { value: promoToggle.checked });
      await fetchServerState(true);
    });
  }

  const stopBtn = document.getElementById('stopAndPayBtn');
  if (stopBtn) {
    stopBtn.addEventListener('click', async () => {
      const s = state.activeSession;
      if (!s) return;
      const total = Math.max(15, Math.round((s.kwhDelivered * s.ratePerKwh + 15) * 1.18 * 100) / 100);
      try {
        await apiPost('/api/session/pay', {
          stationId: s.stationId,
          portId: s.portId,
          description: `Session ${s.id} (${s.kwhDelivered.toFixed(2)} kWh @ ₹${s.ratePerKwh}/kWh)`,
          stationName: s.stationName,
          networkGroup: s.networkGroup,
          amountInr: total,
          method: state.sessionPayMethod,
        });
        state.activeSession = null;
        showToast(`Payment of ₹${total.toFixed(2)} confirmed via ${state.sessionPayMethod}!`, 'ok');
        await fetchServerState(true);
      } catch (e) {
        showToast(e.message, 'err');
      }
    });
  }
}

function renderSessionPayView(main) {
  main.innerHTML = `
    <div class="grid-2">
      <div class="panel">
        <div class="panel-header">
          <h2 class="panel-title">Live Charging Session Monitor (FR-06)</h2>
          <span class="pill pill-sky">OCPP Real-Time</span>
        </div>
        <div id="liveSessionCard">${buildLiveSessionCardHtml()}</div>
      </div>

      <div class="panel">
        <div class="panel-header">
          <h2 class="panel-title">Unified In-App Wallet &amp; Payment Ledger (FR-07)</h2>
          <button id="topUpWalletBtn" class="btn-sky">+ Top Up ₹500</button>
        </div>
        <div class="kpi-strip" style="margin-bottom:12px;">
          <div class="kpi-card">
            <div class="kpi-label">EV Wallet Balance</div>
            <div class="kpi-val" style="color:#10b981">₹${state.server.walletBalanceInr.toFixed(2)}</div>
            <div class="kpi-sub">Cross-network OCPI settlement</div>
          </div>
          <div class="kpi-card">
            <div class="kpi-label">Active Reservations</div>
            <div class="kpi-val">${state.server.reservations.filter((r) => r.status === 'Active').length}</div>
            <div class="kpi-sub">15–30 min slot holds</div>
          </div>
        </div>
        <div class="table-wrap">
          <table>
            <thead>
              <tr><th>ID</th><th>Description</th><th>Network</th><th>Method</th><th>Amount</th><th>Status</th></tr>
            </thead>
            <tbody>
              ${state.server.transactions
                .map(
                  (t) => `
                  <tr>
                    <td class="mono">${escapeHtml(t.id)}</td>
                    <td><div>${escapeHtml(t.description)}</div><div style="font-size:10.5px;color:var(--text-400)">${escapeHtml(t.stationName)}</div></td>
                    <td>${escapeHtml(t.networkGroup)}</td>
                    <td>${escapeHtml(t.method)}</td>
                    <td class="mono">₹${t.amountInr.toFixed(2)}</td>
                    <td><span class="pill pill-emerald">${escapeHtml(t.status)}</span></td>
                  </tr>`
                )
                .join('')}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  `;
  bindLiveSessionEvents();
  document.getElementById('topUpWalletBtn').addEventListener('click', async () => {
    await apiPost('/api/wallet/topup', { amountInr: 500 });
    showToast('Added ₹500 to Unified EV Wallet.', 'ok');
    await fetchServerState(true);
  });
}

/* FR-10 Smart Off-Peak Scheduler */
function renderScheduleView(main) {
  const vehicle = getVehicle();
  const publicStations = getVisibleStations().slice(0, 40);
  main.innerHTML = `
    <div class="grid-2">
      <div class="panel">
        <div class="panel-header">
          <h2 class="panel-title">Smart Off-Peak Charging Scheduler (FR-10)</h2>
          <span class="pill pill-emerald">Delhi ToD Off-Peak Savings</span>
        </div>
        <form id="scheduleForm" style="display:grid;gap:10px;">
          <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;">
            <div>
              <label style="font-size:11px;color:var(--text-400);">Charging Location</label>
              <select id="schType" style="width:100%;margin-top:4px;">
                <option value="Home Charger">Home Wallbox (₹6.5/kWh Off-Peak)</option>
                <option value="Public Station">Public Off-Peak Station (₹11/kWh)</option>
              </select>
            </div>
            <div>
              <label style="font-size:11px;color:var(--text-400);">Target SoC (%)</label>
              <input id="schSoc" type="number" min="50" max="100" value="90" style="width:100%;margin-top:4px;" />
            </div>
          </div>
          <div id="schPublicWrap" class="hidden">
            <label style="font-size:11px;color:var(--text-400);">Public Station</label>
            <select id="schStation" style="width:100%;margin-top:4px;">
              ${publicStations.map((s) => `<option value="${s.id}">${escapeHtml(s.name)}</option>`).join('')}
            </select>
          </div>
          <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;">
            <div>
              <label style="font-size:11px;color:var(--text-400);">Start Window (Off-Peak)</label>
              <input id="schStart" type="time" value="23:30" style="width:100%;margin-top:4px;" />
            </div>
            <div>
              <label style="font-size:11px;color:var(--text-400);">End Window</label>
              <input id="schEnd" type="time" value="05:30" style="width:100%;margin-top:4px;" />
            </div>
          </div>
          <button type="submit" class="btn-primary">Create Smart Schedule for ${escapeHtml(vehicle.name.split(' ')[0])}</button>
        </form>
      </div>

      <div class="panel">
        <div class="panel-header">
          <h2 class="panel-title">Scheduled Windows &amp; Conflict Check</h2>
        </div>
        <div style="display:grid;gap:8px;">
          ${state.server.schedules
            .map(
              (s) => `
              <div class="station-card" style="cursor:default;">
                <div class="station-card-top">
                  <div>
                    <div class="station-name">${escapeHtml(s.stationName)}</div>
                    <div class="station-meta">${escapeHtml(s.type)} • ${s.startHour} – ${s.endHour} • Target ${s.targetSoc}%</div>
                  </div>
                  <span class="pill ${s.status === 'Scheduled' ? 'pill-emerald' : 'pill-rose'}">${escapeHtml(s.status)}</span>
                </div>
                <div style="margin-top:6px;font-size:11.5px;color:var(--text-300);">
                  Off-Peak Rate: ₹${s.offPeakRate}/kWh • Est. Savings vs Peak: <strong style="color:#10b981">₹${s.estimatedSavingsInr}</strong>
                  ${s.conflictReason ? `<div style="color:#fda4af;margin-top:3px;">⚠ ${escapeHtml(s.conflictReason)}</div>` : ''}
                </div>
              </div>`
            )
            .join('')}
        </div>
      </div>
    </div>
  `;

  const schType = document.getElementById('schType');
  const pubWrap = document.getElementById('schPublicWrap');
  schType.addEventListener('change', () => {
    pubWrap.classList.toggle('hidden', schType.value !== 'Public Station');
  });

  document.getElementById('scheduleForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const isPub = schType.value === 'Public Station';
    const stId = isPub ? document.getElementById('schStation').value : null;
    const stObj = isPub ? publicStations.find((x) => x.id === stId) : null;
    const res = await apiPost('/api/schedule', {
      type: schType.value,
      stationId: stId,
      stationName: stObj ? stObj.name : 'Home Wallbox 7.4 kW (Delhi ToD Off-Peak)',
      vehicleName: vehicle.name,
      batteryKwh: vehicle.batteryKwh,
      startHour: document.getElementById('schStart').value,
      endHour: document.getElementById('schEnd').value,
      targetSoc: Number(document.getElementById('schSoc').value),
    });
    showToast(
      res.schedule.status === 'Conflict Detected'
        ? `Schedule added with conflict alert: ${res.schedule.conflictReason}`
        : `Off-peak schedule confirmed! Est. savings ₹${res.schedule.estimatedSavingsInr}.`,
      res.schedule.status === 'Conflict Detected' ? 'err' : 'ok'
    );
    await fetchServerState(true);
  });
}

/* FR-11 OCPP Remote Telemetry & Diagnostics */
function renderOcppView(main) {
  const stations = state.server.stations;
  const st = stations.find((s) => s.id === state.opSelectedStationId) || stations[0];
  const faulted = stations.filter((s) => s.telemetry.errorCode !== 'NoError');

  main.innerHTML = `
    <div class="kpi-strip">
      <div class="kpi-card"><div class="kpi-label">Monitored OCPP Nodes</div><div class="kpi-val">${stations.length}</div><div class="kpi-sub">OCPP 1.6J &amp; 2.0.1</div></div>
      <div class="kpi-card"><div class="kpi-label">Active Fault Codes</div><div class="kpi-val" style="color:#f43f5e">${faulted.length}</div><div class="kpi-sub">ConnectorLock / GroundFailure</div></div>
      <div class="kpi-card"><div class="kpi-label">Selected Voltage</div><div class="kpi-val" style="color:#38bdf8">${st.telemetry.voltageV} V</div><div class="kpi-sub">Current ${st.telemetry.currentA} A • ${st.telemetry.temperatureC}°C</div></div>
      <div class="kpi-card"><div class="kpi-label">Transformer Load</div><div class="kpi-val" style="color:${st.telemetry.transformerLoadPct > 80 ? '#f59e0b' : '#10b981'}">${st.telemetry.transformerLoadPct}%</div><div class="kpi-sub">${escapeHtml(st.zone)}</div></div>
    </div>

    <div class="grid-2">
      <div class="panel">
        <div class="panel-header">
          <h2 class="panel-title">Remote Charger Telemetry &amp; Commands (FR-11)</h2>
          <select id="ocppStationSel" style="max-width:250px;">
            ${stations.map((s) => `<option value="${s.id}" ${s.id === st.id ? 'selected' : ''}>${escapeHtml(s.id)} — ${escapeHtml(s.name)}</option>`).join('')}
          </select>
        </div>

        <div class="section-box">
          <div style="display:flex;justify-content:space-between;align-items:center;">
            <strong>${escapeHtml(st.name)}</strong>
            <span class="pill ${st.telemetry.errorCode === 'NoError' ? 'pill-emerald' : 'pill-rose'} mono">${escapeHtml(st.telemetry.errorCode)}</span>
          </div>
          <div style="margin-top:8px;font-size:12px;color:var(--text-300);">
            Protocol: <strong>${st.telemetry.ocppProtocol}</strong> • Voltage: <strong>${st.telemetry.voltageV}V</strong> • Current: <strong>${st.telemetry.currentA}A</strong> • Thermal: <strong>${st.telemetry.temperatureC}°C</strong>
          </div>
          <div style="display:flex;flex-wrap:wrap;gap:8px;margin-top:12px;">
            <button class="btn-primary" data-ocpp-cmd="SoftReset">Send SoftReset.req</button>
            <button class="btn-sky" data-ocpp-cmd="UnlockConnector">Send UnlockConnector.req</button>
            <button class="btn-ghost-sm" data-ocpp-cmd="ClearDiagnostics">Clear Error &amp; Restore Ports</button>
          </div>
        </div>

        <h3 class="panel-title" style="margin:14px 0 8px;">Recent OCPP Command Log</h3>
        <div style="display:grid;gap:6px;">
          ${state.server.ocppLogs
            .slice(0, 6)
            .map(
              (l) => `
              <div style="padding:8px 10px;border-radius:9px;background:var(--bg-950);border:1px solid var(--border);font-size:11.5px;display:flex;justify-content:space-between;gap:8px;">
                <div><strong class="mono">${escapeHtml(l.command)}</strong> • ${escapeHtml(l.stationName)}</div>
                <span style="color:#6ee7b7">${escapeHtml(l.result)}</span>
              </div>`
            )
            .join('')}
        </div>
      </div>

      <div class="panel">
        <div class="panel-header">
          <h2 class="panel-title">Chargers Reporting Diagnostic Faults</h2>
          <span class="pill pill-rose">${faulted.length} Nodes</span>
        </div>
        <div class="table-wrap" style="max-height:460px;overflow-y:auto;">
          <table>
            <thead><tr><th>Station</th><th>Voltage / Temp</th><th>Error Code</th><th>Action</th></tr></thead>
            <tbody>
              ${faulted
                .slice(0, 25)
                .map(
                  (f) => `
                  <tr>
                    <td><strong>${escapeHtml(f.name)}</strong><div style="font-size:10.5px;color:var(--text-400)">${escapeHtml(f.zone)}</div></td>
                    <td class="mono">${f.telemetry.voltageV}V / ${f.telemetry.temperatureC}°C</td>
                    <td><span class="pill pill-rose mono">${escapeHtml(f.telemetry.errorCode)}</span></td>
                    <td><button class="btn-ghost-sm" data-inspect-ocpp="${f.id}">Select</button></td>
                  </tr>`
                )
                .join('')}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  `;

  document.getElementById('ocppStationSel').addEventListener('change', (e) => {
    state.opSelectedStationId = e.target.value;
    renderAll();
  });

  main.querySelectorAll('[data-inspect-ocpp]').forEach((b) =>
    b.addEventListener('click', () => {
      state.opSelectedStationId = b.dataset.inspectOcpp;
      renderAll();
    })
  );

  main.querySelectorAll('[data-ocpp-cmd]').forEach((b) =>
    b.addEventListener('click', async () => {
      const cmd = b.dataset.ocppCmd;
      const res = await apiPost('/api/ocpp-command', { stationId: st.id, command: cmd });
      showToast(`${cmd} -> ${res.log.result}`, 'ok');
      await fetchServerState(true);
    })
  );
}

/* FR-13 Dynamic Pricing & Load Balancing */
function renderPricingLoadView(main) {
  const zones = [...new Set(state.server.stations.map((s) => s.zone))];
  const zoneStats = zones.map((z) => {
    const list = state.server.stations.filter((s) => s.zone === z);
    const avgLoad = Math.round(list.reduce((acc, s) => acc + s.telemetry.transformerLoadPct, 0) / list.length);
    return { zone: z, count: list.length, avgLoad };
  });

  main.innerHTML = `
    <div class="grid-2">
      <div class="panel">
        <div class="panel-header">
          <h2 class="panel-title">Zone Transformer Load Balancing (FR-13)</h2>
          <label style="font-size:11.5px;color:var(--text-300);cursor:pointer;">
            <input type="checkbox" id="autoApproveTariffChk" ${state.autoApproveTariff ? 'checked' : ''} /> Auto-Adjust Peak Tariffs
          </label>
        </div>
        <div style="display:grid;gap:10px;">
          ${zoneStats
            .map(
              (zs) => `
              <div>
                <div style="display:flex;justify-content:space-between;font-size:12px;margin-bottom:4px;">
                  <span>${escapeHtml(zs.zone)} <span style="color:var(--text-500)">(${zs.count} stations)</span></span>
                  <span class="mono" style="color:${zs.avgLoad > 75 ? '#f59e0b' : '#10b981'}">${zs.avgLoad}% Load</span>
                </div>
                <div class="progress-track">
                  <div class="progress-fill" style="width:${zs.avgLoad}%;background:${zs.avgLoad > 75 ? '#f59e0b' : '#10b981'}"></div>
                </div>
              </div>`
            )
            .join('')}
        </div>
      </div>

      <div class="panel">
        <div class="panel-header">
          <h2 class="panel-title">Station Dynamic Tariff Controls</h2>
          <span class="pill pill-sky">Live Sync to Driver Estimates</span>
        </div>
        <div class="table-wrap" style="max-height:500px;overflow-y:auto;">
          <table>
            <thead><tr><th>Station</th><th>Load</th><th>CSV Base</th><th>Adjustment</th></tr></thead>
            <tbody>
              ${state.server.stations
                .slice(0, 22)
                .map(
                  (s) => `
                  <tr>
                    <td><strong>${escapeHtml(s.name)}</strong><div style="font-size:10.5px;color:var(--text-400)">${escapeHtml(s.locality)}</div></td>
                    <td class="mono">${s.telemetry.transformerLoadPct}%</td>
                    <td class="mono">₹${s.tariffMin}–₹${s.tariffMax}</td>
                    <td>
                      <div style="display:flex;align-items:center;gap:6px;">
                        <button class="btn-ghost-sm" data-tariff-st="${s.id}" data-delta="-2">−₹2</button>
                        <span class="mono" style="min-width:42px;text-align:center;">${s.dynamicTariffAdjustment > 0 ? '+' : ''}₹${s.dynamicTariffAdjustment || 0}</span>
                        <button class="btn-ghost-sm" data-tariff-st="${s.id}" data-delta="2">+₹2</button>
                      </div>
                    </td>
                  </tr>`
                )
                .join('')}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  `;

  document.getElementById('autoApproveTariffChk').addEventListener('change', (e) => {
    state.autoApproveTariff = e.target.checked;
    showToast(e.target.checked ? 'Automatic grid-demand tariff balancing enabled.' : 'Switched to operator-approved tariff mode.');
  });

  main.querySelectorAll('[data-tariff-st]').forEach((b) =>
    b.addEventListener('click', async () => {
      const sid = b.dataset.tariffSt;
      const deltaStep = Number(b.dataset.delta);
      const st = state.server.stations.find((x) => x.id === sid);
      const nextDelta = Math.max(-4, Math.min(6, (st.dynamicTariffAdjustment || 0) + deltaStep));
      await apiPost('/api/dynamic-tariff', { stationId: sid, deltaInr: nextDelta });
      showToast(`Updated dynamic tariff adjustment for ${st.name} to ${nextDelta >= 0 ? '+' : ''}₹${nextDelta}/kWh`, 'ok');
      await fetchServerState(true);
    })
  );
}

/* FR-17 Automated Maintenance Dispatch */
function renderMaintenanceView(main) {
  const tickets = state.server.maintenanceTickets;
  main.innerHTML = `
    <div class="panel">
      <div class="panel-header">
        <div>
          <h2 class="panel-title">Automated Maintenance Dispatch Queue (FR-17)</h2>
          <div style="font-size:12px;color:var(--text-400);">Triggered automatically by OCPP error signals and crowdsourced driver fault check-ins. Resolving a ticket restores Out of Service ports.</div>
        </div>
        <span class="pill pill-rose">${tickets.filter((t) => t.status !== 'Resolved').length} Open / Active</span>
      </div>
      <div class="table-wrap">
        <table>
          <thead><tr><th>Ticket</th><th>Station &amp; Port</th><th>Source / Fault</th><th>Priority</th><th>Technician</th><th>Status</th><th>Workflow</th></tr></thead>
          <tbody>
            ${tickets
              .map(
                (t) => `
                <tr>
                  <td class="mono">${escapeHtml(t.id)}</td>
                  <td><strong>${escapeHtml(t.stationName)}</strong><div style="font-size:10.5px;color:var(--text-400)">${escapeHtml(t.portId)} • ${escapeHtml(t.zone)}</div></td>
                  <td><div>${escapeHtml(t.issueSummary)}</div><div class="mono" style="font-size:10.5px;color:var(--text-400)">${escapeHtml(t.faultSource)} • ${escapeHtml(t.errorCode)}</div></td>
                  <td><span class="pill ${t.priority === 'Critical' ? 'pill-rose' : t.priority === 'High' ? 'pill-amber' : 'pill-slate'}">${escapeHtml(t.priority)}</span></td>
                  <td>${escapeHtml(t.assignedTechnician)}</td>
                  <td><span class="pill ${t.status === 'Resolved' ? 'pill-emerald' : t.status === 'Open' ? 'pill-rose' : 'pill-sky'}">${escapeHtml(t.status)}</span></td>
                  <td>
                    <div style="display:flex;gap:5px;">
                      ${t.status === 'Open' ? `<button class="btn-sky" style="padding:4px 9px;font-size:11px;" data-tkt-id="${t.id}" data-tkt-next="Dispatched">Dispatch Tech</button>` : ''}
                      ${t.status === 'Dispatched' ? `<button class="btn-ghost-sm" data-tkt-id="${t.id}" data-tkt-next="In Progress">Start Repair</button>` : ''}
                      ${t.status !== 'Resolved' ? `<button class="btn-primary" style="padding:4px 9px;font-size:11px;" data-tkt-id="${t.id}" data-tkt-next="Resolved">Resolve &amp; Restore</button>` : '<span style="color:#6ee7b7;font-size:11px;">✓ Port Restored</span>'}
                    </div>
                  </td>
                </tr>`
              )
              .join('')}
          </tbody>
        </table>
      </div>
    </div>
  `;

  main.querySelectorAll('[data-tkt-id]').forEach((btn) =>
    btn.addEventListener('click', async () => {
      await apiPost('/api/tickets/update', {
        ticketId: btn.dataset.tktId,
        status: btn.dataset.tktNext,
        technician: btn.dataset.tktNext === 'Dispatched' ? 'Field Engineer Dispatched (ETA 25m)' : undefined,
      });
      showToast(`Ticket ${btn.dataset.tktId} moved to ${btn.dataset.tktNext}`, 'ok');
      await fetchServerState(true);
    })
  );
}

/* FR-12 Fleet Operations & Batch Invoicing */
function renderFleetView(main) {
  const units = state.server.fleetUnits;
  main.innerHTML = `
    <div class="panel">
      <div class="panel-header">
        <div>
          <h2 class="panel-title">Commercial Fleet Operations &amp; Batch Invoicing (FR-12)</h2>
          <div style="font-size:12px;color:var(--text-400);">Assign charging priorities, coordinate depot sessions across Delhi hubs, and run batch invoices.</div>
        </div>
        <button id="runBatchInvoiceBtn" class="btn-primary">Run Batch Invoice (Pending Units)</button>
      </div>
      <div class="table-wrap">
        <table>
          <thead><tr><th>Unit</th><th>Fleet</th><th>Vehicle / Plate</th><th>SoC</th><th>Assigned Depot Hub</th><th>Batch kWh</th><th>Priority</th><th>Invoice</th></tr></thead>
          <tbody>
            ${units
              .map(
                (u) => `
                <tr>
                  <td class="mono">${escapeHtml(u.id)}</td>
                  <td>${escapeHtml(u.fleetName)}</td>
                  <td><strong>${escapeHtml(u.vehicleModel)}</strong><div class="mono" style="font-size:10.5px;color:var(--text-400)">${escapeHtml(u.plateNumber)} • ${escapeHtml(u.connector)}</div></td>
                  <td class="mono" style="color:${u.socPct < 25 ? '#f43f5e' : '#10b981'}">${u.socPct}%</td>
                  <td>${escapeHtml(u.assignedDepotName)}</td>
                  <td class="mono">${u.kwhLastBatch} kWh</td>
                  <td>
                    <select data-flt-pri="${u.id}">
                      ${['Critical', 'High', 'Standard'].map((p) => `<option value="${p}" ${u.priority === p ? 'selected' : ''}>${p}</option>`).join('')}
                    </select>
                  </td>
                  <td><span class="pill ${u.invoiceStatus === 'Paid' ? 'pill-emerald' : u.invoiceStatus === 'Invoiced' ? 'pill-sky' : 'pill-amber'}">${escapeHtml(u.invoiceStatus)}</span></td>
                </tr>`
              )
              .join('')}
          </tbody>
        </table>
      </div>
    </div>
  `;

  main.querySelectorAll('[data-flt-pri]').forEach((sel) =>
    sel.addEventListener('change', async () => {
      await apiPost('/api/fleet/priority', { unitId: sel.dataset.fltPri, priority: sel.value });
      showToast(`Priority updated to ${sel.value}`, 'ok');
      await fetchServerState(true);
    })
  );

  document.getElementById('runBatchInvoiceBtn').addEventListener('click', async () => {
    const res = await apiPost('/api/fleet/batch-invoice', {});
    showToast(`Generated batch invoice for ${res.invoicedCount} commercial fleet units.`, 'ok');
    await fetchServerState(true);
  });
}

/* FR-14 Battery Health & BMS Analytics */
function renderBatteryView(main) {
  const dcCurve = [
    { label: '10%', y: 112, y2: 31 },
    { label: '25%', y: 118, y2: 35 },
    { label: '40%', y: 108, y2: 38 },
    { label: '55%', y: 92, y2: 41 },
    { label: '70%', y: 68, y2: 42 },
    { label: '85%', y: 38, y2: 40 },
    { label: '95%', y: 18, y2: 37 },
  ];
  const sohCurve = [
    { label: '0 mo', y: 100 },
    { label: '6 mo', y: 98.4 },
    { label: '12 mo', y: 96.8 },
    { label: '18 mo', y: 95.3 },
    { label: '24 mo', y: 94.1 },
    { label: '30 mo', y: 92.9 },
  ];

  main.innerHTML = `
    <div class="kpi-strip">
      <div class="kpi-card"><div class="kpi-label">Avg Fleet Battery SoH</div><div class="kpi-val" style="color:#10b981">94.6%</div><div class="kpi-sub">Across 1,240 authorized BMS telemetry sessions</div></div>
      <div class="kpi-card"><div class="kpi-label">Peak DC Thermal Envelope</div><div class="kpi-val" style="color:#38bdf8">41.8 °C</div><div class="kpi-sub">Active liquid cooling within threshold</div></div>
      <div class="kpi-card"><div class="kpi-label">Fast-Charge Taper Point</div><div class="kpi-val">72% SoC</div><div class="kpi-sub">120 kW Ultra-Fast CCS-2 profile</div></div>
    </div>
    <div class="grid-2">
      <div class="panel">
        <div class="panel-header"><h2 class="panel-title">DC Fast-Charging Power &amp; Thermal Curve (FR-14)</h2></div>
        ${renderSvgChart(dcCurve, { title: 'Power (kW solid) & Cell Temp (°C dashed) vs SoC', unit: 'kW / °C', maxY: 130, color: '#10b981', color2: '#f59e0b', height: 220 })}
      </div>
      <div class="panel">
        <div class="panel-header"><h2 class="panel-title">BMS State-of-Health Degradation Trend</h2></div>
        ${renderSvgChart(sohCurve, { title: 'Pack Capacity Retention (%) over 30 Months', unit: '%', minY: 85, maxY: 101, color: '#38bdf8', height: 220 })}
      </div>
    </div>
  `;
}

/* FR-15 & FR-16 OCPI Aggregation & Host Portal */
function renderOcpiHostView(main) {
  const networkCounts = {};
  state.server.stations.forEach((s) => {
    networkCounts[s.networkGroup] = (networkCounts[s.networkGroup] || 0) + 1;
  });

  const hostRows = state.server.stations.slice(0, 12).map((s, idx) => {
    const sessions = 18 + ((idx * 7) % 34);
    const kwh = Math.round(sessions * (s.maxKw >= 50 ? 26 : 11));
    const revenue = Math.round(kwh * ((s.tariffMin + s.tariffMax) / 2));
    const hostPayout = Math.round(revenue * 0.22);
    return { s, sessions, kwh, revenue, hostPayout };
  });

  main.innerHTML = `
    <div class="grid-2">
      <div class="panel">
        <div class="panel-header">
          <h2 class="panel-title">Third-Party OCPI Network Aggregation (FR-15)</h2>
          <span class="pill pill-emerald">OCPI 2.2.1 Roaming</span>
        </div>
        <p style="font-size:12px;color:var(--text-400);margin-top:0;">Toggle participating CPO networks below — disabled networks immediately hide from Driver Discovery &amp; Trip Planner.</p>
        <div style="display:grid;gap:7px;">
          ${Object.entries(networkCounts)
            .sort((a, b) => b[1] - a[1])
            .map(([net, cnt]) => {
              const on = state.server.ocpiNetworks[net] !== false;
              return `
                <div style="display:flex;justify-content:space-between;align-items:center;padding:8px 11px;border-radius:10px;background:var(--bg-950);border:1px solid var(--border);">
                  <div>
                    <strong>${escapeHtml(net)}</strong>
                    <span style="font-size:11.5px;color:var(--text-400);margin-left:6px;">${cnt} stations</span>
                  </div>
                  <button class="btn-ghost-sm" style="border-color:${on ? '#10b981' : '#f43f5e'};color:${on ? '#6ee7b7' : '#fda4af'};" data-ocpi-net="${escapeHtml(net)}">
                    ${on ? 'OCPI Connected' : 'Disabled'}
                  </button>
                </div>`;
            })
            .join('')}
        </div>
      </div>

      <div class="panel">
        <div class="panel-header">
          <h2 class="panel-title">Franchise &amp; Landowner Host Portal (FR-16)</h2>
          <span class="pill pill-sky">Daily Revenue &amp; Energy Payouts</span>
        </div>
        <div class="table-wrap">
          <table>
            <thead><tr><th>Host Site</th><th>Daily Sessions</th><th>Energy (kWh)</th><th>Gross Revenue</th><th>Host Payout (22%)</th></tr></thead>
            <tbody>
              ${hostRows
                .map(
                  (r) => `
                  <tr>
                    <td><strong>${escapeHtml(r.s.name)}</strong><div style="font-size:10.5px;color:var(--text-400)">${escapeHtml(r.s.locality)}</div></td>
                    <td class="mono">${r.sessions}</td>
                    <td class="mono">${r.kwh} kWh</td>
                    <td class="mono">₹${r.revenue.toLocaleString()}</td>
                    <td class="mono" style="color:#10b981;font-weight:700;">₹${r.hostPayout.toLocaleString()}</td>
                  </tr>`
                )
                .join('')}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  `;

  main.querySelectorAll('[data-ocpi-net]').forEach((b) =>
    b.addEventListener('click', async () => {
      await apiPost('/api/ocpi/toggle', { network: b.dataset.ocpiNet });
      showToast(`Toggled OCPI feed for ${b.dataset.ocpiNet}`, 'info');
      await fetchServerState(true);
    })
  );
}

// Local 1-second timer for active session simulation & sync clock display
setInterval(() => {
  if (state.activeSession && state.activeSession.status === 'Charging') {
    const s = state.activeSession;
    s.elapsedSeconds += 1;
    const taper = s.currentSoc >= 80 ? 0.55 : s.currentSoc >= 65 ? 0.85 : 1.0;
    s.currentKw = Math.max(2.2, Math.round(s.nominalKw * taper * 10) / 10);
    const kwhStep = (s.currentKw / 3600) * 18;
    s.kwhDelivered = Math.min(s.batteryKwh, Math.round((s.kwhDelivered + kwhStep) * 100) / 100);
    s.currentSoc = Math.min(s.targetSoc, Math.round((s.startSoc + (s.kwhDelivered / s.batteryKwh) * 100) * 10) / 10);
    if (s.elapsedSeconds % 2 === 0) {
      s.curve = [...s.curve.slice(-22), { label: `${s.elapsedSeconds}s`, y: s.currentKw }];
    }
    if (s.currentSoc >= s.targetSoc) {
      s.status = 'Completed';
      showToast('Target SoC reached! Ready for Unified In-App Payment.', 'ok');
    }
    if (state.mode === 'driver' && state.driverTab === 'session') {
      const liveCard = document.getElementById('liveSessionCard');
      if (liveCard) {
        liveCard.innerHTML = buildLiveSessionCardHtml();
        bindLiveSessionEvents();
      }
    }
  }
}, 1000);

function initAuthUi() {
  document.getElementById('closeAuthModalBtn')?.addEventListener('click', closeAuthModal);
  document.querySelectorAll('[data-authtab]').forEach((b) =>
    b.addEventListener('click', () => setAuthTab(b.dataset.authtab))
  );

  const showErr = (msg) => {
    const box = document.getElementById('authErrorBox');
    if (box) {
      box.textContent = msg;
      box.classList.remove('hidden');
    }
  };

  const applySession = (data) => {
    state.authToken = data.token;
    state.user = data.user;
    localStorage.setItem('voltgrid_token', data.token);
    closeAuthModal();
    renderAuthSlot();
    renderAll();
    showToast(`Welcome, ${data.user.name} (${data.user.role})!`, 'ok');
  };

  document.getElementById('demoDriverBtn')?.addEventListener('click', () => {
    document.getElementById('loginEmail').value = 'driver@voltgrid.in';
    document.getElementById('loginPassword').value = 'driver123';
  });

  document.querySelectorAll('[data-toggle-pw]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const target = document.getElementById(btn.dataset.togglePw);
      if (!target) return;
      const isPw = target.type === 'password';
      target.type = isPw ? 'text' : 'password';
      btn.textContent = isPw ? 'Hide' : 'Show';
    });
  });

  document.getElementById('authModal')?.addEventListener('click', (e) => {
    if (e.target.id === 'authModal') closeAuthModal();
  });

  document.getElementById('loginForm')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
      const data = await apiPost('/api/auth/login', {
        email: document.getElementById('loginEmail').value,
        password: document.getElementById('loginPassword').value,
      });
      applySession(data);
    } catch (err) {
      showErr(err.message);
    }
  });

  document.getElementById('registerForm')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
      const data = await apiPost('/api/auth/register', {
        name: document.getElementById('regName').value,
        email: document.getElementById('regEmail').value,
        password: document.getElementById('regPassword').value,
        role: 'driver',
      });
      applySession(data);
    } catch (err) {
      showErr(err.message);
    }
  });

  renderAuthSlot();
}

// Initialize
async function bootstrap() {
  const vSel = document.getElementById('globalVehicleSelect');
  vSel.innerHTML = VEHICLE_PROFILES.map((v) => `<option value="${v.id}">${escapeHtml(v.name)}</option>`).join('');
  vSel.addEventListener('change', () => {
    state.selectedVehicleId = vSel.value;
    renderAll();
  });

  document.querySelectorAll('.mode-btn[data-mode]').forEach((btn) =>
    btn.addEventListener('click', () => {
      state.mode = btn.dataset.mode;
      renderAll();
    })
  );

  document.getElementById('toggleStaleBtn').addEventListener('click', async () => {
    if (!state.server) return;
    await apiPost('/api/simulate-stale', { value: !state.server.simulateStale });
    await fetchServerState(true);
  });

  document.getElementById('resumeSyncBtn').addEventListener('click', async () => {
    await apiPost('/api/simulate-stale', { value: false });
    await fetchServerState(true);
  });

  initAuthUi();

  if (state.authToken) {
    try {
      const res = await fetch('/api/auth/me', {
        headers: { Authorization: `Bearer ${state.authToken}` },
      });
      if (res.ok) {
        const data = await res.json();
        state.user = data.user;
        renderAuthSlot();
      } else {
        state.authToken = null;
        localStorage.removeItem('voltgrid_token');
        renderAuthSlot();
      }
    } catch (_) {}
  }

  fetchServerState(true);
  setInterval(() => fetchServerState(false), 3500);
}

bootstrap();
