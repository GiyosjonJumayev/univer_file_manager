'use strict';
/**
 * PostgreSQL ma'lumotlar qatlami (pg).
 *  - So'rovlarda "?" belgilari avtomatik ravishda $1, $2 ... ga aylantiriladi (barcha qiymatlar parametr sifatida yuboriladi).
 *  - tx(async () => {...}) ichidagi barcha so'rovlar bitta tranzaksiyada bajariladi (AsyncLocalStorage orqali).
 *  - Sxema migratsiyalari schema_migrations jadvali orqali boshqariladi.
 */
const { AsyncLocalStorage } = require('async_hooks');
const { Pool, types } = require('pg');
const config = require('./config');
const { LOAD_COLUMNS } = require('./constants');

if (config.isProd && !process.env.DATABASE_URL) {
  throw new Error("DATABASE_URL o'rnatilmagan. .env faylini tekshiring.");
}

// Turlar: int8 va numeric — Number; date — 'YYYY-MM-DD' satr; timestamptz — ISO satr
types.setTypeParser(20, (v) => Number(v));
types.setTypeParser(1700, (v) => Number(v));
types.setTypeParser(1082, (v) => v);
types.setTypeParser(1184, (v) => new Date(v).toISOString());
types.setTypeParser(1114, (v) => new Date(v + 'Z').toISOString());

const pool = new Pool({
  connectionString: config.databaseUrl,
  max: config.dbPoolSize,
  ssl: config.dbSsl ? { rejectUnauthorized: false } : undefined,
  idleTimeoutMillis: 30000,
  application_name: 'kafedra-kutubxona',
});
pool.on('error', (e) => console.error('PostgreSQL ulanish xatosi:', e.message));

const als = new AsyncLocalStorage();

/** "?" → "$n" (satr ichidagi ? lar uchun emas; bizning so'rovlarda satr ichida ? ishlatilmaydi) */
function convert(sql) {
  let i = 0;
  return sql.replace(/\?/g, () => `$${++i}`);
}

async function query(sql, params = []) {
  const client = als.getStore() || pool;
  return client.query(convert(sql), params);
}

const all = async (sql, ...p) => (await query(sql, p)).rows;
const get = async (sql, ...p) => (await query(sql, p)).rows[0];
const run = async (sql, ...p) => query(sql, p);

async function insert(table, data, { onConflict } = {}) {
  const keys = Object.keys(data);
  const sql = `INSERT INTO ${table} (${keys.join(',')}) VALUES (${keys.map(() => '?').join(',')})`
    + (onConflict ? ` ${onConflict}` : '') + ' RETURNING id';
  const r = await query(sql, keys.map((k) => data[k]));
  return r.rows[0] ? r.rows[0].id : null;
}

async function update(table, id, data) {
  const keys = Object.keys(data);
  if (!keys.length) return null;
  return query(`UPDATE ${table} SET ${keys.map((k) => `${k} = ?`).join(', ')} WHERE id = ?`, [...keys.map((k) => data[k]), id]);
}

/** Tranzaksiya: ichki so'rovlar shu ulanish orqali o'tadi; xato bo'lsa ROLLBACK */
async function tx(fn) {
  if (als.getStore()) return fn();
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const r = await als.run(client, fn);
    await client.query('COMMIT');
    return r;
  } catch (e) {
    try { await client.query('ROLLBACK'); } catch { /* ulanish uzilgan bo'lishi mumkin */ }
    throw e;
  } finally {
    client.release();
  }
}

// ------------------------------------------------------------------------------------------
// Sxema
// ------------------------------------------------------------------------------------------
const V1 = `
CREATE TABLE settings (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  ministry TEXT NOT NULL DEFAULT E'O‘ZBEKISTON RESPUBLIKASI\\nOLIY TA’LIM, FAN VA INNOVATSIYALAR VAZIRLIGI',
  institute_name TEXT NOT NULL DEFAULT 'TOSHKENT XALQARO MOLIYAVIY BOSHQARUV VA TEXNOLOGIYALAR UNIVERSITETI',
  institute_short TEXT NOT NULL DEFAULT 'TIFT',
  approver_title TEXT NOT NULL DEFAULT 'Akademik faoliyat bo‘yicha prorektor',
  approver_name TEXT NOT NULL DEFAULT '',
  agreer_title TEXT NOT NULL DEFAULT 'Ilmiy ishlar, innovatsiyalar va xalqaro hamkorlik bo‘yicha prorektor',
  agreer_name TEXT NOT NULL DEFAULT '',
  study_dept_title TEXT NOT NULL DEFAULT 'Akademik faoliyatni tashkil etish bo‘limi boshlig‘i',
  study_dept_name TEXT NOT NULL DEFAULT '',
  registrar_title TEXT NOT NULL DEFAULT 'Akademik faoliyat va registrator departamenti rahbari',
  registrar_name TEXT NOT NULL DEFAULT '',
  science_dept_title TEXT NOT NULL DEFAULT 'Ilmiy bo‘lim boshlig‘i',
  science_dept_name TEXT NOT NULL DEFAULT '',
  spiritual_dept_title TEXT NOT NULL DEFAULT 'Yoshlar masalalari va ma’naviy-ma’rifiy ishlar departamenti rahbari',
  spiritual_dept_name TEXT NOT NULL DEFAULT ''
);
INSERT INTO settings (id) VALUES (1);

CREATE TABLE departments (
  id SERIAL PRIMARY KEY,
  name TEXT NOT NULL UNIQUE,
  short_name TEXT NOT NULL DEFAULT '',
  faculty TEXT NOT NULL DEFAULT '',
  dean_name TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE academic_years (
  id SERIAL PRIMARY KEY,
  name TEXT NOT NULL UNIQUE,
  start_date DATE NOT NULL,
  end_date DATE NOT NULL,
  is_current BOOLEAN NOT NULL DEFAULT false,
  is_closed BOOLEAN NOT NULL DEFAULT false,
  closed_at TIMESTAMPTZ,
  CHECK (end_date > start_date)
);

CREATE TABLE users (
  id SERIAL PRIMARY KEY,
  username TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  full_name TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('admin','mudir','teacher','oquv')),
  department_id INTEGER REFERENCES departments(id) ON DELETE SET NULL,
  position TEXT NOT NULL DEFAULT '',
  degree TEXT NOT NULL DEFAULT '',
  rate NUMERIC(3,2) NOT NULL DEFAULT 1 CHECK (rate > 0 AND rate <= 2),
  phone TEXT NOT NULL DEFAULT '',
  email TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','pending','blocked')),
  must_change_password BOOLEAN NOT NULL DEFAULT false,
  session_version INTEGER NOT NULL DEFAULT 1,
  last_login TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX users_username_lower ON users (lower(username));
CREATE INDEX users_department ON users (department_id);

CREATE TABLE subjects (
  id SERIAL PRIMARY KEY,
  department_id INTEGER NOT NULL REFERENCES departments(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  code TEXT NOT NULL DEFAULT '',
  credits NUMERIC(4,1),
  UNIQUE (department_id, name)
);

CREATE TABLE study_groups (
  id SERIAL PRIMARY KEY,
  department_id INTEGER NOT NULL REFERENCES departments(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  faculty TEXT NOT NULL DEFAULT '',
  direction TEXT NOT NULL DEFAULT '',
  course INTEGER NOT NULL DEFAULT 1 CHECK (course BETWEEN 1 AND 6),
  student_count INTEGER NOT NULL DEFAULT 0 CHECK (student_count >= 0),
  form TEXT NOT NULL DEFAULT 'kunduzgi',
  is_active BOOLEAN NOT NULL DEFAULT true,
  UNIQUE (department_id, name)
);

-- Fan hujjatlari: sillabus va fan dasturi. Har bir fan uchun har bir turdan faqat bitta (qayta yuklab bo'lmaydi).
CREATE TABLE subject_documents (
  id SERIAL PRIMARY KEY,
  subject_id INTEGER NOT NULL REFERENCES subjects(id) ON DELETE CASCADE,
  doc_type TEXT NOT NULL CHECK (doc_type IN ('sillabus','fan_dasturi')),
  file_path TEXT NOT NULL,
  file_name TEXT NOT NULL,
  file_size INTEGER NOT NULL DEFAULT 0,
  sha256 TEXT NOT NULL DEFAULT '',
  note TEXT NOT NULL DEFAULT '',
  uploaded_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  download_count INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (subject_id, doc_type)
);

CREATE TABLE personal_plans (
  id SERIAL PRIMARY KEY,
  teacher_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  year_id INTEGER NOT NULL REFERENCES academic_years(id),
  protocol_no TEXT NOT NULL DEFAULT '',
  protocol_date DATE,
  conclusion TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','submitted','approved','returned')),
  review_comment TEXT NOT NULL DEFAULT '',
  reviewed_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  reviewed_at TIMESTAMPTZ,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (teacher_id, year_id)
);

CREATE TABLE teaching_loads (
  id SERIAL PRIMARY KEY,
  teacher_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  year_id INTEGER NOT NULL REFERENCES academic_years(id),
  semester INTEGER NOT NULL DEFAULT 1 CHECK (semester IN (1,2)),
  subject_id INTEGER NOT NULL REFERENCES subjects(id),
  groups_label TEXT NOT NULL DEFAULT '',
  course INTEGER,
  student_count INTEGER,
  academic_groups INTEGER,
  note TEXT NOT NULL DEFAULT '',
  ${LOAD_COLUMNS.map((c) => `${c} NUMERIC(7,1) NOT NULL DEFAULT 0 CHECK (${c} >= 0)`).join(',\n  ')},
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX loads_teacher_year ON teaching_loads (teacher_id, year_id);

CREATE TABLE load_groups (
  load_id INTEGER NOT NULL REFERENCES teaching_loads(id) ON DELETE CASCADE,
  group_id INTEGER NOT NULL REFERENCES study_groups(id),
  PRIMARY KEY (load_id, group_id)
);

CREATE TABLE calendar_plans (
  id SERIAL PRIMARY KEY,
  teacher_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  year_id INTEGER NOT NULL REFERENCES academic_years(id),
  semester INTEGER NOT NULL DEFAULT 1 CHECK (semester IN (1,2)),
  subject_id INTEGER NOT NULL REFERENCES subjects(id),
  group_id INTEGER NOT NULL REFERENCES study_groups(id),
  lesson_type TEXT NOT NULL DEFAULT 'maruza',
  allocated_hours INTEGER NOT NULL DEFAULT 0,
  faculty TEXT NOT NULL DEFAULT '',
  semester_label TEXT NOT NULL DEFAULT '',
  head_conclusion TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (teacher_id, year_id, semester, subject_id, group_id, lesson_type)
);

CREATE TABLE calendar_topics (
  id SERIAL PRIMARY KEY,
  plan_id INTEGER NOT NULL REFERENCES calendar_plans(id) ON DELETE CASCADE,
  ord INTEGER NOT NULL DEFAULT 1,
  title TEXT NOT NULL,
  content TEXT NOT NULL DEFAULT '',
  plan_hours INTEGER NOT NULL DEFAULT 2 CHECK (plan_hours >= 0),
  fact_hours INTEGER CHECK (fact_hours >= 0),
  fact_date DATE
);
CREATE INDEX topics_plan ON calendar_topics (plan_id, ord);

CREATE TABLE works (
  id SERIAL PRIMARY KEY,
  teacher_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  year_id INTEGER NOT NULL REFERENCES academic_years(id),
  section TEXT NOT NULL CHECK (section IN ('uslubiy','ilmiy','manaviy')),
  kind TEXT NOT NULL,
  title TEXT NOT NULL,
  coauthors TEXT NOT NULL DEFAULT '',
  description TEXT NOT NULL DEFAULT '',
  source TEXT NOT NULL DEFAULT '',
  place TEXT NOT NULL DEFAULT '',
  level TEXT NOT NULL DEFAULT '',
  indexing TEXT NOT NULL DEFAULT '',
  mentee TEXT NOT NULL DEFAULT '',
  isbn TEXT NOT NULL DEFAULT '',
  url TEXT NOT NULL DEFAULT '',
  plan_deadline DATE,
  fact_date DATE,
  volume_plan_pt NUMERIC(7,2),
  volume_plan_count INTEGER NOT NULL DEFAULT 1,
  volume_fact_pt NUMERIC(7,2),
  volume_fact_count INTEGER NOT NULL DEFAULT 0,
  is_unplanned BOOLEAN NOT NULL DEFAULT false,
  status TEXT NOT NULL DEFAULT 'planned' CHECK (status IN ('planned','progress','done')),
  file_path TEXT NOT NULL DEFAULT '',
  file_name TEXT NOT NULL DEFAULT '',
  file_size INTEGER NOT NULL DEFAULT 0,
  file_mime TEXT NOT NULL DEFAULT '',
  download_count INTEGER NOT NULL DEFAULT 0,
  review_status TEXT NOT NULL DEFAULT 'pending' CHECK (review_status IN ('pending','approved','rejected')),
  review_comment TEXT NOT NULL DEFAULT '',
  reviewed_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  reviewed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX works_section_year ON works (section, year_id);
CREATE INDEX works_teacher_year ON works (teacher_id, year_id);

CREATE TABLE activity_log (
  id BIGSERIAL PRIMARY KEY,
  user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  action TEXT NOT NULL,
  description TEXT NOT NULL,
  ip TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX log_created ON activity_log (created_at DESC);
CREATE INDEX log_user ON activity_log (user_id, created_at DESC);

CREATE TABLE sessions (
  sid TEXT PRIMARY KEY,
  sess JSONB NOT NULL,
  expires TIMESTAMPTZ NOT NULL
);
CREATE INDEX sessions_expires ON sessions (expires);
`;

/** V2: administrator bergan vaqtinchalik parollar (shifrlangan, foydalanuvchi o'z parolini qo'yguncha) */
const V2 = `
ALTER TABLE users ADD COLUMN temp_password_enc TEXT NOT NULL DEFAULT '';
ALTER TABLE users ADD COLUMN temp_password_set_at TIMESTAMPTZ;
ALTER TABLE users ADD COLUMN temp_password_set_by INTEGER REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE users ADD COLUMN password_changed_at TIMESTAMPTZ;
`;

/** V3: kirish urinishlarini cheklash bazada (server qayta ishga tushsa ham, bir nechta nusxada ham ishlaydi) */
const V3 = `
CREATE TABLE login_attempts (
  key TEXT PRIMARY KEY,
  n INTEGER NOT NULL DEFAULT 0,
  until TIMESTAMPTZ NOT NULL
);
CREATE INDEX login_attempts_until ON login_attempts (until);
CREATE INDEX log_action ON activity_log (action, created_at DESC);
`;

/**
 * V4: uch tilli interfeys va hujjatlar, fanlar uchun yo'nalish/kurs/semestr,
 * fan hujjatlari o'quv yili va til bo'yicha, kafedra hujjatlari bo'limi.
 */
const V4 = `
ALTER TABLE users ADD COLUMN lang TEXT NOT NULL DEFAULT 'uz' CHECK (lang IN ('uz','ru','en'));
ALTER TABLE works ADD COLUMN lang TEXT NOT NULL DEFAULT 'uz' CHECK (lang IN ('uz','ru','en'));

ALTER TABLE subjects ADD COLUMN direction TEXT NOT NULL DEFAULT '';
ALTER TABLE subjects ADD COLUMN course SMALLINT CHECK (course BETWEEN 1 AND 6);
ALTER TABLE subjects ADD COLUMN semester SMALLINT CHECK (semester IN (1, 2));
ALTER TABLE subjects ADD COLUMN lang TEXT NOT NULL DEFAULT 'uz' CHECK (lang IN ('uz','ru','en'));

ALTER TABLE subject_documents ADD COLUMN year_id INTEGER REFERENCES academic_years(id) ON DELETE CASCADE;
ALTER TABLE subject_documents ADD COLUMN lang TEXT NOT NULL DEFAULT 'uz' CHECK (lang IN ('uz','ru','en'));
UPDATE subject_documents SET year_id = (SELECT id FROM academic_years ORDER BY is_current DESC, start_date DESC LIMIT 1) WHERE year_id IS NULL;
DELETE FROM subject_documents WHERE year_id IS NULL;
ALTER TABLE subject_documents ALTER COLUMN year_id SET NOT NULL;
ALTER TABLE subject_documents DROP CONSTRAINT IF EXISTS subject_documents_subject_id_doc_type_key;
-- Bir martalik yuklash endi: fan + hujjat turi + o'quv yili + til
ALTER TABLE subject_documents ADD CONSTRAINT subject_documents_once UNIQUE (subject_id, doc_type, year_id, lang);
CREATE INDEX subject_documents_year ON subject_documents (year_id, subject_id);

-- Kafedra hujjatlari: har bir kafedra o'z hujjatlarini yuritadi (nizom, ish reja, bayonnomalar, hisobotlar…)
CREATE TABLE dept_documents (
  id SERIAL PRIMARY KEY,
  department_id INTEGER NOT NULL REFERENCES departments(id) ON DELETE CASCADE,
  category TEXT NOT NULL,
  title TEXT NOT NULL,
  number TEXT NOT NULL DEFAULT '',
  doc_date DATE,
  year_id INTEGER REFERENCES academic_years(id) ON DELETE SET NULL,
  semester SMALLINT CHECK (semester IN (1, 2)),
  direction TEXT NOT NULL DEFAULT '',
  note TEXT NOT NULL DEFAULT '',
  created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX dept_documents_dept ON dept_documents (department_id, year_id, category);

-- Har bir hujjatning til variantlari (o'zbek, rus, ingliz) — har biri bir martalik
CREATE TABLE dept_document_files (
  id SERIAL PRIMARY KEY,
  document_id INTEGER NOT NULL REFERENCES dept_documents(id) ON DELETE CASCADE,
  lang TEXT NOT NULL CHECK (lang IN ('uz','ru','en')),
  file_path TEXT NOT NULL,
  file_name TEXT NOT NULL,
  file_size INTEGER NOT NULL DEFAULT 0,
  sha256 TEXT NOT NULL DEFAULT '',
  uploaded_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  download_count INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (document_id, lang)
);
`;

/** V5: bildirishnomalar, Telegram bot, muddatlar, rejalashtirilgan vazifalar */
const V5 = `
CREATE TABLE notifications (
  id BIGSERIAL PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind TEXT NOT NULL,
  text TEXT NOT NULL,                       -- o'zbekcha matn (tarjima kaliti), o'quvchi tilida ko'rsatiladi
  vars JSONB NOT NULL DEFAULT '{}'::jsonb,
  url TEXT NOT NULL DEFAULT '',
  read_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX notifications_user ON notifications (user_id, created_at DESC);
CREATE INDEX notifications_unread ON notifications (user_id) WHERE read_at IS NULL;

CREATE TABLE telegram_links (
  user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  chat_id BIGINT NOT NULL UNIQUE,
  tg_username TEXT NOT NULL DEFAULT '',
  tg_name TEXT NOT NULL DEFAULT '',
  enabled BOOLEAN NOT NULL DEFAULT true,
  linked_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
-- Ulash uchun bir martalik kodlar (bazada faqat xeshi saqlanadi)
CREATE TABLE telegram_link_tokens (
  token_hash TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at TIMESTAMPTZ NOT NULL
);
-- Yuboriladigan xabarlar navbati (qayta urinishlar bilan)
CREATE TABLE telegram_outbox (
  id BIGSERIAL PRIMARY KEY,
  chat_id BIGINT NOT NULL,
  user_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
  body TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','sent','failed')),
  attempts INTEGER NOT NULL DEFAULT 0,
  next_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_error TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  sent_at TIMESTAMPTZ
);
CREATE INDEX telegram_outbox_due ON telegram_outbox (next_at) WHERE status = 'pending';

CREATE TABLE deadlines (
  id SERIAL PRIMARY KEY,
  department_id INTEGER REFERENCES departments(id) ON DELETE CASCADE,   -- NULL — barcha kafedralar uchun
  year_id INTEGER NOT NULL REFERENCES academic_years(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('sillabus','fan_dasturi','ish_reja','kalendar_reja','boshqa')),
  title TEXT NOT NULL,
  note TEXT NOT NULL DEFAULT '',
  due_date DATE NOT NULL,
  semester SMALLINT CHECK (semester IN (1, 2)),
  langs TEXT[] NOT NULL DEFAULT '{uz}',
  remind_days INTEGER[] NOT NULL DEFAULT '{7,3,1,0}',
  last_manual_remind_at TIMESTAMPTZ,
  created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX deadlines_year ON deadlines (year_id, due_date);
-- "Boshqa" turidagi muddatlar: o'qituvchi o'zi "bajarildi" deb belgilaydi
CREATE TABLE deadline_marks (
  deadline_id INTEGER NOT NULL REFERENCES deadlines(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  done_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (deadline_id, user_id)
);
-- Rejalashtirilgan vazifalar (zaxira, eslatmalar) — har biri kuniga bir marta, bir nechta nusxada ham
CREATE TABLE job_runs (
  job TEXT NOT NULL,
  run_key TEXT NOT NULL,
  started_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  finished_at TIMESTAMPTZ,
  ok BOOLEAN,
  info TEXT NOT NULL DEFAULT '',
  PRIMARY KEY (job, run_key)
);
`;

const MIGRATIONS = [V1, V2, V3, V4, V5];

let migrated = null;
/** Sxemani yangilaydi (bir nechta jarayon parallel ishga tushsa ham xavfsiz — advisory lock) */
function migrate() {
  if (!migrated) {
    migrated = (async () => {
      const client = await pool.connect();
      try {
        await client.query('SELECT pg_advisory_lock(77001)');
        await client.query('CREATE TABLE IF NOT EXISTS schema_migrations (version INTEGER PRIMARY KEY, applied_at TIMESTAMPTZ NOT NULL DEFAULT now())');
        const { rows } = await client.query('SELECT COALESCE(MAX(version), 0) AS v FROM schema_migrations');
        for (let v = Number(rows[0].v); v < MIGRATIONS.length; v++) {
          await client.query('BEGIN');
          try {
            await client.query(MIGRATIONS[v]);
            await client.query('INSERT INTO schema_migrations (version) VALUES ($1)', [v + 1]);
            await client.query('COMMIT');
          } catch (e) {
            await client.query('ROLLBACK');
            throw e;
          }
        }
      } finally {
        await client.query('SELECT pg_advisory_unlock(77001)').catch(() => {});
        client.release();
      }
    })();
  }
  return migrated;
}

module.exports = { pool, query, all, get, run, insert, update, tx, migrate, schemaVersion: MIGRATIONS.length, close: () => pool.end() };
