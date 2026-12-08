/* ==========================================================================
   pdf_export.js — Générateur PDF A4 Paysage 100 % hors-ligne (iPad mini & PC)
   - Utilise lib/html2canvas.min.js + lib/jspdf.umd.min.js embarqués localement
   - Rend chaque feuille sélectionnée en page A4 Paysage (297 x 210 mm) nette,
     en mode Jour (fond blanc imprimable), avec remplacement des <input> en
     texte statique pour éviter tout rognage sur Safari iPadOS.
   - Permet le téléchargement direct (.pdf) ET le partage natif iPad (Mail,
     AirDrop, Fichiers) via navigator.share({ files: [pdfFile] }).
   ========================================================================== */

(function (global) {
  'use strict';

  function freezeFormControls(rootEl) {
    // Convert inputs/selects/textareas into crisp static spans inside the offscreen capture clone
    rootEl.querySelectorAll('input').forEach(inp => {
      const type = (inp.type || 'text').toLowerCase();
      if (type === 'hidden') { inp.remove(); return; }
      if (type === 'checkbox' || type === 'radio') {
        const mark = document.createElement('span');
        mark.textContent = inp.checked ? '☑' : '☐';
        mark.style.fontSize = '13px';
        inp.replaceWith(mark);
        return;
      }
      const span = document.createElement('div');
      span.className = inp.className;
      span.style.cssText = inp.style.cssText;
      span.style.display = 'flex';
      span.style.alignItems = 'center';
      span.style.justifyContent = inp.classList.contains('center') || inp.classList.contains('pt-code') || inp.classList.contains('supp-inp')
        ? 'center'
        : (inp.classList.contains('num') ? 'flex-end' : 'flex-start');
      span.style.whiteSpace = 'nowrap';
      span.style.overflow = 'hidden';
      span.style.border = 'none';
      span.style.background = 'transparent';
      span.textContent = inp.value || '';
      inp.replaceWith(span);
    });

    rootEl.querySelectorAll('textarea').forEach(ta => {
      const div = document.createElement('div');
      div.className = ta.className;
      div.style.cssText = ta.style.cssText;
      div.style.whiteSpace = 'pre-wrap';
      div.style.wordBreak = 'break-word';
      div.style.fontSize = '10.5px';
      div.style.lineHeight = '1.35';
      div.style.padding = '4px';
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
    const { jsPDF } = global.jspdf;
    const pdf = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4', compress: true });
    const pageW = 297;
    const pageH = 210;
    const margin = 5;
    const usableW = pageW - margin * 2;
    const usableH = pageH - margin * 2;

    // Create clean off-screen white daylight staging host
    const stage = document.createElement('div');
    stage.className = 'pdf-capture-stage';
    stage.style.cssText = [
      'position:fixed',
      'left:-99999px',
      'top:0',
      'width:1180px',
      'background:#ffffff',
      'color:#0f172a',
      'padding:10px',
      'z-index:-1',
      'pointer-events:none'
    ].join(';');
    document.body.appendChild(stage);

    // Temporarily suppress night-mode variables during capture so PDF is always crisp white ink-saving daylight!
    const wasNight = document.documentElement.classList.contains('night-mode');
    if (wasNight) {
      document.documentElement.classList.remove('night-mode');
      document.body.classList.remove('night-mode');
    }

    try {
      for (let i = 0; i < sheetHtmlList.length; i++) {
        if (onProgress) onProgress(i + 1, sheetHtmlList.length, sheetHtmlList[i].label);
        stage.innerHTML = `<div class="pdf-page-inner">${sheetHtmlList[i].html}</div>`;

        // Hide .no-print, show .print-only inside staging
        stage.querySelectorAll('.no-print').forEach(el => { el.style.display = 'none'; });
        stage.querySelectorAll('.print-only').forEach(el => { el.style.display = 'block'; });
        // Remove screen-only interactive controls inside headers
        stage.querySelectorAll('.pt-mini-btns, .hdr-proc-hint').forEach(el => el.remove());

        freezeFormControls(stage);

        // Give layout 1 frame to settle
        await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));

        const targetEl = stage.firstElementChild || stage;
        const canvas = await global.html2canvas(targetEl, {
          scale: 2,
          backgroundColor: '#ffffff',
          useCORS: true,
          logging: false,
          windowWidth: 1200
        });

        const imgData = canvas.toDataURL('image/jpeg', 0.92);
        const ratio = Math.min(usableW / canvas.width, usableH / canvas.height);
        const drawW = canvas.width * ratio;
        const drawH = canvas.height * ratio;
        const offX = margin + (usableW - drawW) / 2;
        const offY = margin;

        if (i > 0) pdf.addPage('a4', 'landscape');
        pdf.addImage(imgData, 'JPEG', offX, offY, drawW, drawH, undefined, 'FAST');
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

    return { blob, url, filename, canNativeShare, pages: sheetHtmlList.length };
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
        text: 'Dossier de vol Log + Perfos FNC-CGR (PDF A4 Paysage)',
        files: [file]
      });
      return true;
    }
    return false;
  }

  global.PdfExport = {
    generateMultiSheetPdf,
    triggerDownload,
    triggerNativeShare
  };
})(window);
