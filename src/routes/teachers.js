'use strict';
const express = require('express');
const { all, get } = require('../db');
const repo = require('../lib/repo');
const perms = require('../lib/perms');
const { requireRole, wrap, intId } = require('../middleware');
const { SECTIONS } = require('../constants');

const r = express.Router();

r.get('/oqituvchilar', requireRole('admin', 'mudir', 'oquv'), (req, res) => {
  res.redirect(`/kuzatuv${req.url.includes('?') ? req.url.slice(req.url.indexOf('?')) : ''}`);
});

/** O'qituvchi sahifasi: rahbarlar uchun to'liq kuzatuv, o'qituvchining o'zi uchun — «Mening ishlarim» */
async function teacherPage(req, res, teacher, { own = false } = {}) {
  const year = req.year;
  const tabs = ['umumiy', 'yuklama', 'kalendar', 'uslubiy', 'ilmiy', 'manaviy', 'fayllar', 'faoliyat'];
  const tab = tabs.includes(req.query.tab) ? req.query.tab : 'umumiy';
  const works = year ? (await all('SELECT * FROM works WHERE teacher_id = ? AND year_id = ? ORDER BY created_at DESC', teacher.id, year.id))
    .map(repo.decorateWork) : [];
  const files = (await all(`SELECT w.*, y.name AS year_name FROM works w JOIN academic_years y ON y.id = w.year_id
                            WHERE w.teacher_id = ? AND w.file_path <> '' ORDER BY w.created_at DESC`, teacher.id)).map(repo.decorateWork);
  const subjectDocs = await all(`SELECT d.*, s.name AS subject_name, y.name AS year_name FROM subject_documents d JOIN subjects s ON s.id = d.subject_id
                                 JOIN academic_years y ON y.id = d.year_id
                                 WHERE d.uploaded_by = ? ORDER BY d.created_at DESC`, teacher.id);
  const activity = tab === 'faoliyat'
    ? await all('SELECT * FROM activity_log WHERE user_id = ? ORDER BY id DESC LIMIT 100', teacher.id)
    : await all('SELECT * FROM activity_log WHERE user_id = ? ORDER BY id DESC LIMIT 6', teacher.id);
  const history = [];
  for (const y of (await repo.allYears()).slice(0, 6)) history.push({ year: y, s: await repo.teacherYearSummary(teacher.id, y.id) });
  res.render('teachers/detail', {
    teacher, year, tab, own, files, subjectDocs, activity, history,
    summary: year ? await repo.teacherYearSummary(teacher.id, year.id) : null,
    plan: year ? await get('SELECT * FROM personal_plans WHERE teacher_id = ? AND year_id = ?', teacher.id, year.id) : null,
    loads: year ? await repo.loadsFor(teacher.id, year.id) : [],
    calendars: year ? await repo.calendarPlans('p.teacher_id = ? AND p.year_id = ?', teacher.id, year.id) : [],
    sections: Object.entries(SECTIONS).map(([key, s]) => ({ key, label: s.label, items: works.filter((w) => w.section === key) })),
    canReview: perms.canReview(req.user, teacher),
    canEditUser: perms.isAdmin(req.user) || (perms.isMudir(req.user) && teacher.role === 'teacher' && teacher.department_id === req.user.department_id),
    lastSeen: (await get("SELECT MAX(created_at) AS t FROM activity_log WHERE user_id = ? AND action NOT IN ('login_failed', 'login_blocked')", teacher.id)).t,
  });
}

r.get('/oqituvchilar/:id', wrap(async (req, res) => {
  const teacher = await repo.getUser(intId(req.params.id));
  if (!teacher) throw new perms.NotFound();
  perms.ensureView(req.user, teacher);
  if (teacher.id === req.user.id) return res.redirect(`/mening-ishlarim${req.url.includes('?') ? req.url.slice(req.url.indexOf('?')) : ''}`);
  await teacherPage(req, res, teacher);
}));

module.exports = r;
module.exports.teacherPage = teacherPage;
