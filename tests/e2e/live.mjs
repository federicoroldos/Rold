// Real chats with the user's own Rold setup (provider, sign-in, model, effort), copied from their
// browser profile into a test profile that loads this folder's Rold. Nothing is sent to the user's
// running browser. The copied sign-in isn't refreshed here (OpenAI rotates refresh tokens, which
// would sign the real browser out): if the access token is near expiry the run stops.
//
//   SRC="%LOCALAPPDATA%/Microsoft/Edge/User Data/Default/Local Extension Settings/<id>" \
//   PROFILE=<test profile dir> node e2e/live.mjs "question" ["question 2" ...]
// Env: BROWSER (msedge.exe), EFFORT (high), PROVIDER and MODEL (keep the user's), OUT (json file),
// HEADFUL=1, TZ_EMU, TIMING=1, READ_ONLY=1, NATIVE_SEARCH=0 or 1 (the provider's built-in web search off or on).
// PROVIDER=claudecli, opencodecli or codexcli uses that coding agent CLI on this computer (run
// node native/install.mjs <id> with the id this prints first). CLAUDE_MODE=files turns on
// files and terminal in CLAUDE_FOLDER, and AUTO_APPROVE=1 approves what Rold asks (only for test
// folders).
// PROVIDER picks another provider the user has set up in their own Rold (opencodego, chatgpt); its
// key comes with the copied settings and is never printed.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const puppeteer = (await import('puppeteer-core')).default;
const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(HERE, '../..');
// The coding agent CLIs need the native messaging permission, which Rold asks for on a click (optional).
// Tests can't click the browser's prompt, so they load a copy that has it granted up front.
const CLI_MODELS = { claudecli: 'claude-sonnet-5-5', opencodecli: 'opencode/deepseek-v4.1-flash-free', codexcli: '' };
const CLAUDE = process.env.PROVIDER in CLI_MODELS;
let EXT = REPO;
if (CLAUDE) {
  EXT = `${process.env.PROFILE}-ext`;
  fs.rmSync(EXT, { recursive: true, force: true });
  fs.cpSync(REPO, EXT, { recursive: true, filter: (src) => !/^(?:tests|\.git|dist)(?:[\\/]|$)/.test(path.relative(REPO, src)) });
  const m = JSON.parse(fs.readFileSync(path.join(EXT, 'manifest.json'), 'utf8'));
  m.permissions.push('nativeMessaging');
  fs.writeFileSync(path.join(EXT, 'manifest.json'), JSON.stringify(m, null, 2));
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const exe = process.env.BROWSER || [process.env['PROGRAMFILES(X86)'], process.env.PROGRAMFILES].map((p) => `${p}/Microsoft/Edge/Application/msedge.exe`).find((p) => fs.existsSync(p));
const PROFILE = process.env.PROFILE;
const SRC = process.env.SRC;
const EFFORT = process.env.EFFORT || 'high';
const TIMEOUT = Number(process.env.TIMEOUT_S || 480) * 1000;
if (!PROFILE) { console.error('Set PROFILE'); process.exit(2); }

const launch = () => puppeteer.launch({
  executablePath: exe, headless: process.env.HEADFUL ? false : 'new', userDataDir: PROFILE,
  ignoreDefaultArgs: ['--disable-extensions', '--enable-automation', '--disable-background-timer-throttling', '--disable-backgrounding-occluded-windows', '--disable-renderer-backgrounding'],
  args: [`--disable-extensions-except=${EXT}`, `--load-extension=${EXT}`, '--no-first-run', '--edge-skip-compat-layer-relaunch', '--window-size=1280,900',
    ...(process.env.HEADFUL ? [] : ['--user-agent=Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/142.0.0.0 Safari/537.36 Edg/142.0.0.0'])],
  defaultViewport: null,
});
const swOf = (b) => b.waitForTarget((t) => t.type() === 'service_worker' && t.url().startsWith('chrome-extension://') && /background\.js$/.test(t.url()), { timeout: 20000 });

let browser = await launch();
let swT = await swOf(browser);
const id = new URL(swT.url()).host;
const dest = path.join(PROFILE, 'Default', 'Local Extension Settings', id);
if (SRC && !fs.existsSync(path.join(PROFILE, '.copied'))) {
  await browser.close();
  fs.rmSync(dest, { recursive: true, force: true });
  fs.mkdirSync(dest, { recursive: true });
  for (const f of fs.readdirSync(SRC)) if (f !== 'LOCK') fs.copyFileSync(path.join(SRC, f), path.join(dest, f));
  fs.writeFileSync(path.join(PROFILE, '.copied'), new Date().toISOString());
  browser = await launch();
  swT = await swOf(browser);
}
const sw = await swT.worker();
const run = (fn, ...a) => sw.evaluate(fn, ...a);
const base = `chrome-extension://${id}`;
console.log('extension id', id);
const results = [];
let previousPermission;
try {
  const info = await run(async (effort, model, readOnly, provider, claude, nativeSearch) => {
    const { settings: s } = await chrome.storage.local.get('settings');
    if (claude.cli) {
      const m = model || claude.model;
      if (!m) throw new Error(`Set MODEL for ${provider}.`);
      const efforts = provider === 'opencodecli' && !claude.effortSet ? [] : ['low', 'medium', 'high', 'xhigh', 'max'];
      s.providers[provider] = { ...(s.providers[provider] || {}), connected: true, model: m, models: [m], mode: claude.mode, folder: claude.folder,
        efforts: { [m]: efforts }, vision: { [m]: provider !== 'opencodecli' } };
    }
    if (provider) {
      if (!s.providers?.[provider]) throw new Error(`No provider "${provider}" in the copied settings.`);
      s.provider = provider;
    }
    const p = s.providers?.[s.provider] || {};
    if (!p.oauth && !p.apiKey && !p.connected) throw new Error(`${s.provider} has no API key in the copied settings: add it in your own Rold first.`);
    if (model) p.model = model;
    // This copy never refreshes the sign-in: OpenAI rotates refresh tokens, so a refresh here would
    // sign the user's real browser out. Without it, an expired token just fails the run.
    if (p.oauth) p.oauth.refresh = '';
    if (nativeSearch) s.nativeSearch = nativeSearch === '1';
    const previousPermission = s.permission;
    if (readOnly) s.permission = 'read';
    s.effortByModel = { ...(s.effortByModel || {}), [`${s.provider}:${p.model}`]: effort };
    await chrome.storage.local.set({ settings: s });
    return { provider: s.provider, model: p.model, effort, nativeSearch: s.nativeSearch, hoursLeft: p.oauth?.expires ? Math.round((p.oauth.expires - Date.now()) / 36e5) : null, permission: s.permission, previousPermission };
  }, EFFORT, process.env.MODEL || '', !!process.env.READ_ONLY, process.env.PROVIDER || '', { cli: CLAUDE, model: CLI_MODELS[process.env.PROVIDER] || '', mode: process.env.CLAUDE_MODE || 'default', folder: process.env.CLAUDE_FOLDER || '', effortSet: !!process.env.EFFORT }, process.env.NATIVE_SEARCH || '');
  ({ previousPermission } = info);
  // EXA_KEY: an Exa key for this copy only, so a run does not hit the keyless limit.
  if (process.env.EXA_KEY) await run(async (key) => { const { settings } = await chrome.storage.local.get('settings'); await chrome.storage.local.set({ settings: { ...settings, exaKey: key } }); }, process.env.EXA_KEY);
  console.log('setup', JSON.stringify(info));
  if (info.hoursLeft != null && info.hoursLeft < 1) throw new Error('The copied ChatGPT sign-in is about to expire; not refreshing it here.');
  for (const q of process.argv.slice(2)) {
    const chat = await browser.newPage();
    const timeline = [];
    if (process.env.TIMING) chat.on('console', (msg) => {
      const prefix = 'rold:timing ';
      if (msg.text().startsWith(prefix)) timeline.push(JSON.parse(msg.text().slice(prefix.length)));
    });
    if (process.env.TZ_EMU) await chat.emulateTimezone(process.env.TZ_EMU);
    await chat.goto(`${base}/newtab.html${process.env.TIMING ? '#timing' : ''}`, { waitUntil: 'load' });
    await chat.waitForSelector('#input');
    await run(() => chrome.storage.local.set({ chats: {} }));
    await chat.reload({ waitUntil: 'load' });
    await chat.waitForSelector('#input');
    await sleep(800);
    const started = Date.now();
    await chat.click('#input');
    await chat.type('#input', q);
    await chat.keyboard.press('Enter');
    let msg = null;
    while (Date.now() - started < TIMEOUT) {
      await sleep(3000);
      if (process.env.AUTO_APPROVE) {
        const ask = await chat.$eval('.confirm-card', (el) => el.innerText).catch(() => null);
        if (ask) { console.log('approving:', ask.replace(/\s+/g, ' ').slice(0, 300)); await chat.click('.confirm-card [data-v="1"]').catch(() => {}); }
      }
      const { chats = {} } = await run(() => chrome.storage.local.get('chats'));
      const c = Object.values(chats).sort((a, b) => b.updated - a.updated)[0];
      const done = (c?.messages || []).filter((m) => m.role === 'assistant' && m.status === 'done' && (m.text || m.error));
      if (done.length && !c.messages.at(-1).status?.startsWith('run')) { msg = done[0]; break; }
    }
    if (!msg) { const { chats = {} } = await run(() => chrome.storage.local.get('chats')); const c = Object.values(chats).sort((a, b) => b.updated - a.updated)[0]; msg = [...(c?.messages || [])].reverse().find((m) => m.role === 'assistant') || null; if (msg) msg = { ...msg, text: '(timeout) ' + (msg.text || ''), doneAt: 0 }; }
    const seconds = Math.round((msg?.doneAt && msg.ts ? msg.doneAt - msg.ts : Date.now() - started) / 100) / 10;
    // The chat's title is written by the model alongside the task: wait a little for it.
    let title = '';
    for (let i = 0; i < 10; i++) {
      const { chats = {} } = await run(() => chrome.storage.local.get('chats'));
      title = Object.values(chats).sort((a, b) => b.updated - a.updated)[0]?.title || '';
      if (title && title !== q.trim().slice(0, 60)) break;
      await sleep(2000);
    }
    console.log(`title: ${title}`);
    const log = msg?.log || [];
    const r = { q, seconds, answer: msg ? msg.error ? 'ERROR: ' + msg.error : msg.text : '(timeout)', tools: log.map((e) => `${e.error ? '✗' : ''}${e.name}(${String(typeof e.args === 'string' ? e.args : JSON.stringify(e.args || {})).slice(0, 160)}) → ${String(e.detail || '').slice(0, 60)}`), log, ...(process.env.TIMING ? { timeline, sources: msg?.sources, steps: msg?.steps } : {}) };
    results.push(r);
    console.log(`\n===== ${seconds}s Q: ${q}\n${r.tools.join('\n')}\n---\n${r.answer}`);
    if (process.env.TIMING) console.log('timeline', JSON.stringify(timeline));
    if (/sign.in.+expir|sign in to ChatGPT again|^401:/.test(msg?.error || '')) break;
    await chat.close().catch(() => {});
  }
} finally {
  if (process.env.OUT) fs.writeFileSync(process.env.OUT, JSON.stringify(results, null, 2));
  if (process.env.READ_ONLY && previousPermission) await run(async (permission) => {
    const { settings } = await chrome.storage.local.get('settings');
    await chrome.storage.local.set({ settings: { ...settings, permission } });
  }, previousPermission);
  await browser.close().catch(() => {});
}
