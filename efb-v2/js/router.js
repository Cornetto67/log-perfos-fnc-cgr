/* ==========================================================================
   router.js — Générateur d'Itinéraires IFR / VFR 100 % Hors-Ligne + Pont Autorouter
   - Algorithme A* sur le graphe officiel des 289 Airways SIA France (ENR 3.2)
   - Sélection auto SID / STAR / Percée (RNP / ILS) orientées sur l'axe du vol
   - Propositions comparées : IFR Airways SIA, IFR Directe (DCT), IFR Radionav
     (VOR/NDB), VFR Balisée, VFR Directe
   - Suggestion automatique des meilleurs terrains de dégagement
   - Import / Export chaîne ICAO FPL compatible Autorouter.aero (IFPS / GRAMET)
   ========================================================================== */

(function (global) {
  'use strict';

  const RAD = Math.PI / 180;
  const DEG = 180 / Math.PI;

  function normCode(c) {
    return (c || '').trim().toUpperCase();
  }

  function isValidLL(lat, lon) {
    return typeof lat === 'number' && typeof lon === 'number' &&
      Number.isFinite(lat) && Number.isFinite(lon);
  }

  function haversineNm(lat1, lon1, lat2, lon2) {
    const R = 3440.065;
    const dLat = (lat2 - lat1) * RAD;
    const dLon = (lon2 - lon1) * RAD;
    const a = Math.sin(dLat / 2) ** 2 +
      Math.cos(lat1 * RAD) * Math.cos(lat2 * RAD) * Math.sin(dLon / 2) ** 2;
    return 2 * R * Math.asin(Math.min(1, Math.sqrt(a)));
  }

  function bearingDeg(lat1, lon1, lat2, lon2) {
    const p1 = lat1 * RAD, p2 = lat2 * RAD, dl = (lon2 - lon1) * RAD;
    const y = Math.sin(dl) * Math.cos(p2);
    const x = Math.cos(p1) * Math.sin(p2) - Math.sin(p1) * Math.cos(p2) * Math.cos(dl);
    return ((Math.atan2(y, x) * DEG) + 360) % 360;
  }

  function crossTrackNm(latP, lonP, latA, lonA, latB, lonB) {
    const d13 = haversineNm(latA, lonA, latP, lonP) / 3440.065;
    const t13 = bearingDeg(latA, lonA, latP, lonP) * RAD;
    const t12 = bearingDeg(latA, lonA, latB, lonB) * RAD;
    return Math.abs(Math.asin(Math.max(-1, Math.min(1, Math.sin(d13) * Math.sin(t13 - t12)))) * 3440.065);
  }

  function alongTrackNm(latP, lonP, latA, lonA, latB, lonB) {
    const d13 = haversineNm(latA, lonA, latP, lonP) / 3440.065;
    const xt = crossTrackNm(latP, lonP, latA, lonA, latB, lonB) / 3440.065;
    const t13 = bearingDeg(latA, lonA, latP, lonP);
    const t12 = bearingDeg(latA, lonA, latB, lonB);
    let diff = Math.abs(t13 - t12);
    if (diff > 180) diff = 360 - diff;
    const val = Math.acos(Math.max(-1, Math.min(1, Math.cos(d13) / Math.max(1e-9, Math.cos(xt))))) * 3440.065;
    return diff > 90 ? -val : val;
  }

  // Merge main ptsIndex + SIA ENR 3.2 extra points + terminal procedure fixes
  function buildFullNodeMap(ptsIndex) {
    const map = Object.create(null);
    if (ptsIndex) {
      Object.keys(ptsIndex).forEach(k => {
        const p = ptsIndex[k];
        if (p && isValidLL(p.lat, p.lon)) {
          map[k] = { code: k, lat: p.lat, lon: p.lon, desc: p.desc || '', type: p.type || '', alt: p.alt, dec: p.dec || 0, freq: p.freq || '' };
        }
      });
    }
    const awy = global.APP_AIRWAYS;
    if (awy && awy.pts) {
      Object.keys(awy.pts).forEach(k => {
        const ll = awy.pts[k];
        if (Array.isArray(ll) && isValidLL(ll[0], ll[1]) && !map[k]) {
          map[k] = { code: k, lat: ll[0], lon: ll[1], desc: 'ENR 3.2', type: 'RNAV', alt: null, dec: 0, freq: '' };
        }
      });
    }
    const pr = global.APP_PROCEDURES;
    if (pr && pr.pts) {
      Object.keys(pr.pts).forEach(k => {
        if (k.includes(':')) return;
        const ll = pr.pts[k];
        if (Array.isArray(ll) && isValidLL(ll[0], ll[1]) && !map[k]) {
          map[k] = { code: k, lat: ll[0], lon: ll[1], desc: 'Terminal WPT', type: 'RNAV', alt: null, dec: 0, freq: '' };
        }
      });
    }
    return map;
  }

  function buildAirwaysAdj(nodeMap) {
    const adj = Object.create(null);
    const byAirway = Object.create(null);
    const awy = global.APP_AIRWAYS;
    if (!awy || !Array.isArray(awy.edges)) return { adj, byAirway };

    for (let i = 0; i < awy.edges.length; i++) {
      const [name, u, v, dist, lowFt, highFt, dir] = awy.edges[i];
      if (!nodeMap[u] || !nodeMap[v]) continue;
      if (!byAirway[name]) byAirway[name] = [];
      byAirway[name].push([u, v, dist, lowFt, highFt, dir]);

      if (dir === 0 || dir === 1) {
        if (!adj[u]) adj[u] = [];
        adj[u].push({ to: v, airway: name, dist, lowFt, highFt });
      }
      if (dir === 0 || dir === -1) {
        if (!adj[v]) adj[v] = [];
        adj[v].push({ to: u, airway: name, dist, lowFt, highFt });
      }
    }
    return { adj, byAirway };
  }

  // -------------------------------------------------------------------------
  // Auto-selection of best SID / STAR / Percée oriented toward the route
  // -------------------------------------------------------------------------
  function pickBestSid(depCode, targetNode, ptsIndex) {
    if (!global.ProcEngine || !targetNode) return null;
    const sids = global.ProcEngine.getDepProcedures(depCode);
    if (!sids.length) return null;
    let best = null;
    let bestScore = Infinity;
    sids.forEach(s => {
      const legs = s.l || [];
      if (!legs.length) return;
      const exitWp = normCode(legs[legs.length - 1][0]);
      const ev = global.ProcEngine.evaluateProcedure(depCode, s.id, ptsIndex, 'dep', '');
      if (!ev || !ev.mainLatLngs.length) return;
      const endLL = ev.mainLatLngs[ev.mainLatLngs.length - 1];
      const rem = haversineNm(endLL[0], endLL[1], targetNode.lat, targetNode.lon);
      const score = ev.procNm * 1.05 + rem;
      if (score < bestScore) {
        bestScore = score;
        best = { proc: s, exitWp, endLL, procNm: ev.procNm };
      }
    });
    return best;
  }

  function pickBestStar(arrCode, fromNode, ptsIndex) {
    if (!global.ProcEngine || !fromNode) return null;
    const stars = global.ProcEngine.getStarProcedures(arrCode);
    if (!stars.length) return null;
    let best = null;
    let bestScore = Infinity;
    stars.forEach(s => {
      const legs = s.l || [];
      if (!legs.length) return;
      const entryWp = normCode(legs[0][0]);
      const exitWp = normCode(legs[legs.length - 1][0]);
      const ev = global.ProcEngine.evaluateProcedure(arrCode, s.id, ptsIndex, 'star', '');
      if (!ev || !ev.mainLatLngs.length) return;
      const startLL = ev.mainLatLngs[0];
      const lead = haversineNm(fromNode.lat, fromNode.lon, startLL[0], startLL[1]);
      const score = lead + ev.procNm * 1.05;
      if (score < bestScore) {
        bestScore = score;
        best = { proc: s, entryWp, exitWp, startLL, procNm: ev.procNm };
      }
    });
    return best;
  }

  function pickBestIap(arrCode, fromNode, starChoice, ptsIndex) {
    if (!global.ProcEngine) return null;
    const iaps = global.ProcEngine.getIapProcedures(arrCode);
    if (!iaps.length) return null;
    let best = null;
    let bestScore = Infinity;
    const starExit = starChoice ? starChoice.exitWp : '';

    iaps.forEach(p => {
      const legs = p.l || [];
      if (!legs.length) return;
      const iafWp = normCode(legs[0][0]);
      const ev = global.ProcEngine.evaluateProcedure(arrCode, p.id, ptsIndex, 'iap', '');
      if (!ev || !ev.mainLatLngs.length) return;
      const startLL = ev.mainLatLngs[0];
      let score = ev.procNm;
      // Strongly prefer an approach whose IAF matches the STAR's exit waypoint!
      if (starExit && iafWp === starExit) score -= 50;
      else if (fromNode) score += haversineNm(fromNode.lat, fromNode.lon, startLL[0], startLL[1]) * 0.4;
      // Slight preference for RNP Z / ILS
      if (p.t === 'ILS') score -= 4;
      if (p.n.includes('RNP Z')) score -= 2;
      if (score < bestScore) {
        bestScore = score;
        best = { proc: p, iafWp, procNm: ev.procNm };
      }
    });
    return best;
  }

  // -------------------------------------------------------------------------
  // A* Pathfinding on SIA ENR 3.2 Airways Graph
  // -------------------------------------------------------------------------
  function runAirwaysAStar(startCode, endCode, nodeMap, adj, cruiseFt, avoidSet) {
    const startNode = nodeMap[startCode];
    const endNode = nodeMap[endCode];
    if (!startNode || !endNode) return null;

    const directDist = haversineNm(startNode.lat, startNode.lon, endNode.lat, endNode.lon);
    if (directDist < 12) {
      return { nodes: [startCode, endCode], airways: ['DCT'], distNm: Math.round(directDist * 10) / 10, maxMea: 0 };
    }

    // Find airway entry/exit portals near start and end (within 65 Nm)
    const awyNodes = Object.keys(adj);
    const findPortals = (refNode, refCode, maxR) => {
      const list = [];
      if (adj[refCode]) list.push({ code: refCode, dist: 0 });
      for (let i = 0; i < awyNodes.length; i++) {
        const k = awyNodes[i];
        if (k === refCode || avoidSet.has(k)) continue;
        const n = nodeMap[k];
        if (!n) continue;
        const d = haversineNm(refNode.lat, refNode.lon, n.lat, n.lon);
        if (d <= maxR) list.push({ code: k, dist: d });
      }
      list.sort((a, b) => a.dist - b.dist);
      return list.slice(0, 7);
    };

    const startPortals = findPortals(startNode, startCode, Math.min(75, directDist * 0.7));
    const endPortals = findPortals(endNode, endCode, Math.min(75, directDist * 0.7));
    const endPortalMap = Object.create(null);
    endPortals.forEach(p => { endPortalMap[p.code] = p.dist; });

    // Standard priority-queue A* (lightweight array PQ — <1,000 nodes so <15ms!)
    const GOAL = '__GOAL__';
    const gScore = Object.create(null);
    const fScore = Object.create(null);
    const cameFrom = Object.create(null);
    const closed = new Set();
    const open = [];

    const pushOpen = (id, f) => { open.push({ id, f }); };
    const popBest = () => {
      let bi = 0;
      for (let i = 1; i < open.length; i++) {
        if (open[i].f < open[bi].f) bi = i;
      }
      const item = open[bi];
      open[bi] = open[open.length - 1];
      open.pop();
      return item;
    };

    // Seed with direct option (with penalty so published airways win when reasonable)
    gScore[startCode] = 0;
    fScore[startCode] = directDist;
    pushOpen(startCode, directDist);

    // Seed start portals (DCT from start -> airway entry)
    startPortals.forEach(p => {
      if (p.code === startCode) return;
      const g = p.dist + 3; // tiny DCT entry cost
      if (gScore[p.code] == null || g < gScore[p.code]) {
        gScore[p.code] = g;
        cameFrom[p.code] = { prev: startCode, airway: 'DCT', dist: p.dist, lowFt: 0 };
        const h = haversineNm(nodeMap[p.code].lat, nodeMap[p.code].lon, endNode.lat, endNode.lon);
        fScore[p.code] = g + h;
        pushOpen(p.code, fScore[p.code]);
      }
    });

    // Also allow pure DCT fallback if no airway reaches destination within 1.45x direct
    const dctFallbackCost = directDist * 1.45 + 15;
    gScore[GOAL] = dctFallbackCost;
    cameFrom[GOAL] = { prev: startCode, airway: 'DCT', dist: directDist, lowFt: 0 };

    let iter = 0;
    while (open.length && iter < 4500) {
      iter++;
      const cur = popBest();
      const u = cur.id;
      if (u === GOAL) break;
      if (closed.has(u)) continue;
      closed.add(u);

      const uNode = nodeMap[u];
      if (!uNode) continue;

      // Can exit directly to endCode from an endPortal?
      if (u === endCode || endPortalMap[u] != null) {
        const tailDist = u === endCode ? 0 : endPortalMap[u];
        const candG = gScore[u] + tailDist + (tailDist > 0 ? 3 : 0);
        if (candG < gScore[GOAL]) {
          gScore[GOAL] = candG;
          cameFrom[GOAL] = { prev: u, airway: tailDist > 0 ? 'DCT' : null, dist: tailDist, lowFt: 0 };
          fScore[GOAL] = candG;
          pushOpen(GOAL, candG);
        }
      }

      const prevAirway = cameFrom[u] ? cameFrom[u].airway : null;
      const edges = adj[u] || [];
      for (let i = 0; i < edges.length; i++) {
        const ed = edges[i];
        if (closed.has(ed.to) || avoidSet.has(ed.to)) continue;
        const vNode = nodeMap[ed.to];
        if (!vNode) continue;

        // Avoid huge detours away from corridor
        const dFromEnd = haversineNm(vNode.lat, vNode.lon, endNode.lat, endNode.lon);
        if (gScore[u] + ed.dist + dFromEnd > directDist * 1.55 + 45) continue;

        // Altitude compatibility penalty (gentle if cruiseFt < MEA so FL060 helicopters still route cleanly!)
        let pen = 0;
        if (cruiseFt > 0) {
          if (ed.lowFt > cruiseFt + 500) {
            pen += (ed.lowFt >= 19500 && cruiseFt < 19500) ? 120 : 14;
          }
          if (ed.highFt < cruiseFt - 500) pen += 60;
        }
        // Small preference for staying on the same airway
        if (prevAirway && prevAirway !== 'DCT' && prevAirway !== ed.airway) pen += 2.5;

        const candG = gScore[u] + ed.dist + pen;
        if (gScore[ed.to] == null || candG < gScore[ed.to]) {
          gScore[ed.to] = candG;
          cameFrom[ed.to] = { prev: u, airway: ed.airway, dist: ed.dist, lowFt: ed.lowFt };
          fScore[ed.to] = candG + dFromEnd;
          pushOpen(ed.to, fScore[ed.to]);
        }
      }
    }

    // Reconstruct path
    if (!cameFrom[GOAL]) return null;
    const revNodes = [];
    const revAirways = [];
    let maxMea = 0;
    let totalDist = 0;

    let step = cameFrom[GOAL];
    if (step.prev !== endCode) {
      revNodes.push(endCode);
      revAirways.push(step.airway || 'DCT');
      totalDist += step.dist || 0;
    }
    let cur = step.prev;
    while (cur && cur !== startCode) {
      revNodes.push(cur);
      const cf = cameFrom[cur];
      if (!cf) break;
      revAirways.push(cf.airway || 'DCT');
      totalDist += cf.dist || 0;
      if (cf.lowFt > maxMea) maxMea = cf.lowFt;
      cur = cf.prev;
    }
    revNodes.push(startCode);
    revNodes.reverse();
    revAirways.reverse();

    return {
      nodes: revNodes,
      airways: revAirways,
      distNm: Math.round(totalDist * 10) / 10,
      maxMea
    };
  }

  // Build compact ICAO route string (collapsing consecutive segments on the same airway!)
  function buildIcaoRouteString(nodes, airways, depSidName, arrStarName) {
    const tokens = [];
    if (nodes.length < 2) return nodes.join(' ');
    if (depSidName) {
      const cleanSid = depSidName.replace(/\s+/g, '');
      if (airways[0] !== cleanSid) tokens.push(cleanSid);
    }

    // Interior segments: i = 0 .. nodes.length-2 (between nodes[i] and nodes[i+1], label airways[i])
    let i = 0;
    while (i < airways.length) {
      const awy = airways[i] || 'DCT';
      if (i > 0) {
        if (!tokens.length || tokens[tokens.length - 1] !== nodes[i]) {
          tokens.push(nodes[i]);
        }
      }
      let j = i;
      while (j + 1 < airways.length && airways[j + 1] === awy && awy !== 'DCT') {
        j++;
      }
      if (!tokens.length || tokens[tokens.length - 1] !== awy) {
        tokens.push(awy);
      }
      if (j + 1 < nodes.length - 1) {
        tokens.push(nodes[j + 1]);
      }
      i = j + 1;
    }
    if (arrStarName) {
      const cleanStar = arrStarName.replace(/\s+/g, '');
      if (!tokens.length || tokens[tokens.length - 1] !== cleanStar) tokens.push(cleanStar);
    }
    return tokens.filter(Boolean).join(' ');
  }

  // Compress a waypoint list to <= maxPts (default 10 for the A4 Log!) preserving key turns & via points
  function compressToLogPoints(nodes, airways, nodeMap, viaSet, maxPts = 10) {
    if (nodes.length <= maxPts) return nodes.slice();
    // Always keep first, last, via points, and airway transition nodes
    const mustKeep = new Set([0, nodes.length - 1]);
    for (let i = 1; i < nodes.length - 1; i++) {
      if (viaSet.has(nodes[i])) mustKeep.add(i);
      if (airways[i - 1] !== airways[i]) mustKeep.add(i);
    }
    let indices = Array.from(mustKeep).sort((a, b) => a - b);
    // If still > maxPts, iteratively drop the interior point with smallest angular deflection (closest to straight line)
    while (indices.length > maxPts) {
      let dropPos = -1;
      let minDefl = Infinity;
      for (let k = 1; k < indices.length - 1; k++) {
        const idx = indices[k];
        if (viaSet.has(nodes[idx])) continue;
        const pA = nodeMap[nodes[indices[k - 1]]];
        const pB = nodeMap[nodes[idx]];
        const pC = nodeMap[nodes[indices[k + 1]]];
        if (!pA || !pB || !pC) { dropPos = k; break; }
        const xt = crossTrackNm(pB.lat, pB.lon, pA.lat, pA.lon, pC.lat, pC.lon);
        if (xt < minDefl) { minDefl = xt; dropPos = k; }
      }
      if (dropPos === -1) dropPos = Math.floor(indices.length / 2);
      indices.splice(dropPos, 1);
    }
    return indices.map(i => nodes[i]);
  }

  // Corridor stepping-stone picker (for IFR DCT, IFR Radionav VOR/NDB, or VFR Balisée)
  function buildCorridorRoute(startCode, endCode, nodeMap, dbPoints, filterFn, stepNm, avoidSet) {
    const pA = nodeMap[startCode], pB = nodeMap[endCode];
    if (!pA || !pB) return [startCode, endCode];
    const total = haversineNm(pA.lat, pA.lon, pB.lat, pB.lon);
    if (total <= stepNm * 1.15) return [startCode, endCode];

    const maxCorridor = Math.max(8, Math.min(22, total * 0.14));
    const cands = [];
    for (let i = 0; i < dbPoints.length; i++) {
      const p = dbPoints[i];
      if (!p || !p[0] || !isValidLL(p[3], p[4])) continue;
      const code = normCode(p[0]);
      if (code === startCode || code === endCode || avoidSet.has(code)) continue;
      if (!filterFn(p)) continue;
      const xt = crossTrackNm(p[3], p[4], pA.lat, pA.lon, pB.lat, pB.lon);
      if (xt > maxCorridor) continue;
      const at = alongTrackNm(p[3], p[4], pA.lat, pA.lon, pB.lat, pB.lon);
      if (at < 8 || at > total - 8) continue;
      cands.push({ code, at, xt, type: p[2] || '' });
    }

    const nSteps = Math.min(8, Math.max(1, Math.round(total / stepNm) - 1));
    const chosen = [startCode];
    for (let s = 1; s <= nSteps; s++) {
      const targetAt = (total * s) / (nSteps + 1);
      let best = null, bestScore = Infinity;
      for (let i = 0; i < cands.length; i++) {
        const c = cands[i];
        if (chosen.includes(c.code)) continue;
        const dAt = Math.abs(c.at - targetAt);
        if (dAt > stepNm * 0.55) continue;
        const score = c.xt * 2.2 + dAt * 0.8 + (c.type === 'Balise' ? -2 : 0);
        if (score < bestScore) { bestScore = score; best = c; }
      }
      if (best) chosen.push(best.code);
    }
    chosen.push(endCode);
    return chosen;
  }

  // Evaluate route distance, Tc, TR0 using the active aircraft / wind / Vp!
  function computeRouteMetrics(logPoints, nodeMap, perfCtx, extraProcNm) {
    const vp = Math.max(40, Number(perfCtx.vp) || 110);
    const wd = Number(perfCtx.windDir) || 0;
    const vw = Number(perfCtx.windSpd) || 0;
    const conso = Number(perfCtx.consoCruise) || 26;

    let distBase = 0;
    let tcMin = 0;
    for (let i = 0; i < logPoints.length - 1; i++) {
      const a = nodeMap[logPoints[i]], b = nodeMap[logPoints[i + 1]];
      if (!a || !b) continue;
      const d = haversineNm(a.lat, a.lon, b.lat, b.lon);
      const rv = bearingDeg(a.lat, a.lon, b.lat, b.lon);
      const rm = ((rv - (a.dec || 0)) + 360) % 360;
      const vs = Math.max(25, vp - Math.cos((wd - rm) * RAD) * vw);
      distBase += d;
      tcMin += (d * 60) / vs;
    }
    const extra = Number(extraProcNm) || 0;
    const distTotal = distBase + extra;
    tcMin += (extra * 60) / vp;
    const tr0 = (tcMin * conso) / 60;
    return {
      distBase: Math.round(distBase * 10) / 10,
      distTotal: Math.round(distTotal * 10) / 10,
      tcMin: Math.round(tcMin),
      tr0: Math.round(tr0 * 10) / 10
    };
  }

  // Recommend top alternate airfields near arrival
  function findAlternates(arrCode, depCode, regime, nodeMap, dbPoints) {
    const arr = nodeMap[arrCode];
    if (!arr) return [];
    const procAds = (global.APP_PROCEDURES && global.APP_PROCEDURES.ads) || {};
    const out = [];

    for (let i = 0; i < dbPoints.length; i++) {
      const p = dbPoints[i];
      if (!p || p[2] !== 'AD' || !isValidLL(p[3], p[4])) continue;
      const code = normCode(p[0]);
      if (code === arrCode) continue;
      const d = haversineNm(arr.lat, arr.lon, p[3], p[4]);
      if (d < 10 || d > 95) continue;
      const plist = procAds[code] || [];
      const iapCount = plist.filter(x => x.t === 'RNP' || x.t === 'ILS').length;
      const rm = Math.round(((bearingDeg(arr.lat, arr.lon, p[3], p[4]) - (arr.dec || 0)) + 360) % 360);
      // Score: in IFR strongly prefer airfields with RNP/ILS procedures; also bonus if it's departure AD
      let score = d;
      if (regime === 'IFR') {
        if (iapCount > 0) score -= 35;
        else score += 25;
      }
      if (code === depCode) score -= 8;
      out.push({
        code, desc: p[1] || '', alt: p[5],
        distNm: Math.round(d), rm, iapCount, procCount: plist.length, score
      });
    }
    out.sort((a, b) => a.score - b.score);
    return out.slice(0, 4);
  }

  // -------------------------------------------------------------------------
  // MAIN ENTRY: Generate IFR or VFR Route Proposals (100 % Offline!)
  // -------------------------------------------------------------------------
  function generateRoutes(params, dbPoints, ptsIndex, perfCtx) {
    const depCode = normCode(params.dep);
    const arrCode = normCode(params.arr);
    const regime = params.regime === 'VFR' ? 'VFR' : 'IFR';
    const cruiseFt = Number(params.cruiseFt) || (regime === 'IFR' ? 6000 : 2500);
    const autoProcs = params.autoProcs !== false && regime === 'IFR';
    const viaList = (params.via || '').split(/[\s,;]+/).map(normCode).filter(Boolean);
    const avoidSet = new Set((params.avoid || '').split(/[\s,;]+/).map(normCode).filter(Boolean));

    const nodeMap = buildFullNodeMap(ptsIndex);
    if (!nodeMap[depCode]) return { error: `Point de départ « ${depCode} » introuvable dans la base.` };
    if (!nodeMap[arrCode]) return { error: `Point d'arrivée « ${arrCode} » introuvable dans la base.` };
    if (depCode === arrCode) return { error: 'Le départ et l\'arrivée doivent être différents.' };

    const viaValid = viaList.filter(v => nodeMap[v] && v !== depCode && v !== arrCode);
    const viaSet = new Set(viaValid);
    const depNode = nodeMap[depCode];
    const arrNode = nodeMap[arrCode];

    // Best oriented SID / STAR / Percée (only in IFR when autoProcs is ON)
    const firstTarget = viaValid.length ? nodeMap[viaValid[0]] : arrNode;
    const lastOrigin = viaValid.length ? nodeMap[viaValid[viaValid.length - 1]] : depNode;
    const bestSid = autoProcs ? pickBestSid(depCode, firstTarget, ptsIndex) : null;
    const bestStar = autoProcs ? pickBestStar(arrCode, lastOrigin, ptsIndex) : null;
    const bestIap = autoProcs ? pickBestIap(arrCode, lastOrigin, bestStar, ptsIndex) : null;

    // Pre-compute procedure surlongueur preview
    const procIds = {
      depProc: bestSid ? bestSid.proc.id : '',
      starProc: bestStar ? bestStar.proc.id : '',
      iapProc: bestIap ? bestIap.proc.id : ''
    };

    const proposals = [];

    if (regime === 'IFR') {
      const { adj } = buildAirwaysAdj(nodeMap);

      // 1. IFR AIRWAYS SIA (ENR 3.2) via A*
      const startAnchor = (bestSid && nodeMap[bestSid.exitWp]) ? bestSid.exitWp : depCode;
      const endAnchor = (bestStar && nodeMap[bestStar.entryWp]) ? bestStar.entryWp : arrCode;
      const chainAnchors = [startAnchor, ...viaValid, endAnchor];

      let fullNodes = [];
      let fullAirways = [];
      let maxMea = 0;
      let awyOk = true;
      for (let c = 0; c < chainAnchors.length - 1; c++) {
        const res = runAirwaysAStar(chainAnchors[c], chainAnchors[c + 1], nodeMap, adj, cruiseFt, avoidSet);
        if (!res) { awyOk = false; break; }
        if (c === 0) {
          fullNodes = res.nodes.slice();
          fullAirways = res.airways.slice();
        } else {
          fullNodes = fullNodes.concat(res.nodes.slice(1));
          fullAirways = fullAirways.concat(res.airways);
        }
        if (res.maxMea > maxMea) maxMea = res.maxMea;
      }

      if (awyOk && fullNodes.length >= 2) {
        if (fullNodes[0] !== depCode) {
          fullNodes.unshift(depCode);
          fullAirways.unshift(bestSid ? bestSid.proc.n.replace(/\s+/g, '') : 'DCT');
        }
        if (fullNodes[fullNodes.length - 1] !== arrCode) {
          fullNodes.push(arrCode);
          fullAirways.push(bestStar ? bestStar.proc.n.replace(/\s+/g, '') : 'DCT');
        }
        const logPts = compressToLogPoints(fullNodes, fullAirways, nodeMap, viaSet, 10);
        const procEval = global.ProcEngine
          ? global.ProcEngine.computeStageProcedures({ mainPoints: logPts.map(c => ({ code: c })), ...procIds }, ptsIndex)
          : null;
        const extraNm = (procEval ? ((procEval.dep ? procEval.dep.extraNm : 0) + (procEval.arrExtraNm || 0)) : 0);
        const metrics = computeRouteMetrics(logPts, nodeMap, perfCtx, extraNm);
        const usedAirways = Array.from(new Set(fullAirways.filter(a => a && a !== 'DCT' && (!bestSid || a !== bestSid.proc.n.replace(/\s+/g, '')) && (!bestStar || a !== bestStar.proc.n.replace(/\s+/g, '')))));

        proposals.push({
          id: 'ifr_airways',
          badge: 'Recommandé IFR',
          title: usedAirways.length ? `✈ IFR Airways SIA (${usedAirways.slice(0, 4).join(' · ')})` : '✈ IFR Routes SIA',
          subtitle: maxMea > cruiseFt
            ? `Airways ENR 3.2 • Attention MEA max FL${String(Math.round(maxMea / 100)).padStart(3, '0')} > niveau choisi`
            : `Airways officielles ENR 3.2 • ${fullNodes.length} pts (${logPts.length} sur le Log A4)`,
          regime: 'IFR',
          logPoints: logPts,
          fullNodes,
          airways: fullAirways,
          icaoRoute: buildIcaoRouteString(fullNodes, fullAirways, bestSid ? bestSid.proc.n : '', bestStar ? bestStar.proc.n : ''),
          depProc: procIds.depProc,
          starProc: procIds.starProc,
          iapProc: procIds.iapProc,
          sidName: bestSid ? bestSid.proc.n : '',
          starName: bestStar ? bestStar.proc.n : '',
          iapName: bestIap ? bestIap.proc.n : '',
          extraProcNm: extraNm,
          maxMea,
          metrics
        });
      }

      // 2. IFR DIRECTE (DCT optimisée — bas niveau hélico / FRA)
      const dctChain = [depCode, ...viaValid, arrCode];
      let dctPts = [depCode];
      for (let c = 0; c < dctChain.length - 1; c++) {
        const seg = buildCorridorRoute(
          dctChain[c], dctChain[c + 1], nodeMap, dbPoints,
          p => p[2] === 'RNAV' || p[2] === 'Balise',
          38, avoidSet
        );
        dctPts = dctPts.concat(seg.slice(1));
      }
      dctPts = compressToLogPoints(dctPts, new Array(dctPts.length - 1).fill('DCT'), nodeMap, viaSet, 10);
      const dctProcEval = global.ProcEngine
        ? global.ProcEngine.computeStageProcedures({ mainPoints: dctPts.map(c => ({ code: c })), ...procIds }, ptsIndex)
        : null;
      const dctExtra = dctProcEval ? ((dctProcEval.dep ? dctProcEval.dep.extraNm : 0) + (dctProcEval.arrExtraNm || 0)) : 0;
      const dctMetrics = computeRouteMetrics(dctPts, nodeMap, perfCtx, dctExtra);
      proposals.push({
        id: 'ifr_dct',
        badge: 'La plus courte',
        title: '⚡ IFR Directe / DCT (Bas niveau)',
        subtitle: `Directe jalonnée RNAV/Balises • Idéal Fennec FL060–FL100`,
        regime: 'IFR',
        logPoints: dctPts,
        fullNodes: dctPts,
        airways: new Array(Math.max(0, dctPts.length - 1)).fill('DCT'),
        icaoRoute: buildIcaoRouteString(dctPts, new Array(Math.max(0, dctPts.length - 1)).fill('DCT'), bestSid ? bestSid.proc.n : '', bestStar ? bestStar.proc.n : ''),
        depProc: procIds.depProc,
        starProc: procIds.starProc,
        iapProc: procIds.iapProc,
        sidName: bestSid ? bestSid.proc.n : '',
        starName: bestStar ? bestStar.proc.n : '',
        iapName: bestIap ? bestIap.proc.n : '',
        extraProcNm: dctExtra,
        maxMea: 0,
        metrics: dctMetrics
      });

      // 3. IFR RADIONAV (VOR / NDB / TACAN)
      let navPts = [depCode];
      for (let c = 0; c < dctChain.length - 1; c++) {
        const seg = buildCorridorRoute(
          dctChain[c], dctChain[c + 1], nodeMap, dbPoints,
          p => p[2] === 'Balise',
          35, avoidSet
        );
        navPts = navPts.concat(seg.slice(1));
      }
      navPts = compressToLogPoints(navPts, new Array(navPts.length - 1).fill('DCT'), nodeMap, viaSet, 10);
      if (navPts.join(',') !== dctPts.join(',')) {
        const navMetrics = computeRouteMetrics(navPts, nodeMap, perfCtx, dctExtra);
        proposals.push({
          id: 'ifr_radionav',
          badge: 'Conventionnel',
          title: '📡 IFR Radionav (VOR / NDB / TACAN)',
          subtitle: `Appuyée sur les balises sol le long du couloir (entraînement / secours GNSS)`,
          regime: 'IFR',
          logPoints: navPts,
          fullNodes: navPts,
          airways: new Array(Math.max(0, navPts.length - 1)).fill('DCT'),
          icaoRoute: buildIcaoRouteString(navPts, new Array(Math.max(0, navPts.length - 1)).fill('DCT'), bestSid ? bestSid.proc.n : '', bestStar ? bestStar.proc.n : ''),
          depProc: procIds.depProc,
          starProc: procIds.starProc,
          iapProc: procIds.iapProc,
          sidName: bestSid ? bestSid.proc.n : '',
          starName: bestStar ? bestStar.proc.n : '',
          iapName: bestIap ? bestIap.proc.n : '',
          extraProcNm: dctExtra,
          maxMea: 0,
          metrics: navMetrics
        });
      }
    } else {
      // VFR MODE: 1) VFR Balisée (AD + Balises + Repères ~20 Nm), 2) VFR Directe
      const vfrChain = [depCode, ...viaValid, arrCode];
      let vfrPts = [depCode];
      for (let c = 0; c < vfrChain.length - 1; c++) {
        const seg = buildCorridorRoute(
          vfrChain[c], vfrChain[c + 1], nodeMap, dbPoints,
          p => p[2] === 'AD' || p[2] === 'Balise' || p[2] === 'HP' || p[2] === 'OTHER',
          22, avoidSet
        );
        vfrPts = vfrPts.concat(seg.slice(1));
      }
      vfrPts = compressToLogPoints(vfrPts, new Array(vfrPts.length - 1).fill('DCT'), nodeMap, viaSet, 10);
      proposals.push({
        id: 'vfr_balise',
        badge: 'Recommandé VFR',
        title: '🧭 VFR Balisée (AD / Balises / Repères)',
        subtitle: `Jalons tous les ~20 Nm adaptés au cheminement hélico VFR (${vfrPts.length} pts)`,
        regime: 'VFR',
        logPoints: vfrPts,
        fullNodes: vfrPts,
        airways: new Array(Math.max(0, vfrPts.length - 1)).fill('DCT'),
        icaoRoute: vfrPts.slice(1, -1).join(' DCT ') || 'DCT',
        depProc: '', starProc: '', iapProc: '',
        sidName: '', starName: '', iapName: '',
        extraProcNm: 0, maxMea: 0,
        metrics: computeRouteMetrics(vfrPts, nodeMap, perfCtx, 0)
      });

      const dirPts = [depCode, ...viaValid, arrCode];
      proposals.push({
        id: 'vfr_direct',
        badge: 'Directe',
        title: '⚡ VFR Directe',
        subtitle: `Trajectoire directe ${depCode} → ${arrCode}${viaValid.length ? ' via ' + viaValid.join(', ') : ''}`,
        regime: 'VFR',
        logPoints: dirPts,
        fullNodes: dirPts,
        airways: new Array(Math.max(0, dirPts.length - 1)).fill('DCT'),
        icaoRoute: viaValid.length ? viaValid.join(' DCT ') : 'DCT',
        depProc: '', starProc: '', iapProc: '',
        sidName: '', starName: '', iapName: '',
        extraProcNm: 0, maxMea: 0,
        metrics: computeRouteMetrics(dirPts, nodeMap, perfCtx, 0)
      });
    }

    const alternates = findAlternates(arrCode, depCode, regime, nodeMap, dbPoints);
    return {
      dep: depCode,
      arr: arrCode,
      regime,
      cruiseFt,
      proposals,
      alternates,
      nodeMap
    };
  }

  // -------------------------------------------------------------------------
  // AUTOROUTER / ICAO ROUTE STRING PARSER (Expands Airways ENR 3.2!)
  // -------------------------------------------------------------------------
  function expandAirwaySegment(awyName, fromCode, toCode, byAirway) {
    const segs = byAirway[awyName];
    if (!segs || !segs.length) return null;
    // Build small BFS on this single airway
    const g = Object.create(null);
    segs.forEach(([u, v]) => {
      if (!g[u]) g[u] = [];
      if (!g[v]) g[v] = [];
      g[u].push(v);
      g[v].push(u);
    });
    if (!g[fromCode] || !g[toCode]) return null;
    const q = [[fromCode]];
    const vis = new Set([fromCode]);
    while (q.length) {
      const path = q.shift();
      const last = path[path.length - 1];
      if (last === toCode) return path;
      (g[last] || []).forEach(nxt => {
        if (!vis.has(nxt)) {
          vis.add(nxt);
          q.push(path.concat(nxt));
        }
      });
    }
    return null;
  }

  function parseIcaoOrAutorouterString(rawText, dbPoints, ptsIndex, perfCtx) {
    const txt = (rawText || '').trim().toUpperCase();
    if (!txt) return { error: 'Collez une route ICAO ou un bloc (FPL-...) issu d\'Autorouter.' };

    const nodeMap = buildFullNodeMap(ptsIndex);
    const { byAirway } = buildAirwaysAdj(nodeMap);

    let dep = '', arr = '', altn = '', regime = 'IFR', cruiseFt = 6000;
    let routePart = txt;

    // Detect full ICAO (FPL-...) message
    if (txt.includes('(FPL-')) {
      const lines = txt.replace(/[()]/g, '').split(/\r?\n/).map(l => l.trim()).filter(Boolean);
      const joined = lines.join(' ');
      const fplFields = joined.split('-').map(s => s.trim());
      // Field 2: flight rules (e.g. IM, IG, VG)
      if (fplFields[2] && fplFields[2].startsWith('V')) regime = 'VFR';
      // Field 5: ADEP + EOBT (e.g. LFMC1300)
      if (fplFields[5]) dep = fplFields[5].slice(0, 4);
      // Field 6: Speed/Level + Route (e.g. N0120F060 LUC DCT OB ...)
      if (fplFields[6]) {
        const spm = fplFields[6].match(/^([NK]\d{4})([AF]\d{3}|VFR)\s+(.*)$/);
        if (spm) {
          const lv = spm[2];
          if (lv.startsWith('F') || lv.startsWith('A')) cruiseFt = parseInt(lv.slice(1), 10) * 100;
          routePart = spm[3];
        } else {
          routePart = fplFields[6];
        }
      }
      // Field 7: ADES + EET + ALTN
      if (fplFields[7]) {
        const toks = fplFields[7].split(/\s+/);
        if (toks[0]) arr = toks[0].slice(0, 4);
        if (toks[1] && toks[1].length === 4) altn = toks[1];
      }
    }

    // Tokenize routePart
    const tokens = routePart
      .replace(/[()]/g, ' ')
      .replace(/\bN\d{4}[AF]\d{3}\b/g, ' ')
      .replace(/\b[KM]\d{4}[AF]\d{3}\b/g, ' ')
      .split(/[\s,;/]+/)
      .map(t => t.replace(/\/.*$/, '').trim())
      .filter(Boolean);

    const resolvedNodes = [];
    const resolvedAirways = [];
    const unknownTokens = [];
    let pendingAirway = null;
    let detectedSid = '';
    let detectedStar = '';

    for (let i = 0; i < tokens.length; i++) {
      const tok = tokens[i];
      if (tok === 'DCT' || tok === 'VFR' || tok === 'IFR' || tok === 'SID' || tok === 'STAR') {
        pendingAirway = null;
        continue;
      }
      if (byAirway[tok]) {
        pendingAirway = tok;
        continue;
      }
      if (nodeMap[tok]) {
        if (pendingAirway && resolvedNodes.length) {
          const expanded = expandAirwaySegment(pendingAirway, resolvedNodes[resolvedNodes.length - 1], tok, byAirway);
          if (expanded && expanded.length >= 2) {
            for (let k = 1; k < expanded.length; k++) {
              resolvedNodes.push(expanded[k]);
              resolvedAirways.push(pendingAirway);
            }
            pendingAirway = null;
            continue;
          }
        }
        if (!resolvedNodes.length || resolvedNodes[resolvedNodes.length - 1] !== tok) {
          if (resolvedNodes.length) resolvedAirways.push(pendingAirway || 'DCT');
          resolvedNodes.push(tok);
        }
        pendingAirway = null;
      } else {
        // Could be a SID or STAR designator (e.g. LACAZ8M or NG7V)!
        unknownTokens.push(tok);
      }
    }

    if (dep && nodeMap[dep] && resolvedNodes[0] !== dep) {
      resolvedNodes.unshift(dep);
      resolvedAirways.unshift('DCT');
    }
    if (arr && nodeMap[arr] && resolvedNodes[resolvedNodes.length - 1] !== arr) {
      resolvedNodes.push(arr);
      resolvedAirways.push('DCT');
    }

    if (resolvedNodes.length < 2) {
      return { error: 'Impossible de reconnaître au moins 2 points aéronautiques valides dans cette chaîne.' };
    }

    const finalDep = dep || resolvedNodes[0];
    const finalArr = arr || resolvedNodes[resolvedNodes.length - 1];

    // Match unknown tokens against published SIDs / STARs at dep / arr!
    if (global.ProcEngine && unknownTokens.length) {
      const depSids = global.ProcEngine.getDepProcedures(finalDep);
      const arrStars = global.ProcEngine.getStarProcedures(finalArr);
      unknownTokens.forEach(ut => {
        const cleanU = ut.replace(/\s+/g, '');
        const ms = depSids.find(s => s.n.replace(/\s+/g, '').toUpperCase() === cleanU);
        if (ms && !detectedSid) detectedSid = ms.id;
        const mt = arrStars.find(s => s.n.replace(/\s+/g, '').toUpperCase() === cleanU);
        if (mt && !detectedStar) detectedStar = mt.id;
      });
    }

    const logPts = compressToLogPoints(resolvedNodes, resolvedAirways, nodeMap, new Set(), 10);
    const procIds = { depProc: detectedSid, starProc: detectedStar, iapProc: '' };
    const procEval = global.ProcEngine
      ? global.ProcEngine.computeStageProcedures({ mainPoints: logPts.map(c => ({ code: c })), ...procIds }, ptsIndex)
      : null;
    const extraNm = procEval ? ((procEval.dep ? procEval.dep.extraNm : 0) + (procEval.arrExtraNm || 0)) : 0;
    const metrics = computeRouteMetrics(logPts, nodeMap, perfCtx, extraNm);

    return {
      dep: finalDep,
      arr: finalArr,
      altn,
      regime,
      cruiseFt,
      proposals: [{
        id: 'autorouter_import',
        badge: 'Import Autorouter / ICAO',
        title: `📥 Route importée (${finalDep} → ${finalArr})`,
        subtitle: `${resolvedNodes.length} pts résolus (${logPts.length} sur le Log A4)${detectedSid ? ' • SID détectée' : ''}${detectedStar ? ' • STAR détectée' : ''}`,
        regime,
        logPoints: logPts,
        fullNodes: resolvedNodes,
        airways: resolvedAirways,
        icaoRoute: buildIcaoRouteString(resolvedNodes, resolvedAirways, '', ''),
        depProc: detectedSid,
        starProc: detectedStar,
        iapProc: '',
        sidName: detectedSid ? (global.ProcEngine.findProc(finalDep, detectedSid)?.n || '') : '',
        starName: detectedStar ? (global.ProcEngine.findProc(finalArr, detectedStar)?.n || '') : '',
        iapName: '',
        extraProcNm: extraNm,
        maxMea: 0,
        metrics
      }],
      alternates: findAlternates(finalArr, finalDep, regime, nodeMap, dbPoints),
      nodeMap
    };
  }

  // Format ready-to-paste ICAO FPL string for Autorouter.aero
  function buildAutorouterFpl(prop, dep, arr, altn, cruiseFt, acType, vp, callsign) {
    const acid = (callsign || 'FMYR').replace(/[^A-Z0-9]/gi, '').toUpperCase() || 'FMYR';
    const rules = prop.regime === 'VFR' ? 'VG' : 'IM';
    const spd = 'N' + String(Math.round(vp || 110)).padStart(4, '0');
    const lvl = prop.regime === 'VFR' ? 'VFR' : ('F' + String(Math.round((cruiseFt || 6000) / 100)).padStart(3, '0'));
    const eetMin = Math.max(10, Math.round(prop.metrics.tcMin || 45));
    const eet = String(Math.floor(eetMin / 60)).padStart(2, '0') + String(eetMin % 60).padStart(2, '0');
    return `(FPL-${acid}-${rules}\n-${acType || 'AS55'}/L-SDFGRY/S\n-${dep}1200\n-${spd}${lvl} ${prop.icaoRoute || 'DCT'}\n-${arr}${eet}${altn ? ' ' + altn : ''}\n-PBN/B2D2O2S1 RMK/LOGPERFOS)`;
  }

  // -------------------------------------------------------------------------
  // LIVE ONLINE IFR ROUTE PROPOSALS (FlightPlanDatabase public CORS API)
  // Complements our instant SIA ENR 3.2 Airways A* engine when connected!
  // -------------------------------------------------------------------------
  async function fetchOnlineRoutes(depCode, arrCode, regime, cruiseFt, dbPoints, ptsIndex, perfCtx) {
    const dep = normCode(depCode);
    const arr = normCode(arrCode);
    if (!dep || !arr || !navigator.onLine) return [];
    const nodeMap = buildFullNodeMap(ptsIndex);
    try {
      const sRes = await fetch(`https://api.flightplandatabase.com/search/plans?fromICAO=${encodeURIComponent(dep)}&toICAO=${encodeURIComponent(arr)}&limit=3`, {
        headers: { 'Accept': 'application/json' }
      });
      if (!sRes.ok) return [];
      const plans = await sRes.json();
      if (!Array.isArray(plans) || !plans.length) return [];

      // Fetch full waypoints of the top plan
      const top = plans[0];
      const pRes = await fetch(`https://api.flightplandatabase.com/plan/${encodeURIComponent(top.id)}`, {
        headers: { 'Accept': 'application/json' }
      });
      if (!pRes.ok) return [];
      const detail = await pRes.json();
      const nodes = (detail && detail.route && Array.isArray(detail.route.nodes)) ? detail.route.nodes : [];
      if (nodes.length < 2) return [];

      // Keep waypoints that resolve in our AIRAC/ENR/Proc DB (plus DEP & ARR)
      const resolved = [];
      const airways = [];
      for (let i = 0; i < nodes.length; i++) {
        const nd = nodes[i];
        const id = normCode(nd.ident || '');
        if (!id) continue;
        if (id === dep || id === arr || nodeMap[id]) {
          if (!resolved.length || resolved[resolved.length - 1] !== id) {
            if (resolved.length > 0) airways.push((nd.via && nd.via.ident) ? normCode(nd.via.ident) : 'DCT');
            resolved.push(id);
          }
        }
      }
      if (resolved.length < 2) return [];
      if (resolved[0] !== dep) { resolved.unshift(dep); airways.unshift('DCT'); }
      if (resolved[resolved.length - 1] !== arr) { resolved.push(arr); airways.push('DCT'); }

      const logPts = compressToLogPoints(resolved, airways, nodeMap, new Set(), 10);
      const depNode = nodeMap[dep], arrNode = nodeMap[arr];
      const bestSid = (regime === 'IFR' && depNode && arrNode) ? pickBestSid(dep, arrNode, ptsIndex) : null;
      const bestStar = (regime === 'IFR' && depNode && arrNode) ? pickBestStar(arr, depNode, ptsIndex) : null;
      const bestIap = (regime === 'IFR' && depNode && arrNode) ? pickBestIap(arr, bestStar, depNode, ptsIndex) : null;
      const procIds = {
        depProc: bestSid ? bestSid.proc.id : '',
        starProc: bestStar ? bestStar.proc.id : '',
        iapProc: bestIap ? bestIap.proc.id : ''
      };
      const procEval = global.ProcEngine
        ? global.ProcEngine.computeStageProcedures({ mainPoints: logPts.map(c => ({ code: c })), ...procIds }, ptsIndex)
        : null;
      const extraNm = procEval ? ((procEval.dep ? procEval.dep.extraNm : 0) + (procEval.arrExtraNm || 0)) : 0;
      const metrics = computeRouteMetrics(logPts, nodeMap, perfCtx, extraNm);
      const usedAwys = Array.from(new Set(airways.filter(a => a && a !== 'DCT')));

      return [{
        id: 'online_fpd',
        badge: '🌐 En ligne (FPD)',
        title: usedAwys.length ? `🌐 Route IFR En ligne (${usedAwys.slice(0, 4).join(' · ')})` : `🌐 Route IFR En ligne (${dep} → ${arr})`,
        subtitle: `FlightPlanDatabase en direct • ${resolved.length} pts (${logPts.length} sur la route)`,
        regime: regime || 'IFR',
        logPoints: logPts,
        fullNodes: resolved,
        airways,
        icaoRoute: buildIcaoRouteString(resolved, airways, bestSid ? bestSid.proc.n : '', bestStar ? bestStar.proc.n : ''),
        depProc: procIds.depProc,
        starProc: procIds.starProc,
        iapProc: procIds.iapProc,
        sidName: bestSid ? bestSid.proc.n : '',
        starName: bestStar ? bestStar.proc.n : '',
        iapName: bestIap ? bestIap.proc.n : '',
        extraProcNm: extraNm,
        maxMea: 0,
        metrics
      }];
    } catch (e) {
      return [];
    }
  }

  global.RouteGenerator = {
    generateRoutes,
    fetchOnlineRoutes,
    parseIcaoOrAutorouterString,
    buildAutorouterFpl,
    buildFullNodeMap
  };
})(window);
