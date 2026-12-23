'use strict';
const express = require('express');
const { all, get } = require('../db');
const repo = require('../lib/repo');
const perms = require('../lib/perms');
const dl = require('../lib/deadlines');
const { wrap, safeNext } = require('../middleware');

const r = express.Router();

r.get('/', wrap(async (req, res) => {
  const year = req.year;
  const u = req.user;
  if (!year) return res.render('dashboard/empty');
  const ctx = { year, me: null, dept: null, steps: null };

  if (perms.hasOwnWork(u)) {
    ctx.me = await repo.teacherYearSummary(u.id, year.id);
    ctx.myPlan = await get('SELECT * FROM personal_plans WHERE teacher_id = ? AND year_id = ?', u.id, year.id);
    const cps = await repo.calendarPlans('p.teacher_id = ? AND p.year_id = ?', u.id, year.id);
    ctx.myCalendars = cps.slice(0, 6);
    ctx.calendarProgress = cps.length ? Math.round(cps.reduce((s, p) => s + p.progress, 0) / cps.length) : 0;
    ctx.myRecent = (await all('SELECT * FROM works WHERE teacher_id = ? AND year_id = ? ORDER BY updated_at DESC LIMIT 5', u.id, year.id))
      .map(repo.decorateWork);
    // Boshlash uchun qadamlar
    const works = ctx.me.uslubiy.total + ctx.me.ilmiy.total + ctx.me.manaviy.total;
    ctx.steps = [
      { done: ctx.me.loadsCount > 0, title: 'O‘quv yuklamani kiriting', text: 'Fanlar, guruhlar va soatlar — shaxsiy ish rejaning 1-bo‘limi', href: '/oquv/ish-reja' },
      { done: ctx.me.calendar > 0, title: 'Kalendar reja tuzing', text: 'Har bir guruh uchun mavzular va soatlar', href: '/oquv/kalendar/yangi' },
      { done: works > 0, title: 'Rejadagi ishlarni qo‘shing', text: 'Qo‘llanma, maqola, tadbirlar', href: '/ishlar/uslubiy/yangi' },
      { done: ctx.me.loadsCount > 0 && res.locals.missingDocs === 0, title: 'Sillabus va fan dasturini yuklang',
        text: res.locals.missingDocs ? `${res.locals.missingDocs} ta fanning hujjati yetishmaydi` : 'Har bir fan uchun bir martalik', href: '/oquv/sillabuslar' },
      { done: Boolean(ctx.myPlan && ['submitted', 'approved'].includes(ctx.myPlan.status)), title: 'Ish rejani mudirga yuboring', text: 'Tasdiqlangach PDF hisobot tayyor', href: '/oquv/ish-reja' },
    ];
    ctx.stepsDone = ctx.steps.filter((s) => s.done).length;
  }

  if (perms.isSupervisor(u)) {
    const teachers = await perms.visibleTeachers(u);
    const ids = teachers.map((t) => t.id);
    const rows = [];
    for (const t of teachers) rows.push({ t: repo.decorateUser(t), s: await repo.teacherYearSummary(t.id, year.id) });
    rows.sort((a, b) => b.s.overall - a.s.overall);
    const base = 'FROM works w JOIN users t ON t.id = w.teacher_id WHERE w.year_id = ? AND w.teacher_id = ANY(?::int[])';
    const sections = {};
    for (const s of ['uslubiy', 'ilmiy', 'manaviy']) {
      sections[s] = await get(`SELECT COUNT(*) AS total, COUNT(*) FILTER (WHERE w.status = 'done') AS done ${base} AND w.section = ?`, year.id, ids, s);
    }
    const pendingUsers = perms.isAdmin(u)
      ? await all("SELECT u.*, d.name AS department_name FROM users u LEFT JOIN departments d ON d.id = u.department_id WHERE u.status = 'pending' ORDER BY u.created_at")
      : perms.isMudir(u) ? await all("SELECT * FROM users WHERE status = 'pending' AND department_id = ? ORDER BY created_at", u.department_id || 0) : [];
    ctx.dept = {
      teachers: teachers.length,
      rows: rows.slice(0, 8),
      avg: rows.length ? Math.round((rows.reduce((s, x) => s + x.s.overall, 0) / rows.length) * 10) / 10 : 0,
      sections,
      files: (await get(`SELECT COUNT(*) AS n ${base} AND w.file_path <> ''`, year.id, ids)).n,
      pending: (await all(`SELECT w.*, t.full_name AS teacher_name ${base} AND w.status = 'done' AND w.review_status = 'pending'
                    AND w.teacher_id <> ? ORDER BY w.created_at DESC LIMIT 6`, year.id, ids, u.id)).map(repo.decorateWork),
      pendingCount: (await get(`SELECT COUNT(*) AS n ${base} AND w.status = 'done' AND w.review_status = 'pending' AND w.teacher_id <> ?`, year.id, ids, u.id)).n,
      plansSubmitted: await all(`SELECT p.*, u.full_name FROM personal_plans p JOIN users u ON u.id = p.teacher_id
                           WHERE p.year_id = ? AND p.status = 'submitted' AND p.teacher_id = ANY(?::int[]) AND p.teacher_id <> ?`, year.id, ids, u.id),
      recent: (await all(`SELECT w.*, t.full_name AS teacher_name ${base} AND w.file_path <> '' ORDER BY w.created_at DESC LIMIT 6`, year.id, ids))
        .map(repo.decorateWork),
      pendingUsers: perms.isStudy(u) ? [] : pendingUsers,
    };
  }
  // Yaqin muddatlar: o'qituvchiga — o'z holati, rahbarlarga — bajarilish ko'rsatkichi
  const today = dl.todayStr();
  const own = perms.hasOwnWork(u) ? await dl.forUser(u, { horizonDays: 45, pastDays: 14 }) : [];
  const mineById = new Map(own.map((x) => [x.d.id, x.mine]));
  let list = [];
  if (perms.isSupervisor(u)) {
    for (const d of (await dl.visible(u, { yearId: year.id })).filter((x) => dl.daysLeft(x.due_date, today) >= -14)) {
      const summary = dl.summarize(await dl.evaluate(d, await dl.audience(d, perms.isAdmin(u) || perms.isStudy(u) ? null : u.department_id)));
      if (summary.pending || d.due_date >= today) list.push({ d, summary, mine: mineById.get(d.id) || null, daysLeft: dl.daysLeft(d.due_date, today) });
    }
  } else {
    list = own.filter((x) => !x.mine.done || x.daysLeft >= 0);
  }
  ctx.deadlines = list.slice(0, 5);
  ctx.deadlinesMore = Math.max(0, list.length - 5);
  res.render('dashboard/index', ctx);
}));

r.post('/oquv-yili', wrap(async (req, res) => {
  const y = await repo.getYear(req.body.year);
  if (y) req.session.yearId = y.id;
  res.redirect(safeNext(req.body.next, '/').split('?')[0]);
}));

module.exports = r;
