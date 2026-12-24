// Reading: pages, PDFs and what stands in the way (sign-ins, security checks, empty shells), plus the pages
// read ahead. readPage, findText and the functions marked self-contained run inside the page.

import { sleep, isBlockedUrl, isWebUrl, withTimeout, inject, settle, host, hostOf, normalizeUrl, openAgentTab, inFrames } from './tabs.js';
import { STORE_PRICE, MONEY } from './money.js';
import { withListings } from './stores.js';
import { loadPdf, pdfSparsePages, pdfPageImages, pdfFind, pdfReading } from './pdf.js';
import { addRead } from './storage.js';

export const MAX_TEXT = 15000;

// ---------------------------------------------------------------------------
// Injected / shared page functions (must be self-contained: they are serialized
// by chrome.scripting.executeScript).

export function readPage(maxLen, docArg, selector, start, part, money) {
  const doc = docArg || document;
  const live = !docArg;
  const CONSENT = '#onetrust-consent-sdk, #CybotCookiebannerDialog, #didomi-host, #usercentrics-root, #cmpbox, #qc-cmp2-container, .fc-consent-root, [id^="sp_message_container"], [id*="cookie-banner" i], [class*="cookie-banner" i], [id*="cookie-consent" i], [class*="cookie-consent" i], [id*="cookiebanner" i], [class*="cookiebanner" i], [role="dialog"][aria-label*="cookie" i], [role="dialog"][aria-label*="consent" i]';
  const title = (doc.title || '').trim();
  const url = live ? location.href : '';
  // A long page is cut. For read_url (part given, or a fetched page) it's read in parts: pages "2"
  // gives the next one, cut at a line break. On the user's tab (read_tab) the cut says where to read
  // on with start=, and lists the sections further down with their positions: the answer to "what
  // does this say about the economy?" is usually in a section past the cut, which find= only shows
  // in snippets.
  const from = Math.max(0, Math.floor(Number(start) || 0));
  const cut = (t, limit, box) => {
    const total = t.length;
    if (part || !live) {
      if (total <= limit) return t;
      const next = (a) => {
        const end = a + limit;
        const nl = t.lastIndexOf('\n', end);
        return end >= total ? total : nl > a + limit * 0.8 ? nl : end;
      };
      let a = 0;
      for (let i = 1; i < (part || 1) && a < total; i++) a = next(a);
      const b = next(a);
      const range = `characters ${a + 1}-${b} of ${total}`;
      return (a ? `[Part ${part}: ${range}.]\n\n` : '') + t.slice(a, b).trim()
        + (b < total ? `\n\n[Truncated: ${range}.${part ? ` Read the rest with read_url pages "${part + 1}".` : ''}]` : '');
    }
    if (!from && total <= limit) return t;
    let end = Math.min(total, from + limit);
    const nl = t.lastIndexOf('\n', end);
    if (end < total && nl > from + limit * 0.8) end = nl;
    let out = (from ? `[Characters ${from.toLocaleString('en-US')}-${end.toLocaleString('en-US')} of ${total.toLocaleString('en-US')}.]\n\n` : '') + t.slice(from, end);
    if (end >= total) return out;
    const later = [];
    let at = 0;
    let size = 0;
    for (const h of box.querySelectorAll('h1, h2, h3, h4, h5, h6, [role="heading"]')) {
      const name = (h.innerText || '').replace(/\s+/g, ' ').trim();
      const i = name ? t.indexOf(name, at) : -1;
      if (i < 0) continue;
      at = i + name.length;
      if (i < end || later.length >= 60 || (size += name.length + 20) > 2500) continue;
      later.push(`${name.replace(/[¶#]$/, '')} (start=${i})`);
    }
    // A long table past the cut is easier to get whole with all_rows.
    let table = '';
    const big = [...box.querySelectorAll('table')].filter((x) => !x.matches('.infobox, .navbox, .sidebar, .vertical-navbox') && !x.closest('nav, aside')).sort((a, b) => b.rows.length - a.rows.length)[0];
    if (big && big.rows.length >= 40) {
      let sel = big.id ? `#${CSS.escape(big.id)}` : [...big.classList].map((c) => `table.${CSS.escape(c)}`).find((s) => doc.querySelectorAll(s).length === 1);
      if (!sel) {
        const marked = (value) => `table[data-rold-table="${CSS.escape(value)}"]`;
        let value = big.getAttribute('data-rold-table');
        // Keep the hint valid when another read needs to mark a different table on the same page.
        if (!value || doc.querySelectorAll(marked(value)).length !== 1) {
          value = crypto.getRandomValues(new Uint32Array(4)).join('-');
          big.setAttribute('data-rold-table', value);
        }
        sel = marked(value);
      }
      table = ` For its table of ${big.rows.length} rows, read_tab all_rows=true selector="${sel}" gives every row, one per line.`;
    }
    return out + `\n\n[Cut at character ${end.toLocaleString('en-US')} of ${total.toLocaleString('en-US')}. To read on, call read_tab with start=${end}${later.length ? ', or at a section further down: ' + later.join(' · ') : ''}. Several starts can be read in one turn. For one detail, find= is quicker.${table}]`;
  };
  let missed = '';
  if (selector) {
    let el = null;
    try { el = doc.querySelector(selector); } catch {}
    if (el) {
      const t = (el.innerText || el.textContent || '').replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim();
      return { title, url, text: cut(t, maxLen, el) };
    }
    // A guessed selector that misses shouldn't cost another call: read the whole page instead.
    missed = '[Nothing matches the selector ' + selector + ', so this is the whole page.]\n\n';
  }
  // Prefer the page's main region over an earlier nested article, such as a customer review.
  const main = doc.querySelector('main, [role="main"]') || doc.querySelector('article');
  const root = main && (main.textContent || '').trim().length > 400 ? main : doc.body;
  if (!root) return { title, url, text: '' };
  // Prices with the cents in a superscript (U$S 1.135<sup>83</sup>) flatten to "1.13583", a
  // hundred times the price. Put a decimal mark before such cents while the text is read.
  const markCents = (el) => {
    const added = [];
    const en = /^en/i.test(doc.documentElement?.lang || '');
    const sups = el.querySelectorAll('sup, [class*="cents" i]');
    for (let i = 0; i < sups.length && i < 500; i++) {
      const s = sups[i];
      if (s.firstElementChild || !/^\d{2}$/.test((s.textContent || '').trim())) continue;
      let p = s;
      while (p && p !== el && !p.previousSibling) p = p.parentNode;
      const before = (p && p !== el ? p.previousSibling.textContent || '' : '').trimEnd();
      if (!/\d$/.test(before)) continue;
      const mark = /\d,\d{3}$/.test(before) ? '.' : /\d\.\d{3}$/.test(before) ? ',' : en ? '.' : ',';
      const t = doc.createTextNode(mark);
      s.insertBefore(t, s.firstChild);
      added.push(t);
    }
    return added;
  };
  // Tables and definition lists come out one row per line: "Weight | 162 g | 190 g", "Weight: 190 g".
  // Read cell by cell they lose which value belongs to which column (two phones side by side, a
  // spec sheet's models) and glue labels to values ("Release dateJanuary 30", a benchmark name
  // into its score). Spanned cells are repeated so every row keeps its columns lined up.
  const TABLE_SEL = 'table, [role="table"], [role="grid"], [role="treegrid"]';
  const oneLine = (s) => s.split('\n').map((l) => l.replace(/[ \t ]+/g, ' ').replace(/^(#+|-) /, '').trim()).filter(Boolean)
    .reduce((a, l) => (a ? a + (/^[,.;)]/.test(l) ? '' : /[:;,(]$/.test(a) ? ' ' : '; ') + l : l), '');
  const flat = (el, cellText) => {
    if (el.tagName === 'DL') {
      const out = [];
      const items = el.querySelectorAll(':scope > dt, :scope > dd, :scope > div > dt, :scope > div > dd');
      if (!items.length) return '';
      for (const c of items) {
        const t = oneLine(cellText(c));
        if (c.tagName === 'DT' || !out.length) out.push({ k: c.tagName === 'DT' ? t : '', v: c.tagName === 'DT' ? [] : [t] });
        else out[out.length - 1].v.push(t);
      }
      const lines = out.map(({ k, v }) => [k.replace(/:$/, ''), v.filter(Boolean).join('; ')].filter(Boolean).join(': '));
      return lines.some((l) => l.length > 800) ? '' : lines.filter(Boolean).join('\n');
    }
    const aria = el.tagName !== 'TABLE';
    if (!aria && /^(presentation|none)$/.test(el.getAttribute('role') || '')) return '';
    const own = (e) => e.closest(TABLE_SEL) === el;
    const rows = aria ? [...el.querySelectorAll('[role="row"]')].filter(own) : [...el.rows];
    if (!rows.length || rows.length > 1500) return '';
    const grid = [];
    for (let r = 0; r < rows.length; r++) {
      const cells = aria
        ? [...rows[r].querySelectorAll('[role="cell"], [role="gridcell"], [role="columnheader"], [role="rowheader"]')].filter((c) => c.closest('[role="row"]') === rows[r])
        : [...rows[r].cells];
      grid[r] = grid[r] || [];
      let col = 0;
      for (const c of cells) {
        while (grid[r][col] !== undefined) col++;
        const t = oneLine(cellText(c));
        if (t.length > 1500 && !aria) return ''; // a layout table holding the page: read it as blocks
        const rs = Math.min(Number(aria ? c.getAttribute('aria-rowspan') : c.rowSpan) || 1, rows.length - r, 100);
        const cs = Math.min(Number(aria ? c.getAttribute('aria-colspan') : c.colSpan) || 1, 30);
        // A long value spread over several columns (one spec shared by every model) is said once,
        // and so is a row label spread over the first columns ("Weight | Weight | 2.8 lb").
        const label = c.tagName === 'TH' || /^(row|column)header$/.test(c.getAttribute('role') || '');
        for (let i = 0; i < rs; i++) for (let j = 0; j < cs; j++) (grid[r + i] = grid[r + i] || [])[col + j] = j && (t.length > 40 || (label && col + j < 3)) ? null : t;
        col += cs;
      }
    }
    if (grid.every((row) => row.length < 2)) return '';
    return grid.map((row) => {
      const cells = Array.from(row, (t) => t ?? '').filter((t, i) => row[i] !== null);
      while (cells.length && !cells[cells.length - 1]) cells.pop();
      // A full-width row (a section title spanning every column) once, not once per column.
      return cells.every((t) => t === cells[0]) ? cells[0] || '' : cells.join(' | ');
    }).filter(Boolean).join('\n');
  };
  // Tab panels and collapsed sections (a spec sheet's 13-inch / 15-inch tabs, "All specs" folded
  // away): which tab a panel belongs to, so two models' specs don't read as one list.
  const controlled = new Set();
  doc.querySelectorAll('[role="tab"][aria-controls], [aria-expanded][aria-controls]').forEach((t) => {
    for (const id of (t.getAttribute('aria-controls') || '').split(/\s+/)) if (id) controlled.add(id);
  });
  // A panel with content, not a menu folded away (those are mostly links).
  const isPanel = (p) => {
    if (p.getAttribute('role') !== 'tabpanel' && !(p.id && controlled.has(p.id))) return false;
    if (p.matches('[role="menu"], [role="listbox"], [role="dialog"], [role="navigation"]') || p.closest('nav, header, footer, [role="navigation"], [role="banner"]')) return false;
    // Carousel slides are marked as tab panels too: with no tab, no name and no tab list near, it's a slide.
    if (p.matches('.swiper-slide, .slick-slide, [aria-roledescription="slide"]')) return false;
    if (!controlled.has(p.id) && !p.getAttribute('aria-labelledby') && !p.getAttribute('aria-label')) {
      let near = false;
      for (let a = p.parentElement, n = 0; a && n < 3 && !near; a = a.parentElement, n++) near = !!a.querySelector(':scope > [role="tablist"], :scope > * > [role="tablist"]');
      if (!near) return false;
    }
    const all = (p.textContent || '').replace(/\s+/g, '').length;
    let links = 0;
    for (const a of p.querySelectorAll('a')) links += (a.textContent || '').replace(/\s+/g, '').length;
    return all >= 40 && links < all * 0.5;
  };
  const panelName = (p) => {
    const by = (p.getAttribute('aria-labelledby') || '').trim();
    const named = by.split(/\s+/).map((id) => doc.getElementById(id)?.textContent.trim()).filter(Boolean).join(' ');
    let tab = null;
    try { tab = p.id && doc.querySelector(`[aria-controls~="${CSS.escape(p.id)}"]`); } catch {}
    return (named || (/\s/.test(by) ? by : '') || p.getAttribute('aria-label') || tab?.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 80);
  };
  // Text of a detached element (a fetched page, a hidden panel): headings, list items, blocks.
  const BLOCK = /^(P|DIV|SECTION|ARTICLE|LI|UL|OL|TR|TABLE|PRE|BLOCKQUOTE|BR|HR|DT|DD|DL|FIGCAPTION|FIGURE|HEADER|MAIN|H[1-6])$/;
  // Line breaks in the HTML source are just spaces (except in <pre>): kept, they put every cell and
  // link of a pretty-printed page on a line of its own. Code keeps its indentation (Python depends
  // on it): leading spaces are held as \u0001 until the whitespace clean-up has run.
  const staticText = (node, tables = true) => {
    const parts = [];
    (function walk(n) {
      for (const c of n.childNodes) {
        if (c.nodeType === 3) parts.push(c.nodeValue.replace(/\s+/g, ' '));
        else if (c.nodeType === 1) {
          const tag = c.tagName;
          if (tag === 'PRE') {
            parts.push('\n' + c.textContent.replace(/\t/g, '  ').replace(/^ +/gm, (m) => '\u0001'.repeat(m.length)).replace(/ +$/gm, '') + '\n');
            continue;
          }
          if (tables && (tag === 'DL' || c.matches(TABLE_SEL)) && !c.querySelector(TABLE_SEL)) {
            const t = flat(c, (x) => staticText(x, false));
            if (t) { parts.push('\n' + t + '\n'); continue; }
          }
          if (tables && c.getAttribute('role') === 'tabpanel' && isPanel(c)) {
            const name = panelName(c);
            if (name) parts.push(`\n\n[Tab: ${name}]\n`);
          }
          if (/^H[1-6]$/.test(tag)) parts.push('\n\n' + '#'.repeat(+tag[1]) + ' ');
          else if (tag === 'LI') parts.push('\n- ');
          else if (BLOCK.test(tag)) parts.push('\n');
          walk(c);
          if (BLOCK.test(tag)) parts.push('\n');
        }
      }
    })(node);
    return parts.join('');
  };
  let text;
  let hiddenText = '';
  if (live && root.innerText) {
    // The marks are taken out again in the same task, so the page never shows them.
    let marks = [];
    try { marks = markCents(root); } catch {}
    // Folded <details> sections (a support site's "Power Specifications", an FAQ) hold their text
    // but innerText skips it. Show them for this one read, without opening them (no toggle events).
    try {
      if (root.querySelector('details:not([open])')) {
        const st = doc.createElement('style');
        st.textContent = 'details:not([open])::details-content{content-visibility:visible !important;display:block !important;height:auto !important}';
        (doc.head || doc.documentElement).appendChild(st);
        marks.push(st);
      }
    } catch {}
    // Parts a page leaves undrawn until they are scrolled to (content-visibility: auto) have no
    // innerText, and in a tab in the background they are never drawn: a cinema's showtimes read as empty.
    try {
      const st = doc.createElement('style');
      st.textContent = '*{content-visibility:visible !important}';
      (doc.head || doc.documentElement).appendChild(st);
      marks.push(st);
    } catch {}
    text = root.innerText;
    // A cookie/consent banner (OneTrust, Didomi, Cookiebot, a site's own) is read ahead of the
    // article when it sits in the body: take its text out.
    try {
      for (const b of doc.querySelectorAll(CONSENT)) {
        const t = (b.innerText || '').trim();
        if (t.length > 40 && t.length < 4000) text = text.replace(t, '');
      }
    } catch {}
    // innerText skips shadow DOM (web components: Reddit, YouTube, many design systems). If the
    // page has shadow roots, walk them too and keep whichever reading has more.
    let hosts = 0;
    const all = root.querySelectorAll('*');
    for (let i = 0; i < all.length && i < 20000 && !hosts; i++) if (all[i].shadowRoot) hosts++;
    if (hosts) {
      const BLK = /^(P|DIV|SECTION|ARTICLE|LI|UL|OL|TR|TABLE|PRE|BLOCKQUOTE|BR|HR|DT|DD|DL|FIGCAPTION|FIGURE|HEADER|FOOTER|NAV|MAIN|ASIDE|FORM|H[1-6])$/;
      const out = [];
      let n = 0;
      const walk = (node) => {
        const kids = node.tagName === 'SLOT' ? node.assignedNodes({ flatten: true }) : node.childNodes;
        for (const c of kids) {
          if (++n > 40000) return;
          if (c.nodeType === 3) { out.push(c.nodeValue); continue; }
          if (c.nodeType !== 1 || /^(SCRIPT|STYLE|NOSCRIPT|TEMPLATE|SVG|CANVAS|IFRAME)$/i.test(c.tagName)) continue;
          if (c.checkVisibility && !c.checkVisibility() && getComputedStyle(c).display !== 'contents') continue;
          const blk = BLK.test(c.tagName);
          if (/^H[1-6]$/.test(c.tagName)) out.push('\n\n' + '#'.repeat(+c.tagName[1]) + ' ');
          else if (c.tagName === 'LI') out.push('\n- ');
          else if (blk) out.push('\n');
          else if (/^(TD|TH)$/.test(c.tagName)) out.push('\t');
          walk(c.shadowRoot || c);
          if (blk) out.push('\n');
        }
      };
      walk(root);
      const deep = out.join('');
      if (deep.replace(/\s+/g, '').length > text.replace(/\s+/g, '').length * 1.1 + 100) text = deep;
    }
    // Tables and definition lists as rows (see flat): each one's on-screen text is swapped for its
    // rows. Only the innermost ones: a layout table around the page stays as it reads.
    try {
      const lists = root.querySelectorAll(`${TABLE_SEL}, dl`);
      let cells = 0;
      for (let i = 0; i < lists.length && i < 150 && cells < 6000; i++) {
        const el = lists[i];
        if (el.querySelector(TABLE_SEL)) continue;
        const raw = (el.innerText || '').trim();
        const at = raw ? text.indexOf(raw) : -1;
        if (at < 0) continue;
        cells += el.querySelectorAll('td, th, [role="cell"], [role="gridcell"], dd').length;
        const t = flat(el, (c) => c.innerText || '');
        if (t) text = text.slice(0, at) + t + text.slice(at + raw.length);
      }
      // Tabs not selected and sections folded away aren't on screen, so innerText leaves them
      // out: add their text after the page's (see below), named, so a spec sheet's other model
      // or its folded "All specs" isn't lost.
      const added = [];
      const seen = new Set();
      for (const p of root.querySelectorAll('[role="tabpanel"], [id]')) {
        if (hiddenText.length > 6000) break;
        if (!isPanel(p) || !p.checkVisibility || p.checkVisibility() || added.some((a) => a.contains(p))) continue;
        const copy = p.cloneNode(true);
        copy.querySelectorAll('script,style,noscript,svg,canvas,iframe,template').forEach((e) => e.remove());
        const t = staticText(copy).replace(/[ \t ]+/g, ' ').replace(/ *\n */g, '\n').replace(/\n{3,}/g, '\n\n').trim();
        if (t.length < 40 || seen.has(t)) continue;
        seen.add(t);
        added.push(p);
        const name = panelName(p);
        hiddenText += `\n\n[Not on screen: ${name ? `the “${name}” tab or section` : 'a hidden tab or folded section'}, as the page holds it]\n${t.slice(0, 6000 - hiddenText.length)}`;
      }
    } catch {}
    marks.forEach((t) => t.remove());
  } else {
    const clone = root.cloneNode(true);
    // Blogger sites (*.googleblog.com: Chrome Releases, the Google blogs) keep a post's body in a
    // <script type="text/template"> that their scripts draw: as fetched, the post would be empty.
    clone.querySelectorAll('.post-content > script[type="text/template"], [itemprop="articleBody"] > script[type="text/template"]').forEach((s) => {
      const div = doc.createElement('div');
      div.innerHTML = s.textContent;
      s.replaceWith(div);
    });
    clone
      .querySelectorAll('script,style,noscript,svg,canvas,iframe,template,nav,footer,aside,form,sup.reference,.navbox,.vertical-navbox,.sidebar,' + CONSENT)
      .forEach((e) => e.remove());
    // Language pickers (Wikipedia's ~200 "other languages" links, a site's country editions) are a
    // long list that says nothing and pushes the article out of the reading.
    const langs = new Map();
    clone.querySelectorAll('a[hreflang]').forEach((a) => { const l = a.closest('ul, ol'); if (l) langs.set(l, (langs.get(l) || 0) + 1); });
    for (const [l, n] of langs) if (n >= 5 && n * 2 >= l.querySelectorAll('a').length) l.remove();
    // A site header that is mostly links (a mega menu of every product line) is navigation, not content.
    clone.querySelectorAll('header, [role="banner"]').forEach((h) => {
      const all = (h.textContent || '').replace(/\s+/g, '').length;
      if (all < 200 || h.querySelector('h1')) return;
      let links = 0;
      for (const a of h.querySelectorAll('a')) links += (a.textContent || '').replace(/\s+/g, '').length;
      if (links > all * 0.6) h.remove();
    });
    // Hidden bits go too (sort keys, tooltips, duplicates for small screens), except the panels of
    // tabs and folded sections: a spec sheet's other tabs are content, only not selected yet.
    // A big block hidden only by an inline style may be the page waiting for its scripts: kept.
    clone.querySelectorAll('[aria-hidden="true"], [hidden], [style*="display:none" i], [style*="display: none" i]').forEach((e) => {
      if (isPanel(e)) return;
      // A schedule's other days, in the page but hidden until their button is pressed.
      const t = e.textContent || '';
      if (t.length < 6000 && /\b\d{1,2}:\d{2}\b/.test(t)) {
        const iso = [...e.attributes].map((a) => /^\d{4}-\d{2}-\d{2}$/.exec(a.value)?.[0]).find(Boolean);
        // The block of something not on today at all: its days inside carry their own mark.
        if ([...e.querySelectorAll('[hidden]')].some((x) => /\b\d{1,2}:\d{2}\b/.test(x.textContent || ''))) return;
        if (iso || /^.{0,60}\b(?:lunes|martes|mi[eé]rcoles|jueves|viernes|s[aá]bado|domingo|monday|tuesday|wednesday|thursday|friday|saturday|sunday)\b.{0,12}\d/i.test(t.trim())) {
          e.prepend(doc.createTextNode(` [Another day${iso ? `, ${iso}` : ''}: hidden on the page until it is picked] `));
          return;
        }
      }
      if (!e.matches('[hidden], [aria-hidden="true"]') && (e.textContent || '').length > 300) return;
      e.remove();
    });
    try { markCents(clone); } catch {}
    text = staticText(clone);
  }
  text = text
    .replace(/(\S)\t+(?=\S)/g, '$1 | ') // innerText puts a tab between table cells
    // A rolling number (like an odometer widget) is one digit per line, 0-9 over and over.
    .replace(/(?:^|\n)(?:[0-9.,]\n){10,}[0-9.,]?(?=\n|$)/g, (run) => (new Set(run.split('\n')).size < run.split('\n').length * 0.6 ? '\n' : run))
    .replace(/[ \t ]+/g, ' ')
    // Keep empty cells between values so the values stay under their own headings.
    .replace(/( \| ?)+(?=\n|$)/g, '')
    .replace(/ *\n */g, '\n')
    .replace(/^[-–•·|]+$/gm, '') // lone dashes where a page's icons and separators were
    .replace(/\n{3,}/g, '\n\n')
    // A list item whose text sits in its own block ("-" alone, then the line) is one line.
    .replace(/^- ?\n+(?=[^\s-])/gm, '- ')
    // The same for a heading whose text sits in its own block.
    .replace(/^(#{1,6}) ?\n+(?=[^\s#])/gm, '$1 ')
    .replace(/\n\n(?=- )/g, '\n') // a list is one line per item, not one per two
    .trim()
    .replace(/\u0001/g, ' ');
  // Carousels often clone their entire visible card list to create an endless scroll.
  // Keep the first copy and say that another was omitted; never collapse table rows.
  // Matching whole consecutive blocks avoids merging different offers with similar titles.
  {
    const lines = text.split('\n');
    const out = [];
    let checks = 0;
    for (let i = 0; i < lines.length;) {
      let repeated = 0;
      if (lines[i] && checks < 25000) {
        for (let n = 4; n <= 120 && i + n * 2 <= lines.length && checks < 25000; n++) {
          checks++;
          if (lines[i] !== lines[i + n]) continue;
          const block = lines.slice(i, i + n);
          if (block.join('\n').length < 120 || block.some((line) => line.includes(' | '))) continue;
          if (block.every((line, j) => line === lines[i + n + j])) { repeated = n; break; }
        }
      }
      if (repeated) {
        out.push(...lines.slice(i, i + repeated), '[Repeated block omitted.]');
        i += repeated * 2;
      } else out.push(lines[i++]);
    }
    text = out.join('\n');
  }
  // Store and marketplace results (dozens of prices) get twice the room, so one read covers the
  // whole results page instead of cutting it halfway and sending the agent into each listing.
  const prices = (text.slice(from, from + maxLen * 2).match(new RegExp(money.price, 'g')) || []).length;
  const limit = prices >= 20 ? maxLen * 2 : maxLen;
  text = cut(text, limit, root);
  if (!from && (part || 1) <= 1) text += hiddenText;
  // A page that is only a "download the menu / brochure / form" button: the file's address is the
  // content, but a link's href never shows in the text. List the files (PDF, Office, images) it points to.
  if (!from && text.length < 600) {
    const files = [...new Set(Array.from(root.querySelectorAll('a[href]')).map((a) => (live ? a.href : a.getAttribute('href')) || '')
      .filter((h) => /\.(pdf|docx?|xlsx?|pptx?|jpe?g|png|webp)($|[?#])/i.test(h.split('#')[0])))].slice(0, 5);
    if (files.length) text += '\n\nFiles linked here (read_url opens PDFs and images):\n' + files.join('\n');
  }
  const normalized = (value) => value.replace(/\s+/g, ' ').trim().toLowerCase();
  const plain = normalized(text);
  const priceLabel = /[$€£¥]\s*\d|\b(?:price|precio|cash only|card only|only with|solo con|installments?|cuotas?|discount|descuento|label|etiqueta)\b/i;
  const imageLabels = !from && !missed && Array.from(root.querySelectorAll('img[alt], img[title], [role="img"][aria-label]')).some((img) => {
    if (img.closest('[hidden], [aria-hidden="true"], nav, footer') || (live && img.checkVisibility && !img.checkVisibility())) return false;
    const label = normalized(img.getAttribute('alt') || img.getAttribute('aria-label') || img.getAttribute('title') || '');
    return priceLabel.test(label) && !plain.includes(label);
  });
  if (!live) return { title, url, text: missed + text, imageLabels };
  // For read_tab: the frame's size (to skip hidden frames), whether this is a PDF viewer, and
  // PDFs shown inside the page (an invoice in an <embed>, a report in an <iframe>).
  const embeds = [];
  for (const el of doc.querySelectorAll('embed[src], object[data], iframe[src]')) {
    const src = el.src || el.data || '';
    const r = el.getBoundingClientRect();
    if (r.width < 80 || r.height < 80) continue;
    if (/pdf/i.test(el.type || '') || /\.pdf($|[?#])/i.test(src.split('#')[0])) embeds.push(src);
  }
  // Charts and drawings (canvas, big SVGs): their content isn't in the text.
  let visuals = 0;
  for (const el of doc.querySelectorAll('canvas, svg')) {
    if (el.tagName.toLowerCase() === 'svg' && el.ownerSVGElement) continue;
    const r = el.getBoundingClientRect();
    if (r.width >= 160 && r.height >= 110 && ++visuals >= 20) break;
  }
  // Tables and lists that keep only the rows on screen (virtual scrolling): the rest isn't in the text.
  let lazy = '';
  const grid = doc.querySelector('[aria-rowcount]');
  if (grid) {
    const total = Number(grid.getAttribute('aria-rowcount'));
    const shown = grid.querySelectorAll('[role="row"], tr').length;
    if (total > shown + 2) lazy = `${shown} of ${total} rows are loaded`;
  }
  if (!lazy) {
    const checked = new Set();
    const rows = doc.querySelectorAll('[role="row"], tr, [role="listitem"]');
    for (let i = 0; i < rows.length && i < 400 && !lazy; i += 5) {
      let p = rows[i].parentElement;
      for (let d = 0; p && d < 6 && !lazy; d++, p = p.parentElement) {
        if (checked.has(p)) break;
        checked.add(p);
        if (p.clientHeight < 150 || p.scrollHeight < p.clientHeight * 1.5 || !/(auto|scroll|overlay)/.test(getComputedStyle(p).overflowY)) continue;
        const inner = p.querySelectorAll('[role="row"], tr, [role="listitem"]');
        const rh = inner[0]?.getBoundingClientRect().height || 0;
        if (inner.length >= 3 && rh > 0 && inner.length * rh < p.scrollHeight * 0.6) lazy = `a scrolling list shows ${inner.length} rows at a time`;
      }
    }
  }
  return {
    title, url, text: missed + text, imageLabels,
    w: innerWidth, h: innerHeight,
    pdf: doc.contentType === 'application/pdf',
    embeds: [...new Set(embeds)].slice(0, 3),
    visuals, lazy,
  };
}

// Passages of a page's text that mention a phrase (or, failing that, all of its words).
// Self-contained: injected with chrome.scripting.
function findText(query, selector) {
  let root = document.body || document.documentElement;
  if (selector) { try { root = document.querySelector(selector) || root; } catch {} }
  const text = String(root.innerText || root.textContent || '');
  const norm = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/\s+/g, ' ');
  const q = norm(query.trim().replace(/^@/, '')).trim();
  const words = q.split(' ').filter((w) => w.length > 1);
  const inner = (el) => el.innerText || el.textContent || '';
  const heading = 'h1, h2, h3, h4, h5, h6, [role="heading"]';
  // A matching heading often names a section whose actual answer is in the next paragraph or table.
  // Follow nearby sibling blocks, including those after a heading wrapper, up to the next heading.
  const section = (el, title) => {
    let passage = title;
    for (let i = 0; i < 8 && passage.length < 1300; i++) {
      while (!el.nextElementSibling && el.parentElement && el.parentElement !== root) el = el.parentElement;
      el = el.nextElementSibling;
      if (!el || !root.contains(el) || el.matches(heading) || el.querySelector(heading)) break;
      if (!el.getClientRects().length || el.closest('nav, footer, [hidden], [aria-hidden="true"]')) continue;
      const block = (el.innerText || '').trim().replace(/\t+/g, ' | ').replace(/\n{3,}/g, '\n\n');
      if (block) passage += '\n' + block;
    }
    return passage.length > 1300 ? passage.slice(0, 1300) + '…' : passage;
  };
  // Each hit is the smallest box around the match with some substance (a post, a table row, a
  // paragraph), so what belongs together stays together.
  const search = (fits) => {
    const seen = new Set();
    const out = [];
    const sections = [];
    // Syntax highlighters split expressions across spans, so no single text node may contain
    // the query. Search the rendered code block as a whole and keep its line breaks.
    for (const el of root.querySelectorAll('pre, code')) {
      if (el.closest('pre') && el.tagName !== 'PRE') continue;
      if (!el.getClientRects().length || el.closest('[hidden], [aria-hidden="true"]') ||
          (el.checkVisibility && !el.checkVisibility({ visibilityProperty: true, checkVisibilityCSS: true }))) continue;
      const t = (el.innerText || '').trim();
      if (!t || !fits(norm(t))) continue;
      seen.add(el);
      const at = Math.max(0, norm(t).indexOf(words[0] || q) - 250);
      out.push(t.length <= 1300 ? t : (at ? '…' : '') + t.slice(at, at + 1300) + (at + 1300 < t.length ? '…' : ''));
    }
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    const first = words[0] || q;
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      if (!norm(n.nodeValue).includes(first)) continue;
      let el = n.parentElement;
      if (!el || /^(SCRIPT|STYLE|NOSCRIPT|TEMPLATE)$/.test(el.tagName)) continue;
      const unit = (e) => /^(TR|LI|ARTICLE|DT|DD|P)$/.test(e.tagName) || e.matches(heading) || /^(row|listitem|article)$/.test(e.getAttribute('role') || '');
      // A link or bold word inside a long paragraph climbs to its paragraph: stopping at the link
      // gave bare "national football team" hits and hid the paragraph from later matches.
      const inline = (e) => /^inline/.test(getComputedStyle(e).display);
      while (el && el !== root && el.parentElement && !(fits(norm(inner(el))) && (unit(el) || inner(el).trim().length >= 60))) {
        if (fits(norm(inner(el))) && !inline(el) && inner(el.parentElement).length > 1500) break; // don't swallow a whole list
        el = el.parentElement;
      }
      if (!el || !fits(norm(inner(el))) || seen.has(el)) continue;
      if ([...seen].some((s) => s.contains(el) || el.contains(s))) continue;
      seen.add(el);
      // A long paragraph is cut around the match, not at its start, so the match is in the passage.
      const t = inner(el).replace(/[ \t]+/g, ' ').replace(/\n{2,}/g, '\n').trim();
      if (sections.length < 4 && el.matches(heading) && el.getClientRects().length && !el.closest('nav, footer, [role="navigation"]')) {
        sections.push(section(el, t));
        continue;
      }
      const at = Math.max(0, norm(t).indexOf(first) - 250);
      out.push(t.length <= 700 ? t : (at ? '…' : '') + t.slice(at, at + 700) + (at + 700 < t.length ? '…' : ''));
    }
    return [...sections, ...out];
  };
  let hits = search((t) => t.includes(q));
  let byWords = false;
  if (!hits.length && words.length > 1) { hits = search((t) => words.every((w) => t.includes(w))); byWords = true; }
  const loading = /loading|load more|show more/i.test(text.slice(-200));
  let shadow = false;
  if (!hits.length) {
    const all = root.querySelectorAll('*');
    for (let i = 0; i < all.length && i < 20000 && !shadow; i++) shadow = !!all[i].shadowRoot;
  }
  return { title: document.title, url: location.href, hits: hits.slice(0, 25), total: hits.length, words: byWords && hits.length > 0, chars: text.length, loading, shadow, pdf: document.contentType === 'application/pdf' };
}

// Waits until the page's text is there and has stopped growing. Shops and news sites keep
// loading images, ads and trackers long after the text is on screen, so waiting for the
// tab to finish loading can take many seconds longer than reading needs.
// On a store that answers in a tab (Mercado Libre), a few hundred steady characters aren't
// enough: a first visit shows a shell (the header, "Enviar a …") or a stop page that reloads by
// itself into the results a few seconds later. There the page counts as loaded once prices or
// result cards are on it, the site says nothing matched, or it shows a security check.
export const ERROR_PAGE = /showing error page/i;
export async function waitForText(tabId, ctx, timeout = 20000, needPrices = false) {
  const start = Date.now();
  let last = -1;
  let steady = 0;
  let botSince = 0;
  let lastCount = 0;
  let lastRes = -1;
  while (Date.now() - start < timeout) {
    await sleep(300);
    if (ctx?.signal?.aborted) throw new DOMException('Aborted', 'AbortError');
    const t = await chrome.tabs.get(tabId).catch(() => null);
    if (!t) return;
    if (isBlockedUrl(t.url)) return; // reading it reports the block
    if (!isWebUrl(t.url)) continue;
    if (wallUrl(t.url)) return; // a security check: reading it reports it
    const store = needPrices && !wantsTab(t.url);
    let p = null;
    try {
      const [r] = await withTimeout(chrome.scripting.executeScript({
        target: { tabId },
        injectImmediately: true,
        func: pageProgress,
        args: [store ? { empty: STORE_EMPTY.source, price: STORE_PRICE.source } : null, MONEY],
      }), 2000, 'probe');
      p = r?.result || null;
    } catch (e) {
      if (t.status === 'complete' && ERROR_PAGE.test(e.message)) return 'failed'; // the browser's own error page: nothing more will come
    }
    // A captcha frame that is all the page shows for several seconds (Datadome on Reuters, El Pais)
    // won't pass by itself: don't wait out the whole timeout.
    if (p?.bot) { botSince ||= Date.now(); if (Date.now() - botSince > 5000) return 'bot'; } else botSince = 0;
    // A visible loading message is stronger evidence than a stable page shell.
    if (p?.failed) return; // An explicit error overrides a stale loading label.
    if (p?.loading && Date.now() - start < Math.min(timeout, 12000)) continue;
    // A store's results list is complete once the page has loaded: read it now, without
    // waiting for the drawn text to settle (it may never be drawn in the background).
    // While still loading, give the rest of the data a moment to arrive.
    if (p?.listed && wantsTab(t.url) && (t.status === 'complete' || Date.now() - start > 3000)) return 'listed';
    const n = p ? p.n : -1;
    const done = t.status === 'complete';
    // Scripts still fetching data (scoreboards, social feeds) add requests before their text shows.
    // Ads and images may keep arriving after the text is ready.
    const busy = n < 3000 && Date.now() - start < 4500 && p && lastRes >= 0 && p.res > lastRes;
    if (p) lastRes = p.res;
    if (n >= 0 && Math.abs(n - last) <= n * 0.02 && !busy) steady++;
    else steady = 0;
    last = n;
    if (store && p && n >= 0) {
      // Checkout totals and tracking scripts need not settle before a store search is readable.
      // Give scripts a chance to draw results, or finish as soon as an empty search is explicit.
      if (p.empty || (p.prices > 0 && p.prices === lastCount)) return;
      lastCount = p.prices;
      if (Date.now() - start < Math.min(timeout, 7000)) continue;
    }
    // A short priced page can be read as soon as its text and prices settle.
    if (p?.shopping && p.prices && p.prices === lastCount && steady >= 2) return;
    lastCount = p?.prices || 0;
    // Other short pages may still be app shells.
    if (n >= 0 && n < 3000 && !ctx?.quick && Date.now() - start < Math.min(timeout, n < 1500 ? 7000 : 4500)) continue;
    if (wantsTab(t.url) && p && !(p.prices || p.cards || p.empty) && Date.now() - start < Math.min(timeout, 15000)) continue;
    // Plenty of text: one steady look once loaded, about a second while still loading.
    // Some text: two steady looks once loaded (a shell often fills in right after "complete").
    // Little text (an app still drawing, an error page): about a second after it has loaded.
    if (steady >= (n >= 3000 ? (done ? 1 : 3) : n >= 300 ? (done ? 2 : 4) : done ? 3 : Infinity)) return;
  }
}

// A short post-submit shell may be quiet even though results have not arrived yet.
export function searchResultProgress(money) {
  const text = (document.querySelector('main, [role=main]')?.innerText || document.body?.innerText || '').trim();
  const explicit = /\b(?:no (?:results|matches|services|flights|se encontraron|encontramos|hay servicios|hay resultados|podemos ofrecer)|sin resultados|error|no disponible|unavailable)\b/i.test(document.body?.innerText || text);
  const price = new RegExp(money.price, 'i').test(text);
  return { ready: explicit || price || text.length >= 600 };
}

// Search results often contain plain text rather than controls. Return that text with the
// search action so the model does not need another round trip just to read the answer.
export async function searchPageText(tabId, ctx) {
  const deadline = Date.now() + 6000;
  while (Date.now() < deadline) {
    if (ctx?.signal?.aborted) throw new DOMException('Aborted', 'AbortError');
    const state = await inject(tabId, searchResultProgress, [MONEY]).catch(() => null);
    if (state?.ready) break;
    await sleep(400);
  }
  await settle(tabId, 300, 1000);
  const current = await chrome.tabs.get(tabId);
  const page = await readTabText(current, '', ctx, 0);
  if (page.error || page.pdf || !page.text || page.text === '(no text)') return null;
  noteRead(ctx, page);
  return { content: '\n\nPage text after search (' + page.url + '):\n' + page.text.slice(0, 16000), sources: [{ title: page.title || host(page.url), url: page.url }] };
}

// What waitForText looks at in the page. Self-contained: injected with chrome.scripting.
function pageProgress(store, money) {
  if (document.readyState === 'loading') return { n: -1 };
  const text = document.body?.innerText || '';
  const storeText = store && (document.querySelector('main,[role="main"]')?.innerText || text).slice(0, 40000);
  return {
    n: text.length,
    shopping: /\b(?:agregar|añadir|comprar|add to cart|buy now)\b/i.test(text),
    failed: /(?:something went wrong|unable to (?:complete|process|perform)|could(?: not|n't) (?:complete|process|perform)|algo sali[o\u00f3] mal|no (?:pudimos|se pudo) (?:completar|procesar|realizar))/i.test(text.slice(0, 20000)) && /\b(?:reload|retry|try again|reintentar|recargar|intenta(?:r)? de nuevo)\b/i.test(text.slice(0, 20000)),
    loading: /\b(?:loading|searching) (?:results|flights|properties|availability)\b|\b(?:cargando|buscando) (?:resultados|vuelos|alojamientos|disponibilidad)\b/i.test(text.slice(0, 20000)),
    res: performance.getEntriesByType('resource').length,
    bot: text.length < 300 && !!document.querySelector('iframe[title*="captcha" i], iframe[title*="security check" i]'),
    prices: store ? (storeText.match(new RegExp(store.price, 'g')) || []).length
      : (text.slice(0, 40000).match(new RegExp(money.price, 'g')) || []).length,
    cards: document.querySelectorAll('.poly-card, .ui-search-result__wrapper, .ui-pdp-price, .ui-pdp-container').length,
    // A results list, drawn or only in the page's data: a background tab may never draw it
    // (Mercado Libre signed in), but storeListings reads it from the data.
    listed: document.querySelectorAll('.poly-card, .ui-search-result__wrapper').length > 0
      || [...document.scripts].some((x) => /\\?"polycard\\?":\{/.test(x.textContent || '')),
    empty: store ? new RegExp(store.empty, 'i').test(storeText)
      : /no hay publicaciones que coincidan|no encontramos (publicaciones|resultados)|não há anúncios que correspondam/i.test(text.slice(0, 20000)),
  };
}

// Sites that answer a plain fetch (no cookies) with a bot check or a sign-in redirect instead of
// the page. Trying the fetch first there only costs time, so read_url goes straight to a tab,
// where the site sees the user's own browser. Mercado Libre is known; others are learned when a
// fetch lands on such a wall, for as long as this page stays open.
export const TAB_FIRST = /(^|\.)mercado(libre|livre)\.(com|cl|com\.[a-z]{2})$/;
const learnedTabFirst = new Set();
export const wantsTab = (u) => { const h = hostOf(u); return !!h && (TAB_FIRST.test(h) || learnedTabFirst.has(h)); };
export const learnWantsTab = (u) => { const h = hostOf(u); if (h) learnedTabFirst.add(h); };
const WALL = /\/(gz\/)?(account-verification|captcha(?:-v\d+)?|challenge|security-check|robot-check|validate-captcha)|\/cdn-cgi\/challenge|\/sorry\/index/i;
// A security check a tab landed on instead of the page (Mercado Libre's /captcha/wall, its
// /gz/account-verification, Cloudflare, Google's /sorry).
const WALL_PAGE = /\/(gz\/)?(account-verification|captcha(?:-v\d+)?|challenge|security-check|robot-check|validate-captcha)(\/|$)|\/cdn-cgi\/challenge|\/sorry\/index/i;
export const wallUrl = (u) => { try { return WALL_PAGE.test(new URL(u).pathname); } catch { return false; } };
export function botWall(asked, res) {
  if ([401, 403, 429].includes(res.status) || (res.status === 503 && /cloudflare/i.test(res.headers.get('server') || ''))) return true;
  try { return WALL.test(new URL(res.url).pathname) && !WALL.test(new URL(asked).pathname); } catch { return false; }
}

export const STORE_EMPTY = /\b(?:no (?:se encontraron|encontramos|hay) (?:productos|resultados)|sin resultados|no (?:matching products|(?:products|results) found))\b|(?<![\d.,])\b0 (?:productos|resultados|results)\b/i;

// The same check runs against a fetched DOM and a real tab. Look at page headings and
// controls so links in menus and footers do not turn a usable page into a wall.
export function readPageType(docArg, pageUrl) {
  const doc = docArg || document;
  const live = !docArg;
  const path = new URL(pageUrl || location.href).pathname;
  const clean = (s) => String(s || '').replace(/\s+/g, ' ').trim();
  const shown = (el) => !el.closest('[hidden], [aria-hidden="true"]')
    && (live ? el.checkVisibility({ visibilityProperty: true }) : el.style?.display !== 'none' && el.style?.visibility !== 'hidden');
  const headings = (doc.title || '').split(/\s+[|–—-]\s+/).map(clean);
  for (const h of doc.querySelectorAll('h1, [role="heading"][aria-level="1"]')) {
    if (!h.closest('nav, footer, aside') && shown(h)) headings.push(clean(h.innerText || h.textContent));
  }
  const hasHeading = (pattern) => headings.some((h) => pattern.test(h));
  // A closed storefront can retain indexed product prices long after its offers vanish.
  // Match the storefront's own heading, not product-level stock text or footer links.
  if (hasHeading(/^(?:(?:this |the )?(?:store|shop|tienda|loja) (?:is |est[aá] )?(?:currently |temporarily |no )?(?:unavailable|closed|not available|no disponible|cerrada|indispon[ií]vel|fechada)|(?:store|shop|tienda|loja) (?:unavailable|closed|no disponible|cerrada|indispon[ií]vel|fechada))[.!…:]*$/i)) return 'storeClosed';
  // A nearly empty page with a CAPTCHA frame may be a challenge with no readable text.
  // Normal pages can also include invisible CAPTCHAs, so require the sparse page too.
  if (live && clean(doc.body?.innerText).length < 300 && doc.querySelector('iframe[title*="captcha" i], iframe[title*="security check" i]')) return 'security';
  if (hasHeading(/^(?:access denied|forbidden|security check|verify (?:you are|you're) (?:a )?human|just a moment|acceso denegado|verificaci[oó]n de seguridad)[.!…:]*$/i)) return 'security';
  // Explicit outage headings or visible error messages with a retry control, not
  // ordinary articles or empty search results that happen to mention errors.
  const outage = /^(?:(?:temporarily )?(?:down|unavailable) (?:for maintenance|due to maintenance)|(?:service|site|website) (?:is )?(?:temporarily )?unavailable|(?:temporarily down for|under|scheduled) maintenance|(?:error|service unavailable)\s*5\d\d|5\d\d\s*(?:internal server error|server error|service unavailable|bad gateway|gateway timeout)|(?:sitio|servicio) (?:no disponible|temporalmente no disponible|en mantenimiento))[.!…:]*$/i;
  if (hasHeading(outage)) return 'unavailable';
  // A failed client-side challenge is an error page, not evidence from the requested page.
  if (hasHeading(/^client challenge[.!?:]*$/i) && /a required part of this site couldn.t load/i.test(clean(doc.body?.textContent))) return 'unavailable';
  const retry = /\b(?:try again|retry|search again|reintentar|intenta(?:r)? de nuevo|int[eé]ntalo nuevamente|buscar nuevamente|realizar otra b[uú]squeda)\b/i;
  const failure = /(?:something went wrong|unable to (?:complete|process|perform)|could(?: not|n't) (?:complete|process|perform)|taking longer than (?:usual|normal|expected)|algo sali[oó] mal|no (?:pudimos|se pudo) (?:completar|procesar|realizar)|tardando m[aá]s de lo (?:normal|esperado))/i;
  if ([...doc.querySelectorAll('[role="alert"], dialog[open], [aria-modal="true"], main, [role="main"], body')].some((el) => {
    const text = clean(live ? el.innerText : el.textContent);
    return shown(el) && text.length < 1600 && failure.test(text) && retry.test(text);
  })) return 'unavailable';
  const picker = /^(?:(?:choose|select|change|pick) (?:your |a )?(?:country\s*(?:or|\/)\s*region|country|region|language)(?: and (?:your )?language)?|(?:country|region|language) (?:picker|selector)|(?:elige|selecciona|escolha|selecione) (?:tu |su |seu |uma? )?(?:pa[ií]s|regi[oóã]n|idioma)(?: o regi[oó]n)?)[.!:]?$/i;
  if (hasHeading(picker) || /\/(?:region[-_]?picker|(?:country|region|language)[-_]selector)\/?$/i.test(path)) return 'region';

  const login = /^(?:sign[ -]?in|log[ -]?in|iniciar sesi[oó]n|entrar|connexion|anmelden)(?: to .+)?[.!:]?$/i;
  const requiresLogin = /^(?:(?:please )?(?:sign|log) in to continue|sign[ -]?in required|authentication required|inicia sesi[oó]n para continuar)[.!:]?$/i;
  const loginPath = /\/(?:login|sign[-_]?in|log[-_]?in|iniciar[-_]sesi[oó]n)\/?$/i.test(path);
  const credentials = 'form input[type="password" i], form input[type="email" i], form input[autocomplete="username" i]';
  if (hasHeading(requiresLogin) || (hasHeading(login) && (loginPath || [...doc.querySelectorAll(credentials)].some(shown)))) return 'login';

  const consent = /\b(?:cookie[s]?|privacy|consent|privacidad|privacidade|consentimiento)\b/i;
  const choice = /\b(?:accept(?: all)?|reject(?: all)?|agree|decline|allow all|manage (?:cookies|preferences)|aceptar|rechazar|aceitar|recusar)\b/i;
  const hasChoice = (el) => [...el.querySelectorAll('button, [role="button"], input[type="submit"]')].some((b) => shown(b) && choice.test(b.innerText || b.textContent || b.value || b.getAttribute('aria-label')));
  const consentHeading = /^(?:before you continue(?: to .+)?|antes de continuar(?: a .+)?|cookie (?:consent|preferences|settings)|privacy (?:choices|preferences)|consent required)[.!:]?$/i;
  if (hasHeading(consentHeading) && consent.test((doc.body?.textContent || '').slice(0, 6000)) && hasChoice(doc)) return 'consent';
  // A fetched page cannot tell whether a CSS-controlled modal is open behind an article.
  const modalSelector = live || !doc.querySelector('main, article, [role="main"]') ? 'dialog[open], [aria-modal="true"]' : 'dialog[open]';
  for (const modal of doc.querySelectorAll(modalSelector)) {
    if (shown(modal) && consent.test(modal.innerText || modal.textContent) && hasChoice(modal)) return 'consent';
  }

  // A script mount with no content yet can fill in a real tab. Report it as an empty
  // shell only if the rendered page still has no content.
  const mount = doc.querySelector('#app, #root, #__next, #__nuxt, main[aria-busy="true"], [role="main"][aria-busy="true"]');
  const loading = /^(?:(?:loading|please wait|cargando|carregando|chargement)(?:\s*[.…]*)?)?$/i;
  if (mount && doc.body && doc.scripts.length && !mount.querySelector('table, iframe, img, canvas, svg, video, object, embed')) {
    const body = doc.body.cloneNode(true);
    body.querySelectorAll('script, style, template, noscript, nav, header, footer, aside, [hidden], [aria-hidden="true"]').forEach((el) => el.remove());
    if (!body.querySelector('iframe, img, canvas, svg, video, object, embed') && loading.test(clean(body.textContent))) return 'shell';
  }
  return '';
}

const READ_BARRIER = {
  storeClosed: ['an unavailable or closed storefront, not an active offer', 'Store unavailable'],
  region: ['a country, region or language selector', 'Region or language selector'],
  login: ['a sign-in wall', 'Sign-in wall'],
  consent: ['a consent wall', 'Consent wall'],
  shell: ['an empty app shell', 'Empty app shell'],
  empty: ['no readable content', 'No readable content'],
  security: ['a security check', 'Security check'],
  unavailable: ['an error or maintenance page', 'Site unavailable'],
};

export function needsScreenshot(page) {
  return !page.error && !page.pdf && (page.imageLabels || page.visuals ||
    (!page.listings && !page.frames && !page.pdfs && page.text.trim().length < 80));
}

export const canScreenshot = (ctx, tab) => ctx?.vision && !ctx.quick && (ctx.computer || tab?.active);
export const screenshotNote = (tabId) => `\nScreenshot available with screenshot (tab_id=${tabId}).`;

// A site that walls off reading can still be searched: the search engine has its pages with their
// text. Mercado Libre's product pages (articulo.…) carry the price; its listing pages aren't indexed.
function searchInstead(url, type) {
  if (!['security', 'login'].includes(type)) return '';
  const h = hostOf(url);
  const ml = /(^|\.)mercado(libre|livre)\./.exec(h);
  const site = ml ? `articulo.${h.replace(/^(?:[\w-]+\.)*?(mercado(?:libre|livre)\.)/, '$1')}` : h;
  return ` Its pages can still be found with web_search: site:${site} plus a description of what you want (results carry each page's text${ml ? ', with price and condition' : ''}).`;
}

export function readBarrierResult(url, type, tabId) {
  const [what, detail] = READ_BARRIER[type];
  return {
    content: `${host(url)} returned ${what}.${type === 'unavailable' ? ' Report the outage and move on; do not repeatedly retry the same failed action.' : tabId == null ? ` Use another source for this question.${searchInstead(url, type)}` : screenshotNote(tabId) + searchInstead(url, type)}`,
    isError: true,
    detail,
  };
}

// read_url results kept for a few minutes per chat.
export const READ_CACHE = new Map();
const READ_TTL = 10 * 60 * 1000;
export function keepRead(key, r) {
  // A near-empty read is usually an error page or a sign-in wall: next time, try again.
  if (!r || r.isError || r.thin || r.content.length < 500) return r;
  READ_CACHE.delete(key);
  READ_CACHE.set(key, { at: Date.now(), r });
  while (READ_CACHE.size > 40) READ_CACHE.delete(READ_CACHE.keys().next().value);
  return r;
}
// While the model decides what to read next, the top search results are already being fetched
// (plain fetch only, never a tab), so its read_url of one of them comes back at once.
// True when the page was read ahead and is ready to hand over.
export function readAheadReady(url, ctx) {
  try { return READ_CACHE.has(`${ctx.chatId || ''} ${normalizeUrl(url)} `); } catch { return false; }
}
export function cachedRead(key) {
  const e = READ_CACHE.get(key);
  if (!e || Date.now() - e.at > READ_TTL) { READ_CACHE.delete(key); return null; }
  // A page read ahead of the model's request is simply the read, not "read earlier".
  if (e.ahead) { e.ahead = false; return { ...e.r, detail: 'Read ahead' }; }
  const min = Math.round((Date.now() - e.at) / 60000);
  return {
    ...e.r,
    content: `${e.r.content}\n\n[You read this page ${min ? `${min} min` : 'moments'} ago in this chat; this is that same read.]`,
    detail: 'Already read',
  };
}

// Sections that load only when scrolled into view (match lists, comments, related items) are
// missing from a short read. Walk down the page once and back up so they get drawn.
// A background tab never reports sections as visible, so in Rold's own window the tab is brought
// forward for the few seconds of the walk and that window's tab comes back after.
async function nudgeLazy(tabId, ctx) {
  const walk = () => inject(tabId, async () => {
    const before = document.body.innerText.length;
    if (before > 6000 || document.documentElement.scrollHeight <= innerHeight) return false;
    const step = Math.max(400, innerHeight * 0.8);
    for (let y = step, i = 0; i < 6 && y < document.documentElement.scrollHeight; y += step, i++) {
      scrollTo(0, y);
      await new Promise((r) => setTimeout(r, 350));
    }
    // Wait for lazy content to settle without spending the full timeout on a quiet page.
    await new Promise((resolve) => {
      const start = Date.now();
      let changed = start;
      const observer = new MutationObserver(() => { changed = Date.now(); });
      observer.observe(document.documentElement, { childList: true, subtree: true, characterData: true });
      const check = () => {
        const now = Date.now();
        const loading = /\b(?:loading|cargando)\b/i.test((document.body.innerText || '').slice(0, 20000));
        if (now - start >= 1800 || (!loading && now - changed >= 700)) {
          observer.disconnect();
          resolve();
        } else setTimeout(check, 100);
      };
      setTimeout(check, 100);
    });
    scrollTo(0, 0);
    return document.body.innerText.length > before * 1.1;
  }).catch(() => false);
  // Only inside a window the user isn't looking at: never switch the tab in front of the user.
  const [cur] = await chrome.tabs.query({ active: true, currentWindow: true }).catch(() => []);
  const tab = await chrome.tabs.get(tabId).catch(() => null);
  if (!tab || tab.active || !cur || tab.windowId === cur.windowId) { await walk(); return; }
  const [shown] = await chrome.tabs.query({ active: true, windowId: tab.windowId }).catch(() => []);
  await chrome.tabs.update(tabId, { active: true }).catch(() => {});
  try { await walk(); } finally { if (shown) await chrome.tabs.update(shown.id, { active: true }).catch(() => {}); }
}

export async function readViaTab(url, ctx, needPrices = false, part = 0) {
  const tab = await openAgentTab(url, ctx, false, false);
  let retain = false;
  try {
    const waited = await waitForText(tab.id, ctx, ctx.quick ? 3500 : ctx.question ? 6000 : 20000, needPrices);
    if (waited === 'bot') return { barrier: 'security' };
    // A results list needs no scrolling: its listings are all in the page already.
    // An everyday question isn't held up for what loads further down: open_tab shows the whole page.
    if (!ctx.quick && !ctx.question && waited !== 'listed') await nudgeLazy(tab.id, ctx);
    const now = await chrome.tabs.get(tab.id);
    if (wallUrl(now.url)) return { barrier: 'security' };
    const type = await inject(tab.id, readPageType);
    if (type) {
      retain = type === 'shell' && canScreenshot(ctx, now);
      return { barrier: type, tabId: retain ? tab.id : undefined };
    }
    const page = await withListings(tab.id, await inject(tab.id, readPage, [MAX_TEXT, null, '', 0, part, MONEY]));
    retain = canScreenshot(ctx, now) && needsScreenshot(page);
    return retain ? { ...page, tabId: tab.id } : page;
  } finally {
    if (!retain) await chrome.tabs.remove(tab.id).catch(() => {});
  }
}

// Some stores answer a first visit with a near-empty stop page (Mercado Libre's "Continuar") that
// sets a cookie and then moves on by itself, or shows the real page on the next load. Reading it
// right away gave the agent nothing, so it went opening listings one by one instead. Give such a
// page a few seconds to move on, then load it once more. Clicking through it is never done.
const STOP_WORDS = /continu|verif|moment|check|redirect|loading|wait|espera|aguard|cargando|redirig/i;
export async function passStopPage(tabId, ctx) {
  const bodyText = async () => {
    try {
      const [r] = await withTimeout(chrome.scripting.executeScript({
        target: { tabId },
        func: () => (document.body?.innerText || '').trim().slice(0, 300),
      }), 2000, 'probe');
      return r?.result ?? null;
    } catch { return null; }
  };
  const textLength = async () => (await bodyText())?.length ?? -1;
  const first = await chrome.tabs.get(tabId).catch(() => null);
  if (!first || !isWebUrl(first.url) || isBlockedUrl(first.url)) return;
  const text = await bodyText();
  // Only a stop page: a short page that's simply short is read as it is.
  if (text == null || text.length >= 200 || !(wantsTab(first.url) || STOP_WORDS.test(text))) return;
  const start = Date.now();
  while (Date.now() - start < 6000) {
    await sleep(400);
    if (ctx?.signal?.aborted) throw new DOMException('Aborted', 'AbortError');
    const t = await chrome.tabs.get(tabId).catch(() => null);
    if (!t) return;
    if (t.url !== first.url || (await textLength()) >= 200) return waitForText(tabId, ctx);
  }
  await chrome.tabs.reload(tabId).catch(() => {});
  await sleep(300);
  await waitForText(tabId, ctx);
}

// ---------------------------------------------------------------------------
// Frames and PDFs for read_tab. Many business apps (ticketing, ERPs, LMSs, old admin panels)
// show their content inside iframes, which the top page's text leaves out.

const NO_MATCH = '[Nothing matches the selector';

async function frameTexts(tabId, selector) {
  const frames = await inFrames(tabId, readPage, [MAX_TEXT, null, selector || '', 0, 0, MONEY]);
  // Leave consent overlays out of the page's readable iframe content.
  const noise = /(?:consent|cookie)[-_.\/]/i;
  return frames.filter((f) => !noise.test(String(f.url || '')) && (f.w || 0) >= 120 && (f.h || 0) >= 60 && (f.pdf || String(f.text || '').replace(/\s+/g, '').length >= 30)).slice(0, 8);
}

// A PDF (a PDF tab, or a PDF link) as a tool result: its text, or the passages that mention `find`.
export async function pdfResult(url, { find, pages, ctx, head = '', data, canFind = true } = {}) {
  const pdf = await loadPdf(url, { data, signal: ctx?.signal });
  head = `${head}Title: ${pdf.title}\nURL: ${url}\n\n`;
  const sources = [{ title: pdf.title, url }];
  const sparse = pdf.scanned || pdfSparsePages(pdf, pages || (find ? '' : '1'));
  if (sparse && ctx?.vision) {
    // Sparse text may be a caption over image-only content; show the page itself.
    try {
      const imgs = await pdfPageImages(pdf, pages || '1', { max: 2 });
      const list = imgs.map((i) => i.page).join(' and ');
      return {
        content: `${head}This PDF (${pdf.numPages} page${pdf.numPages === 1 ? '' : 's'}) has little extractable text on the requested page; it may contain image-only content${find ? ', so text search can be incomplete' : ''}. Here ${imgs.length === 1 ? 'is page' : 'are pages'} ${list} as ${imgs.length === 1 ? 'an image' : 'images'}: read the text from them, and say your reading came from the page image. ${pdf.numPages > imgs[imgs.length - 1].page ? `Pass pages="${imgs[imgs.length - 1].page + 1}" (two pages at most per call) for more.` : ''}`,
        images: imgs, sources, detail: `PDF image, page ${list}`, url,
      };
    } catch (e) {
      if (e.name === 'AbortError') throw e;
    }
  }
  if (find && !pdf.scanned && !sparse) {
    const { hits, byWords } = pdfFind(pdf, find);
    if (!hits.length) return { content: `${head}“${find}” does not appear in this PDF (${pdf.read} pages searched).`, detail: 'No matches', url };
    return {
      content: `${head}${hits.length} passage${hits.length === 1 ? ' mentions' : 's mention'} “${find}”${byWords ? ' (matched by its words, not the exact phrase)' : ''}${hits.length > 25 ? ', first 25 shown' : ''}:\n\n${hits.slice(0, 25).join('\n---\n')}`,
      sources, detail: `${hits.length} found`, url,
    };
  }
  const text = pdfReading(pdf, MAX_TEXT, pages, canFind) + (sparse && !pdf.scanned ? '\n\n[Some requested pages have little extractable text; image-only content may be missing.]' : '');
  noteRead(ctx, { url, title: pdf.title, text });
  return { content: head + text, sources, detail: `PDF, ${pdf.numPages} page${pdf.numPages === 1 ? '' : 's'}`, url };
}

// read_tab without find: the page's text plus the text of its frames and of PDFs shown in it.
export async function readTabText(tab, selector, ctx, start) {
  let page = await inject(tab.id, readPage, [MAX_TEXT, null, selector || '', start || 0, 0, MONEY]);
  if (page.error || page.pdf || start > 0) return page; // reading on: frames and PDFs came with the first part
  if (!selector) {
    page = await withListings(tab.id, page);
    if (page.listings) return page;
  }
  const missed = selector && page.text.startsWith(NO_MATCH);
  // A selector that lands on an iframe (or an empty box around one) means its contents.
  const emptyHit = selector && !missed && !page.text.trim();
  if (selector && !missed && !emptyHit) return page;
  const frames = await frameTexts(tab.id, emptyHit ? '' : selector);
  let parts = [emptyHit ? `[${selector} has no text of its own, so this is the text of the page's frames.]` : page.text || '(no text)'];
  let textFrames = frames.filter((f) => !f.pdf);
  if (missed) {
    // The selector may match inside a frame: then that part is the answer.
    const hit = textFrames.filter((f) => !f.text.startsWith(NO_MATCH));
    if (hit.length) { parts = []; textFrames = hit; }
  }
  const budget = MAX_TEXT * 1.5;
  let used = parts[0]?.length || 0;
  for (let i = 0; i < textFrames.length; i++) {
    const f = textFrames[i];
    const left = budget - used;
    if (left < 500) { parts.push(`[${textFrames.length - i} more frame(s) not read. Pass a selector to read one part.]`); break; }
    const t = f.text.length > left ? f.text.slice(0, left) + '\n[frame text cut]' : f.text;
    parts.push(`--- Frame f${f.frameId}: ${f.title || host(f.url)} (${String(f.url).slice(0, 120)}) ---\n${t}`);
    used += t.length;
  }
  // PDFs inside the page (an invoice in an <embed>, a report in an iframe): read up to two.
  const pdfs = [...new Set([...(page.embeds || []), ...frames.flatMap((f) => (f.pdf ? [f.url] : f.embeds || []))])]
    .filter((u) => /^(https?|file):/i.test(u) && !isBlockedUrl(u)).slice(0, 2);
  for (const u of pdfs) {
    try {
      const pdf = await loadPdf(u, { signal: ctx?.signal });
      parts.push(`--- PDF shown in the page: ${pdf.title} (${u}) ---\n${pdfReading(pdf, Math.max(3000, budget - used), '', false)}`);
      used += 3000;
    } catch (e) {
      if (e.name === 'AbortError') throw e;
      parts.push(`[The page shows a PDF (${u}) that couldn't be read: ${e.message}.]`);
    }
  }
  return { ...page, text: parts.join('\n\n'), frames: textFrames.length, pdfs: pdfs.length };
}

// read_tab find=: passages in the page and in its frames.
export async function findInTab(tab, find, selector) {
  const r = await inject(tab.id, findText, [String(find), selector || '']);
  if (r.pdf || r.hits.length) return r;
  const frames = (await inFrames(tab.id, findText, [String(find), selector || ''])).filter((f) => f.hits?.length);
  if (!frames.length) return r;
  const hits = frames.flatMap((f) => f.hits.map((h) => `(in frame f${f.frameId}) ${h}`));
  return { ...r, hits: hits.slice(0, 25), total: frames.reduce((n, f) => n + f.total, 0), words: frames.every((f) => f.words), shadow: false };
}

// fetch's text() always decodes UTF-8, but older stores still send windows-1252 / ISO-8859-1
// (nnet.com.uy): every accented letter came back garbled. Use the charset the header or a <meta> names.
export function decodeBody(buf, type) {
  let cs = (/charset=["']?([\w-]+)/i.exec(type || '') || [])[1];
  if (!cs) cs = (/<meta[^>]+charset=["']?([\w-]+)/i.exec(new TextDecoder('latin1').decode(buf.slice(0, 4096))) || [])[1];
  try { return new TextDecoder(cs || 'utf-8').decode(buf); } catch { return new TextDecoder('utf-8').decode(buf); }
}

// Pages the agent reads go into the "past reads" log while Settings → Privacy → "Remember pages it
// reads" is on (it doesn't depend on learning facts).
export function noteRead(ctx, page) {
  if (ctx?.settings?.memory?.reads === false || ctx?.sub) return;
  addRead(page).catch(() => {});
}

// A page that shows one day at a time (Buquebus's "Hoy / Mañana / Pasado mañana", showtimes, a
// match day): a copy of it, from the search engine or as the page first opens, is one day only.
// Rold once quoted "tomorrow's" sailings from such a copy, which was today's table.
const DAY_TAB = (words) => new RegExp(`(?:^|\\n)[ \\t]*(?:${words})[ \\t]*(?:\\n|$)`, 'i');
const TODAY_TAB = DAY_TAB('hoy|today|hoje');
const NEXT_TAB = DAY_TAB('mañana|manana|tomorrow|amanhã|amanha|pasado mañana|pasado manana');
export const dayTabs = (text) => TODAY_TAB.test(text || '') && NEXT_TAB.test(text || '');
export const DAYS_INSIDE = /\[Another day[^\]]*: hidden on the page until it is picked\]/;
export const DAYS_INSIDE_NOTE = 'This page has a button per day, and this text already holds the other days too, each under its [Another day, date] mark: answer from the ones for the day asked, without opening the page.';
export const DAY_TABS_NOTE = "This page shows one day at a time (tabs like Hoy / Mañana): the text is the day it opened on. For another day, open_tab it and click that day's tab, then read it; don't answer for that day from this text.";
