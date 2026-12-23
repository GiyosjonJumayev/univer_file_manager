'use strict';
/**
 * PDFKit ustida kichik "jadval dvigateli":
 *  - colSpan / rowSpan (sarlavhalarda), 90° aylantirilgan matn
 *  - qatorlar balandligini matnga qarab hisoblash
 *  - sahifa tugaganda yangi sahifa ochish va sarlavhani takrorlash
 *  - bir katakda bir nechta paragraf va paragraf ichida qalin/kursiv qismlar
 */
const path = require('path');
const PDFDocument = require('pdfkit');

const FONT_DIR = path.join(__dirname, 'fonts');
const F = { R: 'R', B: 'B', I: 'I', BI: 'BI' };
const MM = 72 / 25.4;
const A4 = [595.28, 841.89];

function createDoc({ title, author, landscape = false, margins } = {}) {
  const m = margins || { top: 34, bottom: 34, left: 56, right: 34 };
  const doc = new PDFDocument({
    size: 'A4', layout: landscape ? 'landscape' : 'portrait', margins: m, bufferPages: true, autoFirstPage: true,
    info: { Title: title || '', Author: author || '', Creator: 'Kafedra elektron kutubxonasi' },
  });
  doc.registerFont(F.R, path.join(FONT_DIR, 'LiberationSerif-Regular.ttf'));
  doc.registerFont(F.B, path.join(FONT_DIR, 'LiberationSerif-Bold.ttf'));
  doc.registerFont(F.I, path.join(FONT_DIR, 'LiberationSerif-Italic.ttf'));
  doc.registerFont(F.BI, path.join(FONT_DIR, 'LiberationSerif-BoldItalic.ttf'));
  doc.font(F.R).fontSize(11);
  return doc;
}

function toBuffer(doc) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    doc.on('data', (c) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
    doc.end();
  });
}

/** Joriy sahifa o'lchami va chegaralari bilan yangi sahifa (landshaft saqlanadi) */
function newPageLike(doc) {
  const { width, height, margins } = doc.page;
  doc.addPage({ size: [width, height], margins: { ...margins } });
}

const fontOf = (bold, italic) => (bold && italic ? F.BI : bold ? F.B : italic ? F.I : F.R);

// --- Matn (paragraflar va qismlar) ---------------------------------------------------------

/** Katak mazmunini paragraflar ro'yxatiga keltiradi: [[{text,bold,italic}], ...] */
function paragraphsOf(cell) {
  if (cell == null) return [];
  if (typeof cell === 'string' || typeof cell === 'number') return [[{ text: String(cell) }]];
  if (cell.paras) return cell.paras.map((p) => (Array.isArray(p) ? p : [p]).map((r) => (typeof r === 'string' ? { text: r } : r)));
  if (cell.text === undefined || cell.text === null || cell.text === '') return [];
  return [[{ text: String(cell.text), bold: cell.bold, italic: cell.italic }]];
}

function measureParas(doc, paras, width, size, lineGap = 0.6) {
  let h = 0;
  for (const runs of paras) {
    const anyBold = runs.some((r) => r.bold);
    const anyItalic = runs.every((r) => r.italic);
    const text = runs.map((r) => r.text).join('');
    if (!text) continue;
    doc.font(fontOf(anyBold, anyItalic)).fontSize(size);
    h += doc.heightOfString(text, { width, lineGap });
  }
  return h;
}

function drawParas(doc, paras, x, y, width, size, align, lineGap = 0.6) {
  let cy = y;
  for (const runs of paras) {
    const text = runs.map((r) => r.text).join('');
    if (!text) continue;
    const anyBold = runs.some((r) => r.bold);
    const anyItalic = runs.every((r) => r.italic);
    const h = doc.font(fontOf(anyBold, anyItalic)).fontSize(size).heightOfString(text, { width, lineGap });
    runs.forEach((r, i) => {
      doc.font(fontOf(r.bold, r.italic)).fontSize(size);
      const last = i === runs.length - 1;
      const opts = { width, align, lineGap, continued: !last };
      if (i === 0) doc.text(r.text, x, cy, opts); else doc.text(r.text, opts);
    });
    cy += h;
  }
  return cy - y;
}

// --- Jadval ----------------------------------------------------------------------------------

/** Qatorlarni katakchalar joylashuviga aylantiradi (rowSpan bilan band ustunlarni hisobga olib). */
function layoutRows(rows, ncols) {
  const occupied = rows.map(() => new Array(ncols).fill(false));
  const placed = [];
  rows.forEach((row, r) => {
    let c = 0;
    for (const raw of row) {
      while (c < ncols && occupied[r][c]) c++;
      if (c >= ncols) break;
      const cell = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : { text: raw };
      if (cell.skip) { c++; continue; }
      const cs = Math.max(1, cell.colSpan || 1);
      const rs = Math.max(1, cell.rowSpan || 1);
      for (let rr = r; rr < Math.min(rows.length, r + rs); rr++) {
        for (let cc = c; cc < Math.min(ncols, c + cs); cc++) occupied[rr][cc] = true;
      }
      placed.push({ r, c, cs, rs, cell });
      c += cs;
    }
  });
  return placed;
}

function computeHeights(doc, placed, nrows, widths, o) {
  const heights = new Array(nrows).fill(o.minRowHeight || 0);
  const colX = (c) => widths.slice(0, c).reduce((a, b) => a + b, 0);
  const need = (p) => {
    const cell = p.cell;
    if (cell.height) return cell.height;
    const w = colX(p.c + p.cs) - colX(p.c) - 2 * o.padX;
    if (cell.rotate) return 0;
    return measureParas(doc, paragraphsOf(cell), w, cell.size || o.fontSize) + 2 * o.padY;
  };
  for (const p of placed.filter((x) => x.rs === 1)) heights[p.r] = Math.max(heights[p.r], need(p));
  for (const p of placed.filter((x) => x.rs > 1)) {
    const total = heights.slice(p.r, p.r + p.rs).reduce((a, b) => a + b, 0);
    const n = need(p);
    if (n > total) heights[p.r + p.rs - 1] += n - total;
  }
  return heights;
}

function drawCells(doc, placed, heights, widths, x0, y0, o, rowOffset = 0) {
  const colX = (c) => x0 + widths.slice(0, c).reduce((a, b) => a + b, 0);
  const rowY = (r) => y0 + heights.slice(0, r - rowOffset).reduce((a, b) => a + b, 0);
  for (const p of placed) {
    const cell = p.cell;
    const x = colX(p.c);
    const w = colX(p.c + p.cs) - x;
    const y = rowY(p.r);
    const h = heights.slice(p.r - rowOffset, p.r - rowOffset + p.rs).reduce((a, b) => a + b, 0);
    if (cell.fill) doc.save().rect(x, y, w, h).fill(cell.fill).restore();
    doc.save().lineWidth(o.lineWidth).strokeColor('#000').rect(x, y, w, h).stroke().restore();
    const paras = paragraphsOf(cell);
    if (!paras.length) continue;
    const size = cell.size || o.fontSize;
    if (cell.rotate) {
      // Pastdan yuqoriga o'qiladigan matn
      const tw = h - 2 * o.padY;
      const th = measureParas(doc, paras, tw, size);
      doc.save();
      doc.rotate(-90, { origin: [x, y + h] });
      const tx = x + o.padY;
      const ty = y + h + (w - th) / 2;
      drawParas(doc, paras, tx, ty, tw, size, 'center');
      doc.restore();
      continue;
    }
    const tw = w - 2 * o.padX;
    const th = measureParas(doc, paras, tw, size);
    const valign = cell.valign || o.valign;
    const ty = valign === 'top' ? y + o.padY : valign === 'bottom' ? y + h - o.padY - th : y + (h - th) / 2;
    drawParas(doc, paras, x + o.padX, ty, tw, size, cell.align || o.align);
  }
}

/**
 * Jadval chizish. header — sahifa almashganda takrorlanadigan qatorlar (rowSpan mumkin);
 * rows — tana qatorlari (faqat colSpan).
 */
function table(doc, { widths, header = [], rows = [], x, fontSize = 9, padX = 2.5, padY = 2.5, minRowHeight = 13,
  align = 'center', valign = 'middle', lineWidth = 0.5, repeatHeader = true, onNewPage } = {}) {
  const o = { fontSize, padX, padY, minRowHeight, align, valign, lineWidth };
  const ncols = widths.length;
  const x0 = x ?? doc.page.margins.left;
  const hp = layoutRows(header, ncols);
  const hh = header.length ? computeHeights(doc, hp, header.length, widths, o) : [];
  const headerH = hh.reduce((a, b) => a + b, 0);
  const bottom = () => doc.page.height - doc.page.margins.bottom;

  const drawHeader = () => {
    if (!header.length) return;
    const y = doc.y;
    drawCells(doc, hp, hh, widths, x0, y, o, 0);
    doc.y = y + headerH;
  };
  if (doc.y + headerH + 30 > bottom()) { newPageLike(doc); if (onNewPage) onNewPage(); }
  drawHeader();
  rows.forEach((row) => {
    const bp = layoutRows([row], ncols);
    const bh = computeHeights(doc, bp, 1, widths, o);
    if (doc.y + bh[0] > bottom()) {
      newPageLike(doc);
      if (onNewPage) onNewPage();
      if (repeatHeader) drawHeader();
    }
    const y = doc.y;
    drawCells(doc, bp, bh, widths, x0, y, o, 0);
    doc.y = y + bh[0];
  });
  doc.x = doc.page.margins.left;
  return doc.y;
}

// --- Matn yordamchilari --------------------------------------------------------------------------

function contentWidth(doc) {
  return doc.page.width - doc.page.margins.left - doc.page.margins.right;
}

function para(doc, text, { size = 11, bold = false, italic = false, align = 'left', x, width, gap = 0, lineGap = 1 } = {}) {
  doc.font(fontOf(bold, italic)).fontSize(size);
  doc.text(String(text ?? ''), x ?? doc.page.margins.left, doc.y, { width: width ?? contentWidth(doc), align, lineGap });
  if (gap) doc.y += gap;
}

function rich(doc, runs, { size = 11, align = 'left', x, width, gap = 0 } = {}) {
  const w = width ?? contentWidth(doc);
  const x0 = x ?? doc.page.margins.left;
  const y0 = doc.y;
  const h = drawParas(doc, [runs], x0, y0, w, size, align, 1);
  doc.y = y0 + h + gap;
  doc.x = doc.page.margins.left;
}

function hline(doc, { x, width, y, lineWidth = 0.7 } = {}) {
  const x0 = x ?? doc.page.margins.left;
  const yy = y ?? doc.y;
  doc.save().lineWidth(lineWidth).moveTo(x0, yy).lineTo(x0 + (width ?? contentWidth(doc)), yy).stroke().restore();
}

/** "Lavozim ______ ________ (F.I.Sh.)" — imzo qatori, ostida kichik izoh */
function signLine(doc, label, name, { labelWidth = 300, size = 11, bold = true, note = 'imzo', x } = {}) {
  const x0 = x ?? doc.page.margins.left;
  const y = doc.y;
  doc.font(bold ? F.B : F.R).fontSize(size);
  const lh = doc.heightOfString(label, { width: labelWidth });
  doc.text(label, x0, y, { width: labelWidth });
  const lineY = y + lh - 1;
  const sx = x0 + labelWidth + 8;
  hline(doc, { x: sx, width: 90, y: lineY });
  hline(doc, { x: sx + 104, width: 150, y: lineY });
  if (name) doc.font(F.R).fontSize(size).text(name, sx + 104, lineY - size - 1, { width: 150, align: 'center' });
  doc.font(F.R).fontSize(7.5).text(note, sx, lineY + 1.5, { width: 90, align: 'center' });
  doc.y = lineY + 12;
  doc.x = doc.page.margins.left;
}

function ensureSpace(doc, needed, onNewPage) {
  if (doc.y + needed > doc.page.height - doc.page.margins.bottom) {
    newPageLike(doc);
    if (onNewPage) onNewPage();
    return true;
  }
  return false;
}

/** Har bir sahifa pastiga hujjat nomi va sahifa raqami (bufferPages kerak) */
function footers(doc, text, { from = 0 } = {}) {
  const range = doc.bufferedPageRange();
  for (let i = range.start + from; i < range.start + range.count; i++) {
    doc.switchToPage(i);
    const { margins } = doc.page;
    const old = margins.bottom;
    margins.bottom = 0;
    doc.font(F.I).fontSize(7.5).fillColor('#666666');
    const y = doc.page.height - 22;
    doc.text(text, margins.left, y, { width: 400, lineBreak: false });
    doc.text(`${i + 1}-bet`, doc.page.width - margins.right - 60, y, { width: 60, align: 'right', lineBreak: false });
    doc.fillColor('#000000');
    margins.bottom = old;
  }
}

module.exports = { newPageLike, createDoc, toBuffer, table, para, rich, hline, signLine, ensureSpace, footers, contentWidth, F, MM, A4, fontOf };
