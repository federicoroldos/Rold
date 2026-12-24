// Starts a Chromium browser with this folder's Rold in it, for every script here that needs the real one.
// Env: BROWSER (path to Chrome, Edge or another Chromium browser), HEADFUL=1 to watch it.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

export const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const programs = [process.env.PROGRAMFILES, process.env['PROGRAMFILES(X86)'], process.env.LOCALAPPDATA].filter(Boolean);
const PLACES = [
  ...programs.map((p) => `${p}/Microsoft/Edge/Application/msedge.exe`),
  ...programs.flatMap((p) => [`${p}/Google/Chrome/Application/chrome.exe`, `${p}/BraveSoftware/Brave-Browser/Application/brave.exe`]),
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
  '/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser', '/usr/bin/microsoft-edge',
];
export function findBrowser() {
  const hit = process.env.BROWSER || PLACES.find((p) => fs.existsSync(p));
  if (!hit) { console.error('No Chromium browser found: set BROWSER to its path.'); process.exit(2); }
  return hit;
}

// A new, empty browser profile. It is deleted when the script ends, however it ends.
export function tempProfile(name) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), `rold-${name}-`));
  process.on('exit', () => { try { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); } catch { console.error(`Couldn't delete ${dir}`); } });
  for (const s of ['SIGINT', 'SIGTERM']) process.once(s, () => process.exit(130));
  return dir;
}

// Rold's pages talk to the bridge of this folder (native/host.mjs) instead of the one installed on the computer,
// which may be older and only answers the copies of Rold it was set up for. INSTALLED_BRIDGE=1 uses that one.
const HOST = path.join(REPO, 'native', 'host.mjs');
export async function useBridgeHere(page) {
  const open = new Map(); // port -> its bridge
  let toPage = Promise.resolve();
  const end = () => { for (const b of open.values()) b.stdin.end(); open.clear(); };
  await page.exposeFunction('roldToBridge', (port, message) => {
    if (!page.url().startsWith('chrome-extension://')) return; // never for a website the page went to
    if (message === null) { open.get(port)?.stdin.end(); open.delete(port); return; }
    if (!open.has(port)) {
      const b = spawn(process.execPath, [HOST], { stdio: ['pipe', 'pipe', 'ignore'], windowsHide: true });
      open.set(port, b);
      const tell = (m) => { toPage = toPage.then(() => page.evaluate((p, x) => globalThis.roldFromBridge?.(p, x), port, m)).catch(() => {}); };
      let got = Buffer.alloc(0);
      b.stdout.on('data', (d) => {
        got = Buffer.concat([got, d]);
        for (let n; got.length >= 4 && got.length >= 4 + (n = got.readUInt32LE(0)); got = got.subarray(4 + n)) tell(JSON.parse(got.subarray(4, 4 + n)));
      });
      b.stdin.on('error', () => {});
      b.on('exit', () => tell(null));
    }
    const body = Buffer.from(JSON.stringify(message));
    const size = Buffer.alloc(4);
    size.writeUInt32LE(body.length);
    open.get(port).stdin.write(Buffer.concat([size, body]));
  });
  await page.evaluateOnNewDocument(() => {
    if (location.protocol !== 'chrome-extension:' || !globalThis.chrome?.runtime) return;
    const ports = {};
    globalThis.roldFromBridge = (id, m) => { if (m) ports[id]?.heard.forEach((f) => f(m)); else ports[id]?.ended.forEach((f) => f()); };
    chrome.runtime.connectNative = () => {
      const id = Math.random().toString(36).slice(2);
      const p = (ports[id] = { heard: [], ended: [] });
      return { onMessage: { addListener: (f) => p.heard.push(f) }, onDisconnect: { addListener: (f) => p.ended.push(f) }, postMessage: (m) => { globalThis.roldToBridge(id, m); }, disconnect: () => { delete ports[id]; globalThis.roldToBridge(id, null); } };
    };
  });
  page.on('framenavigated', (f) => { if (f === page.mainFrame()) end(); });
  page.on('close', end);
}

// { browser, sw (Rold's background worker), id, base (chrome-extension://<id>) }
export async function launchRold({ profile, headful = !!process.env.HEADFUL, size = '1280,900', args = [], ext = REPO, bridge = !process.env.INSTALLED_BRIDGE }) {
  const puppeteer = (await import(process.env.PUPPETEER || 'puppeteer-core')).default;
  const browser = await puppeteer.launch({
    executablePath: findBrowser(), headless: headful ? false : 'new', userDataDir: profile, defaultViewport: null,
    // Puppeteer turns off background-tab throttling by default; a real browser doesn't, and Rold
    // reads pages in background tabs, so keep it on (it hid Mercado Libre reads coming back empty).
    ignoreDefaultArgs: ['--disable-extensions', '--enable-automation', '--disable-background-timer-throttling', '--disable-backgrounding-occluded-windows', '--disable-renderer-backgrounding'],
    args: [`--disable-extensions-except=${ext}`, `--load-extension=${ext}`, '--no-first-run', '--edge-skip-compat-layer-relaunch', `--window-size=${size}`,
      // Stores turn a browser away when it says it is headless.
      ...(headful ? [] : ['--user-agent=Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/142.0.0.0 Safari/537.36 Edg/142.0.0.0']), ...args],
  });
  const target = await browser.waitForTarget((t) => t.type() === 'service_worker' && /^chrome-extension:.*background\.js$/.test(t.url()), { timeout: 20000 });
  const sw = await target.worker();
  // On a busy computer the worker is there before its chrome API is.
  for (let i = 0; i < 40 && !(await sw.evaluate(() => !!globalThis.chrome?.storage)); i++) await sleep(250);
  const id = new URL(target.url()).host;
  if (bridge) {
    const newPage = browser.newPage.bind(browser);
    browser.newPage = async (options) => { const page = await newPage(options); await useBridgeHere(page); return page; };
  }
  return { browser, sw, id, base: `chrome-extension://${id}` };
}
