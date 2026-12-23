'use strict';
const config = require('./config');
const app = require('./app');
const { migrate, close } = require('./db');
const scheduler = require('./lib/scheduler');
const telegram = require('./lib/telegram');
const os = require('os');

migrate().then(() => app.listen(config.port, config.host, () => {
  const ips = Object.values(os.networkInterfaces()).flat().filter((i) => i && i.family === 'IPv4' && !i.internal)
    .map((i) => `http://${i.address}:${config.port}`);
  console.log('Kafedra elektron kutubxonasi ishga tushdi:');
  console.log(`  http://localhost:${config.port}`);
  ips.forEach((u) => console.log(`  ${u}`));
  console.log("To'xtatish: Ctrl+C");
  // Fon vazifalari: zaxira nusxa, muddat eslatmalari, tozalash; Telegram bot
  scheduler.registerDefaults();
  scheduler.start();
  telegram.start();
  if (!config.telegram.token) console.log('Telegram bot o‘chiq (TELEGRAM_BOT_TOKEN o‘rnatilmagan).');
})).catch((e) => {
  console.error('Ma\'lumotlar bazasiga ulanib bo\'lmadi:', e.message);
  console.error('PostgreSQL ishlayotganini va .env dagi DATABASE_URL to\'g\'riligini tekshiring.');
  process.exit(1);
});

for (const sig of ['SIGINT', 'SIGTERM']) {
  process.on(sig, () => {
    scheduler.stop();
    telegram.stop().catch(() => {}).finally(() => close().finally(() => process.exit(0)));
  });
}
