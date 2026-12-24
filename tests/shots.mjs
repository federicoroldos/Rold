// The screenshots in README.md and the stores, taken from the real Rold: it does each task below with
// a real model, in an empty browser profile.
//
//   cd tests && npm install
//   node shots.mjs                      all of them (a few minutes)
//   node shots.mjs settings,routines    only some: agent, computer-use, settings, share, routines
//
// It needs a signed-in CLI and the bridge set up for this folder's Rold, like e2e/run.mjs. Rold is told
// it's in New York, so prices are in dollars and nothing shows where the pictures were taken. Look at
// every picture before committing it. The browser profile stays in the temporary folder it prints.
// Env: BROWSER, PROVIDER (claudecli), MODEL, TZ_EMU.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import puppeteer from 'puppeteer-core';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const README = path.join(REPO, '.github/assets');
const STORE = path.join(REPO, 'store/images');
const PROVIDER = process.env.PROVIDER || 'claudecli';
const MODEL = process.env.MODEL || 'claude-sonnet-5-6';
const ZONE = process.env.TZ_EMU || 'America/New_York';
const only = (process.argv[2] || '').split(',').filter(Boolean);
const want = (name) => !only.length || only.includes(name);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const exe = process.env.BROWSER || [process.env['PROGRAMFILES(X86)'], process.env.PROGRAMFILES]
  .map((p) => `${p}/Microsoft/Edge/Application/msedge.exe`).find((p) => fs.existsSync(p));

const TASKS = {
  agent: 'Compare the MacBook Air M5, ThinkPad X1 Carbon and Dell XPS 13 for programming, in one short table: price first, then the main specs.',
  'computer-use': 'Open https://excalidraw.com and draw our signup flow: three boxes, Sign up, Verify email and Welcome, joined by arrows.',
  gift: 'Five gift ideas for a sister who just started gardening. One line each.',
  trip: 'Plan a relaxed Saturday in Lisbon: morning, afternoon and evening. Keep it short.',
};
const needed = ['gift', 'trip', ...(want('agent') || want('share') ? ['agent'] : []), ...(want('computer-use') ? ['computer-use'] : [])];

const PROFILE = fs.mkdtempSync(path.join(os.tmpdir(), 'rold-shots-'));
console.log(`Profile: ${PROFILE}`);
const browser = await puppeteer.launch({
  executablePath: exe, headless: 'new', userDataDir: PROFILE, defaultViewport: null,
  ignoreDefaultArgs: ['--disable-extensions'],
  args: [`--disable-extensions-except=${REPO}`, `--load-extension=${REPO}`, '--no-first-run', '--edge-skip-compat-layer-relaunch', '--lang=en-US', '--window-size=1440,900',
    '--user-agent=Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/142.0.0.0 Safari/537.36 Edg/142.0.0.0'],
});
try {
  const target = await browser.waitForTarget((t) => t.type() === 'service_worker' && /background\.js$/.test(t.url()), { timeout: 20000 });
  const url = `chrome-extension://${new URL(target.url()).host}/newtab.html`;
  const open = async (to = url) => {
    const page = await browser.newPage();
    await page.emulateTimezone(ZONE);
    await page.goto(to);
    await sleep(1200);
    return page;
  };
  const get = (page, key) => page.evaluate((k) => chrome.storage.local.get(k).then((x) => x[k]), key);

  // Rold finds the CLIs on its own.
  const home = await open();
  console.log(`Rold: ${await home.evaluate(() => chrome.runtime.id)}`);
  for (let i = 0; !(await get(home, 'settings'))?.providers?.[PROVIDER]?.connected; i++) {
    if (i > 40) throw new Error(`${PROVIDER} did not connect: run node native/install.mjs with the id above.`);
    await sleep(500);
  }
  // The other CLIs on this computer, each with its check in the Settings picture.
  for (let i = 0; i < 40 && Object.values((await get(home, 'settings')).providers).filter((p) => p.connected).length < 3; i++) await sleep(500);
  await sleep(1000);
  await home.evaluate(async (provider, model) => {
    const { settings } = await chrome.storage.local.get('settings');
    Object.assign(settings, { provider, theme: 'light' });
    settings.providers[provider].model = model;
    // A CLI gets its check once it has a model.
    for (const p of Object.values(settings.providers)) if (p.connected && !p.model) p.model = p.models[0];
    await chrome.storage.local.set({ settings, newsSeen: chrome.runtime.getManifest().version });
  }, PROVIDER, MODEL);
  await home.goto('about:blank');

  // Every task at once, each in a Rold tab of its own.
  const chats = {};
  await Promise.all(needed.map(async (key, i) => {
    await sleep(i * 1500);
    const page = await open();
    await page.type('#input', TASKS[key]);
    await page.keyboard.press('Enter');
    const start = Date.now();
    for (;;) {
      await sleep(1000);
      const c = Object.entries(await page.evaluate(() => chrome.storage.local.get(null))).filter(([k]) => k.startsWith('chat:')).map(([, x]) => x).find((x) => x.messages?.[0]?.text === TASKS[key]);
      const last = c?.messages.at(-1);
      if (last?.role === 'assistant' && last.text && await page.$('#sendBtn:not(.stop)')) {
        chats[key] = c.id;
        console.log(`${key}: ${Math.round((Date.now() - start) / 1000)} s${last.error ? `, ERROR ${last.error}` : ''}`);
        break;
      }
      if (Date.now() - start > 5 * 60000) throw new Error(`${key} took too long`);
    }
    await sleep(2500); // the title
    await page.close();
  }));

  // One picture for the README (2880 × 1800) and one for the stores (1280 × 800).
  const shoot = async (page, readme, store) => {
    const take = async (width, height, deviceScaleFactor, file) => {
      await page.setViewport({ width, height, deviceScaleFactor });
      await sleep(600);
      await page.evaluate(() => { for (const el of document.querySelectorAll('*')) if (el.scrollTop) el.scrollTop = 0; });
      await sleep(200);
      await page.screenshot({ path: file });
    };
    if (readme) await take(1440, 900, 2, path.join(README, readme));
    if (store) await take(1280, 800, 1, path.join(STORE, store));
  };

  if (want('agent')) await shoot(await open(`${url}#chat=${chats.agent}`), 'agent.png', 'screenshot-1-agent.png');
  if (want('computer-use')) {
    const page = await open(`${url}#chat=${chats['computer-use']}`);
    await shoot(page, null, 'screenshot-2-computer-use.png');
  }
  if (want('settings')) {
    const page = await open();
    await page.evaluate(() => document.querySelector('#openSettings').click());
    await sleep(800);
    await shoot(page, 'settings.png', 'screenshot-3-settings.png');
  }
  if (want('share')) {
    // The page Share would save, opened as a file.
    const page = await open(`${url}#chat=${chats.agent}`);
    await page.evaluate(() => {
      const real = Object.getOwnPropertyDescriptor(HTMLIFrameElement.prototype, 'contentWindow');
      Object.defineProperty(HTMLIFrameElement.prototype, 'contentWindow', {
        get() { const w = real.get.call(this); return { postMessage: (m, to) => { window.sharedPage = m.html; w.postMessage(m, to); } }; },
      });
      [...document.querySelectorAll('button')].find((b) => /share/i.test(b.title)).click();
    });
    await page.waitForFunction(() => window.sharedPage, { timeout: 10000 });
    // Without the sources: a long list would push the answer out of the picture.
    await page.evaluate(() => { window.sharedPage = ''; document.querySelector('#shareModal [data-s="sources"]')?.click(); });
    await page.waitForFunction(() => window.sharedPage, { timeout: 10000 });
    const file = path.join(PROFILE, 'shared.html');
    fs.writeFileSync(file, await page.evaluate(() => window.sharedPage));
    const shared = await browser.newPage();
    await shared.goto(pathToUrl(file));
    await shoot(shared, 'share.png', 'screenshot-4-share.png');
  }
  if (want('routines')) {
    const page = await open();
    await page.evaluate(async () => {
      const { saveRoutine } = await import('./js/storage.js');
      const { nextRunTime } = await import('./js/routines.js');
      const add = (id, name, instructions, schedule) => saveRoutine({ id, name, instructions, kind: 'cron', schedule, active: true, created: Date.now(), nextRun: nextRunTime(schedule), runs: [] });
      await add('r1', 'Morning tech news', 'The three biggest tech stories today, one line each.', { type: 'daily', time: '08:00' });
      await add('r2', 'Watch the euro', 'How many US dollars is one euro today? One line.', { type: 'interval', minutes: 240 });
      document.querySelector('#openRoutines').click();
    });
    await sleep(800);
    const count = (await page.$$('[data-rrun]')).length;
    for (let i = 0; i < count; i++) {
      await page.evaluate((n) => document.querySelectorAll('[data-rrun]')[n].click(), i);
      await sleep(1500);
    }
    for (let i = 0; i < 120; i++) {
      const all = Object.values(await get(page, 'routines') || {});
      if (all.every((r) => r.runs?.[0] && r.runs[0].status !== 'running')) { console.log(`routines: ${all.map((r) => r.runs[0].status)}`); break; }
      await sleep(1000);
    }
    await page.reload();
    await sleep(1200);
    await page.evaluate(() => document.querySelector('#openRoutines').click());
    await sleep(800);
    await shoot(page, null, 'screenshot-5-routines.png');
  }
} finally {
  await browser.close().catch(() => {});
}

function pathToUrl(file) { return `file:///${file.replace(/\\/g, '/')}`; }
