'use strict';
/**
 * Kafedra hujjatlari: har bir kafedra o'z hujjatlarini (nizom, ish reja, majlis bayonnomalari, hisobotlar…) yuritadi.
 * Har bir hujjatning o'zbek, rus va ingliz tilidagi varianti alohida fayl sifatida bir martadan yuklanadi.
 * Ko'rish: kafedra a'zolari, o'quv bo'limi, administrator. Qo'shish: kafedra a'zolari (o'qituvchi, mudir), admin.
 * Tahrirlash: hujjat muallifi yoki mudir/admin. O'chirish: faqat mudir/admin.
 */
const fs = require('fs');
const express = require('express');
const { all, get, run, insert, update, tx } = require('../db');
const sec = require('../lib/security');
const perms = require('../lib/perms');
const repo = require('../lib/repo');
const config = require('../config');
const filters = require('../lib/filters');
const { like } = require('../lib/helpers');
const { Form } = require('../lib/form');
const { multiFiles, discardAll, sha256, relPath, cleanName, absPath, removeStored } = require('../lib/upload');
const { requireRole, wrap, safeNext, intId } = require('../middleware');
const { DEPT_DOC_CATEGORIES: CATS, DOC_LANGS, SEMESTERS } = require('../constants');

const r = express.Router();
const viewers = requireRole('admin', 'mudir', 'teacher', 'oquv');
const LANGS = Object.keys(DOC_LANGS);
const FILE_FIELDS = LANGS.map((l) => `file_${l}`);
const SORTS = ['new', 'date', 'title', 'category'];

const canView = (u, deptId) => perms.isAdmin(u) || perms.isStudy(u) || (u.department_id && u.department_id === deptId);
const canCreateIn = (u, deptId) => perms.isAdmin(u) || (perms.hasOwnWork(u) && u.department_id === deptId);
const canEdit = (u, d) => perms.canManageCatalog(u, d.department_id) || (d.created_by === u.id && u.department_id === d.department_id);
const canDelete = (u, d) => perms.canManageCatalog(u, d.department_id);

/** Hujjat qo'shish mumkin bo'lgan kafedralar */
async function creatableDepts(u) {
  if (perms.isAdmin(u)) return all('SELECT * FROM departments ORDER BY name');
  if (perms.hasOwnWork(u) && u.department_id) return all('SELECT * FROM departments WHERE id = ?', u.department_id);
  return [];
}

async function docOr404(id, u) {
  const d = await get(`SELECT d.*, dp.name AS department_name, dp.short_name AS department_short, y.name AS year_name, y.is_closed AS year_closed,
      u.full_name AS author_name FROM dept_documents d JOIN departments dp ON dp.id = d.department_id
      LEFT JOIN academic_years y ON y.id = d.year_id LEFT JOIN users u ON u.id = d.created_by WHERE d.id = ?`, intId(id));
  if (!d) throw new perms.NotFound();
  perms.ensure(canView(u, d.department_id));
  return d;
}

async function filesFor(ids) {
  if (!ids.length) return {};
  const rows = await all(`SELECT f.*, u.full_name AS uploader_name FROM dept_document_files f LEFT JOIN users u ON u.id = f.uploaded_by
                          WHERE f.document_id = ANY(?::int[])`, ids);
  const map = {};
  for (const f of rows) {
    f.file_ext = (f.file_name.split('.').pop() || '').toLowerCase();
    (map[f.document_id] = map[f.document_id] || {})[f.lang] = f;
  }
  return map;
}

/** Tanlangan fayllarni saqlash (har til — bir marta). Saqlanmagan tillar ro'yxatini qaytaradi. */
async function storeFiles(req, docId) {
  const stored = [];
  const skipped = [];
  for (const lang of LANGS) {
    const f = req.langFiles[`file_${lang}`];
    if (!f) continue;
    const id = await insert('dept_document_files', {
      document_id: docId, lang, file_path: relPath(f.path), file_name: cleanName(f.originalname), file_size: f.size,
      sha256: await sha256(f.path), uploaded_by: req.user.id,
    }, { onConflict: 'ON CONFLICT (document_id, lang) DO NOTHING' });
    if (id) stored.push(lang);
    else { skipped.push(lang); fs.rm(f.path, { force: true }, () => {}); }
  }
  req.langFiles = {};
  return { stored, skipped };
}

// --- Ro'yxat ---------------------------------------------------------------------------------------
r.get('/kafedra-hujjatlari', viewers, wrap(async (req, res) => {
  const u = req.user;
  const scope = await filters.deptScope(req);
  const f = { ...filters.common(req, { sorts: SORTS, defSort: 'new' }), dept: scope.dept };
  f.category = CATS[req.query.cat] ? req.query.cat : '';
  const years = await repo.allYears();
  f.y = req.query.y === 'none' ? 'none' : (years.some((y) => String(y.id) === String(req.query.y)) ? Number(req.query.y) : '');
  const conds = ['d.department_id = ANY(?::int[])'];
  const p = [scope.ids];
  if (f.q) { conds.push('(d.title ILIKE ? OR d.number ILIKE ? OR d.note ILIKE ? OR d.direction ILIKE ?)'); p.push(like(f.q), like(f.q), like(f.q), like(f.q)); }
  if (f.direction) { conds.push('d.direction = ?'); p.push(f.direction); }
  if (f.semester) { conds.push('d.semester = ?'); p.push(f.semester); }
  if (f.y === 'none') conds.push('d.year_id IS NULL');
  else if (f.y) { conds.push('d.year_id = ?'); p.push(f.y); }
  if (f.lang) { conds.push('EXISTS (SELECT 1 FROM dept_document_files x WHERE x.document_id = d.id AND x.lang = ?)'); p.push(f.lang); }
  const where = conds.join(' AND ');
  // Turkumlar bo'yicha sonlar (turkum filtrisiz)
  const catCounts = Object.fromEntries((await all(`SELECT d.category, COUNT(*) AS n FROM dept_documents d WHERE ${where} GROUP BY d.category`, ...p)).map((x) => [x.category, x.n]));
  if (f.category) { conds.push('d.category = ?'); p.push(f.category); }
  const order = {
    new: 'd.created_at DESC', date: 'd.doc_date DESC NULLS LAST, d.created_at DESC', title: 'lower(d.title)', category: 'd.category, d.doc_date DESC NULLS LAST',
  }[f.sort];
  const page = Math.min(1000, Math.max(1, intId(req.query.page) || 1));
  const per = 30;
  const total = (await get(`SELECT COUNT(*) AS n FROM dept_documents d WHERE ${conds.join(' AND ')}`, ...p)).n;
  const items = await all(`SELECT d.*, dp.name AS department_name, dp.short_name AS department_short, y.name AS year_name, u.full_name AS author_name
      FROM dept_documents d JOIN departments dp ON dp.id = d.department_id LEFT JOIN academic_years y ON y.id = d.year_id
      LEFT JOIN users u ON u.id = d.created_by WHERE ${conds.join(' AND ')} ORDER BY ${order} LIMIT ${per} OFFSET ${(page - 1) * per}`, ...p);
  const files = await filesFor(items.map((d) => d.id));
  res.render('deptdocs/list', {
    items, files, f, scope, years, catCounts, total, page, pages: Math.max(1, Math.ceil(total / per)),
    directions: await filters.directionsFor(scope.departments.map((d) => d.id)),
    active: filters.activeCount(f) + (f.y ? 1 : 0),
    canCreate: (await creatableDepts(u)).length > 0,
  });
}));

// --- Qo'shish / tahrirlash ---------------------------------------------------------------------------
async function form(req, res, { doc = null, values, errors = {}, status = 200 }) {
  res.status(status).render('deptdocs/form', {
    doc, values, errors, departments: doc ? [{ id: doc.department_id, name: doc.department_name }] : await creatableDepts(req.user),
    years: await repo.allYears(), directions: await filters.directionsFor(doc ? [doc.department_id] : (await creatableDepts(req.user)).map((d) => d.id)),
    files: doc ? (await filesFor([doc.id]))[doc.id] || {} : {}, maxMb: config.maxUploadMb, allowed: config.allowedDocExt,
  });
}

function readForm(req, depts) {
  const f = new Form(req.body);
  f.choice('department_id', depts.map((d) => String(d.id)), { label: 'Kafedra' });
  f.choice('category', CATS, { label: 'Turkum' });
  f.str('title', { required: true, max: 300, label: 'Hujjat nomi' });
  f.str('number', { max: 60 });
  f.date('doc_date');
  f.str('year_id', { max: 12 });
  f.choice('semester', ['1', '2'], { required: false });
  f.str('direction', { max: 255 });
  f.str('note', { max: 2000, multiline: true });
  return f;
}

r.get('/kafedra-hujjatlari/yangi', viewers, wrap(async (req, res) => {
  const depts = await creatableDepts(req.user);
  perms.ensure(depts.length);
  const cat = CATS[req.query.cat] ? req.query.cat : 'boshqa';
  await form(req, res, { values: { department_id: req.user.department_id || depts[0].id, category: cat, year_id: req.year ? req.year.id : '' } });
}));

r.post('/kafedra-hujjatlari/yangi', viewers, multiFiles(FILE_FIELDS, { subdir: 'department' }), wrap(async (req, res) => {
  if (!sec.checkCsrf(req)) { discardAll(req); throw new perms.Forbidden(); }
  const depts = await creatableDepts(req.user);
  if (!depts.length) { discardAll(req); throw new perms.Forbidden(); }
  const f = readForm(req, depts);
  const year = f.data.year_id ? await repo.getYear(f.data.year_id) : null;
  if (f.data.year_id && !year) f.error('year_id', 'Noto‘g‘ri tanlov.');
  if (year && !perms.yearEditable(req.user, year)) f.error('year_id', 'Bu o‘quv yili yakunlangan.');
  for (const [k, v] of Object.entries(req.uploadErrors)) f.error(k === '_' ? '_' : k, v);
  if (!f.ok) { discardAll(req); return form(req, res, { values: f.data, errors: f.errors, status: 400 }); }
  let id;
  let result;
  await tx(async () => {
    id = await insert('dept_documents', {
      department_id: Number(f.data.department_id), category: f.data.category, title: f.data.title, number: f.data.number,
      doc_date: f.data.doc_date || null, year_id: year ? year.id : null, semester: f.data.semester ? Number(f.data.semester) : null,
      direction: f.data.direction, note: f.data.note, created_by: req.user.id,
    });
    result = await storeFiles(req, id);
  });
  await sec.log(req, 'dept_doc', `Kafedra hujjati qo‘shildi: ${f.data.title} (${result.stored.join(', ') || 'faylsiz'})`);
  req.flash('success', req.t(result.stored.length ? '«{title}» saqlandi. Yuklangan tillar: {langs}.' : '«{title}» saqlandi. Endi uning til variantlarini yuklang.',
    { title: f.data.title, langs: result.stored.map((l) => l.toUpperCase()).join(', ') }));
  res.redirect(`/kafedra-hujjatlari/${id}`);
}));

r.get('/kafedra-hujjatlari/:id(\\d+)', viewers, wrap(async (req, res) => {
  const d = await docOr404(req.params.id, req.user);
  const files = (await filesFor([d.id]))[d.id] || {};
  const yearOpen = !d.year_closed || perms.isAdmin(req.user);
  res.render('deptdocs/detail', {
    d, files, maxMb: config.maxUploadMb, allowed: config.allowedDocExt,
    canUpload: canEdit(req.user, d) && yearOpen, canEdit: canEdit(req.user, d) && yearOpen, canDelete: canDelete(req.user, d),
  });
}));

r.get('/kafedra-hujjatlari/:id(\\d+)/tahrir', viewers, wrap(async (req, res) => {
  const d = await docOr404(req.params.id, req.user);
  perms.ensure(canEdit(req.user, d) && (!d.year_closed || perms.isAdmin(req.user)));
  await form(req, res, { doc: d, values: d });
}));

r.post('/kafedra-hujjatlari/:id(\\d+)/tahrir', viewers, wrap(async (req, res) => {
  const d = await docOr404(req.params.id, req.user);
  perms.ensure(canEdit(req.user, d) && (!d.year_closed || perms.isAdmin(req.user)));
  req.body.department_id = String(d.department_id); // kafedra o'zgarmaydi
  const f = readForm(req, [{ id: d.department_id }]);
  const year = f.data.year_id ? await repo.getYear(f.data.year_id) : null;
  if (f.data.year_id && !year) f.error('year_id', 'Noto‘g‘ri tanlov.');
  if (year && year.id !== d.year_id && !perms.yearEditable(req.user, year)) f.error('year_id', 'Bu o‘quv yili yakunlangan.');
  if (!f.ok) return form(req, res, { doc: d, values: { ...d, ...f.data }, errors: f.errors, status: 400 });
  await update('dept_documents', d.id, {
    category: f.data.category, title: f.data.title, number: f.data.number, doc_date: f.data.doc_date || null, year_id: year ? year.id : null,
    semester: f.data.semester ? Number(f.data.semester) : null, direction: f.data.direction, note: f.data.note, updated_at: new Date(),
  });
  await sec.log(req, 'dept_doc', `Kafedra hujjati tahrirlandi: ${f.data.title}`);
  req.flash('success', req.t('O‘zgarishlar saqlandi.'));
  res.redirect(`/kafedra-hujjatlari/${d.id}`);
}));

r.post('/kafedra-hujjatlari/:id(\\d+)/ochirish', viewers, wrap(async (req, res) => {
  const d = await docOr404(req.params.id, req.user);
  perms.ensure(canDelete(req.user, d));
  const fl = await all('SELECT file_path FROM dept_document_files WHERE document_id = ?', d.id);
  await run('DELETE FROM dept_documents WHERE id = ?', d.id);
  fl.forEach((x) => removeStored(x.file_path));
  await sec.log(req, 'dept_doc_delete', `Kafedra hujjati o‘chirildi: ${d.title}`);
  req.flash('success', req.t('Hujjat o‘chirildi.'));
  res.redirect('/kafedra-hujjatlari');
}));

// --- Til variantlari (fayllar) -----------------------------------------------------------------------
r.post('/kafedra-hujjatlari/:id(\\d+)/fayl', viewers, multiFiles(FILE_FIELDS, { subdir: 'department' }), wrap(async (req, res) => {
  if (!sec.checkCsrf(req)) { discardAll(req); throw new perms.Forbidden(); }
  let d;
  try {
    d = await docOr404(req.params.id, req.user);
    perms.ensure(canEdit(req.user, d) && (!d.year_closed || perms.isAdmin(req.user)));
  } catch (e) { discardAll(req); throw e; }
  const errs = Object.values(req.uploadErrors);
  if (errs.length) { discardAll(req); req.flash('error', req.t(errs[0])); return res.redirect(`/kafedra-hujjatlari/${d.id}`); }
  if (!Object.keys(req.langFiles).length) { req.flash('error', req.t('Faylni tanlang.')); return res.redirect(`/kafedra-hujjatlari/${d.id}`); }
  const { stored, skipped } = await storeFiles(req, d.id);
  if (stored.length) {
    await sec.log(req, 'dept_doc_file', `Kafedra hujjati fayli yuklandi: ${d.title} (${stored.join(', ')})`);
    req.flash('success', req.t('Yuklandi: {langs}.', { langs: stored.map((l) => l.toUpperCase()).join(', ') }));
  }
  if (skipped.length) req.flash('error', req.t('Bu tildagi variant allaqachon yuklangan, qayta yuklash mumkin emas: {langs}.', { langs: skipped.map((l) => l.toUpperCase()).join(', ') }));
  res.redirect(safeNext(req.body.next, `/kafedra-hujjatlari/${d.id}`));
}));

async function fileOr404(req) {
  const fl = await get('SELECT * FROM dept_document_files WHERE id = ?', intId(req.params.fid));
  if (!fl) throw new perms.NotFound();
  const d = await docOr404(fl.document_id, req.user);
  return { fl, d };
}

r.get('/kafedra-hujjatlari/fayl/:fid', viewers, wrap(async (req, res) => {
  const { fl, d } = await fileOr404(req);
  const abs = absPath(fl.file_path);
  if (!abs || !fs.existsSync(abs)) throw new perms.NotFound('Fayl serverda topilmadi');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  if (req.query.view && fl.file_name.toLowerCase().endsWith('.pdf')) {
    res.type('application/pdf');
    res.setHeader('Content-Disposition', `inline; filename*=UTF-8''${encodeURIComponent(fl.file_name)}`);
    return res.sendFile(abs);
  }
  await run('UPDATE dept_document_files SET download_count = download_count + 1 WHERE id = ?', fl.id);
  await sec.log(req, 'download', `Kafedra hujjati yuklab olindi: ${d.title} (${fl.lang})`);
  res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox");
  res.download(abs, fl.file_name);
}));

r.post('/kafedra-hujjatlari/fayl/:fid/ochirish', viewers, wrap(async (req, res) => {
  const { fl, d } = await fileOr404(req);
  perms.ensure(canDelete(req.user, d));
  await run('DELETE FROM dept_document_files WHERE id = ?', fl.id);
  removeStored(fl.file_path);
  await sec.log(req, 'dept_doc_delete', `Kafedra hujjati fayli o‘chirildi: ${d.title} (${fl.lang}, ${fl.file_name})`);
  req.flash('success', req.t('{lang} varianti o‘chirildi. Endi to‘g‘ri faylni yuklash mumkin.', { lang: fl.lang.toUpperCase() }));
  res.redirect(`/kafedra-hujjatlari/${d.id}`);
}));

module.exports = r;
module.exports.CATS = CATS;
module.exports.SEMESTERS = SEMESTERS;
