// Muse Tab Title — show the current Muse chat title in the browser tab.
//
// v0.2.0
// v0.2.0 fix: closing the chat bar removed the sidebar rows from the DOM,
// so no title could be determined and the tab fell back to "Muse".
// Now: (1) titles learned per chat ID are cached (memory + localStorage)
// and reused for that ID, (2) the main-pane top-bar title is read directly
// (it stays visible with the chat bar closed), (3) a title already shown
// for the current chat is never reverted just because detection
// temporarily fails.
// Problem: every Muse tab's document.title is "Chat — Rio", so multiple
// open chats are indistinguishable in the tab bar.
// Fix: read the current chat's title from the page and assign it to
// document.title, keeping it in sync across SPA navigation, renames and
// Muse's own title resets.
//
// How the current chat is identified (layered, first hit wins):
//   A. A main-pane title element whose text matches a sidebar row title.
//   B. The sidebar row marked active by attributes/classes
//      (aria-current, aria-selected, data-active, data-selected,
//       data-state=active/selected/current, .active/.selected/.current).
//   C. The sidebar row whose computed background colour differs from the
//      majority of rows (the highlighted current row).
//   D. The sidebar row whose class signature differs from the majority by
//      extra token(s) only.
// Sidebar rows (verified in Muse Chat Organizer work):
//   <div data-testid="hatch-thread-row" role="button" class="group/nav-row ...">
//   title text in span[title] (title attr = full title) or
//   span.min-w-0.truncate. Rows carry no chat UUID; the URL is
//   https://muse.ai/thread/<uuid>.
//
// Fail-soft: if no title can be determined, the tab keeps Muse's own title.

(() => {
  'use strict';
  if (window.__museTabTitleInstalled) return;
  window.__museTabTitleInstalled = true;

  const TAG = '[MTT]';
  const baseTitle = document.title; // Muse's own title, restored when unknown
  let desiredTitle = null;          // title we want the tab to show
  let lastHref = location.href;
  let lastLogSignature = '';
  let lastKnownId = null;           // chat ID that `lastKnownTitle` belongs to
  let lastKnownTitle = '';

  // Per-chat-ID title cache, persisted so a page (re)loaded with the chat
  // bar already closed still knows its title from an earlier visit.
  const CACHE_KEY = 'museTabTitle.cache.v1';
  const titleCache = (() => {
    try {
      const raw = localStorage.getItem(CACHE_KEY);
      const obj = raw ? JSON.parse(raw) : {};
      return (obj && typeof obj === 'object') ? obj : {};
    } catch (e) { return {}; }
  })();

  function cacheLearn(id, title) {
    if (!id || !title || titleCache[id] === title) return;
    titleCache[id] = title;
    const keys = Object.keys(titleCache);
    if (keys.length > 300) keys.slice(0, keys.length - 300).forEach(k => delete titleCache[k]);
    try { localStorage.setItem(CACHE_KEY, JSON.stringify(titleCache)); } catch (e) { /* ignore */ }
  }

  function clean(s) {
    return (s || '').replace(/\s+/g, ' ').trim();
  }

  function chatIdFromUrl() {
    const m = location.pathname.match(/\/thread\/([0-9a-f-]{36}|new)\b/i);
    return m ? m[1] : null;
  }

  function findRows() {
    let rows = [...document.querySelectorAll('[data-testid="hatch-thread-row"]')];
    if (!rows.length) {
      rows = [...document.querySelectorAll('div')].filter(d =>
        ((d.className || '').toString().includes('group/nav-row')));
    }
    return rows;
  }

  function rowTitle(row) {
    const span = row.querySelector('span[title]') || row.querySelector('span.min-w-0.truncate');
    if (!span) return '';
    return clean(span.getAttribute('title') || span.textContent || '');
  }

  // Strategy A: a title element outside the sidebar rows whose text equals
  // one of the row titles (e.g. a header in the main pane).
  function titleFromHeader(rowTitles) {
    const selectors = [
      '[data-testid="hatch-thread-title"]',
      '[data-testid*="thread-title"]',
      '[data-testid*="chat-title"]',
      '[data-testid*="conversation-title"]',
      'header h1', 'header h2',
      'main h1', 'main h2'
    ];
    for (const sel of selectors) {
      let els = [];
      try { els = [...document.querySelectorAll(sel)]; } catch (e) { continue; }
      for (const el of els) {
        if (el.closest('[data-testid="hatch-thread-row"]')) continue;
        const t = clean(el.textContent);
        if (t && rowTitles.includes(t)) return t;
      }
    }
    return '';
  }

  // Strategy A2: read the main-pane top-bar title directly. With the chat
  // bar closed there are no sidebar rows, but the top bar still shows the
  // current chat's title (next to the back / menu icons, seen in Hiroshi's
  // 2026-12-17 screenshot). Candidates are the deepest visible elements in
  // the top strip, right of the chat bar (or of the narrow icon sidebar
  // when the bar is closed), whose text is not a known UI label.
  const UI_LABELS = new Set([
    'Muse', 'Rio', 'Chat — Rio', 'Chat - Rio', 'Search', 'Main chat',
    'Side chats', 'New chat', 'Settings', 'Help', 'Back', 'Menu'
  ]);

  function titleFromTopBar(cachedTitle) {
    let panelRight = 0;
    for (const r of findRows()) {
      const rect = r.getBoundingClientRect();
      if (rect.right > panelRight) panelRight = rect.right;
    }
    const minLeft = panelRight ? panelRight - 8 : 56;
    const candidates = [];
    const els = document.querySelectorAll('div, span, p, h1, h2, button, a');
    for (const el of els) {
      if (el.closest('[data-testid="hatch-thread-row"]')) continue;
      const t = clean(el.textContent);
      if (!t || t.length < 3 || t.length > 200 || UI_LABELS.has(t)) continue;
      // deepest element only: skip if a child carries the same text
      let childSame = false;
      for (const c of el.children) { if (clean(c.textContent) === t) { childSame = true; break; } }
      if (childSame) continue;
      if (el.querySelectorAll('*').length > 4) continue;
      const rect = el.getBoundingClientRect();
      if (rect.top < 0 || rect.top > 100 || rect.bottom > 130) continue;
      if (rect.left < minLeft || rect.width < 30 || rect.height < 10 || rect.height > 70) continue;
      if (cachedTitle && t === cachedTitle) return t;
      candidates.push({ el, t, rect });
    }
    if (!candidates.length) return '';
    candidates.sort((a, b) => {
      const at = ((a.el.className || '').toString().includes('truncate')) ? 0 : 1;
      const bt = ((b.el.className || '').toString().includes('truncate')) ? 0 : 1;
      if (at !== bt) return at - bt;
      if (a.rect.top !== b.rect.top) return a.rect.top - b.rect.top;
      return a.rect.left - b.rect.left;
    });
    return candidates[0].t;
  }

  // Strategy B: explicit active marking on a row.
  function activeRowExplicit(rows) {
    for (const row of rows) {
      if (row.getAttribute('aria-current')) return row;
      if (row.getAttribute('aria-selected') === 'true') return row;
      if (row.dataset && (row.dataset.active === 'true' || row.dataset.selected === 'true')) return row;
      const st = (row.dataset && row.dataset.state) || '';
      if (/^(active|selected|current|open)$/.test(st)) return row;
      const cls = ((row.className || '').toString()).split(/\s+/);
      if (cls.includes('active') || cls.includes('selected') || cls.includes('current')) return row;
      // marking may sit on an inner element
      const inner = row.querySelector('[aria-current], [aria-selected="true"], [data-active="true"], [data-selected="true"]');
      if (inner) return row;
    }
    return null;
  }

  // Strategy C: the one row whose computed background differs from the rest.
  function activeRowByBackground(rows) {
    if (rows.length < 2) return null;
    const byColor = new Map();
    for (const row of rows) {
      const c = getComputedStyle(row).backgroundColor;
      if (!byColor.has(c)) byColor.set(c, []);
      byColor.get(c).push(row);
    }
    if (byColor.size !== 2) return null;
    const groups = [...byColor.values()].sort((a, b) => a.length - b.length);
    // exactly one odd row out -> that is the highlighted current row
    if (groups[0].length === 1) return groups[0][0];
    return null;
  }

  // Strategy D: the one row whose class set is the majority set + extra(s).
  function activeRowByClassSignature(rows) {
    if (rows.length < 3) return null;
    const sig = row => ((row.className || '').toString()).split(/\s+/).filter(Boolean).sort().join(' ');
    const bySig = new Map();
    for (const row of rows) {
      const s = sig(row);
      if (!bySig.has(s)) bySig.set(s, []);
      bySig.get(s).push(row);
    }
    if (bySig.size !== 2) return null;
    const groups = [...bySig.entries()].sort((a, b) => a[1].length - b[1].length);
    if (groups[0][1].length !== 1) return null;
    const majorityTokens = new Set(groups[1][0].split(' '));
    const oddTokens = groups[0][0].split(' ').filter(t => !majorityTokens.has(t));
    // only trust it if the odd row ADDS tokens (a state class), not replaces
    const oddSet = new Set(groups[0][0].split(' '));
    const removed = groups[1][0].split(' ').filter(t => !oddSet.has(t));
    if (oddTokens.length && !removed.length) return groups[0][1][0];
    return null;
  }

  function currentChatTitle() {
    const id = chatIdFromUrl();
    if (!id || id === 'new') return '';
    const rows = findRows();
    const titles = rows.map(rowTitle).filter(Boolean);

    if (titles.length) {
      const fromHeader = titleFromHeader(titles);
      if (fromHeader) return fromHeader;
    }

    // Top-bar title: works with or without the chat bar.
    const fromTopBar = titleFromTopBar(titleCache[id] || '');
    if (fromTopBar) return fromTopBar;

    if (rows.length) {
      const active = activeRowExplicit(rows) || activeRowByBackground(rows) || activeRowByClassSignature(rows);
      if (active) return rowTitle(active);
    }

    // Chat bar closed / rows not rendered: fall back to what we learned
    // for this exact chat ID earlier.
    if (titleCache[id]) return titleCache[id];
    if (lastKnownId === id && lastKnownTitle) return lastKnownTitle;
    return '';
  }

  function debugDump(reason) {
    try {
      const rows = findRows();
      const sig = reason + '|' + rows.map(r => rowTitle(r) + '|' + (r.className || '') + '|' + getComputedStyle(r).backgroundColor).join(';;');
      if (sig === lastLogSignature) return;
      lastLogSignature = sig;
      console.info(TAG, 'no title determined (' + reason + '), url=' + location.href + ' rows=' + rows.length);
      rows.slice(0, 30).forEach((r, i) => {
        console.info(TAG, 'row[' + i + '] title=' + JSON.stringify(rowTitle(r)) +
          ' class=' + JSON.stringify((r.className || '').toString()) +
          ' bg=' + getComputedStyle(r).backgroundColor +
          ' aria-current=' + r.getAttribute('aria-current') +
          ' aria-selected=' + r.getAttribute('aria-selected'));
      });
    } catch (e) { /* fail silently */ }
  }

  function update() {
    if (location.href !== lastHref) lastHref = location.href;
    const id = chatIdFromUrl();
    let title = '';
    try { title = currentChatTitle(); } catch (e) { title = ''; }
    if (title && id && id !== 'new') {
      lastKnownId = id;
      lastKnownTitle = title;
      cacheLearn(id, title);
    }
    desiredTitle = title || null;
    const want = desiredTitle || baseTitle;
    if (document.title !== want) {
      document.title = want;
      console.info(TAG, 'title -> ' + JSON.stringify(want));
    }
    if (!title && chatIdFromUrl() && chatIdFromUrl() !== 'new') debugDump('chat-open');
  }

  // Keep our title when Muse (re)sets its own: watch the <title> element.
  function watchTitleElement() {
    const titleEl = document.querySelector('title');
    if (!titleEl) return false;
    new MutationObserver(() => {
      if (desiredTitle && document.title !== desiredTitle) document.title = desiredTitle;
    }).observe(titleEl, { childList: true, characterData: true, subtree: true });
    return true;
  }
  if (!watchTitleElement()) {
    const headObs = new MutationObserver(() => { if (watchTitleElement()) headObs.disconnect(); });
    headObs.observe(document.documentElement, { childList: true, subtree: true });
  }

  // DOM changes (SPA navigation, renames, sidebar re-render).
  let debounce = null;
  new MutationObserver(() => {
    if (debounce) return;
    debounce = setTimeout(() => { debounce = null; update(); }, 250);
  }).observe(document.documentElement, { childList: true, subtree: true });

  // Belt and braces: navigation + late renders.
  setInterval(update, 1000);
  update();
  console.info(TAG, 'installed v0.2.0');
})();
