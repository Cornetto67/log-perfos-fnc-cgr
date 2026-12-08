/* ==========================================================================
   views_core.js — Rendu des onglets Log (Etape 1/2 + Journal de Nav)
   et Performances (AS-555 Fennec & AS-532 Cougar)
   ========================================================================== */

(function (global) {
  'use strict';

  function esc(s) {
    if (s == null) return '';
    return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }

  function fmt(v, dec = 1) {
    if (v == null || v === '' || (typeof v === 'number' && isNaN(v))) return '—';
    if (typeof v === 'string') return esc(v);
    return dec === 0 ? String(Math.round(v)) : Number(v).toFixed(dec);
  }

  function fmtDeg(v) {
    if (v == null || isNaN(v)) return '—';
    return String(Math.round(v)).padStart(3, '0') + '°';
  }

  function fuelBadge(val) {
    if (val === 'OK') return `<span class="pill pill-ok">OK</span>`;
    if (val === 'JAMAIS') return `<span class="pill pill-danger">JAMAIS</span>`;
    if (!val || val === '—') return '—';
    return `<span class="pill pill-warn">${esc(val)}</span>`;
  }

  function limitClass(val) {
    if (val === 'Hors limites' || val === 'Voir courbes' || val === 'JAMAIS') return 'text-danger';
    return '';
  }

  function fmtFuelCell(val, unit) {
    if (val == null || isNaN(val)) return '';
    return Math.round(val) + (unit === '%' ? '%' : ' ' + unit);
  }

  // Helper to build the exact Excel 50/50 staggered CSS Grid navigation table
  // Every branch (Rm/Cm, Dist, Tsv, Tc, TR0 branche, Z prévue/sécu) straddles
  // the EXACT horizontal midpoint between waypoint i and waypoint i+1!
  function buildStaggeredTable(opts) {
    const {
      key, block, count, points, segments, stPts, stLegs,
      tr0Prevu, tr0Mini, miniTotal, unit, isStage2, linkedFirstCode,
      showMiniTotal, totalDist, totalTsv, totalTc, totalTr0, windSpd, footerArrow
    } = opts;

    const hasWind = Number(windSpd) > 0;
    const gridCls = count === 10 ? 'stagger-main' : 'stagger-dgmt';
    let cells = '';

    // Row 1: Headers (cols 1..10)
    const headers = [
      'freq / coord', 'Points', 'Rm', 'Dist', 'Tsv', 'Tc',
      'TR0<br>branche', 'TR0 prévu',
      showMiniTotal ? 'TR0 mini<br><span style="color:var(--danger-text);">mini total</span>' : '<span style="color:var(--danger-text);">TR0 mini</span>',
      'Z prévue<br><span style="color:var(--danger-text);">Z sécu</span>'
    ];
    headers.forEach((h, cIdx) => {
      cells += `<div class="sg-cell sg-hdr" style="grid-column:${cIdx + 1};grid-row:1;">${h}</div>`;
    });

    // Top half-row spacers (row 2) on branch columns (3, 4, 5, 6, 7, 10)
    cells += `<div class="sg-cell sg-spacer" style="grid-column:3;grid-row:2;">${hasWind ? 'Cm' : ''}</div>`;
    cells += `<div class="sg-cell sg-spacer" style="grid-column:4;grid-row:2;">dist supp.</div>`;
    [5, 6, 7, 10].forEach(col => {
      cells += `<div class="sg-cell sg-spacer" style="grid-column:${col};grid-row:2;"></div>`;
    });

    // Waypoint cells (i = 0..count-1) -> grid-row: (2 + 2*i) / span 2
    for (let i = 0; i < count; i++) {
      const rStart = 2 + 2 * i;
      const pt = points[i];
      const stPt = stPts[i];
      const isLockedFirst = (block === 'dgmt' && i === 0) || (block === 'main' && isStage2 && i === 0 && linkedFirstCode);
      const bindPrefix = block === 'main' ? `${key}.pts.${i}` : `${key}.dgmtPts.${i}`;
      const hasNavaid = !!(pt.navaidFreq || pt.navaidMorse);

      // Col 1: freq / coord
      cells += `
        <div class="sg-cell sg-freq cream-cell" style="grid-column:1;grid-row:${rStart} / span 2;">
          <input type="text" class="log-inp freq-inp" data-bind="${bindPrefix}.freqSup" value="${esc(stPt.freqSup)}">
          <input type="text" class="log-inp freq-inp" data-bind="${bindPrefix}.freqInf" value="${esc(stPt.freqInf)}">
        </div>`;

      // Col 2: Points
      cells += `
        <div class="sg-cell sg-pt pt-cell-wrap ${isLockedFirst ? '' : 'cream-cell'}" style="grid-column:2;grid-row:${rStart} / span 2;">
          ${isLockedFirst
            ? `<div class="mono" style="font-weight:800;font-size:12px;">${esc(pt.code || '')}</div>`
            : `<input type="text" class="log-inp pt-code" style="padding-right:16px;" data-pt-input="${key}.${block}.${i}"
                data-bind="${bindPrefix}.code" value="${esc(stPt.code)}" autocomplete="off">`}
          ${pt.code && !pt.found ? `<div class="pt-unknown" style="font-size:9px;">Inconnu <button type="button" class="no-print" style="font-size:9px;padding:0 3px;" data-action="create-unknown-point" data-code="${esc(pt.code)}">+</button></div>` : ''}
          ${hasNavaid ? `<div class="log-pt-navaid">${esc(pt.navaidFreq)}</div>${pt.navaidMorse ? `<div class="log-pt-morse">${esc(pt.navaidMorse)}</div>` : ''}` : ''}
          ${!isLockedFirst ? `<div class="pt-mini-btns no-print">
            ${block === 'main' ? `<button type="button" title="Insérer au-dessus" data-action="insert-pt" data-stage="${key}" data-block="main" data-idx="${i}">+</button>` : ''}
            <button type="button" title="Supprimer" data-action="remove-pt" data-stage="${key}" data-block="${block}" data-idx="${i}">×</button>
          </div>` : ''}
        </div>`;

      // Col 8: TR0 prévu & Col 9: TR0 mini / mini total
      const pFuel = tr0Prevu[i];
      const mFuel = tr0Mini[i];
      const mTot = miniTotal ? miniTotal[i] : null;
      const isLow = (pFuel != null && mFuel != null && pFuel < mFuel);

      cells += `
        <div class="sg-cell log-val ${isLow ? 'text-danger' : ''}" style="grid-column:8;grid-row:${rStart} / span 2;">
          ${pFuel != null ? fmtFuelCell(pFuel, unit) : ''}
        </div>
        <div class="sg-cell" style="grid-column:9;grid-row:${rStart} / span 2;">
          ${mFuel != null ? `<div class="log-mini-main ${block === 'dgmt' || !showMiniTotal ? 'text-danger' : ''}">${fmtFuelCell(mFuel, unit)}</div>` : ''}
          ${showMiniTotal && mTot != null ? `<div class="log-mini-tot">${fmtFuelCell(mTot, unit)}</div>` : ''}
        </div>`;
    }

    // Branch cells (i = 0..count-2) -> grid-row: (3 + 2*i) / span 2 (EXACTLY 50/50 between point i and point i+1!)
    for (let i = 0; i < count - 1; i++) {
      const rStart = 3 + 2 * i;
      const seg = segments[i];
      const stLeg = stLegs[i];
      const legPrefix = block === 'main' ? `${key}.legs.${i}` : `${key}.dgmtLegs.${i}`;
      const showDistSupp = stLeg.distSupp && Number(stLeg.distSupp) !== 0;

      // Col 3: Rm / Cm
      cells += `
        <div class="sg-cell" style="grid-column:3;grid-row:${rStart} / span 2;">
          ${seg.valid ? `<div class="log-rm">${fmtDeg(seg.rmDisp)}</div>${hasWind ? `<div class="log-cm">${fmtDeg(seg.cmDisp)}</div>` : ''}` : ''}
        </div>`;

      // Col 4: Dist / +dist supp (auto-filled when an IFR procedure is active, otherwise manual!)
      const isProcAuto = !!(seg && seg.procAuto);
      const effDistSupp = isProcAuto ? seg.distSupp : (stLeg.distSupp || '');
      const showEffSupp = effDistSupp !== '' && Number(effDistSupp) !== 0;
      cells += `
        <div class="sg-cell" style="grid-column:4;grid-row:${rStart} / span 2;">
          ${seg.valid ? `<div class="log-dist">${Math.round(seg.distBase)} Nm</div>` : ''}
          ${isProcAuto
            ? `<button type="button" class="proc-supp-pill no-print" title="Surlongueur calculée par la procédure IFR (cliquer pour détail)"
                data-action="open-proc-modal" data-stage="${key}" data-role="${i === 0 ? 'dep' : 'arr'}">+${effDistSupp} proc</button>`
            : `<input type="number" inputmode="decimal" step="1" class="log-inp supp-inp cream-cell"
                title="Distance supplémentaire (+Nm)"
                data-bind="${legPrefix}.distSupp" value="${stLeg.distSupp || ''}">`}
          ${showEffSupp ? `<div class="print-only" style="font-size:6.5pt;">+ ${effDistSupp} Nm</div>` : ''}
        </div>`;

      // Col 5: Tsv, Col 6: Tc, Col 7: TR0 branche
      cells += `
        <div class="sg-cell log-val" style="grid-column:5;grid-row:${rStart} / span 2;">${seg.valid ? Math.round(seg.tsv) + ' min' : ''}</div>
        <div class="sg-cell log-val" style="grid-column:6;grid-row:${rStart} / span 2;">${seg.valid && (hasWind || block === 'main') ? Math.round(seg.tc) + ' min' : ''}</div>
        <div class="sg-cell log-val" style="grid-column:7;grid-row:${rStart} / span 2;">${seg.valid ? fmtFuelCell(seg.tr0, unit) : ''}</div>`;

      // Col 10: Z prévue / Z sécu
      cells += `
        <div class="sg-cell cream-cell" style="grid-column:10;grid-row:${rStart} / span 2;align-items:stretch;">
          <input type="text" class="log-inp alt-inp" data-bind="${legPrefix}.altPrev" value="${esc(stLeg.altPrev)}">
          <input type="text" class="log-inp alt-inp alt-secu" data-bind="${legPrefix}.altMini" value="${esc(stLeg.altMini)}">
        </div>`;
    }

    // Bottom half-row spacers (row 2*count + 1) on branch columns (3, 4, 5, 6, 7, 10)
    const lastHalfRow = 2 * count + 1;
    [3, 4, 5, 6, 7, 10].forEach(col => {
      cells += `<div class="sg-cell sg-spacer" style="grid-column:${col};grid-row:${lastHalfRow};"></div>`;
    });

    // Total Row (row 2*count + 2)
    const totRow = 2 * count + 2;
    const hasTotal = totalDist > 0;
    cells += `
      <div class="sg-cell sg-total" style="grid-column:1 / span 3;grid-row:${totRow};">Total</div>
      <div class="sg-cell sg-total" style="grid-column:4;grid-row:${totRow};">${hasTotal ? Math.round(totalDist) + ' Nm' : ''}</div>
      <div class="sg-cell sg-total" style="grid-column:5;grid-row:${totRow};">${hasTotal ? Math.round(totalTsv) + ' min' : ''}</div>
      <div class="sg-cell sg-total" style="grid-column:6;grid-row:${totRow};">${hasTotal ? Math.round(totalTc) + ' min' : ''}</div>
      <div class="sg-cell sg-total" style="grid-column:7;grid-row:${totRow};">${hasTotal ? fmtFuelCell(totalTr0, unit) : ''}</div>
      <div class="sg-cell sg-arrow" style="grid-column:8 / span 3;grid-row:${totRow};">${footerArrow}</div>`;

    return `<div class="stagger-grid ${gridCls}">${cells}</div>`;
  }

  // =========================================================================
  // 1. LOG DE NAVIGATION + JOURNAL DE NAVIGATION (EXACT A4 LANDSCAPE SHEET!)
  // =========================================================================
  function renderLogView(stageNum, state, computed, ui) {
    const key = stageNum === 1 ? 'etape1' : 'etape2';
    const st = state[key];
    const res = computed[key];
    const unit = computed.unit;
    const fl = res.fuel;
    const stReg = res.regime;
    const showMiniTotal = stageNum === 1 && res.mainMiniTotal.some(v => v != null);

    // Build Main 10-point staggered table
    const mainTableHtml = buildStaggeredTable({
      key, block: 'main', count: 10,
      points: res.main.points, segments: res.main.segments,
      stPts: st.pts, stLegs: st.legs,
      tr0Prevu: res.mainTr0Prevu, tr0Mini: res.mainTr0Mini,
      miniTotal: res.mainMiniTotal, unit,
      isStage2: stageNum === 2, linkedFirstCode: computed.etape1.arr,
      showMiniTotal,
      totalDist: res.main.totals.dist, totalTsv: res.main.totals.tsv,
      totalTc: res.main.totals.tc, totalTr0: res.main.totals.tr0,
      windSpd: st.windSpd,
      footerArrow: '↑ (4+5)'
    });

    // Build Dégagement 5-point staggered table
    const dgmtTableHtml = buildStaggeredTable({
      key, block: 'dgmt', count: 5,
      points: res.dgmt.points, segments: res.dgmt.segments,
      stPts: st.dgmtPts, stLegs: st.dgmtLegs,
      tr0Prevu: res.dgmtTr0Prevu, tr0Mini: res.dgmtTr0Mini,
      miniTotal: null, unit,
      isStage2: false, linkedFirstCode: '',
      showMiniTotal: false,
      totalDist: res.dgmt.totals.dist, totalTsv: res.dgmt.totals.tsv,
      totalTc: res.dgmt.totals.tc, totalTr0: res.dgmt.totals.tr0,
      windSpd: st.dgmtWindSpd,
      footerArrow: '↑ (5) Rés finale'
    });

    const depProcs = (global.ProcEngine && res.dep) ? global.ProcEngine.getDepProcedures(res.dep) : [];
    const starProcs = (global.ProcEngine && res.arr) ? global.ProcEngine.getStarProcedures(res.arr) : [];
    const iapProcs = (global.ProcEngine && res.arr) ? global.ProcEngine.getIapProcedures(res.arr) : [];
    const activeDepProc = res.procedures && res.procedures.dep;
    const activeStarProc = res.procedures && res.procedures.star;
    const activeIapProc = res.procedures && res.procedures.iap;
    const arrExtraNm = res.procedures ? res.procedures.arrExtraNm : 0;

    // Right half: 8 authentic Journal de Navigation boxes
    const jdnState = (state.jdn && state.jdn[key]) || {};
    let jdnBoxes = '';
    for (let i = 0; i < 8; i++) {
      const box = jdnState[i] || {};
      jdnBoxes += `
        <table class="jdn-pt-box">
          <tr>
            <td colspan="4" class="jdn-pt-hdr">
              <div style="display:flex;align-items:center;gap:4px;">
                <span>Pt :</span>
                <input type="text" class="jdn-cell-inp upper" style="flex:1;" data-bind="jdn.${key}.${i}.pt" value="${esc(box.pt || '')}">
              </div>
            </td>
          </tr>
          <tr>
            <td><span class="jdn-cell-lbl">Rm</span><input class="jdn-cell-inp" data-bind="jdn.${key}.${i}.rm" value="${esc(box.rm || '')}"></td>
            <td><span class="jdn-cell-lbl">Vp</span><input class="jdn-cell-inp" data-bind="jdn.${key}.${i}.vp" value="${esc(box.vp || '')}"></td>
            <td><span class="jdn-cell-lbl">Dist</span><input class="jdn-cell-inp" data-bind="jdn.${key}.${i}.dist" value="${esc(box.dist || '')}"></td>
            <td><span class="jdn-cell-lbl">HEA</span><input class="jdn-cell-inp" data-bind="jdn.${key}.${i}.hea" value="${esc(box.hea || '')}"></td>
          </tr>
          <tr>
            <td><span class="jdn-cell-lbl">Cm</span><input class="jdn-cell-inp" data-bind="jdn.${key}.${i}.cm" value="${esc(box.cm || '')}"></td>
            <td><span class="jdn-cell-lbl">Vs</span><input class="jdn-cell-inp" data-bind="jdn.${key}.${i}.vs" value="${esc(box.vs || '')}"></td>
            <td><span class="jdn-cell-lbl">Écart TRO/mini</span><input class="jdn-cell-inp" data-bind="jdn.${key}.${i}.ecart" value="${esc(box.ecart || '')}"></td>
            <td><span class="jdn-cell-lbl">HRS</span><input class="jdn-cell-inp" data-bind="jdn.${key}.${i}.hrs" value="${esc(box.hrs || '')}"></td>
          </tr>
        </table>`;
    }

    return `
      <!-- Screen-Only Quick Action Toolbar (Exact Excel right-hand macro buttons) -->
      <div class="flex-between mb-8 no-print">
        <div class="flex-row">
          <button type="button" class="btn btn-primary" data-action="open-routes-modal" data-stage="${key}">📂 Gérer / Charger trajet</button>
          <button type="button" class="btn" data-action="save-route-prompt" data-stage="${key}">💾 Sauvegarder log</button>
          <button type="button" class="btn btn-sm" data-action="prefill-jdn" data-stage="${key}" title="Recopier les points de l'étape dans le Journal de Nav">↪ Remplir JdN</button>
          <button type="button" class="btn btn-sm" data-action="clear-jdn" data-stage="${key}" title="Vider le Journal de Nav pour impression vierge">⌫ Vider JdN</button>
        </div>
        <div class="flex-row">
          <button type="button" class="btn btn-sm" data-action="export-gpx" data-stage="${key}">⬇ GPX</button>
          <button type="button" class="btn btn-sm" data-action="import-gpx" data-stage="${key}">⬆ GPX</button>
          <button type="button" class="btn btn-sm btn-danger" data-action="reset-stage" data-stage="${key}">🗑 Réinitialiser</button>
          <button type="button" class="btn btn-sm btn-success" data-action="open-print-modal">📄 Exporter PDF A4</button>
        </div>
      </div>

      <!-- =================================================================
           AUTHENTIC A4 LANDSCAPE SHEET: LOG DE NAVIGATION + JOURNAL DE NAV
           ================================================================= -->
      <div class="a4-log-sheet">
        <!-- LEFT HALF: LOG DE NAVIGATION -->
        <div class="log-left-half">
          <h2 class="log-half-title">LOG DE NAVIGATION — ÉTAPE ${stageNum}</h2>

          <!-- Top Flight Identification & Wind Header (Exact Excel rows 2-4) -->
          <table class="log-grid-table" style="margin-bottom:4px;">
            <colgroup>
              <col style="width:18.5%;">
              <col style="width:22.5%;">
              <col style="width:23.5%;">
              <col style="width:17.5%;">
              <col style="width:18%;">
            </colgroup>
            <tr>
              <td class="hdr-cell">
                <div style="font-size:9.5px;color:var(--text-muted);">Appareil :</div>
                <div style="font-size:11.5px;font-weight:800;">${esc(state.aircraftType)}</div>
              </td>
              <td class="hdr-cell ${res.dep ? 'hdr-ad-clickable' : ''}" ${res.dep ? `data-action="open-proc-modal" data-stage="${key}" data-role="dep" title="Cliquer pour voir ou choisir la procédure de départ (SID)"` : ''}>
                <div class="mono" style="font-size:13px;font-weight:800;">${esc(res.dep || '—')}</div>
                <div style="font-size:9.5px;font-weight:600;color:var(--text-muted);">${esc(res.depDesc || '')}</div>
                ${activeDepProc
                  ? `<div class="hdr-proc-badge">🛫 ${esc(activeDepProc.proc.n)} (+${activeDepProc.extraNm} Nm)</div>`
                  : (depProcs.length ? `<div class="hdr-proc-hint no-print">🛫 ${depProcs.length} SID</div>` : '')}
              </td>
              <td class="hdr-cell ${res.arr ? 'hdr-ad-clickable' : ''}" ${res.arr ? `data-action="open-proc-modal" data-stage="${key}" data-role="arr" title="Cliquer pour voir ou choisir la STAR et/ou la percée (RNP / ILS)"` : ''}>
                <div class="mono" style="font-size:13px;font-weight:800;">→ ${esc(res.arr || '—')}</div>
                <div style="font-size:9.5px;font-weight:600;color:var(--text-muted);">${esc(res.arrDesc || '')}</div>
                ${activeStarProc || activeIapProc ? `
                  <div class="hdr-proc-stack">
                    ${activeStarProc ? `<span class="hdr-proc-badge hdr-proc-star">🛬 ${esc(activeStarProc.proc.n)}</span>` : ''}
                    ${activeIapProc ? `<span class="hdr-proc-badge hdr-proc-iap">🎯 ${esc(activeIapProc.proc.n)}</span>` : ''}
                    <span class="hdr-proc-extra">(+${arrExtraNm} Nm)</span>
                  </div>
                ` : ((starProcs.length || iapProcs.length)
                  ? `<div class="hdr-proc-hint no-print">${starProcs.length ? `🛬 ${starProcs.length} STAR` : ''}${starProcs.length && iapProcs.length ? ' · ' : ''}${iapProcs.length ? `🎯 ${iapProcs.length} Percée${iapProcs.length > 1 ? 's' : ''}` : ''}</div>`
                  : '')}
              </td>
              <td class="hdr-cell cream-cell">
                <div style="font-size:9.5px;color:var(--text-muted);">Indicatif :</div>
                <input type="text" class="log-inp upper center mono" data-bind="${key}.callsign" value="${esc(st.callsign || '')}">
              </td>
              <td class="hdr-cell cream-cell">
                <div style="font-size:9.5px;color:var(--text-muted);">Heure D/L prévue :</div>
                <input type="text" class="log-inp center mono" placeholder="13h00" data-bind="${key}.depTime" value="${esc(st.depTime || '')}">
              </td>
            </tr>
            <tr>
              <td class="hdr-cell">Vent MTO :</td>
              <td class="cream-cell">
                <div style="display:flex;align-items:center;justify-content:center;gap:2px;">
                  <input type="number" inputmode="numeric" class="log-inp center mono" style="width:48px;" data-bind="${key}.windDir" value="${st.windDir}">
                  <span>°</span>
                  <input type="number" inputmode="numeric" class="log-inp center mono" style="width:42px;" data-bind="${key}.windSpd" value="${st.windSpd}">
                  <span>Kt</span>
                </div>
              </td>
              <td class="cream-cell" colspan="3">
                <div style="display:flex;align-items:center;justify-content:center;gap:6px;">
                  <span style="font-weight:700;">Vp :</span>
                  <input type="number" inputmode="numeric" class="log-inp center mono" style="width:58px;font-weight:800;" data-bind="${key}.vp" value="${st.vp}">
                  <span style="font-weight:700;">Kt</span>
                </div>
              </td>
            </tr>
          </table>

          <!-- Main 10-Point Staggered Table -->
          ${mainTableHtml}

          <!-- Dégagement Header + 5-Point Staggered Table -->
          <table class="log-grid-table" style="margin-top:6px;margin-bottom:2px;">
            <colgroup>
              <col style="width:22%;">
              <col style="width:26%;">
              <col style="width:52%;">
            </colgroup>
            <tr>
              <td class="hdr-cell">DÉGAGEMENT :</td>
              <td class="hdr-cell" colspan="2">
                <span class="mono" style="font-size:12.5px;font-weight:800;">${esc(res.dgmtCode || '—')}</span>
                ${res.dgmtDesc ? `<span style="font-size:10px;color:var(--text-muted);margin-left:6px;">${esc(res.dgmtDesc)}</span>` : ''}
              </td>
            </tr>
            <tr>
              <td class="hdr-cell">Vent MTO :</td>
              <td class="cream-cell">
                <div style="display:flex;align-items:center;justify-content:center;gap:2px;">
                  <input type="number" inputmode="numeric" class="log-inp center mono" style="width:44px;" data-bind="${key}.dgmtWindDir" value="${st.dgmtWindDir}">
                  <span>°</span>
                  <input type="number" inputmode="numeric" class="log-inp center mono" style="width:38px;" data-bind="${key}.dgmtWindSpd" value="${st.dgmtWindSpd}">
                  <span>Kt</span>
                </div>
              </td>
              <td class="cream-cell">
                <div style="display:flex;align-items:center;justify-content:center;gap:6px;">
                  <span style="font-weight:700;">Vp :</span>
                  <input type="number" inputmode="numeric" class="log-inp center mono" style="width:54px;font-weight:800;" data-bind="${key}.dgmtVp" value="${st.dgmtVp || st.vp}">
                  <span style="font-weight:700;">Kt</span>
                </div>
              </td>
            </tr>
          </table>
          ${dgmtTableHtml}

          <!-- Bottom-Left: Authentic CARBURANT (1..8) + Notes Block -->
          <div class="bilan-wrap">
            <table class="bilan-table">
              <tr>
                <td class="hdr-cell" style="width:38%;">
                  <div style="font-size:9.5px;">Régime de vol :</div>
                  <div style="display:flex;justify-content:center;gap:3px;margin-top:2px;">
                    <button type="button" class="btn btn-sm ${stReg === 'IFR' ? 'btn-primary' : ''}" style="min-height:22px;padding:0 7px;font-size:10.5px;" data-action="set-stage-regime" data-stage="${key}" data-val="IFR">IFR</button>
                    <button type="button" class="btn btn-sm ${stReg === 'VFR' ? 'btn-primary' : ''}" style="min-height:22px;padding:0 7px;font-size:10.5px;" data-action="set-stage-regime" data-stage="${key}" data-val="VFR">VFR</button>
                  </div>
                </td>
                <td colspan="2" class="hdr-cell" style="font-size:12px;letter-spacing:0.5px;">CARBURANT (${esc(unit)})</td>
              </tr>
              <tr>
                <td class="b-lbl">1- forfait M/R-roulage</td>
                <td class="b-hint">Fennec 5% - Puma 100L - Cougar 80kg</td>
                <td class="b-val cream-cell">
                  <input type="number" inputmode="decimal" step="0.5" class="log-inp num" style="text-align:right;" data-bind="${key}.forfaitMr" value="${st.forfaitMr != null ? st.forfaitMr : fmt(fl.f1_forfait, 0)}">
                </td>
              </tr>
              <tr>
                <td class="b-lbl">2- conso d'étape</td>
                <td class="b-hint">procédure = forfait ou conso réelle</td>
                <td class="b-val">${fmtFuelCell(fl.f2_consoEtape, unit)}</td>
              </tr>
              <tr>
                <td class="b-lbl">3- réserve de route</td>
                <td class="b-hint">IFR : 10% de (2) - VFR : 5% de (2)</td>
                <td class="b-val">${fmtFuelCell(fl.f3_resRoute, unit)}</td>
              </tr>
              <tr>
                <td class="b-lbl">4- Dégagement</td>
                <td class="b-hint">${esc(res.dgmtCode || '')}</td>
                <td class="b-val">${fmtFuelCell(fl.f4_dgmt, unit)}</td>
              </tr>
              <tr>
                <td class="b-lbl">5- Réserve finale</td>
                <td class="b-hint">IFR : 30' Vi att 1500' - VFR : 20'</td>
                <td class="b-val cream-cell">
                  <input type="number" inputmode="decimal" step="1" class="log-inp num" style="text-align:right;" data-bind="${key}.reserveFinale" value="${st.reserveFinale != null ? st.reserveFinale : fmt(fl.f5_resFinale, 0)}">
                </td>
              </tr>
              <tr style="background:#e2e8f0;">
                <td class="b-lbl">6- Total mini</td>
                <td class="b-hint" style="font-weight:800;color:var(--text);">
                  ${stageNum === 1 && fl.f6_totalMini12 != null
                    ? `<em>étapes 1+2 :</em> <span class="mono text-danger">${fmtFuelCell(fl.f6_totalMini12, unit)}</span> &nbsp; <em>étape :</em>`
                    : `<em>étape ${stageNum} :</em>`}
                </td>
                <td class="b-val text-danger">${fmtFuelCell(fl.f6_totalMiniEtape, unit)}</td>
              </tr>
              <tr class="${fl.f7_carbuSup < 0 ? 'fuel-row-danger' : ''}">
                <td class="b-lbl">7- Carbu sup</td>
                <td class="b-hint">${stageNum === 1 ? '(8) − (6)' : 'Reste Ét.1 − (6) + Avit.'}</td>
                <td class="b-val ${fl.f7_carbuSup < 0 ? 'text-danger' : ''}">${fmtFuelCell(fl.f7_carbuSup, unit)}</td>
              </tr>
              <tr class="${fl.overCapacity || fl.underMinimum ? 'fuel-row-danger' : ''}">
                <td class="b-lbl">8- Total embarqué</td>
                ${stageNum === 1
                  ? `<td colspan="2" class="b-val cream-cell" style="text-align:center;">
                      <input type="number" inputmode="decimal" step="1" class="log-inp center mono" style="font-weight:800;" data-bind="etape1.totalEmbarque" value="${st.totalEmbarque != null ? st.totalEmbarque : Math.round(fl.f8_totalEmbarque)}">
                    </td>`
                  : `<td class="b-val" style="text-align:center;background:#e2e8f0;">${fmtFuelCell(fl.f8_totalEmbarque, unit)}</td>
                     <td class="b-val cream-cell" title="Complément avitaillement">
                      <input type="number" inputmode="decimal" step="1" class="log-inp num" style="text-align:right;" data-bind="etape2.complementAvit" value="${st.complementAvit || 0}">
                     </td>`}
              </tr>
            </table>
            <div class="bilan-notes">
              <div class="bilan-notes-hdr">Notes${stageNum === 2 ? ' &nbsp; <span style="font-size:9px;font-weight:600;">(← Avit. en bas)</span>' : ''}</div>
              <textarea placeholder="Notes de vol, clairances, ATIS..." data-bind="${key}.notes">${esc(st.notes || '')}</textarea>
            </div>
          </div>
          ${fl.overCapacity ? `<div class="pill pill-danger mt-8 no-print">⚠ Dépassement plein max (${fmt(fl.maxCapInUnit, 0)} ${esc(unit)})</div>` : ''}
          ${fl.underMinimum ? `<div class="pill pill-danger mt-8 no-print">⚠ Carburant inférieur au minimum réglementaire !</div>` : ''}
        </div>

        <!-- RIGHT HALF: JOURNAL DE NAVIGATION (ALWAYS PAIRED & PRINTABLE A4 LANDSCAPE!) -->
        <div class="log-right-half">
          <h2 class="log-half-title">JOURNAL DE NAVIGATION</h2>

          <!-- Top Checklists Strip (EXACT Excel text N2:Y7) -->
          <table class="jdn-top-table">
            <colgroup>
              <col style="width:16%;">
              <col style="width:16%;">
              <col style="width:20%;">
              <col style="width:15%;">
              <col style="width:18%;">
              <col style="width:15%;">
            </colgroup>
            <tr>
              <td style="vertical-align:middle;">
                <div style="font-weight:800;font-size:9.5px;">Heure R/L :</div>
                <input type="text" class="jdn-cell-inp" placeholder="____" data-bind="jdn.${key}.rl" value="${esc(jdnState.rl || '')}">
                <div style="font-weight:800;font-size:9.5px;margin-top:6px;">Heure D/L :</div>
                <input type="text" class="jdn-cell-inp" placeholder="____" data-bind="jdn.${key}.dl" value="${esc(jdnState.dl || '')}">
              </td>
              <td class="jdn-gray">A/V POINT<br>TOURNANT</td>
              <td class="jdn-list">
                TRAJ : cap, Vi, alti<br>
                CHRONO<br>
                RADIO<br>
                RADIONAV : FISC<br>
                HEA<br>
                PÉTROLE
              </td>
              <td class="jdn-gray">ACTIONS MISE<br>EN CROISIÈRE</td>
              <td class="jdn-list">
                TRAJ : cap, Vi, alti<br>
                CHRONO<br>
                RADIO<br>
                RADIONAV (PA)<br>
                HEA dégrossie, index<br>
                PÉTROLE dégrossi
              </td>
              <td class="jdn-list" style="border-left:1.5px dashed var(--border-strong);">
                <strong>C/L CROISIÈRE</strong><br>
                Vs, Vp, Vw<br>
                HEA (index), PÉTROLE<br>
                JOURNAL DE NAV<br>
                NEXT LEG (Vs, δ)<br>
                HEA IAF (MTO, ↘)
              </td>
            </tr>
          </table>

          <!-- 8 Waypoint Boxes + Tall Notes Box -->
          <div class="jdn-body-grid">
            <div class="jdn-pts-stack">
              ${jdnBoxes}
            </div>
            <div class="jdn-notes-col">
              <div class="bilan-notes-hdr">Notes</div>
              <textarea placeholder="Notes en vol (clairances, QNH, fréquences, tops)..." data-bind="jdn.${key}.notes">${esc(jdnState.notes || '')}</textarea>
            </div>
          </div>
        </div>
      </div>

      <div class="sheet-footer-note">Log+Perfos FNC-CGR v1.4 — Format imprimable A4 Paysage</div>

      <!-- Screen-Only Bottom Row: Interactive Mini-Map (Click -> Full Screen!) + Calculation Params -->
      <div class="log-bottom-row no-print">
        <div class="minimap-card" data-action="open-full-map" data-stage="${stageNum}" role="button" tabindex="0" aria-label="Agrandir la carte de l'itinéraire">
          <div class="minimap-hdr">
            <span>🗺 Itinéraire — Étape ${stageNum} (${esc(res.dep || '—')} → ${esc(res.arr || '—')})</span>
            <span style="font-size:11px;opacity:.85;">⤢ Agrandir</span>
          </div>
          <div id="mini-map-${key}" class="minimap-canvas"></div>
          <div class="minimap-expand-hint">Cliquer pour agrandir (OACI 1/500k · 1/1M · Routier · Routes IFR/VFR)</div>
        </div>

        <div class="card" style="margin:0;">
          <div class="card-header">
            <span>⚙ Paramètres de calcul (lignes 73–77)</span>
            <div class="flex-row">
              <span style="font-size:12px;">Unité :</span>
              ${['%', 'L', 'kg'].map(u => `
                <button type="button" class="btn btn-sm ${unit === u ? 'btn-primary' : ''}" style="min-height:28px;padding:2px 9px;"
                  data-action="switch-fuel-unit" data-unit="${u}">${u}</button>
              `).join('')}
              ${stageNum === 1 ? `
                <button type="button" class="btn btn-sm" data-action="set-max-fuel" data-stage="etape1">Plein max (${fmt(fl.maxCapInUnit, 0)} ${esc(unit)})</button>
                <button type="button" class="btn btn-sm" data-action="set-min-fuel" data-stage="etape1">Mini (${fmt(fl.f6_totalMiniEtape, 1)})</button>
              ` : ''}
            </div>
          </div>
          <div class="card-body">
            <!-- Sélecteurs rapides Procédures IFR séparés : SID / STAR (optionnelle) / Percée (RNP, ILS...) -->
            <div class="proc-selector-bar proc-selector-3">
              <div class="proc-sel-box">
                <label>🛫 Départ SID — ${esc(res.dep || '—')} ${activeDepProc ? `<span class="proc-extra-tag proc-tag-sid">+${activeDepProc.extraNm} Nm</span>` : ''}</label>
                <div style="display:flex;gap:4px;">
                  <select class="cell-input" style="font-size:12px;min-height:34px;" data-bind="${key}.depProc" ${depProcs.length ? '' : 'disabled'}>
                    <option value="">${depProcs.length ? 'Aucune (départ direct / manuel)' : 'Aucune SID publiée'}</option>
                    ${depProcs.map(p => `<option value="${esc(p.id)}" ${st.depProc === p.id ? 'selected' : ''}>${esc(p.n)}${p.r ? ' • ' + esc(p.r) : ''} (${p.d} Nm)</option>`).join('')}
                  </select>
                  ${activeDepProc ? `<button type="button" class="btn btn-sm" style="min-height:34px;padding:0 8px;" data-action="open-proc-modal" data-stage="${key}" data-role="dep" title="Détail SID">👁</button>` : ''}
                </div>
              </div>
              <div class="proc-sel-box">
                <label>🛬 Arrivée STAR — ${esc(res.arr || '—')} ${activeStarProc ? `<span class="proc-extra-tag proc-tag-star">${activeStarProc.procNm} Nm</span>` : ''}</label>
                <div style="display:flex;gap:4px;">
                  <select class="cell-input" style="font-size:12px;min-height:34px;" data-bind="${key}.starProc" ${starProcs.length ? '' : 'disabled'}>
                    <option value="">${starProcs.length ? 'Aucune (arrivée directe)' : 'Aucune STAR publiée'}</option>
                    ${starProcs.map(p => `<option value="${esc(p.id)}" ${st.starProc === p.id ? 'selected' : ''}>${esc(p.n)} (${p.d} Nm)</option>`).join('')}
                  </select>
                </div>
              </div>
              <div class="proc-sel-box">
                <label>🎯 Percée — ${esc(res.arr || '—')} ${(activeStarProc || activeIapProc) ? `<span class="proc-extra-tag">+${arrExtraNm} Nm</span>` : ''}</label>
                <div style="display:flex;gap:4px;">
                  <select class="cell-input" style="font-size:12px;min-height:34px;" data-bind="${key}.iapProc" ${iapProcs.length ? '' : 'disabled'}>
                    <option value="">${iapProcs.length ? 'Aucune (percée manuelle)' : 'Aucune percée publiée'}</option>
                    ${iapProcs.map(p => `<option value="${esc(p.id)}" ${st.iapProc === p.id ? 'selected' : ''}>[${esc(p.t)}] ${esc(p.n)} (${p.d} Nm)</option>`).join('')}
                  </select>
                  ${(activeStarProc || activeIapProc) ? `<button type="button" class="btn btn-sm" style="min-height:34px;padding:0 8px;" data-action="open-proc-modal" data-stage="${key}" data-role="arr" title="Détail STAR &amp; Percée">👁</button>` : ''}
                </div>
              </div>
            </div>

            <div class="flight-params">
              <div class="param-box">
                <label>Conso croisière (${esc(unit)}/h)</label>
                <input type="number" inputmode="decimal" step="1" class="cell-input num" data-bind="consoCruise" value="${computed.consoCruise}">
              </div>
              <div class="param-box">
                <label>Densité TR0</label>
                <input type="number" inputmode="decimal" step="0.01" class="cell-input num" data-bind="density" value="${state.density}">
              </div>
              <div class="param-box">
                <label>Alti montée étape (ft)</label>
                <input type="number" inputmode="numeric" step="500" class="cell-input num" data-bind="${key}.climbAlt" value="${st.climbAlt}">
              </div>
              <div class="param-box">
                <label>Alti montée dgmt (ft)</label>
                <input type="number" inputmode="numeric" step="500" class="cell-input num" data-bind="${key}.dgmtClimbAlt" value="${st.dgmtClimbAlt}">
              </div>
              <div class="param-box">
                <label>Corr. montée (min / ft)</label>
                <div class="param-inline">
                  <input type="number" inputmode="decimal" step="0.5" class="cell-input num" style="width:52px;" data-bind="etape1.climbCorrMin" value="${state.etape1.climbCorrMin}">
                  <span>/</span>
                  <input type="number" inputmode="numeric" step="500" class="cell-input num" style="min-width:74px;" data-bind="etape1.climbCorrStep" value="${state.etape1.climbCorrStep}">
                </div>
              </div>
              <div class="param-box">
                <label>Déclinaison manuelle (°)</label>
                <input type="number" inputmode="decimal" step="0.5" class="cell-input num" placeholder="Auto WMM25"
                  data-bind="${key}.decOverride" value="${st.decOverride != null ? st.decOverride : ''}">
              </div>
            </div>
          </div>
        </div>
      </div>
    `;
  }

  // =========================================================================
  // 2. PERFORMANCES (AS-555 FENNEC & AS-532 COUGAR — ETAPE 1 / ETAPE 2)
  // =========================================================================
  function renderPerfoView(stageNum, state, navComputed, fennecRes, cougarRes, fleet, ui) {
    const isCougar = ui.perfoMachine === 'cougar';

    const switcher = `
      <div class="disclaimer-banner">
        ⚠ Ce fichier ne peut être considéré exempt de dysfonctionnements, il n'exonère pas l'utilisateur de l'exploitation des courbes constructeur. L'utilisateur est seul responsable de la préparation de son vol.
      </div>
      <div class="flex-between mb-8 no-print">
        <div class="subtabs" style="margin:0;">
          <button type="button" class="subtab ${!isCougar ? 'active' : ''}" data-action="set-perfo-machine" data-val="fennec">🚁 AS-555 Fennec — Étape ${stageNum}</button>
          <button type="button" class="subtab ${isCougar ? 'active' : ''}" data-action="set-perfo-machine" data-val="cougar">🚁 AS-532 Cougar — Étape ${stageNum}</button>
        </div>
        <div class="flex-row">
          <button type="button" class="btn btn-sm" data-action="goto-tab" data-tab="carton_ifr_${stageNum}">📄 Carton IFR ${stageNum}</button>
          <button type="button" class="btn btn-sm" data-action="goto-tab" data-tab="perfo_cieh_${stageNum}">📋 CIEH ${stageNum}</button>
          <button type="button" class="btn btn-sm" data-action="open-print-modal">🖨 Imprimer</button>
        </div>
      </div>
    `;

    return switcher + (isCougar
      ? renderCougarPerfo(stageNum, state, cougarRes)
      : renderFennecPerfo(stageNum, state, fennecRes, fleet));
  }

  function pctGrad(vz, viKt) {
    if (typeof vz !== 'number' || !viKt) return '';
    return Math.round((vz / (viKt * 101.2686)) * 100) + '%';
  }

  function tagFuel(val) {
    if (val === 'OK') return `<span class="bilan-tag ok">OK</span>`;
    if (val === 'JAMAIS') return `<span class="bilan-tag danger">JAMAIS</span>`;
    if (!val || val === '—') return '';
    return `<span class="bilan-tag warn">${esc(val)}</span>`;
  }

  function renderFennecPerfo(stageNum, state, res, fleet) {
    const key = stageNum === 1 ? 'fennec1' : 'fennec2';
    const st = state[key];
    const cols = res.cols;
    const lbls = cols.map((c, i) => (i === 2 && c.label === 'Dégagement') ? '—' : c.label);

    const tailOpts = fleet.map((m, idx) =>
      `<option value="${idx}" ${state.fennecTailIndex === idx ? 'selected' : ''}>${esc(m.num)} / ${esc(m.imm)} — ${m.mass} kg • CG ${m.cg} m</option>`
    ).join('');

    const optCheck = (optKey, label) => `
      <label class="opt-check ${st.opts[optKey] ? 'checked' : ''}">
        <input type="checkbox" data-bind="${key}.opts.${optKey}" ${st.opts[optKey] ? 'checked' : ''}>
        <span>${label}</span>
      </label>`;

    const colgroupHtml = `
      <colgroup>
        <col style="width:37%;">
        <col style="width:21%;">
        <col style="width:21%;">
        <col style="width:21%;">
      </colgroup>`;

    const bilanColgroup = `
      <colgroup>
        <col style="width:34%;">
        <col style="width:22%;">
        <col style="width:22%;">
        <col style="width:22%;">
      </colgroup>`;

    const row3 = (label, fn, extraTrClass = '') => `
      <tr class="${extraTrClass}">
        <td class="perfo-lbl">${label}</td>
        ${cols.map((c, i) => `<td>${fn(c, i)}</td>`).join('')}
      </tr>`;

    return `
      <!-- Top Compact Machine & Conso Strip -->
      <div class="card" style="margin-bottom:10px;">
        <div class="card-header fennec-hdr" style="padding:7px 12px;">
          <span>🚁 AS-555 FENNEC — ÉTAPE ${stageNum} (${esc(lbls[0])} → ${esc(lbls[1])}${lbls[2] !== '—' ? ' • Dég: ' + esc(lbls[2]) : ''})</span>
          <span class="mono" style="font-size:12px;">Étape : ${fmt(res.durStageMin, 0)} min • Dgmt : ${fmt(res.durDgmtMin, 0)} min • Forfait : ${res.forfaitL} L</span>
        </div>
        <div class="card-body" style="padding:8px 12px;">
          <div style="display:grid;grid-template-columns:2fr 1fr 1fr;gap:8px;align-items:end;">
            <div class="param-box">
              <label>Machine (N° / Immat. / Masse &amp; Centrage à vide)</label>
              <select class="cell-input" style="min-height:34px;font-size:13.5px;" data-bind-num="fennecTailIndex">${tailOpts}</select>
            </div>
            <div class="param-box">
              <label>Conso Étape (L/h)</label>
              <input type="number" inputmode="numeric" class="cell-input num" style="min-height:34px;font-size:13.5px;" data-bind="${key}.consoLH" value="${st.consoLH}">
            </div>
            <div class="param-box">
              <label>Conso Dgmt (L/h)</label>
              <input type="number" inputmode="numeric" class="cell-input num" style="min-height:34px;font-size:13.5px;" data-bind="${key}.dgmtConsoLH" value="${st.dgmtConsoLH}">
            </div>
          </div>
        </div>
      </div>

      <!-- =================================================================
           BALANCED 2-COLUMN DASHBOARD: SAISIE (LEFT) + BILAN PERFOS (RIGHT)
           ================================================================= -->
      <div class="perfo-dashboard">

        <!-- LEFT COLUMN: MTO + DEVIS DE MASSE + OPTIONS -->
        <div>
          <div class="card">
            <div class="card-header fennec-hdr" style="padding:6px 10px;font-size:13px;"><span>⚙ Conditions MTO &amp; Devis de Masse</span></div>
            <table class="perfo-tbl-fixed perfo-table">
              ${colgroupHtml}
              <thead>
                <tr>
                  <th style="text-align:left;">Paramètre</th>
                  <th class="col-dep">Dép.<br>${esc(lbls[0])}</th>
                  <th class="col-arr">Arr.<br>${esc(lbls[1])}</th>
                  <th class="col-deg">Dég.<br>${esc(lbls[2])}</th>
                </tr>
              </thead>
              <tbody>
                <tr>
                  <td class="perfo-lbl">T° terrain (°C)</td>
                  ${[0, 1, 2].map(i => `<td><input type="number" inputmode="decimal" class="perfo-inp" data-bind="${key}.cols.${i}.temp" value="${st.cols[i].temp}"></td>`).join('')}
                </tr>
                <tr>
                  <td class="perfo-lbl">Altitude (ft)</td>
                  ${[0, 1, 2].map(i => `<td><input type="number" inputmode="numeric" class="perfo-inp" data-bind="${key}.cols.${i}.alt" value="${st.cols[i].alt}"></td>`).join('')}
                </tr>
                <tr>
                  <td class="perfo-lbl">QNH (hPa)</td>
                  ${[0, 1, 2].map(i => `<td><input type="number" inputmode="numeric" class="perfo-inp" data-bind="${key}.cols.${i}.qnh" value="${st.cols[i].qnh}"></td>`).join('')}
                </tr>
                <tr>
                  <td class="perfo-lbl">Vent (kt) / %</td>
                  ${[0, 1, 2].map(i => `<td><div class="perfo-pair-inp">
                    <input type="number" inputmode="numeric" class="perfo-inp" title="Vent (kt)" data-bind="${key}.cols.${i}.wind" value="${st.cols[i].wind}">
                    <input type="number" inputmode="numeric" class="perfo-inp" title="% pris en compte" data-bind="${key}.cols.${i}.windPct" value="${st.cols[i].windPct}">
                  </div></td>`).join('')}
                </tr>
                <tr class="perfo-section-row"><td colspan="4">Carburant (auto depuis Log) &amp; Chargement</td></tr>
                <tr>
                  <td class="perfo-lbl">Carbu AV / AR</td>
                  ${cols.map(c => `<td class="center-col mono" style="font-size:11px;">
                    <span class="${c.fuelAV === 'COMB AV' ? 'text-danger' : ''}">${c.fuelAV}</span> / <span class="${c.fuelAR === 'COMB AR' ? 'text-danger' : ''}">${c.fuelAR}</span>
                  </td>`).join('')}
                </tr>
                <tr class="perfo-bilan-hl">
                  <td class="perfo-lbl">TOTAL CARBU</td>
                  ${cols.map(c => `<td class="center-col mono" style="font-size:11.5px;">${c.totalFuelL} L <span style="color:var(--text-muted);">(${c.totalFuelPct}%)</span></td>`).join('')}
                </tr>
                <tr>
                  <td class="perfo-lbl">Équipage <span class="perfo-arm">1,55</span></td>
                  ${[0, 1, 2].map(i => `<td><input type="number" inputmode="decimal" class="perfo-inp" data-bind="${key}.crew.${i}" value="${st.crew[i]}"></td>`).join('')}
                </tr>
                <tr>
                  <td class="perfo-lbl">Passagers <span class="perfo-arm">2,54</span></td>
                  ${[0, 1, 2].map(i => `<td><input type="number" inputmode="decimal" class="perfo-inp" data-bind="${key}.pax.${i}" value="${st.pax[i]}"></td>`).join('')}
                </tr>
                <tr>
                  <td class="perfo-lbl">Fret cabine <span class="perfo-arm">2,25</span></td>
                  ${[0, 1, 2].map(i => `<td><input type="number" inputmode="decimal" class="perfo-inp" data-bind="${key}.fret.${i}" value="${st.fret[i]}"></td>`).join('')}
                </tr>
                <tr>
                  <td class="perfo-lbl">Soutes G / D <span class="perfo-arm">3,20</span></td>
                  ${[0, 1, 2].map(i => `<td><div class="perfo-pair-inp">
                    <input type="number" inputmode="decimal" class="perfo-inp" placeholder="G" data-bind="${key}.souteG.${i}" value="${st.souteG[i]}">
                    <input type="number" inputmode="decimal" class="perfo-inp" placeholder="D" data-bind="${key}.souteD.${i}" value="${st.souteD[i]}">
                  </div></td>`).join('')}
                </tr>
                <tr>
                  <td class="perfo-lbl">Soute AR <span class="perfo-arm">4,60</span></td>
                  ${[0, 1, 2].map(i => `<td><input type="number" inputmode="decimal" class="perfo-inp" data-bind="${key}.souteAR.${i}" value="${st.souteAR[i]}"></td>`).join('')}
                </tr>
              </tbody>
            </table>
          </div>

          <!-- Options & Equipment Compact Card -->
          <div class="card">
            <div class="card-header" style="padding:6px 10px;font-size:12.5px;"><span>🔧 Optionnels &amp; Charges externes</span></div>
            <div class="card-body" style="padding:8px;">
              <div class="opt-grid-compact">
                ${optCheck('treuil', 'Treuil (+36 kg)')}
                ${optCheck('cargo', 'Cargo swing (+13,3 kg)')}
                ${optCheck('conv', 'Convoyage (+35 kg)')}
                ${optCheck('flotta', 'Flottabilités (+67,4 kg)')}
                ${optCheck('canon', 'Canon M621 (+174 kg)')}
                ${optCheck('flirChlio', 'FLIR CHLIO (+111 kg)')}
                ${optCheck('flirUltra', 'FLIR ULTRA 7000 (+55 kg)')}
                ${optCheck('wescam', 'WESCAM 24" (+68 kg)')}
              </div>
              ${(st.opts.treuil || st.opts.cargo || st.opts.conv || st.opts.canon) ? `
              <div class="mt-8" style="display:grid;gap:6px;">
                ${st.opts.treuil ? `<div class="param-box"><label>Charge Treuil Dép / Arr / Dég (kg)</label><div class="grid-3">
                  ${[0, 1, 2].map(i => `<input type="number" class="perfo-inp" data-bind="${key}.opts.treuilLoad.${i}" value="${st.opts.treuilLoad[i]}">`).join('')}
                </div></div>` : ''}
                ${st.opts.cargo ? `<div class="param-box"><label>Charge Cargo Dép / Arr / Dég (kg)</label><div class="grid-3">
                  ${[0, 1, 2].map(i => `<input type="number" class="perfo-inp" data-bind="${key}.opts.cargoLoad.${i}" value="${st.opts.cargoLoad[i]}">`).join('')}
                </div></div>` : ''}
                ${st.opts.conv ? `<div class="param-box"><label>Carbu Convoyage (L)</label><div class="grid-3">
                  ${[0, 1, 2].map(i => `<input type="number" class="perfo-inp" data-bind="${key}.opts.convL.${i}" value="${st.opts.convL[i]}">`).join('')}
                </div></div>` : ''}
                ${st.opts.canon ? `<div class="param-box"><label>Munitions (nb cart.)</label><div class="grid-3">
                  ${[0, 1, 2].map(i => `<input type="number" class="perfo-inp" data-bind="${key}.opts.munitions.${i}" value="${st.opts.munitions[i]}">`).join('')}
                </div></div>` : ''}
              </div>` : ''}
            </div>
          </div>

          <!-- Compact CG Envelope Card right under Options -->
          <div class="card">
            <div class="card-header fennec-hdr" style="padding:6px 10px;font-size:12.5px;"><span>📐 Enveloppe de Centrage (IFR / VFR)</span></div>
            <div class="svg-wrap">${global.FennecEngine.renderCgEnvelopeSvg(cols, state.regime)}</div>
          </div>
        </div>

        <!-- RIGHT COLUMN: BILAN COMPLET DES PERFORMANCES + DHV -->
        <div>
          <div class="card">
            <div class="card-header fennec-hdr" style="padding:6px 10px;font-size:13px;"><span>📊 Bilan Performances AS-555 Fennec</span></div>
            <table class="perfo-tbl-fixed perfo-table">
              ${bilanColgroup}
              <thead>
                <tr>
                  <th style="text-align:left;">Performance</th>
                  <th class="col-dep">Départ (${esc(lbls[0])})</th>
                  <th class="col-arr">Arrivée (${esc(lbls[1])})</th>
                  <th class="col-deg">Dég. (${esc(lbls[2])})</th>
                </tr>
              </thead>
              <tbody>
                ${row3('Zp terrain (ft)', c => `<div class="bilan-cell single">${c.zp} ft</div>`)}
                ${row3('Masse D/L ou ATT (kg)', c => `<div class="bilan-cell"><span class="${c.massOk ? '' : 'text-danger'}">${c.mass} kg</span><span class="bilan-tag ${c.massOk ? 'ok' : 'danger'}">${c.massOk ? 'OK' : 'MAX!'}</span></div>`, 'perfo-bilan-hl')}
                ${row3('Centrage longitudinal', c => `<div class="bilan-cell"><span class="${c.cgOk ? '' : 'text-danger'}">${c.cg.toFixed(3)} m</span><span class="bilan-tag ${c.cgOk ? 'ok' : 'danger'}">${c.cgOk ? 'OK' : 'LIM!'}</span></div>`)}
                ${row3('Masse corrigée (kg)', c => `<div class="bilan-cell single">${fmt(c.masseCorr, 0)} kg</div>`)}

                <tr class="perfo-section-row"><td colspan="4">Masses Max Décollage / Atterrissage</td></tr>
                ${row3('ZP Dégagée', c => `<div class="bilan-cell"><span class="${limitClass(c.maxDeg)}">${c.maxDeg} kg</span>${tagFuel(c.maxDegFuel)}</div>`)}
                ${row3('ZP Dégagée ÉCOLE', c => `<div class="bilan-cell"><span class="${limitClass(c.maxDegEco)}">${c.maxDegEco} kg</span>${tagFuel(c.maxDegEcoFuel)}</div>`)}
                ${row3('Héliport Ponctuel', c => `<div class="bilan-cell"><span class="${limitClass(c.maxPonc)}">${c.maxPonc} kg</span>${tagFuel(c.maxPoncFuel)}</div>`)}
                ${row3('Héliport Ponctuel ÉCOLE', c => `<div class="bilan-cell"><span class="${limitClass(c.maxPoncEco)}">${c.maxPoncEco} kg</span>${tagFuel(c.maxPoncEcoFuel)}</div>`)}

                <tr class="perfo-section-row"><td colspan="4">Stationnaire (Bi-GTM &amp; Mono-GTM)</td></tr>
                ${row3('Bi DES — Plafond / Masse', c => `<div class="bilan-cell"><span>${c.des2Alt} ft</span><span class="bilan-tag">${c.des2Mass}</span></div>`)}
                ${row3('Bi HES — Plafond / Masse', c => `<div class="bilan-cell"><span>${c.hes2Alt} ft</span><span class="bilan-tag">${c.hes2Mass}</span></div>`)}
                ${row3('Mono DES (kg / carbu)', c => `<div class="bilan-cell"><span>${c.des1Mass} kg</span>${tagFuel(c.des1Fuel)}</div>`, 'perfo-bilan-hl')}
                ${row3('Mono HES (kg / carbu)', c => `<div class="bilan-cell"><span>${c.hes1Mass} kg</span>${tagFuel(c.hes1Fuel)}</div>`, 'perfo-bilan-hl')}

                <tr class="perfo-section-row"><td colspan="4">Distances (m)</td></tr>
                ${row3('DA50 / DAA / DF35', c => `<div class="bilan-cell single">${c.da50} / ${c.daa} / ${c.df35} m</div>`)}

                <tr class="perfo-section-row"><td colspan="4">Vitesses Verticales Vz (ft/min) &amp; Pente (%)</td></tr>
                ${row3('Vz 2 GTM — 55 kt', c => `<div class="bilan-cell"><span>${c.vz2_55}</span><span class="bilan-tag">${pctGrad(c.vz2_55, 55)}</span></div>`)}
                ${row3('Vz 1 GTM — 55 kt', c => `<div class="bilan-cell"><span class="${c.vz1_55 < 100 ? 'text-danger' : ''}">${c.vz1_55}</span><span class="bilan-tag">${pctGrad(c.vz1_55, 55)}</span></div>`)}
                ${row3('Vz 2 GTM — 65 kt', c => `<div class="bilan-cell"><span>${c.vz2_65}</span><span class="bilan-tag">${pctGrad(c.vz2_65, 65)}</span></div>`)}
                ${row3('Vz 1 GTM — 65 kt', c => `<div class="bilan-cell"><span class="${c.vz1_65 < 100 ? 'text-danger' : ''}">${c.vz1_65}</span><span class="bilan-tag">${pctGrad(c.vz1_65, 65)}</span></div>`, 'perfo-bilan-hl')}
                ${row3('Vz 1 GTM 55 kt ÉCOLE', c => `<div class="bilan-cell"><span class="${c.vz1_55_eco < 0 ? 'text-danger' : ''}">${c.vz1_55_eco}</span><span class="bilan-tag">${pctGrad(c.vz1_55_eco, 55)}</span></div>`)}
                ${row3('Vz 1 GTM 65 kt ÉCOLE', c => `<div class="bilan-cell"><span class="${c.vz1_65_eco < 0 ? 'text-danger' : ''}">${c.vz1_65_eco}</span><span class="bilan-tag">${pctGrad(c.vz1_65_eco, 65)}</span></div>`)}
                ${row3('Altitude Stabilisation', c => `<div class="bilan-cell single">${c.altiStab} ft</div>`, 'perfo-bilan-hl')}

                <tr class="perfo-section-row"><td colspan="4">Perte Hauteur Statio &amp; Domaine H/V</td></tr>
                ${row3('Perte Statio VSD', c => `<div class="bilan-cell single ${limitClass(c.perteStatio)}">${typeof c.perteStatio === 'number' ? c.perteStatio + ' ft' : c.perteStatio}</div>`)}
                ${row3('Perte Statio ÉCOLE', c => `<div class="bilan-cell single ${limitClass(c.perteStatioEco)}">${typeof c.perteStatioEco === 'number' ? c.perteStatioEco + ' ft' : c.perteStatioEco}</div>`)}
                ${row3('Domaine H/V (Haut/Bas)', c => c.dhv.status === 'ACTIF'
                  ? `<div class="bilan-cell single text-danger">${c.dhv.high} / ${c.dhv.low} ft <span style="font-size:10px;color:var(--text-muted);margin-left:3px;">(50/30)</span></div>`
                  : `<div class="bilan-cell single"><span class="bilan-tag ok">${esc(c.dhv.status)}</span></div>`)}
              </tbody>
            </table>
          </div>

          <!-- DHV Visual Chart right below Bilan -->
          <div class="card">
            <div class="card-header fennec-hdr" style="padding:6px 10px;font-size:12.5px;"><span>⚠ Domaine Hauteur-Vitesse (Départ : ${esc(lbls[0])})</span></div>
            <div class="svg-wrap">${global.FennecEngine.renderDHVSvg(cols[0].dhv, lbls[0])}</div>
          </div>
        </div>
      </div>
    `;
  }

  function renderCougarPerfo(stageNum, state, res) {
    const key = stageNum === 1 ? 'cougar1' : 'cougar2';
    const st = state[key];
    const cols = res.cols;
    const lbls = cols.map((c, i) => (i === 2 && c.label === 'Dégagement') ? '—' : c.label);

    const optCheck = (optKey, label) => `
      <label class="opt-check ${st.opts[optKey] ? 'checked' : ''}">
        <input type="checkbox" data-bind="${key}.opts.${optKey}" ${st.opts[optKey] ? 'checked' : ''}>
        <span>${label}</span>
      </label>`;

    const colgroupHtml = `
      <colgroup>
        <col style="width:37%;">
        <col style="width:21%;">
        <col style="width:21%;">
        <col style="width:21%;">
      </colgroup>`;

    const bilanColgroup = `
      <colgroup>
        <col style="width:34%;">
        <col style="width:22%;">
        <col style="width:22%;">
        <col style="width:22%;">
      </colgroup>`;

    const row3 = (label, fn, cls = '') => `
      <tr class="${cls}">
        <td class="perfo-lbl">${label}</td>
        ${cols.map((c, i) => `<td>${fn(c, i)}</td>`).join('')}
      </tr>`;

    return `
      <div class="perfo-dashboard">
        <!-- LEFT COLUMN: INPUTS & OPTIONS -->
        <div>
          <div class="card">
            <div class="card-header cougar-hdr" style="padding:6px 10px;font-size:13px;">
              <span>🚁 AS-532 COUGAR — SAISIE (ÉTAPE ${stageNum})</span>
              <button type="button" class="btn btn-sm btn-primary no-print" style="min-height:28px;" data-action="goto-tab" data-tab="centrage_cougar">⚖ Centrage</button>
            </div>
            <table class="perfo-tbl-fixed perfo-table">
              ${colgroupHtml}
              <thead>
                <tr>
                  <th style="text-align:left;">Paramètre</th>
                  <th class="col-dep">Dép.<br>${esc(lbls[0])}</th>
                  <th class="col-arr">Arr.<br>${esc(lbls[1])}</th>
                  <th class="col-deg">Dég.<br>${esc(lbls[2])}</th>
                </tr>
              </thead>
              <tbody>
                <tr>
                  <td class="perfo-lbl">Altitude (ft)</td>
                  ${[0, 1, 2].map(i => `<td><input type="number" inputmode="numeric" class="perfo-inp" data-bind="${key}.cols.${i}.alt" value="${st.cols[i].alt}"></td>`).join('')}
                </tr>
                <tr>
                  <td class="perfo-lbl">QNH (hPa)</td>
                  ${[0, 1, 2].map(i => `<td><input type="number" inputmode="numeric" class="perfo-inp" data-bind="${key}.cols.${i}.qnh" value="${st.cols[i].qnh}"></td>`).join('')}
                </tr>
                <tr>
                  <td class="perfo-lbl">T° ext (°C) / Vent</td>
                  ${[0, 1, 2].map(i => `<td><div class="perfo-pair-inp">
                    <input type="number" inputmode="decimal" class="perfo-inp" data-bind="${key}.cols.${i}.temp" value="${st.cols[i].temp}">
                    <input type="number" inputmode="numeric" class="perfo-inp" data-bind="${key}.cols.${i}.wind" value="${st.cols[i].wind}">
                  </div></td>`).join('')}
                </tr>
                <tr>
                  <td class="perfo-lbl">Hélico + opt. (kg)</td>
                  ${[0, 1, 2].map(i => `<td><input type="number" inputmode="numeric" class="perfo-inp" data-bind="${key}.cols.${i}.helico" value="${st.cols[i].helico}"></td>`).join('')}
                </tr>
                <tr>
                  <td class="perfo-lbl">Équip. / Payload</td>
                  ${[0, 1, 2].map(i => `<td><div class="perfo-pair-inp">
                    <input type="number" inputmode="numeric" class="perfo-inp" data-bind="${key}.cols.${i}.crew" value="${st.cols[i].crew}">
                    <input type="number" inputmode="numeric" class="perfo-inp" data-bind="${key}.cols.${i}.payload" value="${st.cols[i].payload}">
                  </div></td>`).join('')}
                </tr>
                <tr>
                  <td class="perfo-lbl">Fuel kg (vide=Log)</td>
                  ${[0, 1, 2].map(i => `<td><input type="number" inputmode="numeric" class="perfo-inp" placeholder="${cols[i].fuelKg}" data-bind="${key}.cols.${i}.fuelManual" value="${st.cols[i].fuelManual != null ? st.cols[i].fuelManual : ''}"></td>`).join('')}
                </tr>
              </tbody>
            </table>
          </div>

          <div class="card">
            <div class="card-header" style="padding:6px 10px;font-size:12.5px;"><span>⚙ Optionnels &amp; Équipements Cougar</span></div>
            <div class="card-body" style="padding:8px;">
              <div class="opt-grid-compact">
                ${optCheck('eap', 'EAP (-2% statio)')}
                ${optCheck('ddj', 'DDJ (+2°C / -50)')}
                ${optCheck('flotta', 'FLOTTA (-75/-50)')}
                ${optCheck('treuil', 'TREUIL (+43 kg)')}
                ${optCheck('sling', 'SLING (+21 kg)')}
                ${optCheck('skis', 'SKIS (+153 kg)')}
              </div>
            </div>
          </div>
        </div>

        <!-- RIGHT COLUMN: BILAN PERFORMANCES COUGAR -->
        <div class="card">
          <div class="card-header cougar-hdr" style="padding:6px 10px;font-size:13px;"><span>📊 Bilan Performances AS-532 Cougar</span></div>
          <table class="perfo-tbl-fixed perfo-table">
            ${bilanColgroup}
            <thead>
              <tr>
                <th style="text-align:left;">Performance</th>
                <th class="col-dep">Départ (${esc(lbls[0])})</th>
                <th class="col-arr">Arrivée (${esc(lbls[1])})</th>
                <th class="col-deg">Dég. (${esc(lbls[2])})</th>
              </tr>
            </thead>
            <tbody>
              ${row3('Masse Totale (kg)', c => `<div class="bilan-cell"><span class="${c.massOk ? '' : 'text-danger'}">${c.totalMass} kg</span><span class="bilan-tag ${c.massOk ? 'ok' : 'danger'}">${c.massOk ? 'OK' : 'MAX!'}</span></div>`, 'perfo-bilan-hl')}
              ${row3('Zp / ISA / Zd', c => `<div class="bilan-cell single">${c.zp} / ${c.isa >= 0 ? '+' : ''}${c.isa}° / ${c.zd}</div>`)}
              ${row3('M. corrigée / DHV', c => `<div class="bilan-cell"><span>${c.masseCorr} kg</span><span class="bilan-tag">${c.dhv} ft</span></div>`)}

              <tr class="cougar-section-row"><td colspan="4">Vol Stationnaire — Masses Max (Bi / Mono &amp; délai)</td></tr>
              ${row3('10 ft Bi / Mono', c => `<div class="bilan-cell"><span>${c.m10Bi} / ${c.m10Mono}</span>${tagFuel(c.t10Mono)}</div>`)}
              ${row3('15 ft Bi / Mono', c => `<div class="bilan-cell"><span>${c.m15Bi} / ${c.m15Mono}</span>${tagFuel(c.t15Mono)}</div>`)}
              ${row3('HES Bi / Mono', c => `<div class="bilan-cell"><span>${c.mHesBi} / ${c.mHesMono}</span>${tagFuel(c.tHesMono)}</div>`, 'perfo-bilan-hl')}

              <tr class="cougar-section-row"><td colspan="4">Décollage / Atterrissage</td></tr>
              ${row3('DAA (d) / DF35 (D1)', c => `<div class="bilan-cell single">${c.daa} m / ${c.df35} m</div>`)}
              ${row3('Vi desc. / Temps', c => `<div class="bilan-cell single">${c.viDesc} kt • ${c.tempsDesc} s</div>`)}

              <tr class="cougar-section-row"><td colspan="4">Montée Vz (ft/min) &amp; Plafonds (ft)</td></tr>
              ${row3('Vz 45 kt Bi / Mono', c => `<div class="bilan-cell single">${c.vz45Bi} / ${c.vz45Mono}</div>`)}
              ${row3('Vz Vy Bi / Mono', c => `<div class="bilan-cell single">${c.vzVyBi} / ${c.vzVyMono}</div>`, 'perfo-bilan-hl')}
              ${row3('Plaf. PMC Vz=0 (Bi/Mo)', c => `<div class="bilan-cell single">${c.plafPmcBi0} / ${c.plafPmcMono0}</div>`)}
              ${row3('Plaf. PMC Vz=150', c => `<div class="bilan-cell single">${c.plafPmcBi150} / ${c.plafPmcMono150}</div>`)}
              ${row3('Plaf. PIU Mono (0/150)', c => `<div class="bilan-cell single">${c.plafPiuMono0} / ${c.plafPiuMono150}</div>`, 'perfo-bilan-hl')}
              ${row3('Dist. récup. palier', c => `<div class="bilan-cell single">${c.distRecup} m</div>`)}

              <tr class="cougar-section-row"><td colspan="4">VNE &amp; Autonomie</td></tr>
              ${row3('VNE CAS / IAS', c => `<div class="bilan-cell single">${c.vneCas} / ${c.vneIas} kt</div>`)}
              ${row3('Auton. 14/15.5/16/16.5°', c => `<div class="bilan-cell single" style="font-size:11px;">${c.auto14} · ${c.auto155} · ${c.auto16} · ${c.auto165}</div>`)}
            </tbody>
          </table>
        </div>
      </div>
    `;
  }

  global.ViewsCore = {
    esc,
    fmt,
    fmtDeg,
    fuelBadge,
    renderLogView,
    renderPerfoView
  };
})(window);
