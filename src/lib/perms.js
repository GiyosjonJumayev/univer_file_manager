'use strict';
const { all } = require('../db');

const isAdmin = (u) => Boolean(u && u.role === 'admin');
const isStudy = (u) => Boolean(u && u.role === 'oquv');
const isMudir = (u) => Boolean(u && u.role === 'mudir');
const hasOwnWork = (u) => Boolean(u && (u.role === 'teacher' || u.role === 'mudir'));
const isSupervisor = (u) => Boolean(u && ['admin', 'mudir', 'oquv'].includes(u.role));
/** Fan, guruh va o'qituvchilarni qo'shish/o'zgartirish huquqi — faqat administrator va kafedra mudiri */
const isManager = (u) => Boolean(u && ['admin', 'mudir'].includes(u.role));
const sameDept = (a, b) => Boolean(a && b && a.department_id && a.department_id === b.department_id);

/** Foydalanuvchi ko'ra oladigan o'qituvchilar (shaxsiy ish rejasi yuritadiganlar) */
async function visibleTeachers(user, { departmentId } = {}) {
  let sql = `SELECT u.*, d.name AS department_name, d.short_name AS department_short FROM users u
             LEFT JOIN departments d ON d.id = u.department_id
             WHERE u.role IN ('teacher','mudir') AND u.status = 'active'`;
  const p = [];
  if (isAdmin(user) || isStudy(user)) {
    if (departmentId) { sql += ' AND u.department_id = ?'; p.push(departmentId); }
  } else if (isMudir(user) && user.department_id) {
    sql += ' AND u.department_id = ?';
    p.push(user.department_id);
  } else {
    sql += ' AND u.id = ?';
    p.push(user.id);
  }
  sql += ' ORDER BY d.name, lower(u.full_name)';
  return all(sql, ...p);
}

function canViewTeacher(user, teacher) {
  if (!user || !teacher) return false;
  if (user.id === teacher.id || isAdmin(user) || isStudy(user)) return true;
  return isMudir(user) && sameDept(user, teacher);
}

/** Ma'lumotni o'zgartirish: o'zi, o'z kafedrasining mudiri, admin */
function canManageTeacher(user, teacher) {
  if (!user || !teacher) return false;
  if (user.id === teacher.id || isAdmin(user)) return true;
  return isMudir(user) && sameDept(user, teacher);
}

/** Tasdiqlash/qaytarish: o'z kafedrasining mudiri (o'zinikidan tashqari) yoki admin */
function canReview(user, teacher) {
  if (!user || !teacher) return false;
  if (isAdmin(user)) return true;
  return isMudir(user) && sameDept(user, teacher) && user.id !== teacher.id;
}

/** Kutubxona materiali: muallif, uning rahbarlari, o'quv bo'limi va kafedradoshlar */
function canViewWork(user, work, teacher) {
  return canViewTeacher(user, teacher) || sameDept(user, teacher);
}

/** Fan/guruh katalogini o'zgartirish: admin — hammasi, mudir — faqat o'z kafedrasi */
function canManageCatalog(user, departmentId) {
  if (isAdmin(user)) return true;
  return isMudir(user) && user.department_id && user.department_id === Number(departmentId);
}

/** Fan hujjatini (sillabus, fan dasturi) ko'rish va yuklash: kafedra a'zolari, o'quv bo'limi, admin */
function canViewSubject(user, subject) {
  return isAdmin(user) || isStudy(user) || (user.department_id && user.department_id === subject.department_id);
}
function canUploadSubjectDoc(user, subject) {
  return hasOwnWork(user) && user.department_id === subject.department_id || isAdmin(user);
}

const yearEditable = (user, year) => Boolean(year) && (!year.is_closed || isAdmin(user));

class Forbidden extends Error {
  constructor(msg) { super(msg || 'Ruxsat yo‘q'); this.status = 403; }
}
class NotFound extends Error {
  constructor(msg) { super(msg || 'Topilmadi'); this.status = 404; }
}

function ensure(cond) { if (!cond) throw new Forbidden(); }
function ensureView(user, teacher) { ensure(canViewTeacher(user, teacher)); }
function ensureEdit(user, teacher, year) { ensure(canManageTeacher(user, teacher) && yearEditable(user, year)); }

/** Ko'rish uchun ruxsat etilgan kafedralar */
async function scopedDepartments(user) {
  if (isAdmin(user) || isStudy(user)) return all('SELECT * FROM departments ORDER BY name');
  if (user.department_id) return all('SELECT * FROM departments WHERE id = ?', user.department_id);
  return [];
}
/** O'zgartirish uchun ruxsat etilgan kafedralar (admin — hammasi, mudir — o'ziniki) */
async function managedDepartments(user) {
  if (isAdmin(user)) return all('SELECT * FROM departments ORDER BY name');
  if (isMudir(user) && user.department_id) return all('SELECT * FROM departments WHERE id = ?', user.department_id);
  return [];
}

module.exports = {
  isAdmin, isStudy, isMudir, hasOwnWork, isSupervisor, isManager, visibleTeachers, canViewTeacher, canManageTeacher,
  canReview, canViewWork, canManageCatalog, canViewSubject, canUploadSubjectDoc, yearEditable, ensure, ensureView, ensureEdit,
  scopedDepartments, managedDepartments, Forbidden, NotFound,
};
