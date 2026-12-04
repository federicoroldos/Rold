// Offline check of the agent loop for every model API (Anthropic Messages, OpenAI Responses,
// Chat Completions, Claude Code): a scripted model replies, and the test checks what Rold sends back and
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
const { runAgent, OFFER_FIGURE } = await import(pathToFileURL(path.join(tmp, 'agent.js')).href);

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
    provider: 'opencode', permission: 'read', memory: { enabled: false, reads: false }, computerUse: false,
    providers: { opencode: { apiKey: 'test', model, models: [model], apis: { [model]: api } } },
  };
  const answer = await runAgent({ settings, history: [], userText, ui, headless: true, mode: 'chat' });
  assert.equal(n, replies.length, `${format}: expected ${replies.length} model requests, got ${n}`);
  return { answer, sent, drafts };
}
const msgs = (b) => b.messages || b.input;
const hasTool = (b, pred) => (b.tools || []).some(pred);
let passed = 0;
const test = async (name, fn) => { await fn(); passed++; console.log('ok -', name); };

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
  assert.ok(hasTool(sent[0], (t) => t.type === 'web_search_20250305'), 'built-in search offered');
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

await test('anthropic: refused built-in search falls back to Rold search', async () => {
  const { answer, sent } = await chat('anthropic', [
    () => json({ type: 'error', error: { type: 'invalid_request_error', message: 'tools.0: web_search_20250305 is not supported for this model' } }, 400),
    () => json({ content: [{ type: 'text', text: 'Argentina ([fifa.com](https://www.fifa.com/a)).' }], stop_reason: 'end_turn' }),
  ]);
  assert.match(answer, /Argentina/);
  assert.ok(!hasTool(sent[1], (t) => String(t.type).startsWith('web_search')), 'built-in search removed');
  assert.ok(hasTool(sent[1], (t) => t.name === 'web_search' && t.input_schema), 'Rold search added');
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
  assert.ok(hasTool(sent[0], (t) => t.type === 'web_search'), 'built-in search offered outside ChatGPT sign-in');
  const third = msgs(sent[2]);
  assert.ok(third.some((i) => i.type === 'function_call_output' && /^\[Rold tool result/.test(i.output)));
  assert.ok(third.some((i) => i.type === 'web_search_call'), 'search kept for a backend that accepts it');
  assert.ok(!third.some((i) => i.type === 'message'), 'draft text hidden');
});

await test('citation marker cleanup preserves line breaks', async () => {
  const { answer } = await chat('responses', [
    () => json({ output: [{ type: 'message', content: [{ type: 'output_text', text: 'First row\nciteturn0search0Second row ([source](https://example.com))' }] }] }),
  ]);
  assert.match(answer, /First row\nSecond row/);
});

await test('responses: refused built-in search falls back to Rold search', async () => {
  const { sent } = await chat('responses', [
    () => json({ error: { message: "Unsupported tool type: 'web_search'" } }, 400),
    () => json({ output: [{ type: 'message', content: [{ type: 'output_text', text: 'Argentina ([fifa.com](https://www.fifa.com/a)).' }] }] }),
  ]);
  assert.ok(!hasTool(sent[1], (t) => t.type === 'web_search'));
  assert.ok(hasTool(sent[1], (t) => t.type === 'function' && t.name === 'web_search'));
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

// ---- Claude Code (the claude command through Rold's native host): a scripted host replies.
async function claudeChat(host, { mode = 'default', permission = 'guard', confirm = async () => false, userText = 'quién ganó el mundial 2022' } = {}) {
  const posted = [];
  const asked = [];
  const base = globalThis.chrome;
  const connect = () => {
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
    const model = 'claude-sonnet-5-5';
    const ui = { step: () => 1, updateStep() {}, source() {}, text() {}, log() {}, confirm: async (t) => { asked.push(t); return confirm(t); } };
    const settings = {
      provider: 'claudecli', permission, memory: { enabled: false, reads: false }, computerUse: false,
      providers: { claudecli: { connected: true, model, models: [model], efforts: { [model]: ['low'] }, mode } },
      effortByModel: { [`claudecli:${model}`]: 'low' },
    };
    const answer = await runAgent({ settings, history: [], userText, ui, headless: true, mode: 'chat' });
    await new Promise((r) => setTimeout(r, 10));
    return { answer, posted, asked };
  } finally {
    globalThis.chrome = base;
  }
}
const ev = (e) => ({ type: 'event', ev: e });
const said = (text) => [
  ev({ type: 'assistant', message: { content: [{ type: 'text', text }] } }),
  ev({ type: 'stream_event', event: { type: 'message_delta', delta: { stop_reason: 'end_turn' } } }),
  ev({ type: 'result', subtype: 'success', is_error: false, result: text }),
];

await test('claude code: Rold tool round through the host, then the answer', async () => {
  const { answer, posted } = await claudeChat((m, emit) => {
    if (m.type === 'user') {
      emit(ev({ type: 'assistant', message: { content: [{ type: 'text', text: 'Checking.' }, { type: 'tool_use', id: 't1', name: 'mcp__rold__no_such_tool', input: { a: 1 } }] } }));
      emit(ev({ type: 'stream_event', event: { type: 'message_delta', delta: { stop_reason: 'tool_use' } } }));
      emit({ type: 'call', id: 't1', name: 'no_such_tool', args: { a: 1 } });
    }
    if (m.type === 'result') said('Argentina ([fifa.com](https://www.fifa.com/a)).').forEach(emit);
  });
  assert.match(answer, /Argentina/);
  const start = posted.find((m) => m.type === 'start');
  assert.equal(start.model, 'claude-sonnet-5-5');
  assert.equal(start.effort, 'low');
  assert.equal(start.files, false);
  assert.ok(start.nativeSearch, "Claude's web search offered");
  assert.ok(!start.tools.some((t) => t.name === 'web_search'), 'Rold search left out when Claude searches');
  assert.ok(start.tools.every((t) => t.inputSchema), 'tools sent as MCP tools');
  const result = posted.find((m) => m.type === 'result');
  assert.equal(result.id, 't1');
  assert.match(result.content[0].text, /^\[Rold tool result/);
  assert.equal(posted.at(-1).type, 'stop', 'Claude Code stopped when the task ended');
});

await test('claude code: default mode refuses file and terminal tools without asking', async () => {
  const { answer, posted, asked } = await claudeChat((m, emit) => {
    if (m.type === 'user') emit({ type: 'permission', requestId: 'p1', tool: 'Bash', input: { command: 'del x' } });
    if (m.type === 'permission') said('Argentina ([fifa.com](https://www.fifa.com/a)).').forEach(emit);
  });
  assert.match(answer, /Argentina/);
  assert.equal(asked.length, 0);
  assert.equal(posted.find((m) => m.type === 'permission').allow, false);
});

await test('claude code: files and terminal asks the user first', async () => {
  const { posted, asked } = await claudeChat((m, emit) => {
    if (m.type === 'user') emit({ type: 'permission', requestId: 'p1', tool: 'Write', input: { file_path: 'C:/x/a.txt' } });
    if (m.type === 'permission') said('Saved a.txt ([fifa.com](https://www.fifa.com/a)).').forEach(emit);
  }, { mode: 'files', confirm: async () => true });
  const start = posted.find((m) => m.type === 'start');
  assert.equal(start.files, true);
  assert.match(start.system, /Files and terminal/);
  assert.deepEqual(asked, ['Create or replace the file C:/x/a.txt']);
  assert.equal(posted.find((m) => m.type === 'permission').allow, true);
});

await test('claude code: Read only denies even in files mode', async () => {
  const { posted, asked } = await claudeChat((m, emit) => {
    if (m.type === 'user') emit({ type: 'permission', requestId: 'p1', tool: 'Bash', input: { command: 'echo hi' } });
    if (m.type === 'permission') said('Argentina ([fifa.com](https://www.fifa.com/a)).').forEach(emit);
  }, { mode: 'files', permission: 'read', confirm: async () => true });
  assert.equal(asked.length, 0);
  assert.equal(posted.find((m) => m.type === 'permission').allow, false);
});

await test('claude code: an error from Claude Code reaches the user', async () => {
  await assert.rejects(claudeChat((m, emit) => {
    if (m.type === 'user') emit(ev({ type: 'result', subtype: 'error_during_execution', is_error: true, result: 'Claude usage limit reached' }));
  }), /usage limit/);
});


fs.rmSync(tmp, { recursive: true, force: true });
console.log(`\n${passed} passed`);
