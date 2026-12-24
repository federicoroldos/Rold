// Web search: Exa, with DuckDuckGo and Bing for the user's region, and what a dollar is worth today.

import { sleep, openAgentTab, waitForTab, inject } from './tabs.js';
import { searchRegion, userPlace } from './place.js';
import { plain } from './text.js';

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
// Web search: Exa, with DuckDuckGo alongside it for the user's region. Without Exa:
// DuckDuckGo HTML → Bing HTML → Bing in a background tab.

// How much one unit of `from` is in `to` today, for the sweep. Without an answer in time prices stay as they are.
let ratesSeen = {};
export async function rateFor(from, to) {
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
export const EXA_OUT = 'Exa free searches used up for now';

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
export const exaKeyOff = (key) => !!key && key === exaBadKey && Date.now() < exaBadUntil;
export async function searchExa(query, limit, signal, key = '', max = EXA_TEXT) {
  if (exaKeyOff(key)) key = '';
  for (let tries = 0; ; tries++) {
    if (!key && Date.now() < exaRestUntil) throw new Error(exaRestUntil - Date.now() > 60000 ? EXA_OUT : 'Exa refused recent searches; resting');
    if (!key) await exaSlot();
    if (signal?.aborted) throw new DOMException('Stopped', 'AbortError');
    const time = AbortSignal.timeout(EXA_TIMEOUT);
    let limited = false;
    try {
      const res = await fetch(EXA_URL, {
        method: 'POST',
        credentials: 'omit',
        signal: signal ? AbortSignal.any([signal, time]) : time,
        headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', ...(key ? { 'x-api-key': key } : {}) },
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

export const sameUrl = (u) => { try { const x = new URL(u); return x.host.replace(/^www\./, '') + x.pathname.replace(/\/+$/, '') + x.search; } catch { return u; } };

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

export async function searchDdg(query, limit, signal) {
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

export async function searchBing(query, limit, signal) {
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
const queryWords = (query) => plain(query).replace(/\b(site|intitle|inurl):\S+/g, ' ')
  .split(/[^a-z0-9]+/).filter((w) => w.length > 2 && !SEARCH_STOP.has(w));
const resultHits = (words, r) => {
  const t = plain(`${r.title} ${r.url} ${r.snippet}`);
  return words.filter((w) => t.includes(w)).length;
};
export function offTopic(query, results) {
  const words = queryWords(query);
  if (!words.length || results.length < 3) return false;
  return results.filter((r) => resultHits(words, r) > 0).length * 4 < results.length;
}
// For results added next to Exa's: at least half the words of a longer query, so "notebook 32GB RAM
// Uruguay" doesn't bring "Gemini Notebook" along. A short one keeps them all ("dólar hoy": BROU's
// page is titled "Cotizaciones").
export const onTopic = (query) => { const words = queryWords(query); return (r) => words.length < 3 || resultHits(words, r) * 2 >= words.length; };

export async function searchBingTab(query, limit, ctx) {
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

// "Pizzería cerca para cenar hoy" names no place, and Exa doesn't know where the user is: it
// answered with Valencia and Madrid. A question about what's near gets the user's city and country
// (from the time zone) added for Exa; the regional search already knows the country.
const NEAR = /(?:^|[^\p{L}])(?:cerca|near(?:by)?|close to me|a domicilio|delivery|para (?:cenar|almorzar|comer|desayunar)|abiert[oa]s? (?:ahora|hoy)|open (?:now|today|tonight)|en mi (?:zona|barrio|ciudad)|in my (?:area|neighbou?rhood|city))(?![\p{L}])/iu;
const PLACE_GIVEN = /(?:^|[^\p{L}])(?:en|in)\s+(?!mi\b|my\b|la zona\b|casa\b|home\b)\p{L}{3,}/iu;
// The main city of the user's own country (America/Montevideo), when that is the country asked for.
export function homeCity(country, place = userPlace()) {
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
