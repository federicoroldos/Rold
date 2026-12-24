#!/usr/bin/env node
// Sets up Rold's bridge to the coding agent CLIs on this computer (Claude Code, OpenCode, Codex)
// for the current user, with no admin rights:   npx -y <this package's URL> [Rold's extension id]
//   --uninstall           remove the bridge
//   --update              only replace the bridge's files (Rold's Update button): it stays registered as it was
// Rold's Settings shows the command, with the package attached to its GitHub release and its id. Run again without one, it keeps the ids allowed before.
// It copies the bridge (host.mjs) to a folder of its own, records where each CLI is installed and
// registers the bridge with Edge, Chrome, Brave and Chromium (Vivaldi and Opera read Chrome's), and Firefox.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { findCli } from './find.mjs';

const NAME = 'com.rold.claude';
const HERE = path.dirname(fileURLToPath(import.meta.url));
const HOME = os.homedir();
const PLATFORM = process.platform;
const IS_WIN = PLATFORM === 'win32';
const LOCAL = process.env.LOCALAPPDATA || path.join(HOME, 'AppData', 'Local');
const MAC_SUPPORT = path.join(HOME, 'Library', 'Application Support');
const XDG_CONFIG = process.env.XDG_CONFIG_HOME || path.join(HOME, '.config');
const XDG_DATA = process.env.XDG_DATA_HOME || path.join(HOME, '.local', 'share');

// Where each browser looks for native hosts: the registry on Windows (Vivaldi and Opera read
// Chrome's key), a folder next to its profiles on macOS and Linux (only for browsers that are there).
const BROWSERS = {
  win32: [
    { reg: 'Microsoft\\Edge' },
    { reg: 'Google\\Chrome' },
    { reg: 'BraveSoftware\\Brave-Browser' },
    { reg: 'Chromium' },
  ],
  darwin: ['Microsoft Edge', 'Google/Chrome', 'BraveSoftware/Brave-Browser', 'Chromium', 'Vivaldi']
    .map((d) => ({ root: path.join(MAC_SUPPORT, d), dir: path.join(MAC_SUPPORT, d, 'NativeMessagingHosts') })),
  linux: ['microsoft-edge', 'google-chrome', 'BraveSoftware/Brave-Browser', 'chromium', 'vivaldi']
    .map((d) => ({ root: path.join(XDG_CONFIG, d), dir: path.join(XDG_CONFIG, d, 'NativeMessagingHosts') })),
}[PLATFORM];

// Firefox keeps its own list, and allows add-ons by id instead of extension addresses.
const FIREFOX = {
  win32: { reg: 'Mozilla' },
  darwin: { dir: path.join(MAC_SUPPORT, 'Mozilla', 'NativeMessagingHosts') },
  linux: { dir: path.join(HOME, '.mozilla', 'native-messaging-hosts') },
}[PLATFORM];
const FIREFOX_ID = 'rold@federicoroldos';

const DEST = IS_WIN ? path.join(LOCAL, 'Rold', 'claude-host')
  : PLATFORM === 'darwin' ? path.join(MAC_SUPPORT, 'Rold', 'bridge')
  : path.join(XDG_DATA, 'rold', 'bridge');
const MANIFEST = path.join(DEST, `${NAME}.json`);
const FIREFOX_MANIFEST = path.join(DEST, `${NAME}.firefox.json`);
const CLIS = { claude: 'Claude Code', opencode: 'OpenCode', codex: 'Codex CLI' };

function fail(text) {
  console.error(`\n${text}\n`);
  process.exit(1);
}

const readJson = (file) => { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; } };
const writeJson = (file, data) => fs.writeFileSync(file, JSON.stringify(data, null, 2) + '\n');
const reg = (...args) => spawnSync('reg', args, { encoding: 'utf8', windowsHide: true });

function uninstall() {
  for (const b of [...BROWSERS, FIREFOX]) {
    if (b.reg) reg('delete', `HKCU\\Software\\${b.reg}\\NativeMessagingHosts\\${NAME}`, '/f');
    if (b.dir) fs.rmSync(path.join(b.dir, `${NAME}.json`), { force: true });
  }
  fs.rmSync(DEST, { recursive: true, force: true });
  console.log("\nRemoved Rold's bridge to the coding agent CLIs.\n");
}

function install(extraIds, firefox) {
  if (!BROWSERS) fail(`Rold's bridge doesn't run on ${PLATFORM} yet: Windows, macOS and Linux only.`);

  const paths = {};
  for (const cli of Object.keys(CLIS)) { const p = findCli(cli); if (p) paths[cli] = p; }

  // The Rold copy given now, and the ones allowed before (another browser or folder).
  const ids = new Set(extraIds);
  for (const o of readJson(MANIFEST)?.allowed_origins || []) {
    const m = /^chrome-extension:\/\/([a-p]{32})\/$/.exec(o);
    if (m) ids.add(m[1]);
  }
  firefox ||= fs.existsSync(FIREFOX_MANIFEST);
  if (!ids.size && !firefox) fail("Couldn't tell which Rold to allow. Copy the command from Rold's Settings, in the CLI's tab: it has Rold's id.");

  fs.mkdirSync(DEST, { recursive: true });
  for (const f of ['host.mjs', 'find.mjs']) fs.copyFileSync(path.join(HERE, f), path.join(DEST, f));
  writeJson(path.join(DEST, 'config.json'), paths);

  // The browser starts this launcher. Node's own path is fixed in it, and its folder is put first
  // on PATH so CLIs installed with npm (Node scripts) start even with the browser's shorter PATH.
  let launcher;
  if (IS_WIN) {
    launcher = path.join(DEST, 'rold-host.cmd');
    const node = process.execPath.replaceAll('%', '%%');
    // cmd reads this file in the computer's old code page unless told otherwise: a path with ñ or accents needs UTF-8.
    const utf8 = /[^\x20-\x7e]/.test(node) ? 'chcp 65001 >nul <nul\r\n' : '';
    fs.writeFileSync(launcher, `@echo off\r\n${utf8}set "PATH=${path.dirname(node)};%PATH%"\r\n"${node}" "%~dp0host.mjs" %*\r\n`);
  } else {
    launcher = path.join(DEST, 'rold-host');
    const q = (s) => `'${s.replace(/'/g, `'\\''`)}'`;
    fs.writeFileSync(launcher, `#!/bin/sh\nPATH=${q(path.dirname(process.execPath))}:"$PATH"\nexport PATH\nexec ${q(process.execPath)} "$(dirname "$0")/host.mjs" "$@"\n`);
    fs.chmodSync(launcher, 0o755);
  }

  const register = (b, file) => {
    const r = reg('add', `HKCU\\Software\\${b.reg}\\NativeMessagingHosts\\${NAME}`, '/ve', '/t', 'REG_SZ', '/d', file, '/f');
    if (r.status !== 0) fail(`Couldn't register the bridge with ${b.reg.split('\\').pop()}: ${(r.stderr || r.stdout || '').trim()}`);
  };
  const manifest = {
    name: NAME,
    description: "Rold's bridge to coding agent CLIs",
    path: launcher,
    type: 'stdio',
    allowed_origins: [...ids].sort().map((id) => `chrome-extension://${id}/`),
  };
  writeJson(MANIFEST, manifest);
  for (const b of BROWSERS) {
    if (b.reg) {
      register(b, MANIFEST);
    }
    if (b.dir && fs.existsSync(b.root)) {
      fs.mkdirSync(b.dir, { recursive: true });
      writeJson(path.join(b.dir, `${NAME}.json`), manifest);
    }
  }
  if (firefox) {
    const { allowed_origins, ...rest } = manifest;
    const own = { ...rest, allowed_extensions: [FIREFOX_ID] };
    writeJson(FIREFOX_MANIFEST, own);
    if (FIREFOX.reg) register(FIREFOX, FIREFOX_MANIFEST);
    else {
      fs.mkdirSync(FIREFOX.dir, { recursive: true });
      writeJson(path.join(FIREFOX.dir, `${NAME}.json`), own);
    }
  }

  const found = Object.entries(paths).map(([cli, p]) => `  ${CLIS[cli].padEnd(12)}${p}`);
  console.log(found.length
    ? ['', 'Done. Rold can now use:', ...found, '', 'Rold connects to them on its own while its Settings is open.',
      "A CLI you install later is found when you press Connect in its tab.", ''].join('\n')
    : ['', "Done. No coding agent CLI is installed yet. Install one and sign in once, then press Connect in Rold's Settings:",
      '  Claude Code   https://claude.com/claude-code, then run: claude',
      '  OpenCode      npm i -g opencode-ai, then run: opencode',
      '  Codex CLI     npm i -g @openai/codex, then run: codex', ''].join('\n'));
}

// The launcher is left alone: it is running while the bridge updates itself.
function update() {
  if (!readJson(MANIFEST)) fail("Rold's bridge isn't set up on this computer yet. Run the command from Rold's Settings, in the CLI's tab.");
  for (const f of ['find.mjs', 'host.mjs']) fs.copyFileSync(path.join(HERE, f), path.join(DEST, f));
  console.log("\nUpdated Rold's bridge.\n");
}

const args = process.argv.slice(2);
if (args.includes('--uninstall')) uninstall();
else if (args.includes('--update')) update();
else {
  const bad = args.filter((a) => a !== '--id' && a !== FIREFOX_ID && !/^[a-p]{32}$/.test(a));
  if (bad.length) fail(`Not a Rold extension id: ${bad.join(' ')}. Copy the command from Rold's Settings, in the CLI's tab.`);
  install(args.filter((a) => /^[a-p]{32}$/.test(a)), args.includes(FIREFOX_ID));
}
