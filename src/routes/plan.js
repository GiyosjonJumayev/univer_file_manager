'use strict';
const express = require('express');
const { all, get, run, insert, update, tx } = require('../db');
const repo = require('../lib/repo');
const perms = require('../lib/perms');
const sec = require('../lib/security');
const notify = require('../lib/notify');
const deadlines = require('../lib/deadlines');
const h = require('../lib/helpers');
const { Form } = require('../lib/form');
const { wrap, intId } = require('../middleware');
const { LOAD_TYPES, LOAD_CODES, LOAD_COLUMNS, SECTIONS } = require('../constants');

const r = express.Router();

async function teacherOr404(id) {
  const t = await repo.getUser(intId(id));
  if (!t || !['teacher', 'mudir'].includes(t.role)) throw new perms.NotFound();
  return t;
}
function needYear(req) {
  if (!req.year) throw new perms.NotFound('O‘quv yili yaratilmagan');
  return req.year;
}
const planOf = (tid, yid) => get('SELECT * FROM personal_plans WHERE teacher_id = ? AND year_id = ?', tid, yid);
async function ensurePlan(tid, yid) {
  await run('INSERT INTO personal_plans (teacher_id, year_id) VALUES (?, ?) ON CONFLICT (teacher_id, year_id) DO NOTHING', tid, yid);
  return planOf(tid, yid);
}
/** O'qituvchi tasdiqlangan ish rejasidagi yuklamani o'zi o'zgartira olmaydi */
async function lockedFor(user, teacher, yearId) {
  const p = await planOf(teacher.id, yearId);
  return Boolean(p && p.status === 'approved' && user.id === teacher.id);
}
const lockMsg = (u) => (u.role === 'mudir' ? 'Ish reja tasdiqlangan. O‘zgartirish uchun administratorga murojaat qiling.' : 'Ish reja tasdiqlangan. O‘zgartirish uchun kafedra mudiriga murojaat qiling.');

r.get('/oquv/ish-reja', (req, res) => {
  if (!perms.hasOwnWork(req.user)) return res.redirect('/kuzatuv');
  res.redirect(`/oquv/ish-reja/${req.user.id}`);
});

r.get('/oquv/ish-reja/:tid', wrap(async (req, res) => {
  const teacher = await teacherOr404(req.params.tid);
  perms.ensureView(req.user, teacher);
  const year = needYear(req);
  const loads = await repo.loadsFor(teacher.id, year.id);
  const blocks = repo.semesterBlocks(loads);
  const used = new Set(LOAD_CODES.filter((c) => loads.some((l) => l[`${c}_r`] || l[`${c}_h`])));
  const loadTypes = LOAD_TYPES.filter(([c]) => used.has(c) || c === 'maruza' || c === 'amaliy');
  const works = (await all('SELECT * FROM works WHERE teacher_id = ? AND year_id = ? ORDER BY created_at', teacher.id, year.id)).map(repo.decorateWork);
  const plan = await planOf(teacher.id, year.id);
  const locked = await lockedFor(req.user, teacher, year.id);
  res.render('plan/index', {
    teacher, year, blocks, loadTypes, hiddenTypes: LOAD_TYPES.length - loadTypes.length, plan, locked,
    yearTotals: Object.fromEntries(LOAD_CODES.map((c) => [c, { r: blocks[0].totals[c].r + blocks[1].totals[c].r, h: blocks[0].totals[c].h + blocks[1].totals[c].h }])),
    yearTotalR: blocks[0].total_r + blocks[1].total_r, yearTotalH: blocks[0].total_h + blocks[1].total_h,
    summary: await repo.teacherYearSummary(teacher.id, year.id),
    sections: Object.entries(SECTIONS).map(([key, s]) => ({ key, label: s.label, items: works.filter((w) => w.section === key) })),
    canEdit: perms.canManageTeacher(req.user, teacher) && perms.yearEditable(req.user, year) && !locked,
    canReview: perms.canReview(req.user, teacher) && perms.yearEditable(req.user, year),
    isOwn: teacher.id === req.user.id,
  });
}));

// --- Yuklama qatori ---------------------------------------------------------------------------------
async function loadFormView(res, { teacher, year, load, values, errors, status = 200 }) {
  res.status(status).render('plan/load_form', {
    teacher, year, load, values, errors, loadTypes: LOAD_TYPES,
    subjects: await all('SELECT * FROM subjects WHERE department_id = ? ORDER BY lower(name)', teacher.department_id || 0),
    groups: await all('SELECT * FROM study_groups WHERE department_id = ? AND is_active ORDER BY course, name', teacher.department_id || 0),
    canAddCatalog: perms.isManager(res.locals.user),
  });
}

async function loadContext(req) {
  let load = null;
  let teacher;
  let year;
  if (req.params.id) {
    load = await get('SELECT * FROM teaching_loads WHERE id = ?', intId(req.params.id));
    if (!load) throw new perms.NotFound();
    teacher = await teacherOr404(load.teacher_id);
    year = await repo.getYear(load.year_id);
    load.group_ids = (await all('SELECT group_id FROM load_groups WHERE load_id = ?', load.id)).map((g) => g.group_id);
  } else {
    teacher = await teacherOr404(req.params.tid);
    year = needYear(req);
  }
  perms.ensureEdit(req.user, teacher, year);
  return { load, teacher, year };
}

r.get(['/oquv/yuklama/:tid/yangi', '/oquv/yuklama/tahrir/:id'], wrap(async (req, res) => {
  const { load, teacher, year } = await loadContext(req);
  if (await lockedFor(req.user, teacher, year.id)) {
    req.flash('error', lockMsg(req.user));
    return res.redirect(`/oquv/ish-reja/${teacher.id}`);
  }
  await loadFormView(res, { teacher, year, load, values: load || { semester: Number(req.query.semester) === 2 ? 2 : 1, group_ids: [] }, errors: {} });
}));

r.post(['/oquv/yuklama/:tid/yangi', '/oquv/yuklama/tahrir/:id'], wrap(async (req, res) => {
  const { load, teacher, year } = await loadContext(req);
  if (await lockedFor(req.user, teacher, year.id)) {
    req.flash('error', lockMsg(req.user));
    return res.redirect(`/oquv/ish-reja/${teacher.id}`);
  }
  const subjects = await all('SELECT id FROM subjects WHERE department_id = ?', teacher.department_id || 0);
  const groupsAll = await all('SELECT * FROM study_groups WHERE department_id = ?', teacher.department_id || 0);
  const f = new Form(req.body);
  f.choice('semester', ['1', '2'], { label: 'Semestr' });
  f.choice('subject_id', subjects.map((s) => String(s.id)), { label: 'Fan' });
  const gids = f.ids('group_ids', groupsAll.map((g) => g.id));
  f.str('groups_label', { max: 120 });
  f.int('course', { min: 1, max: 6 });
  f.int('student_count', { min: 0, max: 5000 });
  f.int('academic_groups', { min: 0, max: 100 });
  f.str('note', { max: 255 });
  let total = 0;
  for (const c of LOAD_COLUMNS) total += f.dec(c, { min: 0, max: 5000, def: 0 }) || 0;
  if (!gids.length && !f.data.groups_label) f.error('group_ids', 'Kamida bitta guruh tanlang yoki guruh yozuvini kiriting.');
  if (total === 0) f.error('_', 'Kamida bitta yuklama turi bo‘yicha soat kiriting.');
  if (!f.ok) return loadFormView(res, { teacher, year, load, values: { ...f.data, group_ids: gids }, errors: f.errors, status: 400 });

  const chosen = groupsAll.filter((g) => gids.includes(g.id));
  const data = {
    semester: Number(f.data.semester), subject_id: Number(f.data.subject_id), note: f.data.note,
    groups_label: f.data.groups_label || h.compactGroupLabel(chosen.map((g) => g.name)),
    course: f.data.course || (chosen[0] ? chosen[0].course : null),
    student_count: f.data.student_count ?? (chosen.length ? chosen.reduce((s, g) => s + g.student_count, 0) : null),
    academic_groups: f.data.academic_groups ?? (chosen.length || null),
  };
  for (const c of LOAD_COLUMNS) data[c] = f.data[c] || 0;
  await tx(async () => {
    let id;
    if (load) {
      await update('teaching_loads', load.id, { ...data, updated_at: new Date() });
      id = load.id;
      await run('DELETE FROM load_groups WHERE load_id = ?', id);
    } else {
      id = await insert('teaching_loads', { ...data, teacher_id: teacher.id, year_id: year.id });
    }
    for (const g of gids) await run('INSERT INTO load_groups (load_id, group_id) VALUES (?, ?)', id, g);
  });
  const subj = await get('SELECT name FROM subjects WHERE id = ?', data.subject_id);
  await sec.log(req, 'load', `Yuklama ${load ? 'tahrirlandi' : 'qo‘shildi'}: ${subj.name} (${teacher.full_name})`);
  req.flash('success', 'Yuklama qatori saqlandi.');
  if (req.body.add_another) return res.redirect(`/oquv/yuklama/${teacher.id}/yangi?semester=${data.semester}`);
  res.redirect(`/oquv/ish-reja/${teacher.id}`);
}));

r.post('/oquv/yuklama/ochirish/:id', wrap(async (req, res) => {
  const { load, teacher, year } = await loadContext(req);
  if (await lockedFor(req.user, teacher, year.id)) {
    req.flash('error', lockMsg(req.user));
  } else {
    await run('DELETE FROM teaching_loads WHERE id = ?', load.id);
    await sec.log(req, 'load_delete', `Yuklama o‘chirildi (${teacher.full_name})`);
    req.flash('success', 'Yuklama qatori o‘chirildi.');
  }
  res.redirect(`/oquv/ish-reja/${teacher.id}`);
}));

// --- Rekvizitlar, yuborish, tasdiqlash -------------------------------------------------------------
const metaFields = [
  { name: 'protocol_no', label: 'Kafedra yig‘ilishi bayonnomasi №' },
  { name: 'protocol_date', label: 'Bayonnoma sanasi', type: 'date' },
  { name: 'conclusion', label: 'Kafedra yig‘ilishining xulosasi', type: 'textarea', span: true,
    help: 'O‘quv yili yakunida to‘ldiriladi va PDF hisobotning 5-bo‘limida chiqadi.' },
];
r.get('/oquv/ish-reja/:tid/rekvizit', wrap(async (req, res) => {
  const teacher = await teacherOr404(req.params.tid);
  const year = needYear(req);
  perms.ensureEdit(req.user, teacher, year);
  res.render('admin/simple_form', {
    title: 'Ish reja rekvizitlari', subtitle: `${teacher.full_name}, ${year.name} o‘quv yili. Bu ma’lumotlar PDF hujjatda chiqadi.`,
    fields: metaFields, values: (await planOf(teacher.id, year.id)) || {}, errors: {}, back: `/oquv/ish-reja/${teacher.id}`,
  });
}));
r.post('/oquv/ish-reja/:tid/rekvizit', wrap(async (req, res) => {
  const teacher = await teacherOr404(req.params.tid);
  const year = needYear(req);
  perms.ensureEdit(req.user, teacher, year);
  const f = new Form(req.body);
  f.str('protocol_no', { max: 20 });
  f.date('protocol_date');
  f.str('conclusion', { max: 3000, multiline: true });
  if (!f.ok) {
    return res.status(400).render('admin/simple_form', { title: 'Ish reja rekvizitlari', subtitle: '', fields: metaFields, values: f.data, errors: f.errors, back: `/oquv/ish-reja/${teacher.id}` });
  }
  const p = await ensurePlan(teacher.id, year.id);
  await update('personal_plans', p.id, { ...f.data, updated_at: new Date() });
  req.flash('success', 'Ish reja ma’lumotlari saqlandi.');
  res.redirect(`/oquv/ish-reja/${teacher.id}`);
}));

r.post('/oquv/ish-reja/:tid/yuborish', wrap(async (req, res) => {
  const teacher = await teacherOr404(req.params.tid);
  const year = needYear(req);
  perms.ensure(req.user.id === teacher.id);
  perms.ensureEdit(req.user, teacher, year);
  if (!await get('SELECT id FROM teaching_loads WHERE teacher_id = ? AND year_id = ? LIMIT 1', teacher.id, year.id)) {
    req.flash('error', 'Yuborishdan oldin kamida bitta o‘quv yuklama qatorini kiriting.');
  } else {
    const p = await ensurePlan(teacher.id, year.id);
    await update('personal_plans', p.id, { status: 'submitted', updated_at: new Date() });
    await sec.log(req, 'plan_submit', `Ish reja ko‘rib chiqishga yuborildi (${year.name})`);
    await notify.safeNotify((await notify.deptManagers(teacher.department_id)).filter((id) => id !== teacher.id), {
      kind: 'plan_submitted', text: '{name} shaxsiy ish rejasini tasdiqlash uchun yubordi ({year}).',
      vars: { name: teacher.full_name, year: year.name }, url: `/oquv/ish-reja/${teacher.id}`,
    });
    deadlines.invalidate(teacher.id);
    req.flash('success', 'Ish reja ko‘rib chiqish uchun yuborildi.');
  }
  res.redirect(`/oquv/ish-reja/${teacher.id}`);
}));

r.post('/oquv/ish-reja/:tid/korib-chiqish', wrap(async (req, res) => {
  const teacher = await teacherOr404(req.params.tid);
  const year = needYear(req);
  perms.ensure(perms.canReview(req.user, teacher) && perms.yearEditable(req.user, year));
  const decision = req.body.decision === 'approved' ? 'approved' : 'returned';
  const p = await ensurePlan(teacher.id, year.id);
  await update('personal_plans', p.id, {
    status: decision, review_comment: String(req.body.comment || '').slice(0, 1000), reviewed_by: req.user.id, reviewed_at: new Date(),
  });
  await sec.log(req, 'plan_review', `Ish reja ${decision === 'approved' ? 'tasdiqlandi' : 'qaytarildi'}: ${teacher.full_name} (${year.name})`);
  const comment = String(req.body.comment || '').trim().slice(0, 300);
  await notify.safeNotify(teacher.id, decision === 'approved'
    ? { kind: 'plan_approved', text: 'Shaxsiy ish rejangiz tasdiqlandi ({year}).', vars: { year: year.name }, url: `/oquv/ish-reja/${teacher.id}` }
    : { kind: 'plan_returned', text: comment ? 'Shaxsiy ish rejangiz qaytarildi ({year}). Izoh: {comment}' : 'Shaxsiy ish rejangiz qaytarildi ({year}).',
      vars: { year: year.name, comment }, url: `/oquv/ish-reja/${teacher.id}` });
  deadlines.invalidate(teacher.id);
  req.flash('success', decision === 'approved' ? 'Ish reja tasdiqlandi.' : 'Ish reja o‘qituvchiga qaytarildi.');
  res.redirect(`/oquv/ish-reja/${teacher.id}`);
}));

/** Kalendar rejalardagi o'tilgan soatlarni yuklamaning "h" ustuniga ko'chirish (ma'ruza — oqim, amaliy — yig'indi) */
r.post('/oquv/ish-reja/:tid/kalendardan', wrap(async (req, res) => {
  const teacher = await teacherOr404(req.params.tid);
  const year = needYear(req);
  perms.ensureEdit(req.user, teacher, year);
  if (await lockedFor(req.user, teacher, year.id)) {
    req.flash('error', lockMsg(req.user));
    return res.redirect(`/oquv/ish-reja/${teacher.id}`);
  }
  const plans = await repo.calendarPlans('p.teacher_id = ? AND p.year_id = ?', teacher.id, year.id);
  let updated = 0;
  await tx(async () => {
    for (const l of await repo.loadsFor(teacher.id, year.id)) {
      const gids = new Set(l.groups.map((g) => g.id));
      if (!gids.size) continue;
      const rel = plans.filter((p) => p.subject_id === l.subject_id && p.semester === l.semester && gids.has(p.group_id));
      const lec = rel.filter((p) => p.lesson_type === 'maruza').map((p) => p.fact_total);
      const prac = rel.filter((p) => p.lesson_type !== 'maruza').map((p) => p.fact_total);
      const data = {};
      if (lec.length && l.maruza_r) data.maruza_h = Math.max(...lec);
      if (prac.length && l.amaliy_r) data.amaliy_h = prac.reduce((s, x) => s + x, 0);
      if (Object.keys(data).length) { await update('teaching_loads', l.id, data); updated++; }
    }
  });
  await sec.log(req, 'plan_sync', `Kalendar rejadan haqiqiy soatlar ko‘chirildi (${updated} qator)`);
  req.flash(updated ? 'success' : 'info', updated
    ? req.t('{n} ta yuklama qatorining haqiqiy soatlari kalendar rejalardan yangilandi.', { n: updated })
    : 'Mos kalendar reja topilmadi: kalendar rejalar fan, semestr va guruh bo‘yicha yuklama qatorlariga mos bo‘lishi kerak.');
  res.redirect(`/oquv/ish-reja/${teacher.id}`);
}));

r.get('/oquv/ish-reja/:tid/pdf', wrap(async (req, res) => {
  const teacher = await teacherOr404(req.params.tid);
  perms.ensureView(req.user, teacher);
  const year = needYear(req);
  const { buildPersonalPlanPdf } = require('../pdf/ishreja');
  const buf = await buildPersonalPlanPdf(teacher, year);
  await sec.log(req, 'pdf', `Shaxsiy ish reja PDF: ${teacher.full_name} (${year.name})`);
  res.type('application/pdf');
  res.setHeader('Content-Disposition', `${req.query.view ? 'inline' : 'attachment'}; filename="Shaxsiy_ish_reja_${h.slug(teacher.full_name)}_${year.name}.pdf"`);
  res.send(buf);
}));

module.exports = r;
