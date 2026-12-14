/* ==========================================================================
   miac2.js — Gestionnaire MIAC 2 / Procédures Militaires & Locales (Couche 2)
   1. Bibliothèque Fiches PDF MIAC 2 100 % locale (IndexedDB) :
      - Import 1 ou plusieurs fichiers .pdf (iPad Fichiers / PC)
      - Détection automatique OACI (LFMC, LFMY, LFMO, LFMI...), type & piste
      - Affichage intégré hors-ligne (Blob URL — zéro blocage X-Frame-Options!)
      - Sécurité : les PDF restent STRICTEMENT sur l'appareil (jamais sur GitHub)
   2. Créateur / Éditeur interactif de procédures (SID, STAR, RNP, ILS, TACAN,
      VOR, NDB, LOC, GCA/PAR) avec calcul auto Rm° / Dist Nm, vérification des
      coordonnées des points en direct, API (remise de gaz) et lien vers PDF.
   3. Import / Export JSON léger (.json) + partage Base Commune Escadrille.
   ========================================================================== */

(function (global) {
  'use strict';

  const PDF_INDEX_LS_KEY = 'log_perfos_miac2_pdf_idx_v1';
  const PDF_INDEX_IDB_KEY = 'miac2PdfIndex';
  const PDF_BLOB_PREFIX = 'miac2_pdf_';

  const PROC_TYPES = [
    { val: 'TACAN', label: 'TACAN (Percée)', cat: 'IAP' },
    { val: 'RNP', label: 'RNP / RNAV (Percée)', cat: 'IAP' },
    { val: 'ILS', label: 'ILS (Percée)', cat: 'IAP' },
    { val: 'LOC', label: 'LOC (Percée)', cat: 'IAP' },
    { val: 'VOR', label: 'VOR (Percée)', cat: 'IAP' },
    { val: 'NDB', label: 'NDB (Percée)', cat: 'IAP' },
    { val: 'GCA', label: 'GCA / PAR (Percée)', cat: 'IAP' },
    { val: 'SID', label: 'SID (Départ IFR)', cat: 'SID' },
    { val: 'STAR', label: 'STAR (Arrivée IFR)', cat: 'STAR' }
  ];

  const LEG_TYPES = ['IF', 'TF', 'CF', 'DF', 'FA', 'CA', 'VI', 'HM'];

  let pdfIndex = []; // [{ id, name, icao, type, rwy, size, addedAt }]
  const blobUrlCache = new Map(); // pdfId -> objectURL

  function esc(s) {
    if (s == null) return '';
    return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }

  function norm(s) {
    return String(s || '').trim().toUpperCase();
  }

  function genId(prefix) {
    return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
  }

  function formatBytes(bytes) {
    if (!bytes || bytes < 1024) return `${bytes || 0} o`;
    if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} Ko`;
    return `${(bytes / (1024 * 1024)).toFixed(1)} Mo`;
  }

  // Load lightweight PDF index synchronously from localStorage (fast startup)
  function loadPdfIndexSync() {
    try {
      const raw = localStorage.getItem(PDF_INDEX_LS_KEY);
      if (raw) {
        const arr = JSON.parse(raw);
        if (Array.isArray(arr)) pdfIndex = arr;
      }
    } catch (e) { /* ignore */ }
    return pdfIndex;
  }

  async function savePdfIndex() {
    try { localStorage.setItem(PDF_INDEX_LS_KEY, JSON.stringify(pdfIndex)); } catch (e) { /* ignore */ }
    if (global.AiracEngine) {
      await global.AiracEngine.idbSet(PDF_INDEX_IDB_KEY, pdfIndex);
    }
  }

  async function init() {
    loadPdfIndexSync();
    if (global.AiracEngine) {
      const saved = await global.AiracEngine.idbGet(PDF_INDEX_IDB_KEY);
      if (Array.isArray(saved) && saved.length) {
        pdfIndex = saved;
        try { localStorage.setItem(PDF_INDEX_LS_KEY, JSON.stringify(pdfIndex)); } catch (e) { /* ignore */ }
      }
    }
    return pdfIndex;
  }

  // Smart filename parser for MIAC 2 / SIA / military PDF charts
  function parsePdfFilename(filename, defaultIcao) {
    const clean = String(filename || '').replace(/\.pdf$/i, '');
    const up = clean.toUpperCase();

    // Detect French / European 4-letter ICAO code
    let icao = norm(defaultIcao);
    const mIcao = up.match(/(?:^|[^A-Z0-9])(L[FIEGS][A-Z]{2}|E[BTGH][A-Z]{2})(?:[^A-Z0-9]|$)/);
    if (mIcao) icao = mIcao[1];

    // Detect procedure type (also handle underscore-separated names like LFMC_TACAN_RWY31.pdf!)
    const tok = up.replace(/[_\-.]+/g, ' ');
    let type = '';
    if (/\bTACAN\b|\bTAC\b/.test(tok)) type = 'TACAN';
    else if (/\bRNP\b|\bRNAV\b|\bGNSS\b/.test(tok)) type = 'RNP';
    else if (/\bILS\b/.test(tok)) type = 'ILS';
    else if (/\bLOC\b/.test(tok)) type = 'LOC';
    else if (/\bGCA\b|\bPAR\b|\bSRA\b/.test(tok)) type = 'GCA';
    else if (/\bVOR\b/.test(tok)) type = 'VOR';
    else if (/\bNDB\b|\bLCTR\b/.test(tok)) type = 'NDB';
    else if (/\bSID\b|\bDEP\b/.test(tok)) type = 'SID';
    else if (/\bSTAR\b|\bARR\b/.test(tok)) type = 'STAR';
    else if (/\bADC\b|\bVAC\b|\bAPP\b|\bIAC\b/.test(tok)) type = 'IAC';

    // Detect runway (e.g. RWY 31, RWY31L, R31, P31, _31_)
    let rwy = '';
    const mRwy = tok.match(/(?:RWY|RW|PISTE)\s*(\d{2}[LRC]?)/);
    if (mRwy) rwy = 'RWY ' + mRwy[1];

    return { icao, type, rwy, cleanName: clean };
  }

  async function importPdfFiles(fileList, defaultIcao) {
    if (!fileList || !fileList.length) return { imported: [], totalBytes: 0 };
    const imported = [];
    let totalBytes = 0;

    for (let i = 0; i < fileList.length; i++) {
      const f = fileList[i];
      if (!f) continue;
      const buf = await f.arrayBuffer();
      const meta = parsePdfFilename(f.name, defaultIcao);
      const id = genId('pdf');
      const recMeta = {
        id,
        name: f.name,
        icao: meta.icao || '',
        type: meta.type || 'MIAC2',
        rwy: meta.rwy || '',
        size: buf.byteLength,
        addedAt: new Date().toISOString().slice(0, 10)
      };

      if (global.AiracEngine) {
        const ok = await global.AiracEngine.idbSet(PDF_BLOB_PREFIX + id, {
          id,
          name: f.name,
          mime: f.type || 'application/pdf',
          buffer: buf
        });
        if (!ok) throw new Error('Stockage IndexedDB indisponible ou plein pour ' + f.name);
      }

      // Immediately cache Blob URL for instant viewing
      const blob = new Blob([buf], { type: 'application/pdf' });
      blobUrlCache.set(id, URL.createObjectURL(blob));

      pdfIndex.unshift(recMeta);
      imported.push(recMeta);
      totalBytes += buf.byteLength;
    }

    await savePdfIndex();
    return { imported, totalBytes };
  }

  async function getPdfBlobUrl(pdfId) {
    if (!pdfId) return null;
    if (blobUrlCache.has(pdfId)) return blobUrlCache.get(pdfId);
    if (!global.AiracEngine) return null;
    const rec = await global.AiracEngine.idbGet(PDF_BLOB_PREFIX + pdfId);
    if (!rec || !rec.buffer) return null;
    const blob = new Blob([rec.buffer], { type: rec.mime || 'application/pdf' });
    const url = URL.createObjectURL(blob);
    blobUrlCache.set(pdfId, url);
    return url;
  }

  async function updatePdfMeta(pdfId, patch) {
    const idx = pdfIndex.findIndex(p => p.id === pdfId);
    if (idx === -1) return false;
    pdfIndex[idx] = Object.assign({}, pdfIndex[idx], patch);
    await savePdfIndex();
    return true;
  }

  async function deletePdf(pdfId) {
    if (!pdfId) return;
    if (blobUrlCache.has(pdfId)) {
      try { URL.revokeObjectURL(blobUrlCache.get(pdfId)); } catch (e) { /* ignore */ }
      blobUrlCache.delete(pdfId);
    }
    pdfIndex = pdfIndex.filter(p => p.id !== pdfId);
    if (global.AiracEngine && global.AiracEngine.idbDelete) {
      await global.AiracEngine.idbDelete(PDF_BLOB_PREFIX + pdfId);
    }
    await savePdfIndex();
  }

  function getAllPdfs() {
    return pdfIndex;
  }

  function getPdfMeta(pdfId) {
    return pdfIndex.find(p => p.id === pdfId) || null;
  }

  function getPdfsForIcao(icao) {
    const c = norm(icao);
    if (!c) return [];
    return pdfIndex.filter(p => norm(p.icao) === c);
  }

  // ------------------------------------------------------------------
  // Procedure Creation / Normalization / JSON Import-Export
  // ------------------------------------------------------------------
  function createEmptyDraft(opts) {
    const o = opts || {};
    const icao = norm(o.icao || '');
    const type = o.type || (o.role === 'dep' ? 'SID' : (o.role === 'star' ? 'STAR' : 'TACAN'));
    const rwy = o.rwy || '';
    const defaultName = o.name || (type === 'SID' ? (icao ? `SID ${icao} 1` : '') : (rwy ? `${type} ${rwy}` : ''));
    return {
      id: o.id || '',
      icao,
      t: type,
      n: defaultName,
      r: rwy,
      pdfId: o.pdfId || '',
      notes: o.notes || '',
      legs: o.legs || [
        { wp: '', path: 'IF', mag: '', dist: '', altMin: '', altMax: '', vert: '' },
        { wp: '', path: 'TF', mag: '', dist: '', altMin: '', altMax: '', vert: '' },
        { wp: icao || '', path: 'TF', mag: '', dist: '', altMin: '', altMax: '', vert: '' }
      ],
      missed: o.missed || []
    };
  }

  function procToDraft(proc) {
    return {
      id: proc.id || '',
      icao: norm(proc.icao),
      t: proc.t || 'TACAN',
      n: proc.n || '',
      r: proc.r || '',
      pdfId: proc.pdfId || '',
      notes: proc.notes || '',
      legs: (proc.l || []).map(lg => ({
        wp: norm(lg[0]),
        path: lg[1] || 'TF',
        mag: lg[2] != null ? String(lg[2]) : '',
        dist: lg[3] != null ? String(lg[3]) : '',
        altMin: lg[4] || '',
        altMax: lg[5] || '',
        vert: lg[6] || ''
      })),
      missed: (proc.m || []).map(lg => ({
        wp: norm(lg[0]),
        path: lg[1] || 'TF',
        mag: lg[2] != null ? String(lg[2]) : '',
        dist: lg[3] != null ? String(lg[3]) : '',
        altMin: lg[4] || '',
        altMax: lg[5] || '',
        vert: lg[6] || ''
      }))
    };
  }

  function draftToProc(draft, ptsIndex) {
    const icao = norm(draft.icao);
    const t = norm(draft.t) || 'TACAN';
    const n = String(draft.n || '').trim();
    const r = String(draft.r || '').trim().toUpperCase();
    if (!icao || icao.length < 3) throw new Error('Code OACI du terrain requis (ex: LFMC, LFMY, LFMO…).');
    if (!n) throw new Error('Nom de la procédure requis (ex: TACAN RWY 31, RNP 31…).');

    const cleanLegs = (draft.legs || [])
      .filter(lg => lg && norm(lg.wp))
      .map((lg, idx) => {
        const wp = norm(lg.wp);
        const path = norm(lg.path) || (idx === 0 ? 'IF' : 'TF');
        const mag = lg.mag !== '' && lg.mag != null && Number.isFinite(Number(lg.mag)) ? Math.round(Number(lg.mag)) : null;
        const dist = lg.dist !== '' && lg.dist != null && Number.isFinite(Number(lg.dist)) ? Math.round(Number(lg.dist) * 10) / 10 : null;
        return [wp, path, mag, dist, String(lg.altMin || '').trim(), String(lg.altMax || '').trim(), String(lg.vert || '').trim()];
      });

    if (cleanLegs.length < 1) {
      throw new Error('Ajoutez au moins 1 point de passage dans la procédure.');
    }

    const cleanMissed = (draft.missed || [])
      .filter(lg => lg && norm(lg.wp))
      .map(lg => {
        const wp = norm(lg.wp);
        const path = norm(lg.path) || 'TF';
        const mag = lg.mag !== '' && lg.mag != null && Number.isFinite(Number(lg.mag)) ? Math.round(Number(lg.mag)) : null;
        const dist = lg.dist !== '' && lg.dist != null && Number.isFinite(Number(lg.dist)) ? Math.round(Number(lg.dist) * 10) / 10 : null;
        return [wp, path, mag, dist, String(lg.altMin || '').trim(), String(lg.altMax || '').trim(), String(lg.vert || '').trim()];
      });

    // Estimate total procedure distance Nm (using explicit dist or resolved coordinates)
    let totalDist = 0;
    let prevLL = (t === 'SID' && global.ProcEngine) ? global.ProcEngine.resolveWp(icao, icao, ptsIndex) : null;
    cleanLegs.forEach(lg => {
      const ll = global.ProcEngine ? global.ProcEngine.resolveWp(lg[0], icao, ptsIndex) : null;
      let d = lg[3];
      if (d == null && prevLL && ll && global.ProcEngine) {
        d = global.ProcEngine.computeLegMagDist(prevLL[0], prevLL[1], ll[0], ll[1]).dist;
      }
      if (typeof d === 'number' && Number.isFinite(d)) totalDist += d;
      if (ll) prevLL = ll;
    });

    const id = draft.id || `MIAC2_${icao}_${t}_${Date.now().toString(36)}`;
    return {
      id,
      icao,
      n,
      t,
      r,
      d: Math.round(totalDist * 10) / 10,
      l: cleanLegs,
      m: cleanMissed,
      source: 'MIAC2',
      pdfId: draft.pdfId || '',
      notes: String(draft.notes || '').trim(),
      updatedAt: new Date().toISOString().slice(0, 10)
    };
  }

  function exportProcsJson(procs) {
    const payload = {
      schema: 'log-perfos-fennec-miac2-v1',
      exportedAt: new Date().toISOString(),
      miac2Procs: (procs || []).map(p => {
        const c = Object.assign({}, p);
        delete c.pdfId; // Local PDF IDs are device-specific
        return c;
      })
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `MIAC2_Procedures_FENNEC_${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1500);
  }

  function parseImportedJson(text) {
    const parsed = JSON.parse(text);
    const arr = Array.isArray(parsed) ? parsed : (Array.isArray(parsed.miac2Procs) ? parsed.miac2Procs : null);
    if (!arr) throw new Error('Format JSON MIAC 2 non reconnu (tableau de procédures attendu).');
    return arr.filter(p => p && p.icao && p.n && Array.isArray(p.l)).map(p => ({
      id: p.id || `MIAC2_${norm(p.icao)}_${norm(p.t || 'TACAN')}_${Math.random().toString(36).slice(2, 7)}`,
      icao: norm(p.icao),
      n: String(p.n).trim(),
      t: norm(p.t || 'TACAN'),
      r: String(p.r || '').trim().toUpperCase(),
      d: Number(p.d) || 0,
      l: p.l,
      m: Array.isArray(p.m) ? p.m : [],
      source: 'MIAC2',
      notes: String(p.notes || '').trim(),
      updatedAt: p.updatedAt || new Date().toISOString().slice(0, 10)
    }));
  }

  // ------------------------------------------------------------------
  // UI 1 : Full Management Tab ("🎖 MIAC 2")
  // ------------------------------------------------------------------
  function renderManagerView(miac2Procs, ui, ptsIndex) {
    const procs = Array.isArray(miac2Procs) ? miac2Procs : [];
    const pdfs = getAllPdfs();
    const q = (ui.miac2Search || '').trim().toUpperCase();
    const typeFilter = ui.miac2Type || 'ALL';
    const pdfIcaoFilter = ui.miac2PdfIcao || 'ALL';

    const filteredProcs = procs.filter(p => {
      if (typeFilter === 'SID' && p.t !== 'SID') return false;
      if (typeFilter === 'STAR' && p.t !== 'STAR') return false;
      if (typeFilter === 'IAP' && (p.t === 'SID' || p.t === 'STAR')) return false;
      if (q) {
        const hay = `${p.icao} ${p.n} ${p.t} ${p.r || ''} ${p.notes || ''} ${(p.l || []).map(x => x[0]).join(' ')}`.toUpperCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    }).sort((a, b) => (a.icao || '').localeCompare(b.icao || '') || (a.t || '').localeCompare(b.t || '') || (a.n || '').localeCompare(b.n || ''));

    const uniquePdfIcaos = Array.from(new Set(pdfs.map(p => norm(p.icao)).filter(Boolean))).sort();
    const filteredPdfs = pdfs.filter(p => {
      if (pdfIcaoFilter !== 'ALL' && norm(p.icao) !== pdfIcaoFilter) return false;
      if (q) {
        const hay = `${p.icao} ${p.name} ${p.type} ${p.rwy}`.toUpperCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    const totalPdfBytes = pdfs.reduce((acc, p) => acc + (p.size || 0), 0);

    const typeBadgeColor = t => {
      if (t === 'SID') return '#7c3aed';
      if (t === 'STAR') return '#0891b2';
      if (t === 'TACAN') return '#b45309';
      return '#db2777';
    };

    return `
      <!-- Top MIAC 2 Banner & Quick Actions -->
      <div class="card">
        <div class="card-header navy-hdr">
          <span>🎖 Gestionnaire MIAC 2 &amp; Procédures Militaires / Locales (Couche 2 protégée)</span>
          <span class="pill" style="background:rgba(255,255,255,.16);color:#fff;">
            ${procs.length} procédure${procs.length > 1 ? 's' : ''} • ${pdfs.length} fiche${pdfs.length > 1 ? 's' : ''} PDF (${formatBytes(totalPdfBytes)})
          </span>
        </div>
        <div class="card-body">
          <div class="miac2-opsec-bar">
            <span>🔒 <strong>100 % Hors-ligne &amp; Confidentiel :</strong> les <b>fiches PDF MIAC 2</b> importées restent exclusivement dans la mémoire locale de cet appareil (IndexedDB) et ne sont <b>jamais</b> envoyées sur GitHub. Les <b>définitions de procédures</b> (points/segments) sont protégées des mises à jour AIRAC SIA et synchronisables entre PC, iPad et escadrille via <b>☁️ Sync</b> ou fichier <code>.json</code>.</span>
          </div>

          <div class="flex-between" style="gap:8px;flex-wrap:wrap;margin-top:10px;">
            <div class="flex-row" style="gap:6px;flex-wrap:wrap;">
              <button type="button" class="btn btn-primary" data-action="miac2-new-proc">➕ Créer une procédure MIAC 2</button>
              <button type="button" class="btn btn-success" data-action="miac2-import-pdfs">📂 Importer fiches PDF MIAC 2</button>
              <button type="button" class="btn btn-sm" data-action="miac2-import-json">⬆ Import .json</button>
              <button type="button" class="btn btn-sm" data-action="miac2-export-json" ${procs.length ? '' : 'disabled'}>⬇ Export .json</button>
            </div>
            <div class="flex-row" style="gap:6px;">
              <input type="text" class="cell-input" style="width:200px;" placeholder="🔍 Filtrer OACI, nom, point…"
                data-ui-search="miac2Search" value="${esc(ui.miac2Search || '')}">
              <select class="cell-input" style="width:135px;" data-ui-select="miac2Type">
                <option value="ALL" ${typeFilter === 'ALL' ? 'selected' : ''}>Tous types (${procs.length})</option>
                <option value="IAP" ${typeFilter === 'IAP' ? 'selected' : ''}>🎯 Percées (TACAN/RNP/ILS…)</option>
                <option value="SID" ${typeFilter === 'SID' ? 'selected' : ''}>🛫 SID (Départs)</option>
                <option value="STAR" ${typeFilter === 'STAR' ? 'selected' : ''}>🛬 STAR (Arrivées)</option>
              </select>
            </div>
          </div>
        </div>
      </div>

      <!-- SECTION 1 : PROCÉDURES MIAC 2 CRÉÉES -->
      <div class="card">
        <div class="card-header">
          <span>🧭 1. Procédures MIAC 2 / Locales (${filteredProcs.length}) — Intégrées au Log, à la Carte &amp; aux Fiches</span>
          <button type="button" class="btn btn-sm btn-primary" data-action="miac2-new-proc">+ Nouvelle</button>
        </div>
        <div class="card-body" style="padding:10px;">
          ${filteredProcs.length ? `
            <div class="table-wrap">
              <table class="data-table">
                <thead>
                  <tr>
                    <th style="width:76px;">Terrain</th>
                    <th style="width:88px;">Type</th>
                    <th>Nom &amp; Points</th>
                    <th style="width:74px;">Piste</th>
                    <th style="width:72px;">Dist.</th>
                    <th style="width:155px;">Fiche PDF locale</th>
                    <th style="width:210px;">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  ${filteredProcs.map(p => {
                    const pdfMeta = p.pdfId ? getPdfMeta(p.pdfId) : null;
                    const wpStr = (p.l || []).map(x => x[0]).join(' → ');
                    const adPt = ptsIndex && ptsIndex[norm(p.icao)];
                    return `
                      <tr>
                        <td class="mono" style="font-weight:800;">
                          ${esc(p.icao)}
                          ${adPt ? `<div style="font-size:9.5px;font-weight:500;color:var(--text-muted);">${esc((adPt.desc || '').slice(0, 14))}</div>` : ''}
                        </td>
                        <td>
                          <span class="plate-badge" style="background:${typeBadgeColor(p.t)};font-size:10px;padding:2px 7px;">${esc(p.t)}</span>
                        </td>
                        <td>
                          <div style="font-weight:800;font-size:12.5px;">${esc(p.n)}</div>
                          <div class="mono" style="font-size:10.5px;color:var(--text-muted);margin-top:2px;">${esc(wpStr)}</div>
                          ${p.notes ? `<div style="font-size:10.5px;color:var(--accent);margin-top:2px;">📝 ${esc(p.notes)}</div>` : ''}
                        </td>
                        <td class="center mono">${esc(p.r || '—')}</td>
                        <td class="center mono" style="font-weight:700;">${p.d ? p.d + ' Nm' : '—'}</td>
                        <td>
                          ${pdfMeta
                            ? `<button type="button" class="btn btn-sm" style="font-size:10.5px;padding:3px 7px;max-width:150px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;" data-action="miac2-open-pdf" data-pdf-id="${esc(pdfMeta.id)}" title="${esc(pdfMeta.name)}">📑 ${esc(pdfMeta.name)}</button>`
                            : `<span style="font-size:11px;color:var(--text-muted);">Aucun PDF lié</span>`}
                        </td>
                        <td>
                          <div class="flex-row" style="gap:4px;flex-wrap:nowrap;">
                            <button type="button" class="btn btn-sm btn-success" data-action="miac2-view-plate" data-icao="${esc(p.icao)}" data-proc-id="${esc(p.id)}" title="Ouvrir la fiche complète (SVG + PDF)">👁 Fiche</button>
                            <button type="button" class="btn btn-sm" data-action="miac2-edit-proc" data-proc-id="${esc(p.id)}" title="Modifier">✏</button>
                            <button type="button" class="btn btn-sm" data-action="miac2-dup-proc" data-proc-id="${esc(p.id)}" title="Dupliquer">📋</button>
                            <button type="button" class="btn btn-sm btn-danger" data-action="miac2-del-proc" data-proc-id="${esc(p.id)}" title="Supprimer">🗑</button>
                          </div>
                        </td>
                      </tr>`;
                  }).join('')}
                </tbody>
              </table>
            </div>
          ` : `
            <div class="miac2-empty">
              <div style="font-size:28px;margin-bottom:4px;">🎖</div>
              <div style="font-weight:700;font-size:13.5px;margin-bottom:4px;">Aucune procédure MIAC 2 enregistrée pour le moment</div>
              <p style="margin:0 0 10px;font-size:12px;color:var(--text-muted);max-width:540px;">
                Créez vos procédures militaires (<b>TACAN, RNP, ILS, SID, STAR</b> sur <code>LFMC</code>, <code>LFMY</code>, <code>LFMO</code>, <code>LFMI</code>…) :
                elles apparaîtront automatiquement dans les sélecteurs du <b>Log Étape 1 &amp; 2</b>, sur la <b>Carte</b> avec leurs points, et dans <b>📄 Fiches</b> (plan SVG + votre PDF MIAC 2 local).
              </p>
              <button type="button" class="btn btn-primary" data-action="miac2-new-proc">➕ Créer ma première procédure MIAC 2</button>
            </div>
          `}
        </div>
      </div>

      <!-- SECTION 2 : BIBLIOTHÈQUE LOCALE DE FICHES PDF MIAC 2 -->
      <div class="card">
        <div class="card-header">
          <span>📑 2. Bibliothèque Locale de Fiches PDF MIAC 2 (${filteredPdfs.length} / ${pdfs.length}) — 100 % Hors-ligne</span>
          <div class="flex-row" style="gap:6px;">
            ${uniquePdfIcaos.length ? `
              <select class="cell-input" style="width:115px;min-height:28px;font-size:11.5px;" data-ui-select="miac2PdfIcao">
                <option value="ALL" ${pdfIcaoFilter === 'ALL' ? 'selected' : ''}>Tous terrains</option>
                ${uniquePdfIcaos.map(c => `<option value="${esc(c)}" ${pdfIcaoFilter === c ? 'selected' : ''}>${esc(c)}</option>`).join('')}
              </select>
            ` : ''}
            <button type="button" class="btn btn-sm btn-success" data-action="miac2-import-pdfs">+ Importer PDF</button>
          </div>
        </div>
        <div class="card-body" style="padding:10px;">
          <!-- Dropzone / Click-to-import -->
          <div class="miac2-dropzone" id="miac2-pdf-dropzone" data-action="miac2-import-pdfs">
            <div style="font-size:24px;">📂</div>
            <div>
              <strong>Importer 1 ou plusieurs fiches PDF MIAC 2 / DIRCAM / SIA</strong>
              <div style="font-size:11.5px;color:var(--text-muted);margin-top:2px;">
                Touchez ici ou glissez-déposez vos fichiers <code>.pdf</code> (détection auto du terrain OACI, type et piste depuis le nom de fichier — ex. <code>LFMC_TACAN_RWY31.pdf</code>).
              </div>
            </div>
          </div>

          ${filteredPdfs.length ? `
            <div class="table-wrap" style="margin-top:10px;">
              <table class="data-table">
                <thead>
                  <tr>
                    <th style="width:88px;">OACI</th>
                    <th style="width:82px;">Type</th>
                    <th style="width:76px;">Piste</th>
                    <th>Fichier PDF (stocké dans IndexedDB)</th>
                    <th style="width:74px;">Taille</th>
                    <th style="width:230px;">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  ${filteredPdfs.map(pf => `
                    <tr>
                      <td>
                        <input type="text" class="cell-input mono upper" style="width:74px;min-height:28px;font-size:11.5px;font-weight:800;"
                          value="${esc(pf.icao || '')}" placeholder="LFMC"
                          data-miac2-pdf-icao="${esc(pf.id)}" title="Code OACI du terrain">
                      </td>
                      <td class="center mono" style="font-weight:700;">${esc(pf.type || 'PDF')}</td>
                      <td class="center mono">${esc(pf.rwy || '—')}</td>
                      <td style="font-weight:600;font-size:12px;">
                        📑 ${esc(pf.name)}
                        <span style="font-size:10px;color:var(--text-muted);margin-left:4px;">(${esc(pf.addedAt || '')})</span>
                      </td>
                      <td class="center mono" style="font-size:11px;color:var(--text-muted);">${formatBytes(pf.size)}</td>
                      <td>
                        <div class="flex-row" style="gap:4px;flex-wrap:nowrap;">
                          <button type="button" class="btn btn-sm btn-primary" data-action="miac2-open-pdf" data-pdf-id="${esc(pf.id)}">👁 Ouvrir PDF</button>
                          <button type="button" class="btn btn-sm btn-success" data-action="miac2-proc-from-pdf" data-pdf-id="${esc(pf.id)}" title="Créer une procédure tracée sur la carte liée à ce PDF">➕ Procédure</button>
                          <button type="button" class="btn btn-sm btn-danger" data-action="miac2-del-pdf" data-pdf-id="${esc(pf.id)}" title="Supprimer ce PDF local">🗑</button>
                        </div>
                      </td>
                    </tr>
                  `).join('')}
                </tbody>
              </table>
            </div>
          ` : `
            <div style="text-align:center;padding:12px;font-size:12px;color:var(--text-muted);">
              Aucune fiche PDF importée sur cet appareil${pdfIcaoFilter !== 'ALL' ? ' pour ' + esc(pdfIcaoFilter) : ''}.
            </div>
          `}
        </div>
      </div>
    `;
  }

  // ------------------------------------------------------------------
  // UI 2 : Interactive Procedure Creator / Editor Modal
  // ------------------------------------------------------------------
  function renderEditorModal(draft, ptsIndex) {
    const icao = norm(draft.icao);
    const allPdfs = getAllPdfs();
    const matchingPdfs = icao ? allPdfs.filter(p => norm(p.icao) === icao) : [];
    const otherPdfs = icao ? allPdfs.filter(p => norm(p.icao) !== icao) : allPdfs;

    // Live auto-computation preview of each leg's Rm / Dist from coordinates!
    let prevLL = (draft.t === 'SID' && icao && global.ProcEngine)
      ? global.ProcEngine.resolveWp(icao, icao, ptsIndex) : null;
    let totalNm = 0;

    const legRows = (draft.legs || []).map((lg, idx) => {
      const wp = norm(lg.wp);
      const ll = (wp && global.ProcEngine) ? global.ProcEngine.resolveWp(wp, icao, ptsIndex) : null;
      let autoMag = null, autoDist = null;
      if (prevLL && ll && global.ProcEngine) {
        const calc = global.ProcEngine.computeLegMagDist(prevLL[0], prevLL[1], ll[0], ll[1]);
        autoMag = calc.mag;
        autoDist = calc.dist;
      }
      const effDist = (lg.dist !== '' && lg.dist != null && Number.isFinite(Number(lg.dist))) ? Number(lg.dist) : autoDist;
      if (typeof effDist === 'number' && Number.isFinite(effDist)) totalNm += effDist;
      if (ll) prevLL = ll;

      const statusBadge = !wp
        ? ''
        : (ll
          ? `<span title="Point trouvé (${ll[0].toFixed(3)}, ${ll[1].toFixed(3)})" style="color:#15803d;font-size:11px;font-weight:800;">✓</span>`
          : `<button type="button" class="btn btn-sm" style="padding:1px 5px;font-size:10px;background:#fef2f2;color:#b91c1c;border-color:#fca5a5;" data-miac2-ed="create-pt" data-code="${esc(wp)}" title="Point inconnu : cliquer pour saisir ses coordonnées">⚠ +Coord</button>`);

      return `
        <tr>
          <td class="center mono" style="font-weight:700;width:28px;">${idx + 1}</td>
          <td style="min-width:130px;">
            <div style="display:flex;align-items:center;gap:4px;">
              <input type="text" class="cell-input mono upper" style="width:86px;min-height:30px;font-weight:800;"
                placeholder="ex: LUC" value="${esc(lg.wp)}" data-miac2-leg="${idx}.wp">
              ${statusBadge}
            </div>
          </td>
          <td style="width:66px;">
            <select class="cell-input mono" style="min-height:30px;padding:2px 4px;font-size:11.5px;" data-miac2-leg="${idx}.path">
              ${LEG_TYPES.map(lt => `<option value="${lt}" ${(lg.path || 'TF') === lt ? 'selected' : ''}>${lt}</option>`).join('')}
            </select>
          </td>
          <td style="width:68px;">
            <input type="number" inputmode="numeric" class="cell-input mono center" style="min-height:30px;"
              placeholder="${autoMag != null ? String(autoMag).padStart(3, '0') + '°' : 'auto'}"
              value="${esc(lg.mag)}" data-miac2-leg="${idx}.mag" title="Route magnétique (°) — laisser vide pour calcul auto">
          </td>
          <td style="width:74px;">
            <input type="number" inputmode="decimal" step="0.1" class="cell-input mono center" style="min-height:30px;"
              placeholder="${autoDist != null ? autoDist + '' : 'auto'}"
              value="${esc(lg.dist)}" data-miac2-leg="${idx}.dist" title="Distance (Nm) — laisser vide pour calcul auto">
          </td>
          <td style="width:78px;">
            <input type="text" class="cell-input mono center" style="min-height:30px;"
              placeholder="3000" value="${esc(lg.altMin)}" data-miac2-leg="${idx}.altMin" title="Altitude mini (ex: 3000 ou FL070)">
          </td>
          <td style="width:74px;">
            <input type="text" class="cell-input mono center" style="min-height:30px;"
              placeholder="" value="${esc(lg.altMax)}" data-miac2-leg="${idx}.altMax" title="Altitude maxi (optionnel)">
          </td>
          <td style="width:88px;">
            <input type="text" class="cell-input mono center" style="min-height:30px;"
              placeholder="-3.0° / FAF" value="${esc(lg.vert)}" data-miac2-leg="${idx}.vert">
          </td>
          <td style="width:86px;white-space:nowrap;">
            <button type="button" class="btn btn-sm" style="padding:2px 5px;" data-miac2-ed="leg-up" data-idx="${idx}" ${idx === 0 ? 'disabled' : ''}>↑</button>
            <button type="button" class="btn btn-sm" style="padding:2px 5px;" data-miac2-ed="leg-down" data-idx="${idx}" ${idx === draft.legs.length - 1 ? 'disabled' : ''}>↓</button>
            <button type="button" class="btn btn-sm btn-danger" style="padding:2px 6px;" data-miac2-ed="leg-del" data-idx="${idx}">×</button>
          </td>
        </tr>`;
    }).join('');

    const missedRows = (draft.missed || []).map((ml, idx) => {
      const wp = norm(ml.wp);
      const ll = (wp && global.ProcEngine) ? global.ProcEngine.resolveWp(wp, icao, ptsIndex) : null;
      return `
        <tr>
          <td class="center mono">${idx + 1}</td>
          <td>
            <div style="display:flex;align-items:center;gap:4px;">
              <input type="text" class="cell-input mono upper" style="width:90px;min-height:28px;font-weight:800;"
                placeholder="ex: LUC" value="${esc(ml.wp)}" data-miac2-api="${idx}.wp">
              ${wp ? (ll ? `<span style="color:#15803d;font-weight:800;">✓</span>` : `<button type="button" class="btn btn-sm" style="padding:1px 5px;font-size:10px;background:#fef2f2;color:#b91c1c;" data-miac2-ed="create-pt" data-code="${esc(wp)}">⚠ +Coord</button>`) : ''}
            </div>
          </td>
          <td><input type="number" class="cell-input mono center" style="width:64px;min-height:28px;" placeholder="Rm°" value="${esc(ml.mag)}" data-miac2-api="${idx}.mag"></td>
          <td><input type="number" step="0.1" class="cell-input mono center" style="width:68px;min-height:28px;" placeholder="Nm" value="${esc(ml.dist)}" data-miac2-api="${idx}.dist"></td>
          <td><input type="text" class="cell-input mono center" style="width:82px;min-height:28px;" placeholder="+3500" value="${esc(ml.altMin)}" data-miac2-api="${idx}.altMin"></td>
          <td class="center"><button type="button" class="btn btn-sm btn-danger" style="padding:2px 6px;" data-miac2-ed="api-del" data-idx="${idx}">×</button></td>
        </tr>`;
    }).join('');

    return `
      <div class="modal-backdrop">
        <div class="modal-box" style="max-width:860px;max-height:92vh;overflow:auto;">
          <div class="modal-hdr">
            <div>
              <h3 style="margin:0;">🎖 ${draft.id ? 'Modifier' : 'Créer'} une procédure MIAC 2 / Locale</h3>
              <div style="font-size:11.5px;color:var(--text-muted);margin-top:2px;">
                Protégée en Couche 2 (jamais effacée par les mises à jour AIRAC) • Calcul auto Rm° &amp; Dist Nm si coordonnées connues
              </div>
            </div>
            <button type="button" class="btn btn-sm" data-action="close-modal">✕</button>
          </div>

          <div class="miac2-form-grid">
            <div>
              <label class="miac2-lbl">Terrain OACI *</label>
              <input type="text" class="cell-input mono upper" style="font-weight:800;" placeholder="LFMC"
                value="${esc(draft.icao)}" data-miac2-field="icao">
            </div>
            <div>
              <label class="miac2-lbl">Type *</label>
              <select class="cell-input" data-miac2-field="t">
                ${PROC_TYPES.map(pt => `<option value="${pt.val}" ${draft.t === pt.val ? 'selected' : ''}>${esc(pt.label)}</option>`).join('')}
              </select>
            </div>
            <div style="grid-column:span 2;">
              <label class="miac2-lbl">Nom de la procédure *</label>
              <input type="text" class="cell-input" placeholder="ex: TACAN RWY 31 ou RNP Z RWY 31"
                value="${esc(draft.n)}" data-miac2-field="n">
            </div>
            <div>
              <label class="miac2-lbl">Piste (optionnel)</label>
              <input type="text" class="cell-input mono upper" placeholder="RWY 31"
                value="${esc(draft.r)}" data-miac2-field="r">
            </div>
            <div style="grid-column:span 2;">
              <label class="miac2-lbl">Fiche PDF MIAC 2 locale associée (100 % hors-ligne)</label>
              <div style="display:flex;gap:6px;">
                <select class="cell-input" style="flex:1;" data-miac2-field="pdfId">
                  <option value="">Aucune fiche PDF associée</option>
                  ${matchingPdfs.length ? `<optgroup label="PDF ${esc(icao)} (${matchingPdfs.length})">
                    ${matchingPdfs.map(p => `<option value="${esc(p.id)}" ${draft.pdfId === p.id ? 'selected' : ''}>📑 ${esc(p.name)}</option>`).join('')}
                  </optgroup>` : ''}
                  ${otherPdfs.length ? `<optgroup label="Autres PDF locaux (${otherPdfs.length})">
                    ${otherPdfs.map(p => `<option value="${esc(p.id)}" ${draft.pdfId === p.id ? 'selected' : ''}>${p.icao ? '[' + esc(p.icao) + '] ' : ''}${esc(p.name)}</option>`).join('')}
                  </optgroup>` : ''}
                </select>
                <button type="button" class="btn btn-sm btn-success" data-miac2-ed="attach-new-pdf" title="Importer un PDF MIAC 2 maintenant et l'associer">📂 +PDF</button>
              </div>
            </div>
            <div>
              <label class="miac2-lbl">Notes / Minima / Fréq.</label>
              <input type="text" class="cell-input" placeholder="ex: CH 58X · MDA 950ft"
                value="${esc(draft.notes)}" data-miac2-field="notes">
            </div>
          </div>

          <!-- WAYPOINTS / SEGMENTS TABLE -->
          <div style="margin-top:12px;">
            <div class="flex-between" style="margin-bottom:6px;">
              <strong style="font-size:12.5px;">Segments / Points de la procédure (${draft.legs.length})</strong>
              <div class="flex-row" style="gap:6px;">
                <span class="pill pill-info">Longueur estimée : <strong>${(Math.round(totalNm * 10) / 10)} Nm</strong></span>
                <button type="button" class="btn btn-sm btn-primary" data-miac2-ed="leg-add">+ Ajouter un point</button>
              </div>
            </div>
            <div class="table-wrap" style="border:1px solid var(--border);border-radius:8px;max-height:270px;overflow:auto;">
              <table class="proc-legs-table">
                <thead>
                  <tr>
                    <th>#</th>
                    <th>Point (code) *</th>
                    <th>Leg</th>
                    <th>Rm°</th>
                    <th>Dist Nm</th>
                    <th>Alt min</th>
                    <th>Alt max</th>
                    <th>Pente / Rmk</th>
                    <th>Ordre</th>
                  </tr>
                </thead>
                <tbody>
                  ${legRows}
                </tbody>
              </table>
            </div>
            <div style="font-size:11px;color:var(--text-muted);margin-top:4px;">
              Astuce : laissez <b>Rm°</b> et <b>Dist Nm</b> vides pour un calcul automatique depuis les coordonnées. Si un point affiche <b>⚠ +Coord</b>, cliquez dessus pour le créer en Couche Locale (DMS ou décimal).
            </div>
          </div>

          <!-- MISSED APPROACH (API) -->
          <div style="margin-top:12px;padding:8px 10px;border-radius:8px;border:1px dashed #db2777;background:rgba(219,39,119,.04);">
            <div class="flex-between" style="margin-bottom:6px;">
              <strong style="font-size:12px;color:#be185d;">↩ Procédure d'interruption d'approche / Remise de gaz (API — optionnel)</strong>
              <button type="button" class="btn btn-sm" data-miac2-ed="api-add">+ Point API</button>
            </div>
            ${draft.missed && draft.missed.length ? `
              <table class="proc-legs-table">
                <thead>
                  <tr><th>#</th><th>Point API</th><th>Rm°</th><th>Dist Nm</th><th>Alt min</th><th></th></tr>
                </thead>
                <tbody>${missedRows}</tbody>
              </table>
            ` : `<div style="font-size:11.5px;color:var(--text-muted);">Aucun point d'API saisi (optionnel — tracé en rose pointillé sur la carte et la fiche).</div>`}
          </div>

          <div class="flex-between" style="margin-top:14px;">
            <button type="button" class="btn" data-action="close-modal">Annuler</button>
            <button type="button" class="btn btn-primary" data-miac2-ed="save-proc" style="min-width:210px;">💾 Enregistrer la procédure MIAC 2</button>
          </div>
        </div>
      </div>
    `;
  }

  // Standalone Offline PDF Viewer Modal (for opening any local MIAC 2 PDF directly)
  async function openLocalPdfViewer(pdfId) {
    const meta = getPdfMeta(pdfId);
    const url = await getPdfBlobUrl(pdfId);
    if (!url || !meta) {
      alert('Fichier PDF introuvable dans la mémoire locale (IndexedDB). Réimportez-le dans l’onglet MIAC 2.');
      return;
    }

    let overlay = document.getElementById('miac2-pdf-overlay');
    if (!overlay) {
      overlay = document.createElement('div');
      overlay.id = 'miac2-pdf-overlay';
      overlay.className = 'plate-overlay';
      document.body.appendChild(overlay);
    }

    overlay.innerHTML = `
      <div class="plate-box" style="height:92vh;max-width:1040px;">
        <div class="plate-hdr">
          <div>
            <div class="plate-title-row">
              <span class="plate-badge" style="background:#b45309;">🎖 MIAC 2 LOCAL</span>
              <strong>${esc(meta.icao ? meta.icao + ' — ' : '')}${esc(meta.name)}</strong>
              ${meta.rwy ? `<span class="plate-rwy">${esc(meta.rwy)}</span>` : ''}
            </div>
            <div class="plate-sub">Stockage 100 % hors-ligne (IndexedDB) • ${formatBytes(meta.size)}</div>
          </div>
          <div class="flex-row" style="gap:6px;">
            <a href="${url}" target="_blank" rel="noopener" class="btn btn-sm btn-primary">↗ Plein écran / iPad</a>
            <a href="${url}" download="${esc(meta.name)}" class="btn btn-sm btn-success">⬇ Télécharger</a>
            <button type="button" class="btn btn-sm" style="background:#dc2626;color:#fff;border-color:#dc2626;" data-pdf-close="1">✕ Fermer</button>
          </div>
        </div>
        <div class="plate-body" style="padding:0;display:flex;flex-direction:column;">
          <iframe src="${url}" title="${esc(meta.name)}" class="miac2-pdf-frame"></iframe>
        </div>
      </div>
    `;
    overlay.classList.remove('hidden');
    overlay.onclick = e => {
      if (e.target === overlay || e.target.closest('[data-pdf-close]')) {
        overlay.classList.add('hidden');
        overlay.innerHTML = '';
      }
    };
  }

  global.Miac2Manager = {
    PROC_TYPES,
    LEG_TYPES,
    init,
    loadPdfIndexSync,
    parsePdfFilename,
    importPdfFiles,
    getPdfBlobUrl,
    updatePdfMeta,
    deletePdf,
    getAllPdfs,
    getPdfMeta,
    getPdfsForIcao,
    createEmptyDraft,
    procToDraft,
    draftToProc,
    exportProcsJson,
    parseImportedJson,
    renderManagerView,
    renderEditorModal,
    openLocalPdfViewer
  };
})(window);
