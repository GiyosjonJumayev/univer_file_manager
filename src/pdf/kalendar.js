'use strict';
/** Fan dasturining bajarilishining kalendar rejasi — har bir guruh uchun alohida PDF */
const repo = require('../lib/repo');
const h = require('../lib/helpers');
const E = require('./engine');

const TEACHER_ROLE = {
  maruza: 'Maʼruza oʻqituvchisi', amaliy: 'Amaliy mashgʻulot oʻqituvchisi',
  seminar: 'Seminar mashgʻulot oʻqituvchisi', lab: 'Laboratoriya mashgʻulot oʻqituvchisi',
};
const TYPE_TITLE = { maruza: 'Maʼruza', amaliy: 'Amaliy mashgʻulot', seminar: 'Seminar mashgʻulot', lab: 'Laboratoriya mashgʻuloti' };

async function buildCalendarPdf(plan) {
  const s = await repo.getSettings();
  const teacher = plan.teacher || await repo.getUser(plan.teacher_id);
  const year = plan.year || await repo.getYear(plan.year_id);
  const topics = await repo.topicsFor(plan.id);
  const head = await repo.departmentHead(teacher.department_id);
  const dept = teacher.department_id ? { faculty: teacher.department_faculty || '', dean: teacher.department_dean || '' } : { faculty: '', dean: '' };
  const title = `Kalendar reja — ${plan.subject_name} — ${plan.group_name}`;
  const doc = E.createDoc({ title, author: teacher.full_name, margins: { top: 40, bottom: 40, left: 51, right: 34 } });
  const L = doc.page.margins.left;
  const W = E.contentWidth(doc);

  // «TASDIQLAYMAN»
  const faculty = plan.faculty || plan.group_faculty || dept.faculty;
  const dean = (!plan.faculty || plan.faculty === dept.faculty) ? dept.dean : '';
  const facTxt = /fakultet/i.test(faculty) ? faculty : faculty ? `${faculty} fakulteti` : 'Fakultet';
  const rx = L + W * 0.45;
  const rw = W * 0.55;
  doc.y = 40;
  E.para(doc, '«TASDIQLAYMAN»', { size: 12, bold: true, align: 'center', x: rx, width: rw });
  E.para(doc, `${s.institute_short} ${facTxt} dekani ${dean}`.trim(), { size: 12, bold: true, align: 'center', x: rx, width: rw, gap: 14 });
  E.para(doc, '____________________', { size: 12, bold: true, align: 'center', x: rx, width: rw });
  E.para(doc, `“___” _________ ${year.start_date.slice(0, 4)} yil.`, { size: 12, bold: true, align: 'center', x: rx, width: rw, gap: 22 });

  E.para(doc, 'FAN DASTURINING BAJARILISHINING KALENDAR REJASI', { size: 12.5, bold: true, align: 'center' });
  E.para(doc, `${TYPE_TITLE[plan.lesson_type] || ''} ${year.name} oʻquv yili`, { size: 12.5, bold: true, align: 'center', gap: 6 });

  const y0 = doc.y;
  E.rich(doc, [{ text: 'Fakultet: ' }, { text: faculty || '—', bold: true }], { size: 11.5, width: W * 0.62 });
  const yAfter = doc.y;
  doc.y = y0;
  E.rich(doc, [{ text: 'Guruh: ' }, { text: plan.group_name, bold: true }], { size: 11.5, x: L + W * 0.64, width: W * 0.36 });
  doc.y = Math.max(yAfter, doc.y);
  E.rich(doc, [{ text: `Fanning nomi: ${plan.subject_name} ` }, { text: plan.sem_label ? `(${plan.sem_label})` : '', bold: true }], { size: 11.5 });
  E.para(doc, `${TEACHER_ROLE[plan.lesson_type] || 'Oʻqituvchi'}: ${teacher.full_name}`, { size: 11.5 });
  if (plan.allocated_hours) E.rich(doc, [{ text: 'Ajratilgan soat: ' }, { text: String(plan.allocated_hours), bold: true }], { size: 11.5 });
  doc.y += 10;

  const widths = [26, W - 26 - 50 - 38 - 64 - 46, 50, 38, 64, 46];
  const B = (text, extra = {}) => ({ text, bold: true, ...extra });
  const header = [
    [B('№'), B('Mavzular nomi'), B('Reja boʻyicha'), B('Amalda', { colSpan: 2 }), B('imzo', { rowSpan: 2 })],
    ['', '', B('soat'), B('soat'), B('sana')],
  ];
  let planTotal = 0;
  let factTotal = 0;
  const rows = topics.map((t) => {
    planTotal += t.plan_hours || 0;
    factTotal += t.fact_hours || 0;
    const paras = [[{ text: t.title, bold: true }]];
    if (t.content) paras.push([{ text: t.content }]);
    return [String(t.ord), { paras, align: 'justify', valign: 'top' }, String(t.plan_hours || ''), t.fact_hours != null ? String(t.fact_hours) : '',
      { text: h.fmtDate(t.fact_date), size: 9.5 }, ''];
  });
  rows.push(['', B('Jami'), B(String(planTotal)), B(factTotal ? String(factTotal) : ''), '', '']);
  E.table(doc, { widths, header, rows, fontSize: 10.5, padX: 3, padY: 3, minRowHeight: 16 });

  // Imzolar
  E.ensureSpace(doc, 150);
  doc.y += 16;
  const sy = doc.y;
  E.para(doc, 'KELISHILDI:', { size: 11.5, bold: true, width: W * 0.44 });
  E.para(doc, `Kafedra mudiri __________ ${head ? h.shortName(head.full_name) : ''}`, { size: 11.5, width: W * 0.44 });
  const ly = doc.y;
  doc.y = sy;
  E.para(doc, 'TUZUVCHI:', { size: 11.5, bold: true, align: 'center', x: L + W * 0.44, width: W * 0.56 });
  E.para(doc, `Professor-oʻqituvchi imzosi ______ ${h.shortName(teacher.full_name)}`, { size: 11.5, x: L + W * 0.44, width: W * 0.56 });
  doc.y = Math.max(ly, doc.y) + 14;
  E.para(doc, 'Kalendar rejaning bajarilishi haqida kafedra mudiri xulosasi', { size: 11.5, bold: true, gap: 4 });
  if (plan.head_conclusion) {
    E.para(doc, plan.head_conclusion, { size: 11.5, align: 'justify', gap: 10 });
  } else {
    for (let i = 0; i < 3; i++) { doc.y += 16; E.hline(doc, { lineWidth: 0.6 }); }
    doc.y += 4;
  }
  E.para(doc, '(imzo) F.I.Sh.', { size: 11, align: 'right' });

  E.footers(doc, title);
  return E.toBuffer(doc);
}

module.exports = { buildCalendarPdf };
