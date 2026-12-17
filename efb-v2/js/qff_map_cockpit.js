/* ==========================================================================
   efb-v2/js/qff_map_cockpit.js — Interface ForeFlight Mobile Maps ("QuasiForeFlight")
   Remplace la barre multi-boutons par une interface ForeFlight pure :
     • 1 seule barre translucide sombre 46 px : [🗂 Calques] [FPL] [⛰ Profil] | [🧭] [📡 GNSS] [🔍 D→]
     • Popover flottant "Calques" (Fonds de carte + Surcouches + MTO + Anneaux + Pré-charger)
     • Popover flottant "GNSS" (GPS iPad, Simu vol, Trace, Centrer, GPX)
     • Tiroir FPL flottant semi-transparent (bulles points colorées + SID/STAR/Percée)
     • Tiroir Profil Vertical Relief SRTM + ligne ALTI STAB. N-1
     • Bandeau Instruments sombre ForeFlight (GS, TRK, ALT, NEXT/ETE, TR0 ARR, STAB N-1)
     • Auto-montage Apple Pencil sur Fiches SIA & PDF MIAC 2
   ========================================================================== */

(function (global) {
  'use strict';

  let fullMapRef = null;
  let weatherLayer = null;
  let ringsLayer = null;

  if (global.L && typeof global.L.map === 'function' && !global.L._qffPatched) {
    const origMap = global.L.map;
    global.L.map = function (id, opts) {
      const m = origMap.apply(this, arguments);
      const mapId = typeof id === 'string' ? id : (id && id.id);
      if (mapId === 'map-fs-canvas') {
        fullMapRef = m;
        weatherLayer = global.L.layerGroup().addTo(m);
        ringsLayer = global.L.layerGroup().addTo(m);
        if (global.EfbPlateOnMap) global.EfbPlateOnMap.attachToMap(m);
      }
      return m;
    };
    global.L._qffPatched = true;
  }

  const qffUi = {
    openPopover: null,     // null | 'layers' | 'gnss'
    showFplDrawer: false,  // ForeFlight Left Slide-Out Route Builder (opened via ☰ Burger!)
    drawerView: 'edit',    // 'edit' (Gros Pavés) | 'navlog' (Tableau) | 'auto' (Générateur Autorouter/SIA)
    selectedWpIdx: null,   // Index of tapped waypoint card (opens contextual Action Sheet)
    wpActionMode: null,    // null | 'replace' | 'insertAfter'
    insertLegIdx: null,    // Direct-on-leg inline search box between listIdx and listIdx+1!
    addBeforeArr: true,    // Smart bottom insert: insert before ARR airport by default when >= 2 pts!
    showParamsBar: false,  // Quick Departure Fuel / Vp / Vent panel inside drawer
    showClearBar: false,   // 1-tap Clear FPL confirmation bar (Active stage / All stages)
    editingDgmt: false,    // Quick Alternate airport picker
    autoDep: '',           // Auto-router inputs & cached results
    autoArr: '',
    autoFl: 6000,
    autoProcs: true,
    autoVia: '',
    autoLoadingOnline: false,
    autoResult: null,      // { dep, arr, regime, cruiseFt, proposals: [...], alternates: [...] }
    autoSelectedAltn: '',
    trackUp: false,
    showRings: true,
    showWeather: false,
    showProfile: false,
    cachedProfile: null,
    profileSig: ''
  };

  let lastCtx = null; // { navAll, stageNum, state, ptsIndex, liveBundle, unit, onJumpCarton, onSetStage }

  function esc(s) {
    if (s == null) return '';
    return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }

  function clickLegacyMapCmd(cmd) {
    const ov = document.getElementById('map-fullscreen-overlay');
    if (!ov) return;
    const btn = ov.querySelector(`.map-fs-bar [data-map-cmd="${cmd}"]`);
    if (btn) btn.click();
  }

  function clickLegacyMapToggle(toggleKey) {
    const ov = document.getElementById('map-fullscreen-overlay');
    if (!ov) return;
    const btn = ov.querySelector(`.map-fs-bar [data-map-toggle="${toggleKey}"]`);
    if (btn) btn.click();
  }

  function applyTrackUpRotation(trackDeg) {
    const canvas = document.getElementById('map-fs-canvas');
    if (!canvas) return;
    if (!qffUi.trackUp || trackDeg == null || !Number.isFinite(trackDeg)) {
      canvas.style.transform = '';
      canvas.classList.remove('qff-trackup-active');
      return;
    }
    canvas.classList.add('qff-trackup-active');
    canvas.style.transform = `rotate(${(-trackDeg).toFixed(1)}deg)`;
  }

  function updateRangeRings(gnssSnap) {
    if (!ringsLayer || !global.L) return;
    ringsLayer.clearLayers();
    if (!qffUi.showRings || !gnssSnap || !gnssSnap.active || !gnssSnap.telemetry || !gnssSnap.telemetry.fix) return;

    const fix = gnssSnap.telemetry.fix;
    const spdKt = fix.speedKt >= 35 ? fix.speedKt : 110;
    const rings = fix.speedKt >= 35
      ? [
          { nm: (spdKt * 2) / 60, lbl: `2' (${((spdKt * 2) / 60).toFixed(1)} Nm)` },
          { nm: (spdKt * 5) / 60, lbl: `5' (${((spdKt * 5) / 60).toFixed(1)} Nm)` },
          { nm: (spdKt * 10) / 60, lbl: `10' (${((spdKt * 10) / 60).toFixed(1)} Nm)` }
        ]
      : [
          { nm: 5, lbl: '5 Nm' },
          { nm: 10, lbl: '10 Nm' },
          { nm: 20, lbl: '20 Nm' }
        ];

    rings.forEach((rg, idx) => {
      global.L.circle([fix.lat, fix.lon], {
        radius: rg.nm * 1852,
        color: idx === 0 ? '#38bdf8' : 'rgba(56,189,248,0.6)',
        weight: idx === 0 ? 1.6 : 1.1,
        dashArray: idx === 0 ? '4 4' : '6 6',
        fill: false,
        interactive: false
      }).addTo(ringsLayer);

      global.L.marker([fix.lat + rg.nm / 60, fix.lon], {
        interactive: false,
        icon: global.L.divIcon({
          className: 'qff-ring-lbl',
          html: `<span>${rg.lbl}</span>`,
          iconSize: [74, 14],
          iconAnchor: [37, 7]
        })
      }).addTo(ringsLayer);
    });
  }

  function updateWeatherDots() {
    if (!weatherLayer || !global.EfbWeather || !lastCtx) return;
    if (!qffUi.showWeather) {
      weatherLayer.clearLayers();
      return;
    }
    global.EfbWeather.drawWeatherLayer(weatherLayer, lastCtx.ptsIndex);
  }

  async function refreshProfileDrawer(forceOnline = false) {
    const slot = document.getElementById('qff-profile-drawer');
    if (!slot || !lastCtx || !global.EfbProfile) return;
    if (!qffUi.showProfile) {
      slot.classList.add('hidden');
      return;
    }
    slot.classList.remove('hidden');

    const stKey = lastCtx.stageNum === 1 ? 'etape1' : 'etape2';
    const navStage = lastCtx.navAll[stKey];
    const stState = lastCtx.state[stKey];
    const sampled = global.EfbProfile.sampleStageRoute(navStage, stState);

    if (!sampled) {
      slot.innerHTML = `<div style="padding:10px;text-align:center;color:#94a3b8;font-size:12px;">Aucune route chargée pour le profil vertical.</div>`;
      return;
    }

    if (forceOnline || !qffUi.cachedProfile || qffUi.profileSig !== sampled.sig) {
      slot.innerHTML = `<div style="padding:12px;text-align:center;color:#7dd3fc;font-size:12px;">⏳ Chargement du relief SRTM le long de la route…</div>`;
      const prof = await global.EfbProfile.getTerrainProfile(navStage, stState, forceOnline);
      qffUi.cachedProfile = prof;
      qffUi.profileSig = prof ? prof.sig : '';
    }

    const gnssSnap = global.GnssEngine ? global.GnssEngine.getSnapshot() : null;
    const fix = gnssSnap && gnssSnap.active && gnssSnap.telemetry ? gnssSnap.telemetry.fix : null;
    const liveStab = lastCtx.liveBundle && lastCtx.liveBundle.enrouteCol ? lastCtx.liveBundle.enrouteCol.altiStab : null;

    slot.innerHTML = `
      <div style="position:relative;">
        <button type="button" class="qff-prof-close" id="qff-prof-close-btn" title="Fermer le profil">✕</button>
        ${global.EfbProfile.renderProfileSvg(qffUi.cachedProfile, liveStab, fix)}
      </div>`;

    const cBtn = document.getElementById('qff-prof-close-btn');
    if (cBtn) {
      cBtn.onclick = () => {
        qffUi.showProfile = false;
        syncOverlayChrome();
      };
    }
  }

  function renderInstrumentStrip() {
    const strip = document.getElementById('qff-inst-strip');
    if (!strip || !lastCtx) return;

    const snap = global.GnssEngine ? global.GnssEngine.getSnapshot() : null;
    const tel = snap && snap.active ? snap.telemetry : null;
    const fix = tel ? tel.fix : null;

    const gsTxt = fix ? `${fix.speedKt} kt` : '—';
    const trkTxt = (fix && fix.trackMag != null) ? `${String(fix.trackMag).padStart(3, '0')}°` : '—';
    const altTxt = (fix && fix.altFt != null) ? `${fix.altFt}'` : '—';
    const nextTxt = tel && tel.target
      ? `${tel.target.code} · ${tel.distNm.toFixed(1)}Nm · ${tel.ete}`
      : (snap && snap.active ? 'Acquisition…' : 'GNSS OFF');

    const bnd = lastCtx.liveBundle;
    const unit = lastCtx.unit || '%';
    const arrFuelTxt = bnd
      ? (unit === 'L' ? `${bnd.arrFuelL} L` : `${global.EfbLive.lToPct(bnd.arrFuelL)}%`)
      : '—';
    const arrFuelOk = bnd ? (bnd.arrFuelL >= bnd.minArrL) : true;
    const stabVal = bnd && bnd.enrouteCol ? bnd.enrouteCol.altiStab : null;
    const stabTxt = typeof stabVal === 'number' ? `${stabVal}'` : (stabVal || '—');

    strip.innerHTML = `
      <div class="qff-inst-cell"><span>GS</span><strong>${esc(gsTxt)}</strong></div>
      <div class="qff-inst-cell"><span>TRK</span><strong>${esc(trkTxt)}</strong></div>
      <div class="qff-inst-cell"><span>ALT GPS</span><strong>${esc(altTxt)}</strong></div>
      <div class="qff-inst-cell"><span>${snap && snap.directTo ? 'D→ DIRECT' : 'PROCHAIN WPT'}</span><strong style="color:${snap && snap.directTo ? '#f472b6' : '#38bdf8'};">${esc(nextTxt)}</strong></div>
      <button type="button" class="qff-inst-cell qff-inst-btn" data-qff-jump="live" title="Ouvrir IFR Live">
        <span>TR0 ARR</span>
        <strong style="color:${arrFuelOk ? '#30d158' : '#ff453a'};">${esc(arrFuelTxt)}</strong>
      </button>
      <button type="button" class="qff-inst-cell qff-inst-btn" data-qff-jump="live" title="Ouvrir ALTI STAB. N-1 Live">
        <span>STAB N-1</span>
        <strong style="color:#ff9f0a;">${esc(stabTxt)}</strong>
      </button>
    `;

    strip.querySelectorAll('[data-qff-jump]').forEach(b => {
      b.onclick = () => {
        if (lastCtx && typeof lastCtx.onJumpCarton === 'function') lastCtx.onJumpCarton();
      };
    });
  }

  function formatHm(minVal) {
    const m = Math.max(0, Math.round(minVal || 0));
    const h = Math.floor(m / 60);
    const r = m % 60;
    return h > 0 ? `${h}h${String(r).padStart(2, '0')}` : `${r}'`;
  }

  function formatFuelVal(val, unit) {
    if (val == null || !Number.isFinite(val)) return '—';
    return unit === 'L' ? `${Math.round(val)} L` : `${Math.round(val)}%`;
  }

  function wireInlineAutocomplete(inpEl, acEl, onPick) {
    if (!inpEl || !acEl) return;
    const renderHits = () => {
      const q = inpEl.value.trim().toUpperCase();
      if (!q) { acEl.classList.add('hidden'); acEl.innerHTML = ''; return; }
      // If user typed/pasted multiple space-separated waypoints, offer "Apply route" directly!
      const multi = q.split(/[\s,;>→]+/).filter(t => t && t !== 'DCT');
      if (multi.length >= 2) {
        acEl.innerHTML = `
          <button type="button" class="qff-wp-ac-item" data-ac-multi="${esc(multi.join(' '))}">
            <span><strong style="color:#30d158;">✈ Route (${multi.length} pts)</strong> <span class="mono">${esc(multi.join(' › '))}</span></span>
            <span class="qff-ac-type">Entrée</span>
          </button>`;
        acEl.classList.remove('hidden');
        const btn = acEl.querySelector('[data-ac-multi]');
        if (btn) btn.onclick = () => { acEl.classList.add('hidden'); onPick(btn.dataset.acMulti, true); };
        return;
      }

      const exact = [], pref = [], cont = [];
      const all = (lastCtx && Array.isArray(lastCtx.dbPoints) && lastCtx.dbPoints.length)
        ? lastCtx.dbPoints
        : (Array.isArray(global.APP_POINTS) ? global.APP_POINTS : []);
      // Scan entire 7,327-point DB (<0.5 ms) so exact matches (e.g. "CM", "OB", "MTG") are ALWAYS #1!
      for (let i = 0; i < all.length; i++) {
        const p = all[i];
        if (!p || !p[0]) continue;
        const code = String(p[0]).toUpperCase();
        const desc = String(p[1] || '').toUpperCase();
        if (code === q) exact.push(p);
        else if (code.startsWith(q) && pref.length < 20) pref.push(p);
        else if ((code.includes(q) || (q.length >= 2 && desc.includes(q))) && cont.length < 20) cont.push(p);
      }
      const hits = exact.concat(pref, cont).slice(0, 12);
      if (!hits.length) {
        acEl.innerHTML = `
          <button type="button" class="qff-wp-ac-item" data-ac-pick="${esc(q)}">
            <span>➕ Utiliser « <strong class="mono">${esc(q)}</strong> »</span>
            <span class="qff-ac-type">Libre</span>
          </button>`;
      } else {
        acEl.innerHTML = hits.map(p => `
          <button type="button" class="qff-wp-ac-item" data-ac-pick="${esc(p[0])}">
            <span><strong class="mono" style="color:#38bdf8;">${esc(p[0])}</strong> <span class="qff-ac-type">${esc(p[2] || '')}</span></span>
            <span style="color:#94a3b8;font-size:11px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;max-width:56%;">${esc(p[1] || '')}</span>
          </button>
        `).join('');
      }
      acEl.classList.remove('hidden');
      acEl.querySelectorAll('[data-ac-pick]').forEach(it => {
        it.onclick = () => {
          const c = it.dataset.acPick;
          acEl.classList.add('hidden');
          inpEl.value = '';
          onPick(c, false);
        };
      });
    };
    inpEl.oninput = renderHits;
    inpEl.onkeydown = e => {
      if (e.key === 'Enter') {
        e.preventDefault();
        const multiBtn = acEl.querySelector('[data-ac-multi]');
        if (multiBtn) { acEl.classList.add('hidden'); onPick(multiBtn.dataset.acMulti, true); return; }
        const first = acEl.querySelector('[data-ac-pick]');
        const c = first ? first.dataset.acPick : inpEl.value.trim().toUpperCase();
        if (c) { acEl.classList.add('hidden'); inpEl.value = ''; onPick(c, false); }
      } else if (e.key === 'Escape') {
        acEl.classList.add('hidden');
      }
    };
  }

  /**
   * Authentic ForeFlight-style Left Slide-Out Route & NavLog Drawer (opened via ☰ Burger)
   * - Big tactile cards for every waypoint with TR0 prévu vs TR0 mini + METAR dot + name/freq
   * - Connected leg cards between waypoints: Cm/Rm, Dist Nm (+proc), ETE/Vs, Kéro branche, Alt
   * - Tap ANY waypoint card -> ForeFlight Action Sheet (SID on DEP, STAR/Percée on ARR, Plates, METAR, D→, Move/Replace/Delete)
   */
  function renderFplSidebar() {
    const sb = document.getElementById('qff-fpl-sidebar');
    if (!sb || !lastCtx) return;
    sb.classList.toggle('is-open', !!qffUi.showFplDrawer);
    if (!qffUi.showFplDrawer) return;

    const stKey = lastCtx.stageNum === 1 ? 'etape1' : 'etape2';
    const stState = lastCtx.state[stKey];
    const nav = lastCtx.navAll[stKey];
    const unit = nav.fuel && nav.fuel.unit ? nav.fuel.unit : (lastCtx.unit || '%');
    const procs = nav.procedures || {};
    const allPts = (nav.main && nav.main.points) || [];
    const allSegs = (nav.main && nav.main.segments) || [];

    // Keep original slot indices so tr0Prevu, tr0Mini, segments align 1:1 with NavEngine!
    const activePts = [];
    for (let i = 0; i < allPts.length; i++) {
      if (allPts[i] && (allPts[i].code || '').trim()) {
        activePts.push({ slotIdx: i, pt: allPts[i] });
      }
    }

    const totalDist = Math.round(nav.main.totals.dist || 0);
    const totalTc = Math.round(nav.main.totals.tc || 0);
    const depFuel = nav.fuel ? nav.fuel.f8_totalEmbarque : null;
    const arrIdx = nav.lastMainIdx || 0;
    const arrPrevu = nav.mainTr0Prevu ? nav.mainTr0Prevu[arrIdx] : null;
    const arrMini = nav.mainTr0Mini ? nav.mainTr0Mini[arrIdx] : null;
    const arrOk = (arrPrevu == null || arrMini == null) ? true : (arrPrevu >= arrMini - 0.1);

    const cardsHtml = activePts.map((entry, listIdx) => {
      const i = entry.slotIdx;
      const p = entry.pt;
      const isDep = listIdx === 0;
      const isArr = activePts.length > 1 && listIdx === activePts.length - 1;
      const isSel = qffUi.selectedWpIdx === listIdx;
      const roleCls = isDep ? 'is-dep' : (isArr ? 'is-arr' : 'is-wpt');
      const roleLbl = isDep ? '🛫 DÉPART' : (isArr ? '🛬 ARRIVÉE' : `● WPT ${listIdx + 1}`);

      const m = global.EfbWeather ? global.EfbWeather.getMetar(p.code) : null;
      const mCol = m && global.EfbWeather.CAT_COLORS[m.category] ? global.EfbWeather.CAT_COLORS[m.category].bg : '';
      const metarBadge = m
        ? `<span class="qff-m-tag" style="background:${mCol}22;border-color:${mCol};color:${mCol};">${esc(m.category)}</span>`
        : '';

      const tr0Prev = nav.mainTr0Prevu ? nav.mainTr0Prevu[i] : null;
      const tr0Min = nav.mainTr0Mini ? nav.mainTr0Mini[i] : null;
      const fuelOk = (tr0Prev == null || tr0Min == null) ? true : (tr0Prev >= tr0Min - 0.1);

      const descTxt = p.info
        ? [p.info.desc, p.navaidFreq].filter(Boolean).join(' · ')
        : 'Point inconnu (cliquer pour remplacer)';

      // Attached procedure ribbons (ForeFlight style: SID under DEP, STAR+Percée above ARR, with 1-tap 📌 Plate on Map!)
      const arrProcRibbons = isArr ? `
        ${procs.star ? `
          <div class="qff-proc-ribbon star">
            <button type="button" class="qff-pr-main" data-sb-proc="arr">
              <span>🛬 STAR · <strong>${esc(procs.star.proc.n)}</strong></span>
              <span class="mono">${procs.star.procNm} Nm</span>
            </button>
            <button type="button" class="qff-pr-plate" data-sb-pom-proc="star" data-icao="${esc(p.code)}" title="Afficher la vraie fiche SIA en transparence sur la carte">📌</button>
            <button type="button" class="qff-pr-plate" data-action="open-proc-plate" data-key="${stKey}_star" title="Ouvrir la fiche STAR">📄</button>
          </div>` : ''}
        ${procs.iap ? `
          <div class="qff-proc-ribbon iap">
            <button type="button" class="qff-pr-main" data-sb-proc="arr">
              <span>🎯 PERCÉE · <strong>${esc(procs.iap.proc.n)}</strong></span>
              <span class="mono">${procs.iap.procNm} Nm</span>
            </button>
            <button type="button" class="qff-pr-plate" data-sb-pom-proc="iap" data-icao="${esc(p.code)}" title="Afficher la vraie fiche SIA en transparence sur la carte">📌</button>
            <button type="button" class="qff-pr-plate" data-action="open-proc-plate" data-key="${stKey}_iap" title="Ouvrir la fiche Percée">📄</button>
          </div>` : ''}
      ` : '';

      const depProcRibbon = (isDep && procs.dep) ? `
        <div class="qff-proc-ribbon sid">
          <button type="button" class="qff-pr-main" data-sb-proc="dep">
            <span>🛫 SID · <strong>${esc(procs.dep.proc.n)}</strong></span>
            <span class="mono">${procs.dep.procNm} Nm</span>
          </button>
          <button type="button" class="qff-pr-plate" data-sb-pom-proc="dep" data-icao="${esc(p.code)}" title="Afficher la vraie fiche SIA en transparence sur la carte">📌</button>
          <button type="button" class="qff-pr-plate" data-action="open-proc-plate" data-key="${stKey}_dep" title="Ouvrir la fiche SID">📄</button>
        </div>` : '';

      // Contextual ForeFlight Action Sheet directly under the tapped waypoint card!
      let sheetHtml = '';
      if (isSel) {
        const isAd = isDep || isArr || (p.info && p.info.type === 'AD') || /^[A-Z]{4}$/.test(p.code);
        const procPrimaryBtn = isDep
          ? `<button type="button" class="qff-as-primary sid" data-sb-proc="dep">🛫 ${procs.dep ? 'SID : ' + esc(procs.dep.proc.n) + ' (Modifier)' : 'Choisir procédure Départ (SID)'}</button>`
          : (isArr
            ? `<button type="button" class="qff-as-primary iap" data-sb-proc="arr">🎯 ${procs.iap || procs.star ? 'STAR / Percée (Modifier)' : 'Choisir Arrivée (STAR) & Percée'}</button>`
            : '');

        const metarLine = m
          ? `<div class="qff-as-metar">
              <span class="mono">${esc(m.raw)}</span>
              ${isArr ? `<button type="button" class="qff-fpl-btn primary" data-action="qff-inject-metar-live" data-icao="${esc(p.code)}" data-target="arr" style="padding:3px 7px;font-size:10.5px;">⚡ Live</button>` : ''}
            </div>`
          : '';

        const inlineSearchHtml = (qffUi.wpActionMode === 'replace' || qffUi.wpActionMode === 'insertAfter') ? `
          <div class="qff-as-search" style="position:relative;">
            <input type="text" id="qff-sb-inline-inp" class="qff-fpl-inp"
              placeholder="${qffUi.wpActionMode === 'replace' ? 'Remplacer ' + esc(p.code) + ' par (OACI, balise, ville)…' : 'Insérer un point après ' + esc(p.code) + '…'}"
              autocomplete="off">
            <div id="qff-sb-inline-ac" class="qff-wp-ac hidden"></div>
          </div>` : '';

        sheetHtml = `
          <div class="qff-action-sheet">
            ${procPrimaryBtn}
            ${metarLine}
            <div class="qff-as-grid">
              ${isAd ? `<button type="button" class="qff-as-btn" data-sb-plates="${esc(p.code)}">📑 Cartes</button>` : ''}
              ${isAd ? `<button type="button" class="qff-as-btn" data-sb-pom-proc="airport" data-icao="${esc(p.code)}" title="Afficher la carte sol ADC en transparence sur la carte">📌 Sol ADC</button>` : ''}
              ${p.found ? `<button type="button" class="qff-as-btn" data-sb-dto="${listIdx}">D→ GO TO</button>` : ''}
              ${p.found ? `<button type="button" class="qff-as-btn" data-sb-center="${listIdx}">🎯 Carte</button>` : ''}
              <button type="button" class="qff-as-btn ${qffUi.wpActionMode === 'replace' ? 'active' : ''}" data-sb-mode="replace">✎ Remplacer</button>
              <button type="button" class="qff-as-btn ${qffUi.wpActionMode === 'insertAfter' ? 'active' : ''}" data-sb-mode="insertAfter">➕ Insérer</button>
              ${listIdx > 0 ? `<button type="button" class="qff-as-btn" data-sb-move="-1">↑ Monter</button>` : ''}
              ${listIdx < activePts.length - 1 ? `<button type="button" class="qff-as-btn" data-sb-move="1">↓ Desc.</button>` : ''}
              <button type="button" class="qff-as-btn danger" data-sb-del="${listIdx}">🗑 Suppr</button>
            </div>
            ${inlineSearchHtml}
          </div>`;
      }

      // Integrated leg telemetry footer inside the SAME waypoint card (plus inline insert box below card when + clicked!)
      let cardLegFooterHtml = '';
      let legInsertBoxHtml = '';
      if (listIdx < activePts.length - 1) {
        const nextSlot = activePts[listIdx + 1].slotIdx;
        const nextCode = activePts[listIdx + 1].pt.code;
        const seg = (nextSlot === i + 1) ? allSegs[i] : null;
        const isLegInserting = qffUi.insertLegIdx === listIdx;

        if (isLegInserting) {
          legInsertBoxHtml = `
            <div class="qff-leg-ins-box" style="position:relative;">
              <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:4px;">
                <span style="font-size:10.5px;font-weight:800;color:#7dd3fc;">➕ Insérer entre ${esc(p.code)} et ${esc(nextCode)}</span>
                <button type="button" class="qff-as-btn" style="padding:2px 6px;font-size:10px;" id="qff-leg-ins-cancel">✕</button>
              </div>
              <input type="text" id="qff-leg-ins-inp" class="qff-fpl-inp"
                placeholder="Code point / balise / ville (ex: CM, OB, ARBON)…" autocomplete="off">
              <div id="qff-leg-ins-ac" class="qff-wp-ac hidden"></div>
            </div>`;
        }

        if (seg && seg.valid) {
          const cmStr = `${String(seg.cmDisp).padStart(3, '0')}°`;
          const rmStr = `${String(seg.rmDisp).padStart(3, '0')}°`;
          const distStr = `${Math.round(seg.distTotal)} Nm`;
          const suppTag = seg.distSupp > 0 ? `+${Math.round(seg.distSupp)}` : '';
          const eteStr = `${Math.round(seg.tc)}'`;
          const vsStr = `${Math.round(seg.vs)}kt`;
          const legFuel = unit === 'L' ? `-${Math.round(seg.tr0)}L` : `-${Math.round(seg.tr0)}%`;
          const altTxt = seg.altPrev || '—';

          cardLegFooterHtml = `
            <div class="qff-wpc-leg">
              <div class="qff-leg-cell">
                <span class="lbl">CAP Cm</span>
                <strong class="mono">${cmStr}</strong>
                <span class="sub">Rm ${rmStr}</span>
              </div>
              <div class="qff-leg-cell">
                <span class="lbl">DIST</span>
                <strong class="mono">${distStr}</strong>
                <span class="sub">${suppTag ? `<span style="color:#f472b6;">${suppTag} proc</span>` : `${Math.round(seg.distBase)} direct`}</span>
              </div>
              <div class="qff-leg-cell">
                <span class="lbl">ETE</span>
                <strong class="mono">${eteStr}</strong>
                <span class="sub">Vs ${vsStr}</span>
              </div>
              <div class="qff-leg-cell">
                <span class="lbl">KÉRO</span>
                <strong class="mono" style="color:#38bdf8;">${legFuel}</strong>
                <span class="sub">${altTxt !== '—' ? esc(altTxt) : 'Alt —'}</span>
              </div>
              <button type="button" class="qff-leg-ins-btn ${isLegInserting ? 'active' : ''}" data-sb-ins-leg="${listIdx}" title="Insérer un point directement entre ${esc(p.code)} et ${esc(nextCode)}">${isLegInserting ? '×' : '+'}</button>
            </div>`;
        } else {
          cardLegFooterHtml = `
            <div class="qff-wpc-leg" style="justify-content:space-between;padding:5px 9px;">
              <span style="font-size:11px;color:#fca5a5;">Branche vers ${esc(nextCode)} non calculable</span>
              <button type="button" class="qff-leg-ins-btn ${isLegInserting ? 'active' : ''}" data-sb-ins-leg="${listIdx}" title="Insérer un point ici">${isLegInserting ? '×' : '+'}</button>
            </div>`;
        }
      }

      return `
        ${arrProcRibbons}
        <div class="qff-wp-card ${roleCls} ${isSel ? 'is-selected' : ''} ${!p.found ? 'is-unknown' : ''}" data-sb-card="${listIdx}" draggable="true">
          <div class="qff-wpc-bar"></div>
          <div class="qff-wpc-main">
            <div class="qff-wpc-head">
              <div class="qff-wpc-grip" title="Glisser pour déplacer ce point">⋮⋮</div>
              <div class="qff-wpc-left">
                <div class="qff-wpc-top">
                  <span class="qff-wpc-role">${roleLbl}</span>
                  ${metarBadge}
                </div>
                <div class="qff-wpc-code mono">${esc(p.code)}</div>
                <div class="qff-wpc-desc">${esc(descTxt)}</div>
              </div>
              <div class="qff-wpc-right">
                <div class="qff-wpc-fuel ${fuelOk ? 'ok' : 'bad'} mono">${formatFuelVal(tr0Prev, unit)}</div>
                <div class="qff-wpc-mini mono">Mini ${formatFuelVal(tr0Min, unit)}</div>
                <div class="qff-wpc-chev">${isSel ? '▴' : '▾'}</div>
              </div>
            </div>
            ${cardLegFooterHtml}
          </div>
        </div>
        ${legInsertBoxHtml}
        ${depProcRibbon}
        ${sheetHtml}
      `;
    }).join('');

    // Quick Departure Fuel + Wind / Vp tactile panel (Stage 1 = totalEmbarque, Stage 2 = complementAvit!)
    const isStage2 = lastCtx.stageNum === 2;
    const fuelField = isStage2 ? 'complementAvit' : 'totalEmbarque';
    const curFuelVal = isStage2
      ? (stState.complementAvit != null ? Number(stState.complementAvit) : 0)
      : (stState.totalEmbarque != null ? Number(stState.totalEmbarque) : Math.round(nav.fuel.maxCapInUnit));
    const fuelStepBig = unit === 'L' ? 50 : 10;
    const fuelStepSm = unit === 'L' ? 10 : 5;
    const maxFuelVal = Math.round(nav.fuel.maxCapInUnit || (unit === 'L' ? 730 : 100));
    const minFuelVal = Math.ceil(nav.fuel.f6_totalMiniEtape || 0);

    const paramsHtml = qffUi.showParamsBar ? `
      <div class="qff-sb-params">
        <div class="qff-sbp-fuel-row">
          <span style="font-size:10.5px;font-weight:800;color:#7dd3fc;">
            ⛽ ${isStage2 ? `COMPL. AVIT. ÉT. 2 (Total dép. ${formatFuelVal(depFuel, unit)})` : `KÉRO DÉPART ÉT. 1 (Mini ${formatFuelVal(minFuelVal, unit)})`}
          </span>
          <div style="display:flex;gap:4px;">
            ${!isStage2 ? `<button type="button" class="qff-sbp-step accent" data-sb-fuel-set="${minFuelVal}" title="Régler au kéro mini étape">MINI</button>` : ''}
            <button type="button" class="qff-sbp-step accent" data-sb-fuel-set="${isStage2 ? 0 : maxFuelVal}" title="${isStage2 ? 'Sans complément' : 'Plein complet'}">${isStage2 ? '0' : 'MAX'}</button>
          </div>
        </div>
        <div class="qff-sbp-fuel-btns">
          <button type="button" class="qff-sbp-step" data-sb-fuel-delta="-${fuelStepBig}">−${fuelStepBig}</button>
          <button type="button" class="qff-sbp-step" data-sb-fuel-delta="-${fuelStepSm}">−${fuelStepSm}</button>
          <input type="number" id="qff-sb-fuel-inp" class="qff-fpl-inp mono" style="text-align:center;min-height:32px;width:72px;flex:1;"
            value="${Math.round(curFuelVal)}" min="0" max="${maxFuelVal}" step="1">
          <button type="button" class="qff-sbp-step" data-sb-fuel-delta="${fuelStepSm}">+${fuelStepSm}</button>
          <button type="button" class="qff-sbp-step" data-sb-fuel-delta="${fuelStepBig}">+${fuelStepBig}</button>
        </div>
        <div class="qff-sbp-grid">
          <div class="qff-sbp-field">
            <label>Vp (kt)</label>
            <input type="number" class="qff-fpl-inp mono" data-sb-param="vp" value="${stState.vp || 110}" min="60" max="160" step="5">
          </div>
          <div class="qff-sbp-field">
            <label>Vent (°)</label>
            <input type="number" class="qff-fpl-inp mono" data-sb-param="windDir" value="${stState.windDir || 0}" min="0" max="360" step="10">
          </div>
          <div class="qff-sbp-field">
            <label>Vent (kt)</label>
            <input type="number" class="qff-fpl-inp mono" data-sb-param="windSpd" value="${stState.windSpd || 0}" min="0" max="80" step="5">
          </div>
        </div>
      </div>` : '';

    const clearBarHtml = qffUi.showClearBar ? `
      <div class="qff-sb-clearbar">
        <span style="font-weight:800;">🗑 Effacer le plan de vol ?</span>
        <div style="display:flex;gap:4px;flex-wrap:wrap;">
          <button type="button" class="qff-fpl-btn danger" data-sb-clear-scope="stage">Ét. ${lastCtx.stageNum} seule</button>
          <button type="button" class="qff-fpl-btn" style="background:#ef4444;border-color:#ef4444;color:#fff;" data-sb-clear-scope="all">Tout (Ét.1 + Ét.2)</button>
          <button type="button" class="qff-fpl-btn" data-sb-clear-scope="cancel">Annuler</button>
        </div>
      </div>` : '';

    // Alternate Airport (Dégagement) Card
    const dgmtDist = Math.round(nav.dgmt.totals.dist || 0);
    const dgmtTc = Math.round(nav.dgmt.totals.tc || 0);
    const dgmtFuel = nav.fuel ? nav.fuel.f4_dgmt : 0;
    const dgmtCardHtml = `
      <div class="qff-dgmt-box">
        <div class="qff-dgmt-hdr">
          <span>🔀 DÉGAGEMENT</span>
          ${nav.dgmtCode
            ? `<div style="display:flex;gap:4px;">
                <button type="button" class="qff-as-btn" style="padding:3px 7px;font-size:10.5px;" data-sb-plates="${esc(nav.dgmtCode)}">📑 Cartes</button>
                <button type="button" class="qff-as-btn" style="padding:3px 7px;font-size:10.5px;" id="qff-sb-dgmt-edit" title="Modifier le dégagement">✎</button>
                <button type="button" class="qff-as-btn danger" style="padding:3px 7px;font-size:10.5px;" id="qff-sb-dgmt-clear" title="Supprimer le dégagement">✕</button>
              </div>`
            : `<button type="button" class="qff-as-btn" style="padding:3px 8px;font-size:10.5px;" id="qff-sb-dgmt-edit">+ Définir</button>`}
        </div>
        ${nav.dgmtCode ? `
          <div class="qff-dgmt-row">
            <div>
              <strong class="mono" style="color:#ff9f0a;font-size:15px;">${esc(nav.dgmtCode)}</strong>
              <span style="font-size:11px;color:#94a3b8;margin-left:6px;">${esc(nav.dgmtDesc || '')}</span>
            </div>
            <div class="mono" style="font-size:11.5px;color:#cbd5e1;">
              ${dgmtDist} Nm · ${dgmtTc}' · ${formatFuelVal(dgmtFuel, unit)}
            </div>
          </div>` : `<div style="font-size:11.5px;color:#64748b;">Aucun terrain de dégagement défini</div>`}
        ${qffUi.editingDgmt ? `
          <div style="position:relative;margin-top:6px;">
            <input type="text" id="qff-sb-dgmt-inp" class="qff-fpl-inp" placeholder="OACI terrain de dégagement (ex: LFMC, LFLS)…" autocomplete="off">
            <div id="qff-sb-dgmt-ac" class="qff-wp-ac hidden"></div>
          </div>` : ''}
      </div>`;

    // ForeFlight NavLog Table View (FROM -> TO | HDG | LEG | TR0 / MINI — Image 1 ForeFlight layout!)
    const navlogRowsHtml = activePts.length > 1
      ? activePts.slice(0, -1).map((entry, idx) => {
          const i = entry.slotIdx;
          const nextEntry = activePts[idx + 1];
          const seg = (nextEntry.slotIdx === i + 1) ? allSegs[i] : null;
          const tr0Prev = nav.mainTr0Prevu ? nav.mainTr0Prevu[nextEntry.slotIdx] : null;
          const tr0Min = nav.mainTr0Mini ? nav.mainTr0Mini[nextEntry.slotIdx] : null;
          const ok = (tr0Prev == null || tr0Min == null) ? true : (tr0Prev >= tr0Min - 0.1);
          return `
            <tr data-nl-focus="${idx + 1}">
              <td class="mono">
                <span class="qff-nl-from">${esc(entry.pt.code)}</span>
                <span style="color:#64748b;">→</span>
                <strong class="qff-nl-to">${esc(nextEntry.pt.code)}</strong>
              </td>
              <td class="mono center"><strong>${seg && seg.valid ? String(seg.cmDisp).padStart(3, '0') + '°' : '—'}</strong><div class="sub">${seg && seg.valid ? 'Rm ' + String(seg.rmDisp).padStart(3, '0') + '°' : ''}</div></td>
              <td class="mono center">${seg && seg.valid ? Math.round(seg.distTotal) + ' Nm' : '—'}<div class="sub">${seg && seg.valid ? Math.round(seg.tc) + "'" : ''}</div></td>
              <td class="mono right">
                <strong style="color:${ok ? '#30d158' : '#ff453a'};">${formatFuelVal(tr0Prev, unit)}</strong>
                <div class="sub">Min ${formatFuelVal(tr0Min, unit)}</div>
              </td>
            </tr>`;
        }).join('')
      : `<tr><td colspan="4" style="text-align:center;color:#94a3b8;padding:18px;">Ajoutez au moins 2 points en mode ✎ Pavés</td></tr>`;

    // Auto-Route Generator Sub-View (Airways SIA ENR 3.2 + Online FPD + Autorouter Paste!)
    const autoDepVal = (qffUi.autoDep || nav.dep || '').toUpperCase();
    const autoArrVal = (qffUi.autoArr || (nav.arr && nav.arr !== nav.dep ? nav.arr : '') || '').toUpperCase();
    const autoViewHtml = (() => {
      const res = qffUi.autoResult;
      const alts = (res && Array.isArray(res.alternates)) ? res.alternates : [];
      const props = (res && Array.isArray(res.proposals)) ? res.proposals : [];
      const propsHtml = props.map((pr, idx) => {
        const fuelEst = pr.metrics ? formatFuelVal(pr.metrics.tr0, unit) : '—';
        return `
          <div class="qff-auto-card">
            <div class="qff-auto-card-hdr">
              <span class="qff-auto-badge ${pr.id === 'online_fpd' ? 'online' : (pr.id === 'ifr_airways' ? 'rec' : '')}">${esc(pr.badge || pr.regime)}</span>
              <span class="mono" style="font-size:11.5px;font-weight:800;color:#38bdf8;">
                ${pr.metrics ? `${Math.round(pr.metrics.distTotal)} Nm · ${formatHm(pr.metrics.tcMin)} · ${fuelEst}` : ''}
              </span>
            </div>
            <div class="qff-auto-title">${esc(pr.title)}</div>
            <div class="qff-auto-sub">${esc(pr.subtitle || '')}</div>
            <div class="qff-auto-pts mono">${pr.logPoints.map(c => esc(c)).join(' › ')}</div>
            ${(pr.sidName || pr.starName || pr.iapName) ? `
              <div style="display:flex;gap:4px;flex-wrap:wrap;margin:5px 0;">
                ${pr.sidName ? `<span class="qff-proc-chip sid" style="font-size:10px;padding:2px 6px;">🛫 ${esc(pr.sidName)}</span>` : ''}
                ${pr.starName ? `<span class="qff-proc-chip star" style="font-size:10px;padding:2px 6px;">🛬 ${esc(pr.starName)}</span>` : ''}
                ${pr.iapName ? `<span class="qff-proc-chip iap" style="font-size:10px;padding:2px 6px;">🎯 ${esc(pr.iapName)}</span>` : ''}
              </div>` : ''}
            <button type="button" class="qff-fpl-btn primary" style="width:100%;margin-top:6px;padding:7px;" data-auto-apply="${idx}">
              ✓ Charger cette route sur la carte
            </button>
          </div>`;
      }).join('');

      const altsHtml = alts.length ? `
        <div class="qff-dgmt-box" style="margin-top:8px;">
          <div class="qff-dgmt-hdr"><span>🔀 DÉGAGEMENT SUGGÉRÉ (OPTIONNEL)</span></div>
          <div style="display:flex;gap:4px;flex-wrap:wrap;">
            <button type="button" class="qff-as-btn ${!qffUi.autoSelectedAltn ? 'active' : ''}" data-auto-altn="">Aucun</button>
            ${alts.map(a => `
              <button type="button" class="qff-as-btn ${qffUi.autoSelectedAltn === a.code ? 'active' : ''}" data-auto-altn="${esc(a.code)}" title="${esc(a.desc)}">
                ${esc(a.code)} (${a.distNm}Nm${a.iapCount ? '·IFR' : ''})
              </button>`).join('')}
          </div>
        </div>` : '';

      return `
        <div class="qff-auto-panel">
          <div class="qff-auto-form">
            <div style="display:grid;grid-template-columns:1fr 1fr;gap:6px;">
              <div style="position:relative;">
                <label class="qff-auto-lbl">Départ (OACI)</label>
                <input type="text" id="qff-auto-dep" class="qff-fpl-inp mono upper" style="width:100%;" placeholder="ex: LFMC" value="${esc(autoDepVal)}" autocomplete="off">
                <div id="qff-auto-dep-ac" class="qff-wp-ac hidden"></div>
              </div>
              <div style="position:relative;">
                <label class="qff-auto-lbl">Arrivée (OACI)</label>
                <input type="text" id="qff-auto-arr" class="qff-fpl-inp mono upper" style="width:100%;" placeholder="ex: LFLY" value="${esc(autoArrVal)}" autocomplete="off">
                <div id="qff-auto-arr-ac" class="qff-wp-ac hidden"></div>
              </div>
            </div>
            <div style="display:grid;grid-template-columns:1fr 1.2fr;gap:6px;margin-top:6px;">
              <div>
                <label class="qff-auto-lbl">Niveau / Alt</label>
                <select id="qff-auto-fl" class="qff-fpl-inp" style="width:100%;">
                  ${[2500, 3500, 4500, 6000, 7000, 8000, 9000, 10000, 12000].map(ft => `
                    <option value="${ft}" ${Number(qffUi.autoFl) === ft ? 'selected' : ''}>${ft >= 5000 ? 'FL' + String(Math.round(ft / 100)).padStart(3, '0') : ft + ' ft'}</option>
                  `).join('')}
                </select>
              </div>
              <div>
                <label class="qff-auto-lbl">Via (optionnel)</label>
                <input type="text" id="qff-auto-via" class="qff-fpl-inp mono upper" style="width:100%;" placeholder="ex: CM, MTG" value="${esc(qffUi.autoVia)}">
              </div>
            </div>
            <div style="display:flex;align-items:center;justify-content:space-between;gap:6px;margin-top:7px;">
              <label style="font-size:11px;color:#cbd5e1;display:flex;align-items:center;gap:5px;cursor:pointer;">
                <input type="checkbox" id="qff-auto-procs" ${qffUi.autoProcs ? 'checked' : ''}> Auto SID / STAR / Percée
              </label>
              <button type="button" class="qff-fpl-btn primary" id="qff-auto-go" style="padding:7px 12px;">✨ Proposer routes</button>
            </div>
          </div>

          ${qffUi.autoLoadingOnline ? `<div style="font-size:11px;color:#7dd3fc;padding:4px 2px;">🌐 Recherche d'itinéraires IFR en ligne…</div>` : ''}
          ${altsHtml}
          ${propsHtml ? `<div style="display:flex;flex-direction:column;gap:8px;margin-top:8px;">${propsHtml}</div>` : `
            <div class="qff-sb-empty" style="margin-top:8px;padding:14px 10px;">
              <strong>Générateur IFR / VFR (Airways SIA + En ligne)</strong>
              <div style="font-size:11.5px;color:#94a3b8;margin-top:4px;">Saisis Départ &amp; Arrivée puis touche <b>✨ Proposer routes</b> pour obtenir instantanément Airways SIA ENR 3.2, Directe DCT, Radionav + Route IFR en ligne !</div>
            </div>`}

          <!-- Paste Autorouter / ICAO FPL Bridge -->
          <div class="qff-auto-paste">
            <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:4px;">
              <span style="font-size:10px;font-weight:800;color:#94a3b8;">📋 COLLER UNE CHAÎNE AUTOROUTER / ICAO</span>
              <a href="https://www.autorouter.aero/router" target="_blank" rel="noopener" style="font-size:10.5px;color:#38bdf8;font-weight:800;text-decoration:none;">↗ Autorouter.aero</a>
            </div>
            <div style="display:flex;gap:5px;">
              <input type="text" id="qff-auto-paste-inp" class="qff-fpl-inp mono upper" placeholder="ex: LFMC LUC G7 MTG ARBON LFLY">
              <button type="button" class="qff-fpl-btn" id="qff-auto-paste-btn">Importer</button>
            </div>
          </div>
        </div>`;
    })();

    const canSmartBeforeArr = activePts.length >= 2;
    const arrLabelCode = canSmartBeforeArr ? activePts[activePts.length - 1].pt.code : '';
    const bodyContentHtml = qffUi.drawerView === 'auto'
      ? autoViewHtml
      : (qffUi.drawerView === 'navlog'
      ? `
        <div class="qff-ff-nl-wrap">
          <table class="qff-ff-nl-tbl">
            <thead>
              <tr><th>FROM → TO</th><th class="center">CAP Cm</th><th class="center">LEG</th><th class="right">TR0 / MINI</th></tr>
            </thead>
            <tbody>${navlogRowsHtml}</tbody>
          </table>
          ${(procs.dep || procs.star || procs.iap) ? `
            <div style="display:flex;gap:5px;flex-wrap:wrap;margin-top:8px;">
              ${procs.dep ? `<button type="button" class="qff-proc-chip sid" data-sb-proc="dep">🛫 ${esc(procs.dep.proc.n)}</button>` : ''}
              ${procs.star ? `<button type="button" class="qff-proc-chip star" data-sb-proc="arr">🛬 ${esc(procs.star.proc.n)}</button>` : ''}
              ${procs.iap ? `<button type="button" class="qff-proc-chip iap" data-sb-proc="arr">🎯 ${esc(procs.iap.proc.n)}</button>` : ''}
            </div>` : ''}
        </div>
        ${dgmtCardHtml}`
      : `
        ${cardsHtml || `
          <div class="qff-sb-empty">
            <div style="font-size:28px;margin-bottom:6px;">✈</div>
            <strong>Aucune route sur Étape ${lastCtx.stageNum}</strong>
            <div style="font-size:12px;color:#94a3b8;margin-top:4px;">Ajoutez vos points ci-dessous, chargez un trajet 📂 ou utilisez <b>✨ Auto</b> !</div>
          </div>`}

        <!-- ForeFlight Smart Add Waypoint / Route Box -->
        <div class="qff-sb-addbox" style="position:relative;">
          ${canSmartBeforeArr ? `
            <div class="qff-add-pos-bar">
              <span>Insérer le prochain point :</span>
              <div class="qff-seg">
                <button type="button" class="qff-seg-btn ${qffUi.addBeforeArr ? 'active' : ''}" data-sb-addpos="before">Avant ${esc(arrLabelCode)}</button>
                <button type="button" class="qff-seg-btn ${!qffUi.addBeforeArr ? 'active' : ''}" data-sb-addpos="end">En fin</button>
              </div>
            </div>` : ''}
          <input type="text" id="qff-sb-add-inp" class="qff-fpl-inp"
            placeholder="${canSmartBeforeArr && qffUi.addBeforeArr ? '➕ Insérer avant ' + esc(arrLabelCode) + ' (ex: CM, OB, ARBON)…' : '➕ Ajouter un point ou coller une route (ex: LFMT ESPIG LFLY)…'}" autocomplete="off">
          <div id="qff-sb-add-ac" class="qff-wp-ac qff-wp-ac-up hidden"></div>
        </div>

        ${dgmtCardHtml}`);

    sb.innerHTML = `
      <div class="qff-sb-hdr">
        <div class="qff-sb-hdr-top">
          <div style="display:flex;align-items:center;gap:6px;">
            <div class="qff-seg">
              <button type="button" class="qff-seg-btn ${lastCtx.stageNum === 1 ? 'active' : ''}" data-sb-stage="1">Ét. 1</button>
              <button type="button" class="qff-seg-btn ${lastCtx.stageNum === 2 ? 'active' : ''}" data-sb-stage="2">Ét. 2</button>
            </div>
            <div class="qff-seg">
              <button type="button" class="qff-seg-btn ${nav.regime === 'IFR' ? 'active' : ''}" data-sb-regime="IFR">IFR</button>
              <button type="button" class="qff-seg-btn ${nav.regime === 'VFR' ? 'active' : ''}" data-sb-regime="VFR">VFR</button>
            </div>
          </div>
          <div class="qff-sb-tools">
            <button type="button" class="qff-sb-ico" data-sb-cmd="routes" title="Bibliothèque de Trajets">📂</button>
            <button type="button" class="qff-sb-ico" data-sb-cmd="save" title="Sauvegarder ce trajet">💾</button>
            <button type="button" class="qff-sb-ico" data-sb-cmd="reverse" title="Inverser la route">⇄</button>
            <button type="button" class="qff-sb-ico" data-sb-cmd="pull-prepa" title="Importer la Prépa officielle">📥</button>
            <button type="button" class="qff-sb-ico danger" data-sb-cmd="clear" title="Vider cette étape">🗑</button>
            <button type="button" class="qff-sb-ico" id="qff-sb-close" title="Fermer le panneau Route">✕</button>
          </div>
        </div>

        <!-- 4-Cell ForeFlight Summary Ribbon -->
        <div class="qff-sb-kpi-bar">
          <div class="qff-sb-kpi">
            <span>DIST</span>
            <strong class="mono">${totalDist} Nm</strong>
          </div>
          <div class="qff-sb-kpi">
            <span>ETE</span>
            <strong class="mono">${formatHm(totalTc)}</strong>
          </div>
          <button type="button" class="qff-sb-kpi is-btn ${qffUi.showParamsBar ? 'active' : ''}" id="qff-sb-toggle-params" title="Toucher pour régler Kéro départ, Vp et Vent">
            <span>⛽ KÉRO DÉP ✎</span>
            <strong class="mono" style="color:#38bdf8;">${formatFuelVal(depFuel, unit)} · ${stState.vp || 110}kt</strong>
          </button>
          <div class="qff-sb-kpi">
            <span>TR0 ARR</span>
            <strong class="mono" style="color:${arrOk ? '#30d158' : '#ff453a'};">${formatFuelVal(arrPrevu, unit)}</strong>
          </div>
        </div>
        ${clearBarHtml}
        ${paramsHtml}

        <!-- ForeFlight Edit | NavLog | Auto-Route | Profile Mode Switcher -->
        <div class="qff-sb-modebar">
          <div class="qff-seg" style="flex:1;display:grid;grid-template-columns:1fr 0.9fr 0.95fr;">
            <button type="button" class="qff-seg-btn ${qffUi.drawerView === 'edit' ? 'active' : ''}" data-sb-view="edit">✎ Pavés</button>
            <button type="button" class="qff-seg-btn ${qffUi.drawerView === 'navlog' ? 'active' : ''}" data-sb-view="navlog">📋 NavLog</button>
            <button type="button" class="qff-seg-btn ${qffUi.drawerView === 'auto' ? 'active' : ''}" data-sb-view="auto">✨ Auto</button>
          </div>
          <button type="button" class="qff-mb-btn ${qffUi.showProfile ? 'active' : ''}" style="min-height:28px;font-size:11px;padding:3px 8px;" id="qff-sb-prof-btn" title="Profil vertical SRTM">⛰</button>
        </div>
      </div>

      <div class="qff-sb-body">
        ${bodyContentHtml}
      </div>`;

    // Bind Header Controls
    const bClose = document.getElementById('qff-sb-close');
    if (bClose) bClose.onclick = () => { qffUi.showFplDrawer = false; qffUi.selectedWpIdx = null; qffUi.wpActionMode = null; syncOverlayChrome(); };

    sb.querySelectorAll('[data-sb-view]').forEach(b => {
      b.onclick = () => { qffUi.drawerView = b.dataset.sbView; renderFplSidebar(); };
    });
    const bProf = document.getElementById('qff-sb-prof-btn');
    if (bProf) {
      bProf.onclick = async () => {
        qffUi.showProfile = !qffUi.showProfile;
        syncOverlayChrome();
        await refreshProfileDrawer(false);
      };
    }
    sb.querySelectorAll('[data-nl-focus]').forEach(tr => {
      tr.onclick = () => {
        const entry = activePts[Number(tr.dataset.nlFocus)];
        if (entry && entry.pt.found && entry.pt.info && fullMapRef) {
          fullMapRef.setView([entry.pt.info.lat, entry.pt.info.lon], Math.max(fullMapRef.getZoom(), 9));
        }
      };
    });

    const bParams = document.getElementById('qff-sb-toggle-params');
    if (bParams) bParams.onclick = () => { qffUi.showParamsBar = !qffUi.showParamsBar; qffUi.showClearBar = false; renderFplSidebar(); };

    sb.querySelectorAll('[data-sb-stage]').forEach(b => {
      b.onclick = () => {
        qffUi.selectedWpIdx = null;
        qffUi.wpActionMode = null;
        if (lastCtx.onSetStage) lastCtx.onSetStage(Number(b.dataset.sbStage));
      };
    });
    sb.querySelectorAll('[data-sb-regime]').forEach(b => {
      b.onclick = () => { if (lastCtx.onSetRegime) lastCtx.onSetRegime(stKey, b.dataset.sbRegime); };
    });
    sb.querySelectorAll('[data-sb-cmd]').forEach(b => {
      b.onclick = () => {
        const cmd = b.dataset.sbCmd;
        if (cmd === 'routes' && lastCtx.onOpenRoutes) lastCtx.onOpenRoutes(stKey);
        else if (cmd === 'save' && lastCtx.onSaveRoute) lastCtx.onSaveRoute(stKey);
        else if (cmd === 'reverse' && lastCtx.onReverseRoute) { qffUi.selectedWpIdx = null; lastCtx.onReverseRoute(stKey); }
        else if (cmd === 'clear') { qffUi.showClearBar = !qffUi.showClearBar; qffUi.showParamsBar = false; renderFplSidebar(); }
        else if (cmd === 'pull-prepa' && lastCtx.onPullPrepa) lastCtx.onPullPrepa();
      };
    });
    sb.querySelectorAll('[data-sb-clear-scope]').forEach(b => {
      b.onclick = () => {
        const scope = b.dataset.sbClearScope;
        qffUi.showClearBar = false;
        qffUi.selectedWpIdx = null;
        qffUi.wpActionMode = null;
        if (scope === 'cancel') { renderFplSidebar(); return; }
        if (lastCtx.onClearRoute) lastCtx.onClearRoute(scope === 'all' ? 'all' : stKey);
      };
    });
    sb.querySelectorAll('[data-sb-fuel-delta]').forEach(b => {
      b.onclick = () => {
        const d = Number(b.dataset.sbFuelDelta) || 0;
        const next = Math.max(0, Math.min(maxFuelVal, Math.round(curFuelVal + d)));
        if (lastCtx.onSetFlightParam) lastCtx.onSetFlightParam(stKey, fuelField, next);
      };
    });
    sb.querySelectorAll('[data-sb-fuel-set]').forEach(b => {
      b.onclick = () => {
        const next = Math.max(0, Math.min(maxFuelVal, Number(b.dataset.sbFuelSet) || 0));
        if (lastCtx.onSetFlightParam) lastCtx.onSetFlightParam(stKey, fuelField, next);
      };
    });
    const fuelInp = document.getElementById('qff-sb-fuel-inp');
    if (fuelInp) {
      const applyFuel = () => {
        const v = Number(fuelInp.value);
        if (Number.isFinite(v) && lastCtx.onSetFlightParam) {
          lastCtx.onSetFlightParam(stKey, fuelField, Math.max(0, Math.min(maxFuelVal, v)));
        }
      };
      fuelInp.onchange = applyFuel;
      fuelInp.onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); applyFuel(); } };
    }
    sb.querySelectorAll('[data-sb-param]').forEach(inp => {
      inp.onchange = () => {
        if (lastCtx.onSetFlightParam) lastCtx.onSetFlightParam(stKey, inp.dataset.sbParam, Number(inp.value));
      };
    });

    // Bind Waypoint Card Tap -> Toggle ForeFlight Action Sheet!
    sb.querySelectorAll('[data-sb-card]').forEach(card => {
      card.onclick = () => {
        const idx = Number(card.dataset.sbCard);
        if (qffUi.selectedWpIdx === idx) {
          qffUi.selectedWpIdx = null;
          qffUi.wpActionMode = null;
        } else {
          qffUi.selectedWpIdx = idx;
          qffUi.wpActionMode = null;
        }
        renderFplSidebar();
      };
    });

    // Bind Procedure Buttons (SID on DEP, STAR/Percée on ARR)
    sb.querySelectorAll('[data-sb-proc]').forEach(b => {
      b.onclick = e => {
        e.stopPropagation();
        if (lastCtx.onOpenProc) lastCtx.onOpenProc(stKey, b.dataset.sbProc);
      };
    });

    // Bind 1-tap 📌 Plate on Map directly from Sidebar Procedure Ribbons & Airport Action Sheet!
    sb.querySelectorAll('[data-sb-pom-proc]').forEach(b => {
      b.onclick = async e => {
        e.stopPropagation();
        if (!global.EfbPlatesFF || !global.EfbPlatesFF.findBestSiaPlate) return;
        const role = b.dataset.sbPomProc;
        const icao = b.dataset.icao || (role === 'dep' ? nav.dep : nav.arr);
        const procObj = role === 'dep' ? (procs.dep && procs.dep.proc)
          : (role === 'star' ? (procs.star && procs.star.proc)
          : (role === 'iap' ? (procs.iap && procs.iap.proc) : null));
        const plate = global.EfbPlatesFF.findBestSiaPlate(icao, role, procObj);
        if (!plate) {
          if (lastCtx.onOpenAirportPlates) lastCtx.onOpenAirportPlates(icao);
          return;
        }
        await global.EfbPlatesFF.overlayPlateOnMapQuick(plate, lastCtx.ptsIndex, msg => {
          const t = document.getElementById('toast');
          if (t) { t.textContent = msg; t.classList.add('show'); setTimeout(() => t.classList.remove('show'), 2600); }
        });
      };
    });

    // Bind Action Sheet Buttons
    sb.querySelectorAll('[data-sb-plates]').forEach(b => {
      b.onclick = e => {
        e.stopPropagation();
        if (lastCtx.onOpenAirportPlates) lastCtx.onOpenAirportPlates(b.dataset.sbPlates);
      };
    });
    sb.querySelectorAll('[data-sb-dto]').forEach(b => {
      b.onclick = e => {
        e.stopPropagation();
        const entry = activePts[Number(b.dataset.sbDto)];
        if (entry && entry.pt.found && entry.pt.info && global.GnssEngine) {
          global.GnssEngine.setDirectTo(entry.pt.code, entry.pt.info.lat, entry.pt.info.lon);
          if (fullMapRef) fullMapRef.setView([entry.pt.info.lat, entry.pt.info.lon], Math.max(fullMapRef.getZoom(), 9));
        }
      };
    });
    sb.querySelectorAll('[data-sb-center]').forEach(b => {
      b.onclick = e => {
        e.stopPropagation();
        const entry = activePts[Number(b.dataset.sbCenter)];
        if (entry && entry.pt.found && entry.pt.info && fullMapRef) {
          fullMapRef.setView([entry.pt.info.lat, entry.pt.info.lon], Math.max(fullMapRef.getZoom(), 10));
        }
      };
    });
    sb.querySelectorAll('[data-sb-mode]').forEach(b => {
      b.onclick = e => {
        e.stopPropagation();
        const m = b.dataset.sbMode;
        qffUi.wpActionMode = qffUi.wpActionMode === m ? null : m;
        renderFplSidebar();
        const inp = document.getElementById('qff-sb-inline-inp');
        if (inp) inp.focus();
      };
    });
    sb.querySelectorAll('[data-sb-move]').forEach(b => {
      b.onclick = e => {
        e.stopPropagation();
        const dir = Number(b.dataset.sbMove);
        const cur = qffUi.selectedWpIdx;
        if (cur == null || !lastCtx.onMoveWaypoint) return;
        const nextIdx = cur + dir;
        if (nextIdx >= 0 && nextIdx < activePts.length) {
          qffUi.selectedWpIdx = nextIdx;
          lastCtx.onMoveWaypoint(stKey, cur, dir);
        }
      };
    });
    sb.querySelectorAll('[data-sb-del]').forEach(b => {
      b.onclick = e => {
        e.stopPropagation();
        const idx = Number(b.dataset.sbDel);
        qffUi.selectedWpIdx = null;
        qffUi.wpActionMode = null;
        if (lastCtx.onRemoveWaypoint) lastCtx.onRemoveWaypoint(stKey, idx);
      };
    });

    // Direct-on-Leg "+" insertion button (opens search box RIGHT BETWEEN A and B!)
    sb.querySelectorAll('[data-sb-ins-leg]').forEach(b => {
      b.onclick = e => {
        e.stopPropagation();
        const idx = Number(b.dataset.sbInsLeg);
        qffUi.insertLegIdx = qffUi.insertLegIdx === idx ? null : idx;
        qffUi.selectedWpIdx = null;
        qffUi.wpActionMode = null;
        renderFplSidebar();
        const inp = document.getElementById('qff-leg-ins-inp');
        if (inp) inp.focus();
      };
    });
    const legCancel = document.getElementById('qff-leg-ins-cancel');
    if (legCancel) legCancel.onclick = () => { qffUi.insertLegIdx = null; renderFplSidebar(); };
    const legInp = document.getElementById('qff-leg-ins-inp');
    const legAc = document.getElementById('qff-leg-ins-ac');
    if (legInp && legAc) {
      wireInlineAutocomplete(legInp, legAc, (val, isMulti) => {
        const legIdx = qffUi.insertLegIdx;
        qffUi.insertLegIdx = null;
        if (isMulti && lastCtx.onApplyRouteString) {
          lastCtx.onApplyRouteString(stKey, val);
        } else if (legIdx != null && lastCtx.onInsertWaypoint) {
          lastCtx.onInsertWaypoint(stKey, legIdx + 1, val);
        }
      });
    }

    // Drag & Drop Waypoint Card Reordering (PC Mouse + Touch Grip)
    let dragFromIdx = null;
    sb.querySelectorAll('.qff-wp-card[draggable="true"]').forEach(card => {
      card.ondragstart = e => {
        dragFromIdx = Number(card.dataset.sbCard);
        card.classList.add('is-dragging');
        try { e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', String(dragFromIdx)); } catch (err) {}
      };
      card.ondragend = () => {
        card.classList.remove('is-dragging');
        sb.querySelectorAll('.qff-wp-card.is-drop-target').forEach(c => c.classList.remove('is-drop-target'));
      };
      card.ondragover = e => {
        e.preventDefault();
        if (dragFromIdx != null && Number(card.dataset.sbCard) !== dragFromIdx) {
          card.classList.add('is-drop-target');
        }
      };
      card.ondragleave = () => card.classList.remove('is-drop-target');
      card.ondrop = e => {
        e.preventDefault();
        card.classList.remove('is-drop-target');
        const toIdx = Number(card.dataset.sbCard);
        if (dragFromIdx != null && Number.isFinite(toIdx) && dragFromIdx !== toIdx && lastCtx.onReorderWaypoint) {
          qffUi.selectedWpIdx = null;
          lastCtx.onReorderWaypoint(stKey, dragFromIdx, toIdx);
        }
        dragFromIdx = null;
      };
    });

    // Smart Bottom Position Toggle (Avant Arrivée vs En fin)
    sb.querySelectorAll('[data-sb-addpos]').forEach(b => {
      b.onclick = () => {
        qffUi.addBeforeArr = b.dataset.sbAddpos === 'before';
        renderFplSidebar();
      };
    });

    // Inline Replace / Insert Autocomplete
    const inlInp = document.getElementById('qff-sb-inline-inp');
    const inlAc = document.getElementById('qff-sb-inline-ac');
    if (inlInp && inlAc) {
      wireInlineAutocomplete(inlInp, inlAc, (val, isMulti) => {
        const cur = qffUi.selectedWpIdx;
        const mode = qffUi.wpActionMode;
        qffUi.wpActionMode = null;
        if (isMulti && lastCtx.onApplyRouteString) {
          qffUi.selectedWpIdx = null;
          lastCtx.onApplyRouteString(stKey, val);
        } else if (mode === 'replace' && lastCtx.onReplaceWaypoint) {
          lastCtx.onReplaceWaypoint(stKey, cur, val);
        } else if (mode === 'insertAfter' && lastCtx.onInsertWaypoint) {
          qffUi.selectedWpIdx = cur + 1;
          lastCtx.onInsertWaypoint(stKey, cur + 1, val);
        }
      });
    }

    // Bottom Add Waypoint / Route String Autocomplete (respects Avant Arrivée!)
    const addInp = document.getElementById('qff-sb-add-inp');
    const addAc = document.getElementById('qff-sb-add-ac');
    if (addInp && addAc) {
      wireInlineAutocomplete(addInp, addAc, (val, isMulti) => {
        if (isMulti && lastCtx.onApplyRouteString) {
          qffUi.selectedWpIdx = null;
          lastCtx.onApplyRouteString(stKey, val);
        } else if (canSmartBeforeArr && qffUi.addBeforeArr && lastCtx.onInsertWaypoint) {
          lastCtx.onInsertWaypoint(stKey, activePts.length - 1, val);
        } else if (lastCtx.onAddWaypoint) {
          lastCtx.onAddWaypoint(stKey, val);
        }
      });
    }

    // Bind Auto-Route Generator Panel (Airways SIA ENR 3.2 + Online FPD + Autorouter Paste)
    const aDep = document.getElementById('qff-auto-dep');
    const aDepAc = document.getElementById('qff-auto-dep-ac');
    const aArr = document.getElementById('qff-auto-arr');
    const aArrAc = document.getElementById('qff-auto-arr-ac');
    if (aDep && aDepAc) {
      aDep.addEventListener('change', () => { qffUi.autoDep = aDep.value.trim().toUpperCase(); });
      wireInlineAutocomplete(aDep, aDepAc, c => { qffUi.autoDep = c; aDep.value = c; });
    }
    if (aArr && aArrAc) {
      aArr.addEventListener('change', () => { qffUi.autoArr = aArr.value.trim().toUpperCase(); });
      wireInlineAutocomplete(aArr, aArrAc, c => { qffUi.autoArr = c; aArr.value = c; });
    }
    const aFl = document.getElementById('qff-auto-fl');
    if (aFl) aFl.onchange = () => { qffUi.autoFl = Number(aFl.value) || 6000; };
    const aVia = document.getElementById('qff-auto-via');
    if (aVia) aVia.oninput = () => { qffUi.autoVia = aVia.value.toUpperCase(); };
    const aPr = document.getElementById('qff-auto-procs');
    if (aPr) aPr.onchange = () => { qffUi.autoProcs = aPr.checked; };

    const aGo = document.getElementById('qff-auto-go');
    if (aGo && global.RouteGenerator) {
      aGo.onclick = async () => {
        const dep = (aDep ? aDep.value : autoDepVal).trim().toUpperCase();
        const arr = (aArr ? aArr.value : autoArrVal).trim().toUpperCase();
        if (!dep || !arr) return;
        qffUi.autoDep = dep;
        qffUi.autoArr = arr;
        const perfCtx = {
          vp: stState.vp || 110,
          windDir: stState.windDir || 0,
          windSpd: stState.windSpd || 0,
          consoCruise: lastCtx.state.consoCruise || 26
        };
        const res = global.RouteGenerator.generateRoutes({
          dep, arr, regime: nav.regime, cruiseFt: qffUi.autoFl,
          via: qffUi.autoVia, autoProcs: qffUi.autoProcs
        }, lastCtx.dbPoints, lastCtx.ptsIndex, perfCtx);
        if (res && res.error) {
          alert(res.error);
          return;
        }
        qffUi.autoResult = res;
        qffUi.autoSelectedAltn = (res.alternates && res.alternates[0]) ? res.alternates[0].code : '';
        qffUi.autoLoadingOnline = navigator.onLine && typeof global.RouteGenerator.fetchOnlineRoutes === 'function';
        renderFplSidebar();

        // In parallel when online, enrich with live IFR route from FlightPlanDatabase!
        if (qffUi.autoLoadingOnline) {
          try {
            const onlineProps = await global.RouteGenerator.fetchOnlineRoutes(
              dep, arr, nav.regime, qffUi.autoFl, lastCtx.dbPoints, lastCtx.ptsIndex, perfCtx
            );
            if (onlineProps && onlineProps.length && qffUi.autoResult === res) {
              res.proposals = onlineProps.concat(res.proposals || []);
            }
          } catch (e) { /* offline / unavailable */ }
          qffUi.autoLoadingOnline = false;
          if (qffUi.drawerView === 'auto') renderFplSidebar();
        }
      };
    }

    sb.querySelectorAll('[data-auto-altn]').forEach(b => {
      b.onclick = () => { qffUi.autoSelectedAltn = b.dataset.autoAltn; renderFplSidebar(); };
    });
    sb.querySelectorAll('[data-auto-apply]').forEach(b => {
      b.onclick = () => {
        const idx = Number(b.dataset.autoApply);
        const pr = qffUi.autoResult && qffUi.autoResult.proposals && qffUi.autoResult.proposals[idx];
        if (!pr || !lastCtx.onApplyProposal) return;
        qffUi.drawerView = 'edit';
        qffUi.selectedWpIdx = null;
        lastCtx.onApplyProposal(stKey, pr, qffUi.autoSelectedAltn || '');
      };
    });

    const pBtn = document.getElementById('qff-auto-paste-btn');
    const pInp = document.getElementById('qff-auto-paste-inp');
    if (pBtn && pInp && global.RouteGenerator) {
      pBtn.onclick = () => {
        const raw = pInp.value.trim();
        if (!raw) return;
        const perfCtx = {
          vp: stState.vp || 110,
          windDir: stState.windDir || 0,
          windSpd: stState.windSpd || 0,
          consoCruise: lastCtx.state.consoCruise || 26
        };
        const parsed = global.RouteGenerator.parseIcaoOrAutorouterString(
          raw, autoDepVal, autoArrVal, nav.regime, qffUi.autoFl, lastCtx.dbPoints, lastCtx.ptsIndex, perfCtx
        );
        if (parsed && parsed.error) { alert(parsed.error); return; }
        if (parsed && parsed.proposals && parsed.proposals[0] && lastCtx.onApplyProposal) {
          qffUi.drawerView = 'edit';
          lastCtx.onApplyProposal(stKey, parsed.proposals[0], parsed.altn || '');
        }
      };
    }

    // Alternate Airport Editor
    const dgEdit = document.getElementById('qff-sb-dgmt-edit');
    if (dgEdit) {
      dgEdit.onclick = () => {
        qffUi.editingDgmt = !qffUi.editingDgmt;
        renderFplSidebar();
        const di = document.getElementById('qff-sb-dgmt-inp');
        if (di) di.focus();
      };
    }
    const dgClr = document.getElementById('qff-sb-dgmt-clear');
    if (dgClr) {
      dgClr.onclick = () => {
        qffUi.editingDgmt = false;
        if (lastCtx.onSetDgmt) lastCtx.onSetDgmt(stKey, '');
      };
    }
    const dgInp = document.getElementById('qff-sb-dgmt-inp');
    const dgAc = document.getElementById('qff-sb-dgmt-ac');
    if (dgInp && dgAc) {
      wireInlineAutocomplete(dgInp, dgAc, code => {
        qffUi.editingDgmt = false;
        if (lastCtx.onSetDgmt) lastCtx.onSetDgmt(stKey, code);
      });
    }
  }

  function renderPopovers() {
    const layersPop = document.getElementById('qff-pop-layers');
    const gnssPop = document.getElementById('qff-pop-gnss');
    if (!layersPop || !gnssPop) return;

    layersPop.classList.toggle('hidden', qffUi.openPopover !== 'layers');
    gnssPop.classList.toggle('hidden', qffUi.openPopover !== 'gnss');

    if (qffUi.openPopover === 'layers' && global.FlightMap) {
      const mui = global.FlightMap.mapUi;
      const basemaps = global.FlightMap.BASEMAPS || [];
      const mtoCnt = global.EfbWeather ? global.EfbWeather.getMeta().count : 0;

      layersPop.innerHTML = `
        <div class="qff-pop-hdr">
          <span>🗂 Fonds de Carte &amp; Surcouches</span>
          <button type="button" class="qff-an-btn" data-qff-pop-close="1">✕</button>
        </div>
        <div class="qff-pop-grid">
          <div>
            <div class="qff-pop-col-title">Cartes Aéronautiques</div>
            <div class="qff-pop-list">
              ${basemaps.map(bm => `
                <button type="button" class="qff-pop-item ${mui.basemap === bm.id ? 'active' : ''}" data-qff-bm="${esc(bm.id)}">
                  <span>${esc(bm.label.replace(/\s*\([^)]*\)/, ''))}</span>
                  <span>${mui.basemap === bm.id ? '✓' : ''}</span>
                </button>
              `).join('')}
            </div>
          </div>
          <div>
            <div class="qff-pop-col-title">Surcouches &amp; Météo</div>
            <div class="qff-pop-list">
              <button type="button" class="qff-pop-item ${qffUi.showWeather ? 'active' : ''}" data-qff-lyr="weather"><span>🌤 METAR VFR/IFR ${mtoCnt ? '(' + mtoCnt + ')' : ''}</span><span>${qffUi.showWeather ? 'ON' : ''}</span></button>
              <button type="button" class="qff-pop-item ${mui.showIfrRoutes ? 'active' : ''}" data-qff-lyr="ifr"><span>✈ Airways IFR</span><span>${mui.showIfrRoutes ? 'ON' : ''}</span></button>
              <button type="button" class="qff-pop-item ${mui.showVfrZones ? 'active' : ''}" data-qff-lyr="vfr"><span>🌐 Zones VFR</span><span>${mui.showVfrZones ? 'ON' : ''}</span></button>
              <button type="button" class="qff-pop-item ${mui.showProcs ? 'active' : ''}" data-qff-lyr="procs"><span>🎯 SID/STAR/Percées</span><span>${mui.showProcs ? 'ON' : ''}</span></button>
              <button type="button" class="qff-pop-item ${mui.showNearby ? 'active' : ''}" data-qff-lyr="nearby"><span>📍 AD &amp; Balises</span><span>${mui.showNearby ? 'ON' : ''}</span></button>
              <button type="button" class="qff-pop-item ${qffUi.showRings ? 'active' : ''}" data-qff-lyr="rings"><span>◎ Anneaux 2'/5'/10'</span><span>${qffUi.showRings ? 'ON' : ''}</span></button>
              <button type="button" class="qff-pop-item ${mui.showE1 ? 'active' : ''}" data-qff-lyr="e1"><span>— Route Étape 1</span><span>${mui.showE1 ? 'ON' : ''}</span></button>
              <button type="button" class="qff-pop-item ${mui.showE2 ? 'active' : ''}" data-qff-lyr="e2"><span>— Route Étape 2</span><span>${mui.showE2 ? 'ON' : ''}</span></button>
            </div>
          </div>
        </div>
        <div style="display:flex;gap:6px;margin-top:9px;padding-top:8px;border-top:1px solid rgba(255,255,255,0.1);">
          <button type="button" class="qff-pop-item" style="justify-content:center;flex:1;" data-qff-lyr="fit">🎯 Centrer Route</button>
          <button type="button" class="qff-pop-item" style="justify-content:center;flex:1;border-color:rgba(48,209,88,.45);color:#86efac;" data-qff-lyr="preload">📥 Pré-charger Hors-ligne</button>
        </div>`;

      layersPop.querySelectorAll('[data-qff-bm]').forEach(b => {
        b.onclick = () => {
          const sel = document.getElementById('map-basemap-select');
          if (sel) {
            sel.value = b.dataset.qffBm;
            sel.dispatchEvent(new Event('change'));
          }
          renderPopovers();
        };
      });
      const toggleMap = {
        ifr: 'showIfrRoutes',
        vfr: 'showVfrZones',
        procs: 'showProcs',
        nearby: 'showNearby',
        e1: 'showE1',
        e2: 'showE2'
      };
      layersPop.querySelectorAll('[data-qff-lyr]').forEach(b => {
        b.onclick = async () => {
          const k = b.dataset.qffLyr;
          if (k === 'weather') {
            qffUi.showWeather = !qffUi.showWeather;
            updateWeatherDots();
            renderPopovers();
            if (qffUi.showWeather && navigator.onLine && global.EfbWeather && lastCtx) {
              const stKey = lastCtx.stageNum === 1 ? 'etape1' : 'etape2';
              const nav = lastCtx.navAll[stKey];
              try {
                await global.EfbWeather.refreshMetars([nav.dep, nav.arr, nav.dgmtCode], lastCtx.ptsIndex);
                updateWeatherDots();
                renderFplSidebar();
                renderPopovers();
              } catch (e) { /* keep cache */ }
            }
          } else if (k === 'rings') {
            qffUi.showRings = !qffUi.showRings;
            updateRangeRings(global.GnssEngine ? global.GnssEngine.getSnapshot() : null);
            renderPopovers();
          } else if (k === 'preload') {
            qffUi.openPopover = null;
            clickLegacyMapCmd('preload');
            syncOverlayChrome();
          } else if (k === 'fit') {
            qffUi.openPopover = null;
            clickLegacyMapCmd('fit');
            syncOverlayChrome();
          } else if (toggleMap[k]) {
            clickLegacyMapToggle(toggleMap[k]);
            renderPopovers();
          }
        };
      });
      const cB = layersPop.querySelector('[data-qff-pop-close]');
      if (cB) cB.onclick = () => { qffUi.openPopover = null; syncOverlayChrome(); };
    }

    if (qffUi.openPopover === 'gnss' && global.GnssEngine) {
      const snap = global.GnssEngine.getSnapshot();
      gnssPop.innerHTML = `
        <div class="qff-pop-hdr">
          <span>📡 Suivi GNSS &amp; Trace Vol</span>
          <button type="button" class="qff-an-btn" data-qff-pop-close="1">✕</button>
        </div>
        <div class="qff-pop-list">
          <button type="button" class="qff-pop-item ${snap.active && !snap.simActive ? 'active' : ''}" data-qff-g="gps">
            <span>📡 ${snap.active && !snap.simActive ? 'Arrêter GNSS iPad' : 'Démarrer GNSS iPad (1 Hz)'}</span>
            <span>${snap.active && !snap.simActive ? 'ON' : ''}</span>
          </button>
          <button type="button" class="qff-pop-item ${snap.simActive ? 'active' : ''}" data-qff-g="sim">
            <span>🧪 ${snap.simActive ? 'Arrêter Simulation Vol' : 'Mode Simulation Vol (115 kt)'}</span>
            <span>${snap.simActive ? 'ON' : ''}</span>
          </button>
          <button type="button" class="qff-pop-item ${snap.follow ? 'active' : ''}" data-qff-g="follow">
            <span>🎯 Centrage auto sur l'hélico</span>
            <span>${snap.follow ? 'ON' : 'OFF'}</span>
          </button>
          <button type="button" class="qff-pop-item ${snap.showTrace ? 'active' : ''}" data-qff-g="trace">
            <span>〰 Afficher Trace (${snap.traceDistNm || 0} Nm)</span>
            <span>${snap.showTrace ? 'ON' : 'OFF'}</span>
          </button>
          ${snap.directTo ? `
            <button type="button" class="qff-pop-item" style="border-color:#ec4899;color:#f9a8d4;" data-qff-g="clear-dto">
              <span>✕ Annuler D→ ${esc(snap.directTo.code)}</span><span></span>
            </button>` : ''}
          ${snap.traceCount > 1 ? `
            <button type="button" class="qff-pop-item" data-qff-g="gpx"><span>⬇ Exporter Trace GPX</span><span></span></button>
            <button type="button" class="qff-pop-item" style="color:#fca5a5;" data-qff-g="clear-trace"><span>🗑 Effacer la Trace</span><span></span></button>
          ` : ''}
        </div>`;

      gnssPop.querySelectorAll('[data-qff-g]').forEach(b => {
        b.onclick = () => {
          const g = b.dataset.qffG;
          if (g === 'gps') {
            if (snap.active && !snap.simActive) global.GnssEngine.stopGnss();
            else global.GnssEngine.startGnss();
          } else if (g === 'sim') {
            if (snap.simActive) global.GnssEngine.stopGnss();
            else global.GnssEngine.startSimulation();
          } else if (g === 'follow') global.GnssEngine.toggleFollow();
          else if (g === 'trace') global.GnssEngine.toggleTrace();
          else if (g === 'clear-dto') global.GnssEngine.clearDirectTo();
          else if (g === 'gpx') global.GnssEngine.exportTraceGPX();
          else if (g === 'clear-trace') global.GnssEngine.clearTrace();
          qffUi.openPopover = null;
          syncOverlayChrome();
        };
      });
      const cB = gnssPop.querySelector('[data-qff-pop-close]');
      if (cB) cB.onclick = () => { qffUi.openPopover = null; syncOverlayChrome(); };
    }
  }

  function syncOverlayChrome() {
    const overlay = document.getElementById('map-fullscreen-overlay');
    if (!overlay || overlay.classList.contains('hidden')) return;

    // Mount single 46px ForeFlight Map Header + Popovers + FPL Drawer + Profile + Instrument Strip ONCE
    if (!document.getElementById('qff-map-bar')) {
      const mBar = document.createElement('div');
      mBar.id = 'qff-map-bar';
      mBar.className = 'qff-map-bar';
      overlay.insertAdjacentElement('afterbegin', mBar);

      const sb = document.createElement('aside');
      sb.id = 'qff-fpl-sidebar';
      sb.className = 'qff-fpl-sidebar';
      overlay.appendChild(sb);

      const pLyr = document.createElement('div');
      pLyr.id = 'qff-pop-layers';
      pLyr.className = 'qff-popover hidden';
      overlay.appendChild(pLyr);

      const pGnss = document.createElement('div');
      pGnss.id = 'qff-pop-gnss';
      pGnss.className = 'qff-popover right hidden';
      overlay.appendChild(pGnss);

      const prof = document.createElement('div');
      prof.id = 'qff-profile-drawer';
      prof.className = 'qff-profile-drawer hidden';
      overlay.appendChild(prof);

      const inst = document.createElement('div');
      inst.id = 'qff-inst-strip';
      inst.className = 'qff-inst-strip';
      overlay.appendChild(inst);
    }

    const snap = global.GnssEngine ? global.GnssEngine.getSnapshot() : null;
    const isGnssOn = !!(snap && snap.active);
    const hasDto = !!(snap && snap.directTo);
    const stKeyBar = lastCtx ? (lastCtx.stageNum === 1 ? 'etape1' : 'etape2') : 'etape1';
    const navBar = lastCtx && lastCtx.navAll ? lastCtx.navAll[stKeyBar] : null;
    const routeTag = (navBar && navBar.dep && navBar.arr && navBar.dep !== navBar.arr)
      ? `${navBar.dep}→${navBar.arr}`
      : (navBar && navBar.dep ? navBar.dep : 'Route');

    const mBar = document.getElementById('qff-map-bar');
    if (mBar) {
      mBar.innerHTML = `
        <div class="qff-mb-group">
          <button type="button" class="qff-mb-btn qff-burger-btn ${qffUi.showFplDrawer ? 'active' : ''}" data-qff-bar="fpl" title="Ouvrir / fermer l'éditeur de route ForeFlight">
            <span class="qff-burger-ico">☰</span>
            <span class="mono">${esc(routeTag)}</span>
          </button>
          <button type="button" class="qff-mb-btn ${qffUi.openPopover === 'layers' ? 'active' : ''}" data-qff-bar="layers" title="Fonds de carte, MTO, Airways, Zones">🗂 Calques</button>
          <button type="button" class="qff-mb-btn ${qffUi.showProfile ? 'active' : ''}" data-qff-bar="profile" title="Profil vertical relief SRTM + ALTI STAB. N-1">⛰ Profil</button>
        </div>
        <div class="qff-mb-group">
          <button type="button" class="qff-mb-btn ${qffUi.trackUp ? 'active' : ''}" data-qff-bar="trackup" title="Nord en haut / Cap en haut">${qffUi.trackUp ? '🧭 TRK' : '🧭 N-UP'}</button>
          <button type="button" class="qff-mb-btn ${isGnssOn ? 'is-gnss-on' : ''} ${qffUi.openPopover === 'gnss' ? 'active' : ''}" data-qff-bar="gnss" title="GNSS iPad / Simu / Trace">📡 ${snap && snap.simActive ? 'SIMU' : (isGnssOn ? 'GNSS' : 'GPS')}</button>
          <button type="button" class="qff-mb-btn ${hasDto ? 'is-direct' : ''}" data-qff-bar="goto" title="Direct-To (GO TO) vers n'importe quel point">🔍 ${hasDto ? 'D→ ' + esc(snap.directTo.code) : 'D→'}</button>
        </div>`;

      mBar.querySelectorAll('[data-qff-bar]').forEach(btn => {
        btn.onclick = async () => {
          const cmd = btn.dataset.qffBar;
          if (cmd === 'layers') {
            qffUi.openPopover = qffUi.openPopover === 'layers' ? null : 'layers';
            syncOverlayChrome();
          } else if (cmd === 'gnss') {
            qffUi.openPopover = qffUi.openPopover === 'gnss' ? null : 'gnss';
            syncOverlayChrome();
          } else if (cmd === 'fpl') {
            qffUi.openPopover = null;
            qffUi.showFplDrawer = !qffUi.showFplDrawer;
            if (!qffUi.showFplDrawer) { qffUi.selectedWpIdx = null; qffUi.wpActionMode = null; }
            syncOverlayChrome();
          } else if (cmd === 'profile') {
            qffUi.openPopover = null;
            qffUi.showProfile = !qffUi.showProfile;
            syncOverlayChrome();
            await refreshProfileDrawer(false);
          } else if (cmd === 'trackup') {
            qffUi.trackUp = !qffUi.trackUp;
            const s = global.GnssEngine ? global.GnssEngine.getSnapshot() : null;
            const trk = s && s.active && s.telemetry && s.telemetry.fix ? s.telemetry.fix.trackTrue : null;
            applyTrackUpRotation(trk);
            syncOverlayChrome();
          } else if (cmd === 'goto') {
            qffUi.openPopover = null;
            syncOverlayChrome();
            clickLegacyMapCmd('goto');
          }
        };
      });
    }

    renderPopovers();
    renderFplSidebar();
    renderInstrumentStrip();
    updateWeatherDots();
    updateRangeRings(snap);
    if (qffUi.showProfile) refreshProfileDrawer(false);
    if (fullMapRef && fullMapRef._loaded) setTimeout(() => { try { fullMapRef.invalidateSize(false); } catch (e) {} }, 220);
  }

  function syncContext(ctx) {
    lastCtx = Object.assign({}, lastCtx || {}, ctx || {});
    requestAnimationFrame(() => syncOverlayChrome());
  }

  window.addEventListener('gnss-update', e => {
    const snap = e.detail;
    if (!snap) return;
    const trk = snap.active && snap.telemetry && snap.telemetry.fix ? snap.telemetry.fix.trackTrue : null;
    applyTrackUpRotation(trk);
    updateRangeRings(snap);
    renderInstrumentStrip();
    if (qffUi.showProfile && qffUi.cachedProfile && lastCtx) {
      refreshProfileDrawer(false);
    }
  });

  // Auto-attach Apple Pencil annotations on modal plates & MIAC 2 PDFs
  function tryAttachAnnotations(overlayEl, prefix) {
    if (!overlayEl || overlayEl.classList.contains('hidden') || !global.EfbAnnotate) return;
    if (overlayEl.querySelector('.qff-annot-slot')) return;
    const hdr = overlayEl.querySelector('.plate-hdr');
    const body = overlayEl.querySelector('.plate-body');
    if (!hdr || !body) return;
    const titleEl = hdr.querySelector('strong');
    const rawKey = (titleEl ? titleEl.textContent : 'chart').trim().replace(/[^A-Za-z0-9_-]+/g, '_').slice(0, 48);
    const slot = document.createElement('div');
    slot.className = 'qff-annot-slot';
    hdr.insertAdjacentElement('afterend', slot);
    global.EfbAnnotate.attach(body, slot, `${prefix}_${rawKey}`);
  }

  function startPlateAnnotationObserver() {
    const obs = new MutationObserver(() => {
      const pOv = document.getElementById('proc-plate-overlay');
      if (pOv && !pOv.classList.contains('hidden')) tryAttachAnnotations(pOv, 'plate');
      const mOv = document.getElementById('miac2-pdf-overlay');
      if (mOv && !mOv.classList.contains('hidden')) tryAttachAnnotations(mOv, 'miac2pdf');
    });
    obs.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['class'] });
  }

  document.addEventListener('DOMContentLoaded', startPlateAnnotationObserver);

  global.QffCockpit = {
    qffUi,
    syncContext,
    syncOverlayChrome,
    refreshProfileDrawer
  };
})(window);
