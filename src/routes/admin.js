'use strict';
const express = require('express');
const { all, get, run, insert, update } = require('../db');
const sec = require('../lib/security');
const { like } = require('../lib/helpers');
const perms = require('../lib/perms');
const { Form } = require('../lib/form');
const { requireRole, requireRecentAuth, wrap, intId } = require('../middleware');
const { ROLES, POSITIONS } = require('../constants');
const config = require('../config');
const { singleFile, discard } = require('../lib/upload');
const userImport = require('../lib/user-import');
const { tx } = require('../db');

const r = express.Router();
const adminOnly = requireRole('admin');
const managers = requireRole('admin', 'mudir');
const USERNAME_RE = /^[A-Za-z0-9._-]{3,40}$/;

function canEditUser(actor, target) {
  if (perms.isAdmin(actor)) return true;
  return perms.isMudir(actor) && target.role === 'teacher' && target.department_id === actor.department_id && target.id !== actor.id;
}
async function userOr404(id) {
  const n = intId(id);
  const u = n && await get('SELECT * FROM users WHERE id = ?', n);
  if (!u) throw new perms.NotFound();
  return u;
}

// --- Foydalanuvchilar ---------------------------------------------------------------------------
r.get('/boshqaruv/foydalanuvchilar', managers, wrap(async (req, res) => {
  const u = req.user;
  const { q = '', role = '', dept = '', status = '' } = req.query;
  const where = ['1=1'];
  const p = [];
  if (!perms.isAdmin(u)) { where.push('u.department_id = ?'); p.push(u.department_id || 0); }
  if (q) { where.push('(u.full_name ILIKE ? OR u.username ILIKE ?)'); p.push(like(q), like(q)); }
  if (role && ROLES[role]) { where.push('u.role = ?'); p.push(role); }
  if (intId(dept) && perms.isAdmin(u)) { where.push('u.department_id = ?'); p.push(intId(dept)); }
  if (['active', 'pending', 'blocked'].includes(status)) { where.push('u.status = ?'); p.push(status); }
  const users = await all(`SELECT u.*, d.name AS department_name, d.short_name AS department_short, (u.temp_password_enc <> '') AS has_temp FROM users u LEFT JOIN departments d ON d.id = u.department_id
                     WHERE ${where.join(' AND ')} ORDER BY (u.status = 'pending') DESC, lower(u.full_name) LIMIT 500`, ...p);
  users.forEach((x) => { x.editable = canEditUser(u, x); });
  res.render('admin/users', {
    users, filters: { q, role, dept, status }, departments: await all('SELECT * FROM departments ORDER BY name'),
    pendingCount: res.locals.pendingUsers, tempCount: users.filter((x) => x.has_temp && x.editable).length,
  });
}));

async function userForm(req, res, target, values, errors, status = 200) {
  const isAdm = perms.isAdmin(req.user);
  res.status(status).render('admin/user_form', {
    target, values, errors, positions: POSITIONS,
    roles: isAdm ? ROLES : { teacher: ROLES.teacher },
    departments: await perms.managedDepartments(req.user),
  });
}

r.get('/boshqaruv/foydalanuvchilar/yangi', managers, wrap(async (req, res) => {
  await userForm(req, res, null, { role: 'teacher', rate: 1, status: 'active', department_id: req.user.department_id }, {});
}));

r.get('/boshqaruv/foydalanuvchilar/:id(\\d+)', managers, wrap(async (req, res) => {
  const t = await userOr404(req.params.id);
  perms.ensure(canEditUser(req.user, t));
  await userForm(req, res, t, t, {});
}));

async function saveUser(req, res) {
  const actor = req.user;
  const target = req.params.id ? await userOr404(req.params.id) : null;
  if (target) perms.ensure(canEditUser(actor, target));
  const isAdm = perms.isAdmin(actor);
  const depts = await perms.managedDepartments(actor);
  const f = new Form(req.body);
  f.str('full_name', { required: true, max: 150, label: 'F.I.Sh.' });
  const username = f.str('username', { required: true, max: 40, label: 'Login' });
  const role = f.choice('role', isAdm ? ROLES : { teacher: 1 }, { label: 'Rol' });
  f.choice('department_id', depts.map((d) => String(d.id)), { required: !isAdm, def: '', label: 'Kafedra' });
  f.str('position', { max: 100 });
  f.str('degree', { max: 150 });
  f.dec('rate', { min: 0.1, max: 2, def: 1 });
  f.str('phone', { max: 30 });
  f.email('email');
  f.choice('status', ['active', 'pending', 'blocked'], { def: 'active' });
  const autoPw = req.body.password_mode === 'auto';
  const manualPw = req.body.password_mode === 'manual' || (!req.body.password_mode && req.body.password);
  const pw = autoPw ? sec.generatePassword() : (manualPw ? String(req.body.password || '') : '');
  if (username && !USERNAME_RE.test(username)) f.error('username', 'Login 3–40 ta lotin harfi, raqam yoki . _ - belgilaridan iborat bo‘lsin.');
  const dup = username && await get('SELECT id FROM users WHERE lower(username) = lower(?)', username);
  if (dup && (!target || dup.id !== target.id)) f.error('username', 'Bu login band.');
  if (['teacher', 'mudir'].includes(role) && !f.data.department_id) f.error('department_id', 'O‘qituvchi va kafedra mudiri uchun kafedra majburiy.');
  if (!target && !pw) f.error('password', 'Yangi foydalanuvchi uchun parol kiriting yoki «Avtomatik yaratish»ni tanlang.');
  if (target && pw && target.id === actor.id) f.error('password', 'O‘z parolingizni «Parolni almashtirish» sahifasida o‘zgartiring.');
  if (pw && !autoPw) {
    const probs = sec.passwordProblems(pw, { username, fullName: f.data.full_name });
    if (probs.length) f.error('password', probs.join(' '));
  }
  if (target && target.id === actor.id && f.data.status !== 'active') f.error('status', 'O‘zingizni bloklay olmaysiz.');
  if (target && target.id === actor.id && role !== target.role) f.error('role', 'O‘z rolingizni o‘zgartira olmaysiz.');
  if (!f.ok) return userForm(req, res, target, { ...f.data, id: target && target.id, password_mode: req.body.password_mode }, f.errors, 400);

  const data = {
    full_name: f.data.full_name, username, role, department_id: f.data.department_id ? Number(f.data.department_id) : null,
    position: f.data.position, degree: f.data.degree, rate: f.data.rate || 1, phone: f.data.phone, email: f.data.email,
    status: f.data.status,
  };
  if (pw) Object.assign(data, tempPasswordData(pw, actor));
  let id;
  if (target) {
    id = target.id;
    if (pw || data.status !== 'active' || data.role !== target.role || data.username !== target.username) data.session_version = target.session_version + 1;
    await update('users', target.id, data);
  } else {
    id = await insert('users', data);
  }
  await sec.log(req, 'user', `Foydalanuvchi ${target ? 'tahrirlandi' : 'yaratildi'}: ${data.full_name} (${username})${pw ? ', vaqtinchalik parol berildi' : ''}`);
  if (target && target.username !== username) await sec.log(req, 'user_login', `Login o‘zgartirildi: ${target.username} → ${username}`);
  if (pw) {
    req.flash('success', req.t('«{name}» saqlandi. Kirish ma’lumotlarini foydalanuvchiga bering — u birinchi kirishda parolni o‘zi almashtiradi.', { name: data.full_name }));
    return res.redirect(`/boshqaruv/foydalanuvchilar/${id}/kirish`);
  }
  req.flash('success', req.t('«{name}» saqlandi.', { name: data.full_name }));
  res.redirect('/boshqaruv/foydalanuvchilar');
}

/** Vaqtinchalik parol: xesh (kirish uchun) + shifrlangan nusxa (administrator ko'rishi uchun, foydalanuvchi almashtirguncha) */
function tempPasswordData(pw, actor) {
  return {
    password_hash: sec.hashPassword(pw), must_change_password: true, temp_password_enc: sec.sealSecret(pw),
    temp_password_set_at: new Date(), temp_password_set_by: actor.id,
  };
}

const noStore = (res) => res.set({ 'Cache-Control': 'no-store, max-age=0', Pragma: 'no-cache' });

// Kirish ma'lumotlari: login va (foydalanuvchi hali almashtirmagan bo'lsa) vaqtinchalik parol
r.get('/boshqaruv/foydalanuvchilar/:id/kirish', managers, requireRecentAuth, wrap(async (req, res) => {
  const t = await userOr404(req.params.id);
  perms.ensure(canEditUser(req.user, t) && t.id !== req.user.id);
  const password = t.temp_password_enc ? sec.openSecret(t.temp_password_enc) : null;
  const setBy = t.temp_password_set_by ? await get('SELECT full_name FROM users WHERE id = ?', t.temp_password_set_by) : null;
  await sec.log(req, 'credentials_view', `Kirish ma’lumotlari ko‘rildi: ${t.full_name} (${t.username})`);
  noStore(res);
  res.render('admin/credentials', {
    t, password, unreadable: Boolean(t.temp_password_enc && !password), setBy, siteUrl: `${req.protocol}://${req.get('host')}`,
    department: t.department_id ? await get('SELECT name FROM departments WHERE id = ?', t.department_id) : null,
  });
}));

// Parolni tiklash: yangi vaqtinchalik parol yaratiladi, barcha seanslar yopiladi
r.post('/boshqaruv/foydalanuvchilar/:id/parol-tiklash', managers, requireRecentAuth, wrap(async (req, res) => {
  const t = await userOr404(req.params.id);
  perms.ensure(canEditUser(req.user, t) && t.id !== req.user.id);
  const pw = sec.generatePassword();
  await update('users', t.id, { ...tempPasswordData(pw, req.user), session_version: t.session_version + 1 });
  await sec.clearUserFailures(t.username);
  await sec.log(req, 'password_reset', `Parol tiklandi: ${t.full_name} (${t.username})`);
  req.flash('success', req.t('{name} uchun yangi vaqtinchalik parol yaratildi. Uning barcha ochiq seanslari yopildi.', { name: t.full_name }));
  res.redirect(`/boshqaruv/foydalanuvchilar/${t.id}/kirish`);
}));

// Bosma varaqalar: vaqtinchalik paroli hali almashtirilmagan barcha foydalanuvchilar
r.get('/boshqaruv/kirish-varaqalari', managers, requireRecentAuth, wrap(async (req, res) => {
  const where = perms.isAdmin(req.user) ? "u.id <> ?" : "u.id <> ? AND u.role = 'teacher' AND u.department_id = ?";
  const p = perms.isAdmin(req.user) ? [req.user.id] : [req.user.id, req.user.department_id || 0];
  let rows = await all(`SELECT u.*, d.name AS department_name FROM users u LEFT JOIN departments d ON d.id = u.department_id
                          WHERE ${where} AND u.temp_password_enc <> '' AND u.status = 'active' ORDER BY lower(u.full_name)`, ...p);
  const onlyImport = req.query.import && Array.isArray(req.session.lastImport);
  if (onlyImport) rows = rows.filter((u) => req.session.lastImport.includes(u.id));
  const slips = rows.map((u) => ({ u, password: sec.openSecret(u.temp_password_enc) })).filter((x) => x.password);
  await sec.log(req, 'credentials_view', `Kirish varaqalari chop etish uchun ochildi (${slips.length} ta)`);
  noStore(res);
  res.render('admin/slips', { slips, onlyImport, siteUrl: `${req.protocol}://${req.get('host')}` });
}));
r.post('/boshqaruv/foydalanuvchilar/yangi', managers, wrap(saveUser));
r.post('/boshqaruv/foydalanuvchilar/:id(\\d+)', managers, wrap(saveUser));

// --- Ommaviy import (Excel / CSV) ------------------------------------------------------------------
async function importContext(req) {
  const isAdm = perms.isAdmin(req.user);
  return {
    departments: await perms.managedDepartments(req.user),
    roles: isAdm ? { teacher: ROLES.teacher, mudir: ROLES.mudir, oquv: ROLES.oquv } : { teacher: ROLES.teacher },
    maxRows: userImport.MAX_ROWS, maxMb: config.maxUploadMb,
  };
}

r.get('/boshqaruv/foydalanuvchilar/import', managers, requireRecentAuth, wrap(async (req, res) => {
  res.render('admin/import', { ...(await importContext(req)), preview: null, error: null, values: { role: 'teacher', department_id: req.user.department_id } });
}));

r.get('/boshqaruv/foydalanuvchilar/import/shablon.xlsx', managers, wrap(async (req, res) => {
  const buf = await userImport.template();
  res.type('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader('Content-Disposition', 'attachment; filename="Foydalanuvchilar_shablon.xlsx"');
  res.send(Buffer.from(buf));
}));

r.post('/boshqaruv/foydalanuvchilar/import', managers, singleFile('file', { subdir: 'tmp', allowed: ['xlsx', 'csv'] }), wrap(async (req, res, next) => {
  if (!sec.checkCsrf(req)) { discard(req); throw new perms.Forbidden(); }
  const done = () => discard(req);
  const ctx = await importContext(req);
  const at = req.session.reauthAt;
  if (!at || Date.now() - at > config.reauthMinutes * 60 * 1000) { done(); return requireRecentAuth(req, res, next); }
  const role = ctx.roles[req.body.role] ? req.body.role : 'teacher';
  const deptOk = ctx.departments.some((d) => String(d.id) === String(req.body.department_id));
  const values = { role, department_id: req.body.department_id };
  const fail = (error) => { done(); return res.status(400).render('admin/import', { ...ctx, preview: null, error, values }); };
  if (req.uploadError || !req.file) return fail(req.uploadError || 'Faylni tanlang.');
  if (role !== 'oquv' && !deptOk) return fail('Kafedrani tanlang.');
  let table;
  try {
    table = await userImport.readTable(req.file.path, req.file.originalname.toLowerCase().endsWith('.csv') ? 'csv' : 'xlsx');
  } catch {
    return fail('Faylni o‘qib bo‘lmadi. U .xlsx (Excel) yoki .csv formatida ekanini tekshiring.');
  }
  done();
  const existing = new Set((await all('SELECT lower(username) AS u FROM users')).map((x) => x.u));
  const { rows, headerError } = userImport.validate(table, existing);
  if (headerError) return fail(headerError);
  req.session.importPreview = {
    rows, role, department_id: role === 'oquv' ? null : Number(req.body.department_id), at: Date.now(), file: req.file.originalname.slice(0, 120),
  };
  const dept = ctx.departments.find((d) => String(d.id) === String(req.body.department_id));
  res.render('admin/import', { ...ctx, preview: req.session.importPreview, deptName: dept ? dept.name : '', error: null, values });
}));

r.post('/boshqaruv/foydalanuvchilar/import/tasdiqlash', managers, requireRecentAuth, wrap(async (req, res) => {
  const pv = req.session.importPreview;
  if (!pv || Date.now() - pv.at > 30 * 60 * 1000) {
    req.flash('error', 'Import muddati o‘tdi yoki fayl yuklanmagan. Faylni qayta yuklang.');
    return res.redirect('/boshqaruv/foydalanuvchilar/import');
  }
  const ctx = await importContext(req);
  // Ruxsatlarni qayta tekshirish (sessiyadagi ma'lumotga ko'r-ko'rona ishonilmaydi)
  perms.ensure(ctx.roles[pv.role] && (pv.role === 'oquv' || ctx.departments.some((d) => d.id === pv.department_id)));
  const ok = pv.rows.filter((r0) => !r0.errors.length);
  const ids = [];
  const skipped = [];
  await tx(async () => {
    for (const { data } of ok) {
      const pw = sec.generatePassword();
      const id = await insert('users', {
        full_name: data.full_name, username: data.username, role: pv.role, department_id: pv.department_id,
        position: data.position, degree: data.degree, rate: data.rate, phone: data.phone, email: data.email, status: 'active',
        ...tempPasswordData(pw, req.user),
      }, { onConflict: 'ON CONFLICT ((lower(username))) DO NOTHING' });
      if (id) ids.push(id); else skipped.push(data.username);
    }
  });
  delete req.session.importPreview;
  req.session.lastImport = ids;
  await sec.log(req, 'user_import', `Ommaviy import: ${ids.length} ta foydalanuvchi qo‘shildi (${pv.file})`);
  req.flash('success', req.t('{n} ta foydalanuvchi qo‘shildi.', { n: ids.length }) + (skipped.length ? ' ' + req.t('Login band bo‘lgani uchun o‘tkazib yuborildi: {list}.', { list: skipped.join(', ') }) : '') + ' ' + req.t('Kirish varaqalarini chop etib, xodimlarga tarqating.'));
  res.redirect(ids.length ? '/boshqaruv/kirish-varaqalari?import=1' : '/boshqaruv/foydalanuvchilar');
}));

// Ro'yxatdan o'tish arizasini tasdiqlash / rad etish
r.post('/boshqaruv/foydalanuvchilar/:id/ariza', managers, wrap(async (req, res) => {
  const t = await userOr404(req.params.id);
  perms.ensure(t.status === 'pending' && (perms.isAdmin(req.user) || (perms.isMudir(req.user) && t.department_id === req.user.department_id)));
  if (req.body.decision === 'approve') {
    await update('users', t.id, { status: 'active' });
    await sec.log(req, 'user_approve', `Ariza tasdiqlandi: ${t.full_name}`);
    req.flash('success', req.t('{name} tizimga qabul qilindi. Endi u o‘z login va paroli bilan kira oladi.', { name: t.full_name }));
  } else {
    await run("DELETE FROM users WHERE id = ? AND status = 'pending'", t.id);
    await sec.log(req, 'user_reject', `Ariza rad etildi: ${t.full_name} (${t.username})`);
    req.flash('info', req.t('{name} arizasi rad etildi va o‘chirildi.', { name: t.full_name }));
  }
  res.redirect('/boshqaruv/foydalanuvchilar');
}));

// --- Kafedralar -----------------------------------------------------------------------------------
r.get('/boshqaruv/kafedralar', adminOnly, wrap(async (req, res) => {
  const items = await all(`SELECT d.*, (SELECT COUNT(*) FROM users u WHERE u.department_id = d.id AND u.status = 'active') AS members,
    (SELECT full_name FROM users u WHERE u.department_id = d.id AND u.role = 'mudir' AND u.status = 'active' ORDER BY u.id LIMIT 1) AS head
    FROM departments d ORDER BY d.name`);
  res.render('admin/departments', { items });
}));

const deptFields = [
  { name: 'name', label: 'Kafedra nomi', required: true, span: true },
  { name: 'short_name', label: 'Qisqa nomi' },
  { name: 'faculty', label: 'Fakultet' },
  { name: 'dean_name', label: 'Fakultet dekani F.I.Sh.', help: 'Kalendar rejadagi «TASDIQLAYMAN» qismida chiqadi' },
];
function simpleForm(res, opts, status = 200) {
  res.status(status).render('admin/simple_form', { errors: {}, subtitle: '', ...opts });
}

r.get(['/boshqaruv/kafedralar/yangi', '/boshqaruv/kafedralar/:id'], adminOnly, wrap(async (req, res) => {
  const obj = req.params.id ? await get('SELECT * FROM departments WHERE id = ?', intId(req.params.id)) : {};
  if (!obj) throw new perms.NotFound();
  simpleForm(res, { title: req.params.id ? 'Kafedrani tahrirlash' : 'Yangi kafedra', fields: deptFields, values: obj, back: '/boshqaruv/kafedralar' });
}));
r.post(['/boshqaruv/kafedralar/yangi', '/boshqaruv/kafedralar/:id'], adminOnly, wrap(async (req, res) => {
  const id = req.params.id ? intId(req.params.id) : null;
  if (req.params.id && !id) throw new perms.NotFound();
  const f = new Form(req.body);
  f.str('name', { required: true, max: 255, label: 'Kafedra nomi' });
  f.str('short_name', { max: 50 });
  f.str('faculty', { max: 255 });
  f.str('dean_name', { max: 150 });
  const dup = await get('SELECT id FROM departments WHERE name = ?', f.data.name);
  if (dup && dup.id !== id) f.error('name', 'Bunday kafedra mavjud.');
  if (!f.ok) return simpleForm(res, { title: 'Kafedra', fields: deptFields, values: f.data, errors: f.errors, back: '/boshqaruv/kafedralar' }, 400);
  if (id) await update('departments', id, f.data); else await insert('departments', f.data);
  await sec.log(req, 'department', `Kafedra saqlandi: ${f.data.name}`);
  req.flash('success', 'Kafedra saqlandi.');
  res.redirect('/boshqaruv/kafedralar');
}));

// --- O'quv yillari ----------------------------------------------------------------------------------
r.get('/boshqaruv/oquv-yillari', adminOnly, wrap(async (req, res) => {
  res.render('admin/years', { items: await all('SELECT * FROM academic_years ORDER BY start_date DESC') });
}));

const yearFields = [
  { name: 'name', label: 'O‘quv yili', required: true, help: 'Masalan: 2026-2027' },
  { name: 'start_date', label: 'Boshlanishi', type: 'date', required: true },
  { name: 'end_date', label: 'Tugashi', type: 'date', required: true },
  { name: 'is_current', label: 'Joriy o‘quv yili', type: 'checkbox' },
];
r.get(['/boshqaruv/oquv-yillari/yangi', '/boshqaruv/oquv-yillari/:id'], adminOnly, wrap(async (req, res) => {
  const obj = req.params.id ? await get('SELECT * FROM academic_years WHERE id = ?', intId(req.params.id)) : {};
  if (!obj) throw new perms.NotFound();
  simpleForm(res, { title: req.params.id ? 'O‘quv yilini tahrirlash' : 'Yangi o‘quv yili', fields: yearFields, values: obj, back: '/boshqaruv/oquv-yillari' });
}));
r.post(['/boshqaruv/oquv-yillari/yangi', '/boshqaruv/oquv-yillari/:id'], adminOnly, wrap(async (req, res) => {
  const id = req.params.id ? intId(req.params.id) : null;
  if (req.params.id && !id) throw new perms.NotFound();
  const f = new Form(req.body);
  f.str('name', { required: true, max: 20, label: 'O‘quv yili' });
  f.date('start_date', { required: true });
  f.date('end_date', { required: true });
  f.bool('is_current');
  if (f.data.name && !/^\d{4}-\d{4}$/.test(f.data.name)) f.error('name', 'Ko‘rinishi: 2026-2027');
  if (f.data.start_date && f.data.end_date && f.data.start_date >= f.data.end_date) f.error('end_date', 'Tugash sanasi boshlanishdan keyin bo‘lishi kerak.');
  const dup = await get('SELECT id FROM academic_years WHERE name = ?', f.data.name);
  if (dup && dup.id !== id) f.error('name', 'Bunday o‘quv yili mavjud.');
  if (!f.ok) return simpleForm(res, { title: 'O‘quv yili', fields: yearFields, values: f.data, errors: f.errors, back: '/boshqaruv/oquv-yillari' }, 400);
  const data = { ...f.data, is_current: Boolean(f.data.is_current) };
  const newId = id || await insert('academic_years', data);
  if (id) await update('academic_years', id, data);
  if (data.is_current) await run('UPDATE academic_years SET is_current = false WHERE id <> ?', newId);
  await sec.log(req, 'year', `O‘quv yili saqlandi: ${f.data.name}`);
  req.flash('success', 'O‘quv yili saqlandi.');
  res.redirect('/boshqaruv/oquv-yillari');
}));

r.post('/boshqaruv/oquv-yillari/:id/yakunlash', adminOnly, wrap(async (req, res) => {
  const y = await get('SELECT * FROM academic_years WHERE id = ?', intId(req.params.id));
  if (!y) throw new perms.NotFound();
  const closed = !y.is_closed;
  await run('UPDATE academic_years SET is_closed = ?, closed_at = CASE WHEN ? THEN now() ELSE NULL END WHERE id = ?', closed, closed, y.id);
  await sec.log(req, 'year_close', `O‘quv yili ${closed ? 'yakunlandi' : 'qayta ochildi'}: ${y.name}`);
  req.flash('success', req.t(closed ? '{year} o‘quv yili yakunlandi — ma’lumotlar muzlatildi.' : '{year} o‘quv yili qayta ochildi.', { year: y.name }));
  res.redirect('/boshqaruv/oquv-yillari');
}));

// --- Sozlamalar -------------------------------------------------------------------------------------
const settingsFields = [
  { name: 'ministry', label: 'Vazirlik', type: 'textarea', span: true },
  { name: 'institute_name', label: 'OTM to‘liq nomi', required: true, span: true },
  { name: 'institute_short', label: 'OTM qisqa nomi', required: true },
  { name: 'approver_title', label: '«TASDIQLAYMAN» — lavozim' }, { name: 'approver_name', label: '«TASDIQLAYMAN» — F.I.Sh.' },
  { name: 'agreer_title', label: '«KELISHILDI» — lavozim' }, { name: 'agreer_name', label: '«KELISHILDI» — F.I.Sh.' },
  { name: 'study_dept_title', label: 'Akademik faoliyat bo‘limi — lavozim' }, { name: 'study_dept_name', label: 'Akademik faoliyat bo‘limi — F.I.Sh.' },
  { name: 'registrar_title', label: 'Registrator departamenti — lavozim' }, { name: 'registrar_name', label: 'Registrator departamenti — F.I.Sh.' },
  { name: 'science_dept_title', label: 'Ilmiy bo‘lim — lavozim' }, { name: 'science_dept_name', label: 'Ilmiy bo‘lim — F.I.Sh.' },
  { name: 'spiritual_dept_title', label: 'Ma’naviy-ma’rifiy bo‘lim — lavozim' }, { name: 'spiritual_dept_name', label: 'Ma’naviy-ma’rifiy bo‘lim — F.I.Sh.' },
];
r.get('/boshqaruv/sozlamalar', adminOnly, (req, res) => {
  simpleForm(res, { title: 'Tizim sozlamalari', subtitle: 'Bu ma’lumotlar PDF hujjatlarning sarlavha va imzo qismlarida ishlatiladi.', fields: settingsFields, values: res.locals.settings });
});
r.post('/boshqaruv/sozlamalar', adminOnly, wrap(async (req, res) => {
  const f = new Form(req.body);
  for (const fl of settingsFields) f.str(fl.name, { required: Boolean(fl.required), max: 300, multiline: fl.type === 'textarea', label: fl.label });
  if (!f.ok) return simpleForm(res, { title: 'Tizim sozlamalari', fields: settingsFields, values: f.data, errors: f.errors }, 400);
  await update('settings', 1, f.data);
  await sec.log(req, 'settings', 'Tizim sozlamalari o‘zgartirildi');
  req.flash('success', 'Sozlamalar saqlandi.');
  res.redirect('/boshqaruv/sozlamalar');
}));

// --- Faoliyat jurnali -----------------------------------------------------------------------------------
const LOG_GROUPS = {
  xavfsizlik: { label: 'Xavfsizlik', actions: ['login_failed', 'login_blocked', 'reauth_failed', 'password', 'password_reset', 'credentials_view', 'user_login', 'user_import'] },
  kirish: { label: 'Kirish/chiqish', actions: ['login', 'logout'] },
  foydalanuvchi: { label: 'Foydalanuvchilar', actions: ['user', 'user_approve', 'user_reject', 'user_import', 'user_login'] },
  hujjat: { label: 'Hujjat va fayllar', actions: ['subject_doc', 'subject_doc_delete', 'download', 'pdf', 'excel'] },
};
r.get('/boshqaruv/jurnal', adminOnly, wrap(async (req, res) => {
  const q = String(req.query.q || '').trim().slice(0, 100);
  const g = LOG_GROUPS[req.query.g] ? req.query.g : '';
  const page = Math.min(2000, Math.max(1, intId(req.query.page) || 1));
  const per = 50;
  const conds = [];
  const p = [];
  if (q) { conds.push('(l.description ILIKE ? OR l.action ILIKE ? OR u.full_name ILIKE ? OR l.ip ILIKE ?)'); p.push(like(q), like(q), like(q), like(q)); }
  if (g) { conds.push('l.action = ANY(?::text[])'); p.push(LOG_GROUPS[g].actions); }
  const where = conds.length ? `WHERE ${conds.join(' AND ')}` : '';
  const total = (await get(`SELECT COUNT(*) AS n FROM activity_log l LEFT JOIN users u ON u.id = l.user_id ${where}`, ...p)).n;
  const items = await all(`SELECT l.*, u.full_name FROM activity_log l LEFT JOIN users u ON u.id = l.user_id ${where}
                     ORDER BY l.id DESC LIMIT ${per} OFFSET ${(page - 1) * per}`, ...p);
  const alerts = await get(`SELECT COUNT(*) FILTER (WHERE action IN ('login_failed','login_blocked','reauth_failed')) AS failed,
      COUNT(*) FILTER (WHERE action = 'login_blocked') AS blocked, COUNT(*) FILTER (WHERE action = 'credentials_view') AS cred
    FROM activity_log WHERE created_at > now() - interval '24 hours'`);
  res.render('admin/activity', { items, q, g, groups: LOG_GROUPS, page, pages: Math.max(1, Math.ceil(total / per)), total, alerts });
}));

module.exports = r;
