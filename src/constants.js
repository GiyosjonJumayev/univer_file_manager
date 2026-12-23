'use strict';

const ROLES = {
  admin: 'Administrator',
  mudir: 'Kafedra mudiri',
  teacher: 'O‘qituvchi',
  oquv: 'O‘quv bo‘limi',
};

const LOAD_TYPES = [
  ['maruza', 'Ma’ruza'],
  ['amaliy', 'Amaliy (laboratoriya, seminar)'],
  ['bmi', 'BMI va MD'],
  ['malakaviy', 'Malakaviy amaliyot'],
  ['kursishi', 'Kurs ishi va himoyasi'],
  ['baholash', 'Oraliq va yakuniy baholash, YADAK'],
  ['maslahat', 'Tadqiqotchilarga ilmiy maslahatchilik'],
  ['ochiqdars', 'Ochiq dars va master klass o‘tkazish'],
  ['malaka', 'Qayta tayyorlash va malaka oshirish'],
  ['sirtqi', 'Sirtqi bo‘lim talabalarining nazorat ishlariga taqriz yozish'],
];
const LOAD_CODES = LOAD_TYPES.map(([c]) => c);
const LOAD_COLUMNS = LOAD_CODES.flatMap((c) => [`${c}_r`, `${c}_h`]);

const SEMESTERS = { 1: 'Kuzgi semestr', 2: 'Bahorgi semestr' };

const LESSON_TYPES = { maruza: 'Ma’ruza', amaliy: 'Amaliy', seminar: 'Seminar', lab: 'Laboratoriya' };

const SECTIONS = {
  uslubiy: {
    label: 'O‘quv-uslubiy ishlar', short: 'O‘quv-uslubiy', icon: 'book',
    hint: 'Darslik, o‘quv qo‘llanma, uslubiy qo‘llanma, uslubiy ko‘rsatma va monografiyalar',
    kinds: [['darslik', 'Darslik'], ['oquv_qollanma', 'O‘quv qo‘llanma'], ['uslubiy_qollanma', 'Uslubiy qo‘llanma'],
      ['uslubiy_korsatma', 'Uslubiy ko‘rsatma'], ['monografiya', 'Monografiya']],
  },
  ilmiy: {
    label: 'Ilmiy-tadqiqot ishlari', short: 'Ilmiy-tadqiqot', icon: 'flask',
    hint: 'Maqolalar va tezislar — respublika va xalqaro nashrlar',
    kinds: [['maqola', 'Maqola'], ['tezis', 'Tezis']],
  },
  manaviy: {
    label: 'Ma’naviy-ma’rifiy ishlar', short: 'Ma’naviy-ma’rifiy', icon: 'heart',
    hint: 'Tadbirlarda ishtirok va ustoz-shogird ishlari',
    kinds: [['tadbir', 'Tadbirlarda ishtirok'], ['ustoz_shogird', 'Ustoz-shogird ishlari']],
  },
};
const KIND_LABELS = Object.fromEntries(Object.values(SECTIONS).flatMap((s) => s.kinds));

const WORK_STATUS = { planned: 'Rejada', progress: 'Jarayonda', done: 'Bajarildi' };
const REVIEW_STATUS = { pending: 'Tekshirilmoqda', approved: 'Tasdiqlangan', rejected: 'Qaytarilgan' };
const LEVELS = { otm: 'OTM miqyosida', respublika: 'Respublika', xalqaro: 'Xalqaro' };
const INDEXING = { scopus: 'Scopus', wos: 'Web of Science', oak: 'OAK ro‘yxatidagi jurnal', other: 'Boshqa xalqaro baza' };
const PLAN_STATUS = { draft: 'Qoralama', submitted: 'Yuborilgan', approved: 'Tasdiqlangan', returned: 'Qaytarilgan' };
const GROUP_FORMS = { kunduzgi: 'Kunduzgi', sirtqi: 'Sirtqi', kechki: 'Kechki', magistr: 'Magistratura' };
const POSITIONS = ['Assistent', 'O‘qituvchi', 'Katta o‘qituvchi', 'Dotsent', 'Professor', 'Kafedra mudiri'];

const SUBJECT_DOCS = { sillabus: 'Sillabus', fan_dasturi: 'Fan dasturi' };

/** Hujjat tillari (sillabus, fan dasturi, kafedra hujjatlari, nashrlar) */
const DOC_LANGS = { uz: 'O‘zbek tilida', ru: 'Rus tilida', en: 'Ingliz tilida' };
const DOC_LANG_SHORT = { uz: 'UZ', ru: 'RU', en: 'EN' };

/** Kafedra hujjatlari turkumlari */
const DEPT_DOC_CATEGORIES = {
  nizom: 'Kafedra nizomi',
  ish_reja: 'Kafedra ish rejasi',
  bayonnoma: 'Kafedra majlisi bayonnomasi',
  hisobot: 'Hisobot',
  oquv_reja: 'O‘quv reja va ishchi o‘quv reja',
  buyruq: 'Buyruq va farmoyishlar',
  akkreditatsiya: 'Akkreditatsiya hujjatlari',
  malaka: 'Malaka oshirish hujjatlari',
  amaliyot: 'Amaliyot hujjatlari',
  boshqa: 'Boshqa hujjatlar',
};

const ROMAN = ['', 'I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX', 'X', 'XI', 'XII'];

/** Faoliyat jurnalidagi amal kodlarining o'zbekcha nomlari */
const LOG_ACTIONS = {
  login: 'Kirish', logout: 'Chiqish', login_failed: 'Xato parol', login_blocked: 'Bloklangan urinish', reauth_failed: 'Tasdiqlash xatosi',
  password: 'Parol almashtirildi', password_reset: 'Parol tiklandi', credentials_view: 'Parol ko‘rildi', register: 'Ro‘yxatdan o‘tish',
  user: 'Foydalanuvchi', user_approve: 'Ariza tasdiqlandi', user_reject: 'Ariza rad etildi', user_import: 'Ommaviy import', user_login: 'Login o‘zgardi',
  department: 'Kafedra', year: 'O‘quv yili', year_close: 'Yil yakunlandi', settings: 'Sozlamalar',
  subject: 'Fan', subject_delete: 'Fan o‘chirildi', subject_doc: 'Hujjat yuklandi', subject_doc_delete: 'Hujjat o‘chirildi', dept_doc: 'Kafedra hujjati', dept_doc_file: 'Kafedra hujjati fayli', dept_doc_delete: 'Kafedra hujjati o‘chirildi',
  group: 'Guruh', group_delete: 'Guruh o‘chirildi', load: 'Yuklama', load_delete: 'Yuklama o‘chirildi',
  plan_submit: 'Ish reja yuborildi', plan_review: 'Ish reja ko‘rildi', plan_sync: 'Kalendardan to‘ldirildi',
  calendar: 'Kalendar reja', calendar_copy: 'Kalendar nusxasi', calendar_delete: 'Kalendar o‘chirildi',
  work: 'Ish', work_delete: 'Ish o‘chirildi', work_review: 'Ish tekshirildi', download: 'Yuklab olish', pdf: 'PDF', excel: 'Excel',
  deadline: 'Muddat', deadline_delete: 'Muddat o‘chirildi', deadline_remind: 'Eslatma yuborildi',
  telegram_link: 'Telegram ulandi', telegram_unlink: 'Telegram uzildi',
  backup: 'Zaxira nusxa', backup_download: 'Zaxira yuklab olindi', backup_delete: 'Zaxira o‘chirildi', backup_restore: 'Zaxiradan tiklandi',
};

/** Muddat turlari: tizim bajarilganini o'zi tekshiradi ("boshqa"dan tashqari) */
const DEADLINE_KINDS = {
  sillabus: 'Sillabus yuklash',
  fan_dasturi: 'Fan dasturi yuklash',
  ish_reja: 'Shaxsiy ish rejani yuborish',
  kalendar_reja: 'Kalendar rejalarni tuzish',
  boshqa: 'Boshqa topshiriq',
};
const REMIND_DAYS = [14, 7, 3, 1, 0];

module.exports = {
  LOG_ACTIONS,
  ROLES, LOAD_TYPES, LOAD_CODES, LOAD_COLUMNS, SEMESTERS, LESSON_TYPES, SECTIONS, KIND_LABELS, WORK_STATUS,
  REVIEW_STATUS, LEVELS, INDEXING, PLAN_STATUS, GROUP_FORMS, POSITIONS, ROMAN, SUBJECT_DOCS, DOC_LANGS, DOC_LANG_SHORT, DEPT_DOC_CATEGORIES,
  DEADLINE_KINDS, REMIND_DAYS,
};
