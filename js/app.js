import {
  PROVIDERS, getSettings, saveSettings, syncSettings, isConfigured, hasCredentials, getChats, saveChat, saveChats, loadPictures, chatId, deleteChat, clearChats,
  getMemories, saveMemories, getRoutines, saveRoutine, deleteRoutine, clearReads,
} from './storage.js';
import { renderMarkdown, esc } from './markdown.js';
import { runAgent, listModels, effortOptions, pickEffort, effortKey, chosenEffort, buildHistory, userPrompt, CLI_NAMES, BRIDGE, bridgeCmd, bridgeOutdated, bridgeSelfUpdates, bridgeVersion, updateBridge, bridgePicksFolder, pickFolder, nativeRuntime, modelName, warmAgent, generateTitle } from './agent.js';
import { clearPoint } from './page.js';
import { setBlockedSites } from './tabs.js';
import { DAYS, normalizeSchedule, nextRunTime, describeSchedule } from './routines.js';
import { SHARE_DEFAULTS, shareInventory, shareFileName, buildShareHTML, orderSources } from './share.js';
import { BROWSER, CAN_RUN_VISUALS, HAS_FAVICONS, HAS_DEBUGGER } from './compat.js';
import { chime } from './chime.js';
import { checkForUpdate, installIntoFolder, downloadUpdate, afterUpdate, installMode, UpdateBlocked } from './update.js';
import { NEWS } from './news.js';
import { exportFile, readExport, toAdd, factsToAdd } from './chats.js';

const $ = (sel, el = document) => el.querySelector(sel);
const $$ = (sel, el = document) => [...el.querySelectorAll(sel)];
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);

// ---------------------------------------------------------------------------
// Icons (inline SVG, stroke = currentColor)

const ic = (d, extra = '') =>
  `<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" ${extra}>${d}</svg>`;
const ICONS = {
  search: ic('<circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/>'),
  chats: ic('<circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/>'),
  read: ic('<path d="M4 5a2 2 0 0 1 2-2h9l5 5v11a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2z"/><path d="M14 3v5h5M8 13h8M8 17h5"/>'),
  tab: ic('<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M3 9h18M8 4v5"/>'),
  screen: ic('<path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>'),
  click: ic('<path d="m9 9 5 12 1.8-5.2L21 14z"/><path d="M7.2 2.2 8 5.1M5.1 8 2.2 7.2M14 4.1 12 6.2M6.2 12l-2.1 2"/>'),
  type: ic('<rect x="2" y="6" width="20" height="12" rx="2"/><path d="M6 10h.01M10 10h.01M14 10h.01M18 10h.01M7 14h10"/>'),
  think: ic('<path d="M12 3a6 6 0 0 0-3.5 10.9V17h7v-3.1A6 6 0 0 0 12 3zM9.5 21h5"/>'),
  plus: ic('<path d="M12 5v14M5 12h14"/>'),
  send: ic('<path d="M12 19V5M5 12l7-7 7 7"/>', 'stroke-width="2.2"'),
  stop: '<svg viewBox="0 0 24 24" width="14" height="14"><rect x="6" y="6" width="12" height="12" rx="2" fill="currentColor"/></svg>',
  sidebar: ic('<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M9 4v16"/>'),
  trash: ic('<path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3"/>'),
  copy: ic('<rect x="9" y="9" width="12" height="12" rx="2"/><path d="M5 15V5a2 2 0 0 1 2-2h10"/>'),
  retry: ic('<path d="M3 12a9 9 0 1 0 3-6.7L3 8"/><path d="M3 3v5h5"/>'),
  check: ic('<path d="m5 12 5 5 9-10"/>'),
  x: ic('<path d="M6 6l12 12M18 6 6 18"/>'),
  chevron: ic('<path d="m6 9 6 6 6-6"/>'),
  prev: ic('<path d="m15 6-6 6 6 6"/>'),
  next: ic('<path d="m9 6 6 6-6 6"/>'),
  plug: ic('<path d="M9 3v5M15 3v5M6 8h12v3a6 6 0 0 1-12 0zM12 17v4"/>'),
  gauge: ic('<path d="M4.5 18.5a9 9 0 1 1 15 0"/><path d="m12 14 4-5"/><circle cx="12" cy="14" r="1.2"/>'),
  page: ic('<path d="M4 5a2 2 0 0 1 2-2h9l5 5v11a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2z"/><path d="M14 3v5h5"/>'),
  key: ic('<circle cx="7.5" cy="15.5" r="4.5"/><path d="m10.7 12.3 8.8-8.8M16 7l3 3M18.5 4.5l2 2"/>'),
  pause: ic('<path d="M9 5v14M15 5v14"/>', 'stroke-width="2.4"'),
  play: ic('<path d="M7 5v14l11-7z"/>'),
  shield: ic('<path d="M12 3 5 6v5c0 4.4 3 8.3 7 10 4-1.7 7-5.6 7-10V6z"/>'),
  approval: ic('<path d="M12 3 5 6v5c0 4.4 3 8.3 7 10 4-1.7 7-5.6 7-10V6z"/><path d="m9 12 2 2 4-4"/>'),
  steer: ic('<circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/>'),
  memory: ic('<path d="M9 4a3 3 0 0 0-3 3 3 3 0 0 0-2 5 3 3 0 0 0 2 5 3 3 0 0 0 6 1V5a2 2 0 0 0-3-1zM15 4a3 3 0 0 1 3 3 3 3 0 0 1 2 5 3 3 0 0 1-2 5 3 3 0 0 1-6 1"/>'),
  routine: ic('<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>'),
  wait: ic('<path d="M6 3h12M6 21h12M8 3v3.5c0 1.2.6 2.3 1.6 3L12 12l2.4-2.5c1-.7 1.6-1.8 1.6-3V3M8 21v-3.5c0-1.2.6-2.3 1.6-3L12 12l2.4 2.5c1 .7 1.6 1.8 1.6 3V21"/>'),
  sliders: ic('<path d="M4 7h10M18 7h2M4 17h4M12 17h8"/><circle cx="16" cy="7" r="2"/><circle cx="10" cy="17" r="2"/>'),
  chip: ic('<rect x="6" y="6" width="12" height="12" rx="2"/><path d="M9 2v4M15 2v4M9 18v4M15 18v4M2 9h4M2 15h4M18 9h4M18 15h4"/>'),
  compose: ic('<path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z"/>'),
  globe: ic('<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18"/>'),
  alert: ic('<circle cx="12" cy="12" r="9"/><path d="M12 7v6M12 16.5v.01"/>'),
  display: ic('<rect x="3" y="4" width="18" height="12" rx="2"/><path d="M8 20h8M12 16v4"/>'),
  data: ic('<ellipse cx="12" cy="6" rx="8" ry="3"/><path d="M4 6v12c0 1.7 3.6 3 8 3s8-1.3 8-3V6M4 12c0 1.7 3.6 3 8 3s8-1.3 8-3"/>'),
  spinner: ic('<path d="M12 3a9 9 0 1 0 9 9"/>', 'class="spin"'),
  code: ic('<path d="m8 8-4 4 4 4M16 8l4 4-4 4M13.5 5l-3 14"/>'),
  todo: ic('<path d="M9 6h11M9 12h11M9 18h11"/><path d="m3.5 6 1 1 2-2M3.5 12l1 1 2-2M3.5 18l1 1 2-2"/>'),
  ask: ic('<path d="M21 12a8 8 0 0 1-11.6 7.1L4 20l1-4.6A8 8 0 1 1 21 12z"/><path d="M10 10a2 2 0 1 1 2.6 1.9c-.4.2-.6.5-.6.9v.7M12 16h.01"/>'),
  delegate: ic('<circle cx="12" cy="6" r="2.5"/><circle cx="5" cy="18" r="2.5"/><circle cx="19" cy="18" r="2.5"/><path d="M12 8.5v3M12 11.5 6.5 16M12 11.5l5.5 4.5"/>'),
  file: ic('<path d="M12 4v11M7 10l5 5 5-5"/><path d="M5 20h14"/>'),
  attach: ic('<path d="m20 11.5-8.2 8.2a5 5 0 0 1-7.1-7.1l8.5-8.5a3.3 3.3 0 0 1 4.7 4.7l-8.5 8.5a1.7 1.7 0 0 1-2.4-2.4l7.8-7.8"/>'),
  image: ic('<rect x="3" y="4" width="18" height="16" rx="2"/><circle cx="9" cy="10" r="2"/><path d="m21 16-5-5-9 9"/>'),
  share: ic('<path d="M12 15V3M7.5 7.5 12 3l4.5 4.5"/><path d="M5 12v7a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-7"/>'),
};
ICONS.clock = ICONS.routine;

const PERMISSIONS = { read: 'Read only', guard: 'Ask before acting', full: 'Full access' };

// ---------------------------------------------------------------------------
// State

let settings;
let chats = {};
let chat = null; // current chat
// Every chat can have its own task running; tasks keep going while you look at other chats or tabs.
const runs = new Map(); // chatId → { controller, chat, idx, agentTabs, lastAgentFocus, paused, pauseReason, resume, steer, confirm, paint }
const queues = {}; // chatId → follow-ups waiting for that chat's task to finish
let controller = null; // the current chat's task (mirrors runs)
let run = null;
let queue = [];

function syncRun() {
  run = (chat && runs.get(chat.id)) || null;
  controller = run?.controller || null;
  queue = chat ? (queues[chat.id] ||= []) : [];
}

// A chat whose task runs in another Rold tab: that tab saves it as it goes, so it shows here live.
function runningElsewhere(c) {
  return !!c && !runs.has(c.id) && c.messages?.at(-1)?.status === 'running';
}

// Rold tabs tell each other about stops, follow-ups and deletions for the chats they run.
const tabsChannel = new BroadcastChannel('rold-tabs');

// ---------------------------------------------------------------------------
// Shell

const PLACEHOLDER = 'Ask anything, search the web, or enter a URL';
const SEARCH_PLACEHOLDER = "Search with your browser's search engine";
let inputMode = 'chat'; // 'chat' sends to the agent, 'search' hands the text to the browser's search engine

function shell() {
  $('#root').innerHTML = `
  <div class="app">
    <aside class="sidebar" id="sidebar">
      <div class="sb-head">
        <span class="brand">Rold<span class="brand-ver">v${esc(chrome.runtime.getManifest().version)}</span></span>
        <button class="icon-btn" id="collapseSidebar" title="Hide sidebar">${ICONS.sidebar}</button>
      </div>
      <nav class="sb-nav">
        <button class="row-btn strong" id="newChat">${ICONS.compose}<span>New chat</span></button>
        <button class="row-btn" id="openRoutines">${ICONS.routine}<span>Routines</span></button>
      </nav>
      <label class="sb-search">${ICONS.search}<input id="chatSearch" type="search" placeholder="Search chats" autocomplete="off" spellcheck="false" aria-label="Search chats"></label>
      <div class="chat-list" id="chatList"></div>
      <button class="row-btn" id="openSettings">${ICONS.sliders}<span>Settings</span></button>
    </aside>
    <div class="scrim" id="scrim"></div>
    <main class="main is-empty" id="main">
      <header class="topbar">
        <button class="icon-btn" id="showSidebar" title="Chats">${ICONS.sidebar}</button>
        <div class="topbar-title"><button type="button" class="title-btn" id="topTitle"></button></div>
        <button class="icon-btn" id="shareChat" title="Share chat" hidden>${ICONS.share}</button>
      </header>
      <div class="sheet">
      <div class="scroller" id="scroller">
        <section class="hero" id="hero">
          <h1 class="greeting" id="greeting"></h1>
        </section>
        <div class="thread" id="thread"></div>
      </div>
      <div class="composer-wrap">
        <div class="up-note" id="notice" hidden></div>
        <form class="composer" id="composer">
          <div class="queue-row" id="queueRow"></div>
          <div class="attach-row" id="attachRow"></div>
          <textarea id="input" rows="1" placeholder="${PLACEHOLDER}" autocomplete="off"></textarea>
          <div class="composer-bar">
            <button type="button" class="icon-btn attach-btn" id="attachBtn" title="Attach files or images">${ICONS.attach}</button>
            <input type="file" id="fileInput" multiple hidden>
            <div class="tool-wrap">
              <button type="button" class="tool-btn" id="modelPill" title="Model"></button>
              <div class="popover model-menu" id="modelMenu" hidden></div>
            </div>
            <div class="tool-wrap">
              <button type="button" class="tool-btn" id="providerPill" title="Provider"></button>
              <div class="popover" id="providerMenu" hidden></div>
            </div>
            <div class="tool-wrap" id="effortWrap" hidden>
              <button type="button" class="tool-btn" id="effortPill"></button>
              <div class="popover effort-menu" id="effortMenu" hidden></div>
            </div>
            <div class="tool-wrap">
              <button type="button" class="tool-btn" id="permPill"></button>
              <div class="popover perm-menu" id="permMenu" hidden></div>
            </div>
            <div class="tool-wrap" id="ccModeWrap" hidden>
              <button type="button" class="tool-btn" id="ccModePill"></button>
              <div class="popover perm-menu" id="ccModeMenu" hidden></div>
            </div>
            <div class="bar-end">
            <div class="mode-switch" id="modeSwitch" role="radiogroup" aria-label="Send to" title="Switch with Tab">
              <span class="ms-thumb"></span>
              <button type="button" role="radio" aria-checked="true" data-im="chat">Chat</button>
              <button type="button" role="radio" aria-checked="false" data-im="search">Search</button>
            </div>
            <button type="button" class="icon-btn" id="pauseBtn" title="Pause and take over" hidden>${ICONS.pause}</button>
            <button type="submit" class="send-btn" id="sendBtn" title="Send (Enter)">${ICONS.send}</button>
            </div>
          </div>
        </form>
      </div>
      </div>
    </main>
    <div class="modal" id="settingsModal" hidden></div>
    <div class="modal" id="shareModal" hidden></div>
    <div class="modal" id="newsModal" hidden></div>
  </div>`;
}

// ---------------------------------------------------------------------------
// Helpers

// Browsers without a favicon service for extensions (Firefox) get a plain globe instead.
const GLOBE = 'data:image/svg+xml,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="#888" stroke-width="1.6"><circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c2.5 2.6 3.8 5.6 3.8 9s-1.3 6.4-3.8 9c-2.5-2.6-3.8-5.6-3.8-9S9.5 5.6 12 3z"/></svg>');
function favicon(url) {
  if (!HAS_FAVICONS) return GLOBE;
  return chrome.runtime.getURL(`/_favicon/?pageUrl=${encodeURIComponent(url)}&size=32`);
}
// For a site it was never in, the browser gives a white outline that can't be seen on a light page: that one
// gets the globe too.
const iconBytes = (src) => fetch(src).then((r) => r.arrayBuffer()).then((b) => String(new Uint8Array(b)));
let unknownIcon = null;
document.addEventListener('load', async (e) => {
  const img = e.target;
  if (!HAS_FAVICONS || !img.matches?.('.source img') || img.src === GLOBE) return;
  try {
    unknownIcon ||= iconBytes(favicon('https://rold.invalid/'));
    if (await iconBytes(img.src) === await unknownIcon) img.src = GLOBE;
  } catch {}
}, true);
function hostOf(u) {
  try { return new URL(u).hostname.replace(/^www\./, ''); } catch { return u; }
}
// The page always says which theme it shows (focus.js does, until the settings are read).
const systemDark = matchMedia('(prefers-color-scheme: dark)');
function applyTheme() {
  document.documentElement.dataset.theme = settings.theme !== 'system' ? settings.theme : systemDark.matches ? 'dark' : 'light';
}
systemDark.addEventListener('change', () => settings && applyTheme());
const isDark = () => document.documentElement.dataset.theme === 'dark';
function autosize() {
  const ta = $('#input');
  ta.style.height = 'auto';
  const full = ta.scrollHeight + ta.offsetHeight - ta.clientHeight; // include the underline
  ta.style.height = Math.min(full, 220) + 'px';
  ta.style.overflowY = full > 220 ? 'auto' : 'hidden';
}
function scrollToBottom(force = false) {
  const sc = $('#scroller');
  const near = sc.scrollHeight - sc.scrollTop - sc.clientHeight < 160;
  if (force || near) sc.scrollTop = sc.scrollHeight;
}
function toast(msg) {
  const t = document.createElement('div');
  t.className = 'toast';
  t.textContent = msg;
  document.body.appendChild(t);
  setTimeout(() => t.classList.add('show'), 10);
  setTimeout(() => { t.classList.remove('show'); setTimeout(() => t.remove(), 300); }, Math.max(2600, msg.length * 55)); // time to read it
}

// Greetings: a pool per time of day, plus a few for particular days. One is picked when the
// time of day changes (not on every tick), and never the same one twice in a row.
const GREETINGS = {
  night: [
    'Hello, night owl.',
    "The moon's up too.",
    'Just one more tab.',
    'Quiet hours, good company.',
    'Midnight snack for the mind?',
    "Can't sleep either?",
    'The late show.',
    'Soft lamp, big questions.',
    'Still up, still curious.',
    'The house is asleep.',
  ],
  early: [
    'Hello, early bird.',
    'You beat the sun.',
    'First light, first thought.',
    'The kettle is on.',
    'Before the world wakes up.',
    'Slippers and big ideas.',
    'Shh, everyone is asleep.',
    'A brand new day, still warm.',
  ],
  morning: [
    'Coffee and curiosity?',
    'Morning, sunshine.',
    'Fresh cup, fresh tab.',
    'Look who it is.',
    'Well, good morning.',
    'Stretch first, then questions.',
    'Second coffee?',
    'Toast and a good question.',
    'A good day to wonder.',
    "Oh good, you're here.",
  ],
  midday: [
    'Lunch and a little wander?',
    'Halfway there.',
    'Something good for lunch?',
    'Crumbs on the keyboard.',
    'A little midday mischief.',
    'Take the long lunch.',
    'Hello, sandwich hour.',
    'Sun is up, so are we.',
  ],
  afternoon: [
    'Back at it.',
    "The three o'clock wobble.",
    'Tea and a tangent?',
    'Afternoon, you.',
    'A biscuit might help.',
    'Good to see you again.',
    'Shall we wander?',
    'One small thing at a time.',
    "What's tickling your brain?",
    'Follow that thought.',
  ],
  evening: [
    'Golden hour thinking.',
    'Evening, you.',
    'Shoes off, tabs open.',
    'What a day, huh?',
    'Something simmering?',
    'Blanket and a rabbit hole?',
    'Dinner first, or curiosity?',
    'The cozy part of the day.',
    'Home stretch.',
    'Pull up a chair.',
  ],
  monday: [
    'Easy does it, Monday.',
    'Hello again, Monday.',
    'Monday, but gently.',
  ],
  friday: [
    'That Friday feeling.',
    'Nearly there, Friday friend.',
    'Friday, at last.',
  ],
  weekend: [
    'No alarms today.',
    'Weekend wandering.',
    'Slow days, good questions.',
    'Pajamas are fine here.',
  ],
};

function greetingPool(d = new Date()) {
  const h = d.getHours();
  const day = d.getDay(); // 0 Sunday … 6 Saturday
  const part = h < 5 || h >= 22 ? 'night' : h < 8 ? 'early' : h < 12 ? 'morning' : h < 14 ? 'midday' : h < 18 ? 'afternoon' : 'evening';
  const pool = [...GREETINGS[part]];
  if (day === 1 && (part === 'early' || part === 'morning')) pool.push(...GREETINGS.monday);
  if (day === 5 && (part === 'afternoon' || part === 'evening')) pool.push(...GREETINGS.friday);
  if ((day === 0 || day === 6) && part !== 'night') pool.push(...GREETINGS.weekend);
  return { slot: `${part}-${day}`, pool };
}

let greetingSlot = '';
function tickClock() {
  const { slot, pool } = greetingPool();
  if (slot === greetingSlot) return;
  greetingSlot = slot;
  let last = '';
  try { last = localStorage.getItem('rh-greeting') || ''; } catch {}
  const options = pool.length > 1 ? pool.filter((g) => g !== last) : pool;
  const text = options[Math.floor(Math.random() * options.length)];
  try { localStorage.setItem('rh-greeting', text); } catch {}
  $('#greeting').textContent = text;
}

// ---------------------------------------------------------------------------
// Sidebar / chats

let chatFilter = '';

function renderChatList() {
  const q = chatFilter.trim().toLowerCase();
  const list = Object.values(chats)
    .filter((c) => !q || (c.title || 'New chat').toLowerCase().includes(q))
    .sort((a, b) => b.updated - a.updated);
  const groups = {};
  const now = new Date();
  const startOfDay = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  for (const c of list) {
    const g = c.updated >= startOfDay ? 'Today' : c.updated >= startOfDay - 86400000 ? 'Yesterday' : c.updated >= startOfDay - 7 * 86400000 ? 'Last 7 days' : 'Older';
    (groups[g] ||= []).push(c);
  }
  $('#chatList').innerHTML = list.length
    ? Object.entries(groups)
        .map(([g, cs]) => `<div class="cl-group">${g}</div>` + cs
          .map((c) => `<div class="cl-item ${chat?.id === c.id ? 'active' : ''}" data-id="${c.id}">${chatBadge(c)}<span>${esc(c.title || 'New chat')}</span><button class="cl-del" data-del="${c.id}" title="Delete">${ICONS.trash}</button></div>`)
          .join(''))
        .join('')
    : `<div class="cl-empty">${q ? 'No chats match.' : 'Your chats will show up here.'}</div>`;
}

function chatBadge(c) {
  const r = runs.get(c.id);
  if (r?.confirm) return `<span class="cl-ic warn" title="Waiting for your approval">${ICONS.shield}</span>`;
  if (r) return `<span class="cl-ic" title="Working">${ICONS.spinner}</span>`;
  if (runningElsewhere(c)) return `<span class="cl-ic" title="Working in another Rold tab">${ICONS.spinner}</span>`;
  return c.routineId ? `<span class="cl-ic" title="Routine">${ICONS.routine}</span>` : '<span class="cl-ic"></span>';
}

function showChat(c) {
  chat = c;
  syncRun();
  renderThread();
  renderChatList();
  renderQueue();
  updateSendBtn();
  closeSidebarOverlay();
  showPictures(c);
}

// A chat's pictures are stored apart: they come in once it is on screen.
async function showPictures(c) {
  if (!c || !(await loadPictures(c)) || chat !== c) return;
  c.messages.forEach((m, i) => { if (m.images?.length || m.files?.some((f) => f.src)) rerenderMessage(i, true); });
}

function openChat(id) {
  showChat(chats[id] || null);
}

function newChat() {
  showChat(null);
  $('#input').focus();
}

function closeSidebarOverlay() {
  $('.app').classList.remove('sidebar-open');
}

// ---------------------------------------------------------------------------
// Thread rendering

function stepSummary(steps) {
  const n = (k) => steps.filter((s) => s.kind === k).length;
  const parts = [];
  const plural = (k, one, many) => (n(k) === 1 ? one : many.replace('#', n(k)));
  if (n('search')) parts.push(plural('search', 'Searched once', 'Searched # times'));
  // One step can read several pages together; one that failed read none.
  const pages = steps.filter((s) => s.kind === 'read')
    .reduce((sum, s) => sum + (s.status === 'error' ? 0 : Number(/^Read (\d+) of \d+ pages/.exec(s.detail || '')?.[1] ?? 1)), 0);
  if (pages) parts.push(pages === 1 ? 'read 1 page' : `read ${pages} pages`);
  const acts = n('tab') + n('click') + n('type') + n('wait') + n('screen') + n('code');
  if (acts) parts.push(`${acts} browser action${acts > 1 ? 's' : ''}`);
  const helpers = steps.filter((s) => s.kind === 'delegate').length;
  if (helpers) parts.push(helpers === 1 ? 'used helpers' : `used helpers ${helpers} times`);
  if (n('ask')) parts.push(plural('ask', 'asked you once', 'asked you # times'));
  if (n('file')) parts.push(plural('file', 'saved a file', 'saved # files'));
  if (n('chats')) parts.push('looked in your chats');
  if (n('memory')) parts.push('updated memory');
  if (n('routine')) parts.push('managed routines');
  const text = parts.join(', ') || `${steps.length} step${steps.length > 1 ? 's' : ''}`;
  return text[0].toUpperCase() + text.slice(1);
}

// "0:07" from the start of the answer; long runs read "12:04".
function clock(ms) {
  const s = Math.max(0, Math.round(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}
function duration(ms) {
  const s = Math.max(1, Math.round(ms / 1000));
  return s < 60 ? `${s}s` : `${Math.floor(s / 60)}m ${s % 60}s`;
}

// "4.2s" under 10 seconds, "37s" above.
const tookText = (ms) => (ms < 10000 ? `${(ms / 1000).toFixed(1)}s` : `${Math.round(ms / 1000)}s`);
function stepDetail(s) {
  const parts = [s.detail ? String(s.detail).slice(0, 200).replace(/\.$/, '') : '', s.took >= 100 ? tookText(s.took) : ''].filter(Boolean);
  return parts.length ? `<span class="step-detail">${esc(parts.join(' · '))}</span>` : '';
}

function renderSteps(m) {
  if (!m.steps?.length) return '';
  const running = m.status === 'running';
  const took = !running && m.doneAt && m.ts ? ` in ${duration(m.doneAt - m.ts)}` : '';
  return `<details class="activity ${running ? 'live' : ''}" ${running || m.showSteps ? 'open' : ''}>
    <summary>${ICONS.check}<span>${esc(stepSummary(m.steps) + took)}</span><span class="chev">${ICONS.chevron}</span></summary>
    <ol class="steps">${m.steps
      .map((s) => `<li class="step ${s.status} k-${s.kind}">
        <span class="step-ic">${s.status === 'running' ? ICONS.spinner : s.status === 'error' ? ICONS.x : ICONS[s.kind] || ICONS.think}</span>
        <span class="step-body"><span class="step-label">${esc(s.kind === 'think' ? s.label.slice(0, 400) : s.label)}</span>${stepDetail(s)}</span>
        ${s.at && m.ts ? `<span class="step-time">${clock(s.at - m.ts)}</span>` : ''}
      </li>`)
      .join('')}</ol>
  </details>`;
}

function renderSources(m) {
  if (!m.sources?.length) return '';
  const used = orderSources(m.sources, m.text);
  const shown = used.slice(0, 6);
  return `<div class="sources"><div class="sources-title">Sources</div>${shown
    .map((s) => `<a class="source" href="${esc(s.url)}" target="_blank" rel="noopener noreferrer" title="${esc(s.url)}">
      <img src="${esc(favicon(s.url))}" alt="" width="16" height="16"><span>${esc(s.title && s.title !== s.url ? s.title : hostOf(s.url))}</span></a>`)
    .join('')}${used.length > shown.length ? `<span class="source more">${used.length - shown.length} more</span>` : ''}</div>`;
}

function notice(icon, title, text, buttons = '', cls = '') {
  return `<div class="notice ${cls}">${icon}<div class="notice-text"><strong>${title}</strong>${text ? `<span>${esc(text)}</span>` : ''}</div>${buttons ? `<div class="notice-btns">${buttons}</div>` : ''}</div>`;
}

const isImageSrc = (s) => typeof s === 'string' && /^data:image\/(png|jpe?g|webp|gif);base64,/.test(s);

function fileChips(files, removable = false) {
  return (files || [])
    .map((f, i) => `<span class="file-chip" title="${esc(f.name)}">${f.image && isImageSrc(f.src) ? `<img src="${esc(f.src)}" alt="">` : ICONS.page}<span class="fc-name">${esc(f.name)}</span>${
      removable ? `<button type="button" class="x-btn" data-unattach="${i}" title="Remove">${ICONS.x}</button>` : ''
    }</span>`)
    .join('');
}

function renderTodos(m) {
  if (!m.todos?.length) return '';
  const done = m.todos.filter((t) => t.status === 'done').length;
  const mark = { done: ICONS.check, in_progress: ICONS.spinner, blocked: ICONS.x };
  return `<div class="todos"><div class="todos-head">${ICONS.todo}<span>Checklist</span><span class="todos-count">${done}/${m.todos.length}</span></div>
    <ul>${m.todos.map((t) => `<li class="todo t-${esc(t.status)}"><span class="todo-box">${mark[t.status] || ''}</span><span>${esc(t.text)}</span></li>`).join('')}</ul></div>`;
}

function renderShots(m) {
  const list = (m.images || []).filter(isImageSrc);
  if (!list.length) return '';
  return `<div class="shots">${list.map((src, i) => `<button type="button" class="shot" data-shot="${i}" title="Open full size"><img src="${esc(src)}" alt="Screenshot"></button>`).join('')}</div>`;
}

function askCard(q) {
  const opts = (q.options || []).map((o, i) => `<button type="button" class="btn ${i === 0 ? 'primary' : ''} small" data-ask-opt="${i}">${esc(o)}</button>`).join('');
  return `<div class="ask-card">${ICONS.ask}<div class="ask-body"><strong>${esc(q.question)}</strong>${opts ? `<div class="ask-opts">${opts}</div>` : ''}${
    q.allowText !== false ? `<div class="ask-input"><input class="ask-text" placeholder="Type an answer" value="${esc(q.draft || '')}" autocomplete="off"><button type="button" class="btn small" data-ask-send>Send</button></div>` : ''
  }<button type="button" class="btn link small ask-skip" data-ask-skip>Skip, use your judgment</button></div></div>`;
}

function messageHTML(m, idx) {
  if (m.role === 'user' && m.guide) return `<div class="msg guide-note" data-idx="${idx}">${ICONS.check}<span>${esc(m.guide)}</span></div>`;
  if (m.role === 'user') {
    const files = fileChips(m.files);
    return `<div class="msg user prompt" data-idx="${idx}">${files ? `<div class="msg-files">${files}</div>` : ''}${esc(m.text)}</div>`;
  }
  const paused = m.status === 'running' && run?.idx === idx && run.paused;
  const body = m.error
    ? notice(ICONS.alert, 'Something went wrong', m.error, '', 'err')
    : m.text
      ? `<div class="md">${renderMarkdown(m.text)}</div>`
      : m.status === 'running' && !m.steps?.length && !paused
        ? `<div class="working">${ICONS.spinner}<span>Working</span></div>`
        : '';
  const confirming = run?.idx === idx && run.confirm;
  const asking = run?.idx === idx && run.ask;
  return `<div class="msg assistant ${m.status === 'running' ? 'running' : ''}" data-idx="${idx}">
    <div class="msg-main">
      ${renderSteps(m)}
      ${renderTodos(m)}
      ${paused ? notice(ICONS.pause, 'Paused', run.pauseReason, `<button type="button" class="btn primary small act" data-act="resume">${ICONS.play}Resume</button>`) : ''}
      ${renderSources(m)}
      ${body}
      ${renderShots(m)}
      ${m.guide?.active ? `<div class="guide-bar"><span class="guide-dot"></span><span>Waiting for you: ${esc(m.guide.label || m.guide.name)}</span><button type="button" class="btn link small" data-act="stopguide">Stop guiding</button></div>` : ''}
      <div class="confirm-slot">${confirming ? notice(ICONS.shield, 'Approve this action?', run.confirm.text,
        '<button type="button" class="btn" data-v="0">Deny</button><button type="button" class="btn primary" data-v="1">Approve</button>', 'confirm-card') : ''}${asking ? askCard(run.ask) : ''}</div>
      ${m.status !== 'running' ? `<div class="msg-actions">
        ${m.text ? `<button class="act" data-act="copy" title="Copy">${ICONS.copy}</button>` : ''}
        <button class="act only-last" data-act="retry" title="Regenerate">${ICONS.retry}</button>
        <span class="meta" title="${esc([m.model, PROVIDERS[m.provider]?.label].filter(Boolean).join(' on '))}">${esc(modelName(m.model))}</span>
      </div>` : ''}
    </div>
  </div>`;
}

// The title at the top: a started chat's title is a button that turns into a text field.
function renderTopTitle() {
  const t = $('#topTitle');
  const editable = !!chat?.messages?.length;
  t.textContent = chat?.title || '';
  t.disabled = !editable;
  t.title = editable ? 'Rename chat' : '';
  t.hidden = !t.textContent;
  $('#shareChat').hidden = !editable;
}

function editTitle() {
  if (!chat?.messages?.length || $('.title-input')) return;
  const target = chat;
  const btn = $('#topTitle');
  const input = document.createElement('input');
  input.className = 'title-input';
  input.value = target.title || '';
  input.maxLength = 120;
  input.setAttribute('aria-label', 'Chat title');
  input.spellcheck = false;
  btn.hidden = true;
  btn.after(input);
  input.focus();
  input.select();
  let done = false;
  const finish = async (save) => {
    if (done) return;
    done = true;
    const text = input.value.trim().replace(/\s+/g, ' ');
    input.remove();
    if (save && text && text !== target.title) {
      target.title = text;
      await saveChat(target);
      chats[target.id] = target;
      renderChatList();
    }
    if (chat === target) renderTopTitle();
    else btn.hidden = !btn.textContent;
  };
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { e.preventDefault(); finish(true); }
    else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); finish(false); }
  });
  input.addEventListener('blur', () => finish(true));
}

// A new chat starts with its first message as its title; the model then names it in a few
// words while the task runs. A title the user changed in the meantime is kept.
async function nameChat(target, text) {
  const placeholder = target.title;
  let title = '';
  try { title = await generateTitle({ settings, text, signal: AbortSignal.timeout(60000) }); } catch {}
  if (!title || target.title !== placeholder || chats[target.id] !== target) return;
  target.title = title;
  renderChatList();
  await saveChat(target).catch(() => {});
  if (chat === target && !$('.title-input')) renderTopTitle();
}

function renderThread() {
  const msgs = chat?.messages || [];
  $('#main').classList.toggle('is-empty', !msgs.length);
  // Chat/Search only applies to a new chat; a started one always sends to the agent.
  if (msgs.length && inputMode === 'search') setInputMode('chat');
  $('#thread').innerHTML = msgs.map(messageHTML).join('');
  mountVisuals($('#thread'));
  renderTopTitle();
  scrollToBottom(true);
}

function rerenderMessage(idx, keepPlace = false) {
  const el = $(`.msg[data-idx="${idx}"]`);
  if (!el) return renderThread();
  const m = chat.messages[idx];
  const tmp = document.createElement('div');
  tmp.innerHTML = messageHTML(m, idx);
  const fresh = tmp.firstElementChild;
  const focused = document.activeElement?.matches?.('.ask-text') && el.contains(document.activeElement);
  el.replaceWith(fresh);
  mountVisuals(fresh);
  if (focused) $('.ask-text', fresh)?.focus();
  scrollToBottom(keepPlace && idx === chat.messages.length - 1);
}

// ```visual blocks render in a sandboxed page (visual.html) that has no extension access.
// Browsers without manifest sandbox pages (Firefox) draw them without scripts instead.
function visualTheme() {
  const cs = getComputedStyle(document.documentElement);
  const v = (n) => cs.getPropertyValue(n).trim();
  return {
    theme: { '--text': v('--text'), '--muted': v('--text-2'), '--accent': v('--accent'), '--accent-soft': v('--accent-soft'), '--line': v('--line'), '--bg': v('--raised') || v('--bg') },
    dark: isDark(),
    font: getComputedStyle(document.body).fontFamily,
  };
}

function mountVisuals(root) {
  $$('.visual-host:not([data-ready])', root).forEach((host) => {
    host.dataset.ready = '1';
    const src = $('.visual-src', host)?.value || '';
    const f = document.createElement('iframe');
    f.className = 'visual-frame';
    f.title = 'Visual';
    if (!CAN_RUN_VISUALS) {
      $('.visual-loading', host)?.remove();
      host.append(staticVisual(f, src));
      return;
    }
    f.setAttribute('sandbox', 'allow-scripts allow-popups');
    f.addEventListener('load', () => {
      const t = visualTheme();
      f.style.colorScheme = t.dark ? 'dark' : 'light'; // must match the frame's own scheme, or it paints an opaque background
      f.contentWindow?.postMessage({ type: 'rold-visual', html: src, ...t }, '*');
    });
    f.src = chrome.runtime.getURL('visual.html');
    $('.visual-loading', host)?.remove();
    host.append(f);
  });
}

// A visual drawn as plain HTML and SVG: no scripts may run in the frame, which lets this page
// measure it directly (same origin).
function staticVisual(f, src) {
  const t = visualTheme();
  const vars = Object.entries(t.theme).filter(([, v]) => v && !/[;{}<]/.test(v)).map(([k, v]) => `${k}:${v}`).join(';');
  const scheme = t.dark ? 'dark' : 'light';
  const base = `:root{${vars};color-scheme:${scheme}}
html,body{margin:0;padding:0;background:transparent;color:var(--text);font:14px/1.5 ${t.font || 'system-ui, sans-serif'}}
*{box-sizing:border-box}body{padding:4px 2px}svg{max-width:100%}`;
  // Like the sandbox page: nothing loads from the network. A whole document in the block still
  // works wrapped in this one; the parser folds its own <html>, <head> and <body> tags in.
  const csp = "default-src 'none'; style-src 'unsafe-inline'; img-src data:; font-src data:; media-src data:";
  const head = `<meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${csp}"><base target="_blank"><style>${base}</style>`;
  const body = src.replace(/<script[\s\S]*?(<\/script>|$)/gi, '');
  f.setAttribute('sandbox', 'allow-same-origin allow-popups allow-popups-to-escape-sandbox');
  f.style.colorScheme = scheme;
  f.srcdoc = `<!doctype html><html><head>${head}</head><body>${body}</body></html>`;
  f.addEventListener('load', () => {
    const b = f.contentDocument?.body;
    if (!b) return;
    const fit = () => { f.style.height = `${Math.min(Math.max(Math.ceil(b.scrollHeight), 24), 1400)}px`; };
    new ResizeObserver(fit).observe(b);
    fit();
  });
  return f;
}

window.addEventListener('message', (e) => {
  if (e.data?.type !== 'rold-visual-size') return;
  const f = $$('.visual-frame').find((x) => x.contentWindow === e.source);
  if (f) f.style.height = `${Math.min(Math.max(Number(e.data.h) || 0, 24), 1400)}px`;
});

// ---------------------------------------------------------------------------
// Model pill + menu

function renderModelPill() {
  const key = settings.provider;
  const p = PROVIDERS[key];
  const cfg = settings.providers[key];
  const model = cfg.model ? modelName(cfg.model) : 'Choose a model';
  const signedIn = hasCredentials(cfg);
  $('#modelPill').innerHTML = `${ICONS.chip}<span class="t-main${cfg.model ? '' : ' t-empty'}">${esc(model)}</span>`;
  $('#providerPill').innerHTML = `${ICONS.plug}<span class="t-label">${p.label}</span>${signedIn ? '' : '<span class="t-warn">Sign in</span>'}`;
  $('#providerPill').title = `Provider: ${p.label}`;
  $('#modelPill').title = cfg.model ? `Model: ${model} (${cfg.model}) on ${p.label}` : `No model chosen on ${p.label}`;
  renderEffortPill();
}

const EFFORT_LABEL = { default: 'Auto', none: 'None', minimal: 'Minimal', low: 'Low', medium: 'Medium', high: 'High', xhigh: 'Extra high', max: 'Max', ultra: 'Ultra' };

function currentEffortOptions() {
  return effortOptions(settings.providers[settings.provider]);
}

function renderEffortPill() {
  const opts = currentEffortOptions();
  $('#effortWrap').hidden = !opts.length || !isConfigured(settings);
  const cur = pickEffort(chosenEffort(settings), opts) || 'default';
  $('#effortPill').innerHTML = `${ICONS.gauge}<span class="t-label">${EFFORT_LABEL[cur] || cur}</span>`;
  $('#effortPill').title = `Thinking effort: ${EFFORT_LABEL[cur] || cur}`;
  renderPermPill();
}

function renderPermPill() {
  const p = settings.permission in PERMISSIONS ? settings.permission : 'guard';
  $('#permPill').innerHTML = `${ICONS.shield}<span class="t-label">${PERMISSIONS[p]}</span>`;
  $('#permPill').title = `Permissions: ${PERMISSIONS[p]}`;
  $('#permPill').dataset.level = p;
  renderClaudeMode();
}

// Coding agent CLIs only: Default keeps it to the browser; Files and terminal adds the CLI's own
// tools in one folder, and each change or command asks first.
const CLAUDE_MODES = {
  default: { label: 'Default', sub: 'Browser and web search only', icon: 'globe' },
  files: { label: 'Files and terminal', sub: 'Adds files and commands in your Rold folder; asks before each change', icon: 'file' },
};
function renderClaudeMode() {
  const cli = PROVIDERS[settings.provider]?.cli;
  const on = !!cli && isConfigured(settings);
  $('#ccModeWrap').hidden = !on;
  if (!on) return;
  const mode = settings.providers[settings.provider].mode === 'files' ? 'files' : 'default';
  $('#ccModePill').innerHTML = `${ICONS[CLAUDE_MODES[mode].icon]}<span class="t-label">${CLAUDE_MODES[mode].label}</span>`;
  $('#ccModePill').title = `${CLI_NAMES[cli]}: ${CLAUDE_MODES[mode].sub}`;
  $('#ccModePill').dataset.level = mode === 'files' ? 'full' : 'guard';
}

function renderClaudeModeMenu() {
  const cur = settings.providers[settings.provider].mode === 'files' ? 'files' : 'default';
  $('#ccModeMenu').innerHTML = Object.entries(CLAUDE_MODES)
    .map(([v, m]) => `<button type="button" class="mm-item ${v === cur ? 'active' : ''}" data-ccmode="${v}">
      <span class="mm-text"><span class="mm-name">${m.label}</span><span class="mm-sub">${m.sub}</span></span>${v === cur ? ICONS.check : ''}</button>`)
    .join('');
}

function toggleClaudeModeMenu(show) {
  const menu = $('#ccModeMenu');
  const open = show ?? menu.hidden;
  if (open) { closeMenus('ccModeMenu'); renderClaudeModeMenu(); }
  menu.hidden = !open;
  if (open) fitMenu(menu);
}

function renderPermMenu() {
  $('#permMenu').innerHTML = Object.entries(PERMISSIONS)
    .map(([v, label]) => `<button type="button" class="mm-item ${v === settings.permission ? 'active' : ''}" data-perm="${v}">
      <span class="mm-text"><span class="mm-name">${label}</span></span>${v === settings.permission ? ICONS.check : ''}</button>`)
    .join('');
}

function togglePermMenu(show) {
  const menu = $('#permMenu');
  const open = show ?? menu.hidden;
  if (open) { closeMenus('permMenu'); renderPermMenu(); }
  menu.hidden = !open;
  if (open) fitMenu(menu);
}

// A menu that would run past the window's edge (the model menu in a new chat, on a short window)
// gets just the room there is, and scrolls.
function fitMenu(menu) {
  menu.style.maxHeight = '';
  const r = menu.getBoundingClientRect();
  const room = r.top < 8 ? r.bottom - 8 : r.bottom > innerHeight - 8 ? innerHeight - 8 - r.top : 0;
  if (room) menu.style.maxHeight = `${Math.max(120, room)}px`;
  // Same sideways, for a button near the right edge of a narrow panel.
  menu.style.left = '';
  const over = menu.getBoundingClientRect().right - (innerWidth - 8);
  if (over > 0) menu.style.left = `${-over}px`;
  menu.querySelector('.mm-item.active')?.scrollIntoView({ block: 'nearest' });
}

const MENUS = ['modelMenu', 'providerMenu', 'effortMenu', 'permMenu', 'ccModeMenu'];
function closeMenus(except) {
  MENUS.forEach((id) => id !== except && ($('#' + id).hidden = true));
}

function renderEffortMenu() {
  const opts = currentEffortOptions();
  const cur = pickEffort(chosenEffort(settings), opts) || 'default';
  $('#effortMenu').innerHTML = `${['default', ...opts]
    .map((v) => `<button type="button" class="mm-item ${v === cur ? 'active' : ''}" data-effort="${v}">
      <span class="mm-text"><span class="mm-name">${EFFORT_LABEL[v] || v}</span>${v === 'default' ? '<span class="mm-sub">Rold picks per message</span>' : ''}</span>
      ${v === cur ? ICONS.check : ''}</button>`)
    .join('')}`;
}

function toggleEffortMenu(show) {
  const menu = $('#effortMenu');
  const open = show ?? menu.hidden;
  if (open) { closeMenus('effortMenu'); renderEffortMenu(); }
  menu.hidden = !open;
  if (open) fitMenu(menu);
}

// A provider's models as menu items, the one in use included even if it's no longer listed.
function modelItems(cfg) {
  const list = [...(cfg.models || [])];
  const gone = cfg.model && !list.includes(cfg.model);
  if (gone) list.unshift(cfg.model);
  const sub = gone && list.length > 1 ? '<span class="mm-sub">Not available on your account now</span>' : '';
  return list.map((m) => `<button type="button" class="mm-item ${m === cfg.model ? 'active' : ''}" data-model="${esc(m)}" title="${esc(m)}">
      <span class="mm-text"><span class="mm-name">${esc(modelName(m))}</span>${m === cfg.model ? sub : ''}</span>${m === cfg.model ? ICONS.check : ''}</button>`).join('');
}

// The model field in Settings: a button that opens a short list with a scroll of its own.
function modelPicker(cfg) {
  const items = modelItems(cfg);
  const text = cfg.model ? modelName(cfg.model) : items ? 'Choose a model'
    : hasCredentials(cfg) ? 'No models loaded yet' : 'Connect to load models';
  return `<button type="button" class="mp-btn${cfg.model ? '' : ' empty'}" data-mpopen aria-haspopup="true" aria-expanded="false" ${items ? '' : 'disabled'}><span>${esc(text)}</span>${ICONS.chevron}</button>
    <div class="mp-list" hidden>${items}</div>`;
}

function togglePicker(el, show) {
  const list = $('.mp-list', el);
  const open = show ?? list.hidden;
  $$('#settingsModal .mp-list').forEach((l) => { l.hidden = true; });
  $$('#settingsModal .mp-btn').forEach((b) => b.setAttribute('aria-expanded', 'false'));
  if (!open) return;
  list.hidden = false;
  $('.mp-btn', el).setAttribute('aria-expanded', 'true');
  const on = $('.active', list);
  if (on) list.scrollTop = on.offsetTop - (list.clientHeight - on.offsetHeight) / 2;
}

// Redraws the field after the list changed, leaving it open and where it was.
function redrawPicker(key) {
  const el = $(`#settingsModal .pane[data-pane="${key}"] [data-modelpick]`);
  if (!el) return;
  const { hidden, scrollTop } = $('.mp-list', el);
  el.innerHTML = modelPicker(settings.providers[key]);
  if (hidden || $('.mp-btn', el).disabled) return;
  togglePicker(el, true);
  $('.mp-list', el).scrollTop = scrollTop;
}

function renderProviderMenu() {
  const items = Object.entries(PROVIDERS)
    .map(([key, p]) => {
      const cfg = settings.providers[key];
      const sub = !hasCredentials(cfg) ? 'Not connected' : cfg.model ? '' : 'No model chosen';
      return `<button type="button" class="mm-item ${settings.provider === key ? 'active' : ''}" data-provider="${key}">
        <span class="mm-text"><span class="mm-name">${p.label}</span>${sub ? `<span class="mm-sub">${sub}</span>` : ''}</span>
        ${settings.provider === key ? ICONS.check : ''}
      </button>`;
    })
    .join('');
  $('#providerMenu').innerHTML = `${items}
    <button type="button" class="mm-manage" data-manage>${ICONS.key}<span>Accounts and settings</span></button>`;
}

function toggleProviderMenu(show) {
  const menu = $('#providerMenu');
  const open = show ?? menu.hidden;
  if (open) { closeMenus('providerMenu'); renderProviderMenu(); }
  menu.hidden = !open;
  if (open) fitMenu(menu);
}

// The models of the provider in use, and nothing else.
function renderModelMenu() {
  const cfg = settings.providers[settings.provider];
  const items = modelItems(cfg);
  $('#modelMenu').innerHTML = items ? items + (refreshing[settings.provider] ? '<div class="mm-title mm-checking">Checking for new models</div>' : '') : `<div class="mm-title">${hasCredentials(cfg) ? 'No models loaded yet' : `${PROVIDERS[settings.provider].label} is not connected`}</div>
      <button type="button" class="mm-manage" data-manage>${ICONS.key}<span>Accounts and settings</span></button>`;
}

function toggleModelMenu(show) {
  const menu = $('#modelMenu');
  const open = show ?? menu.hidden;
  if (open) { closeMenus('modelMenu'); refreshAllModels(); renderModelMenu(); }
  menu.hidden = !open;
  if (open) fitMenu(menu);
}

// ---------------------------------------------------------------------------
// Live guides: point_to follow=true leaves a highlight that waits for the user to do a step.
// When they do (a message from the page), or the tab moves to another page, Rold continues
// with a [Guide] message in the same chat. Anything the user sends ends the guide.

const guides = new Map(); // chatId → { token, tabId, frameId, name, label, url, idx }

function endGuide(chatId, clear = true) {
  const g = guides.get(chatId);
  if (!g) return;
  guides.delete(chatId);
  const c = chats[chatId];
  const m = c?.messages?.[g.idx];
  if (m?.guide) {
    m.guide.active = false;
    if (chat === c) rerenderMessage(g.idx);
    saveChat(c).catch(() => {});
  }
  if (clear) chrome.scripting.executeScript({ target: { tabId: g.tabId, frameIds: [g.frameId || 0] }, func: clearPoint }).catch(() => {});
}

async function tabSettled(tabId) {
  for (let i = 0; i < 16; i++) {
    const t = await chrome.tabs.get(tabId).catch(() => null);
    if (!t || t.status === 'complete') break;
    await new Promise((r) => setTimeout(r, 500));
  }
  await new Promise((r) => setTimeout(r, 700));
}

async function guideStep(chatId, how) {
  const g = guides.get(chatId);
  if (!g) return;
  endGuide(chatId, false);
  const c = chats[chatId];
  if (!c || runs.has(chatId)) return;
  await tabSettled(g.tabId);
  if (runs.has(chatId)) return;
  const did = how === 'navigated' ? 'went on to another page' : `${how} “${g.name}”`;
  send(`[Guide] The user ${did}${g.label ? ` (your step: “${g.label}”)` : ''}. Continue the guide from the new screen.`, {
    target: c,
    guide: how === 'navigated' ? 'You moved on to another page' : `You ${how} “${g.name}”`,
  });
}

function renderQueue() {
  $('#queueRow').innerHTML = queue
    .map((q, i) => `<div class="queued"><span class="q-label">Queued</span><span class="q-text">${esc(q)}</span><button type="button" class="x-btn" data-unqueue="${i}" title="Remove">${ICONS.x}</button></div>`)
    .join('');
}

// ---------------------------------------------------------------------------
// Confirmation card for browser actions

// The card lives in the run's state, so it survives switching chats and shows again when you come back.
function confirmAction(r, text) {
  return new Promise((resolve) => {
    const m = r.chat.messages[r.idx];
    let settled = false;
    const done = (v) => {
      if (settled) return;
      settled = true;
      r.confirm = null;
      m.waiting = false;
      r.paint();
      renderChatList();
      resolve(v);
    };
    r.confirm = { text, done };
    m.waiting = true;
    r.paint();
    renderChatList();
    if (chat === r.chat) scrollToBottom(true);
    notifyApproval(r, text);
    r.controller.signal.addEventListener('abort', () => done(false), { once: true });
  });
}

// When you're looking at another chat or tab, a notification tells you the agent is waiting.
let myTabId = null;
chrome.tabs.getCurrent?.().then((t) => { myTabId = t?.id ?? null; }).catch(() => {});

// Questions from the agent (ask_user) wait here the same way approvals do.
function askUser(r, q) {
  return new Promise((resolve) => {
    const m = r.chat.messages[r.idx];
    let settled = false;
    const done = (v) => {
      if (settled) return;
      settled = true;
      r.ask = null;
      m.waiting = false;
      r.paint();
      renderChatList();
      if (r === run) updateSendBtn();
      resolve(v);
    };
    r.ask = { ...q, draft: '', done };
    m.waiting = true;
    r.paint();
    renderChatList();
    if (r === run) updateSendBtn();
    if (chat === r.chat) scrollToBottom(true);
    notifyApproval(r, q.question, 'Question');
    r.controller.signal.addEventListener('abort', () => done(null), { once: true });
  });
}

function notifyApproval(r, text, kind = 'Approve') {
  if (!document.hidden && chat === r.chat) return;
  chrome.notifications?.create(`rold-approve:${r.chat.id}:${Date.now()}`, {
    type: 'basic',
    iconUrl: chrome.runtime.getURL('icons/icon128.png'),
    title: `${kind}: ${r.chat.title || 'Rold'}`,
    message: text,
    priority: 2,
  }, () => void chrome.runtime.lastError);
}

chrome.notifications?.onClicked.addListener((nid) => {
  const [prefix, chatId] = nid.split(':');
  if (prefix !== 'rold-approve' || !runs.has(chatId)) return;
  chrome.notifications.clear(nid);
  if (myTabId != null) {
    chrome.tabs.update(myTabId, { active: true }).then((t) => chrome.windows.update(t.windowId, { focused: true })).catch(() => {});
  }
  openChat(chatId);
});

// ---------------------------------------------------------------------------
// Sending

// "node.js", "readme.md" or "main.py" are files or names people ask about, not addresses.
const FILE_NAME = /^[^/:]+\.(?:m?jsx?|tsx?|json|txt|csv|pdf|docx?|xlsx?|pptx?|html?|css|java|cpp|cs|php|sql|ya?ml|xml|png|jpe?g|gif|svg|exe|bat|ps1|log|ini)$|^[^/:.]+\.(?:md|py|sh)$/i;
function looksLikeUrl(s) {
  return !FILE_NAME.test(s) && /^(https?:\/\/)?([\w-]+\.)+[a-z]{2,}(:\d+)?(\/\S*)?$/i.test(s) && !/\s/.test(s);
}

// While a task runs, the send button stops it (empty box) or steers / queues a follow-up (text typed).
function updateSendBtn() {
  const elsewhere = runningElsewhere(chat);
  const running = !!controller || elsewhere;
  const hasText = !!$('#input').value.trim() || (!running && attachments.length > 0);
  const searching = inputMode === 'search';
  const stop = running && !hasText;
  const queueMode = settings.followUp === 'queue';
  $('#sendBtn').innerHTML = stop ? ICONS.stop : searching ? ICONS.search : ICONS.send;
  $('#sendBtn').classList.toggle('stop', stop);
  $('#sendBtn').title = stop ? 'Stop' : searching ? 'Search (Enter)' : running ? (queueMode ? 'Queue' : 'Steer') : 'Send (Enter)';
  $('#input').placeholder = searching ? SEARCH_PLACEHOLDER : run?.ask ? 'Type your answer' : running ? (queueMode ? 'Queue a follow-up' : 'Steer the agent') : PLACEHOLDER;
  $('#pauseBtn').hidden = !running || elsewhere;
  $('#pauseBtn').innerHTML = run?.paused ? ICONS.play : ICONS.pause;
  $('#pauseBtn').title = run?.paused ? 'Resume' : 'Pause and take over';
}

function pauseRun(reason) {
  if (!run || run.paused) return;
  run.paused = true;
  run.pauseReason = reason;
  run.paint();
  updateSendBtn();
}

function resumeRun() {
  if (!run?.paused) return;
  run.paused = false;
  const r = run.resume;
  run.resume = null;
  run.paint();
  updateSendBtn();
  r?.();
}

function followUp(text) {
  $('#input').value = '';
  autosize();
  // The task runs in another Rold tab: that tab takes the message.
  if (runningElsewhere(chat)) { tabsChannel.postMessage({ followUp: chat.id, text }); return; }
  if (run?.ask) { run.ask.done(text); updateSendBtn(); return; } // a typed reply answers the open question
  if (settings.followUp === 'queue' || !run) {
    queue.push(text);
    renderQueue();
  } else steerRun(run, text);
  updateSendBtn();
}

function stopCurrent() {
  if (controller) controller.abort();
  else if (runningElsewhere(chat)) tabsChannel.postMessage({ stop: chat.id });
}

function steerRun(r, text) {
  r.steer.push(text);
  const am = r.chat.messages[r.idx];
  am.steps.push({ kind: 'steer', label: text, status: 'running', at: Date.now() });
  r.paint();
  if (r.paused) {
    r.paused = false;
    const res = r.resume;
    r.resume = null;
    r.paint();
    res?.();
  }
}

// A follow-up typed in another Rold tab for a task running in this one.
function remoteFollowUp(id, text) {
  const r = runs.get(id);
  if (!r) return;
  if (r.ask) r.ask.done(text);
  else if (settings.followUp === 'queue') (queues[id] ||= []).push(text);
  else steerRun(r, text);
  if (chat?.id === id) { renderQueue(); updateSendBtn(); }
}

function setInputMode(mode) {
  inputMode = mode;
  const sw = $('#modeSwitch');
  sw.classList.toggle('is-search', mode === 'search');
  $$('[data-im]', sw).forEach((b) => b.setAttribute('aria-checked', String(b.dataset.im === mode)));
  updateSendBtn();
}

// Search mode: the browser's own search engine runs the query, in this tab on the new tab page.
// A new tab is used when leaving would stop tasks running here.
async function webSearch(text) {
  text = text.trim();
  if (!text) return;
  const disposition = !runs.size ? 'CURRENT_TAB' : 'NEW_TAB';
  $('#input').value = '';
  autosize();
  updateSendBtn();
  try {
    await chrome.search.query({ text, disposition });
  } catch (err) {
    toast(`Could not search: ${err.message}`);
  }
}

// target: the chat to run in (defaults to the one on screen). Runs keep going when you switch away.
async function send(text, { regenerate = false, target = null, files = null, guide = '' } = {}) {
  text = text.trim();
  const own = !regenerate && !target; // typed in the composer: takes the pending attachments
  if (!files && own) files = attachments.length ? attachments.slice() : null;
  if (!text && files?.length) text = files.length === 1 ? 'Take a look at the attached file.' : 'Take a look at the attached files.';
  if (!text) return;
  let thisChat = target || chat;
  if (thisChat && runs.has(thisChat.id)) return;
  if (runningElsewhere(thisChat)) return toast('This chat is working in another Rold tab.');

  if (own && !files?.length && looksLikeUrl(text)) {
    const url = /^https?:\/\//i.test(text) ? text : `https://${text}`;
    // Leaving this page would stop the tasks running in it, so open the site in a new tab instead.
    if (runs.size) { chrome.tabs.create({ url }); $('#input').value = ''; autosize(); updateSendBtn(); }
    else location.href = url;
    return;
  }
  if (!isConfigured(settings)) {
    if (hasCredentials(settings.providers[settings.provider])) {
      setTimeout(() => toggleModelMenu(true)); // after the click that sent closes menus
      toast('Choose a model first.');
    } else {
      openSettings(settings.provider);
      toast(`Connect ${PROVIDERS[settings.provider].label} first.`);
    }
    return;
  }

  if (!thisChat) {
    thisChat = { id: uid(), title: text.slice(0, 60), created: Date.now(), updated: Date.now(), messages: [] };
    chats[thisChat.id] = thisChat;
    chat = thisChat;
    nameChat(thisChat, text);
  }
  const onScreen = () => chat === thisChat;
  endGuide(thisChat.id);

  const msgs = thisChat.messages;
  const history = buildHistory(msgs);

  if (!regenerate) msgs.push({ role: 'user', text, ts: Date.now(), ...(files?.length ? { files } : {}), ...(guide ? { guide } : {}) });
  if (own && files?.length) { attachments = []; renderAttachments(); }
  const userMsg = msgs[msgs.length - 1];
  const images = (userMsg.files || [])
    .filter((f) => f.image && isImageSrc(f.src))
    .map((f) => ({ mediaType: f.src.slice(5, f.src.indexOf(';')), data: f.src.slice(f.src.indexOf(',') + 1) }));
  const am = {
    role: 'assistant', text: '', steps: [], sources: [], status: 'running',
    provider: settings.provider, model: settings.providers[settings.provider].model, ts: Date.now(),
  };
  const effortOpts = currentEffortOptions();
  if (effortOpts.length) am.effort = pickEffort(chosenEffort(settings), effortOpts) || 'default'; // shown in shared chats
  msgs.push(am);
  const idx = msgs.length - 1;
  if (!target) { $('#input').value = ''; autosize(); }

  const ctrl = new AbortController();
  const signal = ctrl.signal;
  const thisRun = {
    controller: ctrl, chat: thisChat, idx, agentTabs: new Set(), lastAgentFocus: 0,
    paused: false, pauseReason: '', resume: null, steer: [], confirm: null,
    paint: () => { if (onScreen()) rerenderMessage(idx); persist(); },
  };
  runs.set(thisChat.id, thisRun);
  if (onScreen()) { syncRun(); renderThread(); updateSendBtn(); }
  renderChatList();

  // Keeps the browser from freezing this page while it sits in a background tab. Other Rold tabs
  // also watch this lock to know when the task ends, even if this tab is closed mid-task.
  let release;
  const held = new Promise((res) => { release = res; });
  navigator.locks?.request(`rold-run-${thisChat.id}`, () => held).catch(() => {});

  // Saves the chat as the task goes (at most once a second, or every three for a long one), so other Rold tabs show it live.
  let saveTimer = null;
  let lastSave = 0;
  function persist() {
    if (saveTimer) return;
    const every = msgs.length > 40 ? 3000 : 1000; // a long chat takes longer to save and to send to the other tabs
    saveTimer = setTimeout(() => {
      saveTimer = null;
      if (!runs.has(thisChat.id) || !chats[thisChat.id]) return;
      lastSave = Date.now();
      thisChat.updated = lastSave;
      saveChat(thisChat).catch(() => {});
    }, Math.max(0, every - (Date.now() - lastSave)));
  }
  persist();

  const seen = new Set();
  const paint = thisRun.paint;
  const showText = (t) => { am.text = t; paint(); };
  let pausedGate;
  const ui = {
    setEffort(effort) { am.effort = effort; },
    // The live harness asks for numbers only, without logging requests or sign-in data.
    ...(location.hash === '#timing' ? { timing: (turn) => console.debug('rold:timing', JSON.stringify(turn)) } : {}),
    // All tools in a parallel batch wait on the same pause.
    gate() {
      if (!thisRun.paused || signal.aborted) return Promise.resolve();
      return pausedGate ||= new Promise((resolve) => {
        const resume = () => {
          signal.removeEventListener('abort', resume);
          pausedGate = null;
          resolve();
        };
        thisRun.resume = resume;
        signal.addEventListener('abort', resume, { once: true });
      });
    },
    takeSteer() {
      if (!thisRun.steer.length) return [];
      const out = thisRun.steer.splice(0);
      am.steers = [...(am.steers || []), ...out];
      am.steps.forEach((s) => s.kind === 'steer' && s.status === 'running' && (s.status = 'done'));
      paint();
      return out;
    },
    step(s) {
      am.steps.push({ at: Date.now(), ...s });
      paint();
      return am.steps.length - 1;
    },
    updateStep(i, patch) {
      const s = am.steps[i];
      // How long the step took, shown next to it, so a slow page or search stands out.
      if (s.status === 'running' && patch.status && patch.status !== 'running' && s.at) patch = { ...patch, took: Date.now() - s.at };
      Object.assign(s, patch);
      paint();
    },
    source(s) {
      if (!s?.url) return;
      if (seen.has(s.url)) {
        // A search result the agent then read moves up with the pages it read.
        const had = s.read && am.sources.find((x) => x.url === s.url && !x.read);
        if (had) { had.read = true; paint(); }
        return;
      }
      seen.add(s.url);
      am.sources.push({ title: s.title || s.url, url: s.url, ...(s.read ? { read: true } : {}) });
      paint();
    },
    preview: showText,
    text: showText,
    confirm: (desc) => confirmAction(thisRun, desc),
    ask: (q) => askUser(thisRun, q),
    // What the agent did this turn, replayed in later turns so it remembers its work.
    log(entry) {
      (am.log ||= []).push(entry);
      if (am.log.length > 150) am.log.splice(0, am.log.length - 150);
      // Only the last three page texts are kept: older ones are the shortened result.
      am.log.filter((x) => x.page).slice(0, -3).forEach((x) => delete x.page);
    },
    todos(list) {
      am.todos = list;
      paint();
    },
    image(img) {
      am.images = [...(am.images || []), `data:${img.mediaType};base64,${img.data}`].slice(-4);
      paint();
    },
  };

  try {
    const memories = await getMemories();
    const out = await runAgent({
      settings,
      history,
      userText: userPrompt(userMsg),
      images,
      ui,
      signal,
      mode: 'chat',
      sessionId: thisChat.id,
      memories,
      chats,
      run: thisRun,
    });
    am.text = out || am.text || '_(No answer returned.)_';
  } catch (e) {
    if (e.name === 'AbortError') am.text = (am.text ? am.text + '\n\n' : '') + '_Stopped._';
    else am.error = e.message || String(e);
  } finally {
    clearTimeout(saveTimer);
    // Follow-ups the agent never got to read run next, as their own messages.
    const q = (queues[thisChat.id] ||= []);
    q.unshift(...thisRun.steer.splice(0));
    am.steps = am.steps.filter((s) => !(s.kind === 'steer' && s.status === 'running'));
    am.status = 'done';
    am.doneAt = Date.now();
    am.waiting = false;
    am.steps.forEach((s) => s.status === 'running' && (s.status = 'error'));
    runs.delete(thisChat.id);
    // A guide step the agent pointed at with follow=true now waits for the user.
    const g = thisRun.guide;
    if (g && !signal.aborted && !am.error && chats[thisChat.id]) {
      guides.set(thisChat.id, { ...g, idx });
      am.guide = { name: g.name, label: g.label, active: true };
      if (thisRun.guideDone) setTimeout(() => guideStep(thisChat.id, thisRun.guideDone), 0);
    }
    thisChat.updated = Date.now();
    if (onScreen()) { syncRun(); paint(); updateSendBtn(); renderQueue(); }
    renderChatList();
    // The run lock is let go once the finished chat is saved, so a tab watching it reads the final answer.
    (chats[thisChat.id] ? saveChat(thisChat) : Promise.resolve())
      .catch((err) => toast('Could not save chat: ' + err.message))
      .finally(release);
    // Stopping it yourself needs no sound, and with a follow-up waiting it isn't done yet.
    if (settings.sound && !signal.aborted && !q.length) chime();
    // Queued follow-ups run next, even if you're looking at another chat.
    if (q.length && !signal.aborted && chats[thisChat.id]) {
      setTimeout(() => {
        if (runs.has(thisChat.id) || !q.length) return;
        const next = q.shift();
        if (onScreen()) renderQueue();
        send(next, { target: thisChat });
      }, 0);
    }
  }
}

async function regenerate() {
  if (!chat || controller) return;
  const c = chat;
  await loadPictures(c); // an attached image goes again
  if (chat !== c || controller) return;
  const msgs = chat.messages;
  if (msgs[msgs.length - 1]?.role === 'assistant') msgs.pop();
  const lastUser = msgs[msgs.length - 1];
  if (lastUser?.role === 'user') send(lastUser.text, { regenerate: true, files: lastUser.files || null });
}

// ---------------------------------------------------------------------------
// Attachments: text files are inlined into the message, images are shrunk and sent to the model.

let attachments = []; // [{ name, text } | { name, image: true, src }]
const MAX_ATTACH = 6;
const MAX_FILE_TEXT = 150000;
const TEXT_EXT = /\.(txt|md|markdown|csv|tsv|json|jsonl|xml|html?|css|js|mjs|ts|tsx|jsx|py|rb|go|rs|java|kt|c|h|cpp|hpp|cs|php|sh|ps1|bat|sql|ya?ml|toml|ini|cfg|conf|log|srt|vtt|ics|svg|tex|rst)$/i;

function renderAttachments() {
  const row = $('#attachRow');
  if (!row) return;
  row.innerHTML = fileChips(attachments, true);
  updateSendBtn();
}

async function shrinkImage(file) {
  const bmp = await createImageBitmap(file);
  const scale = Math.min(1, 1568 / Math.max(bmp.width, bmp.height));
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(bmp.width * scale));
  c.height = Math.max(1, Math.round(bmp.height * scale));
  const g = c.getContext('2d');
  g.fillStyle = '#fff';
  g.fillRect(0, 0, c.width, c.height);
  g.drawImage(bmp, 0, 0, c.width, c.height);
  bmp.close?.();
  return c.toDataURL('image/jpeg', 0.85);
}

async function addFiles(list) {
  for (const file of [...list]) {
    if (attachments.length >= MAX_ATTACH) { toast(`Up to ${MAX_ATTACH} attachments per message.`); break; }
    const name = file.name || (file.type.startsWith('image/') ? 'Pasted image' : 'Pasted file');
    try {
      if (file.type.startsWith('image/')) {
        attachments.push({ name, image: true, src: await shrinkImage(file) });
      } else if (file.type.startsWith('text/') || /json|xml|javascript|csv|yaml|calendar/.test(file.type) || TEXT_EXT.test(name)) {
        if (file.size > 5_000_000) { toast(`${name} is too big to attach.`); continue; }
        let text = await file.text();
        if (text.length > MAX_FILE_TEXT) text = text.slice(0, MAX_FILE_TEXT) + `\n[truncated, ${text.length.toLocaleString()} characters in total]`;
        attachments.push({ name, text });
      } else {
        toast(`${name}: only text files and images can be attached for now.`);
      }
    } catch (err) {
      toast(`Could not attach ${name}: ${err.message}`);
    }
  }
  renderAttachments();
}

// ---------------------------------------------------------------------------
// Settings modal

// How to set up each CLI once.
const CLI_SETUP = {
  claude: 'Install Claude Code and sign in by running <code>claude</code>.',
  opencode: 'Install OpenCode (<code>npm i -g opencode-ai</code>) and run <code>opencode</code> once.',
  codex: 'Install Codex (<code>npm i -g @openai/codex</code>) and sign in by running <code>codex</code>.',
};

// Coding agent CLIs: no key or sign-in here. Rold reaches the command through its native host.
function localField(key) {
  const cfg = settings.providers[key];
  const cli = PROVIDERS[key].cli;
  const name = CLI_NAMES[cli];
  if (!cfg.connected) {
    // Not connected yet: only the setup steps and Connect. Model, folder and Use come after.
    // Rold looks for the bridge every few seconds (see watchCliSetup); once it answers, for any
    // CLI, the command leaves every CLI's tab and the CLIs that are installed connect by themselves.
    if (settings.bridge && autoBusy.has(key)) {
      return `<div class="cli-setup" data-off><div class="field">
        <div class="key-row acct-row"><span class="acct-name">Connecting to ${esc(name)}</span></div>
      </div></div>`;
    }
    const steps = settings.bridge
      ? `<li>${CLI_SETUP[cli]}</li>
        <li>Press Connect.</li>`
      : `<li>${CLI_SETUP[cli]}</li>
        <li>Run this in a terminal:
          <div class="set-cmd"><code>${esc(bridgeCmd())}</code><button type="button" class="btn small" data-copycmd>Copy</button></div></li>
        <li>Rold connects on its own.</li>`;
    return `<div class="cli-setup" data-off><div class="field">
      <ol class="set-steps">
        ${steps}
      </ol>
      <div class="key-row acct-row"><button type="button" class="btn" data-loadmodels>Connect</button></div>
    </div></div>`;
  }
  return `<div class="cli-setup"><div class="field">
      <div class="key-row acct-row"><span class="acct-name">Connected${cfg.version ? ` <span class="plan">(${esc(name)} ${esc(cfg.version)})</span>` : ''}</span>
        <button type="button" class="btn small" data-loadmodels>Check again</button></div>
    </div>
    </div>`;
}

function providerPane(key) {
  const p = PROVIDERS[key];
  const cfg = settings.providers[key];
  return `<div class="pane" data-pane="${key}">
    ${localField(key)}
    <div class="field"><span>Model</span>
      <div class="key-row"><div class="model-pick" data-modelpick>${modelPicker(cfg)}</div>
      <button type="button" class="btn small" data-loadmodels title="Reload the model list">Refresh</button></div>
    </div>
    <div class="pane-actions">
      <button type="button" class="btn primary" data-use${useBlock(key) ? ` disabled title="${useBlock(key)}"` : ''}>Use ${esc(p.label)}</button>
      <span class="status" data-status></span>
    </div>
  </div>`;
}

// Exa's row: a button to add the key or, once there is one, to remove it. The key itself never shows.
function exaRow(editing) {
  return `<span>Exa API key (optional)</span>${editing
    ? '<input class="row-input" data-g="exaKey" type="password" placeholder="Paste your key" aria-label="Exa API key" spellcheck="false" autocomplete="off">'
    : settings.exaKey?.trim()
      ? '<button type="button" class="btn small" data-exadel>Remove</button>'
      : '<button type="button" class="btn small" data-exaadd>Add key</button>'}`;
}

// The folder for Files and terminal: one button, which says the folder once there is one and always lets the
// user choose another. With a bridge that can't open the folder window, it's a box to write the path.
const shortPath = (p) => { const parts = p.split(/[\\/]/).filter(Boolean); return parts.length > 3 ? `…\\${parts.slice(-2).join('\\')}`.replaceAll('\\', p.includes('\\') ? '\\' : '/') : p; };
function folderRow(editing) {
  const folder = settings.folder?.trim() || '';
  return `<span>Folder for Files and terminal</span>${editing
    ? `<input class="row-input" data-g="folder" value="${esc(folder)}" placeholder="Documents\\Rold" aria-label="Folder for Files and terminal" spellcheck="false" autocomplete="off">`
    : `<button type="button" class="btn small" data-folder title="${esc(folder || 'Documents\\Rold is used until you choose one')}"${folder ? ' aria-label="Folder for Files and terminal: ' + esc(folder) + '. Change it"' : ''}><span class="t-label">${esc(folder ? shortPath(folder) : 'Choose')}</span></button>`}`;
}
let choosingFolder = false;
async function chooseFolder() {
  if (choosingFolder) return;
  const row = () => $('#settingsModal [data-folderrow]');
  const write = () => { if (row()) { row().innerHTML = folderRow(true); $('input', row()).focus(); } };
  if (!bridgePicksFolder(settings.bridgeHost)) return write();
  choosingFolder = true;
  try {
    const folder = await pickFolder(settings.folder || '');
    if (folder) {
      settings.folder = folder;
      await saveSettings(settings);
    }
    if (row()) row().innerHTML = folderRow();
  } catch { write(); } finally { choosingFolder = false; }
}

function openSettings(tab = settings.provider) {
  const m = $('#settingsModal');
  usedSnap = useSnap(settings.provider);
  m.innerHTML = `<div class="dialog" role="dialog" aria-label="Settings">
    <div class="dlg-head"><h2>Settings</h2><button class="icon-btn" data-close title="Close">${ICONS.x}</button></div>
    <div class="dlg-body">
      <h3>${ICONS.key}Accounts</h3>
      <section class="set-card">
      <div class="tabs">${Object.entries(PROVIDERS)
        .map(([k, p]) => `<button type="button" class="tab ${k === tab ? 'active' : ''}" data-tab="${k}">${p.label}${isConfigured(settings, k) ? `<span class="ok" title="Connected">${ICONS.check}</span>` : ''}</button>`)
        .join('')}</div>
      <div class="panes">${Object.keys(PROVIDERS).map(providerPane).join('')}</div>
      </section>

      <h3>${ICONS.shield}Agent</h3>
      <section class="set-card">
      <label class="field row"><span>Play a chime when Rold finishes answering</span>
        <input type="checkbox" class="switch" data-g="sound" ${settings.sound ? 'checked' : ''}></label>
      ${HAS_DEBUGGER ? `<label class="field row"><span>Allow computer use</span>
        <input type="checkbox" class="switch" data-g="computerUse" ${settings.computerUse ? 'checked' : ''}></label>` : ''}
      <label class="field row"><span>Search on bookmarks</span>
        <input type="checkbox" class="switch" data-x="bookmarks" ${settings.extras?.bookmarks && chrome.bookmarks ? 'checked' : ''}></label>
      <label class="field row"><span>Find and reopen closed tabs</span>
        <input type="checkbox" class="switch" data-x="sessions" ${settings.extras?.sessions && chrome.sessions ? 'checked' : ''}></label>
      <div class="field row"><span>Permissions</span>
        <select aria-label="Permissions" data-g="permission">${Object.entries(PERMISSIONS).map(([v, l]) => `<option value="${v}" ${settings.permission === v ? 'selected' : ''}>${l}</option>`).join('')}</select></div>
      <div class="field row"><span>Behaviour of messages sent while Rold is working</span>
        <select aria-label="Behaviour of messages sent while Rold is working" data-g="followUp"><option value="steer" ${settings.followUp !== 'queue' ? 'selected' : ''}>Steer</option><option value="queue" ${settings.followUp === 'queue' ? 'selected' : ''}>Queue</option></select></div>
      <div class="field row" data-exarow>${exaRow()}</div>
      <div class="field row" data-folderrow>${folderRow()}</div>
      </section>

      <h3>${ICONS.memory}Facts and Instructions</h3>
      <section class="set-card">
      <label class="field row"><span>Let Rold learn facts on its own</span>
        <input type="checkbox" class="switch" data-m="enabled" ${settings.memory.enabled ? 'checked' : ''}></label>
      <div class="field excl-sites"><span>Facts</span>
        <div class="excl-box"><div class="mem-list" id="memList"></div>
        <input id="memNew" placeholder="Add a fact" autocomplete="off"></div></div>
      <label class="instr-wrap"><span>Instructions</span><textarea class="instr" data-g="instructions" rows="1" maxlength="4000" placeholder="How Rold should answer and work, in every chat.">${esc(settings.instructions || '')}</textarea></label>
      </section>

      <h3>${ICONS.shield}Privacy</h3>
      <section class="set-card">
      <label class="field row"><span>Use browsing history</span>
        <input type="checkbox" class="switch" data-m="history" ${settings.memory.history ? 'checked' : ''}></label>
      <label class="field row"><span>Remember pages it reads</span>
        <input type="checkbox" class="switch" data-m="reads" ${settings.memory.reads !== false ? 'checked' : ''}></label>
      <label class="field row"><span>Look in earlier chats</span>
        <input type="checkbox" class="switch" data-m="chats" ${settings.memory.chats !== false ? 'checked' : ''}></label>
      <div class="field excl-sites"><span>Excluded sites</span>
        <div class="excl-box"><div class="mem-list" id="blockList"></div>
        <input id="blockNew" placeholder="Add a site" autocomplete="off" spellcheck="false"></div></div>
      </section>

      <h3>${ICONS.display}Appearance</h3>
      <section class="set-card">
      <div class="field row"><span>Theme</span>
        <select aria-label="Theme" data-g="theme">${[['system', 'Match system'], ['light', 'Light'], ['dark', 'Dark']].map(([v, l]) => `<option value="${v}" ${settings.theme === v ? 'selected' : ''}>${l}</option>`).join('')}</select></div>
      <label class="field row"><span>Focus cursor on Rold upon opening a new page</span>
        <input type="checkbox" class="switch" data-g="focusChat" ${settings.focusChat ? 'checked' : ''}></label>
      </section>

      <h3>${ICONS.data}Data</h3>
      <section class="set-card">
      <div class="field row"><span>Chats</span>
        <button type="button" class="btn small" data-import>Import</button>
        <button type="button" class="btn small" data-export>Export all</button>
        <input type="file" id="importFile" accept=".json,application/json" multiple hidden></div>
      <label class="field row"><span>Include your facts in the export</span>
        <input type="checkbox" class="switch" id="exportFacts"></label>
      <div class="field row"><span>Chat history</span>
        <button type="button" class="btn danger small" data-clear>Delete all chats</button></div>
      </section>

      <h3>${ICONS.retry}Updates</h3>
      <section class="set-card">
      <div class="field row"><span>Rold ${esc(chrome.runtime.getManifest().version)}</span>
        <span class="up-fine" data-upfine></span>
        <button type="button" class="btn small up-cta" data-update hidden></button></div>
      <div class="status up-status" data-upstatus hidden></div>
      <div class="field row" data-bridgerow ${bridgeRow() ? '' : 'hidden'}>${bridgeRow()}</div>
      <div class="status up-status" data-bridgestatus hidden></div>
      <div class="field row up-acts">
        <button type="button" class="btn small" data-news>What's new</button>
        <button type="button" class="btn small" data-check>Check for updates</button></div>
      </section>
    </div>
  </div>`;
  m.hidden = false;
  showPane(tab);
  drawUpdate();
  if (update?.state === 'ready') updateStatus('An update is downloaded. Restart Rold to finish it.', 'good');
  renderMemories();
  renderBlocked();
  // Fill in model lists for connected accounts that have no list yet.
  for (const k of Object.keys(PROVIDERS)) {
    const c = settings.providers[k];
    if (hasCredentials(c) && modelsStale(c)) loadModels(k);
    else refreshModels(k, 10 * 60000);
  }
  for (const k in quietErr) delete quietErr[k];
  autoConnect();
  watchCliSetup();
}

// ---- Updates (Settings → Updates, see update.js) ----

let update = null; // the last check: { mode, current, latest, state, asset }

// Rold's row in Settings: up to date, or the button that updates it.
function drawUpdate() {
  const b = $('#settingsModal [data-update]');
  if (!b) return;
  const waiting = updateWaiting();
  b.hidden = !waiting;
  b.disabled = !!updateStep;
  if (waiting) b.textContent = (!checking && updateStep) || (update.state === 'ready' ? 'Restart to update' : `${update.mode === 'folder' ? 'Install' : 'Download'} ${update.latest}`);
  const fine = $('#settingsModal [data-upfine]');
  fine.hidden = waiting;
  fine.textContent = update?.state === 'current' ? 'Up to date' : '';
  const c = $('#settingsModal [data-check]');
  c.disabled = !!updateStep;
  c.textContent = checking ? 'Checking…' : 'Check for updates';
}

function updateStatus(text, kind = '', line = 'upstatus') {
  if ($('#settingsModal').hidden) { if (text) toast(text); return; } // Settings was closed meanwhile
  const el = $(`#settingsModal [data-${line}]`);
  if (!el) return;
  el.hidden = !text;
  el.className = `status up-status ${kind}`;
  el.textContent = text || '';
}

// ---- What's new (see news.js) ----

function openNews() {
  const m = $('#newsModal');
  m.innerHTML = `<div class="news" role="dialog" aria-modal="true" aria-labelledby="newsTitle" tabindex="-1">
    <div class="news-head"><h2 id="newsTitle">What's new</h2><button type="button" class="icon-btn" data-close title="Close">${ICONS.x}</button></div>
    <div class="news-art">${NEWS.items.map((n) => `<img src="icons/news/${n.shot}-${isDark() ? 'dark' : 'light'}.webp" alt="">`).join('')}</div>
    <p class="news-text" aria-live="polite"></p>
    <div class="news-foot">
      <span>Rold ${esc(NEWS.version)}</span>
      <div class="news-nav">
        <button type="button" class="icon-btn" data-step="-1" title="Previous">${ICONS.prev}</button>
        <span class="news-count"></span>
        <button type="button" class="icon-btn" data-step="1" title="Next">${ICONS.next}</button>
      </div>
      <button type="button" class="btn primary" data-close>Got it</button>
    </div>
  </div>`;
  m.hidden = false;
  showNews(0);
  $('.news', m).focus(); // not a button: it would open with a ring around it
}
let newsAt = 0;
function showNews(i) {
  if (!NEWS.items[i]) return;
  newsAt = i;
  const m = $('#newsModal');
  const last = NEWS.items.length - 1;
  $$('.news-art img', m).forEach((el, n) => el.classList.toggle('on', n === i));
  $('.news-text', m).textContent = NEWS.items[i].text;
  $('.news-count', m).textContent = `${i + 1} / ${last + 1}`;
  $('.news-nav', m).hidden = !last;
  const [prev, next] = $$('[data-step]', m);
  const had = document.activeElement;
  prev.disabled = i === 0;
  next.disabled = i === last;
  // An arrow that turns off would lose the focus.
  if (had === next && next.disabled) $('.news-foot .btn', m).focus();
  if (had === prev && prev.disabled) next.focus();
}
function closeNews() {
  $('#newsModal').hidden = true;
  $('#newsModal').innerHTML = '';
  if ($('#settingsModal').hidden) $('#input').focus();
}
// Opens it once after an update, in the first Rold tab. Not on a new install, where nothing is
// new, nor over something already being typed (then the next tab shows it).
async function newsAfterUpdate(stored) {
  const { newsSeen, settings: had, chats: talked } = await stored;
  const version = chrome.runtime.getManifest().version;
  if (NEWS.version !== version || newsSeen === version || $('#input').value) return false;
  await chrome.storage.local.set({ newsSeen: version });
  if (!had && !talked) return false;
  openNews();
  return true;
}

const updateWaiting = () => update?.state === 'available' || update?.state === 'ready';

// What is being done now, if anything, in Settings and in the notice.
function updateButton(busy) {
  updateStep = busy || '';
  renderNotice();
  drawUpdate();
}

// When a Rold tab opens or is looked at again, check for an update in the background. One check every
// five minutes is shared by all tabs (GitHub allows 60 an hour). Store installs update themselves.
const UPDATE_CHECK_EVERY = 5 * 60000;
async function autoCheckUpdate() {
  const mode = await installMode().catch(() => 'download');
  if (mode === 'store' || mode === 'managed') return;
  const version = chrome.runtime.getManifest().version;
  const { updateCheck } = await chrome.storage.local.get('updateCheck');
  let result = updateCheck?.version === version && Date.now() - updateCheck.at < UPDATE_CHECK_EVERY ? updateCheck.result : null;
  if (!result) {
    try { result = await checkForUpdate(); } catch { return; }
    await chrome.storage.local.set({ updateCheck: { at: Date.now(), version, result } });
  }
  if (updateStep) return; // the user is checking or installing
  setUpdate(result);
  updateButton();
}

// After the antivirus blocked installing a version into the folder, offer its zip instead.
let antivirusBlocked = ''; // that version
function setUpdate(result) {
  const was = update?.latest;
  update = result.state === 'available' && result.latest === antivirusBlocked ? { ...result, mode: 'download' } : result;
  // Settings is open on another version: what it says is about the old one.
  if (was && was !== update.latest && updateWaiting() && !$('#settingsModal').hidden) updateStatus('');
}

// Asks for the latest version now, whatever the last check said, and saves it for the other tabs.
async function lookForUpdate(wait = 20000) {
  const result = await Promise.race([checkForUpdate().catch((e) => { throw e instanceof TypeError ? new Error("Couldn't reach GitHub. Try again.") : e; }), new Promise((_, no) => setTimeout(() => no(new Error("GitHub didn't answer. Try again.")), wait))]);
  setUpdate(result);
  chrome.storage.local.set({ updateCheck: { at: Date.now(), version: chrome.runtime.getManifest().version, result } }).catch(() => {});
}
let checking = false; // by the Check for updates button
async function checkClick() {
  if (updateStep) return;
  checking = true;
  updateStatus('');
  updateButton('Checking…');
  bridgeStatus('');
  let failed = '';
  try {
    // Long enough to see that it did something.
    // The bridge is always asked, with or without a CLI connected: it may be old, or not set up for this Rold.
    await Promise.all([lookForUpdate().catch((err) => { failed = err.message || String(err); }), askBridge(), new Promise((r) => setTimeout(r, 500))]);
  } catch {}
  checking = false;
  updateButton();
  if (failed) updateStatus(failed, 'bad');
  else if (update.state === 'throttled') updateStatus('The browser checked a moment ago. Try again later.');
  else if (update.state === 'managed') updateStatus('Your organization manages updates for Rold.');
}

// Whether Rold is answering in any of its pages or running a routine: restarting now would cut it off.
async function roldBusy() {
  if (runs.size) return true;
  const { routineRuns = {} } = await chrome.storage.session.get('routineRuns').catch(() => ({}));
  if (Object.values(routineRuns).some((t) => Date.now() - t < 20 * 60000)) return true;
  return new Promise((resolve) => {
    const ch = new BroadcastChannel('rold-busy');
    let busy = false;
    ch.onmessage = (e) => { if (e.data?.busy) busy = true; };
    ch.postMessage({ ask: true });
    setTimeout(() => { ch.close(); resolve(busy); }, 250);
  });
}
const busyChannel = new BroadcastChannel('rold-busy');
busyChannel.onmessage = (e) => { if (e.data?.ask) busyChannel.postMessage({ busy: runs.size > 0 }); };

async function updateClick() {
  const state = update?.state;
  if (state === 'available' || state === 'ready') {
    if (await roldBusy()) return updateStatus('Rold is working on something. Update when it finishes.', 'bad');
  }
  try {
    if (state === 'ready') return chrome.runtime.reload();
    // A newer version may have come out since the last check. Without a quick answer, the one it found is
    // fine: the browser only lets Rold ask for its folder for a few seconds after the click.
    if (state === 'available') {
      updateButton('Checking…');
      await lookForUpdate(3000).catch(() => {});
      updateButton();
      if (update.state !== 'available') return updateStatus('');
    }
    if (state === 'available' && update.mode === 'folder') {
      updateStatus('');
      try {
        const done = await installIntoFolder(update, (step) => updateButton(step));
        if (!done) updateButton();
      } catch (err) {
        if (!(err instanceof UpdateBlocked)) throw err;
        antivirusBlocked = update.latest;
        update = { ...update, mode: 'download' };
        updateButton();
        updateStatus(`${err.message} Download the zip and unzip it over Rold's folder instead.`, 'bad');
      }
      return;
    }
    if (state === 'available') {
      await downloadUpdate(update);
      updateStatus(`Saved to Downloads/Rold. Unzip it over the folder Rold runs from, replacing the files, then reload Rold. Your chats and settings stay.`, 'good');
      return;
    }
  } catch (err) {
    updateButton();
    updateStatus(err.message || String(err), 'bad');
  }
}

function openRoutines() {
  const m = $('#settingsModal');
  m.innerHTML = `<div class="dialog" role="dialog" aria-label="Routines">
    <div class="dlg-head"><h2>Routines</h2><button class="icon-btn" data-close title="Close">${ICONS.x}</button></div>
    <div class="dlg-body">
      <section class="set-card r-card">
      <div class="routine-list" id="routineList"></div>
      <div id="routineForm"></div>
      <button type="button" class="btn small r-new" data-rnew>${ICONS.plus}<span>New routine</span></button>
      </section>
    </div>
  </div>`;
  m.hidden = false;
  renderRoutines();
}

// ---------------------------------------------------------------------------
// Share: the chat as one web page anyone can open, no Rold needed (see share.js).

let shareOpts = { ...SHARE_DEFAULTS };
let shareChatRef = null;
const shareDeps = () => ({ icons: ICONS, stepSummary, effortLabel: (k) => EFFORT_LABEL[k] || k, theme: settings.theme === 'system' ? '' : settings.theme });

async function openShare() {
  const c = chat;
  if (!c?.messages?.length) return;
  await loadPictures(c);
  if (chat !== c) return;
  shareChatRef = chat;
  shareOpts = { ...SHARE_DEFAULTS };
  const has = shareInventory(chat);
  const sw = (key, label, hint) => (has[key]
    ? `<label class="field row"><span>${label}${hint ? `<small>${hint}</small>` : ''}</span><input type="checkbox" class="switch" data-s="${key}" ${shareOpts[key] ? 'checked' : ''}></label>`
    : '');
  const m = $('#shareModal');
  m.innerHTML = `<div class="dialog share-dialog" role="dialog" aria-label="Share chat">
    <div class="dlg-head"><h2>Share chat</h2><button class="icon-btn" data-close title="Close">${ICONS.x}</button></div>
    <div class="dlg-body">
      ${has.steps || has.sources || has.visuals || has.files || has.screenshots ? `<section class="set-card">
        ${has.steps ? `<div class="field row"><span>Thought process</span>
          <select aria-label="Thought process" data-s="steps"><option value="none">Leave out</option><option value="summary" selected>Summary</option><option value="all">Every step</option></select></div>` : ''}
        ${sw('sources', 'Sources')}
        ${sw('visuals', 'Charts and visuals')}
        ${sw('files', 'Your attachments', 'Images and file names you attached')}
        ${sw('screenshots', 'Screenshots', 'Can show your tabs, accounts and messages')}
      </section>` : ''}
      <div class="share-preview-label">Preview</div>
      <iframe class="share-preview" id="sharePreview" sandbox="allow-scripts allow-popups" title="Preview of the shared page"></iframe>
    </div>
    <div class="dlg-foot">
      <button type="button" class="btn" data-share="export" title="A file another Rold can import, to go on with the chat there">Export for Rold</button>
      <button type="button" class="btn primary" data-share="file">${ICONS.file}<span>Download page</span></button>
    </div>
  </div>`;
  m.hidden = false;
  renderSharePreview();
}

let previewSeq = 0;
async function renderSharePreview() {
  const seq = ++previewSeq;
  // Without scripts (Firefox) the preview can't look at the system's theme by itself.
  const html = await buildShareHTML(shareChatRef, shareOpts, { ...shareDeps(), ...(CAN_RUN_VISUALS ? {} : { theme: isDark() ? 'dark' : 'light' }) });
  const f = $('#sharePreview');
  if (!f || seq !== previewSeq) return;
  if (!CAN_RUN_VISUALS) {
    // No sandbox page to run scripts in (Firefox): show the page without them. The file itself
    // still draws its charts when opened.
    f.setAttribute('sandbox', 'allow-popups allow-popups-to-escape-sandbox');
    f.srcdoc = html;
    return;
  }
  // visual.html is the sandboxed page that runs scripts: it shows the page exactly as the file will.
  f.onload = () => f.contentWindow?.postMessage({ type: 'rold-doc', html }, '*');
  f.src = chrome.runtime.getURL('visual.html');
}

function closeShare() {
  $('#shareModal').hidden = true;
  $('#shareModal').innerHTML = '';
  shareChatRef = null;
}

function saveAs(name, content, type) {
  const url = URL.createObjectURL(new Blob([content], { type }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}

// ---- Export and import (Settings → Data; one chat from Share) ----
const count = (n, what) => `${n} ${what}${n === 1 ? '' : 's'}`;
async function exportAll() {
  const list = Object.values(chats).filter((c) => c.messages?.length)
    .map((c) => ({ ...c, messages: c.messages.map((m) => ({ ...m, ...(m.files ? { files: m.files.map((f) => ({ ...f })) } : {}) })) }));
  for (const c of list) await loadPictures(c);
  const facts = $('#exportFacts').checked ? (await getMemories()).map(({ text, site }) => ({ text, ...(site ? { site } : {}) })) : null;
  if (!list.length && !facts?.length) return toast('There are no chats to export yet.');
  saveAs(`Rold chats ${new Date().toLocaleDateString('en-CA')}.json`, exportFile(list, { facts }), 'application/json');
  toast(`Exported ${count(list.length, 'chat')}${facts?.length ? ` and ${count(facts.length, 'fact')}` : ''}. The file has all that's in them, screenshots too: keep it somewhere private.`);
}
async function importFiles(files) {
  let added = 0, same = 0, learned = 0;
  const failed = [];
  for (const file of files) {
    try {
      const got = readExport(await file.text());
      const plan = toAdd({ ...(await getChats()), ...chats }, got.chats);
      if (plan.add.length) await saveChats(plan.add);
      for (const c of plan.add) chats[c.id] = c;
      added += plan.add.length;
      same += plan.same;
      if (got.facts.length) await updateMemories((l) => {
        const fresh = factsToAdd(l, got.facts);
        learned += fresh.length;
        return [...l, ...fresh.map((x) => ({ id: 'm' + uid(), kind: 'core', created: Date.now(), updated: Date.now(), ...x }))];
      });
    } catch (e) { failed.push(`Couldn't import ${file.name}: ${e.message}`); }
  }
  renderChatList();
  const done = [added && count(added, 'chat'), learned && count(learned, 'fact')].filter(Boolean).join(' and ');
  toast([done && `Imported ${done}.`, same && `${count(same, 'chat')} already here.`, ...failed].filter(Boolean).join(' ') || 'There was nothing to import.');
}

async function doShare(how, btn) {
  const c = shareChatRef;
  if (!c) return;
  if (how === 'export') {
    saveAs(shareFileName(c).replace(/html$/, 'json'), exportFile([c], { share: shareOpts }), 'application/json');
    closeShare();
    return toast('Saved. Any Rold can import it from Settings.');
  }
  try {
    btn.disabled = true;
    const html = await buildShareHTML(c, shareOpts, shareDeps());
    const name = shareFileName(c);
    saveAs(name, html, 'text/html');
    closeShare();
    toast('Saved. Send the file to anyone: it opens in any browser.');
  } catch (e) {
    toast(`Couldn't share: ${e.message}`);
  } finally {
    if (btn) btn.disabled = false;
  }
}

function bindShare() {
  const m = $('#shareModal');
  $('#shareChat').addEventListener('click', openShare);
  m.addEventListener('click', (e) => {
    if (e.target === m || e.target.closest('[data-close]')) return closeShare();
    const b = e.target.closest('[data-share]');
    if (b) doShare(b.dataset.share, b);
  });
  m.addEventListener('change', (e) => {
    const k = e.target.dataset?.s;
    if (!k) return;
    shareOpts[k] = e.target.type === 'checkbox' ? e.target.checked : e.target.value;
    renderSharePreview();
  });
}

function refreshTabDots() {
  $$('#settingsModal .tab').forEach((t) => {
    const on = isConfigured(settings, t.dataset.tab);
    const dot = $('.ok', t);
    if (on && !dot) t.insertAdjacentHTML('beforeend', `<span class="ok" title="Connected">${ICONS.check}</span>`);
    if (!on && dot) dot.remove();
  });
  // "Use <provider>" stays greyed out until it has a key (or sign-in) and a chosen model, and
  // until something differs from what is in use.
  $$('#settingsModal .pane').forEach((p) => {
    const btn = $('[data-use]', p);
    if (!btn) return;
    const why = useBlock(p.dataset.pane);
    btn.disabled = !!why;
    if (why) btn.title = why; else btn.removeAttribute('title');
  });
}

// The account and choices in use: "Use <provider>" stays greyed out until something changes.
const useSnap = (key) => {
  const c = settings.providers[key];
  return JSON.stringify([key, c.model || '']);
};
let usedSnap = '';

// Why a provider can't be used yet ('' when it can).
function useBlock(key) {
  const cfg = settings.providers[key];
  if (!hasCredentials(cfg)) return 'Connect first';
  if (!cfg.model) return 'Choose a model first';
  return key === settings.provider && useSnap(key) === usedSnap ? 'Already in use' : '';
}

function modelsStale(cfg) {
  const list = cfg.models || [];
  // cfg.vision (which models take images) arrived in 0.8.1: refresh lists saved before that.
  return !list.length || !cfg.efforts || !cfg.vision;
}

// Providers add models all the time: the lists of connected accounts are asked for again in the
// background, when Rold opens or a list is about to be seen, if older than maxAge. Whatever goes
// wrong, the list already there and the connection stay as they are.
const HOUR = 3600000;
// A bridge too old for Rold, or whose CLI fails, still says which one it is: keep that, so its
// update is offered instead of the list just staying old.
// Several CLIs answer at about the same time: their changes to the stored settings go one by one.
let storing = Promise.resolve();
function updateStored(change) {
  storing = storing.catch(() => {}).then(async () => {
    const stored = await getSettings();
    if (change(stored) !== false) await saveSettings(stored);
  });
  return storing;
}
async function noteBridge(host) {
  if (!host || settings.bridgeHost === host) return;
  settings.bridgeHost = host;
  await updateStored((s) => { s.bridgeHost = host; });
  renderNotice();
}
const refreshTried = {}; // provider -> when this page last asked
const refreshing = {}; // provider -> the request under way
function refreshModels(key, maxAge = HOUR) {
  if (refreshing[key]) return refreshing[key];
  const cfg = settings.providers[key];
  if (!hasCredentials(cfg)) return Promise.resolve();
  // Until the bridge is known to be the newest, ask each time Rold opens: it may have been updated by hand.
  if (!(settings.bridgeHost >= BRIDGE.host)) maxAge = Math.min(maxAge, refreshTried[key] ? 60000 : 0);
  if (Date.now() - Math.max(cfg.modelsAt || 0, refreshTried[key] || 0) < maxAge) return Promise.resolve();
  refreshTried[key] = Date.now();
  refreshing[key] = askModels(key, cfg).catch(() => {}).finally(() => {
    delete refreshing[key];
    redrawModels(key);
  });
  return refreshing[key];
}

// Choosing a model always asks every CLI again, so the list is the one the accounts have now. A CLI
// installed since is connected too.
function refreshAllModels() {
  Object.keys(PROVIDERS).forEach((k) => refreshModels(k, 0));
  if (settings.bridge) autoConnect();
}

// Redraws a provider's list where it is on screen, leaving it scrolled where it was.
function redrawModels(key) {
  const menu = $('#modelMenu');
  if (key === settings.provider && !menu.hidden) {
    const top = menu.scrollTop;
    renderModelMenu();
    fitMenu(menu);
    menu.scrollTop = top;
  }
  redrawPicker(key);
}

async function askModels(key, cfg) {
  const seq = loadSeq[key] || 0;
  const draft = structuredClone(cfg);
  let models = [];
  try { models = await listModels(key, draft); } catch (err) { return noteBridge(err.host); }
  if (!models.length || seq !== (loadSeq[key] || 0)) return; // Settings loaded it meanwhile
  const fresh = { models, modelsAt: Date.now() };
  for (const f of ['efforts', 'vision', 'version']) if (draft[f]) fresh[f] = draft[f];
  // Only these fields are written, over what is stored now: the user may have changed something
  // here or in another tab while the list loaded. The model in use is never changed.
  const put = (s) => {
    const c = s.providers[key];
    if (!hasCredentials(c)) return false;
    const kept = c.model && !models.includes(c.model) ? c.efforts?.[c.model] : null;
    if (draft.host) s.bridgeHost = draft.host;
    Object.assign(c, fresh, kept ? { efforts: { ...fresh.efforts, [c.model]: kept } } : {});
    return true;
  };
  if (!put(settings)) return;
  await updateStored(put);
  renderModelPill();
  renderNotice();
}

// Connects a CLI and loads its model list.
// quiet: an automatic try to connect a CLI (see autoConnect), which shows nothing if it fails.
const loadSeq = {};
const quietErr = {};
async function loadModels(key, { quiet = false } = {}) {
  const cfg = settings.providers[key];
  const pane = () => $(`#settingsModal .pane[data-pane="${key}"]`);
  const setStatus = (cls, text) => {
    const s = pane() && $('[data-status]', pane());
    if (s) { s.className = `status ${cls}`; s.textContent = text; }
  };
  const seq = (loadSeq[key] = (loadSeq[key] || 0) + 1);
  if (!quiet) setStatus('', 'Connecting');
  let ok = false;
  const bridgeWas = settings.bridge;
  try {
    const models = await listModels(key, cfg);
    if (seq !== loadSeq[key]) return false; // a newer load won
    cfg.models = models;
    cfg.modelsAt = Date.now();
    if (!models.includes(cfg.model)) cfg.model = ''; // never pick one for the user
    setStatus('good', `Connected, ${models.length} models`);
    // First connected account: start using it right away, unless a model is already chosen in another
    // CLI that is still to connect (an account Rold had before 1.4.0 moved there).
    const now = settings.providers[settings.provider];
    if (!hasCredentials(now) && !now.model) settings.provider = key;
    settings.bridge = true;
    bridgeMissing = false;
    settings.bridgeHost = cfg.host;
    ok = true;
  } catch (err) {
    if (seq !== loadSeq[key]) return false;
    // Any answer but "not set up" / "out of date" means the bridge is there (the CLI may not be).
    settings.bridge = !BRIDGE_MISSING.test(err.message);
    if (err.missing) bridgeMissing = true;
    await noteBridge(err.host);
    if (quiet) quietErr[key] = err.message;
    else setStatus('bad', err.message);
  }
  if (quiet && !ok && settings.bridge === bridgeWas) return false;
  await saveSettings(settings);
  const p = pane();
  // The connection line (Connected / Connect) and the setup help change with the result; when
  // the bridge turns up (or goes), every CLI's tab drops (or shows) the setup command.
  if (settings.bridge !== bridgeWas) Object.keys(PROVIDERS).forEach((k) => k !== key && redrawCliSetup(k));
  redrawCliSetup(key);
  if (p) {
    redrawPicker(key);
    refreshTabDots();
  }
  renderModelPill();
  renderNotice();
  return ok;
}

// ---- The update notice ----
// A line over the message box: a new Rold version first; once Rold is current, a newer bridge. Both
// are updated in Settings → Updates. Rold knows which bridge is the newest (BRIDGE, see agent.js) and which one answered.
let updateChecked = false; // Rold's own version was looked at: the bridge waits for it
let updateStep = ''; // what an update of Rold is doing now
const updateId = () => update?.latest || update?.state || '';
let bridgeBusy = '';
let bridgeMissing = false; // this copy of Rold asked for the bridge and the browser found none it can use
const bridgeWaiting = () => updateChecked && !updateWaiting() && bridgeOutdated(settings.bridgeHost);

// Asks the bridge which one it is. Settings → Updates shows what comes of it.
async function askBridge() {
  try {
    const host = await bridgeVersion();
    bridgeMissing = false;
    await noteBridge(host);
    return host;
  } catch (err) {
    bridgeMissing = !!err.missing;
    if (!bridgeMissing) bridgeStatus(err.message, 'bad');
    return 0;
  } finally { renderNotice(); }
}

// The bridge's row in Settings → Updates. Empty until Rold has looked for one. It can be updated before Rold:
// any Rold works with a newer bridge.
function bridgeRow() {
  const host = settings.bridgeHost;
  if (!host && !bridgeMissing) return '';
  const name = `<span>Bridge${bridgeMissing ? '' : ` ${esc(host)}`}</span>`;
  if (!bridgeMissing && !bridgeOutdated(host)) return `${name}<span class="up-fine">Up to date</span>`;
  const does = bridgeMissing || !bridgeSelfUpdates(host) ? 'Copy command' : 'Update';
  return `${name}<span class="up-fine">${bridgeMissing ? 'Not set up for this copy of Rold' : `${BRIDGE.host} is available`}</span>
    <button type="button" class="btn small up-cta" data-bridgeup ${bridgeBusy ? 'disabled' : ''}>${bridgeBusy || does}</button>`;
}
const bridgeStatus = (text, kind) => updateStatus(text, kind, 'bridgestatus');

function renderNotice() {
  const waiting = bridgeWaiting();
  const el = $('#notice');
  const rold = updateWaiting();
  const btn = $('#openSettings');
  btn.classList.toggle('has-update', rold || waiting);
  btn.title = rold ? (update.latest ? `${update.latest} is available!` : 'An update is available') : waiting ? 'New bridge version available' : '';
  el.hidden = rold ? settings.updateSkipped === updateId() : !waiting || settings.bridgeSkipped === BRIDGE.host;
  const step = rold ? updateStep : bridgeBusy;
  el.innerHTML = el.hidden ? '' : `<span>New ${rold ? 'Rold' : 'bridge'} version available, please update.</span>
    <button type="button" class="btn small up-cta" data-upset="${rold ? 'rold' : 'bridge'}" ${step ? 'disabled' : ''}>${esc(step || 'Settings')}</button>
    <button type="button" class="icon-btn" data-uplater title="Not now">${ICONS.x}</button>`;
  const row = $('#settingsModal [data-bridgerow]');
  if (row) { row.innerHTML = bridgeRow(); row.hidden = !row.innerHTML; }
}

async function bridgeClick() {
  if (bridgeBusy) return;
  const missing = bridgeMissing;
  const done = async (host) => {
    bridgeMissing = false;
    await noteBridge(host);
    bridgeStatus(missing ? 'Bridge ready.' : 'Bridge updated.', 'good');
    for (const k of Object.keys(PROVIDERS)) { delete refreshTried[k]; refreshModels(k, 0); }
    autoConnect();
  };
  if (missing || !bridgeSelfUpdates(settings.bridgeHost)) {
    try { await navigator.clipboard.writeText(bridgeCmd()); } catch { return bridgeStatus("Couldn't copy. Try again.", 'bad'); }
    bridgeStatus('Copied. Paste it in a terminal and press Enter.', 'good');
    // Notice when it ran, for a few minutes.
    bridgeBusy = 'Waiting for it to run';
    renderNotice();
    for (let i = 0; i < 30 && bridgeBusy; i++) {
      await new Promise((r) => setTimeout(r, 6000));
      const host = await bridgeVersion().catch(() => 0);
      if (host && !bridgeOutdated(host)) { await done(host); break; }
    }
    bridgeBusy = '';
    return renderNotice();
  }
  bridgeBusy = 'Updating';
  bridgeStatus('');
  renderNotice();
  try { await done(await updateBridge()); } catch (err) { bridgeStatus(`Couldn't update the bridge: ${err.message}`, 'bad'); }
  bridgeBusy = '';
  renderNotice();
}

// The bridge's answers that mean the setup command still has to run.
const BRIDGE_MISSING = /isn't set up|out of date/;

// Redraws a CLI tab's connection line (Connected / the setup steps and Connect).
function redrawCliSetup(key) {
  const field = $(`#settingsModal .pane[data-pane="${key}"] .cli-setup`);
  if (!field) return;
  const tmp = document.createElement('div');
  tmp.innerHTML = localField(key);
  field.replaceWith(tmp.firstElementChild);
}

// Once Rold's bridge is set up (the command ran once, for any CLI), the CLIs connect by themselves:
// when Settings opens, and every few seconds while Settings is open, for every CLI that isn't
// connected yet (so all of them connect right after the command runs). Never picks a model.
const autoBusy = new Set();
async function autoConnect(keys = Object.keys(PROVIDERS)) {
  const todo = keys.filter((k) => !settings.providers[k].connected && !autoBusy.has(k));
  if (!todo.length || !nativeRuntime()) return;
  await Promise.all(todo.map(async (k) => {
    autoBusy.add(k);
    redrawCliSetup(k); // "Connecting" once the bridge is known to be there
    try { await loadModels(k, { quiet: true }); } finally { autoBusy.delete(k); redrawCliSetup(k); }
  }));
}

let autoTimer = 0;
function watchCliSetup() {
  clearInterval(autoTimer);
  autoTimer = setInterval(() => {
    if ($('#settingsModal').hidden) return clearInterval(autoTimer);
    // Keep trying while the bridge isn't set up (or one CLI hasn't been tried since it was);
    // a CLI that isn't installed waits for Connect.
    autoConnect(Object.keys(PROVIDERS).filter((k) => !quietErr[k] || BRIDGE_MISSING.test(quietErr[k])));
  }, 3000);
}

// ---- Blocked sites (Settings → Privacy) ----

// "https://www.MyBank.com/login" → "mybank.com"
function siteHost(text) {
  let s = text.trim().toLowerCase();
  if (!s) return '';
  try { if (/^[a-z][a-z0-9+.-]*:\/\//.test(s)) s = new URL(s).hostname; } catch {}
  return s.replace(/^www\./, '').replace(/[/?#].*$/, '').replace(/:\d+$/, '');
}

function renderBlocked() {
  const el = $('#blockList');
  if (!el) return;
  el.innerHTML = (settings.privacy?.blocked || [])
    .map((h) => `<div class="mem-item"><span class="mem-text">${esc(h)}</span>
      <button type="button" class="icon-btn" data-unblock="${esc(h)}" title="Unblock">${ICONS.trash}</button></div>`)
    .join('');
}

async function setBlocked(list) {
  settings.privacy = { ...settings.privacy, blocked: list };
  setBlockedSites(list);
  await saveSettings(settings);
  renderBlocked();
}

// The Instructions box and each fact are as tall as their text.
function fitInstr(t) {
  if (!t || !t.offsetParent) return; // a hidden pane has no size yet
  t.style.height = 'auto';
  t.style.height = t.scrollHeight + 'px';
}

// ---- Memory (Settings) ----

async function renderMemories() {
  const el = $('#memList');
  if (!el) return;
  const list = (await getMemories()).sort((a, b) => (b.updated || b.created) - (a.updated || a.created));
  el.innerHTML = list
    .map((m) => `<div class="mem-item" data-mid="${esc(m.id)}">
      <textarea class="mem-text" rows="1" spellcheck="false">${esc(m.text)}</textarea>${m.site ? `
      <span class="mem-site" title="Rold uses this on ${esc(m.site)}">${esc(m.site)}</span>` : ''}
      <button type="button" class="icon-btn" data-memdel="${esc(m.id)}" title="Forget">${ICONS.trash}</button></div>`)
    .join('');
  $$('.mem-text', el).forEach(fitInstr);
}

async function updateMemories(fn) {
  await saveMemories(fn(await getMemories()));
  renderMemories();
}

// ---- Routines ----

const fmtWhen = (ts) => new Date(ts).toLocaleString([], { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

async function renderRoutines() {
  const el = $('#routineList');
  if (!el) return;
  const list = Object.values(await getRoutines()).sort((a, b) => a.created - b.created);
  if (!list.length) {
    el.innerHTML = '<p class="r-empty">No routines yet. Add one here, or ask in a chat to do something on a schedule.</p>';
    return;
  }
  el.innerHTML = list
    .map((r) => `<div class="routine ${r.active ? '' : 'paused'}" data-rid="${esc(r.id)}">
      <div class="r-head">
        <div class="r-main"><span class="r-name">${esc(r.name)}</span>
          <span class="r-sched">${esc(describeSchedule(r.schedule))}${r.kind === 'heartbeat' ? ', same chat' : ''}. ${r.active ? (r.nextRun ? `Next ${esc(fmtWhen(r.nextRun))}` : 'Scheduled') : 'Paused'}</span></div>
        <div class="r-btns">
          <button type="button" class="icon-btn" data-rrun title="Run now">${ICONS.play}</button>
          <button type="button" class="icon-btn" data-rtoggle title="${r.active ? 'Pause' : 'Resume'}">${r.active ? ICONS.pause : ICONS.retry}</button>
          <button type="button" class="icon-btn" data-redit title="Edit">${ICONS.compose}</button>
          <button type="button" class="icon-btn" data-rdel title="Delete">${ICONS.trash}</button>
        </div>
      </div>
      ${r.runs?.length ? `<div class="r-runs">${r.runs.slice(0, 5)
        .map((x) => `<button type="button" class="r-run s-${esc(String(x.status).replace(/\s+/g, '-'))}" ${x.chatId ? `data-rchat="${esc(x.chatId)}"` : 'disabled'} title="${esc(x.note || '')}">${esc(String(x.status)[0].toUpperCase() + String(x.status).slice(1))} ${esc(fmtWhen(x.ts))}</button>`)
        .join('')}</div>` : ''}
    </div>`)
    .join('');
}

const localInput = (ts) => {
  const d = new Date(ts);
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
};

function routineForm(r) {
  const s = normalizeSchedule(r?.schedule || { type: 'daily', time: '09:00' });
  const opt = (v, l, cur) => `<option value="${v}" ${String(cur) === String(v) ? 'selected' : ''}>${l}</option>`;
  const at = localInput(s.type === 'once' && s.at ? s.at : Date.now() + 3600000);
  return `<div class="routine-form" data-rform="${esc(r?.id || '')}">
    <label class="field"><span>Name</span><input data-r="name" value="${esc(r?.name || '')}" autocomplete="off"></label>
    <label class="field"><span>Instructions</span><textarea data-r="instructions" rows="3">${esc(r?.instructions || '')}</textarea></label>
    <div class="field"><span>Schedule</span>
      <div class="key-row r-sched-row">
        <select data-r="type">${opt('interval', 'Every', s.type)}${opt('daily', 'Daily', s.type)}${opt('weekdays', 'Weekdays', s.type)}${opt('weekly', 'Weekly', s.type)}${opt('once', 'Once', s.type)}</select>
        <select data-r="day" ${s.type === 'weekly' ? '' : 'hidden'}>${DAYS.map((d, i) => opt(i, d, s.day ?? 1)).join('')}</select>
        <input data-r="time" type="time" value="${s.time || '09:00'}" ${s.type === 'interval' || s.type === 'once' ? 'hidden' : ''}>
        <input data-r="at" type="datetime-local" value="${at}" ${s.type === 'once' ? '' : 'hidden'}>
        <select data-r="minutes" ${s.type === 'interval' ? '' : 'hidden'}>${[[15, '15 minutes'], [30, '30 minutes'], [60, 'hour'], [120, '2 hours'], [180, '3 hours'], [360, '6 hours'], [720, '12 hours']]
          .map(([v, l]) => opt(v, l, s.minutes || 60)).join('')}</select>
      </div>
    </div>
    <div class="pane-actions"><button type="button" class="btn primary small" data-rsave>Save</button><button type="button" class="btn small" data-rcancel>Cancel</button><span class="status" data-rstatus></span></div>
  </div>`;
}

async function saveRoutineForm(form) {
  const v = (k) => $(`[data-r="${k}"]`, form).value.trim();
  const name = v('name');
  const instructions = v('instructions');
  if (!name || !instructions) {
    const s = $('[data-rstatus]', form);
    s.className = 'status bad';
    s.textContent = 'Add a name and instructions.';
    return;
  }
  const atTs = new Date(v('at')).getTime();
  const schedule = normalizeSchedule({ type: v('type'), time: v('time'), day: v('day'), minutes: v('minutes'), at: Number.isFinite(atTs) ? atTs : undefined });
  const existing = form.dataset.rform ? (await getRoutines())[form.dataset.rform] : null;
  const r = existing
    ? { ...existing, name, instructions, schedule, ...(schedule.type === 'once' ? { active: true } : {}), nextRun: existing.active || schedule.type === 'once' ? nextRunTime(schedule) : existing.nextRun }
    : { id: 'r' + uid(), name, instructions, kind: 'cron', schedule, active: true, created: Date.now(), nextRun: nextRunTime(schedule), runs: [] };
  await saveRoutine(r);
  $('#routineForm').innerHTML = '';
  renderRoutines();
}

function showPane(key) {
  $$('#settingsModal .tab').forEach((t) => t.classList.toggle('active', t.dataset.tab === key));
  $$('#settingsModal .pane').forEach((p) => (p.hidden = p.dataset.pane !== key));
  fitInstr($('#settingsModal .instr'));
}


function bindSettings() {
  const m = $('#settingsModal');
  m.addEventListener('click', async (e) => {
    if (!e.target.closest('[data-modelpick]')) $$('.mp-list:not([hidden])', m).forEach((l) => togglePicker(l.parentElement, false));
    if (e.target === m || e.target.closest('[data-close]')) { m.hidden = true; renderModelPill(); return; }
    const tab = e.target.closest('[data-tab]');
    if (tab) return showPane(tab.dataset.tab);

    // Blocked sites (added with Enter, see the keydown listener)
    const unblock = e.target.closest('[data-unblock]');
    if (unblock) return setBlocked((settings.privacy?.blocked || []).filter((h) => h !== unblock.dataset.unblock));

    // Memory (facts are added with Enter, see the keydown listener)
    const memDel = e.target.closest('[data-memdel]');
    if (memDel) return updateMemories((l) => l.filter((x) => x.id !== memDel.dataset.memdel));

    // Routines
    if (e.target.closest('[data-rnew]')) {
      $('#routineForm').innerHTML = routineForm(null);
      return $('#routineForm [data-r="name"]').focus();
    }
    if (e.target.closest('[data-rcancel]')) { $('#routineForm').innerHTML = ''; return; }
    if (e.target.closest('[data-rsave]')) return saveRoutineForm(e.target.closest('.routine-form'));
    const rchat = e.target.closest('[data-rchat]');
    if (rchat) {
      chats = await getChats();
      if (!chats[rchat.dataset.rchat]) return toast('That chat was deleted.');
      m.hidden = true;
      renderModelPill();
      return openChat(rchat.dataset.rchat);
    }
    const rEl = e.target.closest('[data-rid]');
    if (rEl) {
      const id = rEl.dataset.rid;
      const r = (await getRoutines())[id];
      if (!r) return renderRoutines();
      if (e.target.closest('[data-rrun]')) {
        const res = await chrome.runtime.sendMessage({ type: 'runRoutine', id }).catch((err) => ({ ok: false, error: err.message }));
        toast(res?.ok ? `Running “${r.name}”` : res?.error || 'Could not start the routine.');
        return renderRoutines();
      }
      if (e.target.closest('[data-rtoggle]')) {
        await saveRoutine({ ...r, active: !r.active, nextRun: !r.active ? nextRunTime(r.schedule) : r.nextRun });
        return renderRoutines();
      }
      if (e.target.closest('[data-redit]')) { $('#routineForm').innerHTML = routineForm(r); return; }
      if (e.target.closest('[data-rdel]')) {
        if (!confirm(`Delete the routine “${r.name}”?`)) return;
        await deleteRoutine(id);
        return renderRoutines();
      }
    }

    const pane = e.target.closest('.pane');
    if (e.target.closest('[data-bridgeup]')) return bridgeClick();
    const pick = e.target.closest('[data-modelpick]');
    if (pick) {
      const item = e.target.closest('[data-model]');
      if (!item) {
        if (!e.target.closest('[data-mpopen]')) return;
        togglePicker(pick);
        if (!$('.mp-list', pick).hidden) refreshAllModels();
        return;
      }
      settings.providers[pane.dataset.pane].model = item.dataset.model;
      togglePicker(pick, false);
      redrawPicker(pane.dataset.pane);
      $('.mp-btn', pick).focus();
      refreshTabDots();
      saveSettings(settings);
      return renderModelPill();
    }
    const copyCmd = e.target.closest('[data-copycmd]');
    if (copyCmd) {
      navigator.clipboard.writeText(bridgeCmd()).then(() => {
        copyCmd.textContent = 'Copied';
        setTimeout(() => { copyCmd.textContent = 'Copy'; }, 1500);
      }).catch(() => toast("Couldn't copy. Select the command and copy it."));
      return;
    }
    if (e.target.closest('[data-loadmodels]')) return loadModels(pane.dataset.pane);
    if (e.target.closest('[data-use]')) {
      const key = pane.dataset.pane;
      const cfg = settings.providers[key];
      if (!isConfigured(settings, key)) {
        const s = $('[data-status]', pane);
        s.className = 'status bad';
        s.textContent = hasCredentials(cfg) ? 'Choose a model first.' : 'Connect first.';
        return;
      }
      settings.provider = key;
      usedSnap = useSnap(key);
      refreshTabDots();
      renderModelPill();
      toast(`Using ${modelName(cfg.model)} on ${PROVIDERS[key].label}`);
      return saveSettings(settings);
    }
    if (e.target.closest('[data-folder]')) return chooseFolder();
    if (e.target.closest('[data-exaadd]')) {
      $('[data-exarow]', m).innerHTML = exaRow(true);
      return $('[data-exarow] input', m).focus();
    }
    if (e.target.closest('[data-exadel]')) {
      if (!confirm('Remove your Exa API key?')) return;
      settings.exaKey = '';
      $('[data-exarow]', m).innerHTML = exaRow();
      return saveSettings(settings);
    }
    if (e.target.closest('[data-update]')) return updateClick();
    if (e.target.closest('[data-check]')) return checkClick();
    if (e.target.closest('[data-news]')) return openNews();
    if (e.target.closest('[data-import]')) return $('#importFile').click();
    if (e.target.closest('[data-export]')) return exportAll();
    if (e.target.closest('[data-clear]')) {
      if (!confirm('Delete all chats? This cannot be undone.')) return;
      runs.forEach((r) => r.controller.abort());
      for (const k in queues) delete queues[k];
      await clearChats();
      tabsChannel.postMessage({ cleared: true });
      chats = {};
      newChat();
      toast('All chats deleted.');
    }
  });

  // Memory edits save when the field loses focus.
  m.addEventListener('change', (e) => {
    if (e.target.id === 'importFile') { importFiles([...e.target.files]); e.target.value = ''; return; }
    const t = e.target.closest('.mem-text');
    if (!t) return;
    const id = t.closest('[data-mid]').dataset.mid;
    const text = t.value.replace(/\s+/g, ' ').trim();
    updateMemories((l) => (text ? l.map((x) => (x.id === id ? { ...x, text, updated: Date.now() } : x)) : l.filter((x) => x.id !== id)));
  });

  // The Exa key and the folder save as they're written; leaving their box shows them as saved.
  m.addEventListener('focusout', (e) => {
    if (e.target.dataset.g === 'exaKey' && document.hasFocus()) $('[data-exarow]', m).innerHTML = exaRow();
    if (e.target.dataset.g === 'folder' && document.hasFocus()) $('[data-folderrow]', m).innerHTML = folderRow();
  });

  // Enter in "Add a fact" / "Block a site" adds it.
  m.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter' || e.isComposing) return;
    if (e.target.matches('textarea.mem-text')) { e.preventDefault(); return e.target.blur(); } // a fact is one line of text: Enter saves it
    if (/^(exaKey|folder)$/.test(e.target.dataset.g)) return e.target.blur();
    if (e.target.id === 'memNew') {
      e.preventDefault();
      const text = e.target.value.trim();
      if (!text) return;
      e.target.value = '';
      updateMemories((l) => [...l, { id: 'm' + uid(), text, kind: 'core', created: Date.now(), updated: Date.now() }]);
      return;
    }
    if (e.target.id !== 'blockNew') return;
    e.preventDefault();
    const host = siteHost(e.target.value);
    if (!host) return;
    e.target.value = '';
    const now = settings.privacy?.blocked || [];
    setBlocked(now.includes(host) ? now : [...now, host]);
  });

  m.addEventListener('input', (e) => {
    if (e.target.matches('.instr, textarea.mem-text')) fitInstr(e.target);
    const f = e.target.dataset.f;
    const g = e.target.dataset.g;
    const mk = e.target.dataset.m;
    if (e.target.dataset.r === 'type') {
      const form = e.target.closest('.routine-form');
      const type = e.target.value;
      $('[data-r="day"]', form).hidden = type !== 'weekly';
      $('[data-r="time"]', form).hidden = type === 'interval' || type === 'once';
      $('[data-r="minutes"]', form).hidden = type !== 'interval';
      $('[data-r="at"]', form).hidden = type !== 'once';
      return;
    }
    const xk = e.target.dataset.x;
    if (xk) {
      // Bookmarks and recently closed tabs are optional permissions, asked for on this click.
      const on = e.target.checked;
      const perm = { permissions: [xk] };
      (on ? chrome.permissions.request(perm) : chrome.permissions.remove(perm).then(() => false))
        .then((granted) => {
          settings.extras = { ...settings.extras, [xk]: !!granted };
          e.target.checked = !!granted;
          saveSettings(settings);
          if (on && !granted) toast(`${BROWSER} did not grant that permission.`);
        }, (err) => { e.target.checked = false; toast(err.message); });
      return;
    }
    if (mk) {
      const val = e.target.type === 'checkbox' ? e.target.checked : e.target.value;
      settings.memory = { ...settings.memory, [mk]: val };
      if (mk === 'reads' && !val) clearReads().catch(() => {}); // turned off: forget the pages it kept
      if (mk === 'history' && val) {
        // Browsing history is an optional permission: ask the browser for it now (needs this click).
        chrome.permissions.request({ permissions: ['history'] }).then((granted) => {
          if (granted) return;
          settings.memory = { ...settings.memory, history: false };
          e.target.checked = false;
          saveSettings(settings);
        }, () => {});
      }
      saveSettings(settings);
      return;
    }
    if (f) {
      const key = e.target.closest('.pane').dataset.pane;
      settings.providers[key][f] = e.target.value.trim();
      refreshTabDots();
    } else if (g) {
      settings[g] = e.target.type === 'checkbox' ? e.target.checked : e.target.value;
      if (g === 'theme') applyTheme();
      if (g === 'exaKey' && e.inputType === 'insertFromPaste') e.target.blur(); // pasted whole: done
    } else return;
    saveSettings(settings);
    renderModelPill();
  });
}

// ---------------------------------------------------------------------------
// Events

function bind() {
  $('#topTitle').addEventListener('click', editTitle);
  bindShare();
  const input = $('#input');
  // Codex gets going while the user types (it needs a moment before its first answer).
  input.addEventListener('input', () => { autosize(); updateSendBtn(); if (inputMode === 'chat' && !controller && input.value.trim()) warmAgent(settings); });
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Tab' && !e.shiftKey && !e.ctrlKey && !e.altKey && !e.metaKey && !e.isComposing && !chat?.messages?.length) {
      e.preventDefault();
      setInputMode(inputMode === 'chat' ? 'search' : 'chat');
      return;
    }
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
      e.preventDefault();
      // While working, Enter on an empty box does nothing (the button stops the task).
      if (controller && !input.value.trim()) return;
      $('#composer').requestSubmit();
    }
  });
  $('#modeSwitch').addEventListener('click', (e) => {
    const b = e.target.closest('[data-im]');
    if (b) { setInputMode(b.dataset.im); input.focus(); }
  });
  $('#composer').addEventListener('submit', (e) => {
    e.preventDefault();
    const text = input.value.trim();
    if (inputMode === 'search' && text) return webSearch(text);
    if (controller || runningElsewhere(chat)) {
      if (text) followUp(text);
      else stopCurrent();
    } else send(input.value);
  });
  $('#pauseBtn').addEventListener('click', () => {
    if (run?.paused) resumeRun();
    else pauseRun('You have control of the browser. The agent waits until you resume.');
  });
  $('#queueRow').addEventListener('click', (e) => {
    const b = e.target.closest('[data-unqueue]');
    if (!b) return;
    queue.splice(+b.dataset.unqueue, 1);
    renderQueue();
  });
  // Closing or leaving this page would stop the tasks running in it.
  window.addEventListener('beforeunload', (e) => {
    if (runs.size) { e.preventDefault(); e.returnValue = ''; }
  });

  // Attachments: paperclip, paste and drop.
  $('#attachBtn').addEventListener('click', () => $('#fileInput').click());
  $('#fileInput').addEventListener('change', (e) => { addFiles(e.target.files); e.target.value = ''; input.focus(); });
  input.addEventListener('paste', (e) => {
    const files = [...(e.clipboardData?.files || [])];
    if (!files.length) return;
    e.preventDefault();
    addFiles(files);
  });
  const composer = $('#composer');
  composer.addEventListener('dragover', (e) => {
    if (![...(e.dataTransfer?.types || [])].includes('Files')) return;
    e.preventDefault();
    composer.classList.add('dropping');
  });
  composer.addEventListener('dragleave', (e) => { if (!composer.contains(e.relatedTarget)) composer.classList.remove('dropping'); });
  composer.addEventListener('drop', (e) => {
    composer.classList.remove('dropping');
    if (!e.dataTransfer?.files?.length) return;
    e.preventDefault();
    addFiles(e.dataTransfer.files);
  });
  $('#attachRow').addEventListener('click', (e) => {
    const b = e.target.closest('[data-unattach]');
    if (!b) return;
    attachments.splice(+b.dataset.unattach, 1);
    renderAttachments();
  });

  // Answers to the agent's questions.
  $('#thread').addEventListener('input', (e) => {
    if (e.target.matches('.ask-text') && run?.ask) run.ask.draft = e.target.value;
  });
  $('#thread').addEventListener('keydown', (e) => {
    if (e.key !== 'Enter' || e.isComposing || !e.target.matches('.ask-text')) return;
    e.preventDefault();
    const v = e.target.value.trim();
    if (v && run?.ask) run.ask.done(v);
  });

  $('#thread').addEventListener('click', (e) => {
    if (e.target.closest('[data-act="stopguide"]')) { if (chat) endGuide(chat.id); return; }
    const cv = e.target.closest('.confirm-card [data-v]');
    if (cv) { run?.confirm?.done(cv.dataset.v === '1'); return; }
    if (run?.ask) {
      const opt = e.target.closest('[data-ask-opt]');
      if (opt) return run.ask.done(run.ask.options[+opt.dataset.askOpt]);
      if (e.target.closest('[data-ask-send]')) {
        const v = $('.ask-card .ask-text')?.value.trim();
        if (v) run.ask.done(v);
        return;
      }
      if (e.target.closest('[data-ask-skip]')) return run.ask.done(null);
    }
    const other = e.target.closest('a[data-chat]');
    if (other) {
      e.preventDefault();
      if (chats[other.dataset.chat]) openChat(other.dataset.chat);
      else toast('That chat was deleted.');
      return;
    }
    const copyDraft = e.target.closest('.copy-draft');
    if (copyDraft) {
      navigator.clipboard.writeText($('.draft-text', copyDraft.closest('.draft')).value);
      copyDraft.textContent = 'Copied';
      setTimeout(() => (copyDraft.textContent = 'Copy'), 1200);
      return;
    }
    const shot = e.target.closest('.shot');
    if (shot) {
      // Data URLs can't open as a page, so the screenshot opens as a blob.
      fetch($('img', shot).src).then((r) => r.blob()).then((b) => window.open(URL.createObjectURL(b), '_blank')).catch(() => {});
      return;
    }
    const copyCode = e.target.closest('.copy-code');
    if (copyCode) {
      navigator.clipboard.writeText($('code', copyCode.parentElement).textContent);
      copyCode.textContent = 'Copied';
      setTimeout(() => (copyCode.textContent = 'Copy'), 1200);
      return;
    }
    const act = e.target.closest('.act');
    if (!act) return;
    const idx = +act.closest('.msg').dataset.idx;
    if (act.dataset.act === 'resume') return resumeRun();
    if (act.dataset.act === 'copy') {
      navigator.clipboard.writeText(chat.messages[idx].text);
      toast('Copied');
    } else if (act.dataset.act === 'retry') regenerate();
  });
  $('#thread').addEventListener('toggle', (e) => {
    const d = e.target;
    if (!d.matches?.('details.activity')) return;
    const idx = +d.closest('.msg').dataset.idx;
    const m = chat?.messages[idx];
    if (m && m.status !== 'running') m.showSteps = d.open;
  }, true);

  $('#chatList').addEventListener('click', async (e) => {
    const del = e.target.closest('[data-del]');
    if (del) {
      e.stopPropagation();
      const id = del.dataset.del;
      runs.get(id)?.controller.abort();
      delete queues[id];
      await deleteChat(id);
      tabsChannel.postMessage({ deleted: id });
      delete chats[id];
      if (chat?.id === id) newChat();
      else renderChatList();
      return;
    }
    const item = e.target.closest('.cl-item');
    if (item) openChat(item.dataset.id);
  });

  $('#newChat').addEventListener('click', newChat);
  $('#chatSearch').addEventListener('input', (e) => { chatFilter = e.target.value; renderChatList(); });
  $('#chatSearch').addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    e.stopPropagation();
    e.preventDefault();
    chatFilter = e.target.value = '';
    e.target.blur();
    renderChatList();
  });
  $('#openRoutines').addEventListener('click', () => {
    openRoutines();
    closeSidebarOverlay();
  });
  $('#openSettings').addEventListener('click', () => openSettings());
  $('#newsModal').addEventListener('click', (e) => {
    if (e.target === e.currentTarget || e.target.closest('[data-close]')) return closeNews();
    const step = e.target.closest('[data-step]');
    if (step) showNews(newsAt + Number(step.dataset.step));
  });
  $('#collapseSidebar').addEventListener('click', () => {
    $('.app').classList.add('sidebar-collapsed');
    $('.app').classList.remove('sidebar-open');
    try { localStorage.setItem('rold.sidebar', 'collapsed'); } catch {}
  });
  $('#showSidebar').addEventListener('click', () => {
    const app = $('.app');
    if (window.innerWidth < 860) app.classList.toggle('sidebar-open');
    else {
      app.classList.remove('sidebar-collapsed');
      try { localStorage.setItem('rold.sidebar', 'open'); } catch {}
    }
  });
  $('#scrim').addEventListener('click', closeSidebarOverlay);

  $('#scroller').addEventListener('scroll', (e) => {
    $('.main').classList.toggle('scrolled', e.target.scrollTop > 4);
  }, { passive: true });
  $('#modelPill').addEventListener('click', (e) => { e.stopPropagation(); toggleModelMenu(); });
  $('#modelMenu').addEventListener('click', (e) => {
    e.stopPropagation();
    if (e.target.closest('[data-manage]')) { toggleModelMenu(false); return openSettings(settings.provider); }
    const item = e.target.closest('[data-model]');
    if (!item) return;
    settings.providers[settings.provider].model = item.dataset.model;
    saveSettings(settings);
    renderModelPill();
    toggleModelMenu(false);
  });
  $('#providerPill').addEventListener('click', (e) => { e.stopPropagation(); toggleProviderMenu(); });
  $('#providerMenu').addEventListener('click', (e) => {
    e.stopPropagation();
    if (e.target.closest('[data-manage]')) { toggleProviderMenu(false); return openSettings(); }
    const item = e.target.closest('[data-provider]');
    if (!item) return;
    const key = item.dataset.provider;
    toggleProviderMenu(false);
    if (!hasCredentials(settings.providers[key])) return openSettings(key);
    settings.provider = key;
    saveSettings(settings);
    renderModelPill();
    refreshModels(key);
  });
  $('#effortPill').addEventListener('click', (e) => { e.stopPropagation(); toggleEffortMenu(); });
  $('#effortMenu').addEventListener('click', (e) => {
    e.stopPropagation();
    const item = e.target.closest('[data-effort]');
    if (!item) return;
    const k = effortKey(settings.provider, settings.providers[settings.provider].model);
    settings.effortByModel = { ...settings.effortByModel };
    if (item.dataset.effort === 'default') delete settings.effortByModel[k];
    else settings.effortByModel[k] = item.dataset.effort;
    saveSettings(settings);
    renderEffortPill();
    toggleEffortMenu(false);
  });
  $('#permPill').addEventListener('click', (e) => { e.stopPropagation(); togglePermMenu(); });
  $('#ccModePill').addEventListener('click', (e) => { e.stopPropagation(); toggleClaudeModeMenu(); });
  $('#ccModeMenu').addEventListener('click', (e) => {
    e.stopPropagation();
    const item = e.target.closest('[data-ccmode]');
    if (!item) return;
    settings.providers[settings.provider].mode = item.dataset.ccmode;
    saveSettings(settings);
    renderClaudeMode();
    toggleClaudeModeMenu(false);
  });
  $('#permMenu').addEventListener('click', (e) => {
    e.stopPropagation();
    const item = e.target.closest('[data-perm]');
    if (!item) return;
    settings.permission = item.dataset.perm;
    saveSettings(settings);
    renderPermPill();
    togglePermMenu(false);
  });
  document.addEventListener('click', () => closeMenus());
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      if (!$('#newsModal').hidden) closeNews();
      else if (!$('#shareModal').hidden) closeShare();
      else if ($('#settingsModal .mp-list:not([hidden])') && !$('#settingsModal').hidden) togglePicker($('#settingsModal .mp-list:not([hidden])').parentElement, false);
      else if (!$('#settingsModal').hidden) { $('#settingsModal').hidden = true; renderModelPill(); }
      else if (MENUS.some((id) => !$('#' + id).hidden)) closeMenus();
      else stopCurrent();
    }
    if (!$('#newsModal').hidden && (e.key === 'ArrowRight' || e.key === 'ArrowLeft')) showNews(newsAt + (e.key === 'ArrowRight' ? 1 : -1));
    if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === 'o') { e.preventDefault(); newChat(); }
  });

  bindSettings();
  $('#notice').addEventListener('click', (e) => {
    const to = e.target.closest('[data-upset]')?.dataset.upset;
    if (to) {
      openSettings();
      return $(`#settingsModal [data-${to === 'rold' ? 'update' : 'bridgerow'}]`).scrollIntoView({ block: 'center' });
    }
    if (!e.target.closest('[data-uplater]')) return;
    // It stays in Settings; the next version shows here again.
    if (updateWaiting()) settings.updateSkipped = updateId();
    else settings.bridgeSkipped = BRIDGE.host;
    saveSettings(settings);
    renderNotice();
  });

  chrome.runtime.onMessage.addListener((msg) => {
    if (msg?.type !== 'rold-guide' || !msg.token) return;
    for (const [id, g] of guides) if (g.token === msg.token) { guideStep(id, msg.how || 'clicked'); return; }
    for (const r of runs.values()) if (r.guide?.token === msg.token) r.guideDone = msg.how || 'clicked';
  });
  chrome.tabs.onUpdated.addListener((tabId, info) => {
    if (!info.url) return;
    for (const [id, g] of guides) if (g.tabId === tabId && info.url.split('#')[0] !== String(g.url).split('#')[0]) guideStep(id, 'navigated');
  });

  chrome.tabs.onRemoved.addListener((tabId) => { for (const [id, g] of guides) if (g.tabId === tabId) endGuide(id, false); });

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== 'local') return;
    // Changed in another Rold tab: taken in at once, also with Settings open or a task running.
    if (changes.settings?.newValue) syncSettings(settings).then((news) => { if (!news) return; applyTheme(); renderModelPill(); renderNotice(); renderBlocked(); });
    const saved = Object.entries(changes).filter(([k]) => chatId(k));
    if (saved.length) {
      const next = { ...chats };
      for (const [k, c] of saved) { if (c.newValue) next[chatId(k)] = c.newValue; else delete next[chatId(k)]; }
      mergeChats(next);
    }
    if (changes.updateCheck?.newValue?.result && !updateStep) {
      // Another Rold tab checked for updates.
      setUpdate(changes.updateCheck.newValue.result);
      updateButton();
    }
    if (changes.routines && !$('#settingsModal').hidden) renderRoutines();
    if (changes.memories && !$('#settingsModal').hidden && !document.activeElement?.matches('.mem-text')) renderMemories();
  });

  tabsChannel.onmessage = ({ data: d }) => {
    if (d?.stop) runs.get(d.stop)?.controller.abort();
    else if (d?.followUp && d.text) remoteFollowUp(d.followUp, d.text);
    else if (d?.deleted) dropChat(d.deleted);
    else if (d?.cleared) { for (const id of Object.keys(chats)) dropChat(id); }
  };
}

// Another page saved the chats (a Rold tab, a routine). Chats this tab is working on keep
// this tab's copy, which is the newest; everything else takes the saved one.
function mergeChats(stored) {
  const next = { ...stored };
  for (const [id, r] of runs) next[id] = r.chat;
  chats = next;
  if (chat && !runs.has(chat.id)) {
    const fresh = chats[chat.id];
    if (!fresh) {
      // Only drop the chat on screen once it's surely gone, not on a save that raced ahead of it.
      if (chat.messages?.length) chats[chat.id] = chat;
    } else if ((fresh.updated || 0) > (chat.updated || 0)) {
      const grew = fresh.messages.length !== chat.messages.length;
      chat = fresh;
      showPictures(fresh);
      syncRun();
      // Same messages: redraw only the last one, so the page doesn't jump while you read.
      if (grew) renderThread();
      else rerenderMessage(chat.messages.length - 1);
      updateSendBtn();
    } else chats[chat.id] = chat;
  }
  renderChatList();
  watchRuns();
}

// A chat deleted in another Rold tab: stop its task here and let it go.
function dropChat(id) {
  runs.get(id)?.controller.abort();
  delete queues[id];
  delete chats[id];
  if (chat?.id === id) newChat();
  else renderChatList();
}

// For chats running in another Rold tab, wait on that tab's run lock. When it's let go, the task
// ended; if the chat still says it's running, that tab closed mid-task, so mark the task stopped.
const watching = new Set();
function watchRuns() {
  if (!navigator.locks) return;
  for (const c of Object.values(chats)) {
    if (!runningElsewhere(c) || watching.has(c.id)) continue;
    const id = c.id;
    watching.add(id);
    navigator.locks.request(`rold-run-${id}`, { mode: 'shared' }, async () => {
      watching.delete(id);
      const { pending = [] } = await navigator.locks.query();
      if (runs.has(id) || pending.some((l) => l.name === `rold-run-${id}`)) return; // already running again
      const saved = (await getChats())[id];
      const m = saved?.messages?.at(-1);
      if (m?.status !== 'running') return;
      m.status = 'done';
      m.doneAt = Date.now();
      m.waiting = false;
      (m.steps || []).forEach((s) => s.status === 'running' && (s.status = 'error'));
      if (!m.error) m.text = (m.text ? m.text + '\n\n' : '') + '_Stopped: the Rold tab running this closed._';
      saved.updated = Date.now();
      await saveChat(saved);
    }).catch(() => {});
  }
}

// ---------------------------------------------------------------------------

async function init() {
  if (await globalThis.roldLeaving) return; // this new tab is on its way to focus.html
  shell();
  const stored = chrome.storage.local.get(['newsSeen', 'settings', 'chats']); // as it was before this tab writes anything
  $('#input').focus(); // right away: what is typed while the rest loads is kept
  const typed = globalThis.roldTyped?.();
  if (typed) $('#input').setRangeText(typed, 0, 0, 'end');
  settings = await getSettings();
  setBlockedSites(settings.privacy?.blocked);
  chats = await getChats();
  // A guide waits only while the page that started it stays open.
  for (const c of Object.values(chats)) for (const m of c.messages || []) if (m.guide?.active) m.guide.active = false;
  applyTheme();
  try {
    if (localStorage.getItem('rold.sidebar') === 'collapsed') $('.app').classList.add('sidebar-collapsed');
  } catch {}
  tickClock();
  setInterval(tickClock, 15000);
  renderModelPill();
  renderNotice();
  renderChatList();
  renderThread();
  bind();
  watchRuns(); // chats running in other Rold tabs, or left running by a tab that closed
  // Routine notifications open newtab.html#chat=<id>.
  const fromHash = /^#chat=(.+)$/.exec(location.hash);
  if (fromHash && chats[fromHash[1]]) openChat(fromHash[1]);
  // Bring the model lists up to date, quietly in the background.
  for (const k of Object.keys(PROVIDERS)) {
    const c = settings.providers[k];
    if (hasCredentials(c) && modelsStale(c)) loadModels(k);
    else refreshModels(k);
  }
  if (!Object.keys(PROVIDERS).some((k) => hasCredentials(settings.providers[k]))) {
    setTimeout(() => openSettings(), 300);
  }
  $('#input').focus();
  autosize();
  updateSendBtn();
  // After an update: delete leftover update zips, and show once what's new (or say that it worked).
  const shown = newsAfterUpdate(stored).catch(() => false);
  afterUpdate().then(async (u) => u && !(await shown) && toast(`Rold updated to ${u.to}.`)).catch(() => {});
  autoCheckUpdate().catch(() => {}).then(() => { updateChecked = true; renderNotice(); });
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && !updateStep) autoCheckUpdate().catch(() => {});
  });
}

init();
