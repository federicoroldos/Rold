// Sharing a chat with someone who doesn't have Rold.
// A chat becomes one self-contained web page: styles, the conversation and the visuals are all
// inside the file, so it opens in any browser on any device, with no server in between.
// What goes in is chosen in the Share dialog; the defaults leave out anything that tends to be private
// (screenshots, attachments, what the agent typed and which pages it opened).

import { renderMarkdown, esc } from './markdown.js';
import { modelName } from './agent.js';
import { isCited, citedSources } from './chats.js';

export const SHARE_DEFAULTS = { steps: 'summary', sources: true, visuals: true, files: false, screenshots: false };

const isImageSrc = (s) => typeof s === 'string' && /^data:image\/(png|jpe?g|webp|gif);base64,/.test(s);
const isWebUrl = (u) => typeof u === 'string' && /^https?:\/\//i.test(u);
const VISUAL_BLOCK = /^[ \t]*(`{3,}|~{3,})[ \t]*visual[ \t]*\n[\s\S]*?\n[ \t]*\1[ \t]*$/gim;

function hostOf(u) {
  try { return new URL(u).hostname.replace(/^www\./, ''); } catch { return u; }
}
function duration(ms) {
  const s = Math.max(1, Math.round(ms / 1000));
  return s < 60 ? `${s}s` : `${Math.floor(s / 60)}m ${s % 60}s`;
}
const plural = (n, one, many) => (n === 1 ? one : many.replace('#', n));

// What the chat holds, so the dialog only offers the choices that matter for it.
export function shareInventory(chat) {
  const msgs = chat?.messages || [];
  const a = msgs.filter((m) => m.role === 'assistant');
  return {
    steps: a.some((m) => m.steps?.length),
    sources: a.some((m) => citedSources(m).length),
    visuals: a.some((m) => { VISUAL_BLOCK.lastIndex = 0; return VISUAL_BLOCK.test(m.text || ''); }),
    files: msgs.some((m) => m.role === 'user' && m.files?.length),
    screenshots: a.some((m) => (m.images || []).some(isImageSrc)),
  };
}

function shareable(chat) {
  return (chat?.messages || []).filter((m) => m.role === 'user' || m.text || m.error || m.steps?.length);
}

export function shareFileName(chat) {
  const t = String(chat?.title || 'Chat').replace(/[\\/:*?"<>|\u0000-\u001f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80) || 'Chat';
  return `Rold - ${t}.html`;
}

// ---------------------------------------------------------------------------
// The page

function userHTML(m, o, I) {
  const n = m.files?.length || 0;
  let files = '';
  if (n && o.files) {
    files = m.files
      .map((f) => `<span class="file-chip" title="${esc(f.name)}">${f.image && isImageSrc(f.src) ? `<img src="${esc(f.src)}" alt="">` : I.page}<span class="fc-name">${esc(f.name)}</span></span>`)
      .join('');
  } else if (n) {
    files = `<span class="file-chip">${I.attach}<span class="fc-name">${plural(n, '1 attachment', '# attachments')} not shared</span></span>`;
  }
  return `<div class="msg user prompt">${files ? `<div class="msg-files">${files}</div>` : ''}${esc(m.text || '')}</div>`;
}

function stepsHTML(m, o, I, summary) {
  if (!m.steps?.length || o.steps === 'none') return '';
  const took = m.status !== 'running' && m.doneAt && m.ts ? ` in ${duration(m.doneAt - m.ts)}` : '';
  const head = `${I.check}<span>${esc(summary(m.steps) + took)}</span>`;
  if (o.steps !== 'all') return `<div class="activity share-sum">${head}</div>`;
  return `<details class="activity"><summary>${head}<span class="chev">${I.chevron}</span></summary><ol class="steps">${m.steps
    .map((s) => {
      const err = s.status === 'error';
      const label = s.kind === 'think' ? String(s.label || '').slice(0, 400) : String(s.label || '');
      return `<li class="step ${err ? 'error' : 'done'} k-${esc(s.kind || 'think')}"><span class="step-ic">${err ? I.x : I[s.kind] || I.think}</span><span class="step-body"><span class="step-label">${esc(label)}</span></span></li>`;
    })
    .join('')}</ol></details>`;
}

function todosHTML(m, o, I) {
  if (!m.todos?.length || o.steps !== 'all') return ''; // a plan's items can be as personal as the steps
  const done = m.todos.filter((t) => t.status === 'done').length;
  const mark = { done: I.check, blocked: I.x };
  return `<div class="todos"><div class="todos-head">${I.todo}<span>Checklist</span><span class="todos-count">${done}/${m.todos.length}</span></div>
    <ul>${m.todos.map((t) => `<li class="todo t-${esc(t.status)}"><span class="todo-box">${mark[t.status] || ''}</span><span>${esc(t.text)}</span></li>`).join('')}</ul></div>`;
}

// The sources of an answer: the pages it links to. Without links, the pages the agent read, and without
// those, what its searches found. The rest (other models, the same page in Japanese) is not a source of it.
export function orderSources(list, text = '') {
  const rank = (s) => (isCited(s, text) ? 0 : s.read ? 1 : 2);
  const all = (list || []).map((s, i) => ({ s, i, r: rank(s) })).sort((a, b) => a.r - b.r || a.i - b.i);
  return all.filter((x) => x.r === all[0].r).map((x) => x.s);
}

function sourcesHTML(m, o) {
  const list = o.sources ? citedSources(m) : [];
  if (!list.length) return '';
  return `<div class="sources"><div class="sources-title">Sources</div>${list
    .map((s) => `<a class="source" href="${esc(s.url)}" target="_blank" rel="noopener noreferrer" title="${esc(s.url)}"><span class="source-host">${esc(hostOf(s.url))}</span><span>${esc(s.title && s.title !== s.url ? s.title : s.url)}</span></a>`)
    .join('')}</div>`;
}

function shotsHTML(m, o) {
  const list = o.screenshots ? (m.images || []).filter(isImageSrc) : [];
  if (!list.length) return '';
  return `<div class="shots">${list.map((src) => `<div class="shot"><img src="${esc(src)}" alt="Screenshot"></div>`).join('')}</div>`;
}

function assistantHTML(m, o, I, summary) {
  const text = o.visuals ? m.text || '' : (m.text || '').replace(VISUAL_BLOCK, '_(A chart or visual was left out.)_');
  const body = m.error
    ? `<div class="notice err">${I.alert}<div class="notice-text"><strong>Something went wrong</strong><span>${esc(m.error)}</span></div></div>`
    : text ? `<div class="md">${renderMarkdown(text).replace(/<a href="#chat=[^>]*>([\s\S]*?)<\/a>/g, '$1')}</div>` : '';
  return `<div class="msg assistant"><div class="msg-main">
    ${stepsHTML(m, o, I, summary)}${todosHTML(m, o, I)}${sourcesHTML(m, o)}${body}${shotsHTML(m, o)}
  </div></div>`;
}

// Runs first in a shared page without a theme of its own: it follows the reader's.
function followSystem() {
  const dark = matchMedia('(prefers-color-scheme: dark)');
  const set = () => { document.documentElement.dataset.theme = dark.matches ? 'dark' : 'light'; };
  set();
  dark.addEventListener('change', set);
}

// Runs inside the shared page: draws the visuals in sandboxed frames and makes the Copy buttons work.
// Visuals take the page's colors, so they're drawn again if the reader's light/dark setting changes
// (it only matters when the page has no theme of its own).
// Its source goes into the shared file as it is, so it has no comments inside.
function pageScript() {
  const scheme = matchMedia('(prefers-color-scheme: dark)');
  const themeCSS = () => {
    const css = getComputedStyle(document.documentElement);
    const v = (n) => css.getPropertyValue(n).trim();
    const dark = document.documentElement.dataset.theme === 'dark';
    const font = getComputedStyle(document.body).fontFamily;
    return { dark, base: `:root{--text:${v('--text')};--muted:${v('--text-2')};--accent:${v('--accent')};--accent-soft:${v('--accent-soft')};--line:${v('--line')};--bg:${v('--raised')};color-scheme:${dark ? 'dark' : 'light'}}
html,body{margin:0;padding:0;background:transparent;color:var(--text);font:14px/1.5 ${font}}
*{box-sizing:border-box}
body{padding:4px 2px}
svg{max-width:100%}
.rold-visual-error{color:#c33;font:12px/1.4 ui-monospace,monospace;white-space:pre-wrap}` };
  };
  function reporter() {
    const height = () => Math.ceil(Math.max(document.body.scrollHeight, document.body.getBoundingClientRect().height));
    const send = () => parent.postMessage({ type: 'rold-visual-size', h: height() }, '*');
    new ResizeObserver(send).observe(document.body);
    window.addEventListener('load', send);
    window.addEventListener('error', (e) => {
      const p = document.createElement('pre');
      p.className = 'rold-visual-error';
      p.textContent = 'This visual hit an error: ' + (e.message || 'unknown error');
      document.body.append(p);
      send();
    });
    send();
  }
  const draw = () => {
    const { dark, base } = themeCSS();
    document.querySelectorAll('.visual-host').forEach((host) => {
      const src = host.querySelector('.visual-src')?.value || '';
      const doc = /<html[\s>]/i.test(src)
        ? src.replace(/<head[^>]*>/i, (m) => `${m}<style>${base}</style>`)
        : `<!doctype html><html><head><meta charset="utf-8"><style>${base}</style></head><body>${src}</body></html>`;
      const old = host.querySelector('.visual-frame');
      const f = document.createElement('iframe');
      f.className = 'visual-frame';
      f.setAttribute('sandbox', 'allow-scripts allow-popups');
      f.title = 'Visual';
      f.style.colorScheme = dark ? 'dark' : 'light';
      if (old) f.style.height = old.style.height;
      f.srcdoc = `${doc}<script>(${reporter})()<\/script>`;
      host.querySelector('.visual-loading')?.remove();
      if (old) old.replaceWith(f);
      else host.append(f);
    });
  };
  draw();
  scheme.addEventListener('change', draw);
  window.addEventListener('message', (e) => {
    if (e.data?.type !== 'rold-visual-size') return;
    const f = [...document.querySelectorAll('.visual-frame')].find((x) => x.contentWindow === e.source);
    if (f) f.style.height = `${Math.min(Math.max(Number(e.data.h) || 0, 24), 1400)}px`;
  });
  document.addEventListener('click', async (e) => {
    const b = e.target.closest('.copy-code, .copy-draft');
    if (!b) return;
    const text = b.matches('.copy-code') ? b.parentElement.querySelector('code').textContent : b.closest('.draft').querySelector('.draft-text').value;
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      const t = document.createElement('textarea');
      t.value = text;
      document.body.append(t);
      t.select();
      document.execCommand('copy');
      t.remove();
    }
    const old = b.textContent;
    b.textContent = 'Copied';
    setTimeout(() => (b.textContent = old), 1200);
  });
}

const PAGE_CSS = `
html, body { height: auto; }
body { overflow: auto; background: var(--canvas); }
.share-page { max-width: 776px; margin: 24px auto; background: var(--bg); border-radius: 14px; box-shadow: var(--shadow-sheet); }
.share-head { max-width: 728px; margin: 0 auto; padding: 26px 24px 0; }
.share-brand { display: flex; align-items: center; gap: 8px; font-size: 13px; font-weight: 600; color: var(--text-2); margin-bottom: 14px; }
.share-brand img { width: 18px; height: 18px; }
.share-head h1 { margin: 0 0 2px; font-size: 22px; font-weight: 600; line-height: 1.3; letter-spacing: -0.015em; overflow-wrap: anywhere; }
.share-meta { font-size: 13px; color: var(--text-3); }
.share-page .thread { padding-top: 26px; border-top: 1px solid var(--line); margin-top: 20px; }
.share-sum { display: flex; align-items: center; gap: 8px; font-size: 13.5px; color: var(--text-2); }
.share-sum svg { color: var(--text-3); }
.model-change { display: flex; align-items: center; gap: 12px; margin: 18px 0 26px; font-size: 12.5px; color: var(--text-3); }
.model-change::before, .model-change::after { content: ''; flex: 1; border-top: 1px solid var(--line); }
.source-host { flex: none; color: var(--text-3); font-size: 12.5px; min-width: 0; }
.shot { cursor: default; }
.share-foot { max-width: 728px; margin: 0 auto; padding: 14px 24px 26px; border-top: 1px solid var(--line); font-size: 12.5px; color: var(--text-3); }
.share-foot a { color: var(--text-2); }
@media (max-width: 860px) { .share-head, .share-foot { padding-left: 16px; padding-right: 16px; } }
@media (max-width: 820px) { .share-page { margin: 0; border-radius: 0; box-shadow: none; } }
@media print { body { background: none; } .share-page { margin: 0; box-shadow: none; } .copy-code, .draft-actions { display: none; } }`;

let assets = null;
async function loadAssets() {
  if (assets) return assets;
  const css = await fetch(chrome.runtime.getURL('css/app.css')).then((r) => r.text());
  let icon = '';
  try {
    const blob = await fetch(chrome.runtime.getURL('icons/icon32.png')).then((r) => r.blob());
    icon = await new Promise((res) => { const fr = new FileReader(); fr.onload = () => res(fr.result); fr.onerror = () => res(''); fr.readAsDataURL(blob); });
  } catch {}
  return (assets = { css, icon });
}

// Which model answered, so the page can say it in the header and mark where it changed.
const effortOf = (m) => m.effort || '';
function modelChange(prev, m, effortLabel) {
  if (!prev || !m.model) return '';
  const effort = effortOf(m) ? effortLabel(effortOf(m)) : '';
  if (m.model !== prev.model) return `Model changed to ${modelName(m.model)}${effort ? ` · ${effort}` : ''}`;
  if (effortOf(m) && effortOf(prev) && effortOf(m) !== effortOf(prev)) return `Effort changed to ${effort}`;
  return '';
}
function threadHTML(msgs, o, I, summary, effortLabel) {
  const out = [];
  let prev = null;
  msgs.forEach((m, i) => {
    if (m.role === 'user') return out.push(userHTML(m, o, I));
    const change = modelChange(prev, m, effortLabel);
    if (change) {
      // The switch happened before the question this answers, so the line goes above that question.
      const at = msgs[i - 1]?.role === 'user' ? out.length - 1 : out.length;
      out.splice(at, 0, `<div class="model-change"><span>${esc(change)}</span></div>`);
    }
    if (m.model) prev = m;
    out.push(assistantHTML(m, o, I, summary));
  });
  return out.join('');
}

// deps: { icons, stepSummary, effortLabel, theme } from the app, so the page looks exactly like the chat.
// theme is 'light' or 'dark' when Rold is set to one; otherwise the page follows the reader's system.
export async function buildShareHTML(chat, opts, { icons: I, stepSummary, effortLabel = (k) => k, theme = '' }) {
  const o = { ...SHARE_DEFAULTS, ...opts };
  const { css, icon } = await loadAssets();
  const msgs = shareable(chat);
  const title = chat.title || 'Chat';
  const date = new Date().toLocaleDateString(undefined, { year: 'numeric', month: 'long', day: 'numeric' });
  const thread = threadHTML(msgs, o, I, stepSummary, effortLabel);
  const models = [...new Set(msgs.map((m) => (m.role === 'assistant' && modelName(m.model)) || '').filter(Boolean))];
  const home = chrome.runtime.getManifest().homepage_url;
  const iconTag = isImageSrc(icon) ? `<img src="${icon}" alt="">` : '';
  // No network at all: the page, and every visual in it, can't load or send anything.
  const csp = "default-src 'none'; script-src 'unsafe-inline' 'unsafe-eval'; style-src 'unsafe-inline'; img-src data:; font-src data:; media-src data:";
  return `<!doctype html>
<html lang="${esc(navigator.language || 'en')}"${theme === 'light' || theme === 'dark' ? ` data-theme="${theme}"` : ''}>
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="${csp}">
<meta name="referrer" content="no-referrer">
<meta name="generator" content="Rold">
<title>${esc(title)} · Rold</title>
${isImageSrc(icon) ? `<link rel="icon" href="${icon}">` : ''}
${theme === 'light' || theme === 'dark' ? '' : `<script>(${followSystem})()</script>`}
<style>${css.replace(/<\/style/gi, '<\\/style')}${PAGE_CSS}</style>
</head>
<body>
<div class="share-page">
  <header class="share-head">
    <div class="share-brand">${iconTag}<span>Rold</span></div>
    <h1>${esc(title)}</h1>
    <div class="share-meta">Shared ${esc(date)}${models.length ? ` · ${esc(models.join(', '))}` : ''}</div>
  </header>
  <main class="thread">${thread}</main>
  <footer class="share-foot">A conversation with Rold${isWebUrl(home) ? ` · <a href="${esc(home)}" target="_blank" rel="noopener noreferrer">${esc(home.replace(/^https?:\/\/(www\.)?/i, '').replace(/\/$/, ''))}</a>` : ''}</footer>
</div>
<script>(${pageScript})()</script>
</body>
</html>`;
}
