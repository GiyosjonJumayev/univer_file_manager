'use strict';
/** Ma'lumotlar bazasidan o'qish uchun umumiy funksiyalar va hisob-kitoblar (async) */
const { all, get } = require('../db');
const { LOAD_CODES, ROMAN, KIND_LABELS } = require('../constants');
const { percent, shortName } = require('./helpers');

const getSettings = () => get('SELECT * FROM settings WHERE id = 1');
const getYear = (id) => (Number.isInteger(Number(id)) && Number(id) > 0 ? get('SELECT * FROM academic_years WHERE id = ?', Number(id)) : null);
const currentYear = () => get('SELECT * FROM academic_years ORDER BY is_current DESC, start_date DESC LIMIT 1');
const allYears = () => all('SELECT * FROM academic_years ORDER BY start_date DESC');

function decorateUser(u) {
  if (u) u.short_name = shortName(u.full_name);
  return u;
}
async function getUser(id) {
  if (!Number.isInteger(Number(id)) || Number(id) <= 0) return null;
  const u = await get(`SELECT u.*, d.name AS department_name, d.short_name AS department_short, d.faculty AS department_faculty,
                       d.dean_name AS department_dean FROM users u LEFT JOIN departments d ON d.id = u.department_id WHERE u.id = ?`, Number(id));
  return decorateUser(u);
}
const departmentHead = async (deptId) => (deptId
  ? get(`SELECT * FROM users WHERE department_id = ? AND role = 'mudir' AND status = 'active' ORDER BY id LIMIT 1`, deptId)
  : null);

// --- O'quv yuklama ------------------------------------------------------------------------
function loadTotals(l) {
  l.total_r = LOAD_CODES.reduce((s, c) => s + (Number(l[`${c}_r`]) || 0), 0);
  l.total_h = LOAD_CODES.reduce((s, c) => s + (Number(l[`${c}_h`]) || 0), 0);
  return l;
}

async function loadsFor(teacherId, yearId) {
  const loads = await all(`SELECT l.*, s.name AS subject_name FROM teaching_loads l JOIN subjects s ON s.id = l.subject_id
                     WHERE l.teacher_id = ? AND l.year_id = ? ORDER BY l.semester, lower(s.name), l.id`, teacherId, yearId);
  const groups = await all(`SELECT lg.load_id, g.* FROM load_groups lg JOIN study_groups g ON g.id = lg.group_id
                      JOIN teaching_loads l ON l.id = lg.load_id WHERE l.teacher_id = ? AND l.year_id = ? ORDER BY g.name`, teacherId, yearId);
  for (const l of loads) {
    l.groups = groups.filter((g) => g.load_id === l.id);
    l.display_groups = l.groups_label || l.groups.map((g) => g.name).join(', ');
    loadTotals(l);
  }
  return loads;
}

function semesterBlocks(loads) {
  return [1, 2].map((sem) => {
    const rows = loads.filter((l) => l.semester === sem);
    const totals = {};
    for (const c of LOAD_CODES) {
      totals[c] = { r: rows.reduce((s, l) => s + l[`${c}_r`], 0), h: rows.reduce((s, l) => s + l[`${c}_h`], 0) };
    }
    return { sem, rows, totals, total_r: rows.reduce((s, l) => s + l.total_r, 0), total_h: rows.reduce((s, l) => s + l.total_h, 0) };
  });
}

// --- Kalendar reja ---------------------------------------------------------------------------
function decoratePlan(p) {
  p.plan_total = Number(p.plan_total) || 0;
  p.fact_total = Number(p.fact_total) || 0;
  const base = p.allocated_hours || p.plan_total;
  p.progress = base ? Math.min(100, Math.round((p.fact_total * 100) / base)) : 0;
  if (p.semester_label) p.sem_label = p.semester_label;
  else {
    const n = ((p.group_course || 1) - 1) * 2 + Number(p.semester);
    p.sem_label = n > 0 && n < ROMAN.length ? `${ROMAN[n]}-semestr` : '';
  }
  return p;
}

const PLAN_SELECT = `SELECT p.*, s.name AS subject_name, g.name AS group_name, g.course AS group_course,
  g.faculty AS group_faculty, u.full_name AS teacher_name, u.department_id AS teacher_department_id,
  (SELECT COALESCE(SUM(plan_hours),0) FROM calendar_topics t WHERE t.plan_id = p.id) AS plan_total,
  (SELECT COALESCE(SUM(fact_hours),0) FROM calendar_topics t WHERE t.plan_id = p.id) AS fact_total,
  (SELECT COUNT(*) FROM calendar_topics t WHERE t.plan_id = p.id) AS topic_count
  FROM calendar_plans p JOIN subjects s ON s.id = p.subject_id JOIN study_groups g ON g.id = p.group_id
  JOIN users u ON u.id = p.teacher_id`;

async function calendarPlans(where, ...params) {
  return (await all(`${PLAN_SELECT} WHERE ${where} ORDER BY p.semester, lower(s.name), p.lesson_type, g.name`, ...params)).map(decoratePlan);
}
async function calendarPlan(id) {
  if (!Number.isInteger(Number(id))) return null;
  const p = await get(`${PLAN_SELECT} WHERE p.id = ?`, Number(id));
  return p ? decoratePlan(p) : null;
}
const topicsFor = (planId) => all('SELECT * FROM calendar_topics WHERE plan_id = ? ORDER BY ord, id', planId);

// --- Ishlar ------------------------------------------------------------------------------------
function decorateWork(w) {
  if (!w) return w;
  w.kind_label = KIND_LABELS[w.kind] || w.kind;
  w.is_done = w.status === 'done';
  w.file_ext = (w.file_name.split('.').pop() || '').toLowerCase();
  if (w.teacher_name) w.teacher_short = shortName(w.teacher_name);
  return w;
}

function workCounts(works) {
  const plan = works.filter((w) => !w.is_unplanned).length;
  const fact = works.filter((w) => w.status === 'done').length;
  return {
    plan, fact, unplanned: works.filter((w) => w.is_unplanned).length, total: works.length,
    done_planned: works.filter((w) => w.status === 'done' && !w.is_unplanned).length, pct: percent(fact, plan),
  };
}

/** Shaxsiy ish rejaning 5-bo'limi va boshqa ko'rsatkichlar */
async function teacherYearSummary(teacherId, yearId) {
  const [loads, works, cal] = await Promise.all([
    all('SELECT * FROM teaching_loads WHERE teacher_id = ? AND year_id = ?', teacherId, yearId),
    all('SELECT section, status, is_unplanned, file_path FROM works WHERE teacher_id = ? AND year_id = ?', teacherId, yearId),
    get(`SELECT COUNT(DISTINCT p.id) AS plans, COALESCE(SUM(t.plan_hours),0) AS plan_h, COALESCE(SUM(t.fact_hours),0) AS fact_h,
         COUNT(t.id) AS topics, COUNT(t.fact_date) AS topics_done
         FROM calendar_plans p LEFT JOIN calendar_topics t ON t.plan_id = p.id WHERE p.teacher_id = ? AND p.year_id = ?`, teacherId, yearId),
  ]);
  loads.forEach(loadTotals);
  const loadPlan = loads.reduce((s, l) => s + l.total_r, 0);
  const loadFact = loads.reduce((s, l) => s + l.total_h, 0);
  const data = {
    load: { plan: loadPlan, fact: loadFact, pct: percent(loadFact, loadPlan) },
    uslubiy: workCounts(works.filter((w) => w.section === 'uslubiy')),
    ilmiy: workCounts(works.filter((w) => w.section === 'ilmiy')),
    manaviy: workCounts(works.filter((w) => w.section === 'manaviy')),
    calendar: cal.plans,
    calendarHours: { plan: cal.plan_h, fact: cal.fact_h, pct: percent(cal.fact_h, cal.plan_h) },
    topics: { total: cal.topics, done: cal.topics_done },
    files: works.filter((w) => w.file_path).length,
    loadsCount: loads.length,
  };
  const parts = [data.load.pct].concat(['uslubiy', 'ilmiy', 'manaviy']
    .filter((k) => data[k].plan || data[k].fact).map((k) => data[k].pct));
  data.overall = parts.length ? Math.round((parts.reduce((s, p) => s + Math.min(p, 100), 0) / parts.length) * 10) / 10 : 0;
  return data;
}

/** Fan hujjatlari (sillabus, fan dasturi) — fanlar ro'yxati uchun */
/**
 * Fan hujjatlari xaritasi berilgan o'quv yili uchun:
 * { fanId: { sillabus: { uz: row, ru: row, en: row }, fan_dasturi: {...} } }
 */
async function subjectDocsMap(subjectIds, yearId) {
  if (!subjectIds.length || !yearId) return {};
  const rows = await all(`SELECT d.*, u.full_name AS uploader_name FROM subject_documents d LEFT JOIN users u ON u.id = d.uploaded_by
                          WHERE d.subject_id = ANY(?::int[]) AND d.year_id = ?`, subjectIds, yearId);
  const map = {};
  for (const r of rows) {
    r.file_ext = (r.file_name.split('.').pop() || '').toLowerCase();
    const m = (map[r.subject_id] = map[r.subject_id] || {});
    (m[r.doc_type] = m[r.doc_type] || {})[r.lang] = r;
  }
  return map;
}

/** Fan hujjatlarining holati: har turdan kamida bitta tilda bo'lsa — to'liq */
function docStatus(m) {
  m = m || {};
  const has = (type) => Boolean(m[type] && Object.keys(m[type]).length);
  const langs = (type) => (m[type] ? Object.keys(m[type]) : []);
  return { sillabus: has('sillabus'), fan_dasturi: has('fan_dasturi'), complete: has('sillabus') && has('fan_dasturi'),
    count: langs('sillabus').length + langs('fan_dasturi').length,
    missingLang: (lang) => !(m.sillabus && m.sillabus[lang]) || !(m.fan_dasturi && m.fan_dasturi[lang]) };
}

module.exports = {
  getSettings, getYear, currentYear, allYears, getUser, decorateUser, departmentHead, loadTotals, loadsFor,
  semesterBlocks, calendarPlans, calendarPlan, topicsFor, decorateWork, workCounts, teacherYearSummary, subjectDocsMap, docStatus,
};
