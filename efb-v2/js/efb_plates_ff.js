/* ==========================================================================
   efb-v2/js/efb_plates_ff.js — Gestionnaire Plates & Downloads façon ForeFlight
   - Catalogue complet des 132 terrains IFR France (1 989 vraies cartes SIA :
     Airport/Sol, Departure/SID, Arrival/STAR, Approach/IAC, Other/ATCSMAC)
     + toutes tes fiches PDF MIAC 2 locales !
   - Tri & Recherche identiques à ForeFlight (par OACI/ville/nom + 5 onglets
     Airport · Departure · Arrival · Approach · Other + Classeur de vol)
   - Rendu haute définition PDF.js (zéro blocage X-Frame-Options!) + Zoom +
     Pages + Apple Pencil + bouton "📌 Plate on Map" (hélico en direct dessus!)
   - Gestionnaire Downloads hors-ligne (IndexedDB) : par vol, par terrain,
     ou Pack Complet France AIRAC (auto-renouvelé tous les 28 jours)
   ========================================================================== */

(function (global) {
  'use strict';

  const BINDER_LS_KEY = 'qff_ff_binder_v1';
  const CACHE_IDX_LS_KEY = 'qff_sia_cached_ids_v1';
  const IDB_SIA_PREFIX = 'qff_sia_pdf_';

  const CAT_DEFS = [
    { id: 'all',       label: 'Toutes',    short: 'All',  col: '#38bdf8' },
    { id: 'airport',   label: 'Airport',   short: 'Sol',  col: '#f59e0b' },
    { id: 'departure', label: 'Departure', short: 'SID',  col: '#8b5cf6' },
    { id: 'arrival',   label: 'Arrival',   short: 'STAR', col: '#06b6d4' },
    { id: 'approach',  label: 'Approach',  short: 'IAC',  col: '#ec4899' },
    { id: 'other',     label: 'Other',     short: 'Aut.', col: '#64748b' }
  ];

  let cachedIds = loadCachedIds(); // Set of plate IDs stored offline in IndexedDB
  let pinnedBinder = loadBinder(); // [{ id, icao, name, cat, kind: 'sia'|'miac2', localPath, siaUrl, pdfId }]
  let downloadAbort = false;

  const ui = {
    mode: 'browser',    // 'browser' | 'viewer'
    search: '',
    selectedIcao: '',   // e.g. 'LFLY', 'LFMT', '__MIAC2__'
    cat: 'all',         // 'all' | 'airport' | 'departure' | 'arrival' | 'approach' | 'other'
    activePlate: null,  // currently viewed plate object
    pageNum: 1,
    numPages: 1,
    zoom: 1.5,
    dlState: null       // { running, done, total, ok, bytes, label }
  };

  function esc(s) {
    if (s == null) return '';
    return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }

  function loadCachedIds() {
    try {
      const arr = JSON.parse(localStorage.getItem(CACHE_IDX_LS_KEY) || '[]');
      return new Set(Array.isArray(arr) ? arr : []);
    } catch (e) { return new Set(); }
  }

  function saveCachedIds() {
    try { localStorage.setItem(CACHE_IDX_LS_KEY, JSON.stringify(Array.from(cachedIds))); } catch (e) { /* ignore */ }
  }

  function loadBinder() {
    try {
      const arr = JSON.parse(localStorage.getItem(BINDER_LS_KEY) || '[]');
      return Array.isArray(arr) ? arr : [];
    } catch (e) { return []; }
  }

  function saveBinder() {
    try { localStorage.setItem(BINDER_LS_KEY, JSON.stringify(pinnedBinder.slice(0, 24))); } catch (e) { /* ignore */ }
  }

  function getCatalog() {
    return global.APP_SIA_PLATES || { meta: { cycle: '', aerodromes: 0, totalCharts: 0 }, names: {}, ads: {} };
  }

  function getCachedCount() { return cachedIds.size; }

  /**
   * Fetch a SIA PDF ArrayBuffer (100% offline from IndexedDB if cached, else from same-origin ../data/sia_plates/ and auto-cache!).
   */
  async function loadPlatePdfBuffer(plate) {
    if (!plate) throw new Error('Fiche invalide');
    if (plate.kind === 'miac2') {
      if (!global.AiracEngine) throw new Error('IndexedDB indisponible');
      const rec = await global.AiracEngine.idbGet('miac2_pdf_' + plate.pdfId);
      if (!rec || !rec.buffer) throw new Error('PDF MIAC 2 introuvable en local');
      return rec.buffer;
    }

    // 1. Check IndexedDB offline cache first (0 ms, works in flight!)
    if (global.AiracEngine) {
      const cached = await global.AiracEngine.idbGet(IDB_SIA_PREFIX + plate.id);
      if (cached && cached.buffer && cached.buffer.byteLength > 100) {
        cachedIds.add(plate.id);
        return cached.buffer;
      }
    }

    // 2. Fetch from same-origin (HTTP/HTTPS) OR GitHub Pages CORS-* mirror (when opened via file:// on PC!)
    const GH_MIRROR = 'https://cornetto67.github.io/log-perfos-fnc-cgr/';
    const candidates = location.protocol === 'file:'
      ? [GH_MIRROR + plate.localPath]
      : ['../' + plate.localPath, GH_MIRROR + plate.localPath];

    let buf = null;
    let lastErr = null;
    for (const url of candidates) {
      try {
        const res = await fetch(url);
        if (res.ok) {
          const b = await res.arrayBuffer();
          if (b && b.byteLength > 100) { buf = b; break; }
        } else {
          lastErr = new Error(`HTTP ${res.status}`);
        }
      } catch (e) {
        lastErr = e;
      }
    }
    if (!buf) {
      throw new Error(`Fiche ${plate.name} inaccessible hors-ligne (${lastErr ? lastErr.message : 'réseau'}). Ouvrez en Wi-Fi ou utilisez le bouton SIA en ligne.`);
    }

    // Auto-cache into IndexedDB for offline flight!
    if (global.AiracEngine) {
      await global.AiracEngine.idbSet(IDB_SIA_PREFIX + plate.id, {
        id: plate.id,
        cycle: getCatalog().meta.cycle || '',
        buffer: buf
      });
      cachedIds.add(plate.id);
      saveCachedIds();
    }
    return buf;
  }

  /**
   * Bulk download a list of SIA plates into IndexedDB for 100% offline flight (ForeFlight Downloads!).
   */
  async function downloadPlatesBatch(platesList, label, onProgress) {
    if (!platesList || !platesList.length) return { ok: 0, total: 0 };
    downloadAbort = false;
    ui.dlState = { running: true, done: 0, total: platesList.length, ok: 0, bytes: 0, label };
    if (onProgress) onProgress(ui.dlState);

    const CONC = 6;
    let cursor = 0;

    async function worker() {
      while (cursor < platesList.length && !downloadAbort) {
        const idx = cursor++;
        const pl = platesList[idx];
        try {
          if (cachedIds.has(pl.id)) {
            ui.dlState.ok++;
          } else {
            const buf = await loadPlatePdfBuffer(pl);
            ui.dlState.ok++;
            ui.dlState.bytes += buf.byteLength;
          }
        } catch (e) { /* skip unavailable */ }
        ui.dlState.done++;
        if (onProgress && (ui.dlState.done % 4 === 0 || ui.dlState.done === ui.dlState.total)) {
          onProgress(ui.dlState);
        }
      }
    }

    await Promise.all(Array.from({ length: Math.min(CONC, platesList.length) }, () => worker()));
    saveCachedIds();
    const result = Object.assign({}, ui.dlState, { running: false });
    ui.dlState = null;
    if (onProgress) onProgress(result);
    return result;
  }

  function cancelDownload() { downloadAbort = true; }

  function siaToPlateObj(icao, ch) {
    return {
      id: ch.id,
      icao,
      name: ch.n,
      cat: ch.c,
      kind: 'sia',
      localPath: ch.l,
      siaUrl: ch.u,
      sz: ch.sz || null,
      geo: ch.g || null
    };
  }

  function miac2ToPlateObj(pf) {
    return {
      id: 'miac2_' + pf.id,
      pdfId: pf.id,
      icao: pf.icao || 'MIAC2',
      name: pf.name.replace(/\.pdf$/i, ''),
      cat: pf.type === 'SID' ? 'departure' : (pf.type === 'STAR' ? 'arrival' : 'approach'),
      kind: 'miac2',
      sz: pf.size ? Math.round(pf.size / 1024) : null
    };
  }

  function pinPlateToBinder(plate) {
    if (!plate || !plate.id) return;
    if (!pinnedBinder.some(x => x.id === plate.id)) {
      pinnedBinder.unshift(plate);
      saveBinder();
    }
  }

  function unpinPlate(plateId) {
    pinnedBinder = pinnedBinder.filter(x => x.id !== plateId);
    saveBinder();
    if (ui.activePlate && ui.activePlate.id === plateId) {
      ui.activePlate = pinnedBinder[0] || null;
      if (!ui.activePlate) ui.mode = 'browser';
    }
  }

  function getPlatesForIcao(icao) {
    const c = String(icao || '').trim().toUpperCase();
    const cat = getCatalog();
    const out = [];
    // Local MIAC 2 PDFs first (highest priority!)
    if (global.Miac2Manager) {
      global.Miac2Manager.getPdfsForIcao(c).forEach(pf => out.push(miac2ToPlateObj(pf)));
    }
    // Official SIA charts
    const list = (cat.ads && cat.ads[c]) || [];
    list.forEach(ch => out.push(siaToPlateObj(c, ch)));
    return out;
  }

  function getAllSiaPlates() {
    const cat = getCatalog();
    const out = [];
    Object.keys(cat.ads || {}).sort().forEach(ic => {
      (cat.ads[ic] || []).forEach(ch => out.push(siaToPlateObj(ic, ch)));
    });
    return out;
  }

  // =========================================================================
  // RENDER FOREFLIGHT PLATES VIEW (Binder Strip + Browser OR PDF.js Canvas Viewer)
  // =========================================================================
  function renderView(stageNum, navAll, ptsIndex) {
    const cat = getCatalog();
    const stageKey = stageNum === 1 ? 'etape1' : 'etape2';
    const nav = navAll[stageKey];
    const flightIcaos = Array.from(new Set([nav.dep, nav.arr, nav.dgmtCode].filter(Boolean)));
    const allMiac2 = global.Miac2Manager ? global.Miac2Manager.getAllPdfs().map(miac2ToPlateObj) : [];
    const getAdName = ic => {
      if (ptsIndex && ptsIndex[ic] && ptsIndex[ic].desc) return ptsIndex[ic].desc;
      const raw = (cat.names && cat.names[ic]) || '';
      return /valide/i.test(raw) ? '' : raw;
    };

    // Default selected airport to ARR or DEP if empty
    if (!ui.selectedIcao) {
      ui.selectedIcao = nav.arr || nav.dep || Object.keys(cat.ads || {})[0] || '';
    }

    const catColor = c => (CAT_DEFS.find(x => x.id === c) || CAT_DEFS[5]).col;

    // 1. TOP FOREFLIGHT BINDER STRIP (Pinned Plates + Quick Switch to Browser)
    const binderHtml = `
      <div class="qff-ff-binder-bar">
        <button type="button" class="qff-binder-tab ${ui.mode === 'browser' ? 'active' : ''}" data-ffp-cmd="show-browser">
          <span>➕</span><span>Cartes (${cat.meta.totalCharts || 0} SIA${allMiac2.length ? ' + ' + allMiac2.length + ' MIAC2' : ''})</span>
        </button>
        ${pinnedBinder.map(pl => `
          <div class="qff-pinned-chip ${ui.mode === 'viewer' && ui.activePlate && ui.activePlate.id === pl.id ? 'active' : ''}">
            <button type="button" class="qff-pin-open" data-ffp-open="${esc(pl.id)}">
              <i style="background:${pl.kind === 'miac2' ? '#b45309' : catColor(pl.cat)};"></i>
              <span>${esc(pl.icao)} · ${esc(pl.name)}</span>
            </button>
            <button type="button" class="qff-pin-x" data-ffp-unpin="${esc(pl.id)}" title="Retirer du classeur">×</button>
          </div>
        `).join('')}
      </div>`;

    // Progress bar if bulk download is running
    const dlBarHtml = ui.dlState ? `
      <div class="qff-dl-banner">
        <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;margin-bottom:5px;">
          <strong>📥 ${esc(ui.dlState.label)} : ${ui.dlState.done} / ${ui.dlState.total} (${ui.dlState.ok} OK)</strong>
          <button type="button" class="btn btn-sm btn-danger" data-ffp-cmd="cancel-dl">Annuler</button>
        </div>
        <div class="tile-preload-track"><div class="tile-preload-fill" style="width:${Math.round((ui.dlState.done / Math.max(1, ui.dlState.total)) * 100)}%;"></div></div>
      </div>` : '';

    // 2. VIEWER MODE (High-Res PDF.js Canvas + Zoom + Pages + Apple Pencil + Plate on Map!)
    if (ui.mode === 'viewer' && ui.activePlate) {
      const pl = ui.activePlate;
      const geoInfo = global.EfbPlateOnMap && global.EfbPlateOnMap.getEffectiveGeo ? global.EfbPlateOnMap.getEffectiveGeo(pl) : null;
      const isGeo = !!geoInfo;
      const isCached = pl.kind === 'miac2' || cachedIds.has(pl.id);

      return `
        ${binderHtml}
        ${dlBarHtml}
        <div class="qff-plate-stage">
          <div class="qff-plate-stage-hdr">
            <div>
              <span class="plate-badge" style="background:${pl.kind === 'miac2' ? '#b45309' : catColor(pl.cat)};">
                ${pl.kind === 'miac2' ? '🎖 MIAC 2' : esc(pl.cat.toUpperCase())}
              </span>
              <strong style="margin-left:6px;color:#fff;font-size:13.5px;">${esc(pl.icao)} — ${esc(pl.name)}</strong>
              <span id="qff-ff-cache-badge" class="pill ${isCached ? 'pill-ok' : ''}" style="margin-left:5px;font-size:10px;">${isCached ? '✓ Hors-ligne' : '☁ En ligne'}</span>
            </div>
            <div class="flex-row" style="gap:5px;flex-wrap:wrap;">
              <button type="button" class="btn btn-sm btn-primary" data-ffp-cmd="plate-on-map" title="Superposer cette vraie fiche sur la carte avec le Fennec dessus !">
                📌 ${isGeo ? 'Afficher sur Carte' : 'Plate on Map (Caler)'}
              </button>
              ${isGeo ? `<button type="button" class="btn btn-sm" data-ffp-cmd="recal-plate" title="Recaler les 2 points">🎯 Recaler</button>` : ''}
              <button type="button" class="btn btn-sm" data-ffp-cmd="zoom-out">−</button>
              <button type="button" class="btn btn-sm" data-ffp-cmd="zoom-in">+</button>
              ${ui.numPages > 1 ? `
                <button type="button" class="btn btn-sm" data-ffp-cmd="prev-page">◀</button>
                <span class="mono" style="font-size:11.5px;">${ui.pageNum}/${ui.numPages}</span>
                <button type="button" class="btn btn-sm" data-ffp-cmd="next-page">▶</button>
              ` : ''}
              ${pl.siaUrl ? `<a href="${esc(pl.siaUrl)}" target="_blank" rel="noopener" class="btn btn-sm">↗ SIA</a>` : ''}
            </div>
          </div>
          <div id="qff-ff-annot-slot" class="qff-annot-slot"></div>
          <div id="qff-ff-pdf-scroll" style="overflow:auto;max-height:74vh;background:#0b111b;padding:8px;text-align:center;">
            <div id="qff-ff-annot-host" style="position:relative;display:inline-block;min-height:240px;">
              <canvas id="qff-ff-pdf-canvas" style="display:block;max-width:100%;height:auto;border-radius:4px;box-shadow:0 4px 18px rgba(0,0,0,.5);"></canvas>
              <div id="qff-ff-pdf-status" style="padding:32px;color:#7dd3fc;font-size:13px;">⏳ Rendu haute définition PDF.js…</div>
            </div>
          </div>
        </div>`;
    }

    // 3. FOREFLIGHT PLATES BROWSER (Search + Flight Quick Chips + 5 Category Tabs + Airport Charts!)
    const q = ui.search.trim().toUpperCase();
    let matchingPlates = [];
    let airportMatches = [];

    if (q) {
      // Search across ALL 132 airports AND all 1,989 SIA plates + MIAC 2 plates!
      Object.keys(cat.ads || {}).sort().forEach(ic => {
        const adName = getAdName(ic);
        const adHit = ic.includes(q) || adName.toUpperCase().includes(q);
        if (adHit) airportMatches.push({ icao: ic, name: adName, count: (cat.ads[ic] || []).length });
        (cat.ads[ic] || []).forEach(ch => {
          if (adHit || ch.n.toUpperCase().includes(q) || ch.f.toUpperCase().includes(q)) {
            matchingPlates.push(siaToPlateObj(ic, ch));
          }
        });
      });
      allMiac2.forEach(pl => {
        if (`${pl.icao} ${pl.name}`.toUpperCase().includes(q)) matchingPlates.unshift(pl);
      });
    } else if (ui.selectedIcao === '__MIAC2__') {
      matchingPlates = allMiac2;
    } else {
      matchingPlates = getPlatesForIcao(ui.selectedIcao);
    }

    // Category counts BEFORE filtering by category tab
    const catCounts = { all: matchingPlates.length, airport: 0, departure: 0, arrival: 0, approach: 0, other: 0 };
    matchingPlates.forEach(p => { if (catCounts[p.cat] != null) catCounts[p.cat]++; });

    const visiblePlates = ui.cat === 'all' ? matchingPlates : matchingPlates.filter(p => p.cat === ui.cat);
    const curAdName = getAdName(ui.selectedIcao);

    return `
      ${binderHtml}
      ${dlBarHtml}

      <!-- ForeFlight Search + Flight Airport Quick Switcher -->
      <div class="efb-ctrl-card" style="padding:10px;">
        <div style="display:flex;gap:6px;flex-wrap:wrap;align-items:center;margin-bottom:8px;">
          <input type="text" id="qff-ff-search" class="cell-input" style="flex:1;min-width:190px;background:#0b111b;color:#fff;border-color:rgba(255,255,255,.18);min-height:38px;font-size:13px;"
            placeholder="🔍 Rechercher terrain (LFLY, LFMT, LFMC, Lyon) ou carte (RNP 16, ADC)…" value="${esc(ui.search)}">
          ${ui.search ? `<button type="button" class="btn btn-sm" data-ffp-cmd="clear-search">✕</button>` : ''}
          <button type="button" class="btn btn-sm" style="background:#b45309;color:#fff;border-color:#b45309;min-height:38px;" data-action="miac2-import-pdfs">+ PDF MIAC 2</button>
        </div>

        <!-- Flight Quick Airports + MIAC 2 + All Airports Dropdown -->
        <div style="display:flex;gap:5px;flex-wrap:wrap;align-items:center;margin-bottom:8px;">
          ${flightIcaos.map(ic => `
            <button type="button" class="qff-mb-btn ${!q && ui.selectedIcao === ic ? 'active' : ''}" data-ffp-icao="${esc(ic)}">
              ✈ ${esc(ic)} (${getPlatesForIcao(ic).length})
            </button>`).join('')}
          <button type="button" class="qff-mb-btn ${!q && ui.selectedIcao === '__MIAC2__' ? 'active' : ''}" style="border-color:rgba(245,158,11,.55);" data-ffp-icao="__MIAC2__">
            🎖 MIAC 2 (${allMiac2.length})
          </button>
          <select id="qff-ff-ad-select" class="cell-input" style="width:auto;min-width:155px;min-height:32px;background:#0b111b;color:#fff;font-size:12px;">
            <option value="">— 132 terrains SIA —</option>
            ${Object.keys(cat.ads || {}).sort().map(ic => `
              <option value="${esc(ic)}" ${ui.selectedIcao === ic ? 'selected' : ''}>${esc(ic)}${getAdName(ic) ? ' · ' + esc(getAdName(ic).slice(0, 22)) : ''} (${(cat.ads[ic] || []).length})</option>
            `).join('')}
          </select>
        </div>

        <!-- ForeFlight 5 Category Segmented Filter -->
        <div class="qff-ff-cats">
          ${CAT_DEFS.map(cd => `
            <button type="button" class="qff-ff-cat-btn ${ui.cat === cd.id ? 'active' : ''}" style="${ui.cat === cd.id ? 'border-color:' + cd.col + ';background:' + cd.col + '26;' : ''}" data-ffp-cat="${cd.id}">
              <span>${cd.label}</span>
              <span class="qff-cat-cnt">${catCounts[cd.id] || 0}</span>
            </button>
          `).join('')}
        </div>
      </div>

      <!-- ForeFlight Offline Downloads Bar (Route Pack vs Full France AIRAC!) -->
      <div class="efb-lock-banner" style="margin-bottom:10px;">
        <span>📦 <strong>AIRAC ${esc(cat.meta.cycle || '—')}</strong> · <b>${cachedIds.size}</b> / ${cat.meta.totalCharts || 0} fiches SIA en cache hors-ligne</span>
        <div class="flex-row" style="gap:5px;flex-wrap:wrap;">
          ${flightIcaos.length ? `<button type="button" class="btn btn-sm btn-primary" data-ffp-cmd="dl-flight">📥 Vol (${flightIcaos.join('/')})</button>` : ''}
          ${!q && ui.selectedIcao && ui.selectedIcao !== '__MIAC2__' ? `<button type="button" class="btn btn-sm" data-ffp-cmd="dl-icao">📥 ${esc(ui.selectedIcao)}</button>` : ''}
          <button type="button" class="btn btn-sm btn-success" data-ffp-cmd="dl-all" title="Télécharger toutes les fiches officielles SIA France en cache hors-ligne">📥 Tout France (${cat.meta.totalCharts || 0})</button>
        </div>
      </div>

      <!-- Matching Plates List (ForeFlight Clean Grouped Rows) -->
      <div class="qff-plate-stage">
        <div class="qff-plate-stage-hdr">
          <strong style="color:#fff;">
            ${q ? `🔍 Résultats pour « ${esc(q)} » (${visiblePlates.length})` : (ui.selectedIcao === '__MIAC2__' ? '🎖 Fiches PDF MIAC 2 Locales' : `${esc(ui.selectedIcao)}${curAdName ? ' — ' + esc(curAdName) : ''} (${visiblePlates.length} cartes)`)}
          </strong>
          <span style="font-size:11px;color:#94a3b8;">Touchez une carte pour l'ouvrir · 📌 pour la poser sur Maps</span>
        </div>

        ${airportMatches.length && q ? `
          <div style="padding:6px 10px;background:#101826;border-bottom:1px solid rgba(255,255,255,.08);display:flex;gap:5px;flex-wrap:wrap;">
            ${airportMatches.slice(0, 8).map(a => `
              <button type="button" class="qff-wp-bubble is-ad" data-ffp-icao="${esc(a.icao)}">${esc(a.icao)} (${a.count})</button>
            `).join('')}
          </div>` : ''}

        <div class="qff-ff-plate-list">
          ${visiblePlates.slice(0, 120).map(pl => {
            const cCol = pl.kind === 'miac2' ? '#b45309' : catColor(pl.cat);
            const isCached = pl.kind === 'miac2' || cachedIds.has(pl.id);
            const geoInfo = global.EfbPlateOnMap && global.EfbPlateOnMap.getEffectiveGeo ? global.EfbPlateOnMap.getEffectiveGeo(pl) : null;
            const isGeo = !!geoInfo;
            return `
              <div class="qff-ff-row">
                <span class="qff-ff-cbar" style="background:${cCol};"></span>
                <button type="button" class="qff-ff-row-main" data-ffp-pick="${esc(pl.id)}">
                  <div class="qff-ff-row-title">
                    <span class="mono" style="color:#38bdf8;margin-right:6px;">${esc(pl.icao)}</span>
                    <strong>${esc(pl.name)}</strong>
                  </div>
                  <div class="qff-ff-row-sub">
                    <span>${pl.kind === 'miac2' ? '🎖 MIAC 2 Local' : esc(pl.cat.toUpperCase())}</span>
                    ${pl.sz ? ` · <span>${pl.sz} Ko</span>` : ''}
                    ${isCached ? ' · <span style="color:#30d158;font-weight:700;">✓ Hors-ligne</span>' : ''}
                    ${isGeo ? ` · <span style="color:#38bdf8;font-weight:700;">📌 ${geoInfo.source === 'auto' ? 'Auto-GeoRef' : 'GeoRef'}</span>` : ''}
                  </div>
                </button>
                <button type="button" class="btn btn-sm ${isGeo ? 'btn-primary' : ''}" style="min-height:34px;flex-shrink:0;" data-ffp-tomap="${esc(pl.id)}" title="${isGeo ? 'Afficher directement sur la carte (auto-géoréférencée)' : 'Caler et poser sur la carte'}">📌</button>
              </div>`;
          }).join('') || `
            <div style="padding:26px;text-align:center;color:#94a3b8;font-size:13px;">
              Aucune carte trouvée${ui.selectedIcao === '__MIAC2__' ? ' — cliquez sur <b>+ PDF MIAC 2</b> pour importer vos fiches militaires.' : '.'}
            </div>`}
          ${visiblePlates.length > 120 ? `<div style="padding:10px;text-align:center;color:#94a3b8;font-size:11.5px;">Affinez la recherche pour voir les ${visiblePlates.length - 120} cartes suivantes…</div>` : ''}
        </div>
      </div>`;
  }

  /**
   * Bind all interactive events + render active PDF onto PDF.js canvas + attach Apple Pencil!
   */
  function bindView(container, stageNum, navAll, ptsIndex, callbacks) {
    const stageKey = stageNum === 1 ? 'etape1' : 'etape2';
    const nav = navAll[stageKey];
    const flightIcaos = Array.from(new Set([nav.dep, nav.arr, nav.dgmtCode].filter(Boolean)));
    const allMiac2 = global.Miac2Manager ? global.Miac2Manager.getAllPdfs().map(miac2ToPlateObj) : [];

    function findPlateById(pid) {
      const cat = getCatalog();
      // Prefer live catalog entry so fresh AIRAC auto-georef (`ch.g`) always applies even to previously pinned chips!
      for (const ic of Object.keys(cat.ads || {})) {
        const ch = (cat.ads[ic] || []).find(x => x.id === pid);
        if (ch) return siaToPlateObj(ic, ch);
      }
      let hit = allMiac2.find(x => x.id === pid);
      if (hit) return hit;
      hit = pinnedBinder.find(x => x.id === pid);
      if (hit) return hit;
      return null;
    }

    function suggestedPointsForIcao(icao) {
      const codes = [icao];
      if (global.ProcEngine) {
        [...global.ProcEngine.getDepProcedures(icao), ...global.ProcEngine.getStarProcedures(icao), ...global.ProcEngine.getIapProcedures(icao)]
          .forEach(pr => (pr.l || []).forEach(lg => { if (lg[0] && codes.length < 30) codes.push(lg[0]); }));
      }
      return Array.from(new Set(codes));
    }

    async function sendPlateToMap(plate, forceRecal = false) {
      if (!plate || !global.EfbPlateOnMap) return;
      try {
        const buf = await loadPlatePdfBuffer(plate);
        const sug = suggestedPointsForIcao(plate.icao);
        if (!forceRecal && global.EfbPlateOnMap.hasGeoRef(plate)) {
          await global.EfbPlateOnMap.showCalibratedPlate(plate, buf, () => sendPlateToMap(plate, true));
          if (callbacks.onJumpMaps) callbacks.onJumpMaps();
          if (callbacks.onToast) callbacks.onToast(`📌 Fiche ${plate.icao} ${plate.name} affichée sur Maps !`);
        } else {
          await global.EfbPlateOnMap.openCalibrationModal(plate, buf, ptsIndex, sug, () => {
            if (callbacks.onJumpMaps) callbacks.onJumpMaps();
            if (callbacks.onToast) callbacks.onToast(`📌 Fiche ${plate.icao} ${plate.name} géoréférencée sur Maps !`);
          });
        }
      } catch (err) {
        if (callbacks.onToast) callbacks.onToast('⚠ ' + (err.message || err));
      }
    }

    // Search box (preserve focus!)
    const sInp = document.getElementById('qff-ff-search');
    if (sInp) {
      sInp.oninput = () => {
        ui.search = sInp.value;
        if (callbacks.onRender) callbacks.onRender(true);
      };
    }

    const adSel = document.getElementById('qff-ff-ad-select');
    if (adSel) {
      adSel.onchange = () => {
        if (adSel.value) {
          ui.selectedIcao = adSel.value;
          ui.search = '';
          ui.cat = 'all';
          if (callbacks.onRender) callbacks.onRender();
        }
      };
    }

    container.querySelectorAll('[data-ffp-icao]').forEach(b => {
      b.onclick = () => {
        ui.selectedIcao = b.dataset.ffpIcao;
        ui.search = '';
        ui.cat = 'all';
        if (callbacks.onRender) callbacks.onRender();
      };
    });

    container.querySelectorAll('[data-ffp-cat]').forEach(b => {
      b.onclick = () => {
        ui.cat = b.dataset.ffpCat;
        if (callbacks.onRender) callbacks.onRender();
      };
    });

    container.querySelectorAll('[data-ffp-pick], [data-ffp-open]').forEach(b => {
      b.onclick = () => {
        const id = b.dataset.ffpPick || b.dataset.ffpOpen;
        const pl = findPlateById(id);
        if (!pl) return;
        pinPlateToBinder(pl);
        ui.activePlate = pl;
        ui.pageNum = 1;
        ui.numPages = 1;
        ui.mode = 'viewer';
        if (callbacks.onRender) callbacks.onRender();
      };
    });

    container.querySelectorAll('[data-ffp-unpin]').forEach(b => {
      b.onclick = () => {
        unpinPlate(b.dataset.ffpUnpin);
        if (callbacks.onRender) callbacks.onRender();
      };
    });

    container.querySelectorAll('[data-ffp-tomap]').forEach(b => {
      b.onclick = () => {
        const pl = findPlateById(b.dataset.ffpTomap);
        if (pl) sendPlateToMap(pl, false);
      };
    });

    container.querySelectorAll('[data-ffp-cmd]').forEach(b => {
      b.onclick = async () => {
        const cmd = b.dataset.ffpCmd;
        if (cmd === 'show-browser') { ui.mode = 'browser'; if (callbacks.onRender) callbacks.onRender(); }
        else if (cmd === 'clear-search') { ui.search = ''; if (callbacks.onRender) callbacks.onRender(); }
        else if (cmd === 'zoom-in') { ui.zoom = Math.min(3.0, ui.zoom + 0.3); if (callbacks.onRender) callbacks.onRender(); }
        else if (cmd === 'zoom-out') { ui.zoom = Math.max(0.8, ui.zoom - 0.3); if (callbacks.onRender) callbacks.onRender(); }
        else if (cmd === 'prev-page' && ui.pageNum > 1) { ui.pageNum--; if (callbacks.onRender) callbacks.onRender(); }
        else if (cmd === 'next-page' && ui.pageNum < ui.numPages) { ui.pageNum++; if (callbacks.onRender) callbacks.onRender(); }
        else if (cmd === 'plate-on-map' && ui.activePlate) { sendPlateToMap(ui.activePlate, false); }
        else if (cmd === 'recal-plate' && ui.activePlate) { sendPlateToMap(ui.activePlate, true); }
        else if (cmd === 'cancel-dl') { cancelDownload(); }
        else if (cmd === 'dl-flight') {
          const batch = [];
          flightIcaos.forEach(ic => getPlatesForIcao(ic).filter(p => p.kind === 'sia').forEach(p => batch.push(p)));
          const r = await downloadPlatesBatch(batch, `Fiches du vol (${flightIcaos.join('/')})`, () => callbacks.onRender && callbacks.onRender());
          if (callbacks.onToast) callbacks.onToast(`✅ ${r.ok}/${r.total} fiches SIA du vol prêtes hors-ligne !`);
        } else if (cmd === 'dl-icao') {
          const batch = getPlatesForIcao(ui.selectedIcao).filter(p => p.kind === 'sia');
          const r = await downloadPlatesBatch(batch, `Fiches ${ui.selectedIcao}`, () => callbacks.onRender && callbacks.onRender());
          if (callbacks.onToast) callbacks.onToast(`✅ ${r.ok}/${r.total} fiches ${ui.selectedIcao} prêtes hors-ligne !`);
        } else if (cmd === 'dl-all') {
          const all = getAllSiaPlates();
          if (!confirm(`Télécharger les ${all.length} fiches officielles SIA France en cache hors-ligne sur cet appareil (~120 Mo en Wi-Fi) ?`)) return;
          const r = await downloadPlatesBatch(all, `Pack France AIRAC ${getCatalog().meta.cycle || ''}`, () => callbacks.onRender && callbacks.onRender());
          if (callbacks.onToast) callbacks.onToast(`✅ Pack France : ${r.ok}/${r.total} fiches SIA prêtes 100 % hors-ligne !`);
        }
      };
    });

    // Render active PDF via PDF.js + attach Apple Pencil Annotations!
    if (ui.mode === 'viewer' && ui.activePlate) {
      const pl = ui.activePlate;
      const canvas = document.getElementById('qff-ff-pdf-canvas');
      const stEl = document.getElementById('qff-ff-pdf-status');
      const aSlot = document.getElementById('qff-ff-annot-slot');
      const aHost = document.getElementById('qff-ff-annot-host');

      if (canvas && global.EfbPlateOnMap) {
        loadPlatePdfBuffer(pl).then(async buf => {
          const info = await global.EfbPlateOnMap.renderPdfToCanvas(buf, ui.pageNum, canvas, ui.zoom);
          ui.numPages = info.numPages;
          if (stEl) stEl.style.display = 'none';
          const cb = document.getElementById('qff-ff-cache-badge');
          if (cb) { cb.className = 'pill pill-ok'; cb.textContent = '✓ Hors-ligne'; }
          if (aSlot && aHost && global.EfbAnnotate) {
            global.EfbAnnotate.attach(aHost, aSlot, `ffp_${pl.id}_p${ui.pageNum}`);
          }
        }).catch(err => {
          if (stEl) {
            stEl.innerHTML = `
              <div style="max-width:440px;margin:0 auto;">
                <div style="color:#fca5a5;margin-bottom:10px;">⚠ ${esc(err.message || err)}</div>
                ${pl.siaUrl ? `<a href="${esc(pl.siaUrl)}" target="_blank" rel="noopener" class="btn btn-primary">📑 Ouvrir la fiche officielle SIA en ligne ↗</a>` : ''}
              </div>`;
          }
        });
      }
    }
  }

  function openAirportPlates(icao) {
    const c = String(icao || '').trim().toUpperCase();
    if (!c) return;
    ui.selectedIcao = c;
    ui.search = '';
    ui.cat = 'all';
    ui.mode = 'browser';
  }

  /**
   * Find the best matching official SIA chart (preferring auto-georeferenced!) for a procedure or airport ground chart.
   */
  function findBestSiaPlate(icao, role, procObj) {
    const plates = getPlatesForIcao(icao);
    if (!plates.length) return null;
    const isGeo = p => !!(global.EfbPlateOnMap && global.EfbPlateOnMap.hasGeoRef(p));

    if (role === 'airport') {
      const adcs = plates.filter(p => p.cat === 'airport');
      adcs.sort((a, b) => (isGeo(b) - isGeo(a)) || (/ADC/i.test(b.name) - /ADC/i.test(a.name)));
      return adcs[0] || plates[0];
    }

    const wantCat = role === 'dep' ? 'departure' : (role === 'star' ? 'arrival' : 'approach');
    const pool = plates.filter(p => p.cat === wantCat);
    if (!pool.length) return null;

    const pName = ((procObj && procObj.n) || '').toUpperCase();
    const pRwy = ((procObj && procObj.r) || '').toUpperCase().replace(/[^0-9LRC]/g, '');
    const pType = ((procObj && procObj.t) || '').toUpperCase();
    // Extract runway digits like 16, 04L, 34R from proc name if r missing
    const mRwy = pRwy || ((pName.match(/\b(?:RWY|RW)?\s*(\d{2}[LRC]?)\b/) || [])[1] || '');
    const tokens = pName.replace(/[^A-Z0-9]+/g, ' ').split(' ').filter(t => t.length >= 2 && !['RWY', 'VIA', 'RNAV', 'FNA', 'INA'].includes(t));

    let best = null, bestScore = -1;
    for (const pl of pool) {
      const up = (pl.name || '').toUpperCase();
      let sc = 0;
      if (isGeo(pl)) sc += 30;
      if (mRwy && new RegExp(`(?:RWY\\s*|\\b)${mRwy}\\b`).test(up)) sc += 40;
      if (pType && up.includes(pType)) sc += 20;
      if (wantCat === 'approach' && /\bFNA\b/.test(up)) sc += 12;
      if (wantCat === 'approach' && /\bRNP\b/.test(pName) && /\bRNP\b/.test(up)) sc += 18;
      if (wantCat === 'approach' && /\bILS\b/.test(pName) && /\bILS\b/.test(up)) sc += 18;
      tokens.forEach(tok => { if (up.includes(tok)) sc += 6; });
      if (sc > bestScore) { bestScore = sc; best = pl; }
    }
    return best || pool[0];
  }

  /**
   * 1-tap Plate on Map directly from the Maps sidebar (auto-georeferenced SIA chart -> instant overlay!)
   */
  async function overlayPlateOnMapQuick(plate, ptsIndex, onToast) {
    if (!plate || !global.EfbPlateOnMap) return false;
    try {
      const buf = await loadPlatePdfBuffer(plate);
      if (global.EfbPlateOnMap.hasGeoRef(plate)) {
        await global.EfbPlateOnMap.showCalibratedPlate(plate, buf, () =>
          global.EfbPlateOnMap.openCalibrationModal(plate, buf, ptsIndex, [plate.icao], () => {})
        );
        if (onToast) onToast(`📌 ${plate.icao} ${plate.name} affichée en transparence sur la carte`);
        return true;
      }
      await global.EfbPlateOnMap.openCalibrationModal(plate, buf, ptsIndex, [plate.icao], () => {
        if (onToast) onToast(`📌 ${plate.icao} ${plate.name} calée et affichée sur la carte`);
      });
      return true;
    } catch (err) {
      if (onToast) onToast('⚠ ' + (err.message || err));
      return false;
    }
  }

  global.EfbPlatesFF = {
    ui,
    getCatalog,
    getCachedCount,
    getPlatesForIcao,
    getAllSiaPlates,
    loadPlatePdfBuffer,
    downloadPlatesBatch,
    cancelDownload,
    openAirportPlates,
    findBestSiaPlate,
    overlayPlateOnMapQuick,
    renderView,
    bindView
  };
})(window);
