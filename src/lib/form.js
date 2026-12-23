'use strict';
/** Kichik va aniq shakl validatori: qiymatlarni tozalaydi va xatolarni yig'adi. */
class Form {
  constructor(body) {
    this.body = body || {};
    this.data = {};
    this.errors = {};
  }

  raw(name) {
    const v = this.body[name];
    return Array.isArray(v) ? v[v.length - 1] : v;
  }

  error(name, msg) {
    if (!this.errors[name]) this.errors[name] = msg;
    return this;
  }

  get ok() {
    return Object.keys(this.errors).length === 0;
  }

  str(name, { required = false, max = 255, label = 'Maydon', multiline = false } = {}) {
    let v = this.raw(name);
    v = v == null ? '' : String(v);
    v = multiline ? v.replace(/\r\n/g, '\n').trim() : v.replace(/\s+/g, ' ').trim();
    if (required && !v) this.error(name, `${label} kiritilishi shart.`);
    if (v.length > max) this.error(name, `${label} ${max} belgidan oshmasligi kerak.`);
    this.data[name] = v;
    return v;
  }

  int(name, { required = false, min = 0, max = 100000, def = null, label = 'Qiymat' } = {}) {
    const s = String(this.raw(name) ?? '').trim();
    if (s === '') {
      if (required) this.error(name, `${label} kiritilishi shart.`);
      this.data[name] = def;
      return def;
    }
    const n = Number(s);
    if (!Number.isInteger(n)) this.error(name, 'Butun son kiriting.');
    else if (n < min || n > max) this.error(name, `Qiymat ${min} va ${max} oralig‘ida bo‘lishi kerak.`);
    this.data[name] = Number.isInteger(n) ? n : def;
    return this.data[name];
  }

  dec(name, { min = 0, max = 100000, def = null } = {}) {
    const s = String(this.raw(name) ?? '').trim().replace(',', '.');
    if (s === '') { this.data[name] = def; return def; }
    const n = Number(s);
    if (!Number.isFinite(n)) this.error(name, 'Son kiriting.');
    else if (n < min || n > max) this.error(name, `Qiymat ${min} va ${max} oralig‘ida bo‘lishi kerak.`);
    this.data[name] = Number.isFinite(n) ? Math.round(n * 100) / 100 : def;
    return this.data[name];
  }

  date(name, { required = false, label = 'Sana' } = {}) {
    const s = String(this.raw(name) ?? '').trim();
    if (!s) {
      if (required) this.error(name, `${label} kiritilishi shart.`);
      this.data[name] = null;
      return null;
    }
    const ok = /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s));
    if (!ok) this.error(name, 'Sana noto‘g‘ri.');
    this.data[name] = ok ? s : null;
    return this.data[name];
  }

  bool(name) {
    const v = this.raw(name);
    this.data[name] = v === 'on' || v === '1' || v === 'true' || v === true;
    return this.data[name];
  }

  choice(name, choices, { required = true, def = '', label = 'Qiymat' } = {}) {
    const v = String(this.raw(name) ?? '').trim();
    const allowed = Array.isArray(choices) ? choices : Object.keys(choices);
    if (!v) {
      if (required) this.error(name, `${label} tanlanishi shart.`);
      this.data[name] = def;
      return def;
    }
    if (!allowed.map(String).includes(v)) this.error(name, 'Noto‘g‘ri tanlov.');
    this.data[name] = v;
    return v;
  }

  /** Bir nechta tanlov (masalan, guruhlar): faqat ruxsat etilgan id lar qoladi */
  ids(name, allowedIds) {
    let v = this.body[name];
    if (v == null) v = [];
    if (!Array.isArray(v)) v = [v];
    const set = new Set(allowedIds.map(Number));
    const out = [...new Set(v.map(Number).filter((n) => set.has(n)))];
    this.data[name] = out;
    return out;
  }

  url(name, { label = 'Havola' } = {}) {
    const v = this.str(name, { max: 500, label });
    if (v && !/^https?:\/\/[^\s<>"]+$/i.test(v)) this.error(name, 'Havola http:// yoki https:// bilan boshlanishi kerak.');
    return v;
  }

  email(name) {
    const v = this.str(name, { max: 150 });
    if (v && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v)) this.error(name, 'E-pochta manzili noto‘g‘ri.');
    return v;
  }
}

module.exports = { Form };
