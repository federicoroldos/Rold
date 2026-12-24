// Serves the test pages. PDFs are built here: a text PDF (served at test.pdf, and at
// /download?id=7, with no .pdf in its address) and a scanned one (scan.pdf, a JPEG of a page
// with no text layer) whose image the runner draws in the browser and hands over.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const FIXTURES = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures');
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.pdf': 'application/pdf' };

// A minimal PDF from objects that are strings or [dictString, streamBuffer].
function buildPdf(objects, rootId, infoId) {
  const parts = [Buffer.from('%PDF-1.4\n%\xE2\xE3\xCF\xD3\n', 'latin1')];
  let size = parts[0].length;
  const offsets = [];
  objects.forEach((o, i) => {
    offsets.push(size);
    const chunk = Array.isArray(o)
      ? Buffer.concat([Buffer.from(`${i + 1} 0 obj\n${o[0]}\nstream\n`, 'latin1'), o[1], Buffer.from('\nendstream\nendobj\n', 'latin1')])
      : Buffer.from(`${i + 1} 0 obj\n${o}\nendobj\n`, 'latin1');
    parts.push(chunk);
    size += chunk.length;
  });
  const xref = `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.map((n) => `${String(n).padStart(10, '0')} 00000 n \n`).join('')}`
    + `trailer\n<< /Size ${objects.length + 1} /Root ${rootId} 0 R${infoId ? ` /Info ${infoId} 0 R` : ''} >>\nstartxref\n${size}\n%%EOF\n`;
  parts.push(Buffer.from(xref, 'latin1'));
  return Buffer.concat(parts);
}

// Text PDF: one page per array of lines.
export function textPdf(pages, title) {
  const n = pages.length;
  // 1 catalog, 2 pages, 3 font, 4 info, then a content + page pair per page.
  const objs = ['<< /Type /Catalog /Pages 2 0 R >>', '', '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>', `<< /Title (${title}) >>`];
  const kids = [];
  pages.forEach((lines) => {
    const ops = Buffer.from(lines.map((l, i) => `BT /F1 12 Tf 72 ${740 - i * 18} Td (${l}) Tj ET`).join('\n'), 'latin1');
    objs.push([`<< /Length ${ops.length} >>`, ops]);
    objs.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R >> >> /Contents ${objs.length} 0 R >>`);
    kids.push(objs.length);
  });
  objs[1] = `<< /Type /Pages /Kids [${kids.map((k) => `${k} 0 R`).join(' ')}] /Count ${n} >>`;
  return buildPdf(objs, 1, 4);
}

// Scanned PDF: one page that is only a JPEG.
export function imagePdf(jpeg, width, height) {
  const draw = Buffer.from('q 612 0 0 792 0 0 cm /Im0 Do Q', 'latin1');
  return buildPdf([
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /XObject << /Im0 4 0 R >> >> /Contents 5 0 R >>',
    [`<< /Type /XObject /Subtype /Image /Width ${width} /Height ${height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${jpeg.length} >>`, jpeg],
    [`<< /Length ${draw.length} >>`, draw],
  ], 1);
}

const INVOICE = textPdf([
  ['Factura 0042', 'Cliente: Panaderia La Espiga', 'Vencimiento: 15/12/2026'],
  ['Detalle', 'Harina 000 x 50 kg', 'Total a pagar: $ 184.500', 'Condicion: cuenta corriente 30 dias'],
], 'Factura 0042 - ACME');

export function startServer(port = 5901) {
  let scan = null;
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://x');
    const send = (body, type) => { res.writeHead(200, { 'content-type': type, 'cache-control': 'no-store' }); res.end(body); };
    if (url.pathname === '/test.pdf' || url.pathname === '/download') return send(INVOICE, TYPES['.pdf']);
    if (url.pathname === '/scan.pdf') return scan ? send(scan, TYPES['.pdf']) : (res.writeHead(404), res.end());
    const file = path.join(FIXTURES, path.normalize(decodeURIComponent(url.pathname)).replace(/^([/\\])+/, ''));
    if (!file.startsWith(FIXTURES + path.sep)) { res.writeHead(403); return res.end(); }
    fs.readFile(file, (err, data) => {
      if (err) { res.writeHead(404); return res.end('not found'); }
      send(data, TYPES[path.extname(file)] || 'application/octet-stream');
    });
  });
  return new Promise((resolve) => server.listen(port, '127.0.0.1', () => resolve({ // only this computer
    port,
    setScan: (jpeg, w, h) => { scan = imagePdf(jpeg, w, h); },
    close: () => new Promise((r) => server.close(r)),
  })));
}

// node server.mjs: just serve the pages, to look at them in a browser.
if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  const s = await startServer(Number(process.env.PORT) || 5901);
  console.log(`Fixtures at http://127.0.0.1:${s.port}/`);
}
