'use strict';
const path = require('path');
const express = require('express');
const session = require('express-session');
const helmet = require('helmet');
const config = require('./config');
const PgSessionStore = require('./lib/session-store');
const { csrfMiddleware } = require('./lib/security');
const { loadUser, locals, requireAuth, forcePasswordChange } = require('./middleware');

const app = express();
app.disable('x-powered-by');
app.set('view engine', 'ejs');
app.set('views', path.join(__dirname, 'views'));
if (config.trustProxy) app.set('trust proxy', 1);
if (config.isProd) app.set('view cache', true);

app.use(helmet({
  contentSecurityPolicy: {
    useDefaults: false,
    directives: {
      defaultSrc: ["'self'"],
      imgSrc: ["'self'", 'data:'],
      styleSrcElem: ["'self'"],
      styleSrcAttr: ["'unsafe-inline'"], // faqat style="" atributlari (progress chiziqlari kengligi)
      scriptSrc: ["'self'"],
      fontSrc: ["'self'"],
      objectSrc: ["'self'"],
      frameSrc: ["'self'"],
      frameAncestors: ["'self'"],
      baseUri: ["'self'"],
      formAction: ["'self'"],
      manifestSrc: ["'self'"],
      workerSrc: ["'none'"],
      ...(config.secureCookies ? { upgradeInsecureRequests: [] } : {}),
    },
  },
  frameguard: { action: 'sameorigin' },
  referrerPolicy: { policy: 'same-origin' },
  crossOriginEmbedderPolicy: false,
  hsts: config.secureCookies,
}));
app.use((req, res, next) => {
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=(), payment=(), usb=(), interest-cohort=()');
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
  next();
});

app.use('/static', express.static(path.join(config.ROOT, 'public'), {
  maxAge: config.isProd ? '7d' : 0, index: false, dotfiles: 'deny',
}));

app.use(express.urlencoded({ extended: true, limit: '1mb', parameterLimit: 3000 }));
app.use(session({
  name: config.cookieName,
  secret: config.sessionSecret,
  store: new PgSessionStore(),
  resave: false,
  saveUninitialized: false,
  rolling: true,
  cookie: {
    httpOnly: true, sameSite: 'lax', secure: config.secureCookies, maxAge: config.sessionHours * 3600 * 1000,
  },
}));

app.use(loadUser);
app.use(locals);
app.use(csrfMiddleware);
app.use((req, res, next) => {
  if (req.user) res.setHeader('Cache-Control', 'no-store');
  next();
});

app.use(require('./routes/auth'));
app.use(requireAuth, forcePasswordChange);
app.use(require('./routes/dashboard'));
app.use(require('./routes/search'));
app.use(require('./routes/deptdocs'));
app.use(require('./routes/notifications'));
app.use(require('./routes/deadlines'));
app.use(require('./routes/backup'));
app.use(require('./routes/admin'));
app.use(require('./routes/catalog'));
app.use(require('./routes/teachers'));
app.use(require('./routes/monitoring'));
app.use(require('./routes/myworks'));
app.use(require('./routes/plan'));
app.use(require('./routes/calendar'));
app.use(require('./routes/works'));
app.use(require('./routes/library'));
app.use(require('./routes/reports'));

app.use((req, res) => {
  res.status(404).render('errors/error', { code: 404, title: 'Sahifa topilmadi', text: 'So‘ralgan sahifa mavjud emas yoki o‘chirilgan.' });
});

// eslint-disable-next-line no-unused-vars
app.use((err, req, res, next) => {
  let status = err.status || 500;
  if (err.code === '22P02' || err.code === '22003') status = 404; // noto'g'ri raqamli identifikator
  if (status >= 500 && !config.isTest) console.error(err);
  const texts = {
    403: ['Ruxsat yo‘q', 'Bu sahifani ko‘rish yoki amalni bajarish uchun sizda huquq yetarli emas.'],
    404: ['Topilmadi', 'So‘ralgan ma’lumot mavjud emas yoki o‘chirilgan.'],
  };
  const [title, text] = texts[status] || ['Server xatosi', 'Kutilmagan xatolik yuz berdi. Iltimos, birozdan so‘ng qayta urinib ko‘ring.'];
  res.status(status);
  try {
    res.render('errors/error', { code: status, title, text });
  } catch {
    res.type('text').send(`${status} ${title}`);
  }
});

module.exports = app;
