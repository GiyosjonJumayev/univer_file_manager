'use strict';
/**
 * Zaxira nusxa va tiklash.
 *  - Bitta ZIP: manifest.json + db/<jadval>.jsonl (har qator — JSON) + uploads/ (yuklangan fayllar).
 *  - pg_dump talab qilinmaydi (Windows serverda ham ishlaydi). Ma'lumotlar bitta izchil "snapshot"dan olinadi
 *    (REPEATABLE READ tranzaksiya), katta jadvallar kursor orqali bo'laklab o'qiladi.
 *  - Tiklash: avval joriy holatning zaxirasi olinadi, so'ng hammasi bitta tranzaksiyada almashtiriladi
 *    (xato bo'lsa — hech narsa o'zgarmaydi), fayllar vaqtinchalik papkaga chiqarilib, keyin almashtiriladi.
 */
const fs = require('fs');
const fsp = require('fs/promises');
const path = require('path');
const crypto = require('crypto');
const readline = require('readline');
const { once } = require('events');
const { PassThrough } = require('stream');
const { pipeline } = require('stream/promises');
const { ZipArchive } = require('archiver');
const unzipper = require('unzipper');
const config = require('../config');
const db = require('../db');

const APP = 'kafedra-kutubxona';
const FORMAT = 1;
// Vaqtinchalik ma'lumotlar zaxiraga kirmaydi
const EXCLUDE = new Set(['sessions', 'login_attempts', 'telegram_outbox', 'telegram_link_tokens', 'job_runs', 'schema_migrations']);
const NAME_RE = /^elib-\d{8}-\d{6}-(auto|manual|pre_restore|uploaded)(-\d+)?\.zip$/;
const KINDS = ['auto', 'manual', 'pre_restore', 'uploaded'];

let busy = null; // bir vaqtda faqat bitta zaxira/tiklash amali

const dir = () => config.backup.dir;
const isValidName = (n) => typeof n === 'string' && NAME_RE.test(n);
const kindOf = (n) => (NAME_RE.exec(n) || [])[1] || 'manual';

function stamp(now = new Date()) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-GB', {
    timeZone: config.timezone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
  }).formatToParts(now).map((x) => [x.type, x.value]));
  return `${p.year}${p.month}${p.day}-${p.hour}${p.minute}${p.second}`;
}

async function uniqueName(kind) {
  const base = `elib-${stamp()}-${kind}`;
  for (let i = 1; i < 100; i++) {
    const n = i === 1 ? `${base}.zip` : `${base}-${i}.zip`;
    try { await fsp.access(path.join(dir(), n)); } catch { return n; }
  }
  throw new Error('Fayl nomini tanlab bo‘lmadi');
}

/** Jadvallar tashqi kalitlar bo'yicha tartiblangan (avval "ota" jadvallar) */
async function tableOrder(client) {
  const tables = (await client.query("SELECT tablename FROM pg_tables WHERE schemaname = 'public' ORDER BY tablename")).rows
    .map((r) => r.tablename).filter((t) => !EXCLUDE.has(t));
  const deps = (await client.query(`SELECT cl.relname AS child, pl.relname AS parent FROM pg_constraint c
      JOIN pg_class cl ON cl.oid = c.conrelid JOIN pg_class pl ON pl.oid = c.confrelid JOIN pg_namespace n ON n.oid = c.connamespace
      WHERE c.contype = 'f' AND n.nspname = 'public'`)).rows;
  const selfRef = new Set(deps.filter((d) => d.child === d.parent).map((d) => d.child));
  const parents = new Map(tables.map((t) => [t, new Set()]));
  for (const d of deps) if (d.child !== d.parent && parents.has(d.child) && parents.has(d.parent)) parents.get(d.child).add(d.parent);
  const order = [];
  const seen = new Set();
  const visit = (t, stack = new Set()) => {
    if (seen.has(t)) return;
    if (stack.has(t)) throw new Error(`Jadvallar o‘rtasida aylanma bog‘liqlik: ${t}`);
    stack.add(t);
    for (const p of parents.get(t)) visit(p, stack);
    stack.delete(t);
    seen.add(t);
    order.push(t);
  };
  tables.forEach((t) => visit(t));
  return { order, selfRef };
}

async function* walk(root, rel = '') {
  let entries;
  try { entries = await fsp.readdir(path.join(root, rel), { withFileTypes: true }); } catch { return; }
  for (const e of entries) {
    const r = rel ? `${rel}/${e.name}` : e.name;
    if (e.isDirectory()) yield* walk(root, r);
    else if (e.isFile()) yield r;
  }
}

/** Zaxira nusxa yaratadi. Qaytaradi: { name, size, tables, rows, files } */
async function createBackup({ kind = 'manual', userId = null } = {}) {
  if (!KINDS.includes(kind)) throw new Error('Noto‘g‘ri zaxira turi');
  if (busy && kind !== 'pre_restore') throw new Error('Boshqa zaxira yoki tiklash amali bajarilmoqda. Birozdan so‘ng urinib ko‘ring.');
  const job = (async () => {
    await fsp.mkdir(dir(), { recursive: true, mode: 0o700 });
    const name = await uniqueName(kind);
    const tmp = path.join(dir(), `.${name}.partial`);
    const out = fs.createWriteStream(tmp, { mode: 0o600 });
    const zip = new ZipArchive({ zlib: { level: 6 } });
    const done = new Promise((resolve, reject) => { out.on('close', resolve); out.on('error', reject); zip.on('error', reject); });
    zip.pipe(out);
    const counts = {};
    let files = 0;
    let bytes = 0;
    const client = await db.pool.connect();
    try {
      await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
      const { order } = await tableOrder(client);
      for (const t of order) {
        const pt = new PassThrough();
        zip.append(pt, { name: `db/${t}.jsonl` });
        await client.query(`DECLARE elib_c NO SCROLL CURSOR FOR SELECT row_to_json(x)::text AS j FROM "${t}" x`);
        let n = 0;
        for (;;) {
          const r = await client.query('FETCH 2000 FROM elib_c');
          if (!r.rows.length) break;
          for (const row of r.rows) {
            if (!pt.write(row.j + '\n')) await once(pt, 'drain');
            n += 1;
          }
        }
        pt.end();
        await client.query('CLOSE elib_c');
        counts[t] = n;
      }
      await client.query('COMMIT');
      for await (const rel of walk(config.uploadDir)) {
        const abs = path.join(config.uploadDir, rel);
        const st = await fsp.stat(abs).catch(() => null);
        if (!st) continue;
        zip.file(abs, { name: `uploads/${rel}` });
        files += 1;
        bytes += st.size;
      }
      const manifest = {
        app: APP, format: FORMAT, schema_version: db.schemaVersion, kind, created_at: new Date().toISOString(),
        created_by: userId, tables: counts, files, file_bytes: bytes, node: process.version,
      };
      zip.append(JSON.stringify(manifest, null, 2), { name: 'manifest.json' });
      await zip.finalize();
      await done;
      await fsp.rename(tmp, path.join(dir(), name));
      const size = (await fsp.stat(path.join(dir(), name))).size;
      await prune();
      return { name, size, tables: Object.keys(counts).length, rows: Object.values(counts).reduce((a, b) => a + b, 0), files };
    } catch (e) {
      await client.query('ROLLBACK').catch(() => {});
      zip.abort();
      await fsp.rm(tmp, { force: true }).catch(() => {});
      throw e;
    } finally {
      client.release();
    }
  })();
  if (kind === 'pre_restore') return job;
  busy = job;
  try { return await job; } finally { busy = null; }
}

/** Eski avtomatik nusxalarni o'chiradi (qo'lda olinganlar saqlanadi; tiklashdan oldingilarning oxirgi 5 tasi) */
async function prune() {
  const list = await listFiles();
  const drop = [
    ...list.filter((b) => b.kind === 'auto').slice(config.backup.keep),
    ...list.filter((b) => b.kind === 'pre_restore').slice(5),
  ];
  for (const b of drop) await fsp.rm(path.join(dir(), b.name), { force: true }).catch(() => {});
  // tugallanmay qolgan vaqtinchalik fayllar (1 kundan eski)
  for (const e of await fsp.readdir(dir()).catch(() => [])) {
    if (e.endsWith('.partial') || e.startsWith('upload-')) {
      const st = await fsp.stat(path.join(dir(), e)).catch(() => null);
      if (st && Date.now() - st.mtimeMs > 86400000) await fsp.rm(path.join(dir(), e), { force: true }).catch(() => {});
    }
  }
  return drop.length;
}

async function listFiles() {
  const names = (await fsp.readdir(dir()).catch(() => [])).filter(isValidName);
  const out = [];
  for (const name of names) {
    const st = await fsp.stat(path.join(dir(), name)).catch(() => null);
    if (st) out.push({ name, kind: kindOf(name), size: st.size, mtime: st.mtime.toISOString() });
  }
  return out.sort((a, b) => (a.name < b.name ? 1 : -1));
}

const manifestCache = new Map();
async function readManifest(file) {
  const zipDir = await unzipper.Open.file(file);
  const entry = zipDir.files.find((f) => f.path === 'manifest.json');
  if (!entry) throw new Error('Bu fayl tizim zaxira nusxasi emas (manifest.json topilmadi).');
  if (entry.uncompressedSize > 1024 * 1024) throw new Error('manifest.json juda katta.');
  let m;
  try { m = JSON.parse((await entry.buffer()).toString('utf8')); } catch { throw new Error('manifest.json o‘qib bo‘lmadi.'); }
  if (m.app !== APP || m.format !== FORMAT) throw new Error('Bu fayl tizim zaxira nusxasi emas yoki formati mos emas.');
  return { m, zipDir };
}

/** Ro'yxat: fayl ma'lumotlari + manifest (kesh bilan) */
async function list() {
  const files = await listFiles();
  for (const b of files) {
    const key = `${b.name}:${b.size}:${b.mtime}`;
    if (!manifestCache.has(key)) {
      try {
        const { m } = await readManifest(path.join(dir(), b.name));
        manifestCache.set(key, { manifest: m });
      } catch (e) { manifestCache.set(key, { error: e.message }); }
    }
    Object.assign(b, manifestCache.get(key));
    if (b.manifest) {
      b.rows = Object.values(b.manifest.tables || {}).reduce((a, c) => a + c, 0);
      b.compatible = b.manifest.schema_version <= db.schemaVersion;
    }
  }
  return files;
}

function filePath(name) {
  if (!isValidName(name)) return null;
  return path.join(dir(), name);
}

/** Yuklab olingan (tashqaridan kelgan) zaxira faylini tekshirib, ro'yxatga qo'shadi */
async function importUploaded(tmpPath) {
  try {
    const fd = await fsp.open(tmpPath, 'r');
    const buf = Buffer.alloc(4);
    await fd.read(buf, 0, 4, 0);
    await fd.close();
    if (buf.readUInt32LE(0) !== 0x04034b50) throw new Error('Fayl ZIP arxiv emas.');
    const { m } = await readManifest(tmpPath);
    if (m.schema_version > db.schemaVersion) throw new Error('Bu zaxira tizimning yangiroq versiyasida yaratilgan. Avval tizimni yangilang.');
    const name = await uniqueName('uploaded');
    await fsp.rename(tmpPath, path.join(dir(), name));
    await fsp.chmod(path.join(dir(), name), 0o600).catch(() => {});
    return name;
  } catch (e) {
    await fsp.rm(tmpPath, { force: true }).catch(() => {});
    throw e;
  }
}

/** Zip ichidagi yo'l xavfsizmi (papkadan tashqariga chiqmaydi) */
function safeRel(p) {
  if (!p.startsWith('uploads/')) return null;
  const rel = p.slice('uploads/'.length);
  if (!rel || rel.endsWith('/') || rel.includes('\\') || rel.includes('\0')) return null;
  const parts = rel.split('/');
  if (parts.some((x) => !x || x === '.' || x === '..')) return null;
  return rel;
}

async function insertBatch(client, table, cols, rows) {
  if (!rows.length) return;
  const list = cols.map((c) => `"${c}"`).join(', ');
  await client.query(`INSERT INTO "${table}" (${list}) SELECT ${list} FROM json_populate_recordset(NULL::"${table}", $1::json)`, [`[${rows.join(',')}]`]);
}

/** Zaxiradan tiklash. Qaytaradi: { preRestore, tables, rows, files } */
async function restore(name, { userId = null } = {}) {
  const file = filePath(name);
  if (!file) throw new Error('Noto‘g‘ri fayl nomi.');
  await fsp.access(file).catch(() => { throw new Error('Zaxira fayli topilmadi.'); });
  if (busy) throw new Error('Boshqa zaxira yoki tiklash amali bajarilmoqda. Birozdan so‘ng urinib ko‘ring.');
  const job = (async () => {
    const { m, zipDir } = await readManifest(file);
    if (m.schema_version > db.schemaVersion) throw new Error('Bu zaxira tizimning yangiroq versiyasida yaratilgan. Avval tizimni yangilang.');

    // 1) Joriy holatning zaxirasi — xato tiklash bo'lsa ham qaytish mumkin bo'lsin
    const pre = await createBackup({ kind: 'pre_restore', userId });

    // 2) Fayllarni vaqtinchalik papkaga chiqarish
    const stage = `${config.uploadDir.replace(/[\\/]+$/, '')}.restore-${Date.now()}`;
    await fsp.mkdir(stage, { recursive: true });
    let files = 0;
    try {
      for (const e of zipDir.files) {
        if (e.type !== 'File' || !e.path.startsWith('uploads/')) continue;
        const rel = safeRel(e.path);
        if (!rel) throw new Error(`Arxivda xavfli fayl yo‘li: ${e.path.slice(0, 100)}`);
        const dest = path.join(stage, ...rel.split('/'));
        if (!dest.startsWith(stage + path.sep)) throw new Error('Arxivda xavfli fayl yo‘li.');
        await fsp.mkdir(path.dirname(dest), { recursive: true });
        await pipeline(e.stream(), fs.createWriteStream(dest, { mode: 0o640 }));
        files += 1;
      }

      // 3) Ma'lumotlar bazasi — bitta tranzaksiyada
      const client = await db.pool.connect();
      let rows = 0;
      let tables = 0;
      try {
        await client.query('BEGIN');
        const { order, selfRef } = await tableOrder(client);
        await client.query(`TRUNCATE ${order.map((t) => `"${t}"`).join(', ')} RESTART IDENTITY CASCADE`);
        const entries = new Map(zipDir.files.filter((f) => /^db\/[a-z0-9_]+\.jsonl$/.test(f.path)).map((f) => [f.path.slice(3, -6), f]));
        for (const t of order) {
          const entry = entries.get(t);
          if (!entry) continue;
          const cols = new Set((await client.query(`SELECT column_name FROM information_schema.columns WHERE table_schema = 'public' AND table_name = $1`, [t])).rows.map((r) => r.column_name));
          let use = null;
          let batch = [];
          const limit = selfRef.has(t) ? Infinity : 500; // o'ziga havola qiluvchi jadval — bitta so'rovda
          const rl = readline.createInterface({ input: entry.stream(), crlfDelay: Infinity });
          for await (const line of rl) {
            if (!line) continue;
            if (!use) use = Object.keys(JSON.parse(line)).filter((c) => cols.has(c));
            batch.push(line);
            rows += 1;
            if (batch.length >= limit) { await insertBatch(client, t, use, batch); batch = []; }
          }
          if (batch.length) await insertBatch(client, t, use, batch);
          tables += 1;
        }
        // Avtomatik raqamlagichlarni (SERIAL) moslash
        const seqs = (await client.query(`SELECT table_name, column_name, pg_get_serial_sequence(format('%I', table_name), column_name) AS seq
            FROM information_schema.columns WHERE table_schema = 'public' AND column_default LIKE 'nextval(%'`)).rows;
        for (const s of seqs) {
          if (!s.seq) continue;
          await client.query(`SELECT setval($1, COALESCE((SELECT MAX("${s.column_name}") FROM "${s.table_name}"), 0) + 1, false)`, [s.seq]);
        }
        await client.query('DELETE FROM sessions');
        await client.query('INSERT INTO activity_log (user_id, action, description) VALUES ($1, $2, $3)',
          [null, 'backup_restore', `Zaxiradan tiklandi: ${name} (oldingi holat: ${pre.name})`]);
        await client.query('COMMIT');
      } catch (e) {
        await client.query('ROLLBACK').catch(() => {});
        throw e;
      } finally {
        client.release();
      }

      // 4) Fayllar papkasini almashtirish
      await swapDir(stage, config.uploadDir);
      return { preRestore: pre.name, tables, rows, files, schemaVersion: m.schema_version };
    } catch (e) {
      await fsp.rm(stage, { recursive: true, force: true }).catch(() => {});
      throw e;
    }
  })();
  busy = job;
  try { return await job; } finally { busy = null; }
}

async function swapDir(stage, target) {
  const old = `${target.replace(/[\\/]+$/, '')}.old-${Date.now()}`;
  try {
    await fsp.rename(target, old).catch((e) => { if (e.code !== 'ENOENT') throw e; });
    await fsp.rename(stage, target);
    await fsp.rm(old, { recursive: true, force: true }).catch(() => {});
  } catch {
    // Papka alohida disk (mount) bo'lsa — ichidagilarni almashtiramiz
    await fsp.mkdir(target, { recursive: true });
    for (const e of await fsp.readdir(target)) await fsp.rm(path.join(target, e), { recursive: true, force: true });
    await fsp.cp(stage, target, { recursive: true });
    await fsp.rm(stage, { recursive: true, force: true }).catch(() => {});
  }
}

async function remove(name) {
  const file = filePath(name);
  if (!file) return false;
  await fsp.rm(file, { force: true });
  return true;
}

async function diskInfo() {
  try {
    await fsp.mkdir(dir(), { recursive: true, mode: 0o700 });
    const s = await fsp.statfs(dir());
    return { free: s.bavail * s.bsize, total: s.blocks * s.bsize };
  } catch { return null; }
}

const sha256File = (file) => new Promise((resolve, reject) => {
  const h = crypto.createHash('sha256');
  fs.createReadStream(file).on('data', (d) => h.update(d)).on('end', () => resolve(h.digest('hex'))).on('error', reject);
});

module.exports = {
  createBackup, restore, list, listFiles, prune, remove, filePath, importUploaded, isValidName, diskInfo, readManifest, sha256File,
  isBusy: () => Boolean(busy), EXCLUDE, _internal: { safeRel, tableOrder },
};
