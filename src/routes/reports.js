'use strict';
const express = require('express');
const ExcelJS = require('exceljs');
const { all, get } = require('../db');
const repo = require('../lib/repo');
const perms = require('../lib/perms');
const sec = require('../lib/security');
const h = require('../lib/helpers');
const { requireRole, wrap, intId } = require('../middleware');

const r = express.Router();
const allowed = requireRole('admin', 'mudir', 'oquv');

async function collect(req) {
  const year = req.year;
  if (!year) throw new perms.NotFound();
  const wide = perms.isAdmin(req.user) || perms.isStudy(req.user);
  const dept = wide ? intId(req.query.dept) || 0 : 0;
  const teachers = await perms.visibleTeachers(req.user, { departmentId: dept });
  const plans = Object.fromEntries((await all('SELECT * FROM personal_plans WHERE year_id = ?', year.id)).map((p) => [p.teacher_id, p]));
  const rows = [];
  for (const t of teachers) rows.push({ t: repo.decorateUser(t), s: await repo.teacherYearSummary(t.id, year.id), plan: plans[t.id] });
  const tot = { load_plan: 0, load_fact: 0 };
  for (const x of rows) { tot.load_plan += x.s.load.plan; tot.load_fact += x.s.load.fact; }
  tot.load_pct = h.percent(tot.load_fact, tot.load_plan);
  for (const k of ['uslubiy', 'ilmiy', 'manaviy']) {
    tot[`${k}_plan`] = rows.reduce((s, x) => s + x.s[k].plan, 0);
    tot[`${k}_fact`] = rows.reduce((s, x) => s + x.s[k].fact, 0);
    tot[`${k}_pct`] = h.percent(tot[`${k}_fact`], tot[`${k}_plan`]);
  }
  tot.overall = rows.length ? Math.round((rows.reduce((s, x) => s + x.s.overall, 0) / rows.length) * 10) / 10 : 0;
  let department = null;
  if (dept) department = await get('SELECT * FROM departments WHERE id = ?', dept);
  else if (perms.isMudir(req.user)) department = await get('SELECT * FROM departments WHERE id = ?', req.user.department_id);
  return { year, rows, tot, department, dept, wide };
}

r.get('/hisobot', allowed, wrap(async (req, res) => {
  const c = await collect(req);
  res.render('reports/final', { ...c, departments: c.wide ? await all('SELECT * FROM departments ORDER BY name') : null });
}));

r.get('/hisobot/pdf', allowed, wrap(async (req, res) => {
  const c = await collect(req);
  const { buildFinalReportPdf } = require('../pdf/yakuniy');
  const buf = await buildFinalReportPdf(c);
  await sec.log(req, 'pdf', `Yakuniy hisobot PDF (${c.year.name})`);
  res.type('application/pdf');
  res.setHeader('Content-Disposition', `attachment; filename="Yakuniy_hisobot_${c.year.name}.pdf"`);
  res.send(buf);
}));

r.get('/hisobot/excel', allowed, wrap(async (req, res) => {
  const { year, rows, tot, department } = await collect(req);
  const wb = new ExcelJS.Workbook();
  wb.creator = 'Kafedra elektron kutubxonasi';
  const ws = wb.addWorksheet('Yakuniy hisobot', { views: [{ state: 'frozen', xSplit: 2, ySplit: 4 }] });
  const title = `${department ? department.name + '. ' : ''}${year.name} o‘quv yili — professor-o‘qituvchilarning bajargan ishlari bo‘yicha yakuniy hisobot`;
  ws.mergeCells('A1:R1');
  ws.getCell('A1').value = title;
  ws.getCell('A1').font = { bold: true, size: 13 };
  ws.getCell('A1').alignment = { horizontal: 'center', vertical: 'middle', wrapText: true };
  ws.getRow(1).height = 32;
  const groups = [['№', 1], ['F.I.Sh.', 1], ['Kafedra', 1], ['Lavozimi', 1], ['Stavka', 1], ['O‘quv yuklama (soat)', 3],
    ['O‘quv-uslubiy ishlar', 3], ['Ilmiy-tadqiqot ishlari', 3], ['Ma’naviy-ma’rifiy ishlar', 3], ['Umumiy bajarilish, %', 1]];
  let col = 1;
  for (const [label, span] of groups) {
    ws.getCell(3, col).value = label;
    if (span > 1) {
      ws.mergeCells(3, col, 3, col + span - 1);
      ['Reja', 'Haqiqat', '%'].forEach((s, i) => { ws.getCell(4, col + i).value = s; });
    } else ws.mergeCells(3, col, 4, col);
    col += span;
  }
  const border = { top: { style: 'thin', color: { argb: 'FF999999' } }, left: { style: 'thin', color: { argb: 'FF999999' } },
    bottom: { style: 'thin', color: { argb: 'FF999999' } }, right: { style: 'thin', color: { argb: 'FF999999' } } };
  for (const rr of [3, 4]) {
    for (let c = 1; c < col; c++) {
      const cell = ws.getCell(rr, c);
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF10294D' } };
      cell.font = { bold: true, color: { argb: 'FFFFFFFF' } };
      cell.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true };
      cell.border = border;
    }
  }
  let rn = 5;
  rows.forEach(({ t, s }, i) => {
    const vals = [i + 1, t.full_name, t.department_short || t.department_name || '', t.position, Number(t.rate),
      s.load.plan, s.load.fact, s.load.pct];
    for (const k of ['uslubiy', 'ilmiy', 'manaviy']) vals.push(s[k].plan, s[k].fact, s[k].pct);
    vals.push(s.overall);
    vals.forEach((v, c) => {
      const cell = ws.getCell(rn, c + 1);
      cell.value = v;
      cell.border = border;
      if (![2, 3, 4].includes(c + 1)) cell.alignment = { horizontal: 'center' };
    });
    rn++;
  });
  const totals = ['', 'JAMI', '', '', '', tot.load_plan, tot.load_fact, tot.load_pct];
  for (const k of ['uslubiy', 'ilmiy', 'manaviy']) totals.push(tot[`${k}_plan`], tot[`${k}_fact`], tot[`${k}_pct`]);
  totals.push(tot.overall);
  totals.forEach((v, c) => {
    const cell = ws.getCell(rn, c + 1);
    cell.value = v;
    cell.font = { bold: true };
    cell.border = border;
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE8EEF5' } };
    if (c > 1) cell.alignment = { horizontal: 'center' };
  });
  [5, 34, 18, 18, 8, ...Array(12).fill(10), 12].forEach((w, i) => { ws.getColumn(i + 1).width = w; });
  const buf = await wb.xlsx.writeBuffer();
  await sec.log(req, 'excel', `Yakuniy hisobot Excel (${year.name})`);
  res.type('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader('Content-Disposition', `attachment; filename="Yakuniy_hisobot_${year.name}.xlsx"`);
  res.send(Buffer.from(buf));
}));

module.exports = r;
