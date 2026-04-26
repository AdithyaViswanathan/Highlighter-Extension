(function () {
  if (window.__smartHighlighterLoaded) return;
  window.__smartHighlighterLoaded = true;

  const STORAGE_KEY = location.href;
  const HIGHLIGHT_CLASS = "smart-highlight";
  const SEL_BAR_CLASS = "smart-highlight-sel-bar";
  const POPOVER_CLASS = "smart-highlight-popover";
  const CONTEXT_LEN = 40;
  const COLORS = ["#fff59d", "#c8e6c9", "#ffcdd2", "#bbdefb", "#ffe0b2"];
  const DEFAULT_COLOR = COLORS[0];

  let highlightCache = [];
  let contextValid = true;

  function chromeAlive() {
    if (!contextValid) return false;
    try {
      if (!chrome.runtime || !chrome.runtime.id) {
        contextValid = false;
        return false;
      }
      return true;
    } catch {
      contextValid = false;
      return false;
    }
  }

  // ---------- Storage ----------
  function getHighlights() {
    if (!chromeAlive()) return Promise.resolve(highlightCache);
    try {
      return chrome.storage.local.get([STORAGE_KEY])
        .then(r => r[STORAGE_KEY] || [])
        .catch(() => { contextValid = false; return highlightCache; });
    } catch {
      contextValid = false;
      return Promise.resolve(highlightCache);
    }
  }
  function setHighlights(list) {
    highlightCache = list;
    if (!chromeAlive()) return Promise.resolve();
    try {
      return chrome.storage.local.set({ [STORAGE_KEY]: list })
        .catch(() => { contextValid = false; });
    } catch {
      contextValid = false;
      return Promise.resolve();
    }
  }
  async function refreshCache() {
    highlightCache = await getHighlights();
    return highlightCache;
  }
  function findHighlight(id) {
    return highlightCache.find(h => h.id === id);
  }
  function makeId() {
    return Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
  }

  // ---------- Text index ----------
  function isSkippableParent(el) {
    if (!el) return true;
    const tag = el.nodeName;
    if (tag === "SCRIPT" || tag === "STYLE" || tag === "NOSCRIPT" || tag === "TEXTAREA") return true;
    if (el.closest && el.closest(`.${SEL_BAR_CLASS}, .${POPOVER_CLASS}`)) return true;
    return false;
  }

  function buildTextIndex(root) {
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
      acceptNode(node) {
        if (!node.nodeValue) return NodeFilter.FILTER_REJECT;
        if (isSkippableParent(node.parentNode)) return NodeFilter.FILTER_REJECT;
        return NodeFilter.FILTER_ACCEPT;
      }
    });
    let text = "";
    const segments = [];
    let n;
    while ((n = walker.nextNode())) {
      const start = text.length;
      text += n.nodeValue;
      segments.push({ node: n, start, end: text.length });
    }
    return { text, segments };
  }

  function locateOffset(segments, absOffset) {
    let lo = 0, hi = segments.length - 1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      const s = segments[mid];
      if (absOffset < s.start) hi = mid - 1;
      else if (absOffset > s.end) lo = mid + 1;
      else return { node: s.node, offset: absOffset - s.start };
    }
    return null;
  }

  // ---------- Wrap ----------
  function wrapRange(range, id, color) {
    const startContainer = range.startContainer;
    const endContainer = range.endContainer;
    const startOffset = range.startOffset;
    const endOffset = range.endOffset;
    const root = range.commonAncestorContainer;

    const walker = document.createTreeWalker(
      root.nodeType === Node.TEXT_NODE ? root.parentNode : root,
      NodeFilter.SHOW_TEXT,
      {
        acceptNode(node) {
          if (isSkippableParent(node.parentNode)) return NodeFilter.FILTER_REJECT;
          if (!range.intersectsNode(node)) return NodeFilter.FILTER_REJECT;
          return NodeFilter.FILTER_ACCEPT;
        }
      }
    );
    const nodes = [];
    let n;
    while ((n = walker.nextNode())) nodes.push(n);
    if (root.nodeType === Node.TEXT_NODE && !nodes.includes(root)) nodes.unshift(root);

    const spans = [];
    for (const node of nodes) {
      let from = 0;
      let to = node.nodeValue.length;
      if (node === startContainer) from = startOffset;
      if (node === endContainer) to = endOffset;
      if (from >= to) continue;

      let target = node;
      if (from > 0) target = target.splitText(from);
      if (to - from < target.nodeValue.length) target.splitText(to - from);

      const span = document.createElement("span");
      span.className = HIGHLIGHT_CLASS;
      span.dataset.highlightId = id;
      span.style.backgroundColor = color;
      target.parentNode.insertBefore(span, target);
      span.appendChild(target);
      spans.push(span);
    }
    return spans;
  }

  // ---------- Restore ----------
  function findOccurrence(bodyText, h) {
    const target = h.text;
    if (!target) return -1;
    const before = h.contextBefore || "";
    const after = h.contextAfter || "";
    if (before || after) {
      const probe = before + target + after;
      const idx = bodyText.indexOf(probe);
      if (idx >= 0) return idx + before.length;
    }
    if (before) {
      const idx = bodyText.indexOf(before + target);
      if (idx >= 0) return idx + before.length;
    }
    if (after) {
      const idx = bodyText.indexOf(target + after);
      if (idx >= 0) return idx;
    }
    return bodyText.indexOf(target);
  }

  function restoreOne(h) {
    if (document.querySelector(`[data-highlight-id="${CSS.escape(h.id)}"]`)) return;
    const { text, segments } = buildTextIndex(document.body);
    const start = findOccurrence(text, h);
    if (start < 0) return;
    const end = start + h.text.length;
    const a = locateOffset(segments, start);
    const b = locateOffset(segments, end);
    if (!a || !b) return;
    try {
      const range = document.createRange();
      range.setStart(a.node, a.offset);
      range.setEnd(b.node, b.offset);
      const spans = wrapRange(range, h.id, h.color || DEFAULT_COLOR);
      if (h.note) spans.forEach(s => s.title = h.note);
    } catch (e) {
      console.warn("[Smart Highlighter] restore failed", h, e);
    }
  }

  async function restoreAll() {
    await refreshCache();
    for (const h of highlightCache) restoreOne(h);
  }

  // ---------- Mutations ----------
  async function highlightSelection(color = DEFAULT_COLOR) {
    const sel = window.getSelection();
    if (!sel || sel.isCollapsed || sel.rangeCount === 0) return;
    const range = sel.getRangeAt(0).cloneRange();
    const text = sel.toString();
    if (!text.trim()) return;

    const { text: bodyText, segments } = buildTextIndex(document.body);
    let absStart = -1;
    for (const s of segments) {
      if (s.node === range.startContainer) {
        absStart = s.start + range.startOffset;
        break;
      }
    }
    let contextBefore = "";
    let contextAfter = "";
    if (absStart >= 0) {
      contextBefore = bodyText.slice(Math.max(0, absStart - CONTEXT_LEN), absStart);
      contextAfter = bodyText.slice(absStart + text.length, absStart + text.length + CONTEXT_LEN);
    } else {
      const idx = bodyText.indexOf(text);
      if (idx >= 0) {
        contextBefore = bodyText.slice(Math.max(0, idx - CONTEXT_LEN), idx);
        contextAfter = bodyText.slice(idx + text.length, idx + text.length + CONTEXT_LEN);
      }
    }

    const id = makeId();
    try {
      wrapRange(range, id, color);
    } catch (e) {
      console.warn("[Smart Highlighter] wrap failed", e);
      return;
    }
    sel.removeAllRanges();

    const list = await getHighlights();
    list.push({
      id,
      text,
      contextBefore,
      contextAfter,
      color,
      note: "",
      createdAt: Date.now()
    });
    await setHighlights(list);
  }

  async function removeHighlight(id) {
    const spans = document.querySelectorAll(`[data-highlight-id="${CSS.escape(id)}"]`);
    spans.forEach(span => {
      const parent = span.parentNode;
      while (span.firstChild) parent.insertBefore(span.firstChild, span);
      parent.removeChild(span);
      parent.normalize();
    });
    const list = await getHighlights();
    await setHighlights(list.filter(h => h.id !== id));
  }

  async function recolorHighlight(id, color) {
    document.querySelectorAll(`[data-highlight-id="${CSS.escape(id)}"]`)
      .forEach(s => s.style.backgroundColor = color);
    const list = await getHighlights();
    await setHighlights(list.map(h => h.id === id ? { ...h, color } : h));
  }

  async function setNote(id, note) {
    const list = await getHighlights();
    await setHighlights(list.map(h => h.id === id ? { ...h, note } : h));
    document.querySelectorAll(`[data-highlight-id="${CSS.escape(id)}"]`)
      .forEach(s => { if (note) s.title = note; else s.removeAttribute("title"); });
  }

  // ---------- Shared UI helpers ----------
  function makeSwatch(color, onPick, selected = false) {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "smart-highlight-swatch" + (selected ? " smart-highlight-swatch-selected" : "");
    b.style.background = color;
    b.title = color;
    b.addEventListener("mousedown", e => e.preventDefault());
    b.addEventListener("click", e => { e.stopPropagation(); onPick(color); });
    return b;
  }

  function makeCustomPicker(onPick) {
    const wrap = document.createElement("label");
    wrap.className = "smart-highlight-swatch smart-highlight-swatch-custom";
    wrap.title = "Custom color";
    wrap.textContent = "🎨";
    const input = document.createElement("input");
    input.type = "color";
    input.className = "smart-highlight-color-input";
    input.addEventListener("change", e => onPick(e.target.value));
    input.addEventListener("mousedown", e => e.stopPropagation());
    wrap.appendChild(input);
    wrap.addEventListener("mousedown", e => e.preventDefault());
    return wrap;
  }

  // ---------- Selection toolbar ----------
  let selBar = null;
  function ensureSelBar() {
    if (selBar) return selBar;
    selBar = document.createElement("div");
    selBar.className = `smart-highlight-bar ${SEL_BAR_CLASS}`;
    selBar.addEventListener("mousedown", e => {
      if (e.target.tagName !== "INPUT") e.preventDefault();
    });
    for (const c of COLORS) {
      selBar.appendChild(makeSwatch(c, color => { highlightSelection(color); hideSelBar(); }));
    }
    selBar.appendChild(makeCustomPicker(color => { highlightSelection(color); hideSelBar(); }));
    document.body.appendChild(selBar);
    return selBar;
  }
  function hideSelBar() {
    if (selBar) selBar.style.display = "none";
  }
  function showSelBarNearSelection() {
    const sel = window.getSelection();
    if (!sel || sel.isCollapsed || sel.rangeCount === 0) return hideSelBar();
    const text = sel.toString();
    if (!text.trim()) return hideSelBar();
    if (popover && popover.contains(sel.anchorNode)) return; // selecting within editor
    const range = sel.getRangeAt(0);
    const rect = range.getBoundingClientRect();
    if (rect.width === 0 && rect.height === 0) return hideSelBar();
    const bar = ensureSelBar();
    bar.style.display = "flex";
    const top = window.scrollY + rect.top - 40;
    const left = window.scrollX + rect.left;
    bar.style.top = Math.max(window.scrollY + 4, top) + "px";
    bar.style.left = Math.max(window.scrollX + 4, left) + "px";
  }

  document.addEventListener("mouseup", () => setTimeout(showSelBarNearSelection, 0));
  document.addEventListener("selectionchange", () => {
    const sel = window.getSelection();
    if (!sel || sel.isCollapsed) hideSelBar();
  });
  document.addEventListener("mousedown", e => {
    if (selBar && (e.target === selBar || selBar.contains(e.target))) return;
    if (popover && (e.target === popover || popover.contains(e.target))) return;
    hideSelBar();
  });
  window.addEventListener("scroll", hideSelBar, { passive: true });

  // ---------- Hover popover ----------
  let popover = null;
  let popoverTarget = null;
  let popoverHideTimer = null;
  let noteEditing = false;

  function ensurePopover() {
    if (popover) return popover;
    popover = document.createElement("div");
    popover.className = POPOVER_CLASS;
    popover.addEventListener("mouseenter", () => clearTimeout(popoverHideTimer));
    popover.addEventListener("mouseleave", schedulePopoverHide);
    document.body.appendChild(popover);
    return popover;
  }

  function renderPopover(span) {
    const id = span.dataset.highlightId;
    const h = findHighlight(id);
    if (!h) return;
    const pop = ensurePopover();
    pop.innerHTML = "";
    noteEditing = false;

    if (h.note) {
      const noteEl = document.createElement("div");
      noteEl.className = "smart-highlight-note";
      noteEl.textContent = h.note;
      noteEl.title = "Click to edit";
      noteEl.addEventListener("click", e => { e.stopPropagation(); openNoteEditor(id); });
      pop.appendChild(noteEl);
    }

    const bar = document.createElement("div");
    bar.className = "smart-highlight-bar";
    bar.addEventListener("mousedown", e => {
      if (e.target.tagName !== "INPUT") e.preventDefault();
    });
    for (const c of COLORS) {
      bar.appendChild(makeSwatch(c, color => recolorHighlight(id, color), c === h.color));
    }
    bar.appendChild(makeCustomPicker(color => recolorHighlight(id, color)));

    const noteBtn = document.createElement("button");
    noteBtn.type = "button";
    noteBtn.className = "smart-highlight-action";
    noteBtn.textContent = h.note ? "📝" : "📝+";
    noteBtn.title = h.note ? "Edit note" : "Add note";
    noteBtn.addEventListener("mousedown", e => e.preventDefault());
    noteBtn.addEventListener("click", e => { e.stopPropagation(); openNoteEditor(id); });
    bar.appendChild(noteBtn);

    const rm = document.createElement("button");
    rm.type = "button";
    rm.className = "smart-highlight-action smart-highlight-action-danger";
    rm.textContent = "✕";
    rm.title = "Remove highlight";
    rm.addEventListener("mousedown", e => e.preventDefault());
    rm.addEventListener("click", e => {
      e.stopPropagation();
      removeHighlight(id);
      hidePopover();
    });
    bar.appendChild(rm);

    pop.appendChild(bar);

    popoverTarget = span;
    pop.style.display = "block";
    pop.style.visibility = "hidden";
    requestAnimationFrame(() => {
      positionPopover(pop, span);
      pop.style.visibility = "visible";
    });
  }

  function openNoteEditor(id) {
    const h = findHighlight(id);
    if (!h) return;
    const pop = ensurePopover();
    noteEditing = true;
    const oldNote = pop.querySelector(".smart-highlight-note");
    if (oldNote) oldNote.remove();

    const ta = document.createElement("textarea");
    ta.className = "smart-highlight-note-editor";
    ta.value = h.note || "";
    ta.placeholder = "Add a note… (Ctrl+Enter to save, Esc to cancel)";
    ta.rows = 3;
    pop.insertBefore(ta, pop.firstChild);
    setTimeout(() => { ta.focus(); ta.select(); }, 0);

    let resolved = false;
    const finish = async (save) => {
      if (resolved) return;
      resolved = true;
      noteEditing = false;
      if (save) {
        await setNote(id, ta.value.trim());
      }
      if (popoverTarget) renderPopover(popoverTarget);
    };
    ta.addEventListener("blur", () => finish(true));
    ta.addEventListener("keydown", e => {
      if (e.key === "Escape") {
        e.preventDefault();
        finish(false);
      } else if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
        e.preventDefault();
        finish(true);
      }
    });
    ta.addEventListener("mousedown", e => e.stopPropagation());
    requestAnimationFrame(() => positionPopover(pop, popoverTarget));
  }

  function positionPopover(pop, span) {
    if (!span) return;
    const rect = span.getBoundingClientRect();
    const popRect = pop.getBoundingClientRect();
    const vw = document.documentElement.clientWidth;
    let top = window.scrollY + rect.top - popRect.height - 8;
    if (top < window.scrollY + 4) top = window.scrollY + rect.bottom + 8;
    let left = window.scrollX + rect.left;
    const maxLeft = window.scrollX + vw - popRect.width - 8;
    if (left > maxLeft) left = maxLeft;
    if (left < window.scrollX + 4) left = window.scrollX + 4;
    pop.style.top = top + "px";
    pop.style.left = left + "px";
  }

  function hidePopover() {
    if (noteEditing) return;
    if (popover) popover.style.display = "none";
    popoverTarget = null;
  }
  function schedulePopoverHide() {
    clearTimeout(popoverHideTimer);
    popoverHideTimer = setTimeout(hidePopover, 250);
  }

  document.addEventListener("mouseover", e => {
    const t = e.target;
    if (t && t.classList && t.classList.contains(HIGHLIGHT_CLASS)) {
      clearTimeout(popoverHideTimer);
      if (popoverTarget !== t) renderPopover(t);
    }
  });
  document.addEventListener("mouseout", e => {
    const t = e.target;
    if (t && t.classList && t.classList.contains(HIGHLIGHT_CLASS)) {
      schedulePopoverHide();
    }
  });
  window.addEventListener("scroll", () => { if (!noteEditing) hidePopover(); }, { passive: true });

  // ---------- Styles ----------
  const style = document.createElement("style");
  style.textContent = `
    .${HIGHLIGHT_CLASS} {
      background-color: ${DEFAULT_COLOR};
      color: #1a1a1a !important;
      border-radius: 2px;
      padding: 0 1px;
      box-decoration-break: clone;
      -webkit-box-decoration-break: clone;
      cursor: pointer;
    }
    .smart-highlight-bar {
      display: flex;
      align-items: center;
      gap: 4px;
      padding: 4px 6px;
      border-radius: 6px;
      background: #ffffff !important;
      color: #222 !important;
      border: 1px solid #d0d0d0;
      box-shadow: 0 2px 8px rgba(0,0,0,0.18);
      font: 12px/1.2 -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
    }
    .${SEL_BAR_CLASS} {
      position: absolute;
      z-index: 2147483647;
      display: none;
    }
    .smart-highlight-swatch {
      position: relative;
      width: 18px;
      height: 18px;
      border-radius: 50%;
      border: 1.5px solid rgba(0,0,0,0.15);
      padding: 0;
      cursor: pointer;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      font-size: 11px;
      line-height: 1;
      background-clip: padding-box;
    }
    .smart-highlight-swatch:hover {
      transform: scale(1.12);
    }
    .smart-highlight-swatch-selected {
      border-color: #222;
      box-shadow: 0 0 0 1px #fff inset;
    }
    .smart-highlight-swatch-custom {
      background: linear-gradient(135deg, #ff8a80 0%, #ffeb3b 35%, #aed581 65%, #80d8ff 100%) !important;
      color: #fff;
      text-shadow: 0 1px 2px rgba(0,0,0,0.4);
      cursor: pointer;
      overflow: hidden;
    }
    .smart-highlight-color-input {
      position: absolute;
      inset: 0;
      width: 100%;
      height: 100%;
      opacity: 0;
      cursor: pointer;
      padding: 0;
      border: 0;
    }
    .smart-highlight-action {
      background: transparent !important;
      border: 1px solid transparent;
      border-radius: 4px;
      padding: 2px 6px;
      cursor: pointer;
      font-size: 13px;
      line-height: 1;
      color: #222 !important;
    }
    .smart-highlight-action:hover {
      background: #f0f0f0 !important;
      border-color: #d0d0d0;
    }
    .smart-highlight-action-danger:hover {
      background: #fdecea !important;
      border-color: #f5c2bd;
      color: #c00 !important;
    }
    .${POPOVER_CLASS} {
      position: absolute;
      z-index: 2147483647;
      display: none;
      flex-direction: column;
      gap: 6px;
      padding: 8px;
      border-radius: 8px;
      background: #ffffff !important;
      color: #222 !important;
      border: 1px solid #d0d0d0;
      box-shadow: 0 4px 14px rgba(0,0,0,0.18);
      font: 12px/1.4 -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
      max-width: 320px;
    }
    .${POPOVER_CLASS} .smart-highlight-bar {
      box-shadow: none;
      border: none;
      padding: 0;
      background: transparent !important;
    }
    .smart-highlight-note {
      max-width: 300px;
      max-height: 140px;
      overflow-y: auto;
      padding: 6px 8px;
      background: #fffbe6 !important;
      color: #1a1a1a !important;
      border: 1px solid #f3e6a1;
      border-radius: 4px;
      white-space: pre-wrap;
      word-break: break-word;
      cursor: text;
    }
    .smart-highlight-note-editor {
      width: 280px;
      min-height: 60px;
      max-height: 200px;
      padding: 6px 8px;
      border: 1px solid #c0c0c0;
      border-radius: 4px;
      font: 12px/1.4 -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif !important;
      background: #ffffff !important;
      color: #1a1a1a !important;
      caret-color: #1a1a1a !important;
      resize: vertical;
      box-sizing: border-box;
      outline: none;
    }
    .smart-highlight-note-editor::placeholder {
      color: #888 !important;
      opacity: 1;
    }
    .smart-highlight-note-editor:focus {
      border-color: #4c8bf5;
      box-shadow: 0 0 0 2px rgba(76,139,245,0.2);
    }
  `;
  (document.head || document.documentElement).appendChild(style);

  // ---------- Messages ----------
  try {
    chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
    if (!msg || !msg.type) return;
    if (msg.type === "HIGHLIGHT_SELECTION") {
      highlightSelection(DEFAULT_COLOR).then(() => sendResponse?.({ ok: true }));
      return true;
    }
    if (msg.type === "REMOVE_HIGHLIGHT") {
      removeHighlight(msg.id).then(() => sendResponse?.({ ok: true }));
      return true;
    }
    if (msg.type === "SET_NOTE") {
      setNote(msg.id, msg.note || "").then(() => sendResponse?.({ ok: true }));
      return true;
    }
    if (msg.type === "RECOLOR_HIGHLIGHT") {
      recolorHighlight(msg.id, msg.color).then(() => sendResponse?.({ ok: true }));
      return true;
    }
    if (msg.type === "GET_HIGHLIGHTS") {
      getHighlights().then(list => sendResponse?.(list));
      return true;
    }
    });
  } catch {
    contextValid = false;
  }

  // ---------- Boot ----------
  restoreAll();
})();
