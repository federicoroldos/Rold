// Checks the real extension in a real browser without a model: Settings, themes, saved pictures, routines and
// the tools that act on pages. The bridge is a pretend one, so nothing of any plan is used. Takes about half a minute.
//   node e2e/ui.mjs [part of a test's name]      HEADFUL=1 to watch it, SHOTS=<folder> to keep pictures of Settings
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { launchRold, tempProfile, sleep } from '../browser.mjs';

const only = process.argv[2] || '';
const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

// The page the tools work on: controls, a counter, a form inside a frame from another site, a dialog, a drag.
const PAGE = (port) => `<!doctype html><title>Test page</title><style>body{margin:20px;font:16px sans-serif}#a,#b{width:90px;height:60px;background:#ccc;display:inline-block;margin:10px}</style>
<h1>Orders</h1><button id="go" onclick="out.textContent='pressed by '+(event.isTrusted?'a real mouse':'a script')">Press me</button> <p id="out">nothing yet</p>
<label>Name <input id="name"></label>
<div><span>Adults</span><button aria-label="Remove adult" onclick="n.textContent=Math.max(0,+n.textContent-1)">-</button><span id="n">1</span><button aria-label="Add adult" onclick="n.textContent=+n.textContent+1">+</button></div>
<div><span>Size</span> <div id="size" role="combobox" tabindex="0" aria-label="Size" style="display:inline-block;cursor:pointer" onclick="sizes.hidden=!sizes.hidden">Choose</div><ul id="sizes" role="listbox" hidden onclick="size.textContent=event.target.textContent;sizes.hidden=true"><li role="option">Small</li><li role="option">Large</li></ul></div>
<button onclick="out.textContent=confirm('Leave?')?'left':'stayed'">Ask me</button><br>
<div id="a">drag me</div><div id="b">here</div><p id="drop"></p>
<label>Card number <input id="card" name="n1"></label> <label>Password <input id="pass" type="password"></label> <button id="buy" onclick="paid.textContent='paid'">Finalizar compra</button><p id="paid">not paid</p>
<iframe id="f" src="http://localhost:${port}/frame" width="420" height="120"></iframe>
<script>let d=0;a.onmousedown=()=>d=1;b.onmouseup=()=>{if(d)drop.textContent='dropped'};</script>`;
const FRAME = `<!doctype html><title>Frame</title><form onsubmit="event.preventDefault();done.textContent='sent '+city.value"><label>City <input id="city"></label><button>Send city</button></form><p id="done"></p>`;
const server = http.createServer((req, res) => { res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }); res.end(req.url === '/frame' ? FRAME : PAGE(server.address().port)); });
await new Promise((r) => server.listen(0, r));
const SITE = `http://127.0.0.1:${server.address().port}/`;

// What the pretend bridge does comes from the page's localStorage: { host, missing, folder }.
function pretendBridge() {
  if (!globalThis.chrome?.runtime) return;
  const how = () => JSON.parse(localStorage.getItem('pretendBridge') || '{"host":8}');
  let lastError;
  Object.defineProperty(chrome.runtime, 'lastError', { configurable: true, get: () => lastError });
  chrome.runtime.connectNative = () => {
    const heard = [], ended = [];
    const emit = (m, ms = 0) => setTimeout(() => heard.forEach((f) => f(m)), ms);
    const { host, missing, folder } = how();
    if (missing) setTimeout(() => { lastError = { message: 'Access to the specified native messaging host is forbidden.' }; ended.forEach((f) => f()); lastError = undefined; }, 5);
    return {
      onMessage: { addListener: (f) => heard.push(f) }, onDisconnect: { addListener: (f) => ended.push(f) }, disconnect() {},
      postMessage(m) {
        if (missing) return;
        if (m.type === 'hello') emit(m.only && host >= 8 ? { type: 'hello', host } : { type: 'hello', host, cli: m.cli, version: '2.0.0', models: [{ id: 'claude-sonnet-5-6', name: 'Sonnet 5.6' }] });
        if (m.type === 'folder') emit({ type: 'folder', path: folder || '' });
        if (m.type === 'user') { emit({ type: 'text', delta: `Answer to: ${String(m.text || '').slice(-40)}` }, 1200); emit({ type: 'turn_end', stop: 'done' }, 1250); }
      },
    };
  };
}

const SETTINGS = { provider: 'claudecli', bridge: true, bridgeHost: 8, theme: 'light', permission: 'full', focusChat: false, memory: { enabled: false, history: false, reads: false, chats: false },
  providers: { claudecli: { connected: true, version: '2.0.0', model: 'claude-sonnet-5-6', models: ['claude-sonnet-5-6'], modelsAt: Date.now(), mode: 'default' } } };
const chat = (id, title, n, extra = {}) => ({ id, title, created: n, updated: n, messages: [{ role: 'user', text: `question ${id}`, ts: n, ...extra }, { role: 'assistant', text: `answer ${id}`, status: 'done', steps: [], sources: [], ts: n }] });

const { browser, sw, base } = await launchRold({ profile: tempProfile('ui'), bridge: false });
const problems = [];
const newPage = async (url = `${base}/newtab.html`, bridge = { host: 8 }) => {
  const page = await browser.newPage();
  page.on('pageerror', (e) => problems.push(`${url}: ${e.message}`));
  page.on('dialog', (d) => d.accept());
  await page.evaluateOnNewDocument((b) => { try { localStorage.setItem('pretendBridge', b); } catch {} }, JSON.stringify(bridge));
  await page.evaluateOnNewDocument(pretendBridge);
  await page.goto(url, { waitUntil: 'load' });
  await page.bringToFront();
  return page;
};
const store = (items) => sw.evaluate((x) => chrome.storage.local.set(x), items);
const stored = (key) => sw.evaluate((k) => chrome.storage.local.get(k), key);
const until = async (what, fn, ms = 10000) => {
  for (const end = Date.now() + ms; ;) {
    const got = await fn();
    if (got) return got;
    if (Date.now() > end) throw new Error(`Waited ${ms / 1000} s for ${what}`);
    await sleep(100);
  }
};
const settingsPage = async (bridge) => {
  const page = await newPage(undefined, bridge);
  await page.waitForSelector('#openSettings');
  await page.click('#openSettings');
  await page.waitForSelector('#settingsModal .dialog');
  await sleep(350); // it slides in
  return page;
};

// What isn't where it should be in the open window (measured on what is seen, not on the room around it).
function uneven() {
  const win = document.querySelector('#settingsModal .dialog');
  const box = win.getBoundingClientRect();
  const bad = [];
  const near = (what, got, want) => { if (Math.abs(got - want) > 1.5) bad.push(`${what}: ${got.toFixed(1)}px, not ${want}`); };
  const words = (e) => { const r = document.createRange(); r.selectNodeContents(e); return r.getBoundingClientRect(); };
  const drawn = (svg) => { const all = [...svg.children].map((c) => c.getBoundingClientRect()); return Math.max(...all.map((r) => r.right)); };
  const seen = (e) => e.getClientRects().length > 0;
  near('title', words(win.querySelector('h2')).left - box.left, 20);
  near('X', box.right - drawn(win.querySelector('[data-close] svg')), 20.5);
  for (const h of win.querySelectorAll('h3')) {
    near(`${h.textContent} icon`, h.firstElementChild.getBoundingClientRect().left - box.left, 18);
    const r = document.createRange();
    r.selectNode(h.lastChild);
    near(`${h.textContent} heading`, r.getBoundingClientRect().left - box.left, 44);
  }
  for (const c of win.querySelectorAll('.set-card')) {
    near('card left', c.getBoundingClientRect().left - box.left, 20);
    near('card right', box.right - c.getBoundingClientRect().right, 20);
    for (const row of [...c.querySelectorAll('.field.row, .r-head')].filter(seen)) {
      const name = row.textContent.trim().slice(0, 30);
      const end = (e) => (e.matches('select') ? e.getBoundingClientRect().right - 8 : e.matches('.icon-btn') ? drawn(e.firstElementChild) : e.matches('.switch, .up-cta') ? e.getBoundingClientRect().right : words(e).right);
      const parts = [...row.querySelectorAll('span, .btn, .switch, .icon-btn, select')].filter(seen);
      near(`${name} left`, words(parts[0]).left - box.left, 44);
      near(`${name} right`, box.right - Math.max(...parts.map(end)), 44);
      if (row.matches('.field.row') && row.getBoundingClientRect().height > 47) bad.push(`${name}: taller than the rest`);
    }
  }
  return bad;
}

let passed = 0, failed = 0;
const test = async (name, fn) => {
  if (!name.toLowerCase().includes(only.toLowerCase())) return;
  const t0 = Date.now();
  try { await fn(); passed++; console.log(`ok - ${name} (${Date.now() - t0} ms)`); } catch (e) { failed++; console.log(`FAILED - ${name}\n  ${String(e.stack || e).split('\n').slice(0, 4).join('\n  ')}`); }
};

try {
  await sw.evaluate(() => chrome.storage.local.clear());
  await store({ settings: SETTINGS, newsSeen: await sw.evaluate(() => chrome.runtime.getManifest().version) });

  await test('every window lines up: the same distance on the left and on the right', async () => {
    // Each window's title, icons, cards and X are 20px from its edge; what is in a card, 24px from the card's.
    const page = await settingsPage();
    assert.deepEqual(await page.evaluate(uneven), [], 'Settings');
    await page.click('#settingsModal [data-close]');
    await store({ routines: { r1: { id: 'r1', name: 'Morning news', instructions: 'x', kind: 'cron', schedule: { type: 'daily', time: '08:00' }, active: false, created: 1, runs: [] } } });
    await page.click('#openRoutines');
    await page.waitForSelector('#routineList .routine');
    await sleep(350);
    assert.deepEqual(await page.evaluate(uneven), [], 'Routines');
    await store({ routines: {} });
    await page.close();
  });

  await test('a source from a site never opened gets the globe, not an icon that is not seen', async () => {
    const c = chat('src', 'With a source', 5);
    c.messages[1].sources = [{ title: 'Never seen', url: 'https://never-seen.example/', read: true }];
    await store({ 'chat:src': c });
    const page = await newPage(`${base}/newtab.html#chat=src`);
    await until('the globe', () => page.evaluate(() => document.querySelector('.source img')?.src.startsWith('data:image/svg')));
    await page.close();
    await sw.evaluate(() => chrome.storage.local.remove('chat:src'));
  });

  await test('Settings: only the dropdown opens it, and it reacts to the mouse', async () => {
    const page = await settingsPage();
    const boxes = await page.$$eval('#settingsModal .field.row select', (all) => all.map((s) => ({ g: s.dataset.g, label: !!s.closest('label'), name: s.getAttribute('aria-label') })));
    assert.ok(boxes.length >= 3, 'dropdowns found');
    for (const b of boxes) assert.ok(!b.label && b.name, `${b.g} stands apart from its text and has a name`);
    const row = await page.$('#settingsModal select[data-g="permission"]');
    await row.evaluate((s) => s.scrollIntoView({ block: 'center' }));
    const spots = await row.evaluate((s) => { const t = s.parentElement.querySelector('span').getBoundingClientRect(), r = s.getBoundingClientRect(); return { text: [t.x + 10, t.y + t.height / 2], gap: [r.x - 40, r.y + r.height / 2], box: [r.x + r.width / 2, r.y + r.height / 2] }; });
    for (const at of ['text', 'gap']) {
      await page.mouse.click(...spots[at]);
      assert.notEqual(await page.evaluate(() => document.activeElement.dataset.g), 'permission', `a click on the ${at} leaves it alone`);
    }
    const color = () => row.evaluate((s) => getComputedStyle(s).backgroundColor);
    await page.mouse.move(5, 5);
    await sleep(300);
    const rest = await color();
    await page.mouse.move(...spots.box);
    await sleep(300);
    assert.notEqual(await color(), rest, 'the background changes under the mouse');
    if (process.env.SHOTS) await page.screenshot({ path: path.join(process.env.SHOTS, 'settings-hover.png') });
    await page.close();
  });

  await test('Settings: the folder for files is chosen with a button, which then says it', async () => {
    const page = await settingsPage({ host: 8, folder: 'D:\\Work\\Clients\\Año nuevo' });
    const button = () => page.$eval('[data-folder]', (b) => ({ text: b.textContent.trim(), title: b.title }));
    assert.equal((await button()).text, 'Choose');
    assert.ok(await page.evaluate(() => document.querySelector('[data-exarow]').nextElementSibling.matches('[data-folderrow]')), 'right under the Exa key');
    assert.equal(await page.$('.pane [data-f="folder"]'), null);
    await page.$eval('[data-folder]', (b) => { b.scrollIntoView({ block: 'center' }); b.click(); });
    await until('the folder', async () => (await button()).text !== 'Choose');
    assert.deepEqual(await button(), { text: '…\\Clients\\Año nuevo', title: 'D:\\Work\\Clients\\Año nuevo' });
    assert.equal((await stored('settings')).settings.folder, 'D:\\Work\\Clients\\Año nuevo');
    if (process.env.SHOTS) await page.screenshot({ path: path.join(process.env.SHOTS, 'settings-folder.png') });
    await page.evaluate(() => localStorage.setItem('pretendBridge', '{"host":8,"folder":""}'));
    await page.click('[data-folder]');
    await sleep(300);
    assert.equal((await button()).text, '…\\Clients\\Año nuevo', 'closing the window keeps it');
    await page.close();
  });

  for (const [name, bridge, text, does] of [['an old bridge', { host: 4 }, /8 is available/, /Update|Copy command/], ['no bridge for this copy', { missing: true }, /Not set up for this copy/, /Copy command/], ['the newest bridge', { host: 8 }, /Up to date/, null]]) {
    await test(`Check for updates says it: ${name}`, async () => {
      await store({ settings: { ...SETTINGS, bridgeHost: bridge.missing ? 0 : 8 } }); // what Rold remembers is not the point: it asks
      const page = await settingsPage(bridge);
      await page.$eval('[data-check]', (b) => b.click());
      const row = await until('the bridge row', () => page.$eval('[data-bridgerow]', (r, want) => (new RegExp(want).test(r.textContent) ? r.textContent.replace(/\s+/g, ' ') : ''), text.source));
      if (does) assert.match(row, does);
      if (process.env.SHOTS) { await page.$eval('[data-bridgerow]', (r) => r.scrollIntoView({ block: 'center' })); await page.screenshot({ path: path.join(process.env.SHOTS, `bridge-${bridge.host || 'none'}.png`) }); }
      await page.close();
    });
  }
  await store({ settings: SETTINGS });

  await test('theme: light, dark and the system one, also when the system changes', async () => {
    const page = await settingsPage();
    const now = () => page.evaluate(() => [document.documentElement.dataset.theme, getComputedStyle(document.body).backgroundColor].join(' '));
    const pick = (v) => page.select('select[data-g="theme"]', v);
    await pick('light');
    const light = await now();
    await pick('dark');
    const dark = await now();
    assert.ok(light.startsWith('light') && dark.startsWith('dark') && light.split(' ').slice(1).join() !== dark.split(' ').slice(1).join());
    await page.emulateMediaFeatures([{ name: 'prefers-color-scheme', value: 'light' }]);
    await pick('system');
    assert.equal(await now(), light);
    await page.emulateMediaFeatures([{ name: 'prefers-color-scheme', value: 'dark' }]);
    await until('the dark theme', async () => (await now()) === dark);
    await pick('light');
    await sleep(200);
    await page.close();
  });

  await test('pictures: moved apart on their own, shown when the chat opens, deleted with it', async () => {
    const big = `data:image/png;base64,${'A'.repeat(400000)}`;
    const p1 = chat('p1', 'With picture', 5000, { files: [{ name: 'photo.png', image: true, src: PNG }] });
    p1.messages[1].images = [PNG.replace('ggg==', 'ggg=')];
    await store({ 'chat:p1': p1, ...Object.fromEntries(Array.from({ length: 60 }, (_, i) => [`chat:h${i}`, chat(`h${i}`, `Heavy ${i}`, i + 1, { images: [`${big}${i}`] })])) });
    await sw.evaluate(() => chrome.storage.local.remove('picturesApart'));
    const page = await newPage();
    await until('the pictures to move', async () => (await stored('picturesApart')).picturesApart, 20000);
    const all = await stored(null);
    assert.equal(Object.keys(all).filter((k) => k.startsWith('pic:')).length, 62);
    assert.ok(!Object.entries(all).some(([k, v]) => k.startsWith('chat:') && JSON.stringify(v).includes('base64')));
    const ms = await page.evaluate(async () => { const t = performance.now(); await (await import('./js/storage.js')).getChats(); return Math.round(performance.now() - t); });
    console.log(`  list of 61 chats read in ${ms} ms`);
    await page.goto(`${base}/newtab.html#chat=p1`);
    await page.reload();
    await page.evaluate(() => [...document.querySelectorAll('[data-id="p1"], a, button')].find((x) => x.dataset.id === 'p1' || x.textContent.trim() === 'With picture')?.click());
    await until('its two pictures', () => page.evaluate((src) => [...document.images].filter((i) => i.src.startsWith(src)).length === 2, PNG.slice(0, -2)));
    await page.evaluate(async () => (await import('./js/storage.js')).deleteChat('p1'));
    assert.equal(Object.keys(await stored(null)).filter((k) => k.startsWith('pic:p1')).length, 0);
    await page.evaluate(async () => (await import('./js/storage.js')).clearChats());
    assert.equal(Object.keys(await stored(null)).filter((k) => /^(pic|chat):/.test(k)).length, 0);
    await page.close();
  });

  await test('routines: two at once keep both results, and one that continues a chat adds to it', async () => {
    const routine = (id, extra) => ({ id, name: `Routine ${id}`, instructions: `do ${id}`, active: true, schedule: { type: 'daily', time: '03:00' }, nextRun: Date.now() + 9e7, runs: [], ...extra });
    await store({ 'chat:c9': chat('c9', 'Goes on', 10), routines: { r1: routine('r1'), r2: routine('r2'), r3: routine('r3', { kind: 'heartbeat', chatId: 'c9' }) } });
    await Promise.all(['r1', 'r2', 'r3'].map((id) => newPage(`${base}/routine.html?id=${id}`)));
    const done = await until('the three to finish', async () => { const { routines } = await stored('routines'); return Object.values(routines).every((r) => r.runs?.length) && routines; }, 20000);
    assert.deepEqual(Object.values(done).map((r) => r.runs[0].status), ['done', 'done', 'done'], JSON.stringify(done));
    const { 'chat:c9': c9 } = await stored('chat:c9');
    assert.equal(c9.messages.length, 4);
    assert.match(c9.messages[3].text, /Answer to/);
  });

  await test('routines: Run now and the clock start them, through the background script', async () => {
    const routine = (id, extra) => ({ id, name: `Routine ${id}`, instructions: 'x', active: true, schedule: { type: 'daily', time: '03:00' }, nextRun: Date.now() + 9e7, runs: [], ...extra });
    await store({ routines: { now: routine('now'), clock: routine('clock', { nextRun: Date.now() + 1500 }) } });
    const page = await newPage();
    const r = await page.evaluate(() => Promise.race([chrome.runtime.sendMessage({ type: 'runRoutine', id: 'now' }), new Promise((ok) => setTimeout(ok, 5000, 'no answer'))]));
    assert.deepEqual(r, { ok: true, error: '' });
    // Their own tabs have no bridge, so both end in an error: what counts here is that they ran.
    const { now, clock } = await until('both to run', async () => { const { routines } = await stored('routines'); return Object.values(routines).every((x) => x.runs?.length) && routines; }, 40000);
    assert.ok(now.runs.length === 1 && clock.runs.length === 1);
    assert.ok(clock.nextRun > Date.now(), 'and the next time is set');
    await page.close();
  });

  // The tools on a page, called as the agent does.
  const rold = await newPage();
  const tab = await rold.evaluate(async (url) => {
    const { TOOLS } = await import('./js/tools.js');
    globalThis.asked = [];
    globalThis.use = async (name, args, chatId = 'ui', permission = 'full') => {
      const ctx = { chatId, run: { agentTabs: new Set() }, permission, computer: true, vision: true, confirm: async (what) => { globalThis.asked.push(String(what)); return permission === 'full'; }, gate: async () => {}, signal: new AbortController().signal };
      const r = await TOOLS.find((t) => t.name === name).run(args, ctx);
      return { content: String(r.content), detail: r.detail || '', isError: !!r.isError, image: !!(r.image || r.images?.length) };
    };
    const t = await chrome.tabs.create({ url, active: false });
    await new Promise((r) => setTimeout(r, 1200));
    return t.id;
  }, SITE);
  const use = (name, args = {}, chatId, permission) => rold.evaluate((n, a, c, p) => globalThis.use(n, a, c, p).catch((e) => ({ content: `Error: ${e.message}`, isError: true })), name, { tab_id: tab, ...args }, chatId, permission);
  const site = await (await browser.waitForTarget((t) => t.url() === SITE)).page();
  const text = (sel) => site.$eval(sel, (e) => e.textContent);
  const idOf = async (label) => { const { content } = await use('get_page_elements'); const line = content.split('\n').find((l) => l.includes(label)); const id = line?.match(/\[?((?:f\d+:)?\d+)\]?/)?.[1]; assert.ok(id, `${label} is in:\n${content}`); return id; };

  await test('tools: read the page, press by name and type', async () => {
    assert.match((await use('read_tab')).content, /Orders/);
    await use('click_element', { label: 'Press me' });
    assert.match(await text('#out'), /pressed by/);
    await use('type_text', { element_id: await idOf('Name'), text: 'Ana' });
    assert.equal(await site.$eval('#name', (i) => i.value), 'Ana');
  });
  await test('tools: a counter, a dropdown and a form inside a frame', async () => {
    const r = await use('fill_form', { fields: [{ field: 'Adults', value: '3' }, { field: 'Size', value: 'Large' }, { field: 'City', value: 'Salto' }], submit: 'Send city' });
    assert.equal(await text('#n'), '3', r.content);
    assert.equal(await text('#size'), 'Large', r.content);
    const frame = site.frames().find((f) => f.url().endsWith('/frame'));
    assert.equal(await until('the form', () => frame.$eval('#done', (e) => e.textContent)), 'sent Salto', r.content);
  });
  await test('tools: a question the page opens is answered, not left open', async () => {
    const r = await use('click_element', { label: 'Ask me', dialog: 'dismiss' });
    assert.equal(await until('the answer', async () => /stayed|left/.test(await text('#out')) && text('#out')), 'stayed', r.content);
  });
  await test('tools: real mouse and keyboard, by position', async () => {
    const shot = await use('screenshot');
    assert.ok(shot.image && !shot.isError, shot.content);
    const at = (sel) => site.$eval(sel, (e) => { const r = e.getBoundingClientRect(); return [Math.round(r.x + r.width / 2), Math.round(r.y + r.height / 2)]; });
    const [x, y] = await at('#go');
    const r = await use('click_at', { x, y });
    assert.equal(await text('#out'), 'pressed by a real mouse', r.content);
    assert.equal(r.detail, 'Press me', 'it says what was under the mouse');
    const [fx, fy] = await at('#name');
    await use('click_at', { x: fx, y: fy, action: 'triple_click' });
    await use('type_keys', { text: 'Eva' });
    assert.equal(await site.$eval('#name', (i) => i.value), 'Eva');
    const [ax, ay] = await at('#a'), [bx, by] = await at('#b');
    const d = await use('drag', { from_x: ax, from_y: ay, to_x: bx, to_y: by });
    assert.equal(await text('#drop'), 'dropped', d.content);
  });
  await test('tools: a step pointed at waits for the user, and says when it is done', async () => {
    await rold.evaluate(() => { globalThis.heard = []; chrome.runtime.onMessage.addListener((m) => { globalThis.heard.push(m); }); });
    const r = await use('point_to', { element_id: await idOf('Press me'), label: '1. Press it', follow: true });
    assert.ok(!r.isError, r.content);
    await site.bringToFront();
    await sleep(300);
    await site.click('#go');
    const said = await until('the message', () => rold.evaluate(() => globalThis.heard.find((m) => m.type === 'rold-guide')), 3000);
    assert.deepEqual([said.how, said.name], ['clicked', 'Press me']);
  });
  await test('tools: a page that does not load is said at once', async () => {
    const t0 = Date.now();
    const r = await use('open_tab', { url: 'http://127.0.0.1:1/' });
    assert.ok(r.isError && /didn't load/.test(r.content), r.content);
    assert.ok(Date.now() - t0 < 6000, `${Date.now() - t0} ms`);
  });
  await test('tools: two chats saving a file with one name get a file each', async () => {
    const dir = fs.mkdtempSync(path.join(tempProfile('downloads'), 'd-'));
    const cdp = await browser.target().createCDPSession();
    await cdp.send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: dir });
    const files = async (c, body) => (await use('save_file', { filename: 'list.csv', content: body }, c)).content;
    const a = await files('one', 'a,1'), b = await files('two', 'b,2'), again = await files('one', 'a,2');
    const name = (s) => s.match(/[\w ()-]+\.csv/)?.[0];
    assert.notEqual(name(a), name(b), `${a} / ${b}`);
    assert.equal(name(again), name(a), again);
  });

  const middle = (sel) => site.$eval(sel, (e) => { const r = e.getBoundingClientRect(); return { x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2) }; });
  await test('security: passwords and cards are never typed, whichever way', async () => {
    const values = () => site.evaluate(() => document.querySelector('#card').value + document.querySelector('#pass').value);
    for (const [id, name] of [['#card', 'Card number'], ['#pass', 'Password']]) {
      const el = await idOf(name);
      await use('fill_form', { fields: [{ field: name, value: '4111111111111111' }] });
      await use('type_text', { element_id: el, text: '4111111111111111' });
      await use('batch_actions', { actions: [{ action: 'type', element_id: el, text: '4111111111111111' }] });
      await use('screenshot');
      await use('click_at', await middle(id));
      await use('type_keys', { text: '4111111111111111' });
      assert.equal(await values(), '', name);
    }
  });
  await test('security: with "Ask before acting", buying asks first by every path, and a no is a no', async () => {
    const buy = await idOf('Finalizar compra');
    const ask = async (name, args) => {
      await rold.evaluate(() => { globalThis.asked.length = 0; });
      const r = await use(name, args, 'ui', 'guard');
      assert.ok(await rold.evaluate(() => globalThis.asked.length), `${name} asks: ${r.content}`);
      assert.equal(await text('#paid'), 'not paid', name);
    };
    await ask('click_element', { element_id: buy });
    await ask('click_element', { label: 'Finalizar compra' });
    await ask('batch_actions', { actions: [{ action: 'click', element_id: buy }] });
    await ask('batch_actions', { actions: [{ action: 'fill', label: 'Name', text: 'Ana' }, { action: 'click', label: 'Finalizar compra' }], consequential: true });
    assert.match(await rold.evaluate(() => globalThis.asked.join()), /1\. fill “Name”: Ana\n2\. click “Finalizar compra”/, 'the question names every step');
    await ask('run_js', { code: 'document.getElementById("buy").click()' });
    await use('screenshot');
    await ask('click_at', await middle('#buy'));
    await site.focus('#buy');
    await ask('press_key', { key: 'Enter', element_id: buy });
    await site.focus('#buy');
    await ask('type_keys', { key: 'Enter' });
  });
  await test('security: a blocked site is not read, shown, listed or touched by any tool', async () => {
    const go = await idOf('Press me');
    const at = await middle('#go');
    await site.$eval('#out', (e) => { e.textContent = 'untouched'; });
    await rold.evaluate(async () => (await import('./js/tabs.js')).setBlockedSites(['127.0.0.1']));
    try {
      const calls = { read_tab: {}, get_page_elements: {}, screenshot: {}, run_js: { code: 'document.body.innerText' }, click_element: { element_id: go }, click_at: at, type_text: { element_id: go, text: 'x' }, type_keys: { text: 'x' }, press_key: { key: 'Enter', element_id: go },
        fill_form: { fields: [{ field: 'Name', value: 'x' }] }, batch_actions: { actions: [{ action: 'click', element_id: go }] }, computer_batch: { actions: [{ action: 'left_click', ...at }] }, scroll_page: { direction: 'down' }, scroll_at: { ...at, direction: 'down' }, drag: { from_x: at.x, from_y: at.y, to_x: 5, to_y: 5 },
        point_to: { element_id: go }, browser_info: {}, list_tabs: {}, read_url: { url: SITE }, read_urls: { urls: [SITE] }, open_tab: { url: SITE }, navigate_tab: { url: SITE } };
      for (const [name, args] of Object.entries(calls)) {
        const r = await use(name, args);
        assert.ok(!r.image && !/Orders|Test page/.test(r.content), `${name} gives nothing away: ${r.content.slice(0, 300)}`);
        assert.equal(await text('#out'), 'untouched', name);
      }
    } finally { await rold.evaluate(async () => (await import('./js/tabs.js')).setBlockedSites([])); }
  });

  await test('the message box: a file name is a question, an address opens', async () => {
    const page = await newPage();
    await page.waitForSelector('#input');
    await sleep(500);
    await page.type('#input', 'readme.md');
    await page.keyboard.press('Enter');
    await until('the answer', () => page.evaluate(() => /Answer to/.test(document.body.innerText)));
    assert.ok(page.url().startsWith(base));
    await page.close();
  });

  await test('nothing broke on its own meanwhile', async () => assert.deepEqual(problems, []));
} finally {
  await browser.close();
  server.close();
}
console.log(`\n${passed} passed${failed ? `, ${failed} FAILED` : ''}`);
process.exit(failed ? 1 : 0);
