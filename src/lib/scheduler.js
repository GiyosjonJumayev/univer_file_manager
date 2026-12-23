'use strict';
/**
 * Rejalashtirilgan vazifalar: har daqiqada tekshiriladi, har bir vazifa kuniga bir marta bajariladi.
 * job_runs jadvali tufayli server qayta ishga tushsa yoki bir nechta nusxa ishlasa ham takrorlanmaydi;
 * server belgilangan vaqtda o'chiq bo'lgan bo'lsa — o'sha kuni yoqilgach bajariladi.
 */
const config = require('../config');
const { query, run, get } = require('../db');

const jobs = [];
let timer = null;

function localNow(now = new Date()) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-GB', {
    timeZone: config.timezone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).formatToParts(now).map((x) => [x.type, x.value]));
  return { date: `${p.year}-${p.month}-${p.day}`, time: `${p.hour}:${p.minute}` };
}

function define(name, at, fn) { jobs.push({ name, at, fn }); }

/** Vazifani bir marta bajaradi (run_key bo'yicha). Bajarilgan bo'lsa — null. */
async function runOnce(name, key, fn) {
  const claimed = (await query('INSERT INTO job_runs (job, run_key) VALUES ($1, $2) ON CONFLICT DO NOTHING RETURNING job', [name, key])).rows.length;
  if (!claimed) return null;
  try {
    const info = await fn();
    await run('UPDATE job_runs SET finished_at = now(), ok = true, info = ? WHERE job = ? AND run_key = ?', String(info ?? '').slice(0, 500), name, key);
    return { ok: true, info };
  } catch (e) {
    await run('UPDATE job_runs SET finished_at = now(), ok = false, info = ? WHERE job = ? AND run_key = ?', String(e.message).slice(0, 500), name, key);
    return { ok: false, error: e };
  }
}

async function tick(now = new Date()) {
  const t = localNow(now);
  for (const j of jobs) {
    if (t.time < j.at) continue;
    try {
      const r = await runOnce(j.name, t.date, j.fn);
      if (r && !r.ok) console.error(`Rejalashtirilgan vazifa xatosi (${j.name}):`, r.error.message);
    } catch (e) {
      console.error(`Rejalashtirilgan vazifa (${j.name}) ishga tushmadi:`, e.message);
    }
  }
}

const lastRun = (name) => get('SELECT * FROM job_runs WHERE job = ? ORDER BY started_at DESC LIMIT 1', name);

function start() {
  if (timer) return;
  setTimeout(() => tick().catch(() => {}), 15 * 1000).unref();
  timer = setInterval(() => tick().catch(() => {}), 60 * 1000);
  timer.unref();
}
function stop() { if (timer) clearInterval(timer); timer = null; }

/** Tizim vazifalarini ro'yxatdan o'tkazadi */
function registerDefaults() {
  if (jobs.length) return;
  const backup = require('./backup');
  const deadlines = require('./deadlines');
  const notify = require('./notify');
  if (config.backup.enabled) {
    define('backup', config.backup.time, async () => {
      try {
        const r = await backup.createBackup({ kind: 'auto' });
        return `${r.name} (${r.rows} qator, ${r.files} fayl)`;
      } catch (e) {
        await notify.safeNotify(await notify.admins(), {
          kind: 'backup_failed', text: 'Avtomatik zaxira nusxa yaratilmadi: {error}', vars: { error: e.message }, url: '/boshqaruv/zaxira',
        });
        throw e;
      }
    });
  }
  define('deadline_reminders', config.reminderTime, async () => `${await deadlines.dailyReminders()} ta eslatma`);
  define('cleanup', '03:45', async () => {
    const a = await run("DELETE FROM notifications WHERE created_at < now() - interval '180 days'");
    const b = await run("DELETE FROM telegram_outbox WHERE status <> 'pending' AND created_at < now() - interval '30 days'");
    await run('DELETE FROM telegram_link_tokens WHERE expires_at < now()');
    await run('DELETE FROM sessions WHERE expires < now()');
    await run("DELETE FROM job_runs WHERE started_at < now() - interval '90 days'");
    return `${a.rowCount} bildirishnoma, ${b.rowCount} xabar tozalandi`;
  });
}

module.exports = { start, stop, tick, runOnce, define, registerDefaults, localNow, lastRun, jobs };
