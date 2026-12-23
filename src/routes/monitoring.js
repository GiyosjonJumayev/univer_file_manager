'use strict';
/** Kuzatuv: har bir o'qituvchining bajargan ishlari, holati va e'tibor talab qiladigan jihatlar */
const express = require('express');
const { all } = require('../db');
const repo = require('../lib/repo');
const perms = require('../lib/perms');
const { requireRole, wrap, intId } = require('../middleware');

const r = express.Router();
const DAY = 24 * 3600 * 1000;

function warningsFor(s, plan, extra) {
  const w = [];
  if (!s.loadsCount) w.push({ tone: 'bad', text: 'O‘quv yuklama kiritilmagan' });
  else if (!s.calendar) w.push({ tone: 'warn', text: 'Kalendar reja tuzilmagan' });
  if (!plan || plan.status === 'draft') w.push({ tone: 'warn', text: 'Ish reja yuborilmagan' });
  if (plan && plan.status === 'returned') w.push({ tone: 'bad', text: 'Ish reja qaytarilgan' });
  if (plan && plan.status === 'submitted') w.push({ tone: 'info', text: 'Ish reja tasdiqlashni kutmoqda' });
  if (extra.noFile) w.push({ tone: 'warn', text: `${extra.noFile} ta bajarilgan ishga fayl biriktirilmagan` });
  if (extra.pending) w.push({ tone: 'info', text: `${extra.pending} ta ish tekshiruvni kutmoqda` });
  if (!extra.lastSeen) w.push({ tone: 'muted', text: 'Tizimga hali kirmagan' });
  else if (Date.now() - new Date(extra.lastSeen).getTime() > 30 * DAY) w.push({ tone: 'muted', text: '30 kundan ortiq faol emas' });
  return w;
}

r.get('/kuzatuv', requireRole('admin', 'mudir', 'oquv'), wrap(async (req, res) => {
  const year = req.year;
  const wide = perms.isAdmin(req.user) || perms.isStudy(req.user);
  const dept = wide ? intId(req.query.dept) || 0 : 0;
  const q = String(req.query.q || '').trim().toLowerCase();
  const filter = ['muammo', 'yaxshi'].includes(req.query.f) ? req.query.f : '';
  const sort = ['progress', 'faollik', 'name'].includes(req.query.sort) ? req.query.sort : 'name';
  let teachers = await perms.visibleTeachers(req.user, { departmentId: dept });
  if (q) teachers = teachers.filter((t) => `${t.full_name} ${t.position}`.toLowerCase().includes(q));
  const ids = teachers.map((t) => t.id);
  const yid = year ? year.id : 0;
  const [plans, seen, noFile, pending] = await Promise.all([
    all('SELECT * FROM personal_plans WHERE year_id = ? AND teacher_id = ANY(?::int[])', yid, ids),
    all('SELECT user_id, MAX(created_at) AS t FROM activity_log WHERE user_id = ANY(?::int[]) AND action NOT IN (\'login_failed\', \'login_blocked\') GROUP BY user_id', ids),
    all(`SELECT teacher_id, COUNT(*) AS n FROM works WHERE year_id = ? AND teacher_id = ANY(?::int[]) AND status = 'done'
         AND file_path = '' AND section <> 'manaviy' GROUP BY teacher_id`, yid, ids),
    all(`SELECT teacher_id, COUNT(*) AS n FROM works WHERE year_id = ? AND teacher_id = ANY(?::int[]) AND status = 'done'
         AND review_status = 'pending' GROUP BY teacher_id`, yid, ids),
  ]);
  const by = (rows, key = 'teacher_id', val = 'n') => Object.fromEntries(rows.map((x) => [x[key], x[val]]));
  const planBy = Object.fromEntries(plans.map((p) => [p.teacher_id, p]));
  const seenBy = by(seen, 'user_id', 't');
  const noFileBy = by(noFile);
  const pendingBy = by(pending);
  let rows = [];
  for (const t of teachers) {
    const s = year ? await repo.teacherYearSummary(t.id, yid) : null;
    const extra = { lastSeen: seenBy[t.id], noFile: noFileBy[t.id] || 0, pending: pendingBy[t.id] || 0 };
    rows.push({ t: repo.decorateUser(t), s, plan: planBy[t.id], ...extra, warnings: s ? warningsFor(s, planBy[t.id], extra) : [] });
  }
  const problems = rows.filter((x) => x.warnings.some((w) => ['bad', 'warn'].includes(w.tone))).length;
  if (filter === 'muammo') rows = rows.filter((x) => x.warnings.some((w) => ['bad', 'warn'].includes(w.tone)));
  if (filter === 'yaxshi') rows = rows.filter((x) => !x.warnings.some((w) => ['bad', 'warn'].includes(w.tone)));
  if (sort === 'progress') rows.sort((a, b) => (b.s ? b.s.overall : 0) - (a.s ? a.s.overall : 0));
  if (sort === 'faollik') rows.sort((a, b) => String(b.lastSeen || '').localeCompare(String(a.lastSeen || '')));
  const recent = await all(`SELECT l.*, u.full_name FROM activity_log l JOIN users u ON u.id = l.user_id
                            WHERE l.user_id = ANY(?::int[]) AND l.action NOT IN ('login','logout','pdf','download','excel','login_failed','login_blocked','credentials_view')
                            ORDER BY l.id DESC LIMIT 12`, ids);
  res.render('monitoring/index', {
    rows, year, dept, q: req.query.q || '', filter, sort, problems, total: teachers.length, recent,
    departments: wide ? await all('SELECT * FROM departments ORDER BY name') : null,
  });
}));

module.exports = r;
