'use strict';
const fs = require('fs');
const express = require('express');
const { all, get, run, insert, update } = require('../db');
const sec = require('../lib/security');
const { like } = require('../lib/helpers');
const perms = require('../lib/perms');
const repo = require('../lib/repo');
const config = require('../config');
const { Form } = require('../lib/form');
const { singleFile, sha256, relPath, cleanName, absPath, removeStored, discard } = require('../lib/upload');
const { requireRole, wrap, safeNext, intId } = require('../middleware');
const { GROUP_FORMS, SUBJECT_DOCS, SEMESTERS, DOC_LANGS: LANG_NAMES } = require('../constants');
const filters = require('../lib/filters');

const r = express.Router();
const viewers = requireRole('admin', 'mudir', 'teacher', 'oquv');
const managers = requireRole('admin', 'mudir');

const deptIds = async (u) => (await perms.scopedDepartments(u)).map((d) => d.id);

// --- Fanlar ---------------------------------------------------------------------------------------
const SUBJECT_SORTS = ['name', 'status', 'course', 'dept'];

/** Fanlar ro'yxati uchun umumiy so'rov (katalog va sillabuslar sahifasi) */
async function subjectRows(req, scope, f, yearId) {
  const p = [scope.ids, yearId || 0];
  let extra = '';
  if (f.q) { extra += ' AND (s.name ILIKE ? OR s.code ILIKE ? OR s.direction ILIKE ?)'; p.push(like(f.q), like(f.q), like(f.q)); }
  if (f.direction) { extra += ' AND s.direction = ?'; p.push(f.direction); }
  if (f.course) { extra += ' AND s.course = ?'; p.push(f.course); }
  if (f.semester) { extra += ' AND s.semester = ?'; p.push(f.semester); }
  const order = { name: 'lower(s.name)', status: 'n_types, lower(s.name)', course: 's.course NULLS LAST, s.semester NULLS LAST, lower(s.name)', dept: 'lower(d.name), lower(s.name)' }[f.sort] || 'lower(s.name)';
  return all(`SELECT s.*, d.name AS department_name, d.short_name AS department_short,
      (SELECT COUNT(DISTINCT x.doc_type) FROM subject_documents x WHERE x.subject_id = s.id AND x.year_id = ?) AS n_types,
      (SELECT COUNT(*) FROM teaching_loads l WHERE l.subject_id = s.id) AS n_loads,
      (SELECT COUNT(*) FROM calendar_plans c WHERE c.subject_id = s.id) AS n_cal,
      (SELECT string_agg(DISTINCT t.full_name, ', ') FROM teaching_loads l JOIN users t ON t.id = l.teacher_id WHERE l.subject_id = s.id) AS teachers
    FROM subjects s JOIN departments d ON d.id = s.department_id
    WHERE s.department_id = ANY(?::int[]) ${extra} ORDER BY ${order}`, p[1], p[0], ...p.slice(2));
}

r.get('/katalog/fanlar', viewers, wrap(async (req, res) => {
  const scope = await filters.deptScope(req);
  const f = { ...filters.common(req, { sorts: SUBJECT_SORTS }), dept: scope.dept };
  f.status = ['bor', 'yoq'].includes(req.query.hujjat) ? req.query.hujjat : '';
  const year = req.year;
  let items = await subjectRows(req, scope, f, year && year.id);
  const docMap = await repo.subjectDocsMap(items.map((s) => s.id), year && year.id);
  items.forEach((s) => { s.st = repo.docStatus(docMap[s.id]); });
  const stats = { total: items.length, complete: items.filter((s) => s.st.complete).length };
  if (f.status === 'bor') items = items.filter((s) => s.st.complete);
  if (f.status === 'yoq') items = items.filter((s) => !s.st.complete);
  if (f.lang) items = items.filter((s) => s.st.missingLang(f.lang));
  res.render('catalog/subjects', {
    items, docMap, f, stats, year, scope, directions: await filters.directionsFor(scope.departments.map((d) => d.id)),
    active: filters.activeCount(f),
  });
}));

async function subjectForm(req, res, values, errors = {}, status = 200) {
  const departments = await perms.managedDepartments(req.user);
  const t = req.t;
  res.status(status).render('admin/simple_form', {
    title: values.id ? t('Fanni tahrirlash') : t('Yangi fan'), subtitle: t('Fan qo‘shilgach, uning sahifasida sillabus va fan dasturini yuklash mumkin.'),
    values, errors, back: '/katalog/fanlar', next: safeNext(req.query.next || (req.body && req.body.next), ''),
    datalists: { directions: await filters.directionsFor(departments.map((d) => d.id)) },
    fields: [
      { name: 'department_id', label: 'Kafedra', type: 'select', required: true, empty: false, options: departments.map((d) => [d.id, d.name]) },
      { name: 'name', label: 'Fan nomi', required: true },
      { name: 'code', label: 'Fan kodi', placeholder: 'Masalan: MBX3204' },
      { name: 'credits', label: 'Kredit', type: 'number', step: '0.5', min: 0, max: 60 },
      { name: 'direction', label: 'Ta’lim yo‘nalishi', list: 'directions', placeholder: 'Masalan: 60610500 – Kompyuter injiniringi' },
      { name: 'course', label: 'Kurs', type: 'select', empty: '—', options: [1, 2, 3, 4, 5, 6].map((n) => [n, `${n}-kurs`]) },
      { name: 'semester', label: 'Semestr', type: 'select', empty: '—', options: Object.entries(SEMESTERS) },
      { name: 'lang', label: 'O‘qitish tili', type: 'select', empty: false, options: Object.entries(LANG_NAMES) },
    ],
  });
}

async function subjectOr404(id) {
  const n = intId(id);
  const s = n && await get(`SELECT s.*, d.name AS department_name FROM subjects s JOIN departments d ON d.id = s.department_id WHERE s.id = ?`, n);
  if (!s) throw new perms.NotFound();
  return s;
}

r.get('/katalog/fanlar/yangi', managers, wrap(async (req, res) => subjectForm(req, res, { department_id: req.user.department_id, lang: 'uz' })));

r.get('/katalog/fanlar/:id/tahrir', managers, wrap(async (req, res) => {
  const s = await subjectOr404(req.params.id);
  perms.ensure(perms.canManageCatalog(req.user, s.department_id));
  await subjectForm(req, res, s);
}));

async function saveSubject(req, res) {
  const target = req.params.id ? await subjectOr404(req.params.id) : null;
  if (target) perms.ensure(perms.canManageCatalog(req.user, target.department_id));
  const f = new Form(req.body);
  f.choice('department_id', (await perms.managedDepartments(req.user)).map((d) => String(d.id)), { label: 'Kafedra' });
  f.str('name', { required: true, max: 255, label: 'Fan nomi' });
  f.str('code', { max: 30 });
  f.dec('credits', { min: 0, max: 60 });
  f.str('direction', { max: 255 });
  f.choice('course', ['1', '2', '3', '4', '5', '6'], { required: false });
  f.choice('semester', ['1', '2'], { required: false });
  f.choice('lang', LANG_NAMES, { required: false, def: 'uz' });
  const dup = f.data.name && await get('SELECT id FROM subjects WHERE department_id = ? AND lower(name) = lower(?)', Number(f.data.department_id) || 0, f.data.name);
  if (dup && (!target || dup.id !== target.id)) f.error('name', 'Bu fan ro‘yxatda bor.');
  if (!f.ok) return subjectForm(req, res, { ...f.data, id: target && target.id }, f.errors, 400);
  const data = {
    department_id: Number(f.data.department_id), name: f.data.name, code: f.data.code, credits: f.data.credits, direction: f.data.direction,
    course: f.data.course ? Number(f.data.course) : null, semester: f.data.semester ? Number(f.data.semester) : null, lang: f.data.lang || 'uz',
  };
  const id = target ? target.id : await insert('subjects', data);
  if (target) await update('subjects', target.id, data);
  await sec.log(req, 'subject', `Fan ${target ? 'tahrirlandi' : 'qo‘shildi'}: ${data.name}`);
  req.flash('success', req.t(target ? '«{name}» fani saqlandi.' : '«{name}» fani saqlandi. Endi sillabus va fan dasturini yuklashingiz mumkin.', { name: data.name }));
  res.redirect(safeNext(req.body.next, `/katalog/fanlar/${id}`));
}
r.post('/katalog/fanlar/yangi', managers, wrap(saveSubject));
r.post('/katalog/fanlar/:id/tahrir', managers, wrap(saveSubject));

r.post('/katalog/fanlar/:id/ochirish', managers, wrap(async (req, res) => {
  const s = await subjectOr404(req.params.id);
  perms.ensure(perms.canManageCatalog(req.user, s.department_id));
  const docs = await all('SELECT file_path FROM subject_documents WHERE subject_id = ?', s.id);
  try {
    await run('DELETE FROM subjects WHERE id = ?', s.id);
    docs.forEach((d) => removeStored(d.file_path));
    await sec.log(req, 'subject_delete', `Fan o‘chirildi: ${s.name}`);
    req.flash('success', req.t('Fan o‘chirildi.'));
  } catch (e) {
    if (e.code !== '23503') throw e;
    req.flash('error', req.t('Bu fan yuklama yoki kalendar rejalarda ishlatilgan — o‘chirib bo‘lmaydi.'));
  }
  res.redirect('/katalog/fanlar');
}));

// --- Fan sahifasi: sillabus va fan dasturi (o'quv yili × til) --------------------------------------
r.get('/katalog/fanlar/:id', viewers, wrap(async (req, res) => {
  const s = await subjectOr404(req.params.id);
  perms.ensure(perms.canViewSubject(req.user, s));
  const year = req.year;
  const docs = (await repo.subjectDocsMap([s.id], year && year.id))[s.id] || {};
  const history = await all(`SELECT d.*, y.name AS year_name, u.full_name AS uploader_name FROM subject_documents d
      JOIN academic_years y ON y.id = d.year_id LEFT JOIN users u ON u.id = d.uploaded_by
      WHERE d.subject_id = ? AND d.year_id <> ? ORDER BY y.start_date DESC, d.doc_type, d.lang`, s.id, year ? year.id : 0);
  history.forEach((d) => { d.file_ext = (d.file_name.split('.').pop() || '').toLowerCase(); });
  const teachers = await all(`SELECT DISTINCT u.id, u.full_name FROM teaching_loads l JOIN users u ON u.id = l.teacher_id
                              WHERE l.subject_id = ? ORDER BY u.full_name`, s.id);
  const groups = await all(`SELECT DISTINCT g.name, y.name AS year_name FROM calendar_plans c JOIN study_groups g ON g.id = c.group_id
                            JOIN academic_years y ON y.id = c.year_id WHERE c.subject_id = ? ORDER BY y.name DESC, g.name`, s.id);
  res.render('catalog/subject', {
    s, docs, st: repo.docStatus(docs), history, teachers, groups, year, maxMb: config.maxUploadMb, allowed: config.allowedDocExt,
    canUpload: perms.canUploadSubjectDoc(req.user, s) && perms.yearEditable(req.user, year),
    canManage: perms.canManageCatalog(req.user, s.department_id),
  });
}));

/** Hujjat yuklash: fan + tur + til + o'quv yili bo'yicha faqat bir marta */
r.post('/katalog/fanlar/:id/hujjat/:type/:lang', viewers, singleFile('file', { subdir: 'subjects', allowed: config.allowedDocExt }), wrap(async (req, res) => {
  if (!sec.checkCsrf(req)) { discard(req); throw new perms.Forbidden(); }
  let s; let year;
  try {
    s = await subjectOr404(req.params.id);
    perms.ensure(perms.canUploadSubjectDoc(req.user, s) && SUBJECT_DOCS[req.params.type] && LANG_NAMES[req.params.lang]);
    year = await repo.getYear(req.body.year_id);
    if (!year) throw new perms.NotFound();
    perms.ensure(perms.yearEditable(req.user, year));
  } catch (e) { discard(req); throw e; }
  const { type, lang } = req.params;
  const t = req.t;
  const label = `${t(SUBJECT_DOCS[type])} (${t(LANG_NAMES[lang])})`;
  const back = safeNext(req.body.next, `/katalog/fanlar/${s.id}`);
  if (req.uploadError || !req.file) {
    req.flash('error', t(req.uploadError || 'Faylni tanlang.'));
    return res.redirect(back);
  }
  const hash = await sha256(req.file.path);
  // UNIQUE (subject_id, doc_type, year_id, lang) + ON CONFLICT: bir vaqtdagi ikki so'rovda ham faqat bittasi saqlanadi
  const id = await insert('subject_documents', {
    subject_id: s.id, doc_type: type, lang, year_id: year.id, file_path: relPath(req.file.path), file_name: cleanName(req.file.originalname),
    file_size: req.file.size, sha256: hash, note: String(req.body.note || '').trim().slice(0, 300), uploaded_by: req.user.id,
  }, { onConflict: 'ON CONFLICT (subject_id, doc_type, year_id, lang) DO NOTHING' });
  if (!id) {
    discard(req);
    req.flash('error', t('{doc} {year} o‘quv yili uchun allaqachon yuklangan. Qayta yuklash mumkin emas.', { doc: label, year: year.name }));
    return res.redirect(back);
  }
  await sec.log(req, 'subject_doc', `${SUBJECT_DOCS[type]} (${lang}) yuklandi: ${s.name}, ${year.name}`);
  req.flash('success', t('{doc} yuklandi.', { doc: label }));
  res.redirect(back);
}));

async function docOr404(req) {
  const d = await get(`SELECT d.*, y.name AS year_name FROM subject_documents d JOIN academic_years y ON y.id = d.year_id WHERE d.id = ?`, intId(req.params.docId));
  if (!d) throw new perms.NotFound();
  const s = await subjectOr404(d.subject_id);
  perms.ensure(perms.canViewSubject(req.user, s));
  return { s, d };
}

r.get('/katalog/hujjat/:docId', viewers, wrap(async (req, res) => {
  const { s, d } = await docOr404(req);
  const abs = absPath(d.file_path);
  if (!abs || !fs.existsSync(abs)) throw new perms.NotFound('Fayl serverda topilmadi');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  if (req.query.view && d.file_name.toLowerCase().endsWith('.pdf')) {
    res.type('application/pdf');
    res.setHeader('Content-Disposition', `inline; filename*=UTF-8''${encodeURIComponent(d.file_name)}`);
    return res.sendFile(abs);
  }
  await run('UPDATE subject_documents SET download_count = download_count + 1 WHERE id = ?', d.id);
  await sec.log(req, 'download', `${SUBJECT_DOCS[d.doc_type]} (${d.lang}) yuklab olindi: ${s.name}, ${d.year_name}`);
  res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox"); // yuklab olinadigan fayl brauzerda skript sifatida ishlamasin
  res.download(abs, d.file_name);
}));

/** Xato yuklangan hujjatni faqat administrator yoki kafedra mudiri o'chira oladi (shundan keyin qayta yuklash mumkin) */
r.post('/katalog/hujjat/:docId/ochirish', managers, wrap(async (req, res) => {
  const { s, d } = await docOr404(req);
  perms.ensure(perms.canManageCatalog(req.user, s.department_id));
  await run('DELETE FROM subject_documents WHERE id = ?', d.id);
  removeStored(d.file_path);
  await sec.log(req, 'subject_doc_delete', `${SUBJECT_DOCS[d.doc_type]} (${d.lang}) o‘chirildi: ${s.name}, ${d.year_name} (${d.file_name})`);
  req.flash('success', req.t('{doc} o‘chirildi. Endi to‘g‘ri faylni qayta yuklash mumkin.', { doc: `${req.t(SUBJECT_DOCS[d.doc_type])} (${req.t(LANG_NAMES[d.lang])})` }));
  res.redirect(safeNext(req.body.next, `/katalog/fanlar/${s.id}`));
}));

// --- Sillabus va fan dasturlari: barcha fanlar bo'yicha bitta sahifada ------------------------------
r.get('/oquv/sillabuslar', viewers, wrap(async (req, res) => {
  const u = req.user;
  const own = perms.hasOwnWork(u);
  const views = ['mening', 'barcha', 'yetishmaydi'];
  const view = views.includes(req.query.v) ? req.query.v : (own ? 'mening' : 'barcha');
  const scope = await filters.deptScope(req);
  const f = { ...filters.common(req, { sorts: SUBJECT_SORTS, defSort: 'status' }), dept: scope.dept };
  const year = req.year;
  const mine = own ? new Set((await all(`SELECT subject_id FROM teaching_loads WHERE teacher_id = ?
                                         UNION SELECT subject_id FROM calendar_plans WHERE teacher_id = ?`, u.id, u.id)).map((x) => x.subject_id)) : new Set();
  const subjects = await subjectRows(req, scope, f, year && year.id);
  const docMap = await repo.subjectDocsMap(subjects.map((s) => s.id), year && year.id);
  for (const s of subjects) {
    s.docs = docMap[s.id] || {};
    s.st = repo.docStatus(s.docs);
    s.mine = mine.has(s.id);
    s.complete = s.st.complete;
    s.canUpload = perms.canUploadSubjectDoc(u, s) && perms.yearEditable(u, year);
  }
  const langOk = (s) => !f.lang || s.st.missingLang(f.lang);
  const scopeStats = (list) => ({
    total: list.length, sillabus: list.filter((s) => s.st.sillabus).length,
    fan_dasturi: list.filter((s) => s.st.fan_dasturi).length, complete: list.filter((s) => s.complete).length,
    langs: Object.fromEntries(Object.keys(LANG_NAMES).map((l) => [l, list.filter((s) => !s.st.missingLang(l)).length])),
  });
  const mineList = subjects.filter((s) => s.mine);
  let items = subjects;
  if (view === 'mening') items = mineList;
  if (view === 'yetishmaydi') items = subjects.filter((s) => !s.complete);
  items = items.filter(langOk);
  res.render('catalog/syllabi', {
    items, view, f, own, year, scope, directions: await filters.directionsFor(scope.departments.map((d) => d.id)),
    active: filters.activeCount(f),
    stats: scopeStats(view === 'mening' ? mineList : subjects),
    counts: { mening: mineList.length, barcha: subjects.length, yetishmaydi: subjects.filter((s) => !s.complete).length },
    maxMb: config.maxUploadMb, allowed: config.allowedDocExt, next: req.originalUrl,
  });
}));

// --- Guruhlar ----------------------------------------------------------------------------------------
r.get('/katalog/guruhlar', viewers, wrap(async (req, res) => {
  const scope = await filters.deptScope(req);
  const f = { ...filters.common(req, { sorts: ['course', 'name', 'students', 'dept'], defSort: 'course' }), dept: scope.dept };
  f.form = GROUP_FORMS[req.query.form] ? req.query.form : '';
  f.status = ['faol', 'nofaol'].includes(req.query.holat) ? req.query.holat : '';
  const p = [scope.ids];
  let extra = '';
  if (f.q) { extra += ' AND (g.name ILIKE ? OR g.direction ILIKE ? OR g.faculty ILIKE ?)'; p.push(like(f.q), like(f.q), like(f.q)); }
  if (f.course) { extra += ' AND g.course = ?'; p.push(f.course); }
  if (f.direction) { extra += ' AND g.direction = ?'; p.push(f.direction); }
  if (f.form) { extra += ' AND g.form = ?'; p.push(f.form); }
  if (f.status) extra += f.status === 'faol' ? ' AND g.is_active' : ' AND NOT g.is_active';
  const order = { course: 'g.course, g.name', name: 'g.name', students: 'g.student_count DESC, g.name', dept: 'lower(d.name), g.course, g.name' }[f.sort];
  const items = await all(`SELECT g.*, d.name AS department_name, d.short_name AS department_short FROM study_groups g JOIN departments d ON d.id = g.department_id
    WHERE g.department_id = ANY(?::int[]) ${extra} ORDER BY ${order}`, ...p);
  res.render('catalog/groups', {
    items, f, scope, directions: await filters.directionsFor(scope.departments.map((d) => d.id)), active: filters.activeCount(f) + (f.form ? 1 : 0),
    totals: { groups: items.length, students: items.reduce((a, g) => a + Number(g.student_count || 0), 0) },
  });
}));

async function groupForm(req, res, values, errors = {}, status = 200) {
  const departments = await perms.managedDepartments(req.user);
  res.status(status).render('admin/simple_form', {
    title: values.id ? req.t('Guruhni tahrirlash') : req.t('Yangi guruh'), subtitle: '', values, errors, back: '/katalog/guruhlar',
    datalists: { directions: await filters.directionsFor(departments.map((d) => d.id)) },
    next: safeNext(req.query.next || (req.body && req.body.next), ''),
    fields: [
      { name: 'department_id', label: 'Kafedra', type: 'select', required: true, empty: false, options: departments.map((d) => [d.id, d.name]) },
      { name: 'name', label: 'Guruh nomi', required: true, help: 'Masalan: ATK 25-01' },
      { name: 'course', label: 'Kurs', type: 'number', required: true, min: 1, max: 6 },
      { name: 'student_count', label: 'Talabalar soni', type: 'number', min: 0, max: 500 },
      { name: 'faculty', label: 'Fakultet' },
      { name: 'direction', label: 'Ta’lim yo‘nalishi', list: 'directions' },
      { name: 'form', label: 'Ta’lim shakli', type: 'select', empty: false, options: Object.entries(GROUP_FORMS) },
      { name: 'is_active', label: 'Faol', type: 'checkbox' },
    ],
  });
}

async function groupOr404(id) {
  const n = intId(id);
  const g = n && await get('SELECT * FROM study_groups WHERE id = ?', n);
  if (!g) throw new perms.NotFound();
  return g;
}

r.get('/katalog/guruhlar/yangi', managers, wrap(async (req, res) => groupForm(req, res, {
  department_id: req.user.department_id, course: 1, student_count: 0, form: 'kunduzgi', is_active: true,
})));
r.get('/katalog/guruhlar/:id', managers, wrap(async (req, res) => {
  const g = await groupOr404(req.params.id);
  perms.ensure(perms.canManageCatalog(req.user, g.department_id));
  await groupForm(req, res, g);
}));

async function saveGroup(req, res) {
  const target = req.params.id ? await groupOr404(req.params.id) : null;
  if (target) perms.ensure(perms.canManageCatalog(req.user, target.department_id));
  const f = new Form(req.body);
  f.choice('department_id', (await perms.managedDepartments(req.user)).map((d) => String(d.id)), { label: 'Kafedra' });
  f.str('name', { required: true, max: 60, label: 'Guruh nomi' });
  f.int('course', { required: true, min: 1, max: 6, label: 'Kurs' });
  f.int('student_count', { min: 0, max: 500, def: 0 });
  f.str('faculty', { max: 255 });
  f.str('direction', { max: 255 });
  f.choice('form', GROUP_FORMS, { def: 'kunduzgi' });
  f.bool('is_active');
  const dup = f.data.name && await get('SELECT id FROM study_groups WHERE department_id = ? AND lower(name) = lower(?)', Number(f.data.department_id) || 0, f.data.name);
  if (dup && (!target || dup.id !== target.id)) f.error('name', 'Bu guruh ro‘yxatda bor.');
  if (!f.ok) return groupForm(req, res, { ...f.data, id: target && target.id }, f.errors, 400);
  const data = { ...f.data, department_id: Number(f.data.department_id), is_active: Boolean(f.data.is_active) };
  if (target) await update('study_groups', target.id, data); else await insert('study_groups', data);
  await sec.log(req, 'group', `Guruh ${target ? 'tahrirlandi' : 'qo‘shildi'}: ${data.name}`);
  req.flash('success', req.t('«{name}» guruhi saqlandi.', { name: data.name }));
  res.redirect(safeNext(req.body.next, '/katalog/guruhlar'));
}
r.post('/katalog/guruhlar/yangi', managers, wrap(saveGroup));
r.post('/katalog/guruhlar/:id', managers, wrap(saveGroup));

r.post('/katalog/guruhlar/:id/ochirish', managers, wrap(async (req, res) => {
  const g = await groupOr404(req.params.id);
  perms.ensure(perms.canManageCatalog(req.user, g.department_id));
  try {
    await run('DELETE FROM study_groups WHERE id = ?', g.id);
    await sec.log(req, 'group_delete', `Guruh o‘chirildi: ${g.name}`);
    req.flash('success', req.t('Guruh o‘chirildi.'));
  } catch (e) {
    if (e.code !== '23503') throw e;
    req.flash('error', req.t('Bu guruh yuklama yoki kalendar rejalarda ishlatilgan — o‘chirib bo‘lmaydi. Uni «faol emas» deb belgilang.'));
  }
  res.redirect('/katalog/guruhlar');
}));

module.exports = r;
