// Whether a release carries the CLI bridge: node store/check-bridge.mjs <version>
// It does when BRIDGE.release in js/agent.js is that version. Fails when the bridge's files differ from
// the bridge people get (BRIDGE.release's), so a change can't be released without a new bridge.
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const FILES = ['native/host.mjs', 'native/find.mjs', 'native/install.mjs', 'native/package.json'];
const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');
const fail = (text) => { console.error(text); process.exit(1); };

const version = process.argv[2] || JSON.parse(read('manifest.json')).version;
const [, host, release] = /export const BRIDGE = \{ host: (\d+), release: '([\d.]+)' \}/.exec(read('js/agent.js')) || fail('No BRIDGE in js/agent.js.');
const own = /const HOST_VERSION = (\d+)/.exec(read('native/host.mjs'))?.[1];
if (own !== host) fail(`BRIDGE.host in js/agent.js is ${host}, but native/host.mjs is version ${own}.`);

const pack = release === version;
if (!pack) {
  let changed;
  try { changed = execFileSync('git', ['diff', '--name-only', `v${release}`, '--', ...FILES], { cwd: ROOT, encoding: 'utf8' }).trim(); }
  catch { fail(`Couldn't compare the bridge with v${release}: is that version released?`); }
  if (changed) fail(`The bridge changed since v${release} (${changed.split('\n').join(', ')}). Raise HOST_VERSION in native/host.mjs and set BRIDGE in js/agent.js to { host: <new>, release: '${version}' }.`);
}
console.log(pack ? `Rold ${version} carries bridge ${host}.` : `Rold ${version} uses the bridge of ${release}, unchanged.`);
if (process.env.GITHUB_OUTPUT) fs.appendFileSync(process.env.GITHUB_OUTPUT, `pack=${pack}\n`);
