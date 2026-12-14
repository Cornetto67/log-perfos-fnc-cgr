/* ==========================================================================
   proc_plate.js — Fiche de Procédure IFR (SID / STAR / Percée RNP-ILS)
   - Vue 100 % Hors-ligne : Diagramme Plan View SVG à l'échelle (Nord, piste,
     waypoints, Rm°, Dist Nm, contraintes d'altitude, remise de gaz pointillée)
     + Profil Vertical SVG (descente / montée IAF → IF → FAF → RWY/MAPt)
     + Tableau complet des segments SIA
   - Vue Carte Officielle SIA (PDF eAIP) : ouverture directe & intégrée du PDF
     officiel SIA (proc.u) lorsque connecté + accès rapide depuis Carte & Log
   ========================================================================== */

(function (global) {
  'use strict';

  function esc(s) {
    if (s == null) return '';
    return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }

  function parseAltNum(altStr) {
    if (!altStr) return null;
    const s = String(altStr).toUpperCase().replace(/\s+/g, '');
    const fl = s.match(/FL(\d{2,3})/);
    if (fl) return Number(fl[1]) * 100;
    const m = s.match(/(\d{3,5})/);
    return m ? Number(m[1]) : null;
  }

  /**
   * Build to-scale Horizontal Plan View SVG of the procedure (100% offline!).
   */
  function renderPlanViewSvg(procObj, accentCol) {
    const W = 540, H = 310, PAD = 42;
    const pts = [];

    if (procObj.markers && procObj.markers.length) {
      procObj.markers.forEach(mk => {
        if (Number.isFinite(mk.lat) && Number.isFinite(mk.lon)) pts.push(mk);
      });
    }
    const mainLL = procObj.mainLatLngs || [];
    const missedLL = procObj.missedLatLngs || [];
    const allLL = [...mainLL, ...missedLL, ...pts.map(p => [p.lat, p.lon])];

    if (allLL.length < 2) {
      return `<div class="plate-empty-svg">Géométrie simplifiée (voir tableau des segments ci-dessous)</div>`;
    }

    let minLat = Infinity, maxLat = -Infinity, minLon = Infinity, maxLon = -Infinity;
    allLL.forEach(([la, lo]) => {
      if (la < minLat) minLat = la;
      if (la > maxLat) maxLat = la;
      if (lo < minLon) minLon = lo;
      if (lo > maxLon) maxLon = lo;
    });

    const midLat = (minLat + maxLat) / 2;
    const cosLat = Math.max(0.2, Math.cos(midLat * Math.PI / 180));
    const spanY = Math.max(0.025, maxLat - minLat);
    const spanX = Math.max(0.025, (maxLon - minLon) * cosLat);
    const scale = Math.min((W - 2 * PAD) / spanX, (H - 2 * PAD) / spanY);

    const cx = (minLon + maxLon) / 2;
    const cy = (minLat + maxLat) / 2;
    const proj = (la, lo) => [
      W / 2 + (lo - cx) * cosLat * scale,
      H / 2 - (la - cy) * scale
    ];

    const polyStr = arr => arr.map(([la, lo]) => {
      const [x, y] = proj(la, lo);
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    }).join(' ');

    // Scale bar (Nm)
    const nmPerDegLat = 60;
    const pxPerNm = scale / nmPerDegLat;
    let barNm = 5;
    if (pxPerNm * 5 > 130) barNm = 2;
    if (pxPerNm * 5 < 35) barNm = 10;
    if (pxPerNm * 10 < 35) barNm = 20;
    const barPx = Math.max(24, Math.min(140, barNm * pxPerNm));

    // Leg track & distance badges along main segments
    let legBadges = '';
    const legs = procObj.legsDetail || [];
    for (let i = 0; i < mainLL.length - 1; i++) {
      const [x1, y1] = proj(mainLL[i][0], mainLL[i][1]);
      const [x2, y2] = proj(mainLL[i + 1][0], mainLL[i + 1][1]);
      const segPx = Math.hypot(x2 - x1, y2 - y1);
      if (segPx < 36) continue;
      const mx = (x1 + x2) / 2, my = (y1 + y2) / 2;
      const ang = Math.atan2(y2 - y1, x2 - x1) * 180 / Math.PI;
      // Arrowhead at midpoint
      legBadges += `<polygon points="-5,-3.5 6,0 -5,3.5" fill="${accentCol}" transform="translate(${mx.toFixed(1)},${my.toFixed(1)}) rotate(${ang.toFixed(1)})"/>`;
      // Find matching leg info
      const lg = legs[i + (procObj.role === 'dep' ? 0 : 1)] || legs[i];
      if (lg && (lg.mag != null || lg.dist != null) && segPx > 52) {
        const txt = `${lg.mag != null ? String(lg.mag).padStart(3, '0') + '°' : ''}${lg.dist != null ? ' · ' + lg.dist + 'Nm' : ''}`.trim();
        const nx = -(y2 - y1) / segPx * 13;
        const ny = (x2 - x1) / segPx * 13;
        legBadges += `
          <rect x="${(mx + nx - 28).toFixed(1)}" y="${(my + ny - 8).toFixed(1)}" width="56" height="14" rx="3" fill="rgba(255,255,255,0.9)" stroke="${accentCol}" stroke-width="0.7"/>
          <text x="${(mx + nx).toFixed(1)}" y="${(my + ny + 2.5).toFixed(1)}" text-anchor="middle" font-size="8.5" font-weight="700" font-family="ui-monospace,monospace" fill="#0f172a">${esc(txt)}</text>`;
      }
    }

    // Waypoint symbols + smart non-overlapping labels
    let wpSvg = '';
    const seen = new Set();
    pts.forEach((mk, idx) => {
      const key = `${mk.code}_${mk.lat.toFixed(3)}_${mk.lon.toFixed(3)}`;
      if (seen.has(key)) return;
      seen.add(key);
      const [x, y] = proj(mk.lat, mk.lon);
      const isRwy = /^RW/i.test(mk.code) || mk.code === procObj.icao;
      const isApi = mk.roleTag === 'API';
      const fill = isApi ? '#f472b6' : accentCol;
      const side = (idx % 2 === 0) ? 1 : -1;
      const lx = Math.max(44, Math.min(W - 44, x + side * 12));
      const anchor = side > 0 ? 'start' : 'end';

      if (isRwy) {
        wpSvg += `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="6" fill="#0f172a" stroke="#ffffff" stroke-width="2"/>`;
      } else {
        // Aviation RNAV fix triangle/diamond
        wpSvg += `<polygon points="${x.toFixed(1)},${(y - 6).toFixed(1)} ${(x + 5.5).toFixed(1)},${(y + 4.5).toFixed(1)} ${(x - 5.5).toFixed(1)},${(y + 4.5).toFixed(1)}" fill="${fill}" stroke="#ffffff" stroke-width="1.3"/>`;
      }
      wpSvg += `
        <text x="${lx.toFixed(1)}" y="${(y - 2).toFixed(1)}" text-anchor="${anchor}" font-size="10" font-weight="800" font-family="ui-monospace,monospace" fill="#0f172a" stroke="#ffffff" stroke-width="2.6" paint-order="stroke">${esc(mk.code)}</text>
        ${mk.altStr ? `<text x="${lx.toFixed(1)}" y="${(y + 9).toFixed(1)}" text-anchor="${anchor}" font-size="8.5" font-weight="700" font-family="ui-monospace,monospace" fill="${fill}" stroke="#ffffff" stroke-width="2.2" paint-order="stroke">${esc(mk.altStr)}</text>` : ''}
      `;
    });

    return `
      <svg viewBox="0 0 ${W} ${H}" class="plate-plan-svg" role="img" aria-label="Vue en plan ${esc(procObj.proc.n)}">
        <defs>
          <pattern id="plate-grid" width="36" height="36" patternUnits="userSpaceOnUse">
            <path d="M 36 0 L 0 0 0 36" fill="none" stroke="#e2e8f0" stroke-width="0.7"/>
          </pattern>
        </defs>
        <rect width="${W}" height="${H}" fill="#f8fafc"/>
        <rect width="${W}" height="${H}" fill="url(#plate-grid)"/>
        <!-- North Arrow -->
        <g transform="translate(${W - 28}, 28)">
          <circle cx="0" cy="0" r="14" fill="#ffffff" stroke="#94a3b8" stroke-width="1"/>
          <polygon points="0,-10 4,2 0,0 -4,2" fill="#0f172a"/>
          <text x="0" y="10.5" text-anchor="middle" font-size="8" font-weight="800" fill="#0f172a">N</text>
        </g>
        <!-- Scale bar -->
        <g transform="translate(14, ${H - 18})">
          <line x1="0" y1="0" x2="${barPx.toFixed(1)}" y2="0" stroke="#0f172a" stroke-width="2"/>
          <line x1="0" y1="-4" x2="0" y2="4" stroke="#0f172a" stroke-width="1.5"/>
          <line x1="${barPx.toFixed(1)}" y1="-4" x2="${barPx.toFixed(1)}" y2="4" stroke="#0f172a" stroke-width="1.5"/>
          <text x="${(barPx / 2).toFixed(1)}" y="-5" text-anchor="middle" font-size="9" font-weight="700" fill="#334155">${barNm} Nm</text>
        </g>
        <!-- Missed Approach Track -->
        ${missedLL.length >= 2 ? `<polyline points="${polyStr(missedLL)}" fill="none" stroke="#ec4899" stroke-width="2.2" stroke-dasharray="5 5"/>` : ''}
        <!-- Main Procedure Track -->
        ${mainLL.length >= 2 ? `<polyline points="${polyStr(mainLL)}" fill="none" stroke="${accentCol}" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round"/>` : ''}
        ${legBadges}
        ${wpSvg}
      </svg>
    `;
  }

  /**
   * Build Vertical Profile SVG (Altitude vs Cumulative Distance).
   */
  function renderProfileSvg(procObj, accentCol) {
    const legs = procObj.legsDetail || [];
    const nodes = [];
    let cumD = 0;
    legs.forEach((lg, idx) => {
      if (idx > 0 && Number.isFinite(lg.dist)) cumD += lg.dist;
      const alt = parseAltNum(lg.altStr);
      nodes.push({ wp: lg.wp, d: cumD, alt, altStr: lg.altStr || '', vert: lg.vert || '' });
    });

    const withAlt = nodes.filter(n => n.alt != null);
    if (nodes.length < 2 || withAlt.length < 1) return '';

    // Interpolate missing altitudes simply for clean profile line
    const maxAlt = Math.max(4000, ...withAlt.map(n => n.alt)) + 500;
    const totalD = Math.max(2, nodes[nodes.length - 1].d);
    const W = 540, H = 128, L = 44, R = 20, T = 20, B = 28;
    const plotW = W - L - R, plotH = H - T - B;

    const px = d => L + (d / totalD) * plotW;
    const py = a => T + (1 - Math.max(0, Math.min(maxAlt, a)) / maxAlt) * plotH;

    // Fill intermediate missing altitudes by nearest neighbor
    const pts = [];
    for (let i = 0; i < nodes.length; i++) {
      let a = nodes[i].alt;
      if (a == null) {
        // Fallback: Runway ~ 500ft or copy previous/next known altitude
        if (/^RW/i.test(nodes[i].wp)) a = 400;
        else {
          const prev = nodes.slice(0, i).reverse().find(x => x.alt != null);
          const next = nodes.slice(i + 1).find(x => x.alt != null);
          a = prev && next ? (prev.alt + next.alt) / 2 : (prev ? prev.alt : (next ? next.alt : 2000));
        }
      }
      pts.push({ ...nodes[i], plotAlt: a, x: px(nodes[i].d), y: py(a) });
    }

    const lineStr = pts.map(p => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ');
    const areaStr = `${L},${T + plotH} ${lineStr} ${pts[pts.length - 1].x.toFixed(1)},${T + plotH}`;

    const ticks = [0, Math.round(maxAlt / 2 / 500) * 500, Math.round(maxAlt / 500) * 500];

    return `
      <svg viewBox="0 0 ${W} ${H}" class="plate-profile-svg" role="img" aria-label="Profil vertical ${esc(procObj.proc.n)}">
        <rect width="${W}" height="${H}" fill="#f8fafc"/>
        ${ticks.map(t => {
          const y = py(t);
          return `<line x1="${L}" y1="${y.toFixed(1)}" x2="${W - R}" y2="${y.toFixed(1)}" stroke="#e2e8f0" stroke-width="1"/>
                  <text x="${L - 5}" y="${(y + 3).toFixed(1)}" text-anchor="end" font-size="8.5" font-family="ui-monospace,monospace" fill="#64748b">${t}'</text>`;
        }).join('')}
        <polygon points="${areaStr}" fill="${accentCol}" fill-opacity="0.12"/>
        <polyline points="${lineStr}" fill="none" stroke="${accentCol}" stroke-width="2.4"/>
        ${pts.map(p => `
          <line x1="${p.x.toFixed(1)}" y1="${p.y.toFixed(1)}" x2="${p.x.toFixed(1)}" y2="${T + plotH}" stroke="#cbd5e1" stroke-dasharray="2 2"/>
          <circle cx="${p.x.toFixed(1)}" cy="${p.y.toFixed(1)}" r="3.5" fill="${accentCol}" stroke="#ffffff" stroke-width="1.2"/>
          <text x="${p.x.toFixed(1)}" y="${H - 12}" text-anchor="middle" font-size="8.5" font-weight="800" font-family="ui-monospace,monospace" fill="#0f172a">${esc(p.wp)}</text>
          ${p.altStr ? `<text x="${p.x.toFixed(1)}" y="${Math.max(11, p.y - 6).toFixed(1)}" text-anchor="middle" font-size="8.5" font-weight="700" font-family="ui-monospace,monospace" fill="${accentCol}">${esc(p.altStr)}</text>` : ''}
        `).join('')}
        <line x1="${L}" y1="${T + plotH}" x2="${W - R}" y2="${T + plotH}" stroke="#475569" stroke-width="1.2"/>
        <text x="${W - R}" y="${H - 2}" text-anchor="end" font-size="8" fill="#64748b">Dist. totale : ${totalD.toFixed(1)} Nm</text>
      </svg>
    `;
  }

  /**
   * Collect all active inserted procedures across Étape 1 and Étape 2.
   */
  function collectActiveProcedures(navComputed) {
    const list = [];
    if (!navComputed) return list;
    [
      { stKey: 'etape1', stLabel: 'Ét. 1', st: navComputed.etape1 },
      { stKey: 'etape2', stLabel: 'Ét. 2', st: navComputed.etape2 }
    ].forEach(({ stKey, stLabel, st }) => {
      if (!st || !st.procedures) return;
      if (st.procedures.dep) list.push({ key: `${stKey}_dep`, stageKey: stKey, stLabel, role: 'dep', tag: 'SID', col: '#7c3aed', icon: '🛫', obj: st.procedures.dep });
      if (st.procedures.star) list.push({ key: `${stKey}_star`, stageKey: stKey, stLabel, role: 'star', tag: 'STAR', col: '#0891b2', icon: '🛬', obj: st.procedures.star });
      if (st.procedures.iap) list.push({ key: `${stKey}_iap`, stageKey: stKey, stLabel, role: 'iap', tag: 'PERCÉE', col: '#db2777', icon: '🎯', obj: st.procedures.iap });
    });
    return list;
  }

  let activePlateKey = null;
  let activeViewMode = 'plate'; // 'plate' | 'local-pdf' | 'pdf'
  let activeLocalPdfId = null;

  function openPlateModal(navComputed, initialKey) {
    const items = collectActiveProcedures(navComputed);
    if (!items.length) {
      alert('Aucune procédure (SID, STAR ou Percée) n’est actuellement insérée sur Étape 1 ou Étape 2.');
      return;
    }
    if (initialKey && items.some(x => x.key === initialKey)) {
      activePlateKey = initialKey;
    } else if (!activePlateKey || !items.some(x => x.key === activePlateKey)) {
      activePlateKey = items[0].key;
    }
    activeViewMode = 'plate';
    activeLocalPdfId = null;
    renderOverlay(items);
  }

  function openSingleProc(icao, procId, pointsMap) {
    if (!global.ProcEngine) return;
    const raw = global.ProcEngine.findProc(icao, procId);
    if (!raw) return;
    const role = raw.t === 'SID' ? 'dep' : (raw.t === 'STAR' ? 'star' : 'iap');
    const obj = global.ProcEngine.evaluateProcedure(raw.icao || icao, raw.id, pointsMap, role, '');
    if (!obj) return;
    const tag = raw.t === 'SID' ? 'SID' : (raw.t === 'STAR' ? 'STAR' : raw.t);
    const col = raw.t === 'SID' ? '#7c3aed' : (raw.t === 'STAR' ? '#0891b2' : (raw.t === 'TACAN' ? '#b45309' : '#db2777'));
    const icon = raw.t === 'SID' ? '🛫' : (raw.t === 'STAR' ? '🛬' : '🎯');
    const items = [{ key: 'single_' + raw.id, stageKey: 'miac2', stLabel: raw.source === 'MIAC2' ? 'MIAC 2' : 'SIA', role, tag, col, icon, obj }];
    activePlateKey = items[0].key;
    activeViewMode = 'plate';
    activeLocalPdfId = null;
    renderOverlay(items);
  }

  function renderOverlay(items) {
    let overlay = document.getElementById('proc-plate-overlay');
    if (!overlay) {
      overlay = document.createElement('div');
      overlay.id = 'proc-plate-overlay';
      overlay.className = 'plate-overlay';
      document.body.appendChild(overlay);
    }

    const cur = items.find(x => x.key === activePlateKey) || items[0];
    const p = cur.obj;
    const isMiac2 = !!(p.proc && p.proc.source === 'MIAC2');
    const pdfUrl = p.proc && p.proc.u ? p.proc.u : '';
    const eaipAdUrl = pdfUrl && pdfUrl.includes('/Cartes/')
      ? pdfUrl.split('/Cartes/')[0] + `/FR-AD-2.${encodeURIComponent(p.icao)}-fr-FR.html`
      : '';

    // Check locally stored MIAC 2 PDFs (attached to this procedure OR matching terrain ICAO)
    const linkedPdf = (p.proc && p.proc.pdfId && global.Miac2Manager) ? global.Miac2Manager.getPdfMeta(p.proc.pdfId) : null;
    const icaoPdfs = global.Miac2Manager ? global.Miac2Manager.getPdfsForIcao(p.icao) : [];
    const localPdfs = [];
    if (linkedPdf) localPdfs.push(linkedPdf);
    icaoPdfs.forEach(pf => { if (!localPdfs.some(x => x.id === pf.id)) localPdfs.push(pf); });
    const hasLocalPdf = localPdfs.length > 0;
    const curLocalPdf = localPdfs.find(x => x.id === activeLocalPdfId) || localPdfs[0] || null;
    if (activeViewMode === 'local-pdf' && !hasLocalPdf) activeViewMode = 'plate';
    if (activeViewMode === 'pdf' && !pdfUrl) activeViewMode = hasLocalPdf ? 'local-pdf' : 'plate';

    const planSvg = renderPlanViewSvg(p, cur.col);
    const profSvg = renderProfileSvg(p, cur.col);

    const legsHtml = `
      <div class="table-wrap" style="border:1px solid var(--border);border-radius:8px;overflow:auto;">
        <table class="proc-legs-table">
          <thead>
            <tr><th>#</th><th>Point (cliquer = coord.)</th><th>Leg</th><th>Rm</th><th>Dist</th><th>Altitude</th><th>Pente</th></tr>
          </thead>
          <tbody>
            ${(p.legsDetail || []).map((lg, idx) => {
              const hasLL = typeof lg.lat === 'number' && typeof lg.lon === 'number';
              const dmsTxt = (hasLL && global.NavEngine && global.NavEngine.formatDMSPretty)
                ? `${global.NavEngine.formatDMSPretty(lg.lat, false)} ${global.NavEngine.formatDMSPretty(lg.lon, true)}`
                : '';
              return `
              <tr>
                <td class="center mono">${idx + 1}</td>
                <td class="mono" style="font-weight:800;">
                  <button type="button" class="plate-wp-edit-btn" data-action="edit-point-coord" data-code="${esc(lg.wp)}" data-lat="${hasLL ? lg.lat : ''}" data-lon="${hasLL ? lg.lon : ''}" title="Lire / corriger les coordonnées de ${esc(lg.wp)}">
                    ${esc(lg.wp)} <span style="opacity:.65;font-size:10px;">✏</span>
                  </button>
                  ${dmsTxt ? `<div style="font-size:9px;font-weight:500;color:var(--text-muted);line-height:1.1;">${esc(dmsTxt)}</div>` : ''}
                </td>
                <td class="center mono" style="color:var(--text-muted);">${esc(lg.path)}</td>
                <td class="center mono">${lg.mag != null ? String(lg.mag).padStart(3, '0') + '°' : '—'}</td>
                <td class="center mono">${lg.dist != null ? lg.dist + ' Nm' : '—'}</td>
                <td class="center mono" style="font-weight:700;">${esc(lg.altStr || '—')}</td>
                <td class="center mono" style="color:${cur.col};font-weight:700;">${esc(lg.vert || '')}</td>
              </tr>`;
            }).join('')}
          </tbody>
        </table>
      </div>
      ${p.missedLegs && p.missedLegs.length ? `
        <div class="plate-missed-box">
          <strong style="color:#be185d;">↩ Procédure d'interruption d'approche (API) :</strong>
          ${p.missedLegs.map(ml => `<span><b>${esc(ml.wp)}</b>${ml.mag != null ? ' (' + String(ml.mag).padStart(3, '0') + '°' + (ml.dist ? ' / ' + ml.dist + ' Nm' : '') + ')' : ''}${ml.altStr ? ' [' + esc(ml.altStr) + ']' : ''}</span>`).join(' → ')}
        </div>
      ` : ''}
    `;

    overlay.innerHTML = `
      <div class="plate-box">
        <div class="plate-hdr">
          <div>
            <div class="plate-title-row">
              <span class="plate-badge" style="background:${cur.col};">${cur.icon} ${cur.tag} • ${esc(cur.stLabel)}</span>
              <strong>${esc(p.icao)} — ${esc(p.proc.n)}</strong>
              ${p.proc.r ? `<span class="plate-rwy">${esc(p.proc.r)}</span>` : ''}
            </div>
            <div class="plate-sub">
              Longueur procédure : <b>${p.procNm} Nm</b> • Surlongueur Log : <b>+${p.extraNm} Nm</b> • Source : ${isMiac2 ? '<b>🎖 MIAC 2 / Couche Locale</b>' : 'eAIP France SIA'}
              ${p.proc && p.proc.notes ? ` • <b>${esc(p.proc.notes)}</b>` : ''}
            </div>
          </div>
          <div class="flex-row" style="gap:6px;">
            <button type="button" class="btn btn-sm btn-success" data-plate-cmd="export-pdf">📄 Exporter Fiche PDF (A5)</button>
            ${hasLocalPdf ? `<button type="button" class="btn btn-sm" style="background:#b45309;color:#fff;border-color:#b45309;" data-plate-mode="local-pdf">🎖 PDF MIAC 2 (${localPdfs.length})</button>` : ''}
            ${pdfUrl ? `<a href="${esc(pdfUrl)}" target="_blank" rel="noopener" class="btn btn-sm btn-primary">📑 Carte SIA PDF ↗</a>` : ''}
            <button type="button" class="btn btn-sm" style="background:#dc2626;color:#fff;border-color:#dc2626;" data-plate-cmd="close">✕ Fermer</button>
          </div>
        </div>

        <!-- Tabs if multiple procedures are active -->
        ${items.length > 1 ? `
          <div class="plate-tabs">
            ${items.map(it => `
              <button type="button" class="plate-tab ${it.key === cur.key ? 'active' : ''}"
                style="${it.key === cur.key ? 'border-color:' + it.col + ';color:' + it.col + ';' : ''}"
                data-plate-key="${esc(it.key)}">
                ${it.icon} ${esc(it.stLabel)} • ${esc(it.obj.icao)} ${esc(it.obj.proc.n)}
              </button>
            `).join('')}
          </div>
        ` : ''}

        <!-- View Mode Switch: Offline Synthetic Plate vs Local MIAC 2 PDF vs Official SIA PDF Links -->
        <div class="plate-mode-bar">
          <div class="regime-toggle">
            <button type="button" class="${activeViewMode === 'plate' ? 'active' : ''}" data-plate-mode="plate">🧭 Fiche Synthétique (100 % Hors-ligne)</button>
            ${hasLocalPdf ? `<button type="button" class="${activeViewMode === 'local-pdf' ? 'active' : ''}" data-plate-mode="local-pdf">🎖 PDF MIAC 2 Local (${localPdfs.length} · Hors-ligne)</button>` : ''}
            ${pdfUrl ? `<button type="button" class="${activeViewMode === 'pdf' ? 'active' : ''}" data-plate-mode="pdf">📑 Cartes PDF Officielles SIA (en ligne)</button>` : ''}
          </div>
          <span style="font-size:11px;color:var(--text-muted);">Cliquez sur un point <b>✏</b> dans le tableau pour lire ou corriger ses coordonnées.</span>
        </div>

        <div class="plate-body">
          ${activeViewMode === 'local-pdf' && curLocalPdf ? `
            <div style="display:flex;flex-direction:column;height:100%;min-height:460px;gap:8px;">
              <div class="flex-between" style="flex-wrap:wrap;gap:6px;">
                <div class="flex-row" style="gap:6px;flex-wrap:wrap;">
                  ${localPdfs.length > 1 ? `
                    <select id="plate-local-pdf-sel" class="cell-input" style="min-height:32px;font-size:12px;">
                      ${localPdfs.map(pf => `<option value="${esc(pf.id)}" ${pf.id === curLocalPdf.id ? 'selected' : ''}>📑 ${esc(pf.name)}</option>`).join('')}
                    </select>
                  ` : `<strong style="font-size:12.5px;">📑 ${esc(curLocalPdf.name)}</strong>`}
                  <span class="pill pill-ok">100 % Hors-ligne (IndexedDB)</span>
                </div>
                <div class="flex-row" style="gap:6px;" id="plate-local-pdf-actions">
                  <span style="font-size:11.5px;color:var(--text-muted);">Chargement du PDF local…</span>
                </div>
              </div>
              <div id="plate-local-pdf-host" style="flex:1;min-height:420px;border:1px solid var(--border);border-radius:8px;overflow:hidden;background:#1e293b;">
                <div style="padding:24px;text-align:center;color:#cbd5e1;">Chargement de la fiche PDF MIAC 2…</div>
              </div>
            </div>
          ` : activeViewMode === 'pdf' && pdfUrl ? `
            <div class="plate-sia-card">
              <div style="font-size:34px;margin-bottom:6px;">📑</div>
              <h3 style="margin:0 0 6px;">Carte Officielle eAIP SIA — ${esc(p.icao)} (${esc(p.proc.n)})</h3>
              <p style="margin:0 0 14px;font-size:12.5px;color:var(--text-muted);max-width:560px;">
                Le serveur du SIA (<code>sia.aviation-civile.gouv.fr</code>) interdit l'affichage intégré dans un cadre (<code>X-Frame-Options: SAMEORIGIN</code>).
                Ouvrez directement le PDF officiel dans un nouvel onglet (zoom tactile natif sur iPad &amp; PC) :
              </p>
              <div class="flex-row" style="justify-content:center;gap:10px;flex-wrap:wrap;">
                <a href="${esc(pdfUrl)}" target="_blank" rel="noopener" class="btn btn-primary" style="min-height:42px;padding:8px 18px;font-size:13.5px;">
                  📑 Ouvrir le PDF officiel SIA (${esc(pdfUrl.split('/').pop())}) ↗
                </a>
                ${eaipAdUrl ? `
                  <a href="${esc(eaipAdUrl)}" target="_blank" rel="noopener" class="btn" style="min-height:42px;padding:8px 14px;font-size:13px;">
                    📚 Toutes les cartes eAIP ${esc(p.icao)} (ADC / IAC / SID / STAR) ↗
                  </a>
                ` : ''}
              </div>
              <div style="margin-top:16px;font-size:11.5px;color:var(--text-muted);">
                Astuce hors-ligne : vous pouvez aussi exporter la <b>Fiche Synthétique</b> en PDF A5 grâce au bouton vert <b>📄 Exporter Fiche PDF (A5)</b> en haut.
              </div>
            </div>
          ` : `
            <div class="plate-grid" id="plate-capture-area">
              <div class="plate-visual-col">
                <div class="plate-card-lbl">Vue en plan (à l'échelle · 100 % hors-ligne)</div>
                ${planSvg}
                ${profSvg ? `<div class="plate-card-lbl" style="margin-top:8px;">Profil vertical indicatif</div>${profSvg}` : ''}
              </div>
              <div class="plate-table-col">
                <div class="plate-card-lbl">${isMiac2 ? 'Segments MIAC 2 / Couche Locale' : 'Segments officiels SIA'} (${(p.legsDetail || []).length} points)</div>
                ${legsHtml}
              </div>
            </div>
          `}
        </div>
      </div>
    `;

    overlay.classList.remove('hidden');

    // Async mount local IndexedDB PDF Blob URL if in local-pdf mode
    if (activeViewMode === 'local-pdf' && curLocalPdf && global.Miac2Manager) {
      const sel = document.getElementById('plate-local-pdf-sel');
      if (sel) {
        sel.onchange = () => {
          activeLocalPdfId = sel.value;
          renderOverlay(items);
        };
      }
      global.Miac2Manager.getPdfBlobUrl(curLocalPdf.id).then(blobUrl => {
        const host = document.getElementById('plate-local-pdf-host');
        const acts = document.getElementById('plate-local-pdf-actions');
        if (!host) return;
        if (!blobUrl) {
          host.innerHTML = `<div style="padding:28px;text-align:center;color:#fca5a5;">PDF introuvable dans IndexedDB. Réimportez-le dans l'onglet 🎖 MIAC 2.</div>`;
          return;
        }
        if (acts) {
          acts.innerHTML = `
            <a href="${blobUrl}" target="_blank" rel="noopener" class="btn btn-sm btn-primary">↗ Plein écran / iPad</a>
            <a href="${blobUrl}" download="${esc(curLocalPdf.name)}" class="btn btn-sm btn-success">⬇ Télécharger</a>
          `;
        }
        host.innerHTML = `<iframe src="${blobUrl}" title="${esc(curLocalPdf.name)}" class="miac2-pdf-frame"></iframe>`;
      });
    }

    overlay.onclick = async e => {
      if (e.target === overlay) { overlay.classList.add('hidden'); overlay.innerHTML = ''; return; }
      const closeBtn = e.target.closest('[data-plate-cmd="close"]');
      if (closeBtn) { overlay.classList.add('hidden'); overlay.innerHTML = ''; return; }
      const expBtn = e.target.closest('[data-plate-cmd="export-pdf"]');
      if (expBtn && global.PdfExport) {
        expBtn.disabled = true;
        expBtn.textContent = '⏳ PDF…';
        try {
          const sheetHtml = `
            <div class="card">
              <div class="card-header navy-hdr">
                <span>${esc(cur.tag)} — ${esc(p.icao)} ${esc(p.proc.n)} ${p.proc.r ? '(' + esc(p.proc.r) + ')' : ''}</span>
                <span>${p.procNm} Nm • eAIP SIA</span>
              </div>
              <div class="card-body" style="padding:8px;">
                ${planSvg}
                ${profSvg ? '<div style="margin-top:6px;">' + profSvg + '</div>' : ''}
                <div style="margin-top:8px;">${legsHtml}</div>
              </div>
            </div>`;
          const fname = `Fiche_${p.icao}_${String(p.proc.n || 'PROC').replace(/[^A-Za-z0-9_-]+/g, '_')}.pdf`;
          const res = await global.PdfExport.generateMultiSheetPdf([{ id: 'proc_plate_a5', label: p.proc.n, html: sheetHtml }], fname);
          if (res.canNativeShare) {
            try { await global.PdfExport.triggerNativeShare(res.blob, res.filename); }
            catch (se) { global.PdfExport.triggerDownload(res.url, res.filename); }
          } else {
            global.PdfExport.triggerDownload(res.url, res.filename);
          }
        } catch (err) {
          alert('Export PDF impossible : ' + (err.message || err));
        } finally {
          expBtn.disabled = false;
          expBtn.textContent = '📄 Exporter Fiche PDF (A5)';
        }
        return;
      }
      const tabBtn = e.target.closest('[data-plate-key]');
      if (tabBtn) {
        activePlateKey = tabBtn.dataset.plateKey;
        renderOverlay(items);
        return;
      }
      const modeBtn = e.target.closest('[data-plate-mode]');
      if (modeBtn) {
        activeViewMode = modeBtn.dataset.plateMode;
        renderOverlay(items);
      }
    };
  }

  function refreshIfOpen(navComputed) {
    const overlay = document.getElementById('proc-plate-overlay');
    if (!overlay || overlay.classList.contains('hidden')) return;
    const items = collectActiveProcedures(navComputed);
    if (items.length) renderOverlay(items);
  }

  global.ProcPlate = {
    openPlateModal,
    openSingleProc,
    refreshIfOpen,
    collectActiveProcedures,
    renderPlanViewSvg,
    renderProfileSvg
  };
})(window);
