/* ==========================================================================
   views_extra.js — Cartons & Synthèses (IFR, VFR, CIEH, Vol Form, Centrage
   Cougar, Log Vierge), Plan de Vol (FPL CERFA 14806*01), et Bases & Gestion
   ========================================================================== */

(function (global) {
  'use strict';

  const esc = s => global.ViewsCore.esc(s);
  const fmt = (v, d = 1) => global.ViewsCore.fmt(v, d);
  const fuelBadge = v => global.ViewsCore.fuelBadge(v);

  // =========================================================================
  // 3. CARTONS & SYNTHÈSES
  // =========================================================================
  function renderCartonsView(state, navRes, f1, f2, c1, c2, ui) {
    const sub = ui.cartonsSub || 'carton_ifr';
    const stage = ui.cartonStage || 1;
    const fRes = stage === 1 ? f1 : f2;
    const cRes = stage === 1 ? c1 : c2;
    const isCougar = state.aircraftType.toUpperCase().includes('COUGAR') || ui.perfoMachine === 'cougar';

    const tabs = [
      ['carton_ifr', '📄 Carton IFR'],
      ['carton_vfr', '🌤 Carton VFR'],
      ['perfo_cieh', '📋 Perfo CIEH'],
      ['vol_form', '✈ Vol Form'],
      ['centrage_cougar', '⚖ Centrage Cougar'],
      ['log_vierge', '📝 Log Vierge']
    ];

    const stageToggle = (sub !== 'centrage_cougar' && sub !== 'log_vierge') ? `
      <div class="flex-row no-print">
        <button class="btn btn-sm ${stage === 1 ? 'btn-primary' : ''}" data-action="set-carton-stage" data-val="1">Étape 1</button>
        <button class="btn btn-sm ${stage === 2 ? 'btn-primary' : ''}" data-action="set-carton-stage" data-val="2">Étape 2</button>
        <button class="btn btn-sm" data-action="print">🖨 Imprimer</button>
      </div>` : `<button class="btn btn-sm no-print" data-action="print">🖨 Imprimer</button>`;

    let body = '';
    if (sub === 'carton_ifr') body = renderCartonIFR(stage, state, fRes, cRes, isCougar);
    else if (sub === 'carton_vfr') body = renderCartonVFR(stage, state, fRes);
    else if (sub === 'perfo_cieh') body = renderPerfoCIEH(stage, fRes, ui);
    else if (sub === 'vol_form') body = renderVolForm(stage, fRes);
    else if (sub === 'centrage_cougar') body = renderCentrageCougar(state);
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

  function renderCartonIFR(stage, state, fRes, cRes, isCougar, navStage) {
    const notesKey = 'cartonIfr' + stage;
    const notes = state[notesKey] || {
      minima: ['', '', ''], access: ['', '', ''], compDl: ['', '', ''], compApi: ['', '', ''], panneDl: ''
    };
    const cols = isCougar ? cRes.cols : fRes.cols;
    const hasDgmt = navStage ? navStage.hasDgmt : true;
    const col3 = (idx, html) => (idx === 2 && !hasDgmt) ? '<td class="center-col" style="color:var(--text-soft);">—</td>' : html;
    const machineTitle = isCougar ? 'AS-532 COUGAR' : `AS-555 FENNEC (${fRes.tailObj?.num || ''}/${fRes.tailObj?.imm || ''})`;

    return `
      <div class="card">
        <div class="card-header navy-hdr">
          <span>CARTON PERFO IFR — ÉTAPE ${stage} — ${esc(machineTitle)}</span>
          <span class="mono">${esc(cols[0].label)} → ${esc(cols[1].label)}${hasDgmt ? ' (Dég: ' + esc(cols[2].label) + ')' : ''}</span>
        </div>
        <div class="table-scroll">
          <table class="avi-table perfo-table">
            <thead>
              <tr>
                <th style="width:30%;text-align:left;">Paramètre</th>
                <th class="col-dep">Départ : ${esc(cols[0].label)}</th>
                <th class="col-arr">Arrivée : ${esc(cols[1].label)}</th>
                <th class="col-deg">Dégagement : ${hasDgmt ? esc(cols[2].label) : '—'}</th>
              </tr>
            </thead>
            <tbody>
              <tr><td>Zp / T° / Vent</td>${cols.map((c, i) => col3(i, `<td class="center-col mono"><strong>${c.zp} ft</strong> / ${c.temp}°C / ${c.wind} kt</td>`)).join('')}</tr>
              <tr><td>Masse Totale / Centrage</td>${cols.map((c, i) => col3(i, isCougar
                ? `<td class="center-col mono"><strong>${c.totalMass} kg</strong> (M.corr ${c.masseCorr})</td>`
                : `<td class="center-col mono"><strong>${c.mass} kg</strong> • CG ${c.cg.toFixed(3)} m ${c.cgOk ? '✅' : '⚠'}</td>`)).join('')}</tr>
              ${!isCougar ? `
                <tr><td>Masse max ZP Dégagée / Ponctuel</td>${cols.map((c, i) => col3(i, `<td class="center-col mono">${c.maxDeg} / ${c.maxPonc} kg</td>`)).join('')}</tr>
                <tr><td>Statio Mono DES / HES (carbu lim.)</td>${cols.map((c, i) => col3(i, `<td class="center-col mono">${c.des1Mass} (${c.des1Fuel})<br>${c.hes1Mass} (${c.hes1Fuel})</td>`)).join('')}</tr>
                <tr><td>DA50 / DAA / DF35 (m)</td>${cols.map((c, i) => col3(i, `<td class="center-col mono"><strong>${c.da50} / ${c.daa} / ${c.df35} m</strong></td>`)).join('')}</tr>
                <tr><td>Vz 1 GTM 55 kt / 65 kt (ft/min)</td>${cols.map((c, i) => col3(i, `<td class="center-col mono"><strong>${c.vz1_55} / ${c.vz1_65}</strong></td>`)).join('')}</tr>
                <tr><td>Altitude stabilisation (1 GTM 65 kt)</td>${cols.map((c, i) => col3(i, `<td class="center-col mono"><strong>${c.altiStab} ft</strong></td>`)).join('')}</tr>
                <tr><td>DHV (Haut / Bas)</td>${cols.map((c, i) => col3(i, `<td class="center-col mono">${c.dhv.status === 'ACTIF' ? `<span class="text-danger">${c.dhv.high} / ${c.dhv.low} ft</span>` : 'OK'}</td>`)).join('')}</tr>
              ` : `
                <tr><td>Statio Mono 10ft / 15ft / HES</td>${cols.map((c, i) => col3(i, `<td class="center-col mono">${c.m10Mono} / ${c.m15Mono} / ${c.mHesMono} kg</td>`)).join('')}</tr>
                <tr><td>DAA / DF35 / DHV</td>${cols.map((c, i) => col3(i, `<td class="center-col mono"><strong>${c.daa} m / ${c.df35} m / ${c.dhv} ft</strong></td>`)).join('')}</tr>
                <tr><td>Vz Mono 45 kt / Vy</td>${cols.map((c, i) => col3(i, `<td class="center-col mono"><strong>${c.vz45Mono} / ${c.vzVyMono} ft/min</strong></td>`)).join('')}</tr>
                <tr><td>Plafond PIU Mono Vz=0 / Vz=150</td>${cols.map((c, i) => col3(i, `<td class="center-col mono"><strong>${c.plafPiuMono0} / ${c.plafPiuMono150} ft</strong></td>`)).join('')}</tr>
                <tr><td>VNE CAS / IAS</td>${cols.map((c, i) => col3(i, `<td class="center-col mono">${c.vneCas} / ${c.vneIas} kt</td>`)).join('')}</tr>
              `}
              <tr class="perfo-section-row"><td colspan="4">Décision Opérationnelle IFR (éditable)</td></tr>
              <tr>
                <td>Minima MTO terrain</td>
                ${[0, 1, 2].map(i => `<td><input type="text" class="cell-input center" placeholder="ex: 200ft / 800m" data-bind="${notesKey}.minima.${i}" value="${esc(notes.minima[i] || '')}"></td>`).join('')}
              </tr>
              <tr>
                <td>Accessibilité (CAT / Proc.)</td>
                ${[0, 1, 2].map(i => `<td><input type="text" class="cell-input center" placeholder="ILS / RNP / LOC" data-bind="${notesKey}.access.${i}" value="${esc(notes.access[i] || '')}"></td>`).join('')}
              </tr>
              <tr>
                <td>Compatible D/L / D/L-API</td>
                ${[0, 1, 2].map(i => `<td><input type="text" class="cell-input center" placeholder="OUI / NON" data-bind="${notesKey}.compDl.${i}" value="${esc(notes.compDl[i] || '')}"></td>`).join('')}
              </tr>
              <tr>
                <td>Stratégie Panne au D/L (Notes)</td>
                <td colspan="3"><input type="text" class="cell-input" placeholder="Ex: Axe piste 270°, montée 65 kt vers sécurité 3500 ft..." data-bind="${notesKey}.panneDl" value="${esc(notes.panneDl || '')}"></td>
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

  function renderCentrageCougar(state) {
    const cState = state.cougarCentrage;
    const res = global.CougarEngine.computeCougarCentrage(cState);
    // CG gauge bar position (4.30m to 5.05m)
    const pct = Math.max(0, Math.min(100, ((res.cg - 4.30) / (5.05 - 4.30)) * 100));
    const avPct = Math.max(0, Math.min(100, ((res.limAv - 4.30) / (5.05 - 4.30)) * 100));
    const arPct = Math.max(0, Math.min(100, ((res.limAr - 4.30) / (5.05 - 4.30)) * 100));

    return `
      <div class="card">
        <div class="card-header cougar-hdr">
          <span>⚖ CENTRAGE AS-532 COUGAR — PLAN DE CHARGEMENT CABINE</span>
          <button class="btn btn-sm btn-primary no-print" data-action="sync-cougar-centrage">↪ Appliquer aux Perfos Cougar</button>
        </div>
        <div class="card-body">
          <!-- Summary Bar -->
          <div class="grid-4 mb-8">
            <div class="card cgr-total" style="margin:0;padding:10px;text-align:center;">
              <div style="font-size:11px;">MASSE TOTALE</div>
              <div class="val-big ${res.mass > 9000 ? 'text-danger' : ''}">${res.mass} kg</div>
              <div style="font-size:11px;">Max 9000 kg</div>
            </div>
            <div class="card cgr-total" style="margin:0;padding:10px;text-align:center;">
              <div style="font-size:11px;">CENTRAGE (X)</div>
              <div class="val-big ${res.ok ? '' : 'text-danger'}">${res.cg.toFixed(3)} m</div>
              <div style="font-size:11px;">${res.ok ? '✅ DANS LES LIMITES' : '⚠ HORS LIMITES'}</div>
            </div>
            <div class="card cgr-total" style="margin:0;padding:10px;text-align:center;">
              <div style="font-size:11px;">LIMITE AV / AR</div>
              <div class="val-big">${res.limAv.toFixed(3)} / ${res.limAr.toFixed(2)} m</div>
              <div style="font-size:11px;">Moment: ${res.moment} m·kg</div>
            </div>
            <div class="card cgr-crew" style="margin:0;padding:10px;text-align:center;">
              <div style="font-size:11px;">DÉCOMPOSITION</div>
              <div class="mono" style="font-size:12px;font-weight:700;">Éq: ${res.totalCrew} • Pay: ${res.totalPayload} • TR0: ${res.totalFuel}</div>
            </div>
          </div>

          <!-- Visual CG Bar -->
          <div style="position:relative;height:30px;background:#e2e8f0;border-radius:15px;margin:12px 0 18px;overflow:hidden;border:1px solid var(--border-strong);">
            <div style="position:absolute;left:${avPct}%;width:${arPct - avPct}%;top:0;bottom:0;background:rgba(34,197,94,0.35);border-left:2px solid #15803d;border-right:2px solid #15803d;"></div>
            <div style="position:absolute;left:${pct}%;top:2px;bottom:2px;width:6px;margin-left:-3px;border-radius:3px;background:${res.ok ? '#1d4ed8' : '#dc2626'};"></div>
          </div>

          <div class="table-scroll">
            <table class="avi-table">
              <thead>
                <tr>
                  <th>Poste / Zone Cabine</th>
                  <th>Bras (m)</th>
                  <th>Bancs / Struct (kg)</th>
                  <th>Pax Gauche (kg)</th>
                  <th>Pax Droite (kg)</th>
                  <th>Fret / Autre (kg)</th>
                </tr>
              </thead>
              <tbody>
                <tr class="cgr-mve">
                  <td><strong>MVE (Hélico à vide)</strong></td>
                  <td><input type="number" inputmode="decimal" step="0.005" class="cell-input num" data-bind="cougarCentrage.mveArm" value="${cState.mveArm}"></td>
                  <td colspan="4"><input type="number" inputmode="numeric" class="cell-input num" data-bind="cougarCentrage.mve" value="${cState.mve}"></td>
                </tr>
                <tr class="cgr-crew">
                  <td><strong>Poste Pilote G / Copilote D</strong></td>
                  <td class="center-col mono">1.280</td>
                  <td></td>
                  <td><input type="number" inputmode="numeric" class="cell-input num" data-bind="cougarCentrage.piloteG" value="${cState.piloteG}"></td>
                  <td><input type="number" inputmode="numeric" class="cell-input num" data-bind="cougarCentrage.piloteD" value="${cState.piloteD}"></td>
                  <td></td>
                </tr>
                <tr class="cgr-crew">
                  <td><strong>MVAVT (Mécanicien navigant)</strong></td>
                  <td class="center-col mono">1.924</td>
                  <td colspan="4"><input type="number" inputmode="numeric" class="cell-input num" data-bind="cougarCentrage.mvavt" value="${cState.mvavt}"></td>
                </tr>
                ${cState.benches.map((b, i) => `
                  <tr>
                    <td class="${i === cState.benches.length - 1 ? 'cgr-fret' : 'cgr-pax'}"><strong>${esc(b.label)}</strong></td>
                    <td class="center-col mono">${b.arm.toFixed(2)}</td>
                    <td class="cgr-bench"><input type="number" inputmode="numeric" class="cell-input num" data-bind="cougarCentrage.benches.${i}.benchKg" value="${b.benchKg}"></td>
                    <td class="cgr-pax"><input type="number" inputmode="numeric" class="cell-input num" data-bind="cougarCentrage.benches.${i}.paxG" value="${b.paxG}"></td>
                    <td class="cgr-pax"><input type="number" inputmode="numeric" class="cell-input num" data-bind="cougarCentrage.benches.${i}.paxD" value="${b.paxD}"></td>
                    <td class="cgr-fret"><input type="number" inputmode="numeric" class="cell-input num" data-bind="cougarCentrage.benches.${i}.fretKg" value="${b.fretKg}"></td>
                  </tr>
                `).join('')}
                <tr class="cgr-fuel">
                  <td><strong>Carburant TR0 — Principaux</strong></td>
                  <td class="center-col mono">4.386</td>
                  <td colspan="4"><input type="number" inputmode="numeric" class="cell-input num" data-bind="cougarCentrage.keroPrinc" value="${cState.keroPrinc}"></td>
                </tr>
                <tr class="cgr-fuel">
                  <td><strong>Carburant TR0 — Sponson / Conv.</strong></td>
                  <td class="center-col mono">6.630</td>
                  <td colspan="4"><input type="number" inputmode="numeric" class="cell-input num" data-bind="cougarCentrage.keroSponson" value="${cState.keroSponson}"></td>
                </tr>
              </tbody>
            </table>
          </div>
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
              <tr><td colspan="3" class="hdr-cell">CARBURANT (% Fennec - L Puma - kg Cougar)</td></tr>
              <tr><td class="b-lbl">1- forfait M/R-roulage</td><td class="b-hint">5% ou 100 L ou 80 kg</td><td class="b-val"></td></tr>
              <tr><td class="b-lbl">2- conso d'étape</td><td class="b-hint">procédure = forfait* ou conso réelle</td><td class="b-val"></td></tr>
              <tr><td class="b-lbl">3- réserve de route</td><td class="b-hint">IFR : 10% de (2) / VFR : 5% de (2)</td><td class="b-val"></td></tr>
              <tr><td class="b-lbl">4- Dégagement</td><td></td><td class="b-val"></td></tr>
              <tr><td class="b-lbl">5- Réserve finale</td><td class="b-hint">14 % ou 300 L ou 240 kg</td><td class="b-val"></td></tr>
              <tr style="background:#e2e8f0;"><td class="b-lbl">6- Total mini</td><td></td><td class="b-val"></td></tr>
              <tr><td class="b-lbl">7- Carbu sup</td><td></td><td class="b-val"></td></tr>
              <tr><td class="b-lbl">8- Total embarqué</td><td></td><td class="b-val"></td></tr>
            </table>
            <div class="bilan-notes"><div class="bilan-notes-hdr">Notes</div><div style="padding:5px;font-size:9.5px;color:var(--text-muted);">* : pour la procédure, prendre le forfait de 5% ou 100L ou 80kg, ou calculer la consommation réelle</div></div>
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
  // 4. PLAN DE VOL (FPL — CERFA N° 14806*01)
  // =========================================================================
  function renderFplView(state) {
    const fpl = state.fpl;
    const strikeBtn = (group, code, title) => {
      const struck = !!(fpl.struck && fpl.struck[group + '_' + code]);
      return `<button type="button" class="fpl-strike-btn ${struck ? 'struck' : ''}" title="${title}"
        data-action="toggle-fpl-strike" data-key="${group}_${code}">${code}</button>`;
    };

    return `
      <div class="flex-between mb-8 no-print">
        <div class="flex-row">
          <button class="btn btn-primary" data-action="autofill-fpl" data-stage="1">⚡ Remplir depuis Étape 1</button>
          <button class="btn" data-action="autofill-fpl" data-stage="2">⚡ Remplir depuis Étape 2</button>
        </div>
        <button class="btn" data-action="print">🖨 Imprimer FPL</button>
      </div>

      <div class="fpl-sheet">
        <div class="fpl-title">
          <h2>PLAN DE VOL — FLIGHT PLAN (OACI / CERFA N° 14806*01)</h2>
          <p>Appuyer sur les cases Équipements de secours (item 19) pour les rayer selon la réglementation OACI</p>
        </div>

        <div class="fpl-row" style="grid-template-columns: repeat(auto-fit, minmax(150px, 1fr));">
          <div class="fpl-field"><label>7. Identification aéronef</label><input class="cell-input upper mono" data-bind="fpl.acid" value="${esc(fpl.acid)}"></div>
          <div class="fpl-field"><label>8. Règles de vol (I/V/Y/Z)</label><input class="cell-input upper center mono" maxlength="1" data-bind="fpl.rules" value="${esc(fpl.rules)}"></div>
          <div class="fpl-field"><label>Type de vol (M/G/S/N/X)</label><input class="cell-input upper center mono" maxlength="1" data-bind="fpl.flightType" value="${esc(fpl.flightType)}"></div>
        </div>

        <div class="fpl-row" style="grid-template-columns: repeat(auto-fit, minmax(140px, 1fr));">
          <div class="fpl-field"><label>9. Nombre / Type aéronef</label><input class="cell-input upper mono" data-bind="fpl.acType" value="${esc(fpl.acType)}"></div>
          <div class="fpl-field"><label>Turbulence de sillage</label><input class="cell-input upper center mono" maxlength="1" data-bind="fpl.wake" value="${esc(fpl.wake)}"></div>
          <div class="fpl-field"><label>10. Équipements COM/NAV / SSR</label><input class="cell-input upper mono" data-bind="fpl.equip" value="${esc(fpl.equip)}"></div>
        </div>

        <div class="fpl-row" style="grid-template-columns: repeat(auto-fit, minmax(150px, 1fr));">
          <div class="fpl-field"><label>13. Aérodrome de départ</label><input class="cell-input upper mono" maxlength="4" data-bind="fpl.adep" value="${esc(fpl.adep)}"></div>
          <div class="fpl-field"><label>Heure EOBT (UTC)</label><input class="cell-input mono center" maxlength="4" placeholder="HHMM" data-bind="fpl.eobt" value="${esc(fpl.eobt)}"></div>
          <div class="fpl-field"><label>15. Vitesse croisière</label><input class="cell-input upper mono" placeholder="N0110" data-bind="fpl.speed" value="${esc(fpl.speed)}"></div>
          <div class="fpl-field"><label>Niveau croisière</label><input class="cell-input upper mono" placeholder="A060 / F070" data-bind="fpl.level" value="${esc(fpl.level)}"></div>
        </div>

        <div class="fpl-field mb-8">
          <label>15. Route (Points / Voies aériennes)</label>
          <textarea class="cell-input upper mono" rows="2" data-bind="fpl.route">${esc(fpl.route)}</textarea>
        </div>

        <div class="fpl-row" style="grid-template-columns: repeat(auto-fit, minmax(140px, 1fr));">
          <div class="fpl-field"><label>16. Aérodrome destination</label><input class="cell-input upper mono" maxlength="4" data-bind="fpl.ades" value="${esc(fpl.ades)}"></div>
          <div class="fpl-field"><label>Durée totale EET</label><input class="cell-input mono center" maxlength="4" placeholder="HHMM" data-bind="fpl.eet" value="${esc(fpl.eet)}"></div>
          <div class="fpl-field"><label>Dégagement 1</label><input class="cell-input upper mono" maxlength="4" data-bind="fpl.altn1" value="${esc(fpl.altn1)}"></div>
          <div class="fpl-field"><label>Dégagement 2</label><input class="cell-input upper mono" maxlength="4" data-bind="fpl.altn2" value="${esc(fpl.altn2)}"></div>
        </div>

        <div class="fpl-field mb-8">
          <label>18. Renseignements divers (PBN/ DOF/ OPR/ RMK/)</label>
          <textarea class="cell-input upper mono" rows="2" data-bind="fpl.other">${esc(fpl.other)}</textarea>
        </div>

        <div class="fpl-row" style="grid-template-columns: repeat(auto-fit, minmax(150px, 1fr));">
          <div class="fpl-field"><label>19. Autonomie E/ (HHMM)</label><input class="cell-input mono center" maxlength="4" data-bind="fpl.endurance" value="${esc(fpl.endurance)}"></div>
          <div class="fpl-field"><label>Personnes à bord P/</label><input class="cell-input mono center" data-bind="fpl.pob" value="${esc(fpl.pob)}"></div>
          <div class="fpl-field"><label>Commandant de bord C/</label><input class="cell-input upper" data-bind="fpl.pic" value="${esc(fpl.pic)}"></div>
          <div class="fpl-field"><label>Couleur &amp; Marques A/</label><input class="cell-input upper" data-bind="fpl.color" value="${esc(fpl.color)}"></div>
        </div>

        <div class="fpl-row" style="grid-template-columns: repeat(auto-fit, minmax(200px, 1fr));">
          <div class="fpl-field">
            <label>R/ Radio de secours (rayer si absent)</label>
            <div class="fpl-strike-group">
              ${strikeBtn('R', 'U', 'UHF 243.0')} ${strikeBtn('R', 'V', 'VHF 121.5')} ${strikeBtn('R', 'E', 'ELT')}
            </div>
          </div>
          <div class="fpl-field">
            <label>S/ Équipement de survie</label>
            <div class="fpl-strike-group">
              ${strikeBtn('S', 'S', 'Survie')} ${strikeBtn('S', 'P', 'Polaire')} ${strikeBtn('S', 'D', 'Désert')} ${strikeBtn('S', 'M', 'Maritime')} ${strikeBtn('S', 'J', 'Jungle')}
            </div>
          </div>
          <div class="fpl-field">
            <label>J/ Gilets de sauvetage</label>
            <div class="fpl-strike-group">
              ${strikeBtn('J', 'J', 'Gilets')} ${strikeBtn('J', 'L', 'Lampe')} ${strikeBtn('J', 'F', 'Fluorescéine')} ${strikeBtn('J', 'U', 'UHF')} ${strikeBtn('J', 'V', 'VHF')}
            </div>
          </div>
          <div class="fpl-field">
            <label>D/ Canots de sauvetage</label>
            <div class="fpl-strike-group">
              ${strikeBtn('D', 'D', 'Canots')} ${strikeBtn('D', 'C', 'Couvert')}
            </div>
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

  function renderTrajetsManager(routes, ui) {
    const q = (ui.routeSearch || '').trim().toUpperCase();
    const filtered = routes.filter((r, idx) => {
      r._idx = idx;
      if (!q) return true;
      return (r.name || '').toUpperCase().includes(q)
        || (r.dep || '').toUpperCase().includes(q)
        || (r.arr || '').toUpperCase().includes(q)
        || (r.pts || []).some(p => (p || '').toUpperCase().includes(q));
    });

    return `
      <div class="card">
        <div class="card-header navy-hdr">
          <span>🗺 Base des Trajets (${filtered.length} / ${routes.length})</span>
          <div class="flex-row">
            <button class="btn btn-sm btn-success" data-action="save-route-prompt" data-stage="etape1">+ Sauver Étape 1</button>
            <button class="btn btn-sm btn-success" data-action="save-route-prompt" data-stage="etape2">+ Sauver Étape 2</button>
          </div>
        </div>
        <div class="card-body">
          <input type="search" class="cell-input mb-8" placeholder="Rechercher un trajet (ex: LFMC, LFMV, LFTH, IFR...)"
            data-ui-search="routeSearch" value="${esc(ui.routeSearch || '')}">
          <div class="table-scroll">
            <table class="avi-table">
              <thead>
                <tr><th style="text-align:left;">Nom du trajet</th><th>Régime</th><th style="text-align:left;">Route</th><th>Actions</th></tr>
              </thead>
              <tbody>
                ${filtered.slice(0, 80).map(r => `
                  <tr>
                    <td><strong>${esc(r.name)}</strong><span class="val-sub">${esc(r.date || '')}</span></td>
                    <td class="center-col"><span class="pill pill-info">${esc(r.regime || 'IFR')}</span></td>
                    <td class="mono" style="font-size:11.5px;">${esc((r.pts || []).filter(Boolean).join(' → '))}
                      ${(r.dgmtPts || []).filter(Boolean).length ? `<br><span style="color:var(--text-muted);">Dgmt: ${esc(r.dgmtPts.filter(Boolean).join(' → '))}</span>` : ''}
                    </td>
                    <td class="center-col" style="white-space:nowrap;">
                      <button class="btn btn-sm btn-primary" data-action="load-route" data-idx="${r._idx}" data-stage="etape1">→ Ét.1</button>
                      <button class="btn btn-sm" data-action="load-route" data-idx="${r._idx}" data-stage="etape2">→ Ét.2</button>
                      <button class="btn btn-sm btn-danger" data-action="delete-route" data-idx="${r._idx}">🗑</button>
                    </td>
                  </tr>
                `).join('')}
              </tbody>
            </table>
          </div>
          ${filtered.length > 80 ? `<p class="val-sub mt-8">Affichage des 80 premiers résultats — affinez la recherche.</p>` : ''}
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
    renderCentrageCougar,
    renderLogVierge,
    renderFplView,
    renderBasesView,
    renderTrajetsManager,
    renderPointsManager,
    renderMachinesManager
  };
})(window);
