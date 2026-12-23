'use strict';
/**
 * Namoyish uchun demo ma'lumotlar:  npm run seed
 * Barcha demo foydalanuvchilarning paroli: Demo2026!  (yoki SEED_PASSWORD muhit o'zgaruvchisi)
 * Haqiqiy (ish) bazaga yuklamang.
 */
const fs = require('fs');
const path = require('path');
const config = require('../src/config');
const { get, all, run, insert, tx, migrate, close } = require('../src/db');
const { hashPassword } = require('../src/lib/security');
const { compactGroupLabel } = require('../src/lib/helpers');
const E = require('../src/pdf/engine');

const PWD = process.env.SEED_PASSWORD || 'Demo2026!';
const TOPICS = JSON.parse(fs.readFileSync(path.join(__dirname, 'demo_topics.json'), 'utf8'));
let seed = 7;
const rnd = (n) => { seed = (seed * 9301 + 49297) % 233280; return Math.floor((seed / 233280) * n); };
const iso = (d) => d.toISOString().slice(0, 10);
const addDays = (s, n) => { const d = new Date(s + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return iso(d); };

async function demoPdf(w, teacherName) {
  const doc = E.createDoc({ title: w.title, author: teacherName });
  doc.y = 70;
  E.para(doc, 'TOSHKENT XALQARO MOLIYAVIY BOSHQARUV VA TEXNOLOGIYALAR UNIVERSITETI', { size: 13, align: 'center', gap: 160 });
  E.para(doc, teacherName, { size: 14, bold: true, align: 'center', gap: 20 });
  E.para(doc, w.title.toUpperCase(), { size: 18, bold: true, align: 'center', gap: 14 });
  E.para(doc, w.kind_label, { size: 13, italic: true, align: 'center', gap: 260 });
  E.para(doc, `Toshkent — ${w.year}`, { size: 13, align: 'center' });
  return E.toBuffer(doc);
}

async function main() {
  await migrate();
  const ids = {};
  await tx(async () => {
    const year = async (name, start, end, current) => {
      const y = await get('SELECT * FROM academic_years WHERE name = ?', name);
      if (y) return y.id;
      return await insert('academic_years', { name, start_date: start, end_date: end, is_current: Boolean(current) });
    };
    ids.y1 = await year('2025-2026', '2025-09-01', '2026-06-30', false);
    ids.y2 = await year('2026-2027', '2026-09-01', '2027-06-30', true);
    await run('UPDATE academic_years SET is_current = (id = ?)', ids.y2);

    const dept = async (name, short, faculty, dean) => (await get('SELECT id FROM departments WHERE name = ?', name)
      || { id: await insert('departments', { name, short_name: short, faculty, dean_name: dean }) }).id;
    ids.d1 = await dept('Sun’iy intellekt va raqamli texnologiyalar kafedrasi', 'SIRT', 'Axborot texnologiyalari', 'Turayev B. E.');
    ids.d2 = await dept('Raqamli iqtisodiyot kafedrasi', 'RI', 'Iqtisodiyot', 'Xolmatov A. R.');

    const pw = hashPassword(PWD);
    const user = async (username, full_name, role, department_id = null, position = '', degree = '', rate = 1) => {
      const u = await get('SELECT id FROM users WHERE username = ?', username);
      if (u) return u.id;
      return await insert('users', { username, full_name, role, department_id, position, degree, rate, password_hash: pw, status: 'active', must_change_password: false });
    };
    await user('admin', 'Tizim administratori', 'admin');
    await user('oquv', 'Saidova Malika Rustamovna', 'oquv', null, 'Akademik faoliyat bo‘limi boshlig‘i');
    ids.mudir = await user('jumayev', 'Jumayev G‘iyosjon Abdivahobovich', 'mudir', ids.d1, 'Kafedra mudiri', 'Katta o‘qituvchi');
    ids.t1 = await user('rahimov', 'Rahimov Sardor Bahodirovich', 'teacher', ids.d1, 'Dotsent', 'Texnika fanlari bo‘yicha falsafa doktori (PhD), dotsent');
    ids.t2 = await user('karimova', 'Karimova Dilnoza Alisherovna', 'teacher', ids.d1, 'Katta o‘qituvchi');
    ids.t3 = await user('tursunov', 'Tursunov Jasur Olimovich', 'teacher', ids.d1, 'Assistent', '', 0.5);
    ids.t4 = await user('nazarova', 'Nazarova Feruza Ikromovna', 'teacher', ids.d2, 'Dotsent', 'Iqtisodiyot fanlari nomzodi, dotsent');
    await user('abdullayev', 'Abdullayev Bekzod Rashidovich', 'mudir', ids.d2, 'Kafedra mudiri', 'Dotsent');
    if (!await get("SELECT id FROM users WHERE username = 'yangi.oqituvchi'")) {
      await insert('users', { username: 'yangi.oqituvchi', full_name: 'Ergasheva Nodira Bahromovna', role: 'teacher', department_id: ids.d1,
        position: 'Assistent', password_hash: pw, status: 'pending', email: 'n.ergasheva@example.uz' });
    }

    const subj = {};
    ids.subj = subj;
    const KI = '60610500 – Kompyuter injiniringi';
    const AT = '60610300 – Axborot tizimlari va texnologiyalari';
    const SUBJ = [
      ['Ma’lumotlar bazasi', 'MB2201', 6, AT, 2, 1, 'uz'], ['Ma’lumotlar bazasi xavfsizligi', 'MBX3204', 6, KI, 4, 1, 'uz'],
      ['Kompyuter grafikasi', 'KG2105', 4, AT, 2, 2, 'uz'], ['Sun’iy intellekt asoslari', 'SIA3301', 6, KI, 3, 1, 'ru'],
      ['Taqsimlangan tizimlar', 'TT4102', 5, KI, 4, 2, 'uz'], ['Mashinali o‘qitish', 'MO3302', 6, AT, 3, 2, 'en'], ['Veb dasturlash', 'VD2304', 5, AT, 3, 1, 'uz'],
    ];
    for (const [n, code, credits, direction, course, semester, lang] of SUBJ) {
      const ex = await get('SELECT id FROM subjects WHERE department_id = ? AND name = ?', ids.d1, n);
      subj[n] = ex ? ex.id : await insert('subjects', { department_id: ids.d1, name: n, code, credits, direction, course, semester, lang });
    }
    if (!await get('SELECT id FROM subjects WHERE department_id = ?', ids.d2)) {
      await insert('subjects', { department_id: ids.d2, name: 'Raqamli iqtisodiyot asoslari', code: 'RIA1201', credits: 6, direction: '60411200 – Raqamli iqtisodiyot', course: 1, semester: 2, lang: 'uz' });
    }

    const grp = {};
    for (const [n, c, s] of [['ATK 25-01', 2, 28], ['ATK 25-02', 2, 28], ['ITK 23-01', 4, 21], ['ITK 23-02', 4, 21], ['ITK 22-01', 4, 25], ['ITK 22-02', 4, 24],
      ['ATS 24-01', 3, 29], ['ATS 24-02', 3, 28], ['ATS 24-03', 3, 29], ['ATS 24-04', 3, 28], ['ITS 23-01', 4, 30], ['ITS 23-02', 4, 30],
      ['DIT 24-01', 3, 26], ['DIT 24-02', 3, 27]]) {
      grp[n] = (await get('SELECT id FROM study_groups WHERE department_id = ? AND name = ?', ids.d1, n)
        || { id: await insert('study_groups', { department_id: ids.d1, name: n, course: c, student_count: s, faculty: 'Axborot texnologiyalari' }) }).id;
    }

    const seedLoads = !await get('SELECT id FROM teaching_loads LIMIT 1');
    const load = async (teacher, yearId, sem, subject, groups, done, hours) => {
      if (!seedLoads) return;
      const gs = [];
      for (const g of groups) gs.push(await get('SELECT * FROM study_groups WHERE id = ?', grp[g]));
      const data = { teacher_id: teacher, year_id: yearId, semester: sem, subject_id: subj[subject],
        groups_label: compactGroupLabel(gs.map((g) => g.name)), course: gs[0].course,
        student_count: gs.reduce((s, g) => s + g.student_count, 0), academic_groups: gs.length };
      for (const [k, v] of Object.entries(hours)) { data[`${k}_r`] = v; data[`${k}_h`] = done ? v : 0; }
      const id = await insert('teaching_loads', data);
      for (const g of gs) await run('INSERT INTO load_groups (load_id, group_id) VALUES (?, ?)', id, g.id);
    };
    for (const [y, done] of [[ids.y1, true], [ids.y2, false]]) {
      await load(ids.mudir, y, 1, 'Ma’lumotlar bazasi', ['ATK 25-01', 'ATK 25-02'], done, { maruza: 42 });
      await load(ids.mudir, y, 1, 'Ma’lumotlar bazasi', ['ATK 25-01', 'ATK 25-02'], done, { amaliy: 60 });
      await load(ids.mudir, y, 1, 'Ma’lumotlar bazasi xavfsizligi', ['ITK 22-01', 'ITK 22-02'], done, { maruza: 30, amaliy: 60, baholash: 8 });
      await load(ids.mudir, y, 1, 'Kompyuter grafikasi', ['ITK 23-01', 'ITK 23-02'], done, { maruza: 44 });
      await load(ids.mudir, y, 1, 'Kompyuter grafikasi', ['ITK 23-01'], done, { amaliy: 92 });
      await load(ids.mudir, y, 2, 'Sun’iy intellekt asoslari', ['ATS 24-01', 'ATS 24-02', 'ATS 24-03', 'ATS 24-04'], done, { maruza: 16 });
      await load(ids.mudir, y, 2, 'Sun’iy intellekt asoslari', ['ATS 24-01', 'ATS 24-02', 'ATS 24-03', 'ATS 24-04'], done, { amaliy: 48 });
      await load(ids.mudir, y, 2, 'Taqsimlangan tizimlar', ['ITS 23-01', 'ITS 23-02'], done, { maruza: 16, amaliy: 48, kursishi: 12 });
      await load(ids.t1, y, 1, 'Mashinali o‘qitish', ['DIT 24-01', 'DIT 24-02'], done, { maruza: 60, amaliy: 120, baholash: 10 });
      await load(ids.t1, y, 2, 'Veb dasturlash', ['DIT 24-01', 'DIT 24-02'], done, { maruza: 30, amaliy: 60, bmi: 40, ochiqdars: 4 });
      await load(ids.t2, y, 1, 'Ma’lumotlar bazasi', ['ATK 25-01', 'ATK 25-02'], done, { amaliy: 90 });
      await load(ids.t2, y, 2, 'Veb dasturlash', ['ATK 25-01', 'ATK 25-02'], done, { amaliy: 90, malakaviy: 36 });
      await load(ids.t3, y, 1, 'Ma’lumotlar bazasi', ['ATK 25-01'], done, { amaliy: 60 });
      await load(ids.t3, y, 2, 'Veb dasturlash', ['DIT 24-01'], done, { amaliy: 60, sirtqi: 20 });
    }
    if (seedLoads) await run('UPDATE teaching_loads SET amaliy_h = amaliy_r - 6 WHERE teacher_id = ? AND year_id = ?', ids.t3, ids.y1);

    // Kalendar rejalar — namunadagi «Ma’lumotlar bazasi xavfsizligi» (VII-semestr)
    for (const [y, passed] of [[ids.y1, 15], [ids.y2, 4]]) {
      const yr = await get('SELECT * FROM academic_years WHERE id = ?', y);
      for (const g of ['ITK 22-01', 'ITK 22-02']) {
        if (await get('SELECT id FROM calendar_plans WHERE teacher_id=? AND year_id=? AND group_id=? AND subject_id=?', ids.mudir, y, grp[g], subj['Ma’lumotlar bazasi xavfsizligi'])) continue;
        const pid = await insert('calendar_plans', { teacher_id: ids.mudir, year_id: y, semester: 1, subject_id: subj['Ma’lumotlar bazasi xavfsizligi'],
          group_id: grp[g], lesson_type: 'maruza', allocated_hours: 30, faculty: 'Axborot texnologiyalari' });
        for (const [i, t] of TOPICS.entries()) {
          await insert('calendar_topics', { plan_id: pid, ord: i + 1, title: t.title, content: t.content, plan_hours: t.hours,
            fact_hours: i < passed ? t.hours : null, fact_date: i < passed ? addDays(`${yr.start_date.slice(0, 4)}-09-03`, 7 * i) : null });
        }
      }
    }
    for (const g of ['DIT 24-01', 'DIT 24-02']) {
      if (await get('SELECT id FROM calendar_plans WHERE teacher_id=? AND year_id=? AND group_id=?', ids.t1, ids.y1, grp[g])) continue;
      const pid = await insert('calendar_plans', { teacher_id: ids.t1, year_id: ids.y1, semester: 1, subject_id: subj['Mashinali o‘qitish'],
        group_id: grp[g], lesson_type: 'amaliy', allocated_hours: 12, faculty: 'Axborot texnologiyalari' });
      const mlTopics = ['Chiziqli regressiya', 'Logistik regressiya', 'Qaror daraxtlari', 'Klasterlash usullari', 'Neyron tarmoqlar asoslari', 'Modelni baholash'];
      for (const [i, t] of mlTopics.entries()) {
        await insert('calendar_topics', { plan_id: pid, ord: i + 1, title: t, content: 'Python va scikit-learn kutubxonasi yordamida amaliy topshiriq.',
          plan_hours: 2, fact_hours: 2, fact_date: addDays('2025-09-04', 7 * (i + 1)) });
      }
    }

    // Ishlar
    const work = async (teacher, y, section, kind, title, done, extra = {}) => {
      if (await get('SELECT id FROM works WHERE teacher_id = ? AND year_id = ? AND title = ?', teacher, y, title)) return;
      const yr = await get('SELECT * FROM academic_years WHERE id = ?', y);
      const pd = `${Number(yr.start_date.slice(0, 4)) + 1}-0${1 + rnd(5)}-${String(1 + rnd(27)).padStart(2, '0')}`;
      await insert('works', {
        teacher_id: teacher, year_id: y, section, kind, title, status: done ? 'done' : 'planned', plan_deadline: pd,
        fact_date: done ? addDays(pd, -rnd(20)) : null, volume_plan_count: 1, volume_fact_count: done ? 1 : 0,
        review_status: done && y === ids.y1 ? 'approved' : 'pending', reviewed_by: done && y === ids.y1 ? ids.mudir : null,
        reviewed_at: done && y === ids.y1 ? `${yr.end_date.slice(0, 4)}-06-20 10:00:00` : null, ...extra,
      });
    };
    for (const y of [ids.y1, ids.y2]) {
      const d = y === ids.y1;
      await work(ids.mudir, y, 'uslubiy', 'uslubiy_qollanma', 'Ma’lumotlar bazasi xavfsizligi fanidan uslubiy qo‘llanma', d,
        { source: 'TIFT nashriyoti', volume_plan_pt: 4.5, volume_fact_pt: d ? 4.5 : null, description: 'Ma’ruza va amaliy mashg‘ulotlar uchun uslubiy qo‘llanma.' });
      await work(ids.mudir, y, 'uslubiy', 'uslubiy_korsatma', 'Kompyuter grafikasi fanidan laboratoriya ishlarini bajarish bo‘yicha uslubiy ko‘rsatma', d,
        { volume_plan_pt: 2, volume_fact_pt: d ? 2 : null, source: 'Kafedra yig‘ilishi qarori bilan' });
      await work(ids.mudir, y, 'ilmiy', 'maqola', 'Oliy ta’lim muassasalarida konfidensial hujjatlarni boshqarish tizimining xavfsizlik modeli', d,
        { level: 'xalqaro', indexing: 'scopus', source: 'International Journal of Information Security', coauthors: 'Rahimov S. B.' });
      await work(ids.mudir, y, 'ilmiy', 'tezis', 'Raqamli iqtisodiyotda ma’lumotlar bazasi xavfsizligini ta’minlashning zamonaviy usullari', d,
        { level: 'respublika', source: '“Raqamli texnologiyalar: muammo va yechimlar” respublika ilmiy-amaliy konferensiyasi' });
      await work(ids.mudir, y, 'manaviy', 'tadbir', '“Yoshlar — kelajak bunyodkori” ma’naviy-ma’rifiy tadbiri', d, { place: 'Universitet faollar zali', level: 'otm' });
      await work(ids.mudir, y, 'manaviy', 'ustoz_shogird', 'Yosh o‘qituvchiga pedagogik mahorat bo‘yicha ustozlik', d, { mentee: 'Tursunov J. O.', place: 'Kafedra' });
      await work(ids.t1, y, 'uslubiy', 'darslik', 'Mashinali o‘qitish asoslari', d,
        { source: '“Fan va texnologiya” nashriyoti', isbn: '978-9943-00-000-0', volume_plan_pt: 18, volume_fact_pt: d ? 18.5 : null, coauthors: 'Karimova D. A.' });
      await work(ids.t1, y, 'ilmiy', 'maqola', 'Kichik biznesda sun’iy intellekt yechimlarini joriy etish samaradorligi', d,
        { level: 'respublika', indexing: 'oak', source: '“Muhammad al-Xorazmiy avlodlari” jurnali' });
      await work(ids.t1, y, 'ilmiy', 'maqola', 'Digital transformation of small business in Central Asia', d,
        { level: 'xalqaro', indexing: 'wos', source: 'Journal of Economic Development', is_unplanned: true });
      await work(ids.t1, y, 'manaviy', 'tadbir', 'Talabalar bilan “Kitobxonlik” kechasi', d, { place: 'Axborot-resurs markazi' });
      await work(ids.t2, y, 'uslubiy', 'oquv_qollanma', 'Veb dasturlash (o‘quv qo‘llanma)', false, { volume_plan_pt: 10 });
      await work(ids.t2, y, 'ilmiy', 'tezis', 'Iqtisodiy jarayonlarni modellashtirishda Python kutubxonalari', d, { level: 'xalqaro', source: 'Xalqaro onlayn konferensiya to‘plami' });
      await work(ids.t2, y, 'manaviy', 'tadbir', '“Ma’naviyat soati” — guruh kuratorlik tadbiri', d, { place: 'ATK 25-01 guruhi' });
      await work(ids.t3, y, 'ilmiy', 'tezis', 'Ma’lumotlar bazalarida indekslash samaradorligi', d, { level: 'respublika', source: 'Yosh olimlar konferensiyasi' });
      await work(ids.t3, y, 'manaviy', 'ustoz_shogird', 'Ustoz rahbarligida ochiq dars tayyorlash', d, { mentee: 'Jumayev G‘. A. rahbarligida (shogird sifatida)' });
      await work(ids.t4, y, 'uslubiy', 'monografiya', 'Raqamli iqtisodiyotda kichik biznesni rivojlantirish', d,
        { volume_plan_pt: 12, volume_fact_pt: d ? 12 : null, source: '“Iqtisodiyot” nashriyoti' });
    }

    for (const t of [ids.mudir, ids.t1, ids.t2]) {
      if (!await get('SELECT id FROM personal_plans WHERE teacher_id = ? AND year_id = ?', t, ids.y1)) {
        await insert('personal_plans', { teacher_id: t, year_id: ids.y1, status: 'approved', protocol_no: '1', protocol_date: '2025-08-29',
          conclusion: 'Professor-o‘qituvchining o‘quv yili davomida bajargan ishlari shaxsiy ish rejasiga muvofiq bajarilgan deb hisoblansin.' });
      }
    }
    if (!await get('SELECT id FROM personal_plans WHERE teacher_id = ? AND year_id = ?', ids.mudir, ids.y2)) await insert('personal_plans', { teacher_id: ids.mudir, year_id: ids.y2, protocol_no: '1', protocol_date: '2026-08-28' });
    if (!await get('SELECT id FROM personal_plans WHERE teacher_id = ? AND year_id = ?', ids.t1, ids.y2)) await insert('personal_plans', { teacher_id: ids.t1, year_id: ids.y2, status: 'submitted' });
  });

  // Kutubxona uchun namunaviy PDF fayllar
  const { KIND_LABELS } = require('../src/constants');
    const dir = path.join(config.uploadDir, 'works', 'demo');
  fs.mkdirSync(dir, { recursive: true });
  const rows = await all(`SELECT w.*, u.full_name, y.name yname FROM works w JOIN users u ON u.id = w.teacher_id JOIN academic_years y ON y.id = w.year_id
                    WHERE w.status = 'done' AND w.file_path = '' AND w.section <> 'manaviy'`);
  for (const w of rows) {
    const buf = await demoPdf({ title: w.title, kind_label: KIND_LABELS[w.kind], year: Number(w.yname.slice(5)) }, w.full_name);
    const name = `${w.kind}_${w.id}.pdf`;
    fs.writeFileSync(path.join(dir, name), buf);
    await run('UPDATE works SET file_path = ?, file_name = ?, file_size = ?, file_mime = ? WHERE id = ?', `works/demo/${name}`, name, buf.length, 'application/pdf', w.id);
  }
  // Fan hujjatlari: sillabus va fan dasturi (bir nechta fan uchun)
  const crypto = require('crypto');
  const sdir = path.join(config.uploadDir, 'subjects', 'demo');
  fs.mkdirSync(sdir, { recursive: true });
  // [fan, tur, til, yuklovchi, o'quv yili]
  const docs = [
    ['Ma’lumotlar bazasi xavfsizligi', 'sillabus', 'uz', ids.mudir, ids.y2], ['Ma’lumotlar bazasi xavfsizligi', 'sillabus', 'ru', ids.mudir, ids.y2],
    ['Ma’lumotlar bazasi xavfsizligi', 'sillabus', 'en', ids.mudir, ids.y2], ['Ma’lumotlar bazasi xavfsizligi', 'fan_dasturi', 'uz', ids.mudir, ids.y2],
    ['Ma’lumotlar bazasi', 'sillabus', 'uz', ids.t2, ids.y2], ['Mashinali o‘qitish', 'sillabus', 'en', ids.t1, ids.y2],
    ['Mashinali o‘qitish', 'fan_dasturi', 'uz', ids.t1, ids.y2], ['Mashinali o‘qitish', 'fan_dasturi', 'en', ids.t1, ids.y2],
    ['Ma’lumotlar bazasi xavfsizligi', 'sillabus', 'uz', ids.mudir, ids.y1], ['Ma’lumotlar bazasi xavfsizligi', 'fan_dasturi', 'uz', ids.mudir, ids.y1],
  ];
  const DOC_LABEL = { sillabus: 'SILLABUS', fan_dasturi: 'FAN DASTURI' };
  for (const [name, type, lang, by, yearId] of docs) {
    const sid = ids.subj[name];
    if (await get('SELECT id FROM subject_documents WHERE subject_id = ? AND doc_type = ? AND lang = ? AND year_id = ?', sid, type, lang, yearId)) continue;
    const teacher = await get('SELECT full_name FROM users WHERE id = ?', by);
    const yr = await get('SELECT name FROM academic_years WHERE id = ?', yearId);
    const buf = await demoPdf({ title: `${name} (${lang.toUpperCase()})`, kind_label: DOC_LABEL[type], year: Number(yr.name.slice(0, 4)) }, teacher.full_name);
    const fname = `${type}_${sid}_${yearId}_${lang}.pdf`;
    fs.writeFileSync(path.join(sdir, fname), buf);
    await insert('subject_documents', {
      subject_id: sid, doc_type: type, lang, year_id: yearId, file_path: `subjects/demo/${fname}`,
      file_name: `${DOC_LABEL[type].replace(' ', '_')}_${name.replace(/[^\p{L}\p{N}]+/gu, '_')}_${lang.toUpperCase()}.pdf`,
      file_size: buf.length, sha256: crypto.createHash('sha256').update(buf).digest('hex'), note: `${yr.name} o‘quv yili uchun tasdiqlangan`, uploaded_by: by,
    });
  }

  // Kafedra hujjatlari (til variantlari bilan)
  const ddir = path.join(config.uploadDir, 'department', 'demo');
  fs.mkdirSync(ddir, { recursive: true });
  const DD = [
    [ids.d1, 'nizom', 'Sun’iy intellekt va raqamli texnologiyalar kafedrasi nizomi', '', '2024-08-28', null, null, ['uz', 'ru', 'en']],
    [ids.d1, 'ish_reja', 'Kafedraning 2026-2027 o‘quv yili ish rejasi', '', '2026-08-30', ids.y2, null, ['uz', 'ru']],
    [ids.d1, 'bayonnoma', 'Kafedra majlisi bayonnomasi', '1', '2026-08-30', ids.y2, 1, ['uz']],
    [ids.d1, 'bayonnoma', 'Kafedra majlisi bayonnomasi', '2', '2026-09-27', ids.y2, 1, ['uz', 'ru']],
    [ids.d1, 'oquv_reja', 'Ishchi o‘quv reja: Kompyuter injiniringi', '', '2026-08-25', ids.y2, null, ['uz', 'en']],
    [ids.d1, 'hisobot', 'Kafedraning 2025-2026 o‘quv yili yillik hisoboti', '', '2026-06-25', ids.y1, 2, ['uz']],
    [ids.d1, 'akkreditatsiya', 'Akkreditatsiya: o‘z-o‘zini baholash hisoboti', '', '2026-04-10', ids.y1, 2, ['uz', 'ru', 'en']],
    [ids.d2, 'nizom', 'Raqamli iqtisodiyot kafedrasi nizomi', '', '2024-08-28', null, null, ['uz']],
  ];
  for (const [dep, cat, title, num, date, yearId, sem, langs] of DD) {
    const fullTitle = num ? `${title} №${num}` : title;
    if (await get('SELECT id FROM dept_documents WHERE department_id = ? AND title = ?', dep, fullTitle)) continue;
    const author = dep === ids.d1 ? ids.mudir : (await get("SELECT id FROM users WHERE username = 'admin'")).id;
    const docId = await insert('dept_documents', {
      department_id: dep, category: cat, title: fullTitle, number: num, doc_date: date, year_id: yearId, semester: sem,
      direction: cat === 'oquv_reja' ? '60610500 – Kompyuter injiniringi' : '', created_by: author,
    });
    const who = await get('SELECT full_name FROM users WHERE id = ?', author);
    for (const lg of langs) {
      const buf = await demoPdf({ title: `${fullTitle} (${lg.toUpperCase()})`, kind_label: 'KAFEDRA HUJJATI', year: Number(date.slice(0, 4)) }, who.full_name);
      const fname = `dept_${docId}_${lg}.pdf`;
      fs.writeFileSync(path.join(ddir, fname), buf);
      await insert('dept_document_files', {
        document_id: docId, lang: lg, file_path: `department/demo/${fname}`, file_name: `${fullTitle.replace(/[^\p{L}\p{N}]+/gu, '_').slice(0, 80)}_${lg.toUpperCase()}.pdf`,
        file_size: buf.length, sha256: crypto.createHash('sha256').update(buf).digest('hex'), uploaded_by: author,
      });
    }
  }

  // Muddatlar (joriy yil): sillabus — yaqinda, ish reja — o'tgan hafta, kalendar reja — kelasi oy, erkin topshiriq
  const dl = require('../src/lib/deadlines');
  const today = dl.todayStr();
  const shift = (n) => { const t = new Date(`${today}T00:00:00Z`); t.setUTCDate(t.getUTCDate() + n); return t.toISOString().slice(0, 10); };
  const dmud = await get("SELECT id, department_id FROM users WHERE username = 'jumayev'");
  const adminId = (await get("SELECT id FROM users WHERE username = 'admin'")).id;
  const deadlineRows = [
    { kind: 'sillabus', title: 'Bahorgi semestr sillabuslarini yuklash (o‘zbek va rus tilida)', due: shift(5), sem: 2, langs: ['uz', 'ru'], dep: dmud.department_id, by: dmud.id },
    { kind: 'ish_reja', title: '2026-2027 o‘quv yili shaxsiy ish rejalarini topshirish', due: shift(-3), sem: null, langs: ['uz'], dep: dmud.department_id, by: dmud.id },
    { kind: 'kalendar_reja', title: 'Bahorgi semestr kalendar rejalarini tuzish', due: shift(24), sem: 2, langs: ['uz'], dep: null, by: adminId },
    { kind: 'boshqa', title: 'Malaka oshirish sertifikatlarini kafedraga topshirish', due: shift(12), sem: null, langs: ['uz'], dep: dmud.department_id, by: dmud.id,
      note: 'Sertifikat nusxasini (PDF) «Kafedra hujjatlari → Malaka oshirish» bo‘limiga yuklang va shu yerda «Bajarildi» deb belgilang.' },
  ];
  for (const x of deadlineRows) {
    if (await get('SELECT id FROM deadlines WHERE title = ? AND year_id = ?', x.title, ids.y2)) continue;
    await insert('deadlines', {
      kind: x.kind, title: x.title, due_date: x.due, semester: x.sem, langs: x.langs, department_id: x.dep, year_id: ids.y2, created_by: x.by, note: x.note || '',
    });
  }

  console.log(`Demo ma'lumotlar tayyor. Loginlar: admin, jumayev (kafedra mudiri), rahimov, karimova, tursunov (o'qituvchi), oquv (o'quv bo'limi).`);
  console.log(`Parol: ${PWD}. "yangi.oqituvchi" — tasdiqlashni kutayotgan ro'yxatdan o'tish arizasi.`);
}

main().then(() => close()).catch((e) => { console.error(e); process.exit(1); });
