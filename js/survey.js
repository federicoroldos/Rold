// The first sweep of a research request, done by the app instead of the model: every search the model
// asks for runs at once, then each store or site those searches turn up is searched on its own for
// the same thing. One model turn then sees what used to take six or seven, and no store found along
// the way is left unsearched. Results are kept short: one entry per page, only the lines that carry
// the wanted words, a price or stock.

// Sites about products, not selling them, and platforms whose pages are not offers.
// A country's own ending: example.cl, example.es.
const COUNTRY_TLD = /\.(ar|at|be|bo|br|ca|ch|cl|cr|cz|de|dk|do|ec|es|fi|fr|gt|hn|hu|ie|in|it|jp|kr|mx|ni|nl|no|nz|pa|pe|pl|pt|py|ro|se|sv|uk|uy|ve|za)$/;
const NOT_A_SOURCE = /(?:^|\.)(?:youtube|facebook|instagram|tiktok|reddit|wikipedia|pinterest|linkedin|x|twitter|threads|quora|medium|scribd|issuu|google|bing|github|archive|whatsapp|telegram|t)\.(?:com|org|net|me)$/i;
const PRICE = /(?:US\$|U\$S|U\$D|USD|UYU|ARS|EUR|GBP|R\$|\$|€|£)\s*\d[\d.,]*|\d[\d.,]*\s*(?:USD|UYU|ARS|EUR|€|d[oó]lares|dollars|pesos|euros)\b/i;
const STATE = /\b(?:agotad[oa]|sin stock|out of stock|sold out|en stock|in stock|disponible|usad[oa]|used|reacondicionad[oa]|recertificad[oa]|refurbished|renewed|open box|outlet|garant[ií]a|warranty)\b/i;
const plain = (t) => String(t || '').toLowerCase().normalize('NFD').replace(/\p{M}/gu, '').replace(/(\d)\s+(gb|tb|mb|kg|cm|mm|hz|l|w)\b/g, '$1$2')
  .replace(/\b(\d{1,3})[.,](\d{3})(?![\d.,]*\d)/g, '$1$2'); // "12.000 BTU" is written "12000" too

// shop.example.com.uy -> example.com.uy: one store, however many subdomains it uses.
export function siteOf(url) {
  let h;
  try { h = new URL(/^https?:/i.test(url) ? url : `https://${url}`).hostname.toLowerCase().replace(/^www\./, ''); } catch { return ''; }
  const p = h.split('.');
  const two = p.length > 2 && p.at(-1).length === 2 && /^(?:com|co|net|org|gub|gob|gov|edu|ac)$/.test(p.at(-2));
  const base = p.slice(two ? -3 : -2).join('.');
  return /^(?:myshopify|sublimesolutions|mitiendanube|wordpress|blogspot|wixsite)\.com$/.test(base) ? h : base; // many stores under one address
}
// A store of another country (example.com.ar when the offers are wanted in Uruguay).
const abroad = (site, cc) => { const m = /\.(?:com|co)\.([a-z]{2})$/.exec(site) || COUNTRY_TLD.exec(site); return !!(cc && m && m[1] !== cc); };

// The page's lines worth showing. A page listing many products gets more room than a single one.
export function keyLines(text, words = [], title = '') {
  const head = plain(title).slice(0, 40);
  const lines = String(text || '').split('\n').map((l) => l.replace(/^#+\s*/, '').trim()).filter((l) => l && !(head.length > 15 && plain(l).startsWith(head)));
  const has = (l) => STATE.test(l) || words.some((w) => plain(l).includes(w));
  const priced = lines.filter((l) => PRICE.test(l));
  // A list page keeps its order (name, then price); on a product page the price goes first.
  const good = priced.length >= 4 ? lines.filter((l) => PRICE.test(l) || has(l)) : [...priced, ...lines.filter((l) => !PRICE.test(l) && has(l))];
  const max = good.filter((l) => PRICE.test(l)).length >= 4 ? 1000 : 130;
  let out = '';
  for (const l of [...new Set(good)]) {
    if (out.length >= max) break;
    out += `${out ? ' / ' : ''}${l.slice(0, 260)}`;
  }
  return (out || lines.join(' ').slice(0, 200)).slice(0, max);
}

// "1.754,00", "3,274.48", "1.100" and "1100" as numbers.
export function amount(t) {
  let n = String(t).replace(/[^\d.,]/g, '').replace(/[.,]+$/, '');
  const dec = /[.,](\d{1,2})$/.exec(n);
  n = (dec ? n.slice(0, -dec[0].length) : n).replace(/[.,]/g, '');
  return Number(n || 0) + (dec ? Number(dec[1]) / 10 ** dec[1].length : 0);
}
const LOCAL = '(?<![A-Za-z])\\$U?|UYU|ARS|CLP|MXN|COP';
const CURRENCY = { local: LOCAL, USD: 'US\\$|U\\$S|U\\$D|USD', EUR: 'EUR|€', GBP: 'GBP|£', BRL: 'R\\$|BRL' };
// The lowest price a page shows in that currency, instalments and small extras aside. 0 when it shows none.
export function lowestPrice(text, currency, budget) {
  const cur = CURRENCY[currency];
  if (!cur) return 0;
  const whole = String(text || '').replace(/\d+\s*(?:x|cuotas?|pagos?|payments?|installments?|months?|meses|parcelas?)\b[^\d\n]{0,40}\d[\d.,]*/gi, ' ')
    .replace(/(?:ahorr\p{L}*|you save|save|descuento(?: de)?|discount(?: of)?)[^\d\n]{0,15}\d[\d.,]*/giu, ' '); // what you save is not a price
  const found = [...whole.matchAll(new RegExp(`(?:${cur})\\s*(\\d[\\d.,]*)|(\\d[\\d.,]*)[ \\t]*(?:${cur})`, 'gi'))].map((m) => amount(m[1] || m[2])).filter((n) => n >= budget / 4);
  return found.length ? Math.min(...found) : 0;
}

const isOld = (p) => (p.date && Date.now() - Date.parse(p.date) > 120 * 864e5 ? 1 : 0);
const SPANISH = new Set('ar bo cl co cr cu do ec es gt hn mx ni pa pe pr py sv uy ve'.split(' '));
const MAX_SITES = 50;
const MAX_BYTES = 40000; // OpenCode cuts a tool result at 50 KB and the rest is lost to the model
const bytes = (t) => new TextEncoder().encode(t).length;
const AT_ONCE = 12; // more at the same moment and the search engine starts refusing them

// search(query, limit) -> [{ title, url, date, page }]. Returns { text, sources, sites, count, failed }.
export async function survey({ queries, core, brands = [], city = '', must = [], sites = [], country = '', budget = 0, currency = 'USD', rate = 0, localCode = '' }, { search, blocked = () => false, maxSites = MAX_SITES }) {
  const cc = { gb: 'uk' }[country.toLowerCase()] || country.toLowerCase();
  const localBudget = rate && budget ? budget * rate : 0;
  // A size in the site search ("32GB") is a requirement even when the model forgot to say so.
  const sizes = plain(core).match(/\b\d+(?:gb|tb|kg|l|w|hz)\b/g) || [];
  const words = [...new Set([...must.map(plain).map((w) => w.trim()).filter(Boolean), ...sizes])];
  const kind = plain(core).split(/\s+/).filter((w) => /^\p{L}{3,}$/u.test(w));
  // How surely a page is the thing itself: named so in its title, not a part for it or a passing mention.
  const fit = (p) => { const t = plain(p.title); return (words.every((w) => t.includes(w)) ? 2 : 0) + (!kind.length || kind.some((w) => t.includes(w)) ? 1 : 0); };
  // How the country is written, to tell its stores on a .com from the rest of the world's.
  let names = [];
  try { names = ['en', 'es'].map((l) => plain(new Intl.DisplayNames([l], { type: 'region' }).of(country.toUpperCase()))); } catch {}
  if (city) names.push(plain(city)); // "Local en Montevideo" says it as well as "Uruguay"
  const isLocal = (p) => !cc || p.site.endsWith(`.${cc}`) || names.some((n) => plain(`${p.title} ${p.page || ''} ${p.url}`).includes(n)) || p.site.split('.')[0].endsWith(cc);
  let active = 0;
  const queue = [];
  const slot = async (fn) => {
    if (active >= AT_ONCE) await new Promise((r) => queue.push(r));
    active++;
    try { return await fn(); } finally { active--; queue.shift()?.(); }
  };
  const named = [...new Set(sites.map(siteOf).filter(Boolean))];
  const over = [];
  const elsewhere = new Set(); // stores with no sign of selling in the country asked for
  const pages = new Map(); // address -> result
  const missed = new Set();
  let failed = 0;
  let dropped = 0;
  const key = (u) => { try { const x = new URL(u); return x.host.replace(/^www\./, '') + x.pathname.replace(/\/+$/, '') + x.search; } catch { return u; } };
  const run = async (query, limit) => {
    let found = [];
    try { found = await slot(() => search(query, limit)); } catch (e) { if (e.name === 'AbortError') throw e; failed++; return null; }
    for (const r of found) {
      const k = key(r.url);
      if (pages.has(k) || blocked(r.url)) continue;
      const all = plain(`${r.title}\n${r.page || r.snippet || ''}\n${decodeURIComponentSafe(r.url)}`);
      const ok = words.every((w) => all.includes(w));
      if (!ok) dropped++;
      const site = siteOf(r.url);
      // "$" is many countries' money: a store that isn't clearly from this one is left out. One the
      // model named stays, but only its prices in the budget's currency count.
      const here = isLocal({ ...r, site });
      if (ok && cc && (abroad(site, cc) || (!here && !named.includes(site)))) { if (!NOT_A_SOURCE.test(site)) elsewhere.add(site); continue; }
      const low = ok && budget ? lowestPrice(`${r.title}\n${r.page || ''}`, currency, budget) : 0;
      // A shop that only shows its own currency ("$ 150.799") is held to the budget in that currency.
      const local = ok && here && !low && localBudget ? lowestPrice(`${r.title}\n${r.page || ''}`, 'local', localBudget) : 0;
      const p = { ...r, ok: ok && !(low > budget * 1.02) && !(local > localBudget * 1.05), site, low: low || (local ? Math.round(local / rate) : 0), converted: !low && !!local };
      if (ok && !p.ok) over.push(p);
      pages.set(k, p);
    }
    return found;
  };
  // With a budget it is a purchase: used and refurbished units, and the plain request, are always looked for.
  const where = names[1] || '';
  const always = budget ? [`${core} ${where}`, SPANISH.has(cc) ? `${core} reacondicionado recertificado outlet ${where}` : `${core} refurbished open box outlet ${where}`, SPANISH.has(cc) ? `${core} usado garantía ${where}` : `${core} used warranty ${where}`] : [];
  // Each main brand by its name: a general search brings the same few, and a good one goes unseen.
  const byBrand = brands.map((b) => `${b} ${core} ${where}`.trim());
  const first = [...new Set([...queries, ...always.map((q) => q.trim()), ...byBrand])];
  await Promise.all(first.map((q) => run(q, 20)));

  // Every site that showed something, the ones the model named first, then by how much they showed.
  const seen = new Map();
  for (const p of pages.values()) {
    if (!p.site || NOT_A_SOURCE.test(p.site) || abroad(p.site, cc)) continue;
    const local = cc && p.site.endsWith(`.${cc}`);
    if (!local && !(isLocal(p) && PRICE.test(p.page || ''))) continue;
    seen.set(p.site, (seen.get(p.site) || 0) + (p.ok ? 3 : 1) + (local ? 2 : 0));
  }
  const found = [...seen].sort((a, b) => b[1] - a[1]).map(([s]) => s).filter((s) => !named.includes(s));
  const all = [...named, ...found];
  const target = all.slice(0, maxSites);
  const none = [];
  // A marketplace holds more than one search brings: the first sites the model named get its own searches too.
  const deep = named.slice(0, 3).flatMap((s) => queries.slice(0, 4).map((q) => [s, q]));
  await Promise.all([
    ...target.map(async (s) => { if (!(await run(`site:${s} ${core}`, 12))) missed.add(s); }),
    ...(maxSites >= MAX_SITES ? deep.map(([s, q]) => run(`site:${s} ${q}`, 12)) : []),
  ]);

  // Refused for going too fast: those few are searched again once the rush is over.
  const again = [...missed].slice(0, 10);
  await Promise.all(again.map(async (s) => { if (await run(`site:${s} ${core}`, 12)) { missed.delete(s); failed--; } else failed--; }));

  // A price far below the lowest any other store asks for nearly the same thing is usually a mistake or a dead page.
  const marks = (p) => new Set((plain(p.title.split(' | ')[0]).match(/[\p{L}\d.]*\d[\p{L}\d.]*/gu) || []).map((w) => w.replace(/\.$/, '')));
  const offers = [...pages.values()].filter((p) => p.low && (p.ok || over.includes(p))).map((p) => ({ p, m: marks(p) })).filter((o) => o.m.size >= 5);
  for (const o of offers) {
    if (!o.p.ok) continue;
    const like = offers.filter((x) => { const n = [...o.m].filter((w) => x.m.has(w)).length; return x.p.site !== o.p.site && n >= 5 && n >= 0.7 * Math.min(o.m.size, x.m.size); }).map((x) => x.p.low).sort((a, b) => a - b);
    if (like.length >= 2 && o.p.low <= like[0] * 0.6) o.p.doubt = ` PRICE TO CONFIRM: others ask ${currency} ${like[0]} to ${like.at(-1)} for nearly the same |`;
  }

  const bySite = new Map();
  for (const p of pages.values()) if (p.ok && !abroad(p.site, cc) && !NOT_A_SOURCE.test(p.site)) bySite.set(p.site, [...(bySite.get(p.site) || []), p]);
  const overSites = new Set(over.map((p) => p.site));
  for (const s of target) if (!overSites.has(s) && !bySite.has(s) && !missed.has(s)) none.push(s);
  // Pages with a price first; when it's too long, every site keeps its first entries.
  const groups = [...bySite].map(([site, list]) => ({ site, list: list.map((p) => ({ ...p, price: PRICE.test(`${p.title} ${p.page || ''}`) }))
    // With a budget, what costs closest to it tends to be the better thing: those pages go first, old ones last.
    .sort((a, b) => fit(b) - fit(a) || isOld(a) - isOld(b) || b.price - a.price || (budget ? b.low - a.low : 0)) }))
    .map((g) => ({ ...g, local: g.list.some(isLocal) ? 1 : 0 }))
    .sort((a, b) => b.local - a.local || fit(b.list[0]) - fit(a.list[0]) || b.list.filter((p) => p.price).length - a.list.filter((p) => p.price).length);
  const kept = new Map(groups.map((g) => [g.site, []]));
  const shown = [];
  let size = 0;
  let cut = 0;
  // The things themselves and pages listing several of them go in first; parts and passing mentions
  // only get the room left. The same thing in another store needs its price and link, not its specs again.
  const lists = (p) => (String(p.page || '').match(new RegExp(PRICE.source, 'gi')) || []).length >= 4;
  const main = (p) => fit(p) === 3 || (lists(p) && (!kind.length || kind.some((w) => plain(`${p.title} ${p.url}`).includes(w))));
  const same = new Set();
  const sameKey = (p) => [...new Set(plain(p.title.split(/ [|–—-] /)[0]).match(/[\p{L}\d.]+/gu) || [])].filter((w) => /\d/.test(w) || w.length > 3).sort().slice(0, 14).join(' ');
  for (const first of [true, false]) for (let i = 0; groups.some((g) => i < g.list.length); i++) {
    for (const g of groups) {
      const p = g.list[i];
      if (!p || main(p) !== first) continue;
      const old = isOld(p) ? ` (OLD page, ${p.date.slice(0, 7)})` : ''; // an old snapshot's price is said to be old
      const k = sameKey(p);
      const again = !lists(p) && k.length > 20 && same.has(k);
      const state = again ? [...new Set((`${p.title} ${p.page || ''}`.match(new RegExp(STATE.source, 'gi')) || []).map((x) => x.toLowerCase()))].slice(0, 3).join(', ') : '';
      const line = `- ${p.title.slice(0, 105)}${old} |${p.low ? ` ${p.converted ? '≈' : ''}${currency} ${p.low} |` : ''}${p.doubt || ''} ${p.url}${again && p.low ? (state ? `\n  ${state}` : '') : `\n  ${keyLines(p.page || p.snippet, words, p.title)}`}`;
      if (size + bytes(line) > MAX_BYTES) { cut++; continue; }
      same.add(k);
      size += bytes(line);
      kept.get(g.site).push(line);
      shown.push(p);
    }
  }
  const allShown = plain([...kept.values()].flat().join('\n'));
  const unseen = brands.filter((b) => !new RegExp(`(?<![\\p{L}\\d])${plain(b).replace(/[^\p{L}\d]+/gu, '[^\\p{L}\\d]+')}(?![\\p{L}\\d])`, 'u').test(allShown));
  const text = [
    localBudget ? `Prices marked ≈ were converted here at 1 ${currency} = ${Math.round(rate * 100) / 100} ${localCode} (today's market rate): no need to convert them again.` : '',
    ...groups.filter((g) => kept.get(g.site).length).map((g) => `## ${g.site}\n${kept.get(g.site).join('\n')}`),
    over.length ? `${over.length} more pages match but cost over ${currency} ${budget}. The closest: ${over.filter((p) => p.low && !abroad(p.site, cc) && isLocal(p)).sort((a, b) => a.low - b.low).slice(0, 5).map((p) => `${p.title.slice(0, 80)}, ${currency} ${p.low} (${p.site})`).join('; ')}` : '',
    none.length ? `Searched, nothing matching in the results: ${none.join(', ')}` : '',
    unseen.length ? `Brands searched by name with nothing in the results above: ${unseen.join(', ')}` : '',
    missed.size ? `Search failed, not checked: ${[...missed].join(', ')}` : '',
    all.length > target.length ? `Found but not searched on their own: ${all.slice(maxSites, maxSites + 15).join(', ')}` : '',
    elsewhere.size ? `Left out, no sign of selling in ${names[0] || country}: ${[...elsewhere].slice(0, 20).join(', ')}` : '',
    dropped ? `${dropped} results left out for not mentioning ${words.join(' + ')}.` : '',
    cut ? `${cut} more matching pages not shown for length.` : '',
  ].filter(Boolean).join('\n\n');
  return { text, sources: shown.map((p) => ({ title: p.title, url: p.url })), sites: target, count: shown.length, failed, searches: first.length + target.length + (maxSites >= MAX_SITES ? deep.length : 0) };
}

function decodeURIComponentSafe(u) {
  try { return decodeURIComponent(u).replace(/[-_]/g, ' '); } catch { return u; }
}
