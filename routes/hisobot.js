// Xizmat sifati hisoboti: AVG(baho) har bir xodim va bo'lim uchun
const router = require('express').Router();
const Murojaat = require('../queries/murojaat');
const { requireRole } = require('../middleware/auth');

router.get('/', requireRole('admin'), async (req, res, next) => {
  try {
    const { xodimlar, bolimlar } = await Murojaat.rating();
    res.render('hisobot', { title: 'Xizmat sifati', xodimlar, bolimlar });
  } catch (err) {
    next(err);
  }
});

module.exports = router;
