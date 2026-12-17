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
    openPopover: null,  // null | 'layers' | 'gnss'
    showFplBar: true,
    fplEditOpen: false, // ForeFlight expandable Route & Procedure Builder!
    selectedWpIdx: null,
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

  function renderFplBubbleDrawer() {
    const bar = document.getElementById('qff-fpl-drawer');
    if (!bar || !lastCtx) return;
    if (!qffUi.showFplBar || qffUi.openPopover) {
      bar.classList.add('hidden');
      return;
    }
    bar.classList.remove('hidden');

    const stKey = lastCtx.stageNum === 1 ? 'etape1' : 'etape2';
    const nav = lastCtx.navAll[stKey];
    const rawPts = (lastCtx.state[stKey] && lastCtx.state[stKey].pts) || [];
    const pts = (nav.main && nav.main.points || []).filter(p => p && p.code);
    const procs = nav.procedures || {};
    const routeCodes = pts.map(p => p.code);

    const bubbles = pts.map((p, idx) => {
      const isAd = idx === 0 || idx === pts.length - 1;
      const m = global.EfbWeather ? global.EfbWeather.getMetar(p.code) : null;
      const dot = m && global.EfbWeather.CAT_COLORS[m.category]
        ? `<i class="qff-bubble-dot" style="background:${global.EfbWeather.CAT_COLORS[m.category].bg};"></i>`
        : '';
      const pLat = p.info ? p.info.lat : p.lat;
      const pLon = p.info ? p.info.lon : p.lon;
      const isSel = qffUi.fplEditOpen && qffUi.selectedWpIdx === idx;
      return `
        <span class="qff-wp-pill-wrap ${isSel ? 'is-sel' : ''}">
          <button type="button" class="qff-wp-bubble ${isAd ? 'is-ad' : ''} ${!p.found ? 'is-unknown' : ''}"
            data-qff-wp="${esc(p.code)}" data-wp-idx="${idx}" data-lat="${p.found && typeof pLat === 'number' ? pLat : ''}" data-lon="${p.found && typeof pLon === 'number' ? pLon : ''}"
            title="${qffUi.fplEditOpen ? 'Sélectionner / déplacer / Direct-To' : 'Toucher : D→ GO TO & centrer sur ' + esc(p.code)}">
            ${dot}${esc(p.code)}
          </button>
          ${qffUi.fplEditOpen ? `<button type="button" class="qff-wp-del" data-qff-wp-del="${idx}" title="Retirer ${esc(p.code)}">×</button>` : ''}
        </span>`;
    }).join('<span class="qff-wp-sep">›</span>');

    const procChips = [
      procs.dep
        ? `<button type="button" class="qff-proc-chip sid" data-qff-proc="dep" title="Modifier la SID de départ">🛫 ${esc(procs.dep.proc.n)}</button>`
        : (nav.dep ? `<button type="button" class="qff-proc-chip ghost" data-qff-proc="dep" title="Insérer une procédure de départ SID">+ SID</button>` : ''),
      procs.star
        ? `<button type="button" class="qff-proc-chip star" data-qff-proc="arr" title="Modifier la STAR / Percée">🛬 ${esc(procs.star.proc.n)}</button>`
        : '',
      procs.iap
        ? `<button type="button" class="qff-proc-chip iap" data-qff-proc="arr" title="Modifier la Percée / STAR">🎯 ${esc(procs.iap.proc.n)}</button>`
        : (nav.arr ? `<button type="button" class="qff-proc-chip ghost" data-qff-proc="arr" title="Insérer STAR & Percée (RNP/ILS/TACAN…)">+ STAR/Percée</button>` : '')
    ].filter(Boolean).join('');

    const selWp = (qffUi.fplEditOpen && qffUi.selectedWpIdx != null && pts[qffUi.selectedWpIdx]) ? pts[qffUi.selectedWpIdx] : null;
    const selIdx = qffUi.selectedWpIdx;

    const editPanelHtml = qffUi.fplEditOpen ? `
      <div class="qff-fpl-editor">
        <!-- ForeFlight Route String Input -->
        <div class="qff-fpl-ed-row">
          <input type="text" id="qff-route-str" class="qff-fpl-inp mono upper"
            placeholder="Route complète (ex: LFMT ESPIG FJR ARBON LFLY)"
            value="${esc(routeCodes.join(' '))}">
          <button type="button" class="qff-fpl-btn primary" id="qff-route-apply">✓ Appliquer</button>
        </div>

        <!-- Live Waypoint Autocomplete Adder (7 327+ points AIRAC + Local) -->
        <div class="qff-fpl-ed-row" style="position:relative;">
          <input type="text" id="qff-wp-add" class="qff-fpl-inp"
            placeholder="➕ Ajouter un point (OACI, VOR, RNAV, ville… ex: ARBON, LFLY, MTG)"
            autocomplete="off">
          <div id="qff-wp-ac" class="qff-wp-ac hidden"></div>
        </div>

        ${selWp ? `
          <div class="qff-fpl-selbar">
            <span>Point <strong>${esc(selWp.code)}</strong>${selWp.info && selWp.info.desc ? ' · ' + esc(selWp.info.desc.slice(0, 26)) : ''}</span>
            <div style="display:flex;gap:4px;flex-wrap:wrap;">
              ${selIdx > 0 ? `<button type="button" class="qff-fpl-btn" data-qff-move="-1">← Gauche</button>` : ''}
              ${selIdx < pts.length - 1 ? `<button type="button" class="qff-fpl-btn" data-qff-move="1">Droite →</button>` : ''}
              ${selWp.found ? `<button type="button" class="qff-fpl-btn primary" data-qff-sel-dto="1">D→ GO TO</button>` : ''}
              <button type="button" class="qff-fpl-btn danger" data-qff-wp-del="${selIdx}">🗑 Retirer</button>
            </div>
          </div>
        ` : ''}

        <!-- ForeFlight Procedure + Route Library Toolbar -->
        <div class="qff-fpl-actions">
          <button type="button" class="qff-fpl-btn sid" data-qff-proc="dep" ${nav.dep ? '' : 'disabled'}>🛫 SID (${esc(nav.dep || '—')})</button>
          <button type="button" class="qff-fpl-btn iap" data-qff-proc="arr" ${nav.arr ? '' : 'disabled'}>🎯 STAR / Percée (${esc(nav.arr || '—')})</button>
          <button type="button" class="qff-fpl-btn" data-qff-cmd="routes">📂 Trajets</button>
          <button type="button" class="qff-fpl-btn" data-qff-cmd="save">💾 Sauver</button>
          <button type="button" class="qff-fpl-btn" data-qff-cmd="reverse" ${pts.length >= 2 ? '' : 'disabled'}>⇄ Inverser</button>
          <button type="button" class="qff-fpl-btn danger" data-qff-cmd="clear" ${pts.length ? '' : 'disabled'}>🗑 Vider</button>
          <button type="button" class="qff-fpl-btn" data-qff-cmd="pull-prepa" title="Importer la route depuis l'appli Prépa officielle">📥 Prépa</button>
        </div>
      </div>` : '';

    bar.classList.toggle('is-editing', qffUi.fplEditOpen);
    bar.innerHTML = `
      <div class="qff-fpl-toprow">
        <div class="qff-fpl-scroll">
          <div class="qff-seg" style="margin-right:4px;">
            <button type="button" class="qff-seg-btn ${lastCtx.stageNum === 1 ? 'active' : ''}" data-qff-st="1">Ét.1</button>
            <button type="button" class="qff-seg-btn ${lastCtx.stageNum === 2 ? 'active' : ''}" data-qff-st="2">Ét.2</button>
          </div>
          ${bubbles || '<span style="color:#94a3b8;font-size:11px;">Touchez ✎ Éditer pour créer une route</span>'}
          ${procChips ? `<span class="qff-wp-sep">|</span>${procChips}` : ''}
        </div>
        <div style="display:flex;align-items:center;gap:6px;flex-shrink:0;">
          <div class="qff-fpl-meta">${Math.round(nav.main.totals.dist || 0)} Nm · ${Math.round(nav.main.totals.tc || 0)}'</div>
          <button type="button" class="qff-fpl-edit-toggle ${qffUi.fplEditOpen ? 'active' : ''}" id="qff-fpl-toggle-edit" title="Créer / modifier la route et les procédures">
            ${qffUi.fplEditOpen ? '✓ OK' : '✎ Éditer'}
          </button>
        </div>
      </div>
      ${editPanelHtml}`;

    const tEdit = document.getElementById('qff-fpl-toggle-edit');
    if (tEdit) {
      tEdit.onclick = () => {
        qffUi.fplEditOpen = !qffUi.fplEditOpen;
        if (!qffUi.fplEditOpen) qffUi.selectedWpIdx = null;
        renderFplBubbleDrawer();
      };
    }

    bar.querySelectorAll('[data-qff-st]').forEach(b => {
      b.onclick = () => {
        qffUi.selectedWpIdx = null;
        if (lastCtx && typeof lastCtx.onSetStage === 'function') lastCtx.onSetStage(Number(b.dataset.qffSt));
      };
    });

    bar.querySelectorAll('[data-qff-proc]').forEach(b => {
      b.onclick = () => {
        if (lastCtx && typeof lastCtx.onOpenProc === 'function') {
          lastCtx.onOpenProc(stKey, b.dataset.qffProc);
        }
      };
    });

    bar.querySelectorAll('[data-qff-wp]').forEach(btn => {
      btn.onclick = () => {
        const idx = Number(btn.dataset.wpIdx);
        const code = btn.dataset.qffWp;
        const lat = Number(btn.dataset.lat), lon = Number(btn.dataset.lon);
        if (qffUi.fplEditOpen) {
          qffUi.selectedWpIdx = qffUi.selectedWpIdx === idx ? null : idx;
          if (Number.isFinite(lat) && Number.isFinite(lon) && fullMapRef) {
            fullMapRef.setView([lat, lon], Math.max(fullMapRef.getZoom(), 9));
          }
          renderFplBubbleDrawer();
          return;
        }
        if (!Number.isFinite(lat) || !Number.isFinite(lon)) return;
        if (fullMapRef) fullMapRef.setView([lat, lon], Math.max(fullMapRef.getZoom(), 9));
        if (global.GnssEngine) global.GnssEngine.setDirectTo(code, lat, lon);
      };
    });

    bar.querySelectorAll('[data-qff-wp-del]').forEach(b => {
      b.onclick = e => {
        e.stopPropagation();
        const idx = Number(b.dataset.qffWpDel);
        qffUi.selectedWpIdx = null;
        if (lastCtx && typeof lastCtx.onRemoveWaypoint === 'function') {
          lastCtx.onRemoveWaypoint(stKey, idx);
        }
      };
    });

    bar.querySelectorAll('[data-qff-move]').forEach(b => {
      b.onclick = () => {
        const dir = Number(b.dataset.qffMove);
        if (selIdx == null || !lastCtx || typeof lastCtx.onMoveWaypoint !== 'function') return;
        const nextIdx = selIdx + dir;
        if (nextIdx >= 0 && nextIdx < pts.length) {
          qffUi.selectedWpIdx = nextIdx;
          lastCtx.onMoveWaypoint(stKey, selIdx, dir);
        }
      };
    });

    const dtoBtn = bar.querySelector('[data-qff-sel-dto]');
    if (dtoBtn && selWp && selWp.found) {
      dtoBtn.onclick = () => {
        const pLat = selWp.info ? selWp.info.lat : selWp.lat;
        const pLon = selWp.info ? selWp.info.lon : selWp.lon;
        if (global.GnssEngine && typeof pLat === 'number' && typeof pLon === 'number') {
          global.GnssEngine.setDirectTo(selWp.code, pLat, pLon);
          if (fullMapRef) fullMapRef.setView([pLat, pLon], Math.max(fullMapRef.getZoom(), 9));
        }
      };
    }

    const applyBtn = document.getElementById('qff-route-apply');
    const rInp = document.getElementById('qff-route-str');
    if (applyBtn && rInp) {
      const doApply = () => {
        qffUi.selectedWpIdx = null;
        if (lastCtx && typeof lastCtx.onApplyRouteString === 'function') {
          lastCtx.onApplyRouteString(stKey, rInp.value);
        }
      };
      applyBtn.onclick = doApply;
      rInp.onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); doApply(); } };
    }

    // Live Autocomplete across 7,327+ AIRAC + Local waypoints!
    const addInp = document.getElementById('qff-wp-add');
    const acBox = document.getElementById('qff-wp-ac');
    if (addInp && acBox && lastCtx.dbPoints) {
      addInp.oninput = () => {
        const q = addInp.value.trim().toUpperCase();
        if (!q) { acBox.classList.add('hidden'); acBox.innerHTML = ''; return; }
        const exact = [], pref = [], cont = [];
        const all = lastCtx.dbPoints;
        for (let i = 0; i < all.length; i++) {
          const p = all[i];
          const code = String(p[0] || '').toUpperCase();
          const desc = String(p[1] || '').toUpperCase();
          if (code === q) exact.push(p);
          else if (code.startsWith(q)) pref.push(p);
          else if (code.includes(q) || (q.length >= 2 && desc.includes(q))) cont.push(p);
          if (exact.length + pref.length >= 16) break;
        }
        const hits = exact.concat(pref, cont).slice(0, 10);
        if (!hits.length) {
          acBox.innerHTML = `<div class="qff-wp-ac-item" data-ac-add="${esc(q)}"><span>➕ Ajouter « <strong>${esc(q)}</strong> »</span><span style="color:#94a3b8;font-size:10.5px;">saisie libre</span></div>`;
        } else {
          acBox.innerHTML = hits.map(p => `
            <button type="button" class="qff-wp-ac-item" data-ac-add="${esc(p[0])}">
              <span><strong class="mono" style="color:#38bdf8;">${esc(p[0])}</strong> <span class="qff-ac-type">${esc(p[2] || '')}</span></span>
              <span style="color:#94a3b8;font-size:11px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;max-width:56%;">${esc(p[1] || '')}</span>
            </button>
          `).join('');
        }
        acBox.classList.remove('hidden');
        acBox.querySelectorAll('[data-ac-add]').forEach(it => {
          it.onclick = () => {
            const c = it.dataset.acAdd;
            acBox.classList.add('hidden');
            addInp.value = '';
            if (lastCtx && typeof lastCtx.onAddWaypoint === 'function') {
              lastCtx.onAddWaypoint(stKey, c);
            }
          };
        });
      };
      addInp.onkeydown = e => {
        if (e.key === 'Enter') {
          e.preventDefault();
          const first = acBox.querySelector('[data-ac-add]');
          const c = first ? first.dataset.acAdd : addInp.value.trim().toUpperCase();
          if (c && lastCtx && typeof lastCtx.onAddWaypoint === 'function') {
            acBox.classList.add('hidden');
            addInp.value = '';
            lastCtx.onAddWaypoint(stKey, c);
          }
        }
      };
    }

    bar.querySelectorAll('[data-qff-cmd]').forEach(b => {
      b.onclick = () => {
        const cmd = b.dataset.qffCmd;
        if (cmd === 'routes' && lastCtx.onOpenRoutes) lastCtx.onOpenRoutes(stKey);
        else if (cmd === 'save' && lastCtx.onSaveRoute) lastCtx.onSaveRoute(stKey);
        else if (cmd === 'reverse' && lastCtx.onReverseRoute) lastCtx.onReverseRoute(stKey);
        else if (cmd === 'clear' && lastCtx.onClearRoute) lastCtx.onClearRoute(stKey);
        else if (cmd === 'pull-prepa' && lastCtx.onPullPrepa) lastCtx.onPullPrepa();
      };
    });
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
                renderFplBubbleDrawer();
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

      const fpl = document.createElement('div');
      fpl.id = 'qff-fpl-drawer';
      fpl.className = 'qff-fpl-drawer';
      overlay.appendChild(fpl);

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
    const mBar = document.getElementById('qff-map-bar');
    if (mBar) {
      mBar.innerHTML = `
        <div class="qff-mb-group">
          <button type="button" class="qff-mb-btn ${qffUi.openPopover === 'layers' ? 'active' : ''}" data-qff-bar="layers" title="Fonds de carte, MTO, Airways, Zones">🗂 Calques</button>
          <button type="button" class="qff-mb-btn ${qffUi.showFplBar ? 'active' : ''}" data-qff-bar="fpl" title="Afficher / masquer le bandeau FPL">FPL</button>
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
            qffUi.showFplBar = !qffUi.showFplBar;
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
    renderFplBubbleDrawer();
    renderInstrumentStrip();
    updateWeatherDots();
    updateRangeRings(snap);
    if (qffUi.showProfile) refreshProfileDrawer(false);
    if (fullMapRef && fullMapRef._loaded) setTimeout(() => { try { fullMapRef.invalidateSize(false); } catch (e) {} }, 220);
  }

  function syncContext(ctx) {
    lastCtx = ctx;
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
