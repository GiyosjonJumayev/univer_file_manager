'use strict';
/**
 * Telegram bot.
 *  - Long polling (getUpdates): ochiq HTTPS manzil talab qilinmaydi, ichki tarmoqdagi serverda ham ishlaydi.
 *  - Bir nechta nusxa ishga tushsa, so'rovlarni faqat bittasi qabul qiladi (pg advisory lock);
 *    xabarlarni yuborish navbati esa hammasida xavfsiz (FOR UPDATE SKIP LOCKED).
 *  - Hisobni ulash: profil sahifasida bir martalik havola (15 daqiqa) → /start <kod>.
 */
const crypto = require('crypto');
const config = require('../config');
const i18n = require('../i18n');
const { pool, get, all, run, query, tx } = require('../db');
const { escHtml } = require('./notify');

const LOCK_ID = 77002;
const LINK_TTL_MIN = 15;
const MAX_ATTEMPTS = 6;

const state = {
  running: false, polling: false, username: config.telegram.username, error: '', lastPollAt: null, lastSentAt: null,
};
let lockClient = null;
let sendTimer = null;

const sleep = (ms) => new Promise((r) => { setTimeout(r, ms).unref(); });
const sha = (s) => crypto.createHash('sha256').update(String(s)).digest('hex');
const tr = (lang, text, vars) => i18n.translate(lang, text, vars);
const pickLang = (code) => {
  const c = String(code || '').slice(0, 2).toLowerCase();
  return ['uz', 'ru', 'en'].includes(c) ? c : 'uz';
};

class TelegramError extends Error {
  constructor(message, code, retryAfter) { super(message); this.code = code; this.retryAfter = retryAfter; }
}

/** Telegram Bot API chaqiruvi. Token xato matnlariga hech qachon qo'shilmaydi. */
async function api(method, params = {}, { timeoutMs = 15000 } = {}) {
  if (!config.telegram.token) throw new TelegramError('Bot tokeni o‘rnatilmagan', 0);
  let res;
  try {
    res = await fetch(`${config.telegram.api}/bot${config.telegram.token}/${method}`, {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(params), signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (e) {
    throw new TelegramError(e.name === 'TimeoutError' ? 'Telegram javob bermadi (vaqt tugadi)' : 'Telegram serveriga ulanib bo‘lmadi', 0);
  }
  const data = await res.json().catch(() => ({ ok: false, description: `HTTP ${res.status}` }));
  if (!data.ok) throw new TelegramError(String(data.description || 'Telegram xatosi').slice(0, 300), data.error_code || res.status, data.parameters && data.parameters.retry_after);
  return data.result;
}

const send = (chatId, text) => api('sendMessage', {
  chat_id: chatId, text: String(text).slice(0, 4000), parse_mode: 'HTML', link_preview_options: { is_disabled: true },
});

// ------------------------------------------------------------------------------------------
// Hisobni ulash
// ------------------------------------------------------------------------------------------
/** Bir martalik ulash kodi (bazada faqat xeshi). Telegram start parametri: [A-Za-z0-9_-], 64 belgigacha. */
async function createLinkToken(userId) {
  const token = crypto.randomBytes(24).toString('base64url');
  await run('DELETE FROM telegram_link_tokens WHERE user_id = ? OR expires_at < now()', userId);
  await run(`INSERT INTO telegram_link_tokens (token_hash, user_id, expires_at) VALUES (?, ?, now() + interval '${LINK_TTL_MIN} minutes')`, sha(token), userId);
  return { token, expiresAt: Date.now() + LINK_TTL_MIN * 60 * 1000 };
}

function linkUrl(token) {
  return state.username ? `https://t.me/${state.username}?start=${token}` : '';
}

async function linkAccount(token, msg) {
  const lang0 = pickLang(msg.from && msg.from.language_code);
  if (!/^[A-Za-z0-9_-]{20,64}$/.test(token)) return send(msg.chat.id, tr(lang0, 'Havola noto‘g‘ri yoki eskirgan. Tizimda Profil → Telegram bo‘limidan yangi havola oling.'));
  const row = (await query('DELETE FROM telegram_link_tokens WHERE token_hash = $1 AND expires_at > now() RETURNING user_id', [sha(token)])).rows[0];
  const user = row && await get("SELECT id, full_name, lang FROM users WHERE id = ? AND status = 'active'", row.user_id);
  if (!user) return send(msg.chat.id, tr(lang0, 'Havola noto‘g‘ri yoki eskirgan. Tizimda Profil → Telegram bo‘limidan yangi havola oling.'));
  const from = msg.from || {};
  await tx(async () => {
    await run('DELETE FROM telegram_links WHERE chat_id = ? OR user_id = ?', msg.chat.id, user.id);
    await run('INSERT INTO telegram_links (user_id, chat_id, tg_username, tg_name) VALUES (?, ?, ?, ?)',
      user.id, msg.chat.id, String(from.username || '').slice(0, 64), [from.first_name, from.last_name].filter(Boolean).join(' ').slice(0, 128));
    await run('INSERT INTO activity_log (user_id, action, description) VALUES (?, ?, ?)', user.id, 'telegram_link',
      `Telegram ulandi${from.username ? ` (@${String(from.username).slice(0, 64)})` : ''}`);
  });
  return send(msg.chat.id, '✅ ' + tr(user.lang, '{name}, hisobingiz ulandi. Endi tizim bildirishnomalari shu yerga keladi.', { name: escHtml(user.full_name) })
    + '\n\n' + helpText(user.lang));
}

function helpText(lang) {
  return [
    `/holat — ${tr(lang, 'muddatlar va vazifalarim')}`,
    `/stop — ${tr(lang, 'bildirishnomalarni o‘chirish (hisobni uzish)')}`,
    `/help — ${tr(lang, 'yordam')}`,
  ].join('\n');
}

async function statusText(link) {
  const lang = link.lang;
  const deadlines = require('./deadlines');
  const user = await get('SELECT u.*, d.name AS department_name FROM users u LEFT JOIN departments d ON d.id = u.department_id WHERE u.id = ?', link.user_id);
  const unread = (await get('SELECT COUNT(*) AS n FROM notifications WHERE user_id = ? AND read_at IS NULL', user.id)).n;
  const lines = [`👤 <b>${escHtml(user.full_name)}</b>`, tr(lang, 'O‘qilmagan bildirishnomalar: {n}', { n: unread })];
  const list = await deadlines.forUser(user, { horizonDays: 60 });
  if (list.length) {
    lines.push('', `<b>${tr(lang, 'Muddatlar')}</b>`);
    for (const x of list.slice(0, 10)) {
      const mark = x.mine.done ? '✅' : x.daysLeft < 0 ? '⚠️' : '⏳';
      lines.push(`${mark} ${escHtml(x.d.title)} — ${x.d.due_date.split('-').reverse().join('.')}${x.mine.done ? '' : ` (${deadlines.daysText(lang, x.daysLeft)})`}`);
    }
  } else {
    lines.push('', tr(lang, 'Yaqin orada muddatlar yo‘q.'));
  }
  if (config.appUrl) lines.push('', `<a href="${escHtml(config.appUrl)}/muddatlar">${tr(lang, 'Tizimda ochish')}</a>`);
  return lines.join('\n');
}

async function handleUpdate(u) {
  const m = u && u.message;
  if (!m || typeof m.text !== 'string' || !m.chat || m.chat.type !== 'private') return;
  const [rawCmd, arg = ''] = m.text.trim().split(/\s+/, 2);
  const cmd = rawCmd.split('@')[0].toLowerCase();
  const link = await get(`SELECT l.*, u.lang, u.full_name FROM telegram_links l JOIN users u ON u.id = l.user_id
                          WHERE l.chat_id = ? AND u.status = 'active'`, m.chat.id);
  const lang = link ? link.lang : pickLang(m.from && m.from.language_code);
  if (cmd === '/start' && arg) return linkAccount(arg, m);
  if (!link) {
    return send(m.chat.id, tr(lang, 'Assalomu alaykum! Bu — kafedra elektron kutubxonasi boti.') + '\n\n'
      + tr(lang, 'Hisobingizni ulash uchun tizimga kiring va Profil → Telegram bo‘limidagi «Telegram’ni ulash» tugmasini bosing.'));
  }
  if (cmd === '/stop') {
    await run('DELETE FROM telegram_links WHERE chat_id = ?', m.chat.id);
    await run('INSERT INTO activity_log (user_id, action, description) VALUES (?, ?, ?)', link.user_id, 'telegram_unlink', 'Telegram uzildi (bot orqali)');
    return send(m.chat.id, tr(lang, 'Hisob uzildi. Bildirishnomalar endi yuborilmaydi. Qayta ulash uchun tizimdagi Profil sahifasidan foydalaning.'));
  }
  if (cmd === '/holat' || cmd === '/status') return send(m.chat.id, await statusText(link));
  if (cmd === '/start') return send(m.chat.id, '✅ ' + tr(lang, 'Hisobingiz ulangan: {name}.', { name: escHtml(link.full_name) }) + '\n\n' + helpText(lang));
  return send(m.chat.id, helpText(lang));
}

// ------------------------------------------------------------------------------------------
// Xabarlar navbati
// ------------------------------------------------------------------------------------------
async function processOutbox(limit = 20) {
  const rows = (await query(`UPDATE telegram_outbox SET attempts = attempts + 1, next_at = now() + interval '2 minutes'
      WHERE id IN (SELECT id FROM telegram_outbox WHERE status = 'pending' AND next_at <= now() ORDER BY id LIMIT $1 FOR UPDATE SKIP LOCKED)
      RETURNING *`, [limit])).rows;
  for (const m of rows) {
    try {
      await send(m.chat_id, m.body);
      await run("UPDATE telegram_outbox SET status = 'sent', sent_at = now(), last_error = '' WHERE id = ?", m.id);
      state.lastSentAt = new Date();
    } catch (e) {
      const err = String(e.message).slice(0, 300);
      if (e.code === 429) {
        await run("UPDATE telegram_outbox SET attempts = attempts - 1, next_at = now() + make_interval(secs => ?), last_error = ? WHERE id = ?", Number(e.retryAfter) || 5, err, m.id);
      } else if (e.code === 403 || e.code === 400) {
        // Foydalanuvchi botni bloklagan yoki chat topilmadi — ulanishni olib tashlaymiz
        await run("UPDATE telegram_outbox SET status = 'failed', last_error = ? WHERE id = ?", err, m.id);
        if (e.code === 403) await run('DELETE FROM telegram_links WHERE chat_id = ?', m.chat_id);
      } else if (m.attempts >= MAX_ATTEMPTS) {
        await run("UPDATE telegram_outbox SET status = 'failed', last_error = ? WHERE id = ?", err, m.id);
      } else {
        await run('UPDATE telegram_outbox SET next_at = now() + make_interval(secs => ?), last_error = ? WHERE id = ?', 30 * m.attempts * m.attempts, err, m.id);
      }
    }
  }
  return rows.length;
}

// ------------------------------------------------------------------------------------------
// Ishga tushirish
// ------------------------------------------------------------------------------------------
async function pollLoop() {
  let offset = 0;
  while (state.running) {
    try {
      const updates = await api('getUpdates', { offset, timeout: 50, allowed_updates: ['message'] }, { timeoutMs: 65000 });
      state.lastPollAt = new Date();
      state.error = '';
      for (const u of updates) {
        offset = u.update_id + 1;
        try { await handleUpdate(u); } catch (e) { console.error('Telegram xabarini qayta ishlashda xato:', e.message); }
      }
    } catch (e) {
      state.error = e.message;
      if (e.code === 401 || e.code === 404) { console.error('Telegram bot tokeni noto‘g‘ri. TELEGRAM_BOT_TOKEN ni tekshiring.'); await sleep(10 * 60 * 1000); }
      else await sleep((Number(e.retryAfter) || 5) * 1000);
    }
  }
}

async function acquirePollLock() {
  while (state.running && !state.polling) {
    try {
      lockClient = await pool.connect();
      const { rows } = await lockClient.query('SELECT pg_try_advisory_lock($1) AS ok', [LOCK_ID]);
      if (rows[0].ok) { state.polling = true; break; }
      lockClient.release();
      lockClient = null;
    } catch (e) {
      if (lockClient) { lockClient.release(); lockClient = null; }
    }
    await sleep(60 * 1000); // boshqa nusxa so'rovlarni qabul qilyapti
  }
}

async function setup() {
  try {
    const me = await api('getMe');
    state.username = me.username || state.username;
    await api('deleteWebhook', { drop_pending_updates: false }).catch(() => {});
    const cmds = (lang) => [
      { command: 'holat', description: tr(lang, 'muddatlar va vazifalarim') },
      { command: 'stop', description: tr(lang, 'bildirishnomalarni o‘chirish (hisobni uzish)') },
      { command: 'help', description: tr(lang, 'yordam') },
    ];
    await api('setMyCommands', { commands: cmds('uz') }).catch(() => {});
    for (const lc of ['ru', 'en']) await api('setMyCommands', { commands: cmds(lc), language_code: lc }).catch(() => {});
    state.error = '';
    return true;
  } catch (e) {
    state.error = e.message;
    return false;
  }
}

async function start() {
  if (!config.telegram.enabled || state.running) return;
  state.running = true;
  (async () => {
    while (state.running && !await setup()) await sleep(60 * 1000);
    if (!state.running) return;
    console.log(`Telegram bot ishga tushdi: @${state.username}`);
    await acquirePollLock();
    if (state.running) pollLoop();
  })();
  const tick = async () => {
    try { while (state.running && await processOutbox() === 20); } catch (e) { state.error = e.message; }
    if (state.running) sendTimer = setTimeout(tick, 2000);
  };
  sendTimer = setTimeout(tick, 2000);
}

async function stop() {
  state.running = false;
  if (sendTimer) clearTimeout(sendTimer);
  if (lockClient) {
    await lockClient.query('SELECT pg_advisory_unlock($1)', [LOCK_ID]).catch(() => {});
    lockClient.release();
    lockClient = null;
  }
  state.polling = false;
}

async function stats() {
  const r = await get(`SELECT (SELECT COUNT(*) FROM telegram_links) AS linked,
      (SELECT COUNT(*) FROM telegram_outbox WHERE status = 'pending') AS pending,
      (SELECT COUNT(*) FROM telegram_outbox WHERE status = 'failed' AND created_at > now() - interval '7 days') AS failed,
      (SELECT COUNT(*) FROM telegram_outbox WHERE status = 'sent' AND sent_at > now() - interval '7 days') AS sent`);
  return { ...r, configured: Boolean(config.telegram.token), enabled: config.telegram.enabled, ...state };
}

const status = () => ({
  configured: Boolean(config.telegram.token), enabled: config.telegram.enabled, username: state.username, error: state.error,
  running: state.running, polling: state.polling, lastPollAt: state.lastPollAt, lastSentAt: state.lastSentAt,
});

module.exports = {
  start, stop, status, stats, createLinkToken, linkUrl, LINK_TTL_MIN, _internal: { api, handleUpdate, processOutbox, linkAccount, state, sha, all },
};
