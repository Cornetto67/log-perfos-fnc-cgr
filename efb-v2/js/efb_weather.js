/* ==========================================================================
   efb-v2/js/efb_weather.js — Météo METAR Temps Réel (VFR/MVFR/IFR/LIFR)
   - API gratuite officielle CORS-open : metar.vatsim.net (source NOAA)
     + fallback Open-Meteo (T°/QNH/Vent) pour terrains militaires sans METAR
   - Cache localStorage horodaté -> consultable 100 % hors-ligne en vol !
   - Pastilles colorées sur la carte + injection 1-tap T°/QNH/Vent dans
     Carton IFR Live & Perfos Prépa !
   ========================================================================== */

(function (global) {
  'use strict';

  const CACHE_KEY = 'qff_metar_cache_v1';

  const MAJOR_FR_AD = [
    'LFMC', 'LFMT', 'LFLY', 'LFML', 'LFTH', 'LFMY', 'LFMI', 'LFMO', 'LFMN', 'LFLL',
    'LFMV', 'LFMU', 'LFBO', 'LFBD', 'LFPB', 'LFPO', 'LFPG', 'LFRS', 'LFRN', 'LFST',
    'LFSB', 'LSGG', 'LIMF', 'LFKJ', 'LFKB', 'LFKF', 'LFLC', 'LFLB', 'LFLS', 'LFMP',
    'LFBT', 'LFBZ', 'LFBI', 'LFRB', 'LFQQ', 'LFRG', 'LFOJ', 'LFSD', 'LFSX', 'LFSI',
    'LFBA', 'LFBH', 'LFBL', 'LFLX', 'LFOT', 'LFRD', 'LFRH', 'LFRK', 'LFRO', 'LFSL'
  ];

  const CAT_COLORS = {
    VFR:  { bg: '#16a34a', label: 'VFR' },
    MVFR: { bg: '#2563eb', label: 'MVFR' },
    IFR:  { bg: '#dc2626', label: 'IFR' },
    LIFR: { bg: '#c026d3', label: 'LIFR' },
    UNK:  { bg: '#64748b', label: 'MTO' }
  };

  let cache = loadCache(); // { fetchedAt, byIcao: { LFMT: { raw, ... } } }

  function loadCache() {
    try {
      const raw = localStorage.getItem(CACHE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && parsed.byIcao) return parsed;
      }
    } catch (e) { /* ignore */ }
    return { fetchedAt: '', byIcao: {} };
  }

  function saveCache() {
    try { localStorage.setItem(CACHE_KEY, JSON.stringify(cache)); } catch (e) { /* ignore */ }
  }

  function esc(s) {
    if (s == null) return '';
    return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }

  /**
   * Official ICAO METAR parser (Wind, Visi/CAVOK, Ceiling, Temp/Dew, QNH, Flight Category).
   */
  function parseMetar(rawLine) {
    const raw = String(rawLine || '').trim();
    if (!raw) return null;
    const tokens = raw.split(/\s+/);
    const icao = tokens[0] && /^[A-Z]{4}$/.test(tokens[0]) ? tokens[0] : '';
    if (!icao) return null;

    let timeZ = '';
    let windDir = null, windKt = 0, gustKt = null, windStr = '—';
    let cavok = /\bCAVOK\b/.test(raw);
    let visM = cavok ? 10000 : null;
    let ceilingFt = null;
    const clouds = [];
    let tempC = null, dewC = null, qnhHpa = null;

    tokens.forEach(tok => {
      if (!timeZ && /^\d{6}Z$/.test(tok)) {
        timeZ = tok.slice(2, 4) + ':' + tok.slice(4, 6) + 'Z';
      } else if (/^(VRB|\d{3})(\d{2,3})(?:G(\d{2,3}))?KT$/.test(tok)) {
        const m = tok.match(/^(VRB|\d{3})(\d{2,3})(?:G(\d{2,3}))?KT$/);
        windDir = m[1] === 'VRB' ? 'VRB' : Number(m[1]);
        windKt = Number(m[2]);
        gustKt = m[3] ? Number(m[3]) : null;
        windStr = `${m[1]}°/${windKt}${gustKt ? 'G' + gustKt : ''}kt`;
      } else if (!cavok && /^\d{4}$/.test(tok) && visM == null && timeZ) {
        visM = Number(tok);
      } else if (/^(FEW|SCT|BKN|OVC|VV)(\d{3})/.test(tok)) {
        const m = tok.match(/^(FEW|SCT|BKN|OVC|VV)(\d{3})/);
        const ft = Number(m[2]) * 100;
        clouds.push(tok);
        if ((m[1] === 'BKN' || m[1] === 'OVC' || m[1] === 'VV') && (ceilingFt == null || ft < ceilingFt)) {
          ceilingFt = ft;
        }
      } else if (/^(M?\d{2})\/(M?\d{2})$/.test(tok)) {
        const m = tok.match(/^(M?\d{2})\/(M?\d{2})$/);
        const parseT = s => s.startsWith('M') ? -Number(s.slice(1)) : Number(s);
        tempC = parseT(m[1]);
        dewC = parseT(m[2]);
      } else if (/^Q(\d{4})$/.test(tok)) {
        qnhHpa = Number(tok.slice(1));
      }
    });

    // Official Flight Category (FAA/ICAO thresholds: LIFR <500ft or <1600m, IFR <1000ft or <5000m, MVFR <3000ft or <8000m, else VFR)
    let category = 'VFR';
    const cFt = ceilingFt != null ? ceilingFt : 99999;
    const vM = visM != null ? visM : 10000;
    if (cFt < 500 || vM < 1600) category = 'LIFR';
    else if (cFt < 1000 || vM < 5000) category = 'IFR';
    else if (cFt < 3000 || vM < 8000) category = 'MVFR';
    else if (visM == null && ceilingFt == null && !cavok) category = 'UNK';

    return {
      icao,
      raw,
      timeZ,
      windDir,
      windKt,
      gustKt,
      windStr,
      cavok,
      visM,
      ceilingFt,
      clouds: clouds.join(' ') || (cavok ? 'CAVOK' : 'NSC'),
      tempC,
      dewC,
      qnhHpa,
      category,
      source: 'METAR'
    };
  }

  /**
   * Fetch live METARs for active flight ICAOs + major French stations (1 CORS-open request!).
   */
  async function refreshMetars(extraIcaos, ptsIndex) {
    const reqSet = new Set(MAJOR_FR_AD);
    (extraIcaos || []).forEach(c => {
      const k = String(c || '').trim().toUpperCase();
      if (/^[A-Z]{4}$/.test(k)) reqSet.add(k);
    });
    const list = Array.from(reqSet);
    const url = 'https://metar.vatsim.net/' + encodeURIComponent(list.join(','));
    const res = await fetch(url, { cache: 'no-store' });
    if (!res.ok) throw new Error('METAR HTTP ' + res.status);
    const text = await res.text();
    const lines = text.split(/\r?\n/).map(l => l.trim()).filter(Boolean);

    let count = 0;
    lines.forEach(line => {
      const parsed = parseMetar(line);
      if (parsed && parsed.icao) {
        cache.byIcao[parsed.icao] = parsed;
        count++;
      }
    });

    // Open-Meteo real-time fallback for active flight aerodromes missing a live METAR (e.g. military LFMC off-hours)
    const missingActive = (extraIcaos || [])
      .map(c => String(c || '').trim().toUpperCase())
      .filter(c => /^[A-Z]{4}$/.test(c) && !cache.byIcao[c] && ptsIndex && ptsIndex[c]);

    for (const code of missingActive) {
      try {
        const pt = ptsIndex[code];
        const omUrl = `https://api.open-meteo.com/v1/forecast?latitude=${pt.lat.toFixed(4)}&longitude=${pt.lon.toFixed(4)}&current=temperature_2m,pressure_msl,wind_speed_10m,wind_direction_10m&wind_speed_unit=kn`;
        const omRes = await fetch(omUrl, { cache: 'no-store' });
        if (omRes.ok) {
          const j = await omRes.json();
          if (j && j.current) {
            const wDir = Math.round(j.current.wind_direction_10m || 0);
            const wKt = Math.round(j.current.wind_speed_10m || 0);
            const tC = Math.round(j.current.temperature_2m);
            const qnh = Math.round(j.current.pressure_msl || 1013);
            cache.byIcao[code] = {
              icao: code,
              raw: `${code} (Open-Meteo modèle) ${String(wDir).padStart(3, '0')}°/${wKt}kt · ${tC}°C · QNH ${qnh}`,
              timeZ: new Date().toISOString().slice(11, 16) + 'Z',
              windDir: wDir,
              windKt: wKt,
              gustKt: null,
              windStr: `${String(wDir).padStart(3, '0')}°/${wKt}kt`,
              cavok: false,
              visM: null,
              ceilingFt: null,
              clouds: 'Modèle Open-Meteo (pas de METAR)',
              tempC: tC,
              dewC: null,
              qnhHpa: qnh,
              category: 'UNK',
              source: 'Open-Meteo'
            };
            count++;
          }
        }
      } catch (e) { /* optional fallback */ }
    }

    cache.fetchedAt = new Date().toISOString();
    saveCache();
    return { count, fetchedAt: cache.fetchedAt };
  }

  function getMetar(icao) {
    const k = String(icao || '').trim().toUpperCase();
    return (k && cache.byIcao[k]) ? cache.byIcao[k] : null;
  }

  function getAllMetars() {
    return cache.byIcao || {};
  }

  function getMeta() {
    return {
      fetchedAt: cache.fetchedAt || '',
      count: Object.keys(cache.byIcao || {}).length
    };
  }

  function buildMetarPopupHtml(m) {
    const cat = CAT_COLORS[m.category] || CAT_COLORS.UNK;
    const visTxt = m.cavok ? 'CAVOK (≥10 km)' : (m.visM != null ? (m.visM >= 9999 ? '≥ 10 km' : `${m.visM} m`) : '—');
    const ceilTxt = m.ceilingFt != null ? `${m.ceilingFt} ft` : (m.cavok ? 'Aucun (<5000 ft)' : '—');
    return `
      <div style="font-size:12px;line-height:1.38;min-width:220px;">
        <div style="display:flex;align-items:center;justify-content:space-between;gap:6px;margin-bottom:4px;">
          <strong class="mono" style="font-size:13.5px;">${esc(m.icao)}</strong>
          <span style="background:${cat.bg};color:#fff;font-size:10px;font-weight:800;padding:2px 7px;border-radius:10px;">${cat.label} · ${esc(m.timeZ || '')}</span>
        </div>
        <div style="font-family:monospace;font-size:10.5px;background:#f1f5f9;color:#0f172a;padding:4px 6px;border-radius:5px;margin-bottom:6px;word-break:break-word;">
          ${esc(m.raw)}
        </div>
        <div style="display:grid;grid-template-columns:1fr 1fr;gap:3px 8px;font-size:11.5px;margin-bottom:6px;">
          <div>Vent : <b>${esc(m.windStr)}</b></div>
          <div>QNH : <b>${m.qnhHpa != null ? m.qnhHpa + ' hPa' : '—'}</b></div>
          <div>T° / Td : <b>${m.tempC != null ? m.tempC + '°C' : '—'}${m.dewC != null ? ' / ' + m.dewC + '°' : ''}</b></div>
          <div>Visi : <b>${esc(visTxt)}</b></div>
          <div style="grid-column:span 2;">Plafond : <b>${esc(ceilTxt)}</b> <span style="color:#64748b;">(${esc(m.clouds)})</span></div>
        </div>
        <div style="display:flex;gap:4px;flex-wrap:wrap;">
          <button type="button" class="btn btn-sm btn-primary" style="min-height:28px;font-size:11px;" data-action="qff-inject-metar-live" data-icao="${esc(m.icao)}">⚡ → Carton Live</button>
          <button type="button" class="btn btn-sm btn-success" style="min-height:28px;font-size:11px;" data-action="qff-inject-metar-prepa" data-icao="${esc(m.icao)}">📐 → Perfos Prépa</button>
        </div>
      </div>`;
  }

  /**
   * Draw ForeFlight-style colored METAR dots (VFR/MVFR/IFR/LIFR) onto a Leaflet LayerGroup.
   */
  function drawWeatherLayer(layerGroup, ptsIndex) {
    if (!layerGroup || !global.L || !ptsIndex) return 0;
    layerGroup.clearLayers();
    let count = 0;
    Object.values(cache.byIcao || {}).forEach(m => {
      const pt = ptsIndex[m.icao];
      if (!pt || typeof pt.lat !== 'number' || typeof pt.lon !== 'number') return;
      const cat = CAT_COLORS[m.category] || CAT_COLORS.UNK;
      const icon = global.L.divIcon({
        className: 'qff-mto-icon',
        html: `<div class="qff-mto-dot" style="background:${cat.bg};" title="${esc(m.icao)} ${cat.label}">
          <span>${esc(m.icao.slice(2))}</span>
        </div>`,
        iconSize: [24, 24],
        iconAnchor: [12, 12]
      });
      const mk = global.L.marker([pt.lat, pt.lon], { icon, zIndexOffset: 220 }).addTo(layerGroup);
      mk.bindPopup(buildMetarPopupHtml(m), { maxWidth: 290 });
      count++;
    });
    return count;
  }

  global.EfbWeather = {
    CAT_COLORS,
    parseMetar,
    refreshMetars,
    getMetar,
    getAllMetars,
    getMeta,
    buildMetarPopupHtml,
    drawWeatherLayer
  };
})(window);
