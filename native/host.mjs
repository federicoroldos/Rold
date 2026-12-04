// Rold's bridge to Claude Code (the `claude` command), so Rold can run on a Claude plan.
// The browser starts this program when Rold connects to it (native messaging) and stops it when
// Rold disconnects. It starts one `claude -p` per Rold task and passes messages both ways:
//   - Rold's browser tools reach Claude through a small MCP server on 127.0.0.1 that only this
//     run's Claude can call (a random token). Each call goes to Rold, which runs it in the browser.
//   - Claude's own tools ask Rold first (permission prompts), and Rold asks the user.
// Messages with Rold use the native messaging format: 4-byte length, then JSON.
import http from 'node:http';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const HOST_VERSION = 1;
const HERE = path.dirname(fileURLToPath(import.meta.url));
const config = (() => { try { return JSON.parse(fs.readFileSync(path.join(HERE, 'config.json'), 'utf8')); } catch { return {}; } })();
const CLAUDE = config.claude || 'claude';
// Claude Code's tools for working with files and commands (no WebFetch: pages are read in the browser).
const FILE_TOOLS = 'Bash,PowerShell,Read,Write,Edit,Glob,Grep,Task,TodoWrite';
const MAX_OUT = 900000; // the browser takes messages up to 1 MB from a host

// ---- talking to Rold ----
function send(msg) {
  let json = JSON.stringify(msg);
  if (json.length > MAX_OUT) json = JSON.stringify({ type: 'error', message: `A message from Claude was too large to pass on (${json.length} bytes).` });
  const body = Buffer.from(json, 'utf8');
  const head = Buffer.alloc(4);
  head.writeUInt32LE(body.length, 0);
  process.stdout.write(Buffer.concat([head, body]));
}

let inbuf = Buffer.alloc(0);
process.stdin.on('data', (chunk) => {
  inbuf = Buffer.concat([inbuf, chunk]);
  while (inbuf.length >= 4) {
    const n = inbuf.readUInt32LE(0);
    if (inbuf.length < 4 + n) break;
    const raw = inbuf.subarray(4, 4 + n).toString('utf8');
    inbuf = inbuf.subarray(4 + n);
    let msg;
    try { msg = JSON.parse(raw); } catch { continue; }
    handle(msg).catch((e) => send({ type: 'error', message: e.message }));
  }
});
process.stdin.on('end', shutdown);

// ---- one Claude run ----
let child = null;
let server = null;
let promptFile = '';
const calls = new Map(); // tool use id -> pending MCP response
const early = new Map(); // results that came before Claude's call reached this server
let outbuf = '';
let errText = '';

function shutdown() {
  try { child?.kill(); } catch {}
  try { server?.close(); } catch {}
  if (promptFile) try { fs.unlinkSync(promptFile); } catch {}
  setTimeout(() => process.exit(0), 200);
}

const writeLine = (obj) => child?.stdin.writable && child.stdin.write(JSON.stringify(obj) + '\n');

async function handle(msg) {
  if (msg.type === 'hello') {
    const version = await new Promise((resolve) => {
      execFile(CLAUDE, ['--version'], { timeout: 20000, windowsHide: true }, (err, out) => resolve(err ? null : String(out).trim()));
    });
    send({ type: 'hello', host: HOST_VERSION, claude: version, ...(version ? {} : { error: `Couldn't run "${CLAUDE}". Install Claude Code, sign in once by running claude, then run Rold's install script again.` }) });
    return;
  }
  if (msg.type === 'start') return start(msg);
  if (msg.type === 'user') { writeLine({ type: 'user', message: { role: 'user', content: msg.content } }); return; }
  if (msg.type === 'result') {
    const pending = calls.get(msg.id);
    if (!pending) { early.set(msg.id, msg); return; }
    calls.delete(msg.id);
    pending({ content: msg.content?.length ? msg.content : [{ type: 'text', text: '(no output)' }], ...(msg.isError ? { isError: true } : {}) });
    return;
  }
  if (msg.type === 'permission') {
    writeLine({ type: 'control_response', response: { subtype: 'success', request_id: msg.requestId,
      response: msg.allow ? { behavior: 'allow', updatedInput: msg.input } : { behavior: 'deny', message: msg.message || 'The user denied this action.' } } });
    return;
  }
  if (msg.type === 'stop') shutdown();
}

// Rold's tools as an MCP server (streamable HTTP, JSON responses).
function mcpServer(tools, token) {
  return new Promise((resolve) => {
    const srv = http.createServer((req, res) => {
      if (req.headers.authorization !== `Bearer ${token}`) { res.writeHead(401).end(); return; }
      if (req.method !== 'POST') { res.writeHead(405).end(); return; }
      let body = '';
      req.on('data', (c) => (body += c));
      req.on('end', () => {
        let m;
        try { m = JSON.parse(body); } catch { res.writeHead(400).end(); return; }
        const reply = (result) => res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ jsonrpc: '2.0', id: m.id, result }));
        if (m.id === undefined) { res.writeHead(202).end(); return; }
        if (m.method === 'initialize') return reply({ protocolVersion: m.params?.protocolVersion || '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'rold', version: String(HOST_VERSION) } });
        if (m.method === 'tools/list') return reply({ tools });
        if (m.method === 'tools/call') {
          const id = m.params?._meta?.['claudecode/toolUseId'] || `call_${crypto.randomUUID()}`;
          if (early.has(id)) {
            const r = early.get(id);
            early.delete(id);
            return reply({ content: r.content?.length ? r.content : [{ type: 'text', text: '(no output)' }], ...(r.isError ? { isError: true } : {}) });
          }
          calls.set(id, reply);
          res.on('close', () => { if (!res.writableEnded) calls.delete(id); });
          send({ type: 'call', id, name: m.params?.name, args: m.params?.arguments || {} });
          return;
        }
        if (m.method === 'ping') return reply({});
        res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ jsonrpc: '2.0', id: m.id, error: { code: -32601, message: 'Method not found' } }));
      });
    });
    srv.requestTimeout = 0; // a tool can wait for the user (approvals, questions)
    srv.timeout = 0;
    srv.listen(0, '127.0.0.1', () => resolve(srv));
  });
}

// What Rold needs from Claude's output: its text, tool calls, and how each turn ended. Tool
// results Claude got from its own tools are cut short (Rold only shows them as steps).
function trim(ev) {
  if (ev.type === 'stream_event') {
    const e = ev.event || {};
    if (e.type === 'content_block_start') return { ...ev, event: { type: e.type, index: e.index, content_block: { type: e.content_block?.type, name: e.content_block?.name, id: e.content_block?.id } } };
    if (e.type === 'content_block_delta' && e.delta?.type === 'text_delta') return ev;
    if (e.type === 'message_delta') return { ...ev, event: { type: e.type, delta: { stop_reason: e.delta?.stop_reason } } };
    if (e.type === 'message_start') return { ...ev, event: { type: e.type } };
    return null;
  }
  if (ev.type === 'assistant') {
    const content = (ev.message?.content || []).filter((b) => b.type === 'text' || b.type === 'tool_use' || b.type === 'server_tool_use');
    return { type: ev.type, parent_tool_use_id: ev.parent_tool_use_id, error: ev.error, message: { id: ev.message?.id, stop_reason: ev.message?.stop_reason, content } };
  }
  if (ev.type === 'user') {
    const content = Array.isArray(ev.message?.content) ? ev.message.content : [];
    const out = content.filter((b) => b.type === 'tool_result').map((b) => ({
      type: 'tool_result', tool_use_id: b.tool_use_id, is_error: !!b.is_error,
      text: (typeof b.content === 'string' ? b.content : (b.content || []).map((x) => x.text || '').join('\n')).slice(0, 20000),
    }));
    return out.length ? { type: ev.type, parent_tool_use_id: ev.parent_tool_use_id, message: { content: out } } : null;
  }
  if (ev.type === 'result') return { type: ev.type, subtype: ev.subtype, is_error: ev.is_error, result: String(ev.result ?? '').slice(0, 20000), stop_reason: ev.stop_reason, duration_ms: ev.duration_ms };
  if (ev.type === 'system' && ev.subtype === 'init') return { type: 'system', subtype: 'init', model: ev.model, tools: ev.tools };
  if (ev.type === 'rate_limit_event') return ev;
  return null;
}

async function start(msg) {
  if (child) throw new Error('Claude is already running for this task.');
  const token = crypto.randomBytes(24).toString('hex');
  const tools = (msg.tools || []).map((t) => ({ name: t.name, description: t.description, inputSchema: t.inputSchema || { type: 'object', properties: {} } }));
  server = await mcpServer(tools, token);
  const port = server.address().port;
  const mcp = JSON.stringify({ mcpServers: { rold: { type: 'http', url: `http://127.0.0.1:${port}/mcp`, headers: { Authorization: `Bearer ${token}` } } } });
  promptFile = path.join(os.tmpdir(), `rold-claude-${token.slice(0, 12)}.md`);
  fs.writeFileSync(promptFile, msg.system || '', 'utf8');

  // Default mode: Rold's browser tools and Claude's web search only, from an empty folder.
  // Files and terminal: Claude Code's own tools in the folder the user chose; anything that
  // changes files or runs a command asks the user first.
  let cwd;
  if (msg.files) {
    cwd = msg.folder || path.join(os.homedir(), 'Documents', 'Rold');
  } else {
    cwd = path.join(os.tmpdir(), 'rold-claude-empty');
  }
  fs.mkdirSync(cwd, { recursive: true });
  const args = [
    '-p', '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose', '--include-partial-messages',
    '--model', msg.model,
    ...(msg.effort ? ['--effort', msg.effort] : []),
    '--system-prompt-file', promptFile,
    '--mcp-config', mcp, '--strict-mcp-config',
    '--setting-sources', '', '--disable-slash-commands', '--no-session-persistence',
    '--permission-prompt-tool', 'stdio',
    '--allowedTools', 'WebSearch', // searching changes nothing: never ask
    '--tools', [msg.files ? FILE_TOOLS : '', msg.nativeSearch ? 'WebSearch' : ''].filter(Boolean).join(','),
  ];
  // Started from inside another Claude Code session (tests), these would make Claude think it's nested.
  const env = { ...process.env, MCP_TOOL_TIMEOUT: '3600000', ENABLE_TOOL_SEARCH: 'false' };
  for (const k of ['CLAUDECODE', 'CLAUDE_CODE_ENTRYPOINT', 'CLAUDE_CODE_SSE_PORT', 'CLAUDE_AGENT_SDK_VERSION']) delete env[k];
  child = spawn(CLAUDE, args, { cwd, env, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
  child.on('error', (e) => send({ type: 'error', message: `Couldn't start Claude Code: ${e.message}` }));
  child.stderr.on('data', (d) => { errText = (errText + d).slice(-4000); });
  child.stdout.on('data', (d) => {
    outbuf += d;
    let i;
    while ((i = outbuf.indexOf('\n')) >= 0) {
      const line = outbuf.slice(0, i).trim();
      outbuf = outbuf.slice(i + 1);
      if (!line) continue;
      let ev;
      try { ev = JSON.parse(line); } catch { continue; }
      if (ev.type === 'control_request' && ev.request?.subtype === 'can_use_tool') {
        const name = ev.request.tool_name || '';
        // Rold's own tools already follow Rold's permission setting.
        if (name.startsWith('mcp__rold__')) {
          writeLine({ type: 'control_response', response: { subtype: 'success', request_id: ev.request_id, response: { behavior: 'allow', updatedInput: ev.request.input } } });
        } else {
          send({ type: 'permission', requestId: ev.request_id, tool: name, input: ev.request.input, reason: ev.request.decision_reason || ev.request.description || '' });
        }
        continue;
      }
      if (ev.type === 'control_request') {
        writeLine({ type: 'control_response', response: { subtype: 'error', request_id: ev.request_id, error: 'Not supported by Rold.' } });
        continue;
      }
      const t = trim(ev);
      if (t) send({ type: 'event', ev: t });
    }
  });
  child.on('exit', (code) => {
    send({ type: 'exit', code, stderr: errText.trim().slice(-1500) });
    child = null;
  });
  send({ type: 'ready', folder: msg.files ? cwd : '' });
}
