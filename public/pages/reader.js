// Built-in PDF reader (pdf.js): continuous scroll, zoom like Preview, outline, thumbnails, search, dark pages,
// automatic "my page" tracking for the main script. The PDF itself is only read, never changed.
import { useState, useEffect, useRef } from 'preact/hooks';
import { html, api, post, toast } from '../lib.js';
import { Icon } from '../icons.js';
import { TimerChip } from '../components/timer.js';
import { ChatView } from '../components/chat.js';
import { createTracker, viewPage, setMyPage, openingPage } from '../shared/reading.js';

export function openReader(path) {
  location.hash = `#/read?path=${encodeURIComponent(path)}`;
}

const ZOOMS = [['page-width', 'Ajuster à la largeur'], ['page-fit', 'Page entière'], ['0.5', '50 %'], ['0.75', '75 %'], ['1', '100 %'],
  ['1.25', '125 %'], ['1.5', '150 %'], ['2', '200 %'], ['3', '300 %'], ['4', '400 %']];

let libs = null;
async function loadPdfjs() {
  if (libs) return libs;
  const pdfjsLib = await import('/vendor/pdfjs/build/pdf.mjs');
  globalThis.pdfjsLib = pdfjsLib;
  pdfjsLib.GlobalWorkerOptions.workerSrc = '/vendor/pdfjs/build/pdf.worker.mjs';
  const viewer = await import('/vendor/pdfjs/web/pdf_viewer.mjs');
  if (!document.getElementById('pdfjs-css')) {
    const l = document.createElement('link');
    l.id = 'pdfjs-css';
    l.rel = 'stylesheet';
    l.href = '/vendor/pdfjs/web/pdf_viewer.css';
    l.disabled = !readerOpen;
    document.head.appendChild(l);
  }
  libs = { pdfjsLib, viewer };
  return libs;
}

let readerOpen = false;
function setPdfCss(on) {
  const l = document.getElementById('pdfjs-css');
  if (l) l.disabled = !on;
}

const readPref = (k, d) => {
  try { return localStorage.getItem(k) ?? d; } catch { return d; }
};
const writePref = (k, v) => {
  try { localStorage.setItem(k, v); } catch { /* private mode */ }
};

export function ReaderPage({ path, courses }) {
  const rootRef = useRef(null);
  const containerRef = useRef(null);
  const viewerRef = useRef(null);
  const searchRef = useRef(null);
  const app = useRef({});
  const [info, setInfo] = useState(null);
  // pdf.js's stylesheet defines generic classes (.sidebar…) that clash with the app shell: only keep it on
  // while the reader is open.
  useEffect(() => {
    readerOpen = true;
    setPdfCss(true);
    return () => {
      readerOpen = false;
      setPdfCss(false);
    };
  }, []);
  const [error, setError] = useState(null);
  const [pages, setPages] = useState(0);
  const [page, setPage] = useState(1);
  const [pageInput, setPageInput] = useState(null);
  const [zoom, setZoom] = useState('page-width');
  const [zoomPct, setZoomPct] = useState(100);
  const [panel, setPanel] = useState(readPref('reader.panel', 'outline'));
  const [dark, setDark] = useState(readPref('reader.dark', '0') === '1');
  const [outline, setOutline] = useState(null);
  const [query, setQuery] = useState('');
  const [matches, setMatches] = useState(null);
  const [myPage, setMyPageState] = useState(null);
  const [chatOpen, setChatOpen] = useState(readPref('reader.chat', '0') === '1');
  const [chatId, setChatId] = useState(null);
  const [chatKey, setChatKey] = useState(0);
  const [attachment, setAttachment] = useState(null);
  const [selBtn, setSelBtn] = useState(null);

  // ---------- load ----------
  useEffect(() => {
    let cancelled = false;
    let task = null;
    (async () => {
      try {
        const i = await api(`/api/reader/info?path=${encodeURIComponent(path)}`);
        if (cancelled) return;
        setInfo(i);
        setMyPageState(i.myPage);
        const { pdfjsLib, viewer: V } = await loadPdfjs();
        const eventBus = new V.EventBus();
        const linkService = new V.PDFLinkService({ eventBus, externalLinkTarget: V.LinkTarget.BLANK });
        const findController = new V.PDFFindController({ eventBus, linkService });
        const pdfViewer = new V.PDFViewer({ container: containerRef.current, viewer: viewerRef.current, eventBus, linkService, findController,
          textLayerMode: 1, annotationMode: pdfjsLib.AnnotationMode.ENABLE });
        linkService.setViewer(pdfViewer);
        Object.assign(app.current, { eventBus, pdfViewer, linkService, findController, pdfjsLib });

        task = pdfjsLib.getDocument({
          url: `/api/pdf?path=${encodeURIComponent(path)}`, httpHeaders: { 'x-tracker': '1' },
          cMapUrl: '/vendor/pdfjs/cmaps/', cMapPacked: true, standardFontDataUrl: '/vendor/pdfjs/standard_fonts/',
          wasmUrl: '/vendor/pdfjs/wasm/', iccUrl: '/vendor/pdfjs/iccs/', isEvalSupported: false, rangeChunkSize: 1 << 20,
        });
        // Password-protected PDFs ask every time; the password is never stored.
        task.onPassword = (update, reason) => {
          const pw = window.prompt(reason === pdfjsLib.PasswordResponses.INCORRECT_PASSWORD ? 'Mot de passe incorrect. Réessaie :' : 'Ce PDF est protégé. Mot de passe :');
          if (pw == null) {
            setError('Ce PDF demande un mot de passe.');
            task.destroy();
          } else update(pw);
        };
        const doc = await task.promise;
        if (cancelled) return task.destroy();
        app.current.doc = doc;
        setPages(doc.numPages);

        eventBus.on('pagesinit', () => {
          pdfViewer.currentScaleValue = i.zoom || 'page-width';
          const start = i.isScript ? openingPage(i.myPage, doc.numPages) : Math.min(i.lastPage || 1, doc.numPages);
          pdfViewer.currentPageNumber = start;
          app.current.tracker = createTracker(i.myPage ?? 0, Date.now(), start);
          setPage(start);
        });
        eventBus.on('pagechanging', ({ pageNumber }) => onPage(pageNumber));
        eventBus.on('scalechanging', ({ scale, presetValue }) => {
          setZoom(presetValue || String(Math.round(scale * 100) / 100));
          setZoomPct(Math.round(scale * 100));
          saveState({ zoom: presetValue || String(Math.round(scale * 100) / 100) });
        });
        const onFind = ({ matchesCount }) => matchesCount && setMatches(matchesCount);
        eventBus.on('updatefindmatchescount', onFind);
        eventBus.on('updatefindcontrolstate', (e) => {
          onFind(e);
          if (e.state === 1) setMatches({ current: 0, total: 0 }); // not found
        });
        pdfViewer.setDocument(doc);
        linkService.setDocument(doc);
        doc.getOutline().then((o) => !cancelled && setOutline(o || []));
      } catch (e) {
        if (!cancelled && e?.name !== 'AbortException') setError(e.message || String(e));
      }
    })();
    return () => {
      cancelled = true;
      clearTimeout(app.current.saveTimer);
      app.current.pdfViewer?.cleanup?.();
      task?.destroy();
      app.current = {};
    };
  }, [path]);

  function saveState(patch) {
    const a = app.current;
    a.pending = { ...a.pending, ...patch };
    clearTimeout(a.saveTimer);
    a.saveTimer = setTimeout(() => {
      post('/api/reader/state', { path, page: a.pdfViewer?.currentPageNumber, ...a.pending }).catch(() => {});
      a.pending = {};
    }, 800);
  }

  function onPage(n) {
    setPage(n);
    saveState({ page: n });
    const a = app.current;
    if (!a.tracker || !a.isScript) return;
    const r = viewPage(a.tracker, n, Date.now());
    a.tracker = r.tracker;
    if (r.read != null) {
      setMyPageState(r.read);
      post(`/api/courses/${a.courseId}/progress`, { myPage: r.read }).catch(() => {});
    }
  }
  useEffect(() => {
    app.current.isScript = info?.isScript;
    app.current.courseId = info?.course?.id;
  }, [info]);

  // ---------- controls ----------
  const go = (n) => {
    const v = app.current.pdfViewer;
    if (v) v.currentPageNumber = Math.max(1, Math.min(pages, n));
  };
  const setScale = (value) => {
    const v = app.current.pdfViewer;
    if (v) v.currentScaleValue = value;
  };
  const stepZoom = (dir) => app.current.pdfViewer?.updateScale({ steps: dir, drawingDelay: 200 });
  const find = (again = false, previous = false, q = query) => {
    app.current.eventBus?.dispatch('find', { source: null, type: again ? 'again' : '', query: q, caseSensitive: false,
      entireWord: false, highlightAll: true, findPrevious: previous, matchDiacritics: false });
  };
  const toggleFullscreen = () => {
    if (document.fullscreenElement) document.exitFullscreen();
    else rootRef.current?.requestFullscreen?.();
  };
  const markRead = async () => {
    await post(`/api/courses/${info.course.id}/progress`, { myPage: page });
    setMyPageState(page);
    app.current.tracker = setMyPage(app.current.tracker, page);
    toast(`Ma page : p. ${page}`, 'success');
  };
  const markFrontier = async () => {
    await post(`/api/courses/${info.course.id}/progress`, { frontier: page });
    setInfo({ ...info, frontier: page });
    toast(`Le cours est à la p. ${page}`, 'success');
  };
  const choosePanel = (p) => {
    const next = panel === p ? '' : p;
    setPanel(next);
    writePref('reader.panel', next);
    if (next === 'search') setTimeout(() => searchRef.current?.focus(), 50);
  };

  // ---------- ChatGPT ----------
  const toggleChat = (open = !chatOpen) => {
    setChatOpen(open);
    writePref('reader.chat', open ? '1' : '0');
  };
  const attachPage = async () => {
    const doc = app.current.doc;
    if (!doc) return;
    const tc = await (await doc.getPage(page)).getTextContent();
    const text = tc.items.map((it) => it.str + (it.hasEOL ? '\n' : ' ')).join('').replace(/[ \t]+/g, ' ').trim();
    if (!text) return toast('Cette page ne contient pas de texte (scan ?).', 'error');
    setAttachment({ type: 'page', text, file: info?.name, page });
    toggleChat(true);
  };
  const askSelection = () => {
    if (!selBtn) return;
    setAttachment({ type: 'selection', text: selBtn.text, file: info?.name, page });
    setSelBtn(null);
    window.getSelection()?.removeAllRanges();
    toggleChat(true);
  };
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return undefined;
    const onUp = () => setTimeout(() => {
      const sel = window.getSelection();
      const text = sel?.toString().trim();
      if (!text || text.length < 3 || !el.contains(sel.anchorNode)) return setSelBtn(null);
      const r = sel.getRangeAt(0).getBoundingClientRect();
      const box = el.getBoundingClientRect();
      setSelBtn({ text: text.slice(0, 12000), x: Math.min(r.right - box.left, box.width - 190), y: r.bottom - box.top + 8 });
    }, 0);
    const onDown = (e) => !e.target.closest?.('.sel-ask') && setSelBtn(null);
    el.addEventListener('mouseup', onUp);
    el.addEventListener('mousedown', onDown);
    el.addEventListener('scroll', () => setSelBtn(null), { passive: true });
    return () => {
      el.removeEventListener('mouseup', onUp);
      el.removeEventListener('mousedown', onDown);
    };
  }, []);

  // Keyboard: ←/→ pages, ⌘/ctrl +/−/0 zoom, F full screen, ⌘/ctrl F search.
  useEffect(() => {
    const onKey = (e) => {
      const typing = /INPUT|TEXTAREA|SELECT/.test(document.activeElement?.tagName);
      const mod = e.metaKey || e.ctrlKey;
      if (mod && (e.key === 'f' || e.key === 'F')) {
        e.preventDefault();
        setPanel('search');
        setTimeout(() => searchRef.current?.select(), 30);
      } else if (mod && (e.key === '+' || e.key === '=')) {
        e.preventDefault();
        stepZoom(1);
      } else if (mod && e.key === '-') {
        e.preventDefault();
        stepZoom(-1);
      } else if (mod && e.key === '0') {
        e.preventDefault();
        setScale('page-width');
      } else if (typing) {
        return;
      } else if (e.key === 'ArrowRight' && !e.altKey) {
        e.preventDefault();
        app.current.pdfViewer?.nextPage();
      } else if (e.key === 'ArrowLeft' && !e.altKey) {
        e.preventDefault();
        app.current.pdfViewer?.previousPage();
      } else if (e.key === 'f' || e.key === 'F') {
        toggleFullscreen();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [pages]);

  // Re-fit "page width" / "whole page" when the reading area changes size (side panels, window, full screen).
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return undefined;
    let t = null;
    const ro = new ResizeObserver(() => {
      clearTimeout(t);
      t = setTimeout(() => {
        const v = app.current.pdfViewer;
        const preset = v?.currentScaleValue;
        if (v && v.pagesCount && ['page-width', 'page-fit', 'auto'].includes(preset)) v.currentScaleValue = preset;
      }, 80);
    });
    ro.observe(el);
    return () => {
      clearTimeout(t);
      ro.disconnect();
    };
  }, []);

  // Pinch / ctrl+scroll zoom anchored under the cursor (Chrome & Firefox send ctrl+wheel, Safari sends gestures).
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return undefined;
    const onWheel = (e) => {
      if (!e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      app.current.pdfViewer?.updateScale({ scaleFactor: Math.exp(-e.deltaY * 0.01), origin: [e.clientX, e.clientY], drawingDelay: 300 });
    };
    let last = 1;
    const onGestureStart = (e) => {
      e.preventDefault();
      last = 1;
    };
    const onGesture = (e) => {
      e.preventDefault();
      app.current.pdfViewer?.updateScale({ scaleFactor: e.scale / last, origin: [e.clientX, e.clientY], drawingDelay: 300 });
      last = e.scale;
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    el.addEventListener('gesturestart', onGestureStart);
    el.addEventListener('gesturechange', onGesture);
    return () => {
      el.removeEventListener('wheel', onWheel);
      el.removeEventListener('gesturestart', onGestureStart);
      el.removeEventListener('gesturechange', onGesture);
    };
  }, []);

  const close = () => (history.length > 1 ? history.back() : (location.hash = '#/'));
  const course = info?.course;
  const zoomOptions = ZOOMS.some(([v]) => v === zoom) ? ZOOMS : [[zoom, `${zoomPct} %`], ...ZOOMS];

  return html`<div class=${`reader ${dark ? 'dark' : ''}`} ref=${rootRef} style=${`--course:${course?.color ?? 'var(--accent)'}`}>
    <header class="reader-bar">
      <div class="rb-left">
        <button class="icon-btn" title="Retour" onClick=${close}><${Icon} name="chevronLeft" size=${18} /></button>
        <button class=${`icon-btn ${panel === 'outline' ? 'on' : ''}`} title="Table des matières" onClick=${() => choosePanel('outline')}><${Icon} name="menu" size=${17} /></button>
        <button class=${`icon-btn ${panel === 'thumbs' ? 'on' : ''}`} title="Miniatures" onClick=${() => choosePanel('thumbs')}><${Icon} name="dashboard" size=${16} /></button>
        <button class=${`icon-btn ${panel === 'search' ? 'on' : ''}`} title="Rechercher (⌘F)" onClick=${() => choosePanel('search')}><${Icon} name="search" size=${16} /></button>
        <div class="rb-title" title=${info?.name}>${course && html`<span class="dot-color"></span>`}<span>${info?.name ?? 'Chargement…'}</span></div>
      </div>
      <div class="rb-center">
        <button class="icon-btn" title="Page précédente (←)" onClick=${() => go(page - 1)}><${Icon} name="chevronLeft" size=${16} /></button>
        <input class="page-box" value=${pageInput ?? page} onInput=${(e) => setPageInput(e.target.value)}
          onKeyDown=${(e) => { if (e.key === 'Enter') { go(Number(pageInput)); setPageInput(null); e.target.blur(); } }} onBlur=${() => setPageInput(null)} />
        <span class="muted small">/ ${pages || '…'}</span>
        <button class="icon-btn" title="Page suivante (→)" onClick=${() => go(page + 1)}><${Icon} name="chevronRight" size=${16} /></button>
        <span class="rb-sep"></span>
        <button class="icon-btn" title="Dézoomer (⌘−)" onClick=${() => stepZoom(-1)}><span class="zoom-sign">−</span></button>
        <select class="zoom-select" value=${zoom} onChange=${(e) => setScale(e.target.value)}>
          ${zoomOptions.map(([v, l]) => html`<option value=${v}>${l}</option>`)}
        </select>
        <button class="icon-btn" title="Zoomer (⌘+)" onClick=${() => stepZoom(1)}><span class="zoom-sign">+</span></button>
      </div>
      <div class="rb-right">
        ${info?.isScript && html`<span class="rb-progress small">Ma page <b>${myPage}</b>${info.frontier != null ? html` · cours <b>${info.frontier}</b>` : ''}</span>
          <button class="btn small" title="Ma page = cette page" onClick=${markRead}><${Icon} name="check" size=${13} /><span>Lu jusqu’à p. ${page}</span></button>
          <button class="btn small" title="Le front du cours = cette page" onClick=${markFrontier}><${Icon} name="cap" size=${13} /><span>Le cours est ici</span></button>`}
        <${TimerChip} courses=${courses} />
        <button class=${`icon-btn ${chatOpen ? 'on' : ''}`} title="ChatGPT" onClick=${() => toggleChat()}><${Icon} name="sparkles" size=${16} /></button>
        <button class=${`icon-btn ${dark ? 'on' : ''}`} title="Pages sombres" onClick=${() => { setDark(!dark); writePref('reader.dark', dark ? '0' : '1'); }}><${Icon} name="moon" size=${16} /></button>
        <button class="icon-btn" title="Plein écran (F)" onClick=${toggleFullscreen}><${Icon} name="expand" size=${16} /></button>
      </div>
    </header>

    <div class="reader-body">
      ${panel && html`<aside class="reader-side">
        ${panel === 'outline' && html`<div class="side-scroll">
          <div class="side-title">Table des matières</div>
          ${outline == null ? html`<p class="muted small">Chargement…</p>` : outline.length === 0 ? html`<p class="muted small">Ce PDF n’a pas de table des matières.</p>`
            : html`<${OutlineTree} items=${outline} onGo=${(item) => (item.dest ? app.current.linkService.goToDestination(item.dest) : item.url && window.open(item.url, '_blank', 'noopener'))} />`}
        </div>`}
        ${panel === 'thumbs' && pages > 0 && html`<${Thumbnails} doc=${app.current.doc} pages=${pages} current=${page} onGo=${go} />`}
        ${panel === 'search' && html`<div class="side-scroll">
          <div class="side-title">Rechercher</div>
          <div class="search"><${Icon} name="search" size=${15} /><input ref=${searchRef} type="search" placeholder="Mot, formule…" value=${query}
            onInput=${(e) => { setQuery(e.target.value); find(false, false, e.target.value); }}
            onKeyDown=${(e) => { if (e.key === 'Enter') { e.preventDefault(); find(true, e.shiftKey); } }} /></div>
          <div class="search-nav">
            <span class="muted small">${!query ? 'Entrée : suivant · Maj+Entrée : précédent' : matches?.total ? `${matches.current} sur ${matches.total}` : matches ? 'Aucun résultat' : '…'}</span>
            <span><button class="icon-btn" title="Précédent" onClick=${() => find(true, true)}><${Icon} name="chevronLeft" size=${15} /></button>
              <button class="icon-btn" title="Suivant" onClick=${() => find(true, false)}><${Icon} name="chevronRight" size=${15} /></button></span>
          </div>
        </div>`}
      </aside>`}
      <div class="reader-main">
        ${error && html`<div class="reader-error card empty-state"><span class="empty-icon"><${Icon} name="alert" size=${22} /></span><h3>Impossible d’ouvrir ce PDF</h3><p>${error}</p></div>`}
        <div class="pdf-container" ref=${containerRef} tabindex="0">
          <div class="pdfViewer" ref=${viewerRef}></div>
        </div>
        ${selBtn && html`<button class="sel-ask btn small primary" style=${`left:${Math.max(8, selBtn.x - 180)}px;top:${selBtn.y}px`} onMouseDown=${(e) => e.preventDefault()} onClick=${askSelection}>
          <${Icon} name="sparkles" size=${13} /> Demander à ChatGPT</button>`}
      </div>
      ${chatOpen && html`<aside class="reader-chat">
        <div class="reader-chat-head">
          <b><${Icon} name="sparkles" size=${14} /> ChatGPT</b>
          <span class="row-actions">
            <button class="btn small ghost" title="Joindre le texte de cette page" onClick=${attachPage}><${Icon} name="book" size=${13} /> Page ${page}</button>
            <button class="icon-btn" title="Nouvelle conversation" onClick=${() => { setChatId(null); setChatKey((k) => k + 1); }}><${Icon} name="plus" size=${15} /></button>
            <button class="icon-btn" title="Fermer" onClick=${() => toggleChat(false)}><${Icon} name="x" size=${15} /></button>
          </span>
        </div>
        <${ChatView} key=${chatKey} compact conversationId=${chatId} courseId=${course?.id ?? null} attachment=${attachment}
          onClearAttachment=${() => setAttachment(null)} onConversation=${setChatId}
          placeholder="Question sur ce cours…" />
      </aside>`}
    </div>
  </div>`;
}

function OutlineTree({ items, onGo, depth = 0 }) {
  return html`<ul class="outline" style=${`--depth:${depth}`}>
    ${items.map((it) => html`<${OutlineItem} item=${it} onGo=${onGo} depth=${depth} />`)}
  </ul>`;
}
function OutlineItem({ item, onGo, depth }) {
  const [open, setOpen] = useState(depth < 1);
  const kids = item.items?.length > 0;
  return html`<li>
    <div class="outline-row">
      ${kids ? html`<button class="outline-toggle" onClick=${() => setOpen(!open)}><${Icon} name=${open ? 'chevronDown' : 'chevronRight'} size=${12} /></button>` : html`<span class="outline-toggle"></span>`}
      <button class="outline-link" onClick=${() => onGo(item)} title=${item.title}>${item.title}</button>
    </div>
    ${kids && open && html`<${OutlineTree} items=${item.items} onGo=${onGo} depth=${depth + 1} />`}
  </li>`;
}

/** Lazily rendered page thumbnails. */
function Thumbnails({ doc, pages, current, onGo }) {
  const listRef = useRef(null);
  useEffect(() => {
    const el = listRef.current?.querySelector(`[data-page="${current}"]`);
    el?.scrollIntoView({ block: 'nearest' });
  }, [current]);
  useEffect(() => {
    const io = new IntersectionObserver((entries) => {
      for (const e of entries) {
        if (!e.isIntersecting) continue;
        const c = e.target.querySelector('canvas');
        if (c.dataset.done) continue;
        c.dataset.done = '1';
        const n = Number(e.target.dataset.page);
        doc.getPage(n).then((p) => {
          const vp = p.getViewport({ scale: 1 });
          const scale = (110 * (window.devicePixelRatio || 1)) / vp.width;
          const v = p.getViewport({ scale });
          c.width = v.width;
          c.height = v.height;
          p.render({ canvasContext: c.getContext('2d'), viewport: v });
        });
      }
    }, { root: listRef.current, rootMargin: '300px' });
    listRef.current?.querySelectorAll('.thumb').forEach((t) => io.observe(t));
    return () => io.disconnect();
  }, [doc, pages]);
  return html`<div class="side-scroll thumbs" ref=${listRef}>
    ${Array.from({ length: pages }, (_, i) => i + 1).map((n) => html`<button class=${`thumb ${n === current ? 'on' : ''}`} data-page=${n} onClick=${() => onGo(n)}>
      <canvas></canvas><span>${n}</span></button>`)}
  </div>`;
}
