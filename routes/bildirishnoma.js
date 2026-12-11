const router = require('express').Router();
const Notif = require('../queries/bildirish');
const { requireLogin } = require('../middleware/auth');

router.use(requireLogin);

router.get('/', async (req, res, next) => {
  try {
    res.render('bildirishnoma/list', {
      title: 'Bildirishnomalar',
      items: await Notif.list(req.session.user.id),
    });
  } catch (err) {
    next(err);
  }
});

router.post('/oqildi', async (req, res, next) => {
  try {
    await Notif.markAllRead(req.session.user.id);
    res.redirect('/bildirishnomalar');
  } catch (err) {
    next(err);
  }
});

// Bildirishnomani o'qilgan qilib, tegishli murojaatga o'tadi
router.post('/:id(\\d+)/och', async (req, res, next) => {
  try {
    const n = await Notif.markRead(req.params.id, req.session.user.id);
    const to = n && n.shikoyat_id ? `/report_problem/${n.shikoyat_id}` : n && n.murojaat_id ? `/murojaat/${n.murojaat_id}` : '/bildirishnomalar';
    res.redirect(to);
  } catch (err) {
    next(err);
  }
});

module.exports = router;
