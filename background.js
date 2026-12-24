// Rold background (a service worker in Chromium browsers, an event page in Firefox):
// the toolbar button and routines.

import { getChat, changeRoutines, setRoutineRun } from './js/storage.js';
import { nextRunTime, addRun } from './js/routines.js';

// The toolbar button opens Rold in a new tab.
chrome.action.onClicked.addListener(() => {
  chrome.tabs.create({ url: chrome.runtime.getURL('newtab.html') });
});

chrome.runtime.onInstalled.addListener(syncAlarms);
chrome.runtime.onStartup.addListener(syncAlarms);

// ---------------------------------------------------------------------------
// Routines: one alarm per active routine, at its next run time.

const ALARM = 'routine:';
const STALE_RUN_MS = 20 * 60000;

function syncAlarms() {
  return changeRoutines(sync);
}
async function sync(routines) {
  const alarms = (await chrome.alarms.getAll()).filter((a) => a.name.startsWith(ALARM));
  const now = Date.now();
  let changed = false;
  for (const a of alarms) {
    if (!routines[a.name.slice(ALARM.length)]?.active) await chrome.alarms.clear(a.name);
  }
  for (const r of Object.values(routines)) {
    if (!r.active) continue;
    // Runs missed while the browser was closed are skipped; the schedule picks up from now.
    if (!r.nextRun || r.nextRun < now - 60000) {
      r.nextRun = nextRunTime(r.schedule, now);
      changed = true;
    }
    const a = alarms.find((x) => x.name === ALARM + r.id);
    if (!a || Math.abs(a.scheduledTime - r.nextRun) > 1000) {
      await chrome.alarms.create(ALARM + r.id, { when: Math.max(r.nextRun, now + 1000) });
    }
  }
  return changed;
}

chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'local' && changes.routines) syncAlarms();
});

chrome.alarms.onAlarm.addListener(async (alarm) => {
  if (!alarm.name.startsWith(ALARM)) return;
  const id = alarm.name.slice(ALARM.length);
  const start = await changeRoutines(async (routines) => {
    const r = routines[id];
    // Its next time is already ahead: this time was taken by an earlier alarm.
    if (!r?.active || r.nextRun > Date.now() + 2000) return false;
    r.nextRun = nextRunTime(r.schedule, Date.now());
    if (r.schedule?.type === 'once') r.active = false; // one-time check-ins run once
    return (await claim(r)) ? 'start' : 'skipped';
  });
  if (start === 'start') await open(id);
});

chrome.runtime.onMessage.addListener((msg, sender, reply) => {
  if (msg?.type !== 'runRoutine') return;
  (async () => {
    let error = 'Routine not found.';
    const start = await changeRoutines(async (routines) => {
      const r = routines[msg.id];
      if (!r) return false;
      const ok = await claim(r);
      error = ok ? '' : r.runs?.[0]?.note;
      return ok ? 'start' : 'skipped';
    });
    if (start === 'start') await open(msg.id);
    reply({ ok: !error, error });
  })();
  return true; // async reply
});

// Marks a routine as running. Returns false, with the reason in its list of runs, when it has to be skipped.
async function claim(r) {
  const { routineRuns = {} } = await chrome.storage.session.get('routineRuns');
  if (routineRuns[r.id] && Date.now() - routineRuns[r.id] < STALE_RUN_MS) {
    addRun(r, { status: 'skipped', note: 'The previous run was still going.' });
    return false;
  }
  if (r.kind === 'heartbeat') {
    if (!(await getChat(r.chatId))) {
      r.active = false;
      addRun(r, { status: 'paused', note: 'The chat this routine continues is unavailable.' });
      return false;
    }
  }
  await setRoutineRun(r.id, Date.now());
  return true;
}

// Opens the runner tab for a routine (js/runner.js).
async function open(id) {
  const url = chrome.runtime.getURL(`routine.html?id=${encodeURIComponent(id)}`);
  try {
    await chrome.tabs.create({ url, active: false });
  } catch {
    // No browser window open. Some browsers refuse an unfocused or minimized window.
    await chrome.windows.create({ url, focused: false, state: 'minimized' }).catch(() => chrome.windows.create({ url }));
  }
}

// Clicking a routine notification opens its chat.
chrome.notifications?.onClicked.addListener((nid) => {
  const [prefix, chatId] = nid.split(':');
  if (prefix !== 'rold-chat') return;
  chrome.tabs.create({ url: chrome.runtime.getURL(`newtab.html${chatId ? `#chat=${chatId}` : ''}`) });
  chrome.notifications.clear(nid);
});
