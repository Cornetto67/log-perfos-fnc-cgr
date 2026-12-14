/* ==========================================================================
   airac.js — Gestionnaire Base Aéronautique 2 Couches (AIRAC SIA + Local/Mil)
   Option A: Import direct XML_SIA / AIXM 4.5 / CSV sur iPad (hors-ligne)
   Option B: Sync 1-clic depuis GitHub Pages (data/airac_points.json & meta)
   Stockage persistant IndexedDB (capacité >50 Mo sur iPad Safari)
   ========================================================================== */

(function (global) {
  'use strict';

  const IDB_NAME = 'log_perfos_airac_db';
  const IDB_STORE = 'layers';
  const IDB_VER = 1;

  // ------------------------------------------------------------------
  // IndexedDB helpers (async, safe fallback if unavailable)
  // ------------------------------------------------------------------
  function openIdb() {
    return new Promise((resolve, reject) => {
      if (!global.indexedDB) { reject(new Error('No IndexedDB')); return; }
      const req = indexedDB.open(IDB_NAME, IDB_VER);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(IDB_STORE)) db.createObjectStore(IDB_STORE);
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }

  async function idbGet(key) {
    try {
      const db = await openIdb();
      return await new Promise((resolve, reject) => {
        const tx = db.transaction(IDB_STORE, 'readonly');
        const req = tx.objectStore(IDB_STORE).get(key);
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      });
    } catch (e) { return null; }
  }

  async function idbSet(key, val) {
    try {
      const db = await openIdb();
      return await new Promise((resolve, reject) => {
        const tx = db.transaction(IDB_STORE, 'readwrite');
        tx.objectStore(IDB_STORE).put(val, key);
        tx.oncomplete = () => resolve(true);
        tx.onerror = () => reject(tx.error);
      });
    } catch (e) { return false; }
  }

  async function idbDelete(key) {
    try {
      const db = await openIdb();
      return await new Promise((resolve, reject) => {
        const tx = db.transaction(IDB_STORE, 'readwrite');
        tx.objectStore(IDB_STORE).delete(key);
        tx.oncomplete = () => resolve(true);
        tx.onerror = () => reject(tx.error);
      });
    } catch (e) { return false; }
  }

  // ------------------------------------------------------------------
  // AIRAC 28-day cycle math (Reference: AIRAC 2501 = 2025-01-23)
  // ------------------------------------------------------------------
  const REF_EPOCH = Date.UTC(2025, 0, 23); // 23 Jan 2025 (AIRAC 2501)
  const CYCLE_MS = 28 * 86400 * 1000;

  function getCurrentAiracCycle(nowDate) {
    const now = (nowDate instanceof Date ? nowDate : new Date()).getTime();
    const n = Math.floor((now - REF_EPOCH) / CYCLE_MS);
    const startMs = REF_EPOCH + n * CYCLE_MS;
    const endMs = startMs + CYCLE_MS - 86400 * 1000;
    const startD = new Date(startMs);
    const endD = new Date(endMs);
    const yr = startD.getUTCFullYear();
    const jan1 = Date.UTC(yr, 0, 1);
    // Count how many cycles started in this year up to startMs
    const firstOfYear = startMs - Math.floor((startMs - jan1) / CYCLE_MS) * CYCLE_MS;
    const seq = Math.round((startMs - firstOfYear) / CYCLE_MS) + 1;
    const id = String(yr).slice(-2) + String(seq).padStart(2, '0');
    return {
      id,
      validFrom: startD.toISOString().slice(0, 10),
      validUntil: endD.toISOString().slice(0, 10)
    };
  }

  function evaluateMetaStatus(meta) {
    const cur = getCurrentAiracCycle();
    if (!meta || !meta.validUntil) {
      return { state: 'legacy', label: `Base Excel (2025-01) • Cycle actuel ${cur.id}`, currentCycle: cur };
    }
    const today = new Date().toISOString().slice(0, 10);
    if (today <= meta.validUntil) {
      return { state: 'ok', label: `AIRAC ${meta.cycle || cur.id} • Valide jusqu'au ${meta.validUntil}`, currentCycle: cur };
    }
    return { state: 'expired', label: `AIRAC ${meta.cycle || '?'} expiré (${meta.validUntil}) → Cycle ${cur.id}`, currentCycle: cur };
  }

  // ------------------------------------------------------------------
  // 2-Layer Merge: Layer 2 (Local/Military/User) ALWAYS overrides Layer 1 (AIRAC)
  // Point tuple format: [code, desc, type, lat, lon, alt, dec, freq, dme, baliseType, layerTag]
  // ------------------------------------------------------------------
  function mergeLayers(airacList, localList) {
    const map = Object.create(null);
    const out = [];
    // First index Local/Military layer (highest priority!)
    (localList || []).forEach(p => {
      if (!p || !p[0]) return;
      const k = String(p[0]).trim().toUpperCase();
      const rec = p.slice(0, 10);
      rec[10] = 'LOCAL';
      map[k] = rec;
      out.push(rec);
    });
    // Then add AIRAC civil layer (only if code not overridden by Local layer)
    (airacList || []).forEach(p => {
      if (!p || !p[0]) return;
      const k = String(p[0]).trim().toUpperCase();
      if (!map[k]) {
        const rec = p.slice(0, 10);
        rec[10] = 'AIRAC';
        map[k] = rec;
        out.push(rec);
      }
    });
    return out;
  }

  // Compute diff between old AIRAC list and new AIRAC list + check impact on saved routes
  function computeDiffAndRouteImpact(oldList, newList, routes, activeStages) {
    const oldMap = Object.create(null);
    (oldList || []).forEach(p => { if (p && p[0]) oldMap[String(p[0]).toUpperCase()] = p; });
    const newMap = Object.create(null);
    (newList || []).forEach(p => { if (p && p[0]) newMap[String(p[0]).toUpperCase()] = p; });

    let added = 0, modified = 0, removed = 0;
    const removedCodes = new Set();

    Object.keys(newMap).forEach(k => {
      if (!oldMap[k]) added++;
      else {
        const a = oldMap[k], b = newMap[k];
        if (Math.abs((a[3] || 0) - (b[3] || 0)) > 0.0002 || Math.abs((a[4] || 0) - (b[4] || 0)) > 0.0002 || a[7] !== b[7] || a[5] !== b[5]) {
          modified++;
        }
      }
    });
    Object.keys(oldMap).forEach(k => {
      if (!newMap[k]) {
        removed++;
        removedCodes.add(k);
      }
    });

    const impactedRoutes = [];
    (routes || []).forEach(r => {
      const missing = [];
      (r.pts || []).concat(r.dgmtPts || []).forEach(c => {
        const u = (c || '').trim().toUpperCase();
        if (u && removedCodes.has(u) && !missing.includes(u)) missing.push(u);
      });
      if (missing.length) impactedRoutes.push({ name: r.name, missing });
    });

    (activeStages || []).forEach(st => {
      const missing = [];
      st.codes.forEach(c => {
        const u = (c || '').trim().toUpperCase();
        if (u && removedCodes.has(u) && !missing.includes(u)) missing.push(u);
      });
      if (missing.length) impactedRoutes.push({ name: st.name, missing });
    });

    return { added, modified, removed, totalNew: Object.keys(newMap).length, impactedRoutes };
  }

  // ------------------------------------------------------------------
  // Option A: Browser-Side Parser for Official SIA XML_SIA & AIXM 4.5
  // ------------------------------------------------------------------
  function parseCoordAttr(txt) {
    if (txt == null) return null;
    const s = String(txt).trim().toUpperCase().replace(',', '.');
    if (!s) return null;
    const num = Number(s);
    if (!isNaN(num)) return Math.round(num * 100000) / 100000;
    // AIXM format e.g. 432305N or 432305.20N or 0062313E
    const m = s.match(/^(\d{2,3})(\d{2})(\d{2}(?:\.\d+)?)([NSEW])$/);
    if (!m) return null;
    let val = parseInt(m[1], 10) + parseInt(m[2], 10) / 60 + parseFloat(m[3]) / 3600;
    if (m[4] === 'S' || m[4] === 'W') val = -val;
    return Math.round(val * 100000) / 100000;
  }

  function childText(el, tag) {
    const n = el.getElementsByTagName(tag)[0];
    return n ? n.textContent.trim() : '';
  }

  function parseSiaOrAixmXml(xmlText) {
    const parser = new DOMParser();
    const doc = parser.parseFromString(xmlText, 'application/xml');
    if (doc.querySelector('parsererror')) {
      throw new Error('Fichier XML invalide ou corrompu');
    }

    const wmm = global.WMM2025 ? global.WMM2025.declination : (lat, lon) => 2.0;
    const byCode = Object.create(null);

    function addPt(code, desc, type, lat, lon, alt, dec, freq, dme, btype) {
      if (!code || lat == null || lon == null || isNaN(lat) || isNaN(lon)) return;
      const k = code.trim().toUpperCase();
      if (!k) return;
      const d = (dec != null && !isNaN(dec)) ? Math.round(dec * 100) / 100 : wmm(lat, lon);
      const a = (alt != null && !isNaN(alt)) ? Math.round(alt) : null;
      // Prefer AD / Balise over RNAV if same code
      const existing = byCode[k];
      if (!existing || (existing[2] === 'RNAV' && type !== 'RNAV')) {
        byCode[k] = [k, desc || '', type || 'RNAV', lat, lon, a, d, freq || '', dme || '', btype || ''];
      }
    }

    // Detect XML_SIA vs AIXM 4.5
    const isXmlSia = doc.getElementsByTagName('SiaExport').length > 0 || doc.getElementsByTagName('Aerodrome').length > 0;
    let cycleDate = '';

    if (isXmlSia) {
      const sit = doc.getElementsByTagName('Situation')[0];
      if (sit) cycleDate = (sit.getAttribute('effDate') || '').slice(0, 10);

      // 1. Aerodromes & Helistations
      Array.from(doc.getElementsByTagName('Aerodrome')).forEach(el => {
        const code = childText(el, 'AdCode');
        const name = childText(el, 'AdNomComplet') || childText(el, 'AdNomCarto');
        const stat = childText(el, 'AdStatut');
        const lat = parseCoordAttr(childText(el, 'ArpLat'));
        const lon = parseCoordAttr(childText(el, 'ArpLong'));
        const altRaw = parseFloat(childText(el, 'AdRefAltFt'));
        const decRaw = parseFloat(childText(el, 'AdMagVar'));
        const type = stat.toUpperCase().includes('HELI') ? 'HP' : 'AD';
        addPt(code, name, type, lat, lon, isNaN(altRaw) ? null : altRaw, isNaN(decRaw) ? null : decRaw, '', '', '');
      });

      // 2. Navaids (VOR, DME, NDB, TACAN)
      Array.from(doc.getElementsByTagName('NavAid')).forEach(el => {
        const code = childText(el, 'Ident');
        const name = childText(el, 'Nom') || childText(el, 'Station');
        const btype = childText(el, 'Type') || 'VOR';
        const lat = parseCoordAttr(childText(el, 'Latitude'));
        const lon = parseCoordAttr(childText(el, 'Longitude'));
        const altRaw = parseFloat(childText(el, 'AltitudeFt'));
        const decRaw = parseFloat(childText(el, 'Declinaison'));
        const freq = childText(el, 'Frequence');
        const dme = childText(el, 'CanalDme') || childText(el, 'Canal');
        addPt(code, name, 'Balise', lat, lon, isNaN(altRaw) ? null : altRaw, isNaN(decRaw) ? null : decRaw, freq, dme, btype);
      });

      // 3. NavFix (RNAV waypoints & reporting points)
      Array.from(doc.getElementsByTagName('NavFix')).forEach(el => {
        const code = childText(el, 'Ident');
        const name = childText(el, 'Nom') || '';
        const lat = parseCoordAttr(childText(el, 'Latitude'));
        const lon = parseCoordAttr(childText(el, 'Longitude'));
        addPt(code, name, 'RNAV', lat, lon, null, null, '', '', '');
      });
    } else {
      // AIXM 4.5 format (Ahp, Vor, Dme, Ndb, Tcn, Dpn)
      const root = doc.documentElement;
      if (root) cycleDate = (root.getAttribute('effective') || root.getAttribute('created') || '').slice(0, 10);

      Array.from(doc.getElementsByTagName('Ahp')).forEach(el => {
        const code = childText(el, 'codeId');
        const name = childText(el, 'txtName');
        const tp = childText(el, 'codeType');
        const lat = parseCoordAttr(childText(el, 'geoLat'));
        const lon = parseCoordAttr(childText(el, 'geoLong'));
        const altRaw = parseFloat(childText(el, 'valElev'));
        const uom = childText(el, 'uomDistVer').toUpperCase();
        const altFt = isNaN(altRaw) ? null : (uom === 'M' ? altRaw * 3.28084 : altRaw);
        const decRaw = parseFloat(childText(el, 'valMagVar'));
        addPt(code, name, tp === 'HP' ? 'HP' : 'AD', lat, lon, altFt, isNaN(decRaw) ? null : decRaw, '', '', '');
      });

      [['Vor', 'VOR'], ['Dme', 'DME'], ['Ndb', 'NDB'], ['Tcn', 'TACAN']].forEach(([tag, btype]) => {
        Array.from(doc.getElementsByTagName(tag)).forEach(el => {
          const code = childText(el, 'codeId');
          const name = childText(el, 'txtName');
          const lat = parseCoordAttr(childText(el, 'geoLat'));
          const lon = parseCoordAttr(childText(el, 'geoLong'));
          const freq = childText(el, 'valFreq');
          const dme = childText(el, 'codeChannel');
          const decRaw = parseFloat(childText(el, 'valMagVar'));
          addPt(code, name, 'Balise', lat, lon, null, isNaN(decRaw) ? null : decRaw, freq, dme, btype);
        });
      });

      Array.from(doc.getElementsByTagName('Dpn')).forEach(el => {
        const code = childText(el, 'codeId');
        const name = childText(el, 'txtName');
        const lat = parseCoordAttr(childText(el, 'geoLat'));
        const lon = parseCoordAttr(childText(el, 'geoLong'));
        addPt(code, name, 'RNAV', lat, lon, null, null, '', '', '');
      });
    }

    const points = Object.values(byCode);
    const cur = getCurrentAiracCycle(cycleDate ? new Date(cycleDate) : new Date());
    const meta = {
      source: isXmlSia ? 'XML_SIA (import local)' : 'AIXM 4.5 (import local)',
      cycle: cur.id,
      validFrom: cycleDate || cur.validFrom,
      validUntil: cur.validUntil,
      updatedAt: new Date().toISOString().slice(0, 10),
      count: points.length
    };
    return { points, meta };
  }

  // ------------------------------------------------------------------
  // Option B: 1-Click Fetch from GitHub Pages (data/airac_meta.json & airac_points.json)
  // ------------------------------------------------------------------
  async function fetchRemoteAirac() {
    const bust = '?t=' + Date.now();
    const metaRes = await fetch('./data/airac_meta.json' + bust, { cache: 'no-store' });
    if (!metaRes.ok) throw new Error('Métadonnées AIRAC distantes indisponibles (HTTP ' + metaRes.status + ')');
    const meta = await metaRes.json();

    const ptsRes = await fetch('./data/airac_points.json' + bust, { cache: 'no-store' });
    if (!ptsRes.ok) throw new Error('Base AIRAC distante indisponible (HTTP ' + ptsRes.status + ')');
    const points = await ptsRes.json();
    if (!Array.isArray(points) || points.length < 100) {
      throw new Error('Fichier airac_points.json vide ou incomplet');
    }
    let procedures = null;
    try {
      const pRes = await fetch('./data/procedures.json' + bust, { cache: 'no-store' });
      if (pRes.ok) {
        const parsed = await pRes.json();
        if (parsed && parsed.ads) procedures = parsed;
      }
    } catch (e) { /* optional procedures sync */ }
    return { meta, points, procedures };
  }

  global.AiracEngine = {
    idbGet,
    idbSet,
    idbDelete,
    getCurrentAiracCycle,
    evaluateMetaStatus,
    mergeLayers,
    computeDiffAndRouteImpact,
    parseSiaOrAixmXml,
    fetchRemoteAirac
  };
})(window);
