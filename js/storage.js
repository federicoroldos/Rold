// Settings + chat persistence (chrome.storage.local — never synced).

// Rold runs on the coding agent CLIs on this computer, each with its own sign-in and plan. It
// reaches them through its bridge (native/host.mjs) and holds no keys or accounts of its own.
export const PROVIDERS = {
  opencodecli: { label: 'OpenCode CLI', plan: 'free models, balance or OpenCode Go', cli: 'opencode' },
  codexcli: { label: 'Codex', plan: 'subscription', cli: 'codex' },
  claudecli: { label: 'Claude Code', plan: 'subscription', cli: 'claude' },
};

// Accounts connected in Rold itself, before 1.4.0: the CLI that replaces each one, and the name
// its models have there.
const RETIRED = {
  opencode: { to: 'opencodecli', model: (m) => `opencode/${m}` },
  opencodego: { to: 'opencodecli', model: (m) => `opencode-go/${m}` },
  chatgpt: { to: 'codexcli', model: (m) => m },
};
// Moves the choices made with those accounts to their CLI, and deletes their keys and sign-ins.
function retireAccounts(s) {
  let changed = false;
  for (const [key, { to, model }] of Object.entries(RETIRED)) {
    const old = s.providers[key];
    const next = s.providers[to];
    if (s.provider === key) {
      s.provider = to;
      if (old?.model && !next.model) {
        next.model = model(old.model);
        const effort = s.effortByModel[`${key}:${old.model}`];
        if (effort) s.effortByModel[`${to}:${next.model}`] = effort;
      }
      changed = true;
    }
    if (old) { delete s.providers[key]; changed = true; }
  }
  return changed;
}

const DEFAULTS = {
  provider: 'opencodecli',
  providers: {
    // mode: 'default' (browser only) | 'files' (adds Claude Code's files and terminal tools)
    claudecli: { connected: false, model: '', models: [], mode: 'default' },
    opencodecli: { connected: false, model: '', models: [], mode: 'default' },
    codexcli: { connected: false, model: '', models: [], mode: 'default' },
  },
  folder: '', // where Files and terminal works; empty = Documents\Rold
  effortByModel: {},
  bridge: false, // Rold's CLI bridge answered once: the setup command is no longer shown
  bridgeHost: 0, // which bridge answered last (its HOST_VERSION)
  bridgeSkipped: 0, // the bridge whose update notice was closed over the message box
  updateSkipped: '', // the same for a Rold version
  computerUse: true, // screenshots + real mouse/keyboard input through the debugger
  permission: 'guard', // 'read' | 'guard' | 'full'
  sound: true, // a chime when an answer is finished
  followUp: 'steer', // messages sent while the agent works: 'steer' | 'queue'
  memory: { enabled: true, history: false, reads: true, chats: true }, // enabled = Rold saves facts on its own; reads = keep a log of pages read; chats = it can look in earlier chats
  instructions: '', // how the user wants Rold to answer and work, used in every chat
  privacy: { blocked: [] }, // blocked: hosts Rold never reads
  extras: { bookmarks: false, sessions: false }, // optional browser permissions the user turned on
  theme: 'system',
  focusChat: true, // a new tab starts with the cursor in the message box; false = in the address bar (js/focus.js)
};

function merge(base, over) {
  if (Array.isArray(base)) return Array.isArray(over) ? over : base;
  if (base && typeof base === 'object') {
    const out = { ...base };
    for (const k of Object.keys(over || {})) out[k] = k in base ? merge(base[k], over[k]) : over[k];
    return out;
  }
  return over === undefined ? base : over;
}

export async function getSettings() {
  const { settings } = await chrome.storage.local.get('settings');
  const s = merge(DEFAULTS, settings || {});
  let cleaned = false;
  for (const key of ['custom', 'anthropic', 'openai']) {
    if (!s.providers[key]) continue;
    delete s.providers[key]; // removed providers
    cleaned = true;
  }
  if (retireAccounts(s)) cleaned = true;
  // Until 1.5.1 each CLI had its own folder: the one in use stays.
  for (const c of [s.providers[s.provider], ...Object.values(s.providers)]) {
    if (!c || !('folder' in c)) continue;
    s.folder ||= c.folder || '';
    delete c.folder;
    cleaned = true;
  }
  if (!PROVIDERS[s.provider]) s.provider = 'opencodecli';
  if (cleaned) {
    try { await chrome.storage.local.set({ settings: s }); } catch {}
  }
  // Older versions had two toggles instead of permission levels.
  if (!settings?.permission) s.permission = settings?.browserControl === false ? 'read' : settings?.confirmActions === false ? 'full' : 'guard';
  delete s.browserControl;
  delete s.confirmActions;
  known.set(s, structuredClone(s));
  return s;
}

// Several Rold tabs keep the settings in memory at once. Each saves only what it changed since it last
// read them: saving them whole put back old values (a blocked site added in another tab was lost).
const known = new WeakMap(); // settings object -> what it was when read or last saved
const isObj = (x) => !!x && typeof x === 'object' && !Array.isArray(x);
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
// Makes in `target` the changes that go from `from` to `to`; says if there were any.
function patch(target, from, to) {
  let changed = false;
  for (const k of new Set([...Object.keys(from), ...Object.keys(to)])) {
    if (same(from[k], to[k])) continue;
    changed = true;
    if (!(k in to)) delete target[k];
    else if (isObj(from[k]) && isObj(to[k]) && isObj(target[k])) patch(target[k], from[k], to[k]);
    else target[k] = structuredClone(to[k]);
  }
  return changed;
}
// One at a time, across every Rold page.
const inTurn = (fn) => (globalThis.navigator?.locks ? navigator.locks.request('rold-settings', fn) : fn());

export function saveSettings(settings) {
  const before = known.get(settings);
  const now = structuredClone(settings);
  known.set(settings, now);
  return inTurn(async () => {
    let next = now;
    if (before) { next = await getSettings(); patch(next, before, now); }
    await chrome.storage.local.set({ settings: next });
  });
}

// Brings what other Rold pages saved into a settings object in use, leaving its unsaved changes.
// Says if there was anything new.
export function syncSettings(settings) {
  return inTurn(async () => {
    const stored = await getSettings();
    const changed = patch(settings, known.get(settings) || settings, stored);
    known.set(settings, stored);
    return changed;
  });
}

export function hasCredentials(cfg) {
  return !!cfg?.connected;
}

export function isConfigured(settings, key = settings.provider) {
  const p = settings.providers[key];
  if (!p) return false;
  return !!(hasCredentials(p) && p.model);
}

// ---- chats ----
// Each chat has its own key, so saving one (once a second while it is being answered) writes only that
// one, however many there are. None is ever deleted to make room.
const CHAT = 'chat:';
export const chatKey = (id) => CHAT + id;
export const chatId = (key) => (key.startsWith(CHAT) ? key.slice(CHAT.length) : '');

// One at a time across Rold's pages and its background: read, change, save.
export const withLock = (name, fn) => (globalThis.navigator?.locks ? navigator.locks.request(name, fn) : fn());
const chatsLock = (fn) => withLock('rold-chats', fn);

const onlyChats = (all) => Object.fromEntries(Object.entries(all || {}).filter(([k, c]) => chatId(k) && c).map(([k, c]) => [chatId(k), c]));

// Until 1.4.7 all chats were in one key, "chats". The old key goes only once every chat is in its own.
async function splitChats() {
  await chatsLock(async () => {
    const all = await chrome.storage.local.get(null);
    if (!all.chats) return;
    const here = onlyChats(all);
    const move = Object.entries(all.chats).filter(([id, c]) => c && !((here[id]?.updated || 0) >= (c.updated || 0) && here[id]));
    if (move.length) await chrome.storage.local.set(Object.fromEntries(move.map(([id, c]) => [chatKey(id), c])));
    await chrome.storage.local.remove('chats');
  });
}

// Pictures (screenshots, attached images) are most of what the chats weigh, so each is saved apart and its chat
// holds its key: reading every chat, or saving one as it goes, doesn't touch them. loadPictures brings back
// those of a chat about to be shown.
const PICTURE = 'pic:';
const isPicture = (s) => typeof s === 'string' && s.startsWith('data:image/');
const isPictureKey = (s) => typeof s === 'string' && s.startsWith(PICTURE);
const keyOfPicture = new Map(); // picture -> its key, and the other way round, for the ones this page has seen
const pictureOfKey = new Map();
const savedPictures = new Map(); // chat id -> the keys its last save here had

// The chat with `change` applied to each of its pictures (undefined drops it).
function mapPictures(chat, change) {
  return { ...chat, messages: (chat.messages || []).map((m) => {
    const images = m.images?.map(change).filter(Boolean);
    const files = m.files?.map((f) => (f.src ? { ...f, src: change(f.src) } : f));
    return m.images || m.files ? { ...m, ...(images ? { images } : {}), ...(files ? { files } : {}) } : m;
  }) };
}
function pictureKeys(chat) {
  const keys = [];
  mapPictures(chat || {}, (s) => { if (isPictureKey(s)) keys.push(s); return s; });
  return keys;
}
// What to store for a chat: itself with keys for pictures, and the pictures not stored yet.
function toStore(chat) {
  const items = {};
  const light = mapPictures(chat, (s) => {
    if (!isPicture(s)) return s;
    let key = keyOfPicture.get(s);
    if (!key?.startsWith(`${PICTURE}${chat.id}:`)) {
      key = `${PICTURE}${chat.id}:${crypto.randomUUID().slice(0, 13)}`;
      keyOfPicture.set(s, key);
      pictureOfKey.set(key, s);
      items[key] = s;
    }
    return key;
  });
  return { ...items, [chatKey(chat.id)]: light };
}

// Fills in the pictures of a chat, in place. True when there was any to fill in.
export async function loadPictures(chat) {
  const keys = pictureKeys(chat);
  if (!keys.length) return false;
  const missing = keys.filter((k) => !pictureOfKey.has(k));
  for (const [k, s] of Object.entries(missing.length ? await chrome.storage.local.get(missing) : {})) {
    pictureOfKey.set(k, s);
    keyOfPicture.set(s, k);
  }
  // In the messages themselves: a task may be writing in one of them. A picture that is gone stays as its key, which nothing shows.
  const fill = (s) => pictureOfKey.get(s) || s;
  for (const m of chat.messages) {
    if (m.images) m.images = m.images.map(fill);
    for (const f of m.files || []) if (f.src) f.src = fill(f.src);
  }
  return true;
}

// The stored keys. Asking for them alone is much quicker than reading everything; older browsers can't.
async function storedKeys() {
  const area = chrome.storage.local;
  return typeof area.getKeys === 'function' ? area.getKeys() : Object.keys(await area.get(null));
}

export async function getChats() {
  let keys = await storedKeys();
  if (keys.includes('chats')) {
    await splitChats();
    keys = await storedKeys();
  }
  const chats = onlyChats(await chrome.storage.local.get(keys.filter(chatId)));
  if (!keys.includes('picturesApart')) await splitPictures(chats);
  return chats;
}

// Until 1.5.1 the pictures were inside each chat: they are moved out once, a few chats at a time.
async function splitPictures(chats) {
  await chatsLock(async () => {
    if ((await chrome.storage.local.get('picturesApart')).picturesApart) return;
    for (const c of Object.values(chats)) {
      let has = false;
      mapPictures(c, (s) => { has ||= isPicture(s); return s; });
      if (has && c.messages.at(-1)?.status !== 'running') await saveChat(c); // a running one moves with its next save
    }
    await chrome.storage.local.set({ picturesApart: true });
  });
}

export async function getChat(id) {
  return (await chrome.storage.local.get(chatKey(id)))[chatKey(id)] || null;
}

export async function saveChat(chat) {
  const items = toStore(chat);
  await chrome.storage.local.set(items);
  // An answer keeps only its last pictures: the ones it dropped go.
  const now = pictureKeys(items[chatKey(chat.id)]);
  const gone = (savedPictures.get(chat.id) || []).filter((k) => !now.includes(k));
  savedPictures.set(chat.id, now);
  if (gone.length) await chrome.storage.local.remove(gone);
}

export async function saveChats(list) {
  for (const c of list) await saveChat(c);
}

export async function deleteChat(id) {
  await chrome.storage.local.remove([chatKey(id), ...pictureKeys(await getChat(id))]);
  // A chat's routines go with it.
  await dropRoutines((r) => r.chatId === id);
}

export async function clearChats() {
  await chrome.storage.local.remove((await storedKeys()).filter((k) => chatId(k) || isPictureKey(k) || k === 'chats'));
  await dropRoutines((r) => !!r.chatId);
  await clearReads(); // the pages read in them
}

// ---- memory (stays on this device) ----
export async function getMemories() {
  const { memories } = await chrome.storage.local.get('memories');
  let list = Array.isArray(memories) ? memories : [];
  // Task notes (kind "episodic") were dropped in 0.11.2: clear any left from before.
  const kept = list.filter((m) => m.kind !== 'episodic');
  if (kept.length !== list.length) {
    list = kept;
    await chrome.storage.local.set({ memories: list });
  }
  return list;
}

export async function saveMemories(list) {
  await chrome.storage.local.set({ memories: list });
}

// ---- routines ----
export async function getRoutines() {
  const { routines } = await chrome.storage.local.get('routines');
  return routines || {};
}

// All the routines are saved together, so a change reads them again first and nobody else changes them
// meanwhile: two that ran at the same minute used to undo each other's. `change` gets the routines and
// edits them in place; false means nothing changed.
export function changeRoutines(change) {
  return withLock('rold-routines', async () => {
    const all = await getRoutines();
    const out = await change(all);
    if (out !== false) await chrome.storage.local.set({ routines: all });
    return out;
  });
}
const dropRoutines = (which) => changeRoutines((all) => {
  const gone = Object.keys(all).filter((id) => which(all[id]));
  if (!gone.length) return false;
  for (const id of gone) delete all[id];
});
export const saveRoutine = (r) => changeRoutines((all) => { all[r.id] = r; });
export const deleteRoutine = (id) => changeRoutines((all) => { delete all[id]; });

// Which routines are running now (id -> when it started). Only inside changeRoutines.
export async function setRoutineRun(id, started) {
  const { routineRuns = {} } = await chrome.storage.session.get('routineRuns');
  if (started) routineRuns[id] = started; else delete routineRuns[id];
  await chrome.storage.session.set({ routineRuns });
}

// ---- past reads: pages the agent read, so it can find them again later (memory on only) ----
const MAX_READS = 300;

export async function getReads() {
  const { reads } = await chrome.storage.local.get('reads');
  return Array.isArray(reads) ? reads : [];
}

// Parallel page reads share the same log, including reads from different extension tabs.
const withReadsLock = (write) => withLock('rold-past-reads', write);

export async function addRead({ url, title, text }) {
  if (!url || !/^https?:/.test(url)) return;
  await withReadsLock(async () => {
    const list = (await getReads()).filter((r) => r.url !== url);
    list.push({ url, title: String(title || '').slice(0, 200), excerpt: String(text || '').replace(/\s+/g, ' ').slice(0, 600), ts: Date.now() });
    await chrome.storage.local.set({ reads: list.slice(-MAX_READS) });
  });
}

export async function clearReads() {
  await withReadsLock(() => chrome.storage.local.set({ reads: [] }));
}
