// Calls Rold's own tools (read_url, web_search, …) directly in the real extension, with no model:
// what the agent would get back. node e2e/probe.mjs read_url '{"url":"…"}' [more tool json pairs]
// tab_read '{"url":"…"}' gives the page as read_tab sees it in a real tab (find and wait are optional).
// Env: CHARS (how much of each to print, 900), DUMP=<path> to write each whole to <path>-<n>.txt, HEADFUL=1.
import fs from 'node:fs';
import { launchRold, tempProfile } from '../browser.mjs';

const { browser, base } = await launchRold({ profile: tempProfile('probe') });
try {
  const page = await browser.newPage();
  await page.goto(`${base}/newtab.html`, { waitUntil: 'load' });
  const calls = process.argv.slice(2);
  const jobs = [];
  for (let i = 0; i < calls.length; i += 2) jobs.push([calls[i], JSON.parse(calls[i + 1] || '{}')]);
  const out = await page.evaluate(async (jobs) => {
    const { TOOLS } = await import('./js/tools.js');
    const ctx = { chatId: 'probe', run: { agentTabs: new Set() }, permission: 'full', confirm: async () => true, signal: new AbortController().signal, vision: false };
    const call = (name, args) => TOOLS.find((t) => t.name === name).run(args, ctx);
    return Promise.all(jobs.map(async ([name, args]) => {
      const t0 = Date.now();
      try {
        let tab;
        if (name === 'tab_read') {
          tab = await chrome.tabs.create({ url: args.url, active: true });
          await new Promise((r) => setTimeout(r, args.wait || 7000));
        }
        const r = await (tab ? call('read_tab', { tab_id: tab.id, ...(args.find ? { find: args.find } : {}) }) : call(name, args));
        if (tab) chrome.tabs.remove(tab.id).catch(() => {});
        return { name, args, ms: Date.now() - t0, content: r.content, detail: r.detail };
      } catch (e) { return { name, args, ms: Date.now() - t0, error: String(e.message || e) }; }
    }));
  }, jobs);
  out.forEach((o, n) => {
    console.log(`\n===== ${o.name} ${JSON.stringify(o.args)} (${o.ms} ms) ${o.detail || ''}`);
    if (o.error) return console.log('ERROR ' + o.error);
    const c = o.content || '';
    if (process.env.DUMP) { const f = `${process.env.DUMP}-${n}.txt`; fs.writeFileSync(f, c); return console.log(`len ${c.length} -> ${f}`); }
    const prices = (c.match(/(US\$|\$U|\$)\s?\d/g) || []).length;
    const i = Math.max(0, c.search(/\n(Resultados|Ordenar por)\n/));
    console.log(`len ${c.length} prices ${prices}\n${c.slice(0, 200)}\n...\n${c.slice(i, i + Number(process.env.CHARS || 900))}`);
  });
} finally {
  await browser.close();
}
