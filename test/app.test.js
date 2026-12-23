'use strict';
/* Asosiy oqimlar, rollar va xavfsizlik testlari:  npm test */
const os = require('os');
const fs = require('fs');
const path = require('path');

process.env.NODE_ENV = 'test';
// Testlar alohida bazada ishlaydi va uni har safar tozalaydi. Nomi «_test» bilan tugamasa — ishga tushmaydi.
process.env.DATABASE_URL = process.env.TEST_DATABASE_URL || 'postgres://elib:elib_dev_pw@127.0.0.1:5432/elibrary_test';
if (!/_test(\?|$)/.test(process.env.DATABASE_URL)) throw new Error('TEST_DATABASE_URL bazasi nomi «_test» bilan tugashi kerak.');
process.env.UPLOAD_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'elib-test-'));
process.env.ALLOW_REGISTRATION = 'true';

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const request = require('supertest');
const app = require('../src/app');
const { insert, get, all, run, migrate, close } = require('../src/db');
const { hashPassword } = require('../src/lib/security');

const PWD = 'Kuchli-Parol-2026';
const ids = {};

before(async () => {
  for (const t of await all("SELECT tablename FROM pg_tables WHERE schemaname = 'public'")) await run(`DROP TABLE IF EXISTS "${t.tablename}" CASCADE`);
  await migrate();
  ids.year = await insert('academic_years', { name: '2025-2026', start_date: '2025-09-01', end_date: '2026-06-30', is_current: true });
  ids.d1 = await insert('departments', { name: 'Sun’iy intellekt kafedrasi', faculty: 'Axborot texnologiyalari', dean_name: 'Turayev B. E.' });
  ids.d2 = await insert('departments', { name: 'Boshqa kafedra' });
  const mk = (username, role, dept = null, extra = {}) => insert('users', {
    username, role, department_id: dept, full_name: `${username[0].toUpperCase()}${username.slice(1)}ov Test Testovich`,
    password_hash: hashPassword(PWD), status: 'active', must_change_password: false, ...extra,
  });
  ids.admin = await mk('admin', 'admin');
  ids.mudir = await mk('mudir', 'mudir', ids.d1);
  ids.t1 = await mk('teacher1', 'teacher', ids.d1);
  ids.t2 = await mk('teacher2', 'teacher', ids.d1);
  ids.other = await mk('other', 'teacher', ids.d2);
  ids.oquv = await mk('oquv', 'oquv');
  await mk('locktest', 'teacher', ids.d1);
  ids.subj = await insert('subjects', { department_id: ids.d1, name: 'Ma’lumotlar bazasi' });
  ids.g1 = await insert('study_groups', { department_id: ids.d1, name: 'ATK 25-01', course: 2, student_count: 28 });
  ids.g2 = await insert('study_groups', { department_id: ids.d1, name: 'ATK 25-02', course: 2, student_count: 27 });
});

after(() => close());

/** Tizimga kirgan agent va uning CSRF kaliti */
async function login(username, password = PWD) {
  const agent = request.agent(app);
  const page = await agent.get('/kirish');
  const csrf = /name="_csrf" value="([^"]+)"/.exec(page.text)[1];
  const res = await agent.post('/kirish').type('form').send({ _csrf: csrf, username, password, next: '/' });
  const home = await agent.get('/');
  const token = (/name="_csrf" value="([^"]+)"/.exec(home.text) || [])[1] || csrf;
  return { agent, csrf: token, res };
}

test('kirish talab qilinadi va xavfsizlik sarlavhalari mavjud', async () => {
  const r = await request(app).get('/');
  assert.equal(r.status, 302);
  assert.match(r.headers.location, /\/kirish/);
  const p = await request(app).get('/kirish');
  assert.match(p.headers['content-security-policy'], /default-src 'self'/);
  assert.equal(p.headers['x-frame-options'], 'SAMEORIGIN');
  assert.match(p.text, /campus/);
});

test('CSRF kalitisiz POST rad etiladi', async () => {
  const r = await request(app).post('/kirish').type('form').send({ username: 'admin', password: PWD });
  assert.equal(r.status, 403);
});

test('noto‘g‘ri parol va 5 urinishdan keyin bloklash', async () => {
  const agent = request.agent(app);
  const page = await agent.get('/kirish');
  const csrf = /name="_csrf" value="([^"]+)"/.exec(page.text)[1];
  for (let i = 0; i < 5; i++) {
    const r = await agent.post('/kirish').type('form').send({ _csrf: csrf, username: 'locktest', password: 'xato' });
    assert.match(r.text, /noto‘g‘ri/);
  }
  const r = await agent.post('/kirish').type('form').send({ _csrf: csrf, username: 'locktest', password: PWD });
  assert.equal(r.status, 429);
});

test('ro‘yxatdan o‘tish: ariza → mudir tasdiqlaydi → kirish', async () => {
  const agent = request.agent(app);
  const page = await agent.get('/royxatdan-otish');
  const csrf = /name="_csrf" value="([^"]+)"/.exec(page.text)[1];
  const weak = await agent.post('/royxatdan-otish').type('form').send({
    _csrf: csrf, full_name: 'Yangi O‘qituvchi', username: 'yangi', department_id: ids.d1, password: '12345678', password2: '12345678', agree: 'on',
  });
  assert.equal(weak.status, 400);
  const ok = await agent.post('/royxatdan-otish').type('form').send({
    _csrf: csrf, full_name: 'Yangi O‘qituvchi', username: 'yangi', department_id: ids.d1, password: 'Yaxshi-Parol-77', password2: 'Yaxshi-Parol-77', agree: 'on',
  });
  assert.equal(ok.status, 200);
  assert.match(ok.text, /Arizangiz qabul qilindi/);
  const u = await get('SELECT * FROM users WHERE username = ?', 'yangi');
  assert.equal(u.status, 'pending');
  assert.equal(u.role, 'teacher');

  const blocked = await login('yangi', 'Yaxshi-Parol-77');
  assert.match(blocked.res.text, /tasdiqlanmagan/);

  // boshqa kafedra o'qituvchisi tasdiqlay olmaydi
  const o = await login('other');
  const forbidden = await o.agent.post(`/boshqaruv/foydalanuvchilar/${u.id}/ariza`).type('form').send({ _csrf: o.csrf, decision: 'approve' });
  assert.equal(forbidden.status, 403);

  const m = await login('mudir');
  await m.agent.post(`/boshqaruv/foydalanuvchilar/${u.id}/ariza`).type('form').send({ _csrf: m.csrf, decision: 'approve' });
  assert.equal((await get('SELECT status FROM users WHERE id = ?', u.id)).status, 'active');
  const now = await login('yangi', 'Yaxshi-Parol-77');
  assert.equal(now.res.status, 302);
  assert.equal(now.res.headers.location, '/');
});

test('yuklama: guruhlardan avtomatik to‘ldiriladi; ruxsatlar', async () => {
  const t = await login('teacher1');
  const r = await t.agent.post(`/oquv/yuklama/${ids.t1}/yangi`).type('form').send({
    _csrf: t.csrf, semester: '1', subject_id: String(ids.subj), group_ids: [String(ids.g1), String(ids.g2)], maruza_r: '42', maruza_h: '40', amaliy_r: '60',
  });
  assert.equal(r.status, 302, r.text);
  const l = await get('SELECT * FROM teaching_loads WHERE teacher_id = ?', ids.t1);
  assert.equal(l.groups_label, 'ATK 25-01/02');
  assert.equal(l.student_count, 55);
  assert.equal(l.academic_groups, 2);
  assert.equal(l.course, 2);

  const t2 = await login('teacher2');
  assert.equal((await t2.agent.get(`/oquv/yuklama/${ids.t1}/yangi`)).status, 403);
  const m = await login('mudir');
  assert.equal((await m.agent.get(`/oquv/yuklama/${ids.t1}/yangi`)).status, 200);
  assert.equal((await m.agent.get(`/oquv/yuklama/${ids.other}/yangi`)).status, 403);
});

test('ish reja: yuborish → tasdiqlash → PDF; tasdiqlangach o‘qituvchi o‘zgartira olmaydi', async () => {
  const t = await login('teacher1');
  await t.agent.post(`/oquv/ish-reja/${ids.t1}/yuborish`).type('form').send({ _csrf: t.csrf });
  assert.equal((await get('SELECT status FROM personal_plans WHERE teacher_id = ?', ids.t1)).status, 'submitted');
  const self = await t.agent.post(`/oquv/ish-reja/${ids.t1}/korib-chiqish`).type('form').send({ _csrf: t.csrf, decision: 'approved' });
  assert.equal(self.status, 403);
  const m = await login('mudir');
  await m.agent.post(`/oquv/ish-reja/${ids.t1}/korib-chiqish`).type('form').send({ _csrf: m.csrf, decision: 'approved', comment: 'ok' });
  assert.equal((await get('SELECT status FROM personal_plans WHERE teacher_id = ?', ids.t1)).status, 'approved');
  const pdf = await m.agent.get(`/oquv/ish-reja/${ids.t1}/pdf`).buffer(true).parse((res, cb) => {
    const c = []; res.on('data', (d) => c.push(d)); res.on('end', () => cb(null, Buffer.concat(c)));
  });
  assert.equal(pdf.headers['content-type'], 'application/pdf');
  assert.equal(pdf.body.subarray(0, 4).toString(), '%PDF');
  const locked = await t.agent.get(`/oquv/yuklama/${ids.t1}/yangi`);
  assert.equal(locked.status, 302);
});

test('kalendar reja: har bir guruh uchun alohida, bo‘sh mavzular tashlanadi, PDF va ZIP', async () => {
  const t = await login('teacher1');
  const r = await t.agent.post('/oquv/kalendar/yangi').type('form').send({
    _csrf: t.csrf, subject_id: String(ids.subj), lesson_type: 'maruza', semester: '1', allocated_hours: '', faculty: '',
    group_ids: [String(ids.g1), String(ids.g2)],
    'topics[0][ord]': '1', 'topics[0][title]': 'Kirish', 'topics[0][content]': 'Mazmun', 'topics[0][plan_hours]': '2',
    'topics[1][ord]': '2', 'topics[1][title]': 'Ikkinchi mavzu', 'topics[1][plan_hours]': '2',
    'topics[2][ord]': '3', 'topics[2][title]': '', 'topics[2][plan_hours]': '2',
  });
  assert.equal(r.status, 302, r.text);
  const plans = await all('SELECT * FROM calendar_plans WHERE teacher_id = ?', ids.t1);
  assert.equal(plans.length, 2);
  for (const p of plans) {
    assert.equal((await get('SELECT COUNT(*) n FROM calendar_topics WHERE plan_id = ?', p.id)).n, 2);
    assert.equal(p.allocated_hours, 4);
  }
  const topic = await get('SELECT * FROM calendar_topics WHERE plan_id = ? ORDER BY ord LIMIT 1', plans[0].id);
  await t.agent.post(`/oquv/kalendar/mavzu/${topic.id}/bajarildi`).type('form').send({ _csrf: t.csrf, date: '2025-09-10' });
  assert.equal((await get('SELECT fact_hours FROM calendar_topics WHERE id = ?', topic.id)).fact_hours, 2);

  const pdf = await t.agent.get(`/oquv/kalendar/${plans[0].id}/pdf`);
  assert.equal(pdf.headers['content-type'], 'application/pdf');
  const zip = await t.agent.get('/oquv/kalendar-zip');
  assert.equal(zip.headers['content-type'], 'application/zip');

  const o = await login('other');
  assert.equal((await o.agent.get(`/oquv/kalendar/${plans[0].id}`)).status, 403);
  const q = await login('oquv');
  assert.equal((await q.agent.get(`/oquv/kalendar/${plans[0].id}`)).status, 200);
});

test('ishlar: fayl yuklash, tekshirish, yuklab olish huquqlari', async () => {
  const t = await login('teacher1');
  const r = await t.agent.post(`/ishlar/uslubiy/yangi`)
    .field('_csrf', t.csrf).field('kind', 'darslik').field('title', 'Raqamli texnologiyalar').field('status', 'done')
    .field('fact_date', '2026-03-01').field('volume_plan_count', '1')
    .attach('file', Buffer.from('%PDF-1.4\n%test\n'), { filename: 'kitob.pdf', contentType: 'application/pdf' });
  assert.equal(r.status, 302, r.text);
  const w = await get("SELECT * FROM works WHERE title = 'Raqamli texnologiyalar'");
  assert.equal(w.review_status, 'pending');
  assert.equal(w.volume_fact_count, 1);
  assert.equal(w.file_name, 'kitob.pdf');
  assert.ok(fs.existsSync(path.join(process.env.UPLOAD_DIR, w.file_path)));

  const t2 = await login('teacher2'); // kafedradosh — kutubxona
  assert.equal((await t2.agent.get(`/ish/${w.id}/yuklab-olish`)).status, 200);
  const o = await login('other');
  assert.equal((await o.agent.get(`/ish/${w.id}/yuklab-olish`)).status, 403);
  assert.equal((await t.agent.post(`/ish/${w.id}/tekshiruv`).type('form').send({ _csrf: t.csrf, decision: 'approved' })).status, 403);
  const m = await login('mudir');
  await m.agent.post(`/ish/${w.id}/tekshiruv`).type('form').send({ _csrf: m.csrf, decision: 'approved' });
  assert.equal((await get('SELECT review_status FROM works WHERE id = ?', w.id)).review_status, 'approved');
  assert.equal((await m.agent.get('/kutubxona')).status, 200);
});

test('xavfli fayllar rad etiladi, CSRF multipart uchun ham tekshiriladi', async () => {
  const t = await login('teacher1');
  const before = (await get('SELECT COUNT(*) n FROM works')).n;
  for (const [name, buf] of [['virus.exe', Buffer.from('MZ....')], ['soxta.pdf', Buffer.from('not a pdf')], ['x.docx', Buffer.from('MZ\x90\x00')]]) {
    const r = await t.agent.post('/ishlar/ilmiy/yangi').field('_csrf', t.csrf).field('kind', 'maqola').field('title', 'Maqola')
      .field('status', 'planned').attach('file', buf, { filename: name });
    assert.equal(r.status, 400, name);
  }
  const noCsrf = await t.agent.post('/ishlar/ilmiy/yangi').field('kind', 'maqola').field('title', 'Maqola').field('status', 'planned');
  assert.equal(noCsrf.status, 403);
  assert.equal((await get('SELECT COUNT(*) n FROM works')).n, before);
});

test('yakunlangan o‘quv yili faqat o‘qish uchun', async () => {
  await run('UPDATE academic_years SET is_closed = true WHERE id = ?', ids.year);
  const t = await login('teacher2');
  assert.equal((await t.agent.get(`/oquv/yuklama/${ids.t2}/yangi`)).status, 403);
  assert.equal((await t.agent.get('/oquv/ish-reja')).status, 302);
  assert.equal((await t.agent.get(`/oquv/ish-reja/${ids.t2}`)).status, 200);
  await run('UPDATE academic_years SET is_closed = false WHERE id = ?', ids.year);
});

test('yakuniy hisobot: rollar, PDF va Excel', async () => {
  const t = await login('teacher2');
  assert.equal((await t.agent.get('/hisobot')).status, 403);
  for (const u of ['oquv', 'mudir', 'admin']) {
    const a = await login(u);
    assert.equal((await a.agent.get('/hisobot')).status, 200, u);
    assert.equal((await a.agent.get('/hisobot/pdf')).headers['content-type'], 'application/pdf');
    assert.match((await a.agent.get('/hisobot/excel')).headers['content-type'], /spreadsheetml/);
  }
});

test('barcha asosiy sahifalar har bir rol uchun ochiladi', async () => {
  const pages = ['/', '/oquv/kalendar', '/ishlar/uslubiy', '/ishlar/ilmiy', '/ishlar/manaviy', '/kutubxona', '/profil'];
  for (const u of ['admin', 'mudir', 'teacher1', 'oquv']) {
    const a = await login(u);
    for (const p of pages) assert.equal((await a.agent.get(p)).status, 200, `${u} ${p}`);
  }
  const m = await login('mudir');
  for (const p of ['/kuzatuv', `/oqituvchilar/${ids.t1}`, '/boshqaruv/foydalanuvchilar', '/katalog/fanlar', '/katalog/guruhlar',
    `/oquv/ish-reja/${ids.t1}`, '/ishlar/uslubiy/yangi']) {
    assert.equal((await m.agent.get(p)).status, 200, p);
  }
  assert.equal((await m.agent.get('/boshqaruv/kafedralar')).status, 403);
  const a = await login('admin');
  for (const p of ['/boshqaruv/kafedralar', '/boshqaruv/oquv-yillari', '/boshqaruv/sozlamalar', '/boshqaruv/jurnal']) {
    assert.equal((await a.agent.get(p)).status, 200, p);
  }
  assert.equal((await a.agent.get('/ishlar/nomalum')).status, 404);
});

test('mudir faqat o‘z kafedrasiga o‘qituvchi qo‘sha oladi; parol almashtirish seanslarni yopadi', async () => {
  const m = await login('mudir');
  const bad = await m.agent.post('/boshqaruv/foydalanuvchilar/yangi').type('form').send({
    _csrf: m.csrf, full_name: 'Test', username: 'xakker', role: 'admin', department_id: String(ids.d2), password: 'Murakkab-Parol-77', status: 'active',
  });
  assert.equal(bad.status, 400);
  const ok = await m.agent.post('/boshqaruv/foydalanuvchilar/yangi').type('form').send({
    _csrf: m.csrf, full_name: 'Yangi Xodim Testovich', username: 'xodim', role: 'teacher', department_id: String(ids.d1), password: 'Murakkab-Parol-77', status: 'active',
  });
  assert.equal(ok.status, 302, (ok.text.match(/errorlist[^]{0,80}/g) || ['none']).join(' | '));
  assert.equal((await get("SELECT must_change_password FROM users WHERE username = 'xodim'")).must_change_password, true);

  const x = await login('xodim', 'Murakkab-Parol-77');
  assert.equal(x.res.headers.location, '/parol');
  assert.equal((await x.agent.get('/kutubxona')).headers.location, '/parol');
  const other = await login('xodim', 'Murakkab-Parol-77'); // ikkinchi seans
  const page = await x.agent.get('/parol');
  const csrf = /name="_csrf" value="([^"]+)"/.exec(page.text)[1];
  const ch = await x.agent.post('/parol').type('form').send({ _csrf: csrf, old_password: 'Murakkab-Parol-77', password: 'Boshqa-Parol-2026', password2: 'Boshqa-Parol-2026' });
  assert.equal(ch.status, 302);
  assert.equal((await x.agent.get('/kutubxona')).status, 200);
  assert.equal((await other.agent.get('/kutubxona')).status, 302); // eski seans yopildi
});

// --- Yangi imkoniyatlar ------------------------------------------------------------------------

const pdfBuf = (txt) => Buffer.from(`%PDF-1.4\n%${txt}\n`);

test('sillabus va fan dasturi: o‘quv yili va til bo‘yicha bir martalik yuklash', async () => {
  const t = await login('teacher1');
  const up = (agent, csrf, type, name, { lang = 'uz', year = ids.year, buf = pdfBuf(name) } = {}) => agent.post(`/katalog/fanlar/${ids.subj}/hujjat/${type}/${lang}`)
    .field('_csrf', csrf).field('year_id', String(year)).attach('file', buf, { filename: name, contentType: 'application/pdf' });

  // CSRF'siz — rad etiladi
  const noCsrf = await t.agent.post(`/katalog/fanlar/${ids.subj}/hujjat/sillabus/uz`).field('year_id', String(ids.year)).attach('file', pdfBuf('x'), { filename: 'a.pdf' });
  assert.equal(noCsrf.status, 403);
  // Noto'g'ri tur, noto'g'ri til va xavfli fayl
  assert.equal((await up(t.agent, t.csrf, 'boshqa', 's.pdf')).status, 403);
  assert.equal((await up(t.agent, t.csrf, 'sillabus', 's.pdf', { lang: 'de' })).status, 403);
  await up(t.agent, t.csrf, 'sillabus', 'soxta.pdf', { buf: Buffer.from('MZ not a pdf') });
  assert.equal((await get('SELECT COUNT(*) n FROM subject_documents')).n, 0);

  const first = await up(t.agent, t.csrf, 'sillabus', 'sillabus-v1.pdf');
  assert.equal(first.status, 302);
  const d = await get('SELECT * FROM subject_documents WHERE subject_id = ? AND doc_type = ? AND lang = ?', ids.subj, 'sillabus', 'uz');
  assert.equal(d.file_name, 'sillabus-v1.pdf');
  assert.equal(d.year_id, ids.year);
  assert.equal(d.uploaded_by, ids.t1);
  assert.match(d.sha256, /^[0-9a-f]{64}$/);
  assert.ok(fs.existsSync(path.join(process.env.UPLOAD_DIR, d.file_path)));

  // Shu til va yil uchun ikkinchi marta — o'zi ham, mudir ham qayta yuklay olmaydi
  for (const who of ['teacher1', 'mudir']) {
    const a = await login(who);
    const again = await up(a.agent, a.csrf, 'sillabus', 'sillabus-v2.pdf');
    assert.equal(again.status, 302);
    const page = await a.agent.get(`/katalog/fanlar/${ids.subj}`);
    assert.match(page.text, /allaqachon yuklangan/);
    assert.match(page.text, /Qayta yuklash mumkin emas/);
  }
  assert.equal((await all('SELECT * FROM subject_documents WHERE subject_id = ?', ids.subj)).length, 1);
  const files = fs.readdirSync(path.dirname(path.join(process.env.UPLOAD_DIR, d.file_path)));
  assert.equal(files.length, 1, 'rad etilgan fayl diskda qolmasligi kerak');

  // Rus va ingliz variantlari alohida yuklanadi; ruschasini ham ikkinchi marta yuklab bo'lmaydi
  assert.equal((await up(t.agent, t.csrf, 'sillabus', 'syllabus-ru.pdf', { lang: 'ru' })).status, 302);
  assert.equal((await up(t.agent, t.csrf, 'sillabus', 'syllabus-en.pdf', { lang: 'en' })).status, 302);
  await up(t.agent, t.csrf, 'sillabus', 'syllabus-ru-2.pdf', { lang: 'ru' });
  assert.equal((await get("SELECT file_name FROM subject_documents WHERE subject_id = ? AND lang = 'ru'", ids.subj)).file_name, 'syllabus-ru.pdf');
  assert.equal((await get("SELECT COUNT(*) n FROM subject_documents WHERE subject_id = ? AND doc_type = 'sillabus'", ids.subj)).n, 3);
  const page = await t.agent.get(`/katalog/fanlar/${ids.subj}`);
  assert.match(page.text, /3 \/ 3 til/);

  // Boshqa o'quv yili — alohida hujjat
  const y2 = await insert('academic_years', { name: '2024-2025', start_date: '2024-09-01', end_date: '2025-06-30' });
  assert.equal((await up(t.agent, t.csrf, 'sillabus', 'old.pdf', { year: y2 })).status, 302);
  assert.equal((await get('SELECT COUNT(*) n FROM subject_documents WHERE year_id = ?', y2)).n, 1);
  // Yakunlangan yilga o'qituvchi yuklay olmaydi
  await run('UPDATE academic_years SET is_closed = true WHERE id = ?', y2);
  assert.equal((await up(t.agent, t.csrf, 'fan_dasturi', 'old2.pdf', { year: y2 })).status, 403);

  // Fan dasturi alohida; endi fan hujjatlari to'liq
  assert.equal((await up(t.agent, t.csrf, 'fan_dasturi', 'dastur.pdf')).status, 302);
  const list = await t.agent.get('/katalog/fanlar?hujjat=bor');
  assert.match(list.text, /Ma’lumotlar bazasi/);
  // «Rus tili yetishmaydi» filtri: fan dasturi ruschasi yo'q — chiqadi
  assert.match((await t.agent.get('/katalog/fanlar?lang=ru')).text, /Ma’lumotlar bazasi/);

  // Boshqa kafedra o'qituvchisi na ko'ra, na yuklab ola oladi
  const o = await login('other');
  assert.equal((await o.agent.get(`/katalog/fanlar/${ids.subj}`)).status, 403);
  assert.equal((await o.agent.get(`/katalog/hujjat/${d.id}`)).status, 403);

  // Yuklab olish
  const dl = await t.agent.get(`/katalog/hujjat/${d.id}`);
  assert.equal(dl.status, 200);
  assert.match(dl.headers['content-disposition'], /attachment/);
  assert.equal((await get('SELECT download_count FROM subject_documents WHERE id = ?', d.id)).download_count, 1);

  // O'qituvchi o'chira olmaydi; mudir o'chiradi — shundan so'ng to'g'ri fayl yuklanadi
  assert.equal((await t.agent.post(`/katalog/hujjat/${d.id}/ochirish`).type('form').send({ _csrf: t.csrf })).status, 403);
  const m = await login('mudir');
  assert.equal((await m.agent.post(`/katalog/hujjat/${d.id}/ochirish`).type('form').send({ _csrf: m.csrf })).status, 302);
  assert.equal(await get('SELECT id FROM subject_documents WHERE id = ?', d.id), undefined);
  assert.equal((await up(m.agent, m.csrf, 'sillabus', 'sillabus-togri.pdf')).status, 302);
  assert.equal((await get("SELECT file_name FROM subject_documents WHERE subject_id = ? AND doc_type = 'sillabus' AND lang = 'uz' AND year_id = ?", ids.subj, ids.year)).file_name, 'sillabus-togri.pdf');
});

test('fan, guruh va o‘qituvchini faqat admin va kafedra mudiri qo‘shadi/o‘zgartiradi', async () => {
  const t = await login('teacher1');
  assert.equal((await t.agent.get('/katalog/fanlar')).status, 200);
  assert.equal((await t.agent.get('/katalog/guruhlar')).status, 200);
  for (const p of ['/katalog/fanlar/yangi', `/katalog/fanlar/${ids.subj}/tahrir`, '/katalog/guruhlar/yangi', `/katalog/guruhlar/${ids.g1}`, '/boshqaruv/foydalanuvchilar/yangi']) {
    assert.equal((await t.agent.get(p)).status, 403, p);
  }
  const before = (await get('SELECT COUNT(*) n FROM subjects')).n;
  assert.equal((await t.agent.post('/katalog/fanlar/yangi').type('form').send({ _csrf: t.csrf, department_id: String(ids.d1), name: 'Yashirin fan' })).status, 403);
  assert.equal((await t.agent.post('/katalog/guruhlar/yangi').type('form').send({ _csrf: t.csrf, department_id: String(ids.d1), name: 'X 1', course: '1' })).status, 403);
  assert.equal((await t.agent.post(`/katalog/fanlar/${ids.subj}/tahrir`).type('form').send({ _csrf: t.csrf, department_id: String(ids.d1), name: 'Buzilgan' })).status, 403);
  assert.equal((await get('SELECT COUNT(*) n FROM subjects')).n, before);
  assert.doesNotMatch((await t.agent.get('/katalog/fanlar')).text, /Fan qo‘shish/);

  const m = await login('mudir');
  const ok = await m.agent.post('/katalog/fanlar/yangi').type('form').send({ _csrf: m.csrf, department_id: String(ids.d1), name: 'Kriptografiya', code: 'KR101', credits: '6' });
  assert.equal(ok.status, 302);
  const s = await get("SELECT * FROM subjects WHERE name = 'Kriptografiya'");
  assert.equal(s.credits, 6);
  // mudir boshqa kafedraga fan qo'sha olmaydi
  const foreign = await m.agent.post('/katalog/fanlar/yangi').type('form').send({ _csrf: m.csrf, department_id: String(ids.d2), name: 'Begona fan' });
  assert.equal(foreign.status, 400);
  // dublikat (katta-kichik harf farqisiz)
  assert.equal((await m.agent.post('/katalog/fanlar/yangi').type('form').send({ _csrf: m.csrf, department_id: String(ids.d1), name: 'kriptografiya' })).status, 400);
  const g = await m.agent.post('/katalog/guruhlar/yangi').type('form').send({ _csrf: m.csrf, department_id: String(ids.d1), name: 'KR 26-01', course: '1', student_count: '25', form: 'kunduzgi', is_active: 'on' });
  assert.equal(g.status, 302, g.text);
  assert.equal((await get("SELECT is_active FROM study_groups WHERE name = 'KR 26-01'")).is_active, true);
});

test('«Mening ishlarim» va kuzatuv sahifalari', async () => {
  const t = await login('teacher1');
  const mine = await t.agent.get('/mening-ishlarim');
  assert.equal(mine.status, 200);
  assert.match(mine.text, /Mening ishlarim/);
  assert.match((await t.agent.get('/mening-ishlarim?tab=fayllar')).text, /Raqamli texnologiyalar/);
  assert.match((await t.agent.get('/mening-ishlarim?tab=fayllar')).text, /sillabus|Sillabus/);
  assert.equal((await t.agent.get('/mening-ishlarim?tab=faoliyat')).status, 200);
  assert.equal((await t.agent.get(`/oqituvchilar/${ids.t1}`)).headers.location, '/mening-ishlarim');
  assert.equal((await t.agent.get(`/oqituvchilar/${ids.t2}`)).status, 403);
  assert.equal((await t.agent.get('/kuzatuv')).status, 403);

  const m = await login('mudir');
  const k = await m.agent.get('/kuzatuv');
  assert.equal(k.status, 200);
  assert.match(k.text, /Teacher1ov/);
  assert.doesNotMatch(k.text, /Otherov/); // boshqa kafedra ko'rinmaydi
  assert.equal((await m.agent.get('/kuzatuv?f=muammo&sort=progress')).status, 200);
  assert.equal((await m.agent.get(`/oqituvchilar/${ids.t1}?tab=faoliyat`)).status, 200);
  assert.equal((await m.agent.get(`/oqituvchilar/${ids.other}`)).status, 403);

  const q = await login('oquv');
  assert.equal((await q.agent.get('/mening-ishlarim')).headers.location, '/kuzatuv');
  assert.match((await q.agent.get('/kuzatuv')).text, /Otherov/);
});

test('profil: o‘qituvchi F.I.Sh. va lavozimini o‘zi o‘zgartira olmaydi', async () => {
  const t = await login('teacher2');
  const r = await t.agent.post('/profil').type('form').send({ _csrf: t.csrf, full_name: 'Professor Soxta', position: 'Professor', phone: '+998 90 123 45 67', email: 't2@example.uz' });
  assert.equal(r.status, 302);
  const u = await get('SELECT * FROM users WHERE id = ?', ids.t2);
  assert.equal(u.full_name, 'Teacher2ov Test Testovich');
  assert.equal(u.phone, '+998 90 123 45 67');
  assert.equal(u.email, 't2@example.uz');
});

test('noto‘g‘ri identifikatorlar 404 qaytaradi (500 emas)', async () => {
  const m = await login('mudir');
  for (const p of ['/oqituvchilar/abc', '/ish/99999999999', '/katalog/fanlar/-1', '/oquv/kalendar/1e3', '/kutubxona?page=abc&author=xyz', '/oquv/kalendar?teacher=%27']) {
    const r = await m.agent.get(p);
    assert.ok([200, 404].includes(r.status), `${p} → ${r.status}`);
  }
});

// --- Login va parollarni boshqarish -------------------------------------------------------------

const secretOf = (html) => (/data-secret="([^"]+)"/.exec(html) || [])[1];

test('admin: avtomatik vaqtinchalik parol → ko‘rish → foydalanuvchi almashtirgach ko‘rinmaydi', async () => {
  const a = await login('admin');
  const r = await a.agent.post('/boshqaruv/foydalanuvchilar/yangi').type('form').send({
    _csrf: a.csrf, full_name: 'Sobirova Gulnoza Akramovna', username: 'g.sobirova', role: 'teacher', department_id: String(ids.d1),
    status: 'active', password_mode: 'auto',
  });
  assert.equal(r.status, 302, r.text);
  const u = await get("SELECT * FROM users WHERE username = 'g.sobirova'");
  assert.equal(r.headers.location, `/boshqaruv/foydalanuvchilar/${u.id}/kirish`);
  assert.ok(u.temp_password_enc.startsWith('v1.'));
  assert.ok(!u.temp_password_enc.includes(u.username));

  const card = await a.agent.get(`/boshqaruv/foydalanuvchilar/${u.id}/kirish`);
  assert.equal(card.status, 200);
  assert.match(card.headers['cache-control'], /no-store/);
  const pw = secretOf(card.text);
  assert.match(pw, /^[A-Za-z0-9]{4}-[A-Za-z0-9]{4}-[A-Za-z0-9]{4}$/);
  assert.match(card.text, /g\.sobirova/);
  assert.ok(await get("SELECT id FROM activity_log WHERE action = 'credentials_view' AND description LIKE '%g.sobirova%'"));

  // ro'yxatda «Vaqtinchalik» holati va kirish varaqasi
  assert.match((await a.agent.get('/boshqaruv/foydalanuvchilar?q=sobirova')).text, /Vaqtinchalik/);
  assert.ok((await a.agent.get('/boshqaruv/kirish-varaqalari')).text.includes(pw));

  // berilgan parol bilan kirish → majburiy almashtirish
  const s = await login('g.sobirova', pw);
  assert.equal(s.res.headers.location, '/parol');
  const page = await s.agent.get('/parol');
  const csrf = /name="_csrf" value="([^"]+)"/.exec(page.text)[1];
  assert.equal((await s.agent.post('/parol').type('form').send({ _csrf: csrf, old_password: pw, password: 'Gulnoza-Yangi-2026', password2: 'Gulnoza-Yangi-2026' })).status, 302);
  const after = await get('SELECT * FROM users WHERE id = ?', u.id);
  assert.equal(after.temp_password_enc, '');
  assert.ok(after.password_changed_at);
  const card2 = await a.agent.get(`/boshqaruv/foydalanuvchilar/${u.id}/kirish`);
  assert.equal(secretOf(card2.text), undefined);
  assert.match(card2.text, /o‘zi o‘rnatgan/);
  assert.ok(!(await a.agent.get('/boshqaruv/kirish-varaqalari')).text.includes('g.sobirova'));
});

test('admin: parolni tiklash eski parol va seanslarni bekor qiladi; loginni o‘zgartirish', async () => {
  const old = await login('g.sobirova', 'Gulnoza-Yangi-2026');
  assert.equal((await old.agent.get('/kutubxona')).status, 200);
  const a = await login('admin');
  const u = await get("SELECT * FROM users WHERE username = 'g.sobirova'");
  const r = await a.agent.post(`/boshqaruv/foydalanuvchilar/${u.id}/parol-tiklash`).type('form').send({ _csrf: a.csrf });
  assert.equal(r.status, 302);
  assert.equal((await old.agent.get('/kutubxona')).status, 302, 'eski seans yopilishi kerak');
  const pw = secretOf((await a.agent.get(`/boshqaruv/foydalanuvchilar/${u.id}/kirish`)).text);
  assert.ok(pw);
  assert.match((await login('g.sobirova', 'Gulnoza-Yangi-2026')).res.text, /noto‘g‘ri/);
  assert.equal((await login('g.sobirova', pw)).res.headers.location, '/parol');

  // login o'zgartiriladi, parol o'zgarmaydi
  const e = await a.agent.post(`/boshqaruv/foydalanuvchilar/${u.id}`).type('form').send({
    _csrf: a.csrf, full_name: u.full_name, username: 'gulnoza.s', role: 'teacher', department_id: String(ids.d1), status: 'active', password_mode: 'keep',
  });
  assert.equal(e.status, 302, e.text);
  assert.equal((await login('gulnoza.s', pw)).res.headers.location, '/parol');
  assert.ok(await get("SELECT id FROM activity_log WHERE action = 'user_login' AND description LIKE '%gulnoza.s%'"));

  // qo'lda kiritilgan zaif parol rad etiladi
  const weak = await a.agent.post(`/boshqaruv/foydalanuvchilar/${u.id}`).type('form').send({
    _csrf: a.csrf, full_name: u.full_name, username: 'gulnoza.s', role: 'teacher', department_id: String(ids.d1), status: 'active', password_mode: 'manual', password: '12345678',
  });
  assert.equal(weak.status, 400);
});

test('kirish ma’lumotlari ruxsatlari: o‘qituvchi — yo‘q, mudir — faqat o‘z o‘qituvchilari', async () => {
  const u = await get("SELECT * FROM users WHERE username = 'gulnoza.s'");
  const t = await login('teacher1');
  assert.equal((await t.agent.get(`/boshqaruv/foydalanuvchilar/${u.id}/kirish`)).status, 403);
  assert.equal((await t.agent.post(`/boshqaruv/foydalanuvchilar/${u.id}/parol-tiklash`).type('form').send({ _csrf: t.csrf })).status, 403);
  assert.equal((await t.agent.get('/boshqaruv/kirish-varaqalari')).status, 403);
  const m = await login('mudir');
  assert.equal((await m.agent.get(`/boshqaruv/foydalanuvchilar/${u.id}/kirish`)).status, 200);
  assert.equal((await m.agent.get(`/boshqaruv/foydalanuvchilar/${ids.admin}/kirish`)).status, 403);
  assert.equal((await m.agent.get(`/boshqaruv/foydalanuvchilar/${ids.other}/kirish`)).status, 403);
  assert.equal((await m.agent.post(`/boshqaruv/foydalanuvchilar/${ids.admin}/parol-tiklash`).type('form').send({ _csrf: m.csrf })).status, 403);
  // o'zini tiklay olmaydi
  const a = await login('admin');
  assert.equal((await a.agent.post(`/boshqaruv/foydalanuvchilar/${ids.admin}/parol-tiklash`).type('form').send({ _csrf: a.csrf })).status, 403);
});

test('sillabuslar sahifasi: ko‘rish va undan yuklab qaytish', async () => {
  const t = await login('teacher1');
  const p = await t.agent.get('/oquv/sillabuslar');
  assert.equal(p.status, 200);
  assert.match(p.text, /Mening fanlarim/);
  const s2 = await insert('subjects', { department_id: ids.d1, name: 'Axborot xavfsizligi' });
  const r = await t.agent.post(`/katalog/fanlar/${s2}/hujjat/fan_dasturi/uz`).field('_csrf', t.csrf).field('year_id', String(ids.year)).field('next', '/oquv/sillabuslar?v=barcha')
    .attach('file', pdfBuf('dastur'), { filename: 'dastur.pdf', contentType: 'application/pdf' });
  assert.equal(r.headers.location, '/oquv/sillabuslar?v=barcha');
  const evil = await t.agent.post(`/katalog/fanlar/${s2}/hujjat/sillabus/ru`).field('_csrf', t.csrf).field('year_id', String(ids.year)).field('next', 'https://evil.example/')
    .attach('file', pdfBuf('s'), { filename: 's.pdf', contentType: 'application/pdf' });
  assert.equal(evil.headers.location, `/katalog/fanlar/${s2}`);
  assert.equal((await t.agent.get('/oquv/sillabuslar?v=yetishmaydi')).status, 200);
  const q = await login('oquv');
  assert.equal((await q.agent.get('/oquv/sillabuslar')).status, 200);
});

// --- Xavfsizlik va qulaylik (3-bosqich) -------------------------------------------------------------

test('maxfiy sahifalar oldidan parolni qayta tasdiqlash (10 daqiqadan keyin)', async () => {
  const a = await login('admin');
  const target = await get("SELECT id FROM users WHERE username = 'teacher2'");
  // muddatni sun'iy ravishda eskirtiramiz
  await run(`UPDATE sessions SET sess = jsonb_set(sess, '{reauthAt}', '0'::jsonb)`);
  const r = await a.agent.get(`/boshqaruv/foydalanuvchilar/${target.id}/kirish`);
  assert.equal(r.status, 302);
  assert.match(r.headers.location, /^\/tasdiqlash\?next=/);
  const bad = await a.agent.post('/tasdiqlash').type('form').send({ _csrf: a.csrf, password: 'xato-parol', next: `/boshqaruv/foydalanuvchilar/${target.id}/kirish` });
  assert.equal(bad.status, 400);
  assert.ok(await get("SELECT id FROM activity_log WHERE action = 'reauth_failed'"));
  const ok = await a.agent.post('/tasdiqlash').type('form').send({ _csrf: a.csrf, password: PWD, next: `/boshqaruv/foydalanuvchilar/${target.id}/kirish` });
  assert.equal(ok.headers.location, `/boshqaruv/foydalanuvchilar/${target.id}/kirish`);
  assert.equal((await a.agent.get(`/boshqaruv/foydalanuvchilar/${target.id}/kirish`)).status, 200);
  // tashqi manzilga yo'naltirib bo'lmaydi
  const evil = await a.agent.post('/tasdiqlash').type('form').send({ _csrf: a.csrf, password: PWD, next: '//evil.example' });
  assert.equal(evil.headers.location, '/');
});

test('muvaffaqiyatsiz kirishlar bazada hisoblanadi va jurnalga yoziladi; IP bo‘yicha umumiy cheklov', async () => {
  const before = (await get("SELECT COUNT(*) AS n FROM activity_log WHERE action = 'login_failed'")).n;
  const agent = request.agent(app);
  const page = await agent.get('/kirish');
  const csrf = /name="_csrf" value="([^"]+)"/.exec(page.text)[1];
  await agent.post('/kirish').type('form').send({ _csrf: csrf, username: 'teacher2', password: 'xato' });
  assert.equal((await get("SELECT COUNT(*) AS n FROM activity_log WHERE action = 'login_failed'")).n, before + 1);
  assert.ok(await get("SELECT n FROM login_attempts WHERE key LIKE 'u|%|teacher2'"));
  // turli loginlar bilan 30+ urinish — IP bloklanadi
  await run("UPDATE login_attempts SET n = 30 WHERE key LIKE 'ip|%'");
  const r = await agent.post('/kirish').type('form').send({ _csrf: csrf, username: 'teacher2', password: PWD });
  assert.equal(r.status, 429);
  await run('DELETE FROM login_attempts');
});

test('xavfsizlik sarlavhalari va yuklab olishlar uchun sandbox', async () => {
  const r = await request(app).get('/kirish');
  const csp = r.headers['content-security-policy'];
  assert.match(csp, /style-src-elem 'self'/);
  assert.doesNotMatch(csp, /style-src 'self' 'unsafe-inline'/);
  assert.equal(r.headers['cross-origin-opener-policy'], 'same-origin');
  const t = await login('teacher1');
  const d = await get("SELECT id FROM subject_documents WHERE doc_type = 'fan_dasturi' LIMIT 1");
  const dl = await t.agent.get(`/katalog/hujjat/${d.id}`);
  assert.equal(dl.status, 200);
  assert.match(dl.headers['content-security-policy'], /sandbox/);
});

test('global qidiruv faqat ruxsat etilgan ma’lumotlarni ko‘rsatadi', async () => {
  const t = await login('teacher1');
  const r = await t.agent.get('/qidiruv?q=Raqamli');
  assert.equal(r.status, 200);
  assert.match(r.text, /<mark>Raqamli<\/mark> texnologiyalar/);
  const o = await login('other');
  assert.doesNotMatch((await o.agent.get('/qidiruv?q=Raqamli')).text, /texnologiyalar<\/a>/);
  const x = await t.agent.get('/qidiruv?q=%3Cscript%3E');
  assert.doesNotMatch(x.text, /<mark><script>/);
  assert.equal((await t.agent.get('/qidiruv?q=%25%25')).status, 200);
});

test('ommaviy import: shablon → tekshirish → qo‘shish → varaqalar', async () => {
  const m = await login('mudir');
  const tpl = await m.agent.get('/boshqaruv/foydalanuvchilar/import/shablon.xlsx').buffer(true).parse((res, cb) => {
    const c = []; res.on('data', (x) => c.push(x)); res.on('end', () => cb(null, Buffer.concat(c)));
  });
  assert.equal(tpl.body.subarray(0, 2).toString(), 'PK');
  const csvText = 'F.I.Sh.;Login;Lavozimi;Stavka;E-pochta\n'
    + 'Olimov Bobur Karimovich;;Assistent;1;b.olimov@example.uz\n'
    + 'Olimova Barno Karimovna;;Dotsent;0,5;\n'
    + 'Xatoli;teacher1;;5;yomon-pochta\n'
    + '"Yo‘ldoshev Anvar";a.yoldoshev;O‘qituvchi;;\n';
  const up = await m.agent.post('/boshqaruv/foydalanuvchilar/import').field('_csrf', m.csrf).field('role', 'admin')
    .field('department_id', String(ids.d1)).attach('file', Buffer.from(csvText), { filename: 'xodimlar.csv', contentType: 'text/csv' });
  assert.equal(up.status, 200, up.text.slice(0, 500));
  assert.match(up.text, /olimov\.b/);
  assert.match(up.text, /olimova\.b/);
  assert.match(up.text, /Login tizimda band/);
  assert.match(up.text, /Stavka/);
  // mudir boshqa kafedraga import qila olmaydi
  const foreign = await m.agent.post('/boshqaruv/foydalanuvchilar/import').field('_csrf', m.csrf).field('department_id', String(ids.d2))
    .attach('file', Buffer.from(csvText), { filename: 'x.csv', contentType: 'text/csv' });
  assert.equal(foreign.status, 400);
  // birinchi (to'g'ri) yuklashni qayta qilamiz — sessiyada oxirgisi saqlanadi
  await m.agent.post('/boshqaruv/foydalanuvchilar/import').field('_csrf', m.csrf).field('department_id', String(ids.d1))
    .attach('file', Buffer.from(csvText), { filename: 'xodimlar.csv', contentType: 'text/csv' });
  const c = await m.agent.post('/boshqaruv/foydalanuvchilar/import/tasdiqlash').type('form').send({ _csrf: m.csrf });
  assert.equal(c.headers.location, '/boshqaruv/kirish-varaqalari?import=1');
  const created = await all("SELECT * FROM users WHERE username IN ('olimov.b','olimova.b','a.yoldoshev') ORDER BY username");
  assert.equal(created.length, 3);
  for (const u of created) {
    assert.equal(u.role, 'teacher');
    assert.equal(u.department_id, ids.d1);
    assert.equal(u.must_change_password, true);
    assert.ok(u.temp_password_enc);
  }
  assert.equal(Number(created.find((u) => u.username === 'olimova.b').rate), 0.5);
  assert.equal(await get("SELECT id FROM users WHERE full_name = 'Xatoli'"), undefined);
  const slips = await m.agent.get('/boshqaruv/kirish-varaqalari?import=1');
  assert.match(slips.text, /olimov\.b/);
  assert.match(slips.text, /oxirgi import/);
  assert.doesNotMatch(slips.text, /gulnoza\.s/);
  // qayta tasdiqlash — sessiya tozalangan
  assert.equal((await m.agent.post('/boshqaruv/foydalanuvchilar/import/tasdiqlash').type('form').send({ _csrf: m.csrf })).headers.location, '/boshqaruv/foydalanuvchilar/import');
  // o'qituvchi import qila olmaydi
  const t = await login('teacher1');
  assert.equal((await t.agent.get('/boshqaruv/foydalanuvchilar/import')).status, 403);
});

// --- Kafedra hujjatlari va uch til (4-bosqich) -----------------------------------------------------

test('kafedra hujjatlari: kafedra o‘zi kiritadi, 3 til varianti bir martadan, boshqa kafedra ko‘rmaydi', async () => {
  const t = await login('teacher1');
  const create = await t.agent.post('/kafedra-hujjatlari/yangi')
    .field('_csrf', t.csrf).field('department_id', String(ids.d1)).field('category', 'bayonnoma').field('title', 'Kafedra majlisi bayonnomasi №3')
    .field('number', '3').field('doc_date', '2025-10-15').field('year_id', String(ids.year)).field('semester', '1').field('direction', 'Kompyuter injiniringi')
    .attach('file_uz', pdfBuf('uz'), { filename: 'bayonnoma_uz.pdf', contentType: 'application/pdf' })
    .attach('file_ru', pdfBuf('ru'), { filename: 'protokol_ru.pdf', contentType: 'application/pdf' });
  assert.equal(create.status, 302, create.text.slice(0, 400));
  const doc = await get("SELECT * FROM dept_documents WHERE title = 'Kafedra majlisi bayonnomasi №3'");
  assert.equal(doc.department_id, ids.d1);
  assert.equal(doc.semester, 1);
  assert.equal((await all('SELECT lang FROM dept_document_files WHERE document_id = ? ORDER BY lang', doc.id)).map((x) => x.lang).join(','), 'ru,uz');
  // boshqa kafedraga hujjat qo'sha olmaydi
  const foreign = await t.agent.post('/kafedra-hujjatlari/yangi').field('_csrf', t.csrf).field('department_id', String(ids.d2)).field('category', 'nizom').field('title', 'Begona');
  assert.equal(foreign.status, 400);
  // ingliz varianti keyin qo'shiladi; rus varianti qayta yuklanmaydi
  const en = await t.agent.post(`/kafedra-hujjatlari/${doc.id}/fayl`).field('_csrf', t.csrf).attach('file_en', pdfBuf('en'), { filename: 'minutes_en.pdf', contentType: 'application/pdf' });
  assert.equal(en.status, 302);
  await t.agent.post(`/kafedra-hujjatlari/${doc.id}/fayl`).field('_csrf', t.csrf).attach('file_ru', pdfBuf('ru2'), { filename: 'protokol_ru_2.pdf', contentType: 'application/pdf' });
  assert.equal((await get("SELECT file_name FROM dept_document_files WHERE document_id = ? AND lang = 'ru'", doc.id)).file_name, 'protokol_ru.pdf');
  const page = await t.agent.get(`/kafedra-hujjatlari/${doc.id}`);
  assert.match(page.text, /3 \/ 3 til/);
  assert.match(page.text, /allaqachon yuklangan/);
  // ro'yxat va filtrlar
  const list = await t.agent.get('/kafedra-hujjatlari?cat=bayonnoma&semester=1&lang=en&q=bayonnoma');
  assert.match(list.text, /Kafedra majlisi bayonnomasi №3/);
  assert.doesNotMatch((await t.agent.get('/kafedra-hujjatlari?cat=nizom')).text, /bayonnomasi №3/);
  assert.doesNotMatch((await t.agent.get('/kafedra-hujjatlari?semester=2')).text, /bayonnomasi №3/);
  // boshqa kafedra ko'rmaydi, o'quv bo'limi ko'radi
  const o = await login('other');
  assert.equal((await o.agent.get(`/kafedra-hujjatlari/${doc.id}`)).status, 403);
  assert.doesNotMatch((await o.agent.get('/kafedra-hujjatlari')).text, /bayonnomasi №3/);
  const f = await get("SELECT id FROM dept_document_files WHERE document_id = ? AND lang = 'uz'", doc.id);
  assert.equal((await o.agent.get(`/kafedra-hujjatlari/fayl/${f.id}`)).status, 403);
  const q = await login('oquv');
  assert.match((await q.agent.get('/kafedra-hujjatlari')).text, /bayonnomasi №3/);
  // o'qituvchi faylni ham, hujjatni ham o'chira olmaydi; mudir o'chiradi
  assert.equal((await t.agent.post(`/kafedra-hujjatlari/fayl/${f.id}/ochirish`).type('form').send({ _csrf: t.csrf })).status, 403);
  assert.equal((await t.agent.post(`/kafedra-hujjatlari/${doc.id}/ochirish`).type('form').send({ _csrf: t.csrf })).status, 403);
  const m = await login('mudir');
  assert.equal((await m.agent.post(`/kafedra-hujjatlari/fayl/${f.id}/ochirish`).type('form').send({ _csrf: m.csrf })).status, 302);
  assert.equal((await get('SELECT COUNT(*) n FROM dept_document_files WHERE document_id = ?', doc.id)).n, 2);
  // muallif metama'lumotni tahrirlay oladi
  const ed = await t.agent.post(`/kafedra-hujjatlari/${doc.id}/tahrir`).type('form').send({ _csrf: t.csrf, category: 'bayonnoma', title: 'Bayonnoma №3 (tahrir)', year_id: String(ids.year) });
  assert.equal(ed.status, 302);
  assert.equal((await get('SELECT title FROM dept_documents WHERE id = ?', doc.id)).title, 'Bayonnoma №3 (tahrir)');
});

test('interfeys tili: rus va ingliz tiliga o‘tish, tanlov eslab qolinadi', async () => {
  const anon = request.agent(app);
  const r1 = await anon.get('/til/ru?next=/kirish');
  assert.equal(r1.headers.location, '/kirish');
  assert.match(r1.headers['set-cookie'].join(';'), /lang=ru/);
  const lp = await anon.get('/kirish');
  assert.match(lp.text, /<html lang="ru"/);
  // brauzer tili
  assert.match((await request(app).get('/kirish').set('Accept-Language', 'en-US,en;q=0.9')).text, /<html lang="en"/);
  const t = await login('teacher2');
  await t.agent.get('/til/en');
  assert.equal((await get('SELECT lang FROM users WHERE id = ?', ids.t2)).lang, 'en');
  const page = await t.agent.get('/');
  assert.match(page.text, /<html lang="en"/);
  assert.match(page.text, /data-i18n="/);
  await t.agent.get('/til/uz');
  assert.equal((await get('SELECT lang FROM users WHERE id = ?', ids.t2)).lang, 'uz');
  assert.equal((await t.agent.get('/til/de')).status, 404);
  // ochiq yo'naltirishga yo'l qo'yilmaydi
  assert.equal((await t.agent.get('/til/ru?next=//evil.example')).headers.location, '/');
});
