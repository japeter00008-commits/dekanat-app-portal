require('dotenv').config();
const path = require('path');
const express = require('express');
const session = require('express-session');
const { engine } = require('express-handlebars');

const { helpers } = require('./helpers/hbs');
const { requireLogin } = require('./middleware/auth');
const { csrf } = require('./middleware/csrf');
const Users = require('./queries/users');
const Qabul = require('./queries/qabul');
const Murojaat = require('./queries/murojaat');
const Notif = require('./queries/bildirish');

const app = express();

// --- .hbs sozlamalari ---
app.engine(
  'hbs',
  engine({
    extname: '.hbs',
    defaultLayout: 'main',
    layoutsDir: path.join(__dirname, 'views', 'layouts'),
    partialsDir: path.join(__dirname, 'views', 'partials'),
    helpers,
  })
);
app.set('view engine', 'hbs');
app.set('views', path.join(__dirname, 'views'));

app.disable('x-powered-by');
app.use((req, res, next) => {
  res.set({
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    'Referrer-Policy': 'same-origin',
  });
  next();
});

app.use(express.urlencoded({ extended: false }));
app.use(
  session({
    secret: process.env.SESSION_SECRET || 'dev-secret',
    resave: false,
    saveUninitialized: false,
    cookie: { httpOnly: true, sameSite: 'lax', secure: process.env.COOKIE_SECURE === 'true', maxAge: 1000 * 60 * 60 * 8 },
  })
);

// Barcha POST so'rovlar CSRF tokeni bilan tekshiriladi (formada {{> csrf}})
app.use(csrf);

// Har bir so'rovda sessiyani bazadagi holat bilan solishtiramiz: bloklangan foydalanuvchi darhol
// chiqarib yuboriladi, roli o'zgargan bo'lsa yangi rol bilan ishlaydi. Shundan keyin har bir .hbs
// ichida {{me}}, rol bayroqlari va o'qilmagan bildirishnomalar soni mavjud bo'ladi.
const XODIM_ROLES = ['teacher', 'dekanat', 'tyutor', 'xodim'];
app.use(async (req, res, next) => {
  try {
    let me = req.session.user || null;
    if (me) {
      const fresh = await Users.sessionInfo(me.id);
      if (!fresh || !fresh.status) {
        return req.session.destroy(() => res.redirect('/login'));
      }
      if (fresh.role !== me.role || fresh.ism !== me.ism || fresh.familiya !== me.familiya) {
        me = req.session.user = { id: fresh.id, ism: fresh.ism, familiya: fresh.familiya, role: fresh.role };
      }
    }
    res.locals.me = me;
    res.locals.isAdmin = !!me && me.role === 'admin';
    res.locals.isStudent = !!me && me.role === 'student';
    res.locals.isXodim = !!me && XODIM_ROLES.includes(me.role);
    res.locals.unread = 0;
    if (me) {
      try {
        res.locals.unread = await Notif.unreadCount(me.id);
      } catch (err) {
        console.error('Bildirishnomalar soni olinmadi:', err.message);
      }
    }
    next();
  } catch (err) {
    next(err);
  }
});

app.use(require('./routes/auth'));

app.get('/', requireLogin, async (req, res, next) => {
  try {
    const me = req.session.user;
    const murojaatFilter =
      me.role === 'student' ? { studentId: me.id } : XODIM_ROLES.includes(me.role) ? { xodimUserId: me.id } : null;
    const [soni, jadval, profil, xodimlar, murojaatSoni] = await Promise.all([
      Users.countByRole(),
      Qabul.schedule(),
      Users.findById(me.id),
      XODIM_ROLES.includes(me.role) ? Users.xodimBolimlar(me.id) : [],
      murojaatFilter ? Murojaat.stats(murojaatFilter) : null,
    ]);
    res.render('home', { title: 'Bosh sahifa', soni, jadval, profil, xodimlar, murojaatSoni });
  } catch (err) {
    next(err);
  }
});

app.use('/users', require('./routes/users'));
app.use('/qabul', require('./routes/qabul'));
app.use('/murojaat', require('./routes/murojaat'));
app.use('/report_problem', require('./routes/report'));
app.use('/bildirishnomalar', require('./routes/bildirishnoma'));
app.use('/hisobot', require('./routes/hisobot'));
app.use('/audit', require('./routes/audit'));
app.use(require('./routes/ref')); // /bolimlar, /lavozimlar, /murojaat-turlari

app.use((req, res) => {
  res.status(404).render('error', { title: 'Topilmadi', message: 'Sahifa topilmadi.' });
});

// eslint-disable-next-line no-unused-vars
app.use((err, req, res, next) => {
  console.error(err);
  res.status(500).render('error', { title: 'Xato', message: 'Serverda xatolik yuz berdi.' });
});

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => console.log(`http://localhost:${PORT}`));
