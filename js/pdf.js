// Reads the text of PDFs with Mozilla's pdf.js (lib/pdfjs, loaded on first use). Used for PDF
// tabs, PDFs embedded in a page and PDF links, since the browser's own PDF viewer can't be read
// by extensions.

import { flat } from './text.js';

const MAX_PAGES = 500;
const MAX_BYTES = 60 * 1024 * 1024;
const cache = new Map(); // url -> parsed PDF, the last few only

let lib = null;
function pdfjs() {
  if (!lib) {
    lib = import('../lib/pdfjs/pdf.min.mjs').then((m) => {
      m.GlobalWorkerOptions.workerSrc = chrome.runtime.getURL('lib/pdfjs/pdf.worker.min.mjs');
      return m;
    });
    lib.catch(() => { lib = null; });
  }
  return lib;
}

export const isPdfUrl = (u) => /\.pdf($|[?#])/i.test(String(u || '').split('#')[0]);

// One page's text, line by line: a new line where pdf.js marks one or the baseline moves.
function pageText(items) {
  let out = '';
  let lastY = null;
  let lastEnd = null;
  for (const it of items) {
    if (typeof it.str !== 'string') continue;
    const y = it.transform?.[5];
    const x = it.transform?.[4];
    const newLine = lastY != null && y != null && Math.abs(y - lastY) > 2;
    if (newLine && !out.endsWith('\n')) out += '\n';
    // A wide gap between two pieces on the same line is a table's column break: marking it with
    // " | " tells "16 | 5.16 | 25.1" (empty cells between) from a row of three plain numbers.
    else if (!newLine && lastEnd != null && x != null && it.str.trim() && out && !out.endsWith('\n') && x - lastEnd > Math.max(8, (it.height || 0) * 1.5)) out += ' | ';
    out += it.str;
    if (it.hasEOL) out += '\n';
    if (y != null) lastY = y;
    if (x != null && it.str.trim()) lastEnd = x + (it.width || 0);
  }
  return out.replace(/[ \t]+/g, ' ').replace(/ *\n */g, '\n').replace(/\n{3,}/g, '\n\n').trim();
}

// Parses a PDF from bytes, or fetches it (with the user's session, so PDFs behind a login work).
// Returns { url, title, numPages, pages: [text…], read, scanned }.
// A name with a % of its own ("100% cotton.pdf") can't be decoded: it is shown as it is.
function fileName(url) {
  const name = String(url || '').split(/[?#]/)[0].split('/').pop();
  try { return decodeURIComponent(name); } catch { return name; }
}

export async function loadPdf(url, { data, signal } = {}) {
  if (url && cache.has(url)) return cache.get(url);
  if (!data) {
    const res = await fetch(url, { credentials: 'include', signal });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    data = await res.arrayBuffer();
  }
  if (data.byteLength > MAX_BYTES) throw new Error(`the PDF is too big to read (${Math.round(data.byteLength / 1048576)} MB)`);
  const bytes = new Uint8Array(data);
  if (String.fromCharCode(...bytes.slice(0, 1024)).indexOf('%PDF') < 0) throw new Error('not a PDF');
  const { getDocument } = await pdfjs();
  const copy = bytes.slice(); // pdf.js takes over the buffer it parses; a scan needs it again to draw pages
  const task = getDocument({ data: bytes, isEvalSupported: false, disableFontFace: true, stopAtErrors: false });
  const doc = await task.promise.catch((e) => {
    task.destroy().catch(() => {});
    throw new Error(e?.name === 'PasswordException' ? 'the PDF is password-protected' : `the PDF could not be opened (${e?.message || e})`);
  });
  try {
    const meta = await doc.getMetadata().catch(() => null);
    const read = Math.min(doc.numPages, MAX_PAGES);
    const pages = [];
    for (let i = 1; i <= read; i++) {
      if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
      const page = await doc.getPage(i);
      pages.push(pageText((await page.getTextContent()).items));
      page.cleanup();
    }
    const chars = pages.reduce((n, p) => n + p.replace(/\s/g, '').length, 0);
    const pdf = {
      url,
      title: String(meta?.info?.Title || '').trim() || fileName(url) || 'PDF',
      numPages: doc.numPages,
      pages,
      read,
      scanned: chars < 30 * read, // little or no text layer: a scan or images of text
    };
    // Sparse pages can contain image-only content alongside a short text layer.
    if (pdf.scanned || pages.some((p) => p.replace(/\s/g, '').length < 150)) pdf.bytes = copy;
    if (url) {
      cache.set(url, pdf);
      while (cache.size > 6) cache.delete(cache.keys().next().value);
    }
    return pdf;
  } finally {
    task.destroy().catch(() => {});
  }
}

// "3", "2-5", "10-" → [first, last], 1-based and clamped.
function pageRange(spec, n) {
  const m = /^\s*(\d+)?\s*(?:(-)\s*(\d+)?)?\s*$/.exec(String(spec || ''));
  if (!spec || !m) return [1, n];
  const a = Math.max(1, Number(m[1] || 1));
  const b = m[2] ? (m[3] ? Number(m[3]) : n) : a;
  return [Math.min(a, n), Math.min(Math.max(a, b), n)];
}

// Sparse text can be only a caption on an otherwise image-based page.
export function pdfSparsePages(pdf, spec) {
  const [a, b] = pageRange(spec, pdf.read);
  return pdf.pages.slice(a - 1, b).some((p) => p.replace(/\s/g, '').length < 150);
}

// The PDF's text with page markers, up to maxLen characters.
export function pdfReading(pdf, maxLen, pages, canFind = true) {
  const head = `PDF: ${pdf.numPages} page${pdf.numPages === 1 ? '' : 's'}${pdf.read < pdf.numPages ? ` (the first ${pdf.read} were read)` : ''}.`;
  if (pdf.scanned) {
    return `${head}\n[This PDF has little or no text layer (likely scanned or made of images), so its text can't be extracted here. To see its pages as images, open it in a tab (open_tab with its address) and read_tab that tab, if you can see images.]\n\n${pdf.pages.join('\n').slice(0, 2000)}`;
  }
  const [a, b] = pageRange(pages, pdf.read);
  let out = '';
  let last = a - 1;
  for (let i = a; i <= b; i++) {
    const block = `\n\n--- Page ${i} ---\n${pdf.pages[i - 1] || '(no text)'}`;
    if (out.length + block.length > maxLen) {
      if (!out) { out = block.slice(0, maxLen); last = i; }
      break;
    }
    out += block;
    last = i;
  }
  const more = last < b
    ? `\n\n[Stopped after page ${last} of ${pdf.numPages} to keep this short. Pass pages="${last + 1}-" to read on${canFind ? ', or find= to search the whole PDF' : ''}.]`
    : '';
  return `${head}${a > 1 || b < pdf.read ? ` Showing pages ${a}-${b}.` : ''}${out}${more}`;
}

// Passages that mention a phrase (or all of its words), with their page numbers.
export function pdfFind(pdf, query) {
  const norm = flat;
  const q = norm(String(query).trim()).trim();
  const words = q.split(' ').filter((w) => w.length > 1);
  const scan = (fits) => {
    const out = [];
    pdf.pages.forEach((text, p) => {
      const lines = text.split('\n');
      let last = -9;
      lines.forEach((l, i) => {
        // A phrase can wrap onto the next line.
        if (!fits(norm(l)) && !fits(norm(l + ' ' + (lines[i + 1] || '')))) return;
        if (i - last < 3) return;
        last = i;
        out.push(`(page ${p + 1}) ${lines.slice(Math.max(0, i - 1), i + 2).join('\n').slice(0, 700)}`);
      });
    });
    return out;
  };
  let hits = scan((t) => t.includes(q));
  let byWords = false;
  if (!hits.length && words.length > 1) { hits = scan((t) => words.every((w) => t.includes(w))); byWords = hits.length > 0; }
  return { hits, byWords };
}

const toBase64 = async (blob) => {
  const buf = new Uint8Array(await blob.arrayBuffer());
  let bin = '';
  for (let i = 0; i < buf.length; i += 0x8000) bin += String.fromCharCode(...buf.subarray(i, i + 0x8000));
  return btoa(bin);
};

// Pages of a scanned PDF drawn as JPEG images, for models that can read images.
// Returns [{ page, mediaType, data, width, height }].
export async function pdfPageImages(pdf, spec, { max = 2, width = 1200 } = {}) {
  if (!pdf.bytes) throw new Error('the PDF has to be read again first');
  const [a, b] = pageRange(spec, pdf.numPages);
  const { getDocument } = await pdfjs();
  const task = getDocument({ data: pdf.bytes.slice(), isEvalSupported: false, disableFontFace: true, stopAtErrors: false });
  try {
    const doc = await task.promise;
    const out = [];
    for (let i = a; i <= Math.min(b, a + max - 1); i++) {
      const page = await doc.getPage(i);
      const base = page.getViewport({ scale: 1 });
      const viewport = page.getViewport({ scale: Math.min(3, width / base.width) });
      const w = Math.ceil(viewport.width), h = Math.ceil(viewport.height);
      const canvas = typeof document !== 'undefined' ? Object.assign(document.createElement('canvas'), { width: w, height: h }) : new OffscreenCanvas(w, h);
      const g = canvas.getContext('2d');
      g.fillStyle = '#fff';
      g.fillRect(0, 0, w, h);
      await page.render({ canvas, canvasContext: g, viewport }).promise;
      const blob = canvas.convertToBlob
        ? await canvas.convertToBlob({ type: 'image/jpeg', quality: 0.85 })
        : await new Promise((res) => canvas.toBlob(res, 'image/jpeg', 0.85));
      out.push({ page: i, mediaType: 'image/jpeg', data: await toBase64(blob), width: w, height: h });
      page.cleanup();
    }
    return out;
  } finally {
    task.destroy().catch(() => {});
  }
}
