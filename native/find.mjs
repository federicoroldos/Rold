// Finds a coding agent CLI (claude, opencode, codex) on this computer, for the installer and for the
// bridge each time Rold connects, so a CLI installed later is found without setting up again.
// The browser's PATH can be older or shorter than a terminal's (it was started before the CLI was
// installed, or from the Dock on macOS), so this also reads the user's current PATH (Windows
// registry) and looks in the folders where the CLIs' own installers and npm put them.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

const IS_WIN = process.platform === 'win32';
const HOME = os.homedir();

// PATH as saved for the user and the system now (Windows), with %VARS% expanded.
function registryPath() {
  const dirs = [];
  for (const key of ['HKCU\\Environment', 'HKLM\\SYSTEM\\CurrentControlSet\\Control\\Session Manager\\Environment']) {
    const r = spawnSync('reg', ['query', key, '/v', 'Path'], { encoding: 'utf8', windowsHide: true });
    const m = /Path\s+REG(?:_EXPAND)?_SZ\s+(.*)/i.exec(r.stdout || '');
    if (m) dirs.push(...m[1].trim().split(';'));
  }
  return dirs.map((d) => d.replace(/%([^%]+)%/g, (all, v) => process.env[v] ?? all));
}

// Node versions installed with nvm (macOS, Linux), newest first.
function nvmBins() {
  const root = path.join(process.env.NVM_DIR || path.join(HOME, '.nvm'), 'versions', 'node');
  try { return fs.readdirSync(root).sort().reverse().map((v) => path.join(root, v, 'bin')); } catch { return []; }
}

function searchDirs() {
  const env = (process.env.PATH || process.env.Path || '').split(path.delimiter);
  if (IS_WIN) {
    const local = process.env.LOCALAPPDATA || path.join(HOME, 'AppData', 'Local');
    const roaming = process.env.APPDATA || path.join(HOME, 'AppData', 'Roaming');
    return [...env, ...registryPath(),
      path.join(HOME, '.local', 'bin'), path.join(roaming, 'npm'), path.join(HOME, '.opencode', 'bin'),
      path.join(local, 'pnpm'), path.join(local, 'Volta', 'bin'), path.join(HOME, 'scoop', 'shims'), path.join(HOME, '.bun', 'bin')];
  }
  return [...env,
    path.join(HOME, '.local', 'bin'), path.join(HOME, '.claude', 'local'), path.join(HOME, '.opencode', 'bin'),
    path.join(HOME, '.npm-global', 'bin'), path.join(HOME, '.bun', 'bin'), path.join(HOME, '.volta', 'bin'),
    path.join(HOME, 'Library', 'pnpm'), path.join(HOME, '.local', 'share', 'pnpm'),
    '/opt/homebrew/bin', '/usr/local/bin', '/usr/bin', ...nvmBins()];
}

const runnable = (file) => {
  try {
    if (!fs.statSync(file).isFile()) return false;
    if (!IS_WIN) fs.accessSync(file, fs.constants.X_OK);
    return true;
  } catch { return false; }
};

// The CLI's full path, or '' when it isn't installed. On Windows only what can be started counts
// (npm puts an extensionless shell script next to the .cmd).
export function findCli(cli) {
  const names = IS_WIN ? ['.exe', '.cmd', '.bat'].map((ext) => cli + ext) : [cli];
  const seen = new Set();
  for (const raw of searchDirs()) {
    const dir = raw?.trim().replace(/^"|"$/g, '');
    if (!dir || seen.has(dir.toLowerCase())) continue;
    seen.add(dir.toLowerCase());
    for (const n of names) if (runnable(path.join(dir, n))) return path.join(dir, n);
  }
  return '';
}
