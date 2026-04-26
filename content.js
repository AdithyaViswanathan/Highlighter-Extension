(function () {
  if (window.__smartHighlighterLoaded) return;
  window.__smartHighlighterLoaded = true;

  const STORAGE_KEY = location.href;
  const HIGHLIGHT_CLASS = "smart-highlight";
  const FLOAT_BTN_CLASS = "smart-highlight-floating-btn";
  const REMOVE_BTN_CLASS = "smart-highlight-remove-btn";
  const CONTEXT_LEN = 40;

  // ---------- Storage ----------
  function getHighlights() {
    return chrome.storage.local.get([STORAGE_KEY]).then(r => r[STORAGE_KEY] || []);
  }
  function setHighlights(list) {
    return chrome.storage.local.set({ [STORAGE_KEY]: list });
  }
  function makeId() {
    return Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
  }

  // ---------- Text index over the page ----------
  function isSkippableParent(el) {
    if (!el) return true;
    const tag = el.nodeName;
    if (tag === "SCRIPT" || tag === "STYLE" || tag === "NOSCRIPT" || tag === "TEXTAREA") return true;
    if (el.closest && el.closest(`.${FLOAT_BTN_CLASS}, .${REMOVE_BTN_CLASS}`)) return true;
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

  // ---------- Wrap a range as a highlight ----------
  function wrapRange(range, id) {
    const startContainer = range.startContainer;
    const endContainer = range.endContainer;
    const startOffset = range.startOffset;
    const endOffset = range.endOffset;
    const root = range.commonAncestorContainer;

    // Collect intersecting text nodes BEFORE we mutate the DOM.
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
      wrapRange(range, h.id);
    } catch (e) {
      console.warn("[Smart Highlighter] restore failed", h, e);
    }
  }

  async function restoreAll() {
    const list = await getHighlights();
    for (const h of list) restoreOne(h);
  }

  // ---------- Create highlight from current selection ----------
  async function highlightSelection() {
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
      wrapRange(range, id);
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
      color: "#ffeb3b",
      createdAt: Date.now()
    });
    await setHighlights(list);
  }

  // ---------- Remove ----------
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

  // ---------- Floating "Highlight" button ----------
  let floatBtn = null;
  function ensureFloatBtn() {
    if (floatBtn) return floatBtn;
    floatBtn = document.createElement("button");
    floatBtn.className = FLOAT_BTN_CLASS;
    floatBtn.type = "button";
    floatBtn.textContent = "🖍 Highlight";
    floatBtn.addEventListener("mousedown", e => e.preventDefault());
    floatBtn.addEventListener("click", e => {
      e.stopPropagation();
      highlightSelection();
      hideFloatBtn();
    });
    document.body.appendChild(floatBtn);
    return floatBtn;
  }
  function hideFloatBtn() {
    if (floatBtn) floatBtn.style.display = "none";
  }
  function showFloatBtnNearSelection() {
    const sel = window.getSelection();
    if (!sel || sel.isCollapsed || sel.rangeCount === 0) return hideFloatBtn();
    const text = sel.toString();
    if (!text.trim()) return hideFloatBtn();
    const range = sel.getRangeAt(0);
    const rect = range.getBoundingClientRect();
    if (rect.width === 0 && rect.height === 0) return hideFloatBtn();
    const btn = ensureFloatBtn();
    btn.style.display = "block";
    const top = window.scrollY + rect.top - 36;
    const left = window.scrollX + rect.left;
    btn.style.top = Math.max(0, top) + "px";
    btn.style.left = Math.max(0, left) + "px";
  }

  document.addEventListener("mouseup", () => setTimeout(showFloatBtnNearSelection, 0));
  document.addEventListener("selectionchange", () => {
    const sel = window.getSelection();
    if (!sel || sel.isCollapsed) hideFloatBtn();
  });
  document.addEventListener("mousedown", e => {
    if (floatBtn && (e.target === floatBtn || floatBtn.contains(e.target))) return;
    hideFloatBtn();
  });
  window.addEventListener("scroll", hideFloatBtn, { passive: true });

  // ---------- Hover-over-highlight "Remove" button ----------
  let removeBtn = null;
  let hoverTarget = null;
  let hideTimer = null;

  function ensureRemoveBtn() {
    if (removeBtn) return removeBtn;
    removeBtn = document.createElement("button");
    removeBtn.className = REMOVE_BTN_CLASS;
    removeBtn.type = "button";
    removeBtn.textContent = "✕ Remove";
    removeBtn.addEventListener("mouseenter", () => clearTimeout(hideTimer));
    removeBtn.addEventListener("mouseleave", scheduleHideRemove);
    removeBtn.addEventListener("mousedown", e => e.preventDefault());
    removeBtn.addEventListener("click", e => {
      e.stopPropagation();
      if (hoverTarget) {
        const id = hoverTarget.dataset.highlightId;
        if (id) removeHighlight(id);
      }
      hideRemoveBtn();
    });
    document.body.appendChild(removeBtn);
    return removeBtn;
  }
  function hideRemoveBtn() {
    if (removeBtn) removeBtn.style.display = "none";
    hoverTarget = null;
  }
  function scheduleHideRemove() {
    clearTimeout(hideTimer);
    hideTimer = setTimeout(hideRemoveBtn, 250);
  }
  function showRemoveBtnFor(span) {
    hoverTarget = span;
    const btn = ensureRemoveBtn();
    const rect = span.getBoundingClientRect();
    btn.style.display = "block";
    const top = window.scrollY + rect.top - 32;
    const left = window.scrollX + rect.left;
    btn.style.top = Math.max(0, top) + "px";
    btn.style.left = Math.max(0, left) + "px";
  }

  document.addEventListener("mouseover", e => {
    const t = e.target;
    if (t && t.classList && t.classList.contains(HIGHLIGHT_CLASS)) {
      clearTimeout(hideTimer);
      showRemoveBtnFor(t);
    }
  });
  document.addEventListener("mouseout", e => {
    const t = e.target;
    if (t && t.classList && t.classList.contains(HIGHLIGHT_CLASS)) {
      scheduleHideRemove();
    }
  });
  window.addEventListener("scroll", hideRemoveBtn, { passive: true });

  // ---------- Styles ----------
  const style = document.createElement("style");
  style.textContent = `
    .${HIGHLIGHT_CLASS} {
      background-color: #ffeb3b;
      border-radius: 2px;
      padding: 0 1px;
      box-decoration-break: clone;
      -webkit-box-decoration-break: clone;
      cursor: pointer;
    }
    .${FLOAT_BTN_CLASS},
    .${REMOVE_BTN_CLASS} {
      position: absolute;
      z-index: 2147483647;
      font: 12px/1.2 -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
      padding: 4px 8px;
      border-radius: 4px;
      border: 1px solid #d0d0d0;
      background: #ffffff;
      color: #222;
      box-shadow: 0 2px 6px rgba(0,0,0,0.15);
      cursor: pointer;
      display: none;
      user-select: none;
    }
    .${FLOAT_BTN_CLASS}:hover,
    .${REMOVE_BTN_CLASS}:hover { background: #f5f5f5; }
  `;
  (document.head || document.documentElement).appendChild(style);

  // ---------- Messages from background / popup ----------
  chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
    if (!msg || !msg.type) return;
    if (msg.type === "HIGHLIGHT_SELECTION") {
      highlightSelection().then(() => sendResponse?.({ ok: true }));
      return true;
    }
    if (msg.type === "REMOVE_HIGHLIGHT") {
      removeHighlight(msg.id).then(() => sendResponse?.({ ok: true }));
      return true;
    }
    if (msg.type === "GET_HIGHLIGHTS") {
      getHighlights().then(list => sendResponse?.(list));
      return true;
    }
  });

  // ---------- Boot ----------
  restoreAll();
})();
