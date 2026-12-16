/* ==========================================================================
   efb-v2/js/efb_profile.js — Profil Vertical Relief + ALTI STAB. N-1 (QuasiForeFlight)
   - Échantillonne la route active (40 points) et interroge Open-Meteo Elevation
     API (SRTM/DEM gratuit, CORS ouvert) -> mis en cache localStorage pour
     fonctionner 100 % hors-ligne en vol !
   - Superpose : Relief réel (ft AMSL) + marge +1000 ft + altitude prévue (Z)
     + ligne rouge/ambre de l'ALTI STAB. N-1 réelle du Fennec + position GNSS !
   ========================================================================== */

(function (global) {
  'use strict';

  const CACHE_KEY = 'qff_elev_cache_v1';

  function esc(s) {
    if (s == null) return '';
    return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }

  function haversineNm(lat1, lon1, lat2, lon2) {
    const R = 3440.065, toRad = Math.PI / 180;
    const dLat = (lat2 - lat1) * toRad, dLon = (lon2 - lon1) * toRad;
    const a = Math.sin(dLat / 2) ** 2 + Math.cos(lat1 * toRad) * Math.cos(lat2 * toRad) * Math.sin(dLon / 2) ** 2;
    return 2 * R * Math.asin(Math.min(1, Math.sqrt(a)));
  }

  function parseAltFt(str, fallbackFt) {
    if (!str) return fallbackFt;
    const s = String(str).toUpperCase().replace(/\s+/g, '');
    const fl = s.match(/FL?(\d{2,3})/);
    if (fl) return Number(fl[1]) * 100;
    const num = s.match(/(\d{3,5})/);
    return num ? Number(num[1]) : fallbackFt;
  }

  function loadElevCache() {
    try { return JSON.parse(localStorage.getItem(CACHE_KEY) || '{}'); } catch (e) { return {}; }
  }
  function saveElevCache(c) {
    try {
      const keys = Object.keys(c);
      if (keys.length > 15) delete c[keys[0]];
      localStorage.setItem(CACHE_KEY, JSON.stringify(c));
    } catch (e) { /* ignore */ }
  }

  /**
   * Build sampled route geometry (~40 points) + waypoints with cumulative distance Nm.
   */
  function sampleStageRoute(navStage, stageState) {
    const rawPts = (navStage && navStage.main && navStage.main.points) || [];
    const validPts = [];
    rawPts.forEach((p, idx) => {
      const lat = p && p.info ? p.info.lat : (p && p.lat);
      const lon = p && p.info ? p.info.lon : (p && p.lon);
      const alt = p && p.info ? p.info.alt : (p && p.alt);
      if (p && p.found && typeof lat === 'number' && typeof lon === 'number' && Number.isFinite(lat) && Number.isFinite(lon)) {
        validPts.push({ idx, code: p.code, lat, lon, altFt: alt != null ? Number(alt) : 500 });
      }
    });
    if (validPts.length < 2) return null;

    const waypoints = [];
    let totalNm = 0;
    const legs = [];
    const defaultCruise = Math.max(2000, Number((stageState && stageState.climbAlt) || 6000));

    validPts.forEach((vp, i) => {
      if (i > 0) {
        const d = haversineNm(validPts[i - 1].lat, validPts[i - 1].lon, vp.lat, vp.lon);
        const legState = (stageState && stageState.legs && stageState.legs[validPts[i - 1].idx]) || {};
        const plannedFt = parseAltFt(legState.altPrev, defaultCruise);
        legs.push({ from: validPts[i - 1], to: vp, startNm: totalNm, distNm: d, plannedFt });
        totalNm += d;
      }
      waypoints.push({ code: vp.code, nm: totalNm, lat: vp.lat, lon: vp.lon, altFt: vp.altFt });
    });

    if (totalNm < 0.5) return null;

    // Sample ~42 points along legs
    const targetSamples = 42;
    const samples = [];
    legs.forEach(lg => {
      const steps = Math.max(2, Math.round((lg.distNm / totalNm) * targetSamples));
      for (let s = 0; s < steps; s++) {
        const f = s / steps;
        samples.push({
          nm: lg.startNm + f * lg.distNm,
          lat: lg.from.lat + f * (lg.to.lat - lg.from.lat),
          lon: lg.from.lon + f * (lg.to.lon - lg.from.lon),
          plannedFt: lg.plannedFt,
          elevFt: Math.round(lg.from.altFt + f * (lg.to.altFt - lg.from.altFt))
        });
      }
    });
    const last = validPts[validPts.length - 1];
    samples.push({
      nm: totalNm,
      lat: last.lat,
      lon: last.lon,
      plannedFt: legs[legs.length - 1].plannedFt,
      elevFt: Math.round(last.altFt)
    });

    const sig = validPts.map(v => `${v.code}:${v.lat.toFixed(2)},${v.lon.toFixed(2)}`).join('|');
    return { sig, totalNm, waypoints, samples, source: 'AIRAC (hors-ligne)' };
  }

  /**
   * Fetch real SRTM/DEM terrain heights (Open-Meteo Elevation API, CORS-open) & cache offline!
   */
  async function getTerrainProfile(navStage, stageState, forceOnline = false) {
    const prof = sampleStageRoute(navStage, stageState);
    if (!prof) return null;

    const cache = loadElevCache();
    if (!forceOnline && cache[prof.sig] && Array.isArray(cache[prof.sig].elevs) && cache[prof.sig].elevs.length === prof.samples.length) {
      prof.samples.forEach((s, i) => { s.elevFt = cache[prof.sig].elevs[i]; });
      prof.source = 'Relief SRTM (cache hors-ligne)';
      return prof;
    }

    if (navigator.onLine) {
      try {
        const lats = prof.samples.map(s => s.lat.toFixed(4)).join(',');
        const lons = prof.samples.map(s => s.lon.toFixed(4)).join(',');
        const url = `https://api.open-meteo.com/v1/elevation?latitude=${lats}&longitude=${lons}`;
        const res = await fetch(url, { cache: 'no-store' });
        if (res.ok) {
          const j = await res.json();
          if (j && Array.isArray(j.elevation) && j.elevation.length === prof.samples.length) {
            const elevsFt = j.elevation.map(m => Math.max(0, Math.round((Number(m) || 0) * 3.28084)));
            prof.samples.forEach((s, i) => { s.elevFt = elevsFt[i]; });
            prof.source = 'Relief SRTM (Open-Meteo · mis en cache)';
            cache[prof.sig] = { elevs: elevsFt, ts: Date.now() };
            saveElevCache(cache);
            return prof;
          }
        }
      } catch (e) { /* offline fallback */ }
    }
    return prof;
  }

  /**
   * Render ForeFlight-style Vertical Profile SVG with live Fennec ALTI STAB. N-1 overlay!
   */
  function renderProfileSvg(prof, liveAltiStabFt, gnssFix) {
    if (!prof || !prof.samples || prof.samples.length < 2) {
      return `<div style="padding:14px;text-align:center;color:#94a3b8;font-size:12px;">Chargez une route d'au moins 2 points pour afficher le profil vertical.</div>`;
    }

    const W = 720, H = 188, L = 48, R = 18, T = 24, B = 28;
    const plotW = W - L - R, plotH = H - T - B;
    const totalNm = Math.max(1, prof.totalNm);

    const maxTerrainFt = Math.max(...prof.samples.map(s => s.elevFt));
    const maxPlanFt = Math.max(...prof.samples.map(s => s.plannedFt));
    const stabNum = typeof liveAltiStabFt === 'number' && Number.isFinite(liveAltiStabFt) ? liveAltiStabFt : null;
    const maxY = Math.ceil(Math.max(4000, maxTerrainFt + 1800, maxPlanFt + 1000, (stabNum || 0) + 1000) / 2000) * 2000;

    const px = nm => L + (nm / totalNm) * plotW;
    const py = ft => T + (1 - clamp01(ft / maxY)) * plotH;
    function clamp01(v) { return Math.max(0, Math.min(1, v)); }

    // Terrain polygon + +1000 ft safety margin line
    const terrLine = prof.samples.map(s => `${px(s.nm).toFixed(1)},${py(s.elevFt).toFixed(1)}`).join(' ');
    const terrPoly = `${L},${T + plotH} ${terrLine} ${px(totalNm).toFixed(1)},${T + plotH}`;
    const safeLine = prof.samples.map(s => `${px(s.nm).toFixed(1)},${py(s.elevFt + 1000).toFixed(1)}`).join(' ');

    // Planned cruise altitude polyline
    const planLine = prof.samples.map((s, i) => {
      const alt = (i === 0 || i === prof.samples.length - 1) ? s.elevFt : s.plannedFt;
      return `${px(s.nm).toFixed(1)},${py(alt).toFixed(1)}`;
    }).join(' ');

    // Check terrain conflict with ALTI STAB. N-1!
    const stabConflict = stabNum != null && (maxTerrainFt + 500 > stabNum);
    const stabHardConflict = stabNum != null && (maxTerrainFt > stabNum);

    // Optional live GNSS helicopter projection onto route distance
    let heliSvg = '';
    if (gnssFix && typeof gnssFix.lat === 'number' && typeof gnssFix.lon === 'number') {
      let bestSample = prof.samples[0], bestD = Infinity;
      prof.samples.forEach(s => {
        const d = haversineNm(gnssFix.lat, gnssFix.lon, s.lat, s.lon);
        if (d < bestD) { bestD = d; bestSample = s; }
      });
      if (bestD < 35) {
        const hx = px(bestSample.nm);
        const hAlt = gnssFix.altFt != null ? gnssFix.altFt : bestSample.plannedFt;
        const hy = py(hAlt);
        heliSvg = `
          <line x1="${hx.toFixed(1)}" y1="${T}" x2="${hx.toFixed(1)}" y2="${T + plotH}" stroke="#38bdf8" stroke-width="1.2" stroke-dasharray="3 3"/>
          <circle cx="${hx.toFixed(1)}" cy="${hy.toFixed(1)}" r="5.5" fill="#0ea5e9" stroke="#ffffff" stroke-width="2"/>
          <text x="${Math.min(W - 44, hx + 8).toFixed(1)}" y="${Math.max(T + 10, hy - 6).toFixed(1)}" font-size="9.5" font-weight="800" fill="#7dd3fc">🚁 ${Math.round(hAlt)}'</text>
        `;
      }
    }

    const stepFt = maxY <= 8000 ? 2000 : (maxY <= 14000 ? 2000 : 4000);
    let yTicks = '';
    for (let ft = 0; ft <= maxY; ft += stepFt) {
      const y = py(ft);
      yTicks += `<line x1="${L}" y1="${y.toFixed(1)}" x2="${W - R}" y2="${y.toFixed(1)}" stroke="rgba(148,163,184,0.22)" stroke-width="1"/>
                 <text x="${L - 6}" y="${(y + 3).toFixed(1)}" text-anchor="end" font-size="9" font-family="ui-monospace,monospace" fill="#94a3b8">${ft === 0 ? '0' : (ft / 1000).toFixed(0) + 'k'}</text>`;
    }

    const wpSvg = prof.waypoints.map((w, idx) => {
      const x = px(w.nm);
      const anchor = idx === 0 ? 'start' : (idx === prof.waypoints.length - 1 ? 'end' : 'middle');
      return `
        <line x1="${x.toFixed(1)}" y1="${T}" x2="${x.toFixed(1)}" y2="${T + plotH}" stroke="rgba(148,163,184,0.25)" stroke-dasharray="2 3"/>
        <text x="${x.toFixed(1)}" y="${H - 10}" text-anchor="${anchor}" font-size="9.5" font-weight="800" font-family="ui-monospace,monospace" fill="#e2e8f0">${esc(w.code)}</text>`;
    }).join('');

    const stabY = stabNum != null ? py(stabNum) : null;
    const stabCol = stabHardConflict ? '#ef4444' : (stabConflict ? '#f59e0b' : '#22c55e');

    return `
      <div class="qff-prof-wrap">
        <div class="qff-prof-hdr">
          <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
            <strong>⛰ Profil Vertical &amp; ALTI STAB. N-1</strong>
            <span style="font-size:11px;color:#94a3b8;">Max relief : <b style="color:#f8fafc;">${maxTerrainFt} ft</b> · ${Math.round(totalNm)} Nm · ${esc(prof.source)}</span>
          </div>
          ${stabHardConflict
            ? `<span class="pill" style="background:#dc2626;color:#fff;">⚠ RELIEF (${maxTerrainFt} ft) &gt; ALTI STAB. N-1 (${stabNum} ft)</span>`
            : (stabConflict
              ? `<span class="pill" style="background:#d97706;color:#fff;">⚠ Marge N-1 faible (${stabNum - maxTerrainFt} ft)</span>`
              : (stabNum != null ? `<span class="pill" style="background:#15803d;color:#fff;">✓ N-1 passe le relief (+${stabNum - maxTerrainFt} ft)</span>` : ''))}
        </div>
        <svg viewBox="0 0 ${W} ${H}" class="qff-prof-svg" role="img" aria-label="Profil vertical relief et ALTI STAB N-1">
          <defs>
            <linearGradient id="qff-terr-grad" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stop-color="#b45309" stop-opacity="0.92"/>
              <stop offset="55%" stop-color="#854d0e" stop-opacity="0.82"/>
              <stop offset="100%" stop-color="#14532d" stop-opacity="0.9"/>
            </linearGradient>
          </defs>
          <rect width="${W}" height="${H}" fill="#0b192c" rx="8"/>
          ${yTicks}
          ${wpSvg}
          <!-- +1000 ft Safety Clearance Line -->
          <polyline points="${safeLine}" fill="none" stroke="rgba(250,204,21,0.45)" stroke-width="1.2" stroke-dasharray="4 3"/>
          <!-- Filled Terrain Elevation -->
          <polygon points="${terrPoly}" fill="url(#qff-terr-grad)"/>
          <polyline points="${terrLine}" fill="none" stroke="#f59e0b" stroke-width="1.8"/>
          <!-- Planned Route Altitude -->
          <polyline points="${planLine}" fill="none" stroke="#38bdf8" stroke-width="2.4"/>
          <!-- LIVE FENNEC ALTI STAB. N-1 LINE -->
          ${stabY != null ? `
            <line x1="${L}" y1="${stabY.toFixed(1)}" x2="${W - R}" y2="${stabY.toFixed(1)}" stroke="${stabCol}" stroke-width="2.2" stroke-dasharray="7 4"/>
            <rect x="${W - R - 148}" y="${Math.max(4, stabY - 16).toFixed(1)}" width="146" height="15" rx="3" fill="${stabCol}"/>
            <text x="${W - R - 75}" y="${Math.max(14.5, stabY - 5.5).toFixed(1)}" text-anchor="middle" font-size="9.5" font-weight="900" font-family="ui-monospace,monospace" fill="#ffffff">ALTI STAB N-1 : ${stabNum} ft</text>
          ` : ''}
          ${heliSvg}
          <line x1="${L}" y1="${T + plotH}" x2="${W - R}" y2="${T + plotH}" stroke="#64748b" stroke-width="1.2"/>
        </svg>
      </div>`;
  }

  global.EfbProfile = {
    sampleStageRoute,
    getTerrainProfile,
    renderProfileSvg
  };
})(window);
