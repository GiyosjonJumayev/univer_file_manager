'use strict';
const express = require('express');
const { ZipArchive } = require('archiver');
const { all, get, run, insert, update, tx } = require('../db');
const repo = require('../lib/repo');
const perms = require('../lib/perms');
const sec = require('../lib/security');
const h = require('../lib/helpers');
const { Form } = require('../lib/form');
const { wrap, intId } = require('../middleware');
const { LESSON_TYPES, SEMESTERS } = require('../constants');
const filters = require('../lib/filters');
const { like } = require('../lib/helpers');

const r = express.Router();

async function planOr404(id) {
  const p = await repo.calendarPlan(intId(id));
  if (!p) throw new perms.NotFound();
  p.teacher = await repo.getUser(p.teacher_id);
  p.year = await repo.getYear(p.year_id);
  return p;
}

/** Formadagi mavzular ro'yxatini tozalash (bo'sh nomli qatorlar tashlab yuboriladi) */
function parseTopics(body) {
  const raw = body.topics ? Object.values(body.topics) : [];
  const errors = [];
  const topics = [];
  raw.slice(0, 300).forEach((t, i) => {
    if (!t || typeof t !== 'object') return;
    const title = String(t.title || '').replace(/\s+/g, ' ').trim();
    const del = t.del === '1' || t.del === 'on';
    if (!title || del) {
      if (intId(t.id)) topics.push({ id: intId(t.id), del: true });
      return;
    }
    const int = (v, max) => {
      const s = String(v ?? '').trim();
      if (s === '') return null;
      const n = Number(s);
      return Number.isInteger(n) && n >= 0 && n <= max ? n : NaN;
    };
    const item = {
      id: intId(t.id), ord: int(t.ord, 1000) || i + 1, title: title.slice(0, 500),
      content: String(t.content || '').trim().slice(0, 4000), plan_hours: int(t.plan_hours, 100) ?? 0,
      fact_hours: int(t.fact_hours, 100),
      fact_date: /^\d{4}-\d{2}-\d{2}$/.test(String(t.fact_date || '')) ? t.fact_date : null,
    };
    if (Number.isNaN(item.plan_hours) || Number.isNaN(item.fact_hours) || Number.isNaN(item.ord)) errors.push(`${i + 1}-mavzu: soat noto‘g‘ri.`);
    topics.push(item);
  });
  return { topics, errors };
}

async function formView(res, ctx, status = 200) {
  const { teacher } = ctx;
  res.status(status).render('calendar/form', {
    errors: {}, topicErrors: [], reviewer: false, ...ctx, lessonTypes: LESSON_TYPES, semesters: SEMESTERS,
    subjects: await all('SELECT * FROM subjects WHERE department_id = ? ORDER BY lower(name)', teacher.department_id || 0),
    groups: await all('SELECT * FROM study_groups WHERE department_id = ? AND is_active ORDER BY course, name', teacher.department_id || 0),
    copySources: ctx.creating ? await repo.calendarPlans('p.teacher_id = ?', teacher.id) : [],
  });
}

r.get('/oquv/kalendar', wrap(async (req, res) => {
  const year = req.year;
  const u = req.user;
  let teacher = null;
  let teachers;
  if (req.query.teacher) {
    teacher = await repo.getUser(intId(req.query.teacher));
    if (!teacher) throw new perms.NotFound();
    perms.ensureView(u, teacher);
    teachers = [teacher];
  } else if (perms.hasOwnWork(u)) {
    teacher = u;
    teachers = [u];
  } else {
    teachers = await perms.visibleTeachers(u);
  }
  const sem = ['1', '2'].includes(req.query.semester) ? Number(req.query.semester) : 0;
  const type = LESSON_TYPES[req.query.type] ? req.query.type : '';
  let where = 'p.year_id = ? AND p.teacher_id = ANY(?::int[])';
  const p = [year ? year.id : 0, teachers.map((t) => t.id)];
  if (sem) { where += ' AND p.semester = ?'; p.push(sem); }
  if (type) { where += ' AND p.lesson_type = ?'; p.push(type); }
  const q = String(req.query.q || '').trim().slice(0, 100);
  const dir = String(req.query.dir || '').trim().slice(0, 255);
  if (q) { where += ' AND (s.name ILIKE ? OR g.name ILIKE ?)'; p.push(like(q), like(q)); }
  if (dir) { where += ' AND g.direction = ?'; p.push(dir); }
  const plans = await repo.calendarPlans(where, ...p);
  const groups = new Map();
  for (const pl of plans) {
    const k = `${pl.teacher_id}|${pl.subject_id}|${pl.semester}|${pl.lesson_type}`;
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(pl);
  }
  res.render('calendar/list', {
    blocks: [...groups.values()].map((v) => ({ head: v[0], plans: v })), teacher, year, semester: sem, type, count: plans.length, q, dir,
    directions: await filters.directionsFor(teachers.map((x) => x.department_id).filter(Boolean)),
    supervisorView: !teacher || teacher.id !== u.id,
    canCreate: Boolean(teacher && year && perms.hasOwnWork(teacher) && perms.canManageTeacher(u, teacher) && perms.yearEditable(u, year)),
  });
}));

async function createContext(req) {
  const year = req.year;
  if (!year) throw new perms.NotFound();
  const teacher = req.query.teacher ? await repo.getUser(intId(req.query.teacher)) : req.user;
  if (!teacher) throw new perms.NotFound();
  perms.ensureEdit(req.user, teacher, year);
  perms.ensure(perms.hasOwnWork(teacher));
  return { teacher, year };
}

r.get('/oquv/kalendar/yangi', wrap(async (req, res) => {
  const { teacher, year } = await createContext(req);
  await formView(res, { teacher, year, creating: true, values: { semester: 1, lesson_type: 'maruza', group_ids: [] }, topics: [] });
}));

r.post('/oquv/kalendar/yangi', wrap(async (req, res) => {
  const { teacher, year } = await createContext(req);
  const subjects = await all('SELECT id FROM subjects WHERE department_id = ?', teacher.department_id || 0);
  const groupsAll = await all('SELECT * FROM study_groups WHERE department_id = ?', teacher.department_id || 0);
  const f = new Form(req.body);
  f.choice('subject_id', subjects.map((s) => String(s.id)), { label: 'Fan' });
  f.choice('lesson_type', LESSON_TYPES, { label: 'Mashg‘ulot turi' });
  f.choice('semester', ['1', '2'], { label: 'Semestr' });
  f.int('allocated_hours', { min: 0, max: 1000, def: 0 });
  f.str('faculty', { max: 255 });
  f.str('semester_label', { max: 30 });
  const gids = f.ids('group_ids', groupsAll.map((g) => g.id));
  if (!gids.length) f.error('group_ids', 'Kamida bitta guruh tanlang.');
  let { topics, errors: topicErrors } = parseTopics(req.body);
  topics = topics.filter((t) => !t.del);
  const copyFrom = intId(req.body.copy_from);
  if (!topics.length && copyFrom) {
    const src = await get('SELECT * FROM calendar_plans WHERE id = ? AND teacher_id = ?', copyFrom, teacher.id);
    if (src) topics = (await repo.topicsFor(src.id)).map((t) => ({ ord: t.ord, title: t.title, content: t.content, plan_hours: t.plan_hours }));
  }
  if (!f.ok || topicErrors.length) {
    return formView(res, { teacher, year, creating: true, values: { ...f.data, group_ids: gids, copy_from: copyFrom }, errors: f.errors, topicErrors, topics }, 400);
  }
  const created = [];
  const skipped = [];
  await tx(async () => {
    for (const gid of gids) {
      const g = groupsAll.find((x) => x.id === gid);
      const id = await insert('calendar_plans', {
        teacher_id: teacher.id, year_id: year.id, semester: Number(f.data.semester), subject_id: Number(f.data.subject_id),
        group_id: gid, lesson_type: f.data.lesson_type,
        allocated_hours: f.data.allocated_hours || topics.reduce((s, t) => s + (t.plan_hours || 0), 0),
        faculty: f.data.faculty || g.faculty || teacher.department_faculty || '', semester_label: f.data.semester_label,
      }, { onConflict: 'ON CONFLICT (teacher_id, year_id, semester, subject_id, group_id, lesson_type) DO NOTHING' });
      if (!id) { skipped.push(g.name); continue; }
      let i = 0;
      for (const t of topics) {
        i += 1;
        await insert('calendar_topics', {
          plan_id: id, ord: t.ord || i, title: t.title, content: t.content || '', plan_hours: t.plan_hours || 0,
          fact_hours: t.fact_hours ?? null, fact_date: t.fact_date || null,
        });
      }
      created.push(id);
    }
  });
  if (skipped.length) req.flash('warning', req.t('Quyidagi guruhlar uchun bunday kalendar reja allaqachon mavjud: {groups}', { groups: skipped.join(', ') }));
  if (created.length) {
    await sec.log(req, 'calendar', `Kalendar reja yaratildi (${created.length} ta guruh)`);
    req.flash('success', req.t('{n} ta guruh uchun kalendar reja yaratildi.', { n: created.length }));
    if (created.length === 1) return res.redirect(`/oquv/kalendar/${created[0]}`);
  }
  res.redirect(teacher.id === req.user.id ? '/oquv/kalendar' : `/oquv/kalendar?teacher=${teacher.id}`);
}));

r.get('/oquv/kalendar/:id', wrap(async (req, res) => {
  const plan = await planOr404(req.params.id);
  perms.ensureView(req.user, plan.teacher);
  res.render('calendar/detail', {
    plan, topics: await repo.topicsFor(plan.id), today: h.today(),
    canEdit: perms.canManageTeacher(req.user, plan.teacher) && perms.yearEditable(req.user, plan.year),
    siblings: await repo.calendarPlans('p.teacher_id = ? AND p.year_id = ? AND p.subject_id = ? AND p.semester = ? AND p.lesson_type = ? AND p.id <> ?',
      plan.teacher_id, plan.year_id, plan.subject_id, plan.semester, plan.lesson_type, plan.id),
  });
}));

r.get('/oquv/kalendar/:id/tahrir', wrap(async (req, res) => {
  const plan = await planOr404(req.params.id);
  perms.ensureEdit(req.user, plan.teacher, plan.year);
  await formView(res, {
    teacher: plan.teacher, year: plan.year, creating: false, plan, values: plan, topics: await repo.topicsFor(plan.id),
    reviewer: perms.canReview(req.user, plan.teacher),
  });
}));

r.post('/oquv/kalendar/:id/tahrir', wrap(async (req, res) => {
  const plan = await planOr404(req.params.id);
  perms.ensureEdit(req.user, plan.teacher, plan.year);
  const reviewer = perms.canReview(req.user, plan.teacher);
  const subjects = await all('SELECT id FROM subjects WHERE department_id = ?', plan.teacher.department_id || 0);
  const f = new Form(req.body);
  f.choice('subject_id', subjects.map((s) => String(s.id)), { label: 'Fan' });
  f.choice('lesson_type', LESSON_TYPES, { label: 'Mashg‘ulot turi' });
  f.choice('semester', ['1', '2'], { label: 'Semestr' });
  f.int('allocated_hours', { min: 0, max: 1000, def: 0 });
  f.str('faculty', { max: 255 });
  f.str('semester_label', { max: 30 });
  if (reviewer) f.str('head_conclusion', { max: 3000, multiline: true });
  const { topics, errors: topicErrors } = parseTopics(req.body);
  if (f.ok) {
    const dup = await get(`SELECT id FROM calendar_plans WHERE teacher_id=? AND year_id=? AND semester=? AND subject_id=? AND group_id=? AND lesson_type=? AND id<>?`,
      plan.teacher_id, plan.year_id, Number(f.data.semester), Number(f.data.subject_id), plan.group_id, f.data.lesson_type, plan.id);
    if (dup) f.error('subject_id', 'Bu guruh uchun shunday kalendar reja allaqachon mavjud.');
  }
  if (!f.ok || topicErrors.length) {
    return formView(res, { teacher: plan.teacher, year: plan.year, creating: false, plan, values: { ...plan, ...f.data }, errors: f.errors, topicErrors, topics: topics.filter((t) => !t.del), reviewer }, 400);
  }
  const existing = new Set((await repo.topicsFor(plan.id)).map((t) => t.id));
  await tx(async () => {
    await update('calendar_plans', plan.id, { ...f.data, semester: Number(f.data.semester), subject_id: Number(f.data.subject_id), updated_at: new Date() });
    for (const t of topics) {
      if (t.id && !existing.has(t.id)) continue; // boshqa rejaga tegishli id — e'tiborsiz
      if (t.del) { if (t.id) await run('DELETE FROM calendar_topics WHERE id = ? AND plan_id = ?', t.id, plan.id); continue; }
      const row = { ord: t.ord, title: t.title, content: t.content, plan_hours: t.plan_hours, fact_hours: t.fact_hours, fact_date: t.fact_date };
      if (t.id) await update('calendar_topics', t.id, row); else await insert('calendar_topics', { ...row, plan_id: plan.id });
    }
  });
  await sec.log(req, 'calendar', `Kalendar reja tahrirlandi: ${plan.subject_name} — ${plan.group_name}`);
  req.flash('success', 'Kalendar reja saqlandi.');
  res.redirect(`/oquv/kalendar/${plan.id}`);
}));

r.post('/oquv/kalendar/:id/ochirish', wrap(async (req, res) => {
  const plan = await planOr404(req.params.id);
  perms.ensureEdit(req.user, plan.teacher, plan.year);
  await run('DELETE FROM calendar_plans WHERE id = ?', plan.id);
  await sec.log(req, 'calendar_delete', `Kalendar reja o‘chirildi: ${plan.subject_name} — ${plan.group_name}`);
  req.flash('success', 'Kalendar reja o‘chirildi.');
  res.redirect(plan.teacher_id === req.user.id ? '/oquv/kalendar' : `/oquv/kalendar?teacher=${plan.teacher_id}`);
}));

const copyCandidates = (plan) => all(`SELECT * FROM study_groups WHERE department_id = ? AND is_active AND id NOT IN (
      SELECT group_id FROM calendar_plans WHERE teacher_id=? AND year_id=? AND semester=? AND subject_id=? AND lesson_type=?)
    ORDER BY course, name`, plan.teacher.department_id || 0, plan.teacher_id, plan.year_id, plan.semester, plan.subject_id, plan.lesson_type);

r.get('/oquv/kalendar/:id/nusxa', wrap(async (req, res) => {
  const plan = await planOr404(req.params.id);
  perms.ensureEdit(req.user, plan.teacher, plan.year);
  res.render('calendar/copy', { plan, groups: await copyCandidates(plan), error: null });
}));
r.post('/oquv/kalendar/:id/nusxa', wrap(async (req, res) => {
  const plan = await planOr404(req.params.id);
  perms.ensureEdit(req.user, plan.teacher, plan.year);
  const cands = await copyCandidates(plan);
  const gids = new Form(req.body).ids('group_ids', cands.map((g) => g.id));
  if (!gids.length) return res.status(400).render('calendar/copy', { plan, groups: cands, error: 'Kamida bitta guruh tanlang.' });
  const topics = await repo.topicsFor(plan.id);
  await tx(async () => {
    for (const gid of gids) {
      const g = cands.find((x) => x.id === gid);
      const id = await insert('calendar_plans', {
        teacher_id: plan.teacher_id, year_id: plan.year_id, semester: plan.semester, subject_id: plan.subject_id, group_id: gid,
        lesson_type: plan.lesson_type, allocated_hours: plan.allocated_hours, faculty: g.faculty || plan.faculty, semester_label: plan.semester_label,
      });
      for (const t of topics) await insert('calendar_topics', { plan_id: id, ord: t.ord, title: t.title, content: t.content, plan_hours: t.plan_hours });
    }
  });
  await sec.log(req, 'calendar_copy', `Kalendar reja ${gids.length} ta guruhga nusxalandi`);
  req.flash('success', req.t('Kalendar reja {n} ta guruh uchun nusxalandi.', { n: gids.length }));
  res.redirect(`/oquv/kalendar/${plan.id}`);
}));

r.post('/oquv/kalendar/mavzu/:id/bajarildi', wrap(async (req, res) => {
  const t = await get('SELECT * FROM calendar_topics WHERE id = ?', intId(req.params.id));
  if (!t) throw new perms.NotFound();
  const plan = await planOr404(t.plan_id);
  perms.ensureEdit(req.user, plan.teacher, plan.year);
  if (req.body.undo) {
    await update('calendar_topics', t.id, { fact_hours: null, fact_date: null });
  } else {
    const d = /^\d{4}-\d{2}-\d{2}$/.test(String(req.body.date || '')) ? req.body.date : h.today();
    const hrs = Number(req.body.hours);
    await update('calendar_topics', t.id, { fact_date: d, fact_hours: Number.isInteger(hrs) && hrs >= 0 && hrs <= 100 ? hrs : t.plan_hours });
  }
  res.redirect(`/oquv/kalendar/${plan.id}#t${t.id}`);
}));

r.get('/oquv/kalendar/:id/pdf', wrap(async (req, res) => {
  const plan = await planOr404(req.params.id);
  perms.ensureView(req.user, plan.teacher);
  const { buildCalendarPdf } = require('../pdf/kalendar');
  const buf = await buildCalendarPdf(plan);
  await sec.log(req, 'pdf', `Kalendar reja PDF: ${plan.subject_name} — ${plan.group_name}`);
  res.type('application/pdf');
  res.setHeader('Content-Disposition', `${req.query.view ? 'inline' : 'attachment'}; filename="Kalendar_reja_${h.slug(plan.subject_name)}_${h.slug(plan.group_name)}_${plan.lesson_type}.pdf"`);
  res.send(buf);
}));

/** Barcha kalendar rejalar — har bir guruh alohida PDF, bitta ZIP ichida */
r.get('/oquv/kalendar-zip', wrap(async (req, res) => {
  const year = req.year;
  const teacher = req.query.teacher ? await repo.getUser(intId(req.query.teacher)) : req.user;
  if (!teacher || !year) throw new perms.NotFound();
  perms.ensureView(req.user, teacher);
  const plans = await repo.calendarPlans('p.teacher_id = ? AND p.year_id = ?', teacher.id, year.id);
  if (!plans.length) {
    req.flash('info', 'Yuklab olish uchun kalendar rejalar mavjud emas.');
    return res.redirect('/oquv/kalendar');
  }
  const { buildCalendarPdf } = require('../pdf/kalendar');
  const files = [];
  for (const p of plans) {
    p.teacher = teacher;
    p.year = year;
    files.push([`${h.slug(p.subject_name)}/${h.slug(p.group_name)}_${p.lesson_type}.pdf`, await buildCalendarPdf(p)]);
  }
  await sec.log(req, 'pdf', `Kalendar rejalar ZIP: ${teacher.full_name} (${year.name})`);
  res.type('application/zip');
  res.setHeader('Content-Disposition', `attachment; filename="Kalendar_rejalar_${h.slug(teacher.full_name)}_${year.name}.zip"`);
  const zip = new ZipArchive({ zlib: { level: 6 } });
  zip.on('error', (e) => res.destroy(e));
  zip.pipe(res);
  for (const [n, b] of files) zip.append(b, { name: n });
  await zip.finalize();
}));

module.exports = r;
