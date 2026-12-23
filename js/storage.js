// Settings + chat persistence (chrome.storage.local — never synced).

export const PROVIDERS = {
  opencodecli: {
    label: 'OpenCode CLI',
    plan: 'free API key',
    vendor: 'OpenCode',
    cli: 'opencode', // the opencode command on this computer, through Rold's native host
    color: '#8b8b8b',
  },
  opencodego: {
    label: 'OpenCode Go',
    plan: 'subscription',
    vendor: 'OpenCode Go',
    keyHint: 'Go API key',
    color: '#e8b04b',
  },
  chatgpt: {
    label: 'ChatGPT',
    plan: 'subscription',
    vendor: 'OpenAI',
    oauth: true, // signs in with a ChatGPT account instead of an API key
    color: '#10a37f',
  },
  codexcli: {
    label: 'Codex',
    plan: 'subscription',
    vendor: 'OpenAI',
    cli: 'codex', // the codex command on this computer, through Rold's native host
    color: '#10a37f',
  },
  claudecli: {
    label: 'Claude Code',
    plan: 'subscription',
    vendor: 'Anthropic',
    cli: 'claude', // the claude command on this computer, through Rold's native host
    color: '#d97757',
  },
};

// OpenCode Zen with a key in Rold (before 1.0.2) still works for chats that use it, but is no
// longer offered: OpenCode CLI replaces it.
const RETIRED = { opencode: 'opencodecli' };

const DEFAULTS = {
  provider: 'opencodecli',
  providers: {
    opencode: { apiKey: '', model: '', models: [], apis: {} },
    opencodego: { apiKey: '', model: '', models: [], apis: {} },
    chatgpt: { oauth: null, model: '', models: [] },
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
  memory: { enabled: true, history: false, reads: true }, // enabled = Rold saves facts on its own; reads = keep a log of pages read
  instructions: '', // how the user wants Rold to answer and work, used in every chat
  privacy: { blocked: [] }, // blocked: hosts Rold never reads
  extras: { bookmarks: false, sessions: false }, // optional browser permissions the user turned on
  theme: 'system',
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
  if (RETIRED[s.provider]) s.provider = RETIRED[s.provider];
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
  // A sign-in may have been refreshed by another page (a routine, another tab) since this
  // copy was loaded. Refresh tokens are single use, so never write an older login over a newer one.
  try {
    const { settings: stored } = await chrome.storage.local.get('settings');
    for (const [key, p] of Object.entries(PROVIDERS)) {
      if (!p.oauth) continue;
      const mine = settings.providers?.[key]?.oauth;
      const theirs = stored?.providers?.[key]?.oauth;
      if (mine && theirs && (theirs.expires || 0) > (mine.expires || 0)) settings.providers[key].oauth = theirs;
    }
  } catch {}
  await chrome.storage.local.set({ settings });
}

export function hasCredentials(cfg) {
  return !!(cfg?.apiKey || cfg?.oauth?.access || cfg?.connected);
}

export function isConfigured(settings, key = settings.provider) {
  const p = settings.providers[key];
  if (!p) return false;
  return !!(hasCredentials(p) && p.model);
}

// ---- chats ----
const MAX_CHATS = 200;

// All chats live under one key that several pages write (Rold tabs, routines). Writes take
// turns, so one page never saves over a chat another page saved a moment before.
function chatsLock(fn) {
  return globalThis.navigator?.locks ? navigator.locks.request('rold-chats', fn) : fn();
}

export async function getChats() {
  const { chats } = await chrome.storage.local.get('chats');
  return chats || {};
}

export function saveChat(chat) {
  return chatsLock(async () => {
    const chats = await getChats();
    chats[chat.id] = chat;
    const ids = Object.keys(chats).sort((a, b) => (chats[b].updated || 0) - (chats[a].updated || 0));
    for (const id of ids.slice(MAX_CHATS)) delete chats[id];
    await chrome.storage.local.set({ chats });
  });
}

export async function deleteChat(id) {
  await chatsLock(async () => {
    const chats = await getChats();
    delete chats[id];
    await chrome.storage.local.set({ chats });
  });
  // A chat's routines go with it.
  const routines = await getRoutines();
  const left = Object.fromEntries(Object.entries(routines).filter(([, r]) => r.chatId !== id));
  if (Object.keys(left).length !== Object.keys(routines).length) await chrome.storage.local.set({ routines: left });
}

export async function clearChats() {
  await chatsLock(() => chrome.storage.local.set({ chats: {} }));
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
