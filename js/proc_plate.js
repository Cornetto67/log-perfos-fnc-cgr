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
  let activeViewMode = 'plate'; // 'plate' | 'pdf'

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
    const pdfUrl = p.proc && p.proc.u ? p.proc.u : '';

    const planSvg = renderPlanViewSvg(p, cur.col);
    const profSvg = renderProfileSvg(p, cur.col);

    const legsHtml = `
      <div class="table-wrap" style="border:1px solid var(--border);border-radius:8px;overflow:auto;">
        <table class="proc-legs-table">
          <thead>
            <tr><th>#</th><th>Point</th><th>Leg</th><th>Rm</th><th>Dist</th><th>Altitude</th><th>Pente / Rmk</th></tr>
          </thead>
          <tbody>
            ${(p.legsDetail || []).map((lg, idx) => `
              <tr>
                <td class="center mono">${idx + 1}</td>
                <td class="mono" style="font-weight:800;">${esc(lg.wp)}</td>
                <td class="center mono" style="color:var(--text-muted);">${esc(lg.path)}</td>
                <td class="center mono">${lg.mag != null ? String(lg.mag).padStart(3, '0') + '°' : '—'}</td>
                <td class="center mono">${lg.dist != null ? lg.dist + ' Nm' : '—'}</td>
                <td class="center mono" style="font-weight:700;">${esc(lg.altStr || '—')}</td>
                <td class="center mono" style="color:${cur.col};font-weight:700;">${esc(lg.vert || '')}</td>
              </tr>
            `).join('')}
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
              Longueur procédure : <b>${p.procNm} Nm</b> • Surlongueur Log : <b>+${p.extraNm} Nm</b> • Source : eAIP France SIA
            </div>
          </div>
          <div class="flex-row" style="gap:6px;">
            ${pdfUrl ? `<a href="${esc(pdfUrl)}" target="_blank" rel="noopener" class="btn btn-sm btn-primary">↗ PDF SIA officiel</a>` : ''}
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

        <!-- View Mode Switch: Offline Synthetic Plate vs Embedded Official SIA PDF -->
        <div class="plate-mode-bar">
          <div class="regime-toggle">
            <button type="button" class="${activeViewMode === 'plate' ? 'active' : ''}" data-plate-mode="plate">🧭 Fiche Synthétique (100 % Hors-ligne)</button>
            ${pdfUrl ? `<button type="button" class="${activeViewMode === 'pdf' ? 'active' : ''}" data-plate-mode="pdf">📑 Fiche PDF Officielle SIA (en ligne)</button>` : ''}
          </div>
          ${pdfUrl ? `<span style="font-size:11px;color:var(--text-muted);">Si l'aperçu PDF est bloqué sur iPad, touchez <b>↗ PDF SIA officiel</b>.</span>` : ''}
        </div>

        <div class="plate-body">
          ${activeViewMode === 'pdf' && pdfUrl ? `
            <div class="plate-pdf-wrap">
              <iframe src="${esc(pdfUrl)}" class="plate-pdf-iframe" title="Fiche PDF SIA ${esc(p.proc.n)}"></iframe>
            </div>
          ` : `
            <div class="plate-grid">
              <div class="plate-visual-col">
                <div class="plate-card-lbl">Vue en plan (à l'échelle · 100 % hors-ligne)</div>
                ${planSvg}
                ${profSvg ? `<div class="plate-card-lbl" style="margin-top:8px;">Profil vertical indicatif</div>${profSvg}` : ''}
              </div>
              <div class="plate-table-col">
                <div class="plate-card-lbl">Segments officiels SIA (${(p.legsDetail || []).length} points)</div>
                ${legsHtml}
              </div>
            </div>
          `}
        </div>
      </div>
    `;

    overlay.classList.remove('hidden');

    overlay.onclick = e => {
      if (e.target === overlay) { overlay.classList.add('hidden'); return; }
      const closeBtn = e.target.closest('[data-plate-cmd="close"]');
      if (closeBtn) { overlay.classList.add('hidden'); return; }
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

  global.ProcPlate = {
    openPlateModal,
    collectActiveProcedures,
    renderPlanViewSvg,
    renderProfileSvg
  };
})(window);
