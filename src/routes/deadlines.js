'use strict';
/**
 * Muddatlar: mudir (o'z kafedrasi uchun) yoki administrator (bitta yoki barcha kafedralar uchun) belgilaydi.
 * Kim bajargan / bajarmaganini tizim o'zi hisoblaydi, eslatmalar tizimda va Telegram'da yuboriladi.
 */
const express = require('express');
const { get, run, insert, update } = require('../db');
const sec = require('../lib/security');
const perms = require('../lib/perms');
const repo = require('../lib/repo');
const dl = require('../lib/deadlines');
const { Form } = require('../lib/form');
const { wrap, intId } = require('../middleware');
const { DEADLINE_KINDS, REMIND_DAYS, DOC_LANGS, SEMESTERS } = require('../constants');

const r = express.Router();
const LANGS = Object.keys(DOC_LANGS);
const MANUAL_REMIND_MIN = 60;

const canManage = (u, d) => perms.isAdmin(u) || (perms.isMudir(u) && d.department_id && d.department_id === u.department_id);
const canView = (u, d) => perms.isAdmin(u) || perms.isStudy(u) || !d.department_id || d.department_id === u.department_id;
/** Ko'rsatkichlar doirasi: mudir/o'qituvchi — faqat o'z kafedrasi */
const scopeDept = (u, filterDept) => (perms.isAdmin(u) || perms.isStudy(u) ? filterDept || null : u.department_id);
const managers = (req, res, next) => (perms.isManager(req.user) ? next() : next(new perms.Forbidden()));

async function deadlineOr404(req) {
  const d = await dl.getDeadline(intId(req.params.id));
  if (!d) throw new perms.NotFound();
  perms.ensure(canView(req.user, d));
  return d;
}

function decorate(d, rows, user) {
  d.summary = dl.summarize(rows);
  d.daysLeft = dl.daysLeft(d.due_date);
  const mine = rows.find((x) => x.user.id === user.id);
  d.mine = mine && mine.applicable ? mine : null;
  d.state = d.summary.applicable && d.summary.pending === 0 ? 'done' : d.daysLeft < 0 ? 'overdue' : d.daysLeft <= 3 ? 'soon' : 'open';
  return d;
}

r.get('/muddatlar', wrap(async (req, res) => {
  const u = req.user;
  const years = await repo.allYears();
  const yearId = intId(req.query.y) || (req.year && req.year.id);
  const departments = await perms.scopedDepartments(u);
  const deptFilter = (perms.isAdmin(u) || perms.isStudy(u)) && intId(req.query.dept) ? intId(req.query.dept) : null;
  const view = ['faol', 'otgan', 'mening'].includes(req.query.v) ? req.query.v : 'faol';
  const today = dl.todayStr();
  let list = await dl.visible(u, { yearId, departmentId: deptFilter });
  const out = [];
  for (const d of list) {
    const rows = await dl.evaluate(d, await dl.audience(d, scopeDept(u, deptFilter)));
    out.push(decorate(d, rows, u));
  }
  const counts = {
    faol: out.filter((d) => d.due_date >= today || d.summary.pending > 0).length,
    otgan: out.filter((d) => d.due_date < today).length,
    mening: out.filter((d) => d.mine && !d.mine.done).length,
  };
  if (view === 'faol') list = out.filter((d) => d.due_date >= today || d.summary.pending > 0);
  else if (view === 'otgan') list = out.filter((d) => d.due_date < today).reverse();
  else list = out.filter((d) => d.mine && !d.mine.done);
  res.render('deadlines/list', {
    title: req.t('Muddatlar'), list, years, yearId, departments, deptFilter, view, counts,
    canCreate: perms.isManager(u), own: perms.hasOwnWork(u), canManage: (d) => canManage(u, d),
  });
}));

// --- Yaratish / tahrirlash --------------------------------------------------------------------
async function formCtx(req, values, errors, d = null) {
  return {
    title: d ? req.t('Muddatni tahrirlash') : req.t('Yangi muddat'), d, values, errors,
    years: (await repo.allYears()).filter((y) => perms.yearEditable(req.user, y) || (d && y.id === d.year_id)),
    departments: await perms.managedDepartments(req.user), docLangs: LANGS, remindDays: REMIND_DAYS,
  };
}

function readForm(req) {
  const f = new Form(req.body);
  f.choice('kind', DEADLINE_KINDS, { label: 'Muddat turi' });
  f.str('title', { max: 200, label: 'Nomi' });
  if (!f.data.title && f.data.kind) f.data.title = req.t(DEADLINE_KINDS[f.data.kind]);
  f.date('due_date', { required: true, label: 'Muddat (sana)' });
  f.int('year_id', { required: true, min: 1, max: 2147483646, label: 'O‘quv yili' });
  f.choice('semester', ['1', '2'], { required: false });
  f.data.semester = f.data.semester ? Number(f.data.semester) : null;
  f.str('note', { max: 2000, multiline: true, label: 'Izoh' });
  const pickMany = (name, allowed) => [].concat(req.body[name] || []).map(String).filter((x) => allowed.map(String).includes(x));
  f.data.langs = [...new Set(pickMany('langs', LANGS))];
  if (dl.DOC_KINDS.includes(f.data.kind) && !f.data.langs.length) f.error('langs', 'Kamida bitta tilni tanlang.');
  if (!f.data.langs.length) f.data.langs = ['uz'];
  f.data.remind_days = [...new Set(pickMany('remind_days', REMIND_DAYS).map(Number))].sort((a, b) => b - a);
  f.data.announce = req.body.announce === '1';
  // Kafedra: admin — tanlaydi (bo'sh — barcha kafedralar), mudir — faqat o'ziniki
  if (perms.isAdmin(req.user)) {
    const v = String(req.body.department_id || '');
    f.data.department_id = v ? intId(v) : null;
    if (v && !f.data.department_id) f.error('department_id', 'Noto‘g‘ri tanlov.');
  } else {
    f.data.department_id = req.user.department_id;
  }
  return f;
}

async function validateYear(req, f) {
  if (!f.data.year_id) return null;
  const y = await repo.getYear(f.data.year_id);
  if (!y) f.error('year_id', 'Noto‘g‘ri tanlov.');
  else if (!perms.yearEditable(req.user, y)) f.error('year_id', 'Bu o‘quv yili yakunlangan.');
  return y;
}

r.get('/muddatlar/yangi', managers, wrap(async (req, res) => {
  const kind = DEADLINE_KINDS[req.query.kind] ? req.query.kind : 'sillabus';
  res.render('deadlines/form', await formCtx(req, {
    kind, year_id: req.year && req.year.id, langs: ['uz'], remind_days: [7, 3, 1, 0], announce: true, department_id: perms.isAdmin(req.user) ? '' : req.user.department_id,
  }, {}));
}));

r.post('/muddatlar/yangi', managers, wrap(async (req, res) => {
  const f = readForm(req);
  await validateYear(req, f);
  if (f.data.department_id && !perms.canManageCatalog(req.user, f.data.department_id)) f.error('department_id', 'Noto‘g‘ri tanlov.');
  if (!f.ok) return res.status(400).render('deadlines/form', await formCtx(req, f.data, f.errors));
  const { announce, ...data } = f.data;
  const id = await insert('deadlines', { ...data, created_by: req.user.id });
  await sec.log(req, 'deadline', `Muddat belgilandi: ${data.title} (${dl.fmt(data.due_date)})`);
  const d = await dl.getDeadline(id);
  let n = 0;
  if (announce) n = await dl.announce(d);
  dl.invalidate();
  req.flash('success', n ? req.t('Muddat belgilandi. {n} nafar xodimga xabar yuborildi.', { n }) : req.t('Muddat belgilandi.'));
  res.redirect(`/muddatlar/${id}`);
}));

r.get('/muddatlar/:id(\\d+)/tahrir', managers, wrap(async (req, res) => {
  const d = await deadlineOr404(req);
  perms.ensure(canManage(req.user, d));
  res.render('deadlines/form', await formCtx(req, { ...d, department_id: d.department_id || '', announce: false }, {}, d));
}));

r.post('/muddatlar/:id(\\d+)/tahrir', managers, wrap(async (req, res) => {
  const d = await deadlineOr404(req);
  perms.ensure(canManage(req.user, d));
  if (!perms.isAdmin(req.user)) req.body.department_id = d.department_id;
  const f = readForm(req);
  await validateYear(req, f);
  if (f.data.department_id && !perms.canManageCatalog(req.user, f.data.department_id)) f.error('department_id', 'Noto‘g‘ri tanlov.');
  if (!f.ok) return res.status(400).render('deadlines/form', await formCtx(req, f.data, f.errors, d));
  const { announce, ...data } = f.data;
  await update('deadlines', d.id, { ...data, updated_at: new Date() });
  await sec.log(req, 'deadline', `Muddat o‘zgartirildi: ${data.title} (${dl.fmt(data.due_date)})`);
  if (announce) await dl.announce(await dl.getDeadline(d.id));
  dl.invalidate();
  req.flash('success', 'O‘zgarishlar saqlandi.');
  res.redirect(`/muddatlar/${d.id}`);
}));

r.post('/muddatlar/:id(\\d+)/ochirish', managers, wrap(async (req, res) => {
  const d = await deadlineOr404(req);
  perms.ensure(canManage(req.user, d));
  await run('DELETE FROM deadlines WHERE id = ?', d.id);
  await sec.log(req, 'deadline_delete', `Muddat o‘chirildi: ${d.title}`);
  dl.invalidate();
  req.flash('info', 'Muddat o‘chirildi.');
  res.redirect('/muddatlar');
}));

// --- Ko'rish, eslatma, belgilash -------------------------------------------------------------
r.get('/muddatlar/:id(\\d+)', wrap(async (req, res) => {
  const u = req.user;
  const d = await deadlineOr404(req);
  const deptFilter = (perms.isAdmin(u) || perms.isStudy(u)) && intId(req.query.dept) ? intId(req.query.dept) : null;
  const rows = await dl.evaluate(d, await dl.audience(d, scopeDept(u, deptFilter)));
  decorate(d, rows, u);
  const full = perms.isSupervisor(u);
  const holat = ['bajarilgan', 'bajarilmagan'].includes(req.query.holat) ? req.query.holat : '';
  let shown = full ? rows.filter((x) => x.applicable) : rows.filter((x) => x.user.id === u.id);
  if (holat) shown = shown.filter((x) => (holat === 'bajarilgan' ? x.done : !x.done));
  shown.sort((a, b) => Number(a.done) - Number(b.done) || a.user.full_name.localeCompare(b.user.full_name));
  const na = full ? rows.filter((x) => !x.applicable) : [];
  const cooldown = d.last_manual_remind_at ? Math.max(0, MANUAL_REMIND_MIN - Math.floor((Date.now() - Date.parse(d.last_manual_remind_at)) / 60000)) : 0;
  res.render('deadlines/detail', {
    title: d.title, d, rows: shown, na, full, holat, canManage: canManage(u, d), cooldown,
    departments: perms.isAdmin(u) || perms.isStudy(u) ? (d.department_id ? [] : await perms.scopedDepartments(u)) : [], deptFilter,
    semesters: SEMESTERS,
  });
}));

r.post('/muddatlar/:id(\\d+)/eslatma', managers, wrap(async (req, res) => {
  const d = await deadlineOr404(req);
  perms.ensure(canManage(req.user, d) || (perms.isMudir(req.user) && !d.department_id));
  const claimed = await get(`UPDATE deadlines SET last_manual_remind_at = now() WHERE id = ?
      AND (last_manual_remind_at IS NULL OR last_manual_remind_at < now() - make_interval(mins => ?)) RETURNING id`, d.id, MANUAL_REMIND_MIN);
  if (!claimed) {
    req.flash('error', req.t('Eslatma yaqinda yuborilgan. Qayta yuborish {n} daqiqadan keyin mumkin.', { n: MANUAL_REMIND_MIN }));
    return res.redirect(`/muddatlar/${d.id}`);
  }
  const n = await dl.remind(d, { deptLimit: perms.isAdmin(req.user) ? null : req.user.department_id });
  await sec.log(req, 'deadline_remind', `Eslatma yuborildi: ${d.title} (${n} nafar)`);
  req.flash(n ? 'success' : 'info', n ? req.t('{n} nafar xodimga eslatma yuborildi.', { n }) : req.t('Hamma bajargan — eslatma kerak emas.'));
  res.redirect(`/muddatlar/${d.id}`);
}));

r.post('/muddatlar/:id(\\d+)/belgilash', wrap(async (req, res) => {
  const d = await deadlineOr404(req);
  const u = req.user;
  perms.ensure(d.kind === 'boshqa' && perms.hasOwnWork(u) && (!d.department_id || d.department_id === u.department_id) && !d.year_closed);
  if (req.body.done === '1') {
    await run('INSERT INTO deadline_marks (deadline_id, user_id) VALUES (?, ?) ON CONFLICT DO NOTHING', d.id, u.id);
    req.flash('success', 'Bajarildi deb belgilandi.');
  } else {
    await run('DELETE FROM deadline_marks WHERE deadline_id = ? AND user_id = ?', d.id, u.id);
    req.flash('info', 'Belgi olib tashlandi.');
  }
  dl.invalidate(u.id);
  res.redirect(`/muddatlar/${d.id}`);
}));

module.exports = r;
