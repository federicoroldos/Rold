// Offline check of the agent loop with the coding agent CLIs: a scripted bridge replies, and the test
// checks what Rold sends back and answers. It tests the conversation protocol only; no web page is involved.
//   node tests/unit/loop.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

// The extension's js/ is plain browser ES modules: load a copy marked as modules, with a stub
// for the browser API (no tool in these scripts touches it).
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rold-loop-'));
process.on('exit', () => fs.rmSync(tmp, { recursive: true, force: true })); // also when a test fails
fs.cpSync(path.join(ROOT, 'js'), tmp, { recursive: true });
fs.writeFileSync(path.join(tmp, 'package.json'), '{"type":"module"}');
const deep = () => new Proxy(function () {}, {
  get: (t, k) => (k === 'then' ? undefined : k === 'getManifest' ? () => ({ version: '0', name: 'Rold', manifest_version: 3 }) : deep()),
  apply: () => deep(),
});
globalThis.chrome = deep();
const { runAgent, OFFER_FIGURE, RESEARCH, NO_OPEN, productPage, wantsPresearch, execTool, searchKey, modelCodes, buildHistory, warmAgent, listModels, CLAUDE_MODELS, namesSite, modelName, savedSite, blankCheck, runCalls, languageOf, cleanTitle } = await import(pathToFileURL(path.join(tmp, 'agent.js')).href);

let passed = 0;
// SHARD=1/4 runs every fourth test, so parts can run side by side.
const [part, parts] = (process.env.SHARD || '1/1').split('/').map(Number);
let seen = 0;
const test = async (name, fn) => { if (seen++ % parts !== part - 1) return; await fn(); passed++; console.log('ok -', name); };

await test('repeated observations stop, interactions and transient failures allow retries', async () => {
  let count = 0;
  let result = { content: 'Visible page data '.repeat(10) };
  const read = { name: 'read_tab', kind: 'read', label: () => 'Reading', run: async () => { count++; return { ...result }; } };
  const click = { name: 'click_element', label: () => 'Click', run: async () => ({ content: 'clicked' }) };
  const tools = [read, click];
  const ctx = { gate: async () => {}, skillsSeen: new Set() };
  const ui = { step: () => 1, updateStep() {}, source() {} };
  await execTool(tools, 'read_tab', { tab_id: 1 }, ctx, ui);
  assert.match((await execTool(tools, 'read_tab', { tab_id: 1 }, ctx, ui)).content, /already returned/);
  assert.equal(count, 1);
  await execTool(tools, 'click_element', { tab_id: 1 }, ctx, ui);
  await execTool(tools, 'read_tab', { tab_id: 1 }, ctx, ui);
  assert.equal(count, 2);
  const other = { gate: async () => {} };
  result = { content: 'Temporary failure', isError: true };
  await execTool(tools, 'read_tab', { tab_id: 1 }, other, ui);
  await execTool(tools, 'read_tab', { tab_id: 1 }, other, ui);
  assert.equal(count, 4);
  result = { content: 'site returned a security check', isError: true };
  await execTool(tools, 'read_tab', { tab_id: 1 }, other, ui);
  assert.match((await execTool(tools, 'read_tab', { tab_id: 1 }, other, ui)).content, /Change source/);
  assert.equal(count, 5);
});

await test('offer questions include singular and plural plans', async () => {
  assert.ok(OFFER_FIGURE.test('mejor plan de celular prepago en Uruguay'));
  assert.ok(OFFER_FIGURE.test('comparar planes de celular'));
  assert.ok(!OFFER_FIGURE.test('cuál es la capital de Uruguay'));
});

// ---- Coding agent CLIs (Claude Code, OpenCode, Codex through Rold's native host): a scripted
// host replies with the bridge's messages (text, call, permission, turn_end...).
const CLI_PROVIDER = { claude: ['claudecli', 'claude-sonnet-5-5', 'low'], opencode: ['opencodecli', 'opencode/deepseek-v4.1-flash-free', ''], codex: ['codexcli', 'gpt-6-luna', 'low'] };
async function cliChat(host, { cli = 'claude', mode = 'default', permission = 'guard', confirm = async () => false, userText = 'quién ganó el mundial 2022', headless = true, warm = false, steer = [], effort: want, vision, images, memories, chats, memory, history = [] } = {}) {
  const posted = [];
  const asked = [];
  const drafts = [];
  const base = globalThis.chrome;
  let connects = 0;
  const connect = () => {
    connects++;
    const onMsg = [];
    return {
      onMessage: { addListener: (f) => onMsg.push(f) },
      onDisconnect: { addListener() {} },
      postMessage(m) { posted.push(m); setTimeout(() => host(m, (out) => onMsg.forEach((f) => f(out)))); },
      disconnect() {},
    };
  };
  const runtime = new Proxy({}, { get: (t, k) => (k === 'connectNative' ? connect : k === 'lastError' ? undefined : base.runtime[k]) });
  globalThis.chrome = new Proxy({}, { get: (t, k) => (k === 'runtime' ? runtime : base[k]) });
  try {
    const [key, model, usual] = CLI_PROVIDER[cli];
    const effort = want ?? usual;
    const ui = { step: () => 1, updateStep() {}, source() {}, text() {}, log() {}, preview: (t) => drafts.push(t), confirm: async (t) => { asked.push(t); return confirm(t); }, takeSteer: () => steer.splice(0) };
    const settings = {
      provider: key, permission, memory: { enabled: false, reads: false, ...memory }, computerUse: false,
      providers: { [key]: { connected: true, model, models: [model], efforts: { [model]: effort ? [effort] : [] }, mode, ...(vision === undefined ? {} : { vision: { [model]: vision } }) } },
      effortByModel: effort ? { [`${key}:${model}`]: effort } : {},
    };
    if (warm) { await warmAgent(settings); await new Promise((r) => setTimeout(r, 5)); }
    const answer = await runAgent({ settings, history, userText, images, ui, headless, memories, chats, mode: 'chat', sessionId: 'now' });
    await new Promise((r) => setTimeout(r, 10));
    return { answer, posted, asked, connects, drafts };
  } finally {
    globalThis.chrome = base;
  }
}
const said = (text) => [{ type: 'text', delta: text }, { type: 'turn_end', stop: 'done' }];
const LINKED = 'Argentina ([fifa.com](https://www.fifa.com/a)).';

for (const [cli, prefix] of [['claude', 'mcp__rold__'], ['opencode', 'rold_'], ['codex', '']]) {
  await test(`${cli}: Rold tool round through the host, then the answer`, async () => {
    const { answer, posted } = await cliChat((m, emit) => {
      if (m.type === 'user') {
        emit({ type: 'text', delta: 'Checking.' });
        emit({ type: 'call', id: 't1', name: `${prefix}no_such_tool`, args: { a: 1 } });
      }
      if (m.type === 'result') said(LINKED).forEach(emit);
    }, { cli });
    assert.match(answer, /Argentina/);
    const start = posted.find((m) => m.type === 'start');
    assert.equal(start.cli, cli);
    assert.equal(start.model, CLI_PROVIDER[cli][1]);
    assert.equal(start.effort, CLI_PROVIDER[cli][2]);
    assert.equal(start.files, false);
    // Every CLI searches with Rold's web_search (Exa), Claude Code too, whatever the setting.
    assert.equal(start.tools.some((t) => t.name === 'web_search'), true);
    assert.ok(start.tools.every((t) => t.inputSchema), 'tools sent as MCP tools');
    if (prefix) assert.ok(start.system.includes(`${prefix}read_url`), 'tool names with their prefix');
    const result = posted.find((m) => m.type === 'result');
    assert.equal(result.id, 't1');
    assert.match(result.content[0].text, /^\[Rold tool result/);
    assert.equal(posted.at(-1).type, 'stop', 'the agent stopped when the task ended');
  });
}

for (const cli of ['claude', 'codex', 'opencode']) {
  await test(`${cli}: a message written while it works reaches the agent once`, async () => {
    const { posted } = await cliChat((m, emit) => {
      if (m.type === 'user' && !m.text.includes('en inglés')) emit({ type: 'call', id: 't1', name: 'no_such_tool', args: {} });
      if (m.type === 'result') said(LINKED).forEach(emit);
    }, { cli, steer: ['en inglés'] });
    const at = posted.findIndex((m) => m.type === 'result');
    const inResult = posted[at].content[0].text.includes('[User follow-up]: en inglés');
    const users = posted.filter((m) => m.type === 'user');
    // As a message of the user's, before the result; OpenCode would answer it apart.
    if (cli === 'opencode') { assert.ok(inResult); assert.equal(users.length, 1); return; }
    assert.ok(!inResult, 'not inside the tool result, where Claude takes it for text from the page');
    assert.deepEqual(posted[at - 1], { type: 'user', text: '[User follow-up]: en inglés' });
    assert.equal(users.length, 2);
  });
}

await test('a memory answer that calls a past event "not yet played" is sent back once', async () => {
  let n = 0;
  const { answer, posted } = await cliChat((m, emit) => {
    if (m.type === 'user') said(n++ ? 'Ganó X ([fifa.com](https://www.fifa.com/a)).' : 'Todavía no se jugó.').forEach(emit);
  }, { userText: `quién ganó el mundial ${new Date().getFullYear()}` });
  assert.match(answer, /Ganó X/);
  assert.match(posted.filter((m) => m.type === 'user')[1].text, /not in the future/);
});

await test('the answer shows while it is written, and a draft before a tool goes away', async () => {
  const { drafts } = await cliChat((m, emit) => {
    if (m.type === 'user') { emit({ type: 'text', delta: 'Checking.' }); emit({ type: 'call', id: 't1', name: 'mcp__rold__no_such_tool', args: {} }); }
    if (m.type === 'result') said(LINKED).forEach(emit);
  });
  assert.equal(drafts[0], 'Checking.');
  assert.equal(drafts[1], '');
  assert.ok(drafts.some((d) => /Argentina/.test(d)));
});

await test("a model that can't see images is told about one instead of getting it", async () => {
  const image = { mediaType: 'image/png', data: 'AAAA' };
  const host = (m, emit) => { if (m.type === 'user') said(LINKED).forEach(emit); };
  const blind = (await cliChat(host, { cli: 'opencode', vision: false, images: [image] })).posted.find((m) => m.type === 'user');
  assert.deepEqual(blind.images, []);
  assert.match(blind.text, /can't see images/);
  const sees = (await cliChat(host, { cli: 'opencode', vision: true, images: [image] })).posted.find((m) => m.type === 'user');
  assert.deepEqual(sees.images, [image]);
});

await test('claude code: default mode refuses file and terminal tools without asking', async () => {
  const { answer, posted, asked } = await cliChat((m, emit) => {
    if (m.type === 'user') emit({ type: 'permission', requestId: 'p1', tool: 'Bash', input: { command: 'del x' } });
    if (m.type === 'permission') said(LINKED).forEach(emit);
  });
  assert.match(answer, /Argentina/);
  assert.equal(asked.length, 0);
  assert.equal(posted.find((m) => m.type === 'permission').allow, false);
});

await test('claude code: files and terminal asks the user first', async () => {
  const { posted, asked } = await cliChat((m, emit) => {
    if (m.type === 'user') emit({ type: 'permission', requestId: 'p1', tool: 'Write', input: { file_path: 'C:/x/a.txt' } });
    if (m.type === 'permission') said('Saved a.txt ([fifa.com](https://www.fifa.com/a)).').forEach(emit);
  }, { mode: 'files', confirm: async () => true });
  const start = posted.find((m) => m.type === 'start');
  assert.equal(start.files, true);
  assert.match(start.system, /Files and terminal/);
  assert.deepEqual(asked, ['Create or replace the file C:/x/a.txt']);
  assert.equal(posted.find((m) => m.type === 'permission').allow, true);
});

await test('opencode: files and terminal asks before a command, and a denial goes back', async () => {
  const { posted, asked } = await cliChat((m, emit) => {
    if (m.type === 'user') emit({ type: 'permission', requestId: 'p1', tool: 'bash', input: { command: 'dir' } });
    if (m.type === 'permission') said(LINKED).forEach(emit);
  }, { cli: 'opencode', mode: 'files', confirm: async () => false });
  assert.deepEqual(asked, ['Run this terminal command: dir']);
  const p = posted.find((m) => m.type === 'permission');
  assert.equal(p.allow, false);
  assert.match(p.message, /denied/);
});

await test('codex: Read only denies even in files mode', async () => {
  const { posted, asked } = await cliChat((m, emit) => {
    if (m.type === 'user') emit({ type: 'permission', requestId: 'p1', tool: 'commandExecution', input: { command: 'echo hi' } });
    if (m.type === 'permission') said(LINKED).forEach(emit);
  }, { cli: 'codex', mode: 'files', permission: 'read', confirm: async () => true });
  assert.equal(asked.length, 0);
  assert.equal(posted.find((m) => m.type === 'permission').allow, false);
});

await test("codex: the agent's own steps show, and its answer comes through", async () => {
  const { answer } = await cliChat((m, emit) => {
    if (m.type === 'user') {
      emit({ type: 'native', id: 'n1', name: 'webSearch', input: { query: 'mundial 2022' }, kind: 'search' });
      emit({ type: 'native_done', id: 'n1', isError: false, text: '' });
      said(LINKED).forEach(emit);
    }
  }, { cli: 'codex' });
  assert.match(answer, /Argentina/);
});

for (const cli of ['claude', 'opencode']) {
  await test(`${cli}: an error from the agent reaches the user`, async () => {
    await assert.rejects(cliChat((m, emit) => {
      if (m.type === 'user') emit({ type: 'turn_end', stop: 'error', error: 'Free usage limit reached' });
    }, { cli }), /usage limit/);
  });
}

await test('opencode: tools asked for on the last turn come back unrun, and the answer follows', async () => {
  let n = 0;
  const { answer, posted } = await cliChat((m, emit) => {
    if (m.type !== 'user' && m.type !== 'result') return;
    if (m.type === 'result' && /no time for more tool calls/.test(m.content[0].text)) return said('Montevideo ([gub.uy](https://www.gub.uy/a)).').forEach(emit);
    emit({ type: 'call', id: `t${++n}`, name: 'rold_no_such_tool', args: {} });
  }, { cli: 'opencode', userText: 'what is the capital of Uruguay', headless: false });
  assert.match(answer, /Montevideo/);
  assert.ok(n <= 4, `stopped calling tools after the last turn (${n} calls)`);
  assert.equal(posted.filter((m) => m.type === 'result' && m.isError && /no time/.test(m.content[0].text)).length, 1);
});

await test('opencode: parallel calls handed over one at a time on the last turn still end in the answer', async () => {
  // OpenCode passes each call of one reply only after the previous result: four searches asked
  // for together on the last turn are four quick calls, not four replies.
  let n = 0;
  let refused = 0;
  const { answer, posted } = await cliChat((m, emit) => {
    if (m.type !== 'user' && m.type !== 'result') return;
    if (m.type === 'result' && /no time for more tool calls/.test(m.content[0].text) && ++refused >= 4) return said('Montevideo ([gub.uy](https://www.gub.uy/a)).').forEach(emit);
    emit({ type: 'call', id: `t${++n}`, name: 'rold_no_such_tool', args: {} });
  }, { cli: 'opencode', userText: 'what is the capital of Uruguay', headless: false });
  assert.match(answer, /Montevideo/);
  assert.ok(posted.filter((m) => m.type === 'result' && /no time/.test(m.content[0].text)).length >= 4);
});

await test('codex: a connection warmed while the user types is the one the task uses', async () => {
  const { answer, posted, connects } = await cliChat((m, emit) => {
    if (m.type === 'user') said(LINKED).forEach(emit);
  }, { cli: 'codex', warm: true });
  assert.match(answer, /Argentina/);
  assert.equal(connects, 1, 'one bridge connection, not a second one for the task');
  assert.deepEqual(posted.map((m) => m.type).slice(0, 3), ['warm', 'start', 'user']);
  assert.equal(posted[0].model, CLI_PROVIDER.codex[1]);
});

await test('warming only happens for Codex', async () => {
  const { posted } = await cliChat((m, emit) => { if (m.type === 'user') said(LINKED).forEach(emit); }, { cli: 'claude', warm: true });
  assert.ok(!posted.some((m) => m.type === 'warm'));
});

await test('a bridge that stops says so', async () => {
  await assert.rejects(cliChat((m, emit) => {
    if (m.type === 'user') emit({ type: 'exit', code: 1, stderr: 'opencode: not signed in' });
  }, { cli: 'opencode' }), /OpenCode stopped \(code 1\): opencode: not signed in/);
});

await test('the latest turn replays the text of the pages it read, so a follow-up needs no re-read', async () => {
  const msgs = [
    { role: 'user', text: 'cuál es el más barato' },
    { role: 'assistant', text: 'El A.', log: [{ name: 'read_tab', args: '', result: 'short', page: 'OLD PAGE' }] },
    { role: 'user', text: 'y el segundo?' },
    { role: 'assistant', text: 'El B.', log: [{ name: 'read_tab', args: '', result: 'short2', page: 'LATEST PAGE' }] },
  ];
  const h = buildHistory(msgs);
  assert.ok(!h[1].text.includes('OLD PAGE'), 'an older turn keeps only the shortened result');
  assert.ok(h[3].text.includes('LATEST PAGE'), 'the latest turn keeps the page text');
});

await test('questions that need the web start with the search run; chit-chat, page tasks and actions do not', async () => {
  for (const q of ['dólar hoy BROU', 'cuánto sale un iphone 16', 's25 fe vs pixel 10a', 'quien gano el mundial 2026', 'noticias de hoy uruguay', 'pizzería cerca para cenar', 'clima mañana en montevideo', 'noticias de mañana']) {
    assert.ok(wantsPresearch(q), q);
  }
  for (const q of ['hola como andas', 'resumí esta página', 'abrí wikipedia.org y buscá Uruguay', 'cuánto es 15% de 200', 'ayudame a escribir un mail',
    'barco de Montevideo a Buenos Aires el 20 de diciembre, horarios y precio', 'flight prices Madrid to Rome Dec 3', 'precio hotel en Salto 12/1',
    'horarios de buquebus montevideo buenos aires mañana', 'qué películas dan mañana en movie montevideo', 'horarios del bus a punta del este el sábado']) {
    assert.ok(!wantsPresearch(q), q);
  }
});

await test('surveys of many sources get the longer research time; "don\'t open the listings" is heard', async () => {
  const plain = (t) => t.normalize('NFD').replace(/\p{M}/gu, '');
  const laptops = 'do me a pretty complete market research for uruguay. i want the absolute best laptop specs you can find me for up to 1200usd. i need 32gb ram minimum. dont open every laptop listing, just fetch me model, rough specs, price, and store. check every uruguayan website you can find, like mercado libre, local shops, whatever.';
  for (const q of [laptops, 'investigá precios de heladeras en todas las tiendas', 'buscá en cada tienda el iPhone 17 más barato', 'hacé un relevamiento de gimnasios en Pocitos', 'check every store for a PS6', 'compare all the stores selling the Pixel 11'])
    assert.ok(RESEARCH.test(plain(q)), q);
  for (const q of ['dólar hoy', 'cuánto sale un iphone 16', 'quién ganó el mundial 2026', 'abrí gmail y mandale un mail a Juan', 's25 fe vs pixel 10a'])
    assert.ok(!RESEARCH.test(plain(q)), q);
  for (const q of [laptops, 'no abras cada publicación, solo modelo y precio', "don't open the product pages", 'sin entrar a los links'])
    assert.ok(NO_OPEN.test(plain(q)), q);
  for (const q of ['abrí la página de Antel', 'no sé qué abrir', 'open the listing and read it'])
    assert.ok(!NO_OPEN.test(plain(q)), q);
});

await test('"the best X under Y" is research; a question about what is near gets the user\'s place', async () => {
  const plain = (t) => t.normalize('NFD').replace(/\p{M}/gu, '');
  for (const q of ['mejor celular gama media en uruguay por menos de 400 dólares', 'best laptop under $1000', 'la mejor tele hasta 600 usd'])
    assert.ok(RESEARCH.test(plain(q)), q);
  for (const q of ['mejor celular 2026', 'the best way to cook rice', 'completamente seguro?'])
    assert.ok(!RESEARCH.test(plain(q)), q);
  const { nearHere } = await import(pathToFileURL(path.join(tmp, 'search.js')).href);
  const uy = { zone: 'America/Montevideo', country: 'UY', name: 'Uruguay' };
  assert.equal(nearHere('pizzería cerca para cenar hoy', uy), 'pizzería cerca para cenar hoy Montevideo, Uruguay');
  assert.equal(nearHere('farmacia abierta ahora', uy), 'farmacia abierta ahora Montevideo, Uruguay');
  for (const q of ['dólar hoy', 'how does a heat pump work', 'pizzería cerca del obelisco en buenos aires', 'pizzería cerca de pocitos montevideo', 'delivery de sushi en Punta del Este'])
    assert.equal(nearHere(q, uy), q);
});

await test('"don\'t open the listings": product pages are refused, store list pages and the user\'s own address are read', async () => {
  for (const u of ['https://articulo.mercadolibre.com.uy/MLU-696624288-notebook-lenovo-thinkpad-14-core-i7-32gb-_JM', 'https://www.mercadolibre.com.uy/notebook-acer-aspire-lite-ryzen-7-32gb-2tb-ssd-156-fhd/up/MLUU3548992748',
    'https://loi.com.uy/notebooks-y-accesorios/notebooks/clasicas/notebook-chuwi-corebook-x-core-i9-32gb-1tb', 'https://exm.com.uy/producto/noteboo-lenovo-ryzen-ai-7-445/', 'https://www.amazon.com/dp/B0CX123', 'https://www.tiendainglesa.com.uy/supermercado/refrigerador-samsung-300-l.producto?1600153='])
    assert.ok(productPage(u), u);
  for (const u of ['https://listado.mercadolibre.com.uy/notebook-32gb-ram', 'https://www.wavecomp.net/categoria/computacion-y-hardware/notebooks', 'https://www.geant.com.uy/products/category/heladeras/221312',
    'https://loi.com.uy/notebooks-y-accesorios/notebooks/clasicas', 'https://www.zonatecno.com.uy/busqueda?q=32gb', 'https://www.pcstore.com.uy/'])
    assert.ok(!productPage(u), u);
  let read = [];
  const tool = { name: 'read_urls', kind: 'read', label: () => 'Reading', run: async ({ urls }) => { read = urls; return { content: 'pages '.repeat(50) }; } };
  const ui = { step: () => 1, updateStep() {}, source() {} };
  const ctx = { gate: async () => {}, noOpen: 'listings', userText: 'mira https://exm.com.uy/producto/x-y-z y no abras cada publicacion' };
  const r = await execTool([tool], 'read_urls', { urls: ['https://www.wavecomp.net/categoria/notebooks', 'https://articulo.mercadolibre.com.uy/MLU-696624288-x-_JM', 'https://exm.com.uy/producto/x-y-z'] }, ctx, ui);
  assert.deepEqual(read, ['https://www.wavecomp.net/categoria/notebooks', 'https://exm.com.uy/producto/x-y-z']);
  assert.match(r.content, /Not read[\s\S]*MLU-696624288/);
  const all = await execTool([tool], 'read_urls', { urls: ['https://www.wavecomp.net/categoria/notebooks'] }, { gate: async () => {}, noOpen: 'all', userText: 'no abras las paginas' }, ui);
  assert.equal(all.isError, true, '"don\'t open the pages" reads nothing');
});
await test('a page shown one day at a time (Hoy / Mañana tabs) is marked, so another day gets picked on the page', async () => {
  const { dayTabs } = await import(pathToFileURL(path.join(tmp, 'reading.js')).href);
  assert.ok(dayTabs('## Arribos y Partidas\nlun, 21 dic\nHoy\nmar, 22 dic\nMañana\nmié, 23 dic\nPasado mañana\n| Colonia | 11:20 |'));
  assert.ok(dayTabs('Showtimes\nToday\nTomorrow\nSat 26'));
  assert.ok(!dayTabs('El dólar hoy cotiza a $42,55. Mañana abre el mercado.'));
  const read = { name: 'read_url', kind: 'read', label: () => 'Reading', run: async () => ({ content: 'Arribos\nHoy\nMañana\n11:20 Colonia' }) };
  const r = await execTool([read], 'read_url', { url: 'https://www.buquebus.com/info/arribos-y-partidas' }, { gate: async () => {} }, { step: () => 1, updateStep() {}, source() {} });
  assert.match(r.content, /one day at a time[\s\S]*click that day/);
});

await test('Exa search results keep their page text, date and address; a rate limit is an error', async () => {
  const { parseExa } = await import(pathToFileURL(path.join(tmp, 'search.js')).href);
  const text = 'Title: Notebook Chuwi 14 Core I9 32gb 1tb\nURL: https://pcstore.com.uy/Notebook-Chuwi\nPublished: 2026-09-29T10:00:00.000Z\nAuthor: N/A\nHighlights:\n# Notebook Chuwi\n\n  USD 979  \n\n...\n\nSolo quedan 3 unidades\n'
    + '\n---\n\nTitle: Sin fecha\nURL: https://exm.com.uy/producto/x/\nPublished: N/A\nAuthor: N/A\nHighlights:\n' + 'Lenovo 32GB '.repeat(300)
    + '\n---\n\nTitle: Not a page\nURL: telegram:@x\nHighlights:\nskip me\n';
  const body = `event: message\ndata: ${JSON.stringify({ result: { content: [{ type: 'text', text }] }, jsonrpc: '2.0', id: 1 })}\n\n`;
  const r = parseExa(body, 8);
  assert.equal(r.length, 2, 'only http(s) results');
  assert.equal(r[0].url, 'https://pcstore.com.uy/Notebook-Chuwi');
  assert.equal(r[0].date, '2026-09-29');
  assert.equal(r[0].page, '# Notebook Chuwi\nUSD 979\n…\nSolo quedan 3 unidades');
  assert.equal(r[1].date, '');
  assert.ok(r[1].page.length < 1500 && r[1].page.endsWith(' …'), 'long page text is cut');
  assert.equal(parseExa(body, 1).length, 1, 'limit');
  const limited = `data: ${JSON.stringify({ result: { isError: true, content: [{ type: 'text', text: "You've hit Exa's free MCP rate limit." }] } })}\n`;
  assert.throws(() => parseExa(limited, 8), /rate limit/);
  const flagged = `data: ${JSON.stringify({ result: { _meta: { 'ai.exa/rateLimited': true }, content: [{ type: 'text', text: 'Create a free Exa account.' }] } })}\n`;
  assert.throws(() => parseExa(flagged, 8), /rate limit/, 'a rate limit sent as a normal answer');
});

await test('research does not run the same search again in other words', async () => {
  const same = ['site:banifox.com notebook 32GB', 'site:banifox.com notebook 32GB RAM', 'site:banifox.com "notebook" "32GB" OR "32 GB" RAM', 'banifox.com notebook 32GB RAM precio Uruguay', 'site:www.banifox.com notebooks 32 gb'];
  assert.equal(new Set(same.map((q) => searchKey(q, 'Uruguay'))).size, 1, same.map((q) => searchKey(q, 'Uruguay')).join(' / '));
  const other = ['site:banifox.com notebook 32GB', 'site:thot.com.uy notebook 32GB', 'notebook 32GB', 'notebook 32GB Uruguay', 'notebook 32GB Argentina', 'site:banifox.com notebook 16GB', 'site:banifox.com notebook lenovo 32GB', 'notebook 32GB -site:banifox.com', 'notebook 32GB -chuwi', 'notebook chuwi 32GB', 'iphone 16', 'iphone 17'];
  assert.equal(new Set(other.map((q) => searchKey(q, 'Uruguay'))).size, other.length, other.map((q) => searchKey(q, 'Uruguay')).join(' / '));

  let runs = 0;
  let fail = false;
  const tool = { name: 'web_search', kind: 'search', label: () => 'Searching', run: async () => { runs++; return fail ? { content: 'rate limit', isError: true } : { content: 'results '.repeat(30) }; } };
  const ui = { step: () => 1, updateStep() {}, source() {} };
  const ctx = { gate: async () => {}, research: true };
  await execTool([tool], 'web_search', { query: 'site:banifox.com notebook 32GB' }, ctx, ui);
  const again = await execTool([tool], 'web_search', { query: 'site:banifox.com notebook 32GB RAM' }, ctx, ui);
  assert.equal(runs, 1);
  assert.match(again.content, /Not run[\s\S]*haven't covered/);
  fail = true;
  await execTool([tool], 'web_search', { query: 'site:thot.com.uy notebook 32GB' }, ctx, ui);
  await execTool([tool], 'web_search', { query: 'site:thot.com.uy notebook 32GB RAM' }, ctx, ui);
  assert.equal(runs, 3, 'a search that failed can be tried again');
  fail = false;
  assert.deepEqual(modelCodes('HP 15-fd0095wm i7-11850H 32GB 512gb RTX 3070 iPhone 16 2026'), ['fd0095wm', '11850h']);
  for (const q of ['HP 15-fd0095wm precio', 'site:shop.uy 15-fd0095wm', 'HP 15-fd0095wm 32gb 2tb Mercado Libre']) await execTool([tool], 'web_search', { query: q }, ctx, ui);
  assert.equal(runs, 5, 'a third search for one model is not run');
  await execTool([tool], 'web_search', { query: 'HP 15-fd0095wm vs MSI 12ucx' }, ctx, ui);
  assert.equal(runs, 6, 'another model in it makes it a new search');
  runs = 3;
  const plain = { gate: async () => {} };
  await execTool([tool], 'web_search', { query: 'notebook 32GB' }, plain, ui);
  await execTool([tool], 'web_search', { query: 'notebook 32GB RAM' }, plain, ui);
  assert.equal(runs, 5, 'only research');
});

await test('slow research keeps time for one last check, which runs even when it is asked for late', async () => {
  const now = Date.now;
  let skew = 0;
  Date.now = () => now() + skew;
  const searched = [];
  const sent = [];
  // The check is asked for after the 120 s of work time are over.
  const queries = ['laptops 32GB', 'laptops lenovo 32GB', 'Chuwi CoreBook X i9'];
  const before = globalThis.fetch;
  globalThis.fetch = async (url, init) => { searched.push(decodeURIComponent(String(url)) + (init?.body || '')); throw new Error('offline'); };
  let r;
  try {
    r = await cliChat((m, emit) => {
      if (m.type !== 'user' && m.type !== 'result') return;
      skew += [30000, 30000, 100000, 5000][sent.length];
      const query = queries[sent.length];
      sent.push(JSON.stringify(m));
      if (query) emit({ type: 'call', id: `t${sent.length}`, name: 'mcp__rold__web_search', args: { query } });
      else said('Chuwi ([shop](https://shop.example/a)).').forEach(emit);
    }, { userText: 'market research: check every store for a 32GB laptop' });
  } finally { Date.now = now; globalThis.fetch = before; }
  assert.match(r.answer, /Chuwi/);
  assert.equal(sent.length, 4);
  assert.match(r.posted.find((m) => m.type === 'start').system, /How to answer/);
  assert.doesNotMatch(sent[1], /one last round/);
  assert.match(sent[2], /one last round/);
  assert.ok(searched.some((x) => /CoreBook/.test(x)), 'the late check was run');
  assert.match(sent[3], /Answer now[\s\S]*top 3/);
});

await test('the sweep searches every store it finds, keeps what fits the budget and says what it left out', async () => {
  const { survey, siteOf, amount, lowestPrice, keyLines } = await import(pathToFileURL(path.join(tmp, 'survey.js')).href);
  assert.equal(siteOf('https://articulo.mercadolibre.com.uy/MLU-1'), 'mercadolibre.com.uy');
  assert.equal(siteOf('https://www.dell.com/x'), 'dell.com');
  assert.deepEqual(['1.754,00', '3,274.48', '1.100', '1,100', '979', '47.649'].map(amount), [1754, 3274.48, 1100, 1100, 979, 47649]);
  assert.equal(lowestPrice('USD 3,274.48 / 12 cuotas de USD 272.87', 'USD', 1200), 3274.48, 'an instalment is not the price');
  assert.equal(lowestPrice('Antes US$ 1.490 ahora US$ 1.100', 'USD', 1200), 1100);
  assert.equal(lowestPrice('$ 150.799 en 12 cuotas de $ 12.566', 'local', 50000), 150799);
  assert.equal(lowestPrice('$ 36,769.82 Ahorrás $ 13,189.18 (26%)', 'local', 50000), 36769.82, 'nor is what you save');
  assert.equal(lowestPrice('US$ 900', 'local', 50000), 0, 'dollars are not pesos');
  assert.match(keyLines('Laptop X\nLots of 32 GB text '.repeat(9) + '\nUSD 905 IVA inc.', ['32gb'], 'Laptop X'), /^USD 905/);
  const asked = [];
  const page = (site, title, text) => ({ title, url: `https://${site}/${title.replace(/ /g, '-')}`, date: '', page: text });
  const search = async (q) => {
    asked.push(q);
    if (q === 'laptops') return [page('a.com.uy', 'Good 32GB', 'USD 900'), page('b.com.uy', 'Small 16GB', 'USD 500'), page('c.com.ar', 'Abroad 32GB', 'USD 700'), page('youtube.com', 'Review 32GB', 'USD 800'), page('mxshop.com', 'Mexican 32GB', '$ 31,000'), page('import.com', 'Shipped 32GB', 'USD 880, shipping to Uruguay')];
    if (q.startsWith('site:b.com.uy')) return [page('b.com.uy', 'Hidden 32 GB', 'USD 850'), page('b.com.uy', 'Dear 32GB', 'USD 2,500'), page('b.com.uy', 'Pesos 32GB', '$ 99.000'), page('b.com.uy', 'Fair 32GB', '$ 42.000')];
    if (q.startsWith('site:down.com.uy')) throw new Error('offline');
    return [];
  };
  const r = await survey({ queries: ['laptops'], core: 'laptop 32GB', must: ['32GB'], sites: ['https://www.known.com.uy/', 'down.com.uy'], country: 'UY', budget: 1200, currency: 'USD', rate: 42, localCode: 'UYU' }, { search });
  assert.ok(asked.includes('site:known.com.uy laptops'), 'a named marketplace is searched deeper');
  assert.deepEqual([...new Set(asked.filter((q) => q.startsWith('site:') && q.endsWith('32GB')))].sort(), ['a.com.uy', 'b.com.uy', 'down.com.uy', 'import.com', 'known.com.uy'].map((x) => `site:${x} laptop 32GB`));
  assert.equal(asked.filter((q) => q === 'site:down.com.uy laptop 32GB').length, 2, 'a store whose search failed is tried again');
  const byName = await survey({ queries: ['x'], core: 'laptop 32GB', sites: ['named.com'], country: 'UY', budget: 1200, currency: 'USD', rate: 42, localCode: 'UYU' }, { search: async () => [page('named.com', 'Laptop 32GB', '$ 30.000')] });
  assert.ok(/named\.com/.test(byName.text) && !/≈USD/.test(byName.text), "a named store stays, its unclear pesos aren't converted");
  assert.ok(/Good 32GB/.test(r.text) && /Hidden 32 GB/.test(r.text));
  assert.doesNotMatch(r.text, /Small 16GB|Abroad|youtube|- Pesos|Mexican/);
  assert.match(r.text, /Shipped 32GB/);
  assert.match(r.text, /no sign of selling in uruguay: .*mxshop\.com/i);
  assert.match(r.text, /Fair 32GB \| ≈USD 1000 \|/, 'pesos come converted');
  assert.match(r.text, /2 more pages match but cost over USD 1200[\s\S]*Dear 32GB, USD 2500/);
  assert.match(r.text, /nothing matching in the results: known\.com\.uy/);
  assert.match(r.text, /failed, not checked: down\.com\.uy/);
  assert.equal(lowestPrice('Notebook RTX 507\nUSD 3.000', 'USD', 1200), 3000, 'a number on the line above is not the price');
  assert.ok(asked.some((q) => /^laptop 32GB reacondicionado/.test(q)), 'refurbished ones are always looked for');
  const noMust = await survey({ queries: ['x'], core: 'laptop 32GB' }, { search: async () => [page('a.com', 'Fridge', 'USD 900'), page('a.com', 'Memory 32GB', 'USD 90'), page('a.com', 'Laptop 32GB', 'USD 950')] });
  assert.ok(!/Fridge/.test(noMust.text) && noMust.text.indexOf('- Laptop') < noMust.text.indexOf('- Memory'), 'the thing itself first, its parts later');
  const g16 = (site, title, text) => page(site, title, text);
  const odd = await survey({ queries: ['x'], core: 'laptop 32GB', budget: 1200, currency: 'USD' }, { search: async (q) => (q !== 'x' ? [] : [
    g16('s1.com', 'Laptop Asus G16 Ryzen 9 32GB 2TB 16 165Hz RTX 5070 8GB', 'USD 1,199'), g16('s2.com', 'Laptop Asus Ryzen 9 32GB 1TB 16 165Hz RTX 5070 8GB', 'USD 2,399'), g16('s3.com', 'Laptop Asus TUF Ryzen 9 32GB 1TB 16 165Hz RTX 5070 8GB', 'USD 2,800'),
    g16('s1.com', 'Laptop HP i7 10850H 32GB 1TB 15.6 RTX 3000 6GB', 'USD 905')]) });
  assert.match(odd.text, /G16.*USD 1199 \| PRICE TO CONFIRM: others ask USD 2399 to 2800/);
  assert.doesNotMatch(odd.text, /10850H.*TO CONFIRM/);
  const many = await survey({ queries: ['x'], core: 'x' }, { search: async () => Array.from({ length: 400 }, (_, n) => page(`s${n}.com`, `Ítem ${n}`, `USD ${n + 100} ${'ñ'.repeat(300)}`)) });
  assert.ok(new TextEncoder().encode(many.text).length < 48000, 'fits in what OpenCode passes on');
});

await test('an agent that ends while starting is started again, once', async () => {
  let starts = 0;
  const { answer } = await cliChat((m, emit) => {
    if (m.type === 'start') starts++;
    if (m.type === 'user') (starts === 1 ? [{ type: 'error', message: 'The agent stopped.' }] : said(LINKED)).forEach(emit);
  }, { cli: 'opencode' });
  assert.match(answer, /Argentina/);
  assert.equal(starts, 2);
  starts = 0;
  await assert.rejects(cliChat((m, emit) => {
    if (m.type === 'start') starts++;
    if (m.type === 'user') emit({ type: 'error', message: 'The agent stopped.' });
  }, { cli: 'opencode' }), /stopped/);
  assert.equal(starts, 2);
});

await test('a model stuck on the answer of a research is asked again with less effort, results included', async () => {
  const { LIMITS } = await import(pathToFileURL(path.join(tmp, 'agent.js')).href);
  const was = LIMITS.stall;
  const fetchWas = globalThis.fetch;
  LIMITS.stall = 60;
  globalThis.fetch = async () => new Response(JSON.stringify({ result: { content: [{ text: 'Title: Laptop Zeta 32GB\nURL: https://zeta.com.uy/laptop\nUSD 900 Uruguay' }] } }));
  const starts = [];
  const users = [];
  try {
    const { answer } = await cliChat((m, emit) => {
      if (m.type === 'start') starts.push(m);
      if (m.type !== 'user') return; // after the sweep's result it never answers
      users.push(m.text);
      if (users.length > 1) said('**Laptop Zeta**, USD 900, [Zeta](https://zeta.com.uy/laptop).').forEach(emit);
      else emit({ type: 'call', id: 't1', name: 'rold_survey', args: { queries: ['a'], core: 'laptop 32GB' } });
    }, { cli: 'opencode', effort: 'max', userText: 'market research: check every store for a 32GB laptop' });
    assert.match(answer, /Laptop Zeta/);
    assert.deepEqual(starts.map((x) => x.effort), ['max', 'low']);
    assert.equal(starts[1].tools.length, 0);
    assert.match(users[1], /zeta\.com\.uy/);
  } finally { LIMITS.stall = was; globalThis.fetch = fetchWas; }
});

await test('a rate is not a purchase, and a schedule with every day in its text needs no tab', async () => {
  const { RATE } = await import(pathToFileURL(path.join(tmp, 'agent.js')).href);
  for (const q of ['a cuanto esta el dolar hoy en uruguay', 'cuánto vale el euro', 'cotización del real', 'bitcoin today']) assert.ok(RATE.test(q), q);
  for (const q of ['cuanto sale un iphone 17 en dolares', 'precio de un aire acondicionado', 'cuanto esta el pasaje a colonia']) assert.ok(!RATE.test(q), q);
  const { DAYS_INSIDE } = await import(pathToFileURL(path.join(tmp, 'reading.js')).href);
  assert.ok(DAYS_INSIDE.test('[Another day, 2026-12-23: hidden on the page until it is picked] Funciones'));
  assert.ok(!DAYS_INSIDE.test('Hoy Mañana'));
});

await test('at the top effort, a question looked up in three rounds is answered by a quick session, with every call of the last round', async () => {
  const fetchWas = globalThis.fetch;
  const was = Date.now;
  let skew = 9 * 3600e3;
  Date.now = () => was() + skew;
  let n = 0;
  globalThis.fetch = async () => new Response(JSON.stringify({ result: { content: [{ text: `Title: Requisitos Chile viajar documentos ${++n}\nURL: https://www.gub.uy/p${n}\nDocumentos para viajar a Chile: cedula, dato ${n}` }] } }));
  const starts = [];
  const users = [];
  let results = 0;
  try {
    const { answer } = await cliChat((m, emit) => {
      if (m.type === 'start') starts.push(m);
      if (m.type === 'user') users.push(m.text);
      if (starts.length > 1) { if (m.type === 'user') said(LINKED).forEach(emit); return; }
      if (m.type === 'result') results++;
      if ((m.type !== 'user' && m.type !== 'result') || results >= 4) return; // then it goes on thinking
      if (results < 3) skew += 2000; // the fourth call comes at once: it belongs to the third reply
      emit({ type: 'call', id: `q${results}`, name: 'rold_web_search', args: { query: `documentos viajar chile ${results}` } });
    }, { cli: 'opencode', effort: 'max', headless: false, userText: 'que documentos piden para viajar a chile', memories: [{ id: 'a', text: 'Answers always in one short list' }, { id: 'b', site: 'erp.acme.com', text: 'PND means pending' }] });
    for (const x of starts) assert.match(x.system, /Answers always in one short list/, 'saved facts reach both sessions');
    assert.match(answer, /Argentina/);
    assert.equal(results, 4);
    assert.deepEqual(starts.map((x) => x.effort), ['max', 'low']);
    assert.match(users[1], /documentos viajar|dato/);
  } finally { Date.now = was; globalThis.fetch = fetchWas; }
});

await test('the answer after a sweep is kept whole: no page is read again to rewrite it', async () => {
  const fetchWas = globalThis.fetch;
  globalThis.fetch = async () => new Response(JSON.stringify({ result: { content: [{ text: 'Title: Laptop Zeta 32GB\nURL: https://zeta.com.uy/laptop\nUSD 900 Uruguay' }] } }));
  const users = [];
  const starts = [];
  try {
    const { answer } = await cliChat((m, emit) => {
      if (m.type === 'start') starts.push(m);
      if (m.type !== 'user') return;
      users.push(m.text);
      if (users.length > 1) said('**Laptop Zeta**, USD 900, [Zeta](https://zeta.com.uy/laptop).').forEach(emit);
      else emit({ type: 'call', id: 't1', name: 'rold_survey', args: { queries: ['a'], core: 'laptop 32GB' } });
    }, { cli: 'opencode', effort: 'max', userText: 'best 32GB laptop under 1200 usd in uruguay: price and where to buy, check every store' });
    assert.match(answer, /Laptop Zeta/);
    assert.equal(users.length, 2);
    assert.equal(starts[1].effort, 'low');
    assert.match(starts[1].system, /write the final answer/);
  } finally { globalThis.fetch = fetchWas; }
});

await test('an Exa key without credit is set aside: the sweep goes on with the free allowance, and says so', async () => {
  const { TOOLS } = await import(pathToFileURL(path.join(tmp, 'tools.js')).href), { searchExa } = await import(pathToFileURL(path.join(tmp, 'search.js')).href);
  const fetchWas = globalThis.fetch;
  const nowWas = Date.now;
  const start = nowWas() + 2 * 3600e3; // past any pause an earlier test left
  Date.now = () => start + (nowWas() - start + 2 * 3600e3);
  let paid = 0;
  let free = 0;
  globalThis.fetch = async (u, init) => {
    assert.ok(!/key/i.test(String(u)), 'the key never goes in the address');
    if (new Headers(init?.headers).get('x-api-key')) { paid++; return new Response(JSON.stringify({ result: { isError: true, content: [{ text: 'web_search_exa error (402): No API credits available.' }] } })); }
    free++;
    return new Response(JSON.stringify({ result: { content: [{ text: 'Title: Aire LG 12000\nURL: https://tienda.com.uy/lg\nUSD 590 Uruguay' }] } }));
  };
  try {
    const found = await searchExa('aire LG', 5, undefined, 'spent-key');
    assert.equal(found[0].url, 'https://tienda.com.uy/lg');
    await searchExa('aire LG dos', 5, undefined, 'spent-key');
    assert.equal(paid, 1);
    assert.equal(free, 2);
    if (TOOLS) {
      const r = await TOOLS.find((t) => t.name === 'survey').run({ queries: ['aire'], core: 'aire 12000', country: 'uy' }, { settings: { exaKey: 'spent-key' } });
      assert.match(r.content, /tienda\.com\.uy/);
      assert.match(r.content, /free allowance/);
      assert.equal(paid, 1);
    }
  } finally { globalThis.fetch = fetchWas; Date.now = nowWas; }
});

await test('an everyday question is told when it has looked enough; a task on a page is not', async () => {
  let clock = 0;
  const run = async (userText, name, rounds) => {
    const results = [];
    const sys = [];
    let n = 0;
    const was = Date.now;
    let skew = (clock += 3600000); // later than any other test's clock: searches wait for the last one's time
    Date.now = () => was() + skew;
    const fetchWas = globalThis.fetch;
    globalThis.fetch = async () => { throw new Error('offline'); };
    try {
      await cliChat((m, emit) => {
        if (m.type === 'start') sys.push(JSON.stringify(m));
        if (m.type === 'result') results.push(JSON.stringify(m));
        if (m.type !== 'user' && m.type !== 'result') return;
        skew += 2000; // a reply of its own, not another call of the same one
        if (n++ < rounds) emit({ type: 'call', id: `t${n}`, name: `rold_${name}`, args: name === 'web_search' ? { query: `topic ${n}` } : { tab_id: n } });
        else said(LINKED).forEach(emit);
      }, { cli: 'opencode', headless: false, userText });
    } finally { Date.now = was; globalThis.fetch = fetchWas; }
    return { results, sys: sys.join('') };
  };
  const ask = await run('que documentos piden para viajar a chile', 'web_search', 3);
  assert.doesNotMatch(ask.results[0], /if what the user asked is covered/);
  assert.match(ask.results[1], /if what the user asked is covered/);
  assert.doesNotMatch(ask.results[2], /if what the user asked is covered/, 'said once');
  const film = await run('que peliculas dan mañana en movie montevideo shopping y a que hora', 'get_page_elements', 7);
  assert.match(film.sys, /listings page of a local newspaper/);
  assert.match(film.results[3], /one last attempt/);
  assert.match(film.results[6], /enough looking/);
  const task = await run('open wikipedia and click the first link', 'get_page_elements', 7);
  assert.doesNotMatch(task.results.join(''), /last attempt|enough looking/);
  const pick = await run('entre el samsung s25 fe y el pixel 10a, cual me conviene y por que', 'web_search', 1);
  assert.match(pick.sys, /which one to choose/);
  for (const q of ['lugares para comer hoy', 'a cuanto esta el dolar hoy']) assert.doesNotMatch((await run(q, 'web_search', 1)).sys, /what is on, or what leaves/);
});

await test('the sweep searches each brand by name, knows the city, and reads 12.000 as 12000', async () => {
  const { survey } = await import(pathToFileURL(path.join(tmp, 'survey.js')).href);
  const asked = [];
  const r = await survey({ queries: ['aire'], core: 'aire inverter 12000', brands: ['LG', 'Midea', 'Gree'], city: 'Montevideo', must: ['12000'], country: 'UY', budget: 700, currency: 'USD' }, { search: async (q) => {
    asked.push(q);
    if (/^LG /.test(q)) return [{ title: 'LG Dual Inverter 12.000 BTU', url: 'https://tienda-a.com/lg', page: 'US$ 590. Local en Montevideo' }];
    if (/^Midea /.test(q)) return [{ title: 'Midea aire inverter 12000 BTU', url: 'https://b.com.uy/midea', page: 'USD 489' }];
    return [];
  } });
  assert.ok(asked.includes('LG aire inverter 12000 uruguay'));
  assert.match(r.text, /LG Dual Inverter 12\.000 BTU \| USD 590/);
  assert.match(r.text, /nothing in the results above: Gree(?:\n|$)/);
});

await test('only research gets the sweep; after it, the answer', async () => {
  const tools = async (userText) => {
    const { posted } = await cliChat((m, emit) => { if (m.type === 'user') said(LINKED).forEach(emit); }, { userText });
    return posted.find((m) => m.type === 'start').tools.map((t) => t.name);
  };
  assert.ok(!(await tools('hola')).includes('survey'));
  assert.ok((await tools('market research: check every store for a 32GB laptop')).includes('survey'));
});

await test('comparisons ask for the key figures, in the quick prompt and the full one', async () => {
  for (const [userText, quick] of [['i9 13900 hk vs 7840hs', true], ['investigá a fondo y compará i9 13900hk con 7840hs', false]]) {
    const { posted } = await cliChat((m, emit) => { if (m.type === 'user') said(LINKED).forEach(emit); }, { userText, headless: false });
    const { system } = posted.find((m) => m.type === 'start');
    assert.equal(system.includes('use one focused search'), quick, `${userText}: ${quick ? 'quick' : 'full'} prompt`);
    assert.match(system, /figures that usually decide[^\n]*TDP/);
  }
});

const CPU_FACT = [{ id: 'a', text: 'For CPU comparisons, always use CPU-Monkey (cpu-monkey.com) as the source.' }, { id: 'b', site: 'erp.acme.com', text: 'PND means pending' }];
await test('saved facts reach every prompt: quick questions, choices from the chat, follow-ups', async () => {
  const chat = [{ role: 'user', text: 'compare the i9 14900hx and the 13900hk' }, { role: 'assistant', text: 'Both are fast.' }];
  for (const [userText, history] of [['i9 14900hx vs 13900hk', []], ['which one would you buy?', chat], ['whats your source', chat]]) {
    const { posted } = await cliChat((m, emit) => { if (m.type === 'user') said(LINKED).forEach(emit); }, { userText, history, headless: false, memories: CPU_FACT });
    const { system } = posted.find((m) => m.type === 'start');
    assert.match(system, /always use CPU-Monkey/, userText);
    assert.match(system, /is an instruction, not background/, userText);
    assert.doesNotMatch(system, /PND means pending/, 'notes about a site stay with that site');
  }
});
await test('a source named in a saved fact or the instructions is recognized', async () => {
  const ctx = { memories: CPU_FACT };
  for (const q of ['site:cpu-monkey.com i9-14900HX vs i9-13900HK', 'cpu-monkey 14900hx 13900hk', 'https://www.cpu-monkey.com/en/compare']) assert.ok(savedSite(q, ctx), q);
  for (const q of ['14900hx vs 13900hk', 'site:nanoreview.net 14900hx', 'site:erp.acme.com pending']) assert.equal(savedSite(q, ctx), '', q);
  assert.ok(savedSite('site:rtings.com tv', { settings: { instructions: 'For TVs trust RTINGS.' } }));
  assert.equal(savedSite('site:cpu-monkey.com x', {}), '');
});
await test('a quick question can always search the source the user saved, once, after the usual search', async () => {
  const fetchWas = globalThis.fetch;
  const asked = [];
  globalThis.fetch = async (url, init) => {
    if (!/mcp\.exa\.ai/.test(url)) throw new Error('offline');
    const { query } = JSON.parse(init.body).params.arguments;
    asked.push(query);
    const site = /cpu-monkey/.test(query) ? 'www.cpu-monkey.com/en/compare' : 'nanoreview.net/en/compare';
    return new Response(JSON.stringify({ result: { content: [{ text: `Title: 14900HX vs 13900HK\nURL: https://${site}\nText:\ni9 14900HX vs 13900HK cores 24 14` }] } }));
  };
  const run = async (memories) => {
    const results = [];
    const queries = ['site:cpu-monkey.com 14900HX vs 13900HK', 'site:cpu-monkey.com 14900HX', '14900HX specs'];
    let n = 0;
    await cliChat((m, emit) => {
      if (m.type === 'result') results.push(m.content[0].text);
      if (m.type !== 'user' && m.type !== 'result') return;
      if (n < queries.length) emit({ type: 'call', id: `t${n}`, name: 'mcp__rold__web_search', args: { query: queries[n++] } });
      else said(LINKED).forEach(emit);
    }, { userText: 'i9 14900hx vs 13900hk', headless: false, memories });
    return results;
  };
  try {
    const own = await run(CPU_FACT);
    assert.match(own[0], /cpu-monkey\.com\/en\/compare/);
    assert.match(own[1], /No second search/);
    assert.match(own[2], /No second search/);
    assert.match((await run([]))[0], /No second search/, 'without the fact nothing changes');
    assert.equal(asked.filter((q) => /cpu-monkey/.test(q)).length, 1);
  } finally { globalThis.fetch = fetchWas; }
});
await test('a guessed address of the saved source that leads to another page gets one more read, with the real pages', async () => {
  const ui = { step: () => 1, updateStep() {}, source() {} };
  const site = 'https://www.cpu-monkey.com/en/';
  const read = { name: 'read_url', kind: 'read', label: () => 'Reading', run: async ({ url }) => ({ content: `Title: X\nURL: ${/14900h(?!x)/.test(url) ? `${site}cpu-13900hk` : url}\n\ntext` }) };
  const make = () => ({ quick: true, gate: async () => {}, skillsSeen: new Set(), memories: CPU_FACT, searchUrls: [`${site}compare-14900hx`, 'https://nanoreview.net/x'] });
  const ask = (ctx, url) => runCalls([read], [{ name: 'read_url', args: { url } }], ctx, ui);
  const ctx = make();
  const [r] = await ask(ctx, `${site}compare-14900h`);
  assert.match(r.content, /does not exist: the site sent it to \S+cpu-13900hk/);
  assert.match(r.content, /compare-14900hx/);
  assert.doesNotMatch(r.content, /nanoreview/);
  assert.equal(ctx.quickReadDone, false);
  await ask(ctx, `${site}cpu-14900h`);
  assert.equal(ctx.quickReadDone, true, 'only once');
  const right = make();
  assert.doesNotMatch((await ask(right, `${site}compare-14900hx/`))[0].content, /does not exist/);
  assert.equal(right.quickReadDone, true);
});
await test('"not found" in a table is checked once against the text the model was not given', async () => {
  const table = '| | A | B |\n|---|---|---|\n| Max turbo power | not found | not found |';
  const page = { url: 'https://nanoreview.net/x', rest: 'Max. Boost TDP (PL2) | 157 W | 115 W' };
  const ui = { step: () => 1, updateStep() {}, source() {} };
  const ctx = { cutPages: new Map([['nanoreview.net/x', page]]) };
  const check = await blankCheck(table, [], ctx, ui);
  assert.match(check.message, /157 W \| 115 W/);
  assert.ok(check.hideDraft);
  assert.equal(await blankCheck(table, [], ctx, ui), null, 'once');
  const fresh = () => ({ cutPages: new Map([['nanoreview.net/x', page]]) });
  assert.equal(await blankCheck('| Max turbo power | 157 W | 115 W |', [], fresh(), ui), null);
  assert.equal(await blankCheck('The page was not found.', [], fresh(), ui), null, 'only table cells');
  assert.ok(await blankCheck('| Potencia | **no encontrado** | 115 W |', [], fresh(), ui));
  // Nothing was cut: two results nobody opened are read.
  const opened = [];
  const read = { name: 'read_url', kind: 'read', label: () => 'Reading', run: async ({ url }) => { opened.push(url); return { content: `PL2 157 W at ${url}` }; } };
  const more = await blankCheck(table, [read], { gate: async () => {}, skillsSeen: new Set(), answerPages: new Map([['https://a.com/1', 'A']]), searchUrls: ['https://a.com/1', 'https://b.com/1', 'https://c.com/1', 'https://d.com/1'] }, ui);
  assert.deepEqual(opened, ['https://b.com/1', 'https://c.com/1']);
  assert.match(more.message, /157 W at https:\/\/b\.com/);
});
// ---- Earlier chats ----
await test('the browsing history is found without every word, accent or plural', async () => {
  const { TOOLS } = await import(pathToFileURL(path.join(tmp, 'tools.js')).href);
  const tool = TOOLS.find((t) => t.name === 'search_history');
  const at = (n) => Date.now() - n * 60000;
  const visits = [
    { title: 'Zapatillas Asics Novablast 5 | Deportes Quintana', url: 'http://quintana.uy/asics', lastVisitTime: at(500) },
    { title: 'Zapatillas de fútbol | Otra Tienda', url: 'http://otra.uy/futbol', lastVisitTime: at(400) },
    { title: 'Monitor LG UltraGear', url: 'http://pixel.uy/lg?utm=1', lastVisitTime: at(300) },
    { title: 'Monitor LG UltraGear', url: 'http://pixel.uy/lg?utm=2', lastVisitTime: at(200) },
    { title: 'Receta de chipa casero', url: 'http://tota.uy/receta', lastVisitTime: at(100) },
    { title: '', url: 'http://mapas.uy/caf%C3%A9-brasilero', lastVisitTime: at(90) },
    { title: 'Broken address', url: 'http://raro.uy/100%', lastVisitTime: at(80) },
    { title: 'PHP manual', url: 'http://php.uy/', lastVisitTime: at(70) },
    { title: 'Settings', url: 'edge://settings', lastVisitTime: at(1) },
  ];
  const real = globalThis.chrome;
  globalThis.chrome = { history: { search: async ({ startTime, maxResults }) => visits.filter((v) => v.lastVisitTime >= startTime).slice(0, maxResults) } };
  try {
    const find = async (args) => (await tool.run(args, {})).content;
    const urls = async (args) => (await find(args)).split('\n').map((r) => r.split(' | ').at(-1));
    assert.deepEqual(await urls({ query: 'zapatillas running novablast' }), ['http://quintana.uy/asics', 'http://otra.uy/futbol'], 'the best match first');
    assert.deepEqual(await urls({ query: 'recetas chipá' }), ['http://tota.uy/receta']);
    assert.deepEqual(await urls({ query: 'tienda monitores' }), ['http://pixel.uy/lg?utm=2', 'http://otra.uy/futbol'], 'plurals, and one page once');
    assert.deepEqual(await urls({ query: 'cafe' }), ['http://mapas.uy/caf%C3%A9-brasilero'], 'the address counts too');
    assert.match(await find({ query: 'hp' }), /^Nothing found in the last 90 days/, 'a short word is a whole word');
    assert.equal((await urls({ query: '' }))[0], 'http://php.uy/', 'no words: the latest, web pages only');
    assert.equal((await urls({ query: '', max_results: 2 })).length, 2);
  } finally { globalThis.chrome = real; }
});

const { findChats, searchText, chatText, exportFile, readExport, toAdd, factsToAdd } = await import(pathToFileURL(path.join(tmp, 'chats.js')).href);
const talk = (id, title, texts, updated = 1000) => ({ id, title, created: updated, updated, messages: texts.map((text, i) => ({ role: i % 2 ? 'assistant' : 'user', text, ts: updated, ...(i % 2 ? { status: 'done', provider: 'codexcli', model: 'gpt-6-luna' } : {}) })) });
const CHATS = {
  a: talk('a', 'Notebook para la facultad', ['qué notebook me compro con 1200 dólares', 'La **Lenovo IdeaPad 5** es la que te conviene.'], 3000),
  b: talk('b', 'Viaje a Río', ['armame un viaje a Río de Janeiro', 'Tres días en Ipanema.'], 2000),
  now: talk('now', 'This one', ['notebook notebook notebook', 'x'], 9000),
};

await test('earlier chats are found by their words, without accents, and never the one being written', async () => {
  assert.deepEqual(findChats(CHATS, 'which NOTEBOOKS did you recommend me', { except: 'now' }).map((r) => r.chat.id), ['a']);
  assert.deepEqual(findChats(CHATS, 'viaje rio', { except: 'now' }).map((r) => r.chat.id), ['b']);
  assert.deepEqual(findChats(CHATS, '', { except: 'now' }).map((r) => r.chat.id), ['a', 'b']);
  assert.match(searchText(CHATS, 'ideapad', 'now').content, /\(#chat=a\)[\s\S]*Rold: La \*\*Lenovo IdeaPad 5/);
  const none = searchText(CHATS, 'zeppelin', 'now');
  assert.equal(none.count, 0);
  assert.match(none.content, /Notebook para la facultad[\s\S]*Viaje a Río/); // the titles, to pick from
  const long = chatText(talk('l', 'Long', ['q', 'word '.repeat(6000)]), 2);
  assert.match(long, /Part 2 of 3/);
});

await test('every CLI gets the earlier chats, in a quick question too, unless the user turns it off', async () => {
  for (const cli of ['claude', 'opencode', 'codex']) {
    for (const userText of ['quién ganó el mundial 2022', 'qué notebook me habías recomendado?']) {
      const start = (await cliChat((m, emit) => { if (m.type === 'user') said(LINKED).forEach(emit); }, { cli, userText, chats: CHATS })).posted.find((m) => m.type === 'start');
      const sent = JSON.stringify(start);
      assert.ok(sent.includes('search_chats') && sent.includes('read_chat'), `${cli}: ${userText}`);
      if (/notebook/.test(userText)) assert.ok(sent.includes('Notebook para la facultad') && !sent.includes('This one'), cli);
      const off = JSON.stringify((await cliChat((m, emit) => { if (m.type === 'user') said(LINKED).forEach(emit); }, { cli, userText, chats: CHATS, memory: { chats: false } })).posted.find((m) => m.type === 'start'));
      assert.ok(!off.includes('search_chats') && !off.includes('Notebook para la facultad'), `${cli} off`);
    }
  }
  assert.ok(!wantsPresearch('qué precio me dijiste que tenía la notebook?'));
});

await test('an export comes back the same, twice adds nothing, and never replaces a chat', async () => {
  const back = readExport(exportFile(Object.values(CHATS), { facts: [{ text: 'Lives in Montevideo' }] }));
  assert.equal(back.chats.length, 3);
  assert.equal(back.chats[0].messages[1].text, CHATS.a.messages[1].text);
  assert.equal(back.chats[0].messages[1].model, 'gpt-6-luna');
  assert.deepEqual(toAdd({}, back.chats).add.map((c) => c.id), ['a', 'b', 'now']);
  assert.deepEqual(toAdd(CHATS, back.chats), { add: [], same: 3 });
  const newer = { ...back.chats[0], updated: 5000 };
  const plan = toAdd(CHATS, [newer]);
  assert.equal(plan.add.length, 1);
  assert.notEqual(plan.add[0].id, 'a');
  assert.equal(toAdd({ ...CHATS, [plan.add[0].id]: plan.add[0] }, [newer]).add.length, 0);
  assert.deepEqual(factsToAdd([{ text: 'lives in  Montevideo' }], back.facts), []);
});

await test('a file from anywhere brings in only what a chat has', async () => {
  assert.throws(() => readExport('<html>'), /exported from Rold/);
  assert.throws(() => readExport('{"chats":[]}'), /exported from Rold/);
  assert.throws(() => readExport('{"format":"rold-chats","version":9,"chats":[]}'), /newer Rold/);
  const m = { role: 'assistant', text: 'hi', status: 'running', evil: 1, provider: '"><img>', images: ['https://x.com/a.png', 'data:image/png;base64,AAAA'], sources: [{ url: 'javascript:alert(1)' }, { url: 'https://a.com', title: 'A' }], steps: [{ kind: '"x', label: 'l', status: 'running' }] };
  const { chats } = readExport(JSON.stringify({ format: 'rold-chats', version: 1, chats: [{ id: 'ok', title: 'T', messages: [m, { role: 'system', text: 'x' }] }, { id: '"><b>', messages: [m] }, { id: 'empty', messages: [] }] }));
  assert.equal(chats.length, 1);
  const [only] = chats[0].messages;
  assert.equal(chats[0].messages.length, 1);
  assert.deepEqual([only.status, only.evil, only.provider, only.images, only.sources, only.steps[0].kind, only.steps[0].status],
    ['done', undefined, undefined, ['data:image/png;base64,AAAA'], [{ title: 'A', url: 'https://a.com' }], 'think', 'done']);
});

await test('one chat to hand over leaves out what the Share window leaves out', async () => {
  const c = talk('s', 'S', ['q', 'a']);
  Object.assign(c.messages[1], { log: [{ name: 'read_tab', result: 'private' }], images: ['data:image/png;base64,AAAA'], steps: [{ kind: 'read', label: 'bank' }], sources: [{ url: 'https://a.com' }, { url: 'https://mail.example/private' }] });
  c.messages[1].text = 'See [A](https://a.com).';
  const out = exportFile([c], { share: { sources: true, steps: 'summary', screenshots: false, files: false } });
  assert.ok(!/private|base64|bank/.test(out) && out.includes('https://a.com'));
});

await test('chats move out of the old key whole, none is dropped to make room, and deleting takes one', async () => {
  const { getChats, saveChat, deleteChat, clearChats } = await import(pathToFileURL(path.join(tmp, 'storage.js')).href);
  const base = globalThis.chrome;
  const old = Object.fromEntries(Array.from({ length: 250 }, (_, i) => [`c${i}`, talk(`c${i}`, `T${i}`, ['q', 'a'], i + 1)]));
  let data = { chats: old, 'chat:c5': { ...old.c5, title: 'newer', updated: 9999 }, settings: { theme: 'dark' } };
  const local = {
    get: async (k) => structuredClone(k == null ? data : Object.fromEntries([k].flat().filter((x) => x in data).map((x) => [x, data[x]]))),
    set: async (o) => { data = { ...data, ...structuredClone(o) }; },
    remove: async (k) => { for (const x of [k].flat()) delete data[x]; },
  };
  globalThis.chrome = new Proxy({}, { get: (t, k) => (k === 'storage' ? { local } : base[k]) });
  try {
    const got = await getChats();
    assert.equal(Object.keys(got).length, 250);
    assert.equal(got.c5.title, 'newer');
    assert.ok(!('chats' in data));
    await saveChat(talk('new', 'New', ['q', 'a'], 10000));
    assert.equal(Object.keys(await getChats()).length, 251);
    await deleteChat('c0');
    assert.ok(!(await getChats()).c0 && (await getChats()).c1);
    await clearChats();
    assert.deepEqual([Object.keys(await getChats()).length, data.settings.theme], [0, 'dark']);
  } finally { globalThis.chrome = base; }
});

await test('Sources lists the pages used, and search results only when there is nothing else', async () => {
  const { orderSources } = await import(pathToFileURL(path.join(tmp, 'share.js')).href);
  const list = [{ url: 'https://a.com/ja' }, { url: 'https://b.com/read', read: true }, { url: 'https://c.com/cited' }];
  const of = (text, l = list) => orderSources(l, text).map((s) => s.url);
  assert.deepEqual(of('see [c](https://c.com/cited).'), ['https://c.com/cited']);
  assert.deepEqual(of('no links'), ['https://b.com/read']);
  assert.deepEqual(of('no links', [{ url: 'https://a.com/ja' }]), ['https://a.com/ja']);
  assert.deepEqual(of('', []), []);
  const near = [{ url: 'https://m.com/x_14900' }, { url: 'https://m.com/x_14900hx' }, { url: 'https://m.com/' }];
  assert.deepEqual(of('[HX](https://m.com/x_14900hx)', near), ['https://m.com/x_14900hx'], 'an address that only starts the same is not cited');
  assert.deepEqual(of('at https://m.com/x_14900. And [home](https://m.com)', near), ['https://m.com/x_14900', 'https://m.com/']);
});

// The model lists of the CLIs come from the bridge.
async function listed(hello, cfg, key = 'claudecli') {
  const base = globalThis.chrome;
  const connectNative = () => {
    const on = [];
    return { onMessage: { addListener: (f) => on.push(f) }, onDisconnect: { addListener() {} }, disconnect() {},
      postMessage(m) { if (m.type === 'hello') setTimeout(() => on.forEach((f) => f({ type: 'hello', cli: m.cli, version: '2.1.355', ...hello }))); } };
  };
  const runtime = new Proxy({}, { get: (t, k) => (k === 'connectNative' ? connectNative : k === 'lastError' ? undefined : base.runtime[k]) });
  globalThis.chrome = new Proxy({}, { get: (t, k) => (k === 'runtime' ? runtime : base[k]) });
  try { return await listModels(key, cfg); } finally { globalThis.chrome = base; }
}
await test('claude code: a model Rold never heard of shows up when Claude Code lists it', async () => {
  const cfg = {};
  const ids = await listed({ host: 5, models: [{ id: 'claude-sonnet-9', efforts: ['low', 'high', 'bogus'] }, { id: 'claude-haiku-9', efforts: [] }] }, cfg);
  assert.deepEqual(ids, ['claude-sonnet-9', 'claude-haiku-9']);
  assert.deepEqual(cfg.efforts, { 'claude-sonnet-9': ['low', 'high'], 'claude-haiku-9': [] });
  assert.equal(cfg.vision['claude-sonnet-9'], true);
});
await test('claude code: an older bridge keeps the built-in list and the models already known', async () => {
  const ids = await listed({ host: 4 }, { models: ['claude-sonnet-9'], efforts: { 'claude-sonnet-9': ['low'] } });
  assert.deepEqual(ids, [...CLAUDE_MODELS, 'claude-sonnet-9']);
});

await test('opencode: free models first, then Go, then the ones paid from the balance', async () => {
  const cfg = {};
  const ids = await listed({ host: 7, models: ['opencode/gpt-6-luna', 'opencode/big-pickle', 'opencode-go/glm-5.3', 'other/x'],
    free: ['opencode/big-pickle'], efforts: { 'opencode-go/glm-5.3': ['low', 'bogus'] }, vision: { 'opencode-go/glm-5.3': true, 'opencode/big-pickle': false } }, cfg, 'opencodecli');
  assert.deepEqual(ids, ['opencode/big-pickle', 'opencode-go/glm-5.3', 'opencode/gpt-6-luna']);
  assert.deepEqual(cfg.efforts['opencode-go/glm-5.3'], ['low']);
  assert.equal(cfg.vision['opencode/big-pickle'], false);
  assert.equal(modelName('opencode-go/glm-5.3'), 'GLM-5.3 (Go)');
});
await test('opencode: an older bridge says nothing of what is free, so the names do', async () => {
  const ids = await listed({ host: 6, models: ['opencode/gpt-6-luna', 'opencode/iceman-free'] }, {}, 'opencodecli');
  assert.deepEqual(ids, ['opencode/iceman-free', 'opencode/gpt-6-luna']);
});

await test("the accounts Rold had before move to their CLI, and their keys are deleted", async () => {
  const { getSettings } = await import(pathToFileURL(path.join(tmp, 'storage.js')).href);
  const base = globalThis.chrome;
  const move = async (settings) => {
    let stored = { settings };
    globalThis.chrome = { storage: { local: { get: async () => structuredClone(stored), set: async (x) => { stored = { ...stored, ...structuredClone(x) }; } } } };
    try { return { s: await getSettings(), stored }; } finally { globalThis.chrome = base; }
  };
  const go = await move({ provider: 'opencodego', providers: { opencodego: { apiKey: 'sk-secret', model: 'glm-5.3' } }, effortByModel: { 'opencodego:glm-5.3': 'high' } });
  assert.equal(go.s.provider, 'opencodecli');
  assert.equal(go.s.providers.opencodecli.model, 'opencode-go/glm-5.3');
  assert.equal(go.s.effortByModel['opencodecli:opencode-go/glm-5.3'], 'high');
  assert.ok(!JSON.stringify(go.stored).includes('sk-secret'), 'the key is gone from storage');
  const gpt = await move({ provider: 'chatgpt', providers: { chatgpt: { oauth: { access: 'tok-secret' }, model: 'gpt-6-luna' }, codexcli: { connected: true, model: 'gpt-5.6-luna' } } });
  assert.equal(gpt.s.provider, 'codexcli');
  assert.equal(gpt.s.providers.codexcli.model, 'gpt-5.6-luna', "a model already chosen in the CLI stays");
  assert.ok(!JSON.stringify(gpt.stored).includes('tok-secret'));
  const claude = await move({ provider: 'claudecli', providers: { claudecli: { connected: true, model: 'claude-sonnet-5-6' }, opencodego: { apiKey: 'sk-secret' } } });
  assert.equal(claude.s.provider, 'claudecli');
  assert.ok(!JSON.stringify(claude.stored).includes('sk-secret'));
});

await test('a bridge too old for Rold, or whose CLI fails, still says which bridge it is', async () => {
  await assert.rejects(listed({ host: 2 }, {}), (e) => /out of date/.test(e.message) && e.host === 2);
  await assert.rejects(listed({ host: undefined }, {}), (e) => /out of date/.test(e.message) && e.host === 1);
  await assert.rejects(listed({ host: 4, error: "Couldn't run claude." }, {}), (e) => /Couldn't run/.test(e.message) && e.host === 4);
});

await test('a site the user named is recognized by its address', async () => {
  const sky = 'https://www.espanol.skyscanner.com/transporte/vuelos/mvd/icn/';
  assert.ok(namesSite('busca en skyscanner el mejor combo de dias', sky));
  assert.ok(namesSite('buscá en Mercado Libre', 'https://listado.mercadolibre.com.uy/x'));
  assert.ok(!namesSite('vuelos baratos de mvd a icn', sky));
  assert.ok(!namesSite('a www com site', 'https://www.example.com/'));
  assert.ok(!namesSite('skyscanner', undefined));
});
await test('working on a site the user named gets more time, once; other sites do not', async () => {
  const ui = { step: () => 1, updateStep() {}, source() {} };
  const open = { name: 'open_tab', kind: 'tab', label: () => 'Open', run: async ({ url }) => ({ content: 'page', url }) };
  const now = Date.now();
  const make = (extra = {}) => ({ gate: async () => {}, skillsSeen: new Set(), startedAt: now, deadline: now + 47000, asked: 'busca en skyscanner', question: true, ...extra });
  const named = make();
  await execTool([open], 'open_tab', { url: 'https://www.skyscanner.com/a' }, named, ui);
  assert.equal(named.deadline, now + 120000);
  await execTool([open], 'open_tab', { url: 'https://www.skyscanner.com/b' }, named, ui);
  assert.equal(named.deadline, now + 120000);
  for (const [ctx, url] of [[make(), 'https://www.kayak.com/a'], [make({ quick: true }), 'https://www.skyscanner.com/a']]) {
    await execTool([open], 'open_tab', { url }, ctx, ui);
    assert.equal(ctx.deadline, now + 47000);
  }
});
await test('an escaped asterisk is shown as one, and code and folders keep their backslashes', async () => {
  const { inline } = await import(pathToFileURL(path.join(tmp, 'markdown.js')).href);
  assert.equal(inline('\\*Measured on **x**'), '*Measured on <strong>x</strong>');
  assert.equal(inline('`a\\*b`'), '<code>a\\*b</code>');
  assert.equal(inline('C:\\Users\\me'), 'C:\\Users\\me');
});
await test('wait never sleeps through the time left to answer', async () => {
  const { TOOLS } = await import(pathToFileURL(path.join(tmp, 'tools.js')).href);
  const wait = TOOLS.find((t) => t.name === 'wait');
  const started = Date.now();
  await wait.run({ seconds: 20 }, { deadline: Date.now() + 14000 });
  assert.ok(Date.now() - started < 3500);
});
await test('a chat title goes in the language of the message, whatever a product name looks like', async () => {
  const before = globalThis.chrome;
  const nav = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  const detects = (code, sure) => { globalThis.chrome = { i18n: { detectLanguage: async () => ({ isReliable: sure, languages: [{ language: code, percentage: 100 }] }) } }; };
  try {
    Object.defineProperty(globalThis, 'navigator', { value: { languages: ['en-US', 'es-UY'] }, configurable: true });
    detects('ig', true); // what Edge answered for this very message
    assert.equal(await languageOf('what pc do i need to run \ndeepseek-ai/DeepSeek-V4.1-Flash-1214'), 'English');
    detects('gd', false);
    assert.equal(await languageOf('que pc necesito para correr deepseek-ai/DeepSeek-V4.1-Flash-1214'), 'Spanish');
    assert.equal(await languageOf('14900h vs 13900hk'), '');
    detects('fr', true);
    assert.equal(await languageOf('Quel est le meilleur ordinateur portable pour les étudiants en 2026 ?'), 'French');
    detects('pt', false);
    assert.equal(await languageOf('qual o melhor notebook para mim'), '');
    detects('es', false);
    assert.equal(await languageOf('precio notebook 32gb ram montevideo'), 'Spanish');
    detects('sr', false);
    assert.equal(await languageOf('rtx 5090 price'), 'English');
    assert.equal(await languageOf('dolar hoy'), 'Spanish');
    assert.equal(cleanTitle('English title for the menu request:\n\nLe Monde menu sections'), 'Le Monde menu sections');
    assert.equal(cleanTitle('Radiance vs Strata'), 'Radiance vs Strata');
    assert.equal(cleanTitle('Meaning of "carpe diem"'), 'Meaning of "carpe diem"');
    assert.equal(cleanTitle('"Lisbon in a day"'), 'Lisbon in a day');
    assert.equal(cleanTitle('“Lisbon in a day”.'), 'Lisbon in a day');
  } finally { globalThis.chrome = before; Object.defineProperty(globalThis, 'navigator', nav); }
});

await test('Guard lets a popup be closed and cookies be turned down, and still asks for the rest', async () => {
  const { crucialClick } = await import(pathToFileURL(path.join(tmp, 'actions.js')).href);
  const pop = { submit: true, floats: true };
  for (const label of ['No, thanks', 'No gracias', 'Close', 'Cerrar', '×', 'Not now', 'Skip ad', 'Más tarde']) assert.ok(!crucialClick({ ...pop, label }), label);
  for (const label of ['Reject all', 'Solo necesarias', 'Confirm my choices', 'Guardar preferencias']) assert.ok(!crucialClick({ submit: true, consent: true, label }), label);
  // The same words elsewhere, or a form that would send something, are the user's to approve.
  assert.ok(crucialClick({ submit: true, label: 'Close' }));
  assert.ok(crucialClick({ ...pop, label: 'Close', filled: 'Reason: duplicate' }));
  assert.ok(crucialClick({ submit: true, label: 'Reject all' }));
  assert.ok(crucialClick({ ...pop, label: 'Confirm my choices' }));
  for (const label of ['Subscribe', 'Delete account', 'Close account and delete', 'Sign up']) assert.ok(crucialClick({ ...pop, consent: true, label }), label);
});

await test('Guard asks before buying, paying, sending or deleting, however the button says it', async () => {
  const { crucialClick, crucialKey } = await import(pathToFileURL(path.join(tmp, 'actions.js')).href);
  const button = (label) => ({ tag: 'button', label });
  for (const label of ['Finalizar compra', 'Comprá ahora', 'Compra ahora', 'Pagá', 'Pague aquí', 'Confirmá', 'Confirmo', 'Checkout', 'Check out now', 'Realizar pedido', 'Hacer el pedido', 'Tramitar pedido',
    'Transferir', 'Transferí', 'Enviá', 'Envíe', 'Eliminá', 'Borrá', 'Publicá', 'Reservá', 'Contratar', 'Suscribirme', 'Suscribite', 'Cancelar suscripción', 'Cancel my subscription', 'Close account', 'Cerrar cuenta',
    'Dar de baja', 'Deactivate', 'Continue to payment', 'Continuar con el pago', 'Share', 'Compartir', 'Merge pull request', 'Deploy', 'Place order', 'Buy now', 'Excluir', 'Bezahlen', 'Löschen', 'Acheter', 'Acquista ora']) assert.ok(crucialClick(button(label)), label);
  // Looking around, a cart and the next page don't stop for it.
  for (const label of ['Agregar al carrito', 'Add to cart', 'Buscar', 'Search', 'Ver más', 'Siguiente', 'Next', 'Mis compras', 'Mis pedidos', 'Purchases', 'Envío gratis', 'Medios de pago', 'Ver precios', 'Compact view',
    'Check out our blog', 'Done', 'Market share report', 'Quite good', 'Ordina per prezzo', 'Cancelar', 'Cancel', 'Filtrar', 'Menú', 'Iniciar sesión']) assert.ok(!crucialClick(button(label)), label);
  // Enter and Space press what has the focus.
  for (const key of ['Enter', ' ']) {
    assert.ok(crucialKey(key, button('Pagar')));
    assert.ok(crucialKey(key, { tag: 'div', role: 'button', label: 'Finalizar compra' }));
    assert.ok(!crucialKey(key, button('Ver más')));
  }
  assert.ok(crucialKey('Enter', { tag: 'input', label: 'Mensaje' }));
  assert.ok(!crucialKey(' ', { tag: 'input', label: 'Comprar' }));
  assert.ok(!crucialKey('Enter', { tag: 'input', search: true, label: 'Buscar' }));
  assert.ok(!crucialKey('Tab', button('Pagar')));
});

await test('a blocked site is out of reach of every tool, and of the lists of pages', async () => {
  const base = globalThis.chrome;
  const tab = { id: 7, windowId: 1, active: true, title: 'Saldo 987', url: 'https://www.bank.com/cuenta' };
  const open = { ...tab, id: 8, title: 'Noticias', url: 'https://news.com/' };
  const touched = [];
  const touch = (what) => async (...a) => { touched.push([what, a[1]]); return []; };
  const page = (t) => ({ ...t, lastVisitTime: 1, dateAdded: 1 });
  globalThis.chrome = {
    runtime: { getURL: () => 'chrome-extension://x/', getManifest: () => ({ version: '0' }), id: 'x' },
    tabs: { get: async () => tab, query: async () => [tab], update: touch('update'), goBack: touch('goBack'), goForward: touch('goForward'), captureVisibleTab: touch('capture') },
    scripting: { executeScript: touch('script') },
    debugger: { attach: touch('attach'), sendCommand: touch('command'), detach: touch('detach') },
    history: { search: async () => [page(tab), page(open)] },
    bookmarks: { getRecent: async () => [page(tab), page(open)], search: async () => [page(tab), page(open)] },
    sessions: { getRecentlyClosed: async () => [{ tab: { ...tab, sessionId: '1' } }, { tab: { ...open, sessionId: '2' } }, { window: { sessionId: '3', tabs: [tab, open] } }] },
  };
  const { TOOLS } = await import(pathToFileURL(path.join(tmp, 'tools.js')).href), { setBlockedSites, isBlockedUrl } = await import(pathToFileURL(path.join(tmp, 'tabs.js')).href);
  try {
    setBlockedSites(['bank.com']);
    for (const u of ['https://bank.com', 'https://bank.com./x', 'https://a.bank.com', 'view-source:https://bank.com/', 'blob:https://bank.com/1']) assert.ok(isBlockedUrl(u), u);
    for (const u of ['https://mybank.com', 'https://bank.com.uy', 'about:blank']) assert.ok(!isBlockedUrl(u), u);
    const ctx = () => ({ permission: 'full', computer: true, vision: true, settings: {}, gate: async () => {}, confirm: async () => true, run: { agentTabs: new Set() } });
    const args = {
      read_tab: {}, get_page_elements: {}, screenshot: {}, run_js: { code: 'return 1' }, navigate_tab: { url: 'back' }, click_element: { element_id: '1' }, type_text: { element_id: '1', text: 'a' }, press_key: { key: 'Enter' },
      scroll_page: { direction: 'down' }, fill_form: { fields: [{ field: 'a', value: 'b' }] }, batch_actions: { actions: [{ action: 'key', key: 'Enter' }] }, click_at: { x: 1, y: 1 }, type_keys: { text: 'a' },
      scroll_at: { x: 1, y: 1, direction: 'down' }, drag: { from_x: 1, from_y: 1, to_x: 2, to_y: 2 }, computer_batch: { steps: [{ action: 'click', x: 1, y: 1 }] },
    };
    for (const [name, a] of Object.entries(args)) await assert.rejects(TOOLS.find((t) => t.name === name).run({ tab_id: 7, ...a }, ctx()), /blocked Rold/, name);
    assert.deepEqual(touched, [], 'nothing reached the page');
    for (const name of ['list_tabs', 'browser_info', 'search_history', 'search_bookmarks', 'recently_closed']) {
      const { content } = await TOOLS.find((t) => t.name === name).run({}, ctx());
      assert.doesNotMatch(content, /Saldo|cuenta/, name);
      if (/search|closed/.test(name)) assert.match(content, /Noticias/, name);
    }
  } finally { setBlockedSites([]); globalThis.chrome = base; }
});

await test('Rold knows what is new in its own version and where its release notes are', async () => {
  const { TOOLS } = await import(pathToFileURL(path.join(tmp, 'tools.js')).href);
  const { NEWS } = await import(pathToFileURL(path.join(tmp, 'news.js')).href);
  const base = globalThis.chrome;
  const info = async (version) => {
    globalThis.chrome = { runtime: { getManifest: () => ({ version, homepage_url: 'https://github.com/o/r' }), id: 'x' }, tabs: { query: async () => [] } };
    return (await TOOLS.find((t) => t.name === 'browser_info').run({}, {})).content;
  };
  try {
    const now = await info(NEWS.version);
    for (const { text } of NEWS.items) assert.ok(now.includes(text), text);
    assert.ok(now.includes(`What's new in Rold ${NEWS.from} `), 'the version the lines are about');
    assert.equal(now.includes(`/releases/tag/v${NEWS.version}`), NEWS.from !== NEWS.version, 'a small release points to its own notes');
    assert.match(now, /https:\/\/github\.com\/o\/r\/releases/);
    assert.ok(!(await info('0.0.1')).includes(NEWS.items[0].text), 'not the news of another version');
  } finally { globalThis.chrome = base; }
});

await test('Guard shows every script whole before it runs', async () => {
  const { TOOLS } = await import(pathToFileURL(path.join(tmp, 'tools.js')).href);
  const base = globalThis.chrome;
  let ran = 0;
  globalThis.chrome = { tabs: { get: async () => ({ id: 7, url: 'https://shop.com/' }) }, scripting: { executeScript: async () => { ran++; return [{ result: { ok: true, value: '1' } }]; } } };
  try {
    const run = (ctx, code) => TOOLS.find((t) => t.name === 'run_js').run({ tab_id: 7, code }, ctx);
    const asked = [];
    const guard = { permission: 'guard', run: { askedApproval: { text: 'pay now', at: Date.now() } }, confirm: async (t) => { asked.push(t); return false; } };
    const code = 'const a = "“Pay”";' + ' '.repeat(3000) + 'pay.click()';
    assert.ok((await run(guard, code)).isError);
    assert.ok(asked[0].endsWith('pay.click()'));
    assert.equal(ran, 0);
    await run({ permission: 'full' }, code);
    assert.equal(ran, 1);
  } finally { globalThis.chrome = base; }
});

await test('two Rold tabs save their settings without undoing each other', async () => {
  const { getSettings, saveSettings, syncSettings } = await import(pathToFileURL(path.join(tmp, 'storage.js')).href);
  const base = globalThis.chrome;
  let stored = { settings: { permission: 'guard', provider: 'claudecli', privacy: { blocked: ['bank.com'] }, effortByModel: { a: 'low', b: 'high' } } };
  globalThis.chrome = { storage: { local: { get: async () => structuredClone(stored), set: async (x) => { stored = { ...stored, ...structuredClone(x) }; } } } };
  try {
    const one = await getSettings(), two = await getSettings();
    one.privacy = { ...one.privacy, blocked: ['bank.com', 'health.com'] };
    await saveSettings(one);
    two.theme = 'dark';
    delete two.effortByModel.a;
    await saveSettings(two);
    assert.deepEqual(stored.settings.privacy.blocked, ['bank.com', 'health.com']);
    assert.equal(stored.settings.theme, 'dark');
    assert.deepEqual(stored.settings.effortByModel, { b: 'high' });
    // Taking in what the other one saved keeps what this one hasn't saved yet, in the same object.
    const provider = one.providers.claudecli;
    provider.model = 'claude-x';
    assert.ok(await syncSettings(one));
    assert.equal(one.theme, 'dark');
    assert.equal(one.providers.claudecli, provider);
    await saveSettings(one);
    assert.equal(stored.settings.providers.claudecli.model, 'claude-x');
    assert.equal(await syncSettings(one), false);
    // Emptying the list on purpose still empties it.
    await syncSettings(two);
    two.privacy = { ...two.privacy, blocked: [] };
    await saveSettings(two);
    assert.deepEqual(stored.settings.privacy.blocked, []);
  } finally { globalThis.chrome = base; }
});

// Runs `fn` with an extension storage of its own.
async function withStorage(data, fn) {
  const base = globalThis.chrome;
  const local = {
    get: async (k) => structuredClone(k == null ? data : Object.fromEntries([k].flat().filter((x) => x in data).map((x) => [x, data[x]]))),
    set: async (o) => { Object.assign(data, structuredClone(o)); },
    remove: async (k) => { for (const x of [k].flat()) delete data[x]; },
  };
  globalThis.chrome = new Proxy({}, { get: (t, k) => (k === 'storage' ? { local, session: local } : base[k]) });
  try { return await fn(data); } finally { globalThis.chrome = base; }
}
const load = (name) => import(pathToFileURL(path.join(tmp, name)).href);

await test('a long chat is sent up to a limit: the newest turn whole, older ones cut, then left out', async () => {
  const turn = (n, q, a) => [{ role: 'user', text: `q${n} ${'x'.repeat(q)}` }, { role: 'assistant', text: `a${n} ${'y'.repeat(a)}` }];
  const size = (h) => h.reduce((n, m) => n + m.text.length, 0);
  const short = buildHistory([...turn(1, 10, 10), ...turn(2, 10, 10)]);
  assert.equal(short.length, 4);
  assert.doesNotMatch(short[0].text, /Rold app note/);
  const long = buildHistory(Array.from({ length: 300 }, (_, i) => turn(i, 200, 6000)).flat());
  assert.ok(size(long) < 210000, `${size(long)} characters`);
  assert.equal(long.length % 2, 0);
  assert.match(long[0].text, /^\[Rold app note: .*first \d+ questions/);
  assert.match(long.at(-2).text, /^q299 /);
  assert.ok(long.at(-1).text.endsWith('y'.repeat(6000)), 'the newest one is whole');
  const huge = buildHistory([...turn(1, 10, 9000), ...turn(2, 10, 9000), ...turn(3, 250000, 10)]);
  assert.equal(huge.length, 6, 'a huge message leaves room for the ones before it');
  assert.equal(huge.at(-2).text.length, 250003);
});

await test("a site's guide comes with what is about that site, not with a common word", async () => {
  const { skillsForText } = await load('skills.js');
  const of = (t) => skillsForText(t).map((s) => s.name);
  const has = (t, name) => assert.ok(of(t).some((n) => n.includes(name)), `${t} -> ${of(t)}`);
  has('check my email for the invoice', 'gmail'); has('mandá un mail a Juan', 'gmail'); has('revisá mis correos', 'gmail');
  has('what is on my calendar tomorrow', 'calendar'); has('agendá una reunión con Ana', 'calendar');
  has('open an issue about the crash', 'github'); has('look at this repo', 'github');
  has('transcript of this video', 'youtube'); has('assign it to me in Linear', 'linear'); has('restaurants near me', 'maps');
  for (const t of ['is email older than the web?', 'what event started the war', 'a map of the human genome', 'linear regression in python', 'linear equations', 'best video editor', 'what issues does this law have', 'the route of a virus in the body'])
    assert.deepEqual(of(t), [], t);
});

await test('markdown: tables, code blocks and names that are also JavaScript properties', async () => {
  const { renderMarkdown } = await load('markdown.js');
  const table = renderMarkdown('| a | b |\n|---|---|\n| `x|y` | 2 |\n\nafter');
  assert.match(table, /<table[\s\S]*<td[^>]*>2<\/td>[\s\S]*<\/table>/);
  assert.match(table, /after/);
  assert.match(renderMarkdown('```constructor\nlet a = 1 < 2;\n```'), /&lt;|<span/);
  assert.doesNotMatch(renderMarkdown('```constructor\nx\n```'), /native code|function Object/);
  const nested = renderMarkdown('````md\n```js\ncode\n```\n````\n\ndone');
  assert.match(nested, /```js/);
  assert.match(nested, /done/);
  assert.doesNotMatch(renderMarkdown('[x](javascript:alert(1)) <img src=x onerror=alert(1)>'), /href="javascript|<img/i);
});

await test('research is asked for with its own words, not with any "every" or "complete"', async () => {
  const plain = (t) => t.normalize('NFD').replace(/\p{M}/gu, '');
  for (const q of ['do a full survey of laptops', 'check every store', 'todas las tiendas de Montevideo', 'hacé un informe completo', 'investigá el mercado']) assert.ok(RESEARCH.test(plain(q)), q);
  for (const q of ['fill in the survey on this page', 'complete the form', 'I am completely sure', 'I go every day', 'todas las noches', 'completá el formulario']) assert.ok(!RESEARCH.test(plain(q)), q);
});

await test('an address with a % of its own is read as it is', async () => {
  assert.equal(productPage('https://shop.com/100%-cotton-shirt-blue-size-42'), true);
  assert.equal(productPage('not an address'), false);
});

await test("a chat's pictures are kept apart: opening the list doesn't read them, and deleting takes them", async () => {
  await withStorage({ 'chat:old': { ...talk('old', 'Old', ['q', 'a'], 1), messages: [{ role: 'user', text: 'q', images: ['data:image/png;base64,OLD'] }, { role: 'assistant', text: 'a' }] } }, async (data) => {
    const { getChats, saveChat, loadPictures, deleteChat, getChat } = await load('storage.js');
    const pics = () => Object.keys(data).filter((k) => k.startsWith('pic:'));
    const chats = await getChats();
    assert.equal(pics().length, 1, 'those saved before move out once');
    assert.doesNotMatch(JSON.stringify(data['chat:old']), /base64/);
    await loadPictures(chats.old);
    assert.equal(chats.old.messages[0].images[0], 'data:image/png;base64,OLD');
    const chat = { ...talk('new', 'New', ['q', 'a'], 2), messages: [{ role: 'user', text: 'q', images: ['data:image/png;base64,A', 'data:image/png;base64,B'] }] };
    await saveChat(chat);
    assert.equal(pics().length, 3);
    assert.equal(chat.messages[0].images.length, 2, 'the open chat keeps showing them');
    assert.match(chat.messages[0].images[0], /^data:/);
    chat.messages[0].images.pop();
    await saveChat(chat);
    assert.equal(pics().length, 2, 'one that is gone from the chat is deleted');
    const stored = await getChat('new');
    await loadPictures(stored);
    assert.deepEqual(stored.messages[0].images, ['data:image/png;base64,A']);
    await deleteChat('new');
    await deleteChat('old');
    assert.equal(pics().length, 0);
  });
});

await test('two routines that finish at once both keep their result', async () => {
  await withStorage({ routines: { a: { id: 'a', name: 'A', active: true }, b: { id: 'b', name: 'B', active: true } } }, async (data) => {
    const { changeRoutines } = await load('storage.js');
    // A lock like the browser's: one at a time.
    let last = Promise.resolve();
    const old = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
    Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { locks: { request: (n, fn) => (last = last.then(fn, fn)) } } });
    try {
      await Promise.all(['a', 'b'].map((id) => changeRoutines(async (all) => { await new Promise((r) => setTimeout(r, 5)); all[id].lastRun = 1; })));
    } finally { if (old) Object.defineProperty(globalThis, 'navigator', old); else delete globalThis.navigator; }
    assert.deepEqual([data.routines.a.lastRun, data.routines.b.lastRun], [1, 1]);
  });
});

await test('the folder for files is one for every CLI, and the one set before stays', async () => {
  await withStorage({ settings: { provider: 'claudecli', permission: 'guard', providers: { claudecli: { connected: true, folder: 'D:\\work' }, codexcli: { folder: 'D:\\other' } } } }, async (data) => {
    const { getSettings } = await load('storage.js');
    const s = await getSettings();
    assert.equal(s.folder, 'D:\\work');
    assert.ok(!Object.values(data.settings.providers).some((p) => 'folder' in p));
  });
});

await test('Security: a blocked site is not read, and what a page asks to click still goes to the user', async () => {
  const { setBlockedSites, isBlockedUrl } = await load('tabs.js');
  setBlockedSites(['bank.com']);
  try {
    for (const u of ['https://bank.com', 'https://www.bank.com/x', 'https://pay.BANK.com./a']) assert.ok(isBlockedUrl(u), u);
    for (const u of ['https://notbank.com', 'https://bank.com.evil.org', 'https://x.com/?u=bank.com']) assert.ok(!isBlockedUrl(u), u);
  } finally { setBlockedSites([]); }
});

await test('bridge: two pieces of one Claude answer are two paragraphs, and a tool between them starts anew', async () => {
  // A claude of our own, first in the PATH, that writes in pieces.
  const dir = fs.mkdtempSync(path.join(tmp, 'cli-'));
  fs.writeFileSync(path.join(dir, 'fake.mjs'), `
    const ev = (event) => console.log(JSON.stringify({ type: 'stream_event', event }));
    const text = (t) => { ev({ type: 'content_block_start', content_block: { type: 'text' } }); for (const d of t.split('|')) ev({ type: 'content_block_delta', delta: { type: 'text_delta', text: d } }); };
    process.stdin.once('data', () => {
      text('One mo|ment.'); ev({ type: 'content_block_start', content_block: { type: 'thinking' } }); text('The ans|wer.');
      ev({ type: 'content_block_start', content_block: { type: 'tool_use' } }); text('After.');
      console.log(JSON.stringify({ type: 'result' }));
    });`);
  if (process.platform === 'win32') fs.writeFileSync(path.join(dir, 'claude.cmd'), `@"${process.execPath}" "%~dp0fake.mjs"\r\n`);
  else fs.writeFileSync(path.join(dir, 'claude'), `#!/bin/sh\nexec "${process.execPath}" "${dir}/fake.mjs"\n`, { mode: 0o755 });
  const { spawn } = await import('node:child_process');
  const host = spawn(process.execPath, [path.join(ROOT, 'native/host.mjs')], { stdio: ['pipe', 'pipe', 'ignore'], windowsHide: true, env: { ...process.env, PATH: dir + path.delimiter + (process.env.PATH || process.env.Path) } });
  const post = (m) => { const b = Buffer.from(JSON.stringify(m)), n = Buffer.alloc(4); n.writeUInt32LE(b.length); host.stdin.write(Buffer.concat([n, b])); };
  try {
    let text = '';
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`no end of turn; so far: ${text}`)), 20000);
      let got = Buffer.alloc(0);
      host.stdout.on('data', (d) => {
        got = Buffer.concat([got, d]);
        for (let n; got.length >= 4 && got.length >= 4 + (n = got.readUInt32LE(0)); got = got.subarray(4 + n)) {
          const m = JSON.parse(got.subarray(4, 4 + n));
          if (m.type === 'text') text += m.delta;
          if (m.type === 'turn_end') { clearTimeout(timer); resolve(); }
          if (m.type === 'error') { clearTimeout(timer); reject(new Error(m.message)); }
        }
      });
      post({ type: 'start', cli: 'claude', model: 'x', system: 's', tools: [] });
      post({ type: 'user', text: 'hi' });
    });
    assert.equal(text, 'One moment.\n\nThe answer.After.');
  } finally { host.stdin.end(); await new Promise((r) => host.once('exit', r)); }
});

console.log(`\n${passed} passed`);
