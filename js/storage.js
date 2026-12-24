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
    claudecli: { connected: false, model: '', models: [], mode: 'default', folder: '' },
    opencodecli: { connected: false, model: '', models: [], mode: 'default', folder: '' },
    codexcli: { connected: false, model: '', models: [], mode: 'default', folder: '' },
  },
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
  if (!PROVIDERS[s.provider]) s.provider = 'opencodecli';
  if (cleaned) {
    try { await chrome.storage.local.set({ settings: s }); } catch {}
  }
  // Older versions had two toggles instead of permission levels.
  if (!settings?.permission) s.permission = settings?.browserControl === false ? 'read' : settings?.confirmActions === false ? 'full' : 'guard';
  delete s.browserControl;
  delete s.confirmActions;
  return s;
}

export async function saveSettings(settings) {
  await chrome.storage.local.set({ settings });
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

function chatsLock(fn) {
  return globalThis.navigator?.locks ? navigator.locks.request('rold-chats', fn) : fn();
}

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

export async function getChats() {
  let all = await chrome.storage.local.get(null);
  if (all.chats) {
    await splitChats();
    all = await chrome.storage.local.get(null);
  }
  return onlyChats(all);
}

export function saveChat(chat) {
  return chrome.storage.local.set({ [chatKey(chat.id)]: chat });
}

export function saveChats(list) {
  return chrome.storage.local.set(Object.fromEntries(list.map((c) => [chatKey(c.id), c])));
}

export async function deleteChat(id) {
  await chrome.storage.local.remove(chatKey(id));
  // A chat's routines go with it.
  const routines = await getRoutines();
  const left = Object.fromEntries(Object.entries(routines).filter(([, r]) => r.chatId !== id));
  if (Object.keys(left).length !== Object.keys(routines).length) await chrome.storage.local.set({ routines: left });
}

export async function clearChats() {
  await chrome.storage.local.remove([...Object.keys(await getChats()).map(chatKey), 'chats']);
  const routines = await getRoutines();
  await chrome.storage.local.set({ routines: Object.fromEntries(Object.entries(routines).filter(([, r]) => !r.chatId)) });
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

export async function saveRoutine(r) {
  const all = await getRoutines();
  all[r.id] = r;
  await chrome.storage.local.set({ routines: all });
}

export async function deleteRoutine(id) {
  const all = await getRoutines();
  delete all[id];
  await chrome.storage.local.set({ routines: all });
}

// ---- past reads: pages the agent read, so it can find them again later (memory on only) ----
const MAX_READS = 300;

export async function getReads() {
  const { reads } = await chrome.storage.local.get('reads');
  return Array.isArray(reads) ? reads : [];
}

// Parallel page reads share the same log, including reads from different extension tabs.
const withReadsLock = (write) => globalThis.navigator?.locks
  ? navigator.locks.request('rold-past-reads', write)
  : write();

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
