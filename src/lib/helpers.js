'use strict';
const ICONS = require('./icons.json');
ICONS.building = '<path d="M4 21V5.5A1.5 1.5 0 0 1 5.5 4h7A1.5 1.5 0 0 1 14 5.5V21"/><path d="M14 10h4.5a1.5 1.5 0 0 1 1.5 1.5V21M2.5 21h19M8 8h2M8 12h2M8 16h2"/>';
ICONS.userplus = '<circle cx="10" cy="8" r="4"/><path d="M3 21c.8-4.2 3.6-6.5 7-6.5 1.5 0 2.9.4 4 1.2M18 14v6M15 17h6"/>';
ICONS.clock2 = ICONS.clock;

const UZ_MONTHS = ['', 'yanvar', 'fevral', 'mart', 'aprel', 'may', 'iyun', 'iyul', 'avgust', 'sentabr', 'oktabr',
  'noyabr', 'dekabr'];

function escapeHtml(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

/** 12 -> "12", 1.5 -> "1,5", 0/null -> "" */
function num(v) {
  if (v === null || v === undefined || v === '') return '';
  const n = Number(v);
  if (!Number.isFinite(n) || n === 0) return '';
  const r = Math.round(n * 100) / 100;
  return Number.isInteger(r) ? String(r) : String(r).replace('.', ',');
}
const numz = (v) => num(v) || '0';

function pctStr(v) {
  const n = Number(v) || 0;
  return (Math.round(n * 10) / 10).toFixed(1).replace('.', ',');
}

function percent(fact, plan) {
  fact = Number(fact) || 0;
  plan = Number(plan) || 0;
  if (!plan) return fact ? 100 : 0;
  return Math.round((fact * 1000) / plan) / 10;
}

function pctTone(v) {
  const n = Number(v);
  if (!Number.isFinite(n)) return 'muted';
  return n >= 90 ? 'good' : n >= 60 ? 'warn' : 'bad';
}
const cap100 = (v) => Math.max(0, Math.min(100, Number(v) || 0)).toFixed(1);

function fmtDate(d) {
  if (!d) return '';
  const s = String(d).slice(0, 10);
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  return m ? `${m[3]}.${m[2]}.${m[1]}` : '';
}
function fmtDateTime(d) {
  if (!d) return '';
  // SQLite datetime('now') — UTC; Toshkent vaqti (UTC+5) bilan ko'rsatamiz
  const t = new Date(String(d).replace(' ', 'T') + (String(d).includes('Z') ? '' : 'Z'));
  if (Number.isNaN(t.getTime())) return '';
  const l = new Date(t.getTime() + 5 * 3600 * 1000);
  const p = (n) => String(n).padStart(2, '0');
  return `${p(l.getUTCDate())}.${p(l.getUTCMonth() + 1)}.${l.getUTCFullYear()} ${p(l.getUTCHours())}:${p(l.getUTCMinutes())}`;
}
function today() {
  const l = new Date(Date.now() + 5 * 3600 * 1000);
  return l.toISOString().slice(0, 10);
}

function filesize(n) {
  n = Number(n) || 0;
  const u = ['B', 'KB', 'MB', 'GB'];
  let i = 0;
  while (n >= 1024 && i < u.length - 1) { n /= 1024; i++; }
  return i === 0 ? `${n} B` : `${n.toFixed(1).replace('.', ',')} ${u[i]}`;
}

function slug(text) {
  return String(text || '').replace(/[‘’ʻʼ'`]/g, '').replace(/[^A-Za-z0-9_-]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 60) || 'fayl';
}

/** ['ATK 25-01','ATK 25-02'] -> 'ATK 25-01/02' */
function compactGroupLabel(names) {
  const map = new Map();
  [...names].sort().forEach((n) => {
    const i = n.lastIndexOf('-');
    const head = i > 0 ? n.slice(0, i) : n;
    const tail = i > 0 ? n.slice(i + 1) : '';
    if (!map.has(head)) map.set(head, []);
    if (tail) map.get(head).push(tail);
  });
  return [...map].map(([h, t]) => (t.length ? `${h}-${t.join('/')}` : h)).join(', ');
}

function icon(name, size = 18, cls = '') {
  const body = ICONS[name] || ICONS.file;
  return `<svg class="ic ${cls}" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`;
}

function ring(value, size = 64, stroke = 7) {
  const v = Math.max(0, Math.min(100, Number(value) || 0));
  const r = (size - stroke) / 2;
  const c = 2 * Math.PI * r;
  const off = c * (1 - v / 100);
  const h = size / 2;
  return `<svg class="ring ring-${pctTone(value)}" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}">`
    + `<circle class="ring-bg" cx="${h}" cy="${h}" r="${r}" stroke-width="${stroke}" fill="none"/>`
    + `<circle class="ring-fg" cx="${h}" cy="${h}" r="${r}" stroke-width="${stroke}" fill="none" stroke-dasharray="${c.toFixed(2)}" stroke-dashoffset="${off.toFixed(2)}" transform="rotate(-90 ${h} ${h})" stroke-linecap="round"/></svg>`;
}

function initials(name) {
  return String(name || '?').split(/\s+/).filter(Boolean).slice(0, 2).map((p) => p[0]).join('').toUpperCase();
}
/** "Jumayev G‘iyosjon Abdivahobovich" -> "Jumayev G. A." */
function shortName(name) {
  const p = String(name || '').split(/\s+/).filter(Boolean);
  if (p.length < 2) return p[0] || '';
  return `${p[0]} ${p.slice(1, 3).map((x) => x[0] + '.').join(' ')}`;
}

/** Joriy so'rov parametrlariga qo'shimcha parametrlar qo'shib URL quradi */
function qs(query, changes) {
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(query || {})) if (v !== '' && v != null && k !== 'page') q.set(k, v);
  for (const [k, v] of Object.entries(changes || {})) {
    if (v === '' || v == null) q.delete(k); else q.set(k, v);
  }
  const s = q.toString();
  return s ? `?${s}` : '?';
}

/** ILIKE uchun xavfsiz naqsh: % va _ belgilari oddiy belgi sifatida qidiriladi */
const like = (q) => `%${String(q || '').slice(0, 100).replace(/[\\%_]/g, (c) => '\\' + c)}%`;

module.exports = {
  like,
  escapeHtml, num, numz, pctStr, percent, pctTone, cap100, fmtDate, fmtDateTime, today, filesize, slug,
  compactGroupLabel, icon, ring, initials, shortName, qs, UZ_MONTHS,
};
