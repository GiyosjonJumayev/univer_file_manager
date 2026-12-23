'use strict';
const express = require('express');
const { all, get } = require('../db');
const repo = require('../lib/repo');
const perms = require('../lib/perms');
const { wrap, intId } = require('../middleware');
const { SECTIONS, KIND_LABELS } = require('../constants');

const r = express.Router();

r.get('/kutubxona', wrap(async (req, res) => {
  const u = req.user;
  const wide = perms.isAdmin(u) || perms.isStudy(u);
  let base = "w.file_path <> ''";
  const bp = [];
  if (!wide) { base += ' AND t.department_id = ?'; bp.push(u.department_id || 0); }
  const section = SECTIONS[req.query.section] ? req.query.section : '';
  const kind = KIND_LABELS[req.query.kind] ? req.query.kind : '';
  const year = intId(req.query.y) || 0;
  const author = intId(req.query.author) || 0;
  const dept = wide ? intId(req.query.dept) || 0 : 0;
  const q = String(req.query.q || '').trim().slice(0, 100);
  const lang = ['uz', 'ru', 'en'].includes(req.query.lang) ? req.query.lang : '';
  const sort = ['new', 'popular', 'title', 'author'].includes(req.query.sort) ? req.query.sort : 'new';
  let where = base;
  const p = [...bp];
  if (section) { where += ' AND w.section = ?'; p.push(section); }
  if (kind) { where += ' AND w.kind = ?'; p.push(kind); }
  if (year) { where += ' AND w.year_id = ?'; p.push(year); }
  if (author) { where += ' AND w.teacher_id = ?'; p.push(author); }
  if (dept) { where += ' AND t.department_id = ?'; p.push(dept); }
  if (lang) { where += ' AND w.lang = ?'; p.push(lang); }
  if (q) {
    where += ' AND (w.title ILIKE ? OR w.coauthors ILIKE ? OR w.description ILIKE ? OR w.source ILIKE ? OR t.full_name ILIKE ?)';
    p.push(...Array(5).fill(`%${q.replace(/[\\%_]/g, (c) => '\\' + c)}%`));
  }
  const order = { new: 'w.created_at DESC', popular: 'w.download_count DESC, w.created_at DESC', title: 'lower(w.title)', author: 'lower(t.full_name), w.created_at DESC' }[sort];
  const page = Math.min(10000, Math.max(1, intId(req.query.page) || 1));
  const per = 24;
  const from = 'FROM works w JOIN users t ON t.id = w.teacher_id JOIN academic_years y ON y.id = w.year_id';
  const total = (await get(`SELECT COUNT(*) n ${from} WHERE ${where}`, ...p)).n;
  const items = (await all(`SELECT w.*, t.full_name teacher_name, y.name year_name ${from} WHERE ${where} ORDER BY ${order}
                     LIMIT ${per} OFFSET ${(page - 1) * per}`, ...p)).map(repo.decorateWork);
  const counts = Object.fromEntries((await all(`SELECT w.section, COUNT(*) n ${from} WHERE ${base} GROUP BY w.section`, ...bp)).map((x) => [x.section, x.n]));
  res.render('library/index', {
    items, page, pages: Math.max(1, Math.ceil(total / per)), total: Object.values(counts).reduce((s, n) => s + n, 0), found: total,
    section, kind, year, author, dept, q, sort, counts, lang,
    authors: await all(`SELECT t.id, t.full_name FROM users t WHERE t.id IN (SELECT w.teacher_id ${from} WHERE ${base}) ORDER BY lower(t.full_name)`, ...bp),
    years: await repo.allYears(), departments: wide ? await all('SELECT * FROM departments ORDER BY name') : null,
  });
}));

module.exports = r;
