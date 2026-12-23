'use strict';
const crypto = require('crypto');
const config = require('../config');
const { run, all } = require('../db');

// --- Parollar (scrypt, tuz bilan) --------------------------------------------
const SCRYPT = { N: 16384, r: 8, p: 1, keylen: 64 };

function hashPassword(password) {
  const salt = crypto.randomBytes(16);
  const key = crypto.scryptSync(String(password), salt, SCRYPT.keylen, { N: SCRYPT.N, r: SCRYPT.r, p: SCRYPT.p });
  return `scrypt$${SCRYPT.N}$${SCRYPT.r}$${SCRYPT.p}$${salt.toString('base64')}$${key.toString('base64')}`;
}

function verifyPassword(password, stored) {
  try {
    const [alg, N, r, p, saltB64, keyB64] = String(stored).split('$');
    if (alg !== 'scrypt') return false;
    const key = Buffer.from(keyB64, 'base64');
    const test = crypto.scryptSync(String(password), Buffer.from(saltB64, 'base64'), key.length,
      { N: Number(N), r: Number(r), p: Number(p) });
    return crypto.timingSafeEqual(key, test);
  } catch {
    return false;
  }
}
// Mavjud bo'lmagan foydalanuvchi uchun ham vaqt sarflash (login sanab chiqishga qarshi)
const DUMMY_HASH = hashPassword(crypto.randomBytes(8).toString('hex'));

const COMMON = new Set(['password', 'password1', '12345678', '123456789', '1234567890', 'qwerty123', 'qwertyui',
  'parol123', 'admin123', 'admin1234', 'iloveyou', '11111111', '00000000', 'abcd1234', '87654321', 'parol1234']);

/** Parol talablari. Xato matnlari ro'yxatini qaytaradi. */
function passwordProblems(password, { username = '', fullName = '' } = {}) {
  const p = String(password || '');
  const out = [];
  if (p.length < 8) out.push('Parol kamida 8 belgidan iborat bo‘lishi kerak.');
  if (/^\d+$/.test(p)) out.push('Parol faqat raqamlardan iborat bo‘lmasin.');
  if (COMMON.has(p.toLowerCase())) out.push('Bu parol juda oddiy.');
  if (username && p.toLowerCase().includes(String(username).toLowerCase())) out.push('Parol loginni o‘z ichiga olmasin.');
  const first = String(fullName).split(/\s+/)[0];
  if (first && first.length > 3 && p.toLowerCase().includes(first.toLowerCase())) out.push('Parol familiyangizni o‘z ichiga olmasin.');
  if (p.length > 128) out.push('Parol juda uzun.');
  return out;
}

// --- Vaqtinchalik parollar ------------------------------------------------------
// Chalkashtiriladigan belgilar (0/O, 1/l/I) ishlatilmaydi — qog'ozdan o'qib kiritish oson bo'lsin
const PW_UP = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
const PW_LO = 'abcdefghijkmnpqrstuvwxyz';
const PW_DG = '23456789';
function pick(set) { return set[crypto.randomInt(set.length)]; }

/** Kuchli, o'qish oson vaqtinchalik parol: masalan «Kx7m-Pq4r-Za9t» */
function generatePassword() {
  const group = () => pick(PW_UP) + pick(PW_LO) + pick(PW_DG) + pick(PW_LO);
  return `${group()}-${group()}-${group()}`;
}

function credKey() {
  const base = config.credentialsKey || config.sessionSecret;
  return Buffer.from(crypto.hkdfSync('sha256', base, 'elib-credentials', 'temp-password-v1', 32));
}
/** AES-256-GCM bilan shifrlash: «v1.iv.tag.ciphertext» (base64url) */
function sealSecret(text) {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', credKey(), iv);
  const enc = Buffer.concat([c.update(String(text), 'utf8'), c.final()]);
  return ['v1', iv.toString('base64url'), c.getAuthTag().toString('base64url'), enc.toString('base64url')].join('.');
}
/** Shifrni ochadi; kalit o'zgargan yoki ma'lumot buzilgan bo'lsa null */
function openSecret(sealed) {
  try {
    const [v, iv, tag, enc] = String(sealed || '').split('.');
    if (v !== 'v1') return null;
    const d = crypto.createDecipheriv('aes-256-gcm', credKey(), Buffer.from(iv, 'base64url'));
    d.setAuthTag(Buffer.from(tag, 'base64url'));
    return Buffer.concat([d.update(Buffer.from(enc, 'base64url')), d.final()]).toString('utf8');
  } catch {
    return null;
  }
}

// --- CSRF ---------------------------------------------------------------------
function csrfToken(req) {
  if (!req.session.csrf) req.session.csrf = crypto.randomBytes(24).toString('base64url');
  return req.session.csrf;
}

function checkCsrf(req) {
  const sent = (req.body && req.body._csrf) || req.get('x-csrf-token') || '';
  const expected = req.session && req.session.csrf;
  if (!expected || !sent) return false;
  const a = Buffer.from(String(sent));
  const b = Buffer.from(String(expected));
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

/** Global CSRF tekshiruvi. multipart so'rovlar marshrut ichida (multer'dan keyin) tekshiriladi. */
function csrfMiddleware(req, res, next) {
  res.locals.csrf = csrfToken(req);
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next();
  if (req.is('multipart/form-data')) return next();
  if (!checkCsrf(req)) return res.status(403).render('errors/error', {
    code: 403, title: 'So‘rov rad etildi', text: 'Sahifa eskirgan yoki xavfsizlik kaliti mos kelmadi. Sahifani yangilab, qayta urinib ko‘ring.',
  });
  next();
}

// --- Kirish urinishlarini cheklash (bazada) -----------------------------------------
// Ikki daraja: «IP + login» (parol tanlashga qarshi) va faqat «IP» (ko'p loginlarni sinab ko'rishga qarshi).
const IP_MAX = 30;
const userKey = (ip, username) => `u|${ip}|${String(username || '').toLowerCase().slice(0, 150)}`;
const ipKey = (ip) => `ip|${ip}`;

async function isLocked(ip, username) {
  const rows = await all('SELECT key, n FROM login_attempts WHERE key = ANY(?::text[]) AND until > now()', [userKey(ip, username), ipKey(ip)]);
  return rows.some((r) => (r.key.startsWith('ip|') ? r.n >= IP_MAX : r.n >= config.login.maxAttempts));
}
async function registerFailure(ip, username) {
  const mins = config.login.lockMinutes;
  for (const k of [userKey(ip, username), ipKey(ip)]) {
    await run(`INSERT INTO login_attempts (key, n, until) VALUES (?, 1, now() + make_interval(mins => ?))
      ON CONFLICT (key) DO UPDATE SET n = CASE WHEN login_attempts.until < now() THEN 1 ELSE login_attempts.n + 1 END,
                                      until = now() + make_interval(mins => ?)`, k, mins, mins);
  }
  if (Math.random() < 0.02) await run('DELETE FROM login_attempts WHERE until < now()');
}
async function clearFailures(ip, username) {
  await run('DELETE FROM login_attempts WHERE key = ?', userKey(ip, username));
}
/** Parol tiklanganda — shu login bo'yicha barcha IP'lardagi blokni olib tashlash */
async function clearUserFailures(username) {
  await run("DELETE FROM login_attempts WHERE key LIKE 'u|%' AND split_part(key, '|', 3) = lower(?)", String(username || ''));
}

// --- Faoliyat jurnali ------------------------------------------------------------
function clientIp(req) {
  return req.ip || (req.socket && req.socket.remoteAddress) || '';
}
function log(req, action, description, userId) {
  // Jurnal yozilmasa ham asosiy amal davom etadi
  return run('INSERT INTO activity_log (user_id, action, description, ip) VALUES (?,?,?,?)',
    userId ?? (req.user ? req.user.id : null), action, String(description).slice(0, 500), clientIp(req)).catch(() => {});
}

module.exports = {
  hashPassword, verifyPassword, DUMMY_HASH, passwordProblems, csrfToken, checkCsrf, csrfMiddleware,
  isLocked, registerFailure, clearFailures, clearUserFailures, clientIp, log, generatePassword, sealSecret, openSecret,
};
