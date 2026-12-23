'use strict';
/** Tizim bo'yicha umumiy qidiruv: ishlar, fanlar, guruhlar, o'qituvchilar — faqat foydalanuvchi ko'ra oladiganlari */
const express = require('express');
const { all } = require('../db');
const repo = require('../lib/repo');
const perms = require('../lib/perms');
const { like } = require('../lib/helpers');
const { wrap } = require('../middleware');

const r = express.Router();

r.get('/qidiruv', wrap(async (req, res) => {
  const u = req.user;
  const q = String(req.query.q || '').replace(/\s+/g, ' ').trim().slice(0, 100);
  const out = { works: [], subjects: [], groups: [], people: [] };
  if (q.length >= 2) {
    const wide = perms.isAdmin(u) || perms.isStudy(u);
    const depts = (await perms.scopedDepartments(u)).map((d) => d.id);
    const pat = like(q);
    const [works, subjects, groups, people] = await Promise.all([
      all(`SELECT w.*, t.full_name AS teacher_name, y.name AS year_name FROM works w
           JOIN users t ON t.id = w.teacher_id JOIN academic_years y ON y.id = w.year_id
           WHERE (${wide ? 'true' : 't.department_id = ANY(?::int[])'})
             AND (w.title ILIKE ? OR w.coauthors ILIKE ? OR w.source ILIKE ? OR t.full_name ILIKE ?)
           ORDER BY (w.title ILIKE ?) DESC, w.created_at DESC LIMIT 30`, ...(wide ? [] : [depts]), pat, pat, pat, pat, pat),
      all(`SELECT s.*, d.name AS department_name, (SELECT COUNT(DISTINCT x.doc_type) FROM subject_documents x WHERE x.subject_id = s.id AND x.year_id = ?) AS docs
           FROM subjects s JOIN departments d ON d.id = s.department_id
           WHERE s.department_id = ANY(?::int[]) AND (s.name ILIKE ? OR s.code ILIKE ? OR s.direction ILIKE ?) ORDER BY lower(s.name) LIMIT 20`, req.year ? req.year.id : 0, depts, pat, pat, pat),
      all(`SELECT g.* FROM study_groups g WHERE g.department_id = ANY(?::int[]) AND (g.name ILIKE ? OR g.direction ILIKE ?)
           ORDER BY g.course, g.name LIMIT 20`, depts, pat, pat),
      perms.isSupervisor(u) ? perms.visibleTeachers(u) : Promise.resolve([]),
    ]);
    out.works = works.map(repo.decorateWork);
    out.subjects = subjects;
    out.groups = groups;
    const ql = q.toLowerCase();
    out.people = people.filter((t) => `${t.full_name} ${t.username} ${t.position}`.toLowerCase().includes(ql)).slice(0, 20);
  }
  const total = out.works.length + out.subjects.length + out.groups.length + out.people.length;
  res.render('search', { q, ...out, total });
}));

module.exports = r;
