/* ==========================================================================
   pdf_export.js — Générateur PDF Multi-Formats 100 % Hors-ligne (iPad & PC)
   Formats exacts prêts pour la genouillère :
     • Log Étape 1 / 2 / Vierge : A4 Paysage (297 × 210 mm) plein format
       — Log à gauche (A5) + Journal de navigation à droite (A5), prêt à plier
     • Cartons Perfo (IFR, VFR, CIEH, Vol Form) : A5 Portrait (148 × 210 mm)
       — format genouillère (A4 pliée en 2), plein format lisible
     • Plan de Vol (FPL 1 CERFA 14806*01) : A4 Portrait (210 × 297 mm)
   ========================================================================== */

(function (global) {
  'use strict';

  function getSheetPdfSpec(sheetId) {
    if (sheetId === 'etape1' || sheetId === 'etape2' || sheetId === 'log_vierge') {
      return {
        mode: 'log',
        orientation: 'landscape',
        format: [297, 210],
        pageW: 297,
        pageH: 210,
        marginX: 4,
        marginY: 4,
        captureW: 1260,
        labelFmt: 'A4 Paysage'
      };
    }
    if (sheetId === 'fpl') {
      return {
        mode: 'fpl',
        orientation: 'portrait',
        format: [210, 297],
        pageW: 210,
        pageH: 297,
        marginX: 5,
        marginY: 5,
        captureW: 820,
        labelFmt: 'A4 Portrait'
      };
    }
    // Carton Perfo IFR 1/2, VFR 1/2, CIEH 1/2, Vol Form 1/2 -> A5 Portrait (A4 pliée!)
    return {
      mode: 'a5',
      orientation: 'portrait',
      format: [148, 210],
      pageW: 148,
      pageH: 210,
      marginX: 4,
      marginY: 4,
      captureW: 580,
      labelFmt: 'A5 Portrait'
    };
  }

  function freezeFormControls(rootEl) {
    // Remove overlaid CERFA char inputs (their visual .cerfa-char-cells spans already show every letter!)
    rootEl.querySelectorAll('input.cerfa-char-input').forEach(el => el.remove());

    // Convert remaining inputs into crisp static text divs inside offscreen clone
    rootEl.querySelectorAll('input').forEach(inp => {
      const type = (inp.type || 'text').toLowerCase();
      if (type === 'hidden') { inp.remove(); return; }
      if (type === 'checkbox' || type === 'radio') {
        const mark = document.createElement('span');
        mark.textContent = inp.checked ? '☑' : '☐';
        mark.style.fontSize = '12px';
        inp.replaceWith(mark);
        return;
      }
      const span = document.createElement('div');
      span.className = inp.className;
      span.style.cssText = inp.style.cssText;
      span.style.display = 'flex';
      span.style.alignItems = 'center';
      span.style.justifyContent = inp.classList.contains('center') || inp.classList.contains('pt-code') || inp.classList.contains('supp-inp') || inp.classList.contains('alt-inp')
        ? 'center'
        : (inp.classList.contains('num') ? 'flex-end' : 'flex-start');
      span.style.whiteSpace = inp.classList.contains('alt-inp') ? 'normal' : 'nowrap';
      span.style.wordBreak = inp.classList.contains('alt-inp') ? 'break-word' : 'normal';
      span.style.textAlign = 'center';
      span.style.overflow = 'visible';
      if (!inp.classList.contains('cerfa-line-inp')) {
        span.style.border = 'none';
        span.style.background = 'transparent';
      }
      span.textContent = inp.value || '';
      inp.replaceWith(span);
    });

    rootEl.querySelectorAll('textarea').forEach(ta => {
      const div = document.createElement('div');
      div.className = ta.className;
      div.style.cssText = ta.style.cssText;
      div.style.whiteSpace = 'pre-wrap';
      div.style.wordBreak = 'break-word';
      if (ta.classList.contains('cerfa-ruled-ta')) {
        const rows = Number(ta.getAttribute('rows')) || 4;
        div.style.minHeight = (rows * 24) + 'px';
      }
      div.textContent = ta.value || '';
      ta.replaceWith(div);
    });

    rootEl.querySelectorAll('select').forEach(sel => {
      const span = document.createElement('span');
      const opt = sel.options[sel.selectedIndex];
      span.textContent = opt ? opt.textContent : '';
      span.style.fontWeight = '700';
      sel.replaceWith(span);
    });
  }

  async function generateMultiSheetPdf(sheetHtmlList, filename, onProgress) {
    if (!global.html2canvas || !global.jspdf || !global.jspdf.jsPDF) {
      throw new Error('Librairies PDF hors-ligne non chargées (rechargez la page)');
    }
    if (!sheetHtmlList || !sheetHtmlList.length) {
      throw new Error('Aucune feuille sélectionnée');
    }

    const { jsPDF } = global.jspdf;
    const firstSpec = getSheetPdfSpec(sheetHtmlList[0].id);
    const pdf = new jsPDF({
      orientation: firstSpec.orientation,
      unit: 'mm',
      format: firstSpec.format,
      compress: true
    });

    const stage = document.createElement('div');
    stage.className = 'pdf-capture-stage';
    stage.style.cssText = [
      'position:fixed',
      'left:-99999px',
      'top:0',
      'background:#ffffff',
      'color:#0f172a',
      'padding:0',
      'margin:0',
      'z-index:-1',
      'pointer-events:none'
    ].join(';');
    document.body.appendChild(stage);

    const wasNight = document.documentElement.classList.contains('night-mode');
    if (wasNight) {
      document.documentElement.classList.remove('night-mode');
      document.body.classList.remove('night-mode');
    }

    const pageSummary = [];

    try {
      for (let i = 0; i < sheetHtmlList.length; i++) {
        const item = sheetHtmlList[i];
        const spec = getSheetPdfSpec(item.id);
        if (onProgress) onProgress(i + 1, sheetHtmlList.length, `${item.label} (${spec.labelFmt})`);

        stage.className = `pdf-capture-stage pdf-mode-${spec.mode}`;
        stage.style.width = spec.captureW + 'px';
        stage.innerHTML = `<div class="pdf-page-inner">${item.html}</div>`;

        stage.querySelectorAll('.no-print').forEach(el => { el.style.display = 'none'; });
        stage.querySelectorAll('.print-only').forEach(el => { el.style.display = 'block'; });
        stage.querySelectorAll('.pt-mini-btns, .hdr-proc-hint, .sheet-footer-note').forEach(el => el.remove());

        freezeFormControls(stage);

        await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));

        const targetEl = stage.firstElementChild || stage;
        const canvas = await global.html2canvas(targetEl, {
          scale: 2.4,
          backgroundColor: '#ffffff',
          useCORS: true,
          logging: false,
          width: spec.captureW,
          windowWidth: Math.max(spec.captureW + 40, 1180)
        });

        const imgData = canvas.toDataURL('image/jpeg', 0.94);
        const usableW = spec.pageW - spec.marginX * 2;
        const usableH = spec.pageH - spec.marginY * 2;
        const ratio = Math.min(usableW / canvas.width, usableH / canvas.height);
        const drawW = canvas.width * ratio;
        const drawH = canvas.height * ratio;
        const offX = spec.marginX + (usableW - drawW) / 2;
        const offY = spec.marginY + (usableH - drawH) / 2;

        if (i > 0) pdf.addPage(spec.format, spec.orientation);
        pdf.addImage(imgData, 'JPEG', offX, offY, drawW, drawH, undefined, 'FAST');

        pageSummary.push({
          id: item.id,
          format: spec.labelFmt,
          pageW: spec.pageW,
          pageH: spec.pageH,
          drawW: Math.round(drawW),
          drawH: Math.round(drawH),
          fillPctW: Math.round((drawW / usableW) * 100),
          fillPctH: Math.round((drawH / usableH) * 100)
        });
      }
    } finally {
      stage.remove();
      if (wasNight) {
        document.documentElement.classList.add('night-mode');
        document.body.classList.add('night-mode');
      }
    }

    const blob = pdf.output('blob');
    const url = URL.createObjectURL(blob);
    let canNativeShare = false;
    try {
      const f = new File([blob], filename, { type: 'application/pdf' });
      canNativeShare = !!(navigator.canShare && navigator.canShare({ files: [f] }));
    } catch (e) {
      canNativeShare = false;
    }

    return { blob, url, filename, canNativeShare, pages: sheetHtmlList.length, pageSummary };
  }

  function triggerDownload(url, filename) {
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    setTimeout(() => a.remove(), 250);
  }

  async function triggerNativeShare(blob, filename) {
    const file = new File([blob], filename, { type: 'application/pdf' });
    if (navigator.share && navigator.canShare && navigator.canShare({ files: [file] })) {
      await navigator.share({
        title: filename.replace(/\.pdf$/i, ''),
        text: 'Dossier de vol Log + Perfos FENNEC (Log A4 Paysage / Carton A5 Portrait)',
        files: [file]
      });
      return true;
    }
    return false;
  }

  global.PdfExport = {
    getSheetPdfSpec,
    generateMultiSheetPdf,
    triggerDownload,
    triggerNativeShare
  };
})(window);
