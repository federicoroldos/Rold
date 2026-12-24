// Acting on a page: what needs the user's OK (approve, crucialClick), the list of what can be pressed
// (pageView), clicks, dates and forms.

import { withTimeout, openAgentTab, tabText, inject, injectAt, sleep, guardTab, CHECK_FRAME, AD_FRAME, isBlockedUrl, settle, isWebUrl, fromFrame, frameIds, host } from './tabs.js';
import {
  armDialogs, takeDialogs, readField, typeEl, pickDateEl, clickEl, snapshotPage, findField, setCount, describeEl, pickOption, dateLabelFor,
  findNextMonth, panelInputs, findByLabel,
} from './page.js';
import { plain } from './text.js';
import { realClick, controlTab, centerOfId, press } from './computer.js';
import { readPageType, readBarrierResult } from './reading.js';

export const dialogPlan = (a, approvedCrucial) => ({ accept: a.dialog === 'accept' || (a.dialog !== 'dismiss' && approvedCrucial), text: a.dialog_text ?? null, hold: true });

export async function armPage(tabId, frameId, plan) {
  try {
    await withTimeout(chrome.scripting.executeScript({ target: { tabId, frameIds: [frameId || 0] }, world: 'MAIN', func: armDialogs, args: [plan] }), 3000, 'arm');
  } catch {}
}

// What happened besides the page change: dialogs it answered, windows it opened.
export async function pageEvents(tabId, frameId, before, ctx) {
  const out = [];
  let seen = [];
  try {
    const [r] = await withTimeout(chrome.scripting.executeScript({ target: { tabId, frameIds: [frameId || 0] }, world: 'MAIN', func: takeDialogs }), 3000, 'take');
    seen = r?.result || [];
  } catch {}
  for (const s of seen) {
    if (s.type === 'alert') out.push(`The page showed an alert: “${s.message}” (closed).`);
    else if (s.type === 'confirm') out.push(`The page asked “${s.message}” in a confirm dialog, answered ${s.answer}.${s.answer === 'Cancel' ? ' To answer OK, do the same action again with dialog="accept".' : ''}`);
    else if (s.type === 'prompt') out.push(`The page asked “${s.message}” in a prompt dialog, answered ${s.answer}.${s.answer === 'Cancel' ? ' To answer it, do the same action again with dialog_text set to the answer.' : ''}`);
    else if (s.type === 'open') {
      const t = await openAgentTab(s.url, ctx).catch(() => null);
      if (t) before?.add(t.id);
      out.push(t ? `The page opened ${s.url} in a new window: it's tab id=${t.id}.` : `The page tried to open ${s.url} in a new window.`);
    }
  }
  if (before) {
    for (const t of await chrome.tabs.query({}).catch(() => [])) {
      if (!before.has(t.id)) out.push(`A new tab opened: id=${t.id} | ${tabText(t)}`);
    }
  }
  return out.length ? `\n${out.join('\n')}` : '';
}

// Crucial actions wait for the user's approval in Guard mode (send, pay, delete, submit…).
// Read without accents and in lower case. Words that are also nouns or common in links ("compra", "share")
// count only at the start of the label, where a button says what it does.
const CRUCIAL = new RegExp([
  // English
  String.raw`\b(?:send|submit|post|publish|tweet|retweet|repost|reply|comment|pay|buy|purchase|order|pre-?order|checkout|confirm|delete|remove|unsubscribe|deactivate|transfer|book|reserve|donate|sign up|subscribe|save|apply)\b`,
  String.raw`^(?:share|invite|merge|deploy|approve|authori[sz]e|withdraw|deposit|rent|hire|bid|place (?:my |your )?bid|check out(?: now| securely)?$|start (?:my |your )?(?:free )?(?:trial|membership|subscription))\b`,
  String.raw`\b(?:proceed|continue|go) to (?:the )?payment\b|\b(?:cancel|close|end|terminate)\b.{0,20}\b(?:account|subscription|membership|plan|order|booking|reservation|appointment)\b`,
  // Spanish: infinitives anywhere, "pagá / paga / pague" at the start, and the ways a shop says "buy"
  String.raw`\b(?:enviar|publicar|responder|comentar|pagar|comprar|pedir|confirmar|eliminar|borrar|quitar|suscribir|reservar|guardar|aplicar|donar|transferir|contratar|finalizar|firmar|depositar|abonar|autorizar|desactivar|compartir|invitar|encargar|anular|agendar|postular)(?:me|te|se|nos|l[aeo]s?)?\b`,
  String.raw`^(?:envi[ae]|publica|publique|respond[ea]|coment[ae]|paga|pague|compr[ae]|confirm[aeo]|elimin[ae]|borr[ae]|quita|reserv[ae]|guard[ae]|aplica|aplique|dona|contrat[ae]|finaliza|finalice|firm[ae]|deposit[ae]|abon[ae]|autoriza|autorice|desactiv[ae]|invit[ae]|encarga|encargue|anul[ae]|agend[ae]|transferi|transfier[ae]|comparti|compart[ea]|pedi|pid[ea]|suscrib[aei])(?:me|te|se|nos|l[aeo]s?)?\b`,
  String.raw`\b(?:realiz|hac|tramit|complet|termin|efectu|proces|cerr|continu|segui)[a-z]*(?: (?:el|la|un|una|tu|mi|su|con|al|a))* (?:pedido|compra|pago|orden|reserva|transferencia|suscripcion)\b`,
  String.raw`\b(?:cancel|cierr|cerr)[a-z]*\b.{0,20}\b(?:cuenta|suscripcion|membresia|plan|pedido|compra|reserva|turno|servicio)\b|\bdar(?:me|te|se)? de baja\b`,
  // Portuguese, German, French, Italian
  String.raw`\b(?:excluir|apagar|salvar|assinar|kaufen|bestellen|bezahlen|absenden|senden|loschen|kundigen|buchen|reservieren|veroffentlichen|speichern|abonnieren|uberweisen|acheter|payer|envoyer|supprimer|publier|confirmer|enregistrer|s.abonner|acquistare|inviare|eliminare|prenotare|confermare|pubblicare)\b`,
  String.raw`^(?:commander|reserver|valider|acquista|invia|prenota|conferma|pubblica|salva|abbonati|ordina ora)\b`,
].join('|'));
const sayCrucial = (label) => CRUCIAL.test(plain(label).trim());

// Clicks that only stage something (a cart, a wishlist) never need approval on their own.
const HARMLESS = /^\s*(add to (cart|bag|basket|trolley|wishlist|wish list|favorites|favourites)|añadir al carrito|agregar al carrito|añadir a la cesta|añadir a favoritos)(?![a-z])/i;
// A button that just runs a search (dates, places, filters) only looks things up, whatever the form around it.
export const SEARCHY = /^\s*(search|find|buscar|busca|consultar|cotizar|actualizar (?:búsqueda|busqueda|resultados)|update (?:search|results)|ver (resultados|horarios|disponibilidad|precios|ofertas|pasajes|vuelos|opciones)|show (results|flights|prices|fares|availability)|check availability|look up|rechercher|suchen|pesquisar|procurar)(?![a-z])/i;
export const searchy = (d) => SEARCHY.test(d.label || '') && !sayCrucial(d.label);
// Getting rid of a popup, or turning cookies down, decides nothing for the user, though the button is
// often a form's submit button ("No thanks") or says "Confirm my choices".
const DISMISS = /^\s*(close( (this )?(dialog|popup|modal|window|banner|message|ad|menu))?|dismiss|skip( ad)?|no,? thanks|no,? thank you|not now|maybe later|remind me later|continue without (accepting|signing (up|in))|cerrar( (ventana|di[aá]logo|aviso|mensaje|anuncio))?|omitir( anuncio)?|no,? gracias|ahora no|m[aá]s tarde|quiz[aá]s m[aá]s tarde|continuar sin aceptar|fechar|agora n[aã]o|n[aã]o,? obrigad[oa]|[×✕✖xX])\s*[.!]?\s*$/i;
const REFUSE = /^\s*(reject|decline|refuse|deny|disagree|rechazar|rehusar|denegar|recusar|rejeitar)\b|\b(necessary|essential|required) (cookies )?only\b|\bonly (strictly )?(necessary|essential|required)\b|\b(s[oó]lo|solamente|[uú]nicamente) (las )?(cookies )?(necesarias|esenciales|t[eé]cnicas)\b|^\s*(save|confirm|guardar|confirmar)( my| mis)? (choices?|preferences|selection|settings|selecci[oó]n|elecci[oó]n|preferencias|configuraci[oó]n)\s*$/i;
const dismisses = (d) => (!!d.floats && !d.filled && DISMISS.test(d.label || '')) || (!!d.consent && REFUSE.test(d.label || ''));
export const crucialClick = (d) => !dismisses(d) && !HARMLESS.test(d.label || '') && !searchy(d) && (sayCrucial(d.label) || (d.submit && !d.search));

// Enter and Space press the button or link that has the focus, and that counts like the click. In a
// field, Enter sends the form (or the message).
const pressable = (d) => d.submit || /^(a|button|summary)$/.test(d.tag) || (d.tag === 'input' && /^(button|image|reset)$/.test(d.type || '')) ||
  /^(button|link|menuitem|option|tab|switch)$/.test(d.role || '');
export const crucialKey = (key, d) => {
  if (!d || (key !== 'Enter' && key !== ' ')) return false;
  if (key === 'Enter' && !d.search && (d.multiline || d.submit || d.tag === 'input')) return true;
  return pressable(d) && crucialClick(d);
};

// The same action approved a moment ago (a "Delete" and then the page's own "Delete" confirm
// dialog) is one decision: the second identical request passes once without asking again.
export const SCRIPT_ASK = 'Run a script on ';
export async function approve(ctx, text, crucial) {
  if (!crucial || ctx.permission === 'full') return true;
  const last = ctx.run?.lastApproval;
  if (last && last.text === text && Date.now() - last.at < 30000) {
    ctx.run.lastApproval = null;
    return true;
  }
  // The user just approved this through request_approval ("Place the order for …?"): the click on
  // "Place order" that carries it out shouldn't ask again. Every word of the control's label must
  // appear in what they approved, and it counts once.
  const asked = ctx.run?.askedApproval;
  const label = text.startsWith(SCRIPT_ASK) ? '' : /“([^”]+)”/.exec(text)?.[1] || ''; // a script is always shown
  const words = label.toLowerCase().match(/[\p{L}\p{N}]{3,}/gu) || [];
  if (asked && Date.now() - asked.at < 60000 && words.length && words.every((w) => asked.text.includes(w))) {
    ctx.run.askedApproval = null;
    return true;
  }
  const ok = await ctx.confirm(text);
  if (ok && ctx.run) ctx.run.lastApproval = { text, at: Date.now() };
  return ok;
}

// A dialog or banner that covers part of the page (cookie notice, sign-in popup). Self-contained:
// injected with chrome.scripting. Returns its name, or '' when nothing blocks the page.
function openDialog() {
  const area = innerWidth * innerHeight;
  for (const el of document.querySelectorAll('dialog[open], [aria-modal="true"], [role="dialog"], [role="alertdialog"]')) {
    if (!el.checkVisibility?.({ visibilityProperty: true })) continue;
    let modal = el.getAttribute('aria-modal') === 'true';
    try { modal = modal || el.matches(':modal'); } catch {}
    const r = el.getBoundingClientRect();
    if (!(modal || (r.width * r.height > 0.08 * area && r.width * r.height < 0.95 * area))) continue;
    const label = el.getAttribute('aria-label') || document.getElementById(el.getAttribute('aria-labelledby') || '-')?.textContent || el.querySelector('h1,h2,h3')?.textContent || el.innerText || '';
    return label.replace(/\s+/g, ' ').trim().slice(0, 60) || 'untitled';
  }
  return '';
}
export const dialogNote = async (tabId) => {
  const d = await inject(tabId, openDialog).catch(() => '');
  return d ? `[A dialog is open ("${d}") and may block the page. Close or accept it first (get_page_elements shows its buttons).]` : '';
};

// A date typed into a field that only takes a calendar pick (read-only, or a button-like field): read
// the date (2027-01-22, 22/01/2027, 22-1-27; day first when it is ambiguous) and click it in the
// field's own calendar instead of failing, so one type_text per date fills a form.
function parseDateText(t) {
  const s = String(t).trim();
  let m = s.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/);
  if (m) return [+m[1], +m[2] - 1, +m[3]];
  m = s.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2}|\d{4})$/);
  if (!m) return null;
  let [a, b, yy] = [+m[1], +m[2], +m[3]];
  if (yy < 100) yy += 2000;
  if (b > 12 && a <= 12) [a, b] = [b, a];
  return b > 12 ? null : [yy, b - 1, a];
}
// Verify numeric dates after the page has had time to reject or reformat an entry.
export async function dateEntryError(tabId, frameId, id, requested) {
  const want = parseDateText(requested);
  if (!want) return '';
  const shown = await injectAt(tabId, frameId, readField, [id]);
  const got = parseDateText(shown);
  const exact = got && got.every((n, i) => n === want[i]);
  const ambiguous = got && got[1] < 12 && got[2] <= 12 && got[0] === want[0] && got[1] + 1 === want[2] && got[2] === want[1] + 1;
  if (!exact && !ambiguous) return `The requested date “${requested}” could not be confirmed: the field shows “${shown || '(blank)'}”. Check the calendar before searching.`;
  return '';
}
export async function typeOrPickDate(tabId, frameId, local, text, submit, append) {
  const r = await injectAt(tabId, frameId, typeEl, [local, String(text), !!submit, !!append]);
  const date = parseDateText(text);
  if (r?.ok && date && !submit && !append) await sleep(300);
  const rejected = r?.ok && date && !submit && !append && await dateEntryError(tabId, frameId, local, text);
  const dt = rejected || (!r?.ok && /read-only|not a text field/.test(r?.error || '')) ? date : null;
  if (!dt) return r;
  const p = await injectAt(tabId, frameId, pickDateEl, [local, ...dt]);
  if (p?.ok && (!rejected || !(await dateEntryError(tabId, frameId, local, text)))) return { ok: true, chose: '', picked: p.value };
  return { ok: false, error: rejected || p?.error || r.error };
}

// With computer use the click is a real one, with the mouse: many pages ignore clicks made by scripts.
// Not when something covers the element, nor when the browser won't let Rold control the tab.
export async function clickAtId(tabId, frameId, id, ctx) {
  if (ctx?.computer) {
    const real = await realClick(tabId, frameId, id, ctx);
    if (real) return real;
  }
  const result = await injectAt(tabId, frameId, clickEl, [id]);
  if (!result?.pageWorldClick) return result;
  const [r] = await withTimeout(chrome.scripting.executeScript({
    target: { tabId, frameIds: [frameId || 0] }, world: 'MAIN',
    func: (id) => {
      const el = document.querySelector(`[data-rold-id="${CSS.escape(String(id))}"]`);
      const link = el?.closest('a[href]');
      if (!link || !/^javascript:/i.test(link.getAttribute('href') || '')) return false;
      // Return before a navigation replaces the execution context.
      setTimeout(() => el.click(), 0);
      return true;
    }, args: [id],
  }), 4000, 'slow').catch((e) => {
    // The link was found and its click queued; a page that starts a slow reload can hold the
    // answer back. What the page does next is read after the click, like any other.
    if (e.message === 'slow') return [{ result: true }];
    throw e;
  });
  return r?.result ? result : { ok: false, error: 'The link changed before it could be clicked. Call get_page_elements again.' };
}
const MAX_VIEW = 16000;
const indentOf = (d) => '  '.repeat(Math.min(d, 8));
// What a page that changed a lot shows: the items in view, with no area header left holding nothing.
function inView(items) {
  let keep = items.filter((i) => !/ \(offscreen\)$/.test(i.t));
  for (let pass = 0; pass < 3; pass++) keep = keep.filter((i, j) => i.id || !/:$/.test(i.t) || (keep[j + 1] && keep[j + 1].d > i.d));
  return keep;
}
const fmtItems = (items, prefix) => items.map((i) => `${indentOf(i.d)}${i.id ? `[${prefix}${i.id}] ` : ''}${i.t}`).join('\n');

// A structured view of a tab: headings, areas, dialogs and interactive elements with ids,
// including open shadow roots and iframes. With diff, only what changed since the last view.
export async function pageView(tabId, opts = {}) {
  await guardTab(tabId);
  let results;
  try {
    results = await chrome.scripting.executeScript({ target: { tabId, allFrames: !opts.selector }, injectImmediately: true, func: snapshotPage, args: [opts] });
  } catch (e) {
    throw new Error(`Can't access this tab (${e.message}). Browser-internal pages and the add-ons store are off limits.`);
  }
  const top = results.find((r) => r.frameId === 0)?.result || results[0]?.result;
  if (!top) throw new Error('Could not read this page.');
  if (top.error) return { error: top.error, url: '', title: '' };
  // A look at one part of the page doesn't update what actions are compared with: take that
  // whole-page baseline now, so the next click reports only what it changed.
  if (opts.selector && !opts.diff) await chrome.scripting.executeScript({ target: { tabId }, func: snapshotPage, args: [{}] }).catch(() => {});
  const frames = results
    .filter((r) => r.frameId !== 0 && r.result?.items?.length && !(top.layers?.some((l) => l.frame) ? CHECK_FRAME : AD_FRAME).test(r.result.url || '') && !isBlockedUrl(r.result.url))
    .slice(0, 6);

  const head = [];
  if (top.missed) head.push(`Nothing matches the selector ${top.missed}, so this is the whole page.`);
  if (top.blocker) head.push(top.blockerOpened
    ? `A menu or panel that was opened covers the page: use its items, or close it (${top.blocker}) to reach the page behind.`
    : `A popup covers the whole page and blocks every click behind it: close it first (${top.blocker}).`);
  // What floats over the page (cookie notices, offers, chats), named as a person would, with its buttons.
  for (const l of top.layers || []) {
    if (opts.diff && !l.fresh && !l.covers) continue;
    head.push(`On top of the page${l.covers ? ', blocking it' : ''}: ${l.kind}${l.text ? ` (“${l.text}”)` : ''}.${l.buttons.length ? ` Buttons: ${l.buttons.map((b) => `[${b.id}] ${b.name}`).join(', ')}.` : ''}${l.frame ? ' Its buttons are in the frame section.' : !l.buttons.length ? ' No buttons found: look at it in a screenshot, or try Escape.' : l.covers && !l.out ? ' None of them clearly closes it: if you need to get rid of it, look at it in a screenshot, or try Escape.' : ''}`);
  }
  if (top.dialog) head.push(`A dialog is open ("${top.dialog}"). If it blocks the task, deal with it first (close, accept or fill it).`);
  let body;
  let changed = 0;
  if (opts.diff && top.changes) {
    const { added, removed } = top.changes;
    changed = added.length + removed;
    const frameAdds = frames.filter((f) => f.result.changes?.added?.length);
    const words = [...(top.changes.words || []), ...frames.flatMap((f) => f.result.changes?.words || [])].slice(0, 5);
    if (!added.length && !removed && !frameAdds.length && words.length) {
      body = `The controls are the same; new text on the page: ${words.map((w) => `“${w}”`).join(' · ')}`;
    } else if (!added.length && !removed && !frameAdds.length) {
      body = 'No visible change on the page. If you expected one, the action may not have worked: check with get_page_elements or a screenshot.';
    } else if (added.length > 80) {
      // A dialog the action just opened is what matters: its lines alone, the page behind it by count.
      const dlg = top.dlgN && top.changes.dlgNew ? top.dlgN : 0;
      body = `The page changed a lot (${added.length} new or changed items, ${removed} gone). ${dlg ? 'The dialog:' : 'Current view:'}\n${fmtItems(dlg ? top.items.slice(0, dlg) : inView(top.items), '')}`;
      const hidden = dlg ? 0 : top.items.length - inView(top.items).length;
      if (hidden > 0) body += `\n[${hidden} more items offscreen: call get_page_elements.]`;
      if (dlg) body += `\n[${top.items.length - dlg} elements behind it not listed: call get_page_elements.]`;
    } else {
      body = `Page changes: ${added.length} new or changed, ${removed} gone.${added.length ? '\n' + fmtItems(added, '') : ''}`;
      for (const f of frameAdds) body += `\nIn frame f${f.frameId}:\n${fmtItems(f.result.changes.added, `f${f.frameId}:`)}`;
    }
  } else {
    // Dialog controls may live in a frame; show them before a long page can truncate them.
    const frameText = frames.map((f) => `--- frame f${f.frameId} (${String(f.result.url).slice(0, 100)}) ---\n${fmtItems(f.result.items, `f${f.frameId}:`)}`).join('\n');
    body = ((top.dialog || top.layers?.some((l) => l.frame)) && frameText ? frameText + '\n' : '') + (fmtItems(top.items, '') || '(nothing interactive on this page)');
    if (top.omitted) body += `\n[${top.omitted} offscreen elements not listed. Scroll, or pass a selector to focus on one part.]`;
    if (top.cut) body += `\n[${top.cut} more elements not listed. Pass a selector to focus on one part.]`;
    if (!top.dialog && !top.layers?.some((l) => l.frame) && frameText) body += '\n' + frameText;
  }
  if (top.scroll?.max > 0) head.push(`Scroll position ${top.scroll.y}/${top.scroll.max}px.`);
  let text = `${head.length ? head.join(' ') + '\n' : ''}${body}`;
  if (text.length > MAX_VIEW) text = text.slice(0, MAX_VIEW) + '\n[cut: too long. Pass a selector to focus on one part.]';
  const count = top.items.filter((i) => i.id).length + frames.reduce((n, f) => n + f.result.items.filter((i) => i.id).length, 0);
  return { text, url: top.url, title: top.title, count, changed };
}

// Waits for the page to settle after an action, then reports what changed. ms is the longest a
// page that just navigated or keeps loading results gets before the report.
export async function afterPageAction(tabId, ms = 900) {
  await sleep(Math.min(ms, 300));
  const calm = await settle(tabId, 450, ms + 3000);
  const t = await chrome.tabs.get(tabId);
  let view = null;
  try { view = await pageView(tabId, { diff: true }); } catch {}
  // A tab in the background draws a menu or dialog late (its animations wait for a frame): when
  // nothing changed yet, look again a few times before saying "no visible change".
  const url0 = t.url;
  for (let i = 0; i < 3 && view && view.text.includes("No visible change on the page"); i++) {
    await sleep(700);
    const now = await chrome.tabs.get(tabId).catch(() => null);
    if (!now || now.url !== url0) break;
    try { view = await pageView(tabId, { diff: true }); } catch { break; }
  }
  const busy = calm ? '' : '\n(The page was still changing when this was taken: results may still be loading. If something is missing, wait and call get_page_elements.)';
  const type = isWebUrl(t.url) ? await inject(tabId, readPageType).catch(() => '') : '';
  const warning = type === 'unavailable' || type === 'security' ? `\n${readBarrierResult(t.url, type).content}` : '';
  return { tab: t, text: `Tab id=${t.id} is now: ${isBlockedUrl(t.url) ? tabText(t) : `${t.title} (${t.url})`}${busy}${warning}${view?.text ? '\n' + view.text : ''}` };
}
// Some date pickers shut or ignore a month arrow that gets a script click but work with a real mouse
// click: use the mouse when the debugger is allowed, the script click otherwise.
async function stepClick(tabId, frame, ctx, id) {
  if (ctx?.computer) {
    try {
      const tab = await controlTab(tabId, ctx);
      const c = await injectAt(tab.id, frame, centerOfId, [id, true]).then((p) => p && fromFrame(tab.id, frame, p));
      if (c) { await press(tab.id, c.x, c.y); return true; }
    } catch {}
  }
  const r = await clickAtId(tabId, frame, id);
  return !!r?.ok;
}
// Fills ONE form field by the name a person would give it, whatever kind of control it is: a text box
// (types, then takes the matching suggestion if a list opens), a <select>, a checkbox or radio, a
// date field or calendar (YYYY-MM-DD, or two dates for a range), a counter panel ("2 adults, 1
// child") or a custom dropdown (opens it, picks the item). Returns one line saying what the field
// shows afterwards, so the model checks the result instead of looking at the page again.
async function clickPicked(tabId, frame, id) {
  const r = await clickAtId(tabId, frame, id);
  if (!r?.ok) throw new Error(r?.error || 'failed');
  await sleep(150);
}
export async function fillField(tabId, ctx, field, value, formLabels = []) {
  const text = String(value ?? '').trim();
  const dates = (text.match(/\d{4}[-/.]\d{1,2}[-/.]\d{1,2}|\d{1,2}[-/.]\d{1,2}[-/.]\d{2,4}/g) || []).map(parseDateText).filter(Boolean);
  const onlyDates = dates.length && !text.replace(/\d{4}[-/.]\d{1,2}[-/.]\d{1,2}|\d{1,2}[-/.]\d{1,2}[-/.]\d{2,4}/g, '').replace(/\b(to|a|al|hasta|and|y)\b/gi, '').replace(/[\s,;–—/>→-]/g, '');
  // "2 adults, 1 child" / "adultos 2" / "2": counts for a counter panel.
  const counts = [];
  if (!dates.length) {
    for (const part of text.split(/,|;|\by\b|\band\b|&|\+/i)) {
      const m = /^\s*(\d{1,2})\s*([^\d]*?)\s*$/.exec(part) || /^\s*([^\d]*?)\s*[:x=]?\s*(\d{1,2})\s*$/.exec(part);
      if (!m) { counts.length = 0; break; }
      const [n, w] = /^\d/.test(part.trim()) ? [+m[1], m[2]] : [+m[2], m[1]];
      counts.push([n, w.trim()]);
    }
  }
  const readBack = async (id) => {
    await sleep(150);
    const v = await injectAt(tabId, frame, readField, [id]);
    return v ? ` (field shows “${v}”)` : '';
  };
  // The page itself first, then what is embedded in it (a booking or payment form is often a frame).
  let frame = 0;
  const look = (id) => injectAt(tabId, id, findField, [field, /^(true|false|yes|no|on|off|si|sí)$/i.test(text) ? 'bool' : 'other', formLabels]);
  let f = await look(0);
  if (!f?.ok) {
    for (const id of await frameIds(tabId)) {
      const g = await look(id).catch(() => null);
      if (g?.ok) { f = g; frame = id; break; }
    }
  }
  if (!f?.ok) {
    // A counter row ("Adults") is not a control until its panel is open: set it if one is showing.
    if (counts.length === 1 && !counts[0][1]) {
      const c = await injectAt(tabId, frame, setCount, [field, counts[0][0]]);
      if (c?.ok) return `${field}: set to ${c.count}`;
    }
    throw new Error(f?.error || `no field named “${field}”`);
  }
  // Filling by name keeps the same limits as typing by id, also in the boxes a field opens.
  const info = await injectAt(tabId, frame, describeEl, [f.id]);
  const secret = () => Object.assign(new Error(SECRET_FIELD), { secret: true });
  if (info?.password && f.kind !== 'check') throw secret();
  if (f.kind === 'opener' && info && crucialClick({ ...info, submit: false })) {
    const site = host((await chrome.tabs.get(tabId)).url);
    if (!(await approve(ctx, `Click ${info.tag} “${info.label}” on ${site}`, true))) throw new Error(`“${info.label}” was not approved by the user`);
  }
  const typeIn = async (id, t) => {
    if ((await injectAt(tabId, frame, describeEl, [id]))?.password) throw secret();
    return injectAt(tabId, frame, typeEl, [id, t, false, false]);
  };
  const done = async (what) => {
    await settle(tabId, 250, 1800);
    return `${field}: ${what}${await readBack(f.id)}`;
  };
  if (f.kind === 'select') {
    const r = await typeIn(f.id, text);
    if (!r?.ok) throw new Error(r?.error || 'failed');
    return done(`chose “${r.chose}”`);
  }
  if (f.kind === 'check') {
    const on = !/^(false|no|off|0|unchecked|uncheck|desmarc\w*)$/i.test(text);
    if (f.checked === on) return `${field}: already ${on ? 'on' : 'off'}`;
    const r = await clickAtId(tabId, frame, f.id);
    if (!r?.ok) throw new Error(r?.error || 'failed');
    return done(on ? 'selected' : 'cleared');
  }
  if (f.kind === 'text') {
    let v = text;
    // A date typed into a day/month/year-masked box goes in the order the box asks for.
    if (dates.length === 1 && onlyDates && f.type !== 'date') {
      const [y, m, d] = dates[0];
      const p = (n) => String(n).padStart(2, '0');
      if (/dd|d\/m|d-m|d\.m|d[ií]a/i.test(f.placeholder)) v = `${p(d)}/${p(m + 1)}/${y}`;
      else if (/mm\/dd|m\/d/i.test(f.placeholder)) v = `${p(m + 1)}/${p(d)}/${y}`;
      else v = `${y}-${p(m + 1)}-${p(d)}`;
    }
    const r = await typeOrPickDate(tabId, frame, f.id, v, false, false);
    if (!r?.ok) throw new Error(r?.error || 'failed');
    // A place or search box lists suggestions as you type: take the one that matches.
    // Search suggestions can be links that navigate immediately; leave a query in the
    // box for the requested submit instead of opening a suggestion and then clicking
    // a different Search button on the destination page.
    const queryBox = f.type === 'search' && /\b(search|buscar|busca|pesquisar|recherche|suche)\b/i.test(`${field} ${f.name}`);
    if (!queryBox && f.tag !== 'textarea' && !dates.length && !/^(number|email|tel|date|time|month|week|datetime-local)$/.test(f.type) && /[\p{L}]/u.test(v)) {
      let p = await injectAt(tabId, frame, pickOption, [f.id, v, f.ac ? 2400 : 600, !!f.ac]);
      // Some autocompletes only search prefixes: retry the first city word, but match
      // suggestions against the original request and report the actual selection.
      const prefix = v.trim().split(/\s+/)[0];
      if (!p?.ok && f.ac && prefix.length >= 4 && prefix !== v) {
        await typeIn(f.id, prefix);
        p = await injectAt(tabId, frame, pickOption, [f.id, v, 2400, true]);
        if (!p?.ok) await typeIn(f.id, v);
      }
      if (p?.ok) { await clickPicked(tabId, frame, p.id); return done(`typed “${v}” and chose “${p.chose}”`); }
      if (p?.options?.length) return done(`typed “${v}”; the suggestions are ${p.options.map((o) => `“${o}”`).join(', ')}: none matched, so the text stays as typed`);
    }
    if (dates.length === 1 && onlyDates) {
      await settle(tabId, 250, 1800);
      const error = await dateEntryError(tabId, frame, f.id, text);
      if (error) throw new Error(error);
    }
    return done(r.picked != null ? `picked ${text} in the calendar` : `typed “${v}”`);
  }
  // A button-like or read-only field.
  // Dates: write each in the calendar's own way of naming its days and click it (the calendar moves
  // to the month by itself); a calendar that names days only by number is picked from its grid.
  if (dates.length && onlyDates) {
    let last = '';
    const confirmsDate = (shown, dt) => {
      const visible = (shown?.match(/\d{4}[-/.]\d{1,2}[-/.]\d{1,2}|\d{1,2}[-/.]\d{1,2}[-/.]\d{2,4}/g) || []).map(parseDateText).filter(Boolean);
      if (visible.length) return visible.some((v) => v.every((n, i) => n === dt[i]));
      // Some fields omit the year but show a localized day and month after clicking
      // the calendar's full-date label. Do not infer a year that is actually displayed.
      const norm = (v) => String(v || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
      const value = norm(shown);
      const year = /\b20\d\d\b/.exec(value);
      if (year && +year[0] !== dt[0]) return false;
      const names = ['es', 'en', 'pt', 'fr', 'it', 'de'].flatMap((l) => ['short', 'long'].map((style) => norm(new Intl.DateTimeFormat(l, { month: style, timeZone: 'UTC' }).format(new Date(Date.UTC(2027, dt[1], 15)))).replace(/\./g, '')));
      return new RegExp(`(?:^|\\D)0?${dt[2]}(?!\\d)`).test(value) && names.some((name) => name.length >= 3 && value.includes(name));
    };
    const open = async () => {
      const o = await clickAtId(tabId, frame, f.id);
      if (!o?.ok) throw new Error(o?.error || 'failed');
      await sleep(200);
      await settle(tabId, 250, 1800);
    };
    // Always press this field first: the calendar of another field (departure) may still be showing,
    // and a day clicked there would go to that field.
    await open();
    for (const dt of dates.slice(0, 2)) {
      let ok = false;
      let nm = await injectAt(tabId, frame, dateLabelFor, [...dt]);
      // The press closed a calendar that was already open: open it again.
      if (!nm) { await open(); nm = await injectAt(tabId, frame, dateLabelFor, [...dt]); }
      if (nm) {
        try { await clickPicked(tabId, frame, String(await idByLabel(tabId, nm.label, frame)).split(':').pop()); ok = true; } catch {}
        if (ok) {
          const shown = await injectAt(tabId, frame, readField, [f.id, true]);
          if (!confirmsDate(shown, dt)) throw new Error(`Clicked ${nm.label}, but the field shows ${shown ? `“${shown}”` : 'a blank value'}; the date is not confirmed. Check the calendar before submitting.`);
        }
      }
      if (!ok) {
        let p = await injectAt(tabId, frame, pickDateEl, [f.id, ...dt]);
        // The month arrow ignored the script click: press it like a person (real mouse) and go on.
        for (let n = 0; n < 14 && !p?.ok && /did not visibly change/.test(p?.error || ''); n++) {
          const nx = p.arrow ? { ok: true, id: p.arrow } : await injectAt(tabId, frame, findNextMonth);
          if (!nx?.ok || !(await stepClick(tabId, frame, ctx, nx.id))) break;
          await settle(tabId, 300, 2000);
          p = await injectAt(tabId, frame, pickDateEl, [f.id, ...dt]);
        }
        if (!p?.ok) throw new Error(p?.error || 'could not pick the date');
        last = p.value;
      }
      await settle(tabId, 200, 1500);
    }
    const shownDates = dates.slice(0, 2).map((d) => `${d[0]}-${String(d[1] + 1).padStart(2, '0')}-${String(d[2]).padStart(2, '0')}`).join(' and ');
    // Say so when the field does not show the day that was asked for: a pick that did not take is not "done".
    await sleep(300);
    let shown = (await injectAt(tabId, frame, readField, [f.id, true])) || last;
    const days = dates.slice(0, 2).map((d) => d[2]);
    if (shown && /\d/.test(shown) && ![days[0]].every((d) => new RegExp(`(?:^|\\D)0?${d}(?!\\d)`).test(shown))) {
      throw new Error(`${field} shows “${shown}” after picking ${shownDates}: the date did not take. Look at the calendar (screenshot) and pick it by hand.`);
    }
    return `${field}: picked ${shownDates}${shown ? ` (field shows “${shown}”)` : ''}`;
  }
  let countErr = '';
  // A lone number ("2") for a field that is itself a stepper: press its plus or minus.
  if (counts.length === 1 && !counts[0][1]) {
    const c = await injectAt(tabId, frame, setCount, [field, counts[0][0], f.id]);
    if (c?.ok) return `${field}: set to ${c.count}`;
    countErr = c?.error || '';
  }
  const press = async () => {
    const open = await clickAtId(tabId, frame, f.id);
    if (!open?.ok) throw new Error(open?.error || 'failed');
    await sleep(150);
    await settle(tabId, 250, 1800);
  };
  if (counts.length && counts.every(([, w]) => w)) {
    await press();
    const out = [];
    for (const [n, w] of counts) {
      const c = await injectAt(tabId, frame, setCount, [w, n]);
      if (!c?.ok) throw new Error(c?.error || 'failed');
      out.push(`${w} ${c.count}`);
    }
    return `${field}: ${out.join(', ')}${await readBack(f.id)}`;
  }
  // Open it and pick the item. A list that did not open (or a click that closed a list the page had
  // already opened) gets one more press, then one more.
  let p = null;
  await injectAt(tabId, frame, panelInputs, [true]);
  for (let tries = 0; tries < 3 && !p?.ok; tries++) {
    await press();
    // The counter may only exist once the field is open (a popover with minus and plus).
    if (counts.length === 1 && !counts[0][1]) {
      const c = await injectAt(tabId, frame, setCount, [field, counts[0][0], f.id]);
      if (c?.ok) return `${field}: set to ${c.count}${await readBack(f.id)}`;
      countErr = c?.error || '';
    }
    // A custom selector may replace its button with a single search input. Use the
    // newly opened input, since the original button may no longer exist.
    const opened = await injectAt(tabId, frame, panelInputs, [false]);
    if (opened?.ids?.length === 1) {
      const id = opened.ids[0];
      const r = await typeIn(id, text);
      if (r?.ok) {
        let q = await injectAt(tabId, frame, pickOption, [id, text, 2000, true]);
        const prefix = text.split(/\s+/)[0];
        if (!q?.ok && prefix.length >= 4 && prefix !== text) {
          await typeIn(id, prefix);
          q = await injectAt(tabId, frame, pickOption, [id, text, 2000, true]);
        }
        if (!q?.ok) throw new Error(`“${text}” is not among the suggestions${q?.options?.length ? `: ${q.options.map((o) => `“${o}”`).join(', ')}` : ''}`);
        await clickPicked(tabId, frame, q.id);
        return `${field}: chose “${q.chose}”`;
      }
    }
    p = await injectAt(tabId, frame, pickOption, [f.id, text, tries ? 1500 : 1000]);
  }
  // A route field ("Colonia - Buenos Aires") that opened a from box and a to box: fill them in turn.
  if (!p?.ok) {
    const parts = text.split(/\s+(?:-|–|—|>|→|to|a|hasta)\s+/i).map((s) => s.trim()).filter(Boolean);
    const box = parts.length >= 2 ? await injectAt(tabId, frame, panelInputs, [false]) : null;
    if (box?.ids?.length) {
      const out = [];
      for (let i = 0; i < Math.min(parts.length, box.ids.length); i++) {
        const r = await typeIn(box.ids[i], parts[i]);
        if (!r?.ok) throw new Error(r?.error || 'failed');
        let q = await injectAt(tabId, frame, pickOption, [box.ids[i], parts[i], 2000, true]);
        const prefix = parts[i].split(/\s+/)[0];
        if (!q?.ok && prefix.length >= 4 && prefix !== parts[i]) {
          await typeIn(box.ids[i], prefix);
          q = await injectAt(tabId, frame, pickOption, [box.ids[i], parts[i], 2000, true]);
        }
        if (!q?.ok) throw new Error(`“${parts[i]}” (part ${i + 1} of the route) is not among the suggestions${q?.options?.length ? `: ${q.options.map((o) => `“${o}”`).join(', ')}` : ''}`);
        await clickPicked(tabId, frame, q.id);
        out.push(q.chose);
        await settle(tabId, 250, 1500);
      }
      return `${field}: ${out.join(' → ')}${await readBack(f.id)}`;
    }
  }
  if (!p?.ok) throw new Error(`${countErr ?`${countErr}; and ` : ''}“${text}” is not in the list that opened${p?.options?.length ? `. It offers: ${p.options.map((o) => `“${o}”`).join(', ')}` : ' (no list appeared; use get_page_elements to see what the field opened)'}`);
  await clickPicked(tabId, frame, p.id);
  return done(`chose “${p.chose}”`);
}
// Resolve a visible control without guessing or advancing the page.
// frame: only in that one; without it, the page first and then its frames ("f3:7").
export async function idByLabel(tabId, label, frame) {
  const first = await injectAt(tabId, frame || 0, findByLabel, [label]);
  if (first?.ok) return frame ? `f${frame}:${first.id}` : first.id;
  for (const id of frame === undefined ? await frameIds(tabId) : []) {
    const f = await injectAt(tabId, id, findByLabel, [label]).catch(() => null);
    if (f?.ok) return `f${id}:${f.id}`;
  }
  throw new Error(`${first?.error || `nothing visible is named “${label}”`}. For a date, use type_text with YYYY-MM-DD on the date field; check the field before submitting.`);
}
// A date picker that just opened lists only the days of the month it shows. Say so at that moment, so
// the next click names the wanted date instead of guessing among the days listed (or clicking the
// field again, which closes it).
export function calendarTip(text) {
  const days = String(text).match(/"[0-9]{1,2} [^\W\d_]+\.? [0-9]{4}"/gu) || [];
  if (days.length < 20 || !/(next month|mes siguiente|siguiente mes|pr[oó]ximo mes)/i.test(text)) return '';
  const last = days[days.length - 1].replace(/"/g, '');
  return `\n[A calendar is open: it lists days only up to “${last}”. Use type_text on the date field with YYYY-MM-DD and check its displayed value before submitting.]`;
}
export const SECRET_FIELD = 'Refused: that looks like a password, one-time code or payment field. Ask the user to fill it in.';
export const DECLINED = 'The user did not approve this. Do not retry it; ask them how to proceed.';
