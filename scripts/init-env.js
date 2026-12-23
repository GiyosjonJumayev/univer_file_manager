'use strict';
/** .env faylini yaratadi va tasodifiy SESSION_SECRET yozadi (agar mavjud bo'lmasa) */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const root = path.join(__dirname, '..');
const env = path.join(root, '.env');
if (fs.existsSync(env)) {
  console.log('.env allaqachon mavjud — o‘zgartirilmadi.');
} else {
  const tpl = fs.readFileSync(path.join(root, '.env.example'), 'utf8');
  const secret = crypto.randomBytes(48).toString('hex');
  fs.writeFileSync(env, tpl.replace(/^SESSION_SECRET=.*$/m, `SESSION_SECRET=${secret}`), { mode: 0o600 });
  console.log('.env yaratildi, SESSION_SECRET avtomatik o‘rnatildi.');
}
