/* ==========================================================================
   views_extra.js — Cartons & Synthèses (IFR, VFR, CIEH, Vol Form,
   Log Vierge), Plan de Vol (FPL CERFA 14806*01), et Bases & Gestion
   ========================================================================== */

(function (global) {
  'use strict';

  const esc = s => global.ViewsCore.esc(s);
  const fmt = (v, d = 1) => global.ViewsCore.fmt(v, d);
  const fuelBadge = v => global.ViewsCore.fuelBadge(v);

  // =========================================================================
  // 3. CARTONS & SYNTHÈSES
  // =========================================================================
  function renderCartonsView(state, navRes, f1, f2, ui) {
    const sub = ui.cartonsSub || 'carton_ifr';
    const stage = ui.cartonStage || 1;
    const fRes = stage === 1 ? f1 : f2;

    const tabs = [
      ['carton_ifr', '📄 Carton IFR'],
      ['carton_vfr', '🌤 Carton VFR'],
      ['perfo_cieh', '📋 Perfo CIEH'],
      ['vol_form', '✈ Vol Form'],
      ['log_vierge', '📝 Log Vierge']
    ];

    const stageToggle = (sub !== 'log_vierge') ? `
      <div class="flex-row no-print">
        <button class="btn btn-sm ${stage === 1 ? 'btn-primary' : ''}" data-action="set-carton-stage" data-val="1">Étape 1</button>
        <button class="btn btn-sm ${stage === 2 ? 'btn-primary' : ''}" data-action="set-carton-stage" data-val="2">Étape 2</button>
        <button class="btn btn-sm" data-action="print">🖨 Imprimer</button>
      </div>` : `<button class="btn btn-sm no-print" data-action="print">🖨 Imprimer</button>`;

    let body = '';
    if (sub === 'carton_ifr') body = renderCartonIFR(stage, state, fRes);
    else if (sub === 'carton_vfr') body = renderCartonVFR(stage, state, fRes);
    else if (sub === 'perfo_cieh') body = renderPerfoCIEH(stage, fRes, ui);
    else if (sub === 'vol_form') body = renderVolForm(stage, fRes);
    else if (sub === 'log_vierge') body = renderLogVierge();

    return `
      <div class="flex-between mb-8 no-print">
        <div class="subtabs" style="margin:0;">
          ${tabs.map(([id, lbl]) => `<button class="subtab ${sub === id ? 'active' : ''}" data-action="set-carton-sub" data-val="${id}">${lbl}</button>`).join('')}
        </div>
        ${stageToggle}
      </div>
      ${body}
    `;
  }

  function renderCartonIFR(stage, state, fRes, navStage) {
    const notesKey = 'cartonIfr' + stage;
    const rawNotes = state[notesKey] || {};
    const visi = Array.isArray(rawNotes.visi) ? rawNotes.visi : ['', '... +1500m', 'J : 1500m\nN : 3km'];
    const plafond = Array.isArray(rawNotes.plafond) ? rawNotes.plafond : ['', '... + 400ft', '…+200ft'];
    const access = Array.isArray(rawNotes.access) ? rawNotes.access : ['', '', ''];
    const compDl = Array.isArray(rawNotes.compDl) ? rawNotes.compDl : ['', '', ''];
    const compApi = Array.isArray(rawNotes.compApi) ? rawNotes.compApi : ['', '', ''];
    const panneDl = Array.isArray(rawNotes.panneDl)
      ? rawNotes.panneDl
      : [typeof rawNotes.panneDl === 'string' ? rawNotes.panneDl : '', '', ''];

    const cols = fRes.cols;
    const density = Number(state.density) || 0.79;
    const hasDgmt = navStage ? navStage.hasDgmt : true;
    const showCol = i => (i !== 2 || hasDgmt);
    const terrainCodes = [
      (navStage && navStage.dep) || cols[0].label || '',
      (navStage && navStage.arr) || cols[1].label || '',
      hasDgmt ? ((navStage && navStage.dgmtCode) || cols[2].label || '') : ''
    ];
    const machineTitle = `AS-555 FENNEC (${fRes.tailObj?.num || ''}/${fRes.tailObj?.imm || ''})`;

    // Helper: exact Excel Mono DES % / L (Fennec)
    function fmtMonoDes(c, i) {
      if (!showCol(i)) return `<td colspan="3" class="center-col muted-empty">—</td>`;
      const massVal = typeof c.des1Mass === 'number' ? `${c.des1Mass} kg` : esc(c.des1Mass || '—');
      let pctStr = '';
      if (typeof c.des1Mass === 'number') {
        const remL = Math.round(((c.totalFuelL - (c.mass - c.des1Mass) / density) / 10)) * 10;
        const pct = Math.round((remL * 100) / 730);
        pctStr = remL < 0 ? '—' : `${pct}%`;
      }
      const fuelStr = c.des1Fuel === 'OK' ? 'OK' : (c.des1Fuel || '');
      return `
        <td class="center-col mono"><strong>${massVal}</strong></td>
        <td class="center-col mono">${pctStr}</td>
        <td class="center-col mono"><strong>${esc(fuelStr)}</strong></td>`;
    }

    // Helper: exact Excel R7-8 Masse / centrage / Tr0 (3 sub-cols, 3rd sub-col stacked L + %)
    function fmtMasseCgTr0(c, i) {
      if (!showCol(i)) return `<td colspan="3" class="center-col muted-empty">—</td>`;
      return `
        <td class="center-col mono"><strong>${c.mass} kg</strong></td>
        <td class="center-col mono ${c.cgOk ? '' : 'text-danger'}"><strong>${c.cg.toFixed(2)}</strong></td>
        <td class="center-col mono cifr-stack">
          <div class="cifr-stack-top">${c.totalFuelL} L</div>
          <div class="cifr-stack-bot">${c.totalFuelPct}%</div>
        </td>`;
    }

    // Helper: exact Excel R9 T° / Zp
    function fmtTempZp(c, i) {
      if (!showCol(i)) return `<td colspan="3" class="center-col muted-empty">—</td>`;
      return `
        <td class="center-col mono"><strong>${c.temp} °C</strong></td>
        <td class="center-col" style="color:var(--text-soft);">/</td>
        <td class="center-col mono"><strong>${c.zp} ft</strong></td>`;
    }

    // Helper: exact Excel R11 (Vz à N / pente %) & R13 (Vz à N-1 / pente %)
    function fmtVzPente(c, i, isMono) {
      if (!showCol(i)) return `<td colspan="3" class="center-col muted-empty">—</td>`;
      const vz = isMono ? c.vz1_65 : c.vz2_65;
      if (typeof vz !== 'number' || !Number.isFinite(vz)) {
        return `<td colspan="2" class="center-col mono">${esc(vz || '—')}</td><td class="center-col mono">—</td>`;
      }
      const pente = Math.round(vz / 65);
      return `
        <td colspan="2" class="center-col mono"><strong>${vz} ft/min</strong></td>
        <td class="center-col mono"><strong>${pente} %</strong></td>`;
    }

    return `
      <div class="flex-between mb-8 no-print">
        <div style="font-size:12.5px;color:var(--text-muted);">
          Format fidèle au classeur Excel <strong>Carton Perfo IFR ${stage}</strong> — imprimable A4 Paysage
        </div>
        <button type="button" class="btn btn-sm btn-success" data-action="open-print-modal">📄 Exporter PDF A4</button>
      </div>

      <div class="card cifr-sheet">
        <div class="card-header navy-hdr">
          <span>CARTON PERFO IFR — ÉTAPE ${stage} — ${esc(machineTitle)}</span>
          <span class="mono">${esc(terrainCodes[0] || '—')} → ${esc(terrainCodes[1] || '—')}${hasDgmt && terrainCodes[2] ? ' (Dég: ' + esc(terrainCodes[2]) + ')' : ''}</span>
        </div>
        <div class="table-scroll">
          <table class="cifr-table">
            <colgroup>
              <col style="width:11%;">
              <col style="width:11%;">
              <col style="width:9.5%;"><col style="width:7%;"><col style="width:9.5%;">
              <col style="width:9.5%;"><col style="width:7%;"><col style="width:9.5%;">
              <col style="width:9.5%;"><col style="width:7%;"><col style="width:9.5%;">
            </colgroup>
            <thead>
              <!-- R02: DÉPART | ÉTAPE 1/2 | DÉGAGEMENT -->
              <tr>
                <th colspan="2" class="cifr-corner"></th>
                <th colspan="3" class="col-dep">DÉPART</th>
                <th colspan="3" class="col-arr">ÉTAPE ${stage}</th>
                <th colspan="3" class="col-deg">DÉGAGEMENT</th>
              </tr>
              <!-- R03: Terrain -->
              <tr class="cifr-terrain-row">
                <th colspan="2" class="cifr-lbl">Terrain</th>
                <th colspan="3" class="mono cifr-ad">${esc(terrainCodes[0] || '—')}</th>
                <th colspan="3" class="mono cifr-ad">${esc(terrainCodes[1] || '—')}</th>
                <th colspan="3" class="mono cifr-ad">${esc(terrainCodes[2] || '—')}</th>
              </tr>
            </thead>
            <tbody>
              <!-- R04: Minima MTO | Visi (RVR) -->
              <tr>
                <td rowspan="2" class="cifr-lbl center-col">Minima<br>MTO</td>
                <td class="cifr-sublbl">Visi (RVR)</td>
                ${[0, 1, 2].map(i => `
                  <td colspan="3" class="cream-cell">
                    <textarea rows="2" class="cifr-ta center" placeholder="${i === 0 ? 'm / RVR' : ''}"
                      data-bind="${notesKey}.visi.${i}">${esc(visi[i] || '')}</textarea>
                  </td>`).join('')}
              </tr>
              <!-- R05: Plafond -->
              <tr>
                <td class="cifr-sublbl">Plafond</td>
                ${[0, 1, 2].map(i => `
                  <td colspan="3" class="cream-cell">
                    <input type="text" class="cifr-inp center" placeholder="${i === 0 ? 'ft' : ''}"
                      data-bind="${notesKey}.plafond.${i}" value="${esc(plafond[i] || '')}">
                  </td>`).join('')}
              </tr>
              <!-- R06: Accessibilité (+/-1h) Minima préparation -->
              <tr>
                <td colspan="2" class="cifr-lbl">Accessibilité (+/-1h)<br><span style="font-weight:500;">Minima préparation</span></td>
                ${[0, 1, 2].map(i => `
                  <td colspan="3" class="cream-cell">
                    <textarea rows="3" class="cifr-ta" placeholder="Procédure / Minima / +/-1h…"
                      data-bind="${notesKey}.access.${i}">${esc(access[i] || '')}</textarea>
                  </td>`).join('')}
              </tr>
              <!-- R07-R08: Masse / centrage / Tr0 -->
              <tr>
                <td colspan="2" class="cifr-lbl">Masse / centrage / Tr0</td>
                ${[0, 1, 2].map(i => fmtMasseCgTr0(cols[i], i)).join('')}
              </tr>
              <!-- R09: T° / Zp -->
              <tr>
                <td colspan="2" class="cifr-lbl">T° / Zp</td>
                ${[0, 1, 2].map(i => fmtTempZp(cols[i], i)).join('')}
              </tr>
              <!-- R10: Mono DES -->
              <tr>
                <td colspan="2" class="cifr-lbl">Mono DES</td>
                ${[0, 1, 2].map(i => fmtMonoDes(cols[i], i)).join('')}
              </tr>
              <!-- R11: Vz à N / pente % -->
              <tr>
                <td colspan="2" class="cifr-lbl">Vz à N / pente %</td>
                ${[0, 1, 2].map(i => fmtVzPente(cols[i], i, false)).join('')}
              </tr>
              <!-- R12: Compatible D/L -->
              <tr>
                <td colspan="2" class="cifr-lbl">Compatible D/L</td>
                ${[0, 1, 2].map(i => `
                  <td colspan="3" class="cream-cell">
                    <input type="text" class="cifr-inp center" placeholder="OUI / NON"
                      data-bind="${notesKey}.compDl.${i}" value="${esc(compDl[i] || '')}">
                  </td>`).join('')}
              </tr>
              <!-- R13: Vz à N-1 / pente % -->
              <tr>
                <td colspan="2" class="cifr-lbl">Vz à N-1 / pente %</td>
                ${[0, 1, 2].map(i => fmtVzPente(cols[i], i, true)).join('')}
              </tr>
              <!-- R14: Compatible D/L-API -->
              <tr>
                <td colspan="2" class="cifr-lbl">Compatible D/L-API</td>
                ${[0, 1, 2].map(i => `
                  <td colspan="3" class="cream-cell">
                    <input type="text" class="cifr-inp center" placeholder="OUI / NON"
                      data-bind="${notesKey}.compApi.${i}" value="${esc(compApi[i] || '')}">
                  </td>`).join('')}
              </tr>
              <!-- R15: D.A.A ou Tc -->
              <tr>
                <td colspan="2" class="cifr-lbl">D.A.A ou Tc</td>
                ${[0, 1, 2].map(i => showCol(i)
                  ? `<td colspan="3" class="center-col mono"><strong>${typeof cols[i].daa === 'number' ? cols[i].daa + ' m' : esc(cols[i].daa || '—')}</strong></td>`
                  : `<td colspan="3" class="center-col muted-empty">—</td>`).join('')}
              </tr>
              <!-- R16: Panne D/L (TdP, procéd, dégagement) -->
              <tr>
                <td colspan="2" class="cifr-lbl">Panne D/L<br><span style="font-weight:500;">(TdP, procéd, dégagement)</span></td>
                ${[0, 1, 2].map(i => `
                  <td colspan="3" class="cream-cell">
                    <textarea rows="2" class="cifr-ta" placeholder="TdP / procédure / dégagement…"
                      data-bind="${notesKey}.panneDl.${i}">${esc(panneDl[i] || '')}</textarea>
                  </td>`).join('')}
              </tr>
              <!-- R17: Dist. arrêt DA50 -->
              <tr>
                <td colspan="2" class="cifr-lbl">Dist. arrêt DA50</td>
                ${[0, 1, 2].map(i => {
                  if (!showCol(i)) return `<td colspan="3" class="center-col muted-empty">—</td>`;
                  const v = cols[i].da50;
                  return `<td colspan="3" class="center-col mono"><strong>${typeof v === 'number' ? v + ' m' : esc(v || '—')}</strong></td>`;
                }).join('')}
              </tr>
              <!-- R18: ALTI STAB. N-1 -->
              <tr>
                <td colspan="2" class="cifr-lbl">ALTI STAB. N-1</td>
                ${[0, 1, 2].map(i => {
                  if (!showCol(i)) return `<td colspan="3" class="center-col muted-empty">—</td>`;
                  const v = cols[i].altiStab;
                  return `<td colspan="3" class="center-col mono"><strong>${typeof v === 'number' ? v + ' ft' : esc(v || '—')}</strong></td>`;
                }).join('')}
              </tr>
            </tbody>
          </table>
        </div>
      </div>
    `;
  }

  function renderCartonVFR(stage, state, fRes) {
    const cols = fRes.cols;
    const freqKey = 'cartonVfrFreqs';
    const freqs = state[freqKey] || 'Luc ATIS 128.65 • Sol 121.85 • Twr 123.0 • App 122.2 • LUC VOR 113.0 / 77X • SIV Marseille 120.55';
    return `
      <div class="card">
        <div class="card-header fennec-hdr">
          <span>🌤 CARTON PERFO VFR — ÉTAPE ${stage} — AS-555 FENNEC (${esc(fRes.tailObj?.num || '')}/${esc(fRes.tailObj?.imm || '')})</span>
        </div>
        <div class="card-body">
          <div class="param-box mb-8">
            <label>Fréquences &amp; Aides locales (éditable)</label>
            <input type="text" class="cell-input" data-bind="${freqKey}" value="${esc(freqs)}">
          </div>
          <div class="table-scroll">
            <table class="avi-table perfo-table">
              <thead>
                <tr>
                  <th style="text-align:left;">Paramètre VFR</th>
                  <th class="col-dep">Départ (${esc(cols[0].label)})</th>
                  <th class="col-arr">Étape (${esc(cols[1].label)})</th>
                  <th class="col-deg">Dégagement (${esc(cols[2].label)})</th>
                </tr>
              </thead>
              <tbody>
                <tr><td>Zp / T° / QNH</td>${cols.map(c => `<td class="center-col mono">${c.zp} ft / ${c.temp}°C / ${c.qnh}</td>`).join('')}</tr>
                <tr><td>Masse / Carbu / CG</td>${cols.map(c => `<td class="center-col mono"><strong>${c.mass} kg</strong> (${c.totalFuelL} L)<br>CG ${c.cg.toFixed(3)} m</td>`).join('')}</tr>
                <tr><td>Bi-GTM DES / HES (ft)</td>${cols.map(c => `<td class="center-col mono"><strong>${c.des2Alt} / ${c.hes2Alt} ft</strong></td>`).join('')}</tr>
                <tr><td>Mono DES / HES (kg &amp; carbu)</td>${cols.map(c => `<td class="center-col mono">${c.des1Mass} kg (${c.des1Fuel})<br>${c.hes1Mass} kg (${c.hes1Fuel})</td>`).join('')}</tr>
                <tr><td>Perte Statio Normal / École</td>${cols.map(c => `<td class="center-col mono">${c.perteStatio} ft / ${c.perteStatioEco} ft</td>`).join('')}</tr>
                <tr><td>DHV (Haut / Bas)</td>${cols.map(c => `<td class="center-col mono">${c.dhv.status === 'ACTIF' ? `<strong class="text-danger">${c.dhv.high} / ${c.dhv.low} ft</strong>` : 'OK'}</td>`).join('')}</tr>
                <tr><td>Vz 1 GTM 55 / 65 kt (Alti stab)</td>${cols.map(c => `<td class="center-col mono">${c.vz1_55} / ${c.vz1_65} ft/min<br>Stab: ${c.altiStab} ft</td>`).join('')}</tr>
              </tbody>
            </table>
          </div>
        </div>
      </div>
    `;
  }

  function renderPerfoCIEH(stage, fRes, ui) {
    const colIdx = ui.ciehCol || 0;
    const c = fRes.cols[colIdx];
    return `
      <div class="card">
        <div class="card-header fennec-hdr">
          <span>📋 CARTON PERFO CIEH — ÉTAPE ${stage} — ${esc(c.label)}</span>
          <div class="flex-row no-print">
            ${['Départ', 'Arrivée', 'Dégagement'].map((lbl, i) => `
              <button class="btn btn-sm ${colIdx === i ? 'btn-primary' : ''}" data-action="set-cieh-col" data-val="${i}">${lbl} (${esc(fRes.cols[i].label)})</button>
            `).join('')}
          </div>
        </div>
        <div class="card-body">
          <div class="grid-2">
            <div>
              <table class="avi-table">
                <tr class="perfo-section-row"><td colspan="2">Conditions &amp; Centrage — ${esc(fRes.tailObj?.num || '')}/${esc(fRes.tailObj?.imm || '')}</td></tr>
                <tr><td>Terrain / Alt / QNH / T°</td><td class="num-col">${esc(c.label)} • ${c.alt} ft • ${c.qnh} hPa • ${c.temp}°C</td></tr>
                <tr><td>Zp / Vent effectif</td><td class="num-col">${c.zp} ft • ${c.windEff.toFixed(1)} kt (${c.windPct}%)</td></tr>
                <tr><td>Masse Totale / Carburant</td><td class="num-col"><strong>${c.mass} kg</strong> (${c.totalFuelL} L / ${c.totalFuelPct}%)</td></tr>
                <tr><td>Centrage (Limites)</td><td class="num-col ${c.cgOk ? 'text-ok' : 'text-danger'}">${c.cg.toFixed(3)} m [${c.cgLim.fwd.toFixed(3)}–${c.aftLim.toFixed(3)}]</td></tr>
                <tr class="perfo-section-row"><td colspan="2">Stationnaire &amp; Zones Poser (Normal / Mode École)</td></tr>
                <tr><td>Bi-GTM DES / HES</td><td class="num-col">${c.des2Alt} ft / ${c.hes2Alt} ft</td></tr>
                <tr><td>Mono-GTM DES</td><td class="num-col">${c.des1Mass} kg • ${fuelBadge(c.des1Fuel)}</td></tr>
                <tr><td>Mono-GTM HES</td><td class="num-col">${c.hes1Mass} kg • ${fuelBadge(c.hes1Fuel)}</td></tr>
                <tr><td>ZP Dégagée (Normal / École)</td><td class="num-col">${c.maxDeg} kg (${c.maxDegFuel}) / ${c.maxDegEco} kg (${c.maxDegEcoFuel})</td></tr>
                <tr><td>ZP Autre / Ponctuel (Normal / École)</td><td class="num-col">${c.maxPonc} kg (${c.maxPoncFuel}) / ${c.maxPoncEco} kg (${c.maxPoncEcoFuel})</td></tr>
                <tr><td>DA50 / DAA / DF35</td><td class="num-col">${c.da50} / ${c.daa} / ${c.df35} m</td></tr>
                <tr><td>Vz 1 GTM 55 / 65 kt (Normal)</td><td class="num-col">${c.vz1_55} / ${c.vz1_65} ft/min</td></tr>
                <tr><td>Vz 1 GTM 55 / 65 kt (ÉCOLE)</td><td class="num-col text-danger">${c.vz1_55_eco} / ${c.vz1_65_eco} ft/min</td></tr>
                <tr><td>Altitude Stabilisation</td><td class="num-col"><strong>${c.altiStab} ft</strong></td></tr>
              </table>
              <div class="svg-wrap mt-8">${global.FennecEngine.renderDHVSvg(c.dhv, c.label)}</div>
            </div>
            <div>
              <table class="avi-table">
                <thead>
                  <tr class="perfo-section-row"><td colspan="4">Perte de Hauteur en Stationnaire selon Carburant (700 L → 50 L)</td></tr>
                  <tr><th>Carbu (L / %)</th><th>Masse</th><th>Perte Normal</th><th>Mode ÉCOLE</th></tr>
                </thead>
                <tbody>
                  ${c.perteTable.map(r => `
                    <tr class="${Math.abs(r.fuelL - c.totalFuelL) <= 25 ? 'fuel-row-highlight' : ''}">
                      <td class="center-col mono"><strong>${r.fuelL} L</strong> (${r.fuelPct}%)</td>
                      <td class="num-col">${r.mass} kg</td>
                      <td class="center-col mono ${typeof r.normal === 'string' ? 'text-danger' : ''}">${typeof r.normal === 'number' ? r.normal + ' ft' : r.normal}</td>
                      <td class="center-col mono ${typeof r.ecole === 'string' ? 'text-danger' : ''}">${typeof r.ecole === 'number' ? r.ecole + ' ft' : r.ecole}</td>
                    </tr>
                  `).join('')}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      </div>
    `;
  }

  function renderVolForm(stage, fRes) {
    const cols = fRes.cols;
    return `
      <div class="card" style="max-width:680px;margin:0 auto;">
        <div class="card-header navy-hdr"><span>✈ CARTON VOL EN FORMATION — ÉTAPE ${stage} (${esc(fRes.tailObj?.num || '')}/${esc(fRes.tailObj?.imm || '')})</span></div>
        <div class="table-scroll">
          <table class="avi-table perfo-table">
            <thead>
              <tr><th>Paramètre</th><th class="col-dep">${esc(cols[0].label)}</th><th class="col-arr">${esc(cols[1].label)}</th><th class="col-deg">${esc(cols[2].label)}</th></tr>
            </thead>
            <tbody>
              <tr><td>Masse / CG</td>${cols.map(c => `<td class="center-col mono"><strong>${c.mass} kg</strong> (${c.cg.toFixed(3)})</td>`).join('')}</tr>
              <tr><td>Zp / T°</td>${cols.map(c => `<td class="center-col mono">${c.zp} ft / ${c.temp}°C</td>`).join('')}</tr>
              <tr><td>Bi DES / HES</td>${cols.map(c => `<td class="center-col mono">${c.des2Alt} / ${c.hes2Alt} ft</td>`).join('')}</tr>
              <tr><td>Mono DES / HES</td>${cols.map(c => `<td class="center-col mono">${c.des1Fuel} / ${c.hes1Fuel}</td>`).join('')}</tr>
              <tr><td>DA50 / DAA / DF35</td>${cols.map(c => `<td class="center-col mono">${c.da50} / ${c.daa} / ${c.df35} m</td>`).join('')}</tr>
              <tr><td>Vz 1 GTM 55 / 65 kt</td>${cols.map(c => `<td class="center-col mono">${c.vz1_55} / ${c.vz1_65}</td>`).join('')}</tr>
              <tr><td>Alti Stab.</td>${cols.map(c => `<td class="center-col mono">${c.altiStab} ft</td>`).join('')}</tr>
              <tr><td>Perte Statio</td>${cols.map(c => `<td class="center-col mono">${c.perteStatio} ft</td>`).join('')}</tr>
              <tr><td>DHV</td>${cols.map(c => `<td class="center-col mono">${c.dhv.status === 'ACTIF' ? c.dhv.high + '/' + c.dhv.low + ' ft' : 'OK'}</td>`).join('')}</tr>
            </tbody>
          </table>
        </div>
      </div>
    `;
  }

  function renderLogVierge() {
    const buildBlankTable = (count, arrowLbl) => {
      const gridCls = count === 10 ? 'stagger-main' : 'stagger-dgmt';
      const hdrs = ['Fréq / coord', 'Point', 'Rm', 'Dist', 'Tsv', 'Tc', 'TR0 br.', 'TR0 prévu', '<span style="color:var(--danger-text);">TR0 mini</span>', 'Z sécu'];
      let c = hdrs.map((h, i) => `<div class="sg-cell sg-hdr" style="grid-column:${i + 1};grid-row:1;">${h}</div>`).join('');
      [3, 4, 5, 6, 7, 10].forEach(col => { c += `<div class="sg-cell sg-spacer" style="grid-column:${col};grid-row:2;"></div>`; });
      for (let i = 0; i < count; i++) {
        const r = 2 + 2 * i;
        [1, 2, 8, 9].forEach(col => { c += `<div class="sg-cell" style="grid-column:${col};grid-row:${r} / span 2;"></div>`; });
      }
      for (let i = 0; i < count - 1; i++) {
        const r = 3 + 2 * i;
        [3, 4, 5, 6, 7, 10].forEach(col => { c += `<div class="sg-cell" style="grid-column:${col};grid-row:${r} / span 2;"></div>`; });
      }
      const last = 2 * count + 1;
      [3, 4, 5, 6, 7, 10].forEach(col => { c += `<div class="sg-cell sg-spacer" style="grid-column:${col};grid-row:${last};"></div>`; });
      const tot = 2 * count + 2;
      c += `<div class="sg-cell sg-total" style="grid-column:1 / span 3;grid-row:${tot};">Total</div>`;
      [4, 5, 6, 7].forEach(col => { c += `<div class="sg-cell sg-total" style="grid-column:${col};grid-row:${tot};"></div>`; });
      c += `<div class="sg-cell sg-arrow" style="grid-column:8 / span 3;grid-row:${tot};">${arrowLbl}</div>`;
      return `<div class="stagger-grid ${gridCls}">${c}</div>`;
    };
    let blankJdn = '';
    for (let i = 0; i < 8; i++) {
      blankJdn += `<table class="jdn-pt-box">
        <tr><td colspan="4" class="jdn-pt-hdr">Pt :</td></tr>
        <tr><td><span class="jdn-cell-lbl">Rm</span></td><td><span class="jdn-cell-lbl">Vp</span></td><td><span class="jdn-cell-lbl">Dist</span></td><td><span class="jdn-cell-lbl">HEA</span></td></tr>
        <tr><td><span class="jdn-cell-lbl">Cm</span></td><td><span class="jdn-cell-lbl">Vs</span></td><td><span class="jdn-cell-lbl">Écart TR0/TR0 mini</span></td><td><span class="jdn-cell-lbl">HRS</span></td></tr>
      </table>`;
    }
    return `
      <div class="a4-log-sheet">
        <div class="log-left-half">
          <h2 class="log-half-title">LOG DE NAVIGATION (VIERGE)</h2>
          <table class="log-grid-table" style="margin-bottom:4px;">
            <tr><td class="hdr-cell">TRAJET :</td><td colspan="2"></td><td class="hdr-cell">Indicatif :</td><td class="hdr-cell">Heure D/L prévue :</td></tr>
            <tr><td class="hdr-cell">Vent MTO :</td><td></td><td class="hdr-cell">Vp :</td><td colspan="2"></td></tr>
          </table>
          ${buildBlankTable(10, '↑ (4+5)')}
          <table class="log-grid-table" style="margin-top:6px;margin-bottom:2px;">
            <tr><td class="hdr-cell" style="width:24%;">DÉGAGEMENT :</td><td colspan="3"></td></tr>
            <tr><td class="hdr-cell">Vent MTO :</td><td style="width:24%;"></td><td class="hdr-cell" style="width:14%;">Vp :</td><td></td></tr>
          </table>
          ${buildBlankTable(5, '↑ (5) Rés finale')}
          <div class="bilan-wrap">
            <table class="bilan-table">
              <tr><td colspan="3" class="hdr-cell">CARBURANT (% ou L — Fennec)</td></tr>
              <tr><td class="b-lbl">1- forfait M/R-roulage</td><td class="b-hint">5% ou 40 L</td><td class="b-val"></td></tr>
              <tr><td class="b-lbl">2- conso d'étape</td><td class="b-hint">procédure = forfait* ou conso réelle</td><td class="b-val"></td></tr>
              <tr><td class="b-lbl">3- réserve de route</td><td class="b-hint">IFR : 10% de (2) / VFR : 5% de (2)</td><td class="b-val"></td></tr>
              <tr><td class="b-lbl">4- Dégagement</td><td></td><td class="b-val"></td></tr>
              <tr><td class="b-lbl">5- Réserve finale</td><td class="b-hint">14 % ou 100 L (IFR) / 10 % ou 80 L (VFR)</td><td class="b-val"></td></tr>
              <tr style="background:#e2e8f0;"><td class="b-lbl">6- Total mini</td><td></td><td class="b-val"></td></tr>
              <tr><td class="b-lbl">7- Carbu sup</td><td></td><td class="b-val"></td></tr>
              <tr><td class="b-lbl">8- Total embarqué</td><td></td><td class="b-val"></td></tr>
            </table>
            <div class="bilan-notes"><div class="bilan-notes-hdr">Notes</div><div style="padding:5px;font-size:9.5px;color:var(--text-muted);">* : pour la procédure, prendre le forfait de 5% ou 40 L, ou calculer la consommation réelle</div></div>
          </div>
        </div>
        <div class="log-right-half">
          <h2 class="log-half-title">JOURNAL DE NAVIGATION</h2>
          <table class="jdn-top-table">
            <tr>
              <td style="width:25%;"><strong>Heure R/L :</strong><br><br><strong>Heure D/L :</strong></td>
              <td class="jdn-gray" style="width:28%;">A/V POINT TOURNANT</td>
              <td class="jdn-list">TRAJECTOIRE : cap, Vi, alti<br>CHRONO<br>RADIO<br>RADIONAV : FISC<br>HEA<br>PÉTROLE</td>
            </tr>
          </table>
          <div class="jdn-body-grid">
            <div class="jdn-pts-stack">${blankJdn}</div>
            <div class="jdn-notes-col"><div class="bilan-notes-hdr">Notes</div></div>
          </div>
        </div>
      </div>`;
  }

  // =========================================================================
  // 4. PLAN DE VOL (FPL — FORMULAIRE OFFICIEL CERFA N° 14806*01 FIDÈLE EXCEL)
  // =========================================================================
  function renderFplView(state) {
    const fpl = state.fpl || {};
    const logos = global.FPL_LOGOS || {};

    // Render N authentic individual white character boxes backed by one touch-friendly input
    const charGrid = (bind, val, n, ariaLbl, extraCls = '') => {
      const s = String(val == null ? '' : val).toUpperCase().slice(0, n);
      let cells = '';
      for (let i = 0; i < n; i++) cells += `<span>${esc(s[i] || '')}</span>`;
      return `<div class="cerfa-char-grid ${extraCls}" style="--n:${n};">
        <div class="cerfa-char-cells" aria-hidden="true">${cells}</div>
        <input type="text" class="cerfa-char-input upper" maxlength="${n}" autocomplete="off" autocorrect="off" autocapitalize="characters" spellcheck="false"
          data-bind="${bind}" value="${esc(s)}" aria-label="${esc(ariaLbl)}">
      </div>`;
    };

    // Authentic CERFA Item 19 clickable square letter box (click to strike out with diagonal X)
    const strikeBox = (group, code, title) => {
      const struck = !!(fpl.struck && fpl.struck[group + '_' + code]);
      return `<button type="button" class="cerfa-strike-box ${struck ? 'struck' : ''}" title="${esc(title)} (cliquer pour rayer / dérayer)"
        data-action="toggle-fpl-strike" data-key="${group}_${code}">${code}</button>`;
    };

    return `
      <div class="flex-between mb-8 no-print">
        <div class="flex-row">
          <button type="button" class="btn btn-primary" data-action="autofill-fpl" data-stage="1">⚡ Remplir depuis Étape 1</button>
          <button type="button" class="btn" data-action="autofill-fpl" data-stage="2">⚡ Remplir depuis Étape 2</button>
          <button type="button" class="btn" data-action="clear-fpl">📝 FPL vierge</button>
        </div>
        <div class="flex-row">
          <button type="button" class="btn btn-success" data-action="open-print-modal">📄 Exporter PDF / Impr.</button>
        </div>
      </div>

      <div class="cerfa-sheet">
        <!-- OFFICIAL HEADER (Rows 1-3) -->
        <div class="cerfa-header">
          <div class="cerfa-hdr-left">
            ${logos.marianne ? `<img src="${logos.marianne}" alt="République Française" class="cerfa-logo-rf">` : '<div class="cerfa-rf-fallback">RÉPUBLIQUE FRANÇAISE</div>'}
            <div class="cerfa-ministry">Ministère chargé<br>de l’aviation civile</div>
          </div>
          <div class="cerfa-hdr-center">
            <div class="cerfa-main-title">Formulaire de plan de vol / Flight plan form</div>
            <div class="cerfa-sub-title">Arrêté du 8 novembre 2012 (NOR : DEVA1232199A)</div>
          </div>
          <div class="cerfa-hdr-right">
            ${logos.cerfa ? `<img src="${logos.cerfa}" alt="cerfa" class="cerfa-logo-cerfa">` : '<div class="cerfa-oval-fallback">cerfa</div>'}
            <div class="cerfa-num">N° 14806*01</div>
          </div>
        </div>

        <!-- AFTN HEADER BLOCK (Rows 4-11) -->
        <div class="cerfa-block cerfa-aftn">
          <div class="cerfa-aftn-top">
            <div class="cerfa-prio-col">
              <div class="cerfa-lbl">PRIORITÉ / <em>Priority</em></div>
              <div class="cerfa-telex-row">
                <span class="cerfa-sym">&lt;&lt; = FF</span>
                <span class="cerfa-sym">→</span>
              </div>
            </div>
            <div class="cerfa-addr-col">
              <div class="cerfa-lbl">DESTINATAIRES / <em>Adressees</em></div>
              <div class="cerfa-addr-wrap">
                <textarea class="cerfa-ruled-ta upper" rows="3" data-bind="fpl.adressees" aria-label="Destinataires AFTN">${esc(fpl.adressees || '')}</textarea>
                <span class="cerfa-sym cerfa-end-sym">&lt;&lt; =</span>
              </div>
            </div>
          </div>

          <div class="cerfa-aftn-mid">
            <div class="cerfa-field-grp">
              <div class="cerfa-lbl">HEURE DE DÉPÔT / <em>Filing time</em></div>
              <div class="cerfa-inline">
                ${charGrid('fpl.filingTime', fpl.filingTime, 6, 'Heure de dépôt')}
                <span class="cerfa-sym">→</span>
              </div>
            </div>
            <div class="cerfa-field-grp">
              <div class="cerfa-lbl">EXPÉDITEUR / <em>Originator</em></div>
              <div class="cerfa-inline">
                ${charGrid('fpl.originator', fpl.originator, 8, 'Expéditeur')}
                <span class="cerfa-sym">&lt;&lt; =</span>
              </div>
            </div>
          </div>

          <div class="cerfa-aftn-spec">
            <div class="cerfa-lbl">IDENTIFICATION PRÉCISE DES DESTINATAIRES ET/OU DE L’EXPÉDITEUR / <em>Specific identification of adressees and/or originator</em></div>
            <input type="text" class="cerfa-line-inp upper" data-bind="fpl.specId" value="${esc(fpl.specId || '')}" aria-label="Identification précise">
          </div>
        </div>

        <!-- ITEMS 3, 7, 8 (Rows 12-16) -->
        <div class="cerfa-row-378">
          <div class="cerfa-cell cerfa-item3">
            <div class="cerfa-lbl"><strong>3</strong> TYPE DE MESSAGE<br><em>Message type</em></div>
            <div class="cerfa-sym cerfa-sym-lg">&lt;&lt; = (FPL</div>
          </div>
          <div class="cerfa-cell cerfa-item7">
            <div class="cerfa-lbl"><strong>7</strong> IDENTIFICATION DE L’AÉRONEF<br><em>Aircraft identification</em></div>
            <div class="cerfa-inline">
              <span class="cerfa-sym">―</span>
              ${charGrid('fpl.acid', fpl.acid, 7, "Identification de l'aéronef")}
            </div>
          </div>
          <div class="cerfa-cell cerfa-item8">
            <div class="cerfa-item8-cols">
              <div>
                <div class="cerfa-lbl"><strong>8</strong> RÈGLES DE VOL<br><em>Flight rules</em></div>
                <div class="cerfa-inline">
                  <span class="cerfa-sym">―</span>
                  ${charGrid('fpl.rules', fpl.rules, 1, 'Règles de vol')}
                </div>
              </div>
              <div>
                <div class="cerfa-lbl">TYPE DE VOL<br><em>Type of flight</em></div>
                <div class="cerfa-inline">
                  ${charGrid('fpl.flightType', fpl.flightType, 1, 'Type de vol')}
                  <span class="cerfa-sym">&lt;&lt; =</span>
                </div>
              </div>
            </div>
          </div>
        </div>

        <!-- ITEMS 9, 13 (LEFT) + ITEM 10 (RIGHT SPANNING BOTH ROWS) (Rows 17-27) -->
        <div class="cerfa-split-91013">
          <div class="cerfa-left-913">
            <!-- Item 9 -->
            <div class="cerfa-cell cerfa-item9">
              <div class="cerfa-item9-grid">
                <div>
                  <div class="cerfa-lbl"><strong>9</strong> NOMBRE<br><em>Number</em></div>
                  <div class="cerfa-inline">
                    <span class="cerfa-sym">―</span>
                    ${charGrid('fpl.acNum', fpl.acNum, 2, "Nombre d'aéronefs")}
                  </div>
                </div>
                <div>
                  <div class="cerfa-lbl">TYPE D'AÉRONEF<br><em>Type of aircraft</em></div>
                  <div class="cerfa-inline">
                    ${charGrid('fpl.acType', fpl.acType, 4, "Type d'aéronef")}
                  </div>
                </div>
                <div>
                  <div class="cerfa-lbl">CATÉGORIE DE TURBULENCE DE SILLAGE<br><em>Wake turbulence category</em></div>
                  <div class="cerfa-inline">
                    <span class="cerfa-sym">/</span>
                    ${charGrid('fpl.wake', fpl.wake, 1, 'Catégorie de turbulence de sillage')}
                  </div>
                </div>
              </div>
            </div>

            <!-- Item 13 -->
            <div class="cerfa-cell cerfa-item13">
              <div class="cerfa-item13-grid">
                <div>
                  <div class="cerfa-lbl"><strong>13</strong> EMPLACEMENT DE DÉPART<br><em>Departure location</em></div>
                  <div class="cerfa-inline">
                    <span class="cerfa-sym">―</span>
                    ${charGrid('fpl.adep', fpl.adep, 4, 'Emplacement de départ')}
                  </div>
                </div>
                <div>
                  <div class="cerfa-lbl">HEURE<br><em>Time</em></div>
                  <div class="cerfa-inline">
                    ${charGrid('fpl.eobt', fpl.eobt, 4, 'Heure EOBT')}
                    <span class="cerfa-sym">&lt;&lt; =</span>
                  </div>
                </div>
              </div>
            </div>
          </div>

          <!-- Item 10 (10-a & 10-b) -->
          <div class="cerfa-cell cerfa-item10">
            <div class="cerfa-lbl"><strong>10</strong> ÉQUIPEMENTS &amp; POSSIBILITÉS<br><em>Equipment &amp; capabilities</em></div>
            <div class="cerfa-10-sub">
              <div class="cerfa-sub-tag">10-a</div>
              <div class="cerfa-inline" style="width:100%;">
                <span class="cerfa-sym">―</span>
                <textarea class="cerfa-box-ta upper" rows="2" data-bind="fpl.equipA" aria-label="Équipements 10-a">${esc(fpl.equipA || '')}</textarea>
              </div>
            </div>
            <div class="cerfa-10-sub">
              <div class="cerfa-sub-tag">10-b</div>
              <div class="cerfa-inline" style="width:100%;">
                <span class="cerfa-sym">/</span>
                <input type="text" class="cerfa-line-inp upper" data-bind="fpl.equipB" value="${esc(fpl.equipB || '')}" aria-label="Équipements 10-b">
                <span class="cerfa-sym">&lt;&lt; =</span>
              </div>
            </div>
          </div>
        </div>

        <!-- ITEM 15: SPEED, LEVEL, ROUTE (Rows 28-32) -->
        <div class="cerfa-block cerfa-item15">
          <div class="cerfa-15-top">
            <div>
              <div class="cerfa-lbl"><strong>15</strong> VITESSE CROISIÈRE / <em>Cruising speed</em></div>
              <div class="cerfa-inline">
                <span class="cerfa-sym">―</span>
                ${charGrid('fpl.speed', fpl.speed, 5, 'Vitesse croisière')}
              </div>
            </div>
            <div>
              <div class="cerfa-lbl">NIVEAU / <em>Level</em></div>
              <div class="cerfa-inline">
                ${charGrid('fpl.level', fpl.level, 5, 'Niveau de croisière')}
                <span class="cerfa-sym">→</span>
              </div>
            </div>
            <div class="cerfa-15-route-hdr">
              <div class="cerfa-lbl">ROUTE / <em>Route</em></div>
            </div>
          </div>
          <div class="cerfa-ruled-wrap">
            <textarea class="cerfa-ruled-ta upper" rows="4" data-bind="fpl.route" aria-label="Route">${esc(fpl.route || '')}</textarea>
            <span class="cerfa-sym cerfa-end-sym">&lt;&lt; =</span>
          </div>
        </div>

        <!-- ITEM 16: DESTINATION, TOTAL EET, ALTERNATES (Rows 33-36) -->
        <div class="cerfa-block cerfa-item16">
          <div class="cerfa-16-grid">
            <div>
              <div class="cerfa-lbl"><strong>16</strong> AÉRODROME DE DESTINATION<br><em>Destination aerodrome</em></div>
              <div class="cerfa-inline">
                <span class="cerfa-sym">―</span>
                ${charGrid('fpl.ades', fpl.ades, 4, 'Aérodrome de destination')}
              </div>
            </div>
            <div>
              <div class="cerfa-lbl">DURÉE TOTALE ESTIMÉE<br><em>Total EET</em></div>
              <div class="cerfa-hrmin-row"><span>HR</span><span>MIN</span></div>
              <div class="cerfa-inline">
                ${charGrid('fpl.eet', fpl.eet, 4, 'Durée totale estimée EET')}
                <span class="cerfa-sym">→</span>
              </div>
            </div>
            <div class="cerfa-altn-wrap">
              <div class="cerfa-lbl">AÉRODROMES DE DÉGAGEMENT À DESTINATION / <em>Destination alternate aerodromes</em></div>
              <div class="cerfa-altn-pair">
                <div>
                  <div class="cerfa-sub-lbl">1er / <em>1st</em></div>
                  ${charGrid('fpl.altn1', fpl.altn1, 4, '1er dégagement')}
                </div>
                <div>
                  <div class="cerfa-sub-lbl">2ème / <em>2nd</em></div>
                  <div class="cerfa-inline">
                    ${charGrid('fpl.altn2', fpl.altn2, 4, '2ème dégagement')}
                    <span class="cerfa-sym">&lt;&lt; =</span>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>

        <!-- ITEM 18: OTHER INFORMATION (Rows 37-40) -->
        <div class="cerfa-block cerfa-item18">
          <div class="cerfa-18-hdr">
            <div class="cerfa-lbl"><strong>18</strong> RENSEIGNEMENTS DIVERS / <em>Other information</em></div>
            <span class="cerfa-sym">―</span>
          </div>
          <div class="cerfa-ruled-wrap">
            <textarea class="cerfa-ruled-ta upper" rows="4" data-bind="fpl.other" aria-label="Renseignements divers">${esc(fpl.other || '')}</textarea>
            <span class="cerfa-sym cerfa-end-sym">)&lt;&lt; =</span>
          </div>
        </div>

        <!-- ITEM 19 HEADER BANNER (Rows 41-42) -->
        <div class="cerfa-item19-banner">
          <div class="cerfa-lbl"><strong>19</strong> RENSEIGNEMENTS COMPLÉMENTAIRES (À NE PAS TRANSMETTRE DANS LES MESSAGES DE PLAN DE VOL DÉPOSÉ)</div>
          <div class="cerfa-lbl"><em>Supplementary information (NOT TO BE TRANSMITTED IN FPL MESSAGES)</em></div>
        </div>

        <!-- ITEM 19 ROW 1: ENDURANCE, POB, EMERGENCY RADIO (Rows 43-46) -->
        <div class="cerfa-19-row1">
          <div class="cerfa-cell">
            <div class="cerfa-lbl">AUTONOMIE / <em>Endurance</em></div>
            <div class="cerfa-hrmin-row" style="padding-left:42px;"><span>HR</span><span>MIN</span></div>
            <div class="cerfa-inline">
              <span class="cerfa-sym">― E /</span>
              ${charGrid('fpl.endurance', fpl.endurance, 4, 'Autonomie')}
            </div>
          </div>
          <div class="cerfa-cell">
            <div class="cerfa-lbl">PERSONNES À BORD / <em>Persons on board</em></div>
            <div class="cerfa-inline" style="margin-top:14px;">
              <span class="cerfa-sym">→ P /</span>
              ${charGrid('fpl.pob', fpl.pob, 3, 'Personnes à bord')}
            </div>
          </div>
          <div class="cerfa-cell">
            <div class="cerfa-lbl">RADIO ET BALISE D'URGENCE / <em>Emergency radio</em></div>
            <div class="cerfa-strike-line">
              <span class="cerfa-sym">→</span>
              ${strikeBox('R', 'R', 'Radio de secours')}
              <span class="cerfa-sym">/</span>
              <div class="cerfa-strike-col"><span class="cerfa-micro">UHF</span>${strikeBox('R', 'U', 'UHF 243.0')}</div>
              <div class="cerfa-strike-col"><span class="cerfa-micro">VHF</span>${strikeBox('R', 'V', 'VHF 121.5')}</div>
              <div class="cerfa-strike-col"><span class="cerfa-micro">ELT / PLB</span>${strikeBox('R', 'E', 'ELT / PLB')}</div>
            </div>
          </div>
        </div>

        <!-- ITEM 19 ROW 2: SURVIVAL EQUIPMENT & JACKETS (Rows 47-51) -->
        <div class="cerfa-19-row2">
          <div class="cerfa-cell">
            <div class="cerfa-lbl">ÉQUIPEMENT DE SURVIE / <em>Survival equipment</em></div>
            <div class="cerfa-strike-line">
              <span class="cerfa-sym">→</span>
              ${strikeBox('S', 'S', 'Équipement de survie')}
              <span class="cerfa-sym">/</span>
              <div class="cerfa-strike-col"><span class="cerfa-micro">POLAIRE<br><em>Polar</em></span>${strikeBox('S', 'P', 'Polaire')}</div>
              <div class="cerfa-strike-col"><span class="cerfa-micro">DÉSERT<br><em>Desert</em></span>${strikeBox('S', 'D', 'Désert')}</div>
              <div class="cerfa-strike-col"><span class="cerfa-micro">MARITIME<br><em>Maritime</em></span>${strikeBox('S', 'M', 'Maritime')}</div>
              <div class="cerfa-strike-col"><span class="cerfa-micro">JUNGLE<br><em>Jungle</em></span>${strikeBox('S', 'J', 'Jungle')}</div>
            </div>
          </div>
          <div class="cerfa-cell">
            <div class="cerfa-lbl">GILETS DE SAUVETAGE / <em>Jackets</em></div>
            <div class="cerfa-strike-line">
              <span class="cerfa-sym">→</span>
              ${strikeBox('J', 'J', 'Gilets de sauvetage')}
              <span class="cerfa-sym">/</span>
              <div class="cerfa-strike-col"><span class="cerfa-micro">LAMPES<br><em>Light</em></span>${strikeBox('J', 'L', 'Lampes')}</div>
              <div class="cerfa-strike-col"><span class="cerfa-micro">FLUORES<br><em>Fluores</em></span>${strikeBox('J', 'F', 'Fluorescéine')}</div>
              <div class="cerfa-strike-col"><span class="cerfa-micro">&nbsp;<br>UHF</span>${strikeBox('J', 'U', 'Gilets UHF')}</div>
              <div class="cerfa-strike-col"><span class="cerfa-micro">&nbsp;<br>VHF</span>${strikeBox('J', 'V', 'Gilets VHF')}</div>
            </div>
          </div>
        </div>

        <!-- ITEM 19 ROW 3: DINGHIES (Rows 52-54) -->
        <div class="cerfa-block cerfa-19-dinghies">
          <div class="cerfa-dinghies-grid">
            <div class="cerfa-strike-col">
              <span class="cerfa-micro">CANOTS<br><em>Dinghies</em></span>
              <div class="cerfa-inline"><span class="cerfa-sym">→</span>${strikeBox('D', 'D', 'Canots de sauvetage')}<span class="cerfa-sym">/</span></div>
            </div>
            <div class="cerfa-strike-col">
              <span class="cerfa-micro">NOMBRE<br><em>Number</em></span>
              <div class="cerfa-inline">${charGrid('fpl.dinghyNum', fpl.dinghyNum, 2, 'Nombre de canots')}<span class="cerfa-sym">→</span></div>
            </div>
            <div class="cerfa-strike-col">
              <span class="cerfa-micro">CAPACITÉ<br><em>Capacity</em></span>
              <div class="cerfa-inline">${charGrid('fpl.dinghyCap', fpl.dinghyCap, 3, 'Capacité canots')}<span class="cerfa-sym">→</span></div>
            </div>
            <div class="cerfa-strike-col">
              <span class="cerfa-micro">COUVERTURE<br><em>Cover</em></span>
              <div class="cerfa-inline">${strikeBox('D', 'C', 'Canots couverts')}<span class="cerfa-sym">→</span></div>
            </div>
            <div class="cerfa-strike-col" style="flex:1;min-width:130px;align-items:stretch;">
              <span class="cerfa-micro" style="text-align:left;">COULEUR / <em>Colour</em></span>
              <div class="cerfa-inline">
                <input type="text" class="cerfa-line-inp upper" data-bind="fpl.dinghyColor" value="${esc(fpl.dinghyColor || '')}" aria-label="Couleur des canots">
                <span class="cerfa-sym">&lt;&lt; =</span>
              </div>
            </div>
          </div>
        </div>

        <!-- ITEM 19 ROWS 4-6: COLOUR, REMARKS (N/), PIC (C/) (Rows 55-61) -->
        <div class="cerfa-block cerfa-19-lines">
          <div class="cerfa-19-line-row">
            <div class="cerfa-lbl cerfa-indent-lbl">COULEUR ET MARQUES DE L'AÉRONEF / <em>Aircraft colour and markings</em></div>
            <div class="cerfa-inline">
              <span class="cerfa-sym cerfa-prefix-w">A /</span>
              <input type="text" class="cerfa-line-inp upper" data-bind="fpl.color" value="${esc(fpl.color || '')}" aria-label="Couleur et marques">
            </div>
          </div>
          <div class="cerfa-19-line-row">
            <div class="cerfa-lbl cerfa-indent-lbl">REMARQUES / <em>Remarks</em></div>
            <div class="cerfa-inline">
              <span class="cerfa-sym">→</span>
              ${strikeBox('N', 'N', 'Remarques N/')}
              <span class="cerfa-sym">/</span>
              <input type="text" class="cerfa-line-inp upper" data-bind="fpl.remarks" value="${esc(fpl.remarks || '')}" aria-label="Remarques">
              <span class="cerfa-sym">&lt;&lt; =</span>
            </div>
          </div>
          <div class="cerfa-19-line-row">
            <div class="cerfa-lbl cerfa-indent-lbl">PILOTE COMMANDANT DE BORD / <em>Pilot-in-command</em></div>
            <div class="cerfa-inline">
              <span class="cerfa-sym cerfa-prefix-w">C /</span>
              <input type="text" class="cerfa-line-inp upper" data-bind="fpl.pic" value="${esc(fpl.pic || '')}" aria-label="Pilote commandant de bord">
              <span class="cerfa-sym">)&lt;&lt; =</span>
            </div>
          </div>
        </div>

        <!-- FOOTER: FILED BY + ADDITIONAL REQUIREMENTS (Rows 62-64) -->
        <div class="cerfa-footer">
          <div class="cerfa-cell cerfa-foot-left">
            <div class="cerfa-lbl">DÉPOSÉ PAR / <em>Filed by</em></div>
            <textarea class="cerfa-foot-ta upper" rows="2" data-bind="fpl.filedBy" aria-label="Déposé par">${esc(fpl.filedBy || '')}</textarea>
          </div>
          <div class="cerfa-cell cerfa-foot-right">
            <div class="cerfa-lbl">ESPACE RÉSERVÉ À DES FINS SUPPLÉMENTAIRES / <em>Space reserved for additional requirements</em></div>
            <textarea class="cerfa-foot-ta upper" rows="2" data-bind="fpl.extraSpace" aria-label="Espace réservé">${esc(fpl.extraSpace || '')}</textarea>
          </div>
        </div>
      </div>
    `;
  }

  // =========================================================================
  // 5. BASES & GESTION (TRAJETS, POINTS AÉRO, APPAREILS & FLOTTE)
  // =========================================================================
  function renderBasesView(state, db, ui) {
    const sub = ui.basesSub || 'trajets';
    return `
      <div class="subtabs no-print">
        <button class="subtab ${sub === 'trajets' ? 'active' : ''}" data-action="set-bases-sub" data-val="trajets">🗺 Trajets (${db.routes.length})</button>
        <button class="subtab ${sub === 'points' ? 'active' : ''}" data-action="set-bases-sub" data-val="points">📍 Points Aéro (${db.points.length})</button>
        <button class="subtab ${sub === 'machines' ? 'active' : ''}" data-action="set-bases-sub" data-val="machines">🚁 Appareils &amp; Flotte Fennec</button>
      </div>
      ${sub === 'trajets' ? renderTrajetsManager(db.routes, ui)
        : sub === 'points' ? renderPointsManager(db.points, ui)
        : renderMachinesManager(db.aircraft, db.fleet)}
    `;
  }

  // Helper: Filter & sort routes cleanly (shared by Trajets tab & Gérer/Charger modal!)
  function filterRoutesList(routes, filters) {
    const f = filters || {};
    const q = (f.q || '').trim().toUpperCase();
    const dep = (f.dep || '').trim().toUpperCase();
    const arr = (f.arr || '').trim().toUpperCase();
    const dgmt = (f.dgmt || '').trim().toUpperCase();
    const regime = (f.regime || 'ALL').toUpperCase();
    const dateQ = (f.date || '').trim();
    const sortBy = f.sort || 'name';

    const list = [];
    for (let i = 0; i < routes.length; i++) {
      const r = routes[i];
      if (!r) continue;
      const rDep = (r.dep || (r.pts && r.pts[0]) || '').toUpperCase();
      const nonEmptyPts = (r.pts || []).filter(Boolean);
      const rArr = (r.arr || (nonEmptyPts.length ? nonEmptyPts[nonEmptyPts.length - 1] : '')).toUpperCase();
      const nonEmptyDgmt = (r.dgmtPts || []).filter(Boolean);
      const rDgmt = (r.dgmt || (nonEmptyDgmt.length ? nonEmptyDgmt[nonEmptyDgmt.length - 1] : '')).toUpperCase();
      const rReg = (r.regime || 'IFR').toUpperCase();
      const rDate = String(r.date || '');

      if (dep && rDep !== dep) continue;
      if (arr && rArr !== arr) continue;
      if (dgmt && rDgmt !== dgmt) continue;
      if (regime !== 'ALL' && rReg !== regime) continue;
      if (dateQ && !rDate.includes(dateQ)) continue;
      if (q) {
        const hay = [r.name, rDep, rArr, rDgmt, rReg, rDate, ...nonEmptyPts, ...nonEmptyDgmt].join(' ').toUpperCase();
        if (!hay.includes(q)) continue;
      }
      list.push({ r, idx: i, dep: rDep, arr: rArr, dgmt: rDgmt, regime: rReg, date: rDate, pts: nonEmptyPts, dgmtPts: nonEmptyDgmt });
    }

    list.sort((a, b) => {
      if (sortBy === 'date_desc') return (b.date || '').localeCompare(a.date || '');
      if (sortBy === 'date_asc') return (a.date || '').localeCompare(b.date || '');
      if (sortBy === 'dep') return (a.dep || '').localeCompare(b.dep || '') || (a.arr || '').localeCompare(b.arr || '');
      if (sortBy === 'arr') return (a.arr || '').localeCompare(b.arr || '') || (a.dep || '').localeCompare(b.dep || '');
      return (a.r.name || '').localeCompare(b.r.name || '');
    });
    return list;
  }

  function extractRouteFilterFacets(routes) {
    const deps = new Set(), arrs = new Set(), dgmts = new Set(), years = new Set();
    routes.forEach(r => {
      if (!r) return;
      const nonEmptyPts = (r.pts || []).filter(Boolean);
      const d = (r.dep || nonEmptyPts[0] || '').toUpperCase();
      const a = (r.arr || (nonEmptyPts.length ? nonEmptyPts[nonEmptyPts.length - 1] : '')).toUpperCase();
      const nonEmptyDgmt = (r.dgmtPts || []).filter(Boolean);
      const g = (r.dgmt || (nonEmptyDgmt.length ? nonEmptyDgmt[nonEmptyDgmt.length - 1] : '')).toUpperCase();
      if (d) deps.add(d);
      if (a) arrs.add(a);
      if (g) dgmts.add(g);
      const yr = String(r.date || '').slice(0, 4);
      if (/^\d{4}$/.test(yr)) years.add(yr);
    });
    return {
      deps: Array.from(deps).sort(),
      arrs: Array.from(arrs).sort(),
      dgmts: Array.from(dgmts).sort(),
      years: Array.from(years).sort().reverse()
    };
  }

  function renderTrajetsManager(routes, ui) {
    const filters = {
      q: ui.routeSearch || '',
      dep: ui.routeDep || '',
      arr: ui.routeArr || '',
      dgmt: ui.routeDgmt || '',
      regime: ui.routeRegime || 'ALL',
      date: ui.routeDate || '',
      sort: ui.routeSort || 'name'
    };
    const facets = extractRouteFilterFacets(routes);
    const filtered = filterRoutesList(routes, filters);
    const hasFilters = !!(filters.q || filters.dep || filters.arr || filters.dgmt || filters.regime !== 'ALL' || filters.date);

    return `
      <div class="card">
        <div class="card-header navy-hdr">
          <span>📂 Gestion des Trajets (${filtered.length} / ${routes.length})</span>
          <div class="flex-row">
            <button type="button" class="btn btn-sm btn-success" data-action="save-route-prompt" data-stage="etape1">+ Sauver Étape 1</button>
            <button type="button" class="btn btn-sm btn-success" data-action="save-route-prompt" data-stage="etape2">+ Sauver Étape 2</button>
            <button type="button" class="btn btn-sm" data-action="export-routes-json" title="Exporter la base Trajets (.json)">⬇ Exporter</button>
            <button type="button" class="btn btn-sm" data-action="import-routes-json" title="Importer / fusionner des trajets (.json)">⬆ Importer</button>
          </div>
        </div>
        <div class="card-body">
          <!-- Exact Excel UserFormGestionTrajets Multi-Criteria Filter Bar -->
          <div class="route-filter-grid">
            <div class="param-box">
              <label>🛫 Départ</label>
              <select class="cell-input" data-ui-select="routeDep">
                <option value="">Tous (${facets.deps.length})</option>
                ${facets.deps.map(d => `<option value="${esc(d)}" ${filters.dep === d ? 'selected' : ''}>${esc(d)}</option>`).join('')}
              </select>
            </div>
            <div class="param-box">
              <label>🛬 Arrivée</label>
              <select class="cell-input" data-ui-select="routeArr">
                <option value="">Toutes (${facets.arrs.length})</option>
                ${facets.arrs.map(a => `<option value="${esc(a)}" ${filters.arr === a ? 'selected' : ''}>${esc(a)}</option>`).join('')}
              </select>
            </div>
            <div class="param-box">
              <label>🛡 Dégagement</label>
              <select class="cell-input" data-ui-select="routeDgmt">
                <option value="">Tous (${facets.dgmts.length})</option>
                ${facets.dgmts.map(g => `<option value="${esc(g)}" ${filters.dgmt === g ? 'selected' : ''}>${esc(g)}</option>`).join('')}
              </select>
            </div>
            <div class="param-box">
              <label>Régime</label>
              <select class="cell-input" data-ui-select="routeRegime">
                <option value="ALL" ${filters.regime === 'ALL' ? 'selected' : ''}>Tous</option>
                <option value="IFR" ${filters.regime === 'IFR' ? 'selected' : ''}>IFR</option>
                <option value="VFR" ${filters.regime === 'VFR' ? 'selected' : ''}>VFR</option>
              </select>
            </div>
            <div class="param-box">
              <label>📅 Date / Année</label>
              <select class="cell-input" data-ui-select="routeDate">
                <option value="">Toutes</option>
                ${facets.years.map(y => `<option value="${esc(y)}" ${filters.date === y ? 'selected' : ''}>${esc(y)}</option>`).join('')}
              </select>
            </div>
            <div class="param-box">
              <label>Tri</label>
              <select class="cell-input" data-ui-select="routeSort">
                <option value="name" ${filters.sort === 'name' ? 'selected' : ''}>Nom (A → Z)</option>
                <option value="date_desc" ${filters.sort === 'date_desc' ? 'selected' : ''}>Date (récent)</option>
                <option value="dep" ${filters.sort === 'dep' ? 'selected' : ''}>Départ</option>
                <option value="arr" ${filters.sort === 'arr' ? 'selected' : ''}>Arrivée</option>
              </select>
            </div>
          </div>

          <div class="flex-row mb-8" style="gap:6px;">
            <input type="search" class="cell-input" style="flex:1;" placeholder="Filtrer par mot-clé ou point intermédiaire (ex: MTG, FJR, POMEG, via...)..."
              data-ui-search="routeSearch" value="${esc(filters.q)}">
            ${hasFilters ? `<button type="button" class="btn btn-sm btn-danger" data-action="clear-route-filters">✕ Supprimer filtres</button>` : ''}
          </div>

          <div class="table-scroll">
            <table class="avi-table">
              <thead>
                <tr>
                  <th style="text-align:left;width:24%;">Trajet / Date</th>
                  <th style="width:13%;">Dép → Arr</th>
                  <th style="width:7%;">Rég.</th>
                  <th style="text-align:left;">Points &amp; Dégagement</th>
                  <th style="width:24%;">Actions</th>
                </tr>
              </thead>
              <tbody>
                ${filtered.length ? filtered.slice(0, 120).map(item => `
                  <tr>
                    <td>
                      <strong>${esc(item.r.name)}</strong>
                      <span class="val-sub">${esc(item.date || '—')}</span>
                    </td>
                    <td class="center-col mono" style="font-weight:800;font-size:12px;">
                      ${esc(item.dep || '—')} → ${esc(item.arr || '—')}
                      ${item.dgmt ? `<div style="font-size:10px;color:#ea580c;">Dég: ${esc(item.dgmt)}</div>` : ''}
                    </td>
                    <td class="center-col"><span class="pill ${item.regime === 'VFR' ? 'pill-ok' : 'pill-info'}">${esc(item.regime)}</span></td>
                    <td class="mono" style="font-size:11.5px;">
                      ${esc(item.pts.join(' → '))}
                      ${item.dgmtPts.length ? `<br><span style="color:var(--text-muted);font-size:10.5px;">Dgmt: ${esc(item.dgmtPts.join(' → '))}</span>` : ''}
                    </td>
                    <td class="center-col" style="white-space:nowrap;">
                      <button type="button" class="btn btn-sm btn-primary" data-action="load-route" data-idx="${item.idx}" data-stage="etape1" title="Charger dans Log Étape 1">→ Ét.1</button>
                      <button type="button" class="btn btn-sm" data-action="load-route" data-idx="${item.idx}" data-stage="etape2" title="Charger dans Log Étape 2">→ Ét.2</button>
                      <button type="button" class="btn btn-sm" data-action="load-route-reverse" data-idx="${item.idx}" data-stage="etape1" title="Inverser (vol retour) et charger dans Étape 1">⇄ Ret.</button>
                      <button type="button" class="btn btn-sm" data-action="rename-route" data-idx="${item.idx}" title="Renommer ce trajet">✏</button>
                      <button type="button" class="btn btn-sm btn-danger" data-action="delete-route" data-idx="${item.idx}" title="Supprimer">🗑</button>
                    </td>
                  </tr>
                `).join('') : `<tr><td colspan="5" class="center-col" style="padding:18px;color:var(--text-muted);">Aucun trajet ne correspond aux filtres sélectionnés.</td></tr>`}
              </tbody>
            </table>
          </div>
          ${filtered.length > 120 ? `<p class="val-sub mt-8">Affichage des 120 premiers résultats — affinez vos filtres ci-dessus.</p>` : ''}
        </div>
      </div>
    `;
  }

  function renderPointsManager(points, ui, airacInfo) {
    const q = (ui.pointSearch || '').trim().toUpperCase();
    const typeFilter = ui.pointType || 'ALL';
    const layerFilter = ui.pointLayer || 'ALL';
    const matches = [];
    for (let i = 0; i < points.length; i++) {
      const p = points[i];
      if (typeFilter !== 'ALL' && p[2] !== typeFilter) continue;
      if (layerFilter !== 'ALL' && (p[10] || 'AIRAC') !== layerFilter) continue;
      if (q && !(String(p[0]).toUpperCase().includes(q) || String(p[1] || '').toUpperCase().includes(q))) continue;
      matches.push({ idx: i, p });
      if (matches.length >= 60) break;
    }

    const meta = airacInfo ? airacInfo.meta : null;
    const status = global.AiracEngine ? global.AiracEngine.evaluateMetaStatus(meta) : { state: 'ok', label: 'Base chargée' };
    const localCount = airacInfo ? airacInfo.localCount : 0;
    const airacCount = airacInfo ? airacInfo.airacCount : points.length;
    const procMeta = global.ProcEngine ? global.ProcEngine.getMeta() : { total: 0, aerodromes: 0 };

    return `
      <!-- 2-Layer AIRAC Management Banner (Option A + Option B) -->
      <div class="airac-status-card ${status.state === 'ok' ? 'ok' : 'warn'}">
        <div>
          <div style="font-weight:800;font-size:13.5px;">📡 ${esc(status.label)}</div>
          <div style="font-size:11.5px;color:var(--text-muted);margin-top:2px;">
            <strong>Couche 1 (AIRAC Civil FR + Corse + Frontaliers) :</strong> ${airacCount} pts
            &nbsp;•&nbsp;
            <strong>Couche 2 (Militaire / Local / Perso — protégée) :</strong> ${localCount} pts
            ${procMeta.total ? `<br><strong>Procédures IFR hors-ligne (eAIP SIA) :</strong> ${procMeta.total} procédures (SID / STAR / RNP) sur ${procMeta.aerodromes} terrains français` : ''}
            ${meta && meta.source ? `<br>Source : ${esc(meta.source)} (MAJ ${esc(meta.updatedAt || '—')})` : ''}
          </div>
        </div>
        <div class="flex-row">
          <button type="button" class="btn btn-sm btn-primary" data-action="sync-airac-remote" title="Option B : télécharger la dernière base générée sur GitHub Pages">🔄 Sync AIRAC (GitHub)</button>
          <button type="button" class="btn btn-sm" data-action="import-sia-xml" title="Option A : importer manuellement un fichier XML_SIA ou AIXM 4.5 officiel">⬆ Importer XML SIA / AIXM</button>
        </div>
      </div>

      <div class="card">
        <div class="card-header navy-hdr">
          <span>📍 Base des Points Aéronautiques (${points.length} points • WMM2025)</span>
          <button type="button" class="btn btn-sm btn-success" data-action="open-point-modal" data-idx="-1">+ Nouveau point (Couche Locale)</button>
        </div>
        <div class="card-body">
          <div class="flex-row mb-8">
            <input type="search" class="cell-input" style="flex:1;min-width:200px;" placeholder="Rechercher Code ou Description (ex: LFMC, LUC, LSGG, LIMG, EBLG...)"
              data-ui-search="pointSearch" value="${esc(ui.pointSearch || '')}">
            <select class="cell-input" style="width:130px;" data-ui-select="pointType">
              ${['ALL', 'AD', 'Balise', 'RNAV', 'HP', 'ICAO', 'OTHER'].map(t => `<option value="${t}" ${typeFilter === t ? 'selected' : ''}>${t === 'ALL' ? 'Tous types' : t}</option>`).join('')}
            </select>
            <select class="cell-input" style="width:140px;" data-ui-select="pointLayer">
              <option value="ALL" ${layerFilter === 'ALL' ? 'selected' : ''}>Toutes couches</option>
              <option value="AIRAC" ${layerFilter === 'AIRAC' ? 'selected' : ''}>AIRAC Civil</option>
              <option value="LOCAL" ${layerFilter === 'LOCAL' ? 'selected' : ''}>Local / Militaire</option>
            </select>
          </div>
          <div class="table-scroll">
            <table class="avi-table">
              <thead>
                <tr><th>Code</th><th>Type / Couche</th><th style="text-align:left;">Description</th><th>Coordonnées</th><th>Alt / Déc</th><th>Fréq / DME</th><th>Actions</th></tr>
              </thead>
              <tbody>
                ${matches.map(({ idx, p }) => `
                  <tr>
                    <td class="mono"><strong>${esc(p[0])}</strong></td>
                    <td class="center-col">
                      <span class="pill pill-info">${esc(p[2] || '—')}</span>
                      ${p[10] === 'LOCAL' ? `<span class="pill pill-ok" style="font-size:9.5px;margin-left:2px;">LOCAL</span>` : ''}
                    </td>
                    <td>${esc(p[1] || '—')}</td>
                    <td class="mono" style="font-size:11px;">${global.NavEngine.formatDMS(p[3], false)}<br>${global.NavEngine.formatDMS(p[4], true)}</td>
                    <td class="num-col">${p[5] != null ? p[5] + ' ft' : '—'}<span class="val-sub">${p[6] != null ? p[6] + '°' : ''}</span></td>
                    <td class="mono text-navaid" style="font-size:11.5px;">${esc(p[7] || '')}${p[8] ? ' / ' + esc(p[8]) : ''}</td>
                    <td class="center-col" style="white-space:nowrap;">
                      <button type="button" class="btn btn-sm" data-action="open-point-modal" data-idx="${idx}">✏</button>
                      <button type="button" class="btn btn-sm btn-danger" data-action="delete-point" data-idx="${idx}">🗑</button>
                    </td>
                  </tr>
                `).join('')}
              </tbody>
            </table>
          </div>
          <p class="val-sub mt-8">Affichage limité aux 60 premiers résultats pour la fluidité sur iPad — utilisez la recherche ci-dessus. Tout point créé ou modifié est sauvegardé en Couche Locale (protégée lors des MAJ AIRAC).</p>
        </div>
      </div>
    `;
  }

  function renderMachinesManager(aircraft, fleet) {
    return `
      <div class="grid-2">
        <div class="card">
          <div class="card-header navy-hdr">
            <span>✈ Types d'Appareils (${aircraft.length})</span>
            <button class="btn btn-sm btn-success" data-action="add-aircraft">+ Type</button>
          </div>
          <div class="table-scroll">
            <table class="avi-table">
              <thead><tr><th>Type</th><th>Unité</th><th>Conso</th><th>Plein (L)</th><th>QMS IFR/VFR</th><th>Forfait</th><th>Vp</th></tr></thead>
              <tbody>
                ${aircraft.map((a, i) => `
                  <tr>
                    <td><input class="cell-input" style="min-width:110px;font-size:12px;" data-ac-bind="${i}.name" value="${esc(a.name)}"></td>
                    <td><select class="cell-input" style="width:62px;font-size:12px;" data-ac-bind="${i}.unit">
                      ${['%', 'L', 'kg'].map(u => `<option value="${u}" ${a.unit === u ? 'selected' : ''}>${u}</option>`).join('')}
                    </select></td>
                    <td><input type="number" class="cell-input num" style="width:64px;font-size:12px;" data-ac-bind="${i}.consoEco" value="${a.consoEco}"></td>
                    <td><input type="number" class="cell-input num" style="width:68px;font-size:12px;" data-ac-bind="${i}.pleinMaxL" value="${a.pleinMaxL}"></td>
                    <td><div class="param-inline">
                      <input type="number" class="cell-input num" style="width:52px;font-size:12px;" data-ac-bind="${i}.qmsIfr" value="${a.qmsIfr}">
                      <input type="number" class="cell-input num" style="width:52px;font-size:12px;" data-ac-bind="${i}.qmsVfr" value="${a.qmsVfr}">
                    </div></td>
                    <td><input type="number" class="cell-input num" style="width:54px;font-size:12px;" data-ac-bind="${i}.forfaitMr" value="${a.forfaitMr}"></td>
                    <td><input type="number" class="cell-input num" style="width:58px;font-size:12px;" data-ac-bind="${i}.vpCruise" value="${a.vpCruise}"></td>
                  </tr>
                `).join('')}
              </tbody>
            </table>
          </div>
        </div>

        <div class="card">
          <div class="card-header fennec-hdr">
            <span>🚁 Flotte AS-555 Fennec (${fleet.length} machines)</span>
            <button class="btn btn-sm btn-success" data-action="add-fennec-tail">+ Machine</button>
          </div>
          <div class="table-scroll">
            <table class="avi-table">
              <thead><tr><th>N°</th><th>Immat.</th><th>Masse vide (kg)</th><th>Centrage (m)</th><th></th></tr></thead>
              <tbody>
                ${fleet.map((m, i) => `
                  <tr>
                    <td><input class="cell-input mono" style="width:72px;font-size:13px;" data-fl-bind="${i}.num" value="${esc(m.num)}"></td>
                    <td><input class="cell-input upper mono" style="width:60px;font-size:13px;" data-fl-bind="${i}.imm" value="${esc(m.imm)}"></td>
                    <td><input type="number" inputmode="decimal" class="cell-input num" style="width:86px;font-size:13px;" data-fl-bind="${i}.mass" value="${m.mass}"></td>
                    <td><input type="number" inputmode="decimal" step="0.001" class="cell-input num" style="width:86px;font-size:13px;" data-fl-bind="${i}.cg" value="${m.cg}"></td>
                    <td><button class="btn btn-sm btn-danger" data-action="delete-fennec-tail" data-idx="${i}">×</button></td>
                  </tr>
                `).join('')}
              </tbody>
            </table>
          </div>
        </div>
      </div>

      <!-- Backup / Restore Flight Dossier -->
      <div class="card mt-8">
        <div class="card-header"><span>💾 Sauvegarde / Restauration Dossier de Vol (Hors-ligne iPad)</span></div>
        <div class="card-body flex-row">
          <button class="btn btn-primary" data-action="export-dossier">⬇ Exporter Dossier (.json)</button>
          <button class="btn" data-action="import-dossier">⬆ Importer Dossier (.json)</button>
          <button class="btn btn-danger" data-action="factory-reset">↺ Réinitialiser aux valeurs d'origine Excel</button>
        </div>
      </div>
    `;
  }

  global.ViewsExtra = {
    renderCartonsView,
    renderCartonIFR,
    renderCartonVFR,
    renderPerfoCIEH,
    renderVolForm,
    renderLogVierge,
    renderFplView,
    renderBasesView,
    renderTrajetsManager,
    filterRoutesList,
    extractRouteFilterFacets,
    renderPointsManager,
    renderMachinesManager
  };
})(window);
