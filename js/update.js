// "Check for updates" in Settings. How Rold gets a new version depends on how it was installed:
// - From a store (Chrome Web Store, Edge Add-ons, Firefox Add-ons): the store updates it; Rold
//   asks the browser to check now and restarts itself once the update is downloaded.
// - Loaded unpacked in a Chromium browser: Rold downloads the release zip from GitHub and writes
//   it into its own folder (the user picks that folder once), then reloads.
// - Anything else (a temporary Firefox add-on, a browser without folder access): Rold downloads
//   the right zip from GitHub for the user to install by hand.

import { IS_FIREFOX } from './compat.js';

const REPO = 'federicoroldos/Rold';
const current = () => chrome.runtime.getManifest().version;

const parts = (v) => String(v || '').replace(/^v/i, '').split('.').map((n) => parseInt(n, 10) || 0);
export function isNewer(a, b) {
  const x = parts(a);
  const y = parts(b);
  for (let i = 0; i < Math.max(x.length, y.length); i++) {
    if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) > (y[i] || 0);
  }
  return false;
}

// 'store' | 'folder' | 'download' | 'managed'
export async function installMode() {
  let type = '';
  try { type = (await chrome.management.getSelf()).installType; } catch {}
  if (type === 'admin') return 'managed';
  if (type === 'normal') return 'store';
  if (type === 'development' && !IS_FIREFOX && typeof window.showDirectoryPicker === 'function') return 'folder';
  return 'download';
}

export async function latestRelease(signal) {
  const res = await fetch(`https://api.github.com/repos/${REPO}/releases/latest`, {
    headers: { Accept: 'application/vnd.github+json' }, credentials: 'omit', cache: 'no-store', signal,
  });
  if (!res.ok) throw new Error(res.status === 403 ? 'GitHub is limiting requests. Try again in a while.' : `GitHub answered ${res.status}.`);
  const r = await res.json();
  const flavor = IS_FIREFOX ? 'firefox' : 'chromium';
  const asset = (r.assets || []).find((a) => new RegExp(`-${flavor}\\.zip$`, 'i').test(a.name));
  return { version: String(r.tag_name || '').replace(/^v/i, ''), url: r.html_url, asset: asset ? { name: asset.name, url: asset.browser_download_url } : null };
}

// One check: what's available and what the button can do about it.
// { mode, current, latest?, state: 'current' | 'available' | 'ready' | 'throttled' | 'managed' }
export async function checkForUpdate() {
  const mode = await installMode();
  if (mode === 'managed') return { mode, current: current(), state: 'managed' };
  if (mode === 'store') {
    const r = await chrome.runtime.requestUpdateCheck();
    const status = Array.isArray(r) ? r[0] : r?.status;
    const version = (Array.isArray(r) ? r[1] : r)?.version;
    if (status === 'update_available') return { mode, current: current(), latest: version || '', state: 'ready' };
    if (status === 'throttled') return { mode, current: current(), state: 'throttled' };
    return { mode, current: current(), state: 'current' };
  }
  const rel = await latestRelease();
  if (!rel.version || !isNewer(rel.version, current())) return { mode, current: current(), latest: rel.version, state: 'current' };
  if (!rel.asset) throw new Error(`Version ${rel.version} has no ${IS_FIREFOX ? 'Firefox' : 'Chromium'} package.`);
  return { mode, current: current(), latest: rel.version, asset: rel.asset, page: rel.url, state: 'available' };
}

// ---------------------------------------------------------------------------
// Downloading the zip for a manual install.

// The download is remembered so the zip is deleted once Rold runs the new version.
export async function downloadUpdate(info) {
  const id = await chrome.downloads.download({ url: info.asset.url, filename: `Rold/${info.asset.name}`, conflictAction: 'overwrite' });
  const { updateDownloads = [] } = await chrome.storage.local.get('updateDownloads');
  await chrome.storage.local.set({ updateDownloads: [...updateDownloads.filter((d) => d.id !== id), { id, version: info.latest }] });
}

// Runs when Rold starts: deletes update zips it downloaded for versions it already runs, and
// returns the version it was just updated to (once), for a "Rold updated" note.
export async function afterUpdate() {
  const { updateDownloads = [], justUpdated = null } = await chrome.storage.local.get(['updateDownloads', 'justUpdated']);
  const keep = [];
  for (const d of updateDownloads) {
    if (isNewer(d.version, current())) { keep.push(d); continue; }
    try { await chrome.downloads.removeFile(d.id); } catch {}
    try { await chrome.downloads.erase({ id: d.id }); } catch {}
  }
  if (keep.length !== updateDownloads.length) await chrome.storage.local.set({ updateDownloads: keep });
  if (!justUpdated) return null;
  await chrome.storage.local.remove('justUpdated');
  return justUpdated.to === current() ? justUpdated : null;
}

// ---------------------------------------------------------------------------
// Installing into the unpacked folder. The folder handle is kept in IndexedDB so the user
// picks the folder only once; the browser asks again for write access once per session.

const DB = 'rold-update';
function idb(mode, fn) {
  return new Promise((resolve, reject) => {
    const open = indexedDB.open(DB, 1);
    open.onupgradeneeded = () => open.result.createObjectStore('handles');
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const tx = open.result.transaction('handles', mode);
      const req = fn(tx.objectStore('handles'));
      tx.oncomplete = () => { open.result.close(); resolve(req?.result); };
      tx.onerror = () => { open.result.close(); reject(tx.error); };
    };
  });
}
const savedFolder = () => idb('readonly', (s) => s.get('folder')).catch(() => null);
const saveFolder = (h) => idb('readwrite', (s) => s.put(h, 'folder'));
const forgetFolder = () => idb('readwrite', (s) => s.delete('folder')).catch(() => {});

// Must run first thing in a click handler: both the folder picker and the permission
// prompt need the click's user activation.
async function folderAccess() {
  let dir = await savedFolder();
  if (dir && (await dir.queryPermission({ mode: 'readwrite' })) !== 'granted') {
    if ((await dir.requestPermission({ mode: 'readwrite' })) !== 'granted') dir = null;
  }
  if (!dir) {
    try {
      dir = await window.showDirectoryPicker({ id: 'rold-folder', mode: 'readwrite' });
    } catch (e) {
      if (e.name === 'AbortError') return null;
      throw e;
    }
  }
  // It has to be the folder this copy of Rold runs from.
  let manifest = null;
  try { manifest = JSON.parse(await (await (await dir.getFileHandle('manifest.json')).getFile()).text()); } catch {}
  if (!manifest || manifest.version !== current() || manifest.name !== chrome.runtime.getManifest().name) {
    await forgetFolder();
    throw new Error("That isn't the folder Rold runs from. Pick the folder with Rold's manifest.json in it.");
  }
  let git = false;
  try { await dir.getDirectoryHandle('.git'); git = true; } catch {}
  if (git) {
    await forgetFolder();
    throw new Error('That folder is a git checkout. Update it with git pull instead.');
  }
  await saveFolder(dir);
  return dir;
}

// Reads a zip into { path: Uint8Array }. Handles stored and deflated entries, which is what
// the release builds use.
async function unzip(buf) {
  const v = new DataView(buf);
  let eocd = -1;
  for (let i = buf.byteLength - 22; i >= Math.max(0, buf.byteLength - 65557); i--) {
    if (v.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw new Error('The download is not a valid zip.');
  const count = v.getUint16(eocd + 10, true);
  let p = v.getUint32(eocd + 16, true);
  const dec = new TextDecoder();
  const files = {};
  for (let n = 0; n < count; n++) {
    if (v.getUint32(p, true) !== 0x02014b50) throw new Error('The zip is damaged.');
    const method = v.getUint16(p + 10, true);
    const size = v.getUint32(p + 20, true);
    const nameLen = v.getUint16(p + 28, true);
    const extraLen = v.getUint16(p + 30, true);
    const commentLen = v.getUint16(p + 32, true);
    const local = v.getUint32(p + 42, true);
    const name = dec.decode(new Uint8Array(buf, p + 46, nameLen)).replace(/\\/g, '/');
    p += 46 + nameLen + extraLen + commentLen;
    if (name.endsWith('/')) continue;
    if (name.startsWith('/') || name.split('/').some((s) => s === '..' || s === '')) throw new Error(`The zip has an unsafe path: ${name}`);
    const start = local + 30 + v.getUint16(local + 26, true) + v.getUint16(local + 28, true);
    const raw = new Uint8Array(buf, start, size);
    if (method === 0) files[name] = raw;
    else if (method === 8) files[name] = new Uint8Array(await new Response(new Blob([raw]).stream().pipeThrough(new DecompressionStream('deflate-raw'))).arrayBuffer());
    else throw new Error(`The zip uses an unsupported compression (${method}).`);
  }
  return files;
}

// Files of the old version that the new one doesn't have. Only Rold's own folders and page
// files are touched, never anything else the user keeps in the folder.
const PACKAGE_DIRS = ['css', 'js', 'icons', 'lib', 'news'];
const PACKAGE_FILE = /^(background.js|[a-z-]+.html)$/i;
async function removeStale(dir, keep) {
  const walk = async (d, prefix) => {
    for await (const [name, h] of d.entries()) {
      const path = prefix + name;
      if (h.kind === 'directory') {
        await walk(h, path + '/');
        let empty = true;
        for await (const _ of h.keys()) { empty = false; break; }
        if (empty) await d.removeEntry(name).catch(() => {});
      } else if (!keep.has(path)) await d.removeEntry(name).catch(() => {});
    }
  };
  for (const name of PACKAGE_DIRS) {
    let h = null;
    try { h = await dir.getDirectoryHandle(name); } catch {}
    if (h) await walk(h, name + '/');
  }
  for await (const [name, h] of dir.entries()) {
    if (h.kind === 'file' && PACKAGE_FILE.test(name) && !keep.has(name)) await dir.removeEntry(name).catch(() => {});
  }
}

async function writeFile(dir, path, data) {
  const segs = path.split('/');
  let d = dir;
  for (const s of segs.slice(0, -1)) d = await d.getDirectoryHandle(s, { create: true });
  const w = await (await d.getFileHandle(segs[segs.length - 1], { create: true })).createWritable();
  await w.write(data);
  await w.close();
}

// The file now in the folder, or null if there is none.
async function readFile(dir, path) {
  try {
    const segs = path.split('/');
    let d = dir;
    for (const s of segs.slice(0, -1)) d = await d.getDirectoryHandle(s);
    return new Uint8Array(await (await (await d.getFileHandle(segs[segs.length - 1])).getFile()).arrayBuffer());
  } catch { return null; }
}

// Same content, ignoring line endings in text files (a zip built on Windows has CRLF, git LF).
const TEXT_FILE = /\.(js|mjs|json|html|css|md|txt)$/i;
function sameFile(path, a, b) {
  if (!a || !b) return false;
  if (TEXT_FILE.test(path)) {
    const dec = new TextDecoder();
    return dec.decode(a).replace(/\r/g, '') === dec.decode(b).replace(/\r/g, '');
  }
  return a.length === b.length && a.every((x, i) => x === b[i]);
}

// Antivirus software can block or remove a file the browser writes (Microsoft Defender has
// mistaken Rold's updater for a threat). The browser then reports a security policy error.
const blockedByAntivirus = (e) => e?.name === 'SecurityError' || /security policy|virus/i.test(e?.message || '');
export class UpdateBlocked extends Error {}

const STAGING = '.rold-update';

// Returns false if the user closed the folder picker.
// Only files that changed are written. They're written to a staging folder first, so a file the
// antivirus blocks never leaves Rold half updated; then they replace the old ones, and if one of
// those writes fails, the files already replaced are put back.
export async function installIntoFolder(info, onStep = () => {}) {
  const dir = await folderAccess();
  if (!dir) return false;
  onStep(`Downloading ${info.latest}…`);
  const res = await fetch(info.asset.url, { credentials: 'omit', cache: 'no-store' });
  if (!res.ok) throw new Error(`The download failed (${res.status}).`);
  const files = await unzip(await res.arrayBuffer());
  // Check the whole package before touching the folder.
  let manifest = null;
  try { manifest = JSON.parse(new TextDecoder().decode(files['manifest.json'])); } catch {}
  if (!manifest || manifest.version !== info.latest) throw new Error('The downloaded package is not the expected version.');
  onStep(`Installing ${info.latest}…`);

  const old = {};
  const changed = [];
  for (const n of Object.keys(files)) {
    old[n] = await readFile(dir, n);
    if (!sameFile(n, old[n], files[n])) changed.push(n);
  }
  // The manifest goes last: if writing stops halfway, the folder still says the old version.
  changed.sort((a, b) => (a === 'manifest.json') - (b === 'manifest.json'));

  await dir.removeEntry(STAGING, { recursive: true }).catch(() => {});
  try {
    const stage = await dir.getDirectoryHandle(STAGING, { create: true });
    for (const n of changed) await writeFile(stage, n, files[n]);
  } catch (e) {
    await dir.removeEntry(STAGING, { recursive: true }).catch(() => {});
    if (blockedByAntivirus(e)) throw new UpdateBlocked(`Your antivirus blocked a file of Rold ${info.latest} (a false alarm on Rold's own code). Nothing was changed: you're still on ${current()}.`);
    throw e;
  }
  await dir.removeEntry(STAGING, { recursive: true }).catch(() => {});

  const done = [];
  try {
    for (const n of changed) { await writeFile(dir, n, files[n]); done.push(n); }
  } catch (e) {
    for (const n of done.reverse()) {
      if (old[n]) await writeFile(dir, n, old[n]).catch(() => {});
      else await dir.removeEntry(n).catch(() => {});
    }
    if (blockedByAntivirus(e)) throw new UpdateBlocked(`Your antivirus blocked a file of Rold ${info.latest} (a false alarm on Rold's own code). Rold put its files back: you're still on ${current()}.`);
    throw e;
  }
  await removeStale(dir, new Set(Object.keys(files)));
  await chrome.storage.local.set({ justUpdated: { from: current(), to: info.latest } });
  chrome.runtime.reload();
  return true;
}
