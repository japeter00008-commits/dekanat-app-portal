// Audit jurnali (faqat admin)
const router = require('express').Router();
const Audit = require('../helpers/audit');
const { requireRole } = require('../middleware/auth');

router.get('/', requireRole('admin'), async (req, res, next) => {
  try {
    res.render('audit', { title: 'Audit jurnali', items: await Audit.list(200) });
  } catch (err) {
    next(err);
  }
});

module.exports = router;
