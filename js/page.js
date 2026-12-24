// Functions injected into web pages with chrome.scripting.executeScript. Each one must be
// self-contained (it is serialized), so small helpers are repeated inside them on purpose.
//
// The snapshot gives every interactive element a stable id that survives later snapshots
// (window.__rold lives in the extension's isolated world for the life of the page). It walks
// open shadow roots, marks states (checked, expanded, value…), keeps headings, landmarks and
// dialogs for structure, and can report only what changed since the previous snapshot.

export function snapshotPage(opts) {
  const o = opts || {};
  const limit = o.limit || 300;
  // Web components can keep their inside closed to the page's own scripts, but not to an extension's.
  const sr = (e) => { if (!e || e.shadowRoot) return e ? e.shadowRoot : null; try { return globalThis.chrome?.dom?.openOrClosedShadowRoot?.(e) || e.openOrClosedShadowRoot?.() || null; } catch { return null; } };
  const S = (window.__rold ||= { ids: new WeakMap(), els: new Map(), next: 1, prev: null });
  for (const [id, ref] of S.els) { const e = ref.deref(); if (!e || !e.isConnected) S.els.delete(id); }

  const ROLES = /^(button|link|tab|menuitem|menuitemcheckbox|menuitemradio|checkbox|radio|switch|option|textbox|searchbox|combobox|slider|spinbutton|treeitem)$/;
  const AREA_ROLES = /^(navigation|main|banner|contentinfo|complementary|form|search|dialog|alertdialog|menu|listbox|tablist|toolbar|alert|grid|table|tree)$/;
  const AREA_TAGS = { NAV: 'navigation', MAIN: 'main', HEADER: 'banner', FOOTER: 'contentinfo', ASIDE: 'complementary', FORM: 'form', DIALOG: 'dialog', TABLE: 'table' };
  const SKIP = /^(SCRIPT|STYLE|NOSCRIPT|TEMPLATE|SVG|META|LINK|HEAD|SLOT|BR|HR|IMG|VIDEO|AUDIO|CANVAS|OBJECT|PICTURE|SOURCE)$/;
  const TEXT_BLOCK = /^(P|LI|H[1-6]|TD|TH|DT|DD|BLOCKQUOTE|LABEL|FIGCAPTION|PRE|CAPTION|LEGEND)$/;
  const vh = innerHeight;
  // Icon fonts draw with private-use characters (" Guardado"): they read as nothing.
  const clean = (s, n = 80) => String(s || '').replace(/[-]/g, '').replace(/\s+/g, ' ').trim().slice(0, n);
  const idOf = (el) => {
    let id = S.ids.get(el);
    if (!id) { id = String(S.next++); S.ids.set(el, id); }
    S.els.set(id, new WeakRef(el));
    if (el.getAttribute('data-rold-id') !== id) el.setAttribute('data-rold-id', id);
    return id;
  };
  const byId = (root, id) => root.getElementById?.(id) || document.getElementById(id);
  const labelOf = (el) => {
    let t = el.getAttribute('aria-label') || '';
    const lb = el.getAttribute('aria-labelledby');
    if (!t && lb) t = lb.split(/\s+/).map((i) => byId(el.getRootNode(), i)?.textContent || '').join(' ');
    if (!t && el.labels && el.labels.length) {
      // A label wrapping its control would otherwise include the control's own text (select options).
      const c = el.labels[0].cloneNode(true);
      c.querySelectorAll('select,textarea,option,button').forEach((n) => n.remove());
      t = c.textContent;
    }
    if (!t && /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName)) t = el.getAttribute('placeholder') || el.getAttribute('title') || el.getAttribute('name') || '';
    if (!t) t = el.innerText || el.textContent || '';
    if (!clean(t)) t = el.getAttribute('title') || el.getAttribute('alt') || el.querySelector?.('img[alt]')?.getAttribute('alt') || (el.tagName === 'INPUT' ? el.value : '') || '';
    return clean(t);
  };
  const kindOf = (el) => {
    const tag = el.tagName;
    const role = (el.getAttribute('role') || '').toLowerCase();
    if (tag === 'A' && el.hasAttribute('href')) return role && ROLES.test(role) && role !== 'link' ? role : 'link';
    if (tag === 'BUTTON' || tag === 'SUMMARY') return 'button';
    if (tag === 'INPUT') {
      const t = (el.getAttribute('type') || 'text').toLowerCase();
      if (t === 'hidden') return '';
      if (['button', 'submit', 'reset', 'image'].includes(t)) return 'button';
      if (t === 'checkbox' || t === 'radio') return t;
      if (t === 'range') return 'slider';
      return t === 'text' ? 'input' : `input(${t})`;
    }
    if (tag === 'TEXTAREA') return 'textarea';
    if (tag === 'SELECT') return 'select';
    if (ROLES.test(role)) return role;
    if (el.isContentEditable && !(el.parentElement && el.parentElement.isContentEditable)) return 'editable';
    // A label clicks the control it names, and that control is listed already (Booking's filters),
    // unless the real checkbox is hidden away and the label is all there is to click.
    const lc = el.closest('label')?.control;
    if (lc && lc !== el && shown(lc)) { const r = lc.getBoundingClientRect(); if (r.width >= 1 && r.height >= 1) return ''; }
    const inner = 'a[href],button,input,textarea,select,[role=button],[role=link],[role=checkbox],[role=tab],[role=option],[role=menuitem],[role=radio],[role=switch],[role=treeitem]';
    const clicky = el.hasAttribute('onclick') || (el.getAttribute('tabindex') !== null && el.tabIndex >= 0) || /\bclick\b/.test(el.getAttribute('jsaction') || '');
    const cur = getComputedStyle(el).cursor;
    if (clicky && cur === 'pointer' && !el.querySelector(inner)) return 'clickable';
    if (el.getAttribute('draggable') === 'true') return 'draggable';
    // Computer use can ask the browser which elements listen for clicks (see markListeners in computer.js).
    if (el.hasAttribute('data-rold-click') && !el.querySelector(inner + ',[data-rold-click]')) {
      const r = el.getBoundingClientRect();
      if (r.width * r.height < innerWidth * innerHeight / 4) return 'clickable';
    }
    // Controls built from plain divs (icon toolbars, swatches, cards): the element where a hand or grab
    // cursor starts. Listeners are invisible from here, so the cursor is the best hint there is.
    if ((cur === 'pointer' || cur === 'grab') && el.parentElement && getComputedStyle(el.parentElement).cursor !== cur && !el.querySelector(inner)) {
      const r = el.getBoundingClientRect();
      if (r.width * r.height < innerWidth * innerHeight / 4) return cur === 'grab' ? 'draggable' : 'clickable';
    }
    return '';
  };
  // A hint for icon-only controls: the icon's name from its classes, sprite reference or test id.
  const iconHint = (el) => {
    const svg = el.querySelector('svg');
    const bits = [el.getAttribute('data-testid'), el.getAttribute('data-icon'), el.getAttribute('data-action'),
      svg?.querySelector('use')?.getAttribute('href') || svg?.querySelector('use')?.getAttribute('xlink:href'),
      svg?.getAttribute('data-icon'), svg?.getAttribute('class'), el.querySelector('i[class]')?.getAttribute('class'), el.getAttribute('class')];
    for (let i = 0; i < bits.length; i++) {
      const b = String(bits[i] || '');
      const m = b.match(/(?:^|[\s#_-])(?:icon|lucide|fa|bi|mdi|ti|glyphicon)[-_]([a-z][\w-]{1,30})/i) || (i < 3 && b.match(/^([a-z][\w-]{1,30})$/i));
      if (m) return m[1].replace(/[-_]+/g, ' ');
    }
    // Calendars and carousels often have arrow buttons with no name at all: the word is still in a
    // class, id or data attribute of the button, its icon or its wrapper (next, prev, arrow-right...).
    const dirs = [el, svg, el.parentElement].filter(Boolean).map((n) => [n.getAttribute('class'), n.id, n.getAttribute('data-testid'), n.getAttribute('data-test'), n.getAttribute('data-direction'), n.getAttribute('title')].join(' ')).join(' ');
    const dm = dirs.match(/(?:^|[^a-z])(next|prev|previous|forward|back|left|right|close|dismiss|clear|menu|plus|minus)(?![a-z])/i);
    if (dm) return dm[1].toLowerCase() + ' (guessed from the page code)';
    // Several nameless icon buttons side by side (previous / next): say which one this is.
    const kin = el.parentElement ? [...el.parentElement.children].filter((c) => /^(BUTTON|A)$/.test(c.tagName) || c.getAttribute('role') === 'button') : [];
    if (kin.includes(el) && kin.length >= 2 && kin.length <= 3 && kin.every((c) => !(c.innerText || '').trim() && !c.getAttribute('aria-label'))) return `nameless button ${kin.indexOf(el) + 1} of ${kin.length} side by side (often previous, next)`;
    return '';
  };
  const states = (el, kind) => {
    const s = [];
    const a = (n) => el.getAttribute(n);
    if (kind === 'checkbox' || kind === 'radio') s.push(el.checked ? 'checked' : 'unchecked');
    else if (a('aria-checked')) s.push(a('aria-checked') === 'true' ? 'checked' : a('aria-checked') === 'mixed' ? 'mixed' : 'unchecked');
    if (a('aria-expanded')) s.push(a('aria-expanded') === 'true' ? 'expanded' : 'collapsed');
    if (a('aria-selected') === 'true' || (el.tagName === 'OPTION' && el.selected)) s.push('selected');
    if (a('aria-pressed') === 'true') s.push('pressed');
    if (a('aria-current') && a('aria-current') !== 'false') s.push('current');
    // :disabled also catches fields inside a disabled fieldset.
    if (el.disabled || a('aria-disabled') === 'true' || (el.matches && el.matches(':disabled'))) s.push('disabled');
    if (el.required || a('aria-required') === 'true') s.push('required');
    if (a('aria-invalid') === 'true') s.push('invalid');
    if (el.tagName === 'DETAILS' || el.tagName === 'SUMMARY') { const d = el.closest('details'); if (d) s.push(d.open ? 'expanded' : 'collapsed'); }
    return s;
  };
  const extra = (el, kind) => {
    let x = '';
    if (/^input|^textarea|^select|^editable|^combobox|^textbox|^searchbox|^slider|^spinbutton/.test(kind)) {
      const secret = el.type === 'password' || /cc-|one-time-code/.test(el.autocomplete || '');
      let v = el.tagName === 'SELECT' ? el.selectedOptions?.[0]?.text : el.isContentEditable ? el.innerText : el.value;
      v = clean(v, 100);
      if (v) x += ` value="${secret ? '•••' : v}"`;
      if (el.tagName === 'INPUT' && el.type === 'range') x += ` (${el.min || 0} to ${el.max || 100}, step ${el.step || 1}; set it with type_text)`;
      if (el.tagName === 'SELECT') {
        const opts = [...el.options].map((op) => clean(op.text, 30)).filter(Boolean);
        x += ` options: ${opts.slice(0, 12).join(' | ')}${opts.length > 12 ? ` | …${opts.length - 12} more` : ''}`;
      }
    }
    if (kind === 'link') {
      const h = el.getAttribute('href') || '';
      if (h && !/^javascript:|^#$/.test(h)) {
        try {
          const u = new URL(el.href);
          // Keep filters and opaque identifiers so the link still points at the same item.
          for (const k of [...u.searchParams.keys()]) {
            if (/^(utm_\w+|gclid|fbclid|msclkid|srsltid|tracking)$/i.test(k)) u.searchParams.delete(k);
          }
          let t = u.origin === location.origin ? u.pathname + u.search + u.hash : u.href;
          if (t.length > 100) t = t.slice(0, 100) + '…';
          // A card links to one page from its picture, title, rating and price: the address once is enough.
          const prev = seenHref.get(t);
          if (prev !== undefined && items.length - prev <= 12) { x += ' (same link as above)'; dupOf = { i: prev, t }; }
          else x += ` -> ${t}`;
          seenHref.set(t, items.length);
        } catch {}
      }
    }
    // A field built from a div often has a fixed name in aria-label ("Seleccionar origen") while its
    // visible text is the value the user picked ("Montevideo"): show the value, or the model cannot
    // tell whether its choice took.
    if (!x && /^(button|clickable|combobox|textbox|menuitem|option)$/.test(kind)) {
      const al = clean(el.getAttribute('aria-label'), 60).toLowerCase();
      const vis = clean(el.innerText, 60);
      if (al && vis && vis.length <= 40 && !al.includes(vis.toLowerCase()) && !vis.toLowerCase().includes(al)) x = ` shows “${vis}”`;
    }
    return x;
  };
  // A display:contents wrapper has no box of its own, so checkVisibility calls it hidden, but its
  // children show (React apps wrap whole sections that way: GitHub's issue list).
  const shown = (el) => {
    if (el.checkVisibility && !el.checkVisibility({ visibilityProperty: true, checkVisibilityCSS: true })) return getComputedStyle(el).display === 'contents';
    return true;
  };

  const seenHref = new Map(); // address -> where it was last listed
  let dupOf = null; // set while a link is described: the earlier item with the same address
  const items = []; // { d: depth, id?, t: text, off?: offscreen, area?: true }
  let dialog = '';
  let dlgItems = null; // the open dialog's own lines, listed first
  const walkKids = (node, d, quiet) => {
    const inside = node.nodeType === 1 ? sr(node) : null;
    if (inside) for (const c of inside.children) walk(c, d, quiet);
    for (const c of node.childNodes) {
      if (c.nodeType === 1) walk(c, d, quiet);
      else if (c.nodeType === 3 && o.text && !quiet) {
        const t = clean(c.nodeValue, 200);
        if (t.length > 1) items.push({ d, t, x: true });
      }
    }
  };
  const walk = (el, d, quiet) => {
    if (SKIP.test(el.tagName)) {
      if (el.tagName === 'CANVAS' && shown(el)) {
        const r = el.getBoundingClientRect();
        if (r.width >= 80 && r.height >= 60) items.push({ d, id: idOf(el), t: `canvas ${Math.round(r.width)}×${Math.round(r.height)} (drawn content: look with a screenshot, act with click_at)${r.bottom < 0 || r.top > vh ? ' (offscreen)' : ''}`, off: r.bottom < 0 || r.top > vh });
        return;
      }
      if (el.tagName === 'IMG' && o.text && !quiet) { const alt = clean(el.getAttribute('alt'), 80); if (alt) items.push({ d, t: `image "${alt}"` }); }
      return;
    }
    if (el.tagName === 'IFRAME' || el.tagName === 'FRAME') {
      const r = el.getBoundingClientRect();
      if (r.width > 20 && r.height > 20) items.push({ d, t: `frame "${clean(el.title || el.name || el.src, 60)}" (its elements are listed in a frame section)` });
      return;
    }
    if (!shown(el)) return;
    const role = (el.getAttribute('role') || '').toLowerCase();
    const heading = /^H[1-6]$/.test(el.tagName) ? +el.tagName[1] : role === 'heading' ? +(el.getAttribute('aria-level') || 2) : 0;
    if (heading) {
      const t = clean(el.innerText || el.textContent, 120);
      const hashes = '#'.repeat(Math.min(6, heading));
      const at = items.length;
      if (t) items.push({ d, t: `${hashes} ${t}` });
      walkKids(el, d, true);
      // A heading that is only a link (a result's title on GitHub, Booking, YouTube) would say the
      // same words twice: one line, the link marked as the heading.
      const only = items[at + 1];
      if (t && items.length === at + 2 && only.id) {
        const name = (/"([^"]*)"/.exec(only.t)?.[1] || '').slice(0, 40);
        if (name && (t.startsWith(name) || name.startsWith(t.slice(0, 40)))) {
          only.t = `${hashes} ${only.t}`;
          only.d = d;
          items[at].gone = true;
        }
      }
      return;
    }
    const kind = kindOf(el);
    // A guessed "clickable" inside a control (the swatch in a label option, the text of a suggestion)
    // is the same click as its parent: not listed again.
    if ((kind === 'clickable' || kind === 'draggable') && quiet) { walkKids(el, d, quiet); return; }
    if (kind) {
      const r = el.getBoundingClientRect();
      if (r.width >= 1 && r.height >= 1) {
        const st = states(el, kind);
        const off = r.bottom < 0 || r.top > vh;
        const y = r.top;
        let name = labelOf(el);
        if (!name) {
          const h = iconHint(el);
          const bg = !h && !el.querySelector('svg,img') && getComputedStyle(el).backgroundColor;
          name = h ? `icon: ${h}` : el.querySelector('svg,img') ? 'icon only (screenshot labels=true shows which)' : bg && !/rgba\(.*, 0\)|transparent/.test(bg) ? `color ${bg}` : '';
        }
        dupOf = null;
        const ex = extra(el, kind);
        // A card's picture link (no name, or just a duration) comes before its title link: list the
        // title with the address and leave the picture out.
        if (dupOf) {
          const p = items[dupOf.i];
          const pn = /^link "([^"]*)"/.exec(p?.t || '')?.[1];
          // The channel's name again after "Ir al canal X": nothing new, and the same link.
          if (p?.id && pn && name && name.length < pn.length && pn.toLowerCase().includes(name.toLowerCase()) && !/^icon/.test(name)) { seenHref.set(dupOf.t, dupOf.i); return; }
          if (p?.id && pn !== undefined && (!pn || /^icon/.test(pn) || /^\d{1,2}:\d\d/.test(pn) || pn.length < 0.4 * name.length)) {
            p.gone = true; // marked, not removed: other code keeps item positions
            seenHref.set(dupOf.t, items.length);
            items.push({ d, id: idOf(el), t: `${kind} "${name}"${st.length ? ` (${st.join(', ')})` : ''}${ex.replace(' (same link as above)', ` -> ${dupOf.t}`)}${off ? ' (offscreen)' : ''}`, off });
            if (kind === 'select' || kind === 'editable') return;
            walkKids(el, d + 1, true);
            return;
          }
        }
        items.push({ d, id: idOf(el), t: `${kind} "${name}"${st.length ? ` (${st.join(', ')})` : ''}${ex}${off ? ' (offscreen)' : ''}`, off, y });
        if (kind === 'select' || kind === 'editable') return;
        walkKids(el, d + 1, true);
        return;
      }
    }
    const area = AREA_TAGS[el.tagName] || (AREA_ROLES.test(role) ? role : '');
    const modal = el.getAttribute('aria-modal') === 'true' || (el.tagName === 'DIALOG' && el.open) || /dialog/.test(role);
    if (area || modal) {
      const name = clean(el.getAttribute('aria-label') || (el.getAttribute('aria-labelledby') && byId(el.getRootNode(), el.getAttribute('aria-labelledby'))?.textContent) || '', 60);
      const at = items.length;
      items.push({ d, t: `${modal ? 'dialog' : area}${name ? ` "${name}"` : ''}:`, area: true });
      walkKids(el, d + 1, quiet);
      if (items.length === at + 1) { items.pop(); return; } // empty area
      // A site footer (terms, privacy, careers, social links) is rarely what a task needs: one line
      // with its first names, and the way to list it.
      if (area === 'contentinfo' && !modal && !o.selector) {
        const ctl = items.slice(at + 1).filter((i) => i.id);
        if (ctl.length > 8) {
          const names = ctl.slice(0, 8).map((i) => /"([^"]*)"/.exec(i.t)?.[1]).filter(Boolean).join(', ');
          items.length = at;
          items.push({ d, t: `contentinfo: ${ctl.length} footer links and buttons (${names}, …) not listed; pass selector "footer, [role=contentinfo]" to see them` });
          return;
        }
      }
      // Only a dialog that really blocks the page earns the "A dialog is open" header: role=dialog
      // alone is also used for toolbars and popovers (Excalidraw marks its whole UI that way).
      if (modal && !dialog) {
        let blocking = el.getAttribute('aria-modal') === 'true';
        try { blocking = blocking || el.matches(':modal'); } catch {}
        if (!blocking) {
          const r = el.getBoundingClientRect();
          const big = r.width * r.height > 0.08 * innerWidth * innerHeight && r.width * r.height < 0.95 * innerWidth * innerHeight;
          blocking = big && /dialog/.test(role);
        }
        if (blocking) { dialog = name || 'untitled'; dlgItems = items.slice(at); }
      }
      return;
    }
    if (o.text && !quiet && TEXT_BLOCK.test(el.tagName) && !el.querySelector('a[href],button,input,textarea,select,[role],[contenteditable],[tabindex],iframe')) {
      const t = clean(el.innerText, 300);
      if (t) items.push({ d, t: el.tagName === 'LI' ? `- ${t}` : t, x: el.tagName !== 'LI' });
      return;
    }
    // Calendar headings are often plain divs rather than headings. Preserve a visible month and
    // year near a grid of numbered buttons, even in the compact controls-only view.
    if (!o.text && !quiet && !el.children.length && /\b(?:19|20)\d{2}\b/.test(el.textContent || '')) {
      const t = clean(el.textContent, 80);
      const box = el.parentElement?.parentElement;
      const days = box ? [...box.querySelectorAll('button,[role=button]')].filter((b) => /^(?:[1-9]|[12]\d|3[01])$/.test((b.textContent || '').trim())).length : 0;
      if (t.length <= 40 && /\p{L}/u.test(t) && days >= 7 && days <= 62) items.push({ d, t: 'Calendar: ' + t });
    }
    walkKids(el, d, quiet);
  };

  let root = document.body || document.documentElement;
  let missed = '';
  if (o.selector) {
    try { root = document.querySelector(o.selector); } catch { return { error: `Invalid selector: ${o.selector}` }; }
    // A guessed selector that misses shouldn't cost another call: list the whole page instead.
    if (!root) { missed = o.selector; root = document.body || document.documentElement; }
  }
  if (root) walkKids(root, 0, false);

  // A card's text comes as many one-line blocks (rating, count, kind, address, hours): one line
  // with dots between them, and no repeat of the title the link above already says.
  for (let i = items.length - 1; i >= 0; i--) if (items[i].gone) items.splice(i, 1);
  for (let i = 0; i < items.length; i++) {
    const it = items[i];
    if (!it.x) continue;
    let same = false;
    for (let j = i - 1; j >= Math.max(0, i - 3) && !same; j--) {
      const nm = items[j].id && /"([^"]*)"/.exec(items[j].t)?.[1];
      same = !!nm && it.t.length >= 8 && ((nm.startsWith(it.t) && it.t.length >= nm.length * 0.8) || (it.t.startsWith(nm) && nm.length >= it.t.length * 0.8));
    }
    if (same) { items.splice(i--, 1); continue; }
    const prev = items[i - 1];
    if (prev?.x && prev.d === it.d && it.t.length <= 60 && prev.t.length + it.t.length < 300) { prev.t += /^[·•]/.test(it.t) ? ` ${it.t}` : ` · ${it.t}`; items.splice(i--, 1); }
  }

  // A heading in a card that only repeats the title of the link before it (Booking's tiles).
  for (let i = 1; i < items.length; i++) {
    const h = /^#{1,6} (.+)$/.exec(items[i].t);
    if (!h || h[1].length < 4) continue;
    for (let j = i - 1; j >= Math.max(0, i - 2); j--) {
      const nm = items[j].id && /^[^"]*"([^"]*)"/.exec(items[j].t)?.[1];
      if (nm && items[i].d > items[j].d && nm.toLowerCase().includes(h[1].toLowerCase())) { items[i].gone = true; break; }
    }
  }
  for (let i = items.length - 1; i >= 0; i--) if (items[i].gone) items.splice(i, 1);

  // Too many elements: drop the offscreen ones first, then cut.
  let omitted = 0;
  let list = items;
  const count = () => list.filter((i) => i.id).length;
  // A long page lists what is on screen and the next few screens; the rest is a scroll away.
  if (count() > 80 && !o.selector) {
    const before = count();
    list = list.filter((i) => !(i.off && i.y > vh * 3));
    omitted = before - count();
  }
  if (count() > limit) {
    const before = count();
    list = list.filter((i) => !i.off);
    omitted += before - count();
  }
  let cut = 0;
  if (count() > limit) {
    let n = 0;
    const keep = [];
    for (const i of list) { if (i.id && ++n > limit) { cut++; continue; } keep.push(i); }
    list = keep;
  }
  // A popup or ad whose backdrop covers the whole window swallows every click on the page behind it,
  // and its close button is easy to miss in a long list: name it up front.
  let blocker = '';
  let blockerOpened = false;
  // What is on top at a point, through web components.
  const topAt = (x, y) => { let t = document.elementFromPoint(x, y); while (sr(t)) { const n = sr(t).elementFromPoint(x, y); if (!n || n === t) break; t = n; } return t; };
  if (!o.selector) {
    const back = topAt(innerWidth * 0.03, innerHeight / 2);
    if (back && back === topAt(innerWidth * 0.97, innerHeight / 2) && back !== document.body && back !== document.documentElement && (!(back.innerText || '').trim() || /^(rgba|hsla|color)\(.*[,/] ?0?\.\d+\)$/.test(getComputedStyle(back).backgroundColor))) {
      const br = back.getBoundingClientRect();
      if (br.width >= innerWidth * 0.9 && br.height >= innerHeight * 0.9 && /^(fixed|absolute|sticky)$/.test(getComputedStyle(back).position)) {
        let root = back;
        for (let i = 0; i < 4 && root.parentElement && root.parentElement !== document.body; i++) {
          root = root.parentElement;
          const c = [...root.querySelectorAll('button,[role=button],a,[aria-label],[class*=close i],[data-testid*=close i]')].find((e) => /close|cerrar|dismiss|cancel|^[×✕✖xX]$/i.test(e.getAttribute('aria-label') || e.getAttribute('data-testid') || e.innerText || String(e.className)));
          if (c) { blocker = `[${idOf(c)}] ${labelOf(c) || 'close button'}`; break; }
        }
        // A bare X with no name: the smallest thing to click in the popup's top corner.
        if (!blocker) {
          const x = [...back.querySelectorAll('[data-rold-click],svg,i,span,img')].find((e) => { const q = e.getBoundingClientRect(); return q.width >= 8 && q.width <= 48 && q.height >= 8 && q.height <= 48 && !(e.innerText || '').trim() && q.left > innerWidth / 2 && q.top < innerHeight / 2 && (e.hasAttribute('data-rold-click') || getComputedStyle(e).cursor === 'pointer'); });
          if (x) blocker = `[${idOf(x)}] an icon in its corner, probably close`;
        }
        blocker = blocker || 'no close button found: try Escape, or look for it in a screenshot';
        // A menu or panel opened on purpose (its button is expanded) covers the page the same way.
        blockerOpened = [...document.querySelectorAll('[aria-expanded="true"]')].some((e) => e.getClientRects().length && e.getAttribute('role') !== 'combobox');
      }
    }
  }
  // Anything floating over the page that a person would deal with first: what it is, what it says and
  // its buttons. Points across the window are looked at from above, so only what is really on top counts.
  const layers = [];
  if (!o.selector && window === window.top) {
    const text = (e) => clean(e.innerText || e.textContent, 600);
    const KINDS = [
      [/cookie|consent|gdpr|privacidad|privacy (choices|preferences|settings)|tus datos personales|your (personal )?data/i, 'a cookie or privacy notice'],
      [/captcha|not a robot|no soy un robot|verify you are human|verific\w+ que (eres|sos) humano/i, 'a check that the visitor is human (only the user can do it)'],
      [/\b(over|at least|under) (18|21)\b|\bage verification\b|mayor(es)? de (18|edad)|verific\w+ (tu|su) edad|how old are you|date of birth/i, 'an age check (it asks something about the user)'],
      [/session (is about to|will) expire|still there\?|sesi[oó]n (est[aá] por|va a) (expirar|vencer)|segu[ií]s ah[ií]/i, 'a warning that the session is ending'],
      [/ad ?block|bloqueador de (anuncios|publicidad)/i, 'a complaint about ad blocking'],
      [/newsletter|subscri|suscri|sign up (for|and)|\d+ ?% (off|de descuento)|discount|descuento|exclusive offer|oferta exclusiva|your email|tu (e-?mail|correo)/i, 'a subscription or offer popup'],
      [/(get|download|open|use|install|descarg\w+|abr\w+|instal\w+|us\w+) (in |en )?(the|our|la|nuestra) app|app store|google play/i, 'an invitation to use the app'],
      [/notifi(cations?|caciones)/i, 'a request to send notifications'],
      [/(log|sign) ?in|create (an )?account|iniciar? sesi[oó]n|inici[aá] sesi[oó]n|registr(ate|arse|o)|crea(r)? (una |tu )?cuenta/i, 'a sign-in prompt'],
      [/survey|feedback|encuesta|how (likely|satisfied)|rate (your|us)|calific/i, 'a survey'],
      [/location|ubicaci[oó]n|country|pa[ií]s|language|idioma|ship(ping)? to|region/i, 'a question about place or language'],
      [/chat|need help|how can (we|i) help|necesit[aá]s ayuda|asistente/i, 'a chat window'],
      [/advertis|publicidad|anuncio|sponsored/i, 'an ad'],
      [/tour|welcome|what's new|next step|bienvenid|novedades/i, 'a welcome message or tour'],
    ];
    const up = (n) => n.parentElement || n.getRootNode().host || null;
    const found = new Map();
    const N = 9;
    for (let i = 0; i < N; i++) for (let j = 0; j < N; j++) {
      const hit = topAt(innerWidth * (i + 0.5) / N, innerHeight * (j + 0.5) / N);
      let layer = null;
      for (let n = hit; n && n !== document.body && n !== document.documentElement; n = up(n)) {
        const c = getComputedStyle(n);
        if (c.position === 'fixed' || n.matches('dialog[open],[aria-modal=true]') || (c.position === 'absolute' && +c.zIndex >= 100) || (c.position === 'sticky' && /cookie|consent/i.test(n.id + n.className))) layer = n;
      }
      if (layer) found.set(layer, (found.get(layer) || 0) + 1);
    }
    // The backdrop and the box are often two layers side by side: the empty one only says it blocks.
    let backdrop = false;
    const boxes = [];
    for (const [el, n] of found) {
      const share = n / (N * N);
      const kids = el.querySelector('iframe') || (el.tagName === 'IFRAME' ? el : null);
      const t = text(el);
      if (!t && !kids && !el.querySelector('button,a,svg,img,[role=button]') && !sr(el)) { if (share > 0.4) backdrop = true; continue; }
      boxes.push({ el, share, frame: kids, t });
    }
    for (const { el, share, frame, t } of boxes) {
      if (layers.length >= 3) break;
      const box = el.getBoundingClientRect();
      // The site's own bars, menus and app shells also stay fixed: those aren't in the way.
      const own = el.matches('header,nav,aside,main,[role=banner],[role=navigation],[role=main],[role=toolbar],[role=menu],[role=listbox],[role=tooltip]') || !!el.querySelector('main,[role=main]');
      const src = frame ? `${frame.title} ${frame.name} ${frame.id} ${frame.src}` : '';
      const said = `${el.id} ${typeof el.className === 'string' ? el.className : ''} ${el.getAttribute('aria-label') || ''} ${t} ${src}`;
      const kind = KINDS.find(([re]) => re.test(said));
      const wide = frame && t.length < 40;
      const consent = kind === KINDS[0];
      if (own && !consent) continue;
      if (consent && t.length > 550 && el.querySelector('main,article')) continue;
      const btns = [];
      const collect = (n) => {
        for (const e of n.querySelectorAll('*')) {
          if (sr(e)) collect(sr(e));
          if (btns.length < 40 && (e.matches('button,[role=button],a[href],input[type=submit],input[type=button],[data-rold-click]') || S.ids.has(e) && getComputedStyle(e).cursor === 'pointer') && shown(e)) { const q = e.getBoundingClientRect(); if (q.width >= 6 && q.height >= 6) btns.push(e); }
        }
      };
      if (sr(el)) collect(sr(el));
      collect(el);
      const CLOSE = /^(close|cerrar|fechar|dismiss|skip|omitir|no,? thanks|no,? gracias|not now|ahora no|(maybe )?later|m[aá]s tarde|luego|continue (in|on|to) (the |this )?(web|site|browser|mobile site)|(seguir|continuar) en (la web|el sitio|el navegador)|x)\b|^[×✕✖]$/i;
      const REFUSE = /reject|decline|refuse|necessary|essential|rechazar|necesarias|esenciales|recusar|without accepting|sin aceptar/i;
      const nameOf = (e) => {
        const l = labelOf(e);
        if (l && !(l.length === 1 && CLOSE.test(l))) return l.slice(0, 40);
        const h = `${e.id} ${e.getAttribute('class') || ''} ${iconHint(e)}`;
        const q = e.getBoundingClientRect();
        if (l || /close|dismiss|cerrar/i.test(h)) return 'close (X)';
        return q.width <= 60 && q.height <= 60 && q.top - box.top < box.height * 0.35 && (q.right > box.left + box.width * 0.6 || q.left < box.left + 60) ? 'an icon in its corner, probably close' : '';
      };
      const named = btns.map((e) => ({ e, name: nameOf(e) })).filter((b) => b.name);
      const score = (b) => (REFUSE.test(b.name) ? 0 : /close/.test(b.name) || CLOSE.test(b.name) ? 1 : b.e.tagName === 'A' ? 3 : 2);
      const out = named.some((b) => score(b) < 2);
      const covers = share > 0.6 || (backdrop && share > 0.02) || (!!document.elementFromPoint(0, 0) && (el.getAttribute('aria-modal') === 'true' || (el.tagName === 'DIALOG' && el.matches(':modal'))));
      // A side panel, a player or a floating button that says nothing of the above is part of the page.
      const dim = covers && (backdrop || /^(rgba|hsla|color)\(.*[,/] ?0?\.\d+\)$/.test(getComputedStyle(el).backgroundColor) || el.matches('dialog'));
      if (!kind && !dim && !(covers && (out || wide)) && !(out && share > 0.08)) continue;
      if (!covers && !out && !consent && !wide && !(share > 0.08 && named.length)) continue;
      if (share < 0.03 && !consent) continue;
      const fresh = !(S.layers ||= new WeakSet()).has(el);
      S.layers.add(el);
      const seen = new Set();
      layers.push({
        kind: kind ? kind[1] : 'a popup', covers, fresh, frame: !!wide, out, text: t.slice(0, 140),
        buttons: named.sort((a, b) => score(a) - score(b)).filter((b) => !seen.has(b.name) && seen.add(b.name)).slice(0, 6).map((b) => ({ id: idOf(b.e), name: b.name })),
      });
    }
    // Said once: the full-window popup found above is one of these.
    if (blocker && layers.some((l) => l.covers && l.buttons.length) && /^no close button/.test(blocker)) blocker = '';
    if (blockerOpened) layers.length = 0;
  }
  // What a click just opened comes first, ahead of the page behind it.
  let dlgN = 0;
  if (dlgItems) {
    const mine = list.filter((i) => dlgItems.includes(i));
    if (mine.length) { dlgN = mine.length; list = [...mine, ...list.filter((i) => !mine.includes(i))]; }
  }
  const keyOf = (i) => `${i.id || ''}|${i.t.replace(/ \(offscreen\)$/, '')}`;
  const keys = list.map(keyOf);
  // The baseline holds every item, also those left out of the list as far offscreen, so scrolling a bit
  // doesn't make them look new.
  const allKeys = items.map(keyOf);
  const here = location.origin + location.pathname;
  let changes = null;
  // The words on the page too: a click often only changes a line of text ("Saved", a total), which is
  // no control and would otherwise read as "nothing happened".
  const lines = o.selector ? [] : (document.body?.innerText || '').slice(0, 60000).split('\n').map((l) => clean(l, 160)).filter(Boolean);
  if (o.diff && S.prev && S.prev.page === here) {
    const old = new Set(S.prev.keys);
    const now = new Set(allKeys);
    const added = list.filter((i, j) => !old.has(keys[j]));
    let removed = 0;
    for (const k of old) if (!now.has(k)) removed++;
    // A dialog counts as just opened only if its lines are new: a sign-in flyout that was already there is not news.
    const dlgNew = dlgN > 0 && list.slice(0, dlgN).some((i, j) => !old.has(keys[j]));
    const said = new Set(S.prev.lines || lines);
    const words = lines.filter((l) => !said.has(l));
    changes = { words: words.slice(0, 4), added: added.map(({ d, id, t }) => ({ d: 0, id, t })), removed, dlgNew };
  }
  // A look at one part of the page (a selector) must not become the baseline the next action is compared with
  // (the caller takes a whole-page baseline separately).
  if (!o.selector) S.prev = { page: here, keys: allKeys, lines };
  return {
    title: document.title,
    url: location.href,
    items: list.map(({ d, id, t }) => ({ d, id, t })),
    changes,
    dialog,
    blocker,
    blockerOpened,
    layers,
    dlgN,
    missed,
    omitted,
    cut,
    scroll: { y: Math.round(scrollY), max: Math.max(0, document.documentElement.scrollHeight - innerHeight) },
  };
}

// Waits until the page stops adding and removing content (quiet ms without such changes), or max
// ms. Single-page apps (flight searches, filters, autocomplete lists) fill in a moment after the
// click; a fixed pause either misses them or wastes time. Attribute changes (animations,
// carousels) don't count. Resolves how long it waited and whether the page went quiet.
export function settleDom(quiet, max) {
  return new Promise((resolve) => {
    const t0 = Date.now();
    let last = t0;
    let mo = null;
    try {
      mo = new MutationObserver((recs) => {
        for (const r of recs) {
          if (r.type === 'characterData' || r.addedNodes.length || r.removedNodes.length) { last = Date.now(); break; }
        }
      });
      mo.observe(document.documentElement, { childList: true, subtree: true, characterData: true });
    } catch {}
    const tick = () => {
      const now = Date.now();
      const calm = now - last >= quiet && document.readyState !== 'loading';
      if (calm || now - t0 >= max) {
        mo?.disconnect();
        resolve({ ms: now - t0, quiet: calm });
      } else setTimeout(tick, 80);
    };
    setTimeout(tick, Math.min(quiet, 150));
  });
}

// id == null describes the focused element.
export function describeEl(id) {
  const find = (i) => { const r = window.__rold?.els.get(String(i)); const e = r && r.deref(); return e && e.isConnected ? e : document.querySelector(`[data-rold-id="${i}"]`); };
  const sr = (e) => { if (!e || e.shadowRoot) return e ? e.shadowRoot : null; try { return globalThis.chrome?.dom?.openOrClosedShadowRoot?.(e) || e.openOrClosedShadowRoot?.() || null; } catch { return null; } };
  let el;
  if (id == null) { el = document.activeElement; while (sr(el)?.activeElement) el = sr(el).activeElement; }
  else el = find(id);
  if (!el || el === document.body) return null;
  let lab = '';
  if (el.labels && el.labels.length) {
    const c = el.labels[0].cloneNode(true);
    c.querySelectorAll('select,textarea,option,button').forEach((n) => n.remove());
    lab = c.textContent.trim();
  }
  const field = /^(SELECT|TEXTAREA)$/.test(el.tagName) || (el.tagName === 'INPUT' && !/^(submit|button|reset|image)$/.test(el.type));
  const lb = el.getAttribute('aria-labelledby');
  const named = lb ? lb.split(/\s+/).map((i) => (el.getRootNode().getElementById?.(i) || document.getElementById(i))?.textContent || '').join(' ').trim() : '';
  const raw = el.getAttribute('aria-label') || named ||
    (field ? lab || el.getAttribute('placeholder') || el.getAttribute('name') || el.getAttribute('title') : el.innerText || el.value) ||
    el.getAttribute('placeholder') || el.getAttribute('name') || el.getAttribute('title') || '';
  // Passwords, one-time codes and card details: what the browser knows of the field, its name in the
  // page's code, or what it is called on screen.
  const secretField = (f) => {
    const t = (f.type || '').toLowerCase();
    if (!/^(INPUT|SELECT|TEXTAREA)$/.test(f.tagName) || /^(checkbox|radio|submit|button|reset|image|file|hidden|search)$/.test(t)) return false;
    if (t === 'password' || /cc-|one-time-code|(current|new)-password/.test(f.autocomplete || '')) return true;
    if (/card.?num|cvc|cvv|iban|(^|[^a-z])(otp|csc)([^a-z]|$)/i.test(`${f.name || ''} ${f.id || ''}`)) return true;
    if (f.tagName === 'SELECT') return false;
    const names = [f.getAttribute('aria-label'), f.getAttribute('placeholder'), ...[...(f.labels || [])].map((l) => l.textContent)];
    return names.some((n) => /\b(card number|(credit|debit) card|cvv2?|cvc2?|csc|iban|otp|(security|verification|one.time) (code|password)|(numero|nro\.?|n[º°.]) (de )?(la |tu |su )?tarjeta|tarjeta de (credito|debito)|codigo de (seguridad|verificacion))\b|^\s*(password|contrasena)\b/
      .test(String(n || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/\s+/g, ' ').toLowerCase()));
  };
  const form = el.form || el.closest('form');
  const searchLabel = /^(search|find|buscar|encontrar|explore|explorar)\b(?!.*(address|direcci))/i;
  const button = el.tagName === 'BUTTON' || el.getAttribute('role') === 'button' ||
    (el.tagName === 'INPUT' && /^(submit|button|reset|image)$/.test(el.type));
  const textInput = el.tagName === 'INPUT' && /^(text|search)$/.test(el.type) &&
    !/card|amount|message|comment|cvc|cvv|iban/i.test(`${el.name} ${el.id}`);
  const personalFields = form?.querySelector('input[type=password],input[type=email],input[type=tel],[autocomplete*="cc-"],[autocomplete*="address"],[autocomplete*="email"],[autocomplete*="name"]');
  // Booking and Kayak use plain text fields with a Search button. Only those fields can
  // inherit the form's search hint. A button has to say what it does itself.
  const search = !personalFields && (button ? searchLabel.test(raw.trim()) : textInput && (
    el.type === 'search' || el.getAttribute('role') === 'searchbox' || el.name === 'q' ||
    /search|buscar|query/i.test(`${el.name} ${el.getAttribute('placeholder') || ''} ${el.getAttribute('aria-label') || ''}`) ||
    !!el.closest('[role=search]') || !!form?.querySelector('input[type=search],[role=searchbox],input[name=q]') ||
    [...(form?.querySelectorAll('button,input[type=submit]') || [])].some((b) =>
      searchLabel.test((b.getAttribute('aria-label') || b.innerText || b.value || '').trim()))));
  // What a submit button sends, so an approval shows it ("Full name: Alex Doe · City: Springfield").
  let filled = '';
  if (form && !field) {
    const parts = [];
    for (const f of form.querySelectorAll('input,select,textarea')) {
      if (parts.length >= 8) break;
      const t = (f.type || '').toLowerCase();
      if (/^(hidden|submit|button|reset|image|file)$/.test(t) || f.disabled) continue;
      if ((t === 'checkbox' || t === 'radio') && !f.checked) continue;
      const secret = secretField(f);
      let v = f.tagName === 'SELECT' ? f.selectedOptions?.[0]?.text || '' : t === 'checkbox' || t === 'radio' ? (f.labels?.[0]?.textContent || f.value || 'on') : f.value;
      v = String(v || '').replace(/\s+/g, ' ').trim();
      if (!v) continue;
      let name = f.getAttribute('aria-label') || '';
      if (!name && f.labels && f.labels.length) { const c = f.labels[0].cloneNode(true); c.querySelectorAll('select,textarea,option,button,input').forEach((n) => n.remove()); name = c.textContent; }
      name = String(name || f.getAttribute('placeholder') || f.name || '').replace(/\s+/g, ' ').trim().slice(0, 30);
      parts.push((t === 'checkbox' || t === 'radio') ? v.slice(0, 40) : `${name ? name + ': ' : ''}${secret ? '•••' : v.slice(0, 60)}`);
    }
    filled = parts.join(' · ').slice(0, 400);
  }
  // Is it in something that floats over the page, or in a cookie notice? (See dismisses in actions.js.)
  let floats = window !== window.top, consent = false;
  for (let n = el, i = 0; n && n !== document.documentElement && i < 14; n = n.parentElement || n.getRootNode().host, i++) {
    if (n.matches('dialog,[role=dialog],[role=alertdialog],[aria-modal=true]') || getComputedStyle(n).position === 'fixed') floats = true;
    const t = consent ? '' : n.textContent;
    if (t && t.length < 6000 && /\bcookies?\b/i.test(t)) consent = true;
  }
  return {
    filled,
    floats,
    consent,
    tag: el.tagName.toLowerCase(),
    type: el.type || '',
    role: (el.getAttribute('role') || '').toLowerCase(),
    label: String(raw).trim().replace(/\s+/g, ' ').slice(0, 80),
    password: secretField(el),
    submit: (el.tagName === 'BUTTON' && !!form && el.type === 'submit') || (el.tagName === 'INPUT' && /^(submit|image)$/.test(el.type)),
    multiline: el.tagName === 'TEXTAREA' || el.isContentEditable,
    search,
    file: el.tagName === 'INPUT' && el.type === 'file',
    ...(el.tagName === 'SELECT' ? { options: [...el.options].map((o) => o.text.trim()).filter(Boolean).slice(0, 40) } : {}),
  };
}

// Finds a visible control by its name or text, for steps in a batch that name something which only
// appears after an earlier step (a suggestion in a list, a day in an opened calendar). Returns its id
// like the snapshot does, so the usual click path takes over.
export function findByLabel(label) {
  const sr = (e) => { if (!e || e.shadowRoot) return e ? e.shadowRoot : null; try { return globalThis.chrome?.dom?.openOrClosedShadowRoot?.(e) || e.openOrClosedShadowRoot?.() || null; } catch { return null; } };
  const S = (window.__rold ||= { ids: new WeakMap(), els: new Map(), next: 1, prev: null });
  const norm = (t) => String(t || '').replace(/[-]/g, '').replace(/\s+/g, ' ').trim().toLowerCase();
  const want = norm(label);
  if (!want) return { ok: false, error: 'no label given' };
  const all = [];
  const visit = (root) => {
    for (const el of root.querySelectorAll('*')) {
      all.push(el);
      if (sr(el)) visit(sr(el));
    }
  };
  visit(document);
  const nameOf = (el) => norm(el.getAttribute('aria-label')) || norm(el.getAttribute('title')) || (el.children.length <= 6 ? norm(el.innerText) : '');
  const match = (loose) => all.filter((el) => {
    if (/^(SCRIPT|STYLE|HTML|BODY|HEAD)$/.test(el.tagName)) return false;
    // A heading containing a button's name is not itself that button.
    if (/^H[1-6]$/.test(el.tagName) && !el.matches('[role=button],[onclick]') && getComputedStyle(el).cursor !== 'pointer') return false;
    const n = nameOf(el);
    if (!n || n.length > 120) return false;
    if (!(loose ? n.includes(want) && n.length <= want.length + 25 : n === want)) return false;
    const r = el.getBoundingClientRect();
    if (r.width < 1 || r.height < 1) return false;
    return !el.checkVisibility || el.checkVisibility({ visibilityProperty: true });
  });
  let found = match(false);
  if (!found.length) found = match(true);
  if (!found.length) return { ok: false, error: `nothing visible is named “${label}”` };
  const score = (el) => {
    const r = el.getBoundingClientRect();
    const role = (el.getAttribute('role') || '').toLowerCase();
    const live = r.bottom > 0 && r.top < innerHeight;
    const pick = /^(A|BUTTON|INPUT|SELECT|LABEL|SUMMARY)$/.test(el.tagName) || /^(button|link|option|menuitem|gridcell|tab|checkbox|radio|combobox|textbox|treeitem)$/.test(role) || el.hasAttribute('onclick') || getComputedStyle(el).cursor === 'pointer';
    // A day in a calendar or a suggestion in a list: its role, or the popup it sits in, beats a
    // same-named heading or card that happens to be on screen.
    const inPop = !!el.closest('[role=listbox],[role=menu],[role=dialog],[role=grid],[role=option],[aria-modal=true],dialog,[role=tooltip]');
    return (live ? 4 : 0) + (pick ? 2 : 0) + (/^(option|menuitem|gridcell|treeitem)$/.test(role) ? 5 : 0) + (inPop ? 5 : 0) + (el.closest('a[href]') && el.tagName !== 'A' ? -2 : 0) + (el.disabled || el.getAttribute('aria-disabled') === 'true' ? -8 : 0);
  };
  let best = found[0];
  for (const el of found) if (score(el) > score(best)) best = el;
  // A cell and the span inside it can carry the same name: the handler is often on the inner one, and
  // a click on it bubbles up to the outer one anyway, so the innermost same-named match is the target.
  for (let again = true; again;) {
    again = false;
    const inner = found.filter((e) => e !== best && best.contains(e) && !e.disabled && e.getAttribute('aria-disabled') !== 'true' && nameOf(e) === nameOf(best));
    if (inner.length) { best = inner[0]; again = true; }
  }

  let id = S.ids.get(best);
  if (!id) { id = String(S.next++); S.ids.set(best, id); }
  S.els.set(id, new WeakRef(best));
  best.setAttribute('data-rold-id', id);
  return { ok: true, id, count: found.length };
}

// The button that moves a date picker to the next month, if one is showing: its name must say
// both "next" and a calendar word, so a carousel's next arrow is not taken for it.
export function findNextMonth() {
  const S = (window.__rold ||= { ids: new WeakMap(), els: new Map(), next: 1, prev: null });
  const nextWord = /next|siguiente|pr[oó]xim|forward|adelante|avanz|suivant|weiter|successiv|›|»/i;
  const calWord = /month|mes\b|calend|date|datepick|fecha|monat|mois|mese/i;
  // First choice: a button that says both words itself ("Next Month"); then one that only says "next"
  // inside something named like a calendar.
  for (const strict of [true, false]) {
    for (const el of document.querySelectorAll('button,[role=button],a,[aria-label]')) {
      const own = [el.getAttribute('aria-label'), el.getAttribute('title'), el.getAttribute('data-testid'), el.getAttribute('data-test'), el.innerText].join(' ');
      if (!nextWord.test(own)) continue;
      if (!calWord.test(strict ? own : own + ' ' + String(el.className) + ' ' + String(el.parentElement?.className || ''))) continue;
      const r = el.getBoundingClientRect();
      if (r.width < 1 || r.height < 1 || el.disabled || el.getAttribute('aria-disabled') === 'true') continue;
      let id = S.ids.get(el);
      if (!id) { id = String(S.next++); S.ids.set(el, id); }
      S.els.set(id, new WeakRef(el));
      el.setAttribute('data-rold-id', id);
      return { ok: true, id };
    }
  }
  return { ok: false };
}

// Finds a form control by the name a person would give it ("origin", "check-in", "adults", "email"):
// its label, placeholder, aria-label, own text or the caption next to it. Registers it like the
// snapshot does and says what kind of control it is, so one tool can fill a whole form without the
// model listing the page first. Works in the page, so it is self-contained.
export function findField(label, hint, formLabels = []) {
  const sr = (e) => { if (!e || e.shadowRoot) return e ? e.shadowRoot : null; try { return globalThis.chrome?.dom?.openOrClosedShadowRoot?.(e) || e.openOrClosedShadowRoot?.() || null; } catch { return null; } };
  const S = (window.__rold ||= { ids: new WeakMap(), els: new Map(), next: 1, prev: null });
  const strip = (t) => String(t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/\s+/g, ' ').trim().toLowerCase();
  const want = strip(label);
  if (!want) return { ok: false, error: 'no field name given' };
  const shown = (n) => { const r = n.getBoundingClientRect(); return r.width >= 1 && r.height >= 1 && (!n.checkVisibility || n.checkVisibility({ visibilityProperty: true })); };
  const all = [];
  const visit = (root) => { for (const el of root.querySelectorAll('*')) { all.push(el); if (sr(el)) visit(sr(el)); } };
  visit(document);
  const FIELDY = 'input:not([type=hidden]):not([type=submit]):not([type=button]):not([type=image]):not([type=reset]),textarea,select,[contenteditable=""],[contenteditable=true],[role=combobox],[role=textbox],[role=searchbox],[role=spinbutton],[role=radio],[role=checkbox],[role=switch],[role=button],[role=tab],[aria-haspopup],[aria-expanded],button,summary';
  // Anything a person could fill or press: a form control, or a short clickable box (a custom dropdown or date field).
  const isCand = (el) => el.matches(FIELDY) || (getComputedStyle(el).cursor === 'pointer' && el.children.length <= 8 && (el.innerText || '').length < 80 && !el.closest('a[href]'));
  const names = (el) => {
    const out = [];
    const add = (t, w) => { t = strip(t); if (t && t.length <= 100) out.push([t, w]); };
    add(el.getAttribute('aria-label'), 1);
    for (const id of String(el.getAttribute('aria-labelledby') || '').split(/\s+/)) if (id) add(document.getElementById(id)?.innerText, 1);
    if (el.labels) for (const l of el.labels) add(l.innerText, 1);
    add(el.getAttribute('placeholder'), 1);
    add(el.getAttribute('title'), 0.9);
    add(el.getAttribute('name'), 0.8);
    add(String(el.id || '').replace(/[-_]+/g, ' '), 0.6);
    if (!/^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName) && el.children.length <= 8) add(el.innerText, 1);
    if (/^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName) || el.tabIndex >= 0 || /^(combobox|textbox|button)$/.test(el.getAttribute('role') || '')) {
      // Custom date and dropdown controls can have a visible caption just before them too.
      let p = el;
      for (let i = 0; i < 3 && p; i++, p = p.parentElement) {
        const prev = p.previousElementSibling;
        if (prev && prev.innerText && prev.innerText.length < 40 && !prev.querySelector('input,select,textarea')) { add(prev.innerText, 0.7); break; }
      }
    }
    return out;
  };
  const scoreName = ([t, w], target = want) => {
    const words = target.split(/[^a-z0-9]+/).filter((w) => w.length > 1);
    if (t === target) return 10 * w;
    if (t.includes(target)) return (7 - Math.min(3, (t.length - target.length) / 20)) * w;
    if (words.length && words.every((x) => t.includes(x))) return 5 * w;
    if (t.length >= 3 && target.includes(t)) return 4 * w;
    return 0;
  };
  // Find an unambiguous control, then the smallest enclosing group that contains
  // the other requested fields. This also works for search UIs without a form tag.
  const labels = [...new Set(formLabels.map(strip).filter(Boolean))];
  let scope = null;
  if (labels.length > 1) {
    const candidates = all.filter((el) => isCand(el) && shown(el) && !el.disabled && el.type !== 'password');
    const matches = (el, name) => Math.max(0, ...names(el).map((n) => scoreName(n, name)));
    let anchor = null;
    for (const name of labels) {
      const ranked = candidates.map((el) => ({ el, score: matches(el, name) })).filter((x) => x.score >= 9).sort((a, b) => b.score - a.score);
      if (ranked.length && (!ranked[1] || ranked[0].score > ranked[1].score || ranked[0].el.contains(ranked[1].el) || ranked[1].el.contains(ranked[0].el))) { anchor = ranked[0].el; break; }
    }
    for (let group = anchor?.parentElement; group && group !== document.body; group = group.parentElement) {
      if (labels.every((name) => candidates.some((el) => group.contains(el) && matches(el, name) >= 5))) { scope = group; break; }
    }
  }
  let best = null; let bs = 0;
  for (const el of all) {
    if (scope && !scope.contains(el)) continue;
    if (!isCand(el)) continue;
    if (el.type === 'password' || !shown(el)) continue;
    let s = Math.max(0, ...names(el).map((n) => scoreName(n)));
    if (!s) continue;
    if (/^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName)) s += 1.5;
    else if (/^(combobox|textbox|searchbox|button|radio|checkbox|switch)$/.test(el.getAttribute('role') || '') || el.tagName === 'BUTTON') s += 1;
    if (el.disabled || el.getAttribute('aria-disabled') === 'true') s -= 8;
    // A date or a word is not meant for a checkbox or radio, and true/false is not meant for anything else.
    const isCheck = (el.tagName === 'INPUT' && /^(checkbox|radio)$/.test(el.type)) || /^(checkbox|radio|switch)$/.test(el.getAttribute('role') || '');
    if (hint === 'bool' ? !isCheck : isCheck) s -= 5;
    // Inside the page's own form beats a stray match in a menu or footer.
    if (el.closest('form,[role=search],[role=form]')) s += 0.5;
    const r = el.getBoundingClientRect();
    if (r.bottom > 0 && r.top < innerHeight) s += 0.3;
    // Of nested matches the inner one is the control itself.
    if (best && best.contains(el) && s >= bs - 1) { best = el; bs = Math.max(s, bs); continue; }
    if (s > bs) { best = el; bs = s; }
  }
  if (!best) {
    const seen = [];
    for (const el of all) {
      if (!isCand(el) || !shown(el) || el.type === 'password') continue;
      const n = names(el)[0];
      if (n && !seen.includes(n[0]) && seen.length < 14) seen.push(n[0]);
    }
    return { ok: false, error: `no field named “${label}”${seen.length ? `. Fields on the page: ${seen.join(' | ')}` : ''}` };
  }
  let id = S.ids.get(best);
  if (!id) { id = String(S.next++); S.ids.set(best, id); }
  S.els.set(id, new WeakRef(best));
  best.setAttribute('data-rold-id', id);
  const tag = best.tagName.toLowerCase();
  const role = (best.getAttribute('role') || '').toLowerCase();
  const type = (best.getAttribute('type') || 'text').toLowerCase();
  let kind = 'opener';
  if (tag === 'select') kind = 'select';
  else if ((tag === 'input' && /^(checkbox|radio)$/.test(type)) || /^(checkbox|radio|switch)$/.test(role)) kind = 'check';
  else if (best.isContentEditable || tag === 'textarea' || (tag === 'input' && !best.readOnly && /^(text|search|email|tel|url|number|date|datetime-local|month|time|week)$/.test(type))) kind = 'text';
  const checked = tag === 'input' ? !!best.checked : best.getAttribute('aria-checked') === 'true';
  const ac = role === 'combobox' || best.hasAttribute('aria-autocomplete') || best.hasAttribute('list') || best.getAttribute('autocomplete') === 'off' || best.getAttribute('aria-haspopup') === 'listbox' || best.hasAttribute('aria-expanded');
  return { ok: true, id, kind, tag, type, checked, ac, placeholder: best.getAttribute('placeholder') || '', name: best.getAttribute('aria-label') || names(best)[0]?.[0] || tag };
}

// How an open calendar names its days ("3 diciembre 2026", "Thursday, December 3, 2026", "3 de dic. de
// 2026"): reads one visible day's name and writes the wanted date the same way, month name, order and
// separators included. Returns null when no day with a full date in its name is on screen.
export function dateLabelFor(y, m, d) {
  const strip = (t) => String(t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  const langs = [...new Set([document.documentElement.lang, navigator.language, 'es', 'en', 'pt', 'fr', 'it', 'de'].filter(Boolean))];
  const fmt = (l, style, mo) => { try { return new Intl.DateTimeFormat(l, { month: style, timeZone: 'UTC' }).format(new Date(Date.UTC(2027, mo, 15))); } catch { return ''; } };
  const days = (l) => { const out = []; for (let i = 0; i < 7; i++) { try { for (const style of ['long', 'short']) out.push(strip(new Intl.DateTimeFormat(l, { weekday: style, timeZone: 'UTC' }).format(new Date(Date.UTC(2027, 0, 3 + i)))).replace(/\./g, '')); } catch {} } return out; };
  const weekdays = new Set(langs.flatMap(days).filter((w) => w.length >= 3));
  const shown = (n) => { const r = n.getBoundingClientRect(); return r.width >= 1 && r.height >= 1 && (!n.checkVisibility || n.checkVisibility({ visibilityProperty: true })); };
  const nameOf = (el) => el.getAttribute('aria-label') || el.getAttribute('title') || (el.children.length <= 6 ? el.innerText : '') || '';
  const pool = [...document.querySelectorAll('[aria-label],[title],[role=gridcell],td,button,div,span')];
  for (const el of pool) {
    const raw = String(nameOf(el)).replace(/\s+/g, ' ').trim();
    if (raw.length < 6 || raw.length > 60 || !/(?:^|\D)20\d\d(?!\d)/.test(raw) || !/(?:^|\D)\d{1,2}(?!\d)/.test(raw.replace(/20\d\d/, ''))) continue;
    if (!shown(el)) continue;
    // A day cell is small; a promo banner that mentions a date is not.
    const bb = el.getBoundingClientRect();
    if (bb.width > 140 || bb.height > 140) continue;
    // Which month name, in which language and style, does it use?
    for (const l of langs) {
      for (const style of ['long', 'short']) {
        for (let mo = 0; mo < 12; mo++) {
          const name = fmt(l, style, mo);
          if (name.length < 3) continue;
          const i = strip(raw).replace(/\./g, '').indexOf(strip(name).replace(/\./g, ''));
          if (i < 0) continue;
          const at = raw.toLowerCase().indexOf(name.toLowerCase().replace(/\./g, ''));
          const hit = at >= 0 ? [raw.slice(at, at + name.replace(/\./g, '').length + (raw[at + name.replace(/\./g, '').length] === '.' ? 1 : 0))] : null;
          if (!hit) continue;
          const target = fmt(l, style, m);
          const cased = /^[A-ZÁÉÍÓÚÑ]/.test(hit[0]) ? target.charAt(0).toUpperCase() + target.slice(1) : target.toLowerCase();
          let out = raw.replace(hit[0], '\u0001');
          // Drop a weekday name: it would be the wrong one for the wanted date.
          out = out.split(/(\s+|,)/).filter((w) => !weekdays.has(strip(w).replace(/[.,]/g, ''))).join('');
          out = out.replace(/^[\s,]+/, '');
          // The day number keeps its shape: zero padding, and an English ordinal ("4th" -> "22nd").
          const ord = (n) => (n % 10 === 1 && n !== 11 ? 'st' : n % 10 === 2 && n !== 12 ? 'nd' : n % 10 === 3 && n !== 13 ? 'rd' : 'th');
          out = out.replace(/(^|\D)(\d{1,2})(st|nd|rd|th)?(?!\d)(?=(?:[^\d]|$))/, (all, pre, num, suf) => `${pre}${num.length === 2 && num[0] === '0' ? String(d).padStart(2, '0') : d}${suf ? ord(d) : ''}`);
          out = out.replace(/20\d\d/, String(y)).replace('\u0001', cased);
          return { label: out.trim(), sample: raw };
        }
      }
    }
  }
  return null;
}

// The text boxes a field opened (a route field that turns into "from" and "to" boxes): call once with
// mark=true before pressing the field, then with mark=false to get the boxes that appeared since,
// registered like the snapshot's elements.
export function panelInputs(mark) {
  const S = (window.__rold ||= { ids: new WeakMap(), els: new Map(), next: 1, prev: null });
  const shown = (n) => { const r = n.getBoundingClientRect(); return r.width >= 1 && r.height >= 1 && (!n.checkVisibility || n.checkVisibility({ visibilityProperty: true })); };
  const boxes = [...document.querySelectorAll('input:not([type=hidden]):not([type=checkbox]):not([type=radio]):not([type=submit]):not([type=button]),[role=combobox],textarea')].filter(shown);
  if (mark) {
    for (const el of boxes) el.setAttribute('data-rold-seen', '1');
    return { ok: true };
  }
  const fresh = boxes.filter((el) => !el.hasAttribute('data-rold-seen') && el.type !== 'password');
  // A combobox wrapper and the input inside it are one box: keep the input.
  const inputs = fresh.filter((el) => !(el.getAttribute('role') === 'combobox' && el.querySelector('input')));
  inputs.sort((a, b) => { const ra = a.getBoundingClientRect(); const rb = b.getBoundingClientRect(); return ra.top - rb.top || ra.left - rb.left; });
  const ids = inputs.map((el) => {
    let id = S.ids.get(el);
    if (!id) { id = String(S.next++); S.ids.set(el, id); }
    S.els.set(id, new WeakRef(el));
    el.setAttribute('data-rold-id', id);
    return id;
  });
  return { ok: true, ids };
}

// What a control shows right now: the value of an input or the text of a button-like field.
export function readField(id, dateContainer = false) {
  const ref = window.__rold?.els.get(String(id));
  let el = ref && ref.deref();
  if (!el || !el.isConnected) el = document.querySelector(`[data-rold-id="${id}"]`);
  if (!el) return '';
  if (el.tagName === 'SELECT') return (el.selectedOptions[0]?.text || '').trim();
  if (/^(INPUT|TEXTAREA)$/.test(el.tagName) && !/^(checkbox|radio)$/.test(el.type)) return String(el.value || '').trim().slice(0, 80);
  const text = (n) => String(n.innerText || n.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 80);
  const own = text(el);
  // Date labels can be nested inside a single range control. Read the nearest compact
  // control containing the displayed dates, rather than the unchanging label alone.
  if (dateContainer && !/\d/.test(own)) {
    for (let p = el.parentElement, i = 0; p && i < 4; p = p.parentElement, i++) {
      const value = text(p);
      if ((/\d{1,4}[/.-]\d{1,2}[/.-]\d{1,4}/.test(value) || /\d{1,2}\s+[\p{L}]{3,}/u.test(value)) && value.length < 80 &&
          (p.matches('button,[role=button],[aria-haspopup],[aria-expanded]') || getComputedStyle(p).cursor === 'pointer')) return value;
    }
  }
  return own;
}

// Picks the item named `text` from the list a field just opened (a suggestion under a place box, the
// options of a custom dropdown). `id` is the field it belongs to. Waits for the list to draw. The item
// must sit in something that looks like a popup (listbox, menu, dropdown, a floating layer), so static
// page text with the same words is never clicked.
export async function pickOption(id, text, waitMs, place = false) {
  const sr = (e) => { if (!e || e.shadowRoot) return e ? e.shadowRoot : null; try { return globalThis.chrome?.dom?.openOrClosedShadowRoot?.(e) || e.openOrClosedShadowRoot?.() || null; } catch { return null; } };
  const ref = window.__rold?.els.get(String(id));
  let anchor = ref && ref.deref();
  if (!anchor || !anchor.isConnected) anchor = document.querySelector(`[data-rold-id="${id}"]`);
  if (!anchor) return { ok: false, error: 'Element not found (the page changed).' };
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const strip = (t) => String(t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/\s+/g, ' ').trim().toLowerCase();
  const want = strip(text);
  const POP_ROLE = '[role=listbox],[role=menu],[role=dialog],[role=grid],[role=tree],[role=option],[aria-modal=true],dialog,[role=tooltip],datalist';
  const POP_CLASS = /dropdown|suggest|autocomplet|typeahead|popup|popover|listbox|options?\b|results|combo|menu|overlay|select__|picker/i;
  const rr = anchor.getBoundingClientRect();
  const layered = (el) => {
    for (let n = el, i = 0; n && n !== document.body && i < 8; n = n.parentElement, i++) {
      const cs = getComputedStyle(n);
      if ((cs.position === 'absolute' || cs.position === 'fixed') && cs.zIndex !== 'auto' && n.getBoundingClientRect().width < innerWidth * 0.95) return true;
    }
    return false;
  };
  const scan = () => {
    const found = [];
    const visit = (root) => {
      for (const el of root.querySelectorAll('li,[role=option],[role=menuitem],[role=treeitem],[role=gridcell],a,button,div,span,td,p,label,option')) {
        if (sr(el)) visit(sr(el));
        if (el === anchor || el.contains(anchor) || anchor.contains(el) && el.tagName !== 'OPTION' && !el.closest(POP_ROLE)) continue;
        const r = el.getBoundingClientRect();
        if (r.width < 1 || r.height < 1 || (el.checkVisibility && !el.checkVisibility({ visibilityProperty: true }))) continue;
        const t = strip(el.innerText || el.textContent);
        if (!t || t.length > 140 || el.children.length > 6) continue;
        const role = (el.getAttribute('role') || '').toLowerCase();
        const inPop = !!el.closest(POP_ROLE) || /^(option|menuitem|treeitem)$/.test(role);
        const cls = POP_CLASS.test(String(el.className) + ' ' + String(el.parentElement?.className || '') + ' ' + String(el.parentElement?.parentElement?.className || ''));
        const lay = !inPop && !cls && layered(el);
        if (!(inPop || cls || lay)) continue;
        // A popup opens at or below its field, not far above it or across the page.
        if (r.bottom < rr.top - 30 || r.left > rr.right + 500 || r.right < rr.left - 400) continue;
        found.push({ el, t, r, score: (inPop ? 6 : 0) + (cls ? 3 : 0) + (lay ? 2 : 0) + (el.disabled || el.getAttribute('aria-disabled') === 'true' ? -9 : 0) });
      }
    };
    visit(document);
    // When a real listbox is open, unrelated page menus and promotional tiles
    // must not compete with its options.
    const listed = found.filter((c) => c.el.closest('[role=listbox]'));
    return listed.length ? listed : found;
  };
  const rankOf = (c) => {
    let s = c.score + (/^(option|menuitem|treeitem)$/.test((c.el.getAttribute('role') || '').toLowerCase()) ? 2 : 0);
    if (c.t === want) s += 8;
    else if (c.t.startsWith(want)) s += 5;
    else if (new RegExp(`(?:^|[^a-z0-9])${want.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![a-z0-9])`).test(c.t)) s += 3;
    else if (want.length >= 3 && c.t.includes(want)) s += 1;
    else return -99;
    return s - Math.min(4, Math.abs(c.r.top - rr.bottom) / 200) - c.t.length / 100;
  };
  const end = Date.now() + (waitMs || 1200);
  let list = [];
  for (;;) {
    list = scan();
    const ranked = list.map((c) => [rankOf(c), c]).filter((x) => x[0] > -50).sort((a, b) => b[0] - a[0]);
    // Only approximate a place after the list has settled. Require a shared city token,
    // reject conflicting place qualifiers, and never guess between different options.
    if (!ranked.length && place && Date.now() >= end) {
      const generic = new Set('de del la las los el terminal station estaciones estacion central centro airport aeropuerto bus autobus omnibus international internacional city ciudad'.split(' '));
      const words = (t) => t.match(/[a-z0-9]+/g)?.filter((w) => w.length >= 3 && !generic.has(w)) || [];
      const w = words(want);
      const matches = list.filter((c) => {
        if (c.el.disabled || c.el.getAttribute('aria-disabled') === 'true' || !w.length) return false;
        const v = words(c.t);
        const same = (a, b) => a === b || (Math.min(a.length, b.length) >= 4 && (a.startsWith(b) || b.startsWith(a)));
        return v.some((x) => same(x, w[0])) && v.every((x) => w.some((y) => same(x, y)));
      });
      const names = [...new Set(matches.map((c) => c.t))];
      if (names.length === 1) ranked.push(...matches.map((c) => [c.score, c]).sort((a, b) => b[0] - a[0]));
    }
    if (ranked.length) {
      // Several nested items with the same text: the innermost is the clickable item itself.
      let top = ranked[0][1];
      // A wrapper with the same text as the item inside it: take the inner one.
      for (const [, c] of ranked) if (c !== top && top.el.contains(c.el) && c.t === top.t) top = c;
      const target = top.el.closest('li,[role=option],[role=menuitem],a,button') || top.el;
      // Registered like the snapshot's elements, so the tool clicks it the usual way.
      const S = (window.__rold ||= { ids: new WeakMap(), els: new Map(), next: 1, prev: null });
      let tid = S.ids.get(target);
      if (!tid) { tid = String(S.next++); S.ids.set(target, tid); }
      S.els.set(tid, new WeakRef(target));
      target.setAttribute('data-rold-id', tid);
      return { ok: true, id: tid, chose: (top.el.innerText || top.el.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 80) };
    }
    if (Date.now() >= end) break;
    await sleep(150);
  }
  const options = [...new Set(list.map((c) => c.t))].slice(0, 12);
  return { ok: false, options };
}

// A "counter" panel (adults, children, rooms): finds the row named `word`, reads its count and presses
// plus or minus until it holds n. Runs in the page, after the panel is open.
export async function setCount(word, n, anchorId) {
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const strip = (t) => String(t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/\s+/g, ' ').trim().toLowerCase();
  const stem = strip(word).replace(/s$/, '').slice(0, 6);
  if (stem.length < 3) return { ok: false, error: 'no counter name' };
  const shown = (el) => { const r = el.getBoundingClientRect(); return r.width >= 1 && r.height >= 1 && (!el.checkVisibility || el.checkVisibility({ visibilityProperty: true })); };
  const BTN = 'button,[role=button],[class*=plus],[class*=minus],[class*=increment],[class*=decrement],[class*=counter]';
  const rowOf = () => {
    for (const el of document.querySelectorAll('div,span,p,label,li,h3,h4,h5,strong,b,td,dt')) {
      if (el.children.length > 3 || !shown(el)) continue;
      const t = strip(el.innerText);
      if (!t || t.length > 40 || !t.includes(stem)) continue;
      let box = el;
      for (let i = 0; i < 6 && box; i++, box = box.parentElement) {
        const btns = [...box.querySelectorAll(BTN)].filter(shown);
        if (btns.length >= 2 && btns.length <= 4 && strip(box.innerText).length < 120 && (box.querySelector("input") || /[0-9]/.test(box.innerText))) return { box, btns };
      }
    }
    return null;
  };
  const lab = (b) => strip([b.getAttribute('aria-label'), b.getAttribute('title'), b.innerText].filter(Boolean).join(' '));
  // Its class names as separate words ("btn-plus", "iconMinus"): what they mean only when nothing it says does.
  const cls = (b) => strip([b.getAttribute('class'), b.querySelector('svg')?.getAttribute('class')].filter(Boolean).join(' ').replace(/([a-z])([A-Z])/g, '$1 $2').replace(/[^A-Za-z0-9]+/g, ' '));
  const MORE = /\b(?:plus|more|mas|add|agreg\w*|anadir|aument\w*|incre\w*|sumar|up)\b|\+/;
  const LESS = /\b(?:minus|less|menos|remove|quit\w*|dismin\w*|decre\w*|restar|subtract|down)\b|^[-\u2212\u2013]$/;
  const wayOf = (t) => { const more = MORE.test(t), less = LESS.test(t); return more === less ? 0 : more ? 1 : -1; };
  const way = (b) => wayOf(lab(b)) || wayOf(cls(b));
  const countOf = (box) => {
    const input = box.querySelector('input');
    if (input && /^\d+$/.test(input.value)) return +input.value;
    // A number that stands on its own, outside the buttons: their "-" and "+" may be glued to it in the text.
    const alone = [];
    const texts = document.createTreeWalker(box, NodeFilter.SHOW_TEXT);
    while (texts.nextNode()) if (/^\s*\d{1,2}\s*$/.test(texts.currentNode.data) && !texts.currentNode.parentElement.closest('button,[role=button]') && shown(texts.currentNode.parentElement)) alone.push(texts.currentNode.data);
    if (alone.length) return +alone[alone.length - 1];
    const nums = (box.innerText || '').match(/(?:^|\s)(\d{1,2})(?=\s|$)/g);
    return nums ? +nums[nums.length - 1] : 0;
  };
  let row = null;
  // The field itself may be the counter (a number box between a minus and a plus).
  if (anchorId) {
    const ref = window.__rold?.els.get(String(anchorId));
    let box = ref && ref.deref();
    // Only an input can be the counter itself; a button's neighbours are other buttons.
    if (box && box.tagName !== 'INPUT') box = null;
    for (let i = 0; i < 4 && box; i++, box = box.parentElement) {
      const btns = [...box.querySelectorAll(BTN)].filter(shown);
      if (btns.length >= 2 && btns.length <= 4) { row = { box, btns }; break; }
    }
  }
  if (!row) row = rowOf();
  // A panel of number steppers and no row by that name (a lone "2" for "Passengers"): the first stepper is the main one (adults).
  if (!row) {
    const sole = [...document.querySelectorAll('input[type=number],input[inputmode=numeric]')].filter(shown);
    for (const inp of sole.slice(0, 1)) {
      let box = inp;
      for (let i = 0; i < 4 && box; i++, box = box.parentElement) {
        const btns = [...box.querySelectorAll(BTN)].filter(shown);
        if (btns.length >= 2 && btns.length <= 4) { row = { box, btns }; break; }
      }
    }
  }
  if (!row) return { ok: false, error: `no counter named “${word}” on screen` };
  let swap = false; // the buttons turned out to be the other way round
  for (let i = 0; i < 14; i++) {
    if (!row.box.isConnected) row = rowOf() || row; // keep the row found: a later search by name could pick another one
    const cur = countOf(row.box);
    if (cur === n) return { ok: true, count: cur };
    const up = (cur < n) !== swap;
    const sorted = [...row.btns].sort((a, b) => a.getBoundingClientRect().left - b.getBoundingClientRect().left);
    const byName = row.btns.find((b) => way(b) === (up ? 1 : -1));
    const b = byName || (up ? sorted[sorted.length - 1] : sorted[0]);
    if (b.disabled || b.getAttribute('aria-disabled') === 'true') return { ok: false, error: `“${word}” cannot go ${cur < n ? 'above' : 'below'} ${cur}` };
    b.click();
    await sleep(160);
    const now = countOf(row.box);
    if (!swap && now !== cur && (now > cur) !== (cur < n)) swap = true;
  }
  return { ok: false, error: `could not set “${word}” to ${n}: the counter reads ${countOf(row.box)} after pressing (${row.btns.length} buttons: ${row.btns.map((b) => (lab(b) || cls(b)).slice(0, 30)).join(' / ')})` };
}

export function clickEl(id) {
  const sr = (e) => { if (!e || e.shadowRoot) return e ? e.shadowRoot : null; try { return globalThis.chrome?.dom?.openOrClosedShadowRoot?.(e) || e.openOrClosedShadowRoot?.() || null; } catch { return null; } };
  const ref = window.__rold?.els.get(String(id));
  let el = ref && ref.deref();
  if (!el || !el.isConnected) el = document.querySelector(`[data-rold-id="${id}"]`);
  if (!el) return { ok: false, error: 'Element not found (the page changed). Call get_page_elements again.' };
  if (el.matches && el.matches(':disabled')) return { ok: false, error: 'That element is disabled right now. Something may need doing first (fill required fields, close a dialog, pick an option).' };
  el.scrollIntoView({ block: 'center', inline: 'center' });
  const r = el.getBoundingClientRect();
  const x = r.left + r.width / 2;
  const y = r.top + r.height / 2;
  // Is something else on top of it (a cookie banner, an overlay, a dialog)?
  let covered = '';
  let top = document.elementFromPoint(x, y);
  while (sr(top)) { const inner = sr(top).elementFromPoint(x, y); if (!inner || inner === top) break; top = inner; }
  if (top && top !== el && !el.contains(top) && !top.contains(el) && !(el.labels && [...el.labels].some((l) => l.contains(top)))) {
    covered = `${top.tagName.toLowerCase()} "${String(top.getAttribute('aria-label') || top.innerText || '').replace(/\s+/g, ' ').trim().slice(0, 60)}"`;
  }
  const opts = { bubbles: true, cancelable: true, composed: true, clientX: x, clientY: y, button: 0, view: window };
  try {
    el.dispatchEvent(new PointerEvent('pointerover', opts));
    el.dispatchEvent(new PointerEvent('pointerdown', { ...opts, buttons: 1, pointerType: 'mouse', isPrimary: true }));
    el.dispatchEvent(new MouseEvent('mousedown', { ...opts, buttons: 1 }));
    el.focus?.({ preventScroll: true });
    el.dispatchEvent(new PointerEvent('pointerup', { ...opts, pointerType: 'mouse', isPrimary: true }));
    el.dispatchEvent(new MouseEvent('mouseup', opts));
  } catch {}
  // A link that opens a new window: a script click has no user gesture, so the browser would block it.
  const a = el.closest?.('a[href]');
  const target = (a?.getAttribute('target') || '').toLowerCase();
  if (a && target && !['_self', '_parent', '_top'].includes(target) && /^https?:/.test(a.href)) return { ok: true, covered, newTab: a.href };
  // JavaScript links need the page's world: an isolated-world click cannot execute their URL.
  if (a && /^javascript:/i.test(a.getAttribute('href') || '')) return { ok: true, covered, pageWorldClick: true };
  // Some custom comboboxes put the opening handler on their visible child, not the ARIA wrapper.
  const trigger = el.getAttribute('role') === 'combobox' ? [...el.children].find((c) => !c.matches('[role=listbox],[role=option]') && !c.querySelector('[role=listbox]') && c.getBoundingClientRect().height > 0) : null;
  (trigger || el).click();
  return { ok: true, covered };
}

// Where a real click on an element has to land, in this frame's own coordinates: a spot of it that
// nothing covers and that isn't another control inside it. No spot: { ok: true } alone, and the
// click is made from script as before.
export function aimEl(id) {
  const sr = (e) => { if (!e || e.shadowRoot) return e ? e.shadowRoot : null; try { return globalThis.chrome?.dom?.openOrClosedShadowRoot?.(e) || e.openOrClosedShadowRoot?.() || null; } catch { return null; } };
  const ref = window.__rold?.els.get(String(id));
  let el = ref && ref.deref();
  if (!el || !el.isConnected) el = document.querySelector(`[data-rold-id="${id}"]`);
  if (!el) return { ok: false, error: 'Element not found (the page changed). Call get_page_elements again.' };
  if (el.matches(':disabled')) return { ok: false, error: 'That element is disabled right now. Something may need doing first (fill required fields, close a dialog, pick an option).' };
  if (el.matches('input[type=file]')) return { ok: false, error: "That opens the browser's file picker, which only the user can use. Ask them to choose the file." };
  if (el.matches('select')) return { ok: true };
  const a = el.closest('a[href]');
  if (a && ((a.target && !/^_(self|parent|top)$/i.test(a.target)) || /^javascript:/i.test(a.getAttribute('href')))) return { ok: true };
  const box = el.getBoundingClientRect();
  if (box.top < 0 || box.left < 0 || box.bottom > innerHeight || box.right > innerWidth || window !== window.top) el.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' });
  const own = 'a[href],button,input,select,textarea,summary,[role=button],[role=link],[role=checkbox],[role=switch],[role=tab],[role=menuitem],[role=option]';
  const up = (n) => n.parentElement || n.getRootNode().host || null;
  const hits = (x, y) => {
    if (x < 0 || y < 0 || x >= innerWidth || y >= innerHeight) return false;
    let t = document.elementFromPoint(x, y);
    while (sr(t)) { const n = sr(t).elementFromPoint(x, y); if (!n || n === t) break; t = n; }
    if (t && el.labels && [...el.labels].some((l) => l.contains(t))) return true;
    for (let n = t; n; n = up(n)) { if (n === el) return true; if (n.matches(own)) return false; }
    return false;
  };
  const r = el.getBoundingClientRect();
  const lines = [...el.getClientRects()].filter((q) => q.width > 2 && q.height > 2).slice(0, 3).map((q) => [q.left + q.width / 2, q.top + q.height / 2]);
  const spots = [[0.5, 0.5], [0.5, 0.25], [0.5, 0.75], [0.25, 0.5], [0.75, 0.5], [0.1, 0.5], [0.9, 0.5]].map(([a, b]) => [r.left + r.width * a, r.top + r.height * b]);
  const p = [...spots.slice(0, 1), ...lines, ...spots.slice(1)].find(([x, y]) => hits(x, y));
  return p ? { ok: true, x: p[0], y: p[1] } : { ok: true };
}

// Which frame this is: its place in each parent's list of frames, from the top one ("" is the page).
export function framePath() {
  const p = [];
  for (let w = window; w !== w.parent; w = w.parent) {
    let at = -1;
    for (let i = 0; i < w.parent.length && at < 0; i++) if (w.parent[i] === w) at = i;
    p.unshift(at);
  }
  return { path: p.join('.'), url: location.href };
}

// Where a child frame's content starts in this frame, and how much it is scaled.
export function frameBox(index, url) {
  const f = [...document.querySelectorAll('iframe,frame')].find((e) => (index >= 0 ? e.contentWindow === window[index] : e.src === url));
  if (!f) return null;
  const r = f.getBoundingClientRect(), c = getComputedStyle(f);
  const kx = f.offsetWidth ? r.width / f.offsetWidth : 1, ky = f.offsetHeight ? r.height / f.offsetHeight : 1;
  return { x: r.left + (f.clientLeft + parseFloat(c.paddingLeft)) * kx, y: r.top + (f.clientTop + parseFloat(c.paddingTop)) * ky, kx, ky };
}

// The control under a point of this frame, through web components: its id, for describeEl to say what it
// is. On a child frame: which one, and the point in its own coordinates.
export function pointInfo(x, y) {
  const sr = (e) => { if (!e || e.shadowRoot) return e ? e.shadowRoot : null; try { return globalThis.chrome?.dom?.openOrClosedShadowRoot?.(e) || e.openOrClosedShadowRoot?.() || null; } catch { return null; } };
  let el = document.elementFromPoint(x, y);
  while (sr(el)) { const n = sr(el).elementFromPoint(x, y); if (!n || n === el) break; el = n; }
  if (!el) return null;
  if (/^I?FRAME$/.test(el.tagName)) {
    const r = el.getBoundingClientRect(), c = getComputedStyle(el);
    const kx = el.offsetWidth ? r.width / el.offsetWidth : 1, ky = el.offsetHeight ? r.height / el.offsetHeight : 1;
    let index = -1;
    for (let i = 0; i < window.length && index < 0; i++) if (window[i] === el.contentWindow) index = i;
    return { frame: index, url: el.src, x: (x - r.left) / kx - el.clientLeft - parseFloat(c.paddingLeft), y: (y - r.top) / ky - el.clientTop - parseFloat(c.paddingTop) };
  }
  const CONTROL = 'a,button,input,select,textarea,summary,label,[role="button"],[role="link"],[role="menuitem"],[role="tab"],[role="checkbox"],[role="switch"],[role="option"],[contenteditable=""],[contenteditable="true"]';
  let hit = null;
  for (let n = el; n && !hit; n = n.getRootNode().host) hit = n.closest(CONTROL);
  hit ||= el;
  const S = (window.__rold ||= { ids: new WeakMap(), els: new Map(), next: 1, prev: null });
  let id = S.ids.get(hit);
  if (!id) { id = String(S.next++); S.ids.set(hit, id); }
  S.els.set(id, new WeakRef(hit));
  return { id };
}

// The field that has the focus in this frame, or the child frame that has it.
export function focusInfo() {
  const sr = (e) => { if (!e || e.shadowRoot) return e ? e.shadowRoot : null; try { return globalThis.chrome?.dom?.openOrClosedShadowRoot?.(e) || e.openOrClosedShadowRoot?.() || null; } catch { return null; } };
  let el = document.activeElement;
  while (sr(el)?.activeElement) el = sr(el).activeElement;
  if (!el || el === document.body) return document.designMode === 'on' || document.body?.isContentEditable ? { tag: 'body', label: '', multiline: true, editable: true } : null;
  if (/^I?FRAME$/.test(el.tagName)) {
    let index = -1;
    for (let i = 0; i < window.length && index < 0; i++) if (window[i] === el.contentWindow) index = i;
    return { frame: index, url: el.src };
  }
  const type = (el.getAttribute('type') || '').toLowerCase();
  const ac = (el.getAttribute('autocomplete') || '').toLowerCase();
  return {
    tag: el.tagName.toLowerCase(),
    label: (el.getAttribute('aria-label') || el.getAttribute('placeholder') || el.getAttribute('name') || '').slice(0, 80),
    multiline: el.tagName === 'TEXTAREA' || el.isContentEditable,
    editable: /^(INPUT|TEXTAREA)$/.test(el.tagName) || el.isContentEditable,
    search: type === 'search' || el.getAttribute('role') === 'searchbox' || /search|buscar|^q$/i.test(el.getAttribute('name') || ''),
    secret: type === 'password' || /cc-|one-time-code|current-password|new-password/.test(ac),
  };
}

// Runs in the page's own world (MAIN). For a few seconds after one of Rold's actions, alert, confirm
// and prompt are answered from the plan instead of freezing the tab, and recorded so the agent hears
// about them; window.open calls the browser blocks (no user gesture) are recorded too. Outside that
// window the page's dialogs behave normally, so the user's own clicks are untouched.
export function armDialogs(plan) {
  let st = window.__roldDlg;
  if (!st) {
    const orig = { alert: window.alert, confirm: window.confirm, prompt: window.prompt, open: window.open };
    st = window.__roldDlg = { until: 0, plan: null, seen: [] };
    const on = () => Date.now() < st.until;
    const msg = (m) => String(m ?? '').slice(0, 300);
    window.alert = function (m) {
      if (!on()) return orig.alert.apply(window, arguments);
      st.seen.push({ type: 'alert', message: msg(m) });
    };
    window.confirm = function (m) {
      if (!on()) return orig.confirm.apply(window, arguments);
      const ok = st.plan?.accept === true;
      st.seen.push({ type: 'confirm', message: msg(m), answer: ok ? 'OK' : 'Cancel' });
      return ok;
    };
    window.prompt = function (m, def) {
      if (!on()) return orig.prompt.apply(window, arguments);
      const v = st.plan?.text != null ? String(st.plan.text) : st.plan?.accept === true ? String(def ?? '') : null;
      st.seen.push({ type: 'prompt', message: msg(m), answer: v == null ? 'Cancel' : `“${v}”` });
      return v;
    };
    window.open = function (u) {
      // A real click would open the window over what the user is looking at: Rold opens it with its own tabs.
      if (on() && st.plan?.hold && u) { try { st.seen.push({ type: 'open', url: new URL(u, location.href).href }); return null; } catch {} }
      const w = orig.open.apply(window, arguments);
      if (!w && on() && u) { try { st.seen.push({ type: 'open', url: new URL(u, location.href).href }); } catch {} }
      return w;
    };
  }
  st.plan = plan || null;
  st.until = Date.now() + 5000;
  return true;
}

export function takeDialogs() {
  const st = window.__roldDlg;
  if (!st) return [];
  const seen = st.seen;
  st.seen = [];
  return seen;
}

export function typeEl(id, text, submit, append) {
  const ref = window.__rold?.els.get(String(id));
  let el = ref && ref.deref();
  if (!el || !el.isConnected) el = document.querySelector(`[data-rold-id="${id}"]`);
  if (!el) return { ok: false, error: 'Element not found (the page changed). Call get_page_elements again.' };
  if (el.type === 'password') return { ok: false, error: 'Typing into password fields is not allowed. Ask the user to do it.' };
  if ((el.matches && el.matches(':disabled')) || el.readOnly) return { ok: false, error: `That field is ${el.readOnly ? 'read-only' : 'disabled'} right now. Something may need doing first (close a dialog or banner, pick an earlier option), or it isn't meant to be typed into.` };
  el.scrollIntoView({ block: 'center' });
  el.focus();
  let chose = '';
  if (el.isContentEditable) {
    const sel = getSelection();
    if (append) { sel.selectAllChildren(el); sel.collapseToEnd(); }
    else document.execCommand('selectAll', false);
    if (!document.execCommand('insertText', false, text)) {
      el.dispatchEvent(new InputEvent('beforeinput', { inputType: 'insertText', data: text, bubbles: true, cancelable: true }));
      if (!append) el.textContent = '';
      el.append(text);
      el.dispatchEvent(new InputEvent('input', { inputType: 'insertText', data: text, bubbles: true }));
    }
  } else if (el.tagName === 'SELECT') {
    const want = String(text).trim().toLowerCase();
    const opt = [...el.options].find((o) => o.value.toLowerCase() === want || o.text.trim().toLowerCase() === want) ||
      [...el.options].find((o) => o.text.toLowerCase().includes(want));
    if (!opt) return { ok: false, error: `No option matching "${text}". Options: ${[...el.options].map((o) => o.text.trim()).join(' | ').slice(0, 500)}` };
    el.value = opt.value;
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
    chose = opt.text.trim();
  } else if (/^(INPUT|TEXTAREA)$/.test(el.tagName)) {
    const proto = el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    const setter = Object.getOwnPropertyDescriptor(proto, 'value').set;
    const next = append ? el.value + text : text;
    // A field that already holds the text (a form the site refilled) gets no change event for the
    // same value, so its suggestion list never opens: clear it first.
    if (el.value === next && next) { setter.call(el, ''); el.dispatchEvent(new Event('input', { bubbles: true })); }
    setter.call(el, next);
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
  } else {
    return { ok: false, error: `Element ${id} is a ${el.tagName.toLowerCase()}, not a text field. Click it first or pick the input inside it.` };
  }
  if (submit) {
    const opts = { key: 'Enter', code: 'Enter', keyCode: 13, which: 13, bubbles: true, cancelable: true };
    const notCancelled = el.dispatchEvent(new KeyboardEvent('keydown', opts));
    el.dispatchEvent(new KeyboardEvent('keypress', opts));
    el.dispatchEvent(new KeyboardEvent('keyup', opts));
    const form = el.form || el.closest?.('form');
    if (notCancelled && form) form.requestSubmit ? form.requestSubmit() : form.submit();
  }
  return { ok: true, chose };
}

// Fills a date field that only takes a calendar pick (read-only or button-like field): opens its
// calendar, steps to the month, clicks the day and says what the field shows afterwards. Runs in the
// page, so it is self-contained. Works from what any calendar exposes: day buttons labelled with
// their date (aria-label, title, data-date) or a month heading above a grid of day numbers.
export async function pickDateEl(id, y, m, d) {
  const ref = window.__rold?.els.get(String(id));
  let el = ref && ref.deref();
  if (!el || !el.isConnected) el = document.querySelector(`[data-rold-id="${id}"]`);
  if (!el) return { ok: false, error: 'Element not found (the page changed). Call get_page_elements again.' };
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const norm = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  const shown = (n) => { const r = n.getBoundingClientRect(); const cs = getComputedStyle(n); return r.width > 0 && r.height > 0 && cs.visibility !== 'hidden' && cs.display !== 'none'; };
  const press = (n) => {
    n.scrollIntoView({ block: 'nearest' });
    const r = n.getBoundingClientRect();
    const o = { bubbles: true, cancelable: true, composed: true, clientX: r.left + r.width / 2, clientY: r.top + r.height / 2, button: 0, view: window };
    try {
      n.dispatchEvent(new PointerEvent('pointerdown', { ...o, buttons: 1, pointerType: 'mouse', isPrimary: true }));
      n.dispatchEvent(new MouseEvent('mousedown', { ...o, buttons: 1 }));
      n.focus?.({ preventScroll: true });
      n.dispatchEvent(new PointerEvent('pointerup', { ...o, pointerType: 'mouse', isPrimary: true }));
      n.dispatchEvent(new MouseEvent('mouseup', o));
    } catch {}
    n.click();
  };
  // Month names in the page's language and a few common ones, long and short.
  const langs = [...new Set([document.documentElement.lang, navigator.language, 'es', 'en', 'pt', 'fr', 'it', 'de'].filter(Boolean))];
  const names = [];
  for (let mo = 0; mo < 12; mo++) {
    const set = new Set();
    for (const l of langs) for (const style of ['long', 'short']) {
      try { set.add(norm(new Intl.DateTimeFormat(l, { month: style, timeZone: 'UTC' }).format(new Date(Date.UTC(2027, mo, 15)))).replace(/\./g, '')); } catch {}
    }
    names.push([...set].filter((n) => n.length >= 3));
  }
  const monthOf = (text) => {
    const t = norm(text).replace(/[.,]/g, ' ');
    for (let mo = 0; mo < 12; mo++) for (const n of names[mo]) if (new RegExp(`(?:^|[^a-z])${n}(?![a-z])`).test(t)) return mo;
    return -1;
  };
  const yearOf = (text) => { const k = String(text).match(/\b(20\d\d)\b/); return k ? +k[1] : 0; };
  const iso = `${y}-${String(m + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
  const dayRe = new RegExp(`(?:^|\\D)0?${d}(?!\\d)`);
  const off = (n) => n.disabled || n.getAttribute('aria-disabled') === 'true' || /(?:^|[\s_-])(disabled|unavailable|outside|past)(?:$|[\s_-])/i.test(String(n.className || ''));
  const labelOf = (n) => n.getAttribute('aria-label') || n.getAttribute('data-date') || n.getAttribute('data-day') || n.getAttribute('title') || n.getAttribute('datetime') || '';
  // The day button for the target date, if its month is on screen.
  const findDay = () => {
    const cands = [...document.querySelectorAll('button,[role=button],[role=gridcell],td,[data-date],[data-day],[aria-label]')].filter(shown);
    for (const n of cands) {
      const lab = labelOf(n);
      if (!lab) continue;
      const numeric = lab.match(/^(\d{1,2})[/.\-](\d{1,2})[/.\-](\d{4})$/);
      const us = /^en-US\b/i.test(document.documentElement.lang || navigator.language || '');
      const numericMatch = numeric && +numeric[3] === y && +(us ? numeric[1] : numeric[2]) === m + 1 && +(us ? numeric[2] : numeric[1]) === d;
      if (!/outfocus|outside|other.month/i.test(String(n.className || '')) && (lab.includes(iso) || numericMatch || (lab.length < 80 && dayRe.test(lab) && yearOf(lab) === y && monthOf(lab) === m))) return n;
    }
    // Grids with only numbers: find the month heading, then the number inside the same grid.
    const heads = headings();
    for (const h of heads) {
      if (h.y !== y || h.m !== m) continue;
      let box = h.n;
      for (let i = 0; i < 5 && box; i++, box = box.parentElement) {
        const cells = [...box.querySelectorAll('button,[role=button],[role=gridcell],td,a,span,div')].filter((c) => shown(c) && !c.children.length && /^\d{1,2}$/.test((c.textContent || '').trim()));
        if (cells.length >= 28) {
          // A shared row of month labels can sit above multiple side-by-side grids.
          let days = cells;
          if (heads.some((other) => box.contains(other.n) && (other.y !== y || other.m !== m))) {
            const r = h.n.getBoundingClientRect();
            days = cells.filter((c) => { const b = c.getBoundingClientRect(); const x = (b.left + b.right) / 2; return x >= r.left && x <= r.right; });
            if (days.length < 28) continue;
          }
          const hit = days.filter((c) => +c.textContent.trim() === d && !off(c) && !off(c.parentElement || c));
          if (hit.length) return (d >= 22 ? hit[hit.length - 1] : hit[0]).closest('button,[role=button]') || (d >= 22 ? hit[hit.length - 1] : hit[0]);
        }
      }
    }
    return null;
  };
  // Month headings and dated day labels on screen: which months the calendar is showing.
  function headings() {
    const out = [];
    for (const n of document.querySelectorAll('h1,h2,h3,h4,h5,div,span,button,caption,th,[aria-live]')) {
      if (n.children.length > 6) continue;
      const t = (n.textContent || '').trim();
      if (t.length < 5 || t.length > 40 || !shown(n)) continue;
      const combined = n.children.length >= 2 ? [...n.children].map((c) => (c.textContent || '').trim()).join(' ') : t;
      const mo = monthOf(combined); const yy = yearOf(combined);
      if (mo >= 0 && yy) out.push({ n, m: mo, y: yy });
    }
    return out;
  }
  const monthsOnScreen = () => {
    const out = headings().map((h) => h.y * 12 + h.m);
    // A month heading is the truth; the greyed days of the next month in the grid are not.
    if (out.length) return out;
    for (const n of document.querySelectorAll('button[aria-label],[role=gridcell][aria-label],td[aria-label],[data-date]')) {
      const lab = labelOf(n);
      const mo = monthOf(lab); const yy = yearOf(lab);
      if (mo >= 0 && yy && lab.length < 80 && shown(n)) out.push(yy * 12 + mo);
    }
    return out;
  };
  const arrow = (dir) => {
    const re = dir > 0 ? /\b(next|siguiente|proximo|seguinte|suivant|avanti|weiter|forward)\b|^[>›»→]$/ : /\b(prev|previous|anterior|precedent|precedente|zuruck|back)\b|^[<‹«←]$/;
    const hint = dir > 0 ? /(?:^|[^a-z])(next|forward|right|arrow-r)/i : /(?:^|[^a-z])(prev|previous|back|left|arrow-l)/i;
    const heads = headings();
    const ref = heads[0]?.n;
    const rr = ref ? ref.getBoundingClientRect() : null;
    let best = null; let bd = 1e9;
    for (const n of document.querySelectorAll('button,[role=button],a,[class*=next],[class*=prev],[class*=arrow]')) {
      if (!shown(n) || n.disabled || n.getAttribute('aria-disabled') === 'true') continue;
      const lab = norm([n.getAttribute('aria-label'), n.getAttribute('title'), (n.textContent || '').trim().slice(0, 12)].filter(Boolean).join(' '));
      const code = [n.getAttribute('class'), n.id, n.getAttribute('data-testid'), n.getAttribute('data-test'), n.querySelector('svg')?.getAttribute('class')].join(' ');
      if (/\b(year|ano|annee|jahr)\b/.test(lab) && !/month|mes|mois/.test(lab)) continue;
      if (!(re.test(lab) || (!lab.replace(/[^\p{L}\d]/gu, '') && hint.test(code)) || (n.children.length <= 2 && hint.test(code) && !(n.textContent || '').trim()))) continue;
      const r = n.getBoundingClientRect();
      const dist = rr ? Math.abs(r.top - rr.top) + Math.abs(r.left - rr.left) * 0.2 : 0;
      if (dist < bd) { bd = dist; best = n; }
    }
    return best;
  };
  const target = y * 12 + m;
  if (!findDay() && !monthsOnScreen().length) {
    press(el);
    for (let i = 0; i < 8 && !monthsOnScreen().length; i++) await sleep(150);
  }
  let steps = 0;
  let settle = 0;
  for (; steps < 30; steps++) {
    const day = findDay();
    if (day) {
      if (off(day)) return { ok: false, error: `The calendar shows ${iso} but it is not selectable (past, sold out or outside the allowed range).` };
      const control = day.querySelector?.('button,[role=button],[role=checkbox]') || day;
      press(control); // the handler sits on the button inside a day cell
      // The field may update a moment after the click (or show both dates of a range): look again
      // for up to two seconds before saying it does not hold the day.
      let v = '';
      let matches = false;
      let selected = false;
      for (let i = 0; i < 9 && !matches && !selected; i++) {
        await sleep(i ? 250 : 200);
        // The page may redraw the field after the pick: look it up again.
        if (!el.isConnected) el = document.querySelector(`[data-rold-id="${id}"]`) || el;
        v = el.value || (el.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 60);
        // A click alone is not proof: inspect the target day after the page updates.
        const picked = findDay();
        selected = !!picked && [picked, picked.querySelector?.('button,[role=button],[role=checkbox]'), picked.parentElement].filter(Boolean).some((n) =>
          n.getAttribute('aria-selected') === 'true' || n.getAttribute('aria-pressed') === 'true' || n.getAttribute('aria-checked') === 'true' || n.checked === true || /(?:^|[\s_-])(selected|is-selected)(?:$|[\s_-])/i.test(String(n.className || '')));
        if (!v) continue;
        const numbers = v.match(/^(\d{1,4})[/.\-](\d{1,2})[/.\-](\d{1,4})$/);
        if (numbers) {
          const a = +numbers[1], b = +numbers[2], c = +numbers[3];
          const us = /^en-US\b/i.test(document.documentElement.lang || navigator.language || '');
          matches = numbers[1].length === 4 ? a === y && b === m + 1 && c === d : c === y && (us ? a === m + 1 && b === d : a === d && b === m + 1);
        } else matches = dayRe.test(v) && (!yearOf(v) || yearOf(v) === y) && (monthOf(v) === m || (monthOf(v) < 0 && /[0-9]/.test(v)));
      }
      // A closed calendar may still expose its selection when reopened.
      if (!matches && !selected && !/\d/.test(v) && !monthsOnScreen().length && el.isConnected) {
        press(el);
        await sleep(300);
        const picked = findDay();
        selected = !!picked && [picked, picked.querySelector?.('button,[role=button],[role=checkbox]'), picked.parentElement].filter(Boolean).some((n) =>
          n.getAttribute('aria-selected') === 'true' || n.getAttribute('aria-pressed') === 'true' || n.getAttribute('aria-checked') === 'true' || n.checked === true || /(?:^|[\s_-])(selected|is-selected)(?:$|[\s_-])/i.test(String(n.className || '')));
      }
      if (!matches && /[0-9]/.test(v)) return { ok: false, error: `The requested date is not confirmed: the field shows “${v}”. Look at it before submitting.` };
      if (!matches && !selected) return { ok: false, error: `Clicked ${iso}, but neither the field nor the calendar confirms it. Check the selected date before submitting.` };
      return { ok: true, value: v, steps, verified: matches ? 'field' : 'selected day' };
    }
    const seen = monthsOnScreen();
    if (!seen.length) return { ok: false, error: 'Could not find a calendar after opening the field. Look at the page (get_page_elements or a screenshot) and click the calendar yourself.' };
    const dir = target > Math.max(...seen) ? 1 : target < Math.min(...seen) ? -1 : 0;
    // Both months are on screen while the calendar slides: give it a moment before giving up.
    if (!dir) {
      if (settle++ < 6) { await sleep(300); steps--; continue; }
      return { ok: false, error: `The calendar shows the month of ${iso} but no day button for it. Look at the page and click the day yourself.` };
    }
    const b = arrow(dir);
    if (!b) return { ok: false, error: `Found no ${dir > 0 ? 'next' : 'previous'}-month button in the calendar. Look at the page and step it yourself.` };
    // Give the arrow an id so the caller can press it with a real mouse if the script click is ignored.
    const S = (window.__rold ||= { ids: new WeakMap(), els: new Map(), next: 1, prev: null });
    let aid = S.ids.get(b);
    if (!aid) { aid = String(S.next++); S.ids.set(b, aid); }
    S.els.set(aid, new WeakRef(b));
    b.setAttribute('data-rold-id', aid);
    press(b);
    let changed = false;
    for (let i = 0; i < 12; i++) {
      await sleep(150);
      const now = monthsOnScreen();
      if (now.length && now.join(',') !== seen.join(',')) { changed = true; break; }
    }
    if (!changed) return { ok: false, arrow: aid, error: 'The calendar month did not visibly change after clicking its arrow; check the calendar before continuing.' };
  }
  return { ok: false, error: `Stepped the calendar ${steps} months without reaching ${iso}.` };
}

export function pressKeyEl(id, key) {
  const sr = (e) => { if (!e || e.shadowRoot) return e ? e.shadowRoot : null; try { return globalThis.chrome?.dom?.openOrClosedShadowRoot?.(e) || e.openOrClosedShadowRoot?.() || null; } catch { return null; } };
  let el;
  if (id == null) {
    el = document.activeElement || document.body;
    while (sr(el)?.activeElement) el = sr(el).activeElement;
  } else {
    const ref = window.__rold?.els.get(String(id));
    el = ref && ref.deref();
    if (!el || !el.isConnected) el = document.querySelector(`[data-rold-id="${id}"]`);
  }
  if (!el) return { ok: false, error: 'Element not found. Call get_page_elements again.' };
  if (id != null) { el.scrollIntoView({ block: 'center' }); el.focus?.(); }
  const codes = { Enter: 13, Escape: 27, Tab: 9, Backspace: 8, Delete: 46, ' ': 32, ArrowUp: 38, ArrowDown: 40, ArrowLeft: 37, ArrowRight: 39, PageUp: 33, PageDown: 34, Home: 36, End: 35 };
  const opts = { key, code: key === ' ' ? 'Space' : key, keyCode: codes[key] || 0, which: codes[key] || 0, bubbles: true, cancelable: true, composed: true };
  const notCancelled = el.dispatchEvent(new KeyboardEvent('keydown', opts));
  if (key === 'Enter' || key === ' ') el.dispatchEvent(new KeyboardEvent('keypress', opts));
  el.dispatchEvent(new KeyboardEvent('keyup', opts));
  if (notCancelled && el.tagName === 'INPUT' && el.type === 'range' && /^(Arrow|Home|End|Page)/.test(key)) {
    // Synthetic keys don't move a slider, so do what the browser would.
    const before = el.value;
    if (key === 'Home' || key === 'End') Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, key === 'Home' ? el.min || 0 : el.max || 100);
    else for (let i = 0; i < (/^Page/.test(key) ? 10 : 1); i++) (/Up|Right/.test(key) ? el.stepUp() : el.stepDown());
    if (el.value !== before) { el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true })); }
    return { ok: true, value: el.value };
  }
  if (notCancelled) {
    const form = el.form || el.closest?.('form');
    if (key === 'Enter' && form && el.tagName === 'INPUT') form.requestSubmit ? form.requestSubmit() : form.submit();
    else if (key === 'Enter' && /^(A|BUTTON|SUMMARY)$/.test(el.tagName)) el.click();
    else if (key === 'Escape' && el.closest?.('dialog[open]')) el.closest('dialog[open]').close?.();
    else if (['PageDown', 'PageUp', 'Home', 'End', ' '].includes(key) && !el.isContentEditable && !/INPUT|TEXTAREA|SELECT/.test(el.tagName)) {
      const h = innerHeight * 0.85;
      if (key === 'Home') scrollTo(0, 0);
      else if (key === 'End') scrollTo(0, document.documentElement.scrollHeight);
      else scrollBy(0, key === 'PageUp' ? -h : h);
    }
  }
  return { ok: true };
}

// Scrolls the page, or one scrollable element (a list, a side panel) by its id.
export function scrollEl(direction, id) {
  let target = null;
  if (id != null) {
    const ref = window.__rold?.els.get(String(id));
    let el = ref && ref.deref();
    if (!el || !el.isConnected) el = document.querySelector(`[data-rold-id="${id}"]`);
    // The element itself may not scroll: use its nearest scrollable ancestor.
    for (let e = el; e && e !== document.body; e = e.parentElement || e.getRootNode().host) {
      const st = getComputedStyle(e);
      if (/(auto|scroll)/.test(st.overflowY) && e.scrollHeight > e.clientHeight + 4) { target = e; break; }
    }
  }
  const box = target || document.scrollingElement || document.documentElement;
  const amount = Math.round((target ? target.clientHeight : innerHeight) * 0.85);
  if (direction === 'top') box.scrollTo(0, 0);
  else if (direction === 'bottom') box.scrollTo(0, box.scrollHeight);
  else box.scrollBy(0, direction === 'up' ? -amount : amount);
  return { y: Math.round(box.scrollTop), max: Math.max(0, box.scrollHeight - box.clientHeight), element: !!target };
}

// Runs model-written code in the page's own JavaScript world (MAIN). Serializes the result.
export async function runInPage(src) {
  const ser = (v, depth = 0) => {
    if (v === undefined) return 'undefined';
    if (typeof v === 'string') return v;
    if (v instanceof Element) return v.outerHTML.slice(0, 3000);
    if (v instanceof NodeList || v instanceof HTMLCollection) v = [...v].map((n) => (n instanceof Element ? (n.innerText || n.textContent || '').trim().slice(0, 300) : String(n)));
    try { return JSON.stringify(v, (k, x) => (x instanceof Element ? `<${x.tagName.toLowerCase()}> ${(x.innerText || '').trim().slice(0, 200)}` : x), 1); } catch { return String(v); }
  };
  try {
    const fn = new Function(`return (async () => {\n${src}\n})()`);
    return { ok: true, value: ser(await fn()) };
  } catch (e) {
    const msg = String(e && e.message || e);
    return { ok: false, error: msg, blocked: e instanceof EvalError || /unsafe-eval|Content Security Policy|TrustedScript|Trusted Type/i.test(msg) };
  }
}

// Draws numbered boxes over the controls listed by the last snapshotPage (same ids), for a
// labeled screenshot; drawMarks(false) removes them. Skips hidden, offscreen and covered elements.
export function drawMarks(on, prefix = '') {
  const sr = (e) => { if (!e || e.shadowRoot) return e ? e.shadowRoot : null; try { return globalThis.chrome?.dom?.openOrClosedShadowRoot?.(e) || e.openOrClosedShadowRoot?.() || null; } catch { return null; } };
  const old = document.getElementById('__rold_marks');
  if (old) old.remove();
  const S = window.__rold;
  if (!on || !S) return [];
  const W = innerWidth, H = innerHeight;
  const colors = ['#d7263d', '#1b998b', '#3a56d4', '#e07a00', '#8e3bc8', '#0a7a3e', '#b0306f', '#6b5b00'];
  const layer = document.createElement('div');
  layer.id = '__rold_marks';
  layer.style.cssText = 'position:fixed;inset:0;pointer-events:none;z-index:2147483647;contain:layout;';
  const shown = [];
  for (const [id, ref] of S.els) {
    const el = ref.deref();
    if (!el || !el.isConnected) continue;
    const r = el.getBoundingClientRect();
    if (r.width < 3 || r.height < 3 || r.bottom < 0 || r.right < 0 || r.top > H || r.left > W) continue;
    if (el.checkVisibility && !el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })) continue;
    const cx = Math.min(W - 1, Math.max(0, r.left + r.width / 2)), cy = Math.min(H - 1, Math.max(0, r.top + r.height / 2));
    let top = document.elementFromPoint(cx, cy);
    while (sr(top)) { const inner = sr(top).elementFromPoint(cx, cy); if (!inner || inner === top) break; top = inner; }
    if (top && top !== el && !el.contains(top) && !top.contains(el) && !(el.labels && [...el.labels].some((l) => l.contains(top)))) continue;
    const c = colors[shown.length % colors.length];
    const b = document.createElement('div');
    b.style.cssText = `position:fixed;left:${r.left}px;top:${r.top}px;width:${r.width}px;height:${r.height}px;outline:2px solid ${c};outline-offset:-1px;box-sizing:border-box;`;
    const t = document.createElement('span');
    t.textContent = prefix + id;
    t.style.cssText = `position:absolute;left:-1px;${r.top > 15 ? 'top:-15px' : 'top:0'};background:${c};color:#fff;font:bold 11px/14px Arial,sans-serif;padding:0 3px;border-radius:2px;white-space:nowrap;`;
    b.append(t);
    layer.append(b);
    shown.push(id);
    if (shown.length >= 150) break;
  }
  document.documentElement.append(layer);
  return shown;
}
// Guide mode: scrolls an element into view and rings it with a pulsing outline and a short
// label, so the user can see where to click. It follows the element as the page scrolls.
// Without `follow` it goes away when the user clicks anywhere, after two minutes, or at the next
// pointToEl. With `follow` (a token) it waits for the user to do the step: click the element, or
// fill the field and move on. Then it tells Rold (a runtime message carrying the token) and goes.
// Returns what it pointed at, or { error }.
export function pointToEl(id, label, follow) {
  const prev = window.__roldPoint;
  if (prev) prev.stop();
  const ref = window.__rold?.els.get(String(id));
  let el = ref && ref.deref();
  if (!el || !el.isConnected) el = document.querySelector(`[data-rold-id="${id}"]`);
  if (!el) return { error: `Element ${id} is gone. Call get_page_elements again.` };
  el.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'smooth' });

  const host = document.createElement('div');
  host.setAttribute('data-rold-point', '');
  host.style.cssText = 'position:fixed;inset:0;pointer-events:none;z-index:2147483647;';
  const root = host.attachShadow({ mode: 'closed' });
  const style = document.createElement('style');
  style.textContent = `
    .ring{position:fixed;border:3px solid #7c6cf0;border-radius:8px;box-shadow:0 0 0 4px rgba(124,108,240,.25);animation:p 1.4s ease-in-out infinite;transition:all .12s}
    .tag{position:fixed;max-width:280px;background:#7c6cf0;color:#fff;font:600 13px/1.35 system-ui,-apple-system,Segoe UI,Roboto,Arial,sans-serif;padding:6px 10px;border-radius:8px;box-shadow:0 4px 14px rgba(0,0,0,.25);white-space:normal}
    @keyframes p{0%,100%{box-shadow:0 0 0 4px rgba(124,108,240,.25)}50%{box-shadow:0 0 0 10px rgba(124,108,240,.08)}}
    @media (prefers-reduced-motion:reduce){.ring{animation:none}}`;
  const ring = document.createElement('div');
  ring.className = 'ring';
  root.append(style, ring);
  let tag = null;
  if (label) {
    tag = document.createElement('div');
    tag.className = 'tag';
    tag.textContent = String(label).slice(0, 140);
    root.append(tag);
  }
  document.documentElement.append(host);

  // Never a field's value: it could be something the user typed (or a password).
  const editable = el.isContentEditable;
  const field = editable || el.matches('textarea, select, input:not([type=button]):not([type=submit]):not([type=reset]):not([type=image]):not([type=checkbox]):not([type=radio])');
  let labelText = '';
  if (el.labels?.length) {
    const c = el.labels[0].cloneNode(true);
    c.querySelectorAll('select, textarea, option, button, input').forEach((n) => n.remove());
    labelText = c.textContent;
  }
  const name = (el.getAttribute('aria-label') || labelText || (field ? '' : el.innerText) || el.placeholder || el.title || el.value && !field && el.value || el.tagName.toLowerCase())
    .replace(/\s+/g, ' ').trim().slice(0, 60);
  const inside = (e) => e.composedPath().includes(el);

  let raf = 0;
  const place = () => {
    if (!el.isConnected) return stop();
    const r = el.getBoundingClientRect();
    const pad = 4;
    Object.assign(ring.style, { left: `${r.left - pad}px`, top: `${r.top - pad}px`, width: `${r.width + pad * 2}px`, height: `${r.height + pad * 2}px` });
    if (tag) {
      const below = r.bottom + 10 + tag.offsetHeight < innerHeight;
      tag.style.left = `${Math.max(8, Math.min(r.left, innerWidth - tag.offsetWidth - 8))}px`;
      tag.style.top = `${below ? r.bottom + 10 : Math.max(8, r.top - tag.offsetHeight - 10)}px`;
    }
    raf = requestAnimationFrame(place);
  };
  let dirty = false;
  const done = (how) => {
    stop();
    try { chrome.runtime.sendMessage({ type: 'rold-guide', token: follow, how, name }); } catch {}
  };
  const onClick = (e) => { if (inside(e)) done('clicked'); };
  const onChange = (e) => { if (inside(e)) done(el.tagName === 'SELECT' ? 'chose an option in' : 'filled in'); };
  const onInput = (e) => { if (inside(e)) dirty = true; };
  const onBlur = (e) => { if (dirty && inside(e)) done('filled in'); };
  let timer = 0;
  const stop = () => {
    cancelAnimationFrame(raf);
    clearTimeout(timer);
    removeEventListener('pointerdown', stop, true);
    removeEventListener('click', onClick, true);
    removeEventListener('change', onChange, true);
    removeEventListener('input', onInput, true);
    removeEventListener('focusout', onBlur, true);
    host.remove();
    if (window.__roldPoint?.stop === stop) window.__roldPoint = null;
  };
  if (follow) {
    timer = setTimeout(stop, 600000);
    if (!field) addEventListener('click', onClick, true);
    else if (editable) { addEventListener('input', onInput, true); addEventListener('focusout', onBlur, true); }
    else addEventListener('change', onChange, true);
  } else {
    timer = setTimeout(stop, 120000);
    addEventListener('pointerdown', stop, true);
  }
  window.__roldPoint = { stop };
  place();
  return { ok: true, name, field };
}

// Removes the highlight pointToEl drew, if any.
export function clearPoint() {
  window.__roldPoint?.stop();
  return true;
}

// Reads a long list or table whose page keeps only the rows on screen (virtual scrolling, or
// rows that load as you scroll): scrolls its box from top to bottom collecting rows as they
// appear, then scrolls back to where the user was. Read only.
export async function collectList(selector, maxRows) {
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const ROW = 'tr, [role="row"], [role="listitem"], [role="option"], [role="treeitem"], [role="article"], li, article';
  const scrolls = (e) => {
    if (!e || e.clientHeight < 80 || e.scrollHeight <= e.clientHeight + 40) return false;
    return /(auto|scroll|overlay)/.test(getComputedStyle(e).overflowY);
  };
  let box = null;
  if (selector) {
    try { box = document.querySelector(selector); } catch {}
    if (!box) return { error: `Nothing matches the selector ${selector}.` };
  }
  let scroller = null;
  if (box) {
    for (let p = box; p && !scroller; p = p.parentElement) if (scrolls(p)) scroller = p;
  }
  if (!scroller) {
    // The scrolling box that holds the most rows, if any; else the page itself.
    let best = 0;
    const all = (box || document.body).querySelectorAll('*');
    for (let i = 0; i < all.length && i < 30000; i++) {
      const e = all[i];
      if (!scrolls(e)) continue;
      const n = e.querySelectorAll(ROW).length;
      if (n > best) { best = n; scroller = e; }
    }
    if (best < 3) scroller = null;
  }
  // On a plain page (no selector, nothing that scrolls) the data is the longest table: reading every
  // list item would mix in the menus, language lists and references around it (1,075 "rows" for
  // a 250-row table, with the table's own rows cut off at the end).
  let table = null;
  if (!box && !scroller) {
    for (const t of document.querySelectorAll('table')) {
      if (!t.closest('nav, footer, aside, [role="navigation"]') && (!table || t.rows.length > table.rows.length)) table = t;
    }
    if (table && table.rows.length < 15) table = null;
  }
  const sc = scroller || document.scrollingElement || document.documentElement;
  // Rows are collected inside the selector's box, else inside the scrolling box (or the table, or the whole page).
  const from = box || table || (scroller ? sc : document.body);
  const gridEl = from.closest('[aria-rowcount]') || from.querySelector('[aria-rowcount]');
  const total = gridEl ? Number(gridEl.getAttribute('aria-rowcount')) || null : null;
  const start = sc.scrollTop;
  const seen = new Set();
  const rows = [];
  const grab = () => {
    for (const r of from.querySelectorAll(ROW)) {
      if (r.querySelector(ROW)) continue; // the innermost rows only
      // A table row's cells are tab-separated in innerText, which ran them together ("Malta 588,254
      // 0.007%"): join the cells with | as the result promises.
      const t = (r.cells?.length > 1 ? [...r.cells].map((c) => (c.innerText || c.textContent || '').replace(/\s+/g, ' ').trim()).join(' | ') : (r.innerText || r.textContent || '').replace(/[ \t]+/g, ' ').replace(/\s*\n\s*/g, ' | ')).trim();
      if (!t) continue;
      const key = (r.getAttribute('aria-rowindex') || '') + '|' + t;
      if (seen.has(key)) continue;
      seen.add(key);
      rows.push(t.slice(0, 600));
    }
  };
  // A table in the page (selector, no scrolling box of its own) ends at its bottom edge, not the
  // page's: no need to scroll through the rest of a long article.
  const atEnd = () => sc.scrollTop + sc.clientHeight >= sc.scrollHeight - 4 || (!!(box || table) && !scroller && (box || table).getBoundingClientRect().bottom <= innerHeight);
  sc.scrollTop = 0;
  await sleep(300);
  grab();
  let ended = false;
  const t0 = Date.now();
  while (rows.length < maxRows && Date.now() - t0 < 30000) {
    const before = sc.scrollTop;
    sc.scrollTop = before + Math.max(150, Math.round(sc.clientHeight * 0.8));
    await sleep(250);
    grab();
    if (sc.scrollTop <= before || atEnd()) {
      // At the bottom: give rows that load on demand a moment to arrive.
      const h = sc.scrollHeight;
      await sleep(900);
      grab();
      if (sc.scrollHeight <= h && atEnd()) { ended = true; break; }
    }
  }
  sc.scrollTop = start;
  return { rows: rows.slice(0, maxRows), total, ended, page: !scroller, table: !!table, title: document.title, url: location.href };
}
