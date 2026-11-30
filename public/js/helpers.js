export const VEHICLE_PROFILES = [
  {
    id: 'tata-nexon-ev',
    name: 'Tata Nexon.ev LR (45 kWh)',
    category: '4W',
    connectors: ['CCS-2', 'Type 2 AC'],
    batteryKwh: 45,
    rangeKm: 375,
    maxAcceptKw: 60,
  },
  {
    id: 'mg-zs-ev',
    name: 'MG ZS EV (50.3 kWh)',
    category: '4W',
    connectors: ['CCS-2', 'Type 2 AC'],
    batteryKwh: 50.3,
    rangeKm: 410,
    maxAcceptKw: 50,
  },
  {
    id: 'hyundai-ioniq-5',
    name: 'Hyundai Ioniq 5 / BYD Atto 3',
    category: '4W',
    connectors: ['CCS-2', 'Type 2 AC'],
    batteryKwh: 72.6,
    rangeKm: 520,
    maxAcceptKw: 120,
  },
  {
    id: 'fleet-dc001',
    name: 'Tata Tigor / Xpres-T Fleet (DC-001)',
    category: 'Fleet 4W',
    connectors: ['Bharat DC-001', 'CCS-2', 'Type 2 AC'],
    batteryKwh: 26,
    rangeKm: 215,
    maxAcceptKw: 15,
  },
  {
    id: 'ather-450x',
    name: 'Ather 450X / Rizta (LECCS)',
    category: '2W',
    connectors: ['LECCS (Ather)', 'Type 2 AC', 'AC Smart Socket (3.3 kW)'],
    batteryKwh: 3.7,
    rangeKm: 115,
    maxAcceptKw: 15,
  },
  {
    id: 'ola-s1-pro',
    name: 'Ola S1 Pro Gen 2 (Hypercharger)',
    category: '2W',
    connectors: ['Ola Hypercharger', 'AC Smart Socket (3.3 kW)'],
    batteryKwh: 4.0,
    rangeKm: 145,
    maxAcceptKw: 25,
  },
  {
    id: 'bajaj-chetak',
    name: 'Bajaj Chetak Premium',
    category: '2W',
    connectors: ['IEC 60309', 'Type 2 AC', 'AC Smart Socket (3.3 kW)'],
    batteryKwh: 3.2,
    rangeKm: 108,
    maxAcceptKw: 7.4,
  },
];

export const ALL_CONNECTORS = [
  'CCS-2',
  'Type 2 AC',
  'Bharat DC-001',
  'LECCS (Ather)',
  'Ola Hypercharger',
  'IEC 60309',
  'CHAdeMO',
  'AC Smart Socket (3.3 kW)',
  'Bharat AC-001',
];

export const ISSUE_TAGS = [
  'Cable Damaged',
  'Payment Terminal Down',
  'Screen Unresponsive',
  'Connector Latch Fault',
  'Parking Blocked',
  'Power Outage',
];

export const DELHI_HUBS = [
  { name: 'IGI Airport / Aerocity', lat: 28.5562, lng: 77.1000 },
  { name: 'Connaught Place (Central Delhi)', lat: 28.6315, lng: 77.2167 },
  { name: 'Dwarka Sector 14', lat: 28.6022, lng: 77.0265 },
  { name: 'Narela Industrial Area (North)', lat: 28.8530, lng: 77.0928 },
  { name: 'Badarpur Border (South East)', lat: 28.4932, lng: 77.3033 },
  { name: 'Anand Vihar ISBT (East)', lat: 28.6469, lng: 77.3160 },
  { name: 'Rohini Sector 16 (North West)', lat: 28.7385, lng: 77.1173 },
  { name: 'Vasant Kunj / Ambience Mall', lat: 28.5293, lng: 77.1525 },
  { name: 'Saket / Select Citywalk', lat: 28.5245, lng: 77.2066 },
  { name: 'Kashmere Gate ISBT', lat: 28.6675, lng: 77.2282 },
  { name: 'Dilshad Garden (North East)', lat: 28.6758, lng: 77.3212 },
  { name: 'Janakpuri District Centre', lat: 28.6219, lng: 77.0878 },
];

export function calculateHealthScore(st) {
  const total = Math.max(1, st.checkIns48hTotal);
  const successRate = Math.round((st.checkIns48hSuccess / total) * 100);
  const oosCount = st.ports.filter((p) => p.status === 'Out of Service').length;
  const penalty = (st.activeIssues?.length || 0) * 10 + oosCount * 6;
  const score = Math.max(12, Math.min(100, successRate - penalty + 4));
  if (score >= 82) {
    return { score, label: 'High Reliability', pillClass: 'pill-emerald', successRate };
  }
  if (score >= 60) {
    return { score, label: 'Moderate Reliability', pillClass: 'pill-amber', successRate };
  }
  return { score, label: 'Needs Attention', pillClass: 'pill-rose', successRate };
}

export function getPortSummary(st) {
  const available = st.ports.filter((p) => p.status === 'Available').length;
  const occupied = st.ports.filter((p) => p.status === 'Occupied').length;
  const outOfService = st.ports.filter((p) => p.status === 'Out of Service').length;
  return { available, occupied, outOfService, total: st.ports.length };
}

export function haversineKm(lat1, lng1, lat2, lng2) {
  const R = 6371;
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLng = ((lng2 - lng1) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos((lat1 * Math.PI) / 180) *
      Math.cos((lat2 * Math.PI) / 180) *
      Math.sin(dLng / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

export function getEffectiveTariff(st, period = 'standard') {
  const adj = st.dynamicTariffAdjustment || 0;
  const mid = (st.tariffMin + st.tariffMax) / 2;
  const base = period === 'off-peak' ? st.tariffMin : period === 'peak' ? st.tariffMax : mid;
  const effectiveRate = Math.max(6, Math.round((base + adj) * 10) / 10);
  return { baseRate: Math.round(base * 10) / 10, effectiveRate, adj };
}

export function estimateCost(st, kwh, period = 'standard') {
  const { effectiveRate, adj } = getEffectiveTariff(st, period);
  const energySubtotal = Math.round(kwh * effectiveRate * 100) / 100;
  const platformFee = 15;
  const gst = Math.round((energySubtotal + platformFee) * 0.18 * 100) / 100;
  const total = Math.round((energySubtotal + platformFee + gst) * 100) / 100;
  return { effectiveRate, adj, energySubtotal, platformFee, gst, total };
}

export function planTripRoute(stations, origin, dest, batteryPct, vehicle, terrainMultiplier, bufferPct, forceRoundTrip = false) {
  const oneWayKm = Math.max(2.5, haversineKm(origin.lat, origin.lng, dest.lat, dest.lng) * 1.24);
  const totalKm = forceRoundTrip ? oneWayKm * 2 : oneWayKm;
  const effectiveRangeKm = (vehicle.rangeKm / terrainMultiplier) * (batteryPct / 100);
  const safeUsableKm = (vehicle.rangeKm / terrainMultiplier) * Math.max(0, (batteryPct - bufferPct) / 100);
  const needsStop = totalKm > safeUsableKm;
  const arrivalWithoutChargePct = Math.round(
    Math.max(0, batteryPct - (totalKm / (vehicle.rangeKm / terrainMultiplier)) * 100)
  );

  // Score stations compatible with vehicle, with >=1 Available port, near the corridor
  const compatible = stations
    .filter((st) => {
      const hasConn = st.connectors.some((c) => vehicle.connectors.includes(c));
      const hasAvail = st.ports.some((p) => p.status === 'Available');
      return hasConn && hasAvail;
    })
    .map((st) => {
      const dOrigin = haversineKm(origin.lat, origin.lng, st.lat, st.lng);
      const dDest = haversineKm(st.lat, st.lng, dest.lat, dest.lng);
      const detourKm = Math.max(0, dOrigin + dDest - haversineKm(origin.lat, origin.lng, dest.lat, dest.lng));
      const health = calculateHealthScore(st).score;
      const rankScore = detourKm * 8 - st.maxKw * 0.35 - health * 0.25;
      return { station: st, dOrigin: Math.round(dOrigin * 10) / 10, detourKm: Math.round(detourKm * 10) / 10, health, rankScore };
    })
    .sort((a, b) => a.rankScore - b.rankScore);

  const recommended = compatible.slice(0, 3).map((item) => {
    const legKm = item.dOrigin * 1.2;
    const arriveSoc = Math.max(bufferPct, Math.round(batteryPct - (legKm / (vehicle.rangeKm / terrainMultiplier)) * 100));
    const targetSoc = 85;
    const kwhNeeded = Math.max(2, Math.round(((targetSoc - arriveSoc) / 100) * vehicle.batteryKwh * 10) / 10);
    const chargeSpeed = Math.min(item.station.maxKw, vehicle.maxAcceptKw);
    const estMinutes = Math.max(8, Math.round((kwhNeeded / chargeSpeed) * 60));
    const estCost = estimateCost(item.station, kwhNeeded, 'standard').total;
    return { ...item, arriveSoc, targetSoc, kwhNeeded, chargeSpeed, estMinutes, estCost };
  });

  const bestStop = recommended[0];
  const polyline = bestStop
    ? [
        [origin.lat, origin.lng],
        [bestStop.station.lat, bestStop.station.lng],
        [dest.lat, dest.lng],
      ]
    : [
        [origin.lat, origin.lng],
        [dest.lat, dest.lng],
      ];

  return {
    oneWayKm: Math.round(oneWayKm * 10) / 10,
    totalKm: Math.round(totalKm * 10) / 10,
    effectiveRangeKm: Math.round(effectiveRangeKm),
    safeUsableKm: Math.round(safeUsableKm),
    needsStop,
    arrivalWithoutChargePct,
    recommended,
    polyline,
  };
}

export function renderSvgChart(series, opts = {}) {
  const width = opts.width || 460;
  const height = opts.height || 170;
  const pad = 26;
  const color = opts.color || '#10b981';
  const color2 = opts.color2 || '#38bdf8';
  const vals = series.map((d) => d.y);
  const maxY = Math.max(opts.maxY || 10, ...vals, 1);
  const minY = opts.minY ?? 0;
  const spanY = Math.max(1, maxY - minY);

  const mapX = (i) =>
    series.length <= 1 ? pad : pad + (i / (series.length - 1)) * (width - pad * 2);
  const mapY = (v) =>
    height - pad - ((v - minY) / spanY) * (height - pad * 2);

  const pathD = series
    .map((pt, i) => `${i === 0 ? 'M' : 'L'} ${mapX(i).toFixed(1)} ${mapY(pt.y).toFixed(1)}`)
    .join(' ');

  const pathD2 =
    series[0]?.y2 !== undefined
      ? series
          .map((pt, i) => `${i === 0 ? 'M' : 'L'} ${mapX(i).toFixed(1)} ${mapY(pt.y2).toFixed(1)}`)
          .join(' ')
      : '';

  return `
    <svg viewBox="0 0 ${width} ${height}" style="width:100%;height:${height}px;display:block;">
      <line x1="${pad}" y1="${height - pad}" x2="${width - pad}" y2="${height - pad}" stroke="#1f2e4a" stroke-width="1"/>
      <line x1="${pad}" y1="${pad}" x2="${pad}" y2="${height - pad}" stroke="#1f2e4a" stroke-width="1"/>
      <text x="${pad}" y="14" fill="#94a3b8" font-size="10">${opts.title || ''}</text>
      <text x="${width - pad}" y="14" text-anchor="end" fill="#64748b" font-size="10">Max ${Math.round(maxY)} ${opts.unit || ''}</text>
      ${pathD ? `<path d="${pathD}" fill="none" stroke="${color}" stroke-width="2.5" stroke-linecap="round"/>` : ''}
      ${pathD2 ? `<path d="${pathD2}" fill="none" stroke="${color2}" stroke-width="2" stroke-dasharray="4 3"/>` : ''}
      ${series
        .map(
          (pt, i) =>
            `<circle cx="${mapX(i).toFixed(1)}" cy="${mapY(pt.y).toFixed(1)}" r="2.8" fill="${color}"/>`
        )
        .join('')}
      <text x="${pad}" y="${height - 8}" fill="#64748b" font-size="10">${series[0]?.label || ''}</text>
      <text x="${width - pad}" y="${height - 8}" text-anchor="end" fill="#64748b" font-size="10">${series[series.length - 1]?.label || ''}</text>
    </svg>
  `;
}

export function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}
