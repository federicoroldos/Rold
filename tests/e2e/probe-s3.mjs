// Calls Rold's own tools (read_url, web_search, …) directly in the real extension, with no model:
// what the agent would get back. node e2e/probe.mjs read_url '{"url":"…"}' [more tool json pairs]
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const puppeteer = (await import('puppeteer-core')).default;
const HERE = path.dirname(fileURLToPath(import.meta.url));
const EXT = path.resolve(HERE, '../..');
const pf = [process.env.PROGRAMFILES, process.env['PROGRAMFILES(X86)'], process.env.LOCALAPPDATA].filter(Boolean);
const exe = process.env.BROWSER || pf.flatMap((p) => [`${p}/Google/Chrome/Application/chrome.exe`, `${p}/Microsoft/Edge/Application/msedge.exe`]).find((p) => fs.existsSync(p));
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'rold-probe-'));
const browser = await puppeteer.launch({
  executablePath: exe, headless: process.env.HEADFUL ? false : 'new', userDataDir: profile,
  ignoreDefaultArgs: ['--disable-extensions', '--enable-automation', '--disable-background-timer-throttling', '--disable-backgrounding-occluded-windows', '--disable-renderer-backgrounding'],
  args: [`--disable-extensions-except=${EXT}`, `--load-extension=${EXT}`, '--no-first-run', '--edge-skip-compat-layer-relaunch', '--window-size=1280,900',
    ...(process.env.HEADFUL ? [] : ['--user-agent=Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/142.0.0.0 Safari/537.36'])],
  defaultViewport: null,
});
try {
  const sw = await browser.waitForTarget((t) => t.type() === 'service_worker' && /background\.js$/.test(t.url()), { timeout: 20000 });
  const base = `chrome-extension://${new URL(sw.url()).host}`;
  const page = await browser.newPage();
  await page.goto(`${base}/newtab.html`, { waitUntil: 'load' });
  const calls = process.argv.slice(2);
  const jobs = [];
  for (let i = 0; i < calls.length; i += 2) jobs.push([calls[i], JSON.parse(calls[i + 1] || '{}')]);
  const out = await page.evaluate(async (jobs) => {
    const { TOOLS } = await import('./js/tools.js');
    const ctx = { chatId: 'probe', run: { agentTabs: new Set() }, permission: 'full', confirm: async () => true, signal: new AbortController().signal, vision: false };
    return Promise.all(jobs.map(async ([name, args]) => {
      const t0 = Date.now();
      try {
        // tab_read {url}: the page as read_tab sees it in a real tab (innerText path).
        if (name === 'tab_read') {
          const tab = await chrome.tabs.create({ url: args.url, active: true });
          await new Promise((r) => setTimeout(r, args.wait || 7000));
          const r = await TOOLS.find((t) => t.name === 'read_tab').run({ tab_id: tab.id, ...(args.find ? { find: args.find } : {}) }, ctx);
          chrome.tabs.remove(tab.id).catch(() => {});
          return { name, args, ms: Date.now() - t0, content: r.content, detail: r.detail };
        }
        const r = await TOOLS.find((t) => t.name === name).run(args, ctx);
        return { name, args, ms: Date.now() - t0, content: r.content, detail: r.detail };
      } catch (e) { return { name, args, ms: Date.now() - t0, error: String(e.message || e) }; }
    }));
  }, jobs);
  for (const o of out) {
    console.log(`\n===== ${o.name} ${JSON.stringify(o.args)} (${o.ms} ms) ${o.detail || ''}`);
    if (o.error) { console.log('ERROR ' + o.error); continue; }
    const c = o.content || '';
    if (process.env.DUMP) { const f = `${process.env.DUMP}-${out.indexOf(o)}.txt`; fs.writeFileSync(f, c); console.log(`len ${c.length} -> ${f}`); continue; }
    const prices = (c.match(/(US\$|\$U|\$)\s?\d/g) || []).length;
    const i = Math.max(0, c.search(/\n(Resultados|Ordenar por)\n/));
    console.log(`len ${c.length} prices ${prices}\n${c.slice(0, 200)}\n...\n${c.slice(i, i + Number(process.env.CHARS || 900))}`);
  }
} finally {
  await browser.close();
  fs.rmSync(profile, { recursive: true, force: true });
}
