'use strict';
// Minimal dependency-free PDF writer for statements, receipts and partner statements.
// Uses the standard Type1 fonts (WinAnsi); non-Latin characters are transliterated to '?'.

function esc(s) {
  return String(s ?? '').replace(/[^\x20-\x7E]/g, '?').replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)');
}

class PdfDoc {
  constructor({ title = 'Document', header = '', footer = '' } = {}) {
    this.title = title; this.header = header; this.footer = footer;
    this.pages = []; this.newPage();
  }
  newPage() { this.ops = []; this.pages.push(this.ops); this.y = 790; this._chrome(); }
  _chrome() {
    this.ops.push('0.06 0.11 0.23 rg 0 800 595 42 re f');
    this.ops.push(`BT /F2 14 Tf 1 1 1 rg 40 815 Td (${esc('ZeroSevenMarkets')}) Tj ET`);
    this.ops.push(`BT /F1 9 Tf 0.83 0.63 0.09 rg 400 815 Td (${esc(this.header)}) Tj ET`);
    this.ops.push(`BT /F1 7 Tf 0.4 0.4 0.4 rg 40 30 Td (${esc(this.footer)}) Tj ET`);
    this.ops.push(`BT /F1 7 Tf 0.4 0.4 0.4 rg 520 30 Td (${esc('Page ' + this.pages.length)}) Tj ET`);
    this.y = 770;
  }
  ensure(h) { if (this.y - h < 60) this.newPage(); }
  text(s, { size = 10, bold = false, mono = false, color = '0 0 0', x = 40, gap = 4 } = {}) {
    this.ensure(size + gap);
    const f = mono ? 'F3' : bold ? 'F2' : 'F1';
    this.ops.push(`BT /${f} ${size} Tf ${color} rg ${x} ${this.y} Td (${esc(s)}) Tj ET`);
    this.y -= size + gap;
    return this;
  }
  wrap(s, { size = 9, width = 95, ...o } = {}) {
    const words = String(s).split(/\s+/); let line = '';
    for (const w of words) { if ((line + ' ' + w).trim().length > width) { this.text(line, { size, ...o }); line = w; } else line = (line + ' ' + w).trim(); }
    if (line) this.text(line, { size, ...o });
    return this;
  }
  space(h = 8) { this.y -= h; return this; }
  rule() { this.ensure(6); this.ops.push(`0.8 0.8 0.8 RG 40 ${this.y + 4} m 555 ${this.y + 4} l S`); this.y -= 6; return this; }
  // cols: [{label, width(chars), align}], rows: arrays of strings
  table(cols, rows) {
    const fmt = (vals) => cols.map((c, i) => {
      const v = String(vals[i] ?? '');
      const cut = v.length > c.width ? v.slice(0, c.width - 1) + '~' : v;
      return c.align === 'right' ? cut.padStart(c.width) : cut.padEnd(c.width);
    }).join(' ');
    this.text(fmt(cols.map((c) => c.label)), { mono: true, size: 7.5, color: '0.06 0.11 0.23' });
    this.rule();
    for (const r of rows) this.text(fmt(r), { mono: true, size: 7.5, gap: 3 });
    return this;
  }
  build() {
    const objs = [];
    objs.push('<< /Type /Catalog /Pages 2 0 R >>');
    objs.push(null); // pages placeholder
    objs.push('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>');
    objs.push('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>');
    objs.push('<< /Type /Font /Subtype /Type1 /BaseFont /Courier /Encoding /WinAnsiEncoding >>');
    objs.push(`<< /Title (${esc(this.title)}) /Producer (ZeroSevenMarkets) >>`);
    const kids = [];
    for (const ops of this.pages) {
      const stream = ops.join('\n');
      objs.push(`<< /Length ${Buffer.byteLength(stream, 'latin1')} >>\nstream\n${stream}\nendstream`);
      const contentId = objs.length;
      objs.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents ${contentId} 0 R /Resources << /Font << /F1 3 0 R /F2 4 0 R /F3 5 0 R >> >> >>`);
      kids.push(`${objs.length} 0 R`);
    }
    objs[1] = `<< /Type /Pages /Kids [${kids.join(' ')}] /Count ${kids.length} >>`;
    let out = '%PDF-1.4\n';
    const offsets = [];
    objs.forEach((o, i) => { offsets.push(Buffer.byteLength(out, 'latin1')); out += `${i + 1} 0 obj\n${o}\nendobj\n`; });
    const xref = Buffer.byteLength(out, 'latin1');
    out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n` + offsets.map((o) => String(o).padStart(10, '0') + ' 00000 n \n').join('');
    out += `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R /Info 6 0 R >>\nstartxref\n${xref}\n%%EOF`;
    return Buffer.from(out, 'latin1');
  }
}

module.exports = { PdfDoc };
