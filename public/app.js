(() => {
  'use strict';

  // =========================================================================
  // Utilidades
  // =========================================================================
  const $ = (id) => document.getElementById(id);
  const I18N = window.SoundStickI18n;
  const t = I18N.t;
  const SVG_NS = 'http://www.w3.org/2000/svg';
  const MAX_SECONDS = 30;
  const DEFAULT_SECONDS = 10;
  const MIN_SECONDS = 0.3;
  const MAX_UPLOAD_BYTES = 80 * 1024 * 1024;

  const state = {
    mode: 'video', // 'video' | 'image-audio' | 'anim-audio'
    fit: 'contain',
    sync: 'loop',
    visual: { file: null, url: null, probe: null, isImage: false, probing: false, failed: false },
    audio: { file: null, url: null, probe: null, probing: false, failed: false },
    titleAuto: true,
    library: [],
    active: null,
    chats: [],
    target: null, // { jid, isSelf, name }
    wa: { phase: 'disconnected' },
    settings: {},
    logs: [],
    ffmpegOk: true,
    build: null,
    sending: false,
    initialized: false,
    rec: null
  };

  const round1 = (v) => Math.round(Number(v) * 10) / 10;
  const decimal = (n) => (I18N.lang === 'es' ? n.replace('.', ',') : n);
  const NBSP = ' '; // que la unidad no se separe del número al partir la línea
  const fmtSec = (s) => `${decimal(round1(s).toFixed(1))}${NBSP}s`;
  const fmtClock = (s) => {
    const sec = Math.max(0, Math.round(Number(s) || 0));
    return `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}`;
  };
  const fmtKb = (bytes) => (Number.isFinite(bytes) ? `${Math.max(1, Math.round(bytes / 1024))}${NBSP}KB` : '—');
  const fmtSize = (bytes) =>
    bytes >= 1024 * 1024 ? `${decimal((bytes / (1024 * 1024)).toFixed(1))}${NBSP}MB` : fmtKb(bytes);
  const fmtPct = (n) => (I18N.lang === 'es' ? `${n}${NBSP}%` : `${n}%`);
  const baseName = (name) => String(name || '').replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ').trim().slice(0, 60);

  function relTime(ts) {
    if (!ts) return '';
    const min = Math.round((Date.now() - ts) / 60000);
    if (min < 1) return t('time.now');
    if (min < 60) return t('time.min', { n: min });
    const h = Math.round(min / 60);
    if (h < 24) return t('time.hours', { n: h });
    const d = Math.round(h / 24);
    if (d === 1) return t('time.yesterday');
    if (d < 7) return t('time.days', { n: d });
    return new Date(ts).toLocaleDateString(I18N.locale, { day: 'numeric', month: 'short', year: 'numeric' });
  }

  function icon(name, cls = 'icon') {
    const svg = document.createElementNS(SVG_NS, 'svg');
    svg.setAttribute('class', cls);
    svg.setAttribute('aria-hidden', 'true');
    const use = document.createElementNS(SVG_NS, 'use');
    use.setAttribute('href', `#i-${name}`);
    svg.appendChild(use);
    return svg;
  }

  function el(tag, props = {}, ...children) {
    const node = document.createElement(tag);
    for (const [k, v] of Object.entries(props)) {
      if (v === undefined || v === null || v === false) continue;
      if (k === 'className') node.className = v;
      else if (k === 'textContent') node.textContent = v;
      else if (k === 'dataset') Object.assign(node.dataset, v);
      else if (k === 'style') node.setAttribute('style', v);
      else if (k.startsWith('on') && typeof v === 'function') node.addEventListener(k.slice(2), v);
      else node.setAttribute(k, v === true ? '' : v);
    }
    for (const c of children.flat()) {
      if (c === null || c === undefined || c === false) continue;
      node.append(c instanceof Node ? c : document.createTextNode(String(c)));
    }
    return node;
  }

  function randomId() {
    if (window.crypto?.randomUUID) return window.crypto.randomUUID().replace(/-/g, '');
    return `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`;
  }

  function hueFor(text) {
    let h = 0;
    for (const ch of String(text)) h = (h * 31 + ch.codePointAt(0)) % 360;
    return h;
  }

  function initials(name) {
    const words = String(name || '').replace(/[^\p{L}\p{N}\s]/gu, ' ').trim().split(/\s+/).filter(Boolean);
    if (!words.length) return '#';
    return (words[0][0] + (words.length > 1 ? words[words.length - 1][0] : '')).toUpperCase();
  }

  // ---------- Avisos ----------
  function toast(message, type = 'ok') {
    const node = el('div', { className: `toast${type === 'err' ? ' err' : ''}`, role: type === 'err' ? 'alert' : 'status' },
      icon(type === 'err' ? 'alert' : 'check'),
      el('span', { textContent: message })
    );
    $('toasts').appendChild(node);
    while ($('toasts').children.length > 4) $('toasts').firstElementChild.remove();
    setTimeout(() => {
      node.classList.add('out');
      setTimeout(() => node.remove(), 220);
    }, type === 'err' ? 6500 : 3800);
  }

  function showNotice(node, { type = 'info', text, action = null }) {
    const iconName = { info: 'info', warn: 'alert', error: 'alert', ok: 'check' }[type] || 'info';
    node.className = `notice notice-${type}`;
    node.replaceChildren(icon(iconName), el('div', { className: 'notice-body', textContent: text }));
    if (action) {
      node.appendChild(el('button', { type: 'button', className: 'btn btn-soft btn-sm', textContent: action.label, onclick: action.onClick }));
    }
    node.classList.remove('hidden');
  }

  function hideNotice(node) {
    node.classList.add('hidden');
    node.replaceChildren();
  }

  /** Re-traduce un botón tras devolverle su contenido (por si se cambió de idioma mientras estaba ocupado). */
  function retranslate(node) {
    if (node.dataset.i18n) node.textContent = t(node.dataset.i18n);
    else I18N.apply(node);
  }

  function setBusy(button, busy, busyText) {
    if (busy) {
      if (!button._saved) button._saved = [...button.childNodes];
      button.replaceChildren(el('span', { className: 'spinner' }), el('span', { textContent: busyText }));
      button.classList.add('is-busy');
      button.disabled = true;
    } else if (button._saved) {
      button.replaceChildren(...button._saved);
      button._saved = null;
      button.classList.remove('is-busy');
      button.disabled = false;
      retranslate(button);
    }
  }

  // ---------- API ----------
  async function api(url, opts = {}) {
    const res = await fetch(url, opts);
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || t('http.error', { status: res.status }));
    return data;
  }
  const postJson = (url, body = {}, method = 'POST') =>
    api(url, { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });

  // =========================================================================
  // Tema claro / oscuro
  // =========================================================================
  function applyTheme(theme) {
    document.documentElement.dataset.theme = theme;
    // El icono muestra a qué tema se cambia al pulsar
    $('themeIcon').setAttribute('href', theme === 'dark' ? '#i-sun' : '#i-moon');
  }
  $('btnTheme').addEventListener('click', () => {
    const next = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
    applyTheme(next);
    try {
      localStorage.setItem('soundstick-theme', next);
    } catch {
      // modo privado
    }
  });
  applyTheme(document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light');

  // =========================================================================
  // Diálogos
  // =========================================================================
  function openDialog(dialog) {
    if (!dialog.open) dialog.showModal();
  }
  document.querySelectorAll('dialog').forEach((dialog) => {
    dialog.addEventListener('click', (e) => {
      if (e.target === dialog) dialog.close(); // clic en el fondo
    });
    dialog.querySelectorAll('[data-close]').forEach((btn) => btn.addEventListener('click', () => dialog.close()));
  });

  function confirmAction({ title, text, ok = t('action.delete') }) {
    return new Promise((resolve) => {
      const dialog = $('confirmDialog');
      $('confirmTitle').textContent = title;
      $('confirmText').textContent = text;
      $('confirmOk').textContent = ok;
      let result = false;
      const onOk = () => { result = true; dialog.close(); };
      const onCancel = () => dialog.close();
      const onClose = () => {
        $('confirmOk').removeEventListener('click', onOk);
        $('confirmCancel').removeEventListener('click', onCancel);
        resolve(result);
      };
      $('confirmOk').addEventListener('click', onOk);
      $('confirmCancel').addEventListener('click', onCancel);
      dialog.addEventListener('close', onClose, { once: true });
      dialog.showModal();
      $('confirmCancel').focus();
    });
  }

  // =========================================================================
  // Botones de opción
  // =========================================================================
  function setSeg(container, value) {
    container.querySelectorAll('button[data-value]').forEach((b) => {
      const on = b.dataset.value === value;
      b.classList.toggle('active', on);
      b.setAttribute('aria-checked', String(on));
    });
  }
  function bindSeg(container, onChange) {
    container.addEventListener('click', (e) => {
      const b = e.target.closest('button[data-value]');
      if (!b) return;
      setSeg(container, b.dataset.value);
      onChange(b.dataset.value);
    });
  }
  bindSeg($('fitSeg'), (v) => {
    state.fit = v;
    $('frameStage').dataset.fit = v;
  });
  /** El selector de calidad y el campo de KB (Opciones avanzadas) son el mismo ajuste. */
  function syncQuality(kb) {
    $('maxStickerKb').value = kb;
    setSeg($('qualitySeg'), String(kb));
    $('qualityNote').classList.toggle('hidden', !(kb > 500));
  }
  bindSeg($('qualitySeg'), (v) => {
    syncQuality(Number(v));
    postJson('/api/settings', { maxStickerKb: Number(v) }).then(
      ({ settings }) => applySettings(settings, { toCreator: false }),
      () => {} // se usa igualmente en este sticker; solo no queda recordado
    );
  });
  $('maxStickerKb').addEventListener('input', () => {
    const kb = Number($('maxStickerKb').value) || 500;
    setSeg($('qualitySeg'), String(kb));
    $('qualityNote').classList.toggle('hidden', !(kb > 500));
  });
  bindSeg($('syncSeg'), (v) => {
    state.sync = v;
  });

  // =========================================================================
  // Recortador (línea de tiempo con asas arrastrables)
  // =========================================================================
  function createTrimmer(root) {
    const q = (k) => root.querySelector(`[data-trim="${k}"]`);
    const startIn = q('start');
    const durIn = q('duration');
    const track = q('track');
    const sel = q('sel');
    const head = q('head');
    const summary = q('summary');
    const timeline = q('timeline');
    const actions = q('media-actions');
    // Forma de onda en canvas: solo se dibuja la parte visible, así el zoom no pierde detalle
    const wave = el('canvas', { className: 'tl-wave', 'aria-hidden': 'true' });
    track.prepend(wave);
    const ruler = el('div', { className: 'tl-ruler', 'aria-hidden': 'true' });
    const zoomLevel = el('span', { className: 'tl-zoom-level' });
    const zoomBtn = (key, label, onclick) =>
      el('button', { type: 'button', className: 'btn btn-ghost btn-sm tl-zoom-btn', 'data-i18n-attr': `title:${key}`, title: t(key), onclick }, label);
    timeline.append(
      ruler,
      el(
        'div',
        { className: 'tl-zoom' },
        el('span', { className: 'tl-hint', 'data-i18n': 'trim.zoomHint' }, t('trim.zoomHint')),
        el(
          'div',
          { className: 'tl-zoom-ctl' },
          zoomBtn('trim.zoomOut', '−', () => zoomBy(1.6)),
          zoomLevel,
          zoomBtn('trim.zoomIn', '+', () => zoomBy(1 / 1.6)),
          el('button', { type: 'button', className: 'btn btn-ghost btn-sm tl-zoom-btn', 'data-i18n': 'trim.zoomFit', onclick: () => setView(0, total) }, t('trim.zoomFit'))
        )
      )
    );
    let waveLevels = null;

    /** Guarda la forma de onda del archivo completo; se pinta detrás de la selección. */
    function setWave(levels) {
      const list = Array.isArray(levels) && levels.length ? levels : null;
      if (list === waveLevels) return;
      waveLevels = list;
      track.classList.toggle('has-wave', Boolean(list));
      render(false);
    }

    let total = 0;
    let start = 0;
    let len = DEFAULT_SECONDS;
    let media = null;
    let raf = 0;
    let drag = null;

    // Zoom: ventana visible [viewFrom, viewFrom + span()] dentro del archivo
    const MIN_VIEW_SECONDS = 0.5;
    let viewFrom = 0;
    let viewSpan = 0; // 0 = todo el archivo
    const span = () => (viewSpan > 0 && viewSpan < total ? viewSpan : total);
    const pct = (sec) => ((sec - viewFrom) / span()) * 100;

    function setView(from, nextSpan) {
      if (!(total > 0)) return;
      const s = Math.max(Math.min(MIN_VIEW_SECONDS, total), Math.min(total, nextSpan));
      viewSpan = s >= total ? 0 : s;
      viewFrom = viewSpan ? Math.max(0, Math.min(total - viewSpan, from)) : 0;
      render(false);
      updateHead();
    }

    /** Zoom con los botones: se ancla en el inicio del tramo si se ve, si no en el centro. */
    function zoomBy(factor) {
      const s = span();
      const anchor = start >= viewFrom && start <= viewFrom + s ? start : viewFrom + s / 2;
      const next = s * factor;
      setView(anchor - ((anchor - viewFrom) / s) * next, next);
    }

    function drawWave() {
      const w = wave.clientWidth;
      const h = wave.clientHeight;
      if (!w || !h) return;
      const dpr = window.devicePixelRatio || 1;
      if (wave.width !== Math.round(w * dpr) || wave.height !== Math.round(h * dpr)) {
        wave.width = Math.round(w * dpr);
        wave.height = Math.round(h * dpr);
      }
      const ctx = wave.getContext('2d');
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, w, h);
      if (!waveLevels || !(total > 0)) return;
      const css = getComputedStyle(track);
      const colors = { in: css.getPropertyValue('--ink').trim(), out: css.getPropertyValue('--ink-3').trim() };
      const n = waveLevels.length;
      const perBar = total / n;
      const slot = 3; // 2 px de barra + 1 px de hueco
      const s = span();
      for (let x = 0; x + slot <= w + 0.5; x += slot) {
        const t0 = viewFrom + (x / w) * s;
        const t1 = viewFrom + ((x + slot) / w) * s;
        const i0 = Math.min(n - 1, Math.floor(t0 / perBar));
        const i1 = Math.min(n, Math.max(i0 + 1, Math.ceil(t1 / perBar)));
        let v = 0;
        for (let i = i0; i < i1; i++) v = Math.max(v, Number(waveLevels[i]) || 0);
        const bh = Math.max(0.06, Math.min(1, v / 100)) * h;
        const mid = (t0 + t1) / 2;
        const inside = mid >= start && mid <= start + len;
        ctx.globalAlpha = inside ? 0.8 : 0.45;
        ctx.fillStyle = inside ? colors.in : colors.out;
        ctx.fillRect(x, (h - bh) / 2, slot - 1, bh);
      }
      ctx.globalAlpha = 1;
    }

    const RULER_STEPS = [0.1, 0.2, 0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 1800, 3600];
    let rulerKey = '';
    function fmtTick(sec, step) {
      const dec = step < 1 ? 1 : 0;
      if (total < 60) return `${sec.toFixed(dec)}${NBSP}s`;
      const m = Math.floor(sec / 60 + 1e-9);
      return `${m}:${(sec - m * 60).toFixed(dec).padStart(dec ? 4 : 2, '0')}`;
    }
    function drawRuler() {
      const w = track.clientWidth;
      const s = span();
      const key = `${viewFrom}|${s}|${w}|${total}`;
      if (!w || key === rulerKey) return;
      rulerKey = key;
      const fit = Math.max(2, Math.floor(w / 72));
      const step = RULER_STEPS.find((x) => s / x <= fit) ?? RULER_STEPS[RULER_STEPS.length - 1];
      const first = Math.ceil(viewFrom / step - 1e-9);
      const ticks = [];
      for (let i = first; i * step <= viewFrom + s + 1e-9; i++) {
        const p = pct(i * step);
        ticks.push(el('span', { className: p < 4 ? 'l' : p > 96 ? 'r' : null, style: `left:${p}%` }, fmtTick(i * step, step)));
      }
      ruler.replaceChildren(...ticks);
      const z = total / s;
      zoomLevel.textContent = `${z < 10 ? round1(z) : Math.round(z)}×`;
    }

    if ('ResizeObserver' in window) {
      new ResizeObserver(() => {
        rulerKey = '';
        if (total > 0) render(false);
      }).observe(track);
    }
    // Al cambiar de tema claro/oscuro hay que repintar el canvas con los colores nuevos
    new MutationObserver(() => total > 0 && drawWave()).observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['data-theme']
    });

    function clamp() {
      start = Math.max(0, Number(start) || 0);
      len = Math.max(MIN_SECONDS, Math.min(MAX_SECONDS, Number(len) || DEFAULT_SECONDS));
      if (total > 0) {
        start = Math.min(start, Math.max(0, total - MIN_SECONDS));
        len = Math.min(len, Math.max(MIN_SECONDS, total - start));
      }
    }

    function render(syncInputs = true) {
      clamp();
      if (syncInputs) {
        startIn.value = String(round1(start));
        durIn.value = String(round1(len));
      }
      timeline.classList.toggle('hidden', !(total > 0));
      if (total > 0) {
        // Solo la parte del tramo que cae dentro de la vista; los bordes cortados se marcan
        const viewEnd = viewFrom + span();
        const a = Math.max(start, viewFrom);
        const b = Math.min(start + len, viewEnd);
        sel.classList.toggle('hidden', b <= a);
        sel.classList.toggle('cut-l', start < viewFrom - 1e-6);
        sel.classList.toggle('cut-r', start + len > viewEnd + 1e-6);
        sel.style.left = `${pct(a)}%`;
        sel.style.width = `${Math.max(0, pct(b) - pct(a))}%`;
        drawWave();
        drawRuler();
        summary.textContent = `${fmtSec(start)} → ${fmtSec(start + len)} · ${fmtSec(len)}`;
      } else {
        summary.textContent = t('trim.length', { len: fmtSec(len) });
      }
      if (total > 0 && len >= MAX_SECONDS - 0.05 && total > MAX_SECONDS) {
        summary.textContent += t('trim.max');
      }
    }

    function updateHead() {
      if (!media || !(total > 0)) {
        head.classList.add('hidden');
        return;
      }
      const now = media.currentTime;
      // Con zoom, la vista sigue al cabezal mientras suena
      if (viewSpan && !media.paused && (now < viewFrom || now > viewFrom + viewSpan)) {
        viewFrom = Math.max(0, Math.min(total - viewSpan, now - viewSpan * 0.1));
        render(false);
      }
      const p = pct(now);
      head.classList.toggle('hidden', p < 0 || p > 100);
      head.style.left = `${Math.min(100, Math.max(0, p))}%`;
    }

    /**
     * La reproducción nunca sale del tramo elegido: así se oye exactamente lo que tendrá el sticker.
     * Al llegar al final se para y vuelve al inicio, listo para escucharlo otra vez.
     */
    function keepInsideWindow() {
      if (!media || media.paused || !(total > 0)) return;
      const now = media.currentTime;
      if (now >= start + len - 0.02) {
        media.pause();
        seek(start);
      } else if (now < start - 0.25) {
        seek(start); // la selección se ha movido por delante de la reproducción
      }
    }

    function loop() {
      keepInsideWindow();
      updateHead();
      if (media && !media.paused) raf = requestAnimationFrame(loop);
    }

    const onPlay = () => {
      // Si se da al play fuera del tramo (o justo al final), empezar desde su inicio
      if (total > 0) {
        clamp();
        const now = media.currentTime;
        if (now < start - 0.05 || now >= start + len - 0.05) seek(start);
      }
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(loop);
    };
    const onPause = () => {
      cancelAnimationFrame(raf);
      updateHead();
    };
    const onSeek = () => updateHead();
    // `timeupdate` sigue llegando aunque la pestaña esté en segundo plano (requestAnimationFrame no)
    const onTime = () => {
      keepInsideWindow();
      updateHead();
    };

    function setMedia(m) {
      if (media) {
        media.removeEventListener('play', onPlay);
        media.removeEventListener('pause', onPause);
        media.removeEventListener('seeked', onSeek);
        media.removeEventListener('timeupdate', onTime);
      }
      media = m;
      actions.classList.toggle('hidden', !m);
      if (m) {
        m.addEventListener('play', onPlay);
        m.addEventListener('pause', onPause);
        m.addEventListener('seeked', onSeek);
        m.addEventListener('timeupdate', onTime);
      }
      updateHead();
    }

    function setTotal(seconds) {
      total = Number.isFinite(seconds) && seconds > 0 ? seconds : 0;
      viewFrom = 0;
      viewSpan = 0;
      rulerKey = '';
      start = 0;
      len = total > 0 ? Math.min(DEFAULT_SECONDS, total) : DEFAULT_SECONDS;
      render();
      updateHead();
    }

    function seek(sec) {
      if (!media) return;
      try {
        media.currentTime = Math.max(0, Math.min(total || sec, sec));
      } catch {
        // medio aún no listo
      }
    }

    const timeAt = (clientX) => {
      const r = track.getBoundingClientRect();
      return viewFrom + Math.min(1, Math.max(0, (clientX - r.left) / r.width)) * span();
    };
    // Al arrastrar se encaja en décimas de segundo: lo que se ve es exactamente lo que se recorta
    const snapAt = (clientX) => Math.min(total, round1(timeAt(clientX)));

    // Rueda sobre la línea: zoom centrado en el ratón. Mayús + rueda (o scroll horizontal): desplazar
    track.addEventListener(
      'wheel',
      (e) => {
        if (!(total > 0)) return;
        const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? track.clientWidth : 1;
        const sideways = e.shiftKey || Math.abs(e.deltaX) > Math.abs(e.deltaY);
        if (sideways) {
          if (!viewSpan) return;
          e.preventDefault();
          const dx = (e.shiftKey && !e.deltaX ? e.deltaY : e.deltaX) * unit;
          setView(viewFrom + (dx / track.clientWidth) * viewSpan, viewSpan);
          return;
        }
        const dy = e.deltaY * unit;
        if (dy > 0 && !viewSpan) return; // sin zoom, alejar deja hacer scroll a la página
        e.preventDefault();
        const s = span();
        const at = timeAt(e.clientX);
        const next = s * Math.exp(Math.max(-250, Math.min(250, dy)) * 0.0025);
        setView(at - ((at - viewFrom) / s) * next, next);
      },
      { passive: false }
    );

    track.addEventListener('pointerdown', (e) => {
      if (!(total > 0)) return;
      const at = snapAt(e.clientX);
      const handle = e.target.closest('.tl-handle');
      if (handle) drag = { type: handle.dataset.handle };
      else if (e.target.closest('.tl-sel')) drag = { type: 'move', offset: at - start };
      else {
        // Clic fuera de la selección: mover el tramo para que empiece ahí
        start = Math.min(at, Math.max(0, total - len));
        render();
        seek(start);
        return;
      }
      track.setPointerCapture(e.pointerId);
      e.preventDefault();
    });
    track.addEventListener('pointermove', (e) => {
      if (!drag) return;
      const at = snapAt(e.clientX);
      if (drag.type === 'start') {
        const end = start + len;
        const next = Math.max(Math.max(0, end - MAX_SECONDS), Math.min(at, end - MIN_SECONDS));
        len = end - next;
        start = next;
        render();
        seek(start);
      } else if (drag.type === 'end') {
        len = Math.max(MIN_SECONDS, Math.min(MAX_SECONDS, at - start));
        render();
        seek(start + len);
      } else {
        start = Math.max(0, Math.min(total - len, at - drag.offset));
        render();
        seek(start);
      }
    });
    const endDrag = () => {
      drag = null;
    };
    track.addEventListener('pointerup', endDrag);
    track.addEventListener('pointercancel', endDrag);

    startIn.addEventListener('input', () => {
      const v = Number(startIn.value);
      if (Number.isFinite(v)) {
        start = v;
        render(false);
      }
    });
    durIn.addEventListener('input', () => {
      const v = Number(durIn.value);
      if (Number.isFinite(v) && v > 0) {
        len = v;
        render(false);
      }
    });
    startIn.addEventListener('change', () => {
      render();
      // Con zoom, si el inicio escrito queda fuera de la vista, llevar la vista hasta él
      if (viewSpan && (start < viewFrom || start > viewFrom + viewSpan)) setView(start - viewSpan * 0.2, viewSpan);
    });
    durIn.addEventListener('change', () => render());

    q('mark-start').addEventListener('click', () => {
      if (!media) return;
      const end = start + len;
      start = media.currentTime;
      len = end - start >= MIN_SECONDS ? end - start : len;
      render();
    });
    q('mark-end').addEventListener('click', () => {
      if (!media) return;
      const end = media.currentTime;
      if (end - start < MIN_SECONDS) {
        toast(t('trim.endBeforeStart'), 'err');
        return;
      }
      len = end - start;
      render();
    });
    q('play').addEventListener('click', () => {
      if (!media) return;
      clamp();
      seek(start);
      media.play().catch((err) => toast(t('play.failed', { msg: err.message }), 'err'));
    });

    render();
    return {
      setMedia,
      setTotal,
      setWave,
      refresh: () => render(),
      get value() {
        clamp();
        return { start: round1(start), duration: round1(len) };
      },
      get hasTimeline() {
        return total > 0;
      }
    };
  }

  const visualTrimmer = createTrimmer($('visualTrim'));
  const audioTrimmer = createTrimmer($('audioTrim'));

  // =========================================================================
  // Modos del creador
  // =========================================================================
  const MODES = {
    video: { label: 'visual.label.video', hint: 'visual.hint.video', help: 'mode.help.video', accept: 'video/*' },
    'image-audio': { label: 'visual.label.image', hint: 'visual.hint.image', help: 'mode.help.imageAudio', accept: 'image/*' },
    'anim-audio': { label: 'visual.label.anim', hint: 'visual.hint.anim', help: 'mode.help.animAudio', accept: 'video/*,image/gif,image/webp' }
  };

  function visualIsAnimated() {
    const v = state.visual;
    if (!v.file) return false;
    if (v.probe) return !v.probe.isStaticImage && v.probe.duration > 0;
    return !v.isImage || /gif|webp/i.test(v.file.type);
  }

  function setMode(mode) {
    const def = MODES[mode];
    if (!def) return;
    state.mode = mode;
    document.querySelectorAll('.mode-opt').forEach((opt) => {
      const on = opt.dataset.mode === mode;
      opt.classList.toggle('active', on);
      opt.setAttribute('aria-checked', String(on));
    });
    $('modeHelp').textContent = t(def.help);
    $('visualLabel').textContent = t(def.label);
    $('visualHint').textContent = t(def.hint);
    $('visualInput').accept = def.accept;
    $('srcVideo').muted = mode !== 'video';
    if (mode === 'video') stopRecording();
    updateCreatorVisibility();
  }

  document.querySelectorAll('.mode-opt').forEach((opt) => {
    opt.addEventListener('click', () => setMode(opt.dataset.mode));
  });

  function updateCreatorVisibility() {
    const usesAudio = state.mode !== 'video';
    $('audioBlock').classList.toggle('hidden', !usesAudio);
    const showSync = usesAudio && (state.visual.file ? visualIsAnimated() : state.mode === 'anim-audio');
    $('syncBlock').classList.toggle('hidden', !showSync);
    $('visualTrim').classList.toggle('hidden', !(state.visual.file && visualIsAnimated()));
    const audioReady = Boolean(state.audio.file && state.audio.probe?.hasAudio);
    $('audioTrim').classList.toggle('hidden', !audioReady);
    // El sonido del video solo se usa (y por tanto solo se dibuja) en el modo «Video con sonido»
    visualTrimmer.setWave(state.mode === 'video' ? state.visual.probe?.waveform : null);
    audioTrimmer.setWave(state.audio.probe?.waveform);
    checkCompatibility();
  }

  function checkCompatibility() {
    const v = state.visual;
    const notice = $('visualNotice');
    if (!v.file || !v.probe) {
      if (!v.file) hideNotice(notice);
      return;
    }
    if (v.file.size > MAX_UPLOAD_BYTES) {
      showNotice(notice, { type: 'error', text: t('notice.tooBig', { size: fmtSize(v.file.size) }) });
      return;
    }
    if (state.mode === 'video' && v.probe.isStaticImage) {
      showNotice(notice, {
        type: 'warn',
        text: t('notice.still'),
        action: { label: t('notice.stillAction'), onClick: () => setMode('image-audio') }
      });
    } else if (state.mode === 'video' && !v.probe.hasAudio) {
      showNotice(notice, {
        type: 'warn',
        text: t('notice.noSound'),
        action: { label: t('notice.noSoundAction'), onClick: () => setMode('anim-audio') }
      });
    } else {
      hideNotice(notice);
    }
  }

  // =========================================================================
  // Carga de archivos
  // =========================================================================
  async function probeFile(file) {
    const fd = new FormData();
    fd.append('file', file);
    const { info } = await api('/api/media/probe', { method: 'POST', body: fd });
    return info;
  }

  function describeProbe(info, file) {
    const parts = [];
    if (info.video?.width) parts.push(`${info.video.width}×${info.video.height}`);
    if (info.isStaticImage) parts.push(t('probe.still'));
    else if (info.duration > 0) parts.push(fmtSec(info.duration));
    if (!info.isStaticImage) parts.push(info.hasAudio ? t('probe.withSound') : t('probe.noSound'));
    parts.push(fmtSize(file.size));
    return parts.join(' · ');
  }

  function renderVisualMeta() {
    const v = state.visual;
    if (!v.file) return;
    if (v.probe) $('visualMeta').textContent = describeProbe(v.probe, v.file);
    else if (v.failed) $('visualMeta').textContent = `${fmtSize(v.file.size)} · ${t('file.cantAnalyze')}`;
    else $('visualMeta').textContent = `${fmtSize(v.file.size)} · ${t('file.analyzing')}`;
  }

  function renderAudioMeta() {
    const a = state.audio;
    if (!a.file) return;
    const info = a.probe;
    if (info && !info.hasAudio) {
      $('audioMeta').textContent = `${fmtSize(a.file.size)} · ${t('audio.noTrack')}`;
    } else if (info) {
      const dur = info.audio?.duration || info.duration || 0;
      const codec = (info.audio?.codec || 'audio').toUpperCase();
      $('audioMeta').textContent = `${codec} · ${dur > 0 ? fmtSec(dur) : t('audio.unknownLength')} · ${fmtSize(a.file.size)}`;
    } else if (a.failed) {
      $('audioMeta').textContent = `${fmtSize(a.file.size)} · ${t('file.cantAnalyze')}`;
    } else {
      $('audioMeta').textContent = `${fmtSize(a.file.size)} · ${t('file.analyzing')}`;
    }
  }

  async function loadVisual(file) {
    if (!file) return;
    if (state.visual.url) URL.revokeObjectURL(state.visual.url);
    const isImage = (file.type || '').startsWith('image/') || /\.(png|jpe?g|webp|gif|bmp|avif|heic)$/i.test(file.name || '');
    const url = URL.createObjectURL(file);
    state.visual = { file, url, probe: null, isImage, probing: true, failed: false };

    $('visualDrop').classList.add('is-loaded');
    $('visualEmpty').classList.add('hidden');
    $('visualLoaded').classList.remove('hidden');
    $('visualFileName').textContent = file.name || 'file';
    $('visualFileIcon').setAttribute('href', isImage ? '#i-image' : '#i-film');
    renderVisualMeta();
    hideNotice($('buildError'));

    const vid = $('srcVideo');
    const img = $('srcImage');
    if (isImage) {
      vid.pause();
      vid.removeAttribute('src');
      vid.load();
      vid.classList.add('hidden');
      img.src = url;
      img.classList.remove('hidden');
      visualTrimmer.setMedia(null);
    } else {
      img.removeAttribute('src');
      img.classList.add('hidden');
      vid.src = url;
      vid.muted = state.mode !== 'video';
      vid.classList.remove('hidden');
      visualTrimmer.setMedia(vid);
    }

    if (state.titleAuto || !$('stickerTitle').value.trim()) {
      $('stickerTitle').value = baseName(file.name);
      state.titleAuto = true;
    }
    visualTrimmer.setTotal(0);
    updateCreatorVisibility();

    try {
      const info = await probeFile(file);
      if (state.visual.file !== file) return; // se cambió mientras se analizaba
      state.visual.probe = info;
      renderVisualMeta();
      visualTrimmer.setTotal(!info.isStaticImage && info.duration > 0 ? info.duration : 0);
    } catch (err) {
      if (state.visual.file !== file) return;
      state.visual.failed = true;
      renderVisualMeta();
      showNotice($('visualNotice'), { type: 'error', text: err.message });
    } finally {
      if (state.visual.file === file) {
        state.visual.probing = false;
        updateCreatorVisibility();
      }
    }
  }

  function clearVisual() {
    if (state.visual.url) URL.revokeObjectURL(state.visual.url);
    state.visual = { file: null, url: null, probe: null, isImage: false, probing: false, failed: false };
    const vid = $('srcVideo');
    vid.pause();
    vid.removeAttribute('src');
    vid.load();
    $('srcImage').removeAttribute('src');
    $('visualInput').value = '';
    $('visualDrop').classList.remove('is-loaded');
    $('visualEmpty').classList.remove('hidden');
    $('visualLoaded').classList.add('hidden');
    visualTrimmer.setMedia(null);
    visualTrimmer.setTotal(0);
    if (state.titleAuto) $('stickerTitle').value = '';
    hideNotice($('visualNotice'));
    updateCreatorVisibility();
  }

  async function loadAudio(file) {
    if (!file) return;
    if (state.audio.url) URL.revokeObjectURL(state.audio.url);
    const url = URL.createObjectURL(file);
    state.audio = { file, url, probe: null, probing: true, failed: false };

    $('audioDrop').classList.add('is-loaded');
    $('audioEmpty').classList.add('hidden');
    $('audioLoaded').classList.remove('hidden');
    $('srcAudio').src = url;
    $('audioFileName').textContent = file.name || 'audio';
    renderAudioMeta();
    hideNotice($('audioNotice'));
    hideNotice($('buildError'));
    audioTrimmer.setMedia($('srcAudio'));
    audioTrimmer.setTotal(0);
    updateCreatorVisibility();

    try {
      const info = await probeFile(file);
      if (state.audio.file !== file) return;
      state.audio.probe = info;
      renderAudioMeta();
      if (!info.hasAudio) {
        showNotice($('audioNotice'), { type: 'error', text: t('audio.noSound') });
        return;
      }
      audioTrimmer.setTotal(info.audio?.duration || info.duration || 0);
    } catch (err) {
      if (state.audio.file !== file) return;
      state.audio.failed = true;
      renderAudioMeta();
      showNotice($('audioNotice'), { type: 'error', text: err.message });
    } finally {
      if (state.audio.file === file) {
        state.audio.probing = false;
        updateCreatorVisibility();
      }
    }
  }

  function clearAudio() {
    if (state.audio.url) URL.revokeObjectURL(state.audio.url);
    state.audio = { file: null, url: null, probe: null, probing: false, failed: false };
    const a = $('srcAudio');
    a.pause();
    a.removeAttribute('src');
    a.load();
    $('audioInput').value = '';
    $('audioDrop').classList.remove('is-loaded');
    $('audioEmpty').classList.remove('hidden');
    $('audioLoaded').classList.add('hidden');
    audioTrimmer.setMedia(null);
    audioTrimmer.setTotal(0);
    hideNotice($('audioNotice'));
    updateCreatorVisibility();
  }

  function bindDropzone(zone, input, onFile) {
    const openPicker = () => input.click();
    zone.addEventListener('click', (e) => {
      if (zone.classList.contains('is-loaded')) return;
      if (e.target.closest('button, video, audio, input, a')) return;
      openPicker();
    });
    zone.addEventListener('keydown', (e) => {
      if (e.target !== zone || zone.classList.contains('is-loaded')) return;
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        openPicker();
      }
    });
    input.addEventListener('change', () => {
      const file = input.files?.[0];
      if (file) void onFile(file);
      input.value = '';
    });
    zone.addEventListener('dragover', (e) => {
      e.preventDefault();
      zone.classList.add('dragover');
    });
    zone.addEventListener('dragleave', (e) => {
      if (!zone.contains(e.relatedTarget)) zone.classList.remove('dragover');
    });
    zone.addEventListener('drop', (e) => {
      e.preventDefault();
      e.stopPropagation();
      zone.classList.remove('dragover');
      hideDropOverlay();
      const file = e.dataTransfer?.files?.[0];
      if (file) void onFile(file);
    });
  }

  bindDropzone($('visualDrop'), $('visualInput'), (file) => routeFile(file, 'visual'));
  bindDropzone($('audioDrop'), $('audioInput'), (file) => loadAudio(file));
  $('btnChangeVisual').addEventListener('click', () => $('visualInput').click());
  $('btnClearVisual').addEventListener('click', clearVisual);
  $('btnChangeAudio').addEventListener('click', () => $('audioInput').click());
  $('btnClearAudio').addEventListener('click', clearAudio);
  $('stickerTitle').addEventListener('input', () => {
    state.titleAuto = !$('stickerTitle').value.trim();
  });

  function classifyFile(file) {
    const type = file.type || '';
    const name = file.name || '';
    if (type.startsWith('audio/') || /\.(mp3|wav|ogg|oga|opus|m4a|aac|flac|weba|wma)$/i.test(name)) return 'audio';
    if (type === 'image/gif' || /\.gif$/i.test(name)) return 'gif';
    if (type.startsWith('image/') || /\.(png|jpe?g|webp|bmp|avif|heic)$/i.test(name)) return 'image';
    if (type.startsWith('video/') || /\.(mp4|mov|webm|mkv|avi|m4v|3gp)$/i.test(name)) return 'video';
    return 'unknown';
  }

  /** Decide dónde va un archivo pegado o soltado y ajusta el modo si hace falta. */
  function routeFile(file, preferred = null) {
    const kind = classifyFile(file);
    if (kind === 'audio' && preferred !== 'visual') {
      if (state.mode === 'video') {
        setMode(state.visual.file && visualIsAnimated() ? 'anim-audio' : 'image-audio');
      }
      void loadAudio(file);
      return;
    }
    if (kind === 'image') {
      if (state.mode === 'video') setMode('image-audio');
    } else if (kind === 'gif') {
      if (state.mode !== 'anim-audio') setMode('anim-audio');
    } else if (kind === 'video') {
      if (state.mode === 'image-audio') setMode('anim-audio');
    } else if (kind === 'audio') {
      toast(t('route.audioHere'), 'err');
      return;
    }
    void loadVisual(file);
  }

  // Pegar con Ctrl+V
  window.addEventListener('paste', (e) => {
    if (e.target.closest?.('input, textarea')) return;
    const item = [...(e.clipboardData?.items || [])].find((it) => it.kind === 'file');
    const file = item?.getAsFile();
    if (file) {
      e.preventDefault();
      routeFile(file);
      return;
    }
    // Un enlace de video pegado en cualquier parte abre la herramienta con él
    const text = e.clipboardData?.getData('text') || '';
    if (YT_LINK.test(text.trim())) {
      e.preventDefault();
      $('ytTool').open = true;
      $('ytUrl').value = text.trim();
      $('ytUrl').focus();
    }
  });

  // Arrastrar a cualquier parte de la ventana
  let dragDepth = 0;
  const hasFiles = (e) => [...(e.dataTransfer?.types || [])].includes('Files');
  function hideDropOverlay() {
    dragDepth = 0;
    document.body.classList.remove('dragging');
    $('dropOverlay').classList.add('hidden');
  }
  window.addEventListener('dragenter', (e) => {
    if (!hasFiles(e)) return;
    dragDepth++;
    document.body.classList.add('dragging');
    $('dropOverlay').classList.remove('hidden');
  });
  window.addEventListener('dragleave', (e) => {
    if (!hasFiles(e)) return;
    dragDepth = Math.max(0, dragDepth - 1);
    if (dragDepth === 0) hideDropOverlay();
  });
  window.addEventListener('dragover', (e) => {
    if (hasFiles(e)) e.preventDefault();
  });
  window.addEventListener('drop', (e) => {
    if (!hasFiles(e)) return;
    e.preventDefault();
    hideDropOverlay();
    const file = e.dataTransfer.files?.[0];
    if (file) routeFile(file);
  });

  // =========================================================================
  // Grabación con micrófono
  // =========================================================================
  async function startRecording() {
    if (state.rec) return;
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
      toast(t('rec.unsupported'), 'err');
      return;
    }
    let stream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    } catch (err) {
      toast(t('rec.denied', { msg: err.message }), 'err');
      return;
    }
    const mimeType = ['audio/webm;codecs=opus', 'audio/ogg;codecs=opus', 'audio/webm'].find((m) => MediaRecorder.isTypeSupported(m)) || '';
    const recorder = mimeType ? new MediaRecorder(stream, { mimeType }) : new MediaRecorder(stream);
    const chunks = [];
    const startedAt = Date.now();

    // Medidor de nivel
    let audioCtx = null;
    let analyser = null;
    try {
      audioCtx = new AudioContext();
      analyser = audioCtx.createAnalyser();
      analyser.fftSize = 512;
      audioCtx.createMediaStreamSource(stream).connect(analyser);
    } catch {
      analyser = null;
    }
    const samples = new Uint8Array(512);

    const rec = { recorder, stream, audioCtx, timer: 0, raf: 0 };
    state.rec = rec;

    recorder.ondataavailable = (ev) => {
      if (ev.data?.size > 0) chunks.push(ev.data);
    };
    recorder.onstop = () => {
      clearInterval(rec.timer);
      cancelAnimationFrame(rec.raf);
      stream.getTracks().forEach((tr) => tr.stop());
      audioCtx?.close().catch(() => {});
      state.rec = null;
      $('recorder').classList.add('hidden');
      $('btnRecord').disabled = false;
      const type = recorder.mimeType || 'audio/webm';
      const blob = new Blob(chunks, { type });
      if (blob.size < 200) {
        toast(t('rec.empty'), 'err');
        return;
      }
      const ext = type.includes('ogg') ? 'ogg' : 'webm';
      const stamp = new Date().toLocaleTimeString(I18N.locale, { hour12: false }).replace(/:/g, '-');
      void loadAudio(new File([blob], `${t('rec.file')}-${stamp}.${ext}`, { type }));
      toast(t('rec.ready'));
    };

    recorder.start(200);
    $('btnRecord').disabled = true;
    $('recorder').classList.remove('hidden');
    $('recTime').textContent = fmtSec(0);
    rec.timer = setInterval(() => {
      const sec = (Date.now() - startedAt) / 1000;
      $('recTime').textContent = fmtSec(sec);
      if (sec >= MAX_SECONDS) stopRecording();
    }, 100);
    const meter = () => {
      if (analyser) {
        analyser.getByteTimeDomainData(samples);
        let peak = 0;
        for (const v of samples) peak = Math.max(peak, Math.abs(v - 128));
        $('recLevel').style.width = `${Math.min(100, (peak / 128) * 160)}%`;
      }
      rec.raf = requestAnimationFrame(meter);
    };
    meter();
  }

  function stopRecording() {
    if (state.rec?.recorder && state.rec.recorder.state !== 'inactive') {
      state.rec.recorder.stop();
    }
  }

  $('btnRecord').addEventListener('click', () => void startRecording());
  $('btnStopRecord').addEventListener('click', stopRecording);

  function renderVolume() {
    $('volumeOut').textContent = fmtPct(Math.round(Number($('volume').value) * 100));
  }
  $('volume').addEventListener('input', renderVolume);

  // =========================================================================
  // Herramienta: descargar de YouTube, TikTok o Instagram (MP4 / MP3)
  // =========================================================================
  const YT_LINK = /^https?:\/\/((www\.|m\.|music\.)?(youtube\.com|youtu\.be)|(www\.|vm\.|vt\.)?tiktok\.com|(www\.)?instagram\.com)\/\S+$/i;
  let ytSaveUrl = null;

  function setYtProgress(pct, label) {
    $('ytFill').style.transform = `scaleX(${Math.max(2, Math.min(100, pct)) / 100})`;
    $('ytStage').textContent = label;
  }

  async function downloadYoutube(format) {
    if (state.yt) return;
    const url = $('ytUrl').value.trim();
    hideNotice($('ytResult'));
    if (!YT_LINK.test(url)) {
      showNotice($('ytResult'), { type: 'error', text: t('yt.badUrl') });
      $('ytUrl').focus();
      return;
    }
    const button = format === 'mp3' ? $('btnYtMp3') : $('btnYtMp4');
    state.yt = { id: randomId() };
    setBusy(button, true, t('yt.starting'));
    $('btnYtMp3').disabled = true;
    $('btnYtMp4').disabled = true;
    $('ytProgress').classList.remove('hidden');
    setYtProgress(2, t('yt.starting'));
    try {
      const res = await fetch('/api/download', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url, format, start: $('ytStart').value, end: $('ytEnd').value, progressId: state.yt.id })
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        if (res.status === 501) $('ytMissing').classList.remove('hidden');
        throw new Error(data.error || t('http.error', { status: res.status }));
      }
      $('ytMissing').classList.add('hidden');
      const blob = await res.blob();
      const name = decodeURIComponent(res.headers.get('X-File-Name') || `video.${format}`);
      const file = new File([blob], name, { type: format === 'mp3' ? 'audio/mpeg' : 'video/mp4' });

      if (ytSaveUrl) URL.revokeObjectURL(ytSaveUrl);
      ytSaveUrl = URL.createObjectURL(blob);
      showNotice($('ytResult'), { type: 'ok', text: t('yt.done', { name }) });
      $('ytResult').appendChild(
        el('a', { className: 'btn btn-soft btn-sm', href: ytSaveUrl, download: name }, icon('download'), t('yt.save'))
      );
      routeFile(file); // MP4 → animación, MP3 → audio (y cambia de modo si hace falta)
    } catch (err) {
      showNotice($('ytResult'), { type: 'error', text: err.message });
    } finally {
      state.yt = null;
      setBusy(button, false);
      $('btnYtMp3').disabled = false;
      $('btnYtMp4').disabled = false;
      $('ytProgress').classList.add('hidden');
    }
  }

  $('btnYtMp4').addEventListener('click', () => void downloadYoutube('mp4'));
  $('btnYtMp3').addEventListener('click', () => void downloadYoutube('mp3'));
  $('ytUrl').addEventListener('keydown', (e) => {
    if (e.key !== 'Enter') return;
    e.preventDefault();
    void downloadYoutube(state.mode === 'image-audio' ? 'mp3' : 'mp4');
  });

  // =========================================================================
  // Crear sticker
  // =========================================================================
  function validateBuild() {
    const v = state.visual;
    const a = state.audio;
    if (!state.ffmpegOk) return t('validate.ffmpeg');
    if (!v.file) return t('validate.noVisual');
    if (v.file.size > MAX_UPLOAD_BYTES) return t('validate.visualTooBig');
    if (v.probing) return t('validate.probing');
    if (state.rec) return t('validate.recording');
    if (state.mode === 'video') {
      if (v.probe?.isStaticImage) return t('validate.stillNeedsAudio');
      if (v.probe && !v.probe.hasAudio) return t('validate.videoNoSound');
    } else {
      if (!a.file) return t('validate.noAudio');
      if (a.file.size > MAX_UPLOAD_BYTES) return t('validate.audioTooBig');
      if (a.probing) return t('validate.audioProbing');
      if (a.probe && !a.probe.hasAudio) return t('validate.audioNoSound');
    }
    return null;
  }

  function setProgress(pct, label) {
    const ratio = Math.max(2, Math.min(100, pct)) / 100;
    $('buildFill').style.transform = `scaleX(${ratio})`;
    if (label) $('buildStage').textContent = label;
  }

  function stageLabel(p) {
    const key = `stage.${p.stage}`;
    const base = t(key);
    if (base === key) return p.label || '';
    return base + (p.attempt > 1 ? t('stage.attempt', { n: p.attempt }) : '');
  }

  function setBuilding(on) {
    const btn = $('btnBuild');
    if (on) {
      setBusy(btn, true, t('build.busy'));
      $('buildProgress').classList.remove('hidden');
      setProgress(3, t('build.uploading'));
      const started = Date.now();
      $('buildElapsed').textContent = '0 s';
      state.build.timer = setInterval(() => {
        $('buildElapsed').textContent = `${Math.round((Date.now() - started) / 1000)} s`;
      }, 500);
    } else {
      setBusy(btn, false);
      clearInterval(state.build?.timer);
      $('buildProgress').classList.add('hidden');
      state.build = null;
    }
  }

  $('buildForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    if (state.build) return;
    hideNotice($('buildError'));

    const problem = validateBuild();
    if (problem) {
      showNotice($('buildError'), { type: 'error', text: problem });
      return;
    }

    const progressId = randomId();
    state.build = { id: progressId, timer: 0 };
    setBuilding(true);

    const fd = new FormData();
    fd.append('visual', state.visual.file);
    if (state.mode !== 'video' && state.audio.file) fd.append('audio', state.audio.file);

    const opts = {
      progressId,
      title: $('stickerTitle').value.trim(),
      packName: $('packName').value.trim(),
      publisher: $('publisher').value.trim(),
      emoji: $('emoji').value.trim() || '🔊',
      fitMode: state.fit,
      volume: Number($('volume').value) || 1,
      stereo: $('stereo').checked,
      maxStickerKb: Number($('maxStickerKb').value) || 500
    };

    const animated = visualIsAnimated();
    const vt = visualTrimmer.value;
    if (state.mode === 'video') {
      if (animated) {
        opts.visualStartSec = vt.start;
        opts.visualDurationSec = vt.duration;
        opts.audioStartSec = vt.start;
        opts.audioDurationSec = vt.duration;
      }
      opts.syncMode = 'trim';
    } else {
      const at = audioTrimmer.value;
      opts.audioStartSec = at.start;
      opts.audioDurationSec = at.duration;
      if (animated) {
        opts.visualStartSec = vt.start;
        opts.visualDurationSec = vt.duration;
        opts.syncMode = state.sync;
      }
    }
    fd.append('options', JSON.stringify(opts));

    try {
      const { sticker } = await api('/api/stickers/build', { method: 'POST', body: fd });
      setProgress(100, t('build.done'));
      if (!state.library.some((i) => i.id === sticker.id)) state.library.unshift(sticker);
      renderLibrary();
      selectSticker(sticker, { scroll: true });
      toast(t('build.created'));
    } catch (err) {
      showNotice($('buildError'), { type: 'error', text: err.message });
      toast(err.message, 'err');
    } finally {
      setTimeout(() => setBuilding(false), 350);
    }
  });

  // =========================================================================
  // Vista previa
  // =========================================================================
  function renderWaveform(levels) {
    const container = $('waveform');
    const list = Array.isArray(levels) && levels.length ? levels : new Array(64).fill(18);
    container.replaceChildren(
      ...list.map((v) => el('div', { className: 'bar', style: `height:${Math.max(10, Math.min(100, Number(v) || 0))}%` }))
    );
  }

  function renderPreviewInfo() {
    const s = state.active;
    if (!s) return;
    $('previewTitle').textContent = s.title || s.id;
    $('previewTitle').title = s.title || s.id;
    $('previewDate').textContent = relTime(s.createdAt);
    $('previewClock').textContent = new Date(s.createdAt || Date.now()).toLocaleTimeString(I18N.locale, { hour: 'numeric', minute: '2-digit' });

    const v = s.visual || {};
    const a = s.audio || {};
    const frames = v.fps ? `${v.fps} fps` : v.frames === 1 || !v.frames ? t('spec.frame') : t('spec.frames', { n: v.frames });
    $('previewSpecs').textContent = [
      `${v.width || 512}×${v.height || 512}`,
      `WebP ${fmtKb(v.sizeBytes)}`,
      frames,
      `Opus ${a.kbps || 32} kbps ${a.channels === 2 ? t('spec.stereo') : t('spec.mono')}`,
      fmtSec(a.duration || a.seconds || 1),
      s.emojis?.join(' ') || s.emoji || '🔊'
    ].join(' · ');

    const checks = [];
    if (s.verified?.exifSoundSha256Match) {
      checks.push(el('span', { className: 'check check-ok', title: t('preview.linkedTitle') }, icon('check'), t('preview.linked')));
    }
    if (s.verified && s.verified.webpUnderBudget === false) {
      checks.push(el('span', { className: 'check check-warn', title: t('preview.overBudgetTitle') }, icon('alert'), t('preview.overBudget')));
    }
    $('previewChecks').replaceChildren(...checks);
  }

  function selectSticker(item, { scroll = false } = {}) {
    stopPreview();
    state.active = item || null;
    $('previewEmpty').classList.toggle('hidden', Boolean(item));
    $('previewActive').classList.toggle('hidden', !item);
    markSelectedCard();
    updateSendUI();
    if (!item) return;

    const v = item.createdAt || Date.now();
    $('previewImg').src = `/api/stickers/${item.id}/webp?v=${v}`;
    $('previewAudio').src = `/api/stickers/${item.id}/ogg?v=${v}`;
    $('dlWebp').href = `/api/stickers/${item.id}/webp?download=1`;
    $('dlOgg').href = `/api/stickers/${item.id}/ogg?download=1`;
    $('waveTime').textContent = fmtClock(item.audio?.duration || item.audio?.seconds || 0);
    renderWaveform(item.audio?.waveform);
    renderPreviewInfo();

    if (scroll && window.matchMedia('(max-width: 1020px)').matches) {
      $('previewCard').scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  }

  let previewRaf = 0;
  function previewLoop() {
    const audio = $('previewAudio');
    const bars = $('waveform').children;
    const ratio = audio.duration ? audio.currentTime / audio.duration : 0;
    const lit = Math.round(ratio * bars.length);
    for (let i = 0; i < bars.length; i++) bars[i].classList.toggle('on', i < lit);
    $('waveTime').textContent = fmtClock(audio.currentTime);
    if (!audio.paused) previewRaf = requestAnimationFrame(previewLoop);
  }

  function setPlayingUI(playing) {
    $('previewBubble').classList.toggle('playing', playing);
    $('previewPlayIcon').setAttribute('href', playing ? '#i-pause' : '#i-play');
    $('btnPlayIcon').setAttribute('href', playing ? '#i-pause' : '#i-play');
    const label = playing ? t('preview.stop') : t('preview.play');
    $('btnPlay').setAttribute('aria-label', label);
    $('previewBubble').setAttribute('aria-label', label);
  }

  function stopPreview() {
    const audio = $('previewAudio');
    if (!audio.paused) audio.pause();
    cancelAnimationFrame(previewRaf);
    setPlayingUI(false);
    for (const b of $('waveform').children) b.classList.remove('on');
    if (state.active) $('waveTime').textContent = fmtClock(state.active.audio?.duration || 0);
  }

  function togglePreview() {
    if (!state.active) return;
    const audio = $('previewAudio');
    if (!audio.paused) {
      stopPreview();
      audio.currentTime = 0;
      return;
    }
    // Reiniciar la animación a la vez que el audio
    $('previewImg').src = `/api/stickers/${state.active.id}/webp?v=${state.active.createdAt}&play=${Date.now()}`;
    audio.currentTime = 0;
    audio.play().catch((err) => toast(t('play.failed', { msg: err.message }), 'err'));
  }

  $('previewBubble').addEventListener('click', togglePreview);
  $('btnPlay').addEventListener('click', togglePreview);
  $('previewAudio').addEventListener('play', () => {
    setPlayingUI(true);
    cancelAnimationFrame(previewRaf);
    previewRaf = requestAnimationFrame(previewLoop);
  });
  $('previewAudio').addEventListener('pause', () => setPlayingUI(false));
  $('previewAudio').addEventListener('ended', stopPreview);

  // ---------- Editar y eliminar ----------
  $('btnEdit').addEventListener('click', () => {
    const s = state.active;
    if (!s) return;
    $('editName').value = s.title || '';
    $('editEmoji').value = (s.emojis || [s.emoji || '🔊']).join('');
    $('editPack').value = s.packName || '';
    $('editPublisher').value = s.publisher || '';
    openDialog($('editDialog'));
    $('editName').focus();
  });

  $('editForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const s = state.active;
    if (!s) return;
    const btn = $('btnSaveEdit');
    setBusy(btn, true, t('common.saving'));
    try {
      const { sticker } = await postJson(
        `/api/stickers/${s.id}`,
        {
          title: $('editName').value,
          emoji: $('editEmoji').value,
          packName: $('editPack').value,
          publisher: $('editPublisher').value
        },
        'PATCH'
      );
      state.library = state.library.map((i) => (i.id === sticker.id ? sticker : i));
      if (state.active?.id === sticker.id) {
        state.active = sticker;
        renderPreviewInfo();
      }
      renderLibrary();
      $('editDialog').close();
      toast(t('edit.done'));
    } catch (err) {
      toast(err.message, 'err');
    } finally {
      setBusy(btn, false);
    }
  });

  async function deleteSticker(item) {
    const ok = await confirmAction({
      title: t('delete.title'),
      text: t('delete.text', { name: item.title || item.id })
    });
    if (!ok) return;
    try {
      await api(`/api/stickers/${item.id}`, { method: 'DELETE' });
      const idx = state.library.findIndex((i) => i.id === item.id);
      state.library = state.library.filter((i) => i.id !== item.id);
      if (state.active?.id === item.id) {
        selectSticker(state.library[Math.min(idx, state.library.length - 1)] || null);
      }
      renderLibrary();
      toast(t('delete.done'));
    } catch (err) {
      toast(err.message, 'err');
    }
  }
  $('btnDelete').addEventListener('click', () => state.active && deleteSticker(state.active));

  // =========================================================================
  // Envío por WhatsApp
  // =========================================================================
  const targetLabel = (target) => (target.isSelf ? t('send.you') : target.name);

  function myName() {
    const me = state.wa.me || {};
    return me.name || (me.phone ? `+${me.phone}` : 'WhatsApp');
  }

  function updateSendUI() {
    const connected = state.wa.phase === 'open';
    const hasSticker = Boolean(state.active);
    $('sendOffline').classList.toggle('hidden', connected);
    $('sendOnline').classList.toggle('hidden', !connected);

    if (!state.sending) {
      $('btnSendSelf').disabled = !hasSticker;
      $('btnSendTarget').disabled = !hasSticker || !state.target;
      $('sendTargetLabel').textContent = state.target ? t('send.to', { name: targetLabel(state.target) }) : t('send.choose');
    }

    let sub = connected ? t('send.subOnline', { name: myName() }) : t('send.subOffline');
    if (connected && !hasSticker) sub += t('send.pickFirst');
    $('sendSub').textContent = sub;
  }

  async function sendTo(target, button) {
    if (!state.active) {
      toast(t('send.needSticker'), 'err');
      return;
    }
    const isSelf = target === 'self';
    const label = isSelf ? t('send.you') : targetLabel(state.target);
    state.sending = true;
    $('btnSendSelf').disabled = true;
    $('btnSendTarget').disabled = true;
    setBusy(button, true, t('send.sending'));
    showNotice($('sendStatus'), { type: 'info', text: t('send.uploading', { name: label }) });
    try {
      await postJson(`/api/stickers/${state.active.id}/send`, { target: isSelf ? 'self' : state.target.jid });
      showNotice($('sendStatus'), { type: 'ok', text: isSelf ? t('send.doneSelf') : t('send.done', { name: label }) });
      toast(t('send.toast', { name: label }));
    } catch (err) {
      showNotice($('sendStatus'), { type: 'error', text: err.message });
      toast(err.message, 'err');
    } finally {
      setBusy(button, false);
      state.sending = false;
      updateSendUI();
    }
  }

  $('btnSendSelf').addEventListener('click', () => sendTo('self', $('btnSendSelf')));
  $('btnSendTarget').addEventListener('click', () => {
    if (state.target) sendTo(state.target.isSelf ? 'self' : 'target', $('btnSendTarget'));
  });

  function chatAvatar(c) {
    if (c.isSelf) return el('span', { className: 'avatar avatar-self' }, icon('star'));
    if (c.isPhone) return el('span', { className: 'avatar avatar-phone' }, icon('phone'));
    const style = `--hue:${hueFor(c.jid)}`;
    if (c.isGroup) return el('span', { className: 'avatar', style }, icon('users'));
    return el('span', { className: 'avatar', style, textContent: initials(c.displayName) });
  }

  function renderChats() {
    const list = $('chatList');
    const raw = $('chatSearch').value.trim();
    const query = raw.toLowerCase();
    const digits = raw.replace(/\D/g, '');

    let matches = state.chats;
    if (query) {
      matches = matches.filter(
        (c) =>
          (c.displayName || '').toLowerCase().includes(query) ||
          (c.isSelf && t('chat.selfName').toLowerCase().includes(query)) ||
          (digits.length >= 3 && (c.phone || '').includes(digits)) ||
          (c.jid || '').toLowerCase().includes(query)
      );
    }

    const items = [];
    const looksLikePhone = digits.length >= 7 && /^[+\d\s().-]+$/.test(raw);
    if (looksLikePhone && !matches.some((c) => c.phone === digits)) {
      items.push({ jid: digits, displayName: `+${digits}`, phone: digits, isPhone: true });
    }
    const LIMIT = 200;
    items.push(...matches.slice(0, LIMIT));

    if (!items.length) {
      list.replaceChildren(el('li', { className: 'chat-empty', textContent: query ? t('chat.noResults') : t('chat.none') }));
    } else {
      list.replaceChildren(
        ...items.map((c) => {
          const selected = state.target?.jid === c.jid;
          const sub = c.isSelf
            ? t('chat.selfSub')
            : c.isPhone
              ? t('chat.phoneSub')
              : c.isGroup
                ? t('chat.group')
                : c.phone
                  ? `+${c.phone}`
                  : t('chat.contact');
          return el('li', { role: 'presentation' },
            el('button', {
              type: 'button',
              className: 'chat-item',
              role: 'option',
              'aria-selected': String(selected),
              onclick: () => {
                state.target = { jid: c.jid, isSelf: Boolean(c.isSelf), name: c.displayName };
                renderChats();
                updateSendUI();
              }
            },
            chatAvatar(c),
            el('span', { className: 'chat-item-text' },
              el('strong', { textContent: c.isSelf ? t('chat.selfName') : c.displayName }),
              el('span', { textContent: sub })
            ),
            icon('check', 'icon check'))
          );
        })
      );
    }

    const total = state.chats.length;
    $('chatCount').textContent = query
      ? t('chat.countFiltered', { n: matches.length, total })
      : (total === 1 ? t('chat.count1') : t('chat.countN', { n: total })) + (total > LIMIT ? t('chat.showing', { n: LIMIT }) : '');
  }

  $('chatSearch').addEventListener('input', renderChats);

  $('btnRefreshGroups').addEventListener('click', async () => {
    const btn = $('btnRefreshGroups');
    setBusy(btn, true, t('send.refreshing'));
    try {
      const { count, chats } = await api('/api/whatsapp/refresh-groups', { method: 'POST' });
      state.chats = chats || [];
      renderChats();
      toast(count === 1 ? t('groups.synced1') : t('groups.syncedN', { n: count }));
    } catch (err) {
      toast(err.message, 'err');
    } finally {
      setBusy(btn, false);
    }
  });

  // =========================================================================
  // Cuenta de WhatsApp (vinculación)
  // =========================================================================
  function renderWhatsApp(wa) {
    const prevPhase = state.wa.phase;
    state.wa = wa || { phase: 'disconnected' };
    const phase = state.wa.phase || 'disconnected';
    const me = state.wa.me || {};
    const name = myName();
    const connected = phase === 'open';

    $('waChip').dataset.phase = phase;
    const phaseKey = `phase.${phase}`;
    $('waChipText').textContent = connected ? name : t(phaseKey) === phaseKey ? phase : t(phaseKey);
    $('waChip').title = connected ? t('send.subOnline', { name }) : t('wa.title');

    $('waOnline').classList.toggle('hidden', !connected);
    $('waOffline').classList.toggle('hidden', connected);
    if (connected) {
      $('waName').textContent = name;
      $('waPhone').textContent = me.phone ? `+${me.phone}` : '';
      $('waAvatar').textContent = initials(me.name || me.phone);
      $('waAvatar').style.setProperty('--hue', hueFor(me.id || name));
    }

    const showQr = phase === 'qr' && state.wa.qrDataUrl;
    $('qrImage').classList.toggle('hidden', !showQr);
    if (showQr) $('qrImage').src = state.wa.qrDataUrl;
    $('qrLoading').classList.toggle('hidden', !(phase === 'connecting' || (phase === 'qr' && !showQr)));
    $('qrPlaceholder').classList.toggle('hidden', ['qr', 'connecting', 'open'].includes(phase));
    $('btnWaConnectLabel').textContent = t({ logged_out: 'wa.relink', replaced: 'wa.useHere' }[phase] || 'wa.showQr');

    if (state.wa.lastError && !connected) {
      showNotice($('waError'), { type: phase === 'connecting' ? 'warn' : 'error', text: state.wa.lastError });
    } else {
      hideNotice($('waError'));
    }

    if (Array.isArray(state.wa.logs)) {
      state.logs = state.wa.logs.slice();
      renderLogs();
    }

    if (state.initialized && prevPhase !== 'open' && connected) {
      toast(t('wa.connectedToast', { name }));
      if ($('waDialog').open) setTimeout(() => $('waDialog').close(), 900);
    }

    // Las tarjetas muestran «Enviármelo» solo con conexión: repintar únicamente si cambia
    if ((prevPhase === 'open') !== connected) renderLibrary();
    updateSendUI();
  }

  async function startConnection() {
    try {
      await api('/api/whatsapp/connect', { method: 'POST' });
    } catch (err) {
      toast(err.message, 'err');
    }
  }

  function openWhatsAppDialog() {
    openDialog($('waDialog'));
    if (['disconnected', 'logged_out'].includes(state.wa.phase)) void startConnection();
  }

  $('waChip').addEventListener('click', openWhatsAppDialog);
  $('btnOpenLink').addEventListener('click', openWhatsAppDialog);
  $('btnWaConnect').addEventListener('click', () => void startConnection());

  document.querySelectorAll('#waDialog .tab').forEach((tab) => {
    tab.addEventListener('click', () => {
      document.querySelectorAll('#waDialog .tab').forEach((other) => {
        const on = other === tab;
        other.classList.toggle('active', on);
        other.setAttribute('aria-selected', String(on));
      });
      document.querySelectorAll('#waDialog .tab-panel').forEach((p) => {
        p.classList.toggle('hidden', p.dataset.panel !== tab.dataset.tab);
      });
      if (tab.dataset.tab === 'code') $('pairingPhone').focus();
    });
  });

  $('btnPairingCode').addEventListener('click', async () => {
    const phone = $('pairingPhone').value.replace(/\D/g, '');
    if (phone.length < 7) {
      toast(t('wa.phoneTooShort'), 'err');
      $('pairingPhone').focus();
      return;
    }
    const btn = $('btnPairingCode');
    setBusy(btn, true, t('wa.gettingCode'));
    $('pairingResult').classList.add('hidden');
    try {
      const { code } = await postJson('/api/whatsapp/pairing-code', { phone });
      $('pairingCode').textContent = code;
      $('pairingResult').classList.remove('hidden');
    } catch (err) {
      toast(err.message, 'err');
    } finally {
      setBusy(btn, false);
    }
  });
  $('pairingPhone').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      $('btnPairingCode').click();
    }
  });

  $('btnWaDisconnect').addEventListener('click', async () => {
    try {
      await api('/api/whatsapp/disconnect', { method: 'POST' });
      toast(t('wa.disconnected'));
    } catch (err) {
      toast(err.message, 'err');
    }
  });

  $('btnWaLogout').addEventListener('click', async () => {
    const ok = await confirmAction({ title: t('wa.logoutTitle'), text: t('wa.logoutText'), ok: t('wa.logoutOk') });
    if (!ok) return;
    try {
      await api('/api/whatsapp/logout', { method: 'POST' });
      state.target = null;
      toast(t('wa.loggedOut'));
    } catch (err) {
      toast(err.message, 'err');
    }
  });

  // =========================================================================
  // Biblioteca
  // =========================================================================
  function markSelectedCard() {
    document.querySelectorAll('.lib-card').forEach((card) => {
      card.classList.toggle('selected', card.dataset.id === state.active?.id);
    });
  }

  function libraryCard(item) {
    const connected = state.wa.phase === 'open';
    const name = item.title || item.id;
    const card = el('div', {
      className: `lib-card${state.active?.id === item.id ? ' selected' : ''}`,
      tabindex: '0',
      role: 'button',
      'aria-label': t('library.view', { name }),
      dataset: { id: item.id },
      onclick: () => selectSticker(item, { scroll: true }),
      onkeydown: (e) => {
        if (e.target === card && (e.key === 'Enter' || e.key === ' ')) {
          e.preventDefault();
          selectSticker(item, { scroll: true });
        }
      }
    });

    const actions = el('div', { className: 'lib-actions' });
    if (connected) {
      actions.appendChild(
        el('button', {
          type: 'button',
          title: t('send.self'),
          'aria-label': t('send.self'),
          onclick: (e) => {
            e.stopPropagation();
            selectSticker(item);
            sendTo('self', $('btnSendSelf'));
          }
        }, icon('send'))
      );
    }
    actions.appendChild(
      el('button', {
        type: 'button',
        className: 'danger',
        title: t('action.delete'),
        'aria-label': t('library.deleteAria'),
        onclick: (e) => {
          e.stopPropagation();
          deleteSticker(item);
        }
      }, icon('trash'))
    );

    card.append(
      el('div', { className: 'lib-thumb' },
        el('img', { src: `/api/stickers/${item.id}/webp?v=${item.createdAt || 0}`, alt: '', loading: 'lazy', draggable: 'false' }),
        el('span', { className: 'lib-badge' }, icon('volume'), fmtSec(item.audio?.duration || item.audio?.seconds || 1)),
        actions
      ),
      el('div', { className: 'lib-body' },
        el('span', { className: 'lib-title', textContent: name, title: name }),
        el('div', { className: 'lib-meta', textContent: `${relTime(item.createdAt)} · ${fmtKb(item.visual?.sizeBytes)}` })
      )
    );
    return card;
  }

  function renderLibrary() {
    const raw = $('libSearch').value.trim();
    const query = raw.toLowerCase();
    const items = query
      ? state.library.filter((i) =>
          [i.title, i.packName, i.publisher, i.emoji].some((f) => String(f || '').toLowerCase().includes(query))
        )
      : state.library;

    $('libCount').textContent = String(state.library.length);
    $('libraryGrid').replaceChildren(...items.map(libraryCard));
    const empty = items.length === 0;
    $('libraryGrid').classList.toggle('hidden', empty);
    $('libraryEmpty').classList.toggle('hidden', !empty);
    if (empty) {
      $('libraryEmpty').textContent = state.library.length ? t('library.noMatch', { q: raw }) : t('library.empty');
    }
  }
  $('libSearch').addEventListener('input', renderLibrary);

  // =========================================================================
  // Ajustes y registro
  // =========================================================================
  function applySettings(cfg, { toCreator = true } = {}) {
    state.settings = cfg || {};
    if (toCreator) {
      $('packName').value = cfg.packName || '';
      $('publisher').value = cfg.publisher || '';
      $('emoji').value = cfg.emoji || '🔊';
      $('stereo').checked = Boolean(cfg.stereo);
      syncQuality(cfg.maxStickerKb || 500);
    }
  }

  function fillSettingsForm() {
    const cfg = state.settings;
    $('cfgPackName').value = cfg.packName || '';
    $('cfgPublisher').value = cfg.publisher || '';
    $('cfgEmoji').value = cfg.emoji || '🔊';
    $('cfgMaxKb').value = cfg.maxStickerKb || 500;
    $('cfgStereo').checked = Boolean(cfg.stereo);
    $('cfgAutoBot').checked = Boolean(cfg.autoBotSelfChat);
    $('cfgAutoBotCmd').value = cfg.autoBotCommand ?? '!sticker';
  }

  function renderLogs() {
    const box = $('activityLog');
    if (!state.logs.length) {
      box.textContent = t('settings.logEmpty');
      return;
    }
    const atBottom = box.scrollHeight - box.scrollTop - box.clientHeight < 24;
    box.textContent = state.logs
      .map((l) => `[${new Date(l.ts).toLocaleTimeString(I18N.locale)}] ${l.level === 'info' ? '' : `${l.level.toUpperCase()}: `}${l.text}`)
      .join('\n');
    if (atBottom) box.scrollTop = box.scrollHeight;
  }

  $('btnSettings').addEventListener('click', () => {
    fillSettingsForm();
    $('settingsSaved').classList.add('hidden');
    openDialog($('settingsDialog'));
    renderLogs();
    $('activityLog').scrollTop = $('activityLog').scrollHeight;
  });

  $('btnSaveSettings').addEventListener('click', async () => {
    const btn = $('btnSaveSettings');
    setBusy(btn, true, t('common.saving'));
    try {
      const { settings } = await postJson('/api/settings', {
        packName: $('cfgPackName').value,
        publisher: $('cfgPublisher').value,
        emoji: $('cfgEmoji').value,
        maxStickerKb: Number($('cfgMaxKb').value) || 500,
        stereo: $('cfgStereo').checked,
        autoBotSelfChat: $('cfgAutoBot').checked,
        autoBotCommand: $('cfgAutoBotCmd').value
      });
      applySettings(settings);
      fillSettingsForm();
      $('settingsSaved').classList.remove('hidden');
      toast(t('settings.savedToast'));
    } catch (err) {
      toast(err.message, 'err');
    } finally {
      setBusy(btn, false);
    }
  });

  // =========================================================================
  // Idioma
  // =========================================================================
  /** Vuelve a pintar los textos que se generan desde el código. */
  function refreshTexts() {
    setMode(state.mode);
    visualTrimmer.refresh();
    audioTrimmer.refresh();
    renderVisualMeta();
    renderAudioMeta();
    renderVolume();
    if (state.rec) $('recTime').textContent = fmtSec(0);
    if (state.active) {
      renderPreviewInfo();
      setPlayingUI(!$('previewAudio').paused);
    }
    renderChats();
    renderLibrary();
    renderWhatsApp(state.wa);
    renderLogs();
  }

  function syncServerLanguage() {
    postJson('/api/settings', { language: I18N.lang })
      .then(({ settings }) => {
        state.settings = settings || state.settings;
      })
      .catch(() => {});
  }

  $('btnLang').addEventListener('click', () => {
    I18N.setLang(I18N.lang === 'es' ? 'en' : 'es');
    refreshTexts();
    syncServerLanguage(); // los mensajes del servidor (errores, registro) también cambian de idioma
  });

  // =========================================================================
  // Inicio y eventos en tiempo real (SSE)
  // =========================================================================
  async function loadStatus({ first = false } = {}) {
    const status = await api('/api/status');
    state.ffmpegOk = Boolean(status.ffmpeg?.ok);
    $('ffmpegBanner').classList.toggle('hidden', state.ffmpegOk);
    $('ytMissing').classList.toggle('hidden', status.ytdlp?.ok !== false);
    if (status.version) {
      $('appVersion').textContent = `v${status.version}`;
      $('aboutVersion').textContent = `v${status.version}`;
    }
    applySettings(status.settings || {}, { toCreator: first });
    state.chats = status.chats || [];
    state.library = status.library || [];
    renderWhatsApp(status.whatsapp || {});
    renderChats();
    renderLibrary();
    if (first && state.library.length && !state.active) selectSticker(state.library[0]);
    return status;
  }

  function connectEvents() {
    const events = new EventSource('/api/events');
    let lostTimer = 0;
    let lost = false;

    events.addEventListener('open', () => {
      clearTimeout(lostTimer);
      $('serverBanner').classList.add('hidden');
      if (lost) {
        lost = false;
        loadStatus().catch(() => {});
      }
    });
    events.addEventListener('error', () => {
      if (events.readyState === EventSource.OPEN) return;
      clearTimeout(lostTimer);
      lostTimer = setTimeout(() => {
        lost = true;
        $('serverBanner').classList.remove('hidden');
      }, 1500);
    });

    const on = (name, fn) =>
      events.addEventListener(name, (e) => {
        try {
          fn(JSON.parse(e.data));
        } catch {
          // ignorar eventos mal formados
        }
      });

    on('state', renderWhatsApp);
    on('chats', (chats) => {
      state.chats = Array.isArray(chats) ? chats : [];
      renderChats();
    });
    on('library', (items) => {
      state.library = Array.isArray(items) ? items : [];
      if (state.active) {
        const fresh = state.library.find((i) => i.id === state.active.id);
        if (fresh) {
          state.active = fresh;
          renderPreviewInfo();
        } else if (!state.build) {
          selectSticker(state.library[0] || null);
        }
      }
      renderLibrary();
    });
    on('log', (entry) => {
      state.logs.push(entry);
      if (state.logs.length > 150) state.logs.splice(0, state.logs.length - 150);
      if ($('settingsDialog').open) renderLogs();
    });
    on('progress', (p) => {
      if (state.build && p.id === state.build.id) setProgress(p.pct, stageLabel(p));
      if (state.yt && p.id === state.yt.id) {
        // yt-dlp baja video y audio por separado: al 100 % todavía queda unirlos o convertirlos
        setYtProgress(p.pct, p.pct >= 100 ? t('yt.converting') : t('yt.downloading', { pct: Math.round(p.pct) }));
      }
    });
  }

  async function init() {
    setMode('video');
    renderWaveform([]);
    renderVolume();
    try {
      const status = await loadStatus({ first: true });
      if (status.settings?.language !== I18N.lang) syncServerLanguage();
    } catch (err) {
      toast(t('init.failed', { msg: err.message }), 'err');
    }
    state.initialized = true;
    connectEvents();
  }

  void init();
})();
