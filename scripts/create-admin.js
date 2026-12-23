'use strict';
/** Birinchi administratorni yaratish:  npm run create-admin */
const readline = require('readline');
const { get, insert, migrate, close } = require('../src/db');
const { hashPassword, passwordProblems } = require('../src/lib/security');

const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
const ask = (q, hidden = false) => new Promise((resolve) => {
  if (!hidden) return rl.question(q, (a) => resolve(a.trim()));
  process.stdout.write(q);
  const onData = (ch) => {
    const s = ch.toString();
    if (['\n', '\r', '\u0004'].includes(s)) process.stdin.removeListener('data', onData);
    else readline.moveCursor(process.stdout, -1, 0);
  };
  process.stdin.on('data', onData);
  rl.question('', (a) => { process.stdout.write('\n'); resolve(a); });
});

(async () => {
  await migrate();
  const username = (await ask('Login [admin]: ')) || 'admin';
  if (await get('SELECT id FROM users WHERE lower(username) = lower(?)', username)) {
    console.log('Bu login band.');
    await close();
    process.exit(1);
  }
  const fullName = (await ask('F.I.Sh. [Tizim administratori]: ')) || 'Tizim administratori';
  let pw;
  for (;;) {
    pw = await ask('Parol: ', true);
    const probs = passwordProblems(pw, { username, fullName });
    if (!probs.length) {
      const pw2 = await ask('Parolni takrorlang: ', true);
      if (pw === pw2) break;
      console.log('Parollar mos kelmadi.');
    } else console.log(probs.join(' '));
  }
  await insert('users', { username, full_name: fullName, role: 'admin', password_hash: hashPassword(pw), status: 'active', must_change_password: false });
  console.log(`Administrator «${username}» yaratildi. Endi «npm start» bilan serverni ishga tushiring.`);
  rl.close();
  await close();
})().catch(async (e) => {
  console.error('Xatolik:', e.message);
  rl.close();
  process.exit(1);
});
