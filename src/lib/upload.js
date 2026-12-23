'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const multer = require('multer');
const config = require('../config');

const MAGIC = {
  pdf: [[0x25, 0x50, 0x44, 0x46]],
  png: [[0x89, 0x50, 0x4e, 0x47]],
  jpg: [[0xff, 0xd8, 0xff]],
  jpeg: [[0xff, 0xd8, 0xff]],
  zip: [[0x50, 0x4b]], docx: [[0x50, 0x4b]], xlsx: [[0x50, 0x4b]], pptx: [[0x50, 0x4b]], odt: [[0x50, 0x4b]],
  doc: [[0xd0, 0xcf, 0x11, 0xe0]], xls: [[0xd0, 0xcf, 0x11, 0xe0]], ppt: [[0xd0, 0xcf, 0x11, 0xe0]],
  rar: [[0x52, 0x61, 0x72, 0x21]],
};

/** Fayl mazmuni kengaytmasiga mosligini tekshiradi. Xato matni yoki null qaytaradi. */
function validateStoredFile(file) {
  const ext = path.extname(file.originalname).slice(1).toLowerCase();
  const fd = fs.openSync(file.path, 'r');
  const head = Buffer.alloc(8);
  fs.readSync(fd, head, 0, 8, 0);
  fs.closeSync(fd);
  if (file.size === 0) return 'Fayl bo‘sh.';
  if ((head[0] === 0x4d && head[1] === 0x5a) || head.subarray(0, 4).equals(Buffer.from([0x7f, 0x45, 0x4c, 0x46]))) {
    return 'Bajariladigan fayllarni yuklash taqiqlangan.';
  }
  const sigs = MAGIC[ext];
  if (sigs && !sigs.some((s) => s.every((b, i) => head[i] === b))) return `Fayl mazmuni «.${ext}» formatiga mos emas.`;
  return null;
}

function sha256(file) {
  return new Promise((resolve, reject) => {
    const h = crypto.createHash('sha256');
    fs.createReadStream(file).on('data', (d) => h.update(d)).on('end', () => resolve(h.digest('hex'))).on('error', reject);
  });
}

/**
 * Bitta faylni qabul qiluvchi middleware. Xatolar req.uploadError ga yoziladi (sahifani qayta ko'rsatish uchun).
 * opts: { subdir: 'works' | 'subjects', allowed: [...kengaytmalar] }
 */
function singleFile(field, { subdir = 'works', allowed = config.allowedExt } = {}) {
  const storage = multer.diskStorage({
    destination: (req, file, cb) => {
      const d = new Date();
      const dir = path.join(config.uploadDir, subdir, String(d.getFullYear()), String(d.getMonth() + 1).padStart(2, '0'));
      fs.mkdir(dir, { recursive: true }, (err) => cb(err, dir));
    },
    filename: (req, file, cb) => cb(null, crypto.randomUUID() + path.extname(file.originalname).toLowerCase().replace(/[^.a-z0-9]/g, '')),
  });
  const upload = multer({
    storage,
    limits: { fileSize: config.maxUploadMb * 1024 * 1024, files: 1, fields: 60, fieldSize: 64 * 1024 },
    fileFilter: (req, file, cb) => {
      const ext = path.extname(file.originalname).slice(1).toLowerCase();
      if (!allowed.includes(ext)) {
        req.uploadError = `«.${ext || '?'}» turidagi fayllarni yuklash mumkin emas. Ruxsat etilgan: ${allowed.join(', ')}.`;
        return cb(null, false);
      }
      cb(null, true);
    },
  }).single(field);

  return (req, res, next) => upload(req, res, (err) => {
    if (err) {
      req.uploadError = err.code === 'LIMIT_FILE_SIZE' ? `Fayl hajmi ${config.maxUploadMb} MB dan oshmasligi kerak.` : 'Faylni yuklashda xatolik.';
    }
    if (req.file && !req.uploadError) {
      const problem = validateStoredFile(req.file);
      if (problem) req.uploadError = problem;
    }
    if (req.uploadError && req.file) {
      fs.rm(req.file.path, { force: true }, () => {});
      req.file = null;
    }
    next();
  });
}

/**
 * Bir nechta nomlangan fayl maydoni (masalan, file_uz / file_ru / file_en — hujjatning til variantlari).
 * Natija: req.langFiles = { maydon: file }, xatolar: req.uploadErrors = { maydon: matn }.
 */
function multiFiles(fields, { subdir = 'docs', allowed = config.allowedDocExt } = {}) {
  const storage = multer.diskStorage({
    destination: (req, file, cb) => {
      const d = new Date();
      const dir = path.join(config.uploadDir, subdir, String(d.getFullYear()), String(d.getMonth() + 1).padStart(2, '0'));
      fs.mkdir(dir, { recursive: true }, (err) => cb(err, dir));
    },
    filename: (req, file, cb) => cb(null, crypto.randomUUID() + path.extname(file.originalname).toLowerCase().replace(/[^.a-z0-9]/g, '')),
  });
  const upload = multer({
    storage,
    limits: { fileSize: config.maxUploadMb * 1024 * 1024, files: fields.length, fields: 60, fieldSize: 64 * 1024 },
    fileFilter: (req, file, cb) => {
      const ext = path.extname(file.originalname).slice(1).toLowerCase();
      if (!allowed.includes(ext)) {
        (req.uploadErrors = req.uploadErrors || {})[file.fieldname] = `«.${ext || '?'}» turidagi fayllarni yuklash mumkin emas. Ruxsat etilgan: ${allowed.join(', ')}.`;
        return cb(null, false);
      }
      cb(null, true);
    },
  }).fields(fields.map((name) => ({ name, maxCount: 1 })));

  return (req, res, next) => upload(req, res, (err) => {
    req.uploadErrors = req.uploadErrors || {};
    req.langFiles = {};
    if (err) {
      req.uploadErrors._ = err.code === 'LIMIT_FILE_SIZE' ? `Fayl hajmi ${config.maxUploadMb} MB dan oshmasligi kerak.` : 'Faylni yuklashda xatolik.';
    }
    for (const name of fields) {
      const f = req.files && req.files[name] && req.files[name][0];
      if (!f) continue;
      const problem = err ? 'x' : validateStoredFile(f);
      if (problem) {
        if (problem !== 'x') req.uploadErrors[name] = problem;
        fs.rm(f.path, { force: true }, () => {});
      } else req.langFiles[name] = f;
    }
    next();
  });
}

function discardAll(req) {
  for (const f of Object.values(req.langFiles || {})) fs.rm(f.path, { force: true }, () => {});
  req.langFiles = {};
}

const relPath = (abs) => path.relative(config.uploadDir, abs).split(path.sep).join('/');
const cleanName = (n) => path.basename(n).replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_').slice(0, 255);

/** Saqlangan faylning to'liq yo'li (yuklash papkasidan tashqariga chiqishga yo'l qo'ymaydi) */
function absPath(rel) {
  if (!rel) return null;
  const root = path.resolve(config.uploadDir);
  const abs = path.resolve(root, rel);
  return abs.startsWith(root + path.sep) ? abs : null;
}

function removeStored(rel) {
  const abs = absPath(rel);
  if (abs) fs.rm(abs, { force: true }, () => {});
}

function discard(req) {
  if (req.file) fs.rm(req.file.path, { force: true }, () => {});
}

module.exports = { singleFile, multiFiles, discardAll, removeStored, validateStoredFile, sha256, relPath, cleanName, absPath, discard };
