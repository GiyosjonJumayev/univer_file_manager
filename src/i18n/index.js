'use strict';
/**
 * Interfeys tillari: o'zbek (asosiy), rus va ingliz.
 * Kalit — o'zbekcha matnning o'zi (gettext uslubi): tarjima topilmasa, o'zbekcha ko'rsatiladi.
 * Lug'atlar: src/i18n/ru.json, src/i18n/en.json. O'rnini to'ldiruvchilar: {name}.
 */
const fs = require('fs');
const path = require('path');

const LANGS = {
  uz: { code: 'uz', label: 'O‘zbekcha', short: 'UZ', html: 'uz' },
  ru: { code: 'ru', label: 'Русский', short: 'RU', html: 'ru' },
  en: { code: 'en', label: 'English', short: 'EN', html: 'en' },
};
const DEFAULT = 'uz';

const dicts = { uz: {} };
for (const code of ['ru', 'en']) {
  const file = path.join(__dirname, `${code}.json`);
  try { dicts[code] = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { dicts[code] = {}; }
}

// Tarjimasi yo'q matnlarni yig'ish (faqat I18N_REPORT=1 bo'lganda — lug'atni to'ldirish uchun)
const missing = process.env.I18N_REPORT ? new Set() : null;

const norm = (s) => String(s).replace(/\s+/g, ' ').trim();

function interpolate(str, vars) {
  if (!vars) return str;
  return str.replace(/\{(\w+)\}/g, (m, k) => (vars[k] !== undefined && vars[k] !== null ? String(vars[k]) : m));
}

function translate(lang, text, vars) {
  if (text === undefined || text === null) return '';
  const src = String(text);
  if (lang === DEFAULT || !dicts[lang]) return interpolate(src, vars);
  const key = norm(src);
  let out = dicts[lang][key];
  if (out === undefined) {
    if (missing && key && /\p{L}/u.test(key)) missing.add(key);
    out = src;
  }
  return interpolate(out, vars);
}

/** Konstantalarning (rollar, bo'limlar, holatlar…) tarjima qilingan nusxasi — har til uchun bir marta */
const cCache = {};
function deepTranslate(lang, v) {
  if (typeof v === 'string') return translate(lang, v);
  if (Array.isArray(v)) return v.map((x) => deepTranslate(lang, x));
  if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, deepTranslate(lang, x)]));
  return v;
}
function constantsFor(lang, C) {
  if (lang === DEFAULT) return C;
  if (!cCache[lang]) cCache[lang] = deepTranslate(lang, C);
  return cCache[lang];
}

/** Brauzer sozlamasidan til tanlash (Accept-Language) */
function fromHeader(h) {
  const m = String(h || '').toLowerCase().match(/[a-z]{2}/g) || [];
  for (const code of m) {
    if (code === 'uz') return 'uz';
    if (code === 'ru') return 'ru';
    if (code === 'en') return 'en';
  }
  return DEFAULT;
}

/** So'rov uchun til: foydalanuvchi tanlovi → cookie → brauzer → o'zbekcha */
function pick(req) {
  const u = req.user;
  if (u && LANGS[u.lang]) return u.lang;
  const m = /(?:^|;\s*)lang=(uz|ru|en)(?:;|$)/.exec(req.headers.cookie || '');
  if (m) return m[1];
  return fromHeader(req.headers['accept-language']);
}

// Brauzerdagi skript (public/js/app.js) ishlatadigan matnlar
const JS_STRINGS = [
  'Bekor qilish', 'Davom etish', 'Diqqat!', 'Tasdiqlang', 'Ha, bajarish', 'Nusxa olindi', 'Ko‘rsatish', 'Yashirish',
  'Faylni yuklash', 'Ha, yuklash', 'Yuklanmoqda…', 'Fayl hajmi {n} MB dan oshmasligi kerak.',
  '«{name}» fayli {type} sifatida yuklansinmi?\n\nYuklangandan so‘ng uni almashtirib bo‘lmaydi — fayl to‘g‘riligini tekshiring.',
  'Mavzu: tungi', 'Mavzu: yorug‘', 'Qaytarish', 'Mavzuni o‘chirish',
];
function jsStrings(lang) {
  return Object.fromEntries(JS_STRINGS.map((s) => [s, translate(lang, s)]));
}

module.exports = { LANGS, DEFAULT, translate, constantsFor, pick, fromHeader, jsStrings, missing, dicts };
