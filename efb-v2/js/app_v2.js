/* ==========================================================================
   efb-v2/js/app_v2.js — Contrôleur 2 Mondes : 📐 PRÉPA VOL vs 🚁 EFB VOL (+ 🗄 Bases)
   Liens inter-feuilles 100% fidèles au classeur Excel, cascades automatiques,
   autocomplétion 7 327+ points, GPX, export PDF & impression multi-feuilles
   ========================================================================== */

(function (global) {
  'use strict';

  // QuasiForeFlight maintains its OWN independent flight plan & perfo state!
  // Appli 1 ("Log + Perfos FENNEC") stays 100 % untouched in PREPA_STORAGE_KEY.
  const STORAGE_KEY = 'qff_independent_state_v1';
  const PREPA_STORAGE_KEY = 'log_perfos_fennec_v2_state';
  const STORAGE_DB_KEY = 'log_perfos_fennec_v1_db';

  function findLegacyStorage(suffix) {
    try {
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i);
        if (k && k.startsWith('log_perfos_') && k.endsWith(suffix)) {
          return localStorage.getItem(k);
        }
      }
    } catch (e) { /* ignore */ }
    return null;
  }

  function clone(o) { return JSON.parse(JSON.stringify(o)); }

  function defaultFpl() {
    return {
      adressees: '',
      filingTime: '',
      originator: '',
      specId: '',
      acid: 'FMYR', rules: 'I', flightType: 'M',
      acNum: '', acType: 'AS55', wake: 'L',
      equipA: 'SDFGRY', equipB: 'S',
      adep: 'LFMC', eobt: '1300', speed: 'N0110', level: 'A060',
      route: 'LUC DCT CUERS DCT OB DCT POMEG DCT MTG DCT LACAZ',
      ades: 'LFMV', eet: '0118', altn1: 'LFMC', altn2: '',
      other: 'PBN/B2D2O2S1 OPR/ALAT RMK/TRAINING',
      endurance: '0345', pob: '003',
      dinghyNum: '', dinghyCap: '', dinghyColor: '',
      color: 'VERT ARMEE', remarks: '', pic: '',
      filedBy: '', extraSpace: '',
      struck: { S_P: true, S_D: true, S_J: true, D_D: true, D_C: true, N_N: true }
    };
  }

  function blankFpl() {
    return {
      adressees: '', filingTime: '', originator: '', specId: '',
      acid: '', rules: '', flightType: '',
      acNum: '', acType: '', wake: '',
      equipA: '', equipB: '',
      adep: '', eobt: '', speed: '', level: '',
      route: '', ades: '', eet: '', altn1: '', altn2: '',
      other: '', endurance: '', pob: '',
      dinghyNum: '', dinghyCap: '', dinghyColor: '',
      color: '', remarks: '', pic: '',
      filedBy: '', extraSpace: '',
      struck: {}
    };
  }

  function createInitialState() {
    const s = clone(global.APP_DEFAULT_STATE);
    if (!s.etape1.regime) s.etape1.regime = s.regime || 'IFR';
    if (!s.etape2.regime) s.etape2.regime = s.regime || 'IFR';
    if (s.etape1.notes == null) s.etape1.notes = '';
    if (s.etape2.notes == null) s.etape2.notes = '';
    if (s.etape1.depProc == null) s.etape1.depProc = '';
    if (s.etape1.starProc == null) s.etape1.starProc = '';
    if (s.etape1.iapProc == null) s.etape1.iapProc = '';
    if (s.etape2.depProc == null) s.etape2.depProc = '';
    if (s.etape2.starProc == null) s.etape2.starProc = '';
    if (s.etape2.iapProc == null) s.etape2.iapProc = '';
    s.fpl = defaultFpl();
    s.jdn = { etape1: {}, etape2: {} };
    s.cartonIfr1 = {
      visi: ['', '... +1500m', 'J : 1500m\nN : 3km'],
      plafond: ['', '... + 400ft', '…+200ft'],
      access: ['', '', ''],
      compDl: ['', '', ''],
      compApi: ['', '', ''],
      panneDl: ['', '', '']
    };
    s.cartonIfr2 = {
      visi: ['', '... +1500m', 'J : 1500m\nN : 3km'],
      plafond: ['', '... + 400ft', '…+200ft'],
      access: ['', '', ''],
      compDl: ['', '', ''],
      compApi: ['', '', ''],
      panneDl: ['', '', '']
    };
    return s;
  }

  function loadState(fromPrepaOnly = false) {
    try {
      const raw = fromPrepaOnly
        ? (localStorage.getItem(PREPA_STORAGE_KEY) || findLegacyStorage('_v2_state'))
        : (localStorage.getItem(STORAGE_KEY) || localStorage.getItem(PREPA_STORAGE_KEY) || findLegacyStorage('_v2_state'));
      if (raw) {
        const parsed = JSON.parse(raw);
        const def = createInitialState();
        const merged = Object.assign(def, parsed);
        if (!merged.aircraftType || !merged.aircraftType.toUpperCase().includes('FENNEC')) {
          merged.aircraftType = 'FENNEC (%)';
          merged.fuelUnit = '%';
          merged.consoCruise = 26;
        }
        if (!merged.etape1.regime) merged.etape1.regime = merged.regime || 'IFR';
        if (!merged.etape2.regime) merged.etape2.regime = merged.regime || 'IFR';
        // Migrate / complete CERFA 14806*01 FPL fields cleanly
        const fplDef = defaultFpl();
        merged.fpl = Object.assign(fplDef, merged.fpl || {});
        if (!merged.fpl.equipA && merged.fpl.equip) {
          const eqParts = String(merged.fpl.equip).split('/');
          merged.fpl.equipA = eqParts[0] || 'SDFGRY';
          merged.fpl.equipB = eqParts[1] || 'S';
        }
        if (!merged.fpl.struck || typeof merged.fpl.struck !== 'object') merged.fpl.struck = {};
        ['cartonIfr1', 'cartonIfr2'].forEach(ck => {
          const cur = merged[ck] || {};
          if (!Array.isArray(cur.visi)) cur.visi = ['', '... +1500m', 'J : 1500m\nN : 3km'];
          if (!Array.isArray(cur.plafond)) cur.plafond = ['', '... + 400ft', '…+200ft'];
          if (!Array.isArray(cur.access)) cur.access = ['', '', ''];
          if (!Array.isArray(cur.compDl)) cur.compDl = ['', '', ''];
          if (!Array.isArray(cur.compApi)) cur.compApi = ['', '', ''];
          if (!Array.isArray(cur.panneDl)) cur.panneDl = [typeof cur.panneDl === 'string' ? cur.panneDl : '', '', ''];
          merged[ck] = cur;
        });
        return merged;
      }
    } catch (e) { /* ignore */ }
    return createInitialState();
  }

  function loadDb() {
    const baseAirac = clone(global.APP_POINTS || []);
    const baseMeta = global.APP_AIRAC_META ? clone(global.APP_AIRAC_META) : null;
    const db = {
      airacLayer: baseAirac,
      localLayer: [],
      miac2Procs: [],
      airacMeta: baseMeta,
      points: global.AiracEngine ? global.AiracEngine.mergeLayers(baseAirac, []) : baseAirac,
      routes: clone(global.APP_ROUTES || []),
      aircraft: clone(global.APP_AIRCRAFT || []),
      fleet: clone(global.APP_FENNEC_FLEET || [])
    };
    try {
      const raw = localStorage.getItem(STORAGE_DB_KEY) || findLegacyStorage('_v1_db');
      if (raw) {
        const saved = JSON.parse(raw);
        if (Array.isArray(saved.localLayer)) db.localLayer = saved.localLayer;
        if (Array.isArray(saved.miac2Procs)) db.miac2Procs = saved.miac2Procs;
        if (Array.isArray(saved.routes)) db.routes = saved.routes;
        if (Array.isArray(saved.aircraft) && saved.aircraft.length) {
          const fennecOnly = saved.aircraft.filter(a => a && a.name && a.name.toUpperCase().includes('FENNEC'));
          if (fennecOnly.length) db.aircraft = fennecOnly;
        }
        if (Array.isArray(saved.fleet) && saved.fleet.length) db.fleet = saved.fleet;
        db.points = global.AiracEngine.mergeLayers(db.airacLayer, db.localLayer);
      }
    } catch (e) { /* ignore */ }
    if (global.ProcEngine && global.ProcEngine.setLocalProcs) {
      global.ProcEngine.setLocalProcs(db.miac2Procs);
    }
    return db;
  }

  let state = loadState();
  let db = loadDb();
  let ptsIndex = global.NavEngine.buildPointsIndex(db.points);

  // Async hydrate persisted AIRAC Layer 1 + Local Layer 2 from IndexedDB (>50MB safe on iPad Safari)
  async function hydrateAiracLayers() {
    if (!global.AiracEngine) return;
    const savedAirac = await global.AiracEngine.idbGet('airacLayer');
    const savedLocal = await global.AiracEngine.idbGet('localLayer');
    const savedMeta = await global.AiracEngine.idbGet('airacMeta');
    let changed = false;
    if (Array.isArray(savedAirac) && savedAirac.length > 100) {
      // Only replace bundled layer if saved cycle is same or newer
      const bundledDate = (db.airacMeta && db.airacMeta.updatedAt) || '';
      const savedDate = (savedMeta && savedMeta.updatedAt) || '';
      if (savedDate >= bundledDate) {
        db.airacLayer = savedAirac;
        if (savedMeta) db.airacMeta = savedMeta;
        changed = true;
      }
    }
    if (Array.isArray(savedLocal) && savedLocal.length) {
      db.localLayer = savedLocal;
      changed = true;
    }
    if (global.ProcEngine) {
      const savedProcs = await global.AiracEngine.idbGet('procedures');
      if (savedProcs && savedProcs.ads) {
        const bundledProcDate = (global.APP_PROCEDURES && global.APP_PROCEDURES.meta && global.APP_PROCEDURES.meta.updatedAt) || '';
        const savedProcDate = (savedProcs.meta && savedProcs.meta.updatedAt) || '';
        if (savedProcDate >= bundledProcDate) {
          global.ProcEngine.setDb(savedProcs);
          changed = true;
        }
      }
      const savedMiac2 = await global.AiracEngine.idbGet('miac2Procs');
      if (Array.isArray(savedMiac2) && savedMiac2.length && (!db.miac2Procs || !db.miac2Procs.length)) {
        db.miac2Procs = savedMiac2;
        global.ProcEngine.setLocalProcs(db.miac2Procs);
        changed = true;
      }
    }
    if (global.Miac2Manager && global.Miac2Manager.init) {
      await global.Miac2Manager.init();
      changed = true;
    }
    if (changed) {
      db.points = global.AiracEngine.mergeLayers(db.airacLayer, db.localLayer);
      ptsIndex = global.NavEngine.buildPointsIndex(db.points);
      render();
    }
  }

  let efbLive = global.EfbLive ? global.EfbLive.loadAllLive() : {};

  const ui = {
    qffTab: 'maps',      // Pure ForeFlight 5-Tab Bottom Bar: 'maps' | 'plates' | 'live' (Perfos) | 'navlog' | 'more'
    perfSub: 'live',     // 4 sub-tabs inside ⚡ Perfos: 'live' | 'wb' | 'carton' | 'cieh'
    ciehSub: 'cieh',     // 'cieh' | 'volform'
    binderId: '',        // Selected plate/PDF/log tab inside Plates Binder
    moreSub: 'link',     // 'link' | 'miac2' | 'points'
    mode: 'efb',         // synced helper
    stage: 1,            // 1 | 2
    prepaTab: 'nav',
    perfoSub: 'std',
    cartonSub: 'ifr',
    efbTab: 'map',
    basesTab: 'miac2',
    tab: 'etape1',
    ciehCol: 0,
    showJdn: false,
    nightMode: localStorage.getItem('log_perfos_night') === '1',
    routeSearch: '',
    routeDep: '',
    routeArr: '',
    routeDgmt: '',
    routeRegime: 'ALL',
    routeDate: '',
    routeSort: 'name',
    pointSearch: '',
    pointType: 'ALL',
    pointLayer: 'ALL',
    miac2Search: '',
    miac2Type: 'ALL',
    miac2PdfIcao: 'ALL',
    modal: null
  };

  function saveState() {
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(state)); } catch (e) { /* quota */ }
  }

  function saveDb() {
    if (!Array.isArray(db.miac2Procs)) db.miac2Procs = [];
    if (global.ProcEngine && global.ProcEngine.setLocalProcs) {
      global.ProcEngine.setLocalProcs(db.miac2Procs);
    }
    if (global.AiracEngine) {
      db.points = global.AiracEngine.mergeLayers(db.airacLayer, db.localLayer);
      global.AiracEngine.idbSet('airacLayer', db.airacLayer);
      global.AiracEngine.idbSet('localLayer', db.localLayer);
      global.AiracEngine.idbSet('miac2Procs', db.miac2Procs);
      if (db.airacMeta) global.AiracEngine.idbSet('airacMeta', db.airacMeta);
    }
    ptsIndex = global.NavEngine.buildPointsIndex(db.points);
    try {
      // Store compact metadata + localLayer + miac2Procs + routes/aircraft/fleet in localStorage (AIRAC & PDFs live in IndexedDB)
      localStorage.setItem(STORAGE_DB_KEY, JSON.stringify({
        localLayer: db.localLayer,
        miac2Procs: db.miac2Procs,
        routes: db.routes,
        aircraft: db.aircraft,
        fleet: db.fleet
      }));
    } catch (e) { /* quota */ }
  }

  let toastTimer = null;
  function showToast(msg) {
    const el = document.getElementById('toast');
    if (!el) return;
    el.textContent = msg;
    el.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.remove('show'), 2600);
  }

  function getByPath(obj, path) {
    const parts = path.split('.');
    let cur = obj;
    for (let i = 0; i < parts.length; i++) {
      if (cur == null) return undefined;
      cur = cur[parts[i]];
    }
    return cur;
  }

  function setByPath(obj, path, val) {
    const parts = path.split('.');
    let cur = obj;
    for (let i = 0; i < parts.length - 1; i++) {
      const k = parts[i];
      if (cur[k] == null) cur[k] = {};
      cur = cur[k];
    }
    cur[parts[parts.length - 1]] = val;
  }

  // =========================================================================
  // EXACT EXCEL LIVE CROSS-SHEET PROPAGATION
  // 1) Feuil45/Feuil48 WorkSheet_Calculate: auto-sync airfield altitudes from Points
  // 2) Perfo -> Perfo 2 and Depart -> Arrivee/Dgmt live cascade
  // =========================================================================
  let lastSyncedCodes = { e1: ['', '', ''], e2: ['', '', ''] };

  function autoSyncAltitudesFromNav(forceAll = false) {
    const nav = global.NavEngine.computeNavigation(state, db.aircraft, ptsIndex);
    const pairs = [
      { key: 'e1', codes: [nav.etape1.dep, nav.etape1.arr, nav.etape1.dgmtCode], fSt: state.fennec1 },
      { key: 'e2', codes: [nav.etape2.dep, nav.etape2.arr, nav.etape2.dgmtCode], fSt: state.fennec2 }
    ];
    pairs.forEach(({ key, codes, fSt }) => {
      codes.forEach((code, idx) => {
        const up = (code || '').toUpperCase();
        if (forceAll || up !== lastSyncedCodes[key][idx]) {
          lastSyncedCodes[key][idx] = up;
          if (!up) {
            if (idx === 2) fSt.cols[2].alt = 0;
          } else {
            const info = ptsIndex[up];
            if (info && info.alt != null) {
              fSt.cols[idx].alt = info.alt;
            }
          }
        }
      });
    });
    // Exact Excel link: Perfo 2!D8 = Perfo!$F$8
    if (nav.etape1.arr && nav.etape2.dep === nav.etape1.arr) {
      state.fennec2.cols[0].alt = state.fennec1.cols[1].alt;
    }
  }

  // Exact Excel formula cascade when editing Perfo 1 / Perfo 2 inputs
  function cascadePerfoEdit(path, oldVal, newVal) {
    // Fennec crew/pax/fret/souteG/souteD/souteAR: D -> F & J, and Perfo 1 D -> Perfo 2 D,F,J
    const mLoad = path.match(/^(fennec[12])\.(crew|pax|fret|souteG|souteD|souteAR)\.0$/);
    if (mLoad) {
      const [, stageKey, field] = mLoad;
      [1, 2].forEach(c => {
        if (state[stageKey][field][c] === oldVal) state[stageKey][field][c] = newVal;
      });
      if (stageKey === 'fennec1') {
        [0, 1, 2].forEach(c => {
          if (state.fennec2[field][c] === oldVal) state.fennec2[field][c] = newVal;
        });
      }
      return;
    }

    // Fennec wind & windPct: D -> F & J, and Perfo 1 D -> Perfo 2 D,F,J
    const mWind = path.match(/^(fennec[12])\.cols\.0\.(wind|windPct)$/);
    if (mWind) {
      const [, stageKey, prop] = mWind;
      [1, 2].forEach(c => {
        if (state[stageKey].cols[c][prop] === oldVal) state[stageKey].cols[c][prop] = newVal;
      });
      if (stageKey === 'fennec1') {
        [0, 1, 2].forEach(c => {
          if (state.fennec2.cols[c][prop] === oldVal) state.fennec2.cols[c][prop] = newVal;
        });
      }
      return;
    }

    // Perfo 1 Arrivée Alt -> Perfo 2 Départ Alt (=Perfo!$F$8)
    if (path === 'fennec1.cols.1.alt') {
      state.fennec2.cols[0].alt = newVal;
    }
  }

  function computeAll() {
    autoSyncAltitudesFromNav(false);
    const nav = global.NavEngine.computeNavigation(state, db.aircraft, ptsIndex);
    const tail = db.fleet[state.fennecTailIndex] || db.fleet[0];
    const f1 = global.FennecEngine.computeFennecPerfo(state.fennec1, nav.etape1, tail, state.density, nav.etape1.regime);
    const f2 = global.FennecEngine.computeFennecPerfo(state.fennec2, nav.etape2, tail, state.density, nav.etape2.regime);
    return { nav, f1, f2 };
  }

  function syncLegacyTab() {
    ui.mode = 'efb';
    ui.efbTab = ui.qffTab === 'maps' ? 'map' : (ui.qffTab === 'live' ? 'carton' : 'docs');
  }

  function renderTopBar() {
    syncLegacyTab();
    // QuasiForeFlight is 100 % Dark Aviation Cockpit UI across all 5 EFB tabs!
    document.documentElement.classList.add('night-mode');
    document.body.classList.add('night-mode', 'qff-dark-cockpit');
    document.body.classList.toggle('qff-tab-maps', ui.qffTab === 'maps');
    document.body.classList.toggle('qff-tab-plates', ui.qffTab === 'plates');
    document.body.classList.toggle('qff-tab-live', ui.qffTab === 'live');
    document.body.classList.toggle('qff-tab-navlog', ui.qffTab === 'navlog');
    document.body.classList.toggle('qff-tab-more', ui.qffTab === 'more');

    const topbar = document.getElementById('qff-topbar');
    if (topbar) topbar.classList.toggle('hidden', ui.qffTab === 'maps');

    const tbTitle = document.getElementById('qff-tb-title');
    if (tbTitle) {
      const titles = {
        maps: 'QuasiForeFlight',
        plates: '📑 Plates',
        live: '⚡ Perfos Fennec',
        navlog: '📋 NavLog',
        more: '⋯ Liaison Prépa & Bases'
      };
      tbTitle.textContent = titles[ui.qffTab] || 'QuasiForeFlight';
    }

    const stageWrap = document.getElementById('v2-stage-switch');
    if (stageWrap) stageWrap.style.display = ui.qffTab === 'more' ? 'none' : '';
    document.querySelectorAll('[data-v2-stage]').forEach(b => b.classList.toggle('active', Number(b.dataset.v2Stage) === ui.stage));

    const center = document.getElementById('qff-tb-center');
    if (center) center.innerHTML = '';

    document.querySelectorAll('[data-qff-tab]').forEach(b => b.classList.toggle('active', b.dataset.qffTab === ui.qffTab));
  }

  function renderMainV2(models) {
    const { nav, f1, f2 } = models;
    const stageNum = ui.stage;
    const stageKey = stageNum === 1 ? 'etape1' : 'etape2';
    const fRes = stageNum === 1 ? f1 : f2;

    if (ui.qffTab === 'maps') {
      return `<div class="qff-loading">Chargement de la carte QuasiForeFlight…</div>`;
    }
    if (ui.qffTab === 'live') {
      const subBar = `
        <div class="qff-perf-bar">
          <div class="qff-perf-tabs">
            <button type="button" class="qff-perf-tab ${ui.perfSub === 'live' ? 'active' : ''}" data-qff-perfsub="live">⚡ IFR Live</button>
            <button type="button" class="qff-perf-tab ${ui.perfSub === 'wb' ? 'active' : ''}" data-qff-perfsub="wb">⚖ Masse &amp; Perfos</button>
            <button type="button" class="qff-perf-tab ${ui.perfSub === 'carton' ? 'active' : ''}" data-qff-perfsub="carton">📄 Carton IFR</button>
            <button type="button" class="qff-perf-tab ${ui.perfSub === 'cieh' ? 'active' : ''}" data-qff-perfsub="cieh">📋 CIEH / Form</button>
          </div>
          <button type="button" class="btn btn-sm" data-action="open-print-modal" title="Exporter en PDF / Imprimer">🖨 PDF</button>
        </div>`;

      if (ui.perfSub === 'wb') {
        return `${subBar}<div class="qff-perfo-sheet">${global.ViewsCore.renderPerfoView(stageNum, state, nav, fRes, db.fleet)}</div>`;
      }
      if (ui.perfSub === 'carton') {
        const cSwitch = `
          <div style="display:flex;gap:6px;margin-bottom:8px;">
            <button type="button" class="qff-mb-btn ${ui.cartonSub === 'ifr' ? 'active' : ''}" data-v2-cartonsub="ifr">📄 Carton IFR</button>
            <button type="button" class="qff-mb-btn ${ui.cartonSub === 'vfr' ? 'active' : ''}" data-v2-cartonsub="vfr">🌤 Carton VFR</button>
          </div>`;
        const body = ui.cartonSub === 'vfr'
          ? global.ViewsExtra.renderCartonVFR(stageNum, state, fRes)
          : global.ViewsExtra.renderCartonIFR(stageNum, state, fRes, nav[stageKey]);
        return `${subBar}${cSwitch}<div class="qff-perfo-sheet">${body}</div>`;
      }
      if (ui.perfSub === 'cieh') {
        const cSwitch = `
          <div style="display:flex;gap:6px;margin-bottom:8px;">
            <button type="button" class="qff-mb-btn ${ui.ciehSub === 'cieh' ? 'active' : ''}" data-qff-ciehsub="cieh">📋 Perfo CIEH</button>
            <button type="button" class="qff-mb-btn ${ui.ciehSub === 'volform' ? 'active' : ''}" data-qff-ciehsub="volform">🚁 Vol Form</button>
          </div>`;
        const body = ui.ciehSub === 'volform'
          ? global.ViewsExtra.renderVolForm(stageNum, fRes)
          : global.ViewsExtra.renderPerfoCIEH(stageNum, fRes, ui);
        return `${subBar}${cSwitch}<div class="qff-perfo-sheet">${body}</div>`;
      }
      if (global.EfbLive) {
        const tail = db.fleet[state.fennecTailIndex] || db.fleet[0];
        const liveSt = global.EfbLive.ensureStageLive(efbLive, stageKey, fRes, nav[stageKey], state);
        return `${subBar}${global.EfbLive.renderCartonLiveView(stageNum, state, nav[stageKey], fRes, tail, liveSt, ptsIndex)}`;
      }
    }
    if (ui.qffTab === 'plates') {
      if (global.EfbPlatesFF) return global.EfbPlatesFF.renderView(stageNum, nav, ptsIndex);
      if (global.EfbLive) return global.EfbLive.renderPlatesBinderView(stageNum, state, nav, fRes, ui.binderId);
    }
    if (ui.qffTab === 'navlog' && global.EfbLive) {
      return global.EfbLive.renderNavLogView(stageNum, state, nav, fRes);
    }
    if (ui.qffTab === 'more' && global.EfbLive) {
      const syncCfg = global.SyncEngine ? global.SyncEngine.loadConfig() : null;
      return global.EfbLive.renderMoreHubView(state, nav, db, syncCfg, ui.moreSub, ui, ptsIndex);
    }
    return `<div class="qff-loading">QuasiForeFlight</div>`;
  }

  function renderSheetById(sheetId, models) {
    const { nav, f1, f2 } = models;

    switch (sheetId) {
      case 'etape1': return global.ViewsCore.renderLogView(1, state, nav, ui);
      case 'etape2': return global.ViewsCore.renderLogView(2, state, nav, ui);
      case 'perfo1': return global.ViewsCore.renderPerfoView(1, state, nav, f1, db.fleet);
      case 'perfo2': return global.ViewsCore.renderPerfoView(2, state, nav, f2, db.fleet);
      case 'carton_ifr_1': return global.ViewsExtra.renderCartonIFR(1, state, f1, nav.etape1);
      case 'carton_ifr_2': return global.ViewsExtra.renderCartonIFR(2, state, f2, nav.etape2);
      case 'carton_vfr_1': return global.ViewsExtra.renderCartonVFR(1, state, f1);
      case 'carton_vfr_2': return global.ViewsExtra.renderCartonVFR(2, state, f2);
      case 'perfo_cieh_1': return global.ViewsExtra.renderPerfoCIEH(1, f1, ui);
      case 'perfo_cieh_2': return global.ViewsExtra.renderPerfoCIEH(2, f2, ui);
      case 'vol_form_1': return global.ViewsExtra.renderVolForm(1, f1);
      case 'vol_form_2': return global.ViewsExtra.renderVolForm(2, f2);
      case 'fpl': return global.ViewsExtra.renderFplView(state);
      case 'log_vierge': return global.ViewsExtra.renderLogVierge();
      case 'trajets': return global.ViewsExtra.renderTrajetsManager(db.routes, ui);
      case 'points': return global.ViewsExtra.renderPointsManager(db.points, ui, {
        meta: db.airacMeta,
        airacCount: db.airacLayer.length,
        localCount: db.localLayer.length
      });
      case 'miac2': return global.Miac2Manager
        ? global.Miac2Manager.renderManagerView(db.miac2Procs || [], ui, ptsIndex)
        : '<div class="card"><div class="card-body">Module MIAC 2 indisponible.</div></div>';
      case 'machines': return global.ViewsExtra.renderMachinesManager(db.aircraft, db.fleet);
      default: return global.ViewsCore.renderLogView(1, state, nav, ui);
    }
  }

  function render(preserveFocus = false) {
    let focusInfo = null;
    if (preserveFocus && document.activeElement) {
      const ae = document.activeElement;
      const key = ae.dataset.bind || ae.dataset.uiSearch || ae.dataset.acBind || ae.dataset.flBind;
      if (key) {
        focusInfo = {
          attr: ae.dataset.bind ? 'data-bind' : (ae.dataset.uiSearch ? 'data-ui-search' : (ae.dataset.acBind ? 'data-ac-bind' : 'data-fl-bind')),
          key,
          start: ae.selectionStart,
          end: ae.selectionEnd
        };
      }
    }

    renderTopBar();
    const models = computeAll();
    const container = document.getElementById('app-content');
    container.innerHTML = renderMainV2(models);

    // Manage docked EFB Map seamlessly without stopping GNSS + sync QuasiForeFlight Cockpit!
    const mapOverlay = document.getElementById('map-fullscreen-overlay');
    const stKeyNow = ui.stage === 1 ? 'etape1' : 'etape2';
    const fResNow = ui.stage === 1 ? models.f1 : models.f2;
    const tailNow = db.fleet[state.fennecTailIndex] || db.fleet[0];
    const liveStNow = global.EfbLive ? global.EfbLive.ensureStageLive(efbLive, stKeyNow, fResNow, models.nav[stKeyNow], state) : null;
    const liveBndNow = (global.EfbLive && liveStNow)
      ? global.EfbLive.computeLiveBundle(ui.stage, state, models.nav[stKeyNow], fResNow, tailNow, liveStNow)
      : null;

    if (ui.qffTab === 'maps' && global.FlightMap) {
      global.FlightMap.openFullMap(models.nav, db.points, ui.stage);
    } else if (mapOverlay && !mapOverlay.classList.contains('hidden')) {
      mapOverlay.classList.add('hidden');
    }

    if (global.QffCockpit) {
      global.QffCockpit.syncContext({
        navAll: models.nav,
        stageNum: ui.stage,
        state,
        ptsIndex,
        dbPoints: db.points,
        liveBundle: liveBndNow,
        unit: state.fuelUnit === 'L' ? 'L' : '%',
        onJumpCarton: () => {
          ui.qffTab = 'live';
          render();
        },
        onSetStage: st => {
          ui.stage = st === 2 ? 2 : 1;
          render();
        },
        onApplyRouteString: (stKey, rawStr) => {
          const tokens = String(rawStr || '').toUpperCase().split(/[\s,;>→-]+/).filter(t => t && t !== 'DCT');
          const st = state[stKey];
          const prevDep = (st.pts[0] && st.pts[0].code || '').toUpperCase();
          const prevNonEmpty = st.pts.map(p => (p.code || '').toUpperCase()).filter(Boolean);
          const prevArr = prevNonEmpty.length ? prevNonEmpty[prevNonEmpty.length - 1] : '';
          for (let i = 0; i < 10; i++) {
            st.pts[i].code = tokens[i] || '';
            if (!tokens[i]) { st.pts[i].freqSup = ''; st.pts[i].freqInf = ''; }
          }
          const newDep = tokens[0] || '';
          const newArr = tokens.length ? tokens[Math.min(tokens.length, 10) - 1] : '';
          if (newDep !== prevDep) st.depProc = '';
          if (newArr !== prevArr) { st.starProc = ''; st.iapProc = ''; st.arrProc = ''; }
          autoSyncAltitudesFromNav(true);
          saveState();
          const m = computeAll();
          render();
          if (global.FlightMap && global.FlightMap.mapUi.isOpen) global.FlightMap.refreshFullRoutes(m.nav, db.points, true);
          showToast(`Route mise à jour (${Math.min(tokens.length, 10)} pts)`);
        },
        onAddWaypoint: (stKey, code) => {
          const c = String(code || '').trim().toUpperCase();
          if (!c) return;
          const st = state[stKey];
          let placed = false;
          for (let i = 0; i < 10; i++) {
            if (!(st.pts[i].code || '').trim()) {
              st.pts[i].code = c;
              placed = true;
              break;
            }
          }
          if (!placed) { showToast('Étape complète (10 points max)'); return; }
          autoSyncAltitudesFromNav(true);
          saveState();
          const m = computeAll();
          render();
          if (global.FlightMap && global.FlightMap.mapUi.isOpen) global.FlightMap.refreshFullRoutes(m.nav, db.points, false);
          showToast(`➕ ${c} ajouté à la route`);
        },
        onRemoveWaypoint: (stKey, nonEmptyIdx) => {
          const st = state[stKey];
          const nonEmpty = st.pts.map((p, idx) => ({ p, idx })).filter(x => (x.p.code || '').trim());
          const target = nonEmpty[nonEmptyIdx];
          if (!target) return;
          const removedCode = target.p.code;
          st.pts.splice(target.idx, 1);
          st.pts.push({ code: '', freqSup: '', freqInf: '' });
          st.legs.splice(Math.max(0, target.idx - 1), 1);
          st.legs.push({ distSupp: 0, altPrev: '', altMini: '' });
          autoSyncAltitudesFromNav(true);
          saveState();
          const m = computeAll();
          render();
          if (global.FlightMap && global.FlightMap.mapUi.isOpen) global.FlightMap.refreshFullRoutes(m.nav, db.points, false);
          showToast(`Point ${removedCode} retiré`);
        },
        onMoveWaypoint: (stKey, nonEmptyIdx, dir) => {
          const st = state[stKey];
          const nonEmpty = st.pts.map((p, idx) => ({ p, idx })).filter(x => (x.p.code || '').trim());
          const a = nonEmpty[nonEmptyIdx];
          const b = nonEmpty[nonEmptyIdx + dir];
          if (!a || !b) return;
          const tmp = st.pts[a.idx];
          st.pts[a.idx] = st.pts[b.idx];
          st.pts[b.idx] = tmp;
          autoSyncAltitudesFromNav(true);
          saveState();
          const m = computeAll();
          render();
          if (global.FlightMap && global.FlightMap.mapUi.isOpen) global.FlightMap.refreshFullRoutes(m.nav, db.points, false);
        },
        onReorderWaypoint: (stKey, fromIdx, toIdx) => {
          const st = state[stKey];
          const nonEmpty = st.pts.map(p => ({ ...p })).filter(p => (p.code || '').trim());
          if (fromIdx < 0 || fromIdx >= nonEmpty.length || toIdx < 0 || toIdx >= nonEmpty.length) return;
          const [moved] = nonEmpty.splice(fromIdx, 1);
          nonEmpty.splice(toIdx, 0, moved);
          for (let i = 0; i < 10; i++) st.pts[i] = nonEmpty[i] || { code: '', freqSup: '', freqInf: '' };
          autoSyncAltitudesFromNav(true);
          saveState();
          const m = computeAll();
          render();
          if (global.FlightMap && global.FlightMap.mapUi.isOpen) global.FlightMap.refreshFullRoutes(m.nav, db.points, false);
          showToast(`↕ ${moved.code} déplacé en position ${toIdx + 1}`);
        },
        onApplyProposal: (stKey, prop, altnCode) => {
          if (!prop || !Array.isArray(prop.logPoints)) return;
          const st = state[stKey];
          const pts = prop.logPoints.slice(0, 10);
          for (let i = 0; i < 10; i++) {
            st.pts[i] = { code: pts[i] || '', freqSup: '', freqInf: '' };
          }
          st.legs.forEach(l => { l.distSupp = 0; l.altPrev = ''; l.altMini = ''; });
          st.depProc = prop.depProc || '';
          st.starProc = prop.starProc || '';
          st.iapProc = prop.iapProc || '';
          st.arrProc = '';
          if (prop.regime) {
            st.regime = prop.regime;
            if (stKey === 'etape1') state.regime = prop.regime;
            const ac = db.aircraft.find(a => a.name === state.aircraftType) || db.aircraft[0];
            st.reserveFinale = global.NavEngine.defaultFinalReserve(ac, st.regime, state.fuelUnit, state.consoCruise, state.density);
          }
          if (altnCode) {
            st.dgmtPts[1].code = altnCode;
            for (let i = 2; i < 5; i++) st.dgmtPts[i].code = '';
          }
          autoSyncAltitudesFromNav(true);
          saveState();
          const m = computeAll();
          render();
          if (global.FlightMap && global.FlightMap.mapUi.isOpen) global.FlightMap.refreshFullRoutes(m.nav, db.points, true);
          showToast(`✨ Route chargée (${pts.length} pts${prop.iapName ? ' + ' + prop.iapName : ''})`);
        },
        onInsertWaypoint: (stKey, insertPos, code) => {
          const c = String(code || '').trim().toUpperCase();
          if (!c) return;
          const st = state[stKey];
          const nonEmpty = st.pts.map(p => ({ ...p })).filter(p => (p.code || '').trim());
          if (nonEmpty.length >= 10) { showToast('Étape complète (10 points max)'); return; }
          const pos = Math.max(0, Math.min(nonEmpty.length, insertPos));
          nonEmpty.splice(pos, 0, { code: c, freqSup: '', freqInf: '' });
          for (let i = 0; i < 10; i++) {
            st.pts[i] = nonEmpty[i] || { code: '', freqSup: '', freqInf: '' };
          }
          autoSyncAltitudesFromNav(true);
          saveState();
          const m = computeAll();
          render();
          if (global.FlightMap && global.FlightMap.mapUi.isOpen) global.FlightMap.refreshFullRoutes(m.nav, db.points, false);
          showToast(`➕ ${c} inséré dans la route`);
        },
        onReplaceWaypoint: (stKey, nonEmptyIdx, code) => {
          const c = String(code || '').trim().toUpperCase();
          if (!c) return;
          const st = state[stKey];
          const nonEmpty = st.pts.map((p, idx) => ({ p, idx })).filter(x => (x.p.code || '').trim());
          const target = nonEmpty[nonEmptyIdx];
          if (!target) return;
          const oldCode = (target.p.code || '').toUpperCase();
          st.pts[target.idx].code = c;
          if (nonEmptyIdx === 0 && c !== oldCode) st.depProc = '';
          if (nonEmptyIdx === nonEmpty.length - 1 && c !== oldCode) { st.starProc = ''; st.iapProc = ''; st.arrProc = ''; }
          autoSyncAltitudesFromNav(true);
          saveState();
          const m = computeAll();
          render();
          if (global.FlightMap && global.FlightMap.mapUi.isOpen) global.FlightMap.refreshFullRoutes(m.nav, db.points, false);
          showToast(`✎ ${oldCode} remplacé par ${c}`);
        },
        onSetRegime: (stKey, newReg) => {
          state[stKey].regime = newReg;
          if (stKey === 'etape1') state.regime = newReg;
          const ac = db.aircraft.find(a => a.name === state.aircraftType) || db.aircraft[0];
          state[stKey].reserveFinale = global.NavEngine.defaultFinalReserve(ac, newReg, state.fuelUnit, state.consoCruise, state.density);
          saveState();
          render();
          showToast(`Régime ${stKey === 'etape1' ? 'Étape 1' : 'Étape 2'} : ${newReg}`);
        },
        onSetFlightParam: (stKey, field, val) => {
          if (!Number.isFinite(val)) return;
          state[stKey][field] = val;
          saveState();
          render();
        },
        onSetDgmt: (stKey, code) => {
          const c = String(code || '').trim().toUpperCase();
          const st = state[stKey];
          if (!c) {
            st.dgmtPts.forEach(p => { p.code = ''; p.freqSup = ''; p.freqInf = ''; });
            st.dgmtLegs.forEach(l => { l.distSupp = 0; l.altPrev = ''; l.altMini = ''; });
          } else {
            st.dgmtPts[1].code = c;
            for (let i = 2; i < 5; i++) st.dgmtPts[i].code = '';
          }
          autoSyncAltitudesFromNav(true);
          saveState();
          const m = computeAll();
          render();
          if (global.FlightMap && global.FlightMap.mapUi.isOpen) global.FlightMap.refreshFullRoutes(m.nav, db.points, false);
          showToast(c ? `🔀 Dégagement défini : ${c}` : '🔀 Dégagement supprimé');
        },
        onOpenAirportPlates: icao => {
          if (global.EfbPlatesFF && global.EfbPlatesFF.openAirportPlates) {
            global.EfbPlatesFF.openAirportPlates(icao);
          }
          ui.qffTab = 'plates';
          render();
        },
        onReverseRoute: stKey => {
          const st = state[stKey];
          const codes = st.pts.map(p => (p.code || '').trim()).filter(Boolean).reverse();
          for (let i = 0; i < 10; i++) st.pts[i].code = codes[i] || '';
          st.depProc = ''; st.starProc = ''; st.iapProc = ''; st.arrProc = '';
          autoSyncAltitudesFromNav(true);
          saveState();
          const m = computeAll();
          render();
          if (global.FlightMap && global.FlightMap.mapUi.isOpen) global.FlightMap.refreshFullRoutes(m.nav, db.points, true);
          showToast('⇄ Route inversée');
        },
        onClearRoute: target => {
          const keys = target === 'all' ? ['etape1', 'etape2'] : [target];
          keys.forEach(k => {
            const st = state[k];
            st.pts.forEach(p => { p.code = ''; p.freqSup = ''; p.freqInf = ''; });
            st.legs.forEach(l => { l.distSupp = 0; l.altPrev = ''; l.altMini = ''; });
            st.dgmtPts.forEach(p => { p.code = ''; p.freqSup = ''; p.freqInf = ''; });
            st.dgmtLegs.forEach(l => { l.distSupp = 0; l.altPrev = ''; l.altMini = ''; });
            st.depProc = ''; st.starProc = ''; st.iapProc = ''; st.arrProc = '';
          });
          autoSyncAltitudesFromNav(true);
          saveState();
          const m = computeAll();
          render();
          if (global.FlightMap && global.FlightMap.mapUi.isOpen) global.FlightMap.refreshFullRoutes(m.nav, db.points, false);
          showToast(target === 'all' ? '🗑 Tout le plan de vol (Ét.1 + Ét.2) effacé' : `🗑 ${target === 'etape1' ? 'Étape 1' : 'Étape 2'} effacée`);
        },
        onOpenProc: (stKey, role) => {
          ui.modal = { type: 'proc', stageKey: stKey, role };
          renderModal();
        },
        onOpenRoutes: stKey => {
          ui.modal = {
            type: 'routes',
            stage: stKey,
            filters: { q: '', dep: '', arr: '', dgmt: '', regime: 'ALL', date: '', sort: 'name' }
          };
          renderModal();
        },
        onSaveRoute: stKey => {
          const fakeBtn = document.createElement('button');
          fakeBtn.dataset.action = 'save-route-prompt';
          fakeBtn.dataset.stage = stKey;
          handleAction(fakeBtn);
        },
        onPullPrepa: () => pullPrepaFromLocalAndCloud(false)
      });
    }

    // Bind ForeFlight Plates Browser / PDF.js Viewer + Apple Pencil + Plate-on-Map!
    if (ui.qffTab === 'plates' && global.EfbPlatesFF) {
      global.EfbPlatesFF.bindView(container, ui.stage, models.nav, ptsIndex, {
        onRender: keepFocus => {
          const ae = document.activeElement;
          const wasSearch = keepFocus && ae && ae.id === 'qff-ff-search';
          const pos = wasSearch ? ae.selectionStart : null;
          render(false);
          if (wasSearch) {
            const next = document.getElementById('qff-ff-search');
            if (next) {
              next.focus();
              try { if (pos != null) next.setSelectionRange(pos, pos); } catch (e) {}
            }
          }
        },
        onJumpMaps: () => {
          ui.qffTab = 'maps';
          render();
        },
        onToast: msg => showToast(msg)
      });
    }

    // Mount live Terrain + ALTI STAB. N-1 Profile inside En route Carton Live tab!
    const cartonProfSlot = document.getElementById('qff-carton-profile-slot');
    if (cartonProfSlot && global.EfbProfile && liveBndNow) {
      const gnssSnap = global.GnssEngine ? global.GnssEngine.getSnapshot() : null;
      const fix = gnssSnap && gnssSnap.active && gnssSnap.telemetry ? gnssSnap.telemetry.fix : null;
      global.EfbProfile.getTerrainProfile(models.nav[stKeyNow], state[stKeyNow], false).then(prof => {
        const el = document.getElementById('qff-carton-profile-slot');
        if (el) el.innerHTML = global.EfbProfile.renderProfileSvg(prof, liveBndNow.enrouteCol.altiStab, fix);
      });
    }

    // Mount interactive Mini-Map on Prépa Log Étape 1 / Étape 2
    if (ui.mode === 'prepa' && ui.prepaTab === 'nav' && global.FlightMap) {
      const stKey = ui.stage === 1 ? 'etape1' : 'etape2';
      requestAnimationFrame(() => global.FlightMap.mountMiniMap('mini-map-' + stKey, models.nav, ui.stage, db.points));
    }

    // Bind More Hub sub-tabs & Sync button
    if (ui.qffTab === 'more') {
      container.querySelectorAll('[data-qff-more-sub]').forEach(b => {
        b.onclick = () => {
          ui.moreSub = b.dataset.qffMoreSub;
          render();
        };
      });
      const bMoreSync = document.getElementById('btn-more-open-sync');
      if (bMoreSync) bMoreSync.onclick = () => { ui.modal = { type: 'sync' }; renderModal(); };
    }

    // Bind EFB Carton IFR Live tactile steppers & toggles (only on IFR Live sub-tab)
    if (ui.qffTab === 'live' && ui.perfSub === 'live' && global.EfbLive) {
      const stageKey = ui.stage === 1 ? 'etape1' : 'etape2';
      const fRes = ui.stage === 1 ? models.f1 : models.f2;
      const liveSt = global.EfbLive.ensureStageLive(efbLive, stageKey, fRes, models.nav[stageKey], state);
      const unit = state.fuelUnit === 'L' ? 'L' : '%';

      container.querySelectorAll('[data-efb-phase]').forEach(b => {
        b.onclick = () => {
          liveSt.phase = b.dataset.efbPhase;
          global.EfbLive.saveAllLive(efbLive);
          render();
        };
      });
      container.querySelectorAll('[data-efb-fuelmode]').forEach(b => {
        b.onclick = () => {
          const nextMode = b.dataset.efbFuelmode;
          if (nextMode === 'direct' && liveSt.fuelMode === 'auto') {
            const tail = db.fleet[state.fennecTailIndex] || db.fleet[0];
            const bnd = global.EfbLive.computeLiveBundle(ui.stage, state, models.nav[stageKey], fRes, tail, liveSt);
            liveSt.arr.fuelL = bnd.arrFuelL;
            liveSt.dgmt.fuelL = bnd.dgmtFuelL;
          }
          liveSt.fuelMode = nextMode;
          liveSt.touched = true;
          global.EfbLive.saveAllLive(efbLive);
          render();
        };
      });
      container.querySelectorAll('[data-efb-step]').forEach(b => {
        b.onclick = () => {
          const key = b.dataset.efbStep;
          const delta = Number(b.dataset.delta);
          liveSt.touched = true;
          if (key === 'nowFuel') {
            const curDisp = unit === 'L' ? liveSt.nowFuelL : global.EfbLive.lToPct(liveSt.nowFuelL);
            const nextDisp = Math.max(0, Math.min(unit === 'L' ? 730 : 100, curDisp + delta));
            liveSt.nowFuelL = unit === 'L' ? nextDisp : global.EfbLive.pctToL(nextDisp);
          } else if (key === 'eteMin') {
            liveSt.eteMin = Math.max(0, Math.min(300, (liveSt.eteMin || 0) + delta));
          } else if (key === 'arr.fuel' || key === 'dgmt.fuel') {
            const grp = key.split('.')[0];
            const curDisp = unit === 'L' ? liveSt[grp].fuelL : global.EfbLive.lToPct(liveSt[grp].fuelL);
            const nextDisp = Math.max(0, Math.min(unit === 'L' ? 730 : 100, curDisp + delta));
            liveSt[grp].fuelL = unit === 'L' ? nextDisp : global.EfbLive.pctToL(nextDisp);
          } else {
            const [grp, prop] = key.split('.');
            let v = (Number(liveSt[grp][prop]) || 0) + delta;
            if (prop === 'temp') v = Math.max(-40, Math.min(50, v));
            if (prop === 'alt') v = Math.max(0, Math.min(18000, v));
            if (prop === 'qnh') v = Math.max(940, Math.min(1055, v));
            if (prop === 'wind') v = Math.max(0, Math.min(60, v));
            liveSt[grp][prop] = v;
          }
          global.EfbLive.saveAllLive(efbLive);
          render();
        };
      });
      const syncEteBtn = container.querySelector('[data-efb-sync-gnss-ete]');
      if (syncEteBtn) {
        syncEteBtn.onclick = () => {
          liveSt.eteMin = Number(syncEteBtn.dataset.efbSyncGnssEte) || 0;
          liveSt.touched = true;
          global.EfbLive.saveAllLive(efbLive);
          render();
          showToast(`ETE recalée sur GNSS (${liveSt.eteMin} min)`);
        };
      }
      const rstBtn = container.querySelector('[data-efb-reset]');
      if (rstBtn) {
        rstBtn.onclick = () => {
          const curPhase = liveSt.phase;
          const curMode = liveSt.fuelMode;
          efbLive[stageKey] = Object.assign(
            global.EfbLive.defaultStageLive(fRes, models.nav[stageKey], state),
            { phase: curPhase, fuelMode: curMode, touched: false }
          );
          global.EfbLive.saveAllLive(efbLive);
          render();
          showToast('Carton IFR Live recalé sur la Prépa figée');
        };
      }
    }

    // Bind MIAC 2 Drag-and-Drop PDF zone & inline ICAO edits
    if (ui.mode === 'bases' && ui.basesTab === 'miac2' && global.Miac2Manager) {
      const dz = document.getElementById('miac2-pdf-dropzone');
      if (dz) {
        dz.ondragover = e => { e.preventDefault(); dz.classList.add('dragover'); };
        dz.ondragleave = () => dz.classList.remove('dragover');
        dz.ondrop = async e => {
          e.preventDefault();
          dz.classList.remove('dragover');
          const files = Array.from((e.dataTransfer && e.dataTransfer.files) || []).filter(f => /\.pdf$/i.test(f.name) || f.type === 'application/pdf');
          if (!files.length) { showToast('Déposez uniquement des fichiers .pdf MIAC 2'); return; }
          try {
            const res = await global.Miac2Manager.importPdfFiles(files, '');
            render();
            showToast(`📑 ${res.imported.length} fiche(s) PDF MIAC 2 importée(s) localement (hors-ligne)`);
          } catch (err) {
            showToast('Erreur import PDF : ' + (err.message || err));
          }
        };
      }
      container.querySelectorAll('[data-miac2-pdf-icao]').forEach(inp => {
        inp.onchange = async () => {
          const id = inp.dataset.miac2PdfIcao;
          const val = inp.value.trim().toUpperCase();
          await global.Miac2Manager.updatePdfMeta(id, { icao: val });
          render();
          showToast(`OACI mis à jour : ${val || '—'}`);
        };
      });
    }

    renderModal();

    if (focusInfo) {
      const next = container.querySelector(`[${focusInfo.attr}="${CSS.escape(focusInfo.key)}"]`);
      if (next) {
        next.focus();
        try {
          if (focusInfo.start != null && next.setSelectionRange) {
            next.setSelectionRange(focusInfo.start, focusInfo.end);
          }
        } catch (e) { /* ignore */ }
      }
    }
  }

  // =========================================================================
  // WAYPOINT LIVE AUTOCOMPLETE (instant search across 6,062 points)
  // =========================================================================
  function closeAutocomplete() {
    document.querySelectorAll('.ac-list').forEach(el => el.remove());
  }

  function showAutocomplete(inputEl) {
    closeAutocomplete();
    const q = (inputEl.value || '').trim().toUpperCase();
    if (q.length < 1) return;

    const exact = [], prefix = [], contains = [];
    for (let i = 0; i < db.points.length; i++) {
      const p = db.points[i];
      const code = String(p[0]).toUpperCase();
      const desc = String(p[1] || '').toUpperCase();
      if (code === q) exact.push(p);
      else if (code.startsWith(q)) prefix.push(p);
      else if (code.includes(q) || (q.length >= 2 && desc.includes(q))) contains.push(p);
      if (exact.length + prefix.length >= 16) break;
    }
    const list = exact.concat(prefix, contains).slice(0, 12);
    if (!list.length) return;

    const wrap = inputEl.closest('.pt-cell-wrap');
    if (!wrap) return;
    const div = document.createElement('div');
    div.className = 'ac-list';
    div.innerHTML = list.map(p => `
      <div class="ac-item" data-ac-pick="${global.ViewsCore.esc(p[0])}" data-target-bind="${global.ViewsCore.esc(inputEl.dataset.bind)}">
        <div>
          <span class="ac-code">${global.ViewsCore.esc(p[0])}</span>
          <span class="pill pill-info" style="font-size:10px;margin-left:4px;">${global.ViewsCore.esc(p[2] || '')}</span>
        </div>
        <div class="ac-sub">${global.ViewsCore.esc(p[1] || '')}${p[7] ? '<br>' + global.ViewsCore.esc(p[7]) : ''}</div>
      </div>
    `).join('');
    wrap.appendChild(div);
  }

  // =========================================================================
  // MODALS (Route Loader, Point Editor, Multi-Sheet Print Dialog)
  // =========================================================================
  function renderModal() {
    const root = document.getElementById('modal-root');
    if (!ui.modal) {
      root.innerHTML = '';
      return;
    }
    const esc = global.ViewsCore.esc;

    if (ui.modal.type === 'routes') {
      const stage = ui.modal.stage;
      const mf = ui.modal.filters || (ui.modal.filters = { q: '', dep: '', arr: '', dgmt: '', regime: 'ALL', date: '', sort: 'name' });
      const facets = global.ViewsExtra.extractRouteFilterFacets(db.routes);
      const navStage = global.NavEngine.computeNavigation(state, db.aircraft, ptsIndex)[stage];
      const linkedDep = (stage === 'etape2' && navStage && navStage.dep) ? navStage.dep : '';

      const renderRouteItems = () => {
        const matches = global.ViewsExtra.filterRoutesList(db.routes, mf);
        const cntEl = document.getElementById('modal-route-count');
        if (cntEl) cntEl.textContent = `${matches.length} / ${db.routes.length}`;
        if (!matches.length) return '<p style="color:var(--text-muted);padding:12px 4px;text-align:center;">Aucun trajet ne correspond à ces filtres.</p>';
        return matches.slice(0, 100).map(item => `
          <div class="route-modal-row">
            <div style="min-width:0;flex:1;">
              <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
                <strong style="font-size:13px;">${esc(item.r.name)}</strong>
                <span class="pill ${item.regime === 'VFR' ? 'pill-ok' : 'pill-info'}" style="font-size:10px;">${esc(item.regime)}</span>
                ${item.date ? `<span style="font-size:10.5px;color:var(--text-muted);">${esc(item.date)}</span>` : ''}
              </div>
              <div class="mono" style="font-size:11px;color:var(--text-muted);margin-top:2px;word-break:break-word;">
                ${esc(item.pts.join(' → '))}
                ${item.dgmtPts.length ? `<span style="color:#ea580c;"> • Dgmt: ${esc(item.dgmtPts.join(' → '))}</span>` : ''}
              </div>
            </div>
            <div style="display:flex;gap:4px;align-items:center;flex-shrink:0;">
              <button type="button" class="btn btn-sm btn-primary" data-action="load-route" data-idx="${item.idx}" data-stage="${stage}">Charger</button>
              <button type="button" class="btn btn-sm" data-action="load-route-reverse" data-idx="${item.idx}" data-stage="${stage}" title="Charger inversé (vol retour)">⇄ Ret.</button>
              ${item.pts.length <= 5 ? `<button type="button" class="btn btn-sm" data-action="load-route-dgmt" data-idx="${item.idx}" data-stage="${stage}" title="Charger comme trajet de Dégagement">🛡 Dgmt</button>` : ''}
              <button type="button" class="btn btn-sm" data-action="rename-route" data-idx="${item.idx}" title="Renommer">✏</button>
              <button type="button" class="btn btn-sm btn-danger" data-action="delete-route" data-idx="${item.idx}" title="Supprimer">🗑</button>
            </div>
          </div>
        `).join('');
      };

      const hasMf = !!(mf.q || mf.dep || mf.arr || mf.dgmt || mf.regime !== 'ALL' || mf.date);

      root.innerHTML = `
        <div class="modal-backdrop">
          <div class="modal-box" style="max-width:780px;">
            <div class="modal-hdr">
              <div>
                <h3 style="margin:0;">📂 Gérer / Charger un trajet — ${stage === 'etape1' ? 'Étape 1' : 'Étape 2'} (<span id="modal-route-count">${db.routes.length}</span>)</h3>
                <div style="font-size:11.5px;color:var(--text-muted);margin-top:2px;">Filtres par Départ, Arrivée, Dégagement, Régime, Date ou point intermédiaire (comme Excel)</div>
              </div>
              <button type="button" class="btn btn-sm" data-action="close-modal">✕</button>
            </div>

            <div class="route-filter-grid" style="margin-bottom:8px;">
              <div class="param-box">
                <label>🛫 Départ</label>
                <select id="mf-dep" class="cell-input">
                  <option value="">Tous (${facets.deps.length})</option>
                  ${facets.deps.map(d => `<option value="${esc(d)}" ${mf.dep === d ? 'selected' : ''}>${esc(d)}</option>`).join('')}
                </select>
              </div>
              <div class="param-box">
                <label>🛬 Arrivée</label>
                <select id="mf-arr" class="cell-input">
                  <option value="">Toutes (${facets.arrs.length})</option>
                  ${facets.arrs.map(a => `<option value="${esc(a)}" ${mf.arr === a ? 'selected' : ''}>${esc(a)}</option>`).join('')}
                </select>
              </div>
              <div class="param-box">
                <label>🛡 Dégagement</label>
                <select id="mf-dgmt" class="cell-input">
                  <option value="">Tous (${facets.dgmts.length})</option>
                  ${facets.dgmts.map(g => `<option value="${esc(g)}" ${mf.dgmt === g ? 'selected' : ''}>${esc(g)}</option>`).join('')}
                </select>
              </div>
              <div class="param-box">
                <label>Régime</label>
                <select id="mf-regime" class="cell-input">
                  <option value="ALL" ${mf.regime === 'ALL' ? 'selected' : ''}>Tous</option>
                  <option value="IFR" ${mf.regime === 'IFR' ? 'selected' : ''}>IFR</option>
                  <option value="VFR" ${mf.regime === 'VFR' ? 'selected' : ''}>VFR</option>
                </select>
              </div>
              <div class="param-box">
                <label>📅 Année</label>
                <select id="mf-date" class="cell-input">
                  <option value="">Toutes</option>
                  ${facets.years.map(y => `<option value="${esc(y)}" ${mf.date === y ? 'selected' : ''}>${esc(y)}</option>`).join('')}
                </select>
              </div>
              <div class="param-box">
                <label>Tri</label>
                <select id="mf-sort" class="cell-input">
                  <option value="name" ${mf.sort === 'name' ? 'selected' : ''}>Nom A → Z</option>
                  <option value="date_desc" ${mf.sort === 'date_desc' ? 'selected' : ''}>Date récente</option>
                  <option value="dep" ${mf.sort === 'dep' ? 'selected' : ''}>Départ</option>
                  <option value="arr" ${mf.sort === 'arr' ? 'selected' : ''}>Arrivée</option>
                </select>
              </div>
            </div>

            <div class="flex-row mb-8" style="gap:6px;">
              <input type="search" id="modal-route-search" class="cell-input" style="flex:1;" placeholder="Rechercher nom ou point (ex: MTG, FJR, POMEG)..." value="${esc(mf.q || '')}">
              ${linkedDep ? `<button type="button" class="btn btn-sm" id="mf-quick-dep" title="Filtrer les trajets partant de ${esc(linkedDep)}">Départ = ${esc(linkedDep)}</button>` : ''}
              <button type="button" class="btn btn-sm ${hasMf ? 'btn-danger' : ''}" id="mf-clear">✕ Supprimer filtres</button>
            </div>

            <div id="modal-route-list" style="display:flex;flex-direction:column;gap:6px;max-height:50vh;overflow:auto;">
              ${renderRouteItems()}
            </div>
          </div>
        </div>`;

      const listEl = document.getElementById('modal-route-list');
      const refreshList = () => { if (listEl) listEl.innerHTML = renderRouteItems(); };
      const bindSel = (id, key) => {
        const el = document.getElementById(id);
        if (el) el.onchange = () => { mf[key] = el.value; refreshList(); };
      };
      bindSel('mf-dep', 'dep');
      bindSel('mf-arr', 'arr');
      bindSel('mf-dgmt', 'dgmt');
      bindSel('mf-regime', 'regime');
      bindSel('mf-date', 'date');
      bindSel('mf-sort', 'sort');

      const inp = document.getElementById('modal-route-search');
      if (inp) {
        inp.oninput = e => { mf.q = e.target.value; refreshList(); };
      }
      const qDep = document.getElementById('mf-quick-dep');
      if (qDep) {
        qDep.onclick = () => {
          mf.dep = linkedDep;
          const dEl = document.getElementById('mf-dep');
          if (dEl) dEl.value = linkedDep;
          refreshList();
        };
      }
      const clr = document.getElementById('mf-clear');
      if (clr) {
        clr.onclick = () => {
          ui.modal.filters = { q: '', dep: '', arr: '', dgmt: '', regime: 'ALL', date: '', sort: 'name' };
          renderModal();
        };
      }
    } else if (ui.modal.type === 'point') {
      const idx = ui.modal.idx;
      const prefill = ui.modal.prefillCode || '';
      const basePt = idx >= 0 ? db.points[idx] : [prefill, '', 'RNAV', '', '', '', '', '', '', ''];
      const p = basePt.slice();
      if (ui.modal.prefillLat != null && ui.modal.prefillLat !== '' && (p[3] === '' || p[3] == null || ui.modal.forcePrefillLL)) {
        p[3] = ui.modal.prefillLat;
      }
      if (ui.modal.prefillLon != null && ui.modal.prefillLon !== '' && (p[4] === '' || p[4] == null || ui.modal.forcePrefillLL)) {
        p[4] = ui.modal.prefillLon;
      }
      const curLatNum = global.NavEngine.parseCoord(p[3]);
      const curLonNum = global.NavEngine.parseCoord(p[4]);
      const curDmsStr = (curLatNum != null && curLonNum != null && global.NavEngine.formatDMSPretty)
        ? `${global.NavEngine.formatDMSPretty(curLatNum, false)}  ·  ${global.NavEngine.formatDMSPretty(curLonNum, true)}`
        : '—';
      const latDisp = curLatNum != null && global.NavEngine.formatDMSPretty ? global.NavEngine.formatDMSPretty(curLatNum, false) : (p[3] || '');
      const lonDisp = curLonNum != null && global.NavEngine.formatDMSPretty ? global.NavEngine.formatDMSPretty(curLonNum, true) : (p[4] || '');

      root.innerHTML = `
        <div class="modal-backdrop">
          <div class="modal-box">
            <div class="modal-hdr">
              <div>
                <h3 style="margin:0;">${p[0] ? '✏ Coordonnées &amp; infos — ' + esc(p[0]) : '📍 Nouveau point aéronautique'}</h3>
                <div style="font-size:11px;color:var(--text-muted);margin-top:2px;">
                  Enregistré en <b>Couche Locale</b> (prioritaire sur AIRAC/Procédures, jamais écrasé et partageable via ☁️ Sync)
                </div>
              </div>
              <button type="button" class="btn btn-sm" data-action="close-modal">✕</button>
            </div>
            <div id="pt-dms-preview" style="background:var(--surface-alt);border:1px solid var(--border);border-radius:7px;padding:7px 10px;margin-bottom:10px;font-family:var(--font-mono);font-size:12px;">
              <div><strong>DMS :</strong> <span id="pt-prev-dms">${esc(curDmsStr)}</span></div>
              <div style="font-size:11px;color:var(--text-muted);"><strong>Décimal :</strong> <span id="pt-prev-dec">${curLatNum != null && curLonNum != null ? curLatNum.toFixed(5) + '°, ' + curLonNum.toFixed(5) + '°' : '—'}</span></div>
            </div>
            <form id="point-form" style="display:grid;gap:8px;">
              <div class="grid-2">
                <div class="param-box"><label>Code (ex: LFMC, LY602)</label><input required class="cell-input upper mono" name="code" value="${esc(p[0])}"></div>
                <div class="param-box"><label>Type</label>
                  <select class="cell-input" name="type">
                    ${['AD', 'Balise', 'RNAV', 'HP', 'ICAO', 'OTHER'].map(t => `<option value="${t}" ${p[2] === t ? 'selected' : ''}>${t}</option>`).join('')}
                  </select>
                </div>
              </div>
              <div class="param-box"><label>Description</label><input class="cell-input" name="desc" value="${esc(p[1])}"></div>
              <div class="grid-2">
                <div class="param-box"><label>Latitude (DMS ou décimal)</label><input required class="cell-input mono" id="pt-inp-lat" name="lat" placeholder="45°33'00.0&quot;N ou 45.5500" value="${esc(latDisp)}"></div>
                <div class="param-box"><label>Longitude (DMS ou décimal)</label><input required class="cell-input mono" id="pt-inp-lon" name="lon" placeholder="004°59'00.0&quot;E ou 4.9833" value="${esc(lonDisp)}"></div>
              </div>
              <div class="grid-3">
                <div class="param-box"><label>Altitude (ft)</label><input type="number" class="cell-input num" name="alt" value="${esc(p[5])}"></div>
                <div class="param-box"><label>Déclinaison (° auto si vide)</label><input type="number" step="0.1" class="cell-input num" name="dec" value="${esc(p[6])}"></div>
                <div class="param-box"><label>Fréquence</label><input class="cell-input mono" name="freq" value="${esc(p[7])}"></div>
              </div>
              <div class="grid-2">
                <div class="param-box"><label>DME (ex: 77X)</label><input class="cell-input upper mono" name="dme" value="${esc(p[8])}"></div>
                <div class="param-box"><label>Type balise (VOR, NDB, ILS...)</label><input class="cell-input upper" name="btype" value="${esc(p[9])}"></div>
              </div>
              <div class="flex-between mt-8">
                <button type="button" class="btn" data-action="close-modal">Annuler</button>
                <button type="submit" class="btn btn-primary">💾 Enregistrer la correction</button>
              </div>
            </form>
          </div>
        </div>`;
      const form = document.getElementById('point-form');
      const latInp = document.getElementById('pt-inp-lat');
      const lonInp = document.getElementById('pt-inp-lon');
      const updatePrev = () => {
        const la = global.NavEngine.parseCoord(latInp && latInp.value);
        const lo = global.NavEngine.parseCoord(lonInp && lonInp.value);
        const dmsEl = document.getElementById('pt-prev-dms');
        const decEl = document.getElementById('pt-prev-dec');
        if (dmsEl) dmsEl.textContent = (la != null && lo != null)
          ? `${global.NavEngine.formatDMSPretty(la, false)}  ·  ${global.NavEngine.formatDMSPretty(lo, true)}`
          : 'Format invalide (ex: 45°33\'00.0"N ou 45.5500)';
        if (decEl) decEl.textContent = (la != null && lo != null) ? `${la.toFixed(5)}°, ${lo.toFixed(5)}°` : '—';
      };
      if (latInp) latInp.oninput = updatePrev;
      if (lonInp) lonInp.oninput = updatePrev;
      if (form) {
        form.onsubmit = e => {
          e.preventDefault();
          const fd = new FormData(form);
          const code = String(fd.get('code') || '').trim().toUpperCase();
          const lat = global.NavEngine.parseCoord(fd.get('lat'));
          const lon = global.NavEngine.parseCoord(fd.get('lon'));
          if (!code || lat == null || lon == null) {
            showToast('Code et coordonnées valides requis (ex: 45°33\'00.0"N ou 45.5500) !');
            return;
          }
          const decRaw = String(fd.get('dec') || '').trim();
          const dec = decRaw !== '' ? Number(decRaw) : global.NavEngine.estimateDeclination(lat, lon);
          const altRaw = String(fd.get('alt') || '').trim();
          const alt = altRaw !== '' ? Number(altRaw) : null;
          const rec = [
            code, String(fd.get('desc') || '').trim(), String(fd.get('type') || 'RNAV'),
            lat, lon, alt, dec,
            String(fd.get('freq') || '').trim(), String(fd.get('dme') || '').trim().toUpperCase(),
            String(fd.get('btype') || '').trim().toUpperCase(),
            'LOCAL'
          ];
          // Save into protected Layer 2 (localLayer) so AIRAC updates NEVER overwrite it!
          const existLocalIdx = db.localLayer.findIndex(lp => lp && String(lp[0]).toUpperCase() === code);
          if (existLocalIdx >= 0) db.localLayer[existLocalIdx] = rec;
          else db.localLayer.unshift(rec);
          saveDb();
          autoSyncAltitudesFromNav(true);
          saveState();
          const returnMiac2 = ui.modal && ui.modal.returnToMiac2 ? ui.modal.returnToMiac2 : null;
          ui.modal = returnMiac2;
          render();
          // Immediately redraw open Full-Screen Map & open Procedure Plate!
          const models = computeAll();
          if (global.FlightMap && global.FlightMap.mapUi && global.FlightMap.mapUi.isOpen) {
            global.FlightMap.refreshFullRoutes(models.nav, db.points, false);
          }
          if (global.ProcPlate && global.ProcPlate.refreshIfOpen) {
            global.ProcPlate.refreshIfOpen(models.nav);
          }
          showToast(`Point ${code} enregistré (${global.NavEngine.formatDMSPretty(lat, false)} ${global.NavEngine.formatDMSPretty(lon, true)})`);
        };
      }
    } else if (ui.modal.type === 'print') {
      const nav = global.NavEngine.computeNavigation(state, db.aircraft, ptsIndex);
      const hasE2 = nav.etape2.hasRoute;
      const items = [
        { id: 'etape1', label: 'Etape 1 (Log + Journal de nav)', fmt: 'A4 Paysage', checked: true, disabled: false },
        { id: 'carton_ifr_1', label: 'Carton Perfo IFR 1', fmt: 'A5 Portrait', checked: true, disabled: false },
        { id: 'etape2', label: 'Etape 2 (Log + Journal de nav)', fmt: 'A4 Paysage', checked: hasE2, disabled: !hasE2 },
        { id: 'carton_ifr_2', label: 'Carton Perfo IFR 2', fmt: 'A5 Portrait', checked: hasE2, disabled: !hasE2 },
        { id: 'log_vierge', label: 'Log vierge + Journal', fmt: 'A4 Paysage', checked: false, disabled: false },
        { id: 'perfo_cieh_1', label: 'Perfo CIEH 1', fmt: 'A5 Portrait', checked: false, disabled: false },
        { id: 'carton_vfr_1', label: 'Carton Perfo VFR 1', fmt: 'A5 Portrait', checked: false, disabled: false },
        { id: 'vol_form_1', label: 'Vol Form 1', fmt: 'A5 Portrait', checked: false, disabled: false },
        { id: 'fpl', label: 'Plan de Vol (FPL 1 CERFA)', fmt: 'A4 Portrait', checked: false, disabled: false }
      ];
      const depCode = nav.etape1.dep || 'VOL';
      const arrCode = (hasE2 && nav.etape2.arr) ? nav.etape2.arr : (nav.etape1.arr || 'LOG');
      const defPdfName = `Log_Perfos_${depCode}-${arrCode}_${new Date().toISOString().slice(0, 10)}.pdf`;
      const pdfReady = ui.modal.pdfResult || null;

      root.innerHTML = `
        <div class="modal-backdrop">
          <div class="modal-box" style="max-width:650px;">
            <div class="modal-hdr">
              <div>
                <h3 style="margin:0;">📄 Exporter en PDF / Imprimer (Formats Genouillère)</h3>
                <div style="font-size:11.5px;color:var(--text-muted);margin-top:2px;">
                  Log : <b>A4 Paysage</b> (Log à gauche + Journal à droite) • Cartons Perfo : <b>A5 Portrait (A4 pliée)</b> • FPL : <b>A4 Portrait</b>
                </div>
              </div>
              <button type="button" class="btn btn-sm" data-action="close-modal">✕</button>
            </div>
            <form id="print-select-form">
              <div class="opt-grid">
                ${items.map(it => {
                  const isChk = ui.modal.selectedSheets ? ui.modal.selectedSheets.includes(it.id) : it.checked;
                  return `
                    <label class="opt-check ${isChk ? 'checked' : ''}" style="${it.disabled ? 'opacity:.45;cursor:not-allowed;' : ''};justify-content:space-between;">
                      <span style="display:flex;align-items:center;gap:6px;">
                        <input type="checkbox" name="sheets" value="${it.id}" ${isChk ? 'checked' : ''} ${it.disabled ? 'disabled' : ''}>
                        <span>${esc(it.label)}</span>
                      </span>
                      <span class="pdf-fmt-tag">${esc(it.fmt)}</span>
                    </label>`;
                }).join('')}
              </div>

              <div id="pdf-status-zone">
                ${pdfReady ? `
                  <div class="pdf-ready-box">
                    <div style="font-weight:800;font-size:13.5px;color:#15803d;margin-bottom:6px;">
                      ✅ PDF prêt (${pdfReady.pages} page${pdfReady.pages > 1 ? 's' : ''}) — ${esc(pdfReady.filename)}
                    </div>
                    ${pdfReady.pageSummary ? `<div style="font-size:11px;color:#334155;margin-bottom:8px;">
                      ${pdfReady.pageSummary.map((ps, idx) => `P.${idx + 1}: <b>${esc(ps.format)}</b> (${ps.drawW}×${ps.drawH} mm)`).join(' • ')}
                    </div>` : ''}
                    <div class="flex-row" style="gap:8px;">
                      ${pdfReady.canNativeShare ? `<button type="button" class="btn btn-success" id="btn-pdf-share">📤 Envoyer par Mail / Partager (iPad)</button>` : ''}
                      <button type="button" class="btn btn-primary" id="btn-pdf-download">⬇ Télécharger le PDF</button>
                      <a href="${pdfReady.url}" target="_blank" rel="noopener" class="btn">👁 Ouvrir le PDF</a>
                    </div>
                  </div>
                ` : ''}
              </div>

              <div class="flex-between mt-8" style="margin-top:14px;flex-wrap:wrap;gap:8px;">
                <div class="flex-row">
                  <button type="button" class="btn btn-sm" id="btn-browser-print" title="Dialogue d'impression natif du navigateur">🖨 Impr. directe</button>
                  <button type="button" class="btn btn-sm" data-action="print-current-only">Feuille affichée</button>
                </div>
                <div class="flex-row">
                  <button type="button" class="btn" data-action="close-modal">Fermer</button>
                  <button type="submit" class="btn btn-primary" id="btn-gen-pdf">📄 Générer le PDF</button>
                </div>
              </div>
            </form>
          </div>
        </div>`;

      const pForm = document.getElementById('print-select-form');
      if (pForm) {
        pForm.addEventListener('change', e => {
          if (e.target.type === 'checkbox') {
            e.target.closest('.opt-check').classList.toggle('checked', e.target.checked);
          }
        });

        // Wire already-generated PDF buttons if present
        if (pdfReady) {
          const shareBtn = document.getElementById('btn-pdf-share');
          if (shareBtn) {
            shareBtn.onclick = () => {
              global.PdfExport.triggerNativeShare(pdfReady.blob, pdfReady.filename).catch(err => {
                if (err && err.name !== 'AbortError') showToast('Partage annulé — utilisez Télécharger le PDF');
              });
            };
          }
          const dlBtn = document.getElementById('btn-pdf-download');
          if (dlBtn) dlBtn.onclick = () => global.PdfExport.triggerDownload(pdfReady.url, pdfReady.filename);
        }

        // Primary Submit -> Generate real 100% offline A4 Landscape PDF!
        pForm.onsubmit = async e => {
          e.preventDefault();
          const chosen = Array.from(pForm.querySelectorAll('input[name="sheets"]:checked')).map(cb => cb.value);
          if (!chosen.length) { showToast('Sélectionnez au moins une feuille'); return; }
          if (!global.PdfExport) { showToast('Module PDF indisponible'); return; }

          const genBtn = document.getElementById('btn-gen-pdf');
          const statusZone = document.getElementById('pdf-status-zone');
          if (genBtn) { genBtn.disabled = true; genBtn.textContent = '⏳ Génération PDF…'; }
          if (statusZone) statusZone.innerHTML = '<div class="pdf-progress-box">⏳ Préparation des feuilles A4 Paysage…</div>';

          try {
            if (ui.modal && ui.modal.pdfResult && ui.modal.pdfResult.url) {
              URL.revokeObjectURL(ui.modal.pdfResult.url);
            }
            const models = computeAll();
            const labelMap = Object.fromEntries(items.map(it => [it.id, it.label]));
            const sheetList = chosen.map(id => ({ id, label: labelMap[id] || id, html: renderSheetById(id, models) }));

            const result = await global.PdfExport.generateMultiSheetPdf(sheetList, defPdfName, (idx, tot, lbl) => {
              if (statusZone) statusZone.innerHTML = `<div class="pdf-progress-box">⏳ Rendu page ${idx}/${tot} : ${esc(lbl)}…</div>`;
            });

            // Keep modal open with Share (Mail/iPad) + Download + Open buttons!
            ui.modal = { type: 'print', selectedSheets: chosen, pdfResult: result };
            renderModal();
            if (!result.canNativeShare) {
              // On PC browsers without Web Share files, automatically start download too
              global.PdfExport.triggerDownload(result.url, result.filename);
              showToast(`PDF généré et téléchargé (${result.pages} p.)`);
            } else {
              showToast(`PDF prêt (${result.pages} p.) — touchez Envoyer par Mail / Partager`);
            }
          } catch (err) {
            if (genBtn) { genBtn.disabled = false; genBtn.textContent = '📄 Générer le PDF'; }
            if (statusZone) statusZone.innerHTML = `<div style="color:var(--danger-text);font-size:12px;margin-top:8px;">Erreur PDF : ${esc(err.message || err)}</div>`;
          }
        };

        // Secondary fixed native browser print (waits for afterprint before cleaning up!)
        const brBtn = document.getElementById('btn-browser-print');
        if (brBtn) {
          brBtn.onclick = () => {
            const chosen = Array.from(pForm.querySelectorAll('input[name="sheets"]:checked')).map(cb => cb.value);
            if (!chosen.length) { showToast('Sélectionnez au moins une feuille'); return; }
            const models = computeAll();
            const bundle = document.getElementById('print-bundle');
            bundle.innerHTML = chosen.map(id => `<div class="print-page-break">${renderSheetById(id, models)}</div>`).join('');
            ui.modal = null;
            renderModal();
            document.body.classList.add('printing-bundle');
            const cleanup = () => {
              document.body.classList.remove('printing-bundle');
              window.removeEventListener('afterprint', cleanup);
            };
            window.addEventListener('afterprint', cleanup);
            setTimeout(() => { window.print(); }, 120);
          };
        }
      }
    } else if (ui.modal.type === 'proc') {
      const { stageKey, role } = ui.modal;
      const st = state[stageKey];
      const nav = global.NavEngine.computeNavigation(state, db.aircraft, ptsIndex)[stageKey];
      const icao = role === 'dep' ? nav.dep : nav.arr;
      const adDesc = role === 'dep' ? nav.depDesc : nav.arrDesc;

      const renderLegsTable = (procObj, accentCol) => `
        <div class="table-wrap" style="max-height:190px;overflow:auto;border:1px solid var(--border);border-radius:8px;margin-top:8px;">
          <table class="proc-legs-table">
            <thead>
              <tr><th>#</th><th>Waypoint</th><th>Leg</th><th>Rm</th><th>Dist</th><th>Altitude</th><th>Pente / Rmk</th></tr>
            </thead>
            <tbody>
              ${procObj.legsDetail.map((lg, idx) => `
                <tr>
                  <td class="center mono">${idx + 1}</td>
                  <td class="mono" style="font-weight:800;">${esc(lg.wp)}</td>
                  <td class="center mono" style="color:var(--text-muted);">${esc(lg.path)}</td>
                  <td class="center mono">${lg.mag != null ? String(lg.mag).padStart(3, '0') + '°' : '—'}</td>
                  <td class="center mono">${lg.dist != null ? lg.dist + ' Nm' : '—'}</td>
                  <td class="center mono">${esc(lg.altStr || '—')}</td>
                  <td class="center mono" style="color:${accentCol};font-weight:700;">${esc(lg.vert || '')}</td>
                </tr>
              `).join('')}
            </tbody>
          </table>
        </div>
        ${procObj.missedLegs && procObj.missedLegs.length ? `
          <div style="margin-top:6px;padding:6px 10px;border-radius:7px;background:rgba(219,39,119,.08);border:1px dashed #db2777;font-size:11.5px;">
            <strong style="color:#be185d;">↩ Remise de gaz :</strong>
            ${procObj.missedLegs.map(ml => `${esc(ml.wp)}${ml.altStr ? ' (' + esc(ml.altStr) + ')' : ''}`).join(' → ')}
          </div>
        ` : ''}
        ${procObj.proc.pdfId ? `<div style="margin-top:6px;"><button type="button" class="btn btn-sm" style="background:#b45309;color:#fff;border-color:#b45309;" data-action="miac2-open-pdf" data-pdf-id="${esc(procObj.proc.pdfId)}">🎖 Ouvrir PDF MIAC 2 (hors-ligne)</button></div>` : ''}
        ${procObj.proc.u ? `<div style="margin-top:6px;"><a href="${esc(procObj.proc.u)}" target="_blank" rel="noopener" class="btn btn-sm">📄 Carte PDF SIA (si en ligne)</a></div>` : ''}
      `;

      if (role === 'dep') {
        const depAvail = global.ProcEngine ? global.ProcEngine.getDepProcedures(icao) : [];
        const activeDep = nav.procedures ? nav.procedures.dep : null;

        root.innerHTML = `
          <div class="modal-backdrop">
            <div class="modal-box" style="max-width:680px;">
              <div class="modal-hdr">
                <div>
                  <h3 style="margin:0;">🛫 Procédure de Départ (SID)</h3>
                  <div style="font-size:12px;color:var(--text-muted);margin-top:2px;">
                    <strong>${esc(icao || '—')}</strong>${adDesc ? ' — ' + esc(adDesc) : ''} • Base SIA + MIAC 2 100 % hors-ligne
                  </div>
                </div>
                <button type="button" class="btn btn-sm" data-action="close-modal">✕</button>
              </div>
              <div style="margin-bottom:10px;">
                <label style="display:block;font-size:11.5px;font-weight:700;color:var(--text-muted);margin-bottom:4px;">
                  SID disponibles (${depAvail.length}) :
                </label>
                <select id="proc-dep-select" class="cell-input" style="font-size:13px;min-height:38px;" ${depAvail.length ? '' : 'disabled'}>
                  <option value="">${depAvail.length ? 'Aucune — départ direct / saisie manuelle' : 'Aucune SID publiée sur ce terrain (créez une SID MIAC 2 ci-dessous)'}</option>
                  ${depAvail.map(p => `<option value="${esc(p.id)}" ${st.depProc === p.id ? 'selected' : ''}>${p.source === 'MIAC2' ? '[MIAC 2] ' : ''}${esc(p.n)}${p.r ? ' • ' + esc(p.r) : ''} (${p.d} Nm)</option>`).join('')}
                </select>
              </div>
              ${activeDep ? `
                <div class="proc-summary-grid">
                  <div class="proc-stat"><span>SID</span><strong style="color:#7c3aed;">${esc(activeDep.proc.n)}</strong></div>
                  <div class="proc-stat"><span>Longueur SID</span><strong>${activeDep.procNm} Nm</strong></div>
                  <div class="proc-stat"><span>Directe Log</span><strong>${activeDep.directNm} Nm</strong></div>
                  <div class="proc-stat"><span>Surlongueur Log</span><strong style="color:#7c3aed;">+${activeDep.extraNm} Nm</strong></div>
                </div>
                ${renderLegsTable(activeDep, '#7c3aed')}
              ` : `
                <div style="padding:12px;border-radius:8px;background:var(--surface-alt);font-size:12.5px;color:var(--text-muted);">
                  ${depAvail.length
                    ? 'Choisissez une SID ci-dessus pour calculer la surlongueur de départ et la tracer en violet sur la carte.'
                    : 'Aucune SID civile publiée pour ce terrain (terrain militaire ou VFR). Vous pouvez créer une <strong>SID MIAC 2</strong> ci-dessous ou saisir <strong>dist supp.</strong> manuellement.'}
                </div>
              `}
              <div class="flex-between mt-8" style="margin-top:12px;flex-wrap:wrap;gap:6px;">
                <div class="flex-row" style="gap:6px;flex-wrap:wrap;">
                  ${activeDep ? `<button type="button" class="btn btn-sm btn-success" data-action="open-proc-plate" data-key="${stageKey}_dep">📄 Ouvrir la Fiche complète</button>` : ''}
                  <button type="button" class="btn btn-sm" style="background:#b45309;color:#fff;border-color:#b45309;" data-action="miac2-new-proc" data-icao="${esc(icao)}" data-role="dep">🎖 + Créer SID MIAC 2${icao ? ' (' + esc(icao) + ')' : ''}</button>
                  <button type="button" class="btn btn-sm btn-primary" data-action="open-full-map" data-stage="${stageKey === 'etape2' ? 2 : 1}">🗺 Voir sur la carte</button>
                </div>
                <button type="button" class="btn btn-sm" data-action="close-modal">Fermer</button>
              </div>
            </div>
          </div>`;

        const dSel = document.getElementById('proc-dep-select');
        if (dSel) {
          dSel.addEventListener('change', () => {
            state[stageKey].depProc = dSel.value;
            saveState();
            const m = computeAll();
            render();
            if (global.FlightMap && global.FlightMap.mapUi.isOpen) global.FlightMap.refreshFullRoutes(m.nav, db.points, false);
          });
        }
      } else {
        // ARRIVAL MODAL: TWO SEPARATE, INDEPENDENT SECTIONS -> 1) STAR (optional) + 2) PERCÉE (RNP / ILS / TACAN / VOR / NDB)
        const starAvail = global.ProcEngine ? global.ProcEngine.getStarProcedures(icao) : [];
        const iapAvail = global.ProcEngine ? global.ProcEngine.getIapProcedures(icao) : [];
        const activeStar = nav.procedures ? nav.procedures.star : null;
        const activeIap = nav.procedures ? nav.procedures.iap : null;
        const pInfo = nav.procedures || { arrExtraNm: 0, arrDirectNm: 0, arrFlownNm: 0 };

        root.innerHTML = `
          <div class="modal-backdrop">
            <div class="modal-box" style="max-width:720px;max-height:90vh;overflow:auto;">
              <div class="modal-hdr">
                <div>
                  <h3 style="margin:0;">🛬 Arrivée (STAR) &amp; 🎯 Percée — ${esc(icao || '—')}</h3>
                  <div style="font-size:12px;color:var(--text-muted);margin-top:2px;">
                    ${adDesc ? esc(adDesc) + ' • ' : ''}Choix indépendants : STAR optionnelle + Percée finale SIA / MIAC 2 (100 % hors-ligne)
                  </div>
                </div>
                <button type="button" class="btn btn-sm" data-action="close-modal">✕</button>
              </div>

              ${(activeStar || activeIap) ? `
                <div class="proc-summary-grid">
                  <div class="proc-stat"><span>STAR</span><strong style="color:#0891b2;">${activeStar ? esc(activeStar.proc.n) : 'Directe'}</strong></div>
                  <div class="proc-stat"><span>Percée</span><strong style="color:#db2777;">${activeIap ? esc(activeIap.proc.n) : 'Aucune'}</strong></div>
                  <div class="proc-stat"><span>Directe Log</span><strong>${pInfo.arrDirectNm} Nm</strong></div>
                  <div class="proc-stat"><span>Surlongueur Log</span><strong style="color:#db2777;">+${pInfo.arrExtraNm} Nm</strong></div>
                </div>
              ` : ''}

              <!-- SECTION 1: STAR (OPTIONAL) -->
              <div class="proc-section-box" style="border-left:4px solid #0891b2;">
                <div class="proc-section-hdr" style="color:#0e7490;">
                  <span>1. 🛬 Arrivée STAR (optionnelle — ${starAvail.length} disponible${starAvail.length > 1 ? 's' : ''})</span>
                  ${activeStar ? `<span class="proc-extra-tag proc-tag-star">${activeStar.procNm} Nm</span>` : ''}
                </div>
                <select id="proc-star-select" class="cell-input" style="font-size:13px;min-height:36px;" ${starAvail.length ? '' : 'disabled'}>
                  <option value="">${starAvail.length ? 'Aucune — arrivée directe (sans STAR)' : 'Aucune STAR publiée sur ce terrain'}</option>
                  ${starAvail.map(p => `<option value="${esc(p.id)}" ${st.starProc === p.id ? 'selected' : ''}>${p.source === 'MIAC2' ? '[MIAC 2] ' : ''}${esc(p.n)} (${p.d} Nm)</option>`).join('')}
                </select>
                ${activeStar ? renderLegsTable(activeStar, '#0891b2') : ''}
              </div>

              <!-- SECTION 2: PERCÉE / APPROCHE FINALE (RNP / ILS / TACAN / VOR / NDB) -->
              <div class="proc-section-box" style="border-left:4px solid #db2777;">
                <div class="proc-section-hdr" style="color:#be185d;">
                  <span>2. 🎯 Percée / Approche finale (${iapAvail.length} disponible${iapAvail.length > 1 ? 's' : ''})</span>
                  ${activeIap ? `<span class="proc-extra-tag">${activeIap.procNm} Nm</span>` : ''}
                </div>
                <select id="proc-iap-select" class="cell-input" style="font-size:13px;min-height:36px;" ${iapAvail.length ? '' : 'disabled'}>
                  <option value="">${iapAvail.length ? 'Aucune — saisie manuelle de dist supp.' : 'Aucune percée publiée sur ce terrain (créez une percée MIAC 2 ci-dessous)'}</option>
                  ${iapAvail.map(p => `<option value="${esc(p.id)}" ${st.iapProc === p.id ? 'selected' : ''}>${p.source === 'MIAC2' ? '[MIAC 2 · ' + esc(p.t) + '] ' : '[' + esc(p.t) + '] '}${esc(p.n)} (${p.d} Nm)</option>`).join('')}
                </select>
                ${activeIap ? renderLegsTable(activeIap, '#db2777') : ''}
              </div>

              <div class="flex-between mt-8" style="margin-top:12px;flex-wrap:wrap;gap:6px;">
                <div class="flex-row" style="gap:6px;flex-wrap:wrap;">
                  ${(activeIap || activeStar) ? `<button type="button" class="btn btn-sm btn-success" data-action="open-proc-plate" data-key="${stageKey}_${activeIap ? 'iap' : 'star'}">📄 Ouvrir la Fiche complète</button>` : ''}
                  <button type="button" class="btn btn-sm" style="background:#b45309;color:#fff;border-color:#b45309;" data-action="miac2-new-proc" data-icao="${esc(icao)}" data-role="iap">🎖 + Créer Percée MIAC 2${icao ? ' (' + esc(icao) + ')' : ''}</button>
                  <button type="button" class="btn btn-sm btn-primary" data-action="open-full-map" data-stage="${stageKey === 'etape2' ? 2 : 1}">🗺 Voir sur la carte</button>
                </div>
                <button type="button" class="btn btn-sm" data-action="close-modal">Fermer</button>
              </div>
            </div>
          </div>`;

        const sSel = document.getElementById('proc-star-select');
        if (sSel) {
          sSel.addEventListener('change', () => {
            state[stageKey].starProc = sSel.value;
            state[stageKey].arrProc = '';
            saveState();
            const m = computeAll();
            render();
            if (global.FlightMap && global.FlightMap.mapUi.isOpen) global.FlightMap.refreshFullRoutes(m.nav, db.points, false);
          });
        }
        const iSel = document.getElementById('proc-iap-select');
        if (iSel) {
          iSel.addEventListener('change', () => {
            state[stageKey].iapProc = iSel.value;
            state[stageKey].arrProc = '';
            saveState();
            const m = computeAll();
            render();
            if (global.FlightMap && global.FlightMap.mapUi.isOpen) global.FlightMap.refreshFullRoutes(m.nav, db.points, false);
          });
        }
      }
    } else if (ui.modal.type === 'airac-diff') {
      const { meta, diff, localPreserved } = ui.modal;
      root.innerHTML = `
        <div class="modal-backdrop">
          <div class="modal-box">
            <div class="modal-hdr">
              <h3>📡 Mise à jour AIRAC ${esc(meta.cycle || '')} effectuée</h3>
              <button type="button" class="btn btn-sm" data-action="close-modal">✕</button>
            </div>
            <div style="font-size:13px;line-height:1.5;">
              <p style="margin:0 0 8px;"><strong>Source :</strong> ${esc(meta.source || '')}<br>
              <strong>Validité :</strong> ${esc(meta.validFrom || '—')} → ${esc(meta.validUntil || '—')}</p>
              <div class="grid-4 mb-8" style="text-align:center;">
                <div class="card" style="margin:0;padding:8px;"><div class="val-big text-ok">+${diff.added}</div><div class="val-sub">Ajoutés</div></div>
                <div class="card" style="margin:0;padding:8px;"><div class="val-big" style="color:var(--accent);">${diff.modified}</div><div class="val-sub">Modifiés</div></div>
                <div class="card" style="margin:0;padding:8px;"><div class="val-big text-danger">-${diff.removed}</div><div class="val-sub">Supprimés</div></div>
                <div class="card" style="margin:0;padding:8px;"><div class="val-big">${localPreserved}</div><div class="val-sub">Locaux préservés</div></div>
              </div>
              ${diff.impactedRoutes && diff.impactedRoutes.length ? `
                <div class="disclaimer-banner" style="text-align:left;font-weight:600;">
                  ⚠ <strong>Trajets impactés par des points supprimés :</strong>
                  <ul style="margin:4px 0 0;padding-left:18px;">
                    ${diff.impactedRoutes.map(ir => `<li><strong>${esc(ir.name)}</strong> : ${esc(ir.missing.join(', '))}</li>`).join('')}
                  </ul>
                </div>` : `<div class="pill pill-ok">✅ Aucun trajet sauvegardé impacté par cette mise à jour.</div>`}
              <div class="flex-between mt-8" style="margin-top:14px;justify-content:flex-end;">
                <button type="button" class="btn btn-primary" data-action="close-modal">Fermer</button>
              </div>
            </div>
          </div>
        </div>`;
    } else if (ui.modal.type === 'sync' && global.SyncEngine) {
      const cfg = global.SyncEngine.loadConfig();
      const hasTok = !!(cfg.token && cfg.token.length >= 10);
      const statusMsg = ui.modal.statusHtml || '';
      const fmtDate = iso => iso ? String(iso).replace('T', ' ').slice(0, 16) + 'Z' : 'Jamais';

      root.innerHTML = `
        <div class="modal-backdrop">
          <div class="modal-box" style="max-width:680px;">
            <div class="modal-hdr">
              <div>
                <h3 style="margin:0;">☁️ Synchronisation Cloud — Base Commune &amp; Vol Perso</h3>
                <div style="font-size:11.5px;color:var(--text-muted);margin-top:2px;">
                  Via GitHub Gist secret (0 €, instantané, 100 % hors-ligne en vol)
                </div>
              </div>
              <button type="button" class="btn btn-sm" data-action="close-modal">✕</button>
            </div>

            ${statusMsg ? `<div id="sync-status-box" class="sync-status-box">${statusMsg}</div>` : '<div id="sync-status-box"></div>'}

            <!-- 1. BASE COMMUNE ESCADRILLE -->
            <div class="sync-card">
              <div class="sync-card-hdr">
                <strong>🚁 1. Base Commune Escadrille (Trajets · Flotte Fennec · Points · MIAC 2)</strong>
                <span class="pill pill-info">${db.routes.length} trajets · ${db.fleet.length} Fennec · ${db.localLayer.length} pts · ${(db.miac2Procs || []).length} MIAC 2</span>
              </div>
              <p class="sync-desc">
                Partagée entre votre PC, votre iPad et <b>tous vos potes</b> (lecture libre sans aucun compte ni clé).
                Dernière synchro : <b>${esc(fmtDate(cfg.lastSharedAt))}</b>${cfg.lastSharedVersion ? ` (v${cfg.lastSharedVersion})` : ''}.
              </p>
              <div class="flex-row" style="gap:7px;flex-wrap:wrap;">
                <button type="button" class="btn btn-primary" id="btn-sync-pull-shared">⬇ Mettre à jour (Fusion)</button>
                <button type="button" class="btn" id="btn-sync-replace-shared" title="Remplace exactement la base locale par la base commune">↺ Miroir exact</button>
                <button type="button" class="btn btn-success" id="btn-sync-push-shared" ${hasTok ? '' : 'disabled title="Configurez votre token GitHub ci-dessous pour publier"'}>⬆ Publier Base Commune</button>
              </div>
              <label style="display:flex;align-items:center;gap:6px;margin-top:8px;font-size:12px;color:var(--text-muted);cursor:pointer;">
                <input type="checkbox" id="chk-sync-auto" ${cfg.autoPullShared ? 'checked' : ''}>
                Vérifier et fusionner automatiquement la base commune à l'ouverture (quand en Wi-Fi)
              </label>
            </div>

            <!-- 2. MON VOL EN COURS (PERSO PC <-> IPAD) -->
            <div class="sync-card">
              <div class="sync-card-hdr">
                <strong>✈️ 2. Mon Vol en Cours (PC ↔ iPad — Strictement Perso)</strong>
                <span class="pill ${hasTok ? 'pill-ok' : ''}">${hasTok ? 'Gist privé prêt' : 'Token requis'}</span>
              </div>
              <p class="sync-desc">
                Synchronise uniquement <b>votre dossier de vol actuel</b> (Étapes 1 &amp; 2, Perfos, Cartons IFR, FPL) dans un 2ᵉ Gist privé invisible de vos potes.
                Dernière synchro : <b>${esc(fmtDate(cfg.lastFlightAt))}</b>.
              </p>
              <div class="flex-row" style="gap:7px;flex-wrap:wrap;">
                <button type="button" class="btn btn-primary" id="btn-sync-push-flight" ${hasTok ? '' : 'disabled'}>⬆ Envoyer ce vol (PC → Cloud)</button>
                <button type="button" class="btn" id="btn-sync-pull-flight" ${hasTok ? '' : 'disabled'}>⬇ Récupérer mon vol (Cloud → iPad)</button>
                <button type="button" class="btn btn-sm" data-action="export-dossier" title="Sauvegarde complète sur fichier .json (avec points locaux)">💾 Export .json</button>
                <button type="button" class="btn btn-sm" data-action="import-dossier" title="Restaurer un fichier .json">⬆ Import .json</button>
              </div>
            </div>

            <!-- 3. CLÉ GITHUB (TOKEN GIST UNIQUEMENT) -->
            <div class="sync-card">
              <div class="sync-card-hdr">
                <strong>🔑 3. Clé GitHub (pour publier &amp; synchroniser votre vol perso)</strong>
                ${hasTok ? `<span class="pill pill-ok">✅ ${esc(cfg.ghUser || 'Clé enregistrée')}</span>` : `<span class="pill">Lecture seule (mode Pote)</span>`}
              </div>
              <p class="sync-desc">
                Vos potes n'ont <b>pas besoin</b> de clé pour recevoir les mises à jour. Pour publier ou transférer votre vol PC ↔ iPad, créez un token limité au droit <code>gist</code> uniquement :
                <a href="https://github.com/settings/tokens/new?scopes=gist&description=Log+Perfos+FENNEC+Sync" target="_blank" rel="noopener" style="font-weight:700;">🔗 Créer mon token GitHub (30 s)</a>
              </p>
              <div class="flex-row" style="gap:6px;">
                <input type="password" id="inp-sync-token" class="cell-input mono" style="flex:1;min-width:200px;" placeholder="ghp_... (collez votre token GitHub gist)" value="${esc(cfg.token || '')}">
                <button type="button" class="btn btn-primary" id="btn-sync-save-token">💾 Enregistrer &amp; Tester</button>
              </div>
              ${hasTok ? `
                <div class="flex-row mt-8" style="gap:6px;margin-top:8px;">
                  <button type="button" class="btn btn-sm btn-success" id="btn-sync-copy-pair">📱 Copier lien de couplage iPad (sans rien taper)</button>
                  <button type="button" class="btn btn-sm btn-danger" id="btn-sync-forget-token">🗑 Oublier la clé</button>
                </div>
              ` : ''}
            </div>

            <div class="flex-between mt-8" style="justify-content:flex-end;margin-top:10px;">
              <button type="button" class="btn" data-action="close-modal">Fermer</button>
            </div>
          </div>
        </div>
      `;

      const setSyncStatus = (html, isErr = false) => {
        const box = document.getElementById('sync-status-box');
        if (box) {
          box.className = 'sync-status-box ' + (isErr ? 'err' : 'ok');
          box.innerHTML = html;
        }
      };

      const doPullShared = async (mode) => {
        setSyncStatus('⏳ Téléchargement de la Base Commune Escadrille…');
        try {
          const res = await global.SyncEngine.pullSharedDb(db, mode);
          saveDb();
          autoSyncAltitudesFromNav(true);
          render();
          ui.modal = {
            type: 'sync',
            statusHtml: `✅ Base Commune v${res.version} synchronisée (${res.counts.routes} trajets, ${res.counts.fleet} Fennec, ${res.counts.local} pts locaux)${res.updatedBy ? ' — par ' + esc(res.updatedBy) : ''}.`
          };
          renderModal();
        } catch (err) {
          setSyncStatus(`⚠ ${esc(err.message || err)}`, true);
        }
      };

      const bPull = document.getElementById('btn-sync-pull-shared');
      if (bPull) bPull.onclick = () => doPullShared('merge');

      const bRep = document.getElementById('btn-sync-replace-shared');
      if (bRep) bRep.onclick = () => {
        if (confirm('Remplacer votre base locale (Trajets, Flotte Fennec, Points locaux) par le miroir exact de la Base Commune ?')) {
          doPullShared('replace');
        }
      };

      const bPush = document.getElementById('btn-sync-push-shared');
      if (bPush) bPush.onclick = async () => {
        if (!confirm(`Publier vos ${db.routes.length} trajets, ${db.fleet.length} Fennec et ${db.localLayer.length} points locaux vers la Base Commune (visible par votre iPad et vos potes) ?`)) return;
        setSyncStatus('⏳ Publication vers la Base Commune…');
        try {
          const res = await global.SyncEngine.pushSharedDb(db);
          ui.modal = {
            type: 'sync',
            statusHtml: `✅ Base Commune publiée en <b>v${res.version}</b> (${res.counts.routes} trajets, ${res.counts.fleet} Fennec, ${res.counts.local} pts) — disponible immédiatement sur iPad et chez vos potes !`
          };
          renderModal();
        } catch (err) {
          setSyncStatus(`⚠ ${esc(err.message || err)}`, true);
        }
      };

      const bPushFl = document.getElementById('btn-sync-push-flight');
      if (bPushFl) bPushFl.onclick = async () => {
        setSyncStatus('⏳ Envoi de votre vol en cours vers votre Gist privé…');
        try {
          const res = await global.SyncEngine.pushMyFlight(state);
          ui.modal = {
            type: 'sync',
            statusHtml: `✅ Vol en cours (<b>${esc(res.summary)}</b>) envoyé dans votre cloud privé ! Cliquez <b>Récupérer mon vol</b> sur votre iPad.`
          };
          renderModal();
        } catch (err) {
          setSyncStatus(`⚠ ${esc(err.message || err)}`, true);
        }
      };

      const bPullFl = document.getElementById('btn-sync-pull-flight');
      if (bPullFl) bPullFl.onclick = async () => {
        setSyncStatus('⏳ Récupération de votre vol personnel…');
        try {
          const res = await global.SyncEngine.pullMyFlight();
          state = Object.assign(createInitialState(), res.state);
          saveState();
          autoSyncAltitudesFromNav(true);
          render();
          ui.modal = {
            type: 'sync',
            statusHtml: `✅ Vol personnel (<b>${esc(res.summary)}</b>) restauré depuis votre cloud privé !`
          };
          renderModal();
        } catch (err) {
          setSyncStatus(`⚠ ${esc(err.message || err)}`, true);
        }
      };

      const chkAuto = document.getElementById('chk-sync-auto');
      if (chkAuto) chkAuto.onchange = () => {
        const c = global.SyncEngine.loadConfig();
        c.autoPullShared = chkAuto.checked;
        global.SyncEngine.saveConfig(c);
      };

      const bSaveTok = document.getElementById('btn-sync-save-token');
      if (bSaveTok) bSaveTok.onclick = async () => {
        const tok = String((document.getElementById('inp-sync-token') || {}).value || '').trim();
        if (!tok) { setSyncStatus('⚠ Collez un token GitHub (droit gist) avant d’enregistrer.', true); return; }
        setSyncStatus('⏳ Vérification du token auprès de GitHub…');
        try {
          const info = await global.SyncEngine.verifyToken(tok);
          ui.modal = {
            type: 'sync',
            statusHtml: `✅ Token validé ! Connecté en tant que <b>${esc(info.login)}</b>. Vous pouvez maintenant publier la Base Commune et synchroniser votre vol PC ↔ iPad.`
          };
          renderModal();
        } catch (err) {
          setSyncStatus(`⚠ ${esc(err.message || err)}`, true);
        }
      };

      const bCopyPair = document.getElementById('btn-sync-copy-pair');
      if (bCopyPair) bCopyPair.onclick = async () => {
        const url = global.SyncEngine.buildPairingUrl();
        try {
          await navigator.clipboard.writeText(url);
          setSyncStatus('✅ Lien de couplage copié ! Envoyez-le sur votre iPad (Mail / AirDrop / Notes) et ouvrez-le une fois : la clé s’enregistre toute seule.');
        } catch (e) {
          prompt('Copiez ce lien privé et ouvrez-le sur votre iPad :', url);
        }
      };

      const bForget = document.getElementById('btn-sync-forget-token');
      if (bForget) bForget.onclick = () => {
        if (!confirm('Supprimer la clé GitHub de cet appareil ? (Vous resterez en lecture seule de la Base Commune)')) return;
        const c = global.SyncEngine.loadConfig();
        c.token = '';
        c.ghUser = '';
        global.SyncEngine.saveConfig(c);
        ui.modal = { type: 'sync', statusHtml: 'Clé supprimée de cet appareil (mode lecture seule).' };
        renderModal();
      };
    } else if (ui.modal.type === 'miac2-editor' && global.Miac2Manager) {
      const draft = ui.modal.draft;
      root.innerHTML = global.Miac2Manager.renderEditorModal(draft, ptsIndex);

      root.querySelectorAll('[data-miac2-field]').forEach(el => {
        const f = el.dataset.miac2Field;
        const syncField = (rerender) => {
          draft[f] = (f === 'icao' || f === 'r') ? el.value.toUpperCase() : el.value;
          if (rerender) renderModal();
        };
        el.oninput = () => syncField(false);
        el.onchange = () => syncField(f === 'icao' || f === 't');
      });

      root.querySelectorAll('[data-miac2-leg]').forEach(el => {
        const [idxStr, field] = el.dataset.miac2Leg.split('.');
        const idx = Number(idxStr);
        el.oninput = () => {
          draft.legs[idx][field] = (field === 'wp') ? el.value.toUpperCase() : el.value;
        };
        el.onchange = () => {
          draft.legs[idx][field] = (field === 'wp') ? el.value.trim().toUpperCase() : el.value;
          if (field === 'wp' || field === 'dist') renderModal();
        };
      });

      root.querySelectorAll('[data-miac2-api]').forEach(el => {
        const [idxStr, field] = el.dataset.miac2Api.split('.');
        const idx = Number(idxStr);
        el.oninput = () => {
          draft.missed[idx][field] = (field === 'wp') ? el.value.toUpperCase() : el.value;
        };
        el.onchange = () => {
          draft.missed[idx][field] = (field === 'wp') ? el.value.trim().toUpperCase() : el.value;
          if (field === 'wp') renderModal();
        };
      });

      root.querySelectorAll('[data-miac2-ed]').forEach(btn => {
        btn.onclick = () => {
          const cmd = btn.dataset.miac2Ed;
          const idx = Number(btn.dataset.idx);
          if (cmd === 'leg-add') {
            draft.legs.push({ wp: '', path: 'TF', mag: '', dist: '', altMin: '', altMax: '', vert: '' });
            renderModal();
          } else if (cmd === 'leg-del') {
            if (draft.legs.length > 1) draft.legs.splice(idx, 1);
            renderModal();
          } else if (cmd === 'leg-up' && idx > 0) {
            const tmp = draft.legs[idx - 1];
            draft.legs[idx - 1] = draft.legs[idx];
            draft.legs[idx] = tmp;
            renderModal();
          } else if (cmd === 'leg-down' && idx < draft.legs.length - 1) {
            const tmp = draft.legs[idx + 1];
            draft.legs[idx + 1] = draft.legs[idx];
            draft.legs[idx] = tmp;
            renderModal();
          } else if (cmd === 'api-add') {
            if (!Array.isArray(draft.missed)) draft.missed = [];
            draft.missed.push({ wp: '', path: 'TF', mag: '', dist: '', altMin: '', altMax: '', vert: '' });
            renderModal();
          } else if (cmd === 'api-del') {
            draft.missed.splice(idx, 1);
            renderModal();
          } else if (cmd === 'create-pt') {
            const code = btn.dataset.code || '';
            ui.modal = {
              type: 'point',
              idx: -1,
              prefillCode: code,
              returnToMiac2: { type: 'miac2-editor', draft }
            };
            renderModal();
          } else if (cmd === 'attach-new-pdf') {
            const inp = document.createElement('input');
            inp.type = 'file';
            inp.accept = '.pdf,application/pdf';
            inp.onchange = async () => {
              if (!inp.files || !inp.files.length) return;
              try {
                const res = await global.Miac2Manager.importPdfFiles(inp.files, draft.icao || '');
                if (res.imported.length) {
                  const first = res.imported[0];
                  draft.pdfId = first.id;
                  if (!draft.icao && first.icao) draft.icao = first.icao;
                  if (!draft.r && first.rwy) draft.r = first.rwy;
                  showToast(`📑 PDF "${first.name}" importé localement et associé !`);
                  renderModal();
                }
              } catch (err) {
                showToast('Erreur import PDF : ' + (err.message || err));
              }
            };
            inp.click();
          } else if (cmd === 'save-proc') {
            try {
              const procObj = global.Miac2Manager.draftToProc(draft, ptsIndex);
              if (!Array.isArray(db.miac2Procs)) db.miac2Procs = [];
              const existIdx = db.miac2Procs.findIndex(p => p && p.id === procObj.id);
              if (existIdx >= 0) db.miac2Procs[existIdx] = procObj;
              else db.miac2Procs.unshift(procObj);
              saveDb();
              ui.modal = null;
              render();
              showToast(`🎖 Procédure MIAC 2 "${procObj.icao} — ${procObj.n}" enregistrée !`);
            } catch (err) {
              showToast('⚠ ' + (err.message || err));
            }
          }
        };
      });
    }
  }

  // =========================================================================
  // ACTIONS HANDLER
  // =========================================================================
  function loadRouteIntoStage(routeIdx, stageKey, reverse = false) {
    const r = db.routes[routeIdx];
    if (!r) return;
    const st = state[stageKey];

    if (reverse) {
      const nonEmptyIdx = [];
      for (let i = 0; i < 10; i++) {
        if (r.pts && r.pts[i]) nonEmptyIdx.push(i);
      }
      const revIdx = nonEmptyIdx.slice().reverse();
      for (let i = 0; i < 10; i++) {
        const src = revIdx[i];
        st.pts[i].code = src != null ? (r.pts[src] || '') : '';
        st.pts[i].freqSup = src != null ? ((r.freqSup && r.freqSup[src]) || '') : '';
        st.pts[i].freqInf = src != null ? ((r.freqInf && r.freqInf[src]) || '') : '';
      }
      for (let i = 0; i < 9; i++) {
        const legSrc = (i < revIdx.length - 1) ? revIdx[i + 1] : null;
        st.legs[i].distSupp = legSrc != null ? ((r.distSupp && r.distSupp[legSrc]) || 0) : 0;
        st.legs[i].altPrev = legSrc != null ? ((r.altPrev && r.altPrev[legSrc]) || '') : '';
        st.legs[i].altMini = legSrc != null ? ((r.altMini && r.altMini[legSrc]) || '') : '';
      }
      // Clear stale procedures/dgmt on reversed route
      st.depProc = '';
      st.starProc = '';
      st.iapProc = '';
      st.arrProc = '';
    } else {
      for (let i = 0; i < 10; i++) {
        st.pts[i].code = (r.pts && r.pts[i]) || '';
        st.pts[i].freqSup = (r.freqSup && r.freqSup[i]) || '';
        st.pts[i].freqInf = (r.freqInf && r.freqInf[i]) || '';
      }
      for (let i = 0; i < 9; i++) {
        st.legs[i].distSupp = (r.distSupp && r.distSupp[i]) || 0;
        st.legs[i].altPrev = (r.altPrev && r.altPrev[i]) || '';
        st.legs[i].altMini = (r.altMini && r.altMini[i]) || '';
      }
      for (let i = 0; i < 5; i++) {
        st.dgmtPts[i].code = (r.dgmtPts && r.dgmtPts[i]) || '';
        st.dgmtPts[i].freqSup = (r.dgmtFreqSup && r.dgmtFreqSup[i]) || '';
        st.dgmtPts[i].freqInf = (r.dgmtFreqInf && r.dgmtFreqInf[i]) || '';
      }
      for (let i = 0; i < 4; i++) {
        st.dgmtLegs[i].distSupp = (r.dgmtDistSupp && r.dgmtDistSupp[i]) || 0;
        st.dgmtLegs[i].altPrev = (r.dgmtAltPrev && r.dgmtAltPrev[i]) || '';
        st.dgmtLegs[i].altMini = (r.dgmtAltMini && r.dgmtAltMini[i]) || '';
      }
      st.depProc = r.depProc || '';
      st.starProc = r.starProc || '';
      st.iapProc = r.iapProc || '';
      st.arrProc = '';
    }

    st.climbAlt = r.climbAlt || 0;
    st.dgmtClimbAlt = r.dgmtClimbAlt || 0;
    st.decOverride = r.decOverride != null ? r.decOverride : null;
    if (r.regime) {
      st.regime = r.regime;
      const ac = db.aircraft.find(a => a.name === state.aircraftType) || db.aircraft[0];
      st.reserveFinale = global.NavEngine.defaultFinalReserve(ac, st.regime, state.fuelUnit, state.consoCruise, state.density);
    }

    autoSyncAltitudesFromNav(true);
    saveState();
    ui.modal = null;
    ui.stage = stageKey === 'etape2' ? 2 : 1;
    const m = computeAll();
    render();
    if (global.FlightMap && global.FlightMap.mapUi.isOpen) global.FlightMap.refreshFullRoutes(m.nav, db.points, true);
    showToast(`Trajet "${r.name}"${reverse ? ' (inversé)' : ''} chargé dans ${stageKey === 'etape1' ? 'Étape 1' : 'Étape 2'}`);
  }

  function handleAction(btn) {
    const act = btn.dataset.action;
    if (!act) return;

    if (act === 'edit-point-coord') {
      const code = String(btn.dataset.code || '').trim().toUpperCase();
      const latVal = btn.dataset.lat !== '' && btn.dataset.lat != null ? Number(btn.dataset.lat) : null;
      const lonVal = btn.dataset.lon !== '' && btn.dataset.lon != null ? Number(btn.dataset.lon) : null;
      const idx = db.points.findIndex(p => p && String(p[0]).toUpperCase() === code);
      ui.modal = {
        type: 'point',
        idx,
        prefillCode: code,
        prefillLat: Number.isFinite(latVal) ? latVal : '',
        prefillLon: Number.isFinite(lonVal) ? lonVal : '',
        forcePrefillLL: Number.isFinite(latVal) && Number.isFinite(lonVal)
      };
      renderModal();
      return;
    }
    if (act === 'open-proc-plate') {
      if (global.ProcPlate) {
        const models = computeAll();
        global.ProcPlate.openPlateModal(models.nav, btn.dataset.key || null);
      }
      return;
    }
    if (act === 'gnss-direct-to') {
      if (global.GnssEngine) {
        const lat = Number(btn.dataset.lat), lon = Number(btn.dataset.lon);
        const code = btn.dataset.code || 'WPT';
        if (global.FlightMap && global.FlightMap.closeOpenPopup) global.FlightMap.closeOpenPopup();
        global.GnssEngine.setDirectTo(code, lat, lon);
        showToast(`D→ GO TO activé : ${code}`);
      }
      return;
    }
    if (act === 'open-proc-modal') {
      const stageKey = btn.dataset.stage || 'etape1';
      const role = btn.dataset.role || 'arr';
      ui.modal = { type: 'proc', stageKey, role };
      renderModal();
      return;
    }
    if (act === 'miac2-new-proc' && global.Miac2Manager) {
      const icao = btn.dataset.icao || '';
      const role = btn.dataset.role || 'iap';
      ui.modal = {
        type: 'miac2-editor',
        draft: global.Miac2Manager.createEmptyDraft({ icao, role })
      };
      renderModal();
      return;
    }
    if (act === 'miac2-edit-proc' && global.Miac2Manager) {
      const proc = (db.miac2Procs || []).find(p => p && p.id === btn.dataset.procId);
      if (!proc) return;
      ui.modal = { type: 'miac2-editor', draft: global.Miac2Manager.procToDraft(proc) };
      renderModal();
      return;
    }
    if (act === 'miac2-dup-proc' && global.Miac2Manager) {
      const proc = (db.miac2Procs || []).find(p => p && p.id === btn.dataset.procId);
      if (!proc) return;
      const d = global.Miac2Manager.procToDraft(proc);
      d.id = '';
      d.n = d.n + ' (copie)';
      ui.modal = { type: 'miac2-editor', draft: d };
      renderModal();
      return;
    }
    if (act === 'miac2-del-proc') {
      const idx = (db.miac2Procs || []).findIndex(p => p && p.id === btn.dataset.procId);
      if (idx < 0) return;
      const p = db.miac2Procs[idx];
      if (!confirm(`Supprimer la procédure MIAC 2 "${p.icao} — ${p.n}" ?`)) return;
      db.miac2Procs.splice(idx, 1);
      saveDb();
      render();
      showToast('Procédure MIAC 2 supprimée');
      return;
    }
    if (act === 'miac2-import-pdfs' && global.Miac2Manager) {
      const inp = document.createElement('input');
      inp.type = 'file';
      inp.accept = '.pdf,application/pdf';
      inp.multiple = true;
      inp.onchange = async () => {
        if (!inp.files || !inp.files.length) return;
        try {
          const res = await global.Miac2Manager.importPdfFiles(inp.files, btn.dataset.icao || '');
          render();
          showToast(`📑 ${res.imported.length} fiche(s) PDF MIAC 2 importée(s) localement (100 % hors-ligne)`);
        } catch (err) {
          showToast('Erreur import PDF : ' + (err.message || err));
        }
      };
      inp.click();
      return;
    }
    if (act === 'miac2-open-pdf' && global.Miac2Manager) {
      global.Miac2Manager.openLocalPdfViewer(btn.dataset.pdfId);
      return;
    }
    if (act === 'miac2-del-pdf' && global.Miac2Manager) {
      const meta = global.Miac2Manager.getPdfMeta(btn.dataset.pdfId);
      if (!meta || !confirm(`Supprimer le PDF local "${meta.name}" de cet appareil ?`)) return;
      global.Miac2Manager.deletePdf(meta.id).then(() => {
        (db.miac2Procs || []).forEach(p => { if (p && p.pdfId === meta.id) p.pdfId = ''; });
        saveDb();
        render();
        showToast('PDF MIAC 2 supprimé de la mémoire locale');
      });
      return;
    }
    if (act === 'miac2-proc-from-pdf' && global.Miac2Manager) {
      const meta = global.Miac2Manager.getPdfMeta(btn.dataset.pdfId);
      if (!meta) return;
      const validType = global.Miac2Manager.PROC_TYPES.some(t => t.val === meta.type) ? meta.type : 'TACAN';
      const niceName = (meta.type && meta.rwy) ? `${meta.type} ${meta.rwy}` : meta.name.replace(/\.pdf$/i, '').replace(/[_-]+/g, ' ');
      ui.modal = {
        type: 'miac2-editor',
        draft: global.Miac2Manager.createEmptyDraft({
          icao: meta.icao || '',
          type: validType,
          rwy: meta.rwy || '',
          name: niceName,
          pdfId: meta.id
        })
      };
      renderModal();
      return;
    }
    if (act === 'miac2-view-plate' && global.ProcPlate) {
      global.ProcPlate.openSingleProc(btn.dataset.icao, btn.dataset.procId, ptsIndex);
      return;
    }
    if (act === 'miac2-export-json' && global.Miac2Manager) {
      global.Miac2Manager.exportProcsJson(db.miac2Procs || []);
      showToast(`${(db.miac2Procs || []).length} procédure(s) MIAC 2 exportée(s) (.json)`);
      return;
    }
    if (act === 'miac2-import-json' && global.Miac2Manager) {
      pickFile('.json', txt => {
        try {
          const imported = global.Miac2Manager.parseImportedJson(txt);
          if (!Array.isArray(db.miac2Procs)) db.miac2Procs = [];
          let added = 0, updated = 0;
          imported.forEach(p => {
            const idx = db.miac2Procs.findIndex(x => x && x.id === p.id);
            if (idx >= 0) {
              const keepPdf = db.miac2Procs[idx].pdfId || '';
              db.miac2Procs[idx] = Object.assign({}, p, keepPdf ? { pdfId: keepPdf } : {});
              updated++;
            } else {
              db.miac2Procs.push(p);
              added++;
            }
          });
          saveDb();
          render();
          showToast(`🎖 Import MIAC 2 : +${added} ajoutée(s), ${updated} mise(s) à jour`);
        } catch (err) {
          showToast('Import JSON MIAC 2 impossible : ' + (err.message || err));
        }
      });
      return;
    }
    if (act === 'open-full-map') {
      ui.modal = null;
      const stNum = Number(btn.dataset.stage) || ui.stage;
      ui.stage = stNum === 2 ? 2 : 1;
      ui.qffTab = 'maps';
      render();
      return;
    }
    if (act === 'efb-goto-and-map') {
      if (global.GnssEngine) {
        const lat = Number(btn.dataset.lat), lon = Number(btn.dataset.lon);
        const code = btn.dataset.code || 'WPT';
        global.GnssEngine.setDirectTo(code, lat, lon);
        ui.qffTab = 'maps';
        render();
        showToast(`D→ GO TO activé : ${code}`);
      }
      return;
    }
    if (act === 'qff-refresh-metars' && global.EfbWeather) {
      if (!navigator.onLine) { showToast('Hors-ligne : affichage des METAR en cache'); return; }
      const m = computeAll();
      const icaos = [m.nav.etape1.dep, m.nav.etape1.arr, m.nav.etape1.dgmtCode, m.nav.etape2.dep, m.nav.etape2.arr, m.nav.etape2.dgmtCode].filter(Boolean);
      showToast('Actualisation METAR…');
      global.EfbWeather.refreshMetars(icaos, ptsIndex).then(r => {
        render();
        showToast(`🌤 ${r.count} METAR actualisés et mis en cache hors-ligne`);
      }).catch(() => showToast('Impossible d’actualiser les METAR'));
      return;
    }
    if (act === 'qff-pull-prepa-now') {
      pullPrepaFromLocalAndCloud(false);
      return;
    }
    if ((act === 'qff-inject-metar-live' || act === 'qff-sync-metar-carton') && global.EfbWeather && global.EfbLive) {
      const icao = String(btn.dataset.icao || '').toUpperCase();
      const targetHint = btn.dataset.target || '';
      const applyM = (m) => {
        if (!m) { showToast(`Aucun METAR disponible pour ${icao}`); return; }
        const models = computeAll();
        const stKey = ui.stage === 1 ? 'etape1' : 'etape2';
        const fRes = ui.stage === 1 ? models.f1 : models.f2;
        const navSt = models.nav[stKey];
        const liveSt = global.EfbLive.ensureStageLive(efbLive, stKey, fRes, navSt, state);
        const grp = (targetHint === 'dgmt' || (!targetHint && navSt.dgmtCode && navSt.dgmtCode.toUpperCase() === icao)) ? 'dgmt' : 'arr';
        if (m.tempC != null) liveSt[grp].temp = m.tempC;
        if (m.qnhHpa != null) liveSt[grp].qnh = m.qnhHpa;
        if (m.windKt != null) liveSt[grp].wind = m.windKt;
        liveSt.phase = grp;
        liveSt.touched = true;
        global.EfbLive.saveAllLive(efbLive);
        ui.qffTab = 'live';
        render();
        showToast(`🌤 METAR ${icao} injecté dans IFR Live (${m.tempC ?? '—'}°C · Q${m.qnhHpa ?? '—'} · ${m.windKt ?? 0}kt)`);
      };
      const existing = global.EfbWeather.getMetar(icao);
      if (existing) {
        applyM(existing);
      } else if (navigator.onLine) {
        showToast(`Téléchargement METAR ${icao}…`);
        global.EfbWeather.refreshMetars([icao], ptsIndex).then(() => applyM(global.EfbWeather.getMetar(icao))).catch(() => showToast('METAR indisponible (hors-ligne)'));
      } else {
        showToast(`Hors-ligne et aucun METAR en cache pour ${icao}`);
      }
      return;
    }
    if (act === 'qff-inject-metar-prepa' && global.EfbWeather) {
      const icao = String(btn.dataset.icao || '').toUpperCase();
      const m = global.EfbWeather.getMetar(icao);
      if (!m) { showToast(`Aucun METAR pour ${icao}`); return; }
      const models = computeAll();
      const stKey = ui.stage === 1 ? 'etape1' : 'etape2';
      const navSt = models.nav[stKey];
      const fSt = ui.stage === 1 ? state.fennec1 : state.fennec2;
      let colIdx = 1;
      if (navSt.dep && navSt.dep.toUpperCase() === icao) colIdx = 0;
      else if (navSt.dgmtCode && navSt.dgmtCode.toUpperCase() === icao) colIdx = 2;
      if (m.tempC != null) fSt.cols[colIdx].temp = m.tempC;
      if (m.qnhHpa != null) fSt.cols[colIdx].qnh = m.qnhHpa;
      if (m.windKt != null) fSt.cols[colIdx].wind = m.windKt;
      saveState();
      render();
      showToast(`📐 METAR ${icao} appliqué aux Perfos Prépa (${['Départ', 'Arrivée', 'Dégagement'][colIdx]})`);
      return;
    }
    if (act === 'map-add-pt') {
      const stageKey = btn.dataset.stage;
      const code = (btn.dataset.code || '').trim().toUpperCase();
      if (!code) return;
      const st = state[stageKey];
      const startSlot = stageKey === 'etape2' ? 1 : 0;
      let placed = false;
      for (let i = startSlot; i < 10; i++) {
        if (!(st.pts[i].code || '').trim()) {
          st.pts[i].code = code;
          placed = true;
          break;
        }
      }
      if (!placed) {
        showToast('Étape déjà pleine (10 points max)');
        return;
      }
      autoSyncAltitudesFromNav(true);
      saveState();
      const models = computeAll();
      render();
      if (global.FlightMap && global.FlightMap.mapUi.isOpen) {
        global.FlightMap.refreshFullRoutes(models.nav, db.points, false);
      }
      showToast(`Point ${code} ajouté à ${stageKey === 'etape1' ? 'Étape 1' : 'Étape 2'}`);
      return;
    }
    if (act === 'sync-airac-remote') {
      if (!global.AiracEngine) return;
      showToast('Vérification de la base AIRAC distante…');
      (async () => {
        const bust = '?t=' + Date.now();
        const mR = await fetch('../data/airac_meta.json' + bust, { cache: 'no-store' });
        if (!mR.ok) throw new Error('Métadonnées AIRAC indisponibles');
        const meta = await mR.json();
        const pR = await fetch('../data/airac_points.json' + bust, { cache: 'no-store' });
        if (!pR.ok) throw new Error('Base AIRAC indisponible');
        const points = await pR.json();
        let procedures = null;
        try {
          const pr = await fetch('../data/procedures.json' + bust, { cache: 'no-store' });
          if (pr.ok) { const parsed = await pr.json(); if (parsed && parsed.ads) procedures = parsed; }
        } catch (e) {}
        return { meta, points, procedures };
      })().then(({ meta, points, procedures }) => {
        const activeStages = [
          { name: 'Log Étape 1 (actif)', codes: state.etape1.pts.concat(state.etape1.dgmtPts).map(p => p.code) },
          { name: 'Log Étape 2 (actif)', codes: state.etape2.pts.concat(state.etape2.dgmtPts).map(p => p.code) }
        ];
        const diff = global.AiracEngine.computeDiffAndRouteImpact(db.airacLayer, points, db.routes, activeStages);
        db.airacLayer = points;
        db.airacMeta = meta;
        if (procedures && procedures.ads && global.ProcEngine) {
          global.ProcEngine.setDb(procedures);
          global.AiracEngine.idbSet('procedures', procedures);
        }
        saveDb();
        ui.modal = { type: 'airac-diff', meta, diff, localPreserved: db.localLayer.length };
        render();
      }).catch(err => {
        showToast('Sync AIRAC impossible : ' + (err.message || 'hors-ligne'));
      });
      return;
    }
    if (act === 'import-sia-xml') {
      if (!global.AiracEngine) return;
      pickFile('.xml', xmlText => {
        try {
          const { points, meta } = global.AiracEngine.parseSiaOrAixmXml(xmlText);
          if (!points.length) { showToast('Aucun point SIA / AIXM trouvé dans ce XML'); return; }
          const activeStages = [
            { name: 'Log Étape 1 (actif)', codes: state.etape1.pts.concat(state.etape1.dgmtPts).map(p => p.code) },
            { name: 'Log Étape 2 (actif)', codes: state.etape2.pts.concat(state.etape2.dgmtPts).map(p => p.code) }
          ];
          const diff = global.AiracEngine.computeDiffAndRouteImpact(db.airacLayer, points, db.routes, activeStages);
          // Merge SIA points on top of existing border points so bordering countries stay available!
          const byCode = Object.create(null);
          db.airacLayer.forEach(p => { if (p && p[0]) byCode[String(p[0]).toUpperCase()] = p; });
          points.forEach(p => { byCode[String(p[0]).toUpperCase()] = p; });
          db.airacLayer = Object.values(byCode);
          db.airacMeta = meta;
          saveDb();
          ui.modal = { type: 'airac-diff', meta, diff, localPreserved: db.localLayer.length };
          render();
        } catch (err) {
          showToast('Erreur XML SIA : ' + err.message);
        }
      });
      return;
    }
    if (act === 'close-modal') {
      ui.modal = null;
      renderModal();
      return;
    }
    if (act === 'open-print-modal') {
      ui.modal = { type: 'print' };
      renderModal();
      return;
    }
    if (act === 'print-current-only') {
      ui.modal = null;
      renderModal();
      document.body.classList.remove('printing-bundle');
      setTimeout(() => window.print(), 60);
      return;
    }
    if (act === 'print') {
      ui.modal = { type: 'print' };
      renderModal();
      return;
    }
    if (act === 'toggle-jdn') {
      ui.showJdn = !ui.showJdn;
      render();
      return;
    }
    if (act === 'prefill-jdn') {
      const stageKey = btn.dataset.stage;
      const nav = global.NavEngine.computeNavigation(state, db.aircraft, ptsIndex)[stageKey];
      const st = state[stageKey];
      if (!state.jdn) state.jdn = {};
      const boxMap = state.jdn[stageKey] || {};
      let slot = 0;
      for (let i = 0; i < 9 && slot < 8; i++) {
        const seg = nav.main.segments[i];
        const ptNext = nav.main.points[i + 1];
        if (seg && seg.valid && ptNext && ptNext.code) {
          boxMap[slot] = {
            pt: ptNext.code,
            rm: String(seg.rmDisp).padStart(3, '0') + '°',
            cm: String(seg.cmDisp).padStart(3, '0') + '°',
            vp: String(Math.round(st.vp || 110)),
            vs: String(Math.round(seg.vs)),
            dist: String(Math.round(seg.distTotal)),
            hea: boxMap[slot]?.hea || '',
            hrs: boxMap[slot]?.hrs || '',
            ecart: boxMap[slot]?.ecart || ''
          };
          slot++;
        }
      }
      state.jdn[stageKey] = boxMap;
      saveState();
      render();
      showToast('Journal de Navigation rempli depuis le Log');
      return;
    }
    if (act === 'clear-jdn') {
      const stageKey = btn.dataset.stage;
      if (!state.jdn) state.jdn = {};
      state.jdn[stageKey] = {};
      saveState();
      render();
      showToast('Journal de Navigation vidé (prêt pour impression vierge)');
      return;
    }
    if (act === 'set-cieh-col') {
      ui.ciehCol = Number(btn.dataset.val);
      render();
      return;
    }
    if (act === 'goto-tab') {
      const t = btn.dataset.tab;
      if (t === 'etape1' || t === 'etape2') { ui.mode = 'prepa'; ui.stage = t === 'etape2' ? 2 : 1; ui.prepaTab = 'nav'; }
      else if (t === 'perfo1' || t === 'perfo2') { ui.mode = 'prepa'; ui.stage = t === 'perfo2' ? 2 : 1; ui.prepaTab = 'perfo'; ui.perfoSub = 'std'; }
      else if (t === 'trajets' || t === 'points' || t === 'miac2' || t === 'machines') { ui.mode = 'bases'; ui.basesTab = t; }
      else { ui.tab = t; }
      render();
      return;
    }
    if (act === 'set-stage-regime') {
      const stageKey = btn.dataset.stage;
      const newReg = btn.dataset.val;
      state[stageKey].regime = newReg;
      if (stageKey === 'etape1') state.regime = newReg;
      const ac = db.aircraft.find(a => a.name === state.aircraftType) || db.aircraft[0];
      state[stageKey].reserveFinale = global.NavEngine.defaultFinalReserve(ac, newReg, state.fuelUnit, state.consoCruise, state.density);
      saveState();
      render();
      return;
    }
    if (act === 'create-unknown-point') {
      ui.modal = { type: 'point', idx: -1, prefillCode: btn.dataset.code || '' };
      renderModal();
      return;
    }
    if (act === 'open-routes-modal') {
      ui.modal = {
        type: 'routes',
        stage: btn.dataset.stage,
        filters: { q: '', dep: '', arr: '', dgmt: '', regime: 'ALL', date: '', sort: 'name' }
      };
      renderModal();
      return;
    }
    if (act === 'clear-route-filters') {
      ui.routeSearch = '';
      ui.routeDep = '';
      ui.routeArr = '';
      ui.routeDgmt = '';
      ui.routeRegime = 'ALL';
      ui.routeDate = '';
      ui.routeSort = 'name';
      render();
      return;
    }
    if (act === 'load-route') {
      loadRouteIntoStage(Number(btn.dataset.idx), btn.dataset.stage, false);
      return;
    }
    if (act === 'load-route-reverse') {
      loadRouteIntoStage(Number(btn.dataset.idx), btn.dataset.stage, true);
      return;
    }
    if (act === 'load-route-dgmt') {
      const r = db.routes[Number(btn.dataset.idx)];
      const stageKey = btn.dataset.stage || 'etape1';
      if (!r) return;
      const st = state[stageKey];
      const pts = (r.pts || []).filter(Boolean).slice(0, 5);
      for (let i = 0; i < 5; i++) {
        st.dgmtPts[i].code = pts[i] || '';
        st.dgmtPts[i].freqSup = (r.freqSup && r.freqSup[i]) || '';
        st.dgmtPts[i].freqInf = (r.freqInf && r.freqInf[i]) || '';
      }
      for (let i = 0; i < 4; i++) {
        st.dgmtLegs[i].distSupp = (r.distSupp && r.distSupp[i]) || 0;
        st.dgmtLegs[i].altPrev = (r.altPrev && r.altPrev[i]) || '';
        st.dgmtLegs[i].altMini = (r.altMini && r.altMini[i]) || '';
      }
      autoSyncAltitudesFromNav(true);
      saveState();
      ui.modal = null;
      ui.tab = stageKey;
      render();
      showToast(`Dégagement chargé depuis "${r.name}"`);
      return;
    }
    if (act === 'rename-route') {
      const idx = Number(btn.dataset.idx);
      const r = db.routes[idx];
      if (!r) return;
      const next = prompt('Nouveau nom du trajet :', r.name);
      if (next && next.trim()) {
        r.name = next.trim();
        saveDb();
        render();
        showToast('Trajet renommé');
      }
      return;
    }
    if (act === 'delete-route') {
      const idx = Number(btn.dataset.idx);
      if (confirm(`Supprimer le trajet "${db.routes[idx]?.name}" ?`)) {
        db.routes.splice(idx, 1);
        saveDb();
        render();
        showToast('Trajet supprimé');
      }
      return;
    }
    if (act === 'export-routes-json') {
      downloadFile(JSON.stringify(db.routes, null, 2), `base_trajets_${new Date().toISOString().slice(0, 10)}.json`, 'application/json');
      showToast(`${db.routes.length} trajets exportés (.json)`);
      return;
    }
    if (act === 'import-routes-json') {
      pickFile('.json', txt => {
        try {
          const arr = JSON.parse(txt);
          if (!Array.isArray(arr)) throw new Error('Format JSON invalide');
          let added = 0, updated = 0;
          arr.forEach(item => {
            if (!item || !item.name || !Array.isArray(item.pts)) return;
            const existIdx = db.routes.findIndex(x => (x.name || '').toLowerCase() === item.name.toLowerCase());
            if (existIdx >= 0) { db.routes[existIdx] = item; updated++; }
            else { db.routes.unshift(item); added++; }
          });
          saveDb();
          render();
          showToast(`Import Trajets : +${added} ajoutés, ${updated} mis à jour`);
        } catch (err) {
          showToast('Import impossible : ' + err.message);
        }
      });
      return;
    }
    if (act === 'save-route-prompt') {
      const stageKey = btn.dataset.stage;
      const nav = global.NavEngine.computeNavigation(state, db.aircraft, ptsIndex)[stageKey];
      const defName = `${nav.dep || 'DEP'} - ${nav.arr || 'ARR'} (${nav.regime})`;
      const name = prompt('Nom du trajet à sauvegarder :', defName);
      if (!name) return;
      const cleanName = name.trim();
      const st = state[stageKey];
      const record = {
        name: cleanName,
        date: new Date().toISOString().slice(0, 10),
        dep: nav.dep, arr: nav.arr, dgmt: nav.dgmtCode,
        pts: nav.main.points.map(p => p.code),
        dgmtPts: nav.dgmt.points.map(p => p.code),
        distSupp: st.legs.map(l => l.distSupp || 0),
        dgmtDistSupp: st.dgmtLegs.map(l => l.distSupp || 0),
        altPrev: st.legs.map(l => l.altPrev || ''),
        altMini: st.legs.map(l => l.altMini || ''),
        dgmtAltPrev: st.dgmtLegs.map(l => l.altPrev || ''),
        dgmtAltMini: st.dgmtLegs.map(l => l.altMini || ''),
        freqSup: st.pts.map(p => p.freqSup || ''),
        freqInf: st.pts.map(p => p.freqInf || ''),
        dgmtFreqSup: st.dgmtPts.map(p => p.freqSup || ''),
        dgmtFreqInf: st.dgmtPts.map(p => p.freqInf || ''),
        climbAlt: st.climbAlt, dgmtClimbAlt: st.dgmtClimbAlt,
        decOverride: st.decOverride, regime: nav.regime,
        depProc: st.depProc || '', starProc: st.starProc || '', iapProc: st.iapProc || ''
      };
      const existIdx = db.routes.findIndex(r => (r.name || '').toLowerCase() === cleanName.toLowerCase());
      if (existIdx >= 0 && confirm(`Un trajet nommé "${cleanName}" existe déjà.\nOK = remplacer le trajet existant\nAnnuler = ajouter un nouveau trajet`)) {
        db.routes[existIdx] = record;
      } else {
        db.routes.unshift(record);
      }
      saveDb();
      render();
      showToast(`Trajet "${name.trim()}" sauvegardé !`);
      return;
    }
    if (act === 'insert-pt') {
      const st = state[btn.dataset.stage];
      const idx = Number(btn.dataset.idx);
      st.pts.splice(idx, 0, { code: '', freqSup: '', freqInf: '' });
      st.pts.length = 10;
      st.legs.splice(idx, 0, { distSupp: 0, altPrev: '', altMini: '' });
      st.legs.length = 9;
      saveState();
      render();
      return;
    }
    if (act === 'remove-pt') {
      const st = state[btn.dataset.stage];
      const idx = Number(btn.dataset.idx);
      if (btn.dataset.block === 'dgmt') {
        st.dgmtPts.splice(idx, 1);
        st.dgmtPts.push({ code: '', freqSup: '', freqInf: '' });
        st.dgmtLegs.splice(Math.max(0, idx - 1), 1);
        st.dgmtLegs.push({ distSupp: 0, altPrev: '', altMini: '' });
      } else {
        st.pts.splice(idx, 1);
        st.pts.push({ code: '', freqSup: '', freqInf: '' });
        st.legs.splice(Math.max(0, idx - 1), 1);
        st.legs.push({ distSupp: 0, altPrev: '', altMini: '' });
      }
      saveState();
      render();
      return;
    }
    if (act === 'reset-stage') {
      const stageKey = btn.dataset.stage;
      if (!confirm('Vider tous les points de cette étape ?')) return;
      const st = state[stageKey];
      st.pts.forEach(p => { p.code = ''; p.freqSup = ''; p.freqInf = ''; });
      st.legs.forEach(l => { l.distSupp = 0; l.altPrev = ''; l.altMini = ''; });
      st.dgmtPts.forEach(p => { p.code = ''; p.freqSup = ''; p.freqInf = ''; });
      st.dgmtLegs.forEach(l => { l.distSupp = 0; l.altPrev = ''; l.altMini = ''; });
      saveState();
      render();
      showToast('Étape réinitialisée');
      return;
    }
    if (act === 'switch-fuel-unit') {
      const toUnit = btn.dataset.unit;
      const fromUnit = state.fuelUnit;
      if (toUnit === fromUnit) return;
      const ac = db.aircraft.find(a => a.name === state.aircraftType) || db.aircraft[0];
      const conv = v => Math.round(global.NavEngine.convertFuel(v, fromUnit, toUnit, ac.pleinMaxL, state.density));
      // Matching Feuil45.bas exact logic: if target is aircraft default unit, restore default table values
      if (ac.unit === toUnit) {
        state.consoCruise = ac.consoEco;
        state.etape1.forfaitMr = ac.forfaitMr;
        state.etape2.forfaitMr = 0;
        state.etape1.reserveFinale = (state.etape1.regime === 'IFR') ? ac.qmsIfr : ac.qmsVfr;
        state.etape2.reserveFinale = (state.etape2.regime === 'IFR') ? ac.qmsIfr : ac.qmsVfr;
      } else {
        state.consoCruise = conv(state.consoCruise);
        ['etape1', 'etape2'].forEach(k => {
          const s = state[k];
          if (s.forfaitMr != null) s.forfaitMr = conv(s.forfaitMr);
          if (s.reserveFinale != null) s.reserveFinale = conv(s.reserveFinale);
        });
      }
      if (state.etape1.totalEmbarque != null) state.etape1.totalEmbarque = conv(state.etape1.totalEmbarque);
      if (state.etape2.complementAvit != null) state.etape2.complementAvit = conv(state.etape2.complementAvit);
      state.fuelUnit = toUnit;
      saveState();
      render();
      showToast(`Unité carburant convertie en ${toUnit} (Étapes 1 & 2)`);
      return;
    }
    if (act === 'set-max-fuel' || act === 'set-min-fuel') {
      const stageKey = btn.dataset.stage;
      const nav = global.NavEngine.computeNavigation(state, db.aircraft, ptsIndex)[stageKey];
      state[stageKey].totalEmbarque = act === 'set-max-fuel'
        ? Math.round(nav.fuel.maxCapInUnit)
        : Math.ceil(nav.fuel.f6_totalMiniEtape * 10) / 10;
      saveState();
      render();
      return;
    }
    if (act === 'toggle-fpl-strike') {
      const k = btn.dataset.key;
      if (!state.fpl.struck) state.fpl.struck = {};
      state.fpl.struck[k] = !state.fpl.struck[k];
      saveState();
      render();
      return;
    }
    if (act === 'autofill-fpl') {
      const stNum = Number(btn.dataset.stage);
      const key = stNum === 1 ? 'etape1' : 'etape2';
      const nav = global.NavEngine.computeNavigation(state, db.aircraft, ptsIndex);
      const s = nav[key];
      const st = state[key];
      const ptsList = s.main.points.map(p => p.code).filter(Boolean);
      const midPts = ptsList.slice(1, -1);
      const eetMin = Math.round(s.main.totals.tc || 0);
      const eetStr = String(Math.floor(eetMin / 60)).padStart(2, '0') + String(eetMin % 60).padStart(2, '0');
      const endurMin = state.consoCruise > 0 ? Math.round((s.fuel.f8_totalEmbarque / state.consoCruise) * 60) : 0;
      const endurStr = String(Math.floor(endurMin / 60)).padStart(2, '0') + String(endurMin % 60).padStart(2, '0');
      state.fpl.acid = (st.callsign || state.fpl.acid || 'FMYR').toUpperCase().slice(0, 7);
      state.fpl.rules = s.regime === 'IFR' ? 'I' : 'V';
      state.fpl.flightType = state.fpl.flightType || 'M';
      state.fpl.acType = 'AS55';
      state.fpl.wake = 'L';
      state.fpl.equipA = state.fpl.equipA || 'SDFGRY';
      state.fpl.equipB = state.fpl.equipB || 'S';
      state.fpl.adep = (s.dep || '').slice(0, 4);
      state.fpl.ades = (s.arr || '').slice(0, 4);
      state.fpl.altn1 = (s.dgmtCode || '').slice(0, 4);
      state.fpl.speed = 'N' + String(Math.round(st.vp || 110)).padStart(4, '0');
      state.fpl.level = st.climbAlt ? 'A' + String(Math.round(st.climbAlt / 100)).padStart(3, '0') : 'VFR';
      state.fpl.route = midPts.length ? midPts.join(' DCT ') : 'DCT';
      state.fpl.eet = eetStr;
      state.fpl.endurance = endurStr;
      state.fpl.eobt = (st.depTime || '1300').replace(/[^0-9]/g, '').padStart(4, '0').slice(0, 4);
      saveState();
      render();
      showToast(`FPL pré-rempli depuis Étape ${stNum} !`);
      return;
    }
    if (act === 'clear-fpl') {
      if (!confirm('Vider toutes les cases du formulaire FPL (FPL vierge) ?')) return;
      state.fpl = blankFpl();
      saveState();
      render();
      showToast('Formulaire FPL vidé (prêt pour impression vierge)');
      return;
    }
    if (act === 'open-point-modal') {
      ui.modal = { type: 'point', idx: Number(btn.dataset.idx) };
      renderModal();
      return;
    }
    if (act === 'delete-point') {
      const idx = Number(btn.dataset.idx);
      const pt = db.points[idx];
      if (pt && confirm(`Supprimer le point ${pt[0]} ?`)) {
        const code = String(pt[0]).toUpperCase();
        db.localLayer = db.localLayer.filter(p => String(p[0]).toUpperCase() !== code);
        db.airacLayer = db.airacLayer.filter(p => String(p[0]).toUpperCase() !== code);
        saveDb();
        render();
        showToast(`Point ${code} supprimé`);
      }
      return;
    }
    if (act === 'add-aircraft') {
      db.aircraft.push({ name: 'NOUVEL APPAREIL', unit: 'L', consoEco: 200, consoPmc: 220, pleinMaxL: 700, qmsIfr: 100, qmsVfr: 70, forfaitMr: 30, vpCruise: 110 });
      saveDb();
      render();
      return;
    }
    if (act === 'add-fennec-tail') {
      db.fleet.push({ num: '5600', imm: 'ZZ', mass: 1730, cg: 3.480 });
      saveDb();
      render();
      return;
    }
    if (act === 'delete-fennec-tail') {
      const idx = Number(btn.dataset.idx);
      if (db.fleet.length > 1 && confirm(`Supprimer la machine ${db.fleet[idx].num}/${db.fleet[idx].imm} ?`)) {
        db.fleet.splice(idx, 1);
        if (state.fennecTailIndex >= db.fleet.length) state.fennecTailIndex = 0;
        saveDb();
        saveState();
        render();
      }
      return;
    }
    if (act === 'export-gpx') {
      const stageKey = btn.dataset.stage;
      const nav = global.NavEngine.computeNavigation(state, db.aircraft, ptsIndex)[stageKey];
      const codes = nav.main.points.map(p => p.code).filter(Boolean);
      const xml = global.NavEngine.exportRouteToGPX(`${codes[0] || 'DEP'}-${codes[codes.length - 1] || 'ARR'}`, codes, ptsIndex);
      downloadFile(xml, `route_${stageKey}.gpx`, 'application/gpx+xml');
      showToast('Fichier GPX exporté !');
      return;
    }
    if (act === 'import-gpx') {
      const stageKey = btn.dataset.stage;
      pickFile('.gpx,.xml', txt => {
        const wpts = global.NavEngine.parseGPX(txt);
        if (!wpts.length) { showToast('Aucun point GPX trouvé'); return; }
        const st = state[stageKey];
        st.pts.forEach(p => { p.code = ''; });
        wpts.slice(0, 10).forEach((w, i) => {
          const code = w.code || ('WPT' + (i + 1));
          st.pts[i].code = code;
          if (!ptsIndex[code] && !isNaN(w.lat) && !isNaN(w.lon)) {
            db.points.unshift([code, 'Import GPX', 'RNAV', w.lat, w.lon, null, global.NavEngine.estimateDeclination(w.lat, w.lon), '', '', '']);
          }
        });
        saveDb();
        autoSyncAltitudesFromNav(true);
        saveState();
        render();
        showToast(`${Math.min(10, wpts.length)} points importés depuis GPX`);
      });
      return;
    }
    if (act === 'export-dossier') {
      downloadFile(JSON.stringify({
        state,
        db: { routes: db.routes, aircraft: db.aircraft, fleet: db.fleet, localLayer: db.localLayer, miac2Procs: db.miac2Procs || [] }
      }, null, 2),
        `dossier_vol_fennec_${new Date().toISOString().slice(0, 10)}.json`, 'application/json');
      showToast('Dossier complet exporté (.json avec trajets, flotte, points & MIAC 2)');
      return;
    }
    if (act === 'import-dossier') {
      pickFile('.json', txt => {
        try {
          const parsed = JSON.parse(txt);
          if (parsed.state) state = Object.assign(createInitialState(), parsed.state);
          if (parsed.db) {
            if (Array.isArray(parsed.db.routes)) db.routes = parsed.db.routes;
            if (Array.isArray(parsed.db.aircraft)) {
              const fnc = parsed.db.aircraft.filter(a => a && a.name && a.name.toUpperCase().includes('FENNEC'));
              if (fnc.length) db.aircraft = fnc;
            }
            if (Array.isArray(parsed.db.fleet) && parsed.db.fleet.length) db.fleet = parsed.db.fleet;
            if (Array.isArray(parsed.db.localLayer)) db.localLayer = parsed.db.localLayer;
            if (Array.isArray(parsed.db.miac2Procs)) db.miac2Procs = parsed.db.miac2Procs;
            saveDb();
          }
          saveState();
          autoSyncAltitudesFromNav(true);
          render();
          showToast('Dossier complet restauré !');
        } catch (e) {
          showToast('Fichier JSON invalide');
        }
      });
      return;
    }
    if (act === 'factory-reset') {
      if (confirm('Réinitialiser toutes les données (logs, perfos, bases) aux valeurs d\'origine du classeur Excel ?')) {
        localStorage.removeItem(STORAGE_KEY);
        localStorage.removeItem(STORAGE_DB_KEY);
        state = createInitialState();
        db = loadDb();
        ptsIndex = global.NavEngine.buildPointsIndex(db.points);
        lastSyncedCodes = { e1: ['', '', ''], e2: ['', '', ''] };
        render();
        showToast('Application réinitialisée aux valeurs d\'origine Excel');
      }
      return;
    }
  }

  function downloadFile(content, filename, mime) {
    const blob = new Blob([content], { type: mime });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 200);
  }

  function pickFile(accept, onText) {
    const inp = document.createElement('input');
    inp.type = 'file';
    inp.accept = accept;
    inp.onchange = () => {
      const f = inp.files[0];
      if (!f) return;
      const r = new FileReader();
      r.onload = () => onText(String(r.result || ''));
      r.readAsText(f);
    };
    inp.click();
  }

  // =========================================================================
  // ON-DEMAND IMPORT FROM APPLI 1 ("PRÉPA OFFICIELLE") OR CLOUD PC FLIGHT
  // Never runs silently on tab switch so QuasiForeFlight stays 100 % independent!
  // =========================================================================
  async function pullPrepaFromLocalAndCloud(silent = false) {
    // 1. Copy Appli 1's official state into QuasiForeFlight's own independent storage
    state = loadState(true);
    saveState();
    db = loadDb();
    ptsIndex = global.NavEngine.buildPointsIndex(db.points);
    await hydrateAiracLayers();

    // 2. If online + Sync token configured, pull latest PC flight + shared squadron DB!
    let cloudSummary = '';
    if (navigator.onLine && global.SyncEngine) {
      const cfg = global.SyncEngine.loadConfig();
      try {
        await global.SyncEngine.pullSharedDb(db, 'merge');
        saveDb();
      } catch (e) { /* keep local */ }

      if (cfg && cfg.token && cfg.token.length >= 10) {
        try {
          const fl = await global.SyncEngine.pullMyFlight();
          if (fl && fl.state) {
            state = Object.assign(createInitialState(), fl.state);
            saveState();
            cloudSummary = fl.summary || 'Vol PC';
          }
        } catch (e) { /* no personal flight yet or offline */ }
      }
    }

    autoSyncAltitudesFromNav(true);
    const m = computeAll();
    render();
    if (global.FlightMap && global.FlightMap.mapUi.isOpen) global.FlightMap.refreshFullRoutes(m.nav, db.points, true);
    if (!silent) {
      showToast(cloudSummary
        ? `✅ Prépa importée depuis votre PC (${cloudSummary}) !`
        : `✅ Prépa officielle importée dans QuasiForeFlight (${state.etape1.pts[0]?.code || '—'} → ${m.nav.etape1.arr || '—'})`);
    }
  }

  // =========================================================================
  // GLOBAL EVENT DELEGATION
  // =========================================================================
  function initEvents() {
    const pullBtn = document.getElementById('btn-qff-pull-prepa');
    if (pullBtn) pullBtn.addEventListener('click', () => pullPrepaFromLocalAndCloud(false));

    // Only sync shared DB (routes, points, fleet, MIAC 2) across tabs — NEVER overwrite QuasiForeFlight's independent route!
    window.addEventListener('storage', e => {
      if (e.key === STORAGE_DB_KEY) {
        db = loadDb();
        ptsIndex = global.NavEngine.buildPointsIndex(db.points);
        render();
      }
    });

    const acEl = document.getElementById('top-aircraft');
    if (acEl) {
      acEl.addEventListener('change', e => {
        const newName = e.target.value;
        const ac = db.aircraft.find(a => a.name === newName);
        if (!ac) return;
        state.aircraftType = ac.name;
        state.fuelUnit = ac.unit;
        state.consoCruise = ac.consoEco;
        saveState();
        render();
      });
    }

    const syncBtn = document.getElementById('btn-sync-cloud');
    if (syncBtn) syncBtn.addEventListener('click', () => { ui.modal = { type: 'sync' }; renderModal(); });

    const nightBtn = document.getElementById('btn-night');
    if (nightBtn) {
      nightBtn.addEventListener('click', () => {
        ui.nightMode = !ui.nightMode;
        localStorage.setItem('log_perfos_night', ui.nightMode ? '1' : '0');
        renderTopBar();
      });
    }

    const prtBtn = document.getElementById('btn-print-dialog');
    if (prtBtn) prtBtn.addEventListener('click', () => { ui.modal = { type: 'print' }; renderModal(); });

    const airacBadge = document.getElementById('top-airac-badge');
    if (airacBadge) {
      airacBadge.addEventListener('click', () => {
        ui.qffTab = 'more';
        ui.moreSub = 'points';
        render();
      });
    }

    window.addEventListener('flightmap-closed', () => {
      if (ui.mode === 'prepa' && ui.prepaTab === 'nav' && global.FlightMap) {
        const models = computeAll();
        const stKey = ui.stage === 1 ? 'etape1' : 'etape2';
        global.FlightMap.mountMiniMap('mini-map-' + stKey, models.nav, ui.stage, db.points);
      }
    });

    // Global ForeFlight 5-Tab Navigation + Stage + Sub-Tabs
    document.addEventListener('click', e => {
      const qTab = e.target.closest('[data-qff-tab]');
      if (qTab) {
        ui.qffTab = qTab.dataset.qffTab;
        closeAutocomplete();
        render();
        window.scrollTo({ top: 0, behavior: 'instant' });
        return;
      }
      const stBtn = e.target.closest('[data-v2-stage]');
      if (stBtn) {
        ui.stage = Number(stBtn.dataset.v2Stage) || 1;
        closeAutocomplete();
        render();
        window.scrollTo({ top: 0, behavior: 'instant' });
        return;
      }
      const pTab = e.target.closest('[data-prepa-tab]');
      if (pTab) {
        ui.qffTab = 'prepa';
        ui.prepaTab = pTab.dataset.prepaTab;
        closeAutocomplete();
        render();
        window.scrollTo({ top: 0, behavior: 'instant' });
        return;
      }
      const bTab = e.target.closest('[data-bases-tab]');
      if (bTab) {
        ui.qffTab = 'more';
        ui.basesTab = bTab.dataset.basesTab;
        closeAutocomplete();
        render();
        window.scrollTo({ top: 0, behavior: 'instant' });
        return;
      }
      const pfSub = e.target.closest('[data-v2-perfosub]');
      if (pfSub) {
        ui.perfoSub = pfSub.dataset.v2Perfosub;
        render();
        return;
      }
      const qPerfSub = e.target.closest('[data-qff-perfsub]');
      if (qPerfSub) {
        ui.perfSub = qPerfSub.dataset.qffPerfsub;
        render();
        window.scrollTo({ top: 0, behavior: 'instant' });
        return;
      }
      const qCiehSub = e.target.closest('[data-qff-ciehsub]');
      if (qCiehSub) {
        ui.ciehSub = qCiehSub.dataset.qffCiehsub;
        render();
        return;
      }
      const ctSub = e.target.closest('[data-v2-cartonsub]');
      if (ctSub) {
        ui.cartonSub = ctSub.dataset.v2Cartonsub;
        render();
        return;
      }
    });

    // Click delegation (buttons + modal backdrop + autocomplete picks)
    document.addEventListener('click', e => {
      if (e.target.classList.contains('modal-backdrop')) {
        ui.modal = null;
        renderModal();
        return;
      }

      const acItem = e.target.closest('.ac-item');
      if (acItem) {
        const code = acItem.dataset.acPick;
        const bind = acItem.dataset.targetBind;
        if (bind) {
          setByPath(state, bind, code);
          closeAutocomplete();
          saveState();
          render();
        }
        return;
      }
      if (!e.target.closest('.pt-cell-wrap')) closeAutocomplete();

      const btn = e.target.closest('[data-action]');
      if (btn) handleAction(btn);
    });

    // Live input delegation (preserves iPad keyboard focus)
    const content = document.getElementById('app-content');

    content.addEventListener('input', e => {
      const el = e.target;
      if (el.dataset.uiSearch) {
        ui[el.dataset.uiSearch] = el.value;
        render(true);
        return;
      }
      if (el.dataset.ptInput) {
        setByPath(state, el.dataset.bind, el.value.toUpperCase());
        showAutocomplete(el);
        return;
      }
      if (el.dataset.bind && el.type !== 'checkbox') {
        const rawVal = el.classList.contains('cerfa-char-input') ? el.value.toUpperCase() : el.value;
        const val = el.type === 'number'
          ? (rawVal === '' ? null : Number(rawVal))
          : rawVal;
        if (el.classList.contains('cerfa-char-input')) {
          if (el.value !== rawVal) el.value = rawVal;
          const wrap = el.closest('.cerfa-char-grid');
          if (wrap) {
            const spans = wrap.querySelectorAll('.cerfa-char-cells span');
            for (let i = 0; i < spans.length; i++) {
              spans[i].textContent = rawVal[i] || '';
            }
          }
        }
        const oldVal = getByPath(state, el.dataset.bind);
        setByPath(state, el.dataset.bind, val);
        cascadePerfoEdit(el.dataset.bind, oldVal, val);
        saveState();
      }
    });

    content.addEventListener('change', e => {
      const el = e.target;
      if (el.dataset.uiSelect) {
        ui[el.dataset.uiSelect] = el.value;
        render();
        return;
      }
      if (el.dataset.bindNum) {
        state[el.dataset.bindNum] = Number(el.value);
        saveState();
        render();
        return;
      }
      if (el.dataset.bind) {
        let val;
        if (el.type === 'checkbox') val = el.checked;
        else if (el.type === 'number') val = el.value === '' ? null : Number(el.value);
        else if (el.classList.contains('upper')) val = el.value.toUpperCase();
        else val = el.value;
        const oldVal = getByPath(state, el.dataset.bind);
        setByPath(state, el.dataset.bind, val);
        cascadePerfoEdit(el.dataset.bind, oldVal, val);
        saveState();
        render();
        return;
      }
      if (el.dataset.acBind) {
        const [idx, field] = el.dataset.acBind.split('.');
        db.aircraft[Number(idx)][field] = el.type === 'number' ? Number(el.value) : el.value;
        saveDb();
        render();
        return;
      }
      if (el.dataset.flBind) {
        const [idx, field] = el.dataset.flBind.split('.');
        db.fleet[Number(idx)][field] = el.type === 'number' ? Number(el.value) : el.value;
        saveDb();
        render();
        return;
      }
    });
  }

  document.addEventListener('DOMContentLoaded', () => {
    const paired = global.SyncEngine ? global.SyncEngine.consumePairingHash() : false;
    initEvents();
    render();
    hydrateAiracLayers().then(async () => {
      if (paired) {
        showToast('🔑 Clé Sync enregistrée sur cet appareil !');
      }
      if (global.SyncEngine) {
        const upd = await global.SyncEngine.checkSharedUpdateSilent(db);
        if (upd && upd.updated) {
          saveDb();
          render();
          showToast(`☁️ Base commune mise à jour (v${upd.version})`);
        }
      }
      // Silent startup METAR pre-fetch (caches live French METARs for offline flight!)
      if (navigator.onLine && global.EfbWeather) {
        const m = computeAll();
        const icaos = [m.nav.etape1.dep, m.nav.etape1.arr, m.nav.etape1.dgmtCode, m.nav.etape2.dep, m.nav.etape2.arr, m.nav.etape2.dgmtCode].filter(Boolean);
        global.EfbWeather.refreshMetars(icaos, ptsIndex).then(() => render()).catch(() => {});
      }
    });
  });
})(window);
