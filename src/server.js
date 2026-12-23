'use strict';
const config = require('./config');
const app = require('./app');
const { migrate, close } = require('./db');
const os = require('os');

migrate().then(() => app.listen(config.port, config.host, () => {
  const ips = Object.values(os.networkInterfaces()).flat().filter((i) => i && i.family === 'IPv4' && !i.internal)
    .map((i) => `http://${i.address}:${config.port}`);
  console.log('Kafedra elektron kutubxonasi ishga tushdi:');
  console.log(`  http://localhost:${config.port}`);
  ips.forEach((u) => console.log(`  ${u}`));
  console.log("To'xtatish: Ctrl+C");
})).catch((e) => {
  console.error('Ma\'lumotlar bazasiga ulanib bo\'lmadi:', e.message);
  console.error('PostgreSQL ishlayotganini va .env dagi DATABASE_URL to\'g\'riligini tekshiring.');
  process.exit(1);
});

for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => close().finally(() => process.exit(0)));
