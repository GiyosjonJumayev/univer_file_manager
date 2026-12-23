'use strict';
const i18n = require('./i18n');
const config = require('./config');
const h = require('./lib/helpers');
const C = require('./constants');
const perms = require('./lib/perms');
const repo = require('./lib/repo');
const { get } = require('./db');
const { Forbidden } = perms;

/** async marshrut xatolarini Express'ga uzatadi */
const wrap = (fn) => (req, res, next) => {
  try {
    const r = fn(req, res, next);
    if (r && typeof r.catch === 'function') r.catch(next);
  } catch (e) { next(e); }
};

/** Sessiyadagi foydalanuvchini yuklaydi (bloklangan yoki parol almashgan bo'lsa — chiqaradi) */
const loadUser = wrap(async (req, res, next) => {
  req.user = null;
  const s = req.session;
  if (s && s.uid) {
    const u = await repo.getUser(s.uid);
    const expired = s.started && Date.now() - s.started > config.sessionMaxHours * 3600 * 1000;
    if (u && u.status === 'active' && u.session_version === s.sv && !expired) req.user = u;
    else { delete s.uid; delete s.sv; delete s.started; delete s.reauthAt; }
  }
  next();
});

function flash(req, type, text) {
  if (!req.session.flash) req.session.flash = [];
  req.session.flash.push({ type, text });
}

/** Har bir shablon uchun umumiy o'zgaruvchilar */
const locals = wrap(async (req, res, next) => {
  const u = req.user;
  res.locals.h = h;
  // Mavzu (yorug'/tungi/avtomatik) — cookie'dan, sahifa miltillamasligi uchun serverda qo'yiladi
  const tm = /(?:^|;\s*)theme=(light|dark|auto)(?:;|$)/.exec(req.headers.cookie || '');
  res.locals.theme = tm ? tm[1] : 'auto';
  res.locals.config = { reauthMinutes: config.reauthMinutes, maxUploadMb: config.maxUploadMb };
  // Interfeys tili
  const lang = i18n.pick(req);
  req.lang = lang;
  req.t = (text, vars) => i18n.translate(lang, text, vars);
  res.locals.uiLang = lang;
  res.locals.langs = i18n.LANGS;
  res.locals.__ = req.t;
  res.locals.jsI18n = lang === 'uz' ? '' : JSON.stringify(i18n.jsStrings(lang));
  res.locals.C = i18n.constantsFor(lang, C);
  res.locals.user = u;
  res.locals.path = req.path;
  res.locals.currentUrl = req.originalUrl.slice(0, 500);
  res.locals.query = req.query;
  res.locals.section = '';
  res.locals.settings = await repo.getSettings();
  res.locals.messages = req.session.flash || [];
  req.session.flash = [];
  res.locals.role = {
    admin: perms.isAdmin(u), mudir: perms.isMudir(u), teacher: Boolean(u && u.role === 'teacher'), study: perms.isStudy(u),
    own: perms.hasOwnWork(u), supervisor: perms.isSupervisor(u), manager: perms.isManager(u),
  };
  res.locals.allowRegistration = config.allowRegistration;
  res.locals.pendingUsers = 0;
  res.locals.unreadNotes = 0;
  res.locals.pendingDeadlines = 0;
  if (u) {
    res.locals.years = await repo.allYears();
    let year = null;
    if (req.query.year) year = await repo.getYear(req.query.year);
    if (!year && req.session.yearId) year = await repo.getYear(req.session.yearId);
    if (!year) year = await repo.currentYear();
    if (year) req.session.yearId = year.id;
    req.year = year || null;
    res.locals.activeYear = req.year;
    if (perms.isManager(u)) {
      const r = perms.isAdmin(u)
        ? await get("SELECT COUNT(*) AS n FROM users WHERE status = 'pending'")
        : await get("SELECT COUNT(*) AS n FROM users WHERE status = 'pending' AND department_id = ?", u.department_id || 0);
      res.locals.pendingUsers = r.n;
    }
    // O'qilmagan bildirishnomalar va bajarilmagan muddatlar (menyu uchun)
    res.locals.unreadNotes = (await get('SELECT COUNT(*) AS n FROM notifications WHERE user_id = ? AND read_at IS NULL', u.id)).n;
    res.locals.pendingDeadlines = req.method === 'GET' ? await require('./lib/deadlines').pendingCount(u) : 0;
    // Sillabus/fan dasturi yetishmaydigan fanlar soni (o'qituvchi uchun — o'z fanlari, mudir uchun — kafedra fanlari)
    res.locals.missingDocs = 0;
    if (perms.hasOwnWork(u) && u.department_id) {
      const own = u.role === 'teacher';
      const r = await get(`SELECT COUNT(*) AS n FROM subjects s WHERE s.department_id = ?
          ${own ? 'AND s.id IN (SELECT subject_id FROM teaching_loads WHERE teacher_id = ? UNION SELECT subject_id FROM calendar_plans WHERE teacher_id = ?)' : ''}
          AND (SELECT COUNT(DISTINCT x.doc_type) FROM subject_documents x WHERE x.subject_id = s.id AND x.year_id = ?) < 2`,
        ...(own ? [u.department_id, u.id, u.id] : [u.department_id]), req.year ? req.year.id : 0);
      res.locals.missingDocs = r.n;
    }
  }
  req.flash = (type, text) => flash(req, type, text);
  next();
});

function requireAuth(req, res, next) {
  if (req.user) return next();
  if (req.method === 'GET') return res.redirect(`/kirish?next=${encodeURIComponent(req.originalUrl)}`);
  return res.redirect('/kirish');
}

function requireRole(...roles) {
  return (req, res, next) => {
    if (!req.user) return res.redirect('/kirish');
    if (!roles.includes(req.user.role)) return next(new Forbidden());
    next();
  };
}

/** Vaqtinchalik parol bilan kirgan foydalanuvchini parol almashtirishga yo'naltiradi */
function forcePasswordChange(req, res, next) {
  if (req.user && req.user.must_change_password && !['/parol', '/chiqish'].includes(req.path)) return res.redirect('/parol');
  next();
}

/** Xavfsiz "next" manzili (faqat ichki yo'llar) */
function safeNext(v, def = '/') {
  const s = String(v || '');
  return s.startsWith('/') && !s.startsWith('//') && !s.startsWith('/\\') ? s : def;
}

/**
 * Maxfiy amallar (parollarni ko'rish, tiklash, ommaviy import) oldidan parolni qayta so'rash.
 * Oxirgi kirish yoki tasdiqlashdan beri config.reauthMinutes daqiqa o'tmagan bo'lsa — so'ralmaydi.
 */
function requireRecentAuth(req, res, next) {
  const at = req.session && req.session.reauthAt;
  if (at && Date.now() - at < config.reauthMinutes * 60 * 1000) return next();
  let back = req.originalUrl;
  if (req.method !== 'GET') {
    try { const r = new URL(req.get('referer') || '', `http://${req.get('host')}`); back = r.host === req.get('host') ? r.pathname + r.search : '/'; } catch { back = '/'; }
  }
  return res.redirect(`/tasdiqlash?next=${encodeURIComponent(safeNext(back, '/'))}`);
}

const intId = (v) => {
  const n = Number(v);
  return Number.isInteger(n) && n > 0 && n < 2147483647 ? n : null;
};

module.exports = { loadUser, locals, requireAuth, requireRole, requireRecentAuth, forcePasswordChange, wrap, safeNext, flash, intId };
