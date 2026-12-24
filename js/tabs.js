// The tabs Rold works in: opening, finding and waiting for them, running code in a page and its frames, and
// keeping away from the sites the user blocked. Every script that enters a page goes through inject or injectAt.

import { attached, cdp } from './computer.js';
import { settleDom, framePath, frameBox } from './page.js';
import { INTERNAL_URL } from './compat.js';

// Pauses. Rold works in other tabs while its own page sits hidden, and a hidden page's timers are
// slowed to one tick a second, so every short pause between actions took a second or more. The
// pause runs in a worker instead (no worker where there is no page, e.g. the service worker).
let timerWorker, timerId = 0;
const timerWaits = new Map();
function pause(ms) {
  if (typeof Worker === 'undefined' || document.visibilityState !== 'hidden') return new Promise((r) => setTimeout(r, ms));
  try {
    if (!timerWorker) {
      timerWorker = new Worker(new URL('./timer.js', import.meta.url));
      timerWorker.onmessage = (e) => { timerWaits.get(e.data)?.(); timerWaits.delete(e.data); };
    }
    return new Promise((r) => { timerWaits.set(++timerId, r); timerWorker.postMessage({ id: timerId, ms }); });
  } catch { return new Promise((r) => setTimeout(r, ms)); }
}
export const sleep = pause;
export const uid = (p = '') => p + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);

// Tabs the agent opens live in their own tab group, which the user can take over at any time.
export const AGENT_GROUP = 'Rold';
export async function addToAgentGroup(tabId, ctx) {
  ctx?.run?.agentTabs?.add(tabId);
  if (!chrome.tabs.group || !chrome.tabGroups) return;
  try {
    const tab = await chrome.tabs.get(tabId);
    const [g] = await chrome.tabGroups.query({ windowId: tab.windowId, title: AGENT_GROUP });
    if (g) await chrome.tabs.group({ groupId: g.id, tabIds: [tabId] });
    else {
      const id = await chrome.tabs.group({ tabIds: [tabId], createProperties: { windowId: tab.windowId } });
      await chrome.tabGroups.update(id, { title: AGENT_GROUP, color: 'purple' });
    }
  } catch {}
}

let lastAgentTabId = null; // the tab the agent opened most recently (see targetTab)
// Tabs the agent opened in the background that nobody has looked at yet. A new background tab
// counts as accessed when it's created, so without this "the page the user looked at last" could
// be a search or read_url tab running at the same moment instead of the user's page.
const unseenAgentTabs = new Set();
chrome.tabs?.onActivated?.addListener(({ tabId }) => unseenAgentTabs.delete(tabId));
chrome.tabs?.onRemoved?.addListener((tabId) => unseenAgentTabs.delete(tabId));

// Tabs that stay open after the task: ones opened for the user, and ones with text typed into
// them (a draft, a form for the user to review), which must never be lost to the cleanup.
export function keepTab(ctx, tab) {
  if (tab?.id != null && ctx?.run) (ctx.run.keepTabs ||= new Set()).add(tab.id);
}

// When a task ends, the tabs it opened only to look things up close. Kept: tabs the agent opened
// for the user (active, or keep=true), tabs it typed into, the tab an active guide waits on, and
// any tab the user is looking at. Returns the closed tabs, for the chat's tool log.
export async function closeAgentTabs(run) {
  const keep = run?.keepTabs || new Set();
  const closed = [];
  for (const id of run?.agentTabs || []) {
    if (keep.has(id) || id === run.guide?.tabId) continue;
    const t = await chrome.tabs.get(id).catch(() => null);
    if (!t || t.active) continue;
    closed.push({ id, title: t.title || '', url: t.url || t.pendingUrl || '' });
  }
  if (closed.length) await chrome.tabs.remove(closed.map((t) => t.id)).catch(() => {});
  run?.agentTabs?.clear();
  if (closed.some((t) => t.id === lastAgentTabId)) lastAgentTabId = null;
  return closed;
}

export async function openAgentTab(url, ctx, active = false, remember = true) {
  if (active && ctx?.run) ctx.run.lastAgentFocus = Date.now();
  const tab = await chrome.tabs.create({ url, active });
  if (!active) unseenAgentTabs.add(tab.id);
  if (remember) lastAgentTabId = tab.id;
  await addToAgentGroup(tab.id, ctx);
  return tab;
}
export const tabIds = async () => new Set((await chrome.tabs.query({})).map((t) => t.id));

// ---------------------------------------------------------------------------
// Element ids and frames. Top-frame elements have plain ids ("12"); elements inside
// an iframe carry the frame: "f3:12".

export function parseEl(id) {
  const s = String(id ?? '').trim();
  const m = /^f(\d+):(\d+)$/i.exec(s);
  if (m) return { frameId: Number(m[1]), local: m[2] };
  if (/^\d+$/.test(s)) return { frameId: 0, local: s };
  throw new Error(`"${id}" is not an element id. Use an id from get_page_elements, like 12 or f3:7.`);
}

// A page frozen by a native dialog (one the agent didn't cause) never answers a script.
const FROZEN = 'The page did not respond for 45 seconds: a browser dialog (alert, confirm, "Leave site?") may be open on it, or the page is frozen.';
async function unfreeze(tabId) {
  if (!attached.has(tabId)) return ' Ask the user to close the dialog, or turn on Computer use so Rold can.';
  const ok = await cdp(tabId, 'Page.handleJavaScriptDialog', { accept: false }).then(() => true, () => false);
  return ok ? ' Rold dismissed an open dialog; try again.' : ' Ask the user to check the tab.';
}

export async function injectAt(tabId, frameId, func, args = []) {
  await guardTab(tabId, frameId);
  try {
    const [res] = await withTimeout(chrome.scripting.executeScript({ target: { tabId, frameIds: [frameId || 0] }, func, args }), 45000, FROZEN);
    return res ? res.result : undefined;
  } catch (e) {
    if (e.message === FROZEN) throw new Error(FROZEN + (await unfreeze(tabId)));
    if (frameId) throw new Error(`That frame is gone (${e.message}). Call get_page_elements again.`);
    throw new Error(`Can't access this tab (${e.message}). Browser-internal pages and the add-ons store are off limits.`);
  }
}

export const AD_FRAME = /doubleclick|googlesyndication|adservice|amazon-adsystem|adnxs|criteo|taboola|outbrain|recaptcha|hcaptcha|challenges\.cloudflare/i;
export const CHECK_FRAME = /recaptcha|hcaptcha|challenges\.cloudflare/i;

// Waits until a tab has loaded and its content has stopped changing (see settleDom), up to max ms.
// A navigation that starts meanwhile replaces the page under the script: then it waits for the new
// one. Returns true if the page went quiet in time.
export async function settle(tabId, quiet, max) {
  const end = Date.now() + max;
  for (let i = 0; i < 3 && Date.now() < end; i++) {
    const t = await chrome.tabs.get(tabId).catch(() => null);
    if (!t) return true;
    if (t.status === 'loading') await waitForTab(tabId, Math.max(500, end - Date.now()));
    const left = end - Date.now();
    if (left < 100) return false;
    try {
      const [r] = await withTimeout(chrome.scripting.executeScript({ target: { tabId }, func: settleDom, args: [quiet, left] }), left + 1500, 'settle');
      if (r?.result) return !!r.result.quiet;
    } catch {}
    await sleep(150);
  }
  return false;
}

// ---------------------------------------------------------------------------
// Tab helpers

export function isWebUrl(u) {
  return /^(https?|file):/i.test(u || '');
}

export function isInternalUrl(u) {
  return INTERNAL_URL.test(u || '');
}

export async function captureInternalTab(tab) {
  try {
    await chrome.tabs.update(tab.id, { active: true });
    if (tab.windowId != null) await chrome.windows.update(tab.windowId, { focused: true }).catch(() => {});
    await sleep(150);
    const dataUrl = await chrome.tabs.captureVisibleTab(tab.windowId, { format: 'jpeg', quality: 80 });
    const m = /^data:([^;]+);base64,(.+)$/.exec(dataUrl || '');
    if (!m) throw new Error('capture returned no image');
    return { mediaType: m[1], data: m[2] };
  } catch (e) {
    return { error: e.message || String(e) };
  }
}

export function normalizeUrl(u) {
  u = String(u || '').trim();
  if (!/^[a-z][a-z0-9+.-]*:/i.test(u)) u = 'https://' + u;
  const x = new URL(u);
  if (!['http:', 'https:'].includes(x.protocol)) throw new Error('Only http(s) URLs are allowed.');
  return guardUrl(x.href);
}

export function waitForTab(tabId, timeout = 20000) {
  return new Promise((resolve) => {
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      chrome.tabs.onUpdated.removeListener(listener);
      clearTimeout(timer);
      resolve();
    };
    const listener = (id, info) => {
      if (id === tabId && info.status === 'complete') finish();
    };
    const timer = setTimeout(finish, timeout);
    chrome.tabs.onUpdated.addListener(listener);
    chrome.tabs.get(tabId).then((t) => t.status === 'complete' && finish(), finish);
  });
}

export async function targetTab(tabId) {
  const tab = await findTab(tabId);
  guardUrl(tab.url);
  guardUrl(tab.pendingUrl);
  return tab;
}
async function findTab(tabId) {
  // Models that fill in every parameter send 0 (or -1) for "no tab": that's the current tab too.
  if (tabId != null && tabId !== '' && Number(tabId) > 0) {
    try {
      return await chrome.tabs.get(Number(tabId));
    } catch {
      throw new Error(`No tab with id ${tabId}. Use list_tabs to see open tabs.`);
    }
  }
  const [active] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
  // From Rold's own pages (the new tab chat, a routine running in the background) "this tab"
  // means the page the agent just opened, not the chat itself.
  const base = chrome.runtime?.getURL?.('');
  const own = !!base && !!active?.url?.startsWith(base);
  if (own && lastAgentTabId != null) {
    try { return await chrome.tabs.get(lastAgentTabId); } catch {}
  }
  // Otherwise the web page the user looked at last, not Rold's own page.
  if (own) {
    const recent = (await chrome.tabs.query({})).filter((t) => isWebUrl(t.url) && !unseenAgentTabs.has(t.id)).sort((a, b) => (b.lastAccessed || 0) - (a.lastAccessed || 0))[0];
    if (recent) return recent;
  }
  if (active) return active;
  const tabs = (await chrome.tabs.query({})).filter((t) => isWebUrl(t.url) && !unseenAgentTabs.has(t.id));
  tabs.sort((a, b) => (b.lastAccessed || 0) - (a.lastAccessed || 0));
  if (!tabs.length) throw new Error('There is no open web page tab.');
  return tabs[0];
}

export async function inject(tabId, func, args = []) {
  await guardTab(tabId);
  try {
    const [res] = await withTimeout(chrome.scripting.executeScript({ target: { tabId }, injectImmediately: true, func, args }), 45000, FROZEN);
    return res ? res.result : undefined;
  } catch (e) {
    if (e.message === FROZEN) throw new Error(FROZEN + (await unfreeze(tabId)));
    throw new Error(`Can't access this tab (${e.message}). Browser-internal pages and the add-ons store are off limits. Use browser_info for the installed build.`);
  }
}
export const hostOf = (u) => { try { return new URL(u).hostname.toLowerCase().replace(/^www\./, ''); } catch { return ''; } };

export const host = (u) => {
  try { return new URL(u).hostname.replace(/^www\./, ''); } catch { return u; }
};

// ---------------------------------------------------------------------------
// Sites the user told Rold never to read or act on (Settings > Privacy): "bank.com" also
// covers its subdomains. Every way into a page (scripts, frames, fetches, the debugger) checks it, and
// lists of tabs and pages leave them out.

let blockedSites = [];
export function setBlockedSites(list) {
  blockedSites = (Array.isArray(list) ? list : String(list || '').split(/[\s,]+/))
    .map((x) => String(x).trim().toLowerCase().replace(/^[a-z]+:\/\//, '').replace(/^\*\./, '').replace(/^www\./, '').replace(/[/:].*$/, '').replace(/\.+$/, ''))
    .map((x) => { try { return new URL(`https://${x}`).hostname; } catch { return x; } }) // "bañco.com" as addresses spell it
    .filter(Boolean);
}
// Blocked in another tab, or while a task runs: it counts from that moment.
chrome.storage?.onChanged?.addListener((changes, area) => {
  if (area === 'local' && changes.settings?.newValue) setBlockedSites(changes.settings.newValue.privacy?.blocked);
});
export function isBlockedUrl(u) {
  if (!blockedSites.length || !u) return false;
  let h;
  // The page's own address inside "view-source:…" or "blob:…", and "bank.com." with its final dot.
  try { h = new URL(String(u).replace(/^(?:(?:view-source|blob|filesystem):)+/i, '')).hostname.toLowerCase().replace(/\.+$/, ''); } catch { return false; }
  return blockedSites.some((x) => h === x || h.endsWith('.' + x));
}
export const blockedText = (u) => `The user blocked Rold from reading or acting on ${host(u)} (Settings > Privacy). Don't try to reach it another way (no other tool, URL, cache or service); tell the user.`;
export async function guardTab(tabId, frameId) {
  if (!blockedSites.length) return;
  const t = await chrome.tabs.get(tabId).catch(() => null);
  guardUrl(t?.url);
  guardUrl(t?.pendingUrl);
  if (!frameId) return;
  const [f] = await chrome.scripting.executeScript({ target: { tabId, frameIds: [frameId] }, func: () => location.href }).catch(() => []);
  guardUrl(f?.result);
}
export function guardUrl(u) {
  if (isBlockedUrl(u)) throw new Error(blockedText(u));
  return u;
}
// A tab in a list: nothing of a blocked one but its site.
export const tabText = (t) => {
  const url = t.url || t.pendingUrl || '';
  return isBlockedUrl(url) ? `(a site the user blocked Rold from: ${host(url)})` : `${t.title || ''} | ${url}`;
};
export const HIDDEN = '\n(Pages of sites the user blocked Rold from are not shown.)';

// Runs `func` in every frame of a tab except the top one. Hidden, tiny and ad frames are left out.
export async function inFrames(tabId, func, args) {
  await guardTab(tabId);
  let results;
  try {
    results = await withTimeout(chrome.scripting.executeScript({ target: { tabId, allFrames: true }, injectImmediately: true, func, args }), 15000, 'frames');
  } catch {
    return [];
  }
  return results
    .filter((r) => r.frameId !== 0 && r.result && !AD_FRAME.test(r.result.url || '') && !isBlockedUrl(r.result.url))
    .map((r) => ({ frameId: r.frameId, ...r.result }));
}

export const withTimeout = (p, ms, msg) => Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error(msg)), ms))]);

// Frames: Rold's scripts run in each one, whatever site it comes from. pointAt and focusAt go down
// into them, so a button or a password field inside one is seen for what it is.
async function framesOf(tabId) {
  const list = await withTimeout(chrome.scripting.executeScript({ target: { tabId, allFrames: true }, injectImmediately: true, func: framePath }), 5000, 'frames').catch(() => []);
  return list.filter((f) => f.result).map((f) => ({ frameId: f.frameId, ...f.result }));
}
export async function descend(tabId, func, args) {
  let at = { frameId: 0, path: '' };
  let frames = null;
  for (let depth = 0; depth < 8; depth++) {
    const info = await injectAt(tabId, at.frameId, func, args).catch(() => null);
    if (info?.frame === undefined) return info && { ...info, frameId: at.frameId };
    frames ||= await framesOf(tabId);
    const path = `${at.path ? at.path + '.' : ''}${info.frame}`;
    const next = (info.frame >= 0 && frames.find((f) => f.path === path)) || frames.find((f) => f.frameId && f.url === info.url);
    if (!next) return { tag: 'frame', label: '', frameId: -1 };
    if (isBlockedUrl(next.url)) throw new Error(blockedText(next.url));
    at = next;
    if (args.length) args = [info.x, info.y];
  }
  return null;
}

// The frames a person sees in the page, for looking for a form in them. Not the hidden ones (trackers, ads
// waiting): what the user asked to fill in must not end up there.
export async function frameIds(tabId) {
  const out = [];
  for (const f of await framesOf(tabId)) {
    if (!f.frameId || isBlockedUrl(f.url) || out.length >= 8) continue;
    const size = await injectAt(tabId, f.frameId, () => [innerWidth, innerHeight]).catch(() => null);
    if (!size || size[0] < 60 || size[1] < 30) continue;
    const end = await fromFrame(tabId, f.frameId, { x: size[0], y: size[1] }).catch(() => null);
    if (end && end.x > 0 && end.y > 0) out.push(f.frameId);
  }
  return out;
}

// A point of a frame, in the coordinates of the whole page.
export async function fromFrame(tabId, frameId, p) {
  if (!frameId) return p;
  const frames = await framesOf(tabId);
  const me = frames.find((f) => f.frameId === frameId);
  if (!me) return null;
  const steps = me.path.split('.').map(Number);
  for (let i = steps.length - 1, url = me.url; i >= 0; i--) {
    const parent = frames.find((f) => f.path === steps.slice(0, i).join('.'));
    const b = parent && await injectAt(tabId, parent.frameId, frameBox, [steps[i], url]).catch(() => null);
    if (!b) return null;
    p = { x: b.x + p.x * b.kx, y: b.y + p.y * b.ky };
    url = parent.url;
  }
  return p;
}
