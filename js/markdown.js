// Small, safe markdown renderer. All text is HTML-escaped; only http(s)/mailto links survive.

export const esc = (s) =>
  String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

function safeUrl(u) {
  try {
    const x = new URL(u);
    return ['http:', 'https:', 'mailto:'].includes(x.protocol) ? x.href : null;
  } catch {
    return null;
  }
}

function basic(s) {
  return esc(s)
    .replace(/\*\*([^*\n]+)\*\*/g, '<strong>$1</strong>')
    .replace(/__([^_\n]+)__/g, '<strong>$1</strong>')
    .replace(/(^|[^*\w])\*([^*\n]+)\*(?!\w)/g, '$1<em>$2</em>')
    .replace(/(^|[^_\w])_([^_\n]+)_(?!\w)/g, '$1<em>$2</em>')
    .replace(/~~([^~\n]+)~~/g, '<del>$1</del>');
}

const link = (href, inner) => `<a href="${esc(href)}" target="_blank" rel="noopener noreferrer">${inner}</a>`;

export function inline(src) {
  const toks = [];
  const put = (h) => `\u0000${toks.push(h) - 1}\u0000`;
  let s = src.replace(/`([^`\n]+)`/g, (m, c) => put(`<code>${esc(c)}</code>`));
  s = s.replace(/\[([^\]\n]+)\]\(<?(https?:\/\/[^\s)>]+|mailto:[^\s)>]+)>?(?:\s+"[^"]*")?\)/g, (m, t, u) => {
    const h = safeUrl(u);
    return h ? put(link(h, basic(t))) : m;
  });
  // A link to another of the user's chats (js/chats.js): it opens in this page.
  s = s.replace(/\[([^\]\n]+)\]\(#chat=([\w-]+)\)/g, (m, t, id) => put(`<a href="#chat=${id}" data-chat="${id}">${basic(t)}</a>`));
  s = s.replace(/(^|[\s(])(https?:\/\/[^\s<>()]*[^\s<>().,;:!?'"\]])/g, (m, pre, u) => {
    const h = safeUrl(u);
    return h ? pre + put(link(h, esc(u.replace(/^https?:\/\/(www\.)?/, '')))) : m;
  });
  s = s.replace(/\\([*_~`])/g, (m, c) => put(c)); // "\*" is a plain asterisk
  return basic(s).replace(/\u0000(\d+)\u0000/g, (m, i) => toks[+i]);
}

const RE = {
  fence: /^\s*(```+(?=[^`]*$)|~~~+)\s*([\w+#.-]*).*$/, // what follows the language (a title, line numbers) isn't shown
  heading: /^(#{1,6})\s+(.*?)\s*#*\s*$/,
  hr: /^\s*([-*_])(\s*\1){2,}\s*$/,
  quote: /^\s*>\s?/,
  list: /^(\s*)([-*+]|\d+[.)])\s+(.*)$/,
  tableSep: /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/,
};

// Table cells that rate something (severity, priority, risk), in English and Spanish.
const LEVELS = new Map([
  ['high', ['critical', 'high', 'crítica', 'critica', 'crítico', 'critico', 'alta', 'alto']],
  ['medium', ['medium', 'moderate', 'media', 'medio', 'moderada', 'moderado']],
  ['low', ['low', 'minor', 'baja', 'bajo', 'menor']],
].flatMap(([lvl, words]) => words.map((w) => [w, lvl])));

// A | inside `code` or written \| belongs to its cell.
const splitRow = (line) =>
  line.trim().replace(/^\|/, '').replace(/(?<!\\)\|$/, '').replace(/(`+)(?!`)(.*?[^`])\1(?!`)/g, (code) => code.replace(/\\?\|/g, '\\|'))
    .split(/(?<!\\)\|/).map((c) => c.replace(/\\\|/g, '|').trim());

function isBlockStart(lines, i) {
  const l = lines[i];
  return (
    RE.fence.test(l) || RE.heading.test(l) || RE.hr.test(l) || RE.quote.test(l) || RE.list.test(l) ||
    (l.includes('|') && i + 1 < lines.length && RE.tableSep.test(lines[i + 1]))
  );
}

function renderList(block) {
  // block: array of lines belonging to one list (may contain nested, indented lines)
  const first = block[0].match(RE.list);
  const baseIndent = first[1].length;
  const ordered = /\d/.test(first[2]);
  const start = ordered ? parseInt(first[2], 10) : 1;
  const items = [];
  for (const line of block) {
    const m = line.match(RE.list);
    if (m && m[1].length <= baseIndent + 1) items.push([m[3]]);
    else if (items.length) items[items.length - 1].push(line.slice(Math.min(baseIndent + 2, line.search(/\S|$/))));
  }
  const tag = ordered ? 'ol' : 'ul';
  const startAttr = ordered && start !== 1 ? ` start="${start}"` : '';
  return `<${tag}${startAttr}>${items
    .map(([head, ...rest]) => {
      const task = head.match(/^\[([ xX])\]\s+(.*)$/);
      const headHtml = task
        ? `<input type="checkbox" disabled${task[1] !== ' ' ? ' checked' : ''}> ${inline(task[2])}`
        : inline(head);
      const nested = rest.filter((r) => r.trim()).length ? renderMarkdown(rest.join('\n')) : '';
      return `<li>${headHtml}${nested}</li>`;
    })
    .join('')}</${tag}>`;
}

// ---------------------------------------------------------------------------
// Draft cards: ```email-draft, ```message-draft, ```post-draft and ```event-draft blocks
// become cards with Copy and Open buttons.

const DRAFTS = { 'email-draft': 'Email draft', 'message-draft': 'Message draft', 'post-draft': 'Post draft', 'event-draft': 'Event' };
const DRAFT_FIELDS = new Set(['to', 'cc', 'bcc', 'subject', 'title', 'start', 'end', 'location', 'platform', 'channel', 'when']);
const FIELD_NAMES = { to: 'To', cc: 'Cc', bcc: 'Bcc', subject: 'Subject', title: 'Title', start: 'Starts', end: 'Ends', location: 'Where', platform: 'On', channel: 'In', when: 'When' };

function parseDraft(src) {
  const lines = src.replace(/\r\n?/g, '\n').split('\n');
  const head = {};
  let k = 0;
  while (k < lines.length) {
    const m = lines[k].match(/^\s*([A-Za-z]+)\s*:\s*(.*)$/);
    if (!m || !DRAFT_FIELDS.has(m[1].toLowerCase())) break;
    const v = m[2].trim();
    if (v && !/^\(optional\)$/i.test(v)) head[m[1].toLowerCase()] = v;
    k++;
  }
  return { head, body: lines.slice(k).join('\n').trim() };
}

// "2026-11-25 14:00" → local Date (time optional).
function parseWhen(s) {
  const m = String(s || '').match(/(\d{4})-(\d{1,2})-(\d{1,2})(?:[ T]+(\d{1,2}):(\d{2}))?/);
  if (!m) return null;
  return { date: new Date(+m[1], +m[2] - 1, +m[3], +(m[4] || 0), +(m[5] || 0)), allDay: !m[4] };
}
const pad = (n) => String(n).padStart(2, '0');
const ymd = (d) => `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}`;
const stamp = (d) => `${ymd(d)}T${pad(d.getHours())}${pad(d.getMinutes())}00`;
const isoLocal = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}:00`;

function draftLinks(kind, head, body) {
  const q = (o) => Object.entries(o).filter(([, v]) => v).map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join('&');
  if (kind === 'email-draft') {
    return [
      ['Open in Gmail', `https://mail.google.com/mail/?view=cm&fs=1&${q({ to: head.to, cc: head.cc, bcc: head.bcc, su: head.subject, body })}`],
      ['Open in Outlook', `https://outlook.office.com/mail/deeplink/compose?${q({ to: head.to, cc: head.cc, subject: head.subject, body })}`],
    ];
  }
  if (kind === 'post-draft' && body.length <= 280) return [['Post on X', `https://x.com/intent/post?${q({ text: body })}`]];
  if (kind === 'event-draft') {
    const start = parseWhen(head.start || head.when);
    if (!start) return [];
    let end = parseWhen(head.end);
    if (!end || end.date <= start.date) end = { date: new Date(start.date.getTime() + (start.allDay ? 86400000 : 3600000)), allDay: start.allDay };
    const dates = start.allDay ? `${ymd(start.date)}/${ymd(end.date)}` : `${stamp(start.date)}/${stamp(end.date)}`;
    return [
      ['Add to Google Calendar', `https://calendar.google.com/calendar/render?action=TEMPLATE&${q({ text: head.title, dates, location: head.location, details: body })}`],
      ['Add to Outlook', `https://outlook.office.com/calendar/deeplink/compose?${q({ subject: head.title, startdt: isoLocal(start.date), enddt: isoLocal(end.date), location: head.location, body, allday: start.allDay ? 'true' : '' })}`],
    ];
  }
  return [];
}

function draftCard(kind, src) {
  const { head, body } = parseDraft(src);
  const fields = Object.entries(head)
    .filter(([k]) => !(kind === 'event-draft' && k === 'title'))
    .map(([k, v]) => `<div><dt>${FIELD_NAMES[k] || esc(k)}</dt><dd>${esc(v)}</dd></div>`).join('');
  const title = kind === 'event-draft' && head.title ? `<div class="draft-title">${esc(head.title)}</div>` : '';
  const copyText = kind === 'email-draft' && head.subject ? `Subject: ${head.subject}\n\n${body}` : body;
  const links = draftLinks(kind, head, body)
    .map(([label, href]) => `<a class="btn" href="${esc(href)}" target="_blank" rel="noopener noreferrer">${esc(label)}</a>`).join('');
  return `<div class="draft" data-kind="${kind}"><div class="draft-tag">${DRAFTS[kind]}</div>${title}${fields ? `<dl class="draft-fields">${fields}</dl>` : ''}${
    body ? `<div class="draft-body">${esc(body)}</div>` : ''
  }<textarea class="draft-text" hidden>${esc(copyText)}</textarea><div class="draft-actions"><button class="btn copy-draft" type="button">Copy</button>${links}</div></div>`;
}

export function renderMarkdown(md) {
  const lines = String(md || '').replace(/\r\n?/g, '\n').split('\n');
  let html = '';
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];

    const fence = line.match(RE.fence);
    if (fence) {
      const buf = [];
      i++;
      const end = new RegExp(`^\\s*${fence[1][0]}{${fence[1].length},}\\s*$`);
      while (i < lines.length && !end.test(lines[i])) buf.push(lines[i++]);
      i++;
      const kind = (fence[2] || '').toLowerCase();
      if (Object.hasOwn(DRAFTS, kind)) { html += draftCard(kind, buf.join('\n')); continue; }
      if (kind === 'visual') {
        html += `<div class="visual-host"><textarea class="visual-src" hidden>${esc(buf.join('\n'))}</textarea><div class="visual-loading">Drawing…</div></div>`;
        continue;
      }
      const lang = fence[2] ? ` data-lang="${esc(fence[2])}"` : '';
      html += `<pre${lang}><button class="copy-code" type="button" title="Copy">Copy</button><code>${esc(buf.join('\n'))}</code></pre>`;
      continue;
    }
    if (!line.trim()) { i++; continue; }

    const h = line.match(RE.heading);
    if (h) { const n = h[1].length; html += `<h${n}>${inline(h[2])}</h${n}>`; i++; continue; }

    if (RE.hr.test(line)) { html += '<hr>'; i++; continue; }

    if (RE.quote.test(line)) {
      const buf = [];
      while (i < lines.length && lines[i].trim() && RE.quote.test(lines[i])) buf.push(lines[i++].replace(RE.quote, ''));
      html += `<blockquote>${renderMarkdown(buf.join('\n'))}</blockquote>`;
      continue;
    }

    if (line.includes('|') && i + 1 < lines.length && RE.tableSep.test(lines[i + 1])) {
      const head = splitRow(line);
      const aligns = splitRow(lines[i + 1]).map((c) => (c.startsWith(':') && c.endsWith(':') ? 'center' : c.endsWith(':') ? 'right' : ''));
      i += 2;
      const rows = [];
      while (i < lines.length && lines[i].includes('|') && lines[i].trim()) rows.push(splitRow(lines[i++]));
      // A cell that is only a level (High, Medium, Low…) gets a colored dot before it.
      const dot = (c) => {
        const lvl = LEVELS.get(c.replace(/[*_`]/g, '').trim().toLowerCase());
        return lvl ? `<span class="lvl lvl-${lvl}"></span>` : '';
      };
      // Sentences in the cells (not just values): smaller text, so the columns fit the answer.
      const prose = rows.some((r) => r.some((c) => c.replace(/\]\([^)]*\)/g, ']').length > 60));
      // <br> is the only way to break a line inside a markdown table cell. In a table of sentences,
      // a short first line before the text (the item's place or link) is drawn as a small label.
      const cellBody = (t, c) => {
        const parts = c.split(/<br\s*\/?>/i).map(inline);
        if (t === 'td' && prose && parts.length > 1 && parts[0].replace(/<[^>]+>/g, '').length <= 60) {
          return `<span class="cell-top">${parts[0]}</span>${parts.slice(1).join('<br>')}`;
        }
        return parts.join('<br>');
      };
      const cell = (t, c, j) => `<${t}${aligns[j] ? ` style="text-align:${aligns[j]}"` : ''}>${t === 'td' ? dot(c) : ''}${cellBody(t, c)}</${t}>`;
      html += `<div class="table-wrap"><table${prose ? ' class="prose"' : ''}><thead><tr>${head.map((c, j) => cell('th', c, j)).join('')}</tr></thead><tbody>${rows
        .map((r) => `<tr>${head.map((_, j) => cell('td', r[j] || '', j)).join('')}</tr>`)
        .join('')}</tbody></table></div>`;
      continue;
    }

    if (RE.list.test(line)) {
      const buf = [line];
      const first = line.match(RE.list);
      const baseIndent = first[1].length;
      const ordered = /\d/.test(first[2]);
      i++;
      while (i < lines.length) {
        const l = lines[i];
        if (!l.trim()) {
          // blank line: continue list only if the next line is still part of it
          const next = lines[i + 1];
          if (next && (RE.list.test(next) || /^\s{2,}\S/.test(next))) { i++; continue; }
          break;
        }
        const m = l.match(RE.list);
        if (m && m[1].length <= baseIndent + 1 && /\d/.test(m[2]) !== ordered) break; // list type changed
        if (m || l.search(/\S/) > baseIndent) { buf.push(l); i++; continue; }
        break;
      }
      html += renderList(buf);
      continue;
    }

    const buf = [];
    while (i < lines.length && lines[i].trim() && !(buf.length && isBlockStart(lines, i))) buf.push(lines[i++].trim());
    html += `<p>${buf.map(inline).join('<br>')}</p>`;
  }
  return html;
}
