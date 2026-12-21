// Offline check of the agent loop for every model API (Anthropic Messages, OpenAI Responses,
// Chat Completions, and the coding agent CLIs): a scripted model replies, and the test checks what Rold sends back and
// answers. It tests the conversation protocol only; no web page is involved.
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
fs.cpSync(path.join(ROOT, 'js'), tmp, { recursive: true });
fs.writeFileSync(path.join(tmp, 'package.json'), '{"type":"module"}');
const deep = () => new Proxy(function () {}, {
  get: (t, k) => (k === 'then' ? undefined : k === 'getManifest' ? () => ({ version: '0', name: 'Rold', manifest_version: 3 }) : deep()),
  apply: () => deep(),
});
globalThis.chrome = deep();
const { runAgent, OFFER_FIGURE, RESEARCH, NO_OPEN, productPage, wantsPresearch, execTool, buildHistory, warmAgent } = await import(pathToFileURL(path.join(tmp, 'agent.js')).href);

const MODELS = {
  anthropic: ['claude-sonnet-5-5', 'messages'],
  responses: ['gpt-6-luna', 'responses'],
  chat: ['kimi-k3', 'chat-completions'],
};
const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const sse = (events) => new Response(events.map((e) => `data: ${JSON.stringify(e)}\n\n`).join('') + 'data: [DONE]\n\n', { status: 200, headers: { 'content-type': 'text/event-stream' } });

// Runs one chat against a scripted model. Each reply is a function of the request body.
async function chat(format, replies, { live = false, userText = 'quién ganó el mundial 2022' } = {}) {
  const sent = [];
  let n = 0;
  globalThis.fetch = async (url, init) => {
    const body = JSON.parse(init.body);
    sent.push(body);
    const reply = replies[n++];
    if (!reply) throw new Error(`${format}: the model was called ${n} times, more than scripted`);
    return reply(body);
  };
  const drafts = [];
  const [model, api] = MODELS[format];
  const ui = {
    step: () => 1, updateStep() {}, source() {}, text() {}, confirm: async () => false, log() {},
    ...(live ? { preview: (t) => drafts.push(t) } : {}),
  };
  const settings = {
    provider: 'opencodego', permission: 'read', memory: { enabled: false, reads: false }, computerUse: false,
    providers: { opencodego: { apiKey: 'test', model, models: [model], apis: { [model]: api } } },
  };
  const answer = await runAgent({ settings, history: [], userText, ui, headless: true, mode: 'chat' });
  assert.equal(n, replies.length, `${format}: expected ${replies.length} model requests, got ${n}`);
  return { answer, sent, drafts };
}
const msgs = (b) => b.messages || b.input;
const hasTool = (b, pred) => (b.tools || []).some(pred);
let passed = 0;
const test = async (name, fn) => { await fn(); passed++; console.log('ok -', name); };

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

// A tool call, its result, then an answer with no link after a search: the source check asks
// again without the draft, and the final answer keeps its link.
await test('anthropic: tool round, source check, answer', async () => {
  const { answer, sent } = await chat('anthropic', [
    () => json({ content: [{ type: 'text', text: 'Checking.' }, { type: 'tool_use', id: 't1', name: 'no_such_tool', input: {} }], stop_reason: 'tool_use' }),
    () => json({ content: [{ type: 'server_tool_use', id: 's1', name: 'web_search', input: { query: 'q' } }, { type: 'web_search_tool_result', tool_use_id: 's1', content: [] }, { type: 'text', text: 'Draft.' }], stop_reason: 'end_turn' }),
    () => json({ content: [{ type: 'text', text: 'Argentina ([fifa.com](https://www.fifa.com/a)).' }], stop_reason: 'end_turn' }),
  ]);
  assert.match(answer, /Argentina/);
  assert.ok(!hasTool(sent[0], (t) => String(t.type).startsWith('web_search')), 'no built-in search: Rold searches with Exa');
  assert.ok(hasTool(sent[0], (t) => t.name === 'web_search' && t.input_schema), "Rold's search offered");
  const third = msgs(sent[2]);
  assert.equal(third[1].content[1].type, 'tool_use');
  assert.equal(third[2].content[0].type, 'tool_result');
  assert.match(third[2].content[0].content, /^\[Rold tool result/);
  assert.deepEqual(third[3].content.map((b) => b.type), ['server_tool_use', 'web_search_tool_result'], 'draft text hidden');
  assert.match(JSON.stringify(third[4].content), /Rold app instruction/);
});

await test('anthropic: search citations become links', async () => {
  const { answer } = await chat('anthropic', [
    () => json({ content: [
      { type: 'server_tool_use', id: 's1', name: 'web_search', input: { query: 'q' } },
      { type: 'web_search_tool_result', tool_use_id: 's1', content: [{ type: 'web_search_result', url: 'https://www.fifa.com/a', title: 'FIFA' }] },
      { type: 'text', text: 'Argentina won', citations: [{ type: 'web_search_result_location', url: 'https://www.fifa.com/a', title: 'FIFA', cited_text: 'x' }] },
      { type: 'text', text: '.' },
    ], stop_reason: 'end_turn' }),
  ]);
  assert.match(answer, /Argentina won \(\[fifa\.com\]\(https:\/\/www\.fifa\.com\/a\)\)\./);
});

await test('anthropic: streamed reply with a tool call', async () => {
  const { answer, drafts, sent } = await chat('anthropic', [
    () => sse([
      { type: 'message_start', message: { id: 'm1', role: 'assistant', content: [] } },
      { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } },
      { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'Checking.' } },
      { type: 'content_block_stop', index: 0 },
      { type: 'content_block_start', index: 1, content_block: { type: 'tool_use', id: 't1', name: 'no_such_tool', input: {} } },
      { type: 'content_block_delta', index: 1, delta: { type: 'input_json_delta', partial_json: '{"a":' } },
      { type: 'content_block_delta', index: 1, delta: { type: 'input_json_delta', partial_json: '1}' } },
      { type: 'content_block_stop', index: 1 },
      { type: 'message_delta', delta: { stop_reason: 'tool_use' } },
      { type: 'message_stop' },
    ]),
    () => sse([
      { type: 'message_start', message: { id: 'm2', role: 'assistant', content: [] } },
      { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } },
      { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'Argentina ([fifa.com](https://www.fifa.com/a)).' } },
      { type: 'content_block_stop', index: 0 },
      { type: 'message_delta', delta: { stop_reason: 'end_turn' } },
      { type: 'message_stop' },
    ]),
  ], { live: true });
  assert.ok(sent[0].stream, 'asked for a stream');
  assert.match(answer, /Argentina/);
  assert.deepEqual(msgs(sent[1])[1].content[1].input, { a: 1 }, 'tool input rebuilt from the stream');
  assert.ok(drafts.some((d) => /Argentina/.test(d)), 'answer shown while written');
});

await test('responses: tool round, source check, answer', async () => {
  const { answer, sent } = await chat('responses', [
    () => json({ output: [{ type: 'function_call', call_id: 'c1', name: 'no_such_tool', arguments: '{}' }] }),
    () => json({ output: [{ type: 'web_search_call', id: 'w1', action: { type: 'search', query: 'q' } }, { type: 'message', content: [{ type: 'output_text', text: 'Draft.' }] }] }),
    () => json({ output: [{ type: 'message', content: [{ type: 'output_text', text: 'Argentina ([fifa.com](https://www.fifa.com/a)).' }] }] }),
  ]);
  assert.match(answer, /Argentina/);
  assert.ok(!hasTool(sent[0], (t) => t.type === 'web_search'), 'no built-in search: Rold searches with Exa');
  assert.ok(hasTool(sent[0], (t) => t.type === 'function' && t.name === 'web_search'), "Rold's search offered");
  const third = msgs(sent[2]);
  assert.ok(third.some((i) => i.type === 'function_call_output' && /^\[Rold tool result/.test(i.output)));
  assert.ok(!third.some((i) => i.type === 'message'), 'draft text hidden');
});

await test('citation marker cleanup preserves line breaks', async () => {
  const { answer } = await chat('responses', [
    () => json({ output: [{ type: 'message', content: [{ type: 'output_text', text: 'First row\nciteturn0search0Second row ([source](https://example.com))' }] }] }),
  ]);
  assert.match(answer, /First row\nSecond row/);
});

await test('responses: streamed answer', async () => {
  const final = { output: [{ type: 'message', content: [{ type: 'output_text', text: 'Argentina ([fifa.com](https://www.fifa.com/a)).' }] }], status: 'completed' };
  const { answer, drafts } = await chat('responses', [
    () => sse([
      { type: 'response.output_item.added', output_index: 0, item: { type: 'message' } },
      { type: 'response.output_text.delta', output_index: 0, delta: 'Argentina ([fifa.com](https://www.fifa.com/a)).' },
      { type: 'response.completed', response: final },
    ]),
  ], { live: true });
  assert.match(answer, /Argentina/);
  assert.ok(drafts.length, 'answer shown while written');
});

await test('chat: tool round and answer', async () => {
  const { answer, sent } = await chat('chat', [
    () => json({ choices: [{ finish_reason: 'tool_calls', message: { role: 'assistant', content: '', tool_calls: [{ id: 'k1', type: 'function', function: { name: 'no_such_tool', arguments: '{}' } }] } }] }),
    () => json({ choices: [{ finish_reason: 'stop', message: { role: 'assistant', content: 'Argentina ([fifa.com](https://www.fifa.com/a)).' } }] }),
  ]);
  assert.match(answer, /Argentina/);
  const second = msgs(sent[1]);
  assert.equal(second[2].role, 'assistant');
  assert.equal(second[3].role, 'tool');
  assert.match(second[3].content, /^\[Rold tool result/);
});

await test('chat: a memory answer that calls a past event "not yet played" is sent back once', async () => {
  const year = new Date().getFullYear();
  const { answer, sent } = await chat('chat', [
    () => json({ choices: [{ finish_reason: 'stop', message: { role: 'assistant', content: 'Todavía no se jugó.' } }] }),
    () => json({ choices: [{ finish_reason: 'stop', message: { role: 'assistant', content: 'Ganó X ([fifa.com](https://www.fifa.com/a)).' } }] }),
  ], { userText: `quién ganó el mundial ${year}` });
  assert.match(answer, /Ganó X/);
  assert.match(JSON.stringify(msgs(sent[1])), /not in the future/);
});

await test('chat: streamed reply with a split tool call', async () => {
  const chunk = (delta, finish_reason = null) => ({ choices: [{ index: 0, delta, finish_reason }] });
  const { answer, sent, drafts } = await chat('chat', [
    () => sse([
      chunk({ role: 'assistant', reasoning_content: 'think' }),
      chunk({ tool_calls: [{ index: 0, id: 'k1', type: 'function', function: { name: 'no_such', arguments: '{"a"' } }] }),
      chunk({ tool_calls: [{ index: 0, function: { name: '_tool', arguments: ':1}' } }] }, 'tool_calls'),
    ]),
    () => sse([chunk({ content: 'Argentina ' }), chunk({ content: '([fifa.com](https://www.fifa.com/a)).' }, 'stop')]),
  ], { live: true });
  assert.match(answer, /Argentina/);
  const call = msgs(sent[1])[2];
  assert.equal(call.tool_calls[0].function.name, 'no_such_tool');
  assert.equal(call.tool_calls[0].function.arguments, '{"a":1}');
  assert.equal(call.reasoning_content, 'think', 'reasoning kept for thinking models');
  assert.ok(drafts.some((d) => /Argentina/.test(d)));
});

await test('chat: backend that ignores the stream request', async () => {
  const { answer } = await chat('chat', [
    () => json({ choices: [{ finish_reason: 'stop', message: { role: 'assistant', content: 'Argentina ([fifa.com](https://www.fifa.com/a)).' } }] }),
  ], { live: true });
  assert.match(answer, /Argentina/);
});

// ---- Coding agent CLIs (Claude Code, OpenCode, Codex through Rold's native host): a scripted
// host replies with the bridge's messages (text, call, permission, turn_end...).
const CLI_PROVIDER = { claude: ['claudecli', 'claude-sonnet-5-5', 'low'], opencode: ['opencodecli', 'opencode/deepseek-v4.1-flash-free', ''], codex: ['codexcli', 'gpt-6-luna', 'low'] };
async function cliChat(host, { cli = 'claude', mode = 'default', permission = 'guard', confirm = async () => false, userText = 'quién ganó el mundial 2022', headless = true, warm = false } = {}) {
  const posted = [];
  const asked = [];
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
    const [key, model, effort] = CLI_PROVIDER[cli];
    const ui = { step: () => 1, updateStep() {}, source() {}, text() {}, log() {}, confirm: async (t) => { asked.push(t); return confirm(t); } };
    const settings = {
      provider: key, permission, memory: { enabled: false, reads: false }, computerUse: false,
      providers: { [key]: { connected: true, model, models: [model], efforts: { [model]: effort ? [effort] : [] }, mode } },
      effortByModel: effort ? { [`${key}:${model}`]: effort } : {},
    };
    if (warm) { await warmAgent(settings); await new Promise((r) => setTimeout(r, 5)); }
    const answer = await runAgent({ settings, history: [], userText, ui, headless, mode: 'chat' });
    await new Promise((r) => setTimeout(r, 10));
    return { answer, posted, asked, connects };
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
    assert.equal(start.nativeSearch, false);
    assert.equal(start.tools.some((t) => t.name === 'web_search'), true);
    assert.ok(start.tools.every((t) => t.inputSchema), 'tools sent as MCP tools');
    if (prefix) assert.ok(start.system.includes(`${prefix}read_url`), 'tool names with their prefix');
    const result = posted.find((m) => m.type === 'result');
    assert.equal(result.id, 't1');
    assert.match(result.content[0].text, /^\[Rold tool result/);
    assert.equal(posted.at(-1).type, 'stop', 'the agent stopped when the task ended');
  });
}

await test('claude code: default mode refuses file and terminal tools without asking', async () => {
  const { answer, posted, asked } = await cliChat((m, emit) => {
    if (m.type === 'user') emit({ type: 'permission', requestId: 'p1', tool: 'Bash', input: { command: 'del x' } });
    if (m.type === 'permission') said(LINKED).forEach(emit);
  });
  assert.match(answer, /Argentina/);
  assert.equal(asked.length, 0);
  assert.equal(posted.find((m) => m.type === 'permission').allow, false);
});

await test('claude code: its web search runs without asking', async () => {
  const { posted, asked } = await cliChat((m, emit) => {
    if (m.type === 'user') emit({ type: 'permission', requestId: 'p1', tool: 'WebSearch', input: { query: 'mundial 2022' } });
    if (m.type === 'permission') said(LINKED).forEach(emit);
  });
  assert.equal(asked.length, 0);
  assert.equal(posted.find((m) => m.type === 'permission').allow, true);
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

await test("the bridge's first version asks to run the installer again", async () => {
  await assert.rejects(cliChat((m, emit) => {
    if (m.type === 'user') emit({ type: 'event', ev: { type: 'system', subtype: 'init' } });
  }), /out of date.*Run the command from Settings/);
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
  const { nearHere } = await import(pathToFileURL(path.join(tmp, 'tools.js')).href);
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
  const { dayTabs } = await import(pathToFileURL(path.join(tmp, 'tools.js')).href);
  assert.ok(dayTabs('## Arribos y Partidas\nlun, 21 dic\nHoy\nmar, 22 dic\nMañana\nmié, 23 dic\nPasado mañana\n| Colonia | 11:20 |'));
  assert.ok(dayTabs('Showtimes\nToday\nTomorrow\nSat 26'));
  assert.ok(!dayTabs('El dólar hoy cotiza a $42,55. Mañana abre el mercado.'));
  const read = { name: 'read_url', kind: 'read', label: () => 'Reading', run: async () => ({ content: 'Arribos\nHoy\nMañana\n11:20 Colonia' }) };
  const r = await execTool([read], 'read_url', { url: 'https://www.buquebus.com/info/arribos-y-partidas' }, { gate: async () => {} }, { step: () => 1, updateStep() {}, source() {} });
  assert.match(r.content, /one day at a time[\s\S]*click that day/);
});

await test('Exa search results keep their page text, date and address; a rate limit is an error', async () => {
  const { parseExa } = await import(pathToFileURL(path.join(tmp, 'tools.js')).href);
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

fs.rmSync(tmp, { recursive: true, force: true });
console.log(`\n${passed} passed`);
