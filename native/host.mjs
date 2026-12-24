// Rold's bridge to the coding agents on this computer: Claude Code (`claude`), OpenCode
// (`opencode`) and Codex (`codex`), so Rold can run on their plans and sign-ins.
// The browser starts this program when Rold connects to it (native messaging) and stops it when
// Rold disconnects. For each Rold task it starts the chosen agent and passes messages both ways:
//   - Rold's browser tools reach the agent through a small MCP server on 127.0.0.1 that only this
//     run's agent can call (a random token). Each call goes to Rold, which runs it in the browser.
//   - The agent's own tools (files, commands) ask Rold first, and Rold asks the user.
// Each agent speaks its own protocol; this bridge gives Rold the same messages for all of them:
//   to Rold:   hello, ready, text, native, native_done, call, permission, turn_end, error, exit
//   from Rold: hello, warm, start, user, result, permission, stop
// Messages with Rold use the native messaging format: 4-byte length, then JSON.
import http from 'node:http';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { findCli } from './find.mjs';

// Raise this with every change to the bridge, and set BRIDGE in js/agent.js to match: that is what
// makes a release carry a new bridge and Rold offer it to people with an older one.
const HOST_VERSION = 8; // 8: ends everything a CLI started, and keeps no prompt file. 7: Firefox, and OpenCode's models by what the account can use. 6: updates itself when Rold's Update button is pressed. 5: lists Claude Code's models. 4: Codex can be started ahead (warm). 3: Codex runs Rold's tools that are not read-only
const HERE = path.dirname(fileURLToPath(import.meta.url));
const config = (() => { try { return JSON.parse(fs.readFileSync(path.join(HERE, 'config.json'), 'utf8')); } catch { return {}; } })();
const MAX_OUT = 900000; // the browser takes messages up to 1 MB from a host
const IS_WIN = process.platform === 'win32';
// Claude Code's tools for files and commands (no WebFetch: pages are read in the browser).
const CLAUDE_FILE_TOOLS = 'Bash,PowerShell,Read,Write,Edit,Glob,Grep,Task,TodoWrite';
const NAMES = { claude: 'Claude Code', opencode: 'OpenCode', codex: 'Codex' };

// ROLD_HOST_LOG=<file> writes what passes through the bridge, for debugging (off by default).
const LOG = process.env.ROLD_HOST_LOG;
const debug = (dir, text) => { if (LOG) try { fs.appendFileSync(LOG, `${new Date().toISOString().slice(11, 23)} ${dir} ${String(text).slice(0, 600)}
`); } catch {} };

// ---- talking to Rold ----
function send(msg) {
  let json = JSON.stringify(msg);
  debug('->', json);
  if (json.length > MAX_OUT) json = JSON.stringify({ type: 'error', message: `A message from the agent was too large to pass on (${json.length} bytes).` });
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
    debug('<-', raw);
    handle(msg).catch((e) => send({ type: 'error', message: e.message }));
  }
});
process.stdin.on('end', shutdown);

// ---- running the agents' commands ----
// npm installs (opencode, codex) are .cmd files on Windows, which only start through a shell.
// Arguments here never come from a web page: they are fixed words, model ids and file paths.
const quote = (a) => (/^[\w.,:=\/\\@+-]+$/.test(a) ? a : `"${String(a).replace(/"/g, '\\"')}"`);
// Where the setup found the CLI, or where it is now (installed or moved since), found once per connection.
const found = {};
function command(cli) {
  if (!(cli in found)) found[cli] = (config[cli] && fs.existsSync(config[cli]) ? config[cli] : findCli(cli)) || cli;
  const exe = found[cli];
  return { exe, shell: IS_WIN && !/\.exe$/i.test(exe) };
}
function run(cli, args, opts = {}) {
  const { exe, shell } = command(cli);
  // Elsewhere than Windows it leads a group of its own, so that killTree can end all of it.
  const all = { ...opts, windowsHide: true, detached: !IS_WIN };
  return shell ? spawn([quote(exe), ...args.map(quote)].join(' '), { ...all, shell: true }) : spawn(exe, args, all);
}
function output(cli, args, timeout = 30000) {
  return new Promise((resolve) => {
    const { exe, shell } = command(cli);
    const done = (err, out) => resolve(err ? null : String(out));
    if (shell) execFile(process.env.ComSpec || 'cmd.exe', ['/d', '/s', '/c', [quote(exe), ...args.map(quote)].join(' ')], { timeout, windowsHide: true, maxBuffer: 4e6 }, done);
    else execFile(exe, args, { timeout, windowsHide: true, maxBuffer: 4e6 }, done);
  });
}
function agentEnv() {
  // Started from inside another agent session (tests), these would make the agent think it's nested.
  const env = { ...process.env, MCP_TOOL_TIMEOUT: '3600000', ENABLE_TOOL_SEARCH: 'false' };
  for (const k of ['CLAUDECODE', 'CLAUDE_CODE_ENTRYPOINT', 'CLAUDE_CODE_SSE_PORT', 'CLAUDE_AGENT_SDK_VERSION', 'CODEX_THREAD_ID', 'CODEX_SANDBOX', 'OPENCODE', 'OPENCODE_CONFIG_CONTENT']) delete env[k];
  return env;
}
function lines(stream, onLine) {
  let buf = '';
  stream.on('data', (d) => {
    buf += d;
    let i;
    while ((i = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, i).trim();
      buf = buf.slice(i + 1);
      if (!line) continue;
      let m;
      try { m = JSON.parse(line); } catch { continue; }
      onLine(m);
    }
  });
}

// ---- one run ----
let agent = null; // { child, user(msg), permission(msg) }
let server = null;
let promptFile = '';
const asking = new Set(); // CLIs started only to list their models
const calls = new Map(); // MCP call id -> pending MCP response
const early = new Map(); // results that came before the agent's call reached this server
let errText = '';
// Where the bridge keeps what a run needs. The temporary folder is the user's own on Windows; elsewhere
// everyone on the computer shares it, so the bridge's own folder is used.
const WORK = IS_WIN ? os.tmpdir() : HERE;
const emptyDir = () => path.join(WORK, 'rold-agent-empty');

// Rold's prompt, with the user's facts in it, for the CLIs that read it from a file. Only the user can
// open it, and it goes when the run ends. One left by a bridge that was cut off goes a day later.
function writePrompt(text) {
  try {
    for (const f of fs.readdirSync(WORK)) {
      if (!/^rold-agent-[0-9a-f]{12}\.md$/.test(f)) continue;
      const old = path.join(WORK, f);
      if (Date.now() - fs.statSync(old).mtimeMs > 86400000) fs.unlinkSync(old);
    }
  } catch {}
  promptFile = path.join(WORK, `rold-agent-${crypto.randomBytes(6).toString('hex')}.md`);
  fs.writeFileSync(promptFile, text || '', { encoding: 'utf8', mode: 0o600, flag: 'wx' });
}
function dropPrompt() {
  if (promptFile) try { fs.unlinkSync(promptFile); } catch {}
  promptFile = '';
}

// Ends a CLI and everything it started: the npm ones run inside a shell, which is all kill() would end.
function killTree(child) {
  return new Promise((resolve) => {
    if (!child?.pid || child.exitCode !== null) return resolve();
    if (IS_WIN) return execFile('taskkill', ['/pid', String(child.pid), '/t', '/f'], { windowsHide: true }, () => { try { child.kill(); } catch {} resolve(); });
    try { process.kill(-child.pid, 'SIGTERM'); } catch { try { child.kill(); } catch {} }
    resolve();
  });
}

let closing = false;
async function shutdown() {
  if (closing) return;
  closing = true;
  setTimeout(() => process.exit(0), 3000); // whatever happens below
  dropPrompt();
  try { server?.close(); } catch {}
  await Promise.all([killTree(agent?.child), killTree(warm?.child), ...[...asking].map(killTree)]);
  setTimeout(() => process.exit(0), 100);
}

// Messages that come while the agent is still starting (Rold sends the question right after
// start) wait for it, in order.
let starting = null;
async function handle(msg) {
  if (msg.type === 'hello') return msg.only === 'host' ? send({ type: 'hello', host: HOST_VERSION }) : hello(msg.cli || 'claude');
  if (msg.type === 'warm') return warmUp(msg);
  if (msg.type === 'update') return update(msg.release);
  if (msg.type === 'folder') return pickFolder(msg.current);
  if (msg.type === 'start') {
    starting = start(msg);
    try { return await starting; } finally { starting = null; }
  }
  if (starting) await starting.catch(() => {});
  if (msg.type === 'stop' && !agent) return shutdown();
  if (!agent) return;
  if (msg.type === 'user') return agent.user(msg);
  if (msg.type === 'result') {
    const pending = calls.get(msg.id);
    if (!pending) { early.set(msg.id, msg); return; }
    calls.delete(msg.id);
    pending(mcpResult(msg));
    return;
  }
  if (msg.type === 'permission') return agent.permission(msg);
  if (msg.type === 'stop') shutdown();
}

// Rold's Update button: runs the setup of the bridge attached to that Rold release. The address is
// fixed here and only the version number comes from Rold. The new files are used from the next connection.
const PACKAGE = (release) => `https://github.com/federicoroldos/Rold/releases/download/v${release}/rold-bridge.tgz`;
function update(release) {
  if (!/^\d{1,4}\.\d{1,4}\.\d{1,4}$/.test(String(release))) throw new Error('Not a Rold version.');
  // npm comes with Node: next to it on Windows, under ../lib elsewhere.
  const bin = path.dirname(process.execPath);
  const npx = [path.join(bin, 'node_modules'), path.join(bin, '..', 'lib', 'node_modules')]
    .map((d) => path.join(d, 'npm', 'bin', 'npx-cli.js')).find((f) => fs.existsSync(f));
  if (!npx) { send({ type: 'updated', error: "Couldn't find npm next to Node.js." }); return; }
  const cwd = emptyDir();
  fs.mkdirSync(cwd, { recursive: true });
  return new Promise((resolve) => {
    execFile(process.execPath, [npx, '-y', PACKAGE(release), '--update'], { cwd, timeout: 120000, windowsHide: true, maxBuffer: 4e6 }, (err, out, stderr) => {
      const why = String(stderr || err?.message || '').trim().split(/\r?\n/).filter((l) => !/npm notice/.test(l)).slice(-3).join(' ').slice(0, 400);
      send({ type: 'updated', ...(err ? { error: why || 'The setup did not finish.' } : {}) });
      resolve();
    });
  });
}

// The system's window to choose a folder, over the browser. Answers { path } ('' when it was closed), or
// { error } when this computer has none: Rold then asks for the path in a box.
// The current folder travels in the environment, never inside the script.
const FOLDER_WINDOW = `
[Console]::OutputEncoding = New-Object Text.UTF8Encoding $false
Add-Type -AssemblyName System.Windows.Forms
$owner = New-Object Windows.Forms.Form -Property @{ TopMost = $true; ShowInTaskbar = $false; Opacity = 0; StartPosition = 'CenterScreen'; Width = 1; Height = 1 }
$owner.Show(); $owner.Activate()
$start = $env:ROLD_FOLDER
$title = 'Folder for Files and terminal'
try {
  # The same window as File Explorer's (the plain one below only shows a tree).
  $dialog = New-Object Windows.Forms.OpenFileDialog -Property @{ Title = $title }
  if ($start -and (Test-Path -LiteralPath $start)) { $dialog.InitialDirectory = $start }
  $all = [Reflection.BindingFlags]'Instance,Public,NonPublic'
  $native = $dialog.GetType().Assembly.GetType('System.Windows.Forms.FileDialogNative+IFileDialog')
  $window = $dialog.GetType().GetMethod('CreateVistaDialog', $all).Invoke($dialog, @())
  [void]$dialog.GetType().GetMethod('OnBeforeVistaDialog', $all).Invoke($dialog, @($window))
  $folders = [Enum]::ToObject($dialog.GetType().Assembly.GetType('System.Windows.Forms.FileDialogNative+FOS'), [uint32]0x60)
  [void]$native.GetMethod('SetOptions', $all).Invoke($window, @($folders))
  if ($native.GetMethod('Show', $all).Invoke($window, @($owner.Handle)) -eq 0) {
    [object[]]$picked = @($null); [void]$native.GetMethod('GetResult', $all).Invoke($window, $picked)
    $item = $dialog.GetType().Assembly.GetType('System.Windows.Forms.FileDialogNative+IShellItem')
    $sigdn = $dialog.GetType().Assembly.GetType('System.Windows.Forms.FileDialogNative+SIGDN')
    [object[]]$name = @([Enum]::Parse($sigdn, 'SIGDN_FILESYSPATH'), $null); [void]$item.GetMethod('GetDisplayName', $all).Invoke($picked[0], $name)
    [Console]::Out.Write($name[1])
  }
} catch {
  $plain = New-Object Windows.Forms.FolderBrowserDialog -Property @{ Description = $title; SelectedPath = "$start" }
  if ($plain.ShowDialog($owner) -eq 'OK') { [Console]::Out.Write($plain.SelectedPath) }
}
$owner.Close()`;
async function pickFolder(current) {
  const env = { ...process.env, ROLD_FOLDER: String(current || '') };
  const ask = (exe, args) => new Promise((resolve) => {
    const child = execFile(exe, args, { env, windowsHide: true, timeout: 10 * 60000 }, (err, out) => {
      asking.delete(child);
      resolve(err?.code === 'ENOENT' ? null : String(out || '').trim());
    });
    asking.add(child);
  });
  let folder = null;
  if (IS_WIN) folder = await ask(path.join(process.env.SystemRoot || 'C:\\Windows', 'System32/WindowsPowerShell/v1.0/powershell.exe'), ['-NoProfile', '-NonInteractive', '-STA', '-Command', FOLDER_WINDOW]);
  else if (process.platform === 'darwin') folder = await ask('osascript', ['-e', 'POSIX path of (choose folder with prompt "Folder for Files and terminal")']);
  else folder = await ask('zenity', ['--file-selection', '--directory', '--title=Folder for Files and terminal']) ?? await ask('kdialog', ['--getexistingdirectory', String(current || os.homedir())]);
  send(folder === null ? { type: 'folder', error: 'This computer has no window to choose a folder.' } : { type: 'folder', path: folder });
}

async function hello(cli) {
  const version = (await output(cli, ['--version']))?.trim().split(/\r?\n/).pop() || '';
  if (!version) {
    send({ type: 'hello', host: HOST_VERSION, cli, error: `Couldn't run ${cli}. Install ${NAMES[cli] || cli} and sign in once from a terminal, then press Connect again.` });
    return;
  }
  let models = null;
  let efforts = null;
  let more = null;
  if (cli === 'opencode') ({ models, efforts, ...more } = await openCodeModels());
  if (cli === 'codex') models = await codexModels().catch(() => null);
  if (cli === 'claude') models = await claudeModels().catch(() => null);
  send({ type: 'hello', host: HOST_VERSION, cli, version, ...(models ? { models } : {}), ...(efforts ? { efforts } : {}), ...more });
}

// The models Claude Code offers on this account, newest of each kind first, then earlier versions.
// It lists them when a session is initialized; no message is sent, so this uses none of the plan.
function claudeModels() {
  return new Promise((resolve, reject) => {
    const cwd = emptyDir();
    fs.mkdirSync(cwd, { recursive: true });
    const child = run('claude', [
      '-p', '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose',
      '--strict-mcp-config', '--setting-sources', '', '--disable-slash-commands', '--no-session-persistence',
    ], { cwd, env: agentEnv(), stdio: ['pipe', 'pipe', 'ignore'] });
    asking.add(child);
    const finish = (fn, value) => {
      clearTimeout(timer);
      fn(value);
      killTree(child).then(() => asking.delete(child));
    };
    const timer = setTimeout(() => finish(reject, new Error('Claude Code did not list its models.')), 20000);
    child.on('error', (e) => finish(reject, e));
    child.on('exit', () => finish(reject, new Error('Claude Code closed before listing its models.')));
    child.stdin.on('error', () => {});
    lines(child.stdout, (m) => {
      if (m.type !== 'control_response' || m.response?.request_id !== 'models') return;
      const seen = new Map();
      for (const x of m.response.response?.models || []) {
        // "opus" stands for its newest version: Rold shows and uses the version itself.
        const id = String(x.resolvedModel || x.value || '').replace(/\[.*\]$/, '');
        if (/^claude-/.test(id) && !seen.has(id)) seen.set(id, { id, efforts: x.supportedEffortLevels || [] });
      }
      if (seen.size) finish(resolve, [...seen.values()]);
      else finish(reject, new Error('Claude Code listed no models.'));
    });
    child.stdin.write(JSON.stringify({ type: 'control_request', request_id: 'models', request: { subtype: 'initialize' } }) + '\n');
  });
}

// What the signed-in OpenCode account can use: { go, balance }, each true, false, or null when it
// couldn't be told (then nothing is hidden). OpenCode itself lists every model of an account that
// is signed in, paid for or not. Its key is read here, sent only to OpenCode, and never to Rold.
const OPENCODE_API = 'https://opencode.ai/inference';
function openCodeKeys() {
  const dir = process.env.XDG_DATA_HOME ? path.join(process.env.XDG_DATA_HOME, 'opencode') : path.join(os.homedir(), '.local', 'share', 'opencode');
  let auth = {};
  try { auth = JSON.parse(fs.readFileSync(path.join(dir, 'auth.json'), 'utf8')); } catch {}
  const key = (id) => (auth[id]?.type === 'api' && auth[id].key) || process.env.OPENCODE_API_KEY || '';
  return { zen: key('opencode'), go: key('opencode-go') };
}
async function openCodeAccess() {
  const keys = openCodeKeys();
  const ask = async (key, url, body) => {
    if (!key) return null;
    try {
      const res = await fetch(OPENCODE_API + url, {
        method: body ? 'POST' : 'GET', signal: AbortSignal.timeout(10000),
        headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json' }, ...(body ? { body: JSON.stringify(body) } : {}),
      });
      return { status: res.status, data: await res.json().catch(() => null) };
    } catch { return null; }
  };
  const [usage, paid, list] = await Promise.all([
    ask(keys.go, '/go/v1/usage'), // 403 without a Go subscription
    // OpenCode has no way to ask for the balance, but checks it before anything else: 402 when it is
    // empty. The request is one no model accepts (an unknown role), so it is never run or charged.
    ask(keys.zen, '/v1/messages', { model: 'claude-haiku-5-5', max_tokens: 1, messages: [{ role: 'nobody', content: '.' }] }),
    ask(keys.zen, '/v1/models'), // what the account's workspace allows
  ]);
  const ids = list?.status === 200 && Array.isArray(list.data?.data) ? list.data.data.map((m) => m.id) : [];
  return {
    go: usage?.status === 200 ? true : usage?.status === 403 && usage.data?.error?.type === 'EntitlementError' ? false : null,
    balance: paid?.status === 402 ? false : paid?.status === 400 ? true : null,
    allowed: ids.length ? new Set(ids) : null,
  };
}

// OpenCode's models that the account can use now: the free ones, OpenCode Go's with a
// subscription, and the rest with balance. With each one's effort levels (its "variants") and
// whether it sees images. The verbose list prints each model's id on a line of its own, then its
// details as JSON.
async function openCodeModels() {
  const isId = (s) => /^[\w.-]+\/\S+$/.test(s);
  const [out, access] = await Promise.all([
    output('opencode', ['models', '--verbose', '--refresh'], 60000).then((o) => o || output('opencode', ['models', '--verbose'], 60000)),
    openCodeAccess(),
  ]);
  const lines = (out || '').split(/\r?\n/);
  const models = [];
  const efforts = {};
  const vision = {};
  const free = [];
  for (let i = 0; i < lines.length; i++) {
    const id = lines[i].trim();
    if (!isId(id) || lines[i + 1]?.trim() !== '{') continue;
    let end = i + 1;
    while (end < lines.length && lines[end].trimEnd() !== '}') end++;
    let m = {};
    try { m = JSON.parse(lines.slice(i + 1, end + 1).join('\n')); } catch {}
    i = end;
    const isGo = id.startsWith('opencode-go/');
    const isFree = !isGo && m.cost?.input === 0 && m.cost?.output === 0;
    if (isGo ? access.go === false : id.startsWith('opencode/') && !isFree && access.balance === false) continue;
    if (id.startsWith('opencode/') && access.allowed && !access.allowed.has(id.slice(9))) continue;
    models.push(id);
    if (isFree) free.push(id);
    efforts[id] = Object.keys(m.variants || {});
    if (m.capabilities?.input) vision[id] = !!m.capabilities.input.image;
  }
  if (models.length) return { models, efforts, vision, free, access: { go: access.go, balance: access.balance } };
  const plain = await output('opencode', ['models'], 60000);
  return { models: (plain || '').split(/\r?\n/).map((s) => s.trim()).filter(isId), efforts: null };
}

const mcpResult = (r) => ({ content: r.content?.length ? r.content : [{ type: 'text', text: '(no output)' }], ...(r.isError ? { isError: true } : {}) });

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
            return reply(mcpResult(r));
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

async function start(msg) {
  if (agent) throw new Error('The agent is already running for this task.');
  const cli = msg.cli || 'claude';
  const token = crypto.randomBytes(24).toString('hex');
  const tools = (msg.tools || []).map((t) => ({
    name: t.name, description: t.description, inputSchema: t.inputSchema || { type: 'object', properties: {} },
    ...(t.readOnly ? { annotations: { readOnlyHint: true } } : {}), // read tools can run side by side
  }));
  server = await mcpServer(tools, token);
  const mcp = { url: `http://127.0.0.1:${server.address().port}/mcp`, token };
  if (cli !== 'codex') writePrompt(msg.system); // Codex takes it with the task
  // Default mode: Rold's browser tools only, from an empty folder. Files and terminal: the agent's
  // own tools in the folder the user chose; anything that changes files or runs a command asks first.
  const cwd = msg.files ? (msg.folder || path.join(os.homedir(), 'Documents', 'Rold')) : emptyDir();
  fs.mkdirSync(cwd, { recursive: true });
  const make = { claude: startClaude, opencode: startOpenCode, codex: startCodex }[cli];
  if (!make) throw new Error(`Unknown agent "${cli}".`);
  agent = await make(msg, { mcp, cwd });
  agent.child.on('error', (e) => send({ type: 'error', message: `Couldn't start ${NAMES[cli]}: ${e.message}` }));
  agent.child.stderr.on('data', (d) => { errText = (errText + d).slice(-4000); debug('!!', d); });
  agent.child.on('exit', (code) => {
    send({ type: 'exit', code, stderr: errText.trim().slice(-1500) });
    agent = null;
    dropPrompt();
  });
}

// ---- Claude Code: claude -p with stream-json in and out ----
function startClaude(msg, { mcp, cwd }) {
  const mcpConfig = JSON.stringify({ mcpServers: { rold: { type: 'http', url: mcp.url, headers: { Authorization: `Bearer ${mcp.token}` } } } });
  const args = [
    '-p', '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose', '--include-partial-messages',
    '--model', msg.model, ...(msg.effort ? ['--effort', msg.effort] : []),
    '--system-prompt-file', promptFile,
    '--mcp-config', mcpConfig, '--strict-mcp-config',
    '--setting-sources', '', '--disable-slash-commands', '--no-session-persistence',
    '--permission-prompt-tool', 'stdio',
    '--tools', msg.files ? CLAUDE_FILE_TOOLS : '',
  ];
  const child = run('claude', args, { cwd, env: agentEnv(), stdio: ['pipe', 'pipe', 'pipe'] });
  const write = (o) => child.stdin.writable && child.stdin.write(JSON.stringify(o) + '\n');
  const natives = new Set();
  const asked = new Map(); // permission request id -> tool input
  let stop = '';
  let wrote = false; // text since the last tool: more of it in another block is another paragraph
  lines(child.stdout, (ev) => {
    dropPrompt(); // it was read before the first line
    if (ev.type === 'control_request') {
      const r = ev.request || {};
      if (r.subtype !== 'can_use_tool') {
        write({ type: 'control_response', response: { subtype: 'error', request_id: ev.request_id, error: 'Not supported by Rold.' } });
        return;
      }
      // Rold's own tools already follow Rold's permission setting.
      if (r.tool_name?.startsWith('mcp__rold__')) {
        write({ type: 'control_response', response: { subtype: 'success', request_id: ev.request_id, response: { behavior: 'allow', updatedInput: r.input } } });
        return;
      }
      asked.set(ev.request_id, r.input);
      send({ type: 'permission', requestId: ev.request_id, tool: r.tool_name, input: r.input });
      return;
    }
    if (ev.parent_tool_use_id) return; // a Claude Code helper's own steps
    if (ev.type === 'stream_event') {
      const e = ev.event || {};
      if (e.type === 'content_block_delta' && e.delta?.type === 'text_delta') { wrote = true; send({ type: 'text', delta: e.delta.text }); }
      else if (e.type === 'content_block_start' && e.content_block?.type === 'text') { if (wrote) send({ type: 'text', delta: '\n\n' }); }
      else if (e.type === 'content_block_start' && e.content_block?.type === 'tool_use') wrote = false;
      else if (e.type === 'message_delta' && e.delta?.stop_reason && e.delta.stop_reason !== 'tool_use') stop = e.delta.stop_reason;
      return;
    }
    if (ev.type === 'assistant') {
      for (const b of ev.message?.content || []) {
        if (b.type !== 'tool_use' || b.name.startsWith('mcp__rold__')) continue;
        natives.add(b.id);
        send({ type: 'native', id: b.id, name: b.name, input: b.input || {} });
      }
      return;
    }
    if (ev.type === 'user') {
      for (const b of Array.isArray(ev.message?.content) ? ev.message.content : []) {
        if (b.type !== 'tool_result' || !natives.has(b.tool_use_id)) continue;
        natives.delete(b.tool_use_id);
        const text = typeof b.content === 'string' ? b.content : (b.content || []).map((x) => x.text || '').join('\n');
        send({ type: 'native_done', id: b.tool_use_id, isError: !!b.is_error, text: text.slice(0, 20000) });
      }
      return;
    }
    if (ev.type === 'result') {
      const STOP = { max_tokens: 'length', refusal: 'refusal' };
      send({ type: 'turn_end', stop: STOP[stop] || 'done', ...(ev.is_error ? { error: String(ev.result || ev.subtype) } : {}) });
      stop = '';
      wrote = false;
    }
  });
  send({ type: 'ready' });
  return {
    child,
    user(m) {
      const content = m.images?.length
        ? [{ type: 'text', text: m.text }, ...m.images.map((i) => ({ type: 'image', source: { type: 'base64', media_type: i.mediaType, data: i.data } }))]
        : m.text;
      write({ type: 'user', message: { role: 'user', content } });
    },
    permission(m) {
      const input = asked.get(m.requestId);
      asked.delete(m.requestId);
      write({ type: 'control_response', response: { subtype: 'success', request_id: m.requestId,
        response: m.allow ? { behavior: 'allow', updatedInput: input } : { behavior: 'deny', message: m.message || 'The user denied this action.' } } });
    },
  };
}

// JSON-RPC over stdin/stdout, one message per line (OpenCode's ACP and Codex's app server).
function rpcPeer(child, { onNotify, onRequest, jsonrpc = true }) {
  let id = 0;
  const pending = new Map();
  const write = (o) => child.stdin.writable && child.stdin.write(JSON.stringify(jsonrpc ? { jsonrpc: '2.0', ...o } : o) + '\n');
  lines(child.stdout, (m) => {
    if (m.method && m.id !== undefined) return onRequest(m);
    if (m.method) return onNotify(m);
    const p = pending.get(m.id);
    if (!p) return;
    pending.delete(m.id);
    if (m.error) p.reject(new Error(m.error.message || JSON.stringify(m.error)));
    else p.resolve(m.result);
  });
  child.on('exit', () => { for (const p of pending.values()) p.reject(new Error('The agent stopped.')); pending.clear(); });
  return {
    request(method, params) {
      return new Promise((resolve, reject) => { const i = ++id; pending.set(i, { resolve, reject }); write({ id: i, method, params }); });
    },
    notify(method, params) { write({ method, ...(params ? { params } : {}) }); },
    reply(reqId, result) { write({ id: reqId, result }); },
    fail(reqId, message) { write({ id: reqId, error: { code: -32601, message } }); },
  };
}

// ---- OpenCode: opencode acp (Agent Client Protocol) ----
// Names of the MCP servers in the user's global OpenCode config (opencode.json or .jsonc).
function openCodeMcpNames() {
  const dir = process.env.XDG_CONFIG_HOME ? path.join(process.env.XDG_CONFIG_HOME, 'opencode') : path.join(os.homedir(), '.config', 'opencode');
  const names = new Set();
  for (const f of ['config.json', 'opencode.json', 'opencode.jsonc']) {
    let text;
    try { text = fs.readFileSync(path.join(dir, f), 'utf8'); } catch { continue; }
    // JSONC: drop comments (outside strings) and trailing commas.
    text = text.replace(/("(?:[^"\\]|\\.)*")|\/\/[^\n]*|\/\*[\s\S]*?\*\//g, (m, str) => str || '').replace(/,(\s*[}\]])/g, '$1');
    try { for (const n of Object.keys(JSON.parse(text).mcp || {})) if (n !== 'rold') names.add(n); } catch {}
  }
  return [...names];
}

// Names of the MCP servers in the user's Codex config (config.toml: [mcp_servers.<name>]).
function codexMcpNames() {
  const home = process.env.CODEX_HOME || path.join(os.homedir(), '.codex');
  let text = '';
  try { text = fs.readFileSync(path.join(home, 'config.toml'), 'utf8'); } catch { return []; }
  const names = new Set();
  for (const [, quoted, bare] of text.matchAll(/^\s*\[mcp_servers\.(?:"([^"]+)"|([A-Za-z0-9_-]+))\]/gm)) names.add(quoted || bare);
  names.delete('rold');
  return [...names];
}

async function startOpenCode(msg, { mcp, cwd }) {
  // Rold's prompt is added as instructions; OpenCode's own tools stay listed but are blocked by
  // permission in the default mode (OpenCode's free models only run with OpenCode's own setup).
  const permission = msg.files
    ? { bash: 'ask', edit: 'ask', webfetch: 'deny', external_directory: 'ask' }
    : { bash: 'deny', edit: 'deny', webfetch: 'deny', external_directory: 'deny' };
  // The user's own MCP servers stay off in Rold's sessions: only Rold's tools (and, in files mode,
  // OpenCode's own) are there.
  const mcpOff = Object.fromEntries(openCodeMcpNames().map((n) => [n, { enabled: false }]));
  const env = { ...agentEnv(), OPENCODE_CONFIG_CONTENT: JSON.stringify({ instructions: [promptFile.replace(/\\/g, '/')], permission, mcp: mcpOff }) };
  const child = run('opencode', ['acp'], { cwd, env, stdio: ['pipe', 'pipe', 'pipe'] });
  let session = '';
  const natives = new Map(); // tool call id -> name
  const asked = new Map(); // permission request id -> options
  const isRold = (u) => /^rold[_.]/.test(u.title || '') || /^rold[_.]/.test(u.rawInput?.tool || '');
  const peer = rpcPeer(child, {
    onNotify(m) {
      if (m.method !== 'session/update') return;
      const u = m.params?.update || {};
      if (u.sessionUpdate === 'agent_message_chunk' && u.content?.type === 'text') send({ type: 'text', delta: u.content.text });
      else if (u.sessionUpdate === 'tool_call' && !isRold(u)) {
        natives.set(u.toolCallId, u.title || u.kind);
        send({ type: 'native', id: u.toolCallId, name: u.title || u.kind || 'tool', kind: u.kind, input: u.rawInput || {} });
      } else if (u.sessionUpdate === 'tool_call_update' && natives.has(u.toolCallId) && /completed|failed/.test(u.status || '')) {
        natives.delete(u.toolCallId);
        const text = (u.content || []).map((c) => c.content?.text || c.text || '').join('\n');
        send({ type: 'native_done', id: u.toolCallId, isError: u.status === 'failed', text: text.slice(0, 20000) });
      }
    },
    onRequest(m) {
      if (m.method === 'session/request_permission') {
        const t = m.params?.toolCall || {};
        asked.set(String(m.id), { id: m.id, options: m.params?.options || [] });
        // OpenCode titles a request with the command or the file; Rold words it by kind.
        const tool = t.kind === 'execute' ? 'bash' : t.kind === 'edit' ? 'edit' : t.title || t.kind || 'tool';
        send({ type: 'permission', requestId: String(m.id), tool, input: t.rawInput || {} });
        return;
      }
      peer.fail(m.id, 'Not supported by Rold.');
    },
  });
  await peer.request('initialize', { protocolVersion: 1, clientCapabilities: { fs: { readTextFile: false, writeTextFile: false }, terminal: false } });
  const s = await peer.request('session/new', { cwd, mcpServers: [{ type: 'http', name: 'rold', url: mcp.url, headers: [{ name: 'Authorization', value: `Bearer ${mcp.token}` }] }] });
  session = s.sessionId;
  await peer.request('session/set_config_option', { sessionId: session, configId: 'model', value: msg.model });
  // The effort levels come with the model (OpenCode's variants); a level the model lacks is skipped.
  if (msg.effort) await peer.request('session/set_config_option', { sessionId: session, configId: 'effort', value: msg.effort }).catch(() => {});
  send({ type: 'ready' });
  const STOP = { max_tokens: 'length', refusal: 'refusal' };
  return {
    child,
    user(m) {
      const prompt = [{ type: 'text', text: m.text }, ...(m.images || []).map((i) => ({ type: 'image', mimeType: i.mediaType, data: i.data }))];
      peer.request('session/prompt', { sessionId: session, prompt })
        .then((r) => send({ type: 'turn_end', stop: STOP[r?.stopReason] || 'done' }))
        .catch((e) => send({ type: 'turn_end', stop: 'done', error: e.message }));
    },
    permission(m) {
      const a = asked.get(m.requestId);
      if (!a) return;
      asked.delete(m.requestId);
      const pick = (kinds) => a.options.find((o) => kinds.includes(o.kind));
      const opt = m.allow ? pick(['allow_once', 'allow_always']) : pick(['reject_once', 'reject_always']);
      peer.reply(a.id, opt ? { outcome: { outcome: 'selected', optionId: opt.optionId } } : { outcome: { outcome: 'cancelled' } });
    },
  };
}

// ---- Codex: codex app-server (JSON-RPC, one message per line) ----
// `handlers` can be replaced later (a process started ahead gets its owner when the task starts).
async function codexPeer(cwd, handlers = { onNotify() {}, onRequest() {} }) {
  const child = run('codex', ['app-server'], { cwd, env: agentEnv(), stdio: ['pipe', 'pipe', 'pipe'] });
  const peer = rpcPeer(child, { onNotify: (m) => handlers.onNotify(m), onRequest: (m) => handlers.onRequest(m), jsonrpc: false });
  await peer.request('initialize', { clientInfo: { name: 'rold', title: 'Rold', version: String(HOST_VERSION) }, capabilities: null });
  peer.notify('initialized');
  return { child, peer };
}

// Codex needs about a second and a half before its first thread can answer: it starts the app
// server, then sets up its first thread (a connection to the model, tools, plugins). Rold's
// composer sends `warm` when the user starts typing, so that happens while they write: the
// process is started and one throwaway thread (no tools of Rold's) is opened and left idle. The
// task's own thread then starts on this process and pays only for what is new to it.
let warm = null; // { child, peer, handlers, ready }
// The settings both kinds of thread share. Default mode: none of Codex's own tools for commands,
// browsers or apps. The user's own MCP servers, Codex's memories and its web search (Rold has its
// own) stay off. `rold` adds Rold's tool server.
function codexConfig(files, rold) {
  const off = files ? {} : { shell_tool: false, unified_exec: false, browser_use: false, browser_use_external: false, computer_use: false, apps: false };
  return {
    mcp_servers: { ...Object.fromEntries(codexMcpNames().map((n) => [n, { enabled: false }])), ...(rold ? { rold } : {}) },
    features: { ...off, memories: false }, web_search: 'disabled',
  };
}
function warmUp(msg) {
  if (warm || agent || starting || (msg.cli || 'codex') !== 'codex' || !msg.model) return;
  const w = { handlers: { onNotify() {}, onRequest(m) { w.peer?.fail(m.id, 'Not supported by Rold.'); } } };
  warm = w;
  w.ready = (async () => {
    const cwd = emptyDir();
    fs.mkdirSync(cwd, { recursive: true });
    const { child, peer } = await codexPeer(cwd, w.handlers);
    Object.assign(w, { child, peer });
    child.on('exit', () => { if (warm === w) warm = null; });
    await peer.request('thread/start', { model: msg.model, cwd, ephemeral: true, approvalPolicy: 'untrusted', sandbox: 'read-only', developerInstructions: '', config: codexConfig(false) });
  })();
  w.ready.catch(() => { if (warm === w) warm = null; killTree(w.child); });
}
// The process started ahead if there is one that works, else a new one.
async function takeCodex(cwd, handlers) {
  const w = warm;
  warm = null;
  if (w) {
    try {
      await w.ready;
      if (w.child.exitCode === null && !w.child.killed) { Object.assign(w.handlers, handlers); return { child: w.child, peer: w.peer }; }
    } catch {}
    killTree(w.child);
  }
  return codexPeer(cwd, handlers);
}

async function codexModels() {
  const { child, peer } = await codexPeer(WORK);
  asking.add(child);
  try {
    const r = await peer.request('model/list', {});
    return (r?.data || []).filter((m) => !m.hidden).map((m) => ({
      id: m.model || m.id,
      efforts: (m.supportedReasoningEfforts || []).map((o) => o.reasoningEffort || o.effort || o).filter((x) => typeof x === 'string'),
      vision: (m.inputModalities || []).includes('image'),
    }));
  } finally {
    killTree(child).then(() => asking.delete(child));
  }
}

async function startCodex(msg, { mcp, cwd }) {
  let thread = '';
  let writing = ''; // the message being written: another one with no tool between them is another paragraph
  const natives = new Set();
  const asked = new Map();
  const ITEM = {
    commandExecution: (i) => ({ name: 'Shell', input: { command: i.command } }),
    fileChange: (i) => ({ name: 'Edit', input: { files: (i.changes || []).map((c) => c.path).join(', ') } }),
    webSearch: (i) => ({ name: 'WebSearch', input: { query: i.query || '' } }),
    mcpToolCall: (i) => (i.server === 'rold' ? null : { name: `${i.server}.${i.tool}`, input: i.arguments || {} }),
  };
  const handlers = {
    onNotify(m) {
      const p = m.params || {};
      if (p.threadId && thread && p.threadId !== thread) return; // the throwaway thread of a process started ahead
      if (m.method === 'item/agentMessage/delta') {
        if (writing && p.itemId && p.itemId !== writing) send({ type: 'text', delta: '\n\n' });
        writing = p.itemId || writing;
        send({ type: 'text', delta: p.delta || '' });
        return;
      }
      if (m.method === 'turn/completed' || (m.method === 'item/started' && !/^(agentMessage|reasoning)$/.test(p.item?.type || ''))) writing = '';
      if (m.method === 'item/started' && ITEM[p.item?.type]) {
        const n = ITEM[p.item.type](p.item);
        if (!n) return;
        natives.add(p.item.id);
        send({ type: 'native', id: p.item.id, ...n });
      } else if (m.method === 'item/completed' && natives.has(p.item?.id)) {
        natives.delete(p.item.id);
        send({ type: 'native_done', id: p.item.id, isError: /fail|declin/.test(p.item.status || ''), text: String(p.item.aggregatedOutput || '').slice(0, 20000) });
      } else if (m.method === 'turn/completed') {
        const t = p.turn || {};
        send({ type: 'turn_end', stop: 'done', ...(t.status === 'failed' ? { error: t.error?.message || 'Codex failed.' } : {}) });
      }
    },
    onRequest(m) {
      const p = m.params || {};
      const ask = (tool, input, answer) => {
        asked.set(String(m.id), { id: m.id, answer });
        send({ type: 'permission', requestId: String(m.id), tool, input });
      };
      if (m.method === 'item/commandExecution/requestApproval') return ask('Shell', { command: p.command }, (ok) => ({ decision: ok ? 'accept' : 'decline' }));
      if (m.method === 'item/fileChange/requestApproval') return ask('Edit', { reason: p.reason || '' }, (ok) => ({ decision: ok ? 'accept' : 'decline' }));
      if (m.method === 'execCommandApproval') return ask('Shell', { command: [].concat(p.command || []).join(' ') }, (ok) => ({ decision: ok ? 'approved' : 'denied' }));
      if (m.method === 'applyPatchApproval') return ask('Edit', {}, (ok) => ({ decision: ok ? 'approved' : 'denied' }));
      // Codex asks before each call to a tool not marked read-only (clicks, typing, forms). For
      // Rold's own tools, Rold already asks the user before anything consequential, so say yes;
      // other servers' questions are declined.
      if (m.method === 'mcpServer/elicitation/request') { debug('??', JSON.stringify(p)); return peer.reply(m.id, p.serverName === 'rold' && p._meta?.codex_approval_kind === 'mcp_tool_call' ? { action: 'accept', content: {} } : { action: 'decline' }); }
      peer.fail(m.id, 'Not supported by Rold.');
    },
  };
  const { child, peer } = await takeCodex(cwd, handlers);
  // Default mode: a read-only sandbox.
  const t = await peer.request('thread/start', {
    model: msg.model, cwd, ephemeral: true,
    approvalPolicy: 'untrusted', sandbox: msg.files ? 'workspace-write' : 'read-only',
    developerInstructions: msg.system || '',
    config: codexConfig(msg.files, { url: mcp.url, http_headers: { Authorization: `Bearer ${mcp.token}` } }),
  });
  thread = t?.thread?.id;
  send({ type: 'ready' });
  return {
    child,
    user(m) {
      const input = [{ type: 'text', text: m.text, text_elements: [] }, ...(m.images || []).map((i) => ({ type: 'image', url: `data:${i.mediaType};base64,${i.data}` }))];
      peer.request('turn/start', { threadId: thread, input, ...(msg.effort ? { effort: msg.effort } : {}) })
        .catch((e) => send({ type: 'turn_end', stop: 'done', error: e.message }));
    },
    permission(m) {
      const a = asked.get(m.requestId);
      if (!a) return;
      asked.delete(m.requestId);
      peer.reply(a.id, a.answer(!!m.allow));
    },
  };
}
