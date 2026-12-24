// Agent tools: web search, page reading, tab control, memory, history and routines.
// Every tool returns { content: string, sources?: [{title,url}], detail?: string }.

import { getMemories, saveMemories, saveRoutine, getRoutines, deleteRoutine, getReads, addRead, getChats } from './storage.js';
import { searchText, chatText, plain, has, queryWords as subjectWords } from './chats.js';
import { normalizeSchedule, nextRunTime, describeSchedule } from './routines.js';
import { snapshotPage, describeEl, clickEl, findByLabel, findField, readField, findNextMonth, pickOption, setCount, dateLabelFor, panelInputs, typeEl, pickDateEl, pressKeyEl, scrollEl, runInPage, drawMarks, armDialogs, takeDialogs, pointToEl, clearPoint, collectList, settleDom, aimEl, framePath, frameBox, pointInfo, focusInfo } from './page.js';
import { SKILLS, getSkill, skillText } from './skills.js';
import { BROWSER, INTERNAL_URL, browserName } from './compat.js';
import { loadPdf, pdfReading, pdfFind, isPdfUrl, pdfPageImages, pdfSparsePages } from './pdf.js';
import { searchRegion, userPlace } from './place.js';
import { survey } from './survey.js';

const MAX_TEXT = 15000;
const FETCH_TIMEOUT = 12000; // ms for read_url's direct fetch before it tries a tab
// Pauses. Rold works in other tabs while its own page sits hidden, and a hidden page's timers are
// slowed to one tick a second, so every short pause between actions took a second or more. The
// pause runs in a worker instead (no worker where there is no page, e.g. the service worker).
let timerWorker, timerId = 0;
const timerWaits = new Map();
function pause(ms) {
  if (typeof Worker === 'undefined' || document.visibilityState !== 'hidden') return new Promise((r) => setTimeout(r, ms));
  try {
    if (!timerWorker) {
      timerWorker = new Worker(new URL('./timer.js', import.meta.url));
      timerWorker.onmessage = (e) => { timerWaits.get(e.data)?.(); timerWaits.delete(e.data); };
    }
    return new Promise((r) => { timerWaits.set(++timerId, r); timerWorker.postMessage({ id: timerId, ms }); });
  } catch { return new Promise((r) => setTimeout(r, ms)); }
}
const sleep = pause;
const EXT_ORIGIN = chrome.runtime.getURL('');
const uid = (p = '') => p + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);

// How much two short texts share their words (0 to 1, Dice coefficient), ignoring case, accents
// and filler words. Used to spot a memory that repeats a saved one.
const FILLER = new Set(['the', 'and', 'for', 'with', 'user', 'users', 'their', 'that', 'this', 'from', 'los', 'las', 'del', 'por', 'para', 'con', 'que', 'una', 'usuario']);
const words = (t) => new Set(String(t).toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').split(/[^a-z0-9$]+/).filter((w) => w.length > 2 && !FILLER.has(w)));
export function similarity(a, b) {
  const A = words(a);
  const B = words(b);
  if (!A.size || !B.size) return 0;
  let both = 0;
  for (const w of A) if (B.has(w)) both++;
  return (2 * both) / (A.size + B.size);
}

// Tabs the agent opens live in their own tab group, which the user can take over at any time.
export const AGENT_GROUP = 'Rold';
export async function addToAgentGroup(tabId, ctx) {
  ctx?.run?.agentTabs?.add(tabId);
  if (!chrome.tabs.group || !chrome.tabGroups) return;
  try {
    const tab = await chrome.tabs.get(tabId);
    const [g] = await chrome.tabGroups.query({ windowId: tab.windowId, title: AGENT_GROUP });
    if (g) await chrome.tabs.group({ groupId: g.id, tabIds: [tabId] });
    else {
      const id = await chrome.tabs.group({ tabIds: [tabId], createProperties: { windowId: tab.windowId } });
      await chrome.tabGroups.update(id, { title: AGENT_GROUP, color: 'purple' });
    }
  } catch {}
}

let lastAgentTabId = null; // the tab the agent opened most recently (see targetTab)
// Tabs the agent opened in the background that nobody has looked at yet. A new background tab
// counts as accessed when it's created, so without this "the page the user looked at last" could
// be a search or read_url tab running at the same moment instead of the user's page.
const unseenAgentTabs = new Set();
chrome.tabs?.onActivated?.addListener(({ tabId }) => unseenAgentTabs.delete(tabId));
chrome.tabs?.onRemoved?.addListener((tabId) => unseenAgentTabs.delete(tabId));

// Tabs that stay open after the task: ones opened for the user, and ones with text typed into
// them (a draft, a form for the user to review), which must never be lost to the cleanup.
function keepTab(ctx, tab) {
  if (tab?.id != null && ctx?.run) (ctx.run.keepTabs ||= new Set()).add(tab.id);
}

// When a task ends, the tabs it opened only to look things up close. Kept: tabs the agent opened
// for the user (active, or keep=true), tabs it typed into, the tab an active guide waits on, and
// any tab the user is looking at. Returns the closed tabs, for the chat's tool log.
export async function closeAgentTabs(run) {
  const keep = run?.keepTabs || new Set();
  const closed = [];
  for (const id of run?.agentTabs || []) {
    if (keep.has(id) || id === run.guide?.tabId) continue;
    const t = await chrome.tabs.get(id).catch(() => null);
    if (!t || t.active) continue;
    closed.push({ id, title: t.title || '', url: t.url || t.pendingUrl || '' });
  }
  if (closed.length) await chrome.tabs.remove(closed.map((t) => t.id)).catch(() => {});
  run?.agentTabs?.clear();
  if (closed.some((t) => t.id === lastAgentTabId)) lastAgentTabId = null;
  return closed;
}

async function openAgentTab(url, ctx, active = false, remember = true) {
  if (active && ctx?.run) ctx.run.lastAgentFocus = Date.now();
  const tab = await chrome.tabs.create({ url, active });
  if (!active) unseenAgentTabs.add(tab.id);
  if (remember) lastAgentTabId = tab.id;
  await addToAgentGroup(tab.id, ctx);
  return tab;
}

// Native dialogs and new windows around one of the agent's own actions (see armDialogs in page.js).
const DIALOG = {
  dialog: { type: 'string', enum: ['accept', 'dismiss'], description: 'Answer to an alert/confirm/prompt this action opens: dismiss (default; OK after a click the user approved) or accept (counts as consequential).' },
  dialog_text: { type: 'string', description: 'Text to type into a prompt dialog (optional).' },
};
const dialogPlan = (a, approvedCrucial) => ({ accept: a.dialog === 'accept' || (a.dialog !== 'dismiss' && approvedCrucial), text: a.dialog_text ?? null, hold: true });
const tabIds = async () => new Set((await chrome.tabs.query({})).map((t) => t.id));

async function armPage(tabId, frameId, plan) {
  try {
    await withTimeout(chrome.scripting.executeScript({ target: { tabId, frameIds: [frameId || 0] }, world: 'MAIN', func: armDialogs, args: [plan] }), 3000, 'arm');
  } catch {}
}

// What happened besides the page change: dialogs it answered, windows it opened.
async function pageEvents(tabId, frameId, before, ctx) {
  const out = [];
  let seen = [];
  try {
    const [r] = await withTimeout(chrome.scripting.executeScript({ target: { tabId, frameIds: [frameId || 0] }, world: 'MAIN', func: takeDialogs }), 3000, 'take');
    seen = r?.result || [];
  } catch {}
  for (const s of seen) {
    if (s.type === 'alert') out.push(`The page showed an alert: “${s.message}” (closed).`);
    else if (s.type === 'confirm') out.push(`The page asked “${s.message}” in a confirm dialog, answered ${s.answer}.${s.answer === 'Cancel' ? ' To answer OK, do the same action again with dialog="accept".' : ''}`);
    else if (s.type === 'prompt') out.push(`The page asked “${s.message}” in a prompt dialog, answered ${s.answer}.${s.answer === 'Cancel' ? ' To answer it, do the same action again with dialog_text set to the answer.' : ''}`);
    else if (s.type === 'open') {
      const t = await openAgentTab(s.url, ctx).catch(() => null);
      if (t) before?.add(t.id);
      out.push(t ? `The page opened ${s.url} in a new window: it's tab id=${t.id}.` : `The page tried to open ${s.url} in a new window.`);
    }
  }
  if (before) {
    for (const t of await chrome.tabs.query({}).catch(() => [])) {
      if (!before.has(t.id)) out.push(`A new tab opened: id=${t.id} | ${t.title || ''} | ${t.url || t.pendingUrl || ''}`);
    }
  }
  return out.length ? `\n${out.join('\n')}` : '';
}

// Crucial actions wait for the user's approval in Guard mode (send, pay, delete, submit…).
const CRUCIAL = /\b(send|submit|post|publish|tweet|reply|comment|pay|buy|purchase|order|confirm|delete|remove|unsubscribe|transfer|book|reserve|donate|sign up|subscribe|save|apply|enviar|publicar|responder|comentar|pagar|comprar|pedir|confirmar|eliminar|borrar|quitar|suscribir|reservar|guardar|aplicar|donar)\b/i;

// Clicks that only stage something (a cart, a wishlist) never need approval on their own.
const HARMLESS = /^\s*(add to (cart|bag|basket|trolley|wishlist|wish list|favorites|favourites)|añadir al carrito|agregar al carrito|añadir a la cesta|añadir a favoritos)(?![a-z])/i;
// A button that just runs a search (dates, places, filters) only looks things up, whatever the form around it.
const SEARCHY = /^\s*(search|find|buscar|busca|consultar|cotizar|actualizar (?:búsqueda|busqueda|resultados)|update (?:search|results)|ver (resultados|horarios|disponibilidad|precios|ofertas|pasajes|vuelos|opciones)|show (results|flights|prices|fares|availability)|check availability|look up|rechercher|suchen|pesquisar|procurar)(?![a-z])/i;
const searchy = (d) => SEARCHY.test(d.label || '') && !CRUCIAL.test(d.label || '');
// Getting rid of a popup, or turning cookies down, decides nothing for the user, though the button is
// often a form's submit button ("No thanks") or says "Confirm my choices".
const DISMISS = /^\s*(close( (this )?(dialog|popup|modal|window|banner|message|ad|menu))?|dismiss|skip( ad)?|no,? thanks|no,? thank you|not now|maybe later|remind me later|continue without (accepting|signing (up|in))|cerrar( (ventana|di[aá]logo|aviso|mensaje|anuncio))?|omitir( anuncio)?|no,? gracias|ahora no|m[aá]s tarde|quiz[aá]s m[aá]s tarde|continuar sin aceptar|fechar|agora n[aã]o|n[aã]o,? obrigad[oa]|[×✕✖xX])\s*[.!]?\s*$/i;
const REFUSE = /^\s*(reject|decline|refuse|deny|disagree|rechazar|rehusar|denegar|recusar|rejeitar)\b|\b(necessary|essential|required) (cookies )?only\b|\bonly (strictly )?(necessary|essential|required)\b|\b(s[oó]lo|solamente|[uú]nicamente) (las )?(cookies )?(necesarias|esenciales|t[eé]cnicas)\b|^\s*(save|confirm|guardar|confirmar)( my| mis)? (choices?|preferences|selection|settings|selecci[oó]n|elecci[oó]n|preferencias|configuraci[oó]n)\s*$/i;
const dismisses = (d) => (!!d.floats && !d.filled && DISMISS.test(d.label || '')) || (!!d.consent && REFUSE.test(d.label || ''));
export const crucialClick = (d) => !dismisses(d) && !HARMLESS.test(d.label || '') && !searchy(d) && (CRUCIAL.test(d.label) || (d.submit && !d.search));

// Enter clicks buttons too, including a button whose label sounds like both a search and a save.
const crucialEnter = (d) => (!d.search && (d.multiline || d.submit || d.tag === 'input')) ||
  ((d.submit || d.tag === 'button') && crucialClick(d));

// The same action approved a moment ago (a "Delete" and then the page's own "Delete" confirm
// dialog) is one decision: the second identical request passes once without asking again.
async function approve(ctx, text, crucial) {
  if (!crucial || ctx.permission === 'full') return true;
  const last = ctx.run?.lastApproval;
  if (last && last.text === text && Date.now() - last.at < 30000) {
    ctx.run.lastApproval = null;
    return true;
  }
  // The user just approved this through request_approval ("Place the order for …?"): the click on
  // "Place order" that carries it out shouldn't ask again. Every word of the control's label must
  // appear in what they approved, and it counts once.
  const asked = ctx.run?.askedApproval;
  const label = /“([^”]+)”/.exec(text)?.[1] || '';
  const words = label.toLowerCase().match(/[\p{L}\p{N}]{3,}/gu) || [];
  if (asked && Date.now() - asked.at < 60000 && words.length && words.every((w) => asked.text.includes(w))) {
    ctx.run.askedApproval = null;
    return true;
  }
  const ok = await ctx.confirm(text);
  if (ok && ctx.run) ctx.run.lastApproval = { text, at: Date.now() };
  return ok;
}

const CONSEQUENTIAL = {
  type: 'boolean',
  description: 'true if it sends, posts, pays, buys, books, deletes, submits or changes settings; not for cart adds, filters, searches or next steps.',
};

// ---------------------------------------------------------------------------
// Injected / shared page functions (must be self-contained: they are serialized
// by chrome.scripting.executeScript).

function readPage(maxLen, docArg, selector, start, part) {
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
  const total = text.length;
  // Store and marketplace results (dozens of prices) get twice the room, so one read covers the
  // whole results page instead of cutting it halfway and sending the agent into each listing.
  const prices = (text.slice(from, from + maxLen * 2).match(/(?:\$U|[$€£]|\b(?:USD|UYU|ARS|MXN|CLP|COP|PEN|BRL|EUR|GBP)\b)\s?\d/g) || []).length;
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

// A dialog or banner that covers part of the page (cookie notice, sign-in popup). Self-contained:
// injected with chrome.scripting. Returns its name, or '' when nothing blocks the page.
function openDialog() {
  const area = innerWidth * innerHeight;
  for (const el of document.querySelectorAll('dialog[open], [aria-modal="true"], [role="dialog"], [role="alertdialog"]')) {
    if (!el.checkVisibility?.({ visibilityProperty: true })) continue;
    let modal = el.getAttribute('aria-modal') === 'true';
    try { modal = modal || el.matches(':modal'); } catch {}
    const r = el.getBoundingClientRect();
    if (!(modal || (r.width * r.height > 0.08 * area && r.width * r.height < 0.95 * area))) continue;
    const label = el.getAttribute('aria-label') || document.getElementById(el.getAttribute('aria-labelledby') || '-')?.textContent || el.querySelector('h1,h2,h3')?.textContent || el.innerText || '';
    return label.replace(/\s+/g, ' ').trim().slice(0, 60) || 'untitled';
  }
  return '';
}
const dialogNote = async (tabId) => {
  const d = await inject(tabId, openDialog).catch(() => '');
  return d ? `[A dialog is open ("${d}") and may block the page. Close or accept it first (get_page_elements shows its buttons).]` : '';
};

// ---------------------------------------------------------------------------
// Element ids and frames. Top-frame elements have plain ids ("12"); elements inside
// an iframe carry the frame: "f3:12".

function parseEl(id) {
  const s = String(id ?? '').trim();
  const m = /^f(\d+):(\d+)$/i.exec(s);
  if (m) return { frameId: Number(m[1]), local: m[2] };
  if (/^\d+$/.test(s)) return { frameId: 0, local: s };
  throw new Error(`"${id}" is not an element id. Use an id from get_page_elements, like 12 or f3:7.`);
}

// A page frozen by a native dialog (one the agent didn't cause) never answers a script.
const FROZEN = 'The page did not respond for 45 seconds: a browser dialog (alert, confirm, "Leave site?") may be open on it, or the page is frozen.';
async function unfreeze(tabId) {
  if (!attached.has(tabId)) return ' Ask the user to close the dialog, or turn on Computer use so Rold can.';
  const ok = await cdp(tabId, 'Page.handleJavaScriptDialog', { accept: false }).then(() => true, () => false);
  return ok ? ' Rold dismissed an open dialog; try again.' : ' Ask the user to check the tab.';
}

// A date typed into a field that only takes a calendar pick (read-only, or a button-like field): read
// the date (2027-01-22, 22/01/2027, 22-1-27; day first when it is ambiguous) and click it in the
// field's own calendar instead of failing, so one type_text per date fills a form.
function parseDateText(t) {
  const s = String(t).trim();
  let m = s.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/);
  if (m) return [+m[1], +m[2] - 1, +m[3]];
  m = s.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2}|\d{4})$/);
  if (!m) return null;
  let [a, b, yy] = [+m[1], +m[2], +m[3]];
  if (yy < 100) yy += 2000;
  if (b > 12 && a <= 12) [a, b] = [b, a];
  return b > 12 ? null : [yy, b - 1, a];
}
// Verify numeric dates after the page has had time to reject or reformat an entry.
async function dateEntryError(tabId, frameId, id, requested) {
  const want = parseDateText(requested);
  if (!want) return '';
  const shown = await injectAt(tabId, frameId, readField, [id]);
  const got = parseDateText(shown);
  const exact = got && got.every((n, i) => n === want[i]);
  const ambiguous = got && got[1] < 12 && got[2] <= 12 && got[0] === want[0] && got[1] + 1 === want[2] && got[2] === want[1] + 1;
  if (!exact && !ambiguous) return `The requested date “${requested}” could not be confirmed: the field shows “${shown || '(blank)'}”. Check the calendar before searching.`;
  return '';
}
async function typeOrPickDate(tabId, frameId, local, text, submit, append) {
  const r = await injectAt(tabId, frameId, typeEl, [local, String(text), !!submit, !!append]);
  const date = parseDateText(text);
  if (r?.ok && date && !submit && !append) await sleep(300);
  const rejected = r?.ok && date && !submit && !append && await dateEntryError(tabId, frameId, local, text);
  const dt = rejected || (!r?.ok && /read-only|not a text field/.test(r?.error || '')) ? date : null;
  if (!dt) return r;
  const p = await injectAt(tabId, frameId, pickDateEl, [local, ...dt]);
  if (p?.ok && (!rejected || !(await dateEntryError(tabId, frameId, local, text)))) return { ok: true, chose: '', picked: p.value };
  return { ok: false, error: rejected || p?.error || r.error };
}

async function injectAt(tabId, frameId, func, args = []) {
  await guardTab(tabId);
  try {
    const [res] = await withTimeout(chrome.scripting.executeScript({ target: { tabId, frameIds: [frameId || 0] }, func, args }), 45000, FROZEN);
    return res ? res.result : undefined;
  } catch (e) {
    if (e.message === FROZEN) throw new Error(FROZEN + (await unfreeze(tabId)));
    if (frameId) throw new Error(`That frame is gone (${e.message}). Call get_page_elements again.`);
    throw new Error(`Can't access this tab (${e.message}). Browser-internal pages and the add-ons store are off limits.`);
  }
}

// With computer use the click is a real one, with the mouse: many pages ignore clicks made by scripts.
// Not when something covers the element, nor when the browser won't let Rold control the tab.
async function clickAtId(tabId, frameId, id, ctx) {
  if (ctx?.computer) {
    const real = await realClick(tabId, frameId, id, ctx);
    if (real) return real;
  }
  const result = await injectAt(tabId, frameId, clickEl, [id]);
  if (!result?.pageWorldClick) return result;
  const [r] = await withTimeout(chrome.scripting.executeScript({
    target: { tabId, frameIds: [frameId || 0] }, world: 'MAIN',
    func: (id) => {
      const el = document.querySelector(`[data-rold-id="${CSS.escape(String(id))}"]`);
      const link = el?.closest('a[href]');
      if (!link || !/^javascript:/i.test(link.getAttribute('href') || '')) return false;
      // Return before a navigation replaces the execution context.
      setTimeout(() => el.click(), 0);
      return true;
    }, args: [id],
  }), 4000, 'slow').catch((e) => {
    // The link was found and its click queued; a page that starts a slow reload can hold the
    // answer back. What the page does next is read after the click, like any other.
    if (e.message === 'slow') return [{ result: true }];
    throw e;
  });
  return r?.result ? result : { ok: false, error: 'The link changed before it could be clicked. Call get_page_elements again.' };
}

const AD_FRAME = /doubleclick|googlesyndication|adservice|amazon-adsystem|adnxs|criteo|taboola|outbrain|recaptcha|hcaptcha|challenges\.cloudflare/i;
const CHECK_FRAME = /recaptcha|hcaptcha|challenges\.cloudflare/i;
const MAX_VIEW = 16000;
const indentOf = (d) => '  '.repeat(Math.min(d, 8));
// What a page that changed a lot shows: the items in view, with no area header left holding nothing.
function inView(items) {
  let keep = items.filter((i) => !/ \(offscreen\)$/.test(i.t));
  for (let pass = 0; pass < 3; pass++) keep = keep.filter((i, j) => i.id || !/:$/.test(i.t) || (keep[j + 1] && keep[j + 1].d > i.d));
  return keep;
}
const fmtItems = (items, prefix) => items.map((i) => `${indentOf(i.d)}${i.id ? `[${prefix}${i.id}] ` : ''}${i.t}`).join('\n');

// A structured view of a tab: headings, areas, dialogs and interactive elements with ids,
// including open shadow roots and iframes. With diff, only what changed since the last view.
async function pageView(tabId, opts = {}) {
  await guardTab(tabId);
  let results;
  try {
    results = await chrome.scripting.executeScript({ target: { tabId, allFrames: !opts.selector }, injectImmediately: true, func: snapshotPage, args: [opts] });
  } catch (e) {
    throw new Error(`Can't access this tab (${e.message}). Browser-internal pages and the add-ons store are off limits.`);
  }
  const top = results.find((r) => r.frameId === 0)?.result || results[0]?.result;
  if (!top) throw new Error('Could not read this page.');
  if (top.error) return { error: top.error, url: '', title: '' };
  // A look at one part of the page doesn't update what actions are compared with: take that
  // whole-page baseline now, so the next click reports only what it changed.
  if (opts.selector && !opts.diff) await chrome.scripting.executeScript({ target: { tabId }, func: snapshotPage, args: [{}] }).catch(() => {});
  const frames = results
    .filter((r) => r.frameId !== 0 && r.result?.items?.length && !(top.layers?.some((l) => l.frame) ? CHECK_FRAME : AD_FRAME).test(r.result.url || '') && !isBlockedUrl(r.result.url))
    .slice(0, 6);

  const head = [];
  if (top.missed) head.push(`Nothing matches the selector ${top.missed}, so this is the whole page.`);
  if (top.blocker) head.push(top.blockerOpened
    ? `A menu or panel that was opened covers the page: use its items, or close it (${top.blocker}) to reach the page behind.`
    : `A popup covers the whole page and blocks every click behind it: close it first (${top.blocker}).`);
  // What floats over the page (cookie notices, offers, chats), named as a person would, with its buttons.
  for (const l of top.layers || []) {
    if (opts.diff && !l.fresh && !l.covers) continue;
    head.push(`On top of the page${l.covers ? ', blocking it' : ''}: ${l.kind}${l.text ? ` (“${l.text}”)` : ''}.${l.buttons.length ? ` Buttons: ${l.buttons.map((b) => `[${b.id}] ${b.name}`).join(', ')}.` : ''}${l.frame ? ' Its buttons are in the frame section.' : !l.buttons.length ? ' No buttons found: look at it in a screenshot, or try Escape.' : l.covers && !l.out ? ' None of them clearly closes it: if you need to get rid of it, look at it in a screenshot, or try Escape.' : ''}`);
  }
  if (top.dialog) head.push(`A dialog is open ("${top.dialog}"). If it blocks the task, deal with it first (close, accept or fill it).`);
  let body;
  let changed = 0;
  if (opts.diff && top.changes) {
    const { added, removed } = top.changes;
    changed = added.length + removed;
    const frameAdds = frames.filter((f) => f.result.changes?.added?.length);
    const words = [...(top.changes.words || []), ...frames.flatMap((f) => f.result.changes?.words || [])].slice(0, 5);
    if (!added.length && !removed && !frameAdds.length && words.length) {
      body = `The controls are the same; new text on the page: ${words.map((w) => `“${w}”`).join(' · ')}`;
    } else if (!added.length && !removed && !frameAdds.length) {
      body = 'No visible change on the page. If you expected one, the action may not have worked: check with get_page_elements or a screenshot.';
    } else if (added.length > 80) {
      // A dialog the action just opened is what matters: its lines alone, the page behind it by count.
      const dlg = top.dlgN && top.changes.dlgNew ? top.dlgN : 0;
      body = `The page changed a lot (${added.length} new or changed items, ${removed} gone). ${dlg ? 'The dialog:' : 'Current view:'}\n${fmtItems(dlg ? top.items.slice(0, dlg) : inView(top.items), '')}`;
      const hidden = dlg ? 0 : top.items.length - inView(top.items).length;
      if (hidden > 0) body += `\n[${hidden} more items offscreen: call get_page_elements.]`;
      if (dlg) body += `\n[${top.items.length - dlg} elements behind it not listed: call get_page_elements.]`;
    } else {
      body = `Page changes: ${added.length} new or changed, ${removed} gone.${added.length ? '\n' + fmtItems(added, '') : ''}`;
      for (const f of frameAdds) body += `\nIn frame f${f.frameId}:\n${fmtItems(f.result.changes.added, `f${f.frameId}:`)}`;
    }
  } else {
    // Dialog controls may live in a frame; show them before a long page can truncate them.
    const frameText = frames.map((f) => `--- frame f${f.frameId} (${String(f.result.url).slice(0, 100)}) ---\n${fmtItems(f.result.items, `f${f.frameId}:`)}`).join('\n');
    body = ((top.dialog || top.layers?.some((l) => l.frame)) && frameText ? frameText + '\n' : '') + (fmtItems(top.items, '') || '(nothing interactive on this page)');
    if (top.omitted) body += `\n[${top.omitted} offscreen elements not listed. Scroll, or pass a selector to focus on one part.]`;
    if (top.cut) body += `\n[${top.cut} more elements not listed. Pass a selector to focus on one part.]`;
    if (!top.dialog && !top.layers?.some((l) => l.frame) && frameText) body += '\n' + frameText;
  }
  if (top.scroll?.max > 0) head.push(`Scroll position ${top.scroll.y}/${top.scroll.max}px.`);
  let text = `${head.length ? head.join(' ') + '\n' : ''}${body}`;
  if (text.length > MAX_VIEW) text = text.slice(0, MAX_VIEW) + '\n[cut: too long. Pass a selector to focus on one part.]';
  const count = top.items.filter((i) => i.id).length + frames.reduce((n, f) => n + f.result.items.filter((i) => i.id).length, 0);
  return { text, url: top.url, title: top.title, count, changed };
}

// Waits until a tab has loaded and its content has stopped changing (see settleDom), up to max ms.
// A navigation that starts meanwhile replaces the page under the script: then it waits for the new
// one. Returns true if the page went quiet in time.
async function settle(tabId, quiet, max) {
  const end = Date.now() + max;
  for (let i = 0; i < 3 && Date.now() < end; i++) {
    const t = await chrome.tabs.get(tabId).catch(() => null);
    if (!t) return true;
    if (t.status === 'loading') await waitForTab(tabId, Math.max(500, end - Date.now()));
    const left = end - Date.now();
    if (left < 100) return false;
    try {
      const [r] = await withTimeout(chrome.scripting.executeScript({ target: { tabId }, func: settleDom, args: [quiet, left] }), left + 1500, 'settle');
      if (r?.result) return !!r.result.quiet;
    } catch {}
    await sleep(150);
  }
  return false;
}

// Waits for the page to settle after an action, then reports what changed. ms is the longest a
// page that just navigated or keeps loading results gets before the report.
async function afterPageAction(tabId, ms = 900) {
  await sleep(Math.min(ms, 300));
  const calm = await settle(tabId, 450, ms + 3000);
  const t = await chrome.tabs.get(tabId);
  let view = null;
  try { view = await pageView(tabId, { diff: true }); } catch {}
  // A tab in the background draws a menu or dialog late (its animations wait for a frame): when
  // nothing changed yet, look again a few times before saying "no visible change".
  const url0 = t.url;
  for (let i = 0; i < 3 && view && view.text.includes("No visible change on the page"); i++) {
    await sleep(700);
    const now = await chrome.tabs.get(tabId).catch(() => null);
    if (!now || now.url !== url0) break;
    try { view = await pageView(tabId, { diff: true }); } catch { break; }
  }
  const busy = calm ? '' : '\n(The page was still changing when this was taken: results may still be loading. If something is missing, wait and call get_page_elements.)';
  const type = isWebUrl(t.url) ? await inject(tabId, readPageType).catch(() => '') : '';
  const warning = type === 'unavailable' || type === 'security' ? `\n${readBarrierResult(t.url, type).content}` : '';
  return { tab: t, text: `Tab id=${t.id} is now: ${t.title} (${t.url})${busy}${warning}${view?.text ? '\n' + view.text : ''}` };
}

function bingResultsInPage(limit) {
  const out = [];
  for (const li of document.querySelectorAll('li.b_algo')) {
    const a = li.querySelector('h2 a');
    if (!a) continue;
    const snip = li.querySelector('.b_caption p, .b_lineclamp2, .b_lineclamp3, .b_paractl, p');
    out.push({ title: a.textContent.trim(), url: a.href, snippet: snip ? snip.textContent.trim() : '' });
    if (out.length >= limit) break;
  }
  return out;
}

// ---------------------------------------------------------------------------
// Tab helpers

function isWebUrl(u) {
  return /^(https?|file):/i.test(u || '');
}

function isInternalUrl(u) {
  return INTERNAL_URL.test(u || '');
}

async function captureInternalTab(tab) {
  try {
    await chrome.tabs.update(tab.id, { active: true });
    if (tab.windowId != null) await chrome.windows.update(tab.windowId, { focused: true }).catch(() => {});
    await sleep(150);
    const dataUrl = await chrome.tabs.captureVisibleTab(tab.windowId, { format: 'jpeg', quality: 80 });
    const m = /^data:([^;]+);base64,(.+)$/.exec(dataUrl || '');
    if (!m) throw new Error('capture returned no image');
    return { mediaType: m[1], data: m[2] };
  } catch (e) {
    return { error: e.message || String(e) };
  }
}

function normalizeUrl(u) {
  u = String(u || '').trim();
  if (!/^[a-z][a-z0-9+.-]*:/i.test(u)) u = 'https://' + u;
  const x = new URL(u);
  if (!['http:', 'https:'].includes(x.protocol)) throw new Error('Only http(s) URLs are allowed.');
  return guardUrl(x.href);
}

function waitForTab(tabId, timeout = 20000) {
  return new Promise((resolve) => {
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      chrome.tabs.onUpdated.removeListener(listener);
      clearTimeout(timer);
      resolve();
    };
    const listener = (id, info) => {
      if (id === tabId && info.status === 'complete') finish();
    };
    const timer = setTimeout(finish, timeout);
    chrome.tabs.onUpdated.addListener(listener);
    chrome.tabs.get(tabId).then((t) => t.status === 'complete' && finish(), finish);
  });
}

async function targetTab(tabId) {
  // Models that fill in every parameter send 0 (or -1) for "no tab": that's the current tab too.
  if (tabId != null && tabId !== '' && Number(tabId) > 0) {
    try {
      return await chrome.tabs.get(Number(tabId));
    } catch {
      throw new Error(`No tab with id ${tabId}. Use list_tabs to see open tabs.`);
    }
  }
  const [active] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
  // From Rold's own pages (the new tab chat, a routine running in the background) "this tab"
  // means the page the agent just opened, not the chat itself.
  const base = chrome.runtime?.getURL?.('');
  const own = !!base && !!active?.url?.startsWith(base);
  if (own && lastAgentTabId != null) {
    try { return await chrome.tabs.get(lastAgentTabId); } catch {}
  }
  // Otherwise the web page the user looked at last, not Rold's own page.
  if (own) {
    const recent = (await chrome.tabs.query({})).filter((t) => isWebUrl(t.url) && !unseenAgentTabs.has(t.id)).sort((a, b) => (b.lastAccessed || 0) - (a.lastAccessed || 0))[0];
    if (recent) return recent;
  }
  if (active) return active;
  const tabs = (await chrome.tabs.query({})).filter((t) => isWebUrl(t.url) && !unseenAgentTabs.has(t.id));
  tabs.sort((a, b) => (b.lastAccessed || 0) - (a.lastAccessed || 0));
  if (!tabs.length) throw new Error('There is no open web page tab.');
  return tabs[0];
}

async function inject(tabId, func, args = []) {
  await guardTab(tabId);
  try {
    const [res] = await withTimeout(chrome.scripting.executeScript({ target: { tabId }, injectImmediately: true, func, args }), 45000, FROZEN);
    return res ? res.result : undefined;
  } catch (e) {
    if (e.message === FROZEN) throw new Error(FROZEN + (await unfreeze(tabId)));
    throw new Error(`Can't access this tab (${e.message}). Browser-internal pages and the add-ons store are off limits. Use browser_info for the installed build.`);
  }
}

// Waits until the page's text is there and has stopped growing. Shops and news sites keep
// loading images, ads and trackers long after the text is on screen, so waiting for the
// tab to finish loading can take many seconds longer than reading needs.
// On a store that answers in a tab (Mercado Libre), a few hundred steady characters aren't
// enough: a first visit shows a shell (the header, "Enviar a …") or a stop page that reloads by
// itself into the results a few seconds later. There the page counts as loaded once prices or
// result cards are on it, the site says nothing matched, or it shows a security check.
async function waitForText(tabId, ctx, timeout = 20000, needPrices = false) {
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
        args: [store ? { empty: STORE_EMPTY.source, price: STORE_PRICE.source } : null],
      }), 2000, 'probe');
      p = r?.result || null;
    } catch {}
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
function searchResultProgress() {
  const text = (document.querySelector('main, [role=main]')?.innerText || document.body?.innerText || '').trim();
  const explicit = /\b(?:no (?:results|matches|services|flights|se encontraron|encontramos|hay servicios|hay resultados|podemos ofrecer)|sin resultados|error|no disponible|unavailable)\b/i.test(document.body?.innerText || text);
  const price = /(?:US\$|U\$S|\$U|R\$|[$��]|\b(?:USD|UYU|ARS|EUR))\s*[\d.,]+/i.test(text);
  return { ready: explicit || price || text.length >= 600 };
}

// Search results often contain plain text rather than controls. Return that text with the
// search action so the model does not need another round trip just to read the answer.
async function searchPageText(tabId, ctx) {
  const deadline = Date.now() + 6000;
  while (Date.now() < deadline) {
    if (ctx?.signal?.aborted) throw new DOMException('Aborted', 'AbortError');
    const state = await inject(tabId, searchResultProgress).catch(() => null);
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

// What opening or navigating a tab returns: the page itself, so the model never has to spend another
// turn (or a blind wait) to see what loaded.
async function loadedPage(tabId, ctx, did) {
  const t = await chrome.tabs.get(tabId);
  try {
    const page = await TOOLS.find((tool) => tool.name === 'read_tab').run({ tab_id: t.id }, ctx);
    // Surface the one-call form tool before the model starts clicking individual controls.
    const view = await pageView(t.id, { selector: '', text: false, limit: 300 }).catch(() => null);
    const fields = (view?.text?.match(/^\s*\[[^\]]+\] (?:textbox|combobox|searchbox|spinbutton|radio|checkbox|select|input)\b|\((?:collapsed|expanded)\)/gm) || []).length;
    const tip = fields >= 4 ? '\n[This page has a form: fill_form fills all its fields by name and submits a search in one call.]' : '';
    return { ...page, content: `${did} id=${t.id}.${tip}\n${page.content}`, url: t.url };
  } catch (e) {
    if (e.name === 'AbortError') throw e;
    return { content: `${did} id=${t.id}: ${t.title} (${t.url})`, url: t.url };
  }
}

// What waitForText looks at in the page. Self-contained: injected with chrome.scripting.
function pageProgress(store) {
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
      : (text.slice(0, 40000).match(/(?:US\$|U\$S|\$U|R\$|[$€£])\s?\d|\b(?:USD|UYU|ARS|MXN|CLP|COP|PEN|BRL|EUR|GBP)\s?\d/g) || []).length,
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
const TAB_FIRST = /(^|\.)mercado(libre|livre)\.(com|cl|com\.[a-z]{2})$/;
const learnedTabFirst = new Set();
const hostOf = (u) => { try { return new URL(u).hostname.toLowerCase().replace(/^www\./, ''); } catch { return ''; } };
const wantsTab = (u) => { const h = hostOf(u); return !!h && (TAB_FIRST.test(h) || learnedTabFirst.has(h)); };
const learnWantsTab = (u) => { const h = hostOf(u); if (h) learnedTabFirst.add(h); };
const WALL = /\/(gz\/)?(account-verification|captcha(?:-v\d+)?|challenge|security-check|robot-check|validate-captcha)|\/cdn-cgi\/challenge|\/sorry\/index/i;
// A security check a tab landed on instead of the page (Mercado Libre's /captcha/wall, its
// /gz/account-verification, Cloudflare, Google's /sorry).
const WALL_PAGE = /\/(gz\/)?(account-verification|captcha(?:-v\d+)?|challenge|security-check|robot-check|validate-captcha)(\/|$)|\/cdn-cgi\/challenge|\/sorry\/index/i;
const wallUrl = (u) => { try { return WALL_PAGE.test(new URL(u).pathname); } catch { return false; } };
function botWall(asked, res) {
  if ([401, 403, 429].includes(res.status) || (res.status === 503 && /cloudflare/i.test(res.headers.get('server') || ''))) return true;
  try { return WALL.test(new URL(res.url).pathname) && !WALL.test(new URL(asked).pathname); } catch { return false; }
}

const PRICE_RE = /(?:US\$|U\$S|\$U|R\$|[$€£])\s?\d|\b(?:USD|UYU|ARS|MXN|CLP|COP|PEN|BRL|EUR|GBP)\s?\d/;
const STORE_PRICE = /(?:US\$|U\$S|\$U|R\$|[$€£]|\b(?:USD|UYU|ARS|MXN|CLP|COP|PEN|BRL|EUR|GBP))\s*(?!0+(?:[.,]0+)?(?![\d.,]))\d/;
const STORE_EMPTY = /\b(?:no (?:se encontraron|encontramos|hay) (?:productos|resultados)|sin resultados|no (?:matching products|(?:products|results) found))\b|(?<![\d.,])\b0 (?:productos|resultados|results)\b/i;

// The same check runs against a fetched DOM and a real tab. Look at page headings and
// controls so links in menus and footers do not turn a usable page into a wall.
function readPageType(docArg, pageUrl) {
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

function needsScreenshot(page) {
  return !page.error && !page.pdf && (page.imageLabels || page.visuals ||
    (!page.listings && !page.frames && !page.pdfs && page.text.trim().length < 80));
}

const canScreenshot = (ctx, tab) => ctx?.vision && !ctx.quick && (ctx.computer || tab?.active);
const screenshotNote = (tabId) => `\nScreenshot available with screenshot (tab_id=${tabId}).`;

// A site that walls off reading can still be searched: the search engine has its pages with their
// text. Mercado Libre's product pages (articulo.…) carry the price; its listing pages aren't indexed.
function searchInstead(url, type) {
  if (!['security', 'login'].includes(type)) return '';
  const h = hostOf(url);
  const ml = /(^|\.)mercado(libre|livre)\./.exec(h);
  const site = ml ? `articulo.${h.replace(/^(?:[\w-]+\.)*?(mercado(?:libre|livre)\.)/, '$1')}` : h;
  return ` Its pages can still be found with web_search: site:${site} plus a description of what you want (results carry each page's text${ml ? ', with price and condition' : ''}).`;
}

function readBarrierResult(url, type, tabId) {
  const [what, detail] = READ_BARRIER[type];
  return {
    content: `${host(url)} returned ${what}.${type === 'unavailable' ? ' Report the outage and move on; do not repeatedly retry the same failed action.' : tabId == null ? ` Use another source for this question.${searchInstead(url, type)}` : screenshotNote(tabId) + searchInstead(url, type)}`,
    isError: true,
    detail,
  };
}

// read_url results kept for a few minutes per chat.
const READ_CACHE = new Map();
const READ_TTL = 10 * 60 * 1000;
function keepRead(key, r) {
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
export function prefetchReads(sources, ctx) {
  if (!sources?.length || ctx.noTab) return;
  const read = TOOLS.find((t) => t.name === 'read_url');
  const map = (ctx.prefetch ||= new Map());
  const hosts = new Set();
  let started = 0;
  for (const s of sources) {
    if (started >= 4) break;
    let url;
    try { url = normalizeUrl(s.url); const u = new URL(url); if (!/^https?:$/.test(u.protocol) || hosts.has(u.hostname)) continue; hosts.add(u.hostname); } catch { continue; }
    if (isBlockedUrl(url) || wantsTab(url) || isPdfUrl(url)) continue;
    const key = `${ctx.chatId || ''} ${url} `;
    if (map.has(key) || READ_CACHE.has(key)) continue;
    started++;
    const own = { ...ctx, noTab: true, readBarriers: new Map(ctx.readBarriers || []) };
    const job = read.run({ url }, own).then(() => { const e = READ_CACHE.get(key); if (e) e.ahead = true; }).catch(() => {}).finally(() => { map.delete(key); });
    map.set(key, job);
  }
}
function cachedRead(key) {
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

async function readViaTab(url, ctx, needPrices = false, part = 0) {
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
    const page = await withListings(tab.id, await inject(tab.id, readPage, [MAX_TEXT, null, '', 0, part]));
    retain = canScreenshot(ctx, now) && needsScreenshot(page);
    return retain ? { ...page, tabId: tab.id } : page;
  } finally {
    if (!retain) await chrome.tabs.remove(tab.id).catch(() => {});
  }
}

// A store's results page as a list: one line per product with its price in an explicit currency
// (Mercado Libre shows "$" for the local currency and "US$" for dollars, which the page's flat
// text easily mixes up), condition, seller, shipping and a clean link, plus the page's own filter
// links (RAM, price range, condition…) to narrow the search exactly. Mercado Libre only for now.
async function withListings(tabId, page) {
  if (!page || page.error || page.pdf) return page;
  if (!TAB_FIRST.test(hostOf(page.url || ''))) {
    if (!page.imageLabels && !PRICE_RE.test(page.text || '')) return page;
    let found = null;
    try { found = await inject(tabId, shopListings, []); } catch {}
    return withShop(page, found);
  }
  let data = null;
  try { data = await inject(tabId, storeListings, []); } catch {}
  if (!data) return page;
  if (data.kind === 'product') return { ...page, text: `${data.text}\n\n${page.text}` };
  if (!data.items?.length) return page;
  return { ...page, text: listingsText(data, page.url), listings: data.items.length };
}

// What shopListings found, put into a page's text. A results page becomes the product list (the
// rest of it is menus, filters and ads); a product page keeps its text under a short summary; a
// page where products are only part of it (a home page with a few offers) keeps its text too.
function withShop(page, data) {
  if (!data) return page;
  if (data.kind === 'product') return { ...page, text: `${data.text}\n\n${page.text}` };
  if (!data.items?.length) return page;
  // Generic action labels are not product names; keep the original page's details instead.
  if (data.items.filter((it) => /^(select|choose|view|details|ver|seleccionar|elegir|reservar|book)(\s|$)/i.test(it.title)).length > data.items.length / 2) return page;
  const text = shopText(data, page.url);
  if (data.items.length < 6 && data.share < 0.4 && !data.results) return { ...page, text: `${text}\n\n--- The rest of the page ---\n${page.text}` };
  return { ...page, text, listings: data.items.length };
}

// One product per line, with currency as shown or identified from the page and payment terms.
function shopText(d, url) {
  const items = d.items;
  const curs = new Set(items.flatMap((it) => [it.price, ...it.also].map((p) => (p.match(/^[A-Za-z ]+?(?= \d)/) || [''])[0]).filter(Boolean)));
  // The tax wording most cards share ("IVA inc") is said once; a card that differs says its own.
  const taxes = items.map((it) => (it.tax || '').toLowerCase()).filter(Boolean);
  const common = taxes.sort((a, b) => taxes.filter((t) => t === b).length - taxes.filter((t) => t === a).length)[0] || '';
  const sameTax = !!common && taxes.filter((t) => t === common).length >= items.length * 0.8;
  const lines = items.map((it, i) => {
    const bits = [it.price || (it.also.length ? 'no total price shown' : 'no price shown (open it for the price)')];
    if (it.was) bits.push(`was ${it.was}`);
    for (const a of it.also) bits.push(`also ${a}`);
    if (it.ship) bits.push(`shipping ${it.ship}`);
    if (it.tax && !sameTax) bits.push(it.tax);
    if (it.ad) bits.push('sponsored');
    bits.push(...it.notes);
    if (it.context?.length) bits.push(`card details: ${it.context.join('; ')}`);
    return `${i + 1}. ${it.title} | ${bits.join(' | ')}\n   ${it.url}`;
  });
  return [
    `${d.results ? `${host(url)} results${d.total ? `: ${d.total}` : ''}` : `${host(url)}: offers on this page, not necessarily results for the requested search`}. ${items.length} product${items.length === 1 ? '' : 's'} in the site's order${items.some((it) => it.ad) ? ' ("sponsored" ones are ads)' : ''}.`,
    `Prices are as the store shows them, each with its currency${sameTax ? ` (the store words them "${items.find((it) => it.tax && it.tax.toLowerCase() === common).tax}")` : ''}${curs.size > 1 ? ` (${[...curs].join(' and ')} are mixed: convert before comparing)` : ''}.${items.some((it) => it.paymentTerms) ? ' Keep payment conditions with their prices. Compare full prices and show restricted offers separately.' : ''} Check the seller’s title against the requested model, specs and condition.`,
    '',
    ...lines,
    ...(d.next ? ['', `Next page of results: ${d.next}`] : []),
  ].join('\n');
}


// The last dollar rate a Mercado Libre results page gave, per currency: small result pages
// (no price filter) leave it out.
const STORE_RATE = {};
const LOCAL_CURRENCY = { uy: 'UYU', ar: 'ARS', mx: 'MXN', cl: 'CLP', co: 'COP', pe: 'PEN', br: 'BRL', ve: 'VES', ec: 'USD', bo: 'BOB', py: 'PYG', cr: 'CRC', do: 'DOP', gt: 'GTQ', pa: 'USD', hn: 'HNL', ni: 'NIO', sv: 'USD' };

function listingsText(d, url) {
  const local = LOCAL_CURRENCY[hostOf(url).split('.').pop()] || 'local currency';
  // The site's own dollar rate (it sorts by price with it): each local price also shows about
  // what it is in dollars, so prices in both currencies compare at a glance.
  if (d.rate > 0) STORE_RATE[local] = d.rate;
  const rate = local !== 'USD' ? STORE_RATE[local] || 0 : 0;
  const inUsd = (m) => {
    const n = Number(String(m.amount).replace(/\./g, '').replace(',', '.'));
    return rate && n ? ` (≈ USD ${String(Math.round(n / rate)).replace(/\B(?=(\d{3})+(?!\d))/g, '.')})` : '';
  };
  const money = (m) => (m ? `${m.usd ? 'USD' : local} ${m.amount}${m.usd ? '' : inUsd(m)}` : '?');
  const lines = d.items.map((it, i) => {
    const bits = [money(it.price)];
    if (it.before) bits.push(`was ${money(it.before)}${it.off ? `, ${it.off}` : ''}`);
    if (it.condition) bits.push(it.condition);
    if (it.seller) bits.push(`seller: ${it.seller}`);
    if (it.other) bits.push(`also offered${it.other.seller ? ` by ${it.other.seller}` : ''} at ${money(it.other.price)}`);
    if (it.shipping) bits.push(it.shipping);
    if (it.rating) bits.push(`rated ${it.rating}`);
    if (it.ad) bits.push('sponsored');
    return `${i + 1}. ${it.title} | ${bits.join(' | ')}${it.attrs ? ` | ${it.attrs}` : ''}\n   ${it.url}`;
  });
  const filters = (d.filters || []).map((g) => `- ${g.name}: ${g.options.map((o) => `${o.label}${o.count ? ` (${o.count})` : ''} → ${o.url}`).join(' ; ')}`);
  return [
    `Mercado Libre results${d.total ? `: ${d.total}` : ''}${d.applied?.length ? ` (filters on: ${d.applied.join(', ')})` : ''}. ${d.items.length} listings on this page, in the site's order (${d.sort || 'most relevant first'}).`,
    ...(d.query ? [`Searched for: "${d.query}". When the user asks about "these" results, the search words and the filters on are part of what they want.`] : []),
    `Prices: USD = US dollars (shown "US$" on the site), ${local} = the local currency (shown "$"). Both appear; keep each listing's own currency, and don't leave listings out of a comparison or a budget for being in the other one.${rate ? ` Mercado Libre's own rate today is 1 USD = ${rate} ${local}; the "≈ USD" after a ${local} price is that price converted with it: use it to compare listings in different currencies and to check a budget (say the rate once if you convert).` : ''} Condition: Nuevo (new), Usado (used), Reacondicionado (refurbished) or Caja abierta (open box); the site labels only the last three, so Nuevo means no label, and an older model (a laptop from a few generations ago) listed that way is often refurbished stock: say so when recommending it. Titles are written by sellers and carry the specs: check each against what the user asked (RAM, screen, processor, condition) before recommending, since a search also matches listings that merely mention a term.`,
    ...(d.auto?.length ? [`Mercado Libre added ${d.auto.length === 1 ? 'this filter' : 'these filters'} by itself, from the search words: ${d.auto.map((a) => a.name).join(', ')}. That can leave out most of what the user is after (a plain "macbook-air" search gets "Core i5" and lists only old Intel models). Unless the user asked for it, read_url the search without it: ${d.auto.map((a) => `without ${a.name} → ${a.url}`).join(' ; ')}`] : []),
    '',
    ...lines,
    ...(d.next ? ['', `Next page of results: ${d.next}`] : []),
    ...(filters.length ? ['', 'Filters on this page (read_url a link to narrow the results exactly; the number is how many listings match):', ...filters] : []),
  ].join('\n');
}

// Self-contained (injected): the result cards and filters of a Mercado Libre search page, or the
// key facts of a product page.
function storeListings() {
  const txt = (el) => {
    const t = el ? (el.innerText || el.textContent || '').replace(/\s+/g, ' ').trim() : '';
    const half = t.slice(0, (t.length - 1) / 2);
    return half && t === `${half} ${half}` ? half : t; // labels repeated for screen readers
  };
  const clean = (href) => {
    try {
      const u = new URL(href, location.href);
      u.hash = '';
      const keep = u.searchParams.get('pdp_filters');
      u.search = '';
      if (keep) u.searchParams.set('pdp_filters', keep);
      return u.toString();
    } catch { return href; }
  };
  const amount = (el) => {
    if (!el) return null;
    const label = el.getAttribute('aria-label') || '';
    const sym = txt(el.querySelector('.andes-money-amount__currency-symbol'));
    const frac = txt(el.querySelector('.andes-money-amount__fraction'));
    const cents = txt(el.querySelector('.andes-money-amount__cents'));
    if (!frac) return null;
    const usd = /US\$|U\$S|USD/.test(sym) || /d[oó]lar/i.test(label);
    return { usd, amount: frac + (cents ? `,${cents}` : '') };
  };
  const local = { uy: 'UYU', ar: 'ARS', mx: 'MXN', cl: 'CLP', co: 'COP', pe: 'PEN', br: 'BRL' }[location.hostname.split('.').pop()] || 'local currency';
  const money = (x) => (x ? `${x.usd ? 'USD' : local} ${x.amount}` : '');
  if (document.querySelector('.ui-pdp-container, .ui-pdp-price')) {
    const title = txt(document.querySelector('.ui-pdp-title, h1'));
    const p = amount(document.querySelector('.ui-pdp-price__second-line .andes-money-amount, .ui-pdp-price .andes-money-amount:not(.andes-money-amount--previous)'));
    const before = amount(document.querySelector('.ui-pdp-price .andes-money-amount--previous'));
    const sub = txt(document.querySelector('.ui-pdp-header__subtitle'));
    return { kind: 'product', text: `[Product page: ${title}${p ? ` | price ${money(p)}` : ''}${before ? ` (was ${money(before)})` : ''}${sub ? ` | ${sub}` : ''}. Prices: USD = US dollars ("US$" on the site), ${local} = local currency ("$").]` };
  }
  // The page's own state (a script holding JSON): the site's dollar rate.
  let state = [...document.scripts].map((s) => s.textContent || '').filter((t) => t.includes('"conversions"') || t.includes('"next_page"')).join('\n');
  const rateIn = (t) => Number((new RegExp(`"conversions":\\{"usd_${local.toLowerCase()}":([\\d.]+)`).exec(t) || [])[1]) || 0;
  let rate = rateIn(state);
  const cards = [...document.querySelectorAll('.poly-card')];
  const list = cards.length ? cards : [...document.querySelectorAll('.ui-search-result__wrapper')];
  const items = [];
  for (const c of list) {
    // A card can carry a second offer ("Otra opción de compra": another seller, often in the
    // other currency) in a buy box: keep its prices and seller apart from the listing's own.
    const box = c.querySelector('.poly-component__buy-box');
    const own = (sel) => [...c.querySelectorAll(sel)].find((el) => !box?.contains(el)) || null;
    const a = c.querySelector('a.poly-component__title, .poly-component__title a, .ui-search-item__group__element.ui-search-link, h2 a, h3 a, a[href]');
    const title = txt(c.querySelector('.poly-component__title, .ui-search-item__title, h2, h3')) || txt(a);
    if (!a || !title) continue;
    const price = amount(own('.poly-price__current .andes-money-amount, .ui-search-price__second-line .andes-money-amount, .andes-money-amount:not(.andes-money-amount--previous)'));
    const alt = box && amount(box.querySelector('.poly-price__current .andes-money-amount'));
    if (!price) continue;
    const all = txt(c);
    items.push({
      title,
      url: clean(a.href),
      price,
      before: amount(own('.andes-money-amount--previous')),
      off: txt(own('.poly-price__discount-polylabel, .andes-money-amount__discount, .ui-search-price__discount')),
      other: alt ? { price: alt, seller: txt(box.querySelector('.poly-component__seller')).replace(/^Por\s+/i, '') } : null,
      // The site labels only used, refurbished and open-box items; an unlabeled one is new.
      condition: txt(c.querySelector('.poly-component__item-condition, .ui-search-item__group__element--condition'))
        || ({ r: 'Reacondicionado', u: 'Usado', c: 'Caja abierta' }[((/\b(reacondicionad|usad|caja abierta)/i.exec(title) || [])[1] || '').charAt(0).toLowerCase()])
        || 'Nuevo',
      seller: txt(own('.poly-component__seller')).replace(/^Por\s+/i, ''),
      shipping: txt(c.querySelector('.poly-component__shipping, .poly-component__shipping-v2, .ui-search-item__shipping')),
      rating: txt(c.querySelector('.poly-reviews__rating')),
      attrs: [...c.querySelectorAll('.poly-attributes_list li, .poly-attributes-list li')].map(txt).filter(Boolean).join(', '),
      ad: /\bPublicidad\b|\bPromocionado\b/.test(all) || /click1\.mercadoli/.test(a.href),
    });
    if (items.length >= 60) break;
  }
  const filters = [];
  for (const g of document.querySelectorAll('.ui-search-filter-dl')) {
    const name = txt(g.querySelector('.ui-search-filter-dt-title'));
    if (!name) continue;
    const options = [...g.querySelectorAll('a.ui-search-link')].slice(0, 8).map((o) => ({
      label: txt(o.querySelector('.ui-search-filter-name')) || o.getAttribute('aria-label') || txt(o),
      count: txt(o.querySelector('.ui-search-filter-results-qty')).replace(/[()]/g, ''),
      url: clean(o.href),
    })).filter((o) => o.label && o.url);
    if (options.length) filters.push({ name, options });
    if (filters.length >= 14) break;
  }
  const applied = [...document.querySelectorAll('.ui-search-applied-filters .andes-tag__label, .ui-search-applied-filters .andes-tag')].map(txt).filter((x, i, all) => x && all.indexOf(x) === i).slice(0, 8);
  // A tab in the background may never draw the results (signed in, the page waits until it is
  // seen), but the page carries them as data from the start: read the listings from there.
  let total = txt(document.querySelector('.ui-search-search-result__quantity-results'));
  let query = (document.querySelector('input[name="as_word"]')?.value || '').trim();
  if (!items.length) {
    // The data sits in a script, wrapped differently from one visit to another: as an object
    // (_n.ctx.r={…}) or streamed inside a quoted string (_n.ctx.s["nr"].q("0:{\\"…")). Unquote the
    // strings that hold listings, then find each piece by its own key and read just that object.
    const unquote = (t) => {
      const out = [];
      for (let i = t.indexOf('"'); i >= 0 && i < t.length; i = t.indexOf('"', i + 1)) {
        let j = i + 1;
        while (j < t.length && t[j] !== '"') j += t[j] === '\\' ? 2 : 1;
        const lit = t.slice(i, j + 1);
        if (lit.length > 200 && lit.includes('\\"polycard\\":{')) {
          // JavaScript escapes JSON lacks: \xNN and \' (an escaped backslash is kept as it is).
          const json = lit.replace(/\\(?:x([0-9a-fA-F]{2})|(')|\\)/g, (m, hex, q) => (hex ? `\\u00${hex}` : q ? q : m));
          try { out.push(JSON.parse(json)); } catch {}
        }
        i = j;
      }
      return out.join('\n');
    };
    const data = [...document.scripts].map((x) => x.textContent || '').map((t) => [
      t.includes('"polycard":{') ? t : '',
      t.includes('\\"polycard\\":{') ? unquote(t) : '',
    ].join('\n')).filter((t) => t.trim()).join('\n');
    // The next page, the dollar rate and the site's own filters are in the same data.
    if (data) {
      state = `${state}\n${data}`;
      rate ||= rateIn(data);
    }
    const objectAt = (at) => {
      let depth = 0;
      let str = false;
      let esc = false;
      for (let i = at; i < data.length; i++) {
        const ch = data[i];
        if (str) { if (esc) esc = false; else if (ch === '\\') esc = true; else if (ch === '"') str = false; continue; }
        if (ch === '"') str = true;
        else if (ch === '{') depth++;
        else if (ch === '}' && --depth === 0) { try { return JSON.parse(data.slice(at, i + 1)); } catch { return null; } }
      }
      return null;
    };
    const objects = (key) => {
      const out = [];
      for (let at = data.indexOf(key); at >= 0 && out.length < 120; at = data.indexOf(key, at + key.length)) {
        const o = objectAt(at + key.length - 1);
        if (o) out.push(o);
      }
      return out;
    };
    const seen = new Set();
    const cardsData = objects('"polycard":{').filter((pc) => {
      const id = pc?.metadata?.id || pc?.unique_id;
      if (!id || seen.has(id)) return false;
      seen.add(id);
      return true;
    });
    // "Sampler {icon_cockade}" with its values: the words, without the icons.
    const fill = (o) => (o && typeof o.text === 'string' ? o.text.replace(/\{(\w+)\}/g, (_, k) => {
      const v = (o.values || []).find((x) => x.key === k);
      return v?.pill?.text || v?.label?.text || '';
    }).replace(/\s+/g, ' ').trim() : '');
    const cash = (p) => {
      if (!p || typeof p.value !== 'number') return null;
      const whole = Math.trunc(p.value).toLocaleString('es-UY');
      const cents = Math.round((p.value % 1) * 100);
      return { usd: p.currency === 'USD', amount: whole + (cents ? `,${String(cents).padStart(2, '0')}` : '') };
    };
    for (const pc of cardsData) {
      if (!pc?.components) continue;
      const part = (type) => pc.components.find((c) => c.type === type)?.[type];
      const title = String(part('title')?.text || '').replace(/\s+/g, ' ').trim();
      const href = pc.metadata?.url || '';
      const p = part('price') || {};
      const price = cash(p.current_price);
      if (!title || !href || !price) continue;
      const prev = (p.price_labels || []).flatMap((l) => l.values || []).find((v) => v.key === 'previous_price')?.price;
      items.push({
        title,
        url: clean(/^https?:/.test(href) ? href : `https://${href}`),
        price,
        before: cash(prev),
        off: fill(p.discount_polylabel),
        other: null,
        condition: part('item_condition')?.text
          || ({ r: 'Reacondicionado', u: 'Usado', c: 'Caja abierta' }[((/\b(reacondicionad|usad|caja abierta)/i.exec(title) || [])[1] || '').charAt(0).toLowerCase()])
          || 'Nuevo',
        seller: fill(part('seller')).replace(/^Por\s+/i, ''),
        shipping: [].concat(part('shipping_v2') || part('shipping') || []).map(fill).filter(Boolean).join(' '),
        rating: fill(part('review_compacted')),
        attrs: (part('attributes_list')?.texts || []).join(', '),
        ad: pc.metadata?.is_pad === 'true' || /click1\.mercadoli/.test(href),
      });
      if (items.length >= 60) break;
    }
    // A sidebar block ({"type":"TOTAL_RESULTS",…}): the object that opens just before its type.
    const block = (type) => {
      const at = data.indexOf(`"type":"${type}"`);
      return at < 0 ? null : objectAt(data.lastIndexOf('{', at));
    };
    if (items.length) {
      total ||= block('TOTAL_RESULTS')?.text || '';
      try { query ||= JSON.parse(`"${(/"query":"((?:[^"\\]|\\.)*)"/.exec(data) || [])[1] || ''}"`); } catch {}
      for (const f of block('APPLIED_FILTERS')?.filters || []) {
        const name = f?.values?.[0]?.name || f?.name;
        if (name && !applied.includes(name) && applied.length < 8) applied.push(name);
      }
      if (!filters.length) {
        for (const g of block('AVAILABLE_FILTERS')?.filters || []) {
          if (g?.type === 'highlighted') continue; // a switch repeated further down the list
          const options = (g?.values || []).slice(0, 8).map((v) => ({
            label: v?.name || '',
            count: String(v?.results ?? (/applied_value_results%3D(\d+)/.exec(v?.url || '') || [])[1] ?? ''),
            url: v?.url ? clean(v.url) : '',
          })).filter((o) => o.label && o.url);
          if (g?.name && options.length) filters.push({ name: g.name, options });
          if (filters.length >= 14) break;
        }
      }
    }
  }
  // The "Siguiente" link is drawn with href="" (it would read as this same page); the page's
  // state has the real next page (…_Desde_49…).
  const unjson = (s) => { try { return JSON.parse(`"${s}"`); } catch { return ''; } };
  const nextState = /"next_page":\{[^{}]*?"url":"([^"]+)"[^{}]*?"show":true/.exec(state);
  const nextLink = document.querySelector('.andes-pagination__button--next a[href]:not([href=""]), li.andes-pagination__button--next a[href]:not([href=""])');
  const nextUrl = nextState ? clean(unjson(nextState[1])) : nextLink ? clean(nextLink.href) : '';
  // Filters the site picked by itself from the words (a plain "macbook-air" search gets "Core i5"
  // and shows only old Intel models), each with the link that takes it off.
  const auto = [];
  for (const m of state.matchAll(/"name":"([^"]{1,80})","url":"([^"]+)","unapply_filter_text":"/g)) {
    const u = unjson(m[2]);
    if (!/unapplied_autoselect(%3D|=)true/.test(u) || auto.some((a) => a.name === unjson(m[1]))) continue;
    auto.push({ name: unjson(m[1]), url: clean(u) });
    if (auto.length >= 5) break;
  }
  return {
    kind: 'list',
    query,
    total,
    sort: txt(document.querySelector('.ui-search-sort-filter .andes-dropdown__display-values')),
    applied,
    items,
    filters,
    next: nextUrl && nextUrl !== clean(location.href) ? nextUrl : '',
    rate,
    auto,
  };
}

// Self-contained (injected into a tab, or given a fetched document): the products of any store's
// results page, or the key facts of a product page, read from the page's structured data
// (schema.org JSON-LD), its embedded state (Next.js and the like) or its repeated product cards
// (sibling boxes that each hold a link and a price). Null when the page isn't a store page.
function shopListings(docArg, pageUrl) {
  const doc = docArg || document;
  const live = !docArg;
  const here = pageUrl || location.href;
  let host = '';
  try { host = new URL(here).hostname.toLowerCase(); } catch { return null; }
  const body = doc.body;
  if (!body) return null;
  const sq = (s) => String(s == null ? '' : s).replace(/\s+/g, ' ').trim();
  const SKIPTAG = /^(SCRIPT|STYLE|NOSCRIPT|TEMPLATE|SELECT|OPTION|TEXTAREA|svg)$/i;
  // The visible words of an element; a fetched page has no layout, so its text is gathered by hand.
  const lines = (el) => {
    if (!el) return [];
    if (live) return String(el.innerText || el.textContent || '').split(/\n+/).map(sq).filter(Boolean);
    const out = [];
    const w = doc.createTreeWalker(el, 4);
    for (let n = w.nextNode(); n; n = w.nextNode()) {
      if (n.parentElement && n.parentElement.closest('script,style,noscript,template,select,option')) continue;
      const t = sq(n.nodeValue);
      if (t) out.push(t);
    }
    return out;
  };
  const words = (el) => (live ? sq(el ? el.innerText || el.textContent : '') : lines(el).join(' '));
  const pageText = words(body).slice(0, 30000);

  // Look up currencies in product data and locale hints. Leave an ambiguous "$" as printed.
  const LOCAL = { uy: 'UYU', ar: 'ARS', mx: 'MXN', cl: 'CLP', co: 'COP', pe: 'PEN', br: 'BRL', py: 'PYG', bo: 'BOB', ve: 'VES', cr: 'CRC', do: 'DOP', gt: 'GTQ', hn: 'HNL', ni: 'NIO', ca: 'CAD', au: 'AUD', nz: 'NZD', uk: 'GBP', es: 'EUR', de: 'EUR', fr: 'EUR', it: 'EUR', pt: 'EUR', nl: 'EUR', ie: 'EUR' };
  const CUR = 'US\\$|U\\$S|U\\$D|\\$U|R\\$|AR\\$|MX\\$|CA\\$|AU\\$|C\\$|A\\$|USD|UYU|ARS|MXN|CLP|COP|PEN|BRL|EUR|GBP|CAD|AUD|€|£|\\$';
  const NUM = '(\\d{1,3}(?:[.,\\u00a0\\u202f ]\\d{3})+(?:[.,]\\d{1,2})?|\\d+(?:[.,]\\d{1,2})?)';
  // "USD 599" right after a model code ("VC-270 USD 599") is that price, not "270 USD": a currency followed by a number belongs to that number.
  // A price always has a currency, before the number ("U$S 195", "UYU $52,088") or after it ("195 USD").
  const PRICE = new RegExp(`(?<![A-Za-z0-9])(?:(${CUR})\\s?(?:(${CUR})\\s?)?${NUM}(?![\\d%])(?:\\s?(${CUR})(?![A-Za-z]))?|${NUM}(?![\\d%])\\s?(${CUR})(?![A-Za-z])(?!\\s?\\d))`);
  const region = ((doc.documentElement.getAttribute('lang') || '').split('-')[1] || '').toLowerCase();
  const tld = LOCAL[host.split('.').pop()] || LOCAL[region] || '';
  const ld = [];
  for (const s of doc.querySelectorAll('script[type="application/ld+json"]')) {
    try { ld.push(JSON.parse(s.textContent)); } catch {}
  }
  const nodes = [];
  const collect = (x, d) => {
    if (!x || typeof x !== 'object' || d > 6 || nodes.length > 500) return;
    if (Array.isArray(x)) { x.forEach((y) => collect(y, d + 1)); return; }
    nodes.push(x);
    for (const k of ['@graph', 'mainEntity', 'itemListElement', 'item', 'hasVariant', 'offers']) if (x[k]) collect(x[k], d + 1);
  };
  ld.forEach((x) => collect(x, 0));
  const isType = (x, t) => [].concat(x['@type'] || []).some((y) => String(y).toLowerCase() === t);
  const ldCurs = nodes.map((x) => x.priceCurrency || (x.priceSpecification && x.priceSpecification.priceCurrency)).filter((c) => typeof c === 'string' && /^[A-Z]{3}$/.test(c.toUpperCase())).map((c) => c.toUpperCase());
  const ldCur = ldCurs.sort((a, b) => ldCurs.filter((c) => c === b).length - ldCurs.filter((c) => c === a).length)[0] || '';
  const metaCur = (doc.querySelector('meta[property="product:price:currency"], meta[property="og:price:currency"]') || { getAttribute: () => '' }).getAttribute('content') || '';
  const dollar = ldCur || (/^[A-Za-z]{3}$/.test(metaCur) ? metaCur.toUpperCase() : '') || tld || '$';
  const CODE = { 'US$': 'USD', 'U$S': 'USD', 'U$D': 'USD', '$U': 'UYU', 'R$': 'BRL', 'AR$': 'ARS', 'MX$': 'MXN', 'CA$': 'CAD', 'C$': 'CAD', 'AU$': 'AUD', 'A$': 'AUD', '€': 'EUR', '£': 'GBP', '$': dollar };
  const codeOf = (s) => CODE[s] || s;
  // 1,625.00 / 1.005 / 29,16 / 1 234,5 all become plain digits: 1625, 1005, 29.16, 1234.5.
  const parseNum = (s) => {
    s = String(s).replace(/[   ]/g, '');
    const lastDot = s.lastIndexOf('.');
    const lastCom = s.lastIndexOf(',');
    let dec = '';
    if (lastDot >= 0 && lastCom >= 0) dec = lastDot > lastCom ? '.' : ',';
    else {
      const sep = lastDot >= 0 ? '.' : lastCom >= 0 ? ',' : '';
      if (sep) {
        const parts = s.split(sep);
        if (parts.length === 2 && parts[1].length !== 3) dec = sep;
        else if (parts.length === 2 && parts[0].length > 3) dec = sep;
      }
    }
    const parts = dec ? s.split(dec) : [s];
    const n = Number(`${parts.slice(0, -1).join('').replace(/[.,]/g, '')}${parts.length > 1 ? '.' : ''}${parts[parts.length - 1].replace(/[.,]/g, '')}`);
    return Number.isFinite(n) ? n : NaN;
  };
  const fmt = (n) => String(Math.round(n * 100) / 100);
  const money = (s) => {
    const m = PRICE.exec(s || '');
    if (!m) return null;
    const cur = [m[1], m[2], m[4], m[6]].filter(Boolean);
    const iso = cur.find((c) => /^[A-Z]{3}$/.test(c));
    const n = parseNum(m[3] || m[5]);
    if (!(n > 0)) return null;
    return { cur: codeOf(iso || cur[0]), n, amount: fmt(n), at: m.index, len: m[0].length };
  };
  // Every price in a text, with the few words before and after it ("Antes $499", "$12 shipping").
  const moneyAll = (text) => {
    const out = [];
    const re = new RegExp(PRICE.source, 'g');
    let prev = 0;
    for (let m; out.length < 6 && (m = re.exec(text)); prev = m.index + m[0].length) {
      const p = money(m[0]);
      if (p) out.push({ ...p, at: m.index, before: text.slice(Math.max(prev, m.index - 45), m.index), after: text.slice(m.index + m[0].length, m.index + m[0].length + 55) });
    }
    return out;
  };
  // The text of a price element. Cents drawn in their own small box ("29" and a raised "16")
  // join the units with a point instead of running into them ("2916").
  const CENTS = 'sup,sub,[class*="cent" i],[class*="decimal" i],[class*="fraction" i]';
  const ptext = (el) => {
    const parts = [];
    const w = doc.createTreeWalker(el, 4);
    for (let n = w.nextNode(); n; n = w.nextNode()) {
      const p = n.parentElement;
      const t = n.nodeValue.trim();
      if (!t || !p || p.closest('script,style,noscript,template')) continue;
      const box = p.closest(CENTS);
      const last = parts[parts.length - 1];
      if (last && /\d$/.test(last) && /^[.,]\d{1,2}$/.test(t)) parts[parts.length - 1] += t;
      else if (last && /\d$/.test(last) && /^\d{1,2}$/.test(t) && box && el.contains(box)) parts[parts.length - 1] = `${last}.${t}`;
      else parts.push(t);
    }
    return sq(parts.join(' '));
  };
  const show = (p) => (p ? `${p.cur} ${p.amount}` : '');
  const sameMoney = (a, b) => a.cur === b.cur && a.amount === b.amount;

  const clean = (href) => {
    try {
      const u = new URL(href, here);
      for (const k of [...u.searchParams.keys()]) {
        if (/^(utm_\w+|gclid|fbclid|msclkid|srsltid|tracking)$/i.test(k)) u.searchParams.delete(k);
      }
      return u.toString();
    } catch { return ''; }
  };

  // --- Structured data.
  const offerOf = (p) => {
    const offers = [].concat(p.offers || []);
    const o = offers.find((x) => x && (x.price != null || x.lowPrice != null || x.priceSpecification)) || offers[0];
    if (!o) return null;
    const spec = [].concat(o.priceSpecification || [])[0] || {};
    const amount = o.price ?? o.lowPrice ?? spec.price;
    if (amount == null || amount === '') return null;
    const n = typeof amount === 'number' ? amount : parseNum(String(amount).replace(/[^\d.,]/g, ''));
    if (!(n > 0)) return null;
    const cur = String(o.priceCurrency || spec.priceCurrency || dollar).toUpperCase();
    return {
      price: { cur: codeOf(cur), n, amount: fmt(n) },
      high: o.highPrice != null && Number(o.highPrice) > n ? fmt(Number(o.highPrice)) : '',
      avail: sq(String(o.availability || '').replace(/^.*\//, '').replace(/([a-z])([A-Z])/g, '$1 $2')).toLowerCase(),
      seller: sq((o.seller && o.seller.name) || (typeof o.seller === 'string' ? o.seller : '')),
      cond: sq(String(o.itemCondition || '').replace(/^.*\//, '').replace(/Condition$/, '')),
      count: offers.length > 1 ? offers.length : Number(o.offerCount) || 0,
    };
  };
  const ldItems = [];
  for (const p of nodes) {
    if (!(isType(p, 'product') || isType(p, 'productgroup') || isType(p, 'vehicle')) || !p.name) continue;
    const o = offerOf(p) || (p.hasVariant && [].concat(p.hasVariant).map(offerOf).find(Boolean));
    if (!o) continue;
    const link = typeof p.url === 'string' ? p.url : (p.offers && [].concat(p.offers)[0] && [].concat(p.offers)[0].url) || '';
    ldItems.push({ title: sq(p.name).slice(0, 160), url: clean(link), price: o.price, notes: [o.high && `up to ${o.price.cur} ${o.high}`, o.avail, o.cond && o.cond !== 'New' && o.cond, o.seller && `seller: ${o.seller}`].filter(Boolean), p, o });
  }

  // --- The page's own state as JSON (Next.js and similar): arrays of products.
  const fromState = () => {
    let best = [];
    const NAME = ['name', 'title', 'productName', 'displayName'];
    const LINK = ['canonicalUrl', 'url', 'productUrl', 'link', 'href', 'seoUrl', 'permalink', 'slug', 'path'];
    const PRICEK = ['priceInfo', 'price', 'prices', 'currentPrice', 'salePrice', 'finalPrice', 'sellingPrice', 'offerPrice', 'priceRange'];
    const priceIn = (v, d) => {
      if (v == null || d > 3) return null;
      if (typeof v === 'string') return money(v) || (/^\d+(\.\d+)?$/.test(v) && Number(v) > 0 ? { cur: '', n: Number(v), amount: fmt(Number(v)) } : null);
      if (typeof v === 'number') return v > 0 ? { cur: '', n: v, amount: fmt(v) } : null;
      if (typeof v !== 'object') return null;
      const cur = v.currencyUnit || v.currency || v.currencyCode || v.priceCurrency || '';
      for (const k of ['currentPrice', 'linePrice', 'priceString', 'displayPrice', 'formattedPrice', 'price', 'salePrice', 'finalPrice', 'sellingPrice', 'amount', 'value', 'min', 'minPrice', 'lowPrice']) {
        const r = priceIn(v[k], d + 1);
        if (r) return { ...r, cur: r.cur || cur };
      }
      return null;
    };
    const visit = (x, d) => {
      if (!x || typeof x !== 'object' || d > 12) return;
      if (Array.isArray(x)) {
        if (x.length >= 3) {
          const got = [];
          for (const y of x.slice(0, 80)) {
            if (!y || typeof y !== 'object') continue;
            const name = NAME.map((k) => y[k]).find((v) => typeof v === 'string' && v.length > 3);
            const link = LINK.map((k) => y[k]).find((v) => typeof v === 'string' && v.length > 1);
            const pk = PRICEK.find((k) => y[k] != null);
            const price = pk && priceIn(y[pk], 0);
            if (name && link && price) got.push({ title: sq(name).slice(0, 160), url: clean(/^https?:|^\//.test(link) ? link : `/${link}`), price: { cur: codeOf(price.cur) || dollar, n: price.n, amount: price.amount }, notes: [] });
          }
          if (got.length > best.length) best = got;
        }
        x.forEach((y) => visit(y, d + 1));
        return;
      }
      for (const k in x) if (x[k] && typeof x[k] === 'object') visit(x[k], d + 1);
    };
    for (const s of doc.querySelectorAll('script#__NEXT_DATA__, script[type="application/json"]')) {
      const t = s.textContent || '';
      if (t.length < 2000 || t.length > 4e6) continue;
      try { visit(JSON.parse(t), 0); } catch {}
    }
    return best;
  };

  // --- Repeated product cards: the small elements that hold a price, grouped by the container
  // whose children (the cards) each hold a link and a price.
  const priceEls = new Set();
  const walker = doc.createTreeWalker(body, 4);
  let seen = 0;
  for (let n = walker.nextNode(); n && seen < 8000; n = walker.nextNode()) {
    if (!/\d/.test(n.nodeValue)) continue;
    let el = n.parentElement;
    if (!el || SKIPTAG.test(el.tagName) || el.closest('script,style,noscript,template,header,nav,footer')) continue;
    seen++;
    for (let d = 0; el && d < 4; d++, el = el.parentElement) {
      if (el.textContent.length > 120) break;
      const t = ptext(el);
      if (t.length > 70) break;
      if (money(t)) { priceEls.add(el); break; }
    }
  }
  const linkIn = (el) => (el.matches('a[href]') ? el : el.querySelector('a[href]:not([href^="#"]):not([href^="javascript"])') || el.closest('a[href]'));
  const resultsUrl = /[?&](q|s|query|search|buscar|keywords?|term|text|searchterm)=|\/(search|busca|buscar|b[uú]squeda|cat[aá]log[oa]?|categor[a-z]*|collections?|listado|wholesale)(\/|$|\?)/i.test(here);
  const minCards = resultsUrl ? 2 : 3;
  const groups = new Map();
  for (const p of priceEls) {
    let c = p;
    for (let d = 0; d < 24 && c.parentElement && c.parentElement !== body; d++) {
      const par = c.parentElement;
      if (!groups.has(par)) groups.set(par, new Set());
      groups.get(par).add(c);
      c = par;
    }
  }
  let grid = null;
  let cards = [];
  for (const [par, kids] of groups) {
    if (kids.size < minCards || /^(TABLE|THEAD|TR|SELECT)$/.test(par.tagName)) continue;
    if (par.closest('aside,[class*="sidebar" i],[id*="sidebar" i],[class*="related" i],[class*="carousel" i],[class*="slider" i],[class*="swiper" i]') && !par.closest('main,[role="main"]')) continue;
    const ok = [...kids].filter((k) => linkIn(k));
    // A grid is mostly cards (or has many of them); an article with a few product boxes is not one.
    if (ok.length < minCards || ok.length < par.children.length * (ok.length >= 6 ? 0.15 : 0.4)) continue;
    if (ok.length > cards.length) { grid = par; cards = ok; }
  }
  const struckBy = (el) => {
    for (let e = el, d = 0; e && d < 3; e = e.parentElement, d++) {
      if (/^(DEL|S|STRIKE)$/.test(e.tagName)) return true;
      if (/(^|[\s_-])(old|was|before|compare|antes|anterior|tachad\w*|strike\w*|crossed|original|list-?price|listprice|regular-?price|price--regular|precio-?lista|typical)([\s_-]|$)/i.test(e.getAttribute('class') || '')) return true;
      if (live && /line-through/.test(getComputedStyle(e).textDecorationLine || '')) return true;
    }
    return false;
  };
  const WAS = /\b(was|antes|before|typical|list price|\blist\b|precio (de )?lista|precio anterior|regular|compare at|rrp|msrp)\b/i;
  const SHIP = /\b(shipping|delivery|env[ií]o|flete|postage|import|tasas|fees)\b/i;
  const SAVE = /(ahorr|\bsave\b|you save|\boff\b|\bdto\b|descuento|discount)/i;
  const INST = /(\/\s?(mo|mes|month)|per month|al mes|por mes|cuotas?|installments?|monthly|financ|\bx\s?\d+\b)/i;
  const PAYMENT = /\b(?:contado|efectivo|transferencia|cash(?: only)?|bank transfer|con (?:[\p{L}\d ]{0,28} )?(?:tarjetas?|cr[eé]dito|d[eé]bito)|tarjeta de (?:cr[eé]dito|d[eé]bito)|with (?:an? |the )?[\p{L}\d ]{0,30}(?:credit |debit )?card|card only)\b/iu;
  const FIN_TOTAL = /precio total financiado|total financed|\bP\.T\.F\./i;
  const showOffer = (p) => p ? show(p) + (p.label ? ' (' + p.label + ')' : '') : '';
  const heading = 'h2,h3,h4,h5,h6,[itemprop="name"]';
  const store = !!doc.querySelector('a[href*="cart" i], a[href*="carrito" i], a[href*="checkout" i], a[href*="basket" i], a[href*="carro" i], [class*="cart" i], [id*="cart" i], [class*="carrito" i], [class*="add-to" i]') || /carrito|add to cart|a[ñn]adir al carro|agregar al carro|comprar|buy now|env[ií]o|shipping/i.test(pageText);
  // A narrow search may have just one card. Use a linked heading and its price box even
  // without a repeated grid, so payment badges still make it into the result.
  if (!grid && resultsUrl && store) {
    const byLink = new Map();
    const search = clean(here);
    for (const price of priceEls) {
      for (let el = price.parentElement, d = 0; el && d < 6 && el.textContent.length < 3000; el = el.parentElement, d++) {
        const titles = el.querySelectorAll(heading);
        if (!titles.length) continue;
        const a = titles.length === 1 && (titles[0].closest('a[href]') || titles[0].querySelector('a[href]'));
        const url = a && clean(a.getAttribute('href'));
        if (url && url !== search && !byLink.has(url)) byLink.set(url, el);
        break;
      }
    }
    cards = [...byLink.values()];
  }

  const priceDetails = (box) => {
    const now = [];
    const was = [];
    const installments = [];
    let ship = null;
    const attributes = (el) => el?.nodeType === 1
      ? [el, ...el.querySelectorAll('[alt],[aria-label],[title]')].flatMap((n) => ['alt', 'aria-label', 'title'].map((key) => sq(n.getAttribute(key))))
      : [];
    const isTerms = (s) => PAYMENT.test(s) || INST.test(s);
    const nearby = (p, direction) => {
      for (let el = p; el && el !== box; el = el.parentElement) {
        for (let sib = el[direction]; sib; sib = sib[direction]) {
          if (sib.nodeType === 8 || (sib.nodeType === 3 && !sq(sib.nodeValue))) continue;
          const text = sq(sib.textContent);
          if (text.length > 90 || money(text)) return '';
          const terms = [text, ...attributes(sib)].find((s) => s.length <= 90 && isTerms(s));
          if (terms) return terms;
          if (text || (sib.nodeType === 1 && !/^(BR|WBR)$/.test(sib.tagName))) return '';
        }
      }
      return '';
    };
    for (const p of priceEls) {
      if (!box.contains(p) || p.closest('[hidden],dialog,[role="dialog"],[style*="display:none" i],[style*="display: none" i]') || (live && p.checkVisibility && !p.checkVisibility())) continue;
      const struck = struckBy(p);
      const near = sq((p.parentElement?.textContent || '').replace(p.textContent, '')).slice(0, 40);
      const amounts = moneyAll(ptext(p));
      for (const [i, m] of amounts.entries()) {
        const lead = sq(m.before).slice(-24) || near.slice(0, 24);
        if (/^(a|to|hasta|up to|–|-)$/i.test(sq(m.before))) continue;
        if (SHIP.test(m.before.slice(-14)) || SHIP.test(m.after.slice(0, 14))) { ship ||= m; continue; }
        // Stay inside this price box or its immediate neighbors. Stop at another amount
        // so a cash price cannot inherit the next offer's card badge (or vice versa).
        const next = amounts[i + 1];
        const tail = sq(next ? m.after.slice(0, next.at - m.at - m.len) : m.after);
        const terms = [
          next && /:$/.test(tail) ? '' : tail,
          i === 0 || /:\s*$/.test(m.before) ? sq(m.before) : '',
          ...attributes(p),
          ...(amounts.length === 1 ? [nearby(p, 'nextSibling'), nearby(p, 'previousSibling')] : []),
        ].find((s) => s.length <= 90 && isTerms(s)) || '';
        if (!terms && (SAVE.test(m.before.slice(-16)) || SAVE.test(m.after.slice(0, 8)) || SAVE.test(near.slice(0, 16)))) continue;
        const financed = FIN_TOTAL.test(m.before) || FIN_TOTAL.test(terms);
        const split = INST.test(terms) || (p.querySelector('[class*="cuota" i]') && /\b\d+\s+de\s*$/.test(m.before));
        const list = struck || WAS.test(lead) ? was : split && !financed ? installments : now;
        const label = financed ? 'financed total' : list === installments ? 'installment payment' + (terms ? ', ' + terms : '') : terms;
        if (list.some((x) => sameMoney(x, m) && x.label === label)) continue;
        list.push({ ...m, label });
      }
    }
    const head = now.find((x) => !x.label) || now[0] || null;
    // A plain second amount that is the struck-out old price again, or the same price with its cents, is not another offer.
    const oldPrice = head && was.find((w) => w.cur === head.cur && w.n > head.n);
    const also = now.filter((x) => x !== head && !(x.label === 'financed total' && sameMoney(x, head)) && (x.label || (x.cur === head.cur && x.n >= head.n * 0.05 && x.n <= head.n * 20 && !(oldPrice && sameMoney(x, oldPrice)) && Math.abs(x.n - head.n) > head.n * 0.005)));
    return {
      price: head,
      also: [...also.filter((x) => x.label).slice(0, 3), ...also.filter((x) => !x.label).slice(0, 1), ...installments.slice(0, 2)],
      was: head ? was.find((w) => w.cur === head.cur && w.n > head.n) || null : was[0] || null,
      ship,
    };
  };
  const BUTTON = /^(añadir|agregar|comprar|add\b|add to|ver |see |shop now|compar|previsualizar|art[ií]culos similares|quick ?view|vista r[aá]pida|leave ad feedback|you.re seeing this ad|options?$|\d+ options?|available in additional|opciones|más info|m[aá]s detalles|details|cart|carrito|wish|favorit|opens in a new|sponsored|patrocinado|publicidad|save$|compare$)/i;
  const AD = /^(sponsored|patrocinado|publicidad|promocionado|ad)$/i;
  const OUT = /\b(sin stock|sin existencias?|agotad[oa]s?|no disponible|out of stock|sold out|currently unavailable|temporarily unavailable|no longer available|fuera de stock)\b/i;
  const TAX = /(?:\+\s?|m[aá]s |sin |no incl\w* )?\b(?:IVA|VAT)\b(?:\s?(?:inc\w*|incl\w*|included|excl\w*|no inc\w*|\+))?/i;
  const domItems = [];
  if (cards.length) {
    // Cards with no price shown are listed too if shaped like the others.
    const shape = (el) => `${el.tagName}.${(el.getAttribute('class') || '').split(/\s+/)[0]}`;
    const shapes = new Set(cards.map(shape));
    const all = grid ? [...grid.children].filter((k) => cards.includes(k) || (shapes.has(shape(k)) && linkIn(k))) : cards;
    for (const card of all) {
      if (live && card.checkVisibility && !card.checkVisibility()) continue;
      // Headings and the like first (a store's "title" class can be a brand or a badge).
      const okTitle = (t) => t.length >= 4 && t.length < 300 && !money(t);
      const strong = [...card.querySelectorAll('h1,h2,h3,h4,h5,h6,[itemprop="name"],[data-automation-id*="title" i],[data-testid*="title" i],[data-test-id*="title" i]')].map(words).filter(okTitle);
      const heads = strong.length ? strong : [...card.querySelectorAll('[class*="title" i],[class*="name" i]')].map(words).filter(okTitle);
      if (!heads.length) heads.push(...[...card.querySelectorAll('a[title]')].map((e) => sq(e.getAttribute('title'))).filter(okTitle));
      // Product links only: not a share button, a phone number or a chat link.
      const anchors = [...card.querySelectorAll('a[href]')].concat(card.closest('a[href]') || []).filter((x) => !/^(?:[a-z][\w+.-]*:(?!\/\/)|#)|\/(?:share|sharer)(?:[/?#]|$)/i.test(x.getAttribute('href') || ''));
      let title = heads.sort((a, b) => b.length - a.length)[0] || '';
      if (!title) title = anchors.map((a) => words(a)).filter((t) => !money(t)).sort((a, b) => b.length - a.length)[0] || '';
      if (!title) title = sq((card.querySelector('img[alt]') || { getAttribute: () => '' }).getAttribute('alt'));
      title = title.replace(/\s*Opens in a new window or tab\s*$/i, '').replace(/^New Listing\s*/i, '').replace(/^[*\s]+|[*\s]+$/g, '').slice(0, 140);
      if (!title) continue;
      const a = anchors.find((x) => sq(words(x)).includes(title.slice(0, 30))) || anchors.find((x) => !/^(#|javascript)/.test(x.getAttribute('href') || '')) || anchors[0];
      const url = a ? clean(a.getAttribute('href') || a.href) : '';
      const offers = priceDetails(card);
      const text = lines(card);
      const notes = [];
      if (card.classList.contains('instock')) notes.push('in stock');
      if (card.classList.contains('outofstock')) notes.push('out of stock');
      // A card that says it can't be bought now (no stock, sold out) is no offer: say so on its line.
      else if (text.some((l) => l.length < 60 && OUT.test(l))) notes.push('out of stock');
      // Whether the shown price carries the sales tax (IVA/VAT), as the card words it.
      const taxLine = text.find((l) => l.length < 90 && TAX.test(l));
      const tax = taxLine ? sq(TAX.exec(taxLine)[0]) : '';
      let ad = false;
      for (const line of text) {
        if (AD.test(line)) { ad = true; continue; }
        if ([offers.price, ...offers.also].some((p) => p?.label?.includes(line))) continue;
        if (notes.length >= 4 || line.length < 3 || line.length > 90 || money(line) || title.includes(line) || line.includes(title.slice(0, 40)) || BUTTON.test(line) || /:$/.test(line) || /^\d{1,3}:\d{2}(:\d{2})?$/.test(line) || /^(antes|ahora|was|now|precio|price|desde|from|oferta)$/i.test(line) || /^(price, |precio, |precio anterior|was:|antes:)/i.test(line) || /^(USD|UYU|ARS|U\$S|US\$|IVA|\$)$/i.test(line) || (/^[A-Z0-9_-]{5,}$/.test(line) && /\d/.test(line)) || /^[\d\s.,%()+-]+$/.test(line) || notes.some((x) => x.toLowerCase().startsWith(line.toLowerCase().slice(0, 14)) || line.toLowerCase().startsWith(x.toLowerCase().slice(0, 14)))) continue;
        notes.push(line.replace(/\s*[·|•]+\s*$/, ''));
      }
      if (/\bSponsored\b|\bPatrocinado\b/.test(text.join(' ').slice(0, 400))) ad = true;
      // A box with no price whose link goes to another search ("Related searches") isn't a product.
      if (!offers.price && !offers.also.length && url) { try { if (new URL(url).pathname === new URL(here).pathname) continue; } catch {} }
      domItems.push({
        title, url,
        ...offers,
        notes: notes.slice(0, 3),
        // Preserve the card's terms and price periods when compacting the listing.
        context: [...new Set(text.filter((line) => line.length <= 140 && /\b(?:refund\w*|cancel\w*|reembols\w*|devoluci[oó]n|nightly|per night|por noche|total|sign in|iniciar sesi[oó]n)\b/i.test(line)))].slice(0, 8),
        tax,
        ad,
        // A percent in nearly every row that isn't a discount is a market table ("+1.2% today").
        moves: /\d\s?%/.test(text.join(' ')) && !/\b(off|dto|desc\w*|ahorr\w*|save|sale|oferta|cuotas|inter[eé]s|iva|rebaja|discount)\b/i.test(text.join(' ')),
        textLen: text.join(' ').length,
      });
    }
  }

  if (domItems.length >= 8 && domItems.filter((x) => x.moves).length >= domItems.length * 0.8) domItems.length = 0;
  if (domItems.length >= 8) {
    const count = new Map();
    for (const x of domItems) for (const n of new Set(x.notes)) count.set(n, (count.get(n) || 0) + 1);
    for (const x of domItems) x.notes = x.notes.filter((n) => n === 'in stock' || n === 'out of stock' || count.get(n) < domItems.length * 0.5);
  }

  // A page about one product (its own address says so): never read its "similar items" strip as results.
  const path = (() => { try { const u = new URL(here); return u.pathname; } catch { return ''; } })();
  const productUrl = /\/(products?|productos?|items?|p)\/[^/]+/.test(path)
    || !!doc.querySelector('meta[property="og:type"][content="product"]');

  // Product page: one product in the structured data and no list of them.
  const ogPrice = (doc.querySelector('meta[property="product:price:amount"], meta[property="og:price:amount"]') || { getAttribute: () => '' }).getAttribute('content');
  const single = ldItems.length === 1 || (ldItems.length > 1 && ldItems.every((x) => x.title === ldItems[0].title));
  const h1 = doc.querySelector('h1');
  let display;
  if (productUrl && store && h1) {
    for (let box = h1.parentElement, d = 0; box && d < 5 && box.textContent.length < 5000; box = box.parentElement, d++) {
      if (box.querySelectorAll(heading).length > 1) break;
      const offers = priceDetails(box);
      if (offers.price || offers.also.length) { display = offers; break; }
    }
  }
  if (display || ((productUrl || (!resultsUrl && domItems.filter((x) => x.price).length < 4)) && (single || ogPrice) && !(ldItems.length > 3 && !single))) {
    const it = ldItems[0];
    const p = (it && it.p) || {};
    const spec = [];
    const brand = sq((p.brand && p.brand.name) || (typeof p.brand === 'string' ? p.brand : ''));
    if (brand) spec.push(`brand ${brand}`);
    for (const k of ['model', 'mpn', 'gtin13', 'gtin', 'sku']) if (p[k] && typeof p[k] === 'string' && spec.length < 3) spec.push(`${k} ${sq(p[k])}`);
    const r = p.aggregateRating;
    if (r && r.ratingValue) spec.push(`rated ${r.ratingValue}${r.reviewCount || r.ratingCount ? ` (${r.reviewCount || r.ratingCount} reviews)` : ''}`);
    const price = it ? it.price : { cur: codeOf(metaCur) || dollar, amount: fmt(parseNum(ogPrice)) };
    if (!display && !(Number(price.amount) > 0)) return null;
    const shown = display
      ? [display.price ? 'price ' + showOffer(display.price) : 'no total price shown', ...display.also.map((x) => 'also ' + showOffer(x)), display.was && 'was ' + show(display.was)].filter(Boolean).join(' | ')
      : 'price ' + show(price);
    return {
      kind: 'product',
      text: `[Product page data: ${(it && it.title) || sq((h1 || doc.querySelector('title'))?.textContent).slice(0, 160)} | ${shown}${it && it.notes.length ? ` | ${it.notes.join(' | ')}` : ''}${it && it.o.count > 1 ? ` | ${it.o.count} offers` : ''}${spec.length ? ` | ${spec.join(', ')}` : ''}.]`,
    };
  }

  // Which source gives the most products: the cards, the structured data or the page's state.
  if (productUrl) return null;
  let items = domItems;
  let source = 'cards';
  const priced = (l) => l.filter((x) => x.price || x.also?.length).length;
  const min = resultsUrl && store ? 1 : 4;
  if (priced(items) < 4) {
    const s = fromState();
    const structured = priced(ldItems) >= priced(s) ? ldItems : s;
    if (priced(structured) >= 4 && priced(structured) > priced(items)) {
      items = structured;
      source = items === ldItems ? 'data' : 'state';
    }
  }
  if (priced(items) < min) return null;
  // On a page that isn't a search or category, products have to be most of the page.
  // A grid the page itself calls results, products or a listing counts as a results page.
  const gridLike = !!grid && /result|listing|listado|catalog|product|grid|items/i.test(`${grid.id} ${grid.getAttribute('class') || ''} ${(grid.parentElement && grid.parentElement.id) || ''}`);
  if (!resultsUrl && !gridLike && !/\d[\d.,]*\+?\s+(resultados|results|productos|products|items|art[ií]culos)\b/i.test(pageText) && (priced(items) < 8 || domItems.reduce((n, x) => n + x.textLen, 0) / (pageText.length || 1) < 0.5)) return null;
  // Only on stores: a table of stock or crypto quotes has links and prices too. A long list of
  // linked product cards can also be a store without a cart.
  const storeLike = priced(items) >= 8 && source === 'cards' && pageText.length && domItems.reduce((n, x) => n + x.textLen, 0) / pageText.length >= 0.4;
  if (!storeLike && !store) return null;

  let next = doc.querySelector('link[rel="next"][href], a[rel~="next"][href]');
  if (!next) next = [...doc.querySelectorAll('a[href]')].find((a) => /^(siguiente|next|pr[oó]xima|next page|página siguiente|›|»|>)$/i.test(sq(a.textContent)) || /^(next|siguiente|next page|página siguiente|go to next page)$/i.test(a.getAttribute('aria-label') || ''));
  const nextUrl = next ? clean(next.getAttribute('href') || next.href) : '';
  const total = (/(\d[\d.,]*\s*(?:-|–|a|to)\s*\d[\d.,]*\s+(?:de|of)\s+(?:over\s+|m[aá]s de\s+)?\d[\d.,]*(?:\s+(?:resultados|results|productos|products|items|art[ií]culos))?)|(\d[\d.,]*\+?\s+(?:resultados|results|productos|products|items|art[ií]culos))/i.exec(pageText) || [])[0] || '';
  const seenUrl = new Set();
  const out = [];
  for (const x of items) {
    const key = x.url || x.title;
    if (seenUrl.has(key)) continue;
    seenUrl.add(key);
    out.push({
      title: x.title,
      url: x.url,
      price: showOffer(x.price),
      also: (x.also || []).map(showOffer),
      paymentTerms: !!(x.price?.label || x.also?.some((y) => y.label)),
      was: x.was ? show(x.was) : '',
      ship: x.ship ? show(x.ship) : '',
      notes: x.notes || [],
      context: x.context || [],
      tax: x.tax || '',
      ad: !!x.ad,
    });
    if (out.length >= 60) break;
  }
  if (out.length < min) return null;
  const cardsText = domItems.reduce((n, x) => n + x.textLen, 0);
  return {
    kind: 'list',
    results: resultsUrl,
    source,
    dollar,
    total: /^0\D/.test(total) ? '' : sq(total).slice(0, 80),
    items: out,
    next: nextUrl && nextUrl !== clean(here) ? nextUrl : '',
    // How much of the page is the products: a results page is mostly them, a home page isn't.
    share: pageText.length ? Math.min(1, cardsText / pageText.length) : 0,
  };
}

// Some stores answer a first visit with a near-empty stop page (Mercado Libre's "Continuar") that
// sets a cookie and then moves on by itself, or shows the real page on the next load. Reading it
// right away gave the agent nothing, so it went opening listings one by one instead. Give such a
// page a few seconds to move on, then load it once more. Clicking through it is never done.
const STOP_WORDS = /continu|verif|moment|check|redirect|loading|wait|espera|aguard|cargando|redirig/i;
async function passStopPage(tabId, ctx) {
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

const host = (u) => {
  try { return new URL(u).hostname.replace(/^www\./, ''); } catch { return u; }
};

// ---------------------------------------------------------------------------
// Sites the user told Rold never to read or act on (Settings > Privacy): "bank.com" also
// covers its subdomains. Every way into a page (scripts, frames, fetches) checks it.

let blockedSites = [];
export function setBlockedSites(list) {
  blockedSites = (Array.isArray(list) ? list : String(list || '').split(/[\s,]+/))
    .map((x) => String(x).trim().toLowerCase().replace(/^[a-z]+:\/\//, '').replace(/^\*\./, '').replace(/^www\./, '').replace(/[/:].*$/, ''))
    .filter(Boolean);
}
export function isBlockedUrl(u) {
  if (!blockedSites.length || !u) return false;
  let h;
  try { h = new URL(u).hostname.toLowerCase(); } catch { return false; }
  return blockedSites.some((x) => h === x || h.endsWith('.' + x));
}
const blockedText = (u) => `The user blocked Rold from reading or acting on ${host(u)} (Settings > Privacy). Don't try to reach it another way (no other tool, URL, cache or service); tell the user.`;
async function guardTab(tabId) {
  if (!blockedSites.length) return;
  const t = await chrome.tabs.get(tabId).catch(() => null);
  if (t && (isBlockedUrl(t.url) || isBlockedUrl(t.pendingUrl))) throw new Error(blockedText(t.url || t.pendingUrl));
}
function guardUrl(u) {
  if (isBlockedUrl(u)) throw new Error(blockedText(u));
  return u;
}

// ---------------------------------------------------------------------------
// Frames and PDFs for read_tab. Many business apps (ticketing, ERPs, LMSs, old admin panels)
// show their content inside iframes, which the top page's text leaves out.

const NO_MATCH = '[Nothing matches the selector';

// Runs `func` in every frame of a tab except the top one. Hidden, tiny and ad frames are left out.
async function inFrames(tabId, func, args) {
  await guardTab(tabId);
  let results;
  try {
    results = await withTimeout(chrome.scripting.executeScript({ target: { tabId, allFrames: true }, injectImmediately: true, func, args }), 15000, 'frames');
  } catch {
    return [];
  }
  return results
    .filter((r) => r.frameId !== 0 && r.result && !AD_FRAME.test(r.result.url || '') && !isBlockedUrl(r.result.url))
    .map((r) => ({ frameId: r.frameId, ...r.result }));
}

async function frameTexts(tabId, selector) {
  const frames = await inFrames(tabId, readPage, [MAX_TEXT, null, selector || '']);
  // Leave consent overlays out of the page's readable iframe content.
  const noise = /(?:consent|cookie)[-_.\/]/i;
  return frames.filter((f) => !noise.test(String(f.url || '')) && (f.w || 0) >= 120 && (f.h || 0) >= 60 && (f.pdf || String(f.text || '').replace(/\s+/g, '').length >= 30)).slice(0, 8);
}

// A PDF (a PDF tab, or a PDF link) as a tool result: its text, or the passages that mention `find`.
async function pdfResult(url, { find, pages, ctx, head = '', data, canFind = true } = {}) {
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
async function readTabText(tab, selector, ctx, start) {
  let page = await inject(tab.id, readPage, [MAX_TEXT, null, selector || '', start || 0]);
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
    .filter((u) => /^(https?|file):/i.test(u)).slice(0, 2);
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
async function findInTab(tab, find, selector) {
  const r = await inject(tab.id, findText, [String(find), selector || '']);
  if (r.pdf || r.hits.length) return r;
  const frames = (await inFrames(tab.id, findText, [String(find), selector || ''])).filter((f) => f.hits?.length);
  if (!frames.length) return r;
  const hits = frames.flatMap((f) => f.hits.map((h) => `(in frame f${f.frameId}) ${h}`));
  return { ...r, hits: hits.slice(0, 25), total: frames.reduce((n, f) => n + f.total, 0), words: frames.every((f) => f.words), shadow: false };
}

// fetch's text() always decodes UTF-8, but older stores still send windows-1252 / ISO-8859-1
// (nnet.com.uy): every accented letter came back garbled. Use the charset the header or a <meta> names.
function decodeBody(buf, type) {
  let cs = (/charset=["']?([\w-]+)/i.exec(type || '') || [])[1];
  if (!cs) cs = (/<meta[^>]+charset=["']?([\w-]+)/i.exec(new TextDecoder('latin1').decode(buf.slice(0, 4096))) || [])[1];
  try { return new TextDecoder(cs || 'utf-8').decode(buf); } catch { return new TextDecoder('utf-8').decode(buf); }
}

// ---------------------------------------------------------------------------
// Web search: Exa, with DuckDuckGo alongside it for the user's region. Without Exa:
// DuckDuckGo HTML → Bing HTML → Bing in a background tab.

// How much one unit of `from` is in `to` today, for the sweep. Without an answer in time prices stay as they are.
let ratesSeen = {};
async function rateFor(from, to) {
  to = String(to || '').trim().toUpperCase();
  if (!from || !/^[A-Z]{3}$/.test(to) || to === from) return {};
  try {
    if (!ratesSeen[from] || Date.now() - ratesSeen[from].at > 6 * 36e5) {
      const res = await fetch(`https://open.er-api.com/v6/latest/${from}`, { credentials: 'omit', signal: AbortSignal.timeout(2500) });
      ratesSeen[from] = { at: Date.now(), rates: (await res.json()).rates || {} };
    }
    const rate = ratesSeen[from].rates[to];
    return rate > 0 ? { rate, localCode: to } : {};
  } catch { return {}; }
}

// Exa is a search engine made for AI agents (the one OpenCode uses), on its free public endpoint:
// no key, about half a second. Each result comes with text from the page as Exa last saw it, so
// specs, listed prices and stock often arrive without opening the page. More than about three
// searches starting within a second or so are refused (HTTP 429, or a "rate limit" error inside a
// normal answer), so searches wait their turn here and a refused one tries again shortly.
const EXA_URL = 'https://mcp.exa.ai/mcp';
const EXA_TEXT = 1400; // characters of page text kept per result
const EXA_AT_ONCE = 3; // searches started per EXA_WINDOW
const EXA_WINDOW = 1600;
const EXA_TIMEOUT = 8000;
const EXA_LIMITED = /rate limit|too many requests/i;
let exaStarts = [];
let exaTurn = Promise.resolve();
let exaRestUntil = 0; // after repeated refusals, searches skip Exa for a little while
const EXA_QUOTA = /free (?:mcp )?rate limit|usage allowance|create a free exa account/i;
const EXA_QUOTA_REST = 10 * 60 * 1000;
const EXA_OUT = 'Exa free searches used up for now';

// Resolves when this search may start: at most EXA_AT_ONCE starts in any EXA_WINDOW.
function exaSlot() {
  const turn = exaTurn.then(async () => {
    for (;;) {
      exaStarts = exaStarts.filter((t) => Math.abs(Date.now() - t) < EXA_WINDOW); // abs: the clock may have been set back
      if (exaStarts.length < EXA_AT_ONCE) break;
      await sleep(EXA_WINDOW - (Date.now() - exaStarts[0]) + 20);
    }
    exaStarts.push(Date.now());
  });
  exaTurn = turn;
  return turn;
}

// The answer is one MCP tool result (as a server-sent event): results separated by "---", each
// with Title, URL, Published and Author lines, then the page text.
export function parseExa(body, limit, max = EXA_TEXT) {
  let msg = null;
  for (const line of String(body).split('\n')) {
    const raw = line.startsWith('data:') ? line.slice(5).trim() : line.trim();
    if (!raw.startsWith('{')) continue;
    try { const j = JSON.parse(raw); if (j.result || j.error) msg = j; } catch { /* not this line */ }
  }
  if (!msg) throw new Error('Exa sent an answer it could not read');
  const text = (msg.result?.content || []).map((c) => c.text || '').join('\n');
  if (msg.result?._meta?.['ai.exa/rateLimited']) throw new Error('Exa rate limit');
  if (msg.error || msg.result?.isError || (!/^URL:/m.test(text) && EXA_LIMITED.test(text))) throw new Error(msg.error?.message || text.slice(0, 200) || 'Exa search failed');
  const out = [];
  for (const block of text.split(/\n---\n/)) {
    const url = /^URL:\s*(\S+)/m.exec(block)?.[1];
    if (!url || !/^https?:\/\//.test(url)) continue;
    const title = /^Title:\s*(.*)$/m.exec(block)?.[1]?.trim() || url;
    const date = /^Published:\s*(\d{4}-\d{2}-\d{2})/m.exec(block)?.[1] || '';
    let page = block
      .replace(/^(?:Title|URL|Published|Author|Image|Favicon|ID|Score):.*$/gm, '')
      .replace(/^(?:Highlights|Text|Summary):\s*$/gm, '')
      .replace(/[ \t]+/g, ' ').replace(/ ?\n[ \n]*/g, '\n').replace(/^\.\.\.$/gm, '…').trim();
    if (page.length > max) page = `${page.slice(0, max).replace(/\s+\S*$/, '')} …`;
    out.push({ title, url, date, page, snippet: '' });
    if (out.length >= limit) break;
  }
  return out;
}

// With the user's own free Exa key (Settings → Agent) searches count against their account, which
// allows far more than the shared keyless one and isn't paced. A key Exa turns down is set aside
// until it changes, and searches go on without it.
let exaBadKey = '';
let exaBadUntil = 0;
const EXA_NO_CREDIT = /\b402\b|no api credits|no_more_credits/i;
const EXA_NO_CREDIT_REST = 60 * 60 * 1000; // a key without credit is tried again later: it may have been topped up
const exaKeyOff = (key) => !!key && key === exaBadKey && Date.now() < exaBadUntil;
export async function searchExa(query, limit, signal, key = '', max = EXA_TEXT) {
  if (exaKeyOff(key)) key = '';
  for (let tries = 0; ; tries++) {
    if (!key && Date.now() < exaRestUntil) throw new Error(exaRestUntil - Date.now() > 60000 ? EXA_OUT : 'Exa refused recent searches; resting');
    if (!key) await exaSlot();
    if (signal?.aborted) throw new DOMException('Stopped', 'AbortError');
    const time = AbortSignal.timeout(EXA_TIMEOUT);
    let limited = false;
    try {
      const res = await fetch(key ? `${EXA_URL}?exaApiKey=${encodeURIComponent(key)}` : EXA_URL, {
        method: 'POST',
        credentials: 'omit',
        signal: signal ? AbortSignal.any([signal, time]) : time,
        headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'web_search_exa', arguments: { query, numResults: limit } } }),
      });
      limited = res.status === 429;
      if (!limited && !res.ok) throw new Error(`Exa HTTP ${res.status}`);
      if (!limited) return parseExa(await res.text(), limit, max);
    } catch (e) {
      if (key && (EXA_NO_CREDIT.test(e.message) || /invalid api key|\b401\b|unauthori[sz]ed/i.test(e.message))) {
        exaBadKey = key;
        exaBadUntil = EXA_NO_CREDIT.test(e.message) ? Date.now() + EXA_NO_CREDIT_REST : Infinity;
        key = '';
        tries--;
        continue;
      }
      // "You've hit Exa's free MCP rate limit": the shared allowance is gone for a good while (after
      // about 80 searches in a quarter hour it stayed refused for over 20 minutes), not a burst.
      if (!key && EXA_QUOTA.test(e.message)) {
        exaRestUntil = Date.now() + EXA_QUOTA_REST;
        throw new Error(EXA_OUT);
      }
      if (!EXA_LIMITED.test(e.message)) throw e;
      limited = true;
    }
    // Refused for going too fast: one more try after a moment. Refused again, the free allowance
    // is used up for now: searches go to the regional engine alone for a while.
    if (tries >= 1) {
      exaRestUntil = Date.now() + 30000;
      throw new Error('Exa rate limit');
    }
    await sleep(1200);
  }
}

const sameUrl = (u) => { try { const x = new URL(u); return x.host.replace(/^www\./, '') + x.pathname.replace(/\/+$/, '') + x.search; } catch { return u; } };

async function fetchDoc(url, signal, init = {}) {
  const res = await fetch(url, { credentials: 'omit', signal, ...init });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return new DOMParser().parseFromString(await res.text(), 'text/html');
}

function decodeDdg(href) {
  try {
    const u = new URL(href, 'https://duckduckgo.com');
    if (u.pathname === '/l/' && u.searchParams.get('uddg')) return u.searchParams.get('uddg');
    return u.href;
  } catch {
    return href;
  }
}

async function searchDdg(query, limit, signal) {
  const doc = await fetchDoc('https://html.duckduckgo.com/html/', signal, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ q: query, kl: searchRegion().ddg }).toString(),
  });
  const out = [];
  for (const el of doc.querySelectorAll('.result')) {
    if (el.classList.contains('result--ad')) continue;
    const a = el.querySelector('a.result__a');
    if (!a) continue;
    const url = decodeDdg(a.getAttribute('href'));
    if (!/^https?:/.test(url) || /duckduckgo\.com\/y\.js/.test(url)) continue;
    out.push({ title: a.textContent.trim(), url, snippet: el.querySelector('.result__snippet')?.textContent.trim() || '' });
    if (out.length >= limit) break;
  }
  return out;
}

function decodeBing(href) {
  try {
    const u = new URL(href);
    if (/bing\.com$/.test(u.hostname) && u.pathname.startsWith('/ck/a')) {
      const p = u.searchParams.get('u');
      if (p && p.startsWith('a1')) {
        const b64 = p.slice(2).replace(/-/g, '+').replace(/_/g, '/');
        return atob(b64 + '='.repeat((4 - (b64.length % 4)) % 4));
      }
    }
    return href;
  } catch {
    return href;
  }
}

// Bing ranks results for the country given in cc (its interface stays in English for parsing).
const bingCc = () => { const c = searchRegion().country; return c ? `&cc=${c}` : ''; };

async function searchBing(query, limit, signal) {
  const doc = await fetchDoc(`https://www.bing.com/search?q=${encodeURIComponent(query)}&setlang=en${bingCc()}`, signal);
  const out = [];
  for (const li of doc.querySelectorAll('li.b_algo')) {
    const a = li.querySelector('h2 a');
    if (!a) continue;
    const url = decodeBing(a.getAttribute('href') || '');
    if (!/^https?:/.test(url)) continue;
    const snip = li.querySelector('.b_caption p, .b_lineclamp2, .b_lineclamp3, .b_paractl, p');
    out.push({ title: a.textContent.trim(), url, snippet: snip ? snip.textContent.trim() : '' });
    if (out.length >= limit) break;
  }
  return out;
}

// Search pages that suspect a bot don't always refuse: Bing answers with results for something
// else entirely (a torrent client for "galaxy s25 fe specs"). Results where almost none mention any
// of the query's words are that, not an answer: treated as no results, so the next engine is tried.
const SEARCH_STOP = new Set('the and for with what how who when where which why are was its from this that best new near vs versus about does can into your you de la el los las del en con por para que una uno como cual cuál mejor precio y o un'.split(' '));
const queryWords = (query) => query.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/\b(site|intitle|inurl):\S+/g, ' ')
  .split(/[^a-z0-9]+/).filter((w) => w.length > 2 && !SEARCH_STOP.has(w));
const resultHits = (words, r) => {
  const t = `${r.title} ${r.url} ${r.snippet}`.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  return words.filter((w) => t.includes(w)).length;
};
function offTopic(query, results) {
  const words = queryWords(query);
  if (!words.length || results.length < 3) return false;
  return results.filter((r) => resultHits(words, r) > 0).length * 4 < results.length;
}
// For results added next to Exa's: at least half the words of a longer query, so "notebook 32GB RAM
// Uruguay" doesn't bring "Gemini Notebook" along. A short one keeps them all ("dólar hoy": BROU's
// page is titled "Cotizaciones").
const onTopic = (query) => { const words = queryWords(query); return (r) => words.length < 3 || resultHits(words, r) * 2 >= words.length; };

async function searchBingTab(query, limit, ctx) {
  const tab = await openAgentTab(`https://www.bing.com/search?q=${encodeURIComponent(query)}${bingCc()}`, ctx, false, false);
  try {
    await waitForTab(tab.id, 15000);
    await sleep(600);
    const res = await inject(tab.id, bingResultsInPage, [limit]);
    return (res || []).map((r) => ({ ...r, url: decodeBing(r.url) }));
  } finally {
    chrome.tabs.remove(tab.id).catch(() => {});
  }
}

// ---------------------------------------------------------------------------
// Computer use: screenshots and trusted mouse/keyboard input through the
// Chrome DevTools Protocol (chrome.debugger). Works on any page GUI, including
// canvas apps, editors and maps. Chromium browsers show a "debugging" bar while attached.
// Firefox has no debugger API, so computer use is off there.

const SHOT_MAX_W = 1280;
const SHOT_MAX_H = 900;
const attached = new Map(); // tabId → Set of run objects using it
const stopped = new Set(); // tabs where the user clicked Cancel on the debugging bar

if (chrome.debugger?.onDetach) {
  chrome.debugger.onDetach.addListener(({ tabId }, reason) => {
    attached.delete(tabId);
    if (reason === 'canceled_by_user') stopped.add(tabId);
  });
}

const cdp = (tabId, method, params = {}) => chrome.debugger.sendCommand({ tabId }, method, params);

async function attachTab(tab, ctx) {
  if (!chrome.debugger) throw new Error(`Computer use isn't available in ${BROWSER}. It needs a Chromium-based browser (Chrome, Edge, Brave…).`);
  if (!isWebUrl(tab.url)) throw new Error("Can't control this tab. Browser-internal pages and the add-ons store are off limits.");
  if (stopped.has(tab.id)) throw new Error('The user stopped screen control on this tab. Use get_page_elements and the element tools instead.');
  const users = attached.get(tab.id);
  if (users) { if (ctx?.run) users.add(ctx.run); return; }
  try {
    await chrome.debugger.attach({ tabId: tab.id }, '1.3');
  } catch (e) {
    if (!/already attached/i.test(e.message)) throw new Error(`Can't control this tab (${e.message}).`);
  }
  attached.set(tab.id, new Set(ctx?.run ? [ctx.run] : []));
  // Background tabs behave as if focused, so menus, hovers and carets work.
  await cdp(tab.id, 'Emulation.setFocusEmulationEnabled', { enabled: true }).catch(() => {});
  // A tiny screencast keeps background tabs painting, so screenshots don't need to switch tabs.
  await cdp(tab.id, 'Page.startScreencast', { format: 'jpeg', quality: 1, maxWidth: 32, maxHeight: 32, everyNthFrame: 600 }).catch(() => {});
  await sleep(400); // the debugging bar resizes the page as it appears
}

// Called when a run ends: detach from every tab only this run was using.
export async function releaseComputer(run) {
  for (const [tabId, users] of [...attached]) {
    users.delete(run);
    if (users.size) continue;
    attached.delete(tabId);
    closeups.delete(tabId);
    await chrome.debugger.detach({ tabId }).catch(() => {});
  }
  stopped.clear();
}

// A tab in the background gets no animation frames, so pages that open menus and dialogs from them
// (YouTube's search filters) sit still after a click until the tab is in front. With computer use on,
// attaching the debugger makes the tab act as if focused, so the click does what it does for a user.
async function wake(tab, ctx) {
  if (!ctx?.computer || tab.active || !isWebUrl(tab.url)) return;
  try { await attachTab(tab, ctx); } catch {}
}

const withTimeout = (p, ms, msg) => Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error(msg)), ms))]);

// Viewport in CSS pixels and the size of the screenshot the model sees.
async function viewport(tabId) {
  const m = await cdp(tabId, 'Page.getLayoutMetrics');
  const v = m.cssVisualViewport || m.visualViewport || m.layoutViewport;
  const w = Math.round(v.clientWidth), h = Math.round(v.clientHeight);
  const s = Math.min(1, SHOT_MAX_W / w, SHOT_MAX_H / h);
  return { w, h, iw: Math.round(w * s), ih: Math.round(h * s), scale: s };
}

async function captureTab(tab) {
  const shot = () => withTimeout(cdp(tab.id, 'Page.captureScreenshot', { format: 'png' }), 4000, 'timeout');
  try {
    return (await shot()).data;
  } catch {
    // Hidden tabs may not paint: bring it to the front for a moment, then restore the user's tab.
    const [prev] = await chrome.tabs.query({ active: true, windowId: tab.windowId });
    await chrome.tabs.update(tab.id, { active: true });
    try {
      await sleep(350);
      return (await shot()).data;
    } finally {
      if (prev && prev.id !== tab.id) chrome.tabs.update(prev.id, { active: true }).catch(() => {});
    }
  }
}

async function resizeShot(b64, iw, ih, type = 'image/png') {
  const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
  const bmp = await createImageBitmap(new Blob([bytes], { type }));
  const canvas = new OffscreenCanvas(iw, ih);
  const g = canvas.getContext('2d');
  g.imageSmoothingQuality = 'high';
  g.drawImage(bmp, 0, 0, iw, ih);
  bmp.close();
  const blob = await canvas.convertToBlob({ type: 'image/jpeg', quality: 0.82 });
  const buf = new Uint8Array(await blob.arrayBuffer());
  let bin = '';
  for (let i = 0; i < buf.length; i += 0x8000) bin += String.fromCharCode(...buf.subarray(i, i + 0x8000));
  return btoa(bin);
}

// The latest picture of a tab, when it is a close-up: x/y are then that picture's pixels.
const closeups = new Map(); // tabId → { x, y (CSS pixels of its corner), scale, iw, ih, url }

async function closeupResult(tab, region) {
  const [x0, y0, x1, y1] = region.map(Number);
  const a = await toPage(tab.id, Math.min(x0, x1), Math.min(y0, y1));
  const b = await toPage(tab.id, Math.max(x0, x1), Math.max(y0, y1));
  const w = b.x - a.x, h = b.y - a.y;
  if (!(w >= 4 && h >= 4)) throw new Error('That region is too small. Give [x0, y0, x1, y1] in the latest picture of the tab.');
  const m = await cdp(tab.id, 'Page.getLayoutMetrics');
  const v = m.cssVisualViewport || m.visualViewport;
  const scale = Math.min(SHOT_MAX_W / w, SHOT_MAX_H / h, 8);
  const iw = Math.round(w * scale), ih = Math.round(h * scale);
  const shot = await withTimeout(cdp(tab.id, 'Page.captureScreenshot', { format: 'png', clip: { x: v.pageX + a.x, y: v.pageY + a.y, width: w, height: h, scale } }), 8000, 'The close-up took too long. Try again.');
  const data = await resizeShot(shot.data, iw, ih);
  closeups.set(tab.id, { x: a.x, y: a.y, scale, iw, ih, url: tab.url });
  return {
    content: `Close-up of part of tab id=${tab.id} | ${tab.title} | ${tab.url}\nSize ${iw}×${ih}. Give x/y in this image's pixels until the next picture of this tab: click_at lands on what you see here.`,
    image: { mediaType: 'image/jpeg', data, width: iw, height: ih },
  };
}

async function screenshotResult(tab, note = '') {
  closeups.delete(tab.id);
  const vp = await viewport(tab.id);
  const data = await resizeShot(await captureTab(tab), vp.iw, vp.ih);
  const t = await chrome.tabs.get(tab.id);
  return {
    content: `${note}Screenshot of tab id=${t.id} | ${t.title} | ${t.url}\nSize ${vp.iw}×${vp.ih}. Give x/y in this image's pixels.`,
    image: { mediaType: 'image/jpeg', data, width: vp.iw, height: vp.ih },
  };
}

// A PNG or JPEG (base64) scaled down to fit max sizes, as JPEG.
async function shrinkImage(b64, type, maxW = SHOT_MAX_W, maxH = SHOT_MAX_H) {
  const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
  const bmp = await createImageBitmap(new Blob([bytes], { type }));
  const s = Math.min(1, maxW / bmp.width, maxH / bmp.height);
  const w = Math.round(bmp.width * s), h = Math.round(bmp.height * s);
  bmp.close();
  return { mediaType: 'image/jpeg', data: await resizeShot(b64, w, h, type), width: w, height: h };
}

// Without Computer use (Firefox, or turned off in Settings): the browser's own capture, which
// only sees the tab in front of its window. Read only: no coordinates to click at.
// Draws (or removes) the numbered boxes, in the page and in its frames. Returns the ids it drew.
async function markAll(tabId, view, on) {
  const frames = [0, ...new Set([...String(view?.text || '').matchAll(/\[f(\d+):\d+\]/g)].map((m) => Number(m[1])))];
  const ids = await Promise.all(frames.map((f) => injectAt(tabId, f, drawMarks, [on, f ? `f${f}:` : '']).then((l) => (l || []).map((i) => (f ? `f${f}:${i}` : i)), () => [])));
  return ids.flat();
}
const onlyMarked = (text, marked) => { const ids = new Set(marked); return text.split('\n').filter((l) => { const m = /^\s*\[((?:f\d+:)?\d+)\]/.exec(l); return !m || ids.has(m[1]); }).join('\n'); };

async function visibleShot(tab, labels) {
  if (!isWebUrl(tab.url)) throw new Error(`Tab id=${tab.id} is not a web page, so it can't be captured.`);
  await guardTab(tab.id);
  if (!tab.active) throw new Error(`Tab id=${tab.id} isn't the one in front of its window. Without Computer use only that tab can be captured: ask the user to switch to it, or use read_tab.`);
  let view = null, marked = [];
  if (labels) {
    try {
      view = await pageView(tab.id, {});
      marked = await markAll(tab.id, view, true);
    } catch {}
  }
  let shot;
  try {
    shot = await chrome.tabs.captureVisibleTab(tab.windowId, { format: 'png' });
  } catch (e) {
    throw new Error(`The browser didn't allow capturing this tab (${e.message}).`);
  } finally {
    if (labels) markAll(tab.id, view, false).catch(() => {});
  }
  const img = await shrinkImage(shot.slice(shot.indexOf(',') + 1), 'image/png');
  let content = `Screenshot of tab id=${tab.id} | ${tab.title} | ${tab.url}\nSize ${img.width}×${img.height}. Visible area only; scroll_page (or ask the user to scroll) for more.`;
  if (view && !view.error) {
    const visible = onlyMarked(view.text, marked);
    content += `\n${marked.length} visible controls are boxed and numbered with their element ids.\n${visible}`;
  }
  return { content, image: img };
}

// Converts screenshot pixels to CSS pixels of the page.
async function toPage(tabId, x, y) {
  let near = closeups.get(tabId);
  if (near && near.url !== (await chrome.tabs.get(tabId)).url) { closeups.delete(tabId); near = null; }
  const vp = near || await viewport(tabId);
  const px = Number(x), py = Number(y);
  if (!Number.isFinite(px) || !Number.isFinite(py) || px < 0 || py < 0 || px > vp.iw || py > vp.ih) {
    throw new Error(`Coordinates (${x}, ${y}) are outside the ${vp.iw}×${vp.ih} screenshot.`);
  }
  return { x: (near ? near.x : 0) + px / vp.scale, y: (near ? near.y : 0) + py / vp.scale };
}

// Viewport center of an element from get_page_elements (isolated world, where the ids live).
// The drag start is scrolled into view; a drop target low on the page aims at its visible top part.
function centerOfId(id, start) {
  const ref = window.__rold?.els.get(String(id));
  const el = ref && ref.deref();
  if (!el || !el.isConnected) return null;
  let r = el.getBoundingClientRect();
  if (start && (r.top < 0 || r.bottom > innerHeight)) { el.scrollIntoView({ block: 'center' }); r = el.getBoundingClientRect(); }
  const top = Math.max(r.top, 0), bottom = Math.min(r.bottom, innerHeight);
  const y = bottom > top ? (top + Math.min(bottom, top + 200)) / 2 : r.top + r.height / 2;
  return { x: r.left + r.width / 2, y };
}

// Frames: Rold's scripts run in each one, whatever site it comes from. pointAt and focusAt go down
// into them, so a button or a password field inside one is seen for what it is.
async function framesOf(tabId) {
  const list = await withTimeout(chrome.scripting.executeScript({ target: { tabId, allFrames: true }, injectImmediately: true, func: framePath }), 5000, 'frames').catch(() => []);
  return list.filter((f) => f.result).map((f) => ({ frameId: f.frameId, ...f.result }));
}
async function descend(tabId, func, args) {
  let at = { frameId: 0, path: '' };
  let frames = null;
  for (let depth = 0; depth < 8; depth++) {
    const info = await injectAt(tabId, at.frameId, func, args).catch(() => null);
    if (info?.frame === undefined) return info && { ...info, frameId: at.frameId };
    frames ||= await framesOf(tabId);
    const path = `${at.path ? at.path + '.' : ''}${info.frame}`;
    const next = (info.frame >= 0 && frames.find((f) => f.path === path)) || frames.find((f) => f.frameId && f.url === info.url);
    if (!next) return { tag: 'frame', label: '', frameId: -1 };
    if (isBlockedUrl(next.url)) throw new Error(blockedText(next.url));
    at = next;
    if (args.length) args = [info.x, info.y];
  }
  return null;
}
const pointAt = (tabId, x, y) => descend(tabId, pointInfo, [x, y]);
const focusAt = (tabId) => descend(tabId, focusInfo, []);

// A point of a frame, in the coordinates of the whole page.
async function fromFrame(tabId, frameId, p) {
  if (!frameId) return p;
  const frames = await framesOf(tabId);
  const me = frames.find((f) => f.frameId === frameId);
  if (!me) return null;
  const steps = me.path.split('.').map(Number);
  for (let i = steps.length - 1, url = me.url; i >= 0; i--) {
    const parent = frames.find((f) => f.path === steps.slice(0, i).join('.'));
    const b = parent && await injectAt(tabId, parent.frameId, frameBox, [steps[i], url]).catch(() => null);
    if (!b) return null;
    p = { x: b.x + p.x * b.kx, y: b.y + p.y * b.ky };
    url = parent.url;
  }
  return p;
}

// Clicks an element with the real mouse. null: this one has to be clicked from script.
async function realClick(tabId, frameId, id, ctx) {
  let p = null;
  try {
    const tab = await chrome.tabs.get(tabId);
    if (stopped.has(tabId) || !isWebUrl(tab.url)) return null;
    let a = await injectAt(tabId, frameId, aimEl, [id]);
    if (!a?.ok) return a || null;
    if (a.x === undefined) return null;
    await attachTab(tab, ctx);
    // Attaching shows the browser's bar and scrolling can glide: aim until it stays put.
    for (let i = 0, last = null; i < 8; i++) {
      a = await injectAt(tabId, frameId, aimEl, [id]);
      if (!a?.ok) return a || null;
      if (a.x === undefined) return null;
      p = await fromFrame(tabId, frameId, a);
      if (!p) return null;
      if (last && Math.abs(last.x - p.x) < 1 && Math.abs(last.y - p.y) < 1) break;
      last = p;
      await sleep(50);
    }
    // From the top the point must reach that same frame (nothing over the frame itself).
    if (frameId && (await pointAt(tabId, p.x, p.y))?.frameId !== frameId) return null;
  } catch { return null; }
  // From here on it isn't tried again from script: the page may have taken the click already.
  await press(tabId, p.x, p.y);
  return { ok: true, covered: '', real: true };
}

// Marks the elements that listen for clicks (data-rold-click), which only the browser knows: boxes
// and icons built without a role or a hand cursor. Needs the debugger on the tab.
async function markListeners(tabId) {
  const work = async () => {
    const { result } = await cdp(tabId, 'Runtime.evaluate', { expression: 'document', objectGroup: 'rold-marks' });
    const { listeners } = await cdp(tabId, 'DOMDebugger.getEventListeners', { objectId: result.objectId, depth: -1, pierce: true });
    const ids = [...new Set(listeners.filter((l) => /^(click|mousedown|mouseup|pointerdown|pointerup)$/.test(l.type)).map((l) => l.backendNodeId))].slice(0, 300);
    await Promise.all(ids.map(async (backendNodeId) => {
      const { object } = await cdp(tabId, 'DOM.resolveNode', { backendNodeId, objectGroup: 'rold-marks' });
      await cdp(tabId, 'Runtime.callFunctionOn', { objectId: object.objectId, functionDeclaration: "function () { if (this.nodeType === 1 && !/^(HTML|BODY)$/.test(this.tagName)) this.setAttribute('data-rold-click', ''); }" });
    }).map((p) => p.catch(() => {})));
    await cdp(tabId, 'Runtime.releaseObjectGroup', { objectGroup: 'rold-marks' });
  };
  await withTimeout(work(), 3000, 'marks').catch(() => {});
}

const KEYS = {
  enter: ['Enter', 'Enter', 13, '\r'], return: ['Enter', 'Enter', 13, '\r'], tab: ['Tab', 'Tab', 9], escape: ['Escape', 'Escape', 27], esc: ['Escape', 'Escape', 27],
  backspace: ['Backspace', 'Backspace', 8], delete: ['Delete', 'Delete', 46], space: [' ', 'Space', 32, ' '],
  arrowup: ['ArrowUp', 'ArrowUp', 38], arrowdown: ['ArrowDown', 'ArrowDown', 40], arrowleft: ['ArrowLeft', 'ArrowLeft', 37], arrowright: ['ArrowRight', 'ArrowRight', 39],
  up: ['ArrowUp', 'ArrowUp', 38], down: ['ArrowDown', 'ArrowDown', 40], left: ['ArrowLeft', 'ArrowLeft', 37], right: ['ArrowRight', 'ArrowRight', 39],
  home: ['Home', 'Home', 36], end: ['End', 'End', 35], pageup: ['PageUp', 'PageUp', 33], pagedown: ['PageDown', 'PageDown', 34], insert: ['Insert', 'Insert', 45],
};
const MODS = { alt: 1, ctrl: 2, control: 2, meta: 4, cmd: 4, win: 4, shift: 8 };

function parseCombo(combo) {
  const parts = String(combo).split('+').map((p) => p.trim()).filter(Boolean);
  let mods = 0;
  let key = null;
  for (const p of parts) {
    const l = p.toLowerCase();
    if (MODS[l] && parts.length > 1) { mods |= MODS[l]; continue; }
    if (KEYS[l]) key = KEYS[l];
    else if (/^f([1-9]|1[0-2])$/.test(l)) key = [l.toUpperCase(), l.toUpperCase(), 111 + Number(l.slice(1))];
    else if (p.length === 1) {
      const up = p.toUpperCase();
      const code = /[a-z]/i.test(p) ? 'Key' + up : /\d/.test(p) ? 'Digit' + p : '';
      const ch = mods & 8 ? up : p;
      key = [ch, code, up.charCodeAt(0), ch];
    } else throw new Error(`Unknown key "${p}".`);
  }
  if (!key) throw new Error('No key given.');
  return { key, mods };
}

async function pressCombo(tabId, combo) {
  const { key: [key, code, vk, text], mods } = parseCombo(combo);
  const printable = text && !(mods & 7);
  const base = { key, code, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk, modifiers: mods };
  await cdp(tabId, 'Input.dispatchKeyEvent', { type: printable ? 'keyDown' : 'rawKeyDown', ...base, ...(printable ? { text, unmodifiedText: text } : {}) });
  await cdp(tabId, 'Input.dispatchKeyEvent', { type: 'keyUp', ...base });
}

async function mouse(tabId, type, x, y, extra = {}) {
  await cdp(tabId, 'Input.dispatchMouseEvent', { type, x, y, ...extra });
}

// Press the mouse at a point: once, twice or three times, or hold it down for a while.
async function press(tabId, x, y, { button = 'left', times = 1, modifiers = 0, hold = 0 } = {}) {
  // An upload button would open the computer's file picker, which Rold can't use.
  const picker = (enabled) => cdp(tabId, 'Page.setInterceptFileChooserDialog', { enabled }).catch(() => {});
  await picker(true);
  await mouse(tabId, 'mouseMoved', x, y, { modifiers });
  await sleep(30);
  for (let n = 1; n <= times; n++) {
    // A page that opens a dialog of the browser's holds the answer back until it is closed.
    await withTimeout(mouse(tabId, 'mousePressed', x, y, { button, buttons: button === 'right' ? 2 : 1, clickCount: n, modifiers }), 5000, 'slow').catch((e) => { if (e.message !== 'slow') throw e; });
    if (hold) await sleep(hold);
    await withTimeout(mouse(tabId, 'mouseReleased', x, y, { button, buttons: 0, clickCount: n, modifiers }), 5000, 'slow').catch((e) => { if (e.message !== 'slow') throw e; });
  }
  setTimeout(() => picker(false), 1500);
}

// Types into whatever has the focus. A field takes the text at once; a canvas app, a game or a
// terminal only hears keys, one by one.
async function typeInto(tabId, text, focus) {
  if (focus?.editable || focus?.frameId === -1 || text.length > 500) return cdp(tabId, 'Input.insertText', { text });
  for (const ch of text) {
    if (ch === '\n') { await pressCombo(tabId, 'Enter'); continue; }
    const up = ch.toUpperCase();
    const code = /^[a-z]$/i.test(ch) ? 'Key' + up : /^\d$/.test(ch) ? 'Digit' + ch : ch === ' ' ? 'Space' : '';
    const base = { key: ch, code, windowsVirtualKeyCode: code ? up.charCodeAt(0) : 0, modifiers: ch !== ch.toLowerCase() ? 8 : 0 };
    await cdp(tabId, 'Input.dispatchKeyEvent', { type: 'keyDown', ...base, text: ch, unmodifiedText: ch });
    await cdp(tabId, 'Input.dispatchKeyEvent', { type: 'keyUp', ...base });
  }
}

// Shared prologue for computer-use actions.
async function controlTab(tab_id, ctx) {
  const tab = await targetTab(tab_id);
  await attachTab(tab, ctx);
  return tab;
}

async function afterAction(tab, ms, ctx, note) {
  await sleep(ms);
  await waitForTab(tab.id, 8000);
  if (ctx?.signal?.aborted) throw new DOMException('Aborted', 'AbortError');
  return screenshotResult(await chrome.tabs.get(tab.id), note);
}

// What a screenshot can't show once it opens: the browser draws it outside the page.
const nativeOnly = (d) => (d?.file ? "That opens the browser's file picker, which only the user can use. Ask them to choose the file."
  : d?.options ? `That is a dropdown whose list doesn't show in screenshots. Set it with type_text on its id (get_page_elements), or fill_form${d.label ? ` with field “${d.label}”` : ''}. Options: ${d.options.join(' | ')}` : '');

const COORD = (axis) => int(`${axis} in screenshot pixels.`);

// ---------------------------------------------------------------------------
// Tool definitions

const str = (description) => ({ type: 'string', description });
const int = (description) => ({ type: 'integer', description });
const obj = (properties, required = []) => ({ type: 'object', properties, required, additionalProperties: false });

const TAB_ID = int("Tab id (omit, or 0, for the user's current tab).");
// Some date pickers shut or ignore a month arrow that gets a script click but work with a real mouse
// click: use the mouse when the debugger is allowed, the script click otherwise.
async function stepClick(tabId, ctx, id) {
  if (ctx?.computer) {
    try {
      const tab = await controlTab(tabId, ctx);
      const c = await injectAt(tab.id, 0, centerOfId, [id, true]);
      if (c) {
        await mouse(tab.id, 'mouseMoved', c.x, c.y);
        await mouse(tab.id, 'mousePressed', c.x, c.y, { button: 'left', buttons: 1, clickCount: 1 });
        await mouse(tab.id, 'mouseReleased', c.x, c.y, { button: 'left', buttons: 0, clickCount: 1 });
        return true;
      }
    } catch {}
  }
  const r = await clickAtId(tabId, 0, id);
  return !!r?.ok;
}
// Fills ONE form field by the name a person would give it, whatever kind of control it is: a text box
// (types, then takes the matching suggestion if a list opens), a <select>, a checkbox or radio, a
// date field or calendar (YYYY-MM-DD, or two dates for a range), a counter panel ("2 adults, 1
// child") or a custom dropdown (opens it, picks the item). Returns one line saying what the field
// shows afterwards, so the model checks the result instead of looking at the page again.
async function clickPicked(tabId, id) {
  const r = await clickAtId(tabId, 0, id);
  if (!r?.ok) throw new Error(r?.error || 'failed');
  await sleep(150);
}
async function fillField(tabId, ctx, field, value, formLabels = []) {
  const text = String(value ?? '').trim();
  const dates = (text.match(/\d{4}[-/.]\d{1,2}[-/.]\d{1,2}|\d{1,2}[-/.]\d{1,2}[-/.]\d{2,4}/g) || []).map(parseDateText).filter(Boolean);
  const onlyDates = dates.length && !text.replace(/\d{4}[-/.]\d{1,2}[-/.]\d{1,2}|\d{1,2}[-/.]\d{1,2}[-/.]\d{2,4}/g, '').replace(/\b(to|a|al|hasta|and|y)\b/gi, '').replace(/[\s,;–—/>→-]/g, '');
  // "2 adults, 1 child" / "adultos 2" / "2": counts for a counter panel.
  const counts = [];
  if (!dates.length) {
    for (const part of text.split(/,|;|\by\b|\band\b|&|\+/i)) {
      const m = /^\s*(\d{1,2})\s*([^\d]*?)\s*$/.exec(part) || /^\s*([^\d]*?)\s*[:x=]?\s*(\d{1,2})\s*$/.exec(part);
      if (!m) { counts.length = 0; break; }
      const [n, w] = /^\d/.test(part.trim()) ? [+m[1], m[2]] : [+m[2], m[1]];
      counts.push([n, w.trim()]);
    }
  }
  const readBack = async (id) => {
    await sleep(150);
    const v = await injectAt(tabId, 0, readField, [id]);
    return v ? ` (field shows “${v}”)` : '';
  };
  const f = await injectAt(tabId, 0, findField, [field, /^(true|false|yes|no|on|off|si|sí)$/i.test(text) ? 'bool' : 'other', formLabels]);
  if (!f?.ok) {
    // A counter row ("Adults") is not a control until its panel is open: set it if one is showing.
    if (counts.length === 1 && !counts[0][1]) {
      const c = await injectAt(tabId, 0, setCount, [field, counts[0][0]]);
      if (c?.ok) return `${field}: set to ${c.count}`;
    }
    throw new Error(f?.error || `no field named “${field}”`);
  }
  const done = async (what) => {
    await settle(tabId, 250, 1800);
    return `${field}: ${what}${await readBack(f.id)}`;
  };
  if (f.kind === 'select') {
    const r = await injectAt(tabId, 0, typeEl, [f.id, text, false, false]);
    if (!r?.ok) throw new Error(r?.error || 'failed');
    return done(`chose “${r.chose}”`);
  }
  if (f.kind === 'check') {
    const on = !/^(false|no|off|0|unchecked|uncheck|desmarc\w*)$/i.test(text);
    if (f.checked === on) return `${field}: already ${on ? 'on' : 'off'}`;
    const r = await clickAtId(tabId, 0, f.id);
    if (!r?.ok) throw new Error(r?.error || 'failed');
    return done(on ? 'selected' : 'cleared');
  }
  if (f.kind === 'text') {
    let v = text;
    // A date typed into a day/month/year-masked box goes in the order the box asks for.
    if (dates.length === 1 && onlyDates && f.type !== 'date') {
      const [y, m, d] = dates[0];
      const p = (n) => String(n).padStart(2, '0');
      if (/dd|d\/m|d-m|d\.m|d[ií]a/i.test(f.placeholder)) v = `${p(d)}/${p(m + 1)}/${y}`;
      else if (/mm\/dd|m\/d/i.test(f.placeholder)) v = `${p(m + 1)}/${p(d)}/${y}`;
      else v = `${y}-${p(m + 1)}-${p(d)}`;
    }
    const r = await typeOrPickDate(tabId, 0, f.id, v, false, false);
    if (!r?.ok) throw new Error(r?.error || 'failed');
    // A place or search box lists suggestions as you type: take the one that matches.
    // Search suggestions can be links that navigate immediately; leave a query in the
    // box for the requested submit instead of opening a suggestion and then clicking
    // a different Search button on the destination page.
    const queryBox = f.type === 'search' && /\b(search|buscar|busca|pesquisar|recherche|suche)\b/i.test(`${field} ${f.name}`);
    if (!queryBox && f.tag !== 'textarea' && !dates.length && !/^(number|email|tel|date|time|month|week|datetime-local)$/.test(f.type) && /[\p{L}]/u.test(v)) {
      let p = await injectAt(tabId, 0, pickOption, [f.id, v, f.ac ? 2400 : 600, !!f.ac]);
      // Some autocompletes only search prefixes: retry the first city word, but match
      // suggestions against the original request and report the actual selection.
      const prefix = v.trim().split(/\s+/)[0];
      if (!p?.ok && f.ac && prefix.length >= 4 && prefix !== v) {
        await injectAt(tabId, 0, typeEl, [f.id, prefix, false, false]);
        p = await injectAt(tabId, 0, pickOption, [f.id, v, 2400, true]);
        if (!p?.ok) await injectAt(tabId, 0, typeEl, [f.id, v, false, false]);
      }
      if (p?.ok) { await clickPicked(tabId, p.id); return done(`typed “${v}” and chose “${p.chose}”`); }
      if (p?.options?.length) return done(`typed “${v}”; the suggestions are ${p.options.map((o) => `“${o}”`).join(', ')}: none matched, so the text stays as typed`);
    }
    if (dates.length === 1 && onlyDates) {
      await settle(tabId, 250, 1800);
      const error = await dateEntryError(tabId, 0, f.id, text);
      if (error) throw new Error(error);
    }
    return done(r.picked != null ? `picked ${text} in the calendar` : `typed “${v}”`);
  }
  // A button-like or read-only field.
  // Dates: write each in the calendar's own way of naming its days and click it (the calendar moves
  // to the month by itself); a calendar that names days only by number is picked from its grid.
  if (dates.length && onlyDates) {
    let last = '';
    const confirmsDate = (shown, dt) => {
      const visible = (shown?.match(/\d{4}[-/.]\d{1,2}[-/.]\d{1,2}|\d{1,2}[-/.]\d{1,2}[-/.]\d{2,4}/g) || []).map(parseDateText).filter(Boolean);
      if (visible.length) return visible.some((v) => v.every((n, i) => n === dt[i]));
      // Some fields omit the year but show a localized day and month after clicking
      // the calendar's full-date label. Do not infer a year that is actually displayed.
      const norm = (v) => String(v || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
      const value = norm(shown);
      const year = /\b20\d\d\b/.exec(value);
      if (year && +year[0] !== dt[0]) return false;
      const names = ['es', 'en', 'pt', 'fr', 'it', 'de'].flatMap((l) => ['short', 'long'].map((style) => norm(new Intl.DateTimeFormat(l, { month: style, timeZone: 'UTC' }).format(new Date(Date.UTC(2027, dt[1], 15)))).replace(/\./g, '')));
      return new RegExp(`(?:^|\\D)0?${dt[2]}(?!\\d)`).test(value) && names.some((name) => name.length >= 3 && value.includes(name));
    };
    const open = async () => {
      const o = await clickAtId(tabId, 0, f.id);
      if (!o?.ok) throw new Error(o?.error || 'failed');
      await sleep(200);
      await settle(tabId, 250, 1800);
    };
    // Always press this field first: the calendar of another field (departure) may still be showing,
    // and a day clicked there would go to that field.
    await open();
    for (const dt of dates.slice(0, 2)) {
      let ok = false;
      let nm = await injectAt(tabId, 0, dateLabelFor, [...dt]);
      // The press closed a calendar that was already open: open it again.
      if (!nm) { await open(); nm = await injectAt(tabId, 0, dateLabelFor, [...dt]); }
      if (nm) {
        try { await clickPicked(tabId, await idByLabel(tabId, ctx, nm.label)); ok = true; } catch {}
        if (ok) {
          const shown = await injectAt(tabId, 0, readField, [f.id, true]);
          if (!confirmsDate(shown, dt)) throw new Error(`Clicked ${nm.label}, but the field shows ${shown ? `“${shown}”` : 'a blank value'}; the date is not confirmed. Check the calendar before submitting.`);
        }
      }
      if (!ok) {
        let p = await injectAt(tabId, 0, pickDateEl, [f.id, ...dt]);
        // The month arrow ignored the script click: press it like a person (real mouse) and go on.
        for (let n = 0; n < 14 && !p?.ok && /did not visibly change/.test(p?.error || ''); n++) {
          const nx = p.arrow ? { ok: true, id: p.arrow } : await injectAt(tabId, 0, findNextMonth);
          if (!nx?.ok || !(await stepClick(tabId, ctx, nx.id))) break;
          await settle(tabId, 300, 2000);
          p = await injectAt(tabId, 0, pickDateEl, [f.id, ...dt]);
        }
        if (!p?.ok) throw new Error(p?.error || 'could not pick the date');
        last = p.value;
      }
      await settle(tabId, 200, 1500);
    }
    const shownDates = dates.slice(0, 2).map((d) => `${d[0]}-${String(d[1] + 1).padStart(2, '0')}-${String(d[2]).padStart(2, '0')}`).join(' and ');
    // Say so when the field does not show the day that was asked for: a pick that did not take is not "done".
    await sleep(300);
    let shown = (await injectAt(tabId, 0, readField, [f.id, true])) || last;
    const days = dates.slice(0, 2).map((d) => d[2]);
    if (shown && /\d/.test(shown) && ![days[0]].every((d) => new RegExp(`(?:^|\\D)0?${d}(?!\\d)`).test(shown))) {
      throw new Error(`${field} shows “${shown}” after picking ${shownDates}: the date did not take. Look at the calendar (screenshot) and pick it by hand.`);
    }
    return `${field}: picked ${shownDates}${shown ? ` (field shows “${shown}”)` : ''}`;
  }
  let countErr = '';
  // A lone number ("2") for a field that is itself a stepper: press its plus or minus.
  if (counts.length === 1 && !counts[0][1]) {
    const c = await injectAt(tabId, 0, setCount, [field, counts[0][0], f.id]);
    if (c?.ok) return `${field}: set to ${c.count}`;
    countErr = c?.error || '';
  }
  const press = async () => {
    const open = await clickAtId(tabId, 0, f.id);
    if (!open?.ok) throw new Error(open?.error || 'failed');
    await sleep(150);
    await settle(tabId, 250, 1800);
  };
  if (counts.length && counts.every(([, w]) => w)) {
    await press();
    const out = [];
    for (const [n, w] of counts) {
      const c = await injectAt(tabId, 0, setCount, [w, n]);
      if (!c?.ok) throw new Error(c?.error || 'failed');
      out.push(`${w} ${c.count}`);
    }
    return `${field}: ${out.join(', ')}${await readBack(f.id)}`;
  }
  // Open it and pick the item. A list that did not open (or a click that closed a list the page had
  // already opened) gets one more press, then one more.
  let p = null;
  await injectAt(tabId, 0, panelInputs, [true]);
  for (let tries = 0; tries < 3 && !p?.ok; tries++) {
    await press();
    // The counter may only exist once the field is open (a popover with minus and plus).
    if (counts.length === 1 && !counts[0][1]) {
      const c = await injectAt(tabId, 0, setCount, [field, counts[0][0], f.id]);
      if (c?.ok) return `${field}: set to ${c.count}${await readBack(f.id)}`;
      countErr = c?.error || '';
    }
    // A custom selector may replace its button with a single search input. Use the
    // newly opened input, since the original button may no longer exist.
    const opened = await injectAt(tabId, 0, panelInputs, [false]);
    if (opened?.ids?.length === 1) {
      const id = opened.ids[0];
      const r = await injectAt(tabId, 0, typeEl, [id, text, false, false]);
      if (r?.ok) {
        let q = await injectAt(tabId, 0, pickOption, [id, text, 2000, true]);
        const prefix = text.split(/\s+/)[0];
        if (!q?.ok && prefix.length >= 4 && prefix !== text) {
          await injectAt(tabId, 0, typeEl, [id, prefix, false, false]);
          q = await injectAt(tabId, 0, pickOption, [id, text, 2000, true]);
        }
        if (!q?.ok) throw new Error(`“${text}” is not among the suggestions${q?.options?.length ? `: ${q.options.map((o) => `“${o}”`).join(', ')}` : ''}`);
        await clickPicked(tabId, q.id);
        return `${field}: chose “${q.chose}”`;
      }
    }
    p = await injectAt(tabId, 0, pickOption, [f.id, text, tries ? 1500 : 1000]);
  }
  // A route field ("Colonia - Buenos Aires") that opened a from box and a to box: fill them in turn.
  if (!p?.ok) {
    const parts = text.split(/\s+(?:-|–|—|>|→|to|a|hasta)\s+/i).map((s) => s.trim()).filter(Boolean);
    const box = parts.length >= 2 ? await injectAt(tabId, 0, panelInputs, [false]) : null;
    if (box?.ids?.length) {
      const out = [];
      for (let i = 0; i < Math.min(parts.length, box.ids.length); i++) {
        const r = await injectAt(tabId, 0, typeEl, [box.ids[i], parts[i], false, false]);
        if (!r?.ok) throw new Error(r?.error || 'failed');
        let q = await injectAt(tabId, 0, pickOption, [box.ids[i], parts[i], 2000, true]);
        const prefix = parts[i].split(/\s+/)[0];
        if (!q?.ok && prefix.length >= 4 && prefix !== parts[i]) {
          await injectAt(tabId, 0, typeEl, [box.ids[i], prefix, false, false]);
          q = await injectAt(tabId, 0, pickOption, [box.ids[i], parts[i], 2000, true]);
        }
        if (!q?.ok) throw new Error(`“${parts[i]}” (part ${i + 1} of the route) is not among the suggestions${q?.options?.length ? `: ${q.options.map((o) => `“${o}”`).join(', ')}` : ''}`);
        await clickPicked(tabId, q.id);
        out.push(q.chose);
        await settle(tabId, 250, 1500);
      }
      return `${field}: ${out.join(' → ')}${await readBack(f.id)}`;
    }
  }
  if (!p?.ok) throw new Error(`${countErr ?`${countErr}; and ` : ''}“${text}” is not in the list that opened${p?.options?.length ? `. It offers: ${p.options.map((o) => `“${o}”`).join(', ')}` : ' (no list appeared; use get_page_elements to see what the field opened)'}`);
  await clickPicked(tabId, p.id);
  return done(`chose “${p.chose}”`);
}
// Resolve a visible control without guessing or advancing the page.
async function idByLabel(tabId, ctx, label, log = []) {
  let f = await injectAt(tabId, 0, findByLabel, [label]);
  if (!f?.ok) throw new Error(`${f?.error || `nothing visible is named “${label}”`}. For a date, use type_text with YYYY-MM-DD on the date field; check the field before submitting.`);
  return f.id;
}
// A date picker that just opened lists only the days of the month it shows. Say so at that moment, so
// the next click names the wanted date instead of guessing among the days listed (or clicking the
// field again, which closes it).
function calendarTip(text) {
  const days = String(text).match(/"[0-9]{1,2} [^\W\d_]+\.? [0-9]{4}"/gu) || [];
  if (days.length < 20 || !/(next month|mes siguiente|siguiente mes|pr[oó]ximo mes)/i.test(text)) return '';
  const last = days[days.length - 1].replace(/"/g, '');
  return `\n[A calendar is open: it lists days only up to “${last}”. Use type_text on the date field with YYYY-MM-DD and check its displayed value before submitting.]`;
}
const EL_ID = str('Element id from get_page_elements, e.g. "12", or "f3:7" for an element inside a frame.');
const DECLINED = 'The user did not approve this. Do not retry it; ask them how to proceed.';
const savedFiles = new Map(); // name -> text saved earlier by Rold: a re-save of the same name replaces it instead of piling up "x (1).csv" copies
const MIME = {
  csv: 'text/csv', tsv: 'text/tab-separated-values', md: 'text/markdown', json: 'application/json', html: 'text/html', htm: 'text/html',
  txt: 'text/plain', ics: 'text/calendar', xml: 'application/xml', svg: 'image/svg+xml', yaml: 'text/yaml', yml: 'text/yaml', js: 'text/javascript', css: 'text/css',
};

// Simple word-overlap ranking for local searches.
// What has any of the words, the best match first (ties keep the list's order). Accents and plurals
// don't matter, and a rare word counts more than one that is everywhere.
export function rank(list, query, textOf) {
  const named = subjectWords(query);
  const words = [...new Set((named.length ? named : plain(query).split(/[^\p{L}\p{N}]+/u).filter((w) => w.length > 1))
    .map((w) => (w.length > 5 ? w.replace(/([^aeiou])es?$/, '$1') : w)))]; // monitores → monitor
  if (!words.length) return list;
  const docs = list.map((x) => { const t = plain(textOf(x)); return { x, hits: words.map((w) => has(t, w)) }; });
  const weight = words.map((_, i) => 1 + Math.log(1 + docs.length / (1 + docs.filter((d) => d.hits[i]).length)));
  return docs
    .map((d) => ({ x: d.x, s: d.hits.reduce((n, h, i) => n + (h ? weight[i] : 0), 0) }))
    .filter((r) => r.s > 0)
    .sort((a, b) => b.s - a.s)
    .map((r) => r.x);
}

async function bookmarkFolder(name) {
  const found = (await chrome.bookmarks.search({ title: name })).find((b) => !b.url);
  if (found) return found.id;
  const [root] = await chrome.bookmarks.getTree();
  const other = root.children?.find((c) => c.id === '2') || root.children?.[1] || root.children?.[0];
  return (await chrome.bookmarks.create({ parentId: other.id, title: name })).id;
}

// Schedule from tool arguments (create_routine / update_routine).
function scheduleFrom(a) {
  if (a.schedule === 'once') {
    let at = a.at ? new Date(String(a.at).trim().replace(' ', 'T')).getTime() : NaN;
    if (!Number.isFinite(at)) at = Date.now() + Math.max(1, Number(a.in_minutes) || 60) * 60000;
    return normalizeSchedule({ type: 'once', at });
  }
  return normalizeSchedule({ type: a.schedule, time: a.time, day: a.weekday, minutes: a.interval_minutes });
}

// Pages the agent reads go into the "past reads" log while Settings → Privacy → "Remember pages it
// reads" is on (it doesn't depend on learning facts).
function noteRead(ctx, page) {
  if (ctx?.settings?.memory?.reads === false || ctx?.sub) return;
  addRead(page).catch(() => {});
}


// "Pizzería cerca para cenar hoy" names no place, and Exa doesn't know where the user is: it
// answered with Valencia and Madrid. A question about what's near gets the user's city and country
// (from the time zone) added for Exa; the regional search already knows the country.
const NEAR = /(?:^|[^\p{L}])(?:cerca|near(?:by)?|close to me|a domicilio|delivery|para (?:cenar|almorzar|comer|desayunar)|abiert[oa]s? (?:ahora|hoy)|open (?:now|today|tonight)|en mi (?:zona|barrio|ciudad)|in my (?:area|neighbou?rhood|city))(?![\p{L}])/iu;
const PLACE_GIVEN = /(?:^|[^\p{L}])(?:en|in)\s+(?!mi\b|my\b|la zona\b|casa\b|home\b)\p{L}{3,}/iu;
// The main city of the user's own country (America/Montevideo), when that is the country asked for.
function homeCity(country, place = userPlace()) {
  return country && place?.country?.toUpperCase() === country.toUpperCase() ? (place.zone || '').split('/').pop().replace(/_/g, ' ') : '';
}
export function nearHere(query, place = userPlace()) {
  if (!NEAR.test(query) || PLACE_GIVEN.test(query) || !place.country) return query;
  const city = /^(?:America|Europe|Asia|Africa|Australia|Pacific|Atlantic)\//.test(place.zone || '') ? place.zone.split('/').pop().replace(/_/g, ' ') : '';
  let es = '';
  try { es = new Intl.DisplayNames(['es'], { type: 'region' }).of(place.country) || ''; } catch {}
  const norm = (t) => t.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
  const q = norm(query);
  const add = [city, place.name || es].filter((w) => w && !q.includes(norm(w)));
  if (add.length < [city, place.name || es].filter(Boolean).length) return query; // a place of theirs is already in it
  return `${query} ${add.join(', ')}`;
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

export const TOOLS = [
  {
    name: 'web_search',
    parallel: true,
    kind: 'search',
    description:
      "Search the web. Returns titles, URLs and, for most results, text from the page itself (specs, listed prices, stock, dates), so a survey of many stores or sources often needs no page opened. The search engine doesn't know where the user is: for anything local (stores, prices, places, rates, news) put the country or city in the query. site:example.com limits a search to one site, also one that blocks reading its pages. Batch independent searches for broad questions, and read a page when the results didn't settle it or its figure changes by the hour.",
    parameters: obj({ query: str('The search query.'), max_results: int('Number of results, 1-15 (default 8).') }, ['query']),
    label: (a) => `Searching “${a.query}”`,
    async run({ query, max_results }, ctx) {
      const limit = Math.max(1, Math.min(15, max_results || 8));
      let results = [];
      const errors = [];
      // A search for the user's region (DuckDuckGo, or Bing when DuckDuckGo refuses or misses) runs
      // while Exa answers, so a local question ("dólar hoy", "pizzería cerca") still gets local pages
      // when Exa's are from another country.
      const regional = searchDdg(query, limit, ctx.signal)
        .catch((e) => { if (e.name === 'AbortError') throw e; errors.push(e.message); return []; })
        .then((r) => (r.length && !offTopic(query, r) ? r : searchBing(query, limit, ctx.signal)));
      regional.catch(() => {}); // awaited below, or left behind once Exa has answered
      try {
        results = await searchExa(nearHere(query), limit, ctx.signal, ctx.settings?.exaKey?.trim());
        if (offTopic(query, results)) results = [];
      } catch (e) {
        if (e.name === 'AbortError') throw e;
        errors.push(e.message);
      }
      if (results.length) {
        const local = await Promise.race([regional.catch(() => []), sleep(2500).then(() => [])]);
        const seen = new Set(results.map((r) => sameUrl(r.url)));
        const extra = local.filter(onTopic(query)).filter((r) => !seen.has(sameUrl(r.url)) && seen.add(sameUrl(r.url)))
          .slice(0, Math.max(3, Math.ceil(limit / 2))).map((r, i) => ({ ...r, regional: i === 0 }));
        // Exa's pages all from abroad and the regional ones from the user's country (BROU for "dólar
        // hoy" instead of Argentine papers): the local ones go first, and fewer of Exa's come along.
        const cc = { gb: 'uk' }[searchRegion().country?.toLowerCase()] || searchRegion().country?.toLowerCase();
        const isLocal = (r) => { try { return !!cc && new URL(r.url).hostname.endsWith(`.${cc}`); } catch { return false; } };
        if (cc && cc !== 'us' && !results.some(isLocal) && extra.some(isLocal)) {
          results = [...extra.map((r) => ({ ...r, regional: false })), ...results.slice(0, 4).map((r, i) => ({ ...r, foreign: i === 0 }))];
        } else results.push(...extra);
      }
      for (const engine of results.length ? [] : [() => regional]) {
        try {
          results = await engine(query, limit, ctx.signal);
          if (offTopic(query, results)) results = [];
          if (results.length) break;
        } catch (e) {
          if (e.name === 'AbortError') throw e;
          errors.push(e.message);
        }
      }
      // A real tab searches as the user's browser does (its cookies, no bot suspicion).
      if (!results.length) {
        try {
          results = await searchBingTab(query, limit, ctx);
          if (offTopic(query, results)) results = [];
        } catch (e) { errors.push(e.message); }
      }
      // Quoted phrases (with site:, often several) are what usually leaves a search empty: try
      // once more without the quotes instead of spending a turn on it.
      // site: with a path (site:nodejs.org/en/about) matches nothing on these engines: keep the host.
      // Without page text the answer needs more pages read; the user can lift the limit with a key.
      let note = errors.includes(EXA_OUT) ? "Exa's free searches are used up for a few minutes, so these results are one-line snippets: read the pages that matter. (A free Exa key in Rold's Settings → Agent lifts this limit; mention it once if it held up the answer.)\n\n" : '';
      const loose = query.replace(/"/g, ' ').replace(/\bsite:([^\s/]+)\/\S*/gi, 'site:$1').replace(/\s+/g, ' ').trim();
      if (!results.length && loose !== query.trim()) {
        for (const engine of [searchDdg, searchBing]) {
          try { results = await engine(loose, limit, ctx.signal); } catch (e) { if (e.name === 'AbortError') throw e; }
          if (offTopic(loose, results)) results = [];
          if (results.length) break;
        }
        if (results.length) note = `No results for the exact query; these are for: ${loose}\n\n`;
      }
      if (!results.length) return { content: `No results for "${query}" (the search engines may be refusing automated searches right now). Search again with fewer words and no quotes, or go straight to a site you know has the answer (its own search URL) with read_url.` };
      // Drop repeated snippets (often boilerplate) and duplicate result URLs.
      const blurbs = new Map();
      results.forEach((r) => r.snippet && blurbs.set(r.snippet, (blurbs.get(r.snippet) || 0) + 1));
      const urls = new Set();
      results = results.map((r) => ({
        ...r,
        snippet: blurbs.get(r.snippet) > 1 ? '' : r.snippet,
      })).filter((r) => !urls.has(r.url) && urls.add(r.url));
      const withText = results.some((r) => r.page);
      if (withText) note += "Results with page text show the page itself as the search engine last saw it (dated when known): enough for specs, listings and listed prices without opening the page, and cited as that page (it is not a snippet); figures that move by the hour (exchange rates, scores, fares) may have changed since, and a page marked as one day at a time shows that one day only.\n\n";
      return {
        content: note + results.map((r, i) => `${r.regional ? `More results from a search in the user's region (snippets only):\n` : ''}${r.foreign ? 'Results from other countries, with page text:\n' : ''}${i + 1}. ${r.title}\n   ${r.url}${
          r.page ? `\n   Page text${r.date ? ` (as of ${r.date})` : ''}${dayTabs(r.page) ? ' (one day at a time: open the page and pick the day asked)' : ''}:\n${r.page.replace(/^/gm, '   ')}`
          : r.snippet ? `\n   ${r.snippet.replace(/\s*…?\s*Read more$/, ' …')}` : ''}`).join('\n'),
        sources: results.map(({ title, url }) => ({ title, url })),
        textUrls: results.filter((r) => r.page && !dayTabs(r.page)).map((r) => r.url),
        detail: `${results.length} results${withText ? ', with page text' : ''}`,
      };
    },
  },
  {
    name: 'survey',
    parallel: true,
    kind: 'search',
    researchOnly: true, // offered only for research requests (see runAgent)
    description:
      'Sweep the whole market or field in one call: runs all your searches at once, then searches every store or site they turn up (and the ones you name) for the same thing. Returns the matching pages grouped by site, with the lines that carry prices, specs and stock. It replaces a dozen web_search calls and takes a few seconds.',
    parameters: obj({
      queries: { type: 'array', items: str('A search query, with the country when it matters.'), minItems: 4, maxItems: 12, description: 'Different angles, never rewordings of one: the top specs or models that could fit the budget, professional or premium lines, imports, price comparators. The plain request and used / refurbished are added by the app.' },
      core: str('The 2 to 4 words to search inside each site, in the language of the sites, e.g. "notebook 32GB". No site:, no country.'),
      brands: { type: 'array', items: str('A brand name.'), maxItems: 10, description: 'For something to buy: every main brand that makes it and is sold there, the strongest first, premium and cheap ones both. Each is searched by name, so none is missed. Leave them out of queries.' },
      must: { type: 'array', items: str('A word or number.'), maxItems: 3, description: 'Only what every valid result has to mention, written as pages write it, e.g. ["32GB"]. Leave empty when unsure: results without it are dropped.' },
      sites: { type: 'array', items: str('A domain, e.g. store.com.'), maxItems: 25, description: 'Every store, marketplace, importer or comparator you already know for this, the biggest marketplaces first (they are searched deeper), the small ones too. The sweep adds the ones it finds.' },
      country: str('Two-letter code of the country the offers must be in (empty when it does not matter).'),
      max_price: { type: 'number', description: "The user's budget, when they gave one: dearer results are only counted." },
      currency: { type: 'string', enum: ['USD', 'EUR', 'GBP', 'BRL'], description: 'Currency of max_price.' },
      local_currency: str('Three-letter code of the currency shops there also price in, when it is another one, e.g. "UYU". Those prices come back converted.'),
    }, ['queries', 'core']),
    label: (a) => `Sweeping stores and sites for “${a.core || a.queries?.[0] || ''}”`,
    async run({ queries, core, brands, must, sites, country, max_price, currency, local_currency }, ctx) {
      const list = (v) => (Array.isArray(v) ? v : v ? [v] : []).map((x) => String(x).trim()).filter(Boolean);
      const qs = [...new Set(list(queries))].slice(0, 12);
      if (!qs.length || !String(core || '').trim()) return { content: 'Pass queries (several searches) and core (the few words to search inside each site).', isError: true };
      const own = ctx.settings?.exaKey?.trim();
      // One search first: a key with no credit left would fail dozens at once. The sweep then goes on
      // with the free allowance, smaller, as it does without a key.
      if (own && !exaKeyOff(own)) await searchExa(qs[0], 1, ctx.signal, own).catch((e) => { if (e.name === 'AbortError') throw e; });
      const key = exaKeyOff(own) ? '' : own;
      const r = await survey({ queries: qs, core: String(core).trim(), brands: [...new Set(list(brands))].slice(0, key ? 10 : 8), city: homeCity(list(country)[0]), must: list(must).slice(0, 3), sites: list(sites).slice(0, 25), country: list(country)[0] || '', budget: currency && max_price > 0 ? Number(max_price) : 0, currency, ...(await rateFor(currency, local_currency)) }, {
        maxSites: key ? 50 : 12, // without a key, searches are paced and share a small allowance
        blocked: isBlockedUrl,
        search: (q, limit) => searchExa(q, limit, ctx.signal, key, 6000),
      });
      if (!r.count) return { content: `The sweep found nothing usable (${r.failed} of ${r.searches} searches failed). Use web_search instead, several calls in one turn.\n\n${r.text}`, isError: true };
      if (own && !key) r.text += "\n\nThe user's Exa key was refused (no credit left, or not valid), so this sweep used the free allowance and covered fewer sites. Say so in one short note.";
      return { content: r.text, sources: r.sources, detail: `${r.count} matching pages, ${r.sites.length} sites searched` };
    },
  },
  {
    name: 'read_url',
    parallel: true,
    kind: 'read',
    description:
      'Fetch readable text from a web page or PDF. Use it for direct links, details missing from search results, or facts that need checking on the page.',
    parameters: obj({
      url: str('Absolute http(s) URL.'),
      pages: str('For a PDF: the pages to read, e.g. "3" or "10-20" or "21-" (optional). For a long web page that was cut: "2" reads its second part, "3" the third.'),
    }, ['url']),
    label: (a) => `Reading ${host(a.url)}`,
    async run({ url, pages }, ctx) {
      url = normalizeUrl(url);
      // A link to a PDF page (#page=12) means that page, not the opening ones.
      const frag = !pages && /[.]pdf([?][^#]*)?#([^#]*&)?page=([0-9]+)/i.exec(url);
      if (frag) pages = frag[3];
      const hostKey = hostOf(url);
      const prior = ctx.readBarriers?.get(url) || ctx.readBarriers?.get(hostKey);
      if (prior) return readBarrierResult(url, prior.type, prior.tabId);
      const rememberBarrier = (type, tabId) => {
        // A blank page can be specific to one URL. Walls usually affect the entire host.
        const key = type === 'empty' || type === 'shell' ? url : hostKey;
        (ctx.readBarriers ||= new Map()).set(key, { type, tabId });
        return readBarrierResult(url, type, tabId);
      };
      const part = /^\s*\d+\s*$/.test(pages || '') ? Math.max(1, +pages) : 1; // a long web page is read in parts
      // The same page again in this chat (its result was cleared to save space, or the model
      // forgot it read it) comes from memory for a few minutes instead of loading it again.
      const key = `${ctx.chatId || ''} ${url} ${pages || ''}`;
      if (!isBlockedUrl(url)) {
        const ahead = !ctx.noTab && ctx.prefetch?.get(key);
        if (ahead) await ahead;
        const hit = cachedRead(key);
        if (hit) return hit;
      }
      let page = null;
      let emptyShell = false;
      let scripted = true; // unknown until fetched: assume the page may need a real tab
      let gone = 0; // the server answered 404/410: the page doesn't exist
      let serverError = 0; // a tab may still work when only the fetch failed
      let walled = false; // the plain fetch got a bot check (403, 429, a challenge page)
      let bulky = false; // a big HTML file (an app's scripts and data) for the text it gave
      // A slow server shouldn't hold up the turn: give the fetch (headers and body) a time limit,
      // then fall back to a tab. Stopping the run still aborts it at once.
      const ctl = new AbortController();
      const stop = () => ctl.abort();
      if (ctx.signal?.aborted) stop();
      ctx.signal?.addEventListener('abort', stop, { once: true });
      const timeout = ctx.quick ? 4500 : ctx.question ? 7000 : FETCH_TIMEOUT;
      const timer = setTimeout(stop, timeout);
      try {
        if (wantsTab(url)) throw new Error('This site only shows its pages in a real tab');
        const res = await fetch(url, { credentials: 'omit', signal: ctl.signal, redirect: 'follow' });
        guardUrl(res.url || url);
        if (res.status === 401) return rememberBarrier('login');
        if (res.status === 429 || wallUrl(res.url)) return rememberBarrier('security');
        if (botWall(url, res)) {
          learnWantsTab(url);
          walled = true;
          throw new Error(`HTTP ${res.status}: a bot check instead of the page`);
        }
        if (!res.ok) {
          if (res.status === 404 || res.status === 410) return { content: `${url} returned HTTP ${res.status}: the page does not exist. Its content is not an answer. Search for a current address or another source.`, isError: true };
          if (res.status >= 500) serverError = res.status;
          throw new Error(`HTTP ${res.status}`);
        }
        const type = res.headers.get('content-type') || '';
        if (/pdf/i.test(type) || (isPdfUrl(res.url || url) && !/html/i.test(type))) {
          try {
            return keepRead(key, await pdfResult(res.url || url, { pages, ctx, data: await res.arrayBuffer(), canFind: false }));
          } catch (e) {
            if (e.name === 'AbortError') throw e;
            return { content: `${url} is a PDF that couldn't be read: ${e.message}.`, isError: true };
          }
        }
        const body = decodeBody(await res.arrayBuffer(), type);
        // Built by JavaScript (an app shell, script bundles, a noscript notice)? Then a tab may show more.
        scripted = /<script|<noscript|id=["'](root|app|__next|__nuxt)["']/i.test(body);
        bulky = body.length > 100000;
        if (/^image\//i.test(type)) {
          page = { title: url, url: res.url || url, text: '', imageLabels: true };
        } else if (/html|xml/i.test(type) || /^\s*</.test(body)) {
          const doc = new DOMParser().parseFromString(body, 'text/html');
          const type = readPageType(doc, res.url || url);
          if (type && type !== 'shell') return rememberBarrier(type);
          emptyShell = type === 'shell';
          page = readPage(MAX_TEXT, doc, '', 0, part);
          page.url = res.url || url;
          // The file links readPage listed were written as the page wrote them: make them full addresses.
          page.text = page.text.replace(/(Files linked here[^\n]*\n)([^]*)$/, (m, head, list) => head + list.split('\n').map((h) => { try { return new URL(h, page.url).href; } catch { return h; } }).join('\n'));
          // A product the store can't sell now (paused, out of stock) may hide its price from the
          // page text and keep it only in the page's product data.
          const productData = !!doc.querySelector('meta[property="product:price:amount"], meta[property="og:price:amount"]')
            || [...doc.querySelectorAll('script[type="application/ld+json"]')].some((s) => /"price"\s*:/.test(s.textContent || ''));
          if ((PRICE_RE.test(page.text) || page.imageLabels || productData) && !TAB_FIRST.test(hostOf(page.url))) {
            try { page = withShop(page, shopListings(doc, page.url)); } catch {} // a page it can't make sense of stays as read
          }
        } else {
          page = { title: url, url: res.url || url, text: body.slice(0, MAX_TEXT) };
        }
      } catch (e) {
        if (ctx.signal?.aborted || /blocked Rold/.test(e.message)) throw e;
        // The server itself is slow (a tab would wait on it just the same): say so and move on.
        if (e.name === 'AbortError') {
          return { content: `${host(url)} didn't answer within ${timeout / 1000} seconds. Use another source.`, isError: true };
        }
      } finally {
        clearTimeout(timer);
        ctx.signal?.removeEventListener('abort', stop);
      }
      // A short static page is complete as fetched; loading it again in a tab only costs time.
      // A store listing whose products are drawn by scripts (sort menu or cart, but no price in
      // the fetched text) is only the store's frame: the products show up in a tab.
      const storeFrame = !!page && scripted && !page.listings && page.text.length < 8000
        && /\bordenar\b|sort by|carrito|add to cart|a(ñ|n)adir al carrito|agregar al carrito|resultados de (la )?b(ú|u)squeda|search results/i.test(page.text);
      const empty = storeFrame && STORE_EMPTY.test(page.text);
      const shell = storeFrame && !empty && !STORE_PRICE.test(page.text);
      // A few hundred characters out of a big scripted page (a sports site's fixtures, a dashboard,
      // a comparison tool or spec sheet drawn from its data) are its menus and footer: a tab shows
      // the real content.
      if (ctx.noTab && (!page || emptyShell || shell || !page.text)) return { content: 'Not read ahead.', isError: true };
      if (!empty && !ctx.noTab && (!page || emptyShell || (scripted && (page.text.length < 400 || (bulky && page.text.length < 2500))) || shell || (ctx.computer && needsScreenshot(page)))) {
        try {
          const viaTab = await readViaTab(url, ctx, shell, part);
          if (viaTab?.barrier) {
            if (!page || emptyShell || shell || page.text.length < 80 || viaTab.barrier !== 'shell') {
              return rememberBarrier(viaTab.barrier, viaTab.tabId);
            }
          } else if (viaTab) {
            const useTab = !page || emptyShell || viaTab.text.length > page.text.length ||
              (shell && (viaTab.listings || STORE_PRICE.test(viaTab.text) || STORE_EMPTY.test(viaTab.text)));
            page = useTab ? viaTab : { ...page, tabId: viaTab.tabId };
            if (useTab) emptyShell = false;
          }
        } catch (e) {
          if (e.name === 'AbortError') throw e;
          if (!page && serverError) return { content: `${host(url)} returned HTTP ${serverError}; its page could not be loaded. Report the error and use another source.`, isError: true };
          if (!page) throw e;
        }
      }
      if (serverError && !page) return { content: `${host(url)} returned HTTP ${serverError}; its page could not be loaded. Report the error and use another source.`, isError: true };
      // A short challenge after a refused fetch is a wall.
      if (!page || !page.text || (walled && page.text.length < 600 && /captcha|verify (you are|you're) (a )?human|not a robot|are you a robot|access denied|acceso denegado|forbidden|prohibido|unusual traffic|just a moment|enable javascript/i.test(page.text))) {
        return rememberBarrier(walled ? 'security' : emptyShell ? 'shell' : 'empty', page?.tabId);
      }
      if (emptyShell) return rememberBarrier('shell', page.tabId);
      // A removed product or article may silently redirect to a store's home page. Its
      // unrelated offers cannot verify a search result for the originally requested URL.
      try {
        const requested = new URL(url), landed = new URL(page.url || url);
        if (requested.pathname !== '/' && landed.pathname === '/') {
          return { content: `${url} redirected to the homepage ${landed.href}. The requested page and its figures are unverified; find another source.`, isError: true };
        }
      } catch { /* Keep the ordinary page result if either address cannot be parsed. */ }
      // An error page is not an answer: say so, so the model searches for the right address.
      if (gone || (/(^|[^0-9a-z])(404|not found|no encontrad[ao]|no existe)([^0-9a-z]|$)/i.test(page.title || '') && page.text.length < 1500)) {
        return { content: `${url} does not exist${gone ? ` (HTTP ${gone})` : ''}: the site shows "${(page.title || 'page not found').slice(0, 80)}". Its content is not an answer. Search for the current address of this page instead of guessing one.`, isError: true };
      }
      // A shut-down shop or a parked domain still answers 200: its "price" in a search snippet is stale.
      if (page.text.length < 800 && /(tienda|store|shop|sitio|site|p[aá]gina|page|dominio|domain|cuenta|account)[^.]{0,50}(no est[aá] disponible|(is|are) (currently |temporarily )?(unavailable|closed|suspended)|suspendid[ao]|cerrad[ao]|(has |have )?expired|vencid[ao]|for sale|en venta)/i.test(`${page.title || ''}. ${page.text}`)) {
        return { content: `${url} is a closed or unavailable site: it shows "${(page.title || page.text).slice(0, 80)}". Any price or stock quoted for it elsewhere (search results, other pages) is out of date: do not use it as an offer; say it is unavailable and use another source.`, isError: true };
      }
      // A store shell has no prices and should stay out of the read cache.
      const thin = TAB_FIRST.test(hostOf(url)) && !page.listings && !PRICE_RE.test(page.text);
      if (!ctx.noTab) noteRead(ctx, { url: page.url || url, title: page.title, text: page.text });
      const result = {
        content: `Title: ${page.title}\nURL: ${page.url || url}\n\n${page.text}${page.tabId != null ? screenshotNote(page.tabId) : thin ? '\n\n[This read contains no listings or prices. Use another source for those details.]' : ''}`,
        sources: [{ title: page.title || host(url), url: page.url || url }],
        detail: page.listings ? `${page.listings} listings` : `${page.text.length.toLocaleString()} chars`,
        url: page.url || url,
        thin,
      };
      return page.tabId != null ? result : keepRead(key, result);
    },
  },
  {
    name: 'read_urls',
    parallel: true,
    kind: 'read',
    description: 'Read 2 to 15 known web URLs concurrently in a single tool call. Use for independent sources such as store search pages. Each page is returned separately with its own URL.',
    parameters: obj({
      urls: { type: 'array', items: str('Absolute http(s) URL.'), minItems: 2, maxItems: 15 },
    }, ['urls']),
    label: ({ urls }) => Array.isArray(urls) ? `Reading ${urls.length} pages together` : 'Reading pages',
    async run({ urls }, ctx) {
      if (!Array.isArray(urls) || urls.length < 2 || urls.length > 15 || urls.some((url) => typeof url !== 'string')) {
        return { content: 'Pass 2 to 15 web URLs in urls. Use read_url for a single page.', isError: true };
      }
      const read = TOOLS.find((t) => t.name === 'read_url');
      const addresses = [...new Set(urls.map((url) => url.trim()))];
      // Once two useful sources are in (or every page of a pair), the rest get a short grace period:
      // one fast page alone may be the stale one, so it never cuts the batch by itself.
      const pending = new Set();
      let graceTimer;
      let good = 0;
      const enough = Math.min(2, addresses.length);
      const results = await Promise.all(addresses.map(async (url) => {
        // A slow page should not hold every other result in a batch hostage. Abort its own
        // read so a tab opened for it is closed, without cancelling the other reads.
        const ctl = new AbortController();
        const stop = () => ctl.abort();
        if (ctx.signal?.aborted) stop();
        ctx.signal?.addEventListener('abort', stop, { once: true });
        let timer, finishEarly;
        const early = new Promise((resolve) => { finishEarly = () => {
          resolve({ content: `Could not read ${url} before returning the other pages; its contents are unconfirmed. Read it separately if needed.`, isError: true });
          ctl.abort();
        }; });
        pending.add(finishEarly);
        const limit = ctx.deadline ? Math.max(1, Math.min(12000, ctx.deadline - Date.now() - 500)) : 12000;
        const timeout = new Promise((resolve) => { timer = setTimeout(() => {
          ctl.abort();
          resolve({ content: `Could not read ${url} in time; its contents are unconfirmed.`, isError: true });
        }, limit); });
        try {
          const result = await Promise.race([read.run({ url }, { ...ctx, signal: ctl.signal }), timeout, early]);
          if (result.sources?.length && !result.thin && ++good >= enough && !graceTimer) {
            graceTimer = setTimeout(() => { for (const finish of pending) finish(); }, ctx.research ? 6000 : 4000); // research wants every store's page
          }
          return result;
        } catch (e) {
          if (ctx.signal?.aborted) throw e;
          return { content: `Could not read ${url}: ${e.message}`, isError: true };
        } finally {
          clearTimeout(timer);
          pending.delete(finishEarly);
          ctx.signal?.removeEventListener('abort', stop);
        }
      }));
      clearTimeout(graceTimer);
      const count = results.filter((r) => r.sources?.length && !r.thin).length;
      const images = [];
      const sections = results.map((r, i) => {
        let text = `## Page ${i + 1}: ${addresses[i]}\n${r.content}`;
        if (r.images?.length) {
          text += `\nImages for this page: ${r.images.map((_, n) => images.length + n + 1).join(', ')}.`;
          images.push(...r.images);
        }
        return text;
      });
      return {
        content: sections.join('\n\n'),
        ...(images.length ? { images } : {}),
        urls: results.filter((r) => !r.isError && r.url).map((r) => r.url),
        sources: results.flatMap((r) => r.sources || []),
        detail: `Read ${count} of ${addresses.length} pages`,
        isError: results.every((r) => r.isError),
      };
    },
  },
  {
    name: 'list_tabs',
    parallel: true,
    kind: 'tab',
    description: 'List the open browser tabs (id, title, URL, whether active).',
    parameters: obj({}),
    label: () => 'Looking at open tabs',
    async run() {
      const tabs = (await chrome.tabs.query({})).filter((t) => !(t.url || '').startsWith(EXT_ORIGIN));
      return {
        content: tabs.map((t) => (isBlockedUrl(t.url)
          ? `id=${t.id}${t.active ? ' (active)' : ''} | (a site the user blocked Rold from: ${host(t.url)})`
          : `id=${t.id}${t.active ? ' (active)' : ''} | ${t.title} | ${t.url}`)).join('\n') || 'No tabs.',
        detail: `${tabs.length} tabs`,
      };
    },
  },
  {
    name: 'browser_info',
    parallel: true,
    kind: 'read',
    description:
      'Get the installed Rold version, browser version, platform and current tab. Use this for questions about the installed build or the browser. Extensions cannot read browser-internal pages such as the extensions page.',
    parameters: obj({}),
    label: () => 'Checking browser info',
    async run() {
      const m = chrome.runtime.getManifest();
      const browser = await browserName();
      const platform = navigator.userAgentData?.platform || navigator.platform || 'unknown';
      const [active] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
      return {
        content:
          `Installed build: Rold ${m.version} (extension id ${chrome.runtime.id})\n` +
          `Browser: ${browser}\nPlatform: ${platform}\n` +
          `Current tab: ${active ? `${active.title} (${active.url})` : 'none'}\n\n` +
          "This comes from the browser's extension APIs. Browser-internal pages (chrome://, edge://, about: and the like) and the add-ons store can't be read or controlled by extensions.",
        detail: `Rold ${m.version}`,
      };
    },
  },
  {
    name: 'read_tab',
    parallel: true,
    kind: 'read',
    description:
      "Read the text of an open tab, including pages the user is logged into. Includes the text of the page's iframes (many business apps put their content in one) and of PDFs: a PDF tab, or a PDF shown inside the page. That text is already in the result, under '--- Frame' and '--- PDF' lines: no need to script into frames or open the PDF. For a browser-internal page (chrome://, edge://, about:…), captures its visible area instead. Defaults to the user's current tab. Use this when they say \"this page\". Pass selector (CSS) to read just one part of a long page, or find to get only the passages that mention something (searches all of the page's text, however long).",
    parameters: obj({
      tab_id: TAB_ID,
      tab_ids: { type: 'array', items: { type: 'integer' }, minItems: 2, maxItems: 6, description: 'Several tabs to read together in this one call (same selector/find for each). Use 0 for the user’s current tab; other ids come from list_tabs or open_tab.' },
      selector: str('CSS selector of the part to read (optional).'),
      find: str('Words or a name to look for, e.g. "quietfox" or "refund policy" (optional). Returns each passage that contains them. Several things at once: separate them with " | ", e.g. "free cancellation | total | breakfast".'),
      pages: str('For a PDF: the pages to read, e.g. "3" or "10-20" or "21-" (optional; default from the start). A scanned PDF comes back as images of these pages.'),
      start: { type: 'integer', description: 'For a long page that was cut: the character position to read from, as the cut note gives (optional).' },
      all_rows: { type: 'boolean', description: 'For a long table or list that only keeps the rows on screen (ERPs, spreadsheets, admin grids, feeds): scroll through it (or the one in selector), collect every row, then scroll back. Use it when the result says rows are missing, or before counting or totaling rows.' },
    }),
    label: (a) => (a.all_rows ? 'Reading every row' : a.find ? `Looking for “${String(a.find).slice(0, 40)}”` : a.tab_id ? 'Reading a tab' : 'Reading your tab'),
    async run({ tab_id, tab_ids, selector, find, pages, all_rows, start }, ctx) {
      // Several tabs, or several search terms, in one call: the same read for each, run together.
      const self = TOOLS.find((t) => t.name === 'read_tab');
      const ids = Array.isArray(tab_ids) ? [...new Set(tab_ids.map(Number).filter((n) => Number.isInteger(n) && n >= 0))].slice(0, 6) : [];
      if (ids.length > 1) {
        const parts = await Promise.all(ids.map(async (id) => {
          try { return await self.run({ tab_id: id, selector, find, pages, all_rows, start }, ctx); } catch (e) {
            if (e.name === 'AbortError') throw e;
            return { content: `Could not read tab ${id}: ${e.message}`, isError: true };
          }
        }));
        return {
          content: parts.map((r) => r.content).join('\n\n=====\n\n'),
          sources: parts.flatMap((r) => r.sources || []),
          detail: `Read ${parts.filter((r) => !r.isError).length} of ${ids.length} tabs`,
          isError: parts.every((r) => r.isError),
        };
      }
      if (ids.length === 1) tab_id = ids[0];
      const terms = typeof find === 'string' && !all_rows ? find.split(/\s*\|\s*/).map((t) => t.trim()).filter(Boolean) : [];
      if (terms.length > 1 && terms.length <= 5) {
        const parts = await Promise.all(terms.map((t) => self.run({ tab_id, selector, find: t, pages }, ctx).catch((e) => {
          if (e.name === 'AbortError') throw e;
          return { content: `Could not search “${t}”: ${e.message}`, isError: true };
        })));
        return { ...parts[0], content: parts.map((r) => r.content).join('\n\n---\n\n'), sources: parts.flatMap((r) => r.sources || []), isError: parts.every((r) => r.isError) };
      }
      const tab = await targetTab(tab_id);
      if (isBlockedUrl(tab.url)) throw new Error(blockedText(tab.url));
      // A blank or new-tab page (or Rold's own window) has nothing to read: don't spend a turn on it.
      if (!tab.url || /^(about:blank|[a-z-]+:[/][/]newtab|[a-z-]+-extension:[/][/])/i.test(tab.url)) {
        return { content: 'This tab is blank (no web page is open). Use web_search or read_url to look things up, or open_tab to open a page.', isError: true };
      }
      let pageType = '';
      if (isWebUrl(tab.url) && !isPdfUrl(tab.url)) {
        pageType = wallUrl(tab.url) ? 'security' : await inject(tab.id, readPageType).catch(() => '');
        if (pageType && pageType !== 'unavailable') return readBarrierResult(tab.url, pageType, pageType === 'shell' && canScreenshot(ctx, tab) ? tab.id : undefined);
      }
      if (all_rows && isWebUrl(tab.url) && !isPdfUrl(tab.url)) {
        const r = await injectAt(tab.id, 0, collectList, [selector || '', 5000]);
        if (r?.error) return { content: r.error, isError: true };
        let body = '';
        let shown = 0;
        for (const row of r.rows) {
          if (body.length + row.length > MAX_TEXT * 4) break;
          body += row + '\n';
          shown++;
        }
        const where = r.table ? 'the longest table on the page' : r.page ? 'the page' : 'the scrolling list';
        const note = [
          `Collected ${r.rows.length} rows by scrolling through ${where}${r.total ? ` (the table says it has ${r.total})` : ''}${r.ended ? '' : '; stopped before the end (time or size limit)'}. The user's scroll position was restored.`,
          shown < r.rows.length ? `Only the first ${shown} fit here.` : '',
          r.total && r.total > r.rows.length + 1 ? 'Some rows were not collected: the table may page its rows (look for page buttons) or load them slowly.' : '',
        ].filter(Boolean).join(' ');
        return {
          content: `Tab id=${tab.id}\nTitle: ${r.title}\nURL: ${r.url}\n\n${note}\nEach line is one row; cells are separated by |.\n\n${body}`,
          sources: [{ title: r.title || host(r.url), url: r.url }],
          detail: `${r.rows.length} rows`,
          url: r.url,
        };
      }
      // The browser's PDF viewer can't be read by extensions, so Rold opens the file itself.
      const asPdf = () => pdfResult(tab.url, { find, pages, ctx, head: `Tab id=${tab.id}\n` });
      const pdfOr = async (err) => {
        if (!isWebUrl(tab.url)) throw err;
        try { return await asPdf(); } catch (e) { if (e.name === 'AbortError') throw e; throw err; }
      };
      if (isWebUrl(tab.url) && isPdfUrl(tab.url)) {
        try { return await asPdf(); } catch (e) { if (e.name === 'AbortError') throw e; }
      }
      if (find && isWebUrl(tab.url)) {
        let r;
        try { r = await findInTab(tab, find, selector); } catch (e) { return pdfOr(e); }
        if (r.pdf) return pdfOr(new Error('This PDF could not be read.'));
        const head = `Tab id=${tab.id}\nTitle: ${r.title}\nURL: ${r.url}\n\n`;
        if (!r.hits.length && r.shadow) {
          // The text may sit inside web components' shadow DOM, which findText can't walk:
          // search the deep reading line by line, with a line of context on each side.
          const page = await inject(tab.id, readPage, [600000, null, selector || '']);
          const norm = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/\s+/g, ' ');
          const q = norm(String(find).trim().replace(/^@/, '')).trim();
          const words = q.split(' ').filter((w) => w.length > 1);
          const lines = page.text.split('\n').filter((l) => l.trim());
          const scan = (fits) => {
            const out = [];
            let last = -9;
            lines.forEach((l, i) => {
              if (!fits(norm(l)) || i - last < 3) return;
              last = i;
              out.push(lines.slice(Math.max(0, i - 1), i + 2).join('\n').slice(0, 700));
            });
            return out;
          };
          let hits = scan((t) => t.includes(q));
          let byWords = false;
          if (!hits.length && words.length > 1) { hits = scan((t) => words.every((w) => t.includes(w))); byWords = hits.length > 0; }
          if (hits.length) {
            return {
              content: `${head}${hits.length} passage${hits.length === 1 ? ' mentions' : 's mention'} “${find}”${byWords ? ' (matched by its words, not the exact phrase)' : ''}${hits.length > 25 ? ', first 25 shown' : ''}:\n\n${hits.slice(0, 25).join('\n---\n')}`,
              sources: [{ title: r.title || host(r.url), url: r.url }],
              detail: `${hits.length} found`,
              url: r.url,
            };
          }
        }
        if (!r.hits.length) {
          return { content: `${head}“${find}” does not appear in the page text (${r.chars.toLocaleString()} characters searched${r.loading ? '; the page may still be loading more as you scroll' : ''}). Images, canvases and unloaded parts aren't searched.`, detail: 'No matches' };
        }
        return {
          content: `${head}${r.total} passage${r.total === 1 ? ' mentions' : 's mention'} “${find}”${r.words ? ' (matched by its words, not the exact phrase)' : ''}${r.total > r.hits.length ? `, first ${r.hits.length} shown` : ''}:\n\n${r.hits.join('\n---\n')}`,
          sources: [{ title: r.title || host(r.url), url: r.url }],
          detail: `${r.total} found`,
          url: r.url,
        };
      }
      if (!isWebUrl(tab.url)) {
        const header = `Tab id=${tab.id}\nTitle: ${tab.title}\nURL: ${tab.url}\n\n`;
        if (!isInternalUrl(tab.url)) {
          return {
            content: header + `This page is not a web page, so ${BROWSER} blocks extensions from reading or controlling it.`,
            detail: tab.title,
          };
        }
        const shot = await captureInternalTab(tab);
        if (shot.error) {
          return {
            content:
              header +
              `This is a browser-internal page. ${BROWSER} blocks extensions from reading it directly, and the screenshot fallback was not allowed. ` +
              'Ask the user to copy the text they need from it into the chat; for browser or Rold versions, use browser_info. ' +
              `(Capture failed: ${shot.error})`,
            detail: tab.title,
          };
        }
        return {
          content:
            header +
            'This is a browser-internal page, so I captured its visible area instead. Read the text and UI from the screenshot (this needs a vision-capable model). ' +
            'Only the visible part is included; ask again after scrolling for more.',
          image: shot,
          detail: `Captured ${tab.title}`,
        };
      }
      let page;
      start = Math.max(0, Number(start) || 0);
      try { page = await readTabText(tab, selector, ctx, start); } catch (e) { return pdfOr(e); }
      if (page.error) return { content: page.error, isError: true, url: page.url };
      if (page.pdf) return pdfOr(new Error('This PDF could not be read.'));
      if (!selector && !start && !page.visuals && !page.frames && !page.pdfs && page.text === '(no text)') {
        return readBarrierResult(page.url, 'empty', canScreenshot(ctx, tab) ? tab.id : undefined);
      }
      if (!selector && !start) noteRead(ctx, page);
      const extra = [page.frames && `${page.frames} frame${page.frames === 1 ? '' : 's'}`, page.pdfs && `${page.pdfs} PDF${page.pdfs === 1 ? '' : 's'}`].filter(Boolean);
      const notes = [
        pageType === 'unavailable' && `[${readBarrierResult(tab.url, pageType).content}]`,
        !selector && !start && await dialogNote(tab.id),
        page.lazy && `[This page has a table or list that only keeps the rows on screen (${page.lazy}), so rows above and below are missing from this text. Call read_tab with all_rows=true to collect every row before counting, totaling or saying something isn't there.]`,
        page.visuals && `[The page has ${page.visuals} chart${page.visuals === 1 ? '' : 's'} or drawing${page.visuals === 1 ? '' : 's'} (canvas/SVG) whose content isn't in this text.]`,
        !start && canScreenshot(ctx, tab) && needsScreenshot(page) && screenshotNote(tab.id).trimStart(),
      ].filter(Boolean).join('\n');
      return {
        content: `Tab id=${tab.id}\nTitle: ${page.title}\nURL: ${page.url}\n\n${page.text || '(no text)'}${notes ? '\n\n' + notes : ''}`,
        sources: [{ title: page.title || host(page.url), url: page.url }],
        detail: extra.length ? `${page.title} (+ ${extra.join(', ')})` : page.title,
        url: page.url,
      };
    },
  },
  {
    name: 'open_tab',
    parallel: true, // several opened in one turn load together, not one after another
    kind: 'tab',
    browserControl: true,
    description: 'Open a URL in a new tab in your "Rold" tab group and wait for it to load. Returns the new tab id and page text. Opens in the background unless active=true. Open several in one turn, then read them all with one read_tab tab_ids=[...]. Tabs you open close by themselves when you finish the task, unless active=true or keep=true, or you typed into them.',
    parameters: obj({
      url: str('Absolute http(s) URL.'),
      active: { type: 'boolean', description: 'Switch to the tab (default false). The tab stays open after the task.' },
      keep: { type: 'boolean', description: 'Leave the tab open after the task, for a page the user asked you to open or should look at (default false: it closes when you finish).' },
    }, ['url']),
    label: (a) => `Opening ${host(a.url)}`,
    async run({ url, active, keep }, ctx) {
      url = normalizeUrl(url);
      const tab = await openAgentTab(url, ctx, !!active);
      if (active || keep) keepTab(ctx, tab);
      await waitForText(tab.id, ctx);
      if (wantsTab(url)) await passStopPage(tab.id, ctx); // only stores known for a stop page: other short pages may be apps to act on
      return loadedPage(tab.id, ctx, 'Opened tab');
    },
  },
  {
    name: 'navigate_tab',
    kind: 'tab',
    browserControl: true,
    description: 'Navigate an existing tab to a URL, or go back/forward, and wait for it to load. Returns the page text. Defaults to the current tab.',
    parameters: obj({ tab_id: TAB_ID, url: str('URL, or "back" / "forward".') }, ['url']),
    label: (a) => (a.url === 'back' || a.url === 'forward' ? `Going ${a.url}` : `Navigating to ${host(a.url)}`),
    async run({ tab_id, url }, ctx) {
      const tab = await targetTab(tab_id);
      if (url === 'back') await chrome.tabs.goBack(tab.id);
      else if (url === 'forward') await chrome.tabs.goForward(tab.id);
      else await chrome.tabs.update(tab.id, { url: normalizeUrl(url) });
      await sleep(400);
      await waitForTab(tab.id);
      // "complete" comes before an app (YouTube, a store) has drawn its results: wait for the text,
      // as open_tab does, so the next read doesn't see an empty shell.
      await waitForText(tab.id, ctx);
      return loadedPage(tab.id, ctx, 'Navigated tab');
    },
  },
  {
    name: 'get_page_elements',
    kind: 'tab',
    parallel: true, // only looks, so it's on in Read only too (guiding the user needs the ids)
    description:
      'Get a structured view of a tab: headings, areas (navigation, forms, dialogs), and every interactive element with an id and its state (checked, expanded, current value, disabled). Covers shadow DOM and iframes (frame elements have ids like f3:7). Ids stay the same while the page lives. Call before click_element / type_text. Pass selector to focus on one part of a big page, include_text to also get the text around the controls.',
    parameters: obj({
      tab_id: TAB_ID,
      selector: str('CSS selector to limit the view to one part of the page (optional).'),
      include_text: { type: 'boolean', description: 'Also include paragraphs and other text (default false).' },
    }),
    label: (a) => (a.selector ? `Scanning ${String(a.selector).slice(0, 40)}` : 'Scanning page controls'),
    async run({ tab_id, selector, include_text }, ctx) {
      const tab = await targetTab(tab_id);
      if (!isWebUrl(tab.url)) return { content: `Tab id=${tab.id} (${tab.url}) is not a web page, so it can't be scanned.`, isError: true };
      // A page still loading or drawing (an app's shell, a bot check that reloads into the page)
      // would show next to nothing: give it a moment to fill in first.
      await settle(tab.id, 300, 3000);
      const opts = { selector: selector || '', text: !!include_text, limit: include_text ? 250 : 300 };
      let v = await pageView(tab.id, opts);
      if (!v.error && v.count < 3) {
        await settle(tab.id, 600, 5000);
        v = await pageView(tab.id, opts);
      }
      // Next to nothing to click, or a popup with no way out: ask the browser what listens for clicks.
      if (!v.error && ctx?.computer && !stopped.has(tab.id) && (v.count < 3 || /no close button found|No buttons found|None of them clearly closes/.test(v.text))) {
        await attachTab(tab, ctx).then(() => markListeners(tab.id)).then(() => pageView(tab.id, opts)).then((w) => { if (!w.error) v = w; }).catch(() => {});
      }
      if (v.error) return { content: v.error, isError: true };
      const type = await inject(tab.id, readPageType).catch(() => '');
      const warning = type === 'unavailable' || type === 'security' ? `\n${readBarrierResult(tab.url, type).content}` : '';
      // A form with several fields: say there is a one-call way, at the moment the model would start clicking.
      const nFields = (v.text.match(/^\s*\[[^\]]+\] (?:textbox|combobox|searchbox|spinbutton|radio|checkbox|select|input)\b|\((?:collapsed|expanded)\)/gm) || []).length;
      const tip = nFields >= 4 && !selector ? '\n[This page has a form: fill_form fills all its fields by name (and presses the search button) in one call: no ids, no clicking field by field.]' : '';
      return { content: `Tab id=${tab.id} | ${v.title} | ${v.url}${warning}${tip}\n${v.text}`, detail: `${v.count} elements`, url: v.url };
    },
  },
  {
    name: 'point_to',
    kind: 'tab',
    interactive: true,
    description:
      "Show the user where something is on their page while you guide them: scrolls the element into view and rings it with a highlighted outline and a short note next to it. It stays until they click anywhere or you point at something else. Changes nothing on the page. Get the id from get_page_elements first.",
    parameters: obj(
      {
        element_id: EL_ID,
        label: str('A short note shown next to it, e.g. "1. Click New ticket" (optional, under 100 characters).'),
        follow: { type: 'boolean', description: 'Walk the user through it live: the highlight waits for them to do this step (click it, or fill in the field and move on), then you get a message and continue with the next step on the new screen. Use it when guiding step by step on their tab.' },
        tab_id: TAB_ID,
      },
      ['element_id'],
    ),
    label: (a) => (a.label ? `Pointing: ${String(a.label).slice(0, 60)}` : 'Pointing at an element'),
    async run({ element_id, label, tab_id, follow }, ctx) {
      const tab = await targetTab(tab_id);
      if (!isWebUrl(tab.url)) return { content: `Tab id=${tab.id} is not a web page, so nothing can be shown on it.`, isError: true };
      const { frameId, local } = parseEl(element_id);
      const token = follow && ctx?.run ? uid('g') : '';
      const r = await injectAt(tab.id, frameId, pointToEl, [local, String(label || '').slice(0, 140), token]);
      if (!r || r.error) return { content: r?.error || 'Could not point at that element. Call get_page_elements again.', isError: true };
      const hidden = tab.active ? '' : " That tab isn't the one in front, so the user won't see it until they switch to it.";
      if (token) {
        ctx.run.guide = { token, tabId: tab.id, frameId, name: r.name, label: String(label || ''), field: !!r.field, url: tab.url };
        return {
          content: `Highlighted “${r.name}” on the page${label ? ` with the note “${label}”` : ''}. It waits for the user to ${r.field ? 'fill it in' : 'click it'}; when they do, you'll get a message and should continue with the next step.${hidden} Now end your turn with a short instruction for this step (no need to list every later step again).`,
          detail: r.name,
        };
      }
      return { content: `Highlighted “${r.name}” on the page${label ? ` with the note “${label}”` : ''}. It stays until the user clicks anywhere.${hidden}`, detail: r.name };
    },
  },
  {
    name: 'click_element',
    kind: 'click',
    browserControl: true,
    description: 'Click an element by its id from get_page_elements, or by its visible name (label) when it has no id yet. For a date, use type_text on the date field with YYYY-MM-DD. Returns what changed on the page afterwards. Set consequential=true for clicks that send, post, pay, buy, delete or submit.',
    parameters: obj({ tab_id: TAB_ID, element_id: str('Element id from get_page_elements. Leave empty when giving a label.'), label: str('Visible name or text of the element, when it has no id yet.'), consequential: CONSEQUENTIAL, ...DIALOG }, []),
    label: (a) => a.label ? `Clicking “${a.label}”` : `Clicking element ${a.element_id}`,
    async run(args, ctx) {
      const { tab_id, consequential } = args;
      const tab = await targetTab(tab_id);
      let element_id = args.element_id;
      if ((element_id == null || element_id === '') && args.label) element_id = await idByLabel(tab.id, ctx, String(args.label));
      if (element_id == null || element_id === '') return { content: 'Give an element_id or a label.', isError: true };
      const { frameId, local } = parseEl(element_id);
      const d = await injectAt(tab.id, frameId, describeEl, [local]);
      if (!d) return { content: 'Element not found (the page changed). Call get_page_elements again.', isError: true };
      const crucial = (!!consequential && !searchy(d)) || crucialClick(d) || args.dialog === 'accept';
      const ok = await approve(ctx, `Click ${d.tag} “${d.label || '(no label)'}” on ${host(tab.url)}${args.dialog === 'accept' ? ' and answer OK to the page’s dialog' : ''}${d.filled ? `\nSends: ${d.filled}` : ''}`, crucial);
      if (!ok) return { content: DECLINED, isError: true };
      const before = await tabIds();
      await wake(tab, ctx);
      await armPage(tab.id, frameId, dialogPlan(args, crucial));
      const r = await clickAtId(tab.id, frameId, local, ctx);
      if (!r?.ok) return { content: r?.error || 'Click failed.', isError: true };
      if (r.newTab) {
        const t = await openAgentTab(r.newTab, ctx);
        return { content: `Clicked ${d.tag} “${d.label}”: it opens in a new tab, now tab id=${t.id} (${r.newTab}).`, detail: d.label };
      }
      const after = await afterPageAction(tab.id, 900);
      const events = await pageEvents(tab.id, frameId, before, ctx);
      const warn = r.covered ? `\nWarning: ${r.covered} was on top of this element, so the page may not have received the click. Close that overlay first, or use click_at.` : '';
      // A real click did reach it: said, so it isn't pressed a second time just in case.
      const seen = r.real ? after.text.replace('If you expected one, the action may not have worked: check with get_page_elements or a screenshot.', 'The click did reach it. If you expected a change, check with a screenshot; do not press it again.') : after.text;
      const result = { content: `Clicked ${d.tag} “${d.label}”.${warn}${events}\n${seen}${calendarTip(after.text)}`, detail: d.label, url: after.tab.url };
      if (searchy(d) && !crucial) {
        try {
          const page = await searchPageText(tab.id, ctx);
          if (page) { result.content += page.content; result.sources = page.sources; }
        } catch (e) { if (e.name === 'AbortError') throw e; }
      }
      return result;
    },
  },
  {
    name: 'type_text',
    kind: 'type',
    browserControl: true,
    description: 'Type into an input, textarea or editable area by its id from get_page_elements (for a <select>, pass the option text; for a slider, date or color input, pass the value; for a date field that only opens a calendar, pass the date as 2027-01-22 and it is picked in the calendar, stepping months). Replaces the current value unless append=true. Optionally press Enter / submit afterwards. Returns what changed on the page.',
    parameters: obj(
      {
        tab_id: TAB_ID,
        element_id: EL_ID,
        text: str('Text to enter.'),
        append: { type: 'boolean', description: 'Add to the end of the current value instead of replacing it.' },
        submit: { type: 'boolean', description: 'Press Enter / submit the form afterwards.' },
        consequential: CONSEQUENTIAL,
      },
      ['element_id', 'text'],
    ),
    label: (a) => `Typing “${String(a.text || '').slice(0, 40)}”`,
    async run({ tab_id, element_id, text, append, submit, consequential }, ctx) {
      const tab = await targetTab(tab_id);
      if (!submit) keepTab(ctx, tab); // a search typed and submitted is a lookup, not a draft
      const { frameId, local } = parseEl(element_id);
      const d = await injectAt(tab.id, frameId, describeEl, [local]);
      if (!d) return { content: 'Element not found (the page changed). Call get_page_elements again.', isError: true };
      if (d.password) return { content: 'Refused: that looks like a password, one-time code or payment field. Ask the user to fill it in.', isError: true };
      const crucial = !!consequential || (!!submit && !d.search);
      const ok = await approve(ctx, `Type “${text}” into “${d.label || d.tag}”${submit ? ' and submit' : ''} on ${host(tab.url)}`, crucial);
      if (!ok) return { content: DECLINED, isError: true };
      await wake(tab, ctx);
      if (submit) await armPage(tab.id, frameId, dialogPlan({}, crucial));
      const r = await typeOrPickDate(tab.id, frameId, local, text, submit, append);
      if (!r?.ok) return { content: r?.error || 'Typing failed.', isError: true };
      const after = await afterPageAction(tab.id, submit ? 1200 : 300);
      const events = submit ? await pageEvents(tab.id, frameId, null, ctx) : '';
      if (!submit && !append && r.picked == null) {
        const error = await dateEntryError(tab.id, frameId, local, text);
        if (error) return { content: `${error}\n${after.text}`, isError: true, url: after.tab.url };
      }
      return { content: `${r.chose ? `Chose “${r.chose}” in` : r.picked != null ? 'Picked the date in the calendar of' : 'Typed into'} “${d.label || d.tag}”${r.picked ? ` (the field now shows “${r.picked}”)` : ''}.${events}\n${after.text}`, url: after.tab.url };
    },
  },
  {
    name: 'scroll_page',
    kind: 'tab',
    browserControl: true,
    description: 'Scroll a tab, or one scrollable part of it (a list, a chat, a side panel) by giving an element id inside it. "bottom" keeps scrolling while an endless feed loads more, so one call loads it all (up to about 20 seconds). Useful before get_page_elements or read_tab find on long or lazy-loading pages.',
    parameters: obj({ tab_id: TAB_ID, direction: { type: 'string', enum: ['down', 'up', 'top', 'bottom'] }, element_id: str('Scroll the scrollable area containing this element (optional).') }, ['direction']),
    label: (a) => `Scrolling ${a.direction}`,
    async run({ tab_id, direction, element_id }, ctx) {
      const tab = await targetTab(tab_id);
      const el = element_id == null || element_id === '' ? null : parseEl(element_id);
      const go = () => injectAt(tab.id, el?.frameId || 0, scrollEl, [direction, el ? el.local : null]);
      let r = await go();
      await sleep(600);
      let loads = 0;
      let quiet = 2;
      if (direction === 'bottom') {
        // Endless feeds grow when the bottom comes into view: keep going until the height settles.
        const until = Date.now() + 20000;
        for (quiet = 0; quiet < 2 && Date.now() < until;) {
          if (ctx?.signal?.aborted) throw new DOMException('Aborted', 'AbortError');
          await sleep(quiet ? 900 : 300);
          const next = await go();
          if (next.max > r.max + 2) { loads++; quiet = 0; } else quiet++;
          r = next;
        }
      }
      const more = loads ? ` The page loaded more content ${loads} time${loads === 1 ? '' : 's'}${quiet < 2 ? ' and may still have more (scroll bottom again)' : ''}.` : '';
      const blocked = await dialogNote(tab.id);
      return { content: `Scrolled ${direction}${r.element ? ' inside that area' : ''}. Position ${r.y}/${r.max}px.${r.y >= r.max - 2 && (direction === 'down' || direction === 'bottom') ? ' (at the end)' : ''}${more}${blocked ? '\n' + blocked : ''}` };
    },
  },
  {
    name: 'press_key',
    kind: 'type',
    browserControl: true,
    description: 'Press a key on a tab: on an element from get_page_elements, or on whatever is focused. Use for Enter, Escape (closes most popups and dialogs), Tab, arrows, PageDown etc.',
    parameters: obj(
      {
        tab_id: TAB_ID,
        key: { type: 'string', enum: ['Enter', 'Escape', 'Tab', 'Backspace', 'Delete', 'Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'PageUp', 'PageDown', 'Home', 'End'] },
        element_id: str('Element id from get_page_elements (optional).'),
        consequential: CONSEQUENTIAL,
        ...DIALOG,
      },
      ['key'],
    ),
    label: (a) => `Pressing ${a.key}`,
    async run(args, ctx) {
      const { tab_id, key, element_id, consequential } = args;
      const tab = await targetTab(tab_id);
      const k = key === 'Space' ? ' ' : key;
      const el = element_id == null || element_id === '' ? null : parseEl(element_id);
      const frameId = el?.frameId || 0;
      const d = await injectAt(tab.id, frameId, describeEl, [el ? el.local : null]);
      const crucial = !!consequential || args.dialog === 'accept' || (k === 'Enter' && !!d && crucialEnter(d));
      const ok = await approve(ctx, `Press ${key}${d?.label ? ` on “${d.label}”` : ''} on ${host(tab.url)}${args.dialog === 'accept' ? ' and answer OK to the page’s dialog' : ''}`, crucial);
      if (!ok) return { content: DECLINED, isError: true };
      const before = await tabIds();
      await wake(tab, ctx);
      await armPage(tab.id, frameId, dialogPlan(args, crucial));
      const r = await injectAt(tab.id, frameId, pressKeyEl, [el ? el.local : null, k]);
      if (!r?.ok) return { content: r?.error || 'Key press failed.', isError: true };
      const after = await afterPageAction(tab.id, k === 'Enter' ? 1200 : 400);
      const events = await pageEvents(tab.id, frameId, before, ctx);
      return { content: `Pressed ${key}.${r.value != null ? ` The slider is now at ${r.value}.` : ''}${events}\n${after.text}`, url: after.tab.url };
    },
  },
  {
    name: 'fill_form',
    kind: 'click',
    browserControl: true,
    description:
      'Fill a whole form (a search for trips, stays, flights, rentals; a filter panel) in ONE call, by field name: no element ids, no get_page_elements first. Each field is {field, value}: field is what a person would call it ("Origin", "Destino", "Check-in", "Adults"); value is the text for a box (a place box takes the matching suggestion by itself), the option for a dropdown or select, true/false for a checkbox or radio, dates as YYYY-MM-DD (two dates for a range field: "2027-01-15 2027-01-20"), or counts for a passenger/guest panel ("2 adultos, 1 menor"). Fields are filled in order. submit is the button to press at the end ("Buscar"). Returns what each field shows afterwards. Stops at the first field that fails and lists what is available.',
    parameters: obj(
      {
        tab_id: TAB_ID,
        fields: {
          type: 'array',
          description: 'Fields in order (up to 15).',
          items: obj({ field: str('The field name as shown on the page.'), value: str('The value to set.') }, ['field', 'value']),
        },
        submit: str('Optional: the name of the button to press after the last field, e.g. "Buscar". Leave out to check the fields first.'),
        consequential: CONSEQUENTIAL,
      },
      ['fields'],
    ),
    label: (a) => `Filling ${(a.fields || []).length} fields`,
    async run({ tab_id, fields, submit, consequential }, ctx) {
      const list = (Array.isArray(fields) ? fields : []).filter((f) => f && f.field).slice(0, 15);
      if (!list.length) return { content: 'No fields given.', isError: true };
      // A full-page overlay can hide every field. Dismiss only a plainly named close
      // control; never accept a dialog or consent on the user's behalf.
      const tab = await targetTab(tab_id);
      const view = await pageView(tab.id, {}).catch(() => null);
      const close = /A popup covers the whole page and blocks every click behind it: close it first \(\[(\d+)\] ((?:icono |icon )?(?:close|cerrar|fechar)|×|x)\)\./i.exec(view?.text || '');
      if (close) await clickAtId(tab.id, 0, close[1]);
      const actions = list.map((f) => ({ action: 'fill', label: String(f.field), text: String(f.value ?? '') }));
      if (submit) actions.push({ action: 'click', label: String(submit) });
      const batch = TOOLS.find((t) => t.name === 'batch_actions');
      let result = await batch.run({ tab_id, actions, consequential }, ctx);
      // Pages that re-render while loading (a framework hydrating, a consent banner closing) drop
      // the elements a fill was using. That is not a real failure: let it settle and fill once more.
      if (result.isError && /Element not found \(the page changed\)/.test(result.content || '')) {
        await settle(tab.id, 500, 3000);
        result = await batch.run({ tab_id, actions, consequential }, ctx);
      }
      // After a successful search, include the actual page text as well as the control diff:
      // result rows are often plain text and do not appear in the interactive snapshot.
      if (submit && !result.isError && result.detail === `${actions.length}/${actions.length} steps` && !/Stopped here|not approved/.test(result.content)) {
        try {
          // A search can navigate to a short, quiet shell while its results are still in flight.
          // Wait for content or an explicit empty/error state, but bound the wait for short pages.
          if (SEARCHY.test(submit)) {
            const deadline = Date.now() + 12000;
            while (Date.now() < deadline) {
              if (ctx?.signal?.aborted) throw new DOMException('Aborted', 'AbortError');
              const state = await inject(tab.id, searchResultProgress).catch(() => null);
              if (state?.ready) break;
              await sleep(400);
            }
          }
          await settle(tab.id, 300, 1000);
          const current = await chrome.tabs.get(tab.id);
          const page = await readTabText(current, '', ctx, 0);
          if (!page.error && !page.pdf && page.text && page.text !== '(no text)') {
            noteRead(ctx, page);
            result.content += `\n\nPage text after submit (${page.url}):\n${page.text.slice(0, 16000)}`;
            result.sources = [{ title: page.title || host(page.url), url: page.url }];
          }
        } catch { /* The action result is still useful if the page cannot be read. */ }
      }
      return result;
    },
  },
  {
    name: 'batch_actions',
    kind: 'click',
    browserControl: true,
    description:
      'Run several page actions on one tab in a row, without a turn in between: fill a whole form, open a menu and pick an item, type and submit. Stops at the first failure and reports how far it got. Element ids come from get_page_elements; for something that only appears after an earlier step (a suggestion in a list, a day in a calendar that just opened) give its visible name as label instead of an id. Returns what changed on the page at the end. Use single actions instead when each step depends on what the page shows next.',
    parameters: obj(
      {
        tab_id: TAB_ID,
        actions: {
          type: 'array',
          description: 'Steps in order (up to 20).',
          items: obj(
            {
              action: { type: 'string', enum: ['click', 'type', 'key', 'scroll', 'wait', 'navigate', 'fill'] },
              element_id: str('For click, type, and optionally key or scroll.'),
              label: str('For click when the element has no id yet: its visible name or text, e.g. "Montevideo" or "15 enero 2027". For fill: the field name.'),
              text: str('For type: the text (for a <select>, the option).'),
              append: { type: 'boolean', description: 'For type: add instead of replace.' },
              submit: { type: 'boolean', description: 'For type: press Enter / submit after typing.' },
              key: str('For key: Enter, Escape, Tab, Backspace, Delete, Space, ArrowUp, ArrowDown, ArrowLeft, ArrowRight, PageUp, PageDown, Home, End.'),
              direction: str('For scroll: down, up, top or bottom.'),
              seconds: int('For wait: 1-10.'),
              url: str('For navigate: the URL.'),
            },
            ['action'],
          ),
        },
        consequential: CONSEQUENTIAL,
      },
      ['actions'],
    ),
    label: (a) => `Running ${(a.actions || []).length} page actions`,
    async run({ tab_id, actions, consequential }, ctx) {
      const tab = await targetTab(tab_id);
      const steps = (Array.isArray(actions) ? actions : []).slice(0, 20);
      if (!steps.length) return { content: 'No actions given.', isError: true };
      if (steps.some((s) => s?.action === 'type' || s?.action === 'fill')) keepTab(ctx, tab);
      const crucialStep = (s, d) =>
        s.action === 'click' ? crucialClick(d)
        : s.action === 'type' ? !!s.submit && !d.search
        : s.key === 'Enter' && crucialEnter(d);
      // One approval up front for the crucial steps that are already on the page.
      const approved = new Set();
      if (ctx.permission !== 'full') {
        const crucial = [];
        const typed = [];
        for (let i = 0; i < steps.length; i++) {
          const s = steps[i];
          if (!['click', 'type', 'key'].includes(s.action)) continue;
          let d = null;
          try {
            const el = s.element_id == null || s.element_id === '' ? null : parseEl(s.element_id);
            if (el || s.action === 'key') d = await injectAt(tab.id, el?.frameId || 0, describeEl, [el ? el.local : null]);
          } catch {}
          if (!d) continue;
          if (s.action === 'type' && d.password) return { content: `Refused: step ${i + 1} types into a password, one-time code or payment field. Ask the user to fill it in.`, isError: true };
          if (s.action === 'type') typed.push(`${d.label || d.tag}: ${String(s.text ?? '').replace(/\s+/g, ' ').slice(0, 60)}`);
          if (crucialStep(s, d)) {
            crucial.push(`${i + 1}. ${s.action} “${d.label || d.tag}”${s.action === 'click' && d.filled && !typed.length ? ` (sends: ${d.filled})` : ''}`);
            approved.add(i);
          }
        }
        if (crucial.length || consequential) {
          const ok = await approve(ctx, `Run ${steps.length} actions on ${host(tab.url)}, including:\n${crucial.join('\n') || 'a consequential step'}${crucial.length && typed.length ? `\nFilling in: ${typed.slice(0, 8).join(' · ')}` : ''}`, true);
          if (!ok) return { content: DECLINED, isError: true };
          if (consequential) steps.forEach((_, i) => approved.add(i));
        }
      }
      await wake(tab, ctx);
      const log = [];
      for (let i = 0; i < steps.length; i++) {
        const s = steps[i];
        await ctx.gate?.();
        if (ctx.signal?.aborted) throw new DOMException('Aborted', 'AbortError');
        const n = `${i + 1}.`;
        try {
          if (s.action === 'fill') {
            if (!s.label) throw new Error('fill needs label (the field name) and text (its value)');
            log.push(`${n} ${await fillField(tab.id, ctx, String(s.label), s.text ?? '', steps.filter((x) => x.action === 'fill').map((x) => String(x.label || '')))}`);
            continue;
          }
          if (s.action === 'click' && (s.element_id == null || s.element_id === '') && s.label) {
            s.element_id = await idByLabel(tab.id, ctx, String(s.label), log);
          }
          const el = s.element_id == null || s.element_id === '' ? null : parseEl(s.element_id);
          if (s.action === 'click' || s.action === 'type') {
            if (!el) throw new Error('needs element_id or label');
            const d = await injectAt(tab.id, el.frameId, describeEl, [el.local]);
            if (!d) throw new Error(`element ${s.element_id} not found`);
            if (s.action === 'type' && d.password) throw new Error('that is a password or payment field; ask the user to fill it in');
            if (crucialStep(s, d) && !approved.has(i) && !(await approve(ctx, `${s.action === 'click' ? 'Click' : 'Type into'} “${d.label || d.tag}” on ${host(tab.url)}${s.action === 'click' && d.filled ? `\nSends: ${d.filled}` : ''}`, true))) {
              log.push(`${n} ${s.action} “${d.label}”: not approved by the user. Stopped.`);
              break;
            }
            const acts = s.action === 'click' || s.submit;
            const before = acts ? await tabIds() : null;
            if (acts) await armPage(tab.id, el.frameId, dialogPlan({}, approved.has(i) || (ctx.permission === 'full' && crucialStep(s, d))));
            const r = s.action === 'click'
              ? await clickAtId(tab.id, el.frameId, el.local, ctx)
              : await typeOrPickDate(tab.id, el.frameId, el.local, s.text ?? '', s.submit, s.append);
            if (!r?.ok) throw new Error(r?.error || 'failed');
            if (r.newTab) {
              const t = await openAgentTab(r.newTab, ctx);
              log.push(`${n} clicked ${d.tag} “${d.label}”: it opens in a new tab, now tab id=${t.id} (${r.newTab}). Stopped here; continue on that tab.`);
              break;
            }
            log.push(`${n} ${s.action === 'click' ? 'clicked' : r.chose ? `chose “${r.chose}” in` : r.picked != null ? `picked the date${r.picked ? ` (field shows “${r.picked}”)` : ''} in` : 'typed into'} ${d.tag} “${d.label}”${r.covered ? ` (warning: ${r.covered} was on top of it)` : ''}`);
            // Let the page react before the next step (a menu opening, suggestions appearing).
            await sleep(150);
            await settle(tab.id, acts ? 400 : 250, acts ? 4000 : 1500);
            if (acts) {
              const events = await pageEvents(tab.id, el.frameId, before, ctx);
              if (events) log.push(events.trim());
            }
          } else if (s.action === 'key') {
            const k = s.key === 'Space' ? ' ' : String(s.key || '');
            if (!k) throw new Error('needs key');
            if (k === 'Enter' && !approved.has(i)) {
              const d = await injectAt(tab.id, el?.frameId || 0, describeEl, [el ? el.local : null]);
              if (d && crucialStep(s, d) && !(await approve(ctx, `Press Enter on “${d.label || d.tag}” on ${host(tab.url)}`, true))) {
                log.push(`${n} Enter: not approved by the user. Stopped.`);
                break;
              }
            }
            const r = await injectAt(tab.id, el?.frameId || 0, pressKeyEl, [el ? el.local : null, k]);
            if (!r?.ok) throw new Error(r?.error || 'failed');
            log.push(`${n} pressed ${s.key}`);
            await sleep(150);
            await settle(tab.id, k === 'Enter' ? 400 : 250, k === 'Enter' ? 4000 : 1500);
          } else if (s.action === 'scroll') {
            const r = await injectAt(tab.id, el?.frameId || 0, scrollEl, [s.direction || 'down', el ? el.local : null]);
            log.push(`${n} scrolled ${s.direction || 'down'} (${r.y}/${r.max}px)`);
            await sleep(400);
          } else if (s.action === 'wait') {
            const sec = Math.max(1, Math.min(10, s.seconds || 2));
            await sleep(sec * 1000);
            log.push(`${n} waited ${sec}s`);
          } else if (s.action === 'navigate') {
            await chrome.tabs.update(tab.id, { url: normalizeUrl(s.url) });
            await sleep(400);
            await waitForTab(tab.id);
            log.push(`${n} opened ${s.url}`);
          } else throw new Error(`unknown action "${s.action}"`);
        } catch (e) {
          if (e.name === 'AbortError') throw e;
          log.push(`${n} ${s.action} failed: ${e.message}. Stopped here; later steps did not run.`);
          break;
        }
      }
      const after = await afterPageAction(tab.id, 300);
      const failed = /failed:|not approved/.test(log[log.length - 1] || '');
      return { content: `${log.join('\n')}\n\n${after.text}${calendarTip(after.text)}`, isError: failed, detail: `${log.length}/${steps.length} steps`, url: after.tab.url };
    },
  },
  {
    name: 'run_js',
    kind: 'code',
    browserControl: true,
    description:
      "Run JavaScript inside a tab's page, in the page's own context: full DOM access, the page's variables, and its logged-in session (fetch() sends the site's cookies). Write the body of an async function and return a value (objects come back as JSON, elements as HTML). Best for pulling structured data out of complex pages (tables, long lists, JSON embedded in the page), reading what the element view misses, or calling the site's own JSON endpoints. Set consequential=true if the code sends, posts, buys, deletes or changes anything; never use it to get around an approval.",
    parameters: obj({ tab_id: TAB_ID, code: str('Body of an async function. Use return to send back a result.'), consequential: CONSEQUENTIAL }, ['code']),
    label: () => 'Running a script in the page',
    async run({ tab_id, code, consequential }, ctx) {
      const tab = await targetTab(tab_id);
      if (!isWebUrl(tab.url)) return { content: "Can't run scripts on browser-internal pages.", isError: true };
      code = String(code || '');
      const ok = await approve(ctx, `Run a script on ${host(tab.url)}:\n${code.slice(0, 400)}`, !!consequential);
      if (!ok) return { content: DECLINED, isError: true };
      let r;
      try {
        const [res] = await withTimeout(
          chrome.scripting.executeScript({ target: { tabId: tab.id }, world: 'MAIN', func: runInPage, args: [code] }),
          30000, 'The script took longer than 30 seconds.');
        r = res?.result;
      } catch (e) {
        r = { ok: false, error: e.message };
      }
      // Pages whose security policy forbids eval still run code through the debugger.
      if (r && !r.ok && r.blocked && ctx.computer) {
        await attachTab(tab, ctx);
        const ev = await cdp(tab.id, 'Runtime.evaluate', {
          expression: `(async () => {\n${code}\n})()`, awaitPromise: true, returnByValue: true, userGesture: true, timeout: 30000,
        });
        if (ev.exceptionDetails) r = { ok: false, error: ev.exceptionDetails.exception?.description || ev.exceptionDetails.text };
        else {
          const v = ev.result?.value;
          r = { ok: true, value: v === undefined ? 'undefined' : typeof v === 'string' ? v : JSON.stringify(v, null, 1) };
        }
      }
      if (!r?.ok) {
        const hint = r?.blocked && !ctx.computer ? ' (this site blocks injected code; with computer use on in Settings, Rold can run it another way)' : '';
        return { content: `Script error: ${r?.error || 'no result'}${hint}`, isError: true };
      }
      const out = String(r.value);
      return { content: out.length > 20000 ? `${out.slice(0, 20000)}\n[cut, ${out.length} characters in total]` : out, detail: `${out.length.toLocaleString()} chars`, url: tab.url };
    },
  },
  {
    name: 'wait',
    kind: 'wait',
    browserControl: true,
    description: 'Wait for a page that a read showed still loading or updating. With tab_id it ends as soon as the page has changed and settled, and returns the page text. Opening, navigating, clicking and reading already wait for the page: do not call this after them just in case.',
    parameters: obj({ seconds: int('The longest to wait, 1-30 (default 3).'), tab_id: int('The tab you are waiting for (recommended).') }),
    label: (a) => `Waiting ${Math.max(1, Math.min(30, a.seconds || 3))}s`,
    async run({ seconds, tab_id }, ctx) {
      const started = Date.now();
      // Never sleep through the time left to read the page and use it.
      const left = ctx.deadline ? Math.max(1000, ctx.deadline - started - 12000) : Infinity;
      const until = started + Math.min(left, Math.max(1, Math.min(30, seconds || 3)) * 1000);
      const id = Number(tab_id) || 0;
      const size = () => withTimeout(inject(id, () => (document.body?.innerText || '').length), 2000, 'probe').catch(() => -1);
      const first = id ? await size() : -1;
      let last = first;
      let steady = 0;
      while (Date.now() < until && !ctx.signal?.aborted) {
        await sleep(Math.min(500, Math.max(1, until - Date.now())));
        if (!id) continue;
        const n = await size();
        steady = n >= 0 && n === last ? steady + 1 : 0;
        last = n;
        if (steady >= 2 && first >= 0 && Math.abs(n - first) > Math.max(20, first * 0.02)) break;
      }
      const waited = `Waited ${Math.max(1, Math.round((Date.now() - started) / 1000))} seconds.`;
      if (!id || ctx.signal?.aborted) return { content: waited };
      const page = await TOOLS.find((tool) => tool.name === 'read_tab').run({ tab_id: id }, ctx).catch((e) => ({ content: e.message }));
      return { ...page, content: `${waited}\n${page.content}` };
    },
  },
  {
    name: 'close_tab',
    kind: 'tab',
    browserControl: true,
    description: 'Close a tab you opened during this task.',
    parameters: obj({ tab_id: int('Tab id.') }, ['tab_id']),
    label: () => 'Closing a tab',
    async run({ tab_id }, ctx) {
      const id = Number(tab_id);
      if (!ctx.run?.agentTabs?.has(id)) return { content: 'You can only close tabs you opened during this task.', isError: true };
      await chrome.tabs.remove(id).catch(() => {});
      ctx.run.agentTabs.delete(id);
      return { content: `Closed tab ${id}.` };
    },
  },
  {
    name: 'screenshot',
    kind: 'screen',
    needsVision: true,
    description:
      'See a tab: returns a screenshot of its visible area. Use it to understand visual layouts, canvas apps, maps, editors, charts, dashboards and images, and to find x/y coordinates for click_at, scroll_at and drag (with Computer use). Works on background tabs with Computer use; without it, only on the tab in front of its window. labels=true boxes every control with its element id (the same ids as get_page_elements) and lists them, so you can see the layout and then act by id with click_element / type_text: the best first look at an unfamiliar or visual page. Set show_user=true to also show the image under your answer, as proof that a browser task is done or when the user asked to see something.',
    parameters: obj({
      tab_id: TAB_ID,
      labels: { type: 'boolean', description: 'Box and number the controls with their element ids (default false).' },
      region: { type: 'array', items: { type: 'number' }, description: 'Close-up (with Computer use): [x0, y0, x1, y1] in the latest picture of this tab. Shows that part enlarged and sharp, for small text, icons and tightly packed things; x/y you give next are pixels of the close-up.' },
      show_user: { type: 'boolean', description: 'Also show this screenshot to the user in the chat.' },
    }),
    label: (a) => (a.region ? 'Looking closer' : a.show_user ? 'Taking a screenshot for you' : a.labels ? 'Looking at the page layout' : 'Looking at the screen'),
    async run({ tab_id, labels, show_user, region }, ctx) {
      if (!ctx?.computer) {
        const tab = await targetTab(tab_id);
        // Only the tab in front of its window can be captured. For a tab in the background, its
        // text is more use to the agent than an error that costs a turn.
        if (!tab.active && isWebUrl(tab.url) && !show_user) {
          const page = await inject(tab.id, readPage, [MAX_TEXT]);
          return {
            content: `Tab id=${tab.id} isn't the one in front of its window, and without Computer use only that tab can be captured, so here is its text instead.\nTitle: ${page.title}\nURL: ${page.url}\n\n${page.text || '(no text)'}`,
            detail: 'Text instead of a screenshot',
            url: page.url || tab.url,
          };
        }
        const r = await visibleShot(tab, labels && !show_user);
        if (!show_user) return { ...r, url: tab.url };
        return { ...r, url: tab.url, showUser: true, content: r.content + '\nThis screenshot is shown to the user under your answer.' };
      }
      const tab = await controlTab(tab_id, ctx);
      let r;
      if (Array.isArray(region) && region.length === 4) r = await closeupResult(tab, region);
      else if (labels && !show_user) {
        // Fresh ids for the whole view, boxes drawn for the visible ones, then removed right after the capture.
        let view = null, marked = [];
        await markListeners(tab.id);
        try {
          view = await pageView(tab.id, {});
          marked = await markAll(tab.id, view, true);
        } catch {}
        try {
          r = await screenshotResult(tab);
        } finally {
          markAll(tab.id, view, false).catch(() => {});
        }
        if (view && !view.error) {
          const visible = onlyMarked(view.text, marked);
          r.content += `\n${marked.length} visible controls are boxed and numbered with their element ids. Act on them with click_element / type_text by id; use click_at only for things without a box.\n${visible}`;
        }
      } else r = await screenshotResult(tab);
      if (!show_user || !r.image) return { ...r, url: tab.url };
      return { ...r, url: tab.url, showUser: true, content: r.content + '\nThis screenshot is shown to the user under your answer.' };
    },
  },
  {
    name: 'click_at',
    kind: 'click',
    browserControl: true,
    needsComputer: true,
    description:
      'Real mouse action at x/y from the latest screenshot of that tab: left_click (default), double_click, triple_click, right_click, hover, or hold (keep it pressed for some seconds: record buttons, long-press menus; never for a check that you are human). Works on anything visible, including canvas and custom widgets. Returns a new screenshot. Set consequential=true for clicks that send, post, pay, buy, delete or submit.',
    parameters: obj(
      {
        tab_id: TAB_ID,
        x: COORD('X'),
        y: COORD('Y'),
        action: { type: 'string', enum: ['left_click', 'double_click', 'triple_click', 'right_click', 'hover', 'hold'] },
        seconds: int('For hold: 1-10 (default 2).'),
        modifiers: str('Keys held during the click, e.g. "ctrl" or "shift" (optional).'),
        consequential: CONSEQUENTIAL,
        ...DIALOG,
      },
      ['x', 'y'],
    ),
    label: (a) => `${{ double_click: 'Double-clicking', triple_click: 'Triple-clicking', right_click: 'Right-clicking', hover: 'Hovering', hold: 'Pressing and holding' }[a.action] || 'Clicking'} at ${a.x}, ${a.y}`,
    async run(args, ctx) {
      const { tab_id, x, y, action = 'left_click', modifiers, consequential, seconds } = args;
      const tab = await controlTab(tab_id, ctx);
      const p = await toPage(tab.id, x, y);
      const d = await pointAt(tab.id, p.x, p.y);
      if (action !== 'hover' && nativeOnly(d)) return { content: nativeOnly(d), isError: true };
      const what = d ? `${d.tag}${d.label ? ` “${d.label}”` : ''}` : `point ${x}, ${y}`;
      let crucial = false;
      if (action !== 'hover') {
        crucial = !!consequential || (!!d && crucialClick(d)) || args.dialog === 'accept';
        const ok = await approve(ctx, `Click ${what} on ${host(tab.url)}${args.dialog === 'accept' ? ' and answer OK to the page’s dialog' : ''}`, crucial);
        if (!ok) return { content: 'The user did not approve this click. Do not retry it; ask them how to proceed.', isError: true };
      }
      const before = await tabIds();
      await armPage(tab.id, 0, dialogPlan(args, crucial));
      const mods = modifiers ? String(modifiers).split('+').reduce((m, k) => m | (MODS[k.trim().toLowerCase()] || 0), 0) : 0;
      if (action === 'hover') await mouse(tab.id, 'mouseMoved', p.x, p.y, { modifiers: mods });
      else {
        await press(tab.id, p.x, p.y, {
          button: action === 'right_click' ? 'right' : 'left', times: { double_click: 2, triple_click: 3 }[action] || 1, modifiers: mods,
          hold: action === 'hold' ? Math.max(1, Math.min(10, seconds || 2)) * 1000 : 0,
        });
      }
      const r = await afterAction(tab, action === 'hover' ? 400 : 900, ctx);
      const events = await pageEvents(tab.id, 0, before, ctx);
      return { ...r, content: `${r.content}${events}`, detail: d?.label || undefined };
    },
  },
  {
    name: 'type_keys',
    kind: 'type',
    browserControl: true,
    needsComputer: true,
    description:
      'Real keyboard input into whatever is focused on a tab (click_at a field first). text types characters; key presses a key or shortcut after the text, e.g. "Enter", "Tab", "Escape", "Backspace", "ctrl+a", "ctrl+shift+k", "F2". Returns a new screenshot. Set consequential=true when the key sends, posts or submits.',
    parameters: obj(
      {
        tab_id: TAB_ID,
        text: str('Text to type (optional).'),
        key: str('Key or shortcut to press after the text (optional).'),
        repeat: int('Times to press the key, 1-50 (default 1).'),
        consequential: CONSEQUENTIAL,
      },
    ),
    label: (a) => (a.text ? `Typing “${String(a.text).slice(0, 40)}”` : `Pressing ${a.key}`),
    async run({ tab_id, text, key, repeat, consequential }, ctx) {
      if (!text && !key) return { content: 'Give text, key, or both.', isError: true };
      const tab = await controlTab(tab_id, ctx);
      if (text) keepTab(ctx, tab);
      if (key) parseCombo(key); // validate before typing anything
      const f = await focusAt(tab.id);
      if (f?.secret) return { content: 'Refused: the focused field looks like a password, one-time code or payment field. Ask the user to fill it in.', isError: true };
      const k = String(key || '').toLowerCase().replace(/\s/g, '');
      const sends = /(^|\+)(enter|return)$/.test(k) && (k !== 'enter' && k !== 'return' ? true : !!f && !f.search && (f.multiline || f.tag === 'input'));
      const crucial = !!consequential || sends;
      const desc = [text ? `Type “${text}”` : '', key ? `press ${key}` : ''].filter(Boolean).join(' and ');
      const ok = await approve(ctx, `${desc}${f?.label ? ` in “${f.label}”` : ''} on ${host(tab.url)}`, crucial);
      if (!ok) return { content: 'The user did not approve this. Do not retry it; ask them how to proceed.', isError: true };
      if (text) await typeInto(tab.id, String(text), f);
      if (key) {
        const times = Math.max(1, Math.min(50, repeat || 1));
        for (let i = 0; i < times; i++) await pressCombo(tab.id, key);
      }
      return afterAction(tab, /enter|return/.test(k) ? 1200 : 400, ctx);
    },
  },
  {
    name: 'scroll_at',
    kind: 'tab',
    browserControl: true,
    needsComputer: true,
    description: 'Scroll with the mouse wheel at x/y (scrolls whatever is under the pointer: the page, a list, a map). Returns a new screenshot.',
    parameters: obj(
      { tab_id: TAB_ID, x: COORD('X'), y: COORD('Y'), direction: { type: 'string', enum: ['down', 'up', 'left', 'right'] }, amount: int('Wheel steps, 1-20 (default 5).') },
      ['x', 'y', 'direction'],
    ),
    label: (a) => `Scrolling ${a.direction}`,
    async run({ tab_id, x, y, direction, amount }, ctx) {
      const tab = await controlTab(tab_id, ctx);
      const p = await toPage(tab.id, x, y);
      const px = Math.max(1, Math.min(20, amount || 5)) * 100;
      const dx = direction === 'right' ? px : direction === 'left' ? -px : 0;
      const dy = direction === 'down' ? px : direction === 'up' ? -px : 0;
      await mouse(tab.id, 'mouseMoved', p.x, p.y);
      await mouse(tab.id, 'mouseWheel', p.x, p.y, { deltaX: dx, deltaY: dy });
      return afterAction(tab, 600, ctx);
    },
  },
  {
    name: 'drag',
    kind: 'click',
    browserControl: true,
    needsComputer: true,
    description: 'Drag with the mouse from one point to another (sliders, maps, drawing, moving cards between lists). Give each end as screenshot coordinates or as an element id (from_id / to_id, e.g. a draggable card and the column to drop it in). Returns a new screenshot: check the result.',
    parameters: obj({
      tab_id: TAB_ID,
      from_id: str('Element id to drag (instead of from_x/from_y).'), to_id: str('Element id to drop onto (instead of to_x/to_y).'),
      from_x: COORD('Start X'), from_y: COORD('Start Y'), to_x: COORD('End X'), to_y: COORD('End Y'),
    }),
    label: (a) => (a.to_id ? `Dragging onto element ${a.to_id}` : `Dragging to ${a.to_x}, ${a.to_y}`),
    async run({ tab_id, from_id, to_id, from_x, from_y, to_x, to_y }, ctx) {
      const tab = await controlTab(tab_id, ctx);
      const end = async (id, x, y, which) => {
        if (id != null && id !== '') {
          const el = parseEl(id);
          const c = await injectAt(tab.id, el.frameId, centerOfId, [el.local, which === 'start']).then((p) => p && fromFrame(tab.id, el.frameId, p));
          if (!c) throw new Error(`No element ${id} on the page. Call get_page_elements or screenshot labels=true again.`);
          return c;
        }
        if (x == null || y == null) throw new Error(`Give ${which === 'start' ? 'from_id or from_x/from_y' : 'to_id or to_x/to_y'}.`);
        return toPage(tab.id, x, y);
      };
      const a = await end(from_id, from_x, from_y, 'start');
      const b = await end(to_id, to_x, to_y, 'end');
      await mouse(tab.id, 'mouseMoved', a.x, a.y);
      await mouse(tab.id, 'mousePressed', a.x, a.y, { button: 'left', buttons: 1, clickCount: 1 });
      const steps = 12;
      for (let i = 1; i <= steps; i++) {
        await mouse(tab.id, 'mouseMoved', a.x + ((b.x - a.x) * i) / steps, a.y + ((b.y - a.y) * i) / steps, { button: 'left', buttons: 1 });
        await sleep(16);
      }
      await mouse(tab.id, 'mouseReleased', b.x, b.y, { button: 'left', buttons: 0, clickCount: 1 });
      return afterAction(tab, 600, ctx);
    },
  },
  {
    name: 'computer_batch',
    kind: 'click',
    browserControl: true,
    needsComputer: true,
    description:
      'Several real mouse and keyboard steps on one tab in a row, with one screenshot at the end instead of one per step. Use it when you already know where everything is: draw a shape and label it (drag, double_click, type, key Escape), click a few spots on a canvas, fill a field by coordinates. Coordinates are in the latest screenshot (they must still be right after the earlier steps). Stops at the first failure. Use single tools when you need to see the result of a step before the next.',
    parameters: obj(
      {
        tab_id: TAB_ID,
        steps: {
          type: 'array',
          description: 'Steps in order (up to 25).',
          items: obj(
            {
              action: { type: 'string', enum: ['click', 'double_click', 'right_click', 'hover', 'drag', 'type', 'key', 'scroll', 'wait'] },
              x: COORD('X (click, double_click, right_click, hover, scroll; drag start)'),
              y: COORD('Y (click, double_click, right_click, hover, scroll; drag start)'),
              to_x: COORD('Drag end X'),
              to_y: COORD('Drag end Y'),
              text: str('For type: text typed into whatever is focused.'),
              key: str('For key: a key or shortcut, e.g. "Enter", "Escape", "ctrl+a", "Delete".'),
              repeat: int('For key: times to press it, 1-50.'),
              direction: { type: 'string', enum: ['down', 'up', 'left', 'right'], description: 'For scroll.' },
              modifiers: str('For clicks and drags: keys held, e.g. "shift" (optional).'),
              seconds: int('For wait: 1-5.'),
            },
            ['action'],
          ),
        },
        consequential: CONSEQUENTIAL,
        ...DIALOG,
      },
      ['steps'],
    ),
    label: (a) => `Running ${(a.steps || []).length} mouse and keyboard steps`,
    async run(args, ctx) {
      const { tab_id, steps: raw, consequential } = args;
      const steps = (Array.isArray(raw) ? raw : []).slice(0, 25);
      if (!steps.length) return { content: 'No steps given.', isError: true };
      const tab = await controlTab(tab_id, ctx);
      if (steps.some((s) => s?.action === 'type')) keepTab(ctx, tab);
      for (const s of steps) if (s.action === 'key') parseCombo(s.key || ''); // validate keys first
      if (consequential && !(await approve(ctx, `Run ${steps.length} mouse and keyboard steps on ${host(tab.url)}`, true))) return { content: DECLINED, isError: true };
      const before = await tabIds();
      await armPage(tab.id, 0, dialogPlan(args, !!consequential));
      const mods = (m) => (m ? String(m).split('+').reduce((v, k) => v | (MODS[k.trim().toLowerCase()] || 0), 0) : 0);
      const log = [];
      for (let i = 0; i < steps.length; i++) {
        const s = steps[i];
        await ctx.gate?.();
        if (ctx.signal?.aborted) throw new DOMException('Aborted', 'AbortError');
        const n = `${i + 1}.`;
        try {
          if (['click', 'double_click', 'right_click', 'hover'].includes(s.action)) {
            const p = await toPage(tab.id, s.x, s.y);
            const d = await pointAt(tab.id, p.x, p.y);
            if (s.action !== 'hover' && nativeOnly(d)) throw new Error(nativeOnly(d));
            const what = d ? `${d.tag}${d.label ? ` “${d.label}”` : ''}` : `point ${s.x}, ${s.y}`;
            if (s.action !== 'hover' && !consequential && d && crucialClick(d) && !(await approve(ctx, `Click ${what} on ${host(tab.url)}`, true))) {
              log.push(`${n} click on ${what}: not approved by the user. Stopped.`);
              break;
            }
            const m = mods(s.modifiers);
            if (s.action === 'hover') await mouse(tab.id, 'mouseMoved', p.x, p.y, { modifiers: m });
            else await press(tab.id, p.x, p.y, { button: s.action === 'right_click' ? 'right' : 'left', times: s.action === 'double_click' ? 2 : 1, modifiers: m });
            log.push(`${n} ${s.action.replace('_', '-')} at ${s.x}, ${s.y}${d?.label ? ` (${what})` : ''}`);
            await sleep(s.action === 'hover' ? 250 : 350);
          } else if (s.action === 'drag') {
            const a = await toPage(tab.id, s.x, s.y);
            const b = await toPage(tab.id, s.to_x, s.to_y);
            const m = mods(s.modifiers);
            await mouse(tab.id, 'mouseMoved', a.x, a.y, { modifiers: m });
            await mouse(tab.id, 'mousePressed', a.x, a.y, { button: 'left', buttons: 1, clickCount: 1, modifiers: m });
            for (let k = 1; k <= 10; k++) {
              await mouse(tab.id, 'mouseMoved', a.x + ((b.x - a.x) * k) / 10, a.y + ((b.y - a.y) * k) / 10, { button: 'left', buttons: 1, modifiers: m });
              await sleep(16);
            }
            await mouse(tab.id, 'mouseReleased', b.x, b.y, { button: 'left', buttons: 0, clickCount: 1, modifiers: m });
            log.push(`${n} dragged ${s.x}, ${s.y} → ${s.to_x}, ${s.to_y}`);
            await sleep(300);
          } else if (s.action === 'type' || s.action === 'key') {
            const f = await focusAt(tab.id);
            if (f?.secret) throw new Error('the focused field looks like a password, one-time code or payment field; ask the user to fill it in');
            if (s.action === 'type') {
              if (!s.text) throw new Error('needs text');
              await typeInto(tab.id, String(s.text), f);
              log.push(`${n} typed “${String(s.text).slice(0, 60)}”${f?.label ? ` in “${f.label}”` : ''}`);
              await sleep(150);
            } else {
              const k = String(s.key).toLowerCase().replace(/\s/g, '');
              const sends = /(^|\+)(enter|return)$/.test(k) && (k !== 'enter' && k !== 'return' ? true : !!f && !f.search && (f.multiline || f.tag === 'input'));
              if (sends && !consequential && !(await approve(ctx, `Press ${s.key}${f?.label ? ` in “${f.label}”` : ''} on ${host(tab.url)}`, true))) {
                log.push(`${n} ${s.key}: not approved by the user. Stopped.`);
                break;
              }
              const times = Math.max(1, Math.min(50, s.repeat || 1));
              for (let r = 0; r < times; r++) await pressCombo(tab.id, s.key);
              log.push(`${n} pressed ${s.key}${times > 1 ? ` ×${times}` : ''}`);
              await sleep(/enter|return/.test(k) ? 800 : 150);
            }
          } else if (s.action === 'scroll') {
            const p = await toPage(tab.id, s.x, s.y);
            const dir = s.direction || 'down';
            await mouse(tab.id, 'mouseMoved', p.x, p.y);
            await mouse(tab.id, 'mouseWheel', p.x, p.y, { deltaX: dir === 'right' ? 500 : dir === 'left' ? -500 : 0, deltaY: dir === 'down' ? 500 : dir === 'up' ? -500 : 0 });
            log.push(`${n} scrolled ${dir} at ${s.x}, ${s.y}`);
            await sleep(400);
          } else if (s.action === 'wait') {
            const sec = Math.max(1, Math.min(5, s.seconds || 1));
            await sleep(sec * 1000);
            log.push(`${n} waited ${sec}s`);
          } else throw new Error(`unknown action "${s.action}"`);
        } catch (e) {
          if (e.name === 'AbortError') throw e;
          log.push(`${n} ${s.action} failed: ${e.message}. Stopped here; later steps did not run.`);
          break;
        }
      }
      const r = await afterAction(tab, 500, ctx, `${log.join('\n')}\n\n`);
      const events = await pageEvents(tab.id, 0, before, ctx);
      const failed = /failed:|not approved/.test(log[log.length - 1] || '');
      return { ...r, content: `${r.content}${events}`, isError: failed, detail: `${log.length}/${steps.length} steps` };
    },
  },
  {
    name: 'request_approval',
    kind: 'approval',
    description: 'Ask the user to approve a specific action before you do it (for anything risky or that you are unsure they want). Returns approved or declined.',
    parameters: obj({ action: str('What you are about to do, in one sentence.') }, ['action']),
    label: (a) => `Asking: ${String(a.action || '').slice(0, 80)}`,
    async run({ action }, ctx) {
      const ok = await ctx.confirm(String(action || 'Continue?'));
      if (ok && ctx.run) ctx.run.askedApproval = { text: String(action || '').toLowerCase(), at: Date.now() };
      return { content: ok ? 'Approved by the user.' : 'Declined by the user. Do not do it; ask how to proceed.', detail: ok ? 'Approved' : 'Declined' };
    },
  },
  {
    name: 'search_history',
    parallel: true,
    kind: 'search',
    needsHistory: true,
    description: "Search the user's browsing history (titles and URLs) to find pages they visited before. The best matches come first; a page needs only some of the words.",
    parameters: obj({ query: str('Words the title or address may have, brands and synonyms too (empty = most recent).'), days: int('How far back, in days (default 90).'), max_results: int('1-50 (default 20).') }),
    label: (a) => (a.query ? `Searching history for “${a.query}”` : 'Looking at recent history'),
    async run({ query, days, max_results }) {
      if (!chrome.history) return { content: 'Browsing history access is turned off.', isError: true };
      // The browser's own search wants every word, spelled the same ("chipá" misses "chipa"), so it only
      // gives the list and the matching is done here.
      const back = Math.max(1, Math.min(365, days || 90));
      const items = await chrome.history.search({ text: '', startTime: Date.now() - back * 86400000, maxResults: 100000 });
      const seen = new Set(); // one page opened with different address parameters is one result
      const pages = items.filter((i) => isWebUrl(i.url)).sort((a, b) => b.lastVisitTime - a.lastVisitTime).filter((i) => {
        const key = `${i.title || i.url}|${i.url.replace(/[?#].*$/, '')}`;
        return !seen.has(key) && seen.add(key);
      });
      const address = (u) => { try { return decodeURIComponent(u); } catch { return u; } };
      const list = rank(pages, query, (i) => `${i.title || ''} ${address(i.url)}`).slice(0, Math.max(1, Math.min(50, max_results || 20)));
      return {
        content: list.map((i) => `${new Date(i.lastVisitTime).toLocaleString()} | ${i.title || '(no title)'} | ${i.url}`).join('\n')
          || `Nothing found in the last ${back} days. Try other words (a brand, a synonym, the other language the user writes in), or an empty query for the latest pages.`,
        detail: `${list.length} pages`,
      };
    },
  },
  {
    name: 'save_memory',
    kind: 'memory',
    needsMemory: true,
    description:
      'Remember a lasting fact for future chats (stored on this device; the user can see and edit it): about the user (preferences, name, location, projects, how they like you to work), or with site, about how one website works. Not what happened in a task. Never store secrets.',
    parameters: obj({
      text: str('One short, self-contained sentence.'),
      site: str('For how one website or internal system works (what a code or status means, where something is, how a task is done there): its host, e.g. "erp.acme.com". The note then comes up whenever you work on that site (optional).'),
      replaces: str('Id of a saved memory this one updates, corrects or contradicts: it is replaced instead of keeping both (optional).'),
    }, ['text']),
    label: (a) => `Remembering: ${String(a.text || '').slice(0, 60)}`,
    async run({ text, site, replaces }, ctx) {
      text = String(text || '').trim().slice(0, 500);
      if (!text) return { content: 'Nothing to save.', isError: true };
      const list = await getMemories(ctx.settings);
      site = String(site || '').trim().toLowerCase().replace(/^[a-z]+:\/\//, '').replace(/^www\./, '').replace(/[/:].*$/, '');
      const old = replaces ? list.find((m) => m.id === replaces) : null;
      if (replaces && !old) return { content: `No memory with id ${replaces}; nothing saved. Check the id, or save without replaces.`, isError: true };
      if (!old) {
        if (list.some((m) => m.text.toLowerCase() === text.toLowerCase())) return { content: 'Already remembered.' };
        // Facts saved on Rold's own pile up: one that says nearly the same as a saved one is
        // sent back, so the model updates that one (replaces=) or drops the new one.
        const near = list.find((m) => (m.site || '') === site && similarity(m.text, text) >= 0.6);
        if (near) return { content: `Not saved: memory [${near.id}] already says nearly this: "${near.text}". If the new one adds or corrects something, save it with replaces=${near.id}; otherwise there's nothing to do.` };
      }
      const now = Date.now();
      const m = old
        ? { ...old, text, kind: site ? 'site' : 'core', ...(site ? { site } : { site: undefined }), updated: now }
        : { id: uid('m'), text, kind: site ? 'site' : 'core', ...(site ? { site } : {}), created: now, updated: now };
      if (!m.site) delete m.site;
      await saveMemories(old ? list.map((x) => (x.id === old.id ? m : x)) : [...list, m]);
      if (ctx.memories) {
        const k = ctx.memories.findIndex((x) => x.id === m.id);
        if (k >= 0) ctx.memories[k] = m; else ctx.memories.push(m);
      }
      if (site) ctx.siteNotesSeen?.add(site);
      return { content: `${old ? 'Updated' : 'Saved'} memory ${m.id}${site ? ` for ${site}` : ''}.`, detail: old ? 'Updated' : 'Saved' };
    },
  },
  {
    name: 'forget_memory',
    kind: 'memory',
    needsMemory: true,
    description: 'Delete a memory that is wrong or that the user wants forgotten, by its id.',
    parameters: obj({ id: str('Memory id, e.g. m1abc.') }, ['id']),
    label: () => 'Forgetting a memory',
    async run({ id }, ctx) {
      const list = await getMemories(ctx.settings);
      const left = list.filter((m) => m.id !== id);
      if (left.length === list.length) return { content: `No memory with id ${id}.`, isError: true };
      await saveMemories(left);
      return { content: `Forgot ${id}.` };
    },
  },
  {
    name: 'create_routine',
    kind: 'routine',
    interactive: true,
    description:
      'Schedule a task for later: repeating ("every morning", "check daily", "weekly summary") or once ("remind me at 5", "check back in an hour whether the order shipped"). By default each run starts a new chat; set continue_this_chat=true to wake this chat instead, which suits checking back on the current task. The user must approve.',
    parameters: obj(
      {
        name: str('Short name.'),
        instructions: str('Complete, self-contained instructions for each run (runs do not see this chat).'),
        schedule: { type: 'string', enum: ['interval', 'daily', 'weekdays', 'weekly', 'once'] },
        time: str('Local time HH:MM for daily / weekdays / weekly.'),
        weekday: int('0 = Sunday … 6 = Saturday, for weekly.'),
        interval_minutes: int('For interval (minimum 5).'),
        in_minutes: int('For once: run this many minutes from now.'),
        at: str('For once: local date and time, YYYY-MM-DD HH:MM.'),
        continue_this_chat: { type: 'boolean', description: 'Wake this chat on each run instead of starting a new one.' },
      },
      ['name', 'instructions', 'schedule'],
    ),
    label: (a) => `Scheduling “${a.name}”`,
    async run(a, ctx) {
      const schedule = scheduleFrom(a);
      const heartbeat = !!a.continue_this_chat && !!ctx.chatId;
      const desc = `${describeSchedule(schedule)}${heartbeat ? ', continuing this chat' : ''}`;
      const ok = await ctx.confirm(`Create routine “${a.name}”: ${desc}`);
      if (!ok) return { content: 'The user declined to create this routine.', isError: true };
      const r = {
        id: uid('r'), name: String(a.name).slice(0, 80), instructions: String(a.instructions),
        kind: heartbeat ? 'heartbeat' : 'cron', ...(heartbeat ? { chatId: ctx.chatId } : {}),
        schedule, active: true, created: Date.now(), nextRun: nextRunTime(schedule), runs: [],
      };
      await saveRoutine(r);
      return { content: `Routine created: ${r.name} (${desc}). First run: ${new Date(r.nextRun).toLocaleString()}. The user can manage it from Routines in the sidebar.`, detail: desc };
    },
  },
  {
    name: 'list_routines',
    kind: 'routine',
    parallel: true,
    description: "List the user's scheduled routines: id, schedule, status, next run, last run and instructions.",
    parameters: obj({}),
    label: () => 'Looking at routines',
    async run() {
      const all = Object.values(await getRoutines()).sort((a, b) => (b.created || 0) - (a.created || 0));
      if (!all.length) return { content: 'There are no routines.' };
      return {
        content: all.map((r) => {
          const last = r.runs?.[0];
          return `${r.id} | ${r.name} | ${describeSchedule(r.schedule)} | ${r.active ? 'active' : 'paused'} | ${r.kind === 'heartbeat' ? 'continues a chat' : 'new chat each run'}` +
            ` | next: ${r.active && r.nextRun ? new Date(r.nextRun).toLocaleString() : 'none'} | last run: ${last ? `${new Date(last.ts).toLocaleString()} (${last.status}${last.note ? `: ${last.note}` : ''})` : 'never'}` +
            `\n   Instructions: ${String(r.instructions).slice(0, 300)}`;
        }).join('\n'),
        detail: `${all.length} routines`,
      };
    },
  },
  {
    name: 'update_routine',
    kind: 'routine',
    description:
      'Change a routine by id (from list_routines): pause, resume, run_now, delete, or edit its name, instructions or schedule. A routine may pause itself once its job is done, for example a check that should stop when the thing it waits for has happened.',
    parameters: obj(
      {
        id: str('Routine id.'),
        action: { type: 'string', enum: ['pause', 'resume', 'run_now', 'delete', 'edit'] },
        name: str('For edit: new name.'),
        instructions: str('For edit: new self-contained instructions.'),
        schedule: { type: 'string', enum: ['interval', 'daily', 'weekdays', 'weekly', 'once'] },
        time: str('Local time HH:MM for daily / weekdays / weekly.'),
        weekday: int('0 = Sunday … 6 = Saturday, for weekly.'),
        interval_minutes: int('For interval (minimum 5).'),
        in_minutes: int('For once: run this many minutes from now.'),
        at: str('For once: local date and time, YYYY-MM-DD HH:MM.'),
      },
      ['id', 'action'],
    ),
    label: (a) => `${{ pause: 'Pausing', resume: 'Resuming', run_now: 'Running', delete: 'Deleting', edit: 'Editing' }[a.action] || 'Updating'} a routine`,
    async run(a, ctx) {
      const all = await getRoutines();
      const r = all[a.id];
      if (!r) return { content: `No routine with id ${a.id}. Use list_routines.`, isError: true };
      if (a.action === 'pause' || a.action === 'resume') {
        r.active = a.action === 'resume';
        if (r.active) r.nextRun = nextRunTime(r.schedule);
        await saveRoutine(r);
        return { content: `Routine “${r.name}” is ${r.active ? `active again. Next run: ${new Date(r.nextRun).toLocaleString()}` : 'paused'}.` };
      }
      if (a.action === 'run_now') {
        const res = await chrome.runtime.sendMessage({ type: 'runRoutine', id: r.id }).catch((e) => ({ ok: false, error: e.message }));
        return res?.ok ? { content: `Started a run of “${r.name}” in the background.` } : { content: `Could not start it: ${res?.error || 'unknown error'}.`, isError: true };
      }
      if (a.action === 'delete') {
        if (!(await ctx.confirm(`Delete routine “${r.name}”`))) return { content: 'The user did not approve deleting it.', isError: true };
        await deleteRoutine(r.id);
        return { content: `Deleted routine “${r.name}”.` };
      }
      const next = { ...r };
      if (a.name) next.name = String(a.name).slice(0, 80);
      if (a.instructions) next.instructions = String(a.instructions);
      if (a.schedule) next.schedule = scheduleFrom(a);
      const desc = describeSchedule(next.schedule);
      if (!(await ctx.confirm(`Change routine “${r.name}”: ${next.name !== r.name ? `rename to “${next.name}”, ` : ''}${a.instructions ? 'new instructions, ' : ''}${desc}`))) {
        return { content: 'The user did not approve the change.', isError: true };
      }
      next.nextRun = nextRunTime(next.schedule);
      await saveRoutine(next);
      return { content: `Updated “${next.name}” (${desc}). Next run: ${new Date(next.nextRun).toLocaleString()}.` };
    },
  },
  {
    name: 'read_skill',
    kind: 'read',
    parallel: true,
    description: 'Load a site guide by name (see "Site guides" in your instructions): direct URLs, search operators, how the site behaves, and what counts as consequential there. Guides also load by themselves the first time you visit a matching site.',
    parameters: obj({ name: str('Guide name, e.g. gmail.') }, ['name']),
    label: (a) => `Reading the ${a.name} guide`,
    async run({ name }, ctx) {
      const s = getSkill(name);
      if (!s) return { content: `No guide named "${name}". Available: ${SKILLS.map((x) => x.name).join(', ')}.`, isError: true };
      ctx.skillsSeen?.add(s.name);
      return { content: skillText(s), detail: s.title };
    },
  },
  {
    name: 'update_todos',
    kind: 'todo',
    silent: true,
    description:
      'Show the user a checklist for a multi-step task that needs tracking. Skip it for lookups, simple comparisons and follow-ups. Send the whole list with each item\'s status. Mark in_progress when you start, done when verified, or blocked with the reason.',
    parameters: obj(
      {
        todos: {
          type: 'array',
          items: obj({ text: str('The step, short.'), status: { type: 'string', enum: ['pending', 'in_progress', 'done', 'blocked'] } }, ['text', 'status']),
        },
      },
      ['todos'],
    ),
    label: () => 'Updating the checklist',
    async run({ todos }) {
      const list = (Array.isArray(todos) ? todos : []).slice(0, 25)
        .map((t) => ({ text: String(t?.text || '').slice(0, 200), status: ['pending', 'in_progress', 'done', 'blocked'].includes(t?.status) ? t.status : 'pending' }))
        .filter((t) => t.text);
      const done = list.filter((t) => t.status === 'done').length;
      return { content: `Checklist updated (${done}/${list.length} done).`, todos: list };
    },
  },
  {
    name: 'ask_user',
    kind: 'ask',
    interactive: true,
    description:
      'Ask the user a question and wait for the answer. Only for decisions you truly cannot make yourself: a real choice between options with different outcomes, or details only they know. Ask everything you need in one question, offer short options when you can with your recommendation first, and never ask for a permission you already have or to confirm what they already said.',
    parameters: obj(
      {
        question: str('The question, self-contained.'),
        options: { type: 'array', items: { type: 'string' }, description: 'Up to 6 short answers to pick from, recommended first (optional).' },
        allow_text: { type: 'boolean', description: 'Let the user type their own answer (default true).' },
      },
      ['question'],
    ),
    label: (a) => `Asking: ${String(a.question || '').slice(0, 80)}`,
    async run({ question, options, allow_text }, ctx) {
      if (!ctx.ask) return { content: 'No one can answer right now. Pick the most sensible option, say what you assumed, and continue.' };
      const ans = await ctx.ask({
        question: String(question || ''),
        options: (Array.isArray(options) ? options : []).map((o) => String(o).slice(0, 120)).filter(Boolean).slice(0, 6),
        allowText: allow_text !== false,
      });
      if (ans == null || ans === '') return { content: 'The user skipped the question. Continue with the most sensible default and say what you assumed.', detail: 'Skipped' };
      return { content: `The user answered: ${ans}`, detail: String(ans).slice(0, 120) };
    },
  },
  {
    name: 'delegate',
    kind: 'delegate',
    noSub: true,
    description:
      'Send independent research jobs to helper agents that work at the same time (up to 4). Each helper can search the web, read pages and read tabs, but cannot click, type or see this chat. Give each a complete brief: what to find, where to look if you know, and exactly what to return (with source links). Use it to compare several options, check many sources, or research separate topics in parallel. Their reports come back together.',
    parameters: obj({ tasks: { type: 'array', items: { type: 'string' }, description: '1-4 self-contained briefs.' } }, ['tasks']),
    label: (a) => { const n = (a.tasks || []).length; return `Sending ${n} helper${n === 1 ? '' : 's'} to research`; },
    async run({ tasks }, ctx) {
      const list = (Array.isArray(tasks) ? tasks : []).map((t) => String(t || '').trim()).filter(Boolean).slice(0, 4);
      if (!list.length) return { content: 'Give at least one task.', isError: true };
      if (!ctx.delegate) return { content: 'Helpers are not available here. Do the research yourself.', isError: true };
      const out = await ctx.delegate(list);
      return { content: out.map((r, i) => `## Helper ${i + 1}: ${list[i].slice(0, 120)}\n${r}`).join('\n\n'), detail: `${list.length} reports` };
    },
  },
  {
    name: 'save_file',
    kind: 'file',
    available: () => !!chrome.downloads,
    description:
      "Save content you produced as a file in the user's Downloads folder (in a Rold subfolder): CSV for spreadsheets, Markdown, JSON, HTML, TXT, ICS calendar files, and so on. Use it when the user wants a file or an export, or the output is too long to read in chat. Save once, after you have read the data: values must come from the pages you read, never from memory.",
    parameters: obj({ filename: str('File name with extension, e.g. prices.csv.'), content: str('The full file content.') }, ['filename', 'content']),
    label: (a) => `Saving ${String(a.filename || 'a file').slice(0, 60)}`,
    async run({ filename, content }) {
      const name = String(filename || 'rold.txt').replace(/[\\/:*?"<>|\u0000-\u001f]+/g, '-').replace(/^\.+/, '').slice(0, 120) || 'rold.txt';
      const ext = (name.match(/\.([a-z0-9]+)$/i)?.[1] || 'txt').toLowerCase();
      const mime = MIME[ext] || 'text/plain';
      const text = String(content ?? '');
      const before = savedFiles.get(name);
      if (before === text) return { content: `Already saved as Downloads/Rold/${name} with this exact content. Do not save it again.`, detail: name };
      const blob = new Blob([ext === 'csv' ? '﻿' + text : text], { type: `${mime};charset=utf-8` });
      const url = URL.createObjectURL(blob);
      try {
        const id = await chrome.downloads.download({ url, filename: `Rold/${name}`, conflictAction: before === undefined ? 'uniquify' : 'overwrite', saveAs: false });
        savedFiles.set(name, text);
        return { content: `Saved as Downloads/Rold/${name} (${blob.size.toLocaleString()} bytes, download id ${id}). Tell the user the file is in their Downloads/Rold folder; do not write a link to it.`, detail: name };
      } finally {
        setTimeout(() => URL.revokeObjectURL(url), 60000);
      }
    },
  },
  {
    name: 'download_url',
    kind: 'file',
    browserControl: true,
    available: () => !!chrome.downloads,
    description: "Download a file from a URL into the user's Downloads folder (a PDF, an image, an export link). Uses the user's browser session.",
    parameters: obj({ url: str('Absolute http(s) URL of the file.'), filename: str('File name to save as (optional).') }, ['url']),
    label: (a) => `Downloading from ${host(a.url)}`,
    async run({ url, filename }, ctx) {
      url = normalizeUrl(url);
      if (!(await approve(ctx, `Download ${url}`, true))) return { content: DECLINED, isError: true };
      const opts = { url, conflictAction: 'uniquify', saveAs: false };
      if (filename) opts.filename = `Rold/${String(filename).replace(/[\\/:*?"<>|]+/g, '-').slice(0, 120)}`;
      const id = await chrome.downloads.download(opts);
      return { content: `Download started (id ${id}). It goes to the Downloads folder.`, detail: host(url) };
    },
  },
  {
    name: 'search_bookmarks',
    kind: 'search',
    parallel: true,
    needsExtra: 'bookmarks',
    available: () => !!chrome.bookmarks,
    description: "Search the user's bookmarks by words in the title or URL. With no query, lists the most recently added ones.",
    parameters: obj({ query: str('Words to look for (optional).'), max_results: int('1-50 (default 25).') }),
    label: (a) => (a.query ? `Searching bookmarks for “${a.query}”` : 'Looking at recent bookmarks'),
    async run({ query, max_results }) {
      const n = Math.max(1, Math.min(50, max_results || 25));
      const items = query ? await chrome.bookmarks.search(String(query)) : await chrome.bookmarks.getRecent(n);
      const list = items.filter((b) => b.url).slice(0, n);
      return {
        content: list.map((b) => `${b.title || '(no title)'} | ${b.url}${b.dateAdded ? ` | added ${new Date(b.dateAdded).toLocaleDateString()}` : ''}`).join('\n') || 'No bookmarks found.',
        detail: `${list.length} bookmarks`,
      };
    },
  },
  {
    name: 'add_bookmark',
    kind: 'memory',
    browserControl: true,
    needsExtra: 'bookmarks',
    available: () => !!chrome.bookmarks,
    description: 'Bookmark a page for the user. It goes into a "Rold" folder under Other bookmarks unless you name another folder.',
    parameters: obj({ url: str('Page URL.'), title: str('Bookmark title (optional).'), folder: str('Folder name (optional).') }, ['url']),
    label: (a) => `Bookmarking ${host(a.url)}`,
    async run({ url, title, folder }) {
      url = normalizeUrl(url);
      const parentId = await bookmarkFolder(String(folder || 'Rold').slice(0, 80));
      const b = await chrome.bookmarks.create({ parentId, title: String(title || url).slice(0, 200), url });
      return { content: `Bookmarked “${b.title}” in ${folder || 'Rold'}.` };
    },
  },
  {
    name: 'recently_closed',
    kind: 'tab',
    parallel: true,
    needsExtra: 'sessions',
    available: () => !!chrome.sessions,
    description: 'List tabs and windows the user closed recently, newest first. Pass restore with a session id to reopen one.',
    parameters: obj({ restore: str('Session id to reopen (optional).') }),
    label: (a) => (a.restore ? 'Reopening a closed tab' : 'Looking at recently closed tabs'),
    async run({ restore }, ctx) {
      if (restore) {
        if (ctx.permission === 'read') return { content: 'Reopening tabs needs Guard or Full access.', isError: true };
        const s = await chrome.sessions.restore(String(restore));
        const t = s?.tab || s?.window?.tabs?.[0];
        return { content: `Reopened ${s?.window ? `a window with ${s.window.tabs?.length || 0} tabs` : `tab id=${t?.id}: ${t?.title} (${t?.url})`}.` };
      }
      const list = await chrome.sessions.getRecentlyClosed({ maxResults: 25 });
      const when = (s) => new Date((s.lastModified || 0) * 1000).toLocaleString();
      return {
        content: list.map((s) => s.tab
          ? `tab ${s.tab.sessionId} | ${when(s)} | ${s.tab.title} | ${s.tab.url}`
          : `window ${s.window?.sessionId} | ${when(s)} | ${s.window?.tabs?.length || 0} tabs: ${(s.window?.tabs || []).slice(0, 4).map((t) => t.title).join('; ')}`).join('\n') || 'Nothing was closed recently.',
        detail: `${list.length} items`,
      };
    },
  },
  {
    name: 'search_memory',
    kind: 'memory',
    needsMemory: true,
    parallel: true,
    description: 'Search everything you remember about the user and past tasks. Your instructions only show the most recent memories, so search when something older may be relevant.',
    parameters: obj({ query: str('Words to look for.') }, ['query']),
    label: (a) => `Searching memory for “${a.query}”`,
    async run({ query }, ctx) {
      const list = await getMemories(ctx.settings);
      const hits = rank(list, query, (m) => m.text).slice(0, 25);
      return {
        content: hits.map((m) => `[${m.id}] ${m.text}`).join('\n') || 'Nothing matches.',
        detail: `${hits.length} memories`,
      };
    },
  },
  {
    name: 'search_past_reads',
    kind: 'search',
    needsMemory: true,
    needsReads: true,
    parallel: true,
    description: 'Search pages you read in earlier tasks (title, URL, opening text, date), newest first. Use it when the user refers to something you looked at before.',
    parameters: obj({ query: str('Words to look for (empty = most recent).') }),
    label: (a) => (a.query ? `Searching past reads for “${a.query}”` : 'Looking at recent reads'),
    async run({ query }) {
      const list = (await getReads()).slice().reverse();
      const hits = (query ? rank(list, query, (r) => `${r.title} ${r.url} ${r.excerpt}`) : list).slice(0, 20);
      return {
        content: hits.map((r) => `${new Date(r.ts).toLocaleString()} | ${r.title || '(no title)'} | ${r.url}\n   ${r.excerpt.slice(0, 240)}`).join('\n') || 'Nothing matches.',
        detail: `${hits.length} pages`,
      };
    },
  },
  {
    name: 'search_chats',
    kind: 'chats',
    needsChats: true,
    noSub: true,
    parallel: true,
    description: "Search the user's earlier chats with Rold, whichever model or provider answered them: titles, what the user wrote and what was answered. Use it when they refer to something from before. Returns the best matches with passages, dates and links.",
    parameters: obj({ query: str('Words the chat would contain: the subject, brands, places, with synonyms and in each language the user writes in ("notebook laptop 32GB"). Empty = the latest chats.') }),
    label: (a) => (a.query ? `Searching your chats for “${a.query}”` : 'Looking at your latest chats'),
    async run({ query }, ctx) {
      const r = searchText(await getChats(), query, ctx.chatId);
      return { content: r.content, detail: r.count ? `${r.count} chat${r.count === 1 ? '' : 's'}` : 'No match' };
    },
  },
  {
    name: 'read_chat',
    kind: 'chats',
    needsChats: true,
    noSub: true,
    parallel: true,
    description: 'Read one earlier chat in full, by the chat_id search_chats gives.',
    parameters: obj({ chat_id: str('The chat_id.'), part: int('For a long chat, which part (default 1).') }, ['chat_id']),
    label: () => 'Reading an earlier chat',
    async run({ chat_id, part }) {
      const chat = (await getChats())[String(chat_id || '').replace(/^#?chat=/, '').trim()];
      if (!chat) return { content: 'There is no chat with that id. Use search_chats to find it.', isError: true };
      return { content: chatText(chat, part), detail: chat.title || '' };
    },
  },
];

export function selectTools({ permission, memory, history, headless, computer, vision = computer, sub = false, extras = {}, reads = true, chats = false }) {
  return TOOLS.filter((t) =>
    !(t.available && !t.available()) &&
    !(t.noSub && sub) &&
    !(t.needsComputer && !computer) &&
    !(t.needsVision && !vision) &&
    !(t.browserControl && permission === 'read') &&
    !(t.needsMemory && !memory) &&
    !(t.needsHistory && !history) &&
    !(t.needsExtra && !extras?.[t.needsExtra]) && // optional permissions the user turned on in Settings
    !(t.needsReads && !reads) &&
    !(t.needsChats && !chats) &&
    !(t.interactive && headless));
}

export { clearPoint };
