/* ==========================================================================
   efb-v2/js/efb_annotate.js — Annotations Apple Pencil / Doigt sur Fiches
   - Compatible Apple Pencil, doigt iPad & souris (Pointer Events)
   - Stylo fin / Surligneur translucide / 4 couleurs / Annuler / Effacer
   - Sauvegarde automatique par fiche (procId / pdfId) dans localStorage ->
     retrouve tes minima surlignés et fréquences 100 % hors-ligne en vol !
   ========================================================================== */

(function (global) {
  'use strict';

  const STORAGE_PREFIX = 'qff_annot_v1_';

  const COLORS = [
    { id: 'red', hex: '#ef4444', label: 'Rouge' },
    { id: 'yellow', hex: '#facc15', label: 'Jaune' },
    { id: 'blue', hex: '#38bdf8', label: 'Bleu' },
    { id: 'green', hex: '#22c55e', label: 'Vert' }
  ];

  function loadStrokes(chartKey) {
    try {
      const raw = localStorage.getItem(STORAGE_PREFIX + chartKey);
      if (raw) {
        const arr = JSON.parse(raw);
        if (Array.isArray(arr)) return arr;
      }
    } catch (e) { /* ignore */ }
    return [];
  }

  function saveStrokes(chartKey, strokes) {
    try {
      if (!strokes.length) localStorage.removeItem(STORAGE_PREFIX + chartKey);
      else localStorage.setItem(STORAGE_PREFIX + chartKey, JSON.stringify(strokes));
    } catch (e) { /* quota */ }
  }

  /**
   * Attach Apple Pencil / touch annotation toolbar + transparent canvas onto a plate/PDF container.
   * @param {HTMLElement} hostEl - Element wrapping the chart content (position: relative)
   * @param {HTMLElement} toolbarSlotEl - Element where the annotation controls bar is mounted
   * @param {string} chartKey - Unique persistent key (e.g. 'LFLY_RNP16' or 'pdf_123')
   */
  function attach(hostEl, toolbarSlotEl, chartKey) {
    if (!hostEl || !toolbarSlotEl || !chartKey) return;

    // Clean any previous instance
    const oldCanvas = hostEl.querySelector('.qff-annot-canvas');
    if (oldCanvas) oldCanvas.remove();

    hostEl.style.position = 'relative';

    const state = {
      tool: 'off', // 'off' | 'pen' | 'hi'
      color: '#ef4444',
      visible: true,
      strokes: loadStrokes(chartKey),
      drawing: false,
      curStroke: null
    };

    const canvas = document.createElement('canvas');
    canvas.className = 'qff-annot-canvas';
    hostEl.appendChild(canvas);
    const ctx = canvas.getContext('2d');

    function resizeAndRedraw() {
      const rect = hostEl.getBoundingClientRect();
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      const w = Math.max(100, Math.round(rect.width));
      const h = Math.max(100, Math.round(rect.height));
      if (canvas.width !== w * dpr || canvas.height !== h * dpr) {
        canvas.width = w * dpr;
        canvas.height = h * dpr;
      }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, w, h);
      if (!state.visible) return;

      state.strokes.forEach(st => {
        if (!st.pts || st.pts.length < 2) return;
        ctx.save();
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        ctx.strokeStyle = st.color;
        ctx.globalAlpha = st.tool === 'hi' ? 0.34 : 0.92;
        ctx.lineWidth = st.tool === 'hi' ? 14 : 2.8;
        ctx.beginPath();
        st.pts.forEach((p, idx) => {
          const x = p[0] * w;
          const y = p[1] * h;
          if (idx === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        });
        ctx.stroke();
        ctx.restore();
      });
    }

    function syncPointerMode() {
      const active = state.tool !== 'off';
      canvas.style.pointerEvents = active ? 'auto' : 'none';
      canvas.style.touchAction = active ? 'none' : 'auto';
      canvas.style.cursor = active ? 'crosshair' : 'default';
    }

    function renderToolbar() {
      toolbarSlotEl.innerHTML = `
        <div class="qff-annot-bar">
          <span style="font-size:11px;font-weight:800;color:var(--text-muted);">✍ Pencil :</span>
          <button type="button" class="qff-an-btn ${state.tool === 'off' ? 'active' : ''}" data-an-tool="off" title="Mode navigation / scroll normal">👆 Nav</button>
          <button type="button" class="qff-an-btn ${state.tool === 'pen' ? 'active' : ''}" data-an-tool="pen" title="Stylo fin (Apple Pencil / Doigt)">✏️ Stylo</button>
          <button type="button" class="qff-an-btn ${state.tool === 'hi' ? 'active' : ''}" data-an-tool="hi" title="Surligneur minima / fréquences">🖍 Surlign.</button>
          <span class="qff-an-sep"></span>
          ${COLORS.map(c => `
            <button type="button" class="qff-an-col ${state.color === c.hex ? 'active' : ''}"
              style="background:${c.hex};" data-an-color="${c.hex}" title="${c.label}"></button>
          `).join('')}
          <span class="qff-an-sep"></span>
          <button type="button" class="qff-an-btn" data-an-cmd="undo" ${state.strokes.length ? '' : 'disabled'}>↩</button>
          <button type="button" class="qff-an-btn" data-an-cmd="toggle">${state.visible ? '👁' : '🙈'}</button>
          <button type="button" class="qff-an-btn" data-an-cmd="clear" ${state.strokes.length ? '' : 'disabled'} style="color:#ef4444;">🗑</button>
          ${state.strokes.length ? `<span style="font-size:10.5px;color:#16a34a;font-weight:700;">💾 ${state.strokes.length}</span>` : ''}
        </div>`;

      toolbarSlotEl.querySelectorAll('[data-an-tool]').forEach(b => {
        b.onclick = () => {
          state.tool = b.dataset.anTool;
          if (state.tool !== 'off') state.visible = true;
          syncPointerMode();
          renderToolbar();
          resizeAndRedraw();
        };
      });
      toolbarSlotEl.querySelectorAll('[data-an-color]').forEach(b => {
        b.onclick = () => {
          state.color = b.dataset.anColor;
          if (state.tool === 'off') state.tool = 'pen';
          syncPointerMode();
          renderToolbar();
        };
      });
      toolbarSlotEl.querySelectorAll('[data-an-cmd]').forEach(b => {
        b.onclick = () => {
          const cmd = b.dataset.anCmd;
          if (cmd === 'undo' && state.strokes.length) {
            state.strokes.pop();
            saveStrokes(chartKey, state.strokes);
          } else if (cmd === 'clear' && state.strokes.length) {
            if (!confirm('Effacer toutes les annotations de cette fiche ?')) return;
            state.strokes = [];
            saveStrokes(chartKey, state.strokes);
          } else if (cmd === 'toggle') {
            state.visible = !state.visible;
          }
          renderToolbar();
          resizeAndRedraw();
        };
      });
    }

    function relPoint(e) {
      const rect = canvas.getBoundingClientRect();
      return [
        Math.max(0, Math.min(1, (e.clientX - rect.left) / Math.max(1, rect.width))),
        Math.max(0, Math.min(1, (e.clientY - rect.top) / Math.max(1, rect.height)))
      ];
    }

    canvas.addEventListener('pointerdown', e => {
      if (state.tool === 'off') return;
      e.preventDefault();
      canvas.setPointerCapture(e.pointerId);
      state.drawing = true;
      const p = relPoint(e);
      state.curStroke = { tool: state.tool, color: state.color, pts: [p, p] };
      state.strokes.push(state.curStroke);
      resizeAndRedraw();
    });

    canvas.addEventListener('pointermove', e => {
      if (!state.drawing || !state.curStroke) return;
      e.preventDefault();
      const p = relPoint(e);
      const last = state.curStroke.pts[state.curStroke.pts.length - 1];
      if (Math.hypot(p[0] - last[0], p[1] - last[1]) > 0.0025) {
        state.curStroke.pts.push(p);
        resizeAndRedraw();
      }
    });

    const finishStroke = () => {
      if (!state.drawing) return;
      state.drawing = false;
      state.curStroke = null;
      saveStrokes(chartKey, state.strokes);
      renderToolbar();
    };
    canvas.addEventListener('pointerup', finishStroke);
    canvas.addEventListener('pointercancel', finishStroke);

    syncPointerMode();
    renderToolbar();
    requestAnimationFrame(resizeAndRedraw);
    if (global.ResizeObserver) {
      const ro = new ResizeObserver(() => resizeAndRedraw());
      ro.observe(hostEl);
    }
  }

  global.EfbAnnotate = { attach, loadStrokes };
})(window);
