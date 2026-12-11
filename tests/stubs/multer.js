// Testlarda haqiqiy multer o'rniga: global.__files dagi fayllarni req.files ga qo'yadi
function multer() {
  return { array: () => (req, res, cb) => { req.files = global.__files || []; cb(global.__multerErr); } };
}
multer.diskStorage = () => ({});
module.exports = multer;
