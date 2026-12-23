'use strict';
/**
 * Bildirishnomalar: tizim ichida (qo'ng'iroqcha) va Telegram orqali.
 *  - Matn o'zbekcha kalit sifatida saqlanadi va har bir foydalanuvchiga o'z tilida ko'rsatiladi.
 *  - Telegram'ga ulangan foydalanuvchilar uchun xabar navbatga qo'yiladi (telegram_outbox), alohida jarayon yuboradi.
 */
const config = require('../config');
const i18n = require('../i18n');
const { all, run, query } = require('../db');

const KIND_ICON = {
  plan_submitted: '📝', plan_approved: '✅', plan_returned: '↩️', work_approved: '✅', work_rejected: '↩️',
  registration: '👤', deadline_new: '📌', deadline_remind: '⏰', deadline_overdue: '⚠️', backup_failed: '🛑', test: '🔔',
};

const escHtml = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

/** Matnni tarjima qilib, o'zgaruvchilarni (HTML uchun xavfsiz) qo'yadi */
function renderText(lang, text, vars = {}, { html = false } = {}) {
  const safe = {};
  for (const [k, v] of Object.entries(vars || {})) {
    let val = v == null ? '' : String(v);
    if (k.endsWith('_t')) val = i18n.translate(lang, val); // tarjima qilinadigan qiymatlar (masalan, hujjat turi)
    safe[k] = html ? escHtml(val) : val;
  }
  return i18n.translate(lang, text, safe);
}

function telegramBody(lang, { kind, text, vars, url }) {
  let body = `${KIND_ICON[kind] || '🔔'} ${renderText(lang, text, vars, { html: true })}`;
  if (url && config.appUrl) body += `\n\n<a href="${escHtml(config.appUrl + url)}">${escHtml(i18n.translate(lang, 'Tizimda ochish'))}</a>`;
  return body;
}

/**
 * Bir yoki bir nechta foydalanuvchiga bildirishnoma yuboradi.
 * @param {number[]|number} userIds
 * @param {{kind:string, text:string, vars?:object, url?:string, telegram?:boolean, inApp?:boolean}} n
 */
async function notify(userIds, n) {
  const ids = [...new Set([].concat(userIds).map(Number).filter((x) => Number.isInteger(x) && x > 0))];
  if (!ids.length) return 0;
  const vars = n.vars || {};
  const url = n.url || '';
  if (n.inApp !== false) {
    await query(`INSERT INTO notifications (user_id, kind, text, vars, url)
                 SELECT x, $1, $2, $3::jsonb, $4 FROM unnest($5::int[]) AS x`, [n.kind, n.text, JSON.stringify(vars), url, ids]);
  }
  if (n.telegram !== false) {
    const links = await all(`SELECT l.user_id, l.chat_id, u.lang FROM telegram_links l JOIN users u ON u.id = l.user_id
                             WHERE l.enabled AND u.status = 'active' AND l.user_id = ANY(?::int[])`, ids);
    for (const l of links) {
      await run('INSERT INTO telegram_outbox (chat_id, user_id, body) VALUES (?, ?, ?)', l.chat_id, l.user_id, telegramBody(l.lang, { ...n, vars, url }));
    }
  }
  return ids.length;
}

/** Kafedra mudiri(lari); mudir bo'lmasa — administratorlar */
async function deptManagers(departmentId, { includeAdmins = false } = {}) {
  const mudirs = departmentId
    ? (await all("SELECT id FROM users WHERE role = 'mudir' AND status = 'active' AND department_id = ?", departmentId)).map((x) => x.id)
    : [];
  if (mudirs.length && !includeAdmins) return mudirs;
  const admins = (await all("SELECT id FROM users WHERE role = 'admin' AND status = 'active'")).map((x) => x.id);
  return [...new Set([...mudirs, ...admins])];
}

const admins = async () => (await all("SELECT id FROM users WHERE role = 'admin' AND status = 'active'")).map((x) => x.id);

/** Xatolik asosiy amalni to'xtatmasligi uchun: bildirishnoma — ikkinchi darajali */
async function safeNotify(userIds, n) {
  try { return await notify(userIds, n); } catch (e) {
    if (!config.isTest) console.error('Bildirishnoma yuborilmadi:', e.message);
    return 0;
  }
}

module.exports = { notify, safeNotify, deptManagers, admins, renderText, telegramBody, escHtml, KIND_ICON };
