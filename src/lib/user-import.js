'use strict';
/** Foydalanuvchilarni Excel (.xlsx) yoki CSV fayldan o'qish va tekshirish */
const fs = require('fs');
const ExcelJS = require('exceljs');

const MAX_ROWS = 500;
const USERNAME_RE = /^[A-Za-z0-9._-]{3,40}$/;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** Shablondagi ustunlar: [kalit, sarlavha, ixtiyoriy sinonimlar] */
const COLUMNS = [
  ['full_name', 'F.I.Sh.', ['fish', 'f.i.sh', 'f.i.o', 'fio', 'ism', 'ism familiya', 'full name', 'ф.и.о', 'фио']],
  ['username', 'Login', ['login', 'username', 'логин']],
  ['position', 'Lavozimi', ['lavozim', 'lavozimi', 'position', 'должность']],
  ['degree', 'Ilmiy darajasi va unvoni', ['ilmiy daraja', 'ilmiy darajasi', 'daraja', 'degree']],
  ['rate', 'Stavka', ['stavka', 'rate', 'ставка']],
  ['phone', 'Telefon', ['telefon', 'tel', 'phone', 'телефон']],
  ['email', 'E-pochta', ['e-pochta', 'email', 'e-mail', 'pochta', 'почта']],
];

const norm = (s) => String(s ?? '').toLowerCase().replace(/[*’'‘`ʻʼ]/g, '').replace(/\s+/g, ' ').trim();

/** Kirill → lotin (login yaratish uchun) */
const CYR = { а: 'a', б: 'b', в: 'v', г: 'g', д: 'd', е: 'e', ё: 'yo', ж: 'j', з: 'z', и: 'i', й: 'y', к: 'k', л: 'l', м: 'm', н: 'n', о: 'o', п: 'p', р: 'r', с: 's', т: 't', у: 'u', ф: 'f', х: 'x', ц: 's', ч: 'ch', ш: 'sh', щ: 'sh', ъ: '', ы: 'i', ь: '', э: 'e', ю: 'yu', я: 'ya', ў: 'o', қ: 'q', ғ: 'g', ҳ: 'h' };
function latin(s) {
  return String(s).toLowerCase().split('').map((c) => (CYR[c] !== undefined ? CYR[c] : c)).join('')
    .replace(/[’'‘`ʻʼ]/g, '').normalize('NFKD').replace(/[^a-z0-9]/g, '');
}

/** «Rahimov Sardor Bahodirovich» → «rahimov.s» (band bo'lsa — rahimov.s2, …) */
function makeUsername(fullName, taken) {
  const parts = String(fullName).split(/\s+/).filter(Boolean);
  let base = latin(parts[0] || 'user').slice(0, 30) || 'user';
  if (parts[1]) base += `.${latin(parts[1]).slice(0, 1)}`;
  if (base.length < 3) base = `${base}user`.slice(0, 6);
  let name = base;
  for (let i = 2; taken.has(name.toLowerCase()); i++) name = `${base}${i}`;
  taken.add(name.toLowerCase());
  return name;
}

function cellText(v) {
  if (v === null || v === undefined) return '';
  if (typeof v === 'object') {
    if (v.text !== undefined) return String(v.text);
    if (v.richText) return v.richText.map((r) => r.text).join('');
    if (v.result !== undefined) return String(v.result);
    if (v.hyperlink) return String(v.text || v.hyperlink).replace(/^mailto:/, '');
    if (v instanceof Date) return v.toISOString().slice(0, 10);
  }
  return String(v);
}

function parseCsv(text) {
  const sep = (text.split('\n')[0].match(/;/g) || []).length > (text.split('\n')[0].match(/,/g) || []).length ? ';' : ',';
  const rows = [];
  let row = [];
  let cur = '';
  let q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === '"' && text[i + 1] === '"') { cur += '"'; i++; } else if (c === '"') q = false; else cur += c;
    } else if (c === '"') q = true;
    else if (c === sep) { row.push(cur); cur = ''; } else if (c === '\n') { row.push(cur); rows.push(row); row = []; cur = ''; } else if (c !== '\r') cur += c;
  }
  if (cur || row.length) { row.push(cur); rows.push(row); }
  return rows;
}

/** Fayldan qatorlarni o'qiydi: [[...katakchalar]] */
async function readTable(filePath, ext) {
  if (ext === 'csv') {
    const text = fs.readFileSync(filePath, 'utf8').replace(/^﻿/, '');
    return parseCsv(text);
  }
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.readFile(filePath);
  const ws = wb.worksheets[0];
  if (!ws) return [];
  const rows = [];
  ws.eachRow({ includeEmpty: false }, (r) => {
    if (rows.length > MAX_ROWS + 5) return;
    const vals = [];
    for (let i = 1; i <= Math.min(r.cellCount, 20); i++) vals.push(cellText(r.getCell(i).value));
    rows.push(vals);
  });
  return rows;
}

/**
 * Jadvalni tekshiradi. existing — bazadagi loginlar (kichik harfda) to'plami.
 * Natija: { rows: [{n, data, errors, autoLogin}], headerError }
 */
function validate(table, existing) {
  // Sarlavha qatorini topish (birinchi 5 qatordan F.I.Sh. ustuni bor qator)
  let hi = -1;
  let map = null;
  for (let i = 0; i < Math.min(5, table.length); i++) {
    const m = {};
    table[i].forEach((h, j) => {
      const n = norm(h);
      for (const [key, label, syn] of COLUMNS) if (n && (n === norm(label) || syn.includes(n)) && m[key] === undefined) m[key] = j;
    });
    if (m.full_name !== undefined) { hi = i; map = m; break; }
  }
  if (hi < 0) return { rows: [], headerError: 'Faylda «F.I.Sh.» ustuni topilmadi. Shablondan foydalaning.' };
  const body = table.slice(hi + 1).filter((r) => r.some((c) => String(c).trim()));
  if (!body.length) return { rows: [], headerError: 'Faylda foydalanuvchilar yo‘q.' };
  if (body.length > MAX_ROWS) return { rows: [], headerError: `Bir martada ko‘pi bilan ${MAX_ROWS} ta foydalanuvchi qo‘shish mumkin.` };

  const taken = new Set(existing);
  const inFile = new Set();
  const rows = body.map((r, idx) => {
    const get = (k) => (map[k] === undefined ? '' : String(r[map[k]] ?? '').replace(/\s+/g, ' ').trim());
    const d = {
      full_name: get('full_name').slice(0, 150), username: get('username'), position: get('position').slice(0, 100),
      degree: get('degree').slice(0, 150), phone: get('phone').slice(0, 30), email: get('email').slice(0, 150),
      rate: 1,
    };
    const errors = [];
    if (!d.full_name) errors.push('F.I.Sh. bo‘sh');
    else if (d.full_name.split(' ').length < 2) errors.push('F.I.Sh. to‘liq emas');
    const rateRaw = get('rate').replace(',', '.');
    if (rateRaw) {
      const n = Number(rateRaw);
      if (!(n >= 0.1 && n <= 2)) errors.push('Stavka 0,1–2 oralig‘ida bo‘lsin'); else d.rate = Math.round(n * 100) / 100;
    }
    if (d.email && !EMAIL_RE.test(d.email)) errors.push('E-pochta noto‘g‘ri');
    let autoLogin = false;
    if (d.username) {
      if (!USERNAME_RE.test(d.username)) errors.push('Login faqat lotin harflari, raqam va . _ - (3–40 belgi)');
      else if (taken.has(d.username.toLowerCase()) && !inFile.has(d.username.toLowerCase())) errors.push('Login tizimda band');
      else if (inFile.has(d.username.toLowerCase())) errors.push('Login faylda takrorlangan');
      else { taken.add(d.username.toLowerCase()); inFile.add(d.username.toLowerCase()); }
    } else if (d.full_name) {
      d.username = makeUsername(d.full_name, taken);
      inFile.add(d.username.toLowerCase());
      autoLogin = true;
    }
    return { n: hi + idx + 2, data: d, errors, autoLogin };
  });
  return { rows, headerError: null };
}

/** Bo'sh shablon (namuna qatori bilan) */
async function template() {
  const wb = new ExcelJS.Workbook();
  wb.creator = 'Kafedra elektron kutubxonasi';
  const ws = wb.addWorksheet('Foydalanuvchilar', { views: [{ state: 'frozen', ySplit: 1 }] });
  ws.columns = COLUMNS.map(([key, label]) => ({ header: key === 'full_name' ? `${label} *` : label, key, width: key === 'full_name' ? 38 : key === 'degree' ? 32 : 18 }));
  ws.getRow(1).font = { bold: true, color: { argb: 'FFFFFFFF' } };
  ws.getRow(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF10294D' } };
  ws.getRow(1).height = 22;
  ws.addRow({ full_name: 'Rahimov Sardor Bahodirovich', username: '', position: 'Dotsent', degree: 'PhD, dotsent', rate: 1, phone: '+998 90 123 45 67', email: 's.rahimov@example.uz' });
  ws.addRow({ full_name: 'Karimova Dilnoza Alisherovna', username: 'd.karimova', position: 'Katta o‘qituvchi', degree: '', rate: 0.5, phone: '', email: '' });
  ws.getRow(2).font = { color: { argb: 'FF7A8796' }, italic: true };
  ws.getRow(3).font = { color: { argb: 'FF7A8796' }, italic: true };
  const notes = wb.addWorksheet('Yo‘riqnoma');
  notes.getColumn(1).width = 100;
  [
    'Foydalanuvchilarni ommaviy qo‘shish uchun shablon',
    '',
    '1. «Foydalanuvchilar» varag‘ida har bir qatorga bitta xodimni yozing. Namuna qatorlarini o‘chiring.',
    '2. Faqat «F.I.Sh.» majburiy. «Login» bo‘sh qolsa, familiya va ism bosh harfidan avtomatik yaratiladi (masalan: rahimov.s).',
    '3. Stavka: 0,25 / 0,5 / 1 / 1,5 kabi. Bo‘sh qolsa — 1.',
    '4. Har bir xodimga kuchli vaqtinchalik parol avtomatik beriladi. Import tugagach, kirish varaqalarini chop etib tarqating.',
    '5. Xodim birinchi kirishda parolni o‘zi almashtiradi.',
  ].forEach((t, i) => { notes.getCell(i + 1, 1).value = t; if (i === 0) notes.getCell(1, 1).font = { bold: true, size: 13 }; });
  return wb.xlsx.writeBuffer();
}

module.exports = { readTable, validate, template, makeUsername, MAX_ROWS };
