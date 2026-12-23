'use strict';
/**
 * Ro'yxat sahifalari uchun umumiy filtrlar: kafedra, yo'nalish, kurs, semestr, qidiruv, saralash.
 * O'quv yili — yuqori paneldagi umumiy tanlov (?year= bilan ham almashtiriladi).
 */
const { all } = require('../db');
const perms = require('./perms');
const { intId } = require('../middleware');

/** Foydalanuvchi ko'ra oladigan kafedralar va so'rovdagi tanlangan kafedra */
async function deptScope(req) {
  const departments = await perms.scopedDepartments(req.user);
  const ids = departments.map((d) => d.id);
  const chosen = intId(req.query.dept);
  const dept = chosen && ids.includes(chosen) ? chosen : 0;
  return { departments, ids: dept ? [dept] : ids, dept, many: departments.length > 1 };
}

/** Kafedra(lar)dagi ta'lim yo'nalishlari ro'yxati (fanlar va guruhlardan) */
async function directionsFor(deptIds) {
  if (!deptIds.length) return [];
  return (await all(`SELECT DISTINCT direction FROM (
      SELECT direction FROM subjects WHERE department_id = ANY(?::int[])
      UNION SELECT direction FROM study_groups WHERE department_id = ANY(?::int[])
      UNION SELECT direction FROM dept_documents WHERE department_id = ANY(?::int[])) x
    WHERE direction <> '' ORDER BY direction`, deptIds, deptIds, deptIds)).map((r) => r.direction);
}

/** Umumiy filtrlar: qidiruv, yo'nalish, kurs, semestr, til, saralash */
function common(req, { sorts = ['name'], defSort = 'name' } = {}) {
  const q = String(req.query.q || '').replace(/\s+/g, ' ').trim().slice(0, 100);
  const direction = String(req.query.dir || '').trim().slice(0, 255);
  const course = [1, 2, 3, 4, 5, 6].includes(Number(req.query.course)) ? Number(req.query.course) : 0;
  const semester = ['1', '2'].includes(String(req.query.semester)) ? Number(req.query.semester) : 0;
  const lang = ['uz', 'ru', 'en'].includes(req.query.lang) ? req.query.lang : '';
  const sort = sorts.includes(req.query.sort) ? req.query.sort : defSort;
  return { q, direction, course, semester, lang, sort };
}

/** Faol filtrlar soni (tozalash tugmasi uchun) */
const activeCount = (f) => ['q', 'direction', 'course', 'semester', 'lang', 'dept', 'status', 'category'].filter((k) => f[k]).length;

module.exports = { deptScope, directionsFor, common, activeCount };
