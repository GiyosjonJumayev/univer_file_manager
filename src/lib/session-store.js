'use strict';
/** express-session uchun PostgreSQL seans ombori */
const session = require('express-session');
const { pool } = require('../db');

class PgSessionStore extends session.Store {
  constructor({ cleanupMinutes = 15 } = {}) {
    super();
    this.timer = setInterval(() => {
      pool.query('DELETE FROM sessions WHERE expires <= now()').catch(() => {});
    }, cleanupMinutes * 60 * 1000);
    this.timer.unref();
  }

  static expiry(sess) {
    const c = sess && sess.cookie;
    return c && c.expires ? new Date(c.expires) : new Date(Date.now() + 24 * 3600 * 1000);
  }

  get(sid, cb) {
    pool.query('SELECT sess FROM sessions WHERE sid = $1 AND expires > now()', [sid])
      .then((r) => cb(null, r.rows[0] ? r.rows[0].sess : null), cb);
  }

  set(sid, sess, cb = () => {}) {
    pool.query(`INSERT INTO sessions (sid, sess, expires) VALUES ($1, $2, $3)
                ON CONFLICT (sid) DO UPDATE SET sess = EXCLUDED.sess, expires = EXCLUDED.expires`,
    [sid, JSON.stringify(sess), PgSessionStore.expiry(sess)]).then(() => cb(null), cb);
  }

  destroy(sid, cb = () => {}) {
    pool.query('DELETE FROM sessions WHERE sid = $1', [sid]).then(() => cb(null), cb);
  }

  touch(sid, sess, cb = () => {}) {
    pool.query('UPDATE sessions SET expires = $1 WHERE sid = $2', [PgSessionStore.expiry(sess), sid]).then(() => cb(null), cb);
  }
}

module.exports = PgSessionStore;
