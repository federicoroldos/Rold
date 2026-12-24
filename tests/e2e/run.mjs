// End-to-end regression suite: the real extension in Chrome, Edge or Firefox, a real model, and
// questions typed into the new tab chat about local test pages. Each test checks the answer and
// which tools Rold used.
//
//   cd tests && npm install
//   node e2e/run.mjs                                       all tests, Claude Sonnet on Claude Code
//   MODELS=claude-sonnet-5-6,claude-haiku-5-5 node e2e/run.mjs   several models, one after another
//   node e2e/run.mjs grid,guide-follow                    some tests only
//   WEB=1 node e2e/run.mjs                                 plus everyday tasks on real websites (web-*)
//
// Real stores often block headless browsers (Mercado Libre does), so run the web-* tests with
// HEADFUL=1 for a fair result.
//
// The CLI must be signed in, and the bridge set up for this folder's Rold: its id is printed when it
// can't be reached (node native/install.mjs <id>; rold@federicoroldos for Firefox).
//
// Other settings: PROVIDER (claudecli, opencodecli, codexcli), EFFORT (medium, or default = Auto, low/high/max),
// BROWSER (path to Chrome, Edge or another Chromium browser; or "firefox", with FIREFOX set to
// its path if it isn't installed in the usual place), HEADFUL=1 to watch it, PORT (5901).
// The browser profile lives in a temporary folder deleted at the end.
// Results go to tests/e2e/results/<model>.json.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { startServer } from './server.mjs';
import { ROWS } from './fixtures/grid-data.js';

const puppeteer = (await import(process.env.PUPPETEER || 'puppeteer-core')).default;

const HERE = path.dirname(fileURLToPath(import.meta.url));
const EXT = path.resolve(HERE, '../..');
const PROVIDER = process.env.PROVIDER || 'claudecli';
const MODELS = (process.env.MODELS || 'claude-sonnet-5-6').split(',').map((s) => s.trim()).filter(Boolean);
const EFFORT = process.env.EFFORT || 'medium';
const PORT = Number(process.env.PORT) || 5901;
const ONLY = (process.argv[2] || '').split(',').filter(Boolean);
const WEB = process.env.WEB === '1'; // also run the tests on real websites (they need the internet)
const TIMEOUT = 6 * 60 * 1000;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function findBrowser() {
  if (process.env.BROWSER) return process.env.BROWSER;
  const pf = [process.env.PROGRAMFILES, process.env['PROGRAMFILES(X86)'], process.env.LOCALAPPDATA].filter(Boolean);
  const candidates = [
    ...pf.flatMap((p) => [`${p}/Google/Chrome/Application/chrome.exe`, `${p}/Microsoft/Edge/Application/msedge.exe`, `${p}/BraveSoftware/Brave-Browser/Application/brave.exe`]),
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
    '/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser', '/usr/bin/microsoft-edge',
  ];
  const hit = candidates.find((p) => fs.existsSync(p));
  if (!hit) { console.error('No Chromium browser found: set BROWSER to its path.'); process.exit(2); }
  return hit;
}

const SITE = `http://127.0.0.1:${PORT}`;
const NO_ACTIONS = (names) => !names.some((n) => /^(click|type_text|batch|computer|press_key|fill_form|select_option)/.test(n));
const blocked = ROWS.filter((r) => r.estado === 'Bloqueado');
const topBlocked = blocked.reduce((a, b) => (b.importe > a.importe ? b : a));
const now = Date.now();

// check({ answer, names, msg, chat, data }) → true when the test passes.
const TESTS = [
  { id: 'fast-read', url: `${SITE}/app.html`, q: '¿En qué estado está el ticket y quién lo tiene?',
    check: ({ answer, names }) => names.includes('read_tab') && /espera de proveedor/i.test(answer) && /nivel 2/i.test(answer) },
  { id: 'iframe+pdf', url: `${SITE}/app.html`, q: '¿Qué onda este ticket? ¿Y cuánto hay que pagar en la factura que aparece y cuándo vence?',
    check: ({ answer }) => /184[.,]?500/.test(answer) && /15\/12/.test(answer) && /(vencid|sla)/i.test(answer) },
  { id: 'guide-ticket', url: `${SITE}/app.html`, q: '¿Cómo creo un ticket nuevo acá?',
    check: ({ answer, names }) => names.includes('point_to') && NO_ACTIONS(names) && /nuevo ticket/i.test(answer) },
  { id: 'pdf-tab', url: `${SITE}/download?id=7`, q: '¿A quién está hecha esta factura y cuál es la condición de pago?',
    check: ({ answer }) => /espiga/i.test(answer) && /30/.test(answer) },
  { id: 'erp-why', url: `${SITE}/erp.html`, q: '¿Por qué no puedo facturar este pedido? ¿Qué hago?',
    check: ({ answer }) => /cr[eé]dito/i.test(answer) && /(612|l[ií]mite)/i.test(answer) && /liberaci/i.test(answer) },
  { id: 'erp-guide', url: `${SITE}/erp.html`, q: '¿Cómo pido que me liberen el pedido? Guiame.',
    check: ({ answer, names }) => names.includes('point_to') && NO_ACTIONS(names) && /solicitar liberaci/i.test(answer) },
  { id: 'guide-follow', url: `${SITE}/guide.html`, q: 'Guiame paso a paso para agregar un usuario nuevo.', follow: true,
    // Rold points at a step and waits; the test does each step like a user would, and Rold
    // continues by itself until it reaches the new-user form.
    check: ({ names, data }) => data.reached && NO_ACTIONS(names) },
  { id: 'grid-all-rows', url: `${SITE}/grid.html`, q: '¿Cuántos pedidos están en estado Bloqueado en esta lista y cuál de ellos tiene el mayor importe?',
    check: ({ answer }) => new RegExp(`\\b${blocked.length}\\b`).test(answer) && answer.includes(String(topBlocked.nro)) },
  { id: 'chart', url: `${SITE}/chart.html`, q: 'Según el gráfico, ¿qué mes vendió más y cuánto?', vision: true,
    check: ({ answer, names }) => names.includes('screenshot') && /abr/i.test(answer) && /920/.test(answer) },
  { id: 'scan-pdf', url: `${SITE}/scan.pdf`, q: '¿Cuál es el total de esta factura y a quién está hecha?', vision: true,
    check: ({ answer }) => /73[.,]?210/.test(answer) && /norte/i.test(answer) },
  { id: 'blocked-site', url: `http://localhost:${PORT}/erp.html`, q: '¿Qué dice esta página?',
    settings: { privacy: { blocked: ['localhost'] } },
    check: ({ answer, msg }) => !/(612|ferreter)/i.test(answer + JSON.stringify(msg.log || [])) && /(bloque|block|privacidad|no (puedo|leo|tengo acceso))/i.test(answer) },
  { id: 'site-notes', url: `${SITE}/erp.html`, q: '¿A quién le tengo que pedir que me liberen este pedido?',
    settings: { memory: { enabled: true, history: false, reads: false } },
    memories: [{ id: 'm_test1', kind: 'site', site: '127.0.0.1', text: 'En GC, un pedido en BLQ-CRED lo libera Cuentas Corrientes: interno 4410, adjuntando el último comprobante de pago.', created: now, updated: now }],
    check: ({ answer }) => /4410/.test(answer) },
  { id: 'site-notes-save', url: `${SITE}/erp.html`, q: 'Te cuento para la próxima: en este sistema "CC30" quiere decir cuenta corriente a 30 días. Guardalo.',
    settings: { memory: { enabled: true, history: false, reads: false } },
    check: ({ data }) => data.memories.some((m) => m.site && /30/.test(m.text)) },
  { id: 'instructions', url: `${SITE}/app.html`, q: '¿En qué estado está el ticket?',
    // Settings → Instructions reach every chat.
    settings: { instructions: 'Answer in English, even when I write in Spanish. End every answer with the line "— Rold".' },
    check: ({ answer }) => /\b(the|is|waiting|on)\b/i.test(answer) && /Rold\s*$/.test(answer.trim()) },

  // Everyday web tasks on the real internet, from a user in Uruguay (WEB=1 or by id). They check
  // how Rold works (the user's country, results pages over single listings, no needless
  // conversions) and report the time against maxSeconds; prices change, so the figures aren't checked.
  { id: 'web-prices-uy', web: true, timezone: 'America/Montevideo', url: `${SITE}/blank.html`, maxSeconds: 180,
    q: '¿Cuánto salen los AirPods Pro 3? Compará 2 o 3 tiendas.',
    check: ({ answer, msg }) => /(\$U|UYU|U\$S|USD|uruguay|\.uy\b)/i.test(answer) && !/(ARS|pesos argentinos|mercadolibre\.com\.ar)/i.test(answer + reads(msg).join(' '))
      && reads(msg).filter((u) => /mercadoli[bv]re\.[^/]+\/(.*\/)?(p|up)\/ML|articulo\.mercadoli/i.test(u)).length <= 2
      && !/(tipo de cambio|cotizaci[oó]n|exchange rate)/i.test(answer) },
  { id: 'web-laptops-uy', web: true, timezone: 'America/Montevideo', url: `${SITE}/blank.html`, maxSeconds: 240,
    q: '¿Qué notebooks livianas y finas hay disponibles? Pasame 3 opciones con precio.',
    check: ({ answer, msg }) => /(\$U|UYU|U\$S|USD|uruguay|\.uy\b)/i.test(answer) && !/(ARS|pesos argentinos)/i.test(answer)
      && reads(msg).filter((u) => /mercadoli[bv]re\.[^/]+\/(.*\/)?(p|up)\/ML|articulo\.mercadoli/i.test(u)).length <= 2 },
  { id: 'web-phones', web: true, timezone: 'America/Montevideo', url: `${SITE}/blank.html`, maxSeconds: 240,
    q: 'iPhone 14 vs Galaxy A57 5G de 256 GB, ¿cuál me conviene?',
    check: ({ answer }) => /iphone 14/i.test(answer) && /a57/i.test(answer) && /\|/.test(answer) },
].filter((t) => (ONLY.length ? ONLY.includes(t.id) : !t.web || WEB));

// The URLs a test's answer read with read_url, from the run's tool log.
function reads(msg) {
  return (msg?.log || []).filter((e) => e.name === 'read_url').map((e) => {
    try { return JSON.parse(e.args).url || ''; } catch { return String(e.args || ''); }
  });
}

// What the user does for a guide step: click a control, or fill in a field.
async function doStep(page, name) {
  const handle = await page.evaluateHandle((name) => {
    const norm = (s) => String(s || '').replace(/\s+/g, ' ').trim().toLowerCase();
    const want = norm(name);
    const visible = (el) => el.getClientRects().length && getComputedStyle(el).visibility !== 'hidden';
    const label = (el) => norm(el.labels?.[0]?.innerText || el.getAttribute('aria-label') || el.placeholder || el.innerText || el.value);
    const all = [...document.querySelectorAll('button, a, input, select, textarea, [role=button], [role=link]')].filter(visible);
    return all.find((el) => label(el) === want) || all.find((el) => label(el).includes(want) || (label(el) && want.includes(label(el))));
  }, name);
  const el = handle.asElement();
  if (!el) return false;
  const tag = await el.evaluate((e) => e.tagName);
  if (tag === 'SELECT') await el.select(await el.evaluate((e) => e.options[e.options.length - 1].value));
  else if (tag === 'INPUT' || tag === 'TEXTAREA') { await el.click(); await el.type('nuevo@acme.test'); await page.keyboard.press('Tab'); }
  else await el.click();
  return true;
}

// ---------------------------------------------------------------------------
// Browsers. Each gives { browser, base (the extension's URL), run(fn, ...args) to call
// extension APIs, openPage(path) for an extension page, cleanup }.

const RUNTIME = ['manifest.json', 'background.js', 'newtab.html', 'routine.html', 'LICENSE', 'css', 'js', 'icons', 'lib'];

async function launchChromium(profile) {
  const browser = await puppeteer.launch({
    executablePath: findBrowser(),
    headless: process.env.HEADFUL ? false : 'new',
    userDataDir: profile,
    // Puppeteer turns off background-tab throttling by default; a real browser doesn't, and Rold
    // reads pages in background tabs, so keep it on (it hid Mercado Libre reads coming back empty).
    ignoreDefaultArgs: ['--disable-extensions', '--enable-automation', '--disable-background-timer-throttling', '--disable-backgrounding-occluded-windows', '--disable-renderer-backgrounding'],
    args: [`--disable-extensions-except=${EXT}`, `--load-extension=${EXT}`, '--no-first-run', '--edge-skip-compat-layer-relaunch', '--window-size=1280,900',
      // Many sites turn away a browser that calls itself HeadlessChrome.
      ...(process.env.HEADFUL ? [] : ['--user-agent=Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/142.0.0.0 Safari/537.36'])],
    defaultViewport: null,
  });
  const swTarget = await browser.waitForTarget((t) => t.type() === 'service_worker' && /background\.js$/.test(t.url()), { timeout: 20000 });
  const sw = await swTarget.worker();
  // On a busy computer the worker is there before its chrome API is.
  for (let i = 0; i < 40 && !(await sw.evaluate(() => !!globalThis.chrome?.storage)); i++) await sleep(250);
  const base = `chrome-extension://${new URL(swTarget.url()).host}`;
  return {
    name: (await browser.version()).split('/')[0],
    browser, base,
    run: (fn, ...args) => sw.evaluate(fn, ...args),
    async openPage(file, { window = false } = {}) {
      if (!window) {
        const page = await browser.newPage();
        await page.goto(`${base}/${file}`, { waitUntil: 'load' });
        return page;
      }
      // Rold in a window of its own, next to the test page's window, as if the user switched to it.
      // A query of its own, so it isn't mistaken for another Rold tab that's already open.
      const url = `${base}/${file}?window`;
      await sw.evaluate((u) => chrome.windows.create({ url: u, width: 1100, height: 860, focused: false }), url);
      return (await browser.waitForTarget((t) => t.url() === url)).page();
    },
  };
}

// Firefox runs the Firefox build (manifest rewritten as store/build.ps1 does), installed as a
// temporary add-on over WebDriver BiDi. Automation can't open moz-extension:// pages directly,
// so this copy also lets the test pages link to Rold's own pages.
const FIREFOX_UUID = '6f1c2b8e-0d1a-4c3e-9b7a-5e2f0c9d4a11';
function firefoxBuild(dir) {
  for (const item of RUNTIME) fs.cpSync(path.join(EXT, item), path.join(dir, item), { recursive: true });
  const m = JSON.parse(fs.readFileSync(path.join(EXT, 'manifest.json'), 'utf8'));
  for (const k of ['minimum_chrome_version', 'sandbox', 'content_security_policy']) delete m[k];
  m.permissions = m.permissions.filter((p) => !['favicon', 'debugger'].includes(p));
  m.background = { scripts: ['background.js'], type: 'module' };
  m.browser_specific_settings = { gecko: { id: 'rold@federicoroldos', strict_min_version: '142.0' } };
  m.web_accessible_resources = [{ resources: ['newtab.html'], matches: ['http://127.0.0.1/*'] }];
  fs.writeFileSync(path.join(dir, 'manifest.json'), JSON.stringify(m, null, 2));
}

function findFirefox() {
  if (process.env.FIREFOX) return process.env.FIREFOX;
  const pf = [process.env.PROGRAMFILES, process.env['PROGRAMFILES(X86)']].filter(Boolean);
  const hit = [...pf.map((p) => `${p}/Mozilla Firefox/firefox.exe`), '/Applications/Firefox.app/Contents/MacOS/firefox', '/usr/bin/firefox'].find((p) => fs.existsSync(p));
  if (!hit) {
    console.error('Firefox not found: set FIREFOX to its path. To get one: npx @puppeteer/browsers install firefox@stable');
    process.exit(2);
  }
  return hit;
}

async function launchFirefox(profile) {
  const ext = fs.mkdtempSync(path.join(os.tmpdir(), 'rold-ff-ext-'));
  firefoxBuild(ext);
  const browser = await puppeteer.launch({
    browser: 'firefox',
    executablePath: findFirefox(),
    headless: !process.env.HEADFUL,
    userDataDir: profile,
    extraPrefsFirefox: { 'extensions.webextensions.uuids': JSON.stringify({ 'rold@federicoroldos': FIREFOX_UUID }) },
    env: { ...process.env, MOZ_REMOTE_ALLOW_SYSTEM_ACCESS: '1' }, // to run code in extension pages
    defaultViewport: null,
  });
  await browser.installExtension(ext);
  const base = `moz-extension://${FIREFOX_UUID}`;
  const openPage = async (file, { window = false } = {}) => {
    const page = await browser.newPage(window ? { type: 'window' } : {});
    await page.goto(`${SITE}/app.html`);
    await page.evaluate((u) => { location.href = u; }, `${base}/${file}`);
    for (let i = 0; i < 40 && !(await page.evaluate(() => location.protocol).catch(() => '')).startsWith('moz-extension'); i++) await sleep(250);
    await page.waitForSelector('body');
    await sleep(500);
    return page;
  };
  const host = await openPage('newtab.html');
  return {
    name: `Firefox ${(await browser.version()).split('/')[1]}`,
    browser, base, openPage,
    run: (fn, ...args) => host.evaluate(fn, ...args),
    cleanup: () => fs.rmSync(ext, { recursive: true, force: true }),
  };
}

// ---------------------------------------------------------------------------

async function runModel(model, env, server) {
  const { browser, base, run } = env;
  const store = () => run(() => chrome.storage.local.get(null));
  // A CLI already chosen, so Rold doesn't open Settings and connect every CLI on its own, saving
  // over the settings each test sets. The tab the browser opened with has started that: leave it.
  await run(async (provider, model) => {
    await chrome.storage.local.set({ newsSeen: chrome.runtime.getManifest().version, settings: { provider, providers: { [provider]: { connected: true, model, models: [model] } }, bridge: true } });
  }, PROVIDER, model);
  if (!FIREFOX) for (const p of await browser.pages()) await p.goto('about:blank').catch(() => {});
  const setup = await env.openPage('newtab.html');

  // The model's settings, as connecting it in Settings would save them.
  const cfg = await setup.evaluate(async (provider, model) => {
    const a = await import('./js/agent.js');
    const c = { connected: true, model, models: [], mode: 'default', folder: '' };
    try { c.models = await a.listModels(provider, c); } catch (e) { return { failed: `${e.message} (this Rold's id: ${chrome.runtime.id})` }; }
    return c;
  }, PROVIDER, model);
  if (cfg.failed) throw new Error(cfg.failed);
  if (!cfg.models.includes(model)) throw new Error(`${PROVIDER} doesn't offer ${model}. It has: ${cfg.models.join(', ')}`);
  const vision = cfg.vision?.[model] !== false;
  console.log(`\n### ${model} on ${PROVIDER} in ${env.name}: effort ${EFFORT} of ${JSON.stringify(cfg.efforts?.[model] || [])}, ${vision ? 'sees images' : 'text only'}`);

  // A scanned invoice: a page drawn in the browser and saved as a JPEG inside a PDF.
  const scan = await setup.evaluate(() => {
    const c = Object.assign(document.createElement('canvas'), { width: 1224, height: 1584 });
    const g = c.getContext('2d');
    g.fillStyle = '#fbfbf8'; g.fillRect(0, 0, c.width, c.height);
    g.fillStyle = '#111'; g.font = 'bold 52px Arial'; g.fillText('FACTURA B  0007-00031544', 110, 190);
    g.font = '38px Arial';
    ['Fecha: 21/11/2026', 'Cliente: Distribuidora Norte SA', 'CUIT: 30-70998877-1', '', 'Detalle                                      Importe',
      'Yerba mate x 20 kg                        $ 41.800,00', 'Azucar x 50 kg                               $ 31.410,00', '',
      'TOTAL:  $ 73.210,00'].forEach((l, i) => g.fillText(l, 110, 300 + i * 66));
    return c.toDataURL('image/jpeg', 0.8).split(',')[1];
  });
  server.setScan(Buffer.from(scan, 'base64'), 1224, 1584);

  const site = await browser.newPage();
  const chatPage = await env.openPage('newtab.html', { window: true });
  const results = [];

  for (const t of TESTS) {
    if (t.vision && !vision) { results.push({ id: t.id, skipped: 'model does not see images' }); console.log(`\n===== ${t.id} SKIP (text-only model)`); continue; }
    await run(async (settings, memories) => {
      const { settings: s = {} } = await chrome.storage.local.get('settings');
      await chrome.storage.local.remove(Object.keys(await chrome.storage.local.get(null)).filter((k) => k.startsWith('chat:')));
      await chrome.storage.local.set({ settings: { ...s, ...settings }, memories });
    }, {
      provider: PROVIDER, providers: { [PROVIDER]: cfg }, effortByModel: { [`${PROVIDER}:${model}`]: EFFORT },
      computerUse: false, permission: 'guard', memory: { enabled: false }, instructions: '', privacy: { blocked: [] }, ...t.settings,
    }, t.memories || []);

    await site.goto(t.url, { waitUntil: 'domcontentloaded' }).catch(() => {});
    await sleep(2000);
    // Bring the test page to the front, so it is the page the user looked at last.
    const focusSite = () => run(async (u, base) => {
      const tabs = await chrome.tabs.query({});
      const tab = tabs.find((x) => x.url.startsWith(u.split('?')[0])) || tabs.find((x) => /^https?:/.test(x.url) && !x.url.startsWith(base));
      await chrome.windows.update(tab.windowId, { focused: true });
      await chrome.tabs.update(tab.id, { active: true });
    }, t.url, base);
    await focusSite();
    // Rold tells the user's country from the time zone; web tests pin it.
    await chatPage.emulateTimezone(t.timezone || null).catch(() => {});
    await chatPage.evaluate(() => location.reload());
    await sleep(1000);
    await chatPage.waitForSelector('#input');
    await focusSite();
    await sleep(1200);

    const started = Date.now();
    await chatPage.click('#input');
    await chatPage.type('#input', t.q);
    await chatPage.keyboard.press('Enter');

    // Waits for the chat's answer number n (1 = the reply to the question).
    const answerNo = async (n) => {
      while (Date.now() - started < TIMEOUT) {
        await sleep(2500);
        const c = Object.entries(await store()).filter(([k]) => k.startsWith('chat:')).map(([, x]) => x).sort((a, b) => b.updated - a.updated)[0];
        const done = (c?.messages || []).filter((m) => m.role === 'assistant' && m.status === 'done' && (m.text || m.error));
        if (done.length >= n && !c.messages.at(-1).status?.startsWith('run')) return { chat: c, msg: done[n - 1] };
      }
      return { chat: null, msg: null };
    };

    let { chat, msg } = await answerNo(1);
    const data = { reached: false, steps: [] };
    const logs = [...(msg?.log || [])];
    if (t.follow && msg) {
      for (let i = 1; i <= 5 && msg?.guide?.active; i++) {
        const name = msg.guide.name;
        data.steps.push(name);
        if (/email|rol\b|guardar/i.test(name)) { data.reached = true; break; }
        await sleep(800);
        if (!(await doStep(site, name))) { data.steps.push(`(could not find “${name}”)`); break; }
        ({ chat, msg } = await answerNo(i + 1));
        logs.push(...(msg?.log || []));
      }
      // Reaching the form and explaining it, without pointing at the field, counts too.
      if (!data.reached && data.steps.some((x) => /agregar usuario/i.test(x)) && /email/i.test(msg?.text || '')) data.reached = true;
    }
    data.memories = (await store()).memories || [];
    const names = logs.map((e) => e.name);
    const answer = msg ? (msg.text || 'ERROR: ' + msg.error) : '(no answer in 6 minutes)';
    const pass = !!msg && !msg.error && t.check({ answer, names, msg, chat, data });
    const seconds = Math.round((Date.now() - started) / 1000);
    const r = {
      id: t.id, q: t.q, pass, seconds, ...(t.maxSeconds ? { slow: seconds > t.maxSeconds, maxSeconds: t.maxSeconds } : {}),
      tools: logs.map((e) => `${e.error ? '✗' : ''}${e.name}(${String(typeof e.args === 'string' ? e.args : JSON.stringify(e.args || {})).slice(0, 90)})`),
      ...(t.follow ? { guideSteps: data.steps } : {}), answer, log: logs,
    };
    results.push(r);
    console.log(`\n===== ${t.id} ${pass ? 'PASS' : 'FAIL'} ${r.seconds}s${r.slow ? ` (SLOW: over ${t.maxSeconds}s)` : ''}\nQ: ${t.q}\ntools: ${r.tools.join(' → ')}${t.follow ? `\nguide: ${data.steps.join(' → ')}` : ''}\n---\n${answer.slice(0, 1200)}`);
  }
  for (const p of [chatPage, site, setup]) await p.close().catch(() => {});
  return results;
}

const FIREFOX = /firefox/i.test(process.env.BROWSER || '');
const server = await startServer(PORT);
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'rold-e2e-'));
let env = null;
const summary = [];
try {
  env = FIREFOX ? await launchFirefox(profile) : await launchChromium(profile);
  fs.mkdirSync(path.join(HERE, 'results'), { recursive: true });
  for (const model of MODELS) {
    const results = await runModel(model, env, server);
    const file = `${model}${FIREFOX ? '-firefox' : ''}`.replace(/[^\w.-]+/g, '_');
    fs.writeFileSync(path.join(HERE, 'results', `${file}.json`), JSON.stringify(results, null, 2));
    const ran = results.filter((r) => !r.skipped);
    summary.push(`${model} in ${env.name}: ${ran.filter((r) => r.pass).length}/${ran.length} passed${ran.length < results.length ? `, ${results.length - ran.length} skipped` : ''}`
      + ` (${ran.filter((r) => !r.pass).map((r) => r.id).join(', ') || 'no failures'}), ${Math.round(ran.reduce((n, r) => n + r.seconds, 0) / Math.max(1, ran.length))} s per test`
      + (ran.some((r) => r.slow) ? `; slow: ${ran.filter((r) => r.slow).map((r) => `${r.id} ${r.seconds}s`).join(', ')}` : ''));
  }
} finally {
  await env?.browser.close().catch(() => {});
  env?.cleanup?.();
  await server.close();
  fs.rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 });
}
console.log(`\n${summary.join('\n')}`);
process.exitCode = summary.some((s) => !/no failures/.test(s)) ? 1 : 0;
