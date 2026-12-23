'use strict';
const express = require('express');
const config = require('../config');
const { all, get, run } = require('../db');
const sec = require('../lib/security');
const telegram = require('../lib/telegram');
const { safeNotify, renderText } = require('../lib/notify');
const { wrap, safeNext, intId } = require('../middleware');

const r = express.Router();
const PER_PAGE = 30;

r.get('/bildirishnomalar', wrap(async (req, res) => {
  const page = Math.max(1, Math.min(1000, Number(req.query.page) || 1));
  const onlyUnread = req.query.f === 'unread';
  const where = `user_id = ?${onlyUnread ? ' AND read_at IS NULL' : ''}`;
  const total = (await get(`SELECT COUNT(*) AS n FROM notifications WHERE ${where}`, req.user.id)).n;
  const items = await all(`SELECT * FROM notifications WHERE ${where} ORDER BY created_at DESC, id DESC LIMIT ? OFFSET ?`,
    req.user.id, PER_PAGE, (page - 1) * PER_PAGE);
  for (const n of items) n.message = renderText(req.lang, n.text, n.vars);
  res.render('notifications/index', {
    title: req.t('Bildirishnomalar'), items, page, pages: Math.max(1, Math.ceil(total / PER_PAGE)), total, onlyUnread,
  });
}));

r.post('/bildirishnomalar/oqildi', wrap(async (req, res) => {
  await run('UPDATE notifications SET read_at = now() WHERE user_id = ? AND read_at IS NULL', req.user.id);
  res.redirect('/bildirishnomalar');
}));

r.get('/bildirishnomalar/:id(\\d+)', wrap(async (req, res) => {
  const id = intId(req.params.id);
  const n = id && await get('SELECT * FROM notifications WHERE id = ? AND user_id = ?', id, req.user.id);
  if (!n) return res.redirect('/bildirishnomalar');
  if (!n.read_at) await run('UPDATE notifications SET read_at = now() WHERE id = ?', n.id);
  res.redirect(safeNext(n.url, '/bildirishnomalar'));
}));

// --- Telegram'ni ulash (profil) -------------------------------------------------------------
const toProfile = (res) => res.redirect('/profil#telegram');

r.post('/profil/telegram/ulash', wrap(async (req, res) => {
  const st = telegram.status();
  if (!st.configured || !st.username) {
    req.flash('error', 'Telegram bot hali sozlanmagan. Administratorga murojaat qiling.');
    return toProfile(res);
  }
  const { token, expiresAt } = await telegram.createLinkToken(req.user.id);
  req.session.tgLink = { token, exp: expiresAt };
  toProfile(res);
}));

r.get('/profil/telegram.json', wrap(async (req, res) => {
  const l = await get('SELECT 1 FROM telegram_links WHERE user_id = ?', req.user.id);
  if (l && req.session.tgLink) delete req.session.tgLink;
  res.json({ linked: Boolean(l) });
}));

r.post('/profil/telegram/holat', wrap(async (req, res) => {
  const on = req.body.enabled === '1';
  await run('UPDATE telegram_links SET enabled = ? WHERE user_id = ?', on, req.user.id);
  req.flash('success', on ? 'Telegram bildirishnomalari yoqildi.' : 'Telegram bildirishnomalari to‘xtatildi.');
  toProfile(res);
}));

r.post('/profil/telegram/uzish', wrap(async (req, res) => {
  const del = await run('DELETE FROM telegram_links WHERE user_id = ?', req.user.id);
  delete req.session.tgLink;
  if (del.rowCount) await sec.log(req, 'telegram_unlink', 'Telegram uzildi');
  req.flash('info', 'Telegram hisobi uzildi.');
  toProfile(res);
}));

r.post('/profil/telegram/sinov', wrap(async (req, res) => {
  const l = await get('SELECT * FROM telegram_links WHERE user_id = ?', req.user.id);
  if (!l) return toProfile(res);
  const recent = await get("SELECT 1 FROM notifications WHERE user_id = ? AND kind = 'test' AND created_at > now() - interval '1 minute'", req.user.id);
  if (recent) {
    req.flash('error', 'Sinov xabari yaqinda yuborilgan. Bir daqiqadan so‘ng qayta urinib ko‘ring.');
    return toProfile(res);
  }
  await safeNotify(req.user.id, { kind: 'test', text: 'Sinov xabari: Telegram bildirishnomalari ishlayapti.', url: '/profil' });
  req.flash('success', 'Sinov xabari yuborildi. Bir necha soniyada Telegram’da paydo bo‘ladi.');
  toProfile(res);
}));

/** Profil sahifasi uchun Telegram bloki ma'lumotlari */
async function profileTelegram(req) {
  const st = telegram.status();
  const link = await get('SELECT * FROM telegram_links WHERE user_id = ?', req.user.id);
  let pending = null;
  const s = req.session.tgLink;
  if (!link && s && s.exp > Date.now()) pending = { url: telegram.linkUrl(s.token), minutes: Math.max(1, Math.ceil((s.exp - Date.now()) / 60000)) };
  else if (s) delete req.session.tgLink;
  return { configured: st.configured && Boolean(st.username), username: st.username, link, pending, appUrl: config.appUrl };
}

module.exports = r;
module.exports.profileTelegram = profileTelegram;
