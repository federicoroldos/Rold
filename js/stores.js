// Stores: the products of a results page, with each price in its own currency. storeListings is for Mercado
// Libre, shopListings for any other store; both run inside the page.

import { TAB_FIRST } from './reading.js';
import { hostOf, inject, host } from './tabs.js';
import { PRICE_RE, MONEY } from './money.js';

// A store's results page as a list: one line per product with its price in an explicit currency
// (Mercado Libre shows "$" for the local currency and "US$" for dollars, which the page's flat
// text easily mixes up), condition, seller, shipping and a clean link, plus the page's own filter
// links (RAM, price range, condition…) to narrow the search exactly. Mercado Libre only for now.
export async function withListings(tabId, page) {
  if (!page || page.error || page.pdf) return page;
  if (!TAB_FIRST.test(hostOf(page.url || ''))) {
    if (!page.imageLabels && !PRICE_RE.test(page.text || '')) return page;
    let found = null;
    try { found = await inject(tabId, shopListings, [null, '', MONEY]); } catch {}
    return withShop(page, found);
  }
  let data = null;
  try { data = await inject(tabId, storeListings, [MONEY]); } catch {}
  if (!data) return page;
  if (data.kind === 'product') return { ...page, text: `${data.text}\n\n${page.text}` };
  if (!data.items?.length) return page;
  return { ...page, text: listingsText(data, page.url), listings: data.items.length };
}

// What shopListings found, put into a page's text. A results page becomes the product list (the
// rest of it is menus, filters and ads); a product page keeps its text under a short summary; a
// page where products are only part of it (a home page with a few offers) keeps its text too.
export function withShop(page, data) {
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

function listingsText(d, url) {
  const local = MONEY.local[hostOf(url).split('.').pop()] || 'local currency';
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
function storeListings(moneyArg) {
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
  const local = moneyArg.local[location.hostname.split('.').pop()] || 'local currency';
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
export function shopListings(docArg, pageUrl, moneyArg) {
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
  const LOCAL = moneyArg.local;
  const CUR = 'US\\$|U\\$S|U\\$D|\\$U|R\\$|AR\\$|MX\\$|CA\\$|AU\\$|C\\$|A\\$|' + moneyArg.codes + '|CAD|AUD|€|£|\\$';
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
