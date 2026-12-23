'use strict';
const path = require('path');
const crypto = require('crypto');
require('dotenv').config({ path: path.join(__dirname, '..', '.env'), quiet: true });

const ROOT = path.join(__dirname, '..');
const env = process.env;
const isProd = env.NODE_ENV === 'production';
const bool = (v, d) => (v === undefined ? d : ['1', 'true', 'yes', 'on'].includes(String(v).toLowerCase()));

let sessionSecret = env.SESSION_SECRET;
if (!sessionSecret) {
  if (isProd) throw new Error("SESSION_SECRET o'rnatilmagan. .env faylini tekshiring.");
  sessionSecret = 'dev-only-' + crypto.createHash('sha256').update(ROOT).digest('hex');
}

const allowedDocExt = ['pdf', 'doc', 'docx'];

module.exports = {
  allowedDocExt,
  ROOT,
  isProd,
  isTest: env.NODE_ENV === 'test',
  port: Number(env.PORT || 3000),
  host: env.HOST || '0.0.0.0',
  sessionSecret,
  // Vaqtinchalik parollarni shifrlash kaliti (bo'lmasa SESSION_SECRET'dan hosil qilinadi)
  credentialsKey: env.CREDENTIALS_KEY || '',
  secureCookies: bool(env.SECURE_COOKIES, false),
  trustProxy: bool(env.TRUST_PROXY, false),
  databaseUrl: env.DATABASE_URL || 'postgres://elib:elib_dev_pw@127.0.0.1:5432/elibrary',
  dbPoolSize: Number(env.DB_POOL_SIZE || 10),
  dbSsl: bool(env.DB_SSL, false),
  uploadDir: env.UPLOAD_DIR || path.join(ROOT, 'uploads'),
  maxUploadMb: Number(env.MAX_UPLOAD_MB || 30),
  sessionHours: Number(env.SESSION_HOURS || 8), // harakatsizlik muddati
  sessionMaxHours: Number(env.SESSION_MAX_HOURS || 12), // seansning eng uzoq umri
  reauthMinutes: 10, // maxfiy amallar oldidan parolni qayta so'rash oralig'i
  cookieName: bool(env.SECURE_COOKIES, false) ? '__Host-elib.sid' : 'elib.sid',
  allowRegistration: bool(env.ALLOW_REGISTRATION, true),
  login: { maxAttempts: 5, lockMinutes: 15 },
  // Ilova manzili (Telegram xabarlaridagi havolalar uchun), masalan: http://192.168.1.10:3000
  appUrl: String(env.APP_URL || '').replace(/\/+$/, ''),
  timezone: env.APP_TIMEZONE || 'Asia/Tashkent',
  telegram: {
    token: env.TELEGRAM_BOT_TOKEN || '',
    api: String(env.TELEGRAM_API || 'https://api.telegram.org').replace(/\/+$/, ''),
    username: String(env.TELEGRAM_BOT_USERNAME || '').replace(/^@/, ''),
    enabled: Boolean(env.TELEGRAM_BOT_TOKEN) && bool(env.TELEGRAM_ENABLED, true),
  },
  reminderTime: /^\d{2}:\d{2}$/.test(env.REMINDER_TIME || '') ? env.REMINDER_TIME : '09:00',
  backup: {
    enabled: bool(env.BACKUP_ENABLED, true),
    dir: env.BACKUP_DIR || path.join(ROOT, 'data', 'backups'),
    time: /^\d{2}:\d{2}$/.test(env.BACKUP_TIME || '') ? env.BACKUP_TIME : '02:30',
    keep: Math.max(1, Number(env.BACKUP_KEEP || 14)),
    maxUploadMb: Number(env.BACKUP_MAX_UPLOAD_MB || 2048),
  },
  allowedExt: ['pdf', 'doc', 'docx', 'xls', 'xlsx', 'ppt', 'pptx', 'odt', 'rtf', 'txt', 'jpg', 'jpeg', 'png', 'zip', 'rar'],
};
