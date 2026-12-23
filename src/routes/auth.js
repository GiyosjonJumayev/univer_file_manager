'use strict';
const express = require('express');
const { get, all, run, insert, update } = require('../db');
const sec = require('../lib/security');
const notify = require('../lib/notify');
const { Form } = require('../lib/form');
const { requireAuth, wrap, safeNext } = require('../middleware');
const { POSITIONS } = require('../constants');
const config = require('../config');

const r = express.Router();
const USERNAME_RE = /^[A-Za-z0-9._-]{3,40}$/;

// --- Kirish ----------------------------------------------------------------------------------
r.get('/kirish', (req, res) => {
  if (req.user) return res.redirect('/');
  res.render('auth/login', { values: {}, error: null, next: safeNext(req.query.next, '') });
});

r.post('/kirish', wrap(async (req, res, next) => {
  const username = String(req.body.username || '').trim().slice(0, 150);
  const password = String(req.body.password || '').slice(0, 200);
  const nxt = safeNext(req.body.next, '/');
  const ip = sec.clientIp(req);
  const view = (error, status = 200) => res.status(status).render('auth/login', { values: { username }, error, next: nxt });

  if (await sec.isLocked(ip, username)) {
    await sec.log(req, 'login_blocked', `Bloklangan login urinishi: ${username}`, null);
    return view(`Juda ko‘p muvaffaqiyatsiz urinish. ${config.login.lockMinutes} daqiqadan so‘ng qayta urinib ko‘ring.`, 429);
  }
  const u = username ? await get('SELECT * FROM users WHERE lower(username) = lower(?)', username) : null;
  const ok = sec.verifyPassword(password, u ? u.password_hash : sec.DUMMY_HASH) && Boolean(u);
  if (!ok) {
    await sec.registerFailure(ip, username);
    await sec.log(req, 'login_failed', `Muvaffaqiyatsiz kirish urinishi: ${username || '(bo‘sh)'}`, u ? u.id : null);
    return view('Login yoki parol noto‘g‘ri. Katta-kichik harflarni tekshiring.');
  }
  if (u.status === 'pending') return view('Hisobingiz hali tasdiqlanmagan. Kafedra mudiri yoki administrator arizangizni ko‘rib chiqishi kerak.');
  if (u.status === 'blocked') return view('Hisobingiz bloklangan. Administratorga murojaat qiling.');
  await sec.clearFailures(ip, username);
  req.session.regenerate(async (err) => {
    if (err) return next(err);
    try {
      req.session.uid = u.id;
      req.session.sv = u.session_version;
      req.session.started = Date.now();
      req.session.reauthAt = Date.now();
      await run('UPDATE users SET last_login = now() WHERE id = ?', u.id);
      req.user = u;
      await sec.log(req, 'login', 'Tizimga kirdi');
      req.session.save(() => res.redirect(u.must_change_password ? '/parol' : nxt));
    } catch (e) { next(e); }
  });
}));

// --- Interfeys tilini almashtirish ---------------------------------------------------------------
r.get('/til/:lang(uz|ru|en)', wrap(async (req, res) => {
  const lang = req.params.lang;
  res.cookie('lang', lang, { maxAge: 365 * 24 * 3600 * 1000, sameSite: 'lax', secure: config.secureCookies, httpOnly: true, path: '/' });
  if (req.user) await update('users', req.user.id, { lang });
  let back = safeNext(req.query.next, '');
  if (!back) {
    try { const r0 = new URL(req.get('referer') || '', `http://${req.get('host')}`); back = r0.host === req.get('host') ? r0.pathname + r0.search : '/'; } catch { back = '/'; }
  }
  res.redirect(safeNext(back, '/'));
}));

// --- Parolni qayta tasdiqlash (maxfiy amallar oldidan) ---------------------------------------------
r.get('/tasdiqlash', requireAuth, (req, res) => {
  res.render('auth/reauth', { next: safeNext(req.query.next, '/'), error: null });
});
r.post('/tasdiqlash', requireAuth, wrap(async (req, res) => {
  const nxt = safeNext(req.body.next, '/');
  const ip = sec.clientIp(req);
  if (await sec.isLocked(ip, req.user.username)) {
    return res.status(429).render('auth/reauth', { next: nxt, error: `Juda ko‘p urinish. ${config.login.lockMinutes} daqiqadan so‘ng qayta urinib ko‘ring.` });
  }
  const u = await get('SELECT password_hash FROM users WHERE id = ?', req.user.id);
  if (!sec.verifyPassword(String(req.body.password || '').slice(0, 200), u.password_hash)) {
    await sec.registerFailure(ip, req.user.username);
    await sec.log(req, 'reauth_failed', 'Parolni qayta tasdiqlash muvaffaqiyatsiz');
    return res.status(400).render('auth/reauth', { next: nxt, error: 'Parol noto‘g‘ri.' });
  }
  req.session.reauthAt = Date.now();
  res.redirect(nxt);
}));

r.post('/chiqish', wrap(async (req, res) => {
  if (req.user) await sec.log(req, 'logout', 'Tizimdan chiqdi');
  req.session.destroy(() => {
    res.clearCookie(config.cookieName);
    res.redirect('/kirish');
  });
}));

// --- Ro'yxatdan o'tish (kafedra mudiri yoki administrator tasdig'i bilan) ------------------------
const regAttempts = new Map();
function registrationAllowed(ip) {
  const now = Date.now();
  const a = (regAttempts.get(ip) || []).filter((t) => now - t < 3600 * 1000);
  regAttempts.set(ip, a);
  return a.length < 5;
}

r.get('/royxatdan-otish', wrap(async (req, res) => {
  if (req.user) return res.redirect('/');
  if (!config.allowRegistration) return res.redirect('/kirish');
  res.render('auth/register', { values: {}, errors: {}, departments: await all('SELECT * FROM departments ORDER BY name'), positions: POSITIONS, done: false });
}));

r.post('/royxatdan-otish', wrap(async (req, res) => {
  if (!config.allowRegistration) return res.redirect('/kirish');
  const departments = await all('SELECT * FROM departments ORDER BY name');
  const f = new Form(req.body);
  f.str('full_name', { required: true, max: 150, label: 'F.I.Sh.' });
  const username = f.str('username', { required: true, max: 40, label: 'Login' });
  f.email('email');
  f.str('phone', { max: 30 });
  f.choice('department_id', departments.map((d) => String(d.id)), { label: 'Kafedra' });
  f.str('position', { max: 100 });
  f.str('degree', { max: 150 });
  const pw = String(req.body.password || '');
  if (username && !USERNAME_RE.test(username)) f.error('username', 'Login 3–40 ta lotin harfi, raqam yoki . _ - belgilaridan iborat bo‘lsin.');
  else if (username && await get('SELECT id FROM users WHERE lower(username) = lower(?)', username)) f.error('username', 'Bu login band. Boshqasini tanlang.');
  const probs = sec.passwordProblems(pw, { username, fullName: f.data.full_name });
  if (probs.length) f.error('password', probs.join(' '));
  if (pw !== String(req.body.password2 || '')) f.error('password2', 'Parollar mos kelmadi.');
  if (!req.body.agree) f.error('agree', 'Ma’lumotlar to‘g‘riligini tasdiqlang.');
  const ip = sec.clientIp(req);
  if (f.ok && !registrationAllowed(ip)) f.error('_', 'Bu qurilmadan juda ko‘p ariza yuborildi. Keyinroq urinib ko‘ring.');
  if (!f.ok) return res.status(400).render('auth/register', { values: f.data, errors: f.errors, departments, positions: POSITIONS, done: false });

  regAttempts.get(ip).push(Date.now());
  let id;
  try {
    id = await insert('users', {
      username, password_hash: sec.hashPassword(pw), full_name: f.data.full_name, role: 'teacher',
      department_id: Number(f.data.department_id), position: f.data.position, degree: f.data.degree,
      phone: f.data.phone, email: f.data.email, status: 'pending', must_change_password: false,
    });
  } catch (e) {
    if (e.code === '23505') {
      f.error('username', 'Bu login band. Boshqasini tanlang.');
      return res.status(400).render('auth/register', { values: f.data, errors: f.errors, departments, positions: POSITIONS, done: false });
    }
    throw e;
  }
  await sec.log(req, 'register', `Ro‘yxatdan o‘tish arizasi: ${f.data.full_name} (${username})`, id);
  await notify.safeNotify(await notify.deptManagers(Number(f.data.department_id), { includeAdmins: true }), {
    kind: 'registration', text: 'Yangi ro‘yxatdan o‘tish arizasi: {name}. Tasdiqlash yoki rad etish kerak.', vars: { name: f.data.full_name },
    url: '/boshqaruv/foydalanuvchilar?status=pending',
  });
  res.render('auth/register', { values: {}, errors: {}, departments, positions: POSITIONS, done: true });
}));

// --- Parol va profil --------------------------------------------------------------------------------
r.get('/parol', requireAuth, (req, res) => res.render('auth/password', { errors: {}, forced: Boolean(req.user.must_change_password) }));

r.post('/parol', requireAuth, wrap(async (req, res) => {
  const u = await get('SELECT * FROM users WHERE id = ?', req.user.id);
  const errors = {};
  const { old_password: oldPw = '', password = '', password2 = '' } = req.body;
  if (!sec.verifyPassword(oldPw, u.password_hash)) errors.old_password = 'Joriy parol noto‘g‘ri.';
  const probs = sec.passwordProblems(password, { username: u.username, fullName: u.full_name });
  if (probs.length) errors.password = probs.join(' ');
  if (password && password === oldPw) errors.password = 'Yangi parol eskisidan farq qilishi kerak.';
  if (password !== password2) errors.password2 = 'Parollar mos kelmadi.';
  if (Object.keys(errors).length) return res.status(400).render('auth/password', { errors, forced: Boolean(u.must_change_password) });
  const sv = u.session_version + 1;
  await update('users', u.id, {
    password_hash: sec.hashPassword(password), must_change_password: false, session_version: sv,
    temp_password_enc: '', temp_password_set_at: null, password_changed_at: new Date(),
  });
  req.session.sv = sv;
  await sec.log(req, 'password', 'Parolni almashtirdi');
  req.flash('success', 'Parol muvaffaqiyatli almashtirildi. Boshqa qurilmalardagi seanslar yopildi.');
  res.redirect('/');
}));

const profileTelegram = (req) => require('./notifications').profileTelegram(req);
r.get('/profil', requireAuth, wrap(async (req, res) => {
  res.render('auth/profile', { values: req.user, errors: {}, positions: POSITIONS, tg: await profileTelegram(req) });
}));

r.post('/profil', requireAuth, wrap(async (req, res) => {
  // F.I.Sh., lavozim va ilmiy daraja faqat administrator yoki kafedra mudiri tomonidan o'zgartiriladi
  const f = new Form(req.body);
  f.str('phone', { max: 30 });
  f.email('email');
  if (!f.ok) return res.status(400).render('auth/profile', { values: { ...req.user, ...f.data }, errors: f.errors, positions: POSITIONS, tg: await profileTelegram(req) });
  await update('users', req.user.id, f.data);
  req.flash('success', 'Profil ma’lumotlari saqlandi.');
  res.redirect('/profil');
}));

module.exports = r;
