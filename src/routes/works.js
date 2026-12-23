'use strict';
const fs = require('fs');
const path = require('path');
const express = require('express');
const config = require('../config');
const { all, get, run, insert, update } = require('../db');
const repo = require('../lib/repo');
const perms = require('../lib/perms');
const sec = require('../lib/security');
const notify = require('../lib/notify');
const h = require('../lib/helpers');
const { Form } = require('../lib/form');
const { singleFile, removeStored, relPath, cleanName, absPath, discard } = require('../lib/upload');
const { wrap, safeNext, intId } = require('../middleware');
const { SECTIONS, WORK_STATUS, REVIEW_STATUS, LEVELS, INDEXING, DOC_LANGS } = require('../constants');

const r = express.Router();

/** Har bir bo'lim formasida ko'rinadigan maydonlar */
const SECTION_FIELDS = {
  uslubiy: ['coauthors', 'source', 'isbn', 'volume_plan_pt', 'volume_fact_pt'],
  ilmiy: ['coauthors', 'source', 'level', 'indexing'],
  manaviy: ['place', 'mentee', 'level'],
};
const SOURCE_LABEL = { uslubiy: 'Nashriyot / nashr ma’lumoti', ilmiy: 'Jurnal yoki konferensiya nomi', manaviy: '' };

function sectionOr404(s) {
  if (!SECTIONS[s]) throw new perms.NotFound();
  return s;
}
async function workOr404(id) {
  const w = await get(`SELECT w.*, u.full_name teacher_name FROM works w JOIN users u ON u.id = w.teacher_id WHERE w.id = ?`, intId(id));
  if (!w) throw new perms.NotFound();
  repo.decorateWork(w);
  w.teacher = await repo.getUser(w.teacher_id);
  w.year = await repo.getYear(w.year_id);
  return w;
}
const now = () => new Date();

// --- Ro'yxat --------------------------------------------------------------------------
r.get('/ishlar/:section', wrap(async (req, res) => {
  const section = sectionOr404(req.params.section);
  const year = req.year;
  const u = req.user;
  const scope = req.query.scope === 'all' ? 'all' : '';
  let teacher = null;
  let teacherIds;
  if (req.query.teacher) {
    teacher = await repo.getUser(intId(req.query.teacher));
    if (!teacher) throw new perms.NotFound();
    perms.ensureView(u, teacher);
    teacherIds = [teacher.id];
  } else if (perms.hasOwnWork(u) && scope !== 'all') {
    teacher = u;
    teacherIds = [u.id];
  } else {
    teacherIds = (await perms.visibleTeachers(u)).map((t) => t.id);
  }
  const base = 'w.section = ? AND w.year_id = ? AND w.teacher_id = ANY(?::int[])';
  const baseP = [section, year ? year.id : 0, teacherIds];
  const allRows = await all(`SELECT w.kind, w.status, w.is_unplanned FROM works w WHERE ${base}`, ...baseP);
  const stats = repo.workCounts(allRows);
  const kindCounts = {};
  allRows.forEach((w) => { kindCounts[w.kind] = (kindCounts[w.kind] || 0) + 1; });

  const kind = SECTIONS[section].kinds.some(([k]) => k === req.query.kind) ? req.query.kind : '';
  const status = WORK_STATUS[req.query.status] ? req.query.status : '';
  const review = REVIEW_STATUS[req.query.review] ? req.query.review : '';
  const q = String(req.query.q || '').trim();
  let where = base;
  const p = [...baseP];
  if (kind) { where += ' AND w.kind = ?'; p.push(kind); }
  if (status) { where += ' AND w.status = ?'; p.push(status); }
  if (review) { where += ' AND w.review_status = ?'; p.push(review); }
  if (q) {
    where += ' AND (w.title ILIKE ? OR w.coauthors ILIKE ? OR w.source ILIKE ? OR u.full_name ILIKE ?)';
    const like = `%${q.replace(/[\\%_]/g, (c) => '\\' + c)}%`;
    p.push(like, like, like, like);
  }
  const page = Math.min(10000, Math.max(1, intId(req.query.page) || 1));
  const per = 20;
  const total = (await get(`SELECT COUNT(*) n FROM works w JOIN users u ON u.id = w.teacher_id WHERE ${where}`, ...p)).n;
  const items = (await all(`SELECT w.*, u.full_name teacher_name FROM works w JOIN users u ON u.id = w.teacher_id WHERE ${where}
                     ORDER BY w.created_at DESC LIMIT ${per} OFFSET ${(page - 1) * per}`, ...p)).map(repo.decorateWork);
  res.render('works/list', {
    section, meta: SECTIONS[section], items, page, pages: Math.max(1, Math.ceil(total / per)), teacher, year, stats,
    kinds: SECTIONS[section].kinds.map(([k, l]) => [k, l, kindCounts[k] || 0]), kind, status, review, q, scope,
    canCreate: Boolean(teacher && year && perms.canManageTeacher(u, teacher) && perms.yearEditable(u, year)),
    canSeeAll: perms.isSupervisor(u),
  });
}));

// --- Shakl ----------------------------------------------------------------------------
function formView(res, ctx, status = 200) {
  const s = ctx.section;
  res.status(status).render('works/form', {
    errors: {}, ...ctx, meta: SECTIONS[s], show: new Set(SECTION_FIELDS[s]), sourceLabel: SOURCE_LABEL[s],
    statuses: WORK_STATUS, levels: LEVELS, indexing: INDEXING, maxMb: config.maxUploadMb, allowedExt: config.allowedExt,
  });
}

function readWork(req, section) {
  const f = new Form(req.body);
  f.choice('kind', SECTIONS[section].kinds.map(([k]) => k), { label: 'Turi' });
  f.str('title', { required: true, max: 500, label: 'Ish nomi' });
  f.str('description', { max: 4000, multiline: true });
  f.url('url');
  f.choice('lang', DOC_LANGS, { required: false, def: 'uz' });
  f.choice('status', WORK_STATUS, { def: 'planned' });
  f.bool('is_unplanned');
  f.date('plan_deadline');
  f.date('fact_date');
  f.int('volume_plan_count', { min: 0, max: 1000, def: 1 });
  f.int('volume_fact_count', { min: 0, max: 1000, def: 0 });
  const show = SECTION_FIELDS[section];
  if (show.includes('coauthors')) f.str('coauthors', { max: 500 });
  if (show.includes('source')) f.str('source', { max: 500 });
  if (show.includes('isbn')) f.str('isbn', { max: 60 });
  if (show.includes('place')) f.str('place', { max: 255 });
  if (show.includes('mentee')) f.str('mentee', { max: 255 });
  if (show.includes('level')) f.choice('level', LEVELS, { required: false });
  if (show.includes('indexing')) f.choice('indexing', INDEXING, { required: false });
  if (show.includes('volume_plan_pt')) { f.dec('volume_plan_pt', { max: 1000 }); f.dec('volume_fact_pt', { max: 1000 }); }
  if (f.data.status === 'done') {
    if (!f.data.fact_date) f.error('fact_date', 'Bajarilgan ish uchun haqiqiy muddatni kiriting.');
    if (!f.data.volume_fact_count) f.data.volume_fact_count = f.data.volume_plan_count || 1;
  }
  if (req.uploadError) f.error('file', req.uploadError);
  return f;
}

function fileData(file) {
  if (!file) return {};
  return {
    file_path: relPath(file.path),
    file_name: cleanName(file.originalname),
    file_size: file.size, file_mime: file.mimetype || '',
  };
}

/** multipart so'rovlar uchun CSRF tekshiruvi (multer'dan keyin) */
function csrfAfterUpload(req, res, next) {
  if (sec.checkCsrf(req)) return next();
  discard(req);
  return res.status(403).render('errors/error', { code: 403, title: 'So‘rov rad etildi', text: 'Sahifa eskirgan. Sahifani yangilab, qayta urinib ko‘ring.' });
}

async function createContext(req) {
  const section = sectionOr404(req.params.section);
  const year = req.year;
  if (!year) throw new perms.NotFound();
  const teacher = req.query.teacher ? await repo.getUser(intId(req.query.teacher)) : req.user;
  if (!teacher || !perms.hasOwnWork(teacher)) throw new perms.Forbidden();
  perms.ensureEdit(req.user, teacher, year);
  return { section, year, teacher };
}

r.get('/ishlar/:section/yangi', wrap(async (req, res) => {
  const ctx = await createContext(req);
  const kind = SECTIONS[ctx.section].kinds.some(([k]) => k === req.query.kind) ? req.query.kind : '';
  formView(res, { ...ctx, work: null, values: { kind, status: 'planned', volume_plan_count: 1, volume_fact_count: 0 } });
}));

r.post('/ishlar/:section/yangi', singleFile('file'), csrfAfterUpload, wrap(async (req, res) => {
  let ctx;
  try { ctx = await createContext(req); } catch (e) { discard(req); throw e; }
  const f = readWork(req, ctx.section);
  if (!f.ok) {
    discard(req);
    return formView(res, { ...ctx, work: null, values: f.data, errors: f.errors }, 400);
  }
  const id = await insert('works', {
    ...f.data, ...fileData(req.file), teacher_id: ctx.teacher.id, year_id: ctx.year.id, section: ctx.section,
  });
  await sec.log(req, 'work', `Ish qo‘shildi [${ctx.section}]: ${f.data.title}`);
  req.flash('success', req.t(f.data.status === 'done' ? 'Ish saqlandi. U kafedra mudiri tekshiruviga yuborildi.' : 'Ish saqlandi.'));
  if (req.body.add_another) return res.redirect(req.originalUrl);
  res.redirect(`/ish/${id}`);
}));

r.get('/ish/:id', wrap(async (req, res) => {
  const w = await workOr404(req.params.id);
  perms.ensure(perms.canViewWork(req.user, w, w.teacher));
  if (w.reviewed_by) w.reviewer = await repo.getUser(w.reviewed_by);
  res.render('works/detail', {
    w, meta: SECTIONS[w.section], section: w.section,
    canEdit: perms.canManageTeacher(req.user, w.teacher) && perms.yearEditable(req.user, w.year),
    canReview: perms.canReview(req.user, w.teacher),
  });
}));

r.get('/ish/:id/tahrir', wrap(async (req, res) => {
  const w = await workOr404(req.params.id);
  perms.ensureEdit(req.user, w.teacher, w.year);
  formView(res, { section: w.section, year: w.year, teacher: w.teacher, work: w, values: w });
}));

r.post('/ish/:id/tahrir', singleFile('file'), csrfAfterUpload, wrap(async (req, res) => {
  let w;
  try {
    w = await workOr404(req.params.id);
    perms.ensureEdit(req.user, w.teacher, w.year);
  } catch (e) { discard(req); throw e; }
  const f = readWork(req, w.section);
  if (!f.ok) {
    discard(req);
    return formView(res, { section: w.section, year: w.year, teacher: w.teacher, work: w, values: { ...w, ...f.data }, errors: f.errors }, 400);
  }
  const data = { ...f.data, updated_at: now() };
  let removeOld = false;
  if (req.file) { Object.assign(data, fileData(req.file)); removeOld = true; }
  else if (req.body.file_clear) { Object.assign(data, { file_path: '', file_name: '', file_size: 0, file_mime: '' }); removeOld = true; }
  // O'qituvchi o'zgartirsa — qayta tekshiruvga tushadi
  if (req.user.id === w.teacher_id) Object.assign(data, { review_status: 'pending' });
  await update('works', w.id, data);
  if (removeOld && w.file_path) removeStored(w.file_path);
  await sec.log(req, 'work', `Ish tahrirlandi: ${f.data.title}`);
  req.flash('success', 'O‘zgarishlar saqlandi.');
  res.redirect(`/ish/${w.id}`);
}));

r.post('/ish/:id/ochirish', wrap(async (req, res) => {
  const w = await workOr404(req.params.id);
  perms.ensureEdit(req.user, w.teacher, w.year);
  await run('DELETE FROM works WHERE id = ?', w.id);
  removeStored(w.file_path);
  await sec.log(req, 'work_delete', `Ish o‘chirildi: ${w.title}`);
  req.flash('success', 'Ish o‘chirildi.');
  res.redirect(`/ishlar/${w.section}`);
}));

r.post('/ish/:id/tekshiruv', wrap(async (req, res) => {
  const w = await workOr404(req.params.id);
  perms.ensure(perms.canReview(req.user, w.teacher));
  const decision = req.body.decision === 'approved' ? 'approved' : 'rejected';
  await update('works', w.id, {
    review_status: decision, review_comment: String(req.body.comment || '').slice(0, 1000), reviewed_by: req.user.id, reviewed_at: now(),
  });
  await sec.log(req, 'work_review', `Ish ${decision === 'approved' ? 'tasdiqlandi' : 'qaytarildi'}: ${w.title}`);
  const comment = String(req.body.comment || '').trim().slice(0, 300);
  await notify.safeNotify(w.teacher_id, decision === 'approved'
    ? { kind: 'work_approved', text: '«{title}» ishingiz tasdiqlandi.', vars: { title: w.title }, url: `/ish/${w.id}` }
    : { kind: 'work_rejected', text: comment ? '«{title}» ishingiz qaytarildi. Izoh: {comment}' : '«{title}» ishingiz qaytarildi.', vars: { title: w.title, comment }, url: `/ish/${w.id}` });
  req.flash('success', decision === 'approved' ? 'Ish tasdiqlandi.' : 'Ish o‘qituvchiga qaytarildi.');
  res.redirect(safeNext(req.body.next, `/ish/${w.id}`));
}));

async function serve(req, res, inline) {
  const w = await workOr404(req.params.id);
  perms.ensure(perms.canViewWork(req.user, w, w.teacher));
  if (!w.file_path) throw new perms.NotFound();
  const abs = absPath(w.file_path);
  if (!abs || !fs.existsSync(abs)) throw new perms.NotFound('Fayl serverda topilmadi');
  const isPdf = w.file_ext === 'pdf';
  const name = w.file_name || `${h.slug(w.title)}.${w.file_ext}`;
  res.setHeader('X-Content-Type-Options', 'nosniff');
  if (inline && isPdf) {
    res.type('application/pdf');
    res.setHeader('Content-Disposition', `inline; filename*=UTF-8''${encodeURIComponent(name)}`);
    return res.sendFile(abs);
  }
  await run('UPDATE works SET download_count = download_count + 1 WHERE id = ?', w.id);
  await sec.log(req, 'download', `Fayl yuklab olindi: ${w.title}`);
  res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox"); // yuklab olinadigan fayl brauzerda skript sifatida ishlamasin
  res.download(abs, name);
}
r.get('/ish/:id/yuklab-olish', wrap((req, res) => serve(req, res, false)));
r.get('/ish/:id/korish', wrap((req, res) => serve(req, res, true)));

module.exports = r;
