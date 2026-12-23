'use strict';
/** O'quv yili yakuni bo'yicha o'qituvchilarning bajargan ishlari — yig'ma hisobot PDF */
const repo = require('../lib/repo');
const h = require('../lib/helpers');
const E = require('./engine');

async function buildFinalReportPdf({ year, rows, tot, department }) {
  const s = await repo.getSettings();
  const deptHead = department ? await repo.departmentHead(department.id) : null;
  const title = `Yakuniy hisobot — ${year.name}`;
  const doc = E.createDoc({ title, landscape: true, margins: { top: 30, bottom: 34, left: 28, right: 28 } });
  const W = E.contentWidth(doc);
  E.para(doc, s.institute_name, { size: 12, bold: true, align: 'center' });
  E.para(doc, department ? department.name : 'Barcha kafedralar', { size: 11.5, align: 'center', gap: 6 });
  E.para(doc, `${year.name} OʻQUV YILI YAKUNI BOʻYICHA PROFESSOR-OʻQITUVCHILARNING BAJARGAN ISHLARI TOʻGʻRISIDA YIGʻMA HISOBOT`,
    { size: 12.5, bold: true, align: 'center', gap: 8 });

  const fixed = [20, 150, 100, 36];
  const rest = (W - fixed.reduce((a, b) => a + b, 0)) / 13;
  const widths = [...fixed, ...Array(13).fill(rest)];
  const B = (text, extra = {}) => ({ text, bold: true, ...extra });
  const g = '#eeeeee';
  const header = [
    [B('№', { rowSpan: 2, fill: g }), B('F.I.Sh.', { rowSpan: 2, fill: g }), B('Lavozimi, ilmiy darajasi', { rowSpan: 2, fill: g }), B('Stavka', { rowSpan: 2, fill: g }),
      B('Oʻquv yuklama (soat)', { colSpan: 3, fill: g }), B('Oʻquv-uslubiy ishlar', { colSpan: 3, fill: g }), B('Ilmiy-tadqiqot ishlari', { colSpan: 3, fill: g }),
      B('Maʼnaviy-maʼrifiy ishlar', { colSpan: 3, fill: g }), B('Umumiy, %', { rowSpan: 2, fill: g })],
    Array(4).fill(0).flatMap(() => ['reja', 'haqiqat', '%'].map((x) => B(x, { fill: g }))),
  ];
  const body = [];
  let prev = null;
  rows.forEach(({ t, s: x }, i) => {
    if (!department && t.department_id !== prev) {
      prev = t.department_id;
      body.push([B(t.department_name || '—', { colSpan: widths.length, align: 'left', fill: '#f6f6f6' })]);
    }
    body.push([`${i + 1}.`, { text: t.full_name, align: 'left' }, { text: [t.position, t.degree].filter(Boolean).join(', '), align: 'left' }, h.num(t.rate),
      h.numz(x.load.plan), h.numz(x.load.fact), h.pctStr(x.load.pct),
      ...['uslubiy', 'ilmiy', 'manaviy'].flatMap((k) => [String(x[k].plan), String(x[k].fact), h.pctStr(x[k].pct)]),
      B(h.pctStr(x.overall))]);
  });
  const f = '#e2e2e2';
  body.push([B('JAMI', { colSpan: 4, align: 'left', fill: f }), B(h.numz(tot.load_plan), { fill: f }), B(h.numz(tot.load_fact), { fill: f }), B(h.pctStr(tot.load_pct), { fill: f }),
    ...['uslubiy', 'ilmiy', 'manaviy'].flatMap((k) => [B(String(tot[`${k}_plan`]), { fill: f }), B(String(tot[`${k}_fact`]), { fill: f }), B(h.pctStr(tot[`${k}_pct`]), { fill: f })]),
    B(h.pctStr(tot.overall), { fill: f })]);
  E.table(doc, { widths, header, rows: body, fontSize: 8.5 });
  doc.y += 6;
  E.para(doc, 'Izoh: oʻquv yuklama soatlarda; boshqa boʻlimlar rejalashtirilgan ishlar soniga nisbatan. Umumiy foiz — boʻlimlar boʻyicha bajarilish foizlarining oʻrtachasi (har biri 100% bilan cheklangan).', { size: 8.5, italic: true, gap: 16 });
  E.ensureSpace(doc, 90);
  if (department) {
    const head = deptHead;
    E.signLine(doc, 'Kafedra mudiri', head ? h.shortName(head.full_name) : '', { labelWidth: 360 });
    doc.y += 6;
  }
  E.signLine(doc, s.study_dept_title, s.study_dept_name, { labelWidth: 360 });
  doc.y += 8;
  E.para(doc, `Sana: ${h.fmtDate(h.today())}`, { size: 10 });
  E.footers(doc, title);
  return E.toBuffer(doc);
}

module.exports = { buildFinalReportPdf };
