'use strict';
/**
 * Muddatlar: kim bajargan / bajarmaganini tizim o'zi hisoblaydi.
 *  - sillabus, fan_dasturi — o'qituvchining shu yildagi fanlari (yuklama yoki kalendar reja) uchun talab qilingan tillardagi hujjat bormi;
 *  - ish_reja — shaxsiy ish reja yuborilgan yoki tasdiqlanganmi;
 *  - kalendar_reja — yuklamadagi har bir fan+guruh uchun kalendar reja tuzilganmi;
 *  - boshqa — o'qituvchi o'zi "bajarildi" deb belgilaydi.
 */
const config = require('../config');
const i18n = require('../i18n');
const { all, get } = require('../db');
const { DEADLINE_KINDS } = require('../constants');
const { safeNotify } = require('./notify');

const DOC_KINDS = ['sillabus', 'fan_dasturi'];
const AUTO_KINDS = ['sillabus', 'fan_dasturi', 'ish_reja', 'kalendar_reja'];

/** Bugungi sana ilova vaqt mintaqasida (YYYY-MM-DD) */
function todayStr(now = new Date()) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: config.timezone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
}
const dayNum = (s) => Math.round(Date.UTC(+s.slice(0, 4), +s.slice(5, 7) - 1, +s.slice(8, 10)) / 86400000);
const daysLeft = (due, today = todayStr()) => dayNum(String(due).slice(0, 10)) - dayNum(today);
const fmt = (d) => String(d).slice(0, 10).split('-').reverse().join('.');

function daysText(lang, n) {
  if (n > 1) return i18n.translate(lang, '{n} kun qoldi', { n });
  if (n === 1) return i18n.translate(lang, 'ertaga');
  if (n === 0) return i18n.translate(lang, 'bugun');
  return i18n.translate(lang, '{n} kun kechikdi', { n: -n });
}

/** Muddat kimga tegishli: kafedradagi faol o'qituvchilar va mudir (deptLimit — ko'rish doirasini toraytirish) */
async function audience(d, deptLimit = null) {
  const p = [];
  let sql = `SELECT u.id, u.full_name, u.department_id, d.short_name AS department_short, d.name AS department_name
             FROM users u LEFT JOIN departments d ON d.id = u.department_id
             WHERE u.role IN ('teacher','mudir') AND u.status = 'active' AND u.department_id IS NOT NULL`;
  if (d.department_id) { sql += ' AND u.department_id = ?'; p.push(d.department_id); }
  if (deptLimit) { sql += ' AND u.department_id = ?'; p.push(deptLimit); }
  return all(sql + ' ORDER BY d.name, lower(u.full_name)', ...p);
}

/** Har bir foydalanuvchi uchun holat: { applicable, done, total, missing[], doneAt } */
async function evaluate(d, users) {
  const ids = users.map((u) => u.id);
  const res = new Map(users.map((u) => [u.id, { user: u, applicable: true, done: false, total: 0, missing: [], doneAt: null }]));
  if (!ids.length) return [];
  const sem = d.semester ? ' AND semester = ?' : '';
  const semP = d.semester ? [d.semester] : [];

  if (DOC_KINDS.includes(d.kind)) {
    const subj = await all(`SELECT DISTINCT t.teacher_id, s.id, s.name FROM (
        SELECT teacher_id, subject_id FROM teaching_loads WHERE year_id = ?${sem}
        UNION SELECT teacher_id, subject_id FROM calendar_plans WHERE year_id = ?${sem}) t
      JOIN subjects s ON s.id = t.subject_id WHERE t.teacher_id = ANY(?::int[]) ORDER BY s.name`,
    d.year_id, ...semP, d.year_id, ...semP, ids);
    const sids = [...new Set(subj.map((x) => x.id))];
    const docs = sids.length ? await all(`SELECT subject_id, array_agg(DISTINCT lang) AS langs FROM subject_documents
        WHERE year_id = ? AND doc_type = ? AND subject_id = ANY(?::int[]) GROUP BY subject_id`, d.year_id, d.kind, sids) : [];
    const have = new Map(docs.map((x) => [x.subject_id, new Set(x.langs)]));
    const need = (d.langs && d.langs.length) ? d.langs : ['uz'];
    for (const s of subj) {
      const r = res.get(s.teacher_id);
      r.total += 1;
      const h = have.get(s.id) || new Set();
      const lack = need.filter((l) => !h.has(l));
      if (lack.length) r.missing.push({ label: s.name, langs: lack, href: `/katalog/fanlar/${s.id}` });
    }
    for (const r of res.values()) { r.applicable = r.total > 0; r.done = r.applicable && r.missing.length === 0; }
  } else if (d.kind === 'ish_reja') {
    const plans = await all('SELECT teacher_id, status, updated_at FROM personal_plans WHERE year_id = ? AND teacher_id = ANY(?::int[])', d.year_id, ids);
    const byT = new Map(plans.map((x) => [x.teacher_id, x]));
    for (const r of res.values()) {
      const p = byT.get(r.user.id);
      r.total = 1;
      r.status = p ? p.status : 'draft';
      r.done = Boolean(p && ['submitted', 'approved'].includes(p.status));
      if (!r.done) r.missing.push({ label: 'Shaxsiy ish reja', href: `/oquv/ish-reja/${r.user.id}`, t: true });
    }
  } else if (d.kind === 'kalendar_reja') {
    const pairs = await all(`SELECT DISTINCT l.teacher_id, l.subject_id, lg.group_id, s.name AS subject, g.name AS grp
        FROM teaching_loads l JOIN load_groups lg ON lg.load_id = l.id JOIN subjects s ON s.id = l.subject_id JOIN study_groups g ON g.id = lg.group_id
        WHERE l.year_id = ?${sem.replace('semester', 'l.semester')} AND l.teacher_id = ANY(?::int[]) ORDER BY s.name, g.name`, d.year_id, ...semP, ids);
    const plans = await all(`SELECT DISTINCT teacher_id, subject_id, group_id FROM calendar_plans WHERE year_id = ?${sem} AND teacher_id = ANY(?::int[])`,
      d.year_id, ...semP, ids);
    const have = new Set(plans.map((x) => `${x.teacher_id}:${x.subject_id}:${x.group_id}`));
    for (const x of pairs) {
      const r = res.get(x.teacher_id);
      r.total += 1;
      if (!have.has(`${x.teacher_id}:${x.subject_id}:${x.group_id}`)) r.missing.push({ label: `${x.subject} — ${x.grp}`, href: '/oquv/kalendar/yangi' });
    }
    for (const r of res.values()) { r.applicable = r.total > 0; r.done = r.applicable && r.missing.length === 0; }
  } else {
    const marks = await all('SELECT user_id, done_at FROM deadline_marks WHERE deadline_id = ? AND user_id = ANY(?::int[])', d.id, ids);
    const byU = new Map(marks.map((x) => [x.user_id, x.done_at]));
    for (const r of res.values()) { r.total = 1; r.doneAt = byU.get(r.user.id) || null; r.done = Boolean(r.doneAt); }
  }
  return [...res.values()];
}

function summarize(rows) {
  const app = rows.filter((r) => r.applicable);
  const done = app.filter((r) => r.done).length;
  return { applicable: app.length, done, pending: app.length - done, pct: app.length ? Math.round((done / app.length) * 100) : 0 };
}

const BASE = `SELECT d.*, dp.name AS department_name, dp.short_name AS department_short, y.name AS year_name, y.is_closed AS year_closed,
  u.full_name AS author_name FROM deadlines d JOIN academic_years y ON y.id = d.year_id
  LEFT JOIN departments dp ON dp.id = d.department_id LEFT JOIN users u ON u.id = d.created_by`;

const getDeadline = (id) => get(`${BASE} WHERE d.id = ?`, id);

/** Foydalanuvchi ko'ra oladigan muddatlar (kafedrasiniki + umumiy) */
async function visible(user, { yearId, departmentId } = {}) {
  const where = ['1=1'];
  const p = [];
  if (yearId) { where.push('d.year_id = ?'); p.push(yearId); }
  if (['admin', 'oquv'].includes(user.role)) {
    if (departmentId) { where.push('(d.department_id = ? OR d.department_id IS NULL)'); p.push(departmentId); }
  } else {
    where.push('(d.department_id = ? OR d.department_id IS NULL)');
    p.push(user.department_id || 0);
  }
  return all(`${BASE} WHERE ${where.join(' AND ')} ORDER BY d.due_date, d.id`, ...p);
}

/** Foydalanuvchining o'z muddatlari (yopilmagan yillar, yaqin va yaqinda o'tganlari) */
async function forUser(user, { horizonDays = 30, pastDays = 30 } = {}) {
  if (!user || !['teacher', 'mudir'].includes(user.role) || !user.department_id) return [];
  const today = todayStr();
  const list = await all(`${BASE} WHERE y.is_closed = false AND (d.department_id = ? OR d.department_id IS NULL)
      AND d.due_date BETWEEN (?::date - ?::int) AND (?::date + ?::int) ORDER BY d.due_date, d.id`,
  user.department_id, today, pastDays, today, horizonDays);
  const out = [];
  for (const d of list) {
    const [mine] = await evaluate(d, [user]);
    if (mine && mine.applicable) out.push({ d, mine, daysLeft: daysLeft(d.due_date, today) });
  }
  return out;
}

// Menyu uchun bajarilmagan muddatlar soni — har so'rovda hisoblamaslik uchun qisqa kesh
const cache = new Map();
async function pendingCount(user) {
  if (!user || !['teacher', 'mudir'].includes(user.role)) return 0;
  const c = cache.get(user.id);
  if (c && Date.now() - c.at < 60 * 1000) return c.n;
  const n = (await forUser(user, { horizonDays: 14 })).filter((x) => !x.mine.done).length;
  cache.set(user.id, { n, at: Date.now() });
  if (cache.size > 5000) cache.clear();
  return n;
}
const invalidate = (userId) => (userId ? cache.delete(userId) : cache.clear());

function remindMessage(d, dl) {
  const vars = { title: d.title, date: fmt(d.due_date), n: dl };
  if (dl < 0) return { kind: 'deadline_overdue', text: '«{title}» muddati o‘tib ketdi ({date}). Iltimos, imkon qadar tezroq bajaring.', vars };
  if (dl === 0) return { kind: 'deadline_remind', text: '«{title}» muddati bugun tugaydi.', vars };
  if (dl === 1) return { kind: 'deadline_remind', text: '«{title}» muddati ertaga tugaydi ({date}).', vars };
  return { kind: 'deadline_remind', text: '«{title}» muddatiga {n} kun qoldi ({date}).', vars };
}

async function pendingUsers(d, deptLimit) {
  return (await evaluate(d, await audience(d, deptLimit))).filter((r) => r.applicable && !r.done).map((r) => r.user.id);
}

/** Bajarmaganlarga eslatma (qo'lda yoki jadval bo'yicha) */
async function remind(d, { deptLimit = null, today = todayStr() } = {}) {
  const ids = await pendingUsers(d, deptLimit);
  if (ids.length) await safeNotify(ids, { ...remindMessage(d, daysLeft(d.due_date, today)), url: `/muddatlar/${d.id}` });
  return ids.length;
}

async function announce(d) {
  const ids = await pendingUsers(d);
  if (ids.length) {
    await safeNotify(ids, { kind: 'deadline_new', text: 'Yangi muddat: «{title}» — {date} gacha.', vars: { title: d.title, date: fmt(d.due_date) }, url: `/muddatlar/${d.id}` });
  }
  return ids.length;
}

/** Kunlik vazifa: belgilangan kunlarda (7, 3, 1, 0) va muddat o'tgan kunning ertasiga eslatadi */
async function dailyReminders(today = todayStr()) {
  const list = await all(`${BASE} WHERE y.is_closed = false AND d.due_date BETWEEN (?::date - 1) AND (?::date + 31)`, today, today);
  let sent = 0;
  for (const d of list) {
    const dl = daysLeft(d.due_date, today);
    if (dl === -1 || (dl >= 0 && (d.remind_days || []).includes(dl))) sent += await remind(d, { today });
  }
  invalidate();
  return sent;
}

module.exports = {
  DEADLINE_KINDS, AUTO_KINDS, DOC_KINDS, todayStr, daysLeft, daysText, fmt, audience, evaluate, summarize, getDeadline, visible,
  forUser, pendingCount, invalidate, remind, announce, dailyReminders, remindMessage,
};
