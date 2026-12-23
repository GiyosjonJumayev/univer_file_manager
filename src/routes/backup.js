'use strict';
/**
 * Zaxira nusxalar (faqat administrator): ro'yxat, qo'lda yaratish, yuklab olish, tashqaridan yuklash, tiklash, o'chirish.
 * Yuklab olish, yuklash, tiklash va o'chirish — parolni qayta tasdiqlashni talab qiladi.
 */
const crypto = require('crypto');
const path = require('path');
const fs = require('fs');
const express = require('express');
const multer = require('multer');
const config = require('../config');
const sec = require('../lib/security');
const backup = require('../lib/backup');
const scheduler = require('../lib/scheduler');
const telegram = require('../lib/telegram');
const deadlines = require('../lib/deadlines');
const { requireRole, requireRecentAuth, wrap } = require('../middleware');
const { Forbidden } = require('../lib/perms');

const r = express.Router();
const admin = requireRole('admin');

r.get('/boshqaruv/zaxira', admin, wrap(async (req, res) => {
  const [items, disk, last, tg] = await Promise.all([backup.list(), backup.diskInfo(), scheduler.lastRun('backup'), telegram.stats()]);
  res.render('admin/backup', {
    title: req.t('Zaxira nusxalar'), items, disk, last, tg, busy: backup.isBusy(),
    cfg: { ...config.backup, dir: config.backup.dir, timezone: config.timezone, reminderTime: config.reminderTime, appUrl: config.appUrl },
    uploadToken: res.locals.csrf,
  });
}));

r.post('/boshqaruv/zaxira/yaratish', admin, wrap(async (req, res) => {
  try {
    const b = await backup.createBackup({ kind: 'manual', userId: req.user.id });
    await sec.log(req, 'backup', `Zaxira nusxa yaratildi: ${b.name}`);
    req.flash('success', req.t('Zaxira nusxa yaratildi: {name} ({rows} qator, {files} fayl).', b));
  } catch (e) {
    req.flash('error', req.t('Zaxira nusxa yaratilmadi: {error}', { error: req.t(e.message) }));
  }
  res.redirect('/boshqaruv/zaxira');
}));

r.get('/boshqaruv/zaxira/fayl/:name', admin, requireRecentAuth, wrap(async (req, res, next) => {
  const file = backup.filePath(req.params.name);
  if (!file || !fs.existsSync(file)) return next();
  await sec.log(req, 'backup_download', `Zaxira yuklab olindi: ${req.params.name}`);
  res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox");
  res.download(file, req.params.name);
}));

r.post('/boshqaruv/zaxira/fayl/:name/ochirish', admin, requireRecentAuth, wrap(async (req, res) => {
  if (await backup.remove(req.params.name)) {
    await sec.log(req, 'backup_delete', `Zaxira o‘chirildi: ${req.params.name}`);
    req.flash('info', 'Zaxira nusxa o‘chirildi.');
  }
  res.redirect('/boshqaruv/zaxira');
}));

r.post('/boshqaruv/zaxira/fayl/:name/tiklash', admin, requireRecentAuth, wrap(async (req, res) => {
  const name = req.params.name;
  if (!backup.isValidName(name)) throw new Forbidden();
  if (String(req.body.confirm || '').trim().toUpperCase() !== 'TIKLASH') {
    req.flash('error', 'Tasdiqlash uchun TIKLASH so‘zini yozing.');
    return res.redirect('/boshqaruv/zaxira');
  }
  let result;
  try {
    result = await backup.restore(name, { userId: req.user.id });
  } catch (e) {
    req.flash('error', req.t('Tiklab bo‘lmadi: {error}. Ma’lumotlar o‘zgarmadi.', { error: req.t(e.message) }));
    return res.redirect('/boshqaruv/zaxira');
  }
  deadlines.invalidate();
  // Barcha seanslar yopildi — qayta kirish kerak
  req.session.destroy(() => res.redirect(`/kirish?tiklandi=1&fayl=${encodeURIComponent(result.preRestore)}`));
}));

// Tashqaridan zaxira faylini yuklash: CSRF fayl qabul qilinishidan OLDIN tekshiriladi (kalit — manzilda)
const incoming = multer({
  storage: multer.diskStorage({
    destination: (req, file, cb) => fs.mkdir(config.backup.dir, { recursive: true, mode: 0o700 }, (e) => cb(e, config.backup.dir)),
    filename: (req, file, cb) => cb(null, `upload-${crypto.randomBytes(8).toString('hex')}.zip`),
  }),
  limits: { fileSize: config.backup.maxUploadMb * 1024 * 1024, files: 1, fields: 5 },
  fileFilter: (req, file, cb) => cb(null, path.extname(file.originalname || '').toLowerCase() === '.zip'),
}).single('file');

function csrfFromQuery(req, res, next) {
  const sent = String(req.query._csrf || '');
  const exp = req.session && req.session.csrf;
  const ok = exp && sent && sent.length === exp.length && crypto.timingSafeEqual(Buffer.from(sent), Buffer.from(exp));
  return ok ? next() : next(new Forbidden());
}

r.post('/boshqaruv/zaxira/yuklash', admin, csrfFromQuery, requireRecentAuth, (req, res, next) => {
  incoming(req, res, (err) => {
    if (err) {
      req.flash('error', err.code === 'LIMIT_FILE_SIZE' ? req.t('Fayl hajmi {n} MB dan oshmasligi kerak.', { n: config.backup.maxUploadMb }) : 'Faylni yuklab bo‘lmadi.');
      return res.redirect('/boshqaruv/zaxira');
    }
    next();
  });
}, wrap(async (req, res) => {
  if (!req.file) {
    req.flash('error', 'ZIP formatidagi zaxira faylini tanlang.');
    return res.redirect('/boshqaruv/zaxira');
  }
  try {
    const name = await backup.importUploaded(req.file.path);
    await sec.log(req, 'backup', `Zaxira fayli yuklandi: ${name} (${String(req.file.originalname).slice(0, 100)})`);
    req.flash('success', req.t('Fayl tekshirildi va ro‘yxatga qo‘shildi: {name}. Endi undan tiklash mumkin.', { name }));
  } catch (e) {
    req.flash('error', req.t('Fayl qabul qilinmadi: {error}', { error: req.t(e.message) }));
  }
  res.redirect('/boshqaruv/zaxira');
}));

module.exports = r;
