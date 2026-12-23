'use strict';
/** Ma'lumotlar bazasi sxemasini yaratish/yangilash:  npm run migrate */
const { migrate, close } = require('../src/db');

migrate()
  .then(async () => { console.log('Ma’lumotlar bazasi sxemasi tayyor.'); await close(); })
  .catch(async (e) => { console.error('Xatolik:', e.message); await close().catch(() => {}); process.exit(1); });
