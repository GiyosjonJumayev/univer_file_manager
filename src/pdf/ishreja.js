'use strict';
/** Professor-o'qituvchining shaxsiy ish rejasi (namuna asosida) — PDF */
const { all, get } = require('../db');
const repo = require('../lib/repo');
const h = require('../lib/helpers');
const { LOAD_TYPES, LOAD_CODES, SEMESTERS, LEVELS, INDEXING } = require('../constants');
const E = require('./engine');

const LAND = { size: 'A4', layout: 'landscape', margins: { top: 30, bottom: 34, left: 28, right: 28 } };

function titlePage(doc, teacher, year, plan, s, head) {
  const W = E.contentWidth(doc);
  const L = doc.page.margins.left;
  E.para(doc, s.ministry, { size: 12, bold: true, align: 'center', gap: 6 });
  E.para(doc, s.institute_name, { size: 12, bold: true, align: 'center', gap: 18 });

  const colW = W / 2;
  const top = doc.y;
  const approver = (x, head, title, name) => {
    doc.y = top;
    E.para(doc, head, { size: 12, bold: true, align: 'center', x, width: colW });
    E.para(doc, title, { size: 11.5, bold: true, align: 'center', x, width: colW, gap: 16 });
    const ly = doc.y + 12;
    E.hline(doc, { x: x + 20, width: 70, y: ly });
    E.hline(doc, { x: x + 100, width: 120, y: ly });
    if (name) doc.font(E.F.R).fontSize(10.5).text(name, x + 100, ly - 12, { width: 120, align: 'center' });
    doc.font(E.F.R).fontSize(7.5).text('imzo(muhr)', x + 100, ly + 2, { width: 120, align: 'center' });
    return ly + 14;
  };
  const b1 = approver(L, '“TASDIQLAYMAN”', s.approver_title, s.approver_name);
  const b2 = approver(L + colW, '“KELISHILDI”', s.agreer_title, s.agreer_name);
  doc.y = Math.max(b1, b2) + 22;

  const dept = teacher.department_name || '';
  doc.font(E.F.B).fontSize(12.5).text(/kafedra/i.test(dept) ? dept : `${dept} kafedrasi`, L, doc.y, { width: W, align: 'center', underline: true });
  doc.moveDown(0.5);
  E.para(doc, `${year.name.replace('-', ' – ')} oʻquv yili`, { size: 16, bold: true, italic: true, align: 'center', gap: 8 });
  E.para(doc, 'PROFESSOR - OʻQITUVCHINING SHAXSIY ISH REJASI*', { size: 13, bold: true, align: 'center', gap: 14 });

  const underlined = (value, caption) => {
    E.para(doc, value || ' ', { size: 12, bold: true, align: 'center' });
    E.hline(doc, { lineWidth: 1.1 });
    doc.y += 1;
    E.para(doc, caption, { size: 8.5, align: 'center', gap: 6 });
  };
  underlined(teacher.full_name, 'Pedagog kadrning ismi–sharifi');
  underlined(teacher.degree || '—', 'ilmiy darajasi va unvoni');
  underlined(`${h.num(teacher.rate) || '1'} stavka${teacher.position ? ', ' + teacher.position.toLowerCase() : ''}`, 'Stavkasi va lavozimi');
  doc.y += 12;

  const pd = plan && plan.protocol_date;
  const when = pd ? `${pd.slice(0, 4)} y. “${pd.slice(8, 10)}” ${h.UZ_MONTHS[Number(pd.slice(5, 7))]}` : `${year.start_date.slice(0, 4)} y. “___” __________`;
  const pno = plan && plan.protocol_no ? plan.protocol_no : '____';
  E.para(doc, `Shaxsiy ish reja kafedraning\n${when} dagi\nyig’ilishida muhokama qilingan\n${pno} -sonli bayonnoma`, { size: 12, align: 'right', gap: 10 });

  const y = doc.y + 6;
  doc.font(E.F.R).fontSize(12).text('Kafedra mudiri:', L, y, { width: W - 215, align: 'right' });
  E.hline(doc, { x: L + W - 205, width: 65, y: y + 13 });
  E.hline(doc, { x: L + W - 132, width: 132, y: y + 13 });
  if (head) doc.font(E.F.R).fontSize(11).text(h.shortName(head.full_name), L + W - 132, y, { width: 132, align: 'center' });
  doc.fontSize(7.5).text('imzo', L + W - 205, y + 15, { width: 65, align: 'center' }).text('F.I.Sh.', L + W - 132, y + 15, { width: 132, align: 'center' });
  doc.y = y + 40;

  E.para(doc, 'Kelishildi:', { size: 12, bold: true, gap: 8 });
  E.signLine(doc, s.registrar_title, s.registrar_name, { labelWidth: W - 270, bold: false, note: 'imzo(muhr)' });
  doc.y += 8;
  E.signLine(doc, s.study_dept_title, s.study_dept_name, { labelWidth: W - 270, bold: false, note: 'imzo(muhr)' });
  doc.y += 8;
  E.signLine(doc, 'Shaxsiy ish rejani qabul qildim', teacher.short_name, { labelWidth: W - 270, bold: false, note: 'professor-oʻqituvchi imzosi' });
  doc.y += 12;
  E.para(doc, '*Shaxsiy ish rejasini tuzishda professor-oʻqituvchi bilan tuzilgan mehnat shartnomasi shartlari asos boʻladi', { size: 8.5, bold: true, italic: true, align: 'center' });
}

function sectionTitle(doc, text) {
  E.para(doc, text, { size: 13, bold: true, italic: true, align: 'center', gap: 4 });
}

// --- 1. O'quv ishlari -----------------------------------------------------------------------
function loadTable(doc, loads) {
  const W = E.contentWidth(doc);
  const fixed = [18, 104, 64, 20, 26, 24];
  const nH = (LOAD_TYPES.length + 1) * 2;
  const hw = (W - fixed.reduce((a, b) => a + b, 0)) / nH;
  const widths = [...fixed, ...Array(nH).fill(hw)];
  const B = (text, extra = {}) => ({ text, bold: true, ...extra });
  const header = [
    [B('№', { rowSpan: 3 }), B('Fan nomi', { rowSpan: 3 }), B('Guruh(lar)', { rowSpan: 3 }),
      B('Kurs', { rowSpan: 3, rotate: true, size: 8 }), B('Talabalar soni', { rowSpan: 3, rotate: true, size: 8 }),
      B('Akademguruhlar soni', { rowSpan: 3, rotate: true, size: 8 }),
      B('Jami soatlar', { colSpan: LOAD_TYPES.length * 2 }), B('Hammasi', { colSpan: 2, rowSpan: 2, rotate: true, size: 8.5 })],
    LOAD_TYPES.map(([, l]) => B(l, { colSpan: 2, rotate: true, size: l.length > 34 ? 6.6 : 7.4, height: 96 })),
    Array(nH).fill(0).map((_, i) => B(i % 2 ? 'h' : 'r')),
  ];
  const rows = [];
  const yearTot = Object.fromEntries(LOAD_CODES.map((c) => [c, { r: 0, h: 0 }]));
  for (const sem of [1, 2]) {
    rows.push([{ text: SEMESTERS[sem].toUpperCase(), bold: true, size: 10, colSpan: widths.length, fill: '#eeeeee' }]);
    const list = loads.filter((l) => l.semester === sem);
    const tot = Object.fromEntries(LOAD_CODES.map((c) => [c, { r: 0, h: 0 }]));
    list.forEach((l, i) => {
      LOAD_CODES.forEach((c) => { tot[c].r += l[`${c}_r`]; tot[c].h += l[`${c}_h`]; });
      rows.push([`${i + 1}.`, { text: l.subject_name, align: 'left' }, l.display_groups, h.num(l.course), h.num(l.student_count),
        h.num(l.academic_groups), ...LOAD_CODES.flatMap((c) => [h.num(l[`${c}_r`]), h.num(l[`${c}_h`])]),
        B(h.num(l.total_r)), B(h.num(l.total_h))]);
    });
    if (!list.length) rows.push(Array(widths.length).fill(''));
    LOAD_CODES.forEach((c) => { yearTot[c].r += tot[c].r; yearTot[c].h += tot[c].h; });
    rows.push([B(`${sem === 1 ? 'I' : 'II'} semestr boʻyicha jami:`, { colSpan: 6, align: 'left' }),
      ...LOAD_CODES.flatMap((c) => [B(h.num(tot[c].r)), B(h.num(tot[c].h))]),
      B(h.num(list.reduce((s, l) => s + l.total_r, 0))), B(h.num(list.reduce((s, l) => s + l.total_h, 0)))]);
  }
  rows.push([B('JAMI YILLIK:', { colSpan: 6, align: 'left', size: 10, fill: '#e2e2e2' }),
    ...LOAD_CODES.flatMap((c) => [B(h.num(yearTot[c].r), { fill: '#e2e2e2' }), B(h.num(yearTot[c].h), { fill: '#e2e2e2' })]),
    B(h.num(loads.reduce((s, l) => s + l.total_r, 0)), { fill: '#e2e2e2' }), B(h.num(loads.reduce((s, l) => s + l.total_h, 0)), { fill: '#e2e2e2' })]);
  E.table(doc, { widths, header, rows, fontSize: 8 });
}

// --- 2–4. Ishlar --------------------------------------------------------------------------------
function workRuns(w) {
  const runs = [{ text: `${w.kind_label}: `, bold: true }, { text: w.title }];
  if (w.coauthors) runs.push({ text: `. Hammualliflar: ${w.coauthors}`, italic: true });
  if (w.source) runs.push({ text: `. ${w.source}` });
  if (w.section === 'manaviy' && w.mentee) runs.push({ text: `. Shogird: ${w.mentee}` });
  if (w.indexing) runs.push({ text: ` (${INDEXING[w.indexing]})` });
  return runs;
}
const workCell = (w) => ({ paras: [workRuns(w)], align: 'left' });
const numberRow = (n) => Array.from({ length: n }, (_, i) => ({ text: String(i + 1), bold: true, italic: true }));

function uslubiyTable(doc, works) {
  const W = E.contentWidth(doc);
  const widths = [22, W - 22 - 8 * 64, ...Array(8).fill(64)];
  const B = (text, extra = {}) => ({ text, bold: true, ...extra });
  const header = [
    [B('№', { rowSpan: 3 }), B('Bajariladigan ishlar', { rowSpan: 3 }), B('Muddat', { colSpan: 2 }), B('Ish hajmi', { colSpan: 4 }), B('Rejadan tashqari ishlar', { colSpan: 2 })],
    [B('reja', { rowSpan: 2 }), B('haqiqat', { rowSpan: 2 }), B('Reja', { colSpan: 2 }), B('Haqiqat', { colSpan: 2 }), B('bosma taboq', { rowSpan: 2 }), B('sonda', { rowSpan: 2 })],
    [B('bosma taboq'), B('sonda'), B('bosma taboq'), B('sonda')],
    numberRow(10),
  ];
  const tot = [0, 0, 0, 0, 0, 0];
  const rows = works.map((w, i) => {
    const done = w.status === 'done';
    const vals = w.is_unplanned
      ? [null, null, done ? w.volume_fact_pt : null, done ? w.volume_fact_count : null, w.volume_fact_pt || w.volume_plan_pt, w.volume_fact_count || w.volume_plan_count]
      : [w.volume_plan_pt, w.volume_plan_count, done ? w.volume_fact_pt : null, done ? w.volume_fact_count : null, null, null];
    vals.forEach((v, k) => { tot[k] += Number(v) || 0; });
    return [`${i + 1}.`, workCell(w), h.fmtDate(w.plan_deadline), done ? h.fmtDate(w.fact_date) : '', ...vals.map((v) => h.num(v))];
  });
  if (!rows.length) rows.push(['1.', { text: '—', align: 'left' }, '', '', '', '', '', '', '', '']);
  rows.push([B('JAMI', { colSpan: 4 }), ...tot.map((v) => B(h.num(v)))]);
  E.table(doc, { widths, header, rows, fontSize: 8.5 });
}

function ilmiyTable(doc, works) {
  const W = E.contentWidth(doc);
  const widths = [22, W - 22 - 7 * 68, ...Array(7).fill(68)];
  const B = (text, extra = {}) => ({ text, bold: true, ...extra });
  const header = [
    [B('№', { rowSpan: 2 }), B('Bajariladigan ishlar', { rowSpan: 2 }), B('Muddat', { colSpan: 2 }), B('Ishning ijro belgisi', { colSpan: 2 }), B('Ish hajmi sonda', { colSpan: 2 }), B('Rejadan tashqari ishlar', { rowSpan: 2 })],
    [B('reja'), B('haqiqat'), B('Respublika'), B('Xalqaro'), B('reja'), B('haqiqat')],
    numberRow(9),
  ];
  const tot = [0, 0, 0, 0, 0];
  const rows = works.map((w, i) => {
    const done = w.status === 'done';
    const resp = ['respublika', 'otm'].includes(w.level) ? 1 : 0;
    const xal = w.level === 'xalqaro' ? 1 : 0;
    const planC = w.is_unplanned ? 0 : (w.volume_plan_count || 1);
    const factC = done && !w.is_unplanned ? (w.volume_fact_count || 1) : 0;
    const unpl = w.is_unplanned && done ? (w.volume_fact_count || 1) : 0;
    [resp, xal, planC, factC, unpl].forEach((v, k) => { tot[k] += v; });
    return [`${i + 1}.`, workCell(w), h.fmtDate(w.plan_deadline), done ? h.fmtDate(w.fact_date) : '', resp ? '+' : '', xal ? '+' : '',
      h.num(planC), h.num(factC), unpl ? String(unpl) : (w.is_unplanned ? '+' : '')];
  });
  if (!rows.length) rows.push(['1.', { text: '—', align: 'left' }, '', '', '', '', '', '', '']);
  rows.push([B('JAMI', { colSpan: 4 }), ...tot.map((v) => B(h.num(v)))]);
  E.table(doc, { widths, header, rows, fontSize: 8.5 });
}

function manaviyTable(doc, works) {
  const W = E.contentWidth(doc);
  const widths = [22, W - 22 - 4 * 64 - 120 - 100, 64, 64, 120, 64, 64, 100];
  const B = (text, extra = {}) => ({ text, bold: true, ...extra });
  const header = [
    [B('№', { rowSpan: 2 }), B('Bajarilgan ishlar', { rowSpan: 2 }), B('Muddat', { colSpan: 2 }), B('Oʻtkazish joyi', { rowSpan: 2 }), B('Ish hajmi (sonda)', { colSpan: 2 }), B('Rejadan tashqari ishlar', { rowSpan: 2 })],
    [B('reja'), B('haqiqat'), B('reja'), B('haqiqat')],
    numberRow(8),
  ];
  const tot = [0, 0, 0];
  const rows = works.map((w, i) => {
    const done = w.status === 'done';
    const planC = w.is_unplanned ? 0 : (w.volume_plan_count || 1);
    const factC = done && !w.is_unplanned ? (w.volume_fact_count || 1) : 0;
    const unpl = w.is_unplanned && done ? (w.volume_fact_count || 1) : 0;
    [planC, factC, unpl].forEach((v, k) => { tot[k] += v; });
    return [`${i + 1}.`, workCell(w), h.fmtDate(w.plan_deadline), done ? h.fmtDate(w.fact_date) : '', w.place,
      h.num(planC), h.num(factC), unpl ? String(unpl) : (w.is_unplanned ? '+' : '')];
  });
  if (!rows.length) rows.push(['1.', { text: '—', align: 'left' }, '', '', '', '', '', '']);
  rows.push([B('JAMI', { colSpan: 5 }), B(h.num(tot[0])), B(h.num(tot[1])), B(h.num(tot[2]))]);
  E.table(doc, { widths, header, rows, fontSize: 8.5 });
}

function rejaHaqiqat(doc, plan, fact) {
  doc.y += 8;
  E.rich(doc, [{ text: 'Reja ' }, { text: `   ${plan}   `, bold: true }, { text: '        Haqiqatda ' }, { text: `   ${fact}   `, bold: true }],
    { x: doc.page.margins.left + 200, width: 400, gap: 12 });
}

// --- 5. Yakuniy jadval ---------------------------------------------------------------------------
function summaryTable(doc, s) {
  const W = E.contentWidth(doc);
  const widths = [150, (W - 150) * 0.22, (W - 150) * 0.26, (W - 150) * 0.26, (W - 150) * 0.26];
  const B = (text, extra = {}) => ({ text, bold: true, ...extra });
  const header = [
    [B('FAOLIYAT TURLARI', { rowSpan: 2 }), B('OʻQUV YUKLAMA, SOATDA', { rowSpan: 2 }), B('REJALASHTIRGAN ISH TURLARI SONIGA NISBATAN ANIQLANADI', { colSpan: 3 })],
    [B('OʻQUV-USLUBIY ISHLAR'), B('ILMIY-TADQIQOT ISHLARI'), B('MAʼNAVIY-MAʼRIFIY VA “USTOZ-SHOGIRD” ISHLARI')],
  ];
  const rows = [
    [B('REJA'), h.numz(s.load.plan), String(s.uslubiy.plan), String(s.ilmiy.plan), String(s.manaviy.plan)],
    [B('HAQIQAT'), h.numz(s.load.fact), String(s.uslubiy.fact), String(s.ilmiy.fact), String(s.manaviy.fact)],
    [B('BAJARILISHI, foizda'), ...[s.load.pct, s.uslubiy.pct, s.ilmiy.pct, s.manaviy.pct].map((p) => B(`${h.pctStr(p)} %`))],
  ];
  E.table(doc, { widths, header, rows, fontSize: 10, minRowHeight: 20 });
}

// --- Ilova: bajarilgan ishlar ro'yxati -----------------------------------------------------------
function doneList(doc, teacher, year, loads, works, onNewPage) {
  sectionTitle(doc, 'ILOVA. OʻQUV YILI DAVOMIDA BAJARILGAN ISHLAR ROʻYXATI');
  E.para(doc, `${teacher.full_name}, ${teacher.position || ''}, ${year.name} oʻquv yili`, { size: 10.5, italic: true, align: 'center', gap: 8 });
  const L = doc.page.margins.left;
  const W = E.contentWidth(doc);
  const heading = (t) => { E.ensureSpace(doc, 50, onNewPage); doc.y += 4; E.para(doc, t, { size: 11.5, bold: true, gap: 3 }); };
  const item = (n, runs) => {
    E.ensureSpace(doc, 30, onNewPage);
    const y = doc.y;
    doc.font(E.F.R).fontSize(10.5).text(`${n}.`, L, y, { width: 20 });
    doc.y = y;
    E.rich(doc, runs, { x: L + 20, width: W - 20, size: 10.5, align: 'justify', gap: 2 });
  };

  heading('1. Oʻquv ishlari (oʻquv yuklamasining bajarilishi)');
  if (!loads.length) E.para(doc, 'Maʼlumot kiritilmagan.', { size: 10.5 });
  loads.forEach((l, i) => {
    const kinds = LOAD_TYPES.filter(([c]) => l[`${c}_h`]).map(([c, lbl]) => `${lbl.split(' (')[0].toLowerCase()} — ${h.num(l[`${c}_h`])} soat`);
    item(i + 1, [{ text: l.subject_name, bold: true },
      { text: ` (${l.display_groups}, ${l.semester === 1 ? 'kuzgi' : 'bahorgi'} semestr): ${kinds.join('; ') || 'haqiqiy soatlar kiritilmagan'}. Reja: ${h.numz(l.total_r)} soat, bajarildi: ${h.numz(l.total_h)} soat.` }]);
  });
  const titles = { uslubiy: '2. Oʻquv-uslubiy ishlar', ilmiy: '3. Ilmiy-tadqiqot ishlari', manaviy: '4. Maʼnaviy-maʼrifiy va “ustoz-shogird” ishlari' };
  for (const sec of ['uslubiy', 'ilmiy', 'manaviy']) {
    heading(titles[sec]);
    const done = works.filter((w) => w.section === sec && w.status === 'done');
    if (!done.length) { E.para(doc, 'Bajarilgan ishlar qayd etilmagan.', { size: 10.5 }); continue; }
    done.forEach((w, i) => {
      const bits = [];
      if (w.coauthors) bits.push(`hammualliflar: ${w.coauthors}`);
      if (w.source) bits.push(w.source);
      if (w.place) bits.push(w.place);
      if (w.level) bits.push(LEVELS[w.level].toLowerCase());
      if (w.indexing) bits.push(INDEXING[w.indexing]);
      if (w.volume_fact_pt) bits.push(`${h.num(w.volume_fact_pt)} b.t.`);
      if (w.mentee) bits.push(`shogird: ${w.mentee}`);
      if (w.fact_date) bits.push(h.fmtDate(w.fact_date));
      if (w.url) bits.push(w.url);
      const runs = [{ text: w.title, bold: true }, { text: ` [${w.kind_label.toLowerCase()}]` }];
      if (bits.length) runs.push({ text: `, ${bits.join(', ')}` });
      runs.push({ text: '.' });
      if (w.is_unplanned) runs.push({ text: ' (rejadan tashqari)', italic: true });
      item(i + 1, runs);
    });
  }
}

async function buildPersonalPlanPdf(teacher, year) {
  const s = await repo.getSettings();
  const plan = await get('SELECT * FROM personal_plans WHERE teacher_id = ? AND year_id = ?', teacher.id, year.id);
  const loads = await repo.loadsFor(teacher.id, year.id);
  const works = (await all('SELECT * FROM works WHERE teacher_id = ? AND year_id = ? ORDER BY plan_deadline IS NULL, plan_deadline, created_at', teacher.id, year.id))
    .map(repo.decorateWork);
  const sum = await repo.teacherYearSummary(teacher.id, year.id);
  const head = await repo.departmentHead(teacher.department_id);
  const title = `Shaxsiy ish reja — ${teacher.full_name} — ${year.name}`;

  const doc = E.createDoc({ title, author: teacher.full_name, margins: { top: 34, bottom: 34, left: 57, right: 34 } });
  titlePage(doc, teacher, year, plan, s, head);
  const land = () => doc.addPage(LAND);
  const signer = (label, name) => E.signLine(doc, label, name, { labelWidth: 380 });

  land();
  sectionTitle(doc, '1. OʻQUV ISHLARI');
  loadTable(doc, loads);
  doc.y += 4;
  E.para(doc, 'Izoh: r — reja boʻyicha, h — haqiqatda bajarilgan soatlar.', { size: 8.5, italic: true });

  land();
  sectionTitle(doc, '2. OʻQUV-USLUBIY ISHLAR');
  uslubiyTable(doc, works.filter((w) => w.section === 'uslubiy'));
  E.ensureSpace(doc, 90);
  rejaHaqiqat(doc, sum.uslubiy.plan, sum.uslubiy.fact);
  signer(s.study_dept_title, s.study_dept_name);
  doc.y += 6;
  signer(s.registrar_title, s.registrar_name);

  land();
  sectionTitle(doc, '3. ILMIY-TADQIQOT ISHLARI');
  ilmiyTable(doc, works.filter((w) => w.section === 'ilmiy'));
  E.ensureSpace(doc, 70);
  rejaHaqiqat(doc, sum.ilmiy.plan, sum.ilmiy.fact);
  signer(s.science_dept_title, s.science_dept_name);

  land();
  sectionTitle(doc, '4. MAʼNAVIY-MAʼRIFIY VA “USTOZ-SHOGIRD” ISHLARI');
  manaviyTable(doc, works.filter((w) => w.section === 'manaviy'));
  E.ensureSpace(doc, 70);
  rejaHaqiqat(doc, sum.manaviy.plan, sum.manaviy.fact);
  signer(s.spiritual_dept_title, s.spiritual_dept_name);

  land();
  sectionTitle(doc, '5. PROFESSOR-OʻQITUVCHINING OʻQUV YILI DAVOMIDA BAJARGAN ISHLARI');
  doc.y += 4;
  summaryTable(doc, sum);
  doc.y += 12;
  const concl = plan && plan.conclusion;
  E.rich(doc, [{ text: 'Kafedra yigʻilishining xulosasi: ', bold: true }, { text: concl || '' }], { gap: 4 });
  if (!concl) for (let i = 0; i < 3; i++) { doc.y += 14; E.hline(doc, { lineWidth: 0.6 }); }
  doc.y += 16;
  E.ensureSpace(doc, 120);
  signer('Professor-oʻqituvchi', teacher.short_name);
  doc.y += 4;
  signer('Kafedra mudiri', head ? h.shortName(head.full_name) : '');
  doc.y += 4;
  signer(s.study_dept_title, s.study_dept_name);
  doc.y += 4;
  signer(s.registrar_title, s.registrar_name);

  land();
  doneList(doc, teacher, year, loads, works, () => {});
  doc.y += 8;
  E.para(doc, `Hujjat kafedra elektron kutubxonasi tizimida shakllantirildi: ${h.fmtDate(h.today())}`, { size: 8, italic: true, align: 'right' });

  E.footers(doc, title, { from: 1 });
  return E.toBuffer(doc);
}

module.exports = { buildPersonalPlanPdf };
