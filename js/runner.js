// Runs one routine in a background tab (opened by background.js), saves the chat, then closes itself.

import { getSettings, isConfigured, getChats, getChat, saveChat, getRoutines, getMemories, changeRoutines, setRoutineRun } from './storage.js';
import { runAgent, buildHistory } from './agent.js';
import { addToAgentGroup } from './tabs.js';
import { addRun } from './routines.js';

const MAX_RUN_MS = 15 * 60000;
const id = new URLSearchParams(location.search).get('id');
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
const setStatus = (t) => (document.getElementById('status').textContent = t);

async function main() {
  const me = await chrome.tabs.getCurrent().catch(() => null);
  if (me) addToAgentGroup(me.id);

  let routine = (await getRoutines())[id];
  let chat = null;
  let am = null;
  let result = { status: 'error' };
  let stopped = ''; // why it ended early, when it did
  let gone = false; // its chat was deleted meanwhile: don't bring it back
  const ac = new AbortController();
  const stop = (why) => { stopped ||= why; ac.abort(); };
  const timer = setTimeout(() => stop('Stopped: the run took too long.'), MAX_RUN_MS);
  // Rold's tabs show this chat as working (see runningElsewhere in app.js) and send here what the user
  // writes in it meanwhile, or their Stop.
  const steer = [];
  const tabs = new BroadcastChannel('rold-tabs');
  tabs.onmessage = ({ data: d }) => {
    if (!chat || !d) return;
    if (d.stop === chat.id) stop('_Stopped._');
    else if (d.followUp === chat.id && d.text) steer.push(String(d.text));
    else if (d.deleted === chat.id || d.cleared) { gone = true; stop('The chat was deleted.'); }
  };
  let release = () => {};
  // Saves as it goes, so the chat shows live, at most every two seconds.
  let saving = null;
  const save = () => { saving ||= setTimeout(() => { saving = null; if (gone || am?.status !== 'running') return; chat.updated = Date.now(); saveChat(chat).catch(() => {}); }, 2000); };

  try {
    if (!routine) throw new Error('This routine no longer exists.');
    document.getElementById('name').textContent = routine.name;
    document.title = `${routine.name}`;
    const settings = await getSettings();
    if (!isConfigured(settings)) throw new Error('No account is connected in Rold.');

    // One task at a time in a chat: wait for the one the user has going there, then take the chat as it is.
    const chatId = routine.kind === 'heartbeat' ? routine.chatId : uid();
    await new Promise((resolve, reject) => {
      navigator.locks.request(`rold-run-${chatId}`, { signal: ac.signal }, () => new Promise((done) => { release = done; resolve(); })).catch(reject);
    });
    const chats = await getChats();
    if (routine.kind === 'heartbeat') {
      chat = await getChat(chatId);
      if (!chat) throw new Error('The chat this routine continues was deleted.');
    } else {
      const now = Date.now();
      chat = { id: chatId, title: routine.name, created: now, updated: now, messages: [], routineId: routine.id };
    }

    let needsApproval = false;
    let seen = new Set();
    // Adds a message and the answer to write, and returns what goes before them.
    const ask = async (text, routineAsks) => {
      const history = buildHistory(chat.messages);
      chat.messages.push({ role: 'user', text, ts: Date.now(), ...(routineAsks ? { routine: true } : {}) });
      am = {
        role: 'assistant', text: '', steps: [], sources: [], status: 'running',
        provider: settings.provider, model: settings.providers[settings.provider].model, ts: Date.now(),
      };
      chat.messages.push(am);
      seen = new Set();
      chat.updated = Date.now();
      await saveChat(chat);
      return history;
    };
    const ui = {
      step(s) { am.steps.push({ at: Date.now(), ...s }); setStatus(s.label); save(); return am.steps.length - 1; },
      takeSteer() {
        const out = steer.splice(0);
        if (out.length) am.steers = [...(am.steers || []), ...out];
        return out;
      },
      updateStep(i, patch) {
        const s = am.steps[i];
        if (s.status === 'running' && patch.status && patch.status !== 'running' && s.at) patch = { ...patch, took: Date.now() - s.at };
        Object.assign(s, patch);
        save();
      },
      source(s) {
        if (!s?.url) return;
        if (seen.has(s.url)) { if (s.read) { const had = am.sources.find((x) => x.url === s.url); if (had) had.read = true; } return; }
        seen.add(s.url);
        am.sources.push({ title: s.title || s.url, url: s.url, ...(s.read ? { read: true } : {}) });
      },
      text(t) { am.text = t; save(); },
      log(entry) { (am.log ||= []).push(entry); if (am.log.length > 150) am.log.splice(0, am.log.length - 150);
      // Only the last three page texts are kept: older ones are the shortened result.
      am.log.filter((x) => x.page).slice(0, -3).forEach((x) => delete x.page); },
      todos(list) { am.todos = list; },
      image(img) { am.images = [...(am.images || []), `data:${img.mediaType};base64,${img.data}`].slice(-4); },
      async confirm(desc) {
        needsApproval = true;
        am.steps.push({ kind: 'approval', label: `Needs your approval: ${desc}`, status: 'error' });
        return false;
      },
    };
    const memories = await getMemories();
    setStatus('Working');
    let text = routine.kind === 'heartbeat' ? `[Routine “${routine.name}”] ${routine.instructions}` : routine.instructions;
    for (let first = true; text; first = false) {
      const history = await ask(text, first);
      const out = await runAgent({
        settings, history, userText: text, ui, signal: ac.signal,
        mode: 'routine', sessionId: chat.id, memories, chats, headless: true,
      });
      am.text = out || am.text || '_(No answer returned.)_';
      // What the user wrote and the agent never got to read is answered next, as a message of its own.
      text = steer.splice(0).join('\n\n');
      if (text) finish(am);
    }
    result = { status: needsApproval ? 'needs approval' : 'done' };
  } catch (e) {
    const byUser = stopped === '_Stopped._';
    const msg = e.name === 'AbortError' ? stopped || 'Stopped.' : e.message || String(e);
    if (am && byUser) am.text = (am.text ? am.text + '\n\n' : '') + msg;
    else if (am) am.error = msg;
    result = { status: 'error', note: byUser ? 'Stopped by you.' : msg };
  } finally {
    clearTimeout(timer);
    clearTimeout(saving);
    if (am) finish(am);
    if (chat && am && !gone) {
      chat.updated = Date.now();
      await saveChat(chat).catch(() => {});
    }
    release();
    await changeRoutines(async (all) => {
      await setRoutineRun(id, 0);
      const r = all[id];
      if (!r) return false;
      addRun(r, { ...result, chatId: chat?.id });
      if (r.kind === 'heartbeat' && /deleted/.test(result.note || '')) r.active = false; // its chat is gone: pause it
    });

    if (!gone && stopped !== '_Stopped._') notify(routine, chat, am, result);
    setStatus(result.status === 'error' ? `Failed: ${result.note}` : 'Done');
    setTimeout(() => (me ? chrome.tabs.remove(me.id).catch(() => window.close()) : window.close()), 1500);
  }
}

function finish(am) {
  am.status = 'done';
  am.doneAt = Date.now();
  am.steps.forEach((s) => s.status === 'running' && (s.status = 'error'));
}

function notify(routine, chat, am, result) {
  if (!chrome.notifications || !routine) return;
  const body =
    result.status === 'error' ? `Failed: ${result.note}` :
    (result.status === 'needs approval' ? 'Waiting for your approval. ' : '') +
      String(am?.text || '').replace(/[#*_`>\[\]]/g, '').replace(/\(https?:[^)]*\)/g, '').replace(/\s+/g, ' ').trim().slice(0, 180);
  chrome.notifications.create(`rold-chat:${chat?.id || ''}:${Date.now()}`, {
    type: 'basic',
    iconUrl: chrome.runtime.getURL('icons/icon128.png'),
    title: routine.name,
    message: body || 'Routine finished.',
  });
}

main();
