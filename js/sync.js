/* ==========================================================================
   sync.js — Synchronisation Cloud 2 Niveaux via GitHub Gist Secret (0 €)
     1. Base Commune Escadrille (Trajets + Flotte Fennec + Points locaux) :
        • Lecture sans compte / sans token pour tous les potes (1 tap + auto Wi-Fi)
        • Publication < 1 s via token GitHub (droit 'gist' uniquement)
     2. Mon Vol en Cours (Étape 1/2, Perfos, Cartons, FPL) :
        • 2e Gist strictement perso (auto-créé / auto-découvert) pour PC ↔ iPad
        • Jamais visible par les autres pilotes !
   ========================================================================== */

(function (global) {
  'use strict';

  const DEFAULT_SHARED_GIST_ID = '1bdd5708054199e0b89856199c6d8cc9';
  const SHARED_FILENAME = 'efb_fennec_shared_db.json';
  const FLIGHT_FILENAME = 'efb_fennec_my_flight.json';
  const CFG_KEY = 'log_perfos_fennec_sync_cfg_v1';

  function loadConfig() {
    const def = {
      sharedGistId: DEFAULT_SHARED_GIST_ID,
      token: '',
      personalGistId: '',
      autoPullShared: true,
      lastSharedAt: '',
      lastSharedVersion: 0,
      lastCheckedMs: 0,
      lastFlightAt: '',
      ghUser: ''
    };
    try {
      const raw = localStorage.getItem(CFG_KEY);
      if (raw) return Object.assign(def, JSON.parse(raw));
    } catch (e) { /* ignore */ }
    return def;
  }

  function saveConfig(cfg) {
    try { localStorage.setItem(CFG_KEY, JSON.stringify(cfg)); } catch (e) { /* ignore */ }
  }

  // Detect #sync_token=... pairing hash on startup (PC -> iPad zero-typing setup!)
  function consumePairingHash() {
    try {
      const h = location.hash || '';
      const m = h.match(/sync_token=([^&]+)/);
      if (m && m[1]) {
        const tok = decodeURIComponent(m[1]).trim();
        if (tok.length >= 10) {
          const cfg = loadConfig();
          cfg.token = tok;
          const mGist = h.match(/shared_gist=([a-f0-9]+)/i);
          if (mGist && mGist[1]) cfg.sharedGistId = mGist[1];
          saveConfig(cfg);
          // Immediately strip token from address bar & history
          history.replaceState(null, '', location.pathname + location.search);
          return true;
        }
      }
    } catch (e) { /* ignore */ }
    return false;
  }

  function buildPairingUrl() {
    const cfg = loadConfig();
    if (!cfg.token) return '';
    const base = (location.protocol === 'https:' || location.protocol === 'http:')
      ? (location.origin + location.pathname)
      : 'https://cornetto67.github.io/log-perfos-fnc-cgr/';
    return `${base}#sync_token=${encodeURIComponent(cfg.token)}`;
  }

  function ghHeaders(token) {
    const h = {
      'Accept': 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28'
    };
    if (token) h['Authorization'] = `Bearer ${token}`;
    return h;
  }

  async function readGistFileJson(gistId, filename, token) {
    const res = await fetch(`https://api.github.com/gists/${encodeURIComponent(gistId)}`, {
      method: 'GET',
      headers: ghHeaders(token),
      cache: 'no-store'
    });
    if (!res.ok) {
      if (res.status === 404) throw new Error('Gist introuvable (vérifiez l’ID ou le token)');
      if (res.status === 401 || res.status === 403) throw new Error('Accès refusé ou limite GitHub atteinte (ajoutez un token gist)');
      throw new Error(`Erreur GitHub HTTP ${res.status}`);
    }
    const data = await res.json();
    const fobj = data.files && data.files[filename];
    if (!fobj) throw new Error(`Fichier ${filename} absent du Gist`);

    let txt = fobj.content || '';
    if (fobj.truncated && fobj.raw_url) {
      const r2 = await fetch(fobj.raw_url, { cache: 'no-store' });
      if (!r2.ok) throw new Error(`Erreur téléchargement raw_url (${r2.status})`);
      txt = await r2.text();
    }
    return { parsed: JSON.parse(txt), gistUpdatedAt: data.updated_at || '', owner: (data.owner && data.owner.login) || '' };
  }

  // ---- Smart Non-Destructive Merge (preserves friends' own local routes/points/MIAC2!) ----
  function mergeSharedIntoDb(db, remote, mode = 'merge') {
    const stats = { routesAdded: 0, routesUpdated: 0, fleetUpdated: 0, localAdded: 0, miac2Added: 0 };
    if (!Array.isArray(db.miac2Procs)) db.miac2Procs = [];

    if (mode === 'replace') {
      if (Array.isArray(remote.routes)) {
        db.routes = remote.routes;
        stats.routesUpdated = remote.routes.length;
      }
      if (Array.isArray(remote.fleet) && remote.fleet.length) {
        db.fleet = remote.fleet;
        stats.fleetUpdated = remote.fleet.length;
      }
      if (Array.isArray(remote.aircraft) && remote.aircraft.length) {
        const fnc = remote.aircraft.filter(a => a && a.name && a.name.toUpperCase().includes('FENNEC'));
        if (fnc.length) db.aircraft = fnc;
      }
      if (Array.isArray(remote.localLayer)) {
        db.localLayer = remote.localLayer;
        stats.localAdded = remote.localLayer.length;
      }
      if (Array.isArray(remote.miac2Procs)) {
        const pdfByProc = new Map(db.miac2Procs.filter(p => p && p.id && p.pdfId).map(p => [p.id, p.pdfId]));
        db.miac2Procs = remote.miac2Procs.map(rp => Object.assign({}, rp, pdfByProc.has(rp.id) ? { pdfId: pdfByProc.get(rp.id) } : {}));
        stats.miac2Added = db.miac2Procs.length;
      }
      return stats;
    }

    // 1. Merge Routes by case-insensitive name (shared updates existing or prepends new; local-only kept!)
    if (Array.isArray(remote.routes)) {
      const idxMap = new Map();
      db.routes.forEach((r, i) => {
        if (r && r.name) idxMap.set(String(r.name).trim().toLowerCase(), i);
      });
      remote.routes.forEach(rr => {
        if (!rr || !rr.name || !Array.isArray(rr.pts)) return;
        const k = String(rr.name).trim().toLowerCase();
        if (idxMap.has(k)) {
          db.routes[idxMap.get(k)] = rr;
          stats.routesUpdated++;
        } else {
          db.routes.push(rr);
          idxMap.set(k, db.routes.length - 1);
          stats.routesAdded++;
        }
      });
    }

    // 2. Merge Fennec Fleet by tail number or imm (always takes latest official weighing mass/CG!)
    if (Array.isArray(remote.fleet) && remote.fleet.length) {
      remote.fleet.forEach(rf => {
        if (!rf || (!rf.num && !rf.imm)) return;
        const idx = db.fleet.findIndex(lf =>
          (rf.num && String(lf.num) === String(rf.num)) ||
          (rf.imm && String(lf.imm).toUpperCase() === String(rf.imm).toUpperCase())
        );
        if (idx >= 0) {
          db.fleet[idx] = Object.assign({}, db.fleet[idx], rf);
        } else {
          db.fleet.push(rf);
        }
        stats.fleetUpdated++;
      });
    }

    // 3. Merge Fennec Aircraft configs
    if (Array.isArray(remote.aircraft) && remote.aircraft.length) {
      remote.aircraft.forEach(ra => {
        if (!ra || !ra.name || !ra.name.toUpperCase().includes('FENNEC')) return;
        const idx = db.aircraft.findIndex(la => la.name === ra.name);
        if (idx >= 0) db.aircraft[idx] = ra;
        else db.aircraft.push(ra);
      });
    }

    // 4. Merge Local / Military points by uppercase code (preserves pilot's own local points!)
    if (Array.isArray(remote.localLayer)) {
      const locMap = new Map();
      db.localLayer.forEach((p, i) => {
        if (p && p[0]) locMap.set(String(p[0]).toUpperCase(), i);
      });
      remote.localLayer.forEach(rp => {
        if (!rp || !rp[0]) return;
        const code = String(rp[0]).toUpperCase();
        if (locMap.has(code)) {
          db.localLayer[locMap.get(code)] = rp;
        } else {
          db.localLayer.push(rp);
          locMap.set(code, db.localLayer.length - 1);
          stats.localAdded++;
        }
      });
    }

    // 5. Merge MIAC 2 / Military custom procedure definitions (NEVER PDF binaries; preserves local pdfId!)
    if (Array.isArray(remote.miac2Procs)) {
      const mMap = new Map();
      db.miac2Procs.forEach((p, i) => {
        if (p && p.id) mMap.set(p.id, i);
      });
      remote.miac2Procs.forEach(rp => {
        if (!rp || !rp.id || !rp.icao) return;
        const cleanRp = Object.assign({}, rp);
        delete cleanRp.pdfId;
        if (mMap.has(rp.id)) {
          const idx = mMap.get(rp.id);
          const localPdfId = db.miac2Procs[idx] && db.miac2Procs[idx].pdfId;
          db.miac2Procs[idx] = Object.assign({}, cleanRp, localPdfId ? { pdfId: localPdfId } : {});
        } else {
          db.miac2Procs.push(cleanRp);
          mMap.set(rp.id, db.miac2Procs.length - 1);
          stats.miac2Added++;
        }
      });
    }

    return stats;
  }

  // ---- 1. SHARED SQUADRON DB: PULL (no token required!) ----
  async function pullSharedDb(db, mode = 'merge') {
    const cfg = loadConfig();
    const gid = (cfg.sharedGistId || DEFAULT_SHARED_GIST_ID).trim();
    const { parsed, gistUpdatedAt } = await readGistFileJson(gid, SHARED_FILENAME, cfg.token || '');
    const stats = mergeSharedIntoDb(db, parsed, mode);

    cfg.lastSharedAt = parsed.updatedAt || gistUpdatedAt || new Date().toISOString();
    cfg.lastSharedVersion = parsed.version || (cfg.lastSharedVersion + 1);
    cfg.lastCheckedMs = Date.now();
    saveConfig(cfg);

    return {
      version: cfg.lastSharedVersion,
      updatedAt: cfg.lastSharedAt,
      updatedBy: parsed.updatedBy || '',
      counts: {
        routes: (parsed.routes || []).length,
        fleet: (parsed.fleet || []).length,
        local: (parsed.localLayer || []).length,
        miac2: (parsed.miac2Procs || []).length
      },
      stats
    };
  }

  // Silent startup check (throttled every 10 min, never blocks offline flight!)
  async function checkSharedUpdateSilent(db) {
    if (!navigator.onLine) return null;
    const cfg = loadConfig();
    if (!cfg.autoPullShared) return null;
    if (Date.now() - (cfg.lastCheckedMs || 0) < 10 * 60 * 1000) return null;

    try {
      const gid = (cfg.sharedGistId || DEFAULT_SHARED_GIST_ID).trim();
      const { parsed, gistUpdatedAt } = await readGistFileJson(gid, SHARED_FILENAME, cfg.token || '');
      cfg.lastCheckedMs = Date.now();
      const remoteAt = parsed.updatedAt || gistUpdatedAt || '';
      const remoteVer = Number(parsed.version || 0);
      const isNewer = (remoteVer > (cfg.lastSharedVersion || 0)) || (remoteAt && remoteAt > (cfg.lastSharedAt || ''));

      if (isNewer) {
        const stats = mergeSharedIntoDb(db, parsed, 'merge');
        cfg.lastSharedAt = remoteAt || new Date().toISOString();
        cfg.lastSharedVersion = remoteVer || (cfg.lastSharedVersion + 1);
        saveConfig(cfg);
        return { updated: true, version: cfg.lastSharedVersion, stats, counts: { routes: (parsed.routes || []).length, fleet: (parsed.fleet || []).length } };
      }
      saveConfig(cfg);
      return { updated: false };
    } catch (e) {
      return null;
    }
  }

  // ---- 2. SHARED SQUADRON DB: PUBLISH (requires GitHub 'gist' token) ----
  async function pushSharedDb(db) {
    const cfg = loadConfig();
    if (!cfg.token) throw new Error('Token GitHub requis pour publier vers la base commune.');
    const gid = (cfg.sharedGistId || DEFAULT_SHARED_GIST_ID).trim();

    let nextVer = (cfg.lastSharedVersion || 1) + 1;
    try {
      const cur = await readGistFileJson(gid, SHARED_FILENAME, cfg.token);
      if (cur.parsed && cur.parsed.version) nextVer = Math.max(nextVer, Number(cur.parsed.version) + 1);
    } catch (e) { /* keep nextVer */ }

    const nowIso = new Date().toISOString();
    const payloadObj = {
      schema: 'log-perfos-fennec-shared-v1',
      version: nextVer,
      updatedAt: nowIso,
      updatedBy: cfg.ghUser || 'Pilote',
      routes: db.routes || [],
      aircraft: (db.aircraft || []).filter(a => a && a.name && a.name.toUpperCase().includes('FENNEC')),
      fleet: db.fleet || [],
      localLayer: db.localLayer || [],
      miac2Procs: (db.miac2Procs || []).map(p => {
        const copy = Object.assign({}, p);
        delete copy.pdfId;
        return copy;
      })
    };

    const res = await fetch(`https://api.github.com/gists/${encodeURIComponent(gid)}`, {
      method: 'PATCH',
      headers: Object.assign({ 'Content-Type': 'application/json' }, ghHeaders(cfg.token)),
      body: JSON.stringify({
        files: {
          [SHARED_FILENAME]: { content: JSON.stringify(payloadObj) }
        }
      })
    });
    if (!res.ok) {
      if (res.status === 401 || res.status === 403 || res.status === 404) {
        throw new Error('Publication refusée : vérifiez que votre token a la portée "gist" et appartient au propriétaire du Gist.');
      }
      throw new Error(`Erreur publication GitHub HTTP ${res.status}`);
    }

    cfg.lastSharedVersion = nextVer;
    cfg.lastSharedAt = nowIso;
    cfg.lastCheckedMs = Date.now();
    saveConfig(cfg);

    return {
      version: nextVer,
      updatedAt: nowIso,
      counts: {
        routes: payloadObj.routes.length,
        fleet: payloadObj.fleet.length,
        local: payloadObj.localLayer.length,
        miac2: payloadObj.miac2Procs.length
      }
    };
  }

  // ---- 3. PERSONAL ACTIVE FLIGHT SYNC (2nd Secret Gist — strictly private PC <-> iPad!) ----
  async function discoverPersonalGistId(token) {
    const res = await fetch('https://api.github.com/gists?per_page=50', {
      headers: ghHeaders(token),
      cache: 'no-store'
    });
    if (!res.ok) throw new Error(`Erreur recherche Gist perso (HTTP ${res.status})`);
    const list = await res.json();
    const found = list.find(g => g && g.files && g.files[FLIGHT_FILENAME]);
    return found ? found.id : '';
  }

  async function pushMyFlight(flightState) {
    const cfg = loadConfig();
    if (!cfg.token) throw new Error('Token GitHub requis pour synchroniser votre vol en cours.');
    let pid = cfg.personalGistId;
    if (!pid) {
      pid = await discoverPersonalGistId(cfg.token);
    }

    const nowIso = new Date().toISOString();
    const dep = (flightState && flightState.etape1 && flightState.etape1.pts && flightState.etape1.pts[0] && flightState.etape1.pts[0].code) || '';
    const pts1 = ((flightState && flightState.etape1 && flightState.etape1.pts) || []).map(p => p.code).filter(Boolean);
    const arr = pts1.length ? pts1[pts1.length - 1] : '';

    const payloadObj = {
      schema: 'log-perfos-fennec-flight-v1',
      updatedAt: nowIso,
      summary: `${dep || '—'} → ${arr || '—'}`,
      state: flightState
    };

    if (!pid) {
      const res = await fetch('https://api.github.com/gists', {
        method: 'POST',
        headers: Object.assign({ 'Content-Type': 'application/json' }, ghHeaders(cfg.token)),
        body: JSON.stringify({
          description: 'Log + Perfos FENNEC — Mon Vol en Cours (Perso PC ↔ iPad)',
          public: false,
          files: { [FLIGHT_FILENAME]: { content: JSON.stringify(payloadObj) } }
        })
      });
      if (!res.ok) throw new Error(`Création Gist perso impossible (HTTP ${res.status})`);
      const created = await res.json();
      pid = created.id;
    } else {
      const res = await fetch(`https://api.github.com/gists/${encodeURIComponent(pid)}`, {
        method: 'PATCH',
        headers: Object.assign({ 'Content-Type': 'application/json' }, ghHeaders(cfg.token)),
        body: JSON.stringify({
          files: { [FLIGHT_FILENAME]: { content: JSON.stringify(payloadObj) } }
        })
      });
      if (!res.ok) throw new Error(`Envoi vol perso impossible (HTTP ${res.status})`);
    }

    cfg.personalGistId = pid;
    cfg.lastFlightAt = nowIso;
    saveConfig(cfg);
    return { gistId: pid, updatedAt: nowIso, summary: payloadObj.summary };
  }

  async function pullMyFlight() {
    const cfg = loadConfig();
    if (!cfg.token) throw new Error('Token GitHub requis pour récupérer votre vol personnel.');
    let pid = cfg.personalGistId;
    if (!pid) {
      pid = await discoverPersonalGistId(cfg.token);
      if (!pid) throw new Error('Aucun vol personnel enregistré dans le cloud pour ce compte GitHub.');
      cfg.personalGistId = pid;
      saveConfig(cfg);
    }
    const { parsed } = await readGistFileJson(pid, FLIGHT_FILENAME, cfg.token);
    if (!parsed || !parsed.state) throw new Error('Contenu du vol personnel invalide.');
    cfg.lastFlightAt = parsed.updatedAt || new Date().toISOString();
    saveConfig(cfg);
    return { state: parsed.state, updatedAt: cfg.lastFlightAt, summary: parsed.summary || '' };
  }

  async function verifyToken(token) {
    const res = await fetch('https://api.github.com/user', {
      headers: ghHeaders(token),
      cache: 'no-store'
    });
    if (!res.ok) throw new Error(`Token invalide (HTTP ${res.status})`);
    const u = await res.json();
    const scopes = (res.headers.get('x-oauth-scopes') || '');
    const cfg = loadConfig();
    cfg.token = token;
    cfg.ghUser = u.login || '';
    saveConfig(cfg);
    return { login: u.login || '', scopes };
  }

  global.SyncEngine = {
    DEFAULT_SHARED_GIST_ID,
    loadConfig,
    saveConfig,
    consumePairingHash,
    buildPairingUrl,
    pullSharedDb,
    checkSharedUpdateSilent,
    pushSharedDb,
    pushMyFlight,
    pullMyFlight,
    verifyToken
  };
})(window);
