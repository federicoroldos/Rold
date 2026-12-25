// Every tool the agent has (TOOLS), and which ones a task gets (selectTools). What they are made of is in
// tabs.js, actions.js, reading.js, stores.js, search.js and computer.js.

import { plain, flat } from './text.js';
import {
  pageView, dialogNote, idByLabel, searchy, crucialClick, approve, DECLINED, armPage, dialogPlan, clickAtId, afterPageAction, pageEvents, calendarTip,
  SECRET_FIELD, typeOrPickDate, dateEntryError, crucialKey, SEARCHY, fillField, SCRIPT_ASK,
} from './actions.js';
import {
  normalizeUrl, isBlockedUrl, sleep, host, hostOf, guardUrl, tabText, targetTab, blockedText, isWebUrl, inject, injectAt, isInternalUrl,
  captureInternalTab, openAgentTab, keepTab, waitForTab, settle, parseEl, uid, tabIds, guardTab, withTimeout, fromFrame, HIDDEN,
} from './tabs.js';
import {
  wantsTab, READ_CACHE, ERROR_PAGE, dayTabs, readBarrierResult, cachedRead, wallUrl, botWall, learnWantsTab, keepRead, pdfResult, decodeBody, readPageType,
  readPage, MAX_TEXT, TAB_FIRST, STORE_EMPTY, needsScreenshot, readViaTab, noteRead, screenshotNote, canScreenshot, findInTab, readTabText,
  waitForText, passStopPage, searchPageText, searchResultProgress,
} from './reading.js';
import { isPdfUrl } from './pdf.js';
import { queryWords as subjectWords, has, searchText, chatText } from './chats.js';
import { normalizeSchedule, describeSchedule, nextRunTime } from './routines.js';
import { obj, str, int, TAB_ID, EL_ID, CONSEQUENTIAL, DIALOG, COORD } from './schema.js';
import { searchDdg, offTopic, searchBing, searchExa, nearHere, sameUrl, onTopic, searchBingTab, EXA_OUT, exaKeyOff, homeCity, rateFor } from './search.js';
import { searchRegion } from './place.js';
import { survey } from './survey.js';
import { MONEY, PRICE_RE, STORE_PRICE } from './money.js';
import { withShop, shopListings } from './stores.js';
import { BROWSER_BUILD, BROWSER } from './compat.js';
import { collectList, pointToEl, describeEl, scrollEl, pressKeyEl, runInPage } from './page.js';
import {
  stopped, attachTab, markListeners, wake, cdp, visibleShot, controlTab, closeupResult, markAll, screenshotResult, onlyMarked, toPage, pointAt,
  nativeOnly, modifierBits, mouse, press, afterAction, parseCombo, focusAt, typingSends, typeInto, pressCombo, centerOfId, dragTo,
} from './computer.js';
import { getMemories, saveMemories, saveRoutine, getRoutines, deleteRoutine, getReads, getChats } from './storage.js';
import { getSkill, SKILLS, skillText } from './skills.js';
import { NEWS } from './news.js';

const FETCH_TIMEOUT = 12000; // ms for read_url's direct fetch before it tries a tab

// How much two short texts share their words (0 to 1, Dice coefficient), ignoring case, accents
// and filler words. Used to spot a memory that repeats a saved one.
const FILLER = new Set(['the', 'and', 'for', 'with', 'user', 'users', 'their', 'that', 'this', 'from', 'los', 'las', 'del', 'por', 'para', 'con', 'que', 'una', 'usuario']);
const keyWords = (t) => new Set(plain(t).split(/[^a-z0-9$]+/).filter((w) => w.length > 2 && !FILLER.has(w)));
export function similarity(a, b) {
  const A = keyWords(a);
  const B = keyWords(b);
  if (!A.size || !B.size) return 0;
  let both = 0;
  for (const w of A) if (B.has(w)) both++;
  return (2 * both) / (A.size + B.size);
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
    if (ERROR_PAGE.test(e.message)) return { content: `${did} id=${t.id}, but the page didn't load: the browser shows an error page for ${t.url}. The address may be wrong or the site down.`, url: t.url, isError: true };
    return { content: `${did} id=${t.id}: ${t.title} (${t.url})`, url: t.url };
  }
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
// Files saved earlier: "<chat> <name>" -> { text, file }. The same chat saving the name again replaces its own file
// instead of piling up "x (1).csv" copies; another chat's file of that name is left alone.
const savedFiles = new Map();
// The name the browser gave a download ("x (1).csv" when there was one already), known once it starts.
async function savedAs(id, fallback) {
  for (let i = 0; i < 20; i++) {
    const [d] = await chrome.downloads.search({ id }).catch(() => []);
    const file = String(d?.filename || '').split(/[\\/]/).pop();
    if (file) return file;
    await sleep(50);
  }
  return fallback;
}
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
      if (!results.length) {
        try {
          results = await regional;
          if (offTopic(query, results)) results = [];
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
        // Bot checks, closed stores and region pickers meet every page of a site. The rest can be that one
        // address: a private page asks for a sign-in on a site whose others are public. A second one says it's all of it.
        const walls = (ctx.readBarriers ||= new Map());
        const whole = !/^(?:empty|shell|login|unavailable)$/.test(type)
          || (/^(?:login|unavailable)$/.test(type) && [...walls].some(([u, w]) => w.type === type && u !== url && hostOf(u) === hostKey));
        walls.set(whole ? hostKey : url, { type, tabId });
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
          page = readPage(MAX_TEXT, doc, '', 0, part, MONEY);
          page.url = res.url || url;
          // The file links readPage listed were written as the page wrote them: make them full addresses.
          page.text = page.text.replace(/(Files linked here[^\n]*\n)([^]*)$/, (m, head, list) => head + list.split('\n').map((h) => { try { return new URL(h, page.url).href; } catch { return h; } }).join('\n'));
          // A product the store can't sell now (paused, out of stock) may hide its price from the
          // page text and keep it only in the page's product data.
          const productData = !!doc.querySelector('meta[property="product:price:amount"], meta[property="og:price:amount"]')
            || [...doc.querySelectorAll('script[type="application/ld+json"]')].some((s) => /"price"\s*:/.test(s.textContent || ''));
          if ((PRICE_RE.test(page.text) || page.imageLabels || productData) && !TAB_FIRST.test(hostOf(page.url))) {
            try { page = withShop(page, shopListings(doc, page.url, MONEY)); } catch {} // a page it can't make sense of stays as read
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
      if ((/(^|[^0-9a-z])(404|not found|no encontrad[ao]|no existe)([^0-9a-z]|$)/i.test(page.title || '') && page.text.length < 1500)) {
        return { content: `${url} does not exist: the site shows "${(page.title || 'page not found').slice(0, 80)}". Its content is not an answer. Search for the current address of this page instead of guessing one.`, isError: true };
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
      const tabs = (await chrome.tabs.query({})).filter((t) => !(t.url || '').startsWith(chrome.runtime.getURL('')));
      return {
        content: tabs.map((t) => `id=${t.id}${t.active ? ' (active)' : ''} | ${tabText(t)}`).join('\n') || 'No tabs.',
        detail: `${tabs.length} tabs`,
      };
    },
  },
  {
    name: 'browser_info',
    parallel: true,
    kind: 'read',
    description:
      "Get the installed Rold version, what's new in it, where Rold's release notes and guide are, the browser version, platform and current tab. Use this first for any question about Rold itself, the installed build or the browser. Extensions cannot read browser-internal pages such as the extensions page.",
    parameters: obj({}),
    label: () => 'Checking browser info',
    async run() {
      const m = chrome.runtime.getManifest();
      const browser = BROWSER_BUILD;
      const platform = navigator.userAgentData?.platform || navigator.platform || 'unknown';
      const [active] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
      const home = m.homepage_url;
      const news = NEWS.version !== m.version ? '' :
        `What's new in Rold ${NEWS.from} (the user sees it in Settings > Updates > What's new):\n${NEWS.items.map((i) => `- ${i.text}`).join('\n')}\n` +
        (NEWS.from === m.version ? '' : `Rold ${m.version} is a small update after ${NEWS.from}, and none of the above is new in it. What it changed: ${home}/releases/tag/v${m.version}\n`);
      return {
        content:
          `Installed build: Rold ${m.version} (extension id ${chrome.runtime.id})\n` + news +
          (home ? `Rold's project: ${home} (its guide). Full release notes of every version: ${home}/releases\n` : '') +
          `Browser: ${browser}\nPlatform: ${platform}\n` +
          `Current tab: ${active ? tabText(active) : 'none'}\n\n` +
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
          const page = await inject(tab.id, readPage, [600000, null, selector || '', 0, 0, MONEY]);
          const q = flat(String(find).trim().replace(/^@/, '')).trim();
          const words = q.split(' ').filter((w) => w.length > 1);
          const lines = page.text.split('\n').filter((l) => l.trim());
          const scan = (fits) => {
            const out = [];
            let last = -9;
            lines.forEach((l, i) => {
              if (!fits(flat(l)) || i - last < 3) return;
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
      if ((element_id == null || element_id === '') && args.label) element_id = await idByLabel(tab.id, String(args.label));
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
      if (d.password) return { content: SECRET_FIELD, isError: true };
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
      const crucial = !!consequential || args.dialog === 'accept' || crucialKey(k, d);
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
              const state = await inject(tab.id, searchResultProgress, [MONEY]).catch(() => null);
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
        : crucialKey(s.key === 'Space' ? ' ' : s.key, d);
      // One approval up front for the crucial steps that are already on the page.
      const approved = new Set();
      if (ctx.permission !== 'full') {
        const crucial = [];
        const typed = [];
        const names = []; // what each step presses or fills, for the user to see all of what a yes covers
        const value = (s) => String(s.text ?? '').replace(/\s+/g, ' ').slice(0, 60);
        for (let i = 0; i < steps.length; i++) {
          const s = steps[i];
          names[i] = s.label || s.key || '';
          if (!['click', 'type', 'key'].includes(s.action)) continue;
          let d = null;
          try {
            const el = s.element_id == null || s.element_id === '' ? null : parseEl(s.element_id);
            if (el || s.action === 'key') d = await injectAt(tab.id, el?.frameId || 0, describeEl, [el ? el.local : null]);
          } catch {}
          if (!d) continue;
          if (s.action === 'type' && d.password) return { content: `Refused: step ${i + 1} types into a password, one-time code or payment field. Ask the user to fill it in.`, isError: true };
          if (s.action === 'type') typed.push(`${d.label || d.tag}: ${value(s)}`);
          if (s.action !== 'key') names[i] = d.label || d.tag;
          if (crucialStep(s, d)) {
            crucial.push(`${i + 1}. ${s.action} “${d.label || d.tag}”${s.action === 'click' && d.filled && !typed.length ? ` (sends: ${d.filled})` : ''}`);
            approved.add(i);
          }
        }
        if (crucial.length || consequential) {
          // With consequential a yes covers every step, also the ones whose button isn't on the page yet.
          const all = steps.map((s, i) => crucial.find((c) => c.startsWith(`${i + 1}. `)) || `${i + 1}. ${s.action}${names[i] ? ` “${names[i]}”` : ''}${s.action === 'type' || s.action === 'fill' ? `: ${value(s)}` : s.action === 'navigate' ? ` ${s.url}` : ''}`).filter((_, i) => !['wait', 'scroll'].includes(steps[i].action));
          const ok = await approve(ctx, `Run ${steps.length} actions on ${host(tab.url)}, including:\n${(consequential ? all : crucial).join('\n')}${!consequential && typed.length ? `\nFilling in: ${typed.slice(0, 8).join(' · ')}` : ''}`, true);
          if (!ok) return { content: DECLINED, isError: true };
          if (consequential) steps.forEach((_, i) => approved.add(i));
        }
      }
      await wake(tab, ctx);
      const log = [];
      const left = []; // fields only the user may fill: the others go on, nothing is pressed after them
      for (let i = 0; i < steps.length; i++) {
        const s = steps[i];
        await ctx.gate?.();
        if (ctx.signal?.aborted) throw new DOMException('Aborted', 'AbortError');
        const n = `${i + 1}.`;
        if (left.length && s.action !== 'fill') {
          log.push(`${n} ${s.action}: not done. The user has to fill in ${left.join(', ')} first. Stopped here.`);
          break;
        }
        try {
          if (s.action === 'fill') {
            if (!s.label) throw new Error('fill needs label (the field name) and text (its value)');
            try {
              log.push(`${n} ${await fillField(tab.id, ctx, String(s.label), s.text ?? '', steps.filter((x) => x.action === 'fill').map((x) => String(x.label || '')))}`);
            } catch (e) {
              if (!e.secret) throw e;
              left.push(`“${s.label}”`);
              log.push(`${n} ${s.label}: left as it was. ${e.message}`);
            }
            continue;
          }
          if (s.action === 'click' && (s.element_id == null || s.element_id === '') && s.label) {
            s.element_id = await idByLabel(tab.id, String(s.label));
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
            if ((k === 'Enter' || k === ' ') && !approved.has(i)) {
              const d = await injectAt(tab.id, el?.frameId || 0, describeEl, [el ? el.local : null]);
              if (d && crucialStep(s, d) && !(await approve(ctx, `Press ${s.key} on “${d.label || d.tag}” on ${host(tab.url)}`, true))) {
                log.push(`${n} ${s.key}: not approved by the user. Stopped.`);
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
      const failed = !!left.length || /failed:|not approved/.test(log[log.length - 1] || '');
      return { content: `${log.join('\n')}\n\n${after.text}${calendarTip(after.text)}`, isError: failed, detail: `${log.length}/${steps.length} steps`, url: after.tab.url };
    },
  },
  {
    name: 'run_js',
    kind: 'code',
    browserControl: true,
    description:
      "Run JavaScript inside a tab's page, in the page's own context: full DOM access, the page's variables, and its logged-in session (fetch() sends the site's cookies). Write the body of an async function and return a value (objects come back as JSON, elements as HTML). Best for pulling structured data out of complex pages (tables, long lists, JSON embedded in the page), reading what the element view misses, or calling the site's own JSON endpoints. Set consequential=true if the code sends, posts, buys, deletes or changes anything; never use it to get around an approval.",
    parameters: obj({ tab_id: TAB_ID, code: str('Body of an async function. Use return to send back a result.') }, ['code']),
    label: () => 'Running a script in the page',
    async run({ tab_id, code }, ctx) {
      const tab = await targetTab(tab_id);
      if (!isWebUrl(tab.url)) return { content: "Can't run scripts on browser-internal pages.", isError: true };
      code = String(code || '');
      // A script can do anything the page can, so in Guard the user sees each one, whole, whatever it says it does.
      const ok = await approve(ctx, `${SCRIPT_ASK}${host(tab.url)}:\n${code}`, true);
      if (!ok) return { content: DECLINED, isError: true };
      await guardTab(tab.id); // the tab may have moved on while the user decided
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
          const page = await inject(tab.id, readPage, [MAX_TEXT, null, '', 0, 0, MONEY]);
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
      const mods = modifierBits(modifiers);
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
      const crucial = !!consequential || typingSends(f, text, key);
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
      await dragTo(tab.id, a, b);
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
            const m = modifierBits(s.modifiers);
            if (s.action === 'hover') await mouse(tab.id, 'mouseMoved', p.x, p.y, { modifiers: m });
            else await press(tab.id, p.x, p.y, { button: s.action === 'right_click' ? 'right' : 'left', times: s.action === 'double_click' ? 2 : 1, modifiers: m });
            log.push(`${n} ${s.action.replace('_', '-')} at ${s.x}, ${s.y}${d?.label ? ` (${what})` : ''}`);
            await sleep(s.action === 'hover' ? 250 : 350);
          } else if (s.action === 'drag') {
            const a = await toPage(tab.id, s.x, s.y);
            const b = await toPage(tab.id, s.to_x, s.to_y);
            await dragTo(tab.id, a, b, modifierBits(s.modifiers));
            log.push(`${n} dragged ${s.x}, ${s.y} → ${s.to_x}, ${s.to_y}`);
            await sleep(300);
          } else if (s.action === 'type' || s.action === 'key') {
            const f = await focusAt(tab.id);
            if (f?.secret) throw new Error('the focused field looks like a password, one-time code or payment field; ask the user to fill it in');
            const ask = s.action === 'type' ? `Type “${s.text}”` : `Press ${s.key}`;
            if (!consequential && typingSends(f, s.action === 'type' ? String(s.text || '') : '', s.action === 'key' ? s.key : '')
              && !(await approve(ctx, `${ask}${f?.label ? ` in “${f.label}”` : ''} on ${host(tab.url)}`, true))) {
              log.push(`${n} ${s.action === 'type' ? 'typing' : s.key}: not approved by the user. Stopped.`);
              break;
            }
            if (s.action === 'type') {
              if (!s.text) throw new Error('needs text');
              await typeInto(tab.id, String(s.text), f);
              log.push(`${n} typed “${String(s.text).slice(0, 60)}”${f?.label ? ` in “${f.label}”` : ''}`);
              await sleep(150);
            } else {
              const k = String(s.key).toLowerCase().replace(/\s/g, '');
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
      const found = rank(pages, query, (i) => `${i.title || ''} ${address(i.url)}`);
      const open = found.filter((i) => !isBlockedUrl(i.url));
      const list = open.slice(0, Math.max(1, Math.min(50, max_results || 20)));
      return {
        content: (list.map((i) => `${new Date(i.lastVisitTime).toLocaleString()} | ${i.title || '(no title)'} | ${i.url}`).join('\n')
          || `Nothing found in the last ${back} days. Try other words (a brand, a synonym, the other language the user writes in), or an empty query for the latest pages.`) + (open.length < found.length ? HIDDEN : ''),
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
    async run({ filename, content }, ctx) {
      const name = String(filename || 'rold.txt').replace(/[\\/:*?"<>|\u0000-\u001f]+/g, '-').replace(/^\.+/, '').slice(0, 120) || 'rold.txt';
      const ext = (name.match(/\.([a-z0-9]+)$/i)?.[1] || 'txt').toLowerCase();
      const mime = MIME[ext] || 'text/plain';
      const text = String(content ?? '');
      const key = `${ctx?.chatId || ''} ${name}`;
      const before = savedFiles.get(key);
      if (before?.text === text) return { content: `Already saved as Downloads/Rold/${before.file} with this exact content. Do not save it again.`, detail: before.file };
      const blob = new Blob([ext === 'csv' ? '﻿' + text : text], { type: `${mime};charset=utf-8` });
      const url = URL.createObjectURL(blob);
      try {
        const id = await chrome.downloads.download({ url, filename: `Rold/${before?.file || name}`, conflictAction: before ? 'overwrite' : 'uniquify', saveAs: false });
        const file = before?.file || (await savedAs(id, name));
        savedFiles.set(key, { text, file });
        return { content: `Saved as Downloads/Rold/${file} (${blob.size.toLocaleString()} bytes, download id ${id}). Tell the user the file is in their Downloads/Rold folder; do not write a link to it.`, detail: file };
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
      const saved = items.filter((b) => b.url);
      const open = saved.filter((b) => !isBlockedUrl(b.url));
      const list = open.slice(0, n);
      return {
        content: (list.map((b) => `${b.title || '(no title)'} | ${b.url}${b.dateAdded ? ` | added ${new Date(b.dateAdded).toLocaleDateString()}` : ''}`).join('\n') || 'No bookmarks found.') + (open.length < saved.length ? HIDDEN : ''),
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
        return { content: `Reopened ${s?.window ? `a window with ${s.window.tabs?.length || 0} tabs` : `tab id=${t?.id}: ${t ? tabText(t) : ''}`}.` };
      }
      const list = await chrome.sessions.getRecentlyClosed({ maxResults: 25 });
      const when = (s) => new Date((s.lastModified || 0) * 1000).toLocaleString();
      return {
        content: list.map((s) => s.tab
          ? `tab ${s.tab.sessionId} | ${when(s)} | ${tabText(s.tab)}`
          : `window ${s.window?.sessionId} | ${when(s)} | ${s.window?.tabs?.length || 0} tabs: ${(s.window?.tabs || []).filter((t) => !isBlockedUrl(t.url)).slice(0, 4).map((t) => t.title).join('; ')}`).join('\n') || 'Nothing was closed recently.',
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
      const list = (await getReads()).filter((r) => !isBlockedUrl(r.url)).reverse();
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
