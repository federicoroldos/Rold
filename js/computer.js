// The real mouse, keyboard and screenshots, through the browser's debugger (Chromium only).

import { guardTab, isWebUrl, sleep, withTimeout, injectAt, descend, fromFrame, targetTab, waitForTab } from './tabs.js';
import { BROWSER } from './compat.js';
import { drawMarks, pointInfo, describeEl, focusInfo, aimEl } from './page.js';
import { pageView, crucialKey } from './actions.js';

// ---------------------------------------------------------------------------
// Computer use: screenshots and trusted mouse/keyboard input through the
// Chrome DevTools Protocol (chrome.debugger). Works on any page GUI, including
// canvas apps, editors and maps. Chromium browsers show a "debugging" bar while attached.
// Firefox has no debugger API, so computer use is off there.

const SHOT_MAX_W = 1280;
const SHOT_MAX_H = 900;
export const attached = new Map(); // tabId → Set of run objects using it
export const stopped = new Map(); // tab where the user clicked Cancel on the debugging bar → the runs that were using it
if (chrome.debugger?.onDetach) {
  chrome.debugger.onDetach.addListener(({ tabId }, reason) => {
    if (reason === 'canceled_by_user') stopped.set(tabId, attached.get(tabId) || new Set());
    attached.delete(tabId);
  });
}

// Checked at every step: a click can take the tab to a blocked site halfway through.
export const cdp = async (tabId, method, params = {}) => {
  await guardTab(tabId);
  return chrome.debugger.sendCommand({ tabId }, method, params);
};

export async function attachTab(tab, ctx) {
  if (!chrome.debugger) throw new Error(`Computer use isn't available in ${BROWSER}. It needs a Chromium-based browser (Chrome, Edge, Brave…).`);
  if (!isWebUrl(tab.url)) throw new Error("Can't control this tab. Browser-internal pages and the add-ons store are off limits.");
  if (stopped.has(tab.id)) throw new Error('The user stopped screen control on this tab. Use get_page_elements and the element tools instead.');
  const users = attached.get(tab.id);
  if (users) { if (ctx?.run) users.add(ctx.run); return; }
  try {
    await chrome.debugger.attach({ tabId: tab.id }, '1.3');
  } catch (e) {
    if (!/already attached/i.test(e.message)) throw new Error(`Can't control this tab (${e.message}).`);
  }
  attached.set(tab.id, new Set(ctx?.run ? [ctx.run] : []));
  // Background tabs behave as if focused, so menus, hovers and carets work.
  await cdp(tab.id, 'Emulation.setFocusEmulationEnabled', { enabled: true }).catch(() => {});
  // A tiny screencast keeps background tabs painting, so screenshots don't need to switch tabs.
  await cdp(tab.id, 'Page.startScreencast', { format: 'jpeg', quality: 1, maxWidth: 32, maxHeight: 32, everyNthFrame: 600 }).catch(() => {});
  await sleep(400); // the debugging bar resizes the page as it appears
}

// Called when a run ends: detach from every tab only this run was using.
export async function releaseComputer(run) {
  for (const [tabId, users] of [...attached]) {
    users.delete(run);
    if (users.size) continue;
    attached.delete(tabId);
    closeups.delete(tabId);
    await chrome.debugger.detach({ tabId }).catch(() => {});
  }
  // A Cancel holds until the tasks that were using that tab are done, not until any of them is.
  for (const [tabId, users] of [...stopped]) {
    users.delete(run);
    if (!users.size) stopped.delete(tabId);
  }
}

// A tab in the background gets no animation frames, so pages that open menus and dialogs from them
// (YouTube's search filters) sit still after a click until the tab is in front. With computer use on,
// attaching the debugger makes the tab act as if focused, so the click does what it does for a user.
export async function wake(tab, ctx) {
  if (!ctx?.computer || tab.active || !isWebUrl(tab.url)) return;
  try { await attachTab(tab, ctx); } catch {}
}

// Viewport in CSS pixels and the size of the screenshot the model sees.
async function viewport(tabId) {
  const m = await cdp(tabId, 'Page.getLayoutMetrics');
  const v = m.cssVisualViewport || m.visualViewport || m.layoutViewport;
  const w = Math.round(v.clientWidth), h = Math.round(v.clientHeight);
  const s = Math.min(1, SHOT_MAX_W / w, SHOT_MAX_H / h);
  return { w, h, iw: Math.round(w * s), ih: Math.round(h * s), scale: s };
}

async function captureTab(tab) {
  const shot = () => withTimeout(cdp(tab.id, 'Page.captureScreenshot', { format: 'png' }), 4000, 'timeout');
  try {
    return (await shot()).data;
  } catch {
    // Hidden tabs may not paint: bring it to the front for a moment, then restore the user's tab.
    const [prev] = await chrome.tabs.query({ active: true, windowId: tab.windowId });
    await chrome.tabs.update(tab.id, { active: true });
    try {
      await sleep(350);
      return (await shot()).data;
    } finally {
      if (prev && prev.id !== tab.id) chrome.tabs.update(prev.id, { active: true }).catch(() => {});
    }
  }
}

async function resizeShot(b64, iw, ih, type = 'image/png') {
  const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
  const bmp = await createImageBitmap(new Blob([bytes], { type }));
  const canvas = new OffscreenCanvas(iw, ih);
  const g = canvas.getContext('2d');
  g.imageSmoothingQuality = 'high';
  g.drawImage(bmp, 0, 0, iw, ih);
  bmp.close();
  const blob = await canvas.convertToBlob({ type: 'image/jpeg', quality: 0.82 });
  const buf = new Uint8Array(await blob.arrayBuffer());
  let bin = '';
  for (let i = 0; i < buf.length; i += 0x8000) bin += String.fromCharCode(...buf.subarray(i, i + 0x8000));
  return btoa(bin);
}

// The latest picture of a tab, when it is a close-up: x/y are then that picture's pixels.
const closeups = new Map(); // tabId → { x, y (CSS pixels of its corner), scale, iw, ih, url }

export async function closeupResult(tab, region) {
  const [x0, y0, x1, y1] = region.map(Number);
  const a = await toPage(tab.id, Math.min(x0, x1), Math.min(y0, y1));
  const b = await toPage(tab.id, Math.max(x0, x1), Math.max(y0, y1));
  const w = b.x - a.x, h = b.y - a.y;
  if (!(w >= 4 && h >= 4)) throw new Error('That region is too small. Give [x0, y0, x1, y1] in the latest picture of the tab.');
  const m = await cdp(tab.id, 'Page.getLayoutMetrics');
  const v = m.cssVisualViewport || m.visualViewport;
  const scale = Math.min(SHOT_MAX_W / w, SHOT_MAX_H / h, 8);
  const iw = Math.round(w * scale), ih = Math.round(h * scale);
  const shot = await withTimeout(cdp(tab.id, 'Page.captureScreenshot', { format: 'png', clip: { x: v.pageX + a.x, y: v.pageY + a.y, width: w, height: h, scale } }), 8000, 'The close-up took too long. Try again.');
  const data = await resizeShot(shot.data, iw, ih);
  closeups.set(tab.id, { x: a.x, y: a.y, scale, iw, ih, url: tab.url });
  return {
    content: `Close-up of part of tab id=${tab.id} | ${tab.title} | ${tab.url}\nSize ${iw}×${ih}. Give x/y in this image's pixels until the next picture of this tab: click_at lands on what you see here.`,
    image: { mediaType: 'image/jpeg', data, width: iw, height: ih },
  };
}

export async function screenshotResult(tab, note = '') {
  closeups.delete(tab.id);
  const vp = await viewport(tab.id);
  const data = await resizeShot(await captureTab(tab), vp.iw, vp.ih);
  const t = await chrome.tabs.get(tab.id);
  return {
    content: `${note}Screenshot of tab id=${t.id} | ${t.title} | ${t.url}\nSize ${vp.iw}×${vp.ih}. Give x/y in this image's pixels.`,
    image: { mediaType: 'image/jpeg', data, width: vp.iw, height: vp.ih },
  };
}

// A PNG or JPEG (base64) scaled down to fit max sizes, as JPEG.
async function shrinkImage(b64, type, maxW = SHOT_MAX_W, maxH = SHOT_MAX_H) {
  const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
  const bmp = await createImageBitmap(new Blob([bytes], { type }));
  const s = Math.min(1, maxW / bmp.width, maxH / bmp.height);
  const w = Math.round(bmp.width * s), h = Math.round(bmp.height * s);
  bmp.close();
  return { mediaType: 'image/jpeg', data: await resizeShot(b64, w, h, type), width: w, height: h };
}

// Without Computer use (Firefox, or turned off in Settings): the browser's own capture, which
// only sees the tab in front of its window. Read only: no coordinates to click at.
// Draws (or removes) the numbered boxes, in the page and in its frames. Returns the ids it drew.
export async function markAll(tabId, view, on) {
  const frames = [0, ...new Set([...String(view?.text || '').matchAll(/\[f(\d+):\d+\]/g)].map((m) => Number(m[1])))];
  const ids = await Promise.all(frames.map((f) => injectAt(tabId, f, drawMarks, [on, f ? `f${f}:` : '']).then((l) => (l || []).map((i) => (f ? `f${f}:${i}` : i)), () => [])));
  return ids.flat();
}
export const onlyMarked = (text, marked) => { const ids = new Set(marked); return text.split('\n').filter((l) => { const m = /^\s*\[((?:f\d+:)?\d+)\]/.exec(l); return !m || ids.has(m[1]); }).join('\n'); };

export async function visibleShot(tab, labels) {
  if (!isWebUrl(tab.url)) throw new Error(`Tab id=${tab.id} is not a web page, so it can't be captured.`);
  await guardTab(tab.id);
  if (!tab.active) throw new Error(`Tab id=${tab.id} isn't the one in front of its window. Without Computer use only that tab can be captured: ask the user to switch to it, or use read_tab.`);
  let view = null, marked = [];
  if (labels) {
    try {
      view = await pageView(tab.id, {});
      marked = await markAll(tab.id, view, true);
    } catch {}
  }
  let shot;
  try {
    shot = await chrome.tabs.captureVisibleTab(tab.windowId, { format: 'png' });
  } catch (e) {
    throw new Error(`The browser didn't allow capturing this tab (${e.message}).`);
  } finally {
    if (labels) markAll(tab.id, view, false).catch(() => {});
  }
  const img = await shrinkImage(shot.slice(shot.indexOf(',') + 1), 'image/png');
  let content = `Screenshot of tab id=${tab.id} | ${tab.title} | ${tab.url}\nSize ${img.width}×${img.height}. Visible area only; scroll_page (or ask the user to scroll) for more.`;
  if (view && !view.error) {
    const visible = onlyMarked(view.text, marked);
    content += `\n${marked.length} visible controls are boxed and numbered with their element ids.\n${visible}`;
  }
  return { content, image: img };
}

// Converts screenshot pixels to CSS pixels of the page.
export async function toPage(tabId, x, y) {
  let near = closeups.get(tabId);
  if (near && near.url !== (await chrome.tabs.get(tabId)).url) { closeups.delete(tabId); near = null; }
  const vp = near || await viewport(tabId);
  const px = Number(x), py = Number(y);
  if (!Number.isFinite(px) || !Number.isFinite(py) || px < 0 || py < 0 || px > vp.iw || py > vp.ih) {
    throw new Error(`Coordinates (${x}, ${y}) are outside the ${vp.iw}×${vp.ih} screenshot.`);
  }
  return { x: (near ? near.x : 0) + px / vp.scale, y: (near ? near.y : 0) + py / vp.scale };
}

// Viewport center of an element from get_page_elements (isolated world, where the ids live).
// The drag start is scrolled into view; a drop target low on the page aims at its visible top part.
export function centerOfId(id, start) {
  const ref = window.__rold?.els.get(String(id));
  const el = ref && ref.deref();
  if (!el || !el.isConnected) return null;
  let r = el.getBoundingClientRect();
  if (start && (r.top < 0 || r.bottom > innerHeight)) { el.scrollIntoView({ block: 'center' }); r = el.getBoundingClientRect(); }
  const top = Math.max(r.top, 0), bottom = Math.min(r.bottom, innerHeight);
  const y = bottom > top ? (top + Math.min(bottom, top + 200)) / 2 : r.top + r.height / 2;
  return { x: r.left + r.width / 2, y };
}
export async function pointAt(tabId, x, y) {
  const p = await descend(tabId, pointInfo, [x, y]);
  if (!p?.id) return p;
  const d = await injectAt(tabId, p.frameId, describeEl, [p.id]).catch(() => null);
  return d && { ...d, frameId: p.frameId };
}
// What has the focus: what focusInfo says, plus what the approvals look at (d, see describeEl).
export async function focusAt(tabId) {
  const f = await descend(tabId, focusInfo, []);
  if (!f || f.frameId < 0) return f;
  const d = await injectAt(tabId, f.frameId, describeEl, [null]).catch(() => null);
  return { ...f, d, label: f.label || d?.label || '', secret: f.secret || !!d?.password };
}
// Would this text or key, typed with the real keyboard into what has the focus, send something or
// press a button that does? Text goes key by key when the focus isn't a field (see typeInto).
export function typingSends(f, text, combo) {
  const k = String(combo || '').toLowerCase().replace(/\s/g, '');
  if (/\+(enter|return)$/.test(k)) return true;
  const keys = [];
  if (/^(enter|return)$/.test(k)) keys.push('Enter');
  if (/(^|\+)space$/.test(k)) keys.push(' ');
  if (text && f && !f.editable) keys.push(...(/\n/.test(text) ? ['Enter'] : []), ...(/ /.test(text) ? [' '] : []));
  if (f?.frameId === -1) return keys.includes('Enter'); // a frame Rold can't see into
  return keys.some((key) => crucialKey(key, f?.d) || (key === 'Enter' && !!f && !f.search && (f.multiline || f.tag === 'input')));
}

// Clicks an element with the real mouse. null: this one has to be clicked from script.
export async function realClick(tabId, frameId, id, ctx) {
  let p = null;
  try {
    const tab = await chrome.tabs.get(tabId);
    if (stopped.has(tabId) || !isWebUrl(tab.url)) return null;
    let a = await injectAt(tabId, frameId, aimEl, [id]);
    if (!a?.ok) return a || null;
    if (a.x === undefined) return null;
    await attachTab(tab, ctx);
    // Attaching shows the browser's bar and scrolling can glide: aim until it stays put.
    for (let i = 0, last = null; i < 8; i++) {
      a = await injectAt(tabId, frameId, aimEl, [id]);
      if (!a?.ok) return a || null;
      if (a.x === undefined) return null;
      p = await fromFrame(tabId, frameId, a);
      if (!p) return null;
      if (last && Math.abs(last.x - p.x) < 1 && Math.abs(last.y - p.y) < 1) break;
      last = p;
      await sleep(50);
    }
    // From the top the point must reach that same frame (nothing over the frame itself).
    if (frameId && (await pointAt(tabId, p.x, p.y))?.frameId !== frameId) return null;
  } catch { return null; }
  // From here on it isn't tried again from script: the page may have taken the click already.
  await press(tabId, p.x, p.y);
  return { ok: true, covered: '', real: true };
}

// Marks the elements that listen for clicks (data-rold-click), which only the browser knows: boxes
// and icons built without a role or a hand cursor. Needs the debugger on the tab.
export async function markListeners(tabId) {
  const work = async () => {
    const { result } = await cdp(tabId, 'Runtime.evaluate', { expression: 'document', objectGroup: 'rold-marks' });
    const { listeners } = await cdp(tabId, 'DOMDebugger.getEventListeners', { objectId: result.objectId, depth: -1, pierce: true });
    const ids = [...new Set(listeners.filter((l) => /^(click|mousedown|mouseup|pointerdown|pointerup)$/.test(l.type)).map((l) => l.backendNodeId))].slice(0, 300);
    await Promise.all(ids.map(async (backendNodeId) => {
      const { object } = await cdp(tabId, 'DOM.resolveNode', { backendNodeId, objectGroup: 'rold-marks' });
      await cdp(tabId, 'Runtime.callFunctionOn', { objectId: object.objectId, functionDeclaration: "function () { if (this.nodeType === 1 && !/^(HTML|BODY)$/.test(this.tagName)) this.setAttribute('data-rold-click', ''); }" });
    }).map((p) => p.catch(() => {})));
    await cdp(tabId, 'Runtime.releaseObjectGroup', { objectGroup: 'rold-marks' });
  };
  await withTimeout(work(), 3000, 'marks').catch(() => {});
}

const KEYS = {
  enter: ['Enter', 'Enter', 13, '\r'], return: ['Enter', 'Enter', 13, '\r'], tab: ['Tab', 'Tab', 9], escape: ['Escape', 'Escape', 27], esc: ['Escape', 'Escape', 27],
  backspace: ['Backspace', 'Backspace', 8], delete: ['Delete', 'Delete', 46], space: [' ', 'Space', 32, ' '],
  arrowup: ['ArrowUp', 'ArrowUp', 38], arrowdown: ['ArrowDown', 'ArrowDown', 40], arrowleft: ['ArrowLeft', 'ArrowLeft', 37], arrowright: ['ArrowRight', 'ArrowRight', 39],
  up: ['ArrowUp', 'ArrowUp', 38], down: ['ArrowDown', 'ArrowDown', 40], left: ['ArrowLeft', 'ArrowLeft', 37], right: ['ArrowRight', 'ArrowRight', 39],
  home: ['Home', 'Home', 36], end: ['End', 'End', 35], pageup: ['PageUp', 'PageUp', 33], pagedown: ['PageDown', 'PageDown', 34], insert: ['Insert', 'Insert', 45],
};
const MODS = { alt: 1, ctrl: 2, control: 2, meta: 4, cmd: 4, win: 4, shift: 8 };
export const modifierBits = (keys) => String(keys || '').split('+').reduce((bits, k) => bits | (MODS[k.trim().toLowerCase()] || 0), 0);

export function parseCombo(combo) {
  const parts = String(combo).split('+').map((p) => p.trim()).filter(Boolean);
  let mods = 0;
  let key = null;
  for (const p of parts) {
    const l = p.toLowerCase();
    if (MODS[l] && parts.length > 1) { mods |= MODS[l]; continue; }
    if (KEYS[l]) key = KEYS[l];
    else if (/^f([1-9]|1[0-2])$/.test(l)) key = [l.toUpperCase(), l.toUpperCase(), 111 + Number(l.slice(1))];
    else if (p.length === 1) {
      const up = p.toUpperCase();
      const code = /[a-z]/i.test(p) ? 'Key' + up : /\d/.test(p) ? 'Digit' + p : '';
      const ch = mods & 8 ? up : p;
      key = [ch, code, up.charCodeAt(0), ch];
    } else throw new Error(`Unknown key "${p}".`);
  }
  if (!key) throw new Error('No key given.');
  return { key, mods };
}

export async function pressCombo(tabId, combo) {
  const { key: [key, code, vk, text], mods } = parseCombo(combo);
  const printable = text && !(mods & 7);
  const base = { key, code, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk, modifiers: mods };
  await cdp(tabId, 'Input.dispatchKeyEvent', { type: printable ? 'keyDown' : 'rawKeyDown', ...base, ...(printable ? { text, unmodifiedText: text } : {}) });
  await cdp(tabId, 'Input.dispatchKeyEvent', { type: 'keyUp', ...base });
}

export async function mouse(tabId, type, x, y, extra = {}) {
  await cdp(tabId, 'Input.dispatchMouseEvent', { type, x, y, ...extra });
}

// Press the mouse at a point: once, twice or three times, or hold it down for a while.
export async function press(tabId, x, y, { button = 'left', times = 1, modifiers = 0, hold = 0 } = {}) {
  // An upload button would open the computer's file picker, which Rold can't use.
  const picker = (enabled) => cdp(tabId, 'Page.setInterceptFileChooserDialog', { enabled }).catch(() => {});
  await picker(true);
  await mouse(tabId, 'mouseMoved', x, y, { modifiers });
  await sleep(30);
  for (let n = 1; n <= times; n++) {
    // A page that opens a dialog of the browser's holds the answer back until it is closed.
    await withTimeout(mouse(tabId, 'mousePressed', x, y, { button, buttons: button === 'right' ? 2 : 1, clickCount: n, modifiers }), 5000, 'slow').catch((e) => { if (e.message !== 'slow') throw e; });
    if (hold) await sleep(hold);
    await withTimeout(mouse(tabId, 'mouseReleased', x, y, { button, buttons: 0, clickCount: n, modifiers }), 5000, 'slow').catch((e) => { if (e.message !== 'slow') throw e; });
  }
  setTimeout(() => picker(false), 1500);
}

// Types into whatever has the focus. A field takes the text at once; a canvas app, a game or a
// terminal only hears keys, one by one.
export async function dragTo(tabId, a, b, modifiers = 0) {
  await mouse(tabId, 'mouseMoved', a.x, a.y, { modifiers });
  await mouse(tabId, 'mousePressed', a.x, a.y, { button: 'left', buttons: 1, clickCount: 1, modifiers });
  const steps = 12;
  for (let i = 1; i <= steps; i++) {
    await mouse(tabId, 'mouseMoved', a.x + ((b.x - a.x) * i) / steps, a.y + ((b.y - a.y) * i) / steps, { button: 'left', buttons: 1, modifiers });
    await sleep(16);
  }
  await mouse(tabId, 'mouseReleased', b.x, b.y, { button: 'left', buttons: 0, clickCount: 1, modifiers });
}

export async function typeInto(tabId, text, focus) {
  if (focus?.editable || focus?.frameId === -1 || text.length > 500) return cdp(tabId, 'Input.insertText', { text });
  for (const ch of text) {
    if (ch === '\n') { await pressCombo(tabId, 'Enter'); continue; }
    const up = ch.toUpperCase();
    const code = /^[a-z]$/i.test(ch) ? 'Key' + up : /^\d$/.test(ch) ? 'Digit' + ch : ch === ' ' ? 'Space' : '';
    const base = { key: ch, code, windowsVirtualKeyCode: code ? up.charCodeAt(0) : 0, modifiers: ch !== ch.toLowerCase() ? 8 : 0 };
    await cdp(tabId, 'Input.dispatchKeyEvent', { type: 'keyDown', ...base, text: ch, unmodifiedText: ch });
    await cdp(tabId, 'Input.dispatchKeyEvent', { type: 'keyUp', ...base });
  }
}

// Shared prologue for computer-use actions.
export async function controlTab(tab_id, ctx) {
  const tab = await targetTab(tab_id);
  await attachTab(tab, ctx);
  return tab;
}

export async function afterAction(tab, ms, ctx, note) {
  await sleep(ms);
  await waitForTab(tab.id, 8000);
  if (ctx?.signal?.aborted) throw new DOMException('Aborted', 'AbortError');
  return screenshotResult(await chrome.tabs.get(tab.id), note);
}

// What a screenshot can't show once it opens: the browser draws it outside the page.
export const nativeOnly = (d) => (d?.file ? "That opens the browser's file picker, which only the user can use. Ask them to choose the file."
  : d?.options ? `That is a dropdown whose list doesn't show in screenshots. Set it with type_text on its id (get_page_elements), or fill_form${d.label ? ` with field “${d.label}”` : ''}. Options: ${d.options.join(' | ')}` : '');
