const router = require('express').Router();
const bcrypt = require('bcryptjs');
const Users = require('../queries/users');
const { audit } = require('../helpers/audit');

// Parol tanlab ko'rishdan himoya: bir IP + login uchun 15 daqiqada 8 tadan ortiq xato urinish mumkin emas
const attempts = new Map();
const WINDOW_MS = 15 * 60 * 1000;
const MAX_FAILS = 8;
function failKey(req, login) {
  return `${req.ip}|${String(login || '').toLowerCase()}`;
}
function isBlocked(key) {
  const a = attempts.get(key);
  if (!a) return false;
  if (Date.now() - a.first > WINDOW_MS) {
    attempts.delete(key);
    return false;
  }
  return a.n >= MAX_FAILS;
}
function addFail(key) {
  const a = attempts.get(key);
  if (!a || Date.now() - a.first > WINDOW_MS) attempts.set(key, { n: 1, first: Date.now() });
  else a.n += 1;
}

router.get('/login', (req, res) => {
  if (req.session.user) return res.redirect('/');
  res.render('login', { title: 'Kirish', layout: 'main' });
});

router.post('/login', async (req, res, next) => {
  try {
    const { login, parol } = req.body;
    const key = failKey(req, login);
    if (isBlocked(key)) {
      return res.status(429).render('login', { title: 'Kirish', error: "Juda ko'p xato urinish. 15 daqiqadan keyin qayta urinib ko'ring", login });
    }
    const user = await Users.findByLogin(String(login || '').trim());
    const ok = user && user.status && (await bcrypt.compare(String(parol || ''), user.parol));
    if (!ok) {
      addFail(key);
      return res.status(401).render('login', { title: 'Kirish', error: "Login yoki parol noto'g'ri", login });
    }
    req.session.regenerate((err) => {
      if (err) return next(err);
      req.session.user = { id: user.id, ism: user.ism, familiya: user.familiya, role: user.role };
      attempts.delete(key);
      audit(req, 'auth.login', 'users', user.id, user.login);
      res.redirect('/');
    });
  } catch (err) {
    next(err);
  }
});

router.post('/logout', (req, res) => {
  req.session.destroy(() => res.redirect('/login'));
});

module.exports = router;
