-- Student Portal · "Navbat tizimi sxemasi" (PDF) + "Report Problem" moduli (TZ).
-- Yangi bazada ham, eski bazada ham ishlaydi; qayta ishga tushirish xavfsiz:  npm run migrate
--
-- Tartib:
--   1) CREATE TABLE IF NOT EXISTS  (yangi shakl; eski jadvallar tegilmaydi)
--   2) boshlang'ich ma'lumotlar (bo'limlar, lavozimlar)
--   3) eski bazani yangi shaklga o'tkazish (ma'lumot saqlanadi)
--   4) cheklovlar, indekslar, triggerlar

-- =====================================================================
-- 1. JADVALLAR
-- =====================================================================

CREATE TABLE IF NOT EXISTS users (
  id          BIGSERIAL PRIMARY KEY,
  ism         VARCHAR(100) NOT NULL,
  familiya    VARCHAR(100) NOT NULL,
  ochestva    VARCHAR(100),
  login       VARCHAR(100) NOT NULL UNIQUE,
  parol       VARCHAR(255) NOT NULL,            -- bcrypt hash saqlanadi
  role        VARCHAR(20)  NOT NULL
              CONSTRAINT users_role_check
              CHECK (role IN ('admin', 'student', 'teacher', 'dekanat', 'tyutor', 'xodim')),
  phone       VARCHAR(20),
  status      BOOLEAN NOT NULL DEFAULT TRUE,
  created_at  DATE NOT NULL DEFAULT CURRENT_DATE,
  updated_at  DATE NOT NULL DEFAULT CURRENT_DATE
);

CREATE TABLE IF NOT EXISTS student_info (
  user_id  BIGINT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  guruh    VARCHAR(50),
  kurs     SMALLINT CHECK (kurs BETWEEN 1 AND 6),
  tg_user  BIGINT
);

CREATE TABLE IF NOT EXISTS teacher_info (
  user_id  BIGINT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  tg_user  BIGINT
);

CREATE TABLE IF NOT EXISTS dekanat_user_info (
  user_id  BIGINT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  tg_user  BIGINT
);

-- Tyutorga biriktirilgan guruhlar
CREATE TABLE IF NOT EXISTS tyutor_guruh (
  id        BIGSERIAL PRIMARY KEY,
  tyutor_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  guruh     VARCHAR(50) NOT NULL,
  UNIQUE (tyutor_id, guruh)
);

-- Lavozimlar: dekan, zamdekan (o'quv ishlari), zamdekan (yoshlar bilan ishlash), kafedra mudiri...
-- daraja: kichik son = yuqori lavozim (ro'yxatda tepada chiqadi)
CREATE TABLE IF NOT EXISTS lavozimlar (
  id          BIGSERIAL PRIMARY KEY,
  nomi        VARCHAR(100) NOT NULL,
  bolim_turi  VARCHAR(20)  NOT NULL CHECK (bolim_turi IN ('dekanat', 'kafedra', 'tyutor', 'xizmat')),
  daraja      SMALLINT NOT NULL DEFAULT 100,
  status      BOOLEAN NOT NULL DEFAULT TRUE,
  UNIQUE (nomi, bolim_turi)
);

-- Bo'limlar: dekanat, kafedra, tyutorlar, talabalarga xizmat ko'rsatish bo'limi
-- parent_id: ierarxiya (kafedra -> fakultet)
CREATE TABLE IF NOT EXISTS bolimlar (
  id         BIGSERIAL PRIMARY KEY,
  nomi       VARCHAR(150) NOT NULL,
  turi       VARCHAR(20)  NOT NULL CHECK (turi IN ('dekanat', 'kafedra', 'tyutor', 'xizmat')),
  parent_id  BIGINT REFERENCES bolimlar(id) ON DELETE SET NULL,
  xona       VARCHAR(50),
  status     BOOLEAN NOT NULL DEFAULT TRUE
);

-- Xodim qaysi bo'limda qanday lavozimda ishlaydi
CREATE TABLE IF NOT EXISTS xodim_bolim (
  id          BIGSERIAL PRIMARY KEY,
  user_id     BIGINT NOT NULL REFERENCES users(id)      ON DELETE CASCADE,
  bolim_id    BIGINT NOT NULL REFERENCES bolimlar(id)   ON DELETE CASCADE,
  lavozim_id  BIGINT NOT NULL REFERENCES lavozimlar(id) ON DELETE RESTRICT,
  asosiy      BOOLEAN NOT NULL DEFAULT FALSE,
  status      BOOLEAN NOT NULL DEFAULT TRUE,
  UNIQUE (user_id, bolim_id, lavozim_id)
);

-- Xodimning haftalik qabul jadvali.  hafta_kuni: 1 = Dushanba ... 7 = Yakshanba
-- slot_min: bitta qabul necha daqiqa (slotlar shu qadam bilan yaratiladi)
CREATE TABLE IF NOT EXISTS qabul_vaqti (
  id              BIGSERIAL PRIMARY KEY,
  xodim_bolim_id  BIGINT NOT NULL REFERENCES xodim_bolim(id) ON DELETE CASCADE,
  hafta_kuni      SMALLINT NOT NULL,
  start_time      TIME NOT NULL,
  end_time        TIME NOT NULL,
  slot_min        SMALLINT NOT NULL DEFAULT 15,
  xona            VARCHAR(50),
  status          BOOLEAN NOT NULL DEFAULT TRUE,
  CONSTRAINT qv_hafta_chk CHECK (hafta_kuni BETWEEN 1 AND 7),
  CONSTRAINT qv_vaqt_chk  CHECK (end_time > start_time),
  CONSTRAINT qv_slot_chk  CHECK (slot_min BETWEEN 5 AND 240),
  CONSTRAINT qv_uniq      UNIQUE (xodim_bolim_id, hafta_kuni, start_time, end_time)
);

-- Haftalik jadvaldan aniq sanalar uchun yaratilgan slotlar.  holat: bosh | band | yopiq
CREATE TABLE IF NOT EXISTS qabul_slotlari (
  id             BIGSERIAL PRIMARY KEY,
  qabul_vaqti_id BIGINT NOT NULL REFERENCES qabul_vaqti(id) ON DELETE CASCADE,
  sana           DATE NOT NULL,
  boshlanish     TIME NOT NULL,
  tugash         TIME NOT NULL,
  holat          VARCHAR(10) NOT NULL DEFAULT 'bosh' CHECK (holat IN ('bosh', 'band', 'yopiq')),
  UNIQUE (qabul_vaqti_id, sana, boshlanish)
);

-- Bo'limga xos murojaat mavzulari.  format: onlayn | offlayn | ikkalasi
CREATE TABLE IF NOT EXISTS murojaat_turlari (
  id        BIGSERIAL PRIMARY KEY,
  bolim_id  BIGINT NOT NULL REFERENCES bolimlar(id) ON DELETE CASCADE,
  nomi      VARCHAR(150) NOT NULL,
  format    VARCHAR(10)  NOT NULL DEFAULT 'ikkalasi' CHECK (format IN ('onlayn', 'offlayn', 'ikkalasi')),
  status    BOOLEAN NOT NULL DEFAULT TRUE
);

CREATE TABLE IF NOT EXISTS murojaatlar (
  id                   BIGSERIAL PRIMARY KEY,
  student_id           BIGINT NOT NULL REFERENCES users(id)            ON DELETE CASCADE,
  xodim_bolim_id       BIGINT NOT NULL REFERENCES xodim_bolim(id)      ON DELETE RESTRICT,
  murojaat_turi_id     BIGINT NOT NULL REFERENCES murojaat_turlari(id) ON DELETE RESTRICT,
  format               VARCHAR(10) NOT NULL CHECK (format IN ('onlayn', 'offlayn')),
  slot_id              BIGINT REFERENCES qabul_slotlari(id) ON DELETE RESTRICT,
  navbat_raqami        SMALLINT,
  mavzu                TEXT NOT NULL,
  status               VARCHAR(20) NOT NULL DEFAULT 'yangi'
                       CHECK (status IN ('yangi', 'tasdiqlandi', 'bajarildi', 'rad_etildi', 'bekor_qilindi', 'kelmadi')),
  rad_sababi           TEXT,
  oldingi_murojaat_id  BIGINT REFERENCES murojaatlar(id) ON DELETE SET NULL,
  created_at           TIMESTAMP NOT NULL DEFAULT now(),
  updated_at           TIMESTAMP NOT NULL DEFAULT now(),
  -- Onlayn murojaatda slot bo'lmaydi, offlaynda slot majburiy
  CONSTRAINT murojaat_format_slot_chk CHECK (
    (format = 'onlayn'  AND slot_id IS NULL) OR
    (format = 'offlayn' AND slot_id IS NOT NULL)
  ),
  -- Rad etishda sabab majburiy
  CONSTRAINT murojaat_rad_sabab_chk CHECK (
    status <> 'rad_etildi' OR length(btrim(coalesce(rad_sababi, ''))) > 0
  )
);

-- Har bir holat o'zgarishi jurnali
CREATE TABLE IF NOT EXISTS murojaat_tarixi (
  id              BIGSERIAL PRIMARY KEY,
  murojaat_id     BIGINT NOT NULL REFERENCES murojaatlar(id) ON DELETE CASCADE,
  eski_status     VARCHAR(20),
  yangi_status    VARCHAR(20) NOT NULL,
  sabab           TEXT,
  ozgartirgan_id  BIGINT REFERENCES users(id) ON DELETE SET NULL,
  created_at      TIMESTAMP NOT NULL DEFAULT now()
);

-- Onlayn murojaat yozishmasi
CREATE TABLE IF NOT EXISTS murojaat_xabarlari (
  id           BIGSERIAL PRIMARY KEY,
  murojaat_id  BIGINT NOT NULL REFERENCES murojaatlar(id) ON DELETE CASCADE,
  user_id      BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  matn         TEXT NOT NULL,
  fayl_url     VARCHAR(500),
  created_at   TIMESTAMP NOT NULL DEFAULT now()
);

-- Murojaat bajarilgach talaba bahosi (1-5), bir murojaatga bir marta
CREATE TABLE IF NOT EXISTS fikr_mulohaza (
  id                BIGSERIAL PRIMARY KEY,
  murojaat_id       BIGINT NOT NULL UNIQUE REFERENCES murojaatlar(id) ON DELETE CASCADE,
  baho              SMALLINT NOT NULL CHECK (baho BETWEEN 1 AND 5),
  muammo_hal_boldi  BOOLEAN NOT NULL DEFAULT FALSE,
  izoh              TEXT,
  created_at        TIMESTAMP NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS bildirishnomalar (
  id            BIGSERIAL PRIMARY KEY,
  user_id       BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  murojaat_id   BIGINT REFERENCES murojaatlar(id) ON DELETE CASCADE,
  turi          VARCHAR(30) NOT NULL,
  matn          TEXT NOT NULL,
  oqildi        BOOLEAN NOT NULL DEFAULT FALSE,
  tg_yuborildi  BOOLEAN NOT NULL DEFAULT FALSE,
  created_at    TIMESTAMP NOT NULL DEFAULT now()
);

-- ---------------------------------------------------------------------
-- "Report Problem" moduli (TZ)
-- ---------------------------------------------------------------------

-- Talabaning muammo/shikoyati
CREATE TABLE IF NOT EXISTS report_problem_shikoyatlar (
  id              SERIAL PRIMARY KEY,
  student_id      INTEGER NOT NULL REFERENCES users(id)    ON DELETE CASCADE,
  bolim_id        INTEGER NOT NULL REFERENCES bolimlar(id) ON DELETE RESTRICT,
  kategoriya      VARCHAR(100) NOT NULL,
  mavzu           VARCHAR(255) NOT NULL,
  matn            TEXT NOT NULL,
  fayl_url        VARCHAR(505),                    -- yuklangan fayl nomi (uploads/ ichida)
  status          VARCHAR(50) NOT NULL DEFAULT 'kutilmoqda'
                  CONSTRAINT rp_status_chk
                  CHECK (status IN ('kutilmoqda', 'korib_chiqilmoqda', 'qoshimcha_malumot', 'hal_qilindi', 'rad_etildi')),
  javob_izoh      TEXT,
  masul_xodim_id  INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at      TIMESTAMP NOT NULL DEFAULT now(),
  updated_at      TIMESTAMP NOT NULL DEFAULT now(),
  -- Rad etishda sabab (javob_izoh) majburiy
  CONSTRAINT rp_rad_sabab_chk CHECK (
    status <> 'rad_etildi' OR length(btrim(coalesce(javob_izoh, ''))) > 0
  )
);

-- "Javoblar tarixi": javoblar, holat o'zgarishlari va boshqa bo'limga yo'naltirishlar
CREATE TABLE IF NOT EXISTS report_problem_tarix (
  id             BIGSERIAL PRIMARY KEY,
  shikoyat_id    INTEGER NOT NULL REFERENCES report_problem_shikoyatlar(id) ON DELETE CASCADE,
  user_id        INTEGER REFERENCES users(id) ON DELETE SET NULL,
  eski_status    VARCHAR(50),
  yangi_status   VARCHAR(50) NOT NULL,
  eski_bolim_id  INTEGER REFERENCES bolimlar(id) ON DELETE SET NULL,
  yangi_bolim_id INTEGER REFERENCES bolimlar(id) ON DELETE SET NULL,
  izoh           TEXT,
  created_at     TIMESTAMP NOT NULL DEFAULT now()
);

-- Murojaatga biriktirilgan fayllar (bir nechta); javob bilan yuklangan bo'lsa tarix_id to'ldiriladi
CREATE TABLE IF NOT EXISTS report_problem_fayllar (
  id           BIGSERIAL PRIMARY KEY,
  shikoyat_id  INTEGER NOT NULL REFERENCES report_problem_shikoyatlar(id) ON DELETE CASCADE,
  tarix_id     BIGINT REFERENCES report_problem_tarix(id) ON DELETE SET NULL,
  fayl_nomi    VARCHAR(64)  NOT NULL UNIQUE,      -- diskdagi tasodifiy nom (uploads/)
  asl_nomi     VARCHAR(255) NOT NULL,             -- foydalanuvchi yuklagan nom (faqat ko'rsatish uchun)
  mime         VARCHAR(100),
  hajm         INTEGER,
  yuklagan_id  INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at   TIMESTAMP NOT NULL DEFAULT now()
);

-- Eski versiyadagi report_problem_fayllar jadvalini ham yangilash.
-- CREATE TABLE IF NOT EXISTS mavjud jadvalga ustun qo'shmaydi.
ALTER TABLE report_problem_fayllar
  ADD COLUMN IF NOT EXISTS tarix_id BIGINT,
  ADD COLUMN IF NOT EXISTS fayl_nomi VARCHAR(64),
  ADD COLUMN IF NOT EXISTS asl_nomi VARCHAR(255),
  ADD COLUMN IF NOT EXISTS mime VARCHAR(100),
  ADD COLUMN IF NOT EXISTS hajm INTEGER,
  ADD COLUMN IF NOT EXISTS yuklagan_id INTEGER,
  ADD COLUMN IF NOT EXISTS created_at TIMESTAMP NOT NULL DEFAULT now();

-- Eski jadvalda fayl_url yoki file_name bo'lgan bo'lsa, nomlarni saqlab ko'chirish.
DO $mig$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
     WHERE table_schema = current_schema()
       AND table_name = 'report_problem_fayllar'
       AND column_name = 'fayl_url'
  ) THEN
    EXECUTE 'UPDATE report_problem_fayllar
                SET fayl_nomi = COALESCE(fayl_nomi, fayl_url),
                    asl_nomi = COALESCE(asl_nomi, fayl_url)
              WHERE fayl_nomi IS NULL OR asl_nomi IS NULL';
  END IF;

  IF EXISTS (
    SELECT 1 FROM information_schema.columns
     WHERE table_schema = current_schema()
       AND table_name = 'report_problem_fayllar'
       AND column_name = 'file_name'
  ) THEN
    EXECUTE 'UPDATE report_problem_fayllar
                SET fayl_nomi = COALESCE(fayl_nomi, file_name),
                    asl_nomi = COALESCE(asl_nomi, file_name)
              WHERE fayl_nomi IS NULL OR asl_nomi IS NULL';
  END IF;
END $mig$;

-- Eski fayl yozuvlari nomi bo'sh qolgan bo'lsa, takrorlanmaydigan texnik nom berish.
UPDATE report_problem_fayllar
   SET fayl_nomi = 'legacy-' || id::text
 WHERE fayl_nomi IS NULL OR btrim(fayl_nomi) = '';

UPDATE report_problem_fayllar
   SET asl_nomi = fayl_nomi
 WHERE asl_nomi IS NULL OR btrim(asl_nomi) = '';

ALTER TABLE report_problem_fayllar
  ALTER COLUMN fayl_nomi SET NOT NULL,
  ALTER COLUMN asl_nomi SET NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS uq_report_problem_fayllar_fayl_nomi
  ON report_problem_fayllar(fayl_nomi);

-- Audit jurnali: muhim harakatlar (muammo yaratish, status o'zgartirish, yo'naltirish...)
CREATE TABLE IF NOT EXISTS audit_log (
  id          BIGSERIAL PRIMARY KEY,
  user_id     BIGINT REFERENCES users(id) ON DELETE SET NULL,
  action      VARCHAR(60) NOT NULL,
  entity      VARCHAR(60),
  entity_id   BIGINT,
  details     TEXT,
  ip          VARCHAR(64),
  created_at  TIMESTAMP NOT NULL DEFAULT now()
);

-- =====================================================================
-- 2. BOSHLANG'ICH MA'LUMOTLAR (faqat jadval bo'sh bo'lsa)
-- =====================================================================

INSERT INTO bolimlar (nomi, turi)
SELECT v.nomi, v.turi
  FROM (VALUES
    ('Dekanat', 'dekanat'),
    ('Kafedra', 'kafedra'),
    ('Tyutorlar', 'tyutor'),
    ('Talabalarga xizmat ko''rsatish bo''limi', 'xizmat')
  ) AS v(nomi, turi)
 WHERE NOT EXISTS (SELECT 1 FROM bolimlar);

INSERT INTO lavozimlar (nomi, bolim_turi, daraja)
SELECT v.nomi, v.turi, v.daraja
  FROM (VALUES
    ('Dekan', 'dekanat', 1),
    ('Zamdekan (o''quv ishlari)', 'dekanat', 2),
    ('Zamdekan (yoshlar bilan ishlash)', 'dekanat', 2),
    ('Dekanat xodimi', 'dekanat', 10),
    ('Kafedra mudiri', 'kafedra', 3),
    ('O''qituvchi', 'kafedra', 4),
    ('Tyutor', 'tyutor', 5),
    ('Mutaxassis', 'xizmat', 6)
  ) AS v(nomi, turi, daraja)
 WHERE NOT EXISTS (SELECT 1 FROM lavozimlar);

-- =====================================================================
-- 3. ESKI BAZANI YANGI SHAKLGA O'TKAZISH
-- =====================================================================

-- 3.1 users.role: 'tyutor' va 'xodim' qo'shiladi
DO $mig$
DECLARE c record;
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
     WHERE conrelid = 'users'::regclass AND contype = 'c'
       AND pg_get_constraintdef(oid) LIKE '%tyutor%'
       AND pg_get_constraintdef(oid) LIKE '%xodim%'
  ) THEN
    FOR c IN
      SELECT conname FROM pg_constraint
       WHERE conrelid = 'users'::regclass AND contype = 'c'
         AND pg_get_constraintdef(oid) ILIKE '%role%'
    LOOP
      EXECUTE format('ALTER TABLE users DROP CONSTRAINT %I', c.conname);
    END LOOP;
    ALTER TABLE users ADD CONSTRAINT users_role_check
      CHECK (role IN ('admin', 'student', 'teacher', 'dekanat', 'tyutor', 'xodim'));
  END IF;
END $mig$;

-- 3.2 qabul_vaqti uchun yangi ustunlar (eski jadvalda yo'q bo'lsa qo'shiladi)
ALTER TABLE qabul_vaqti ADD COLUMN IF NOT EXISTS xodim_bolim_id BIGINT REFERENCES xodim_bolim(id) ON DELETE CASCADE;
ALTER TABLE qabul_vaqti ADD COLUMN IF NOT EXISTS hafta_kuni SMALLINT;
ALTER TABLE qabul_vaqti ADD COLUMN IF NOT EXISTS slot_min SMALLINT NOT NULL DEFAULT 15;
ALTER TABLE qabul_vaqti ADD COLUMN IF NOT EXISTS xona VARCHAR(50);
ALTER TABLE qabul_vaqti ADD COLUMN IF NOT EXISTS status BOOLEAN NOT NULL DEFAULT TRUE;

-- 3.3 Eski: week_date + (bigint daqiqa | time) + teacher_info/dekanat_user_info.qabul_vaqti + dekanat.lavozim
DO $mig$
DECLARE
  c record;
  dt text;
  has_week boolean;
  has_tq   boolean;
  has_dq   boolean;
  has_dl   boolean;
BEGIN
  SELECT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = current_schema()
                  AND table_name = 'qabul_vaqti' AND column_name = 'week_date') INTO has_week;
  SELECT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = current_schema()
                  AND table_name = 'teacher_info' AND column_name = 'qabul_vaqti') INTO has_tq;
  SELECT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = current_schema()
                  AND table_name = 'dekanat_user_info' AND column_name = 'qabul_vaqti') INTO has_dq;
  SELECT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = current_schema()
                  AND table_name = 'dekanat_user_info' AND column_name = 'lavozim') INTO has_dl;

  -- qabul_vaqti: eski cheklovlarni olib tashlab, hafta_kuni va time turiga o'tkazamiz
  IF has_week THEN
    FOR c IN SELECT conname FROM pg_constraint
              WHERE conrelid = 'qabul_vaqti'::regclass AND contype IN ('c', 'u')
    LOOP
      EXECUTE format('ALTER TABLE qabul_vaqti DROP CONSTRAINT %I', c.conname);
    END LOOP;

    EXECUTE $q$
      UPDATE qabul_vaqti SET hafta_kuni = (CASE
          WHEN trim(week_date::text) ~ '^[1-7]$'       THEN trim(week_date::text)::int
          WHEN lower(trim(week_date::text)) LIKE 'du%' THEN 1
          WHEN lower(trim(week_date::text)) LIKE 'se%' THEN 2
          WHEN lower(trim(week_date::text)) LIKE 'ch%' THEN 3
          WHEN lower(trim(week_date::text)) LIKE 'pa%' THEN 4
          WHEN lower(trim(week_date::text)) LIKE 'ju%' THEN 5
          WHEN lower(trim(week_date::text)) LIKE 'sh%' THEN 6
          WHEN lower(trim(week_date::text)) LIKE 'ya%' THEN 7
        END)
       WHERE hafta_kuni IS NULL
    $q$;

    SELECT data_type INTO dt FROM information_schema.columns
     WHERE table_schema = current_schema() AND table_name = 'qabul_vaqti' AND column_name = 'start_time';
    IF dt IN ('bigint', 'integer', 'smallint') THEN
      EXECUTE $q$
        ALTER TABLE qabul_vaqti
          ALTER COLUMN start_time TYPE time USING (LEAST(start_time, 1439)::float8 * interval '1 minute')::time,
          ALTER COLUMN end_time   TYPE time USING (LEAST(end_time, 1439)::float8   * interval '1 minute')::time
      $q$;
    END IF;

    EXECUTE 'ALTER TABLE qabul_vaqti DROP COLUMN week_date';
  END IF;

  -- Xodimlarni xodim_bolim ga o'tkazish
  IF has_tq OR has_dq OR has_dl THEN
    IF has_dl THEN
      EXECUTE $q$
        INSERT INTO lavozimlar (nomi, bolim_turi, daraja)
        SELECT DISTINCT ON (lower(trim(d.lavozim::text))) trim(d.lavozim::text), 'dekanat', 50
          FROM dekanat_user_info d
         WHERE nullif(trim(d.lavozim::text), '') IS NOT NULL
           AND NOT EXISTS (SELECT 1 FROM lavozimlar l
                            WHERE lower(l.nomi) = lower(trim(d.lavozim::text)) AND l.bolim_turi = 'dekanat')
         ORDER BY lower(trim(d.lavozim::text))
      $q$;
    END IF;

    EXECUTE format($q$
      INSERT INTO xodim_bolim (user_id, bolim_id, lavozim_id, asosiy)
      SELECT d.user_id,
             (SELECT id FROM bolimlar WHERE nomi = 'Dekanat' ORDER BY id LIMIT 1),
             COALESCE(
               (SELECT l.id FROM lavozimlar l
                 WHERE lower(l.nomi) = lower(%s) AND l.bolim_turi = 'dekanat' ORDER BY l.id LIMIT 1),
               (SELECT id FROM lavozimlar WHERE nomi = 'Dekanat xodimi' AND bolim_turi = 'dekanat' ORDER BY id LIMIT 1)),
             NOT EXISTS (SELECT 1 FROM xodim_bolim x WHERE x.user_id = d.user_id AND x.asosiy)
        FROM dekanat_user_info d
      ON CONFLICT DO NOTHING
    $q$, CASE WHEN has_dl THEN 'trim(d.lavozim::text)' ELSE 'NULL::text' END);

    INSERT INTO xodim_bolim (user_id, bolim_id, lavozim_id, asosiy)
    SELECT t.user_id,
           (SELECT id FROM bolimlar WHERE nomi = 'Kafedra' ORDER BY id LIMIT 1),
           (SELECT id FROM lavozimlar WHERE nomi = 'O''qituvchi' AND bolim_turi = 'kafedra' ORDER BY id LIMIT 1),
           NOT EXISTS (SELECT 1 FROM xodim_bolim x WHERE x.user_id = t.user_id AND x.asosiy)
      FROM teacher_info t
    ON CONFLICT DO NOTHING;

    -- Eski umumiy qabul vaqtlarini har bir xodimga alohida nusxalaymiz
    IF has_tq OR has_dq THEN
      EXECUTE format($q$
        INSERT INTO qabul_vaqti (xodim_bolim_id, hafta_kuni, start_time, end_time, slot_min, status)
        SELECT xb.id, q.hafta_kuni, q.start_time, q.end_time, 15, TRUE
          FROM (%s) s
          JOIN qabul_vaqti q  ON q.id = s.qid AND q.xodim_bolim_id IS NULL
          JOIN xodim_bolim xb ON xb.user_id = s.user_id AND xb.asosiy
         WHERE q.hafta_kuni IS NOT NULL
      $q$, concat_ws(' UNION ',
             CASE WHEN has_tq THEN 'SELECT user_id, qabul_vaqti AS qid FROM teacher_info WHERE qabul_vaqti IS NOT NULL' END,
             CASE WHEN has_dq THEN 'SELECT user_id, qabul_vaqti AS qid FROM dekanat_user_info WHERE qabul_vaqti IS NOT NULL' END));
    END IF;

    ALTER TABLE teacher_info      DROP COLUMN IF EXISTS qabul_vaqti;
    ALTER TABLE dekanat_user_info DROP COLUMN IF EXISTS qabul_vaqti;
    ALTER TABLE dekanat_user_info DROP COLUMN IF EXISTS lavozim;
  END IF;
END $mig$;

-- Egasi yo'q (eski, umumiy) qabul vaqtlari endi keraksiz
DELETE FROM qabul_vaqti WHERE xodim_bolim_id IS NULL;

ALTER TABLE qabul_vaqti ALTER COLUMN xodim_bolim_id SET NOT NULL;
ALTER TABLE qabul_vaqti ALTER COLUMN hafta_kuni SET NOT NULL;

DO $mig$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'qabul_vaqti'::regclass AND conname = 'qv_hafta_chk') THEN
    ALTER TABLE qabul_vaqti ADD CONSTRAINT qv_hafta_chk CHECK (hafta_kuni BETWEEN 1 AND 7);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'qabul_vaqti'::regclass AND conname = 'qv_vaqt_chk') THEN
    ALTER TABLE qabul_vaqti ADD CONSTRAINT qv_vaqt_chk CHECK (end_time > start_time);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'qabul_vaqti'::regclass AND conname = 'qv_slot_chk') THEN
    ALTER TABLE qabul_vaqti ADD CONSTRAINT qv_slot_chk CHECK (slot_min BETWEEN 5 AND 240);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'qabul_vaqti'::regclass AND conname = 'qv_uniq') THEN
    ALTER TABLE qabul_vaqti ADD CONSTRAINT qv_uniq UNIQUE (xodim_bolim_id, hafta_kuni, start_time, end_time);
  END IF;
END $mig$;

-- 3.4 student_info / teacher_info / dekanat_user_info: PK = user_id (PDF), kurs = smallint
DO $mig$
DECLARE
  t text;
  dt text;
BEGIN
  FOREACH t IN ARRAY ARRAY['student_info', 'teacher_info', 'dekanat_user_info'] LOOP
    IF EXISTS (SELECT 1 FROM information_schema.columns
                WHERE table_schema = current_schema() AND table_name = t AND column_name = 'id') THEN
      EXECUTE format('ALTER TABLE %I DROP COLUMN id', t);
      EXECUTE format('ALTER TABLE %I ADD PRIMARY KEY (user_id)', t);
    END IF;
  END LOOP;

  SELECT data_type INTO dt FROM information_schema.columns
   WHERE table_schema = current_schema() AND table_name = 'student_info' AND column_name = 'kurs';
  IF dt = 'bigint' THEN
    BEGIN
      ALTER TABLE student_info ALTER COLUMN kurs TYPE SMALLINT;
    EXCEPTION WHEN OTHERS THEN
      RAISE NOTICE 'student_info.kurs turi o''zgartirilmadi: %', SQLERRM;
    END;
  END IF;
END $mig$;

-- 3.5 Report Problem: bildirishnomalar muammoga ham bog'lanadi; eski bitta fayl_url -> fayllar jadvali
ALTER TABLE bildirishnomalar
  ADD COLUMN IF NOT EXISTS shikoyat_id INTEGER REFERENCES report_problem_shikoyatlar(id) ON DELETE CASCADE;

INSERT INTO report_problem_fayllar (shikoyat_id, fayl_nomi, asl_nomi, yuklagan_id)
SELECT r.id, r.fayl_url, r.fayl_url, r.student_id
  FROM report_problem_shikoyatlar r
 WHERE r.fayl_url IS NOT NULL
   AND NOT EXISTS (SELECT 1 FROM report_problem_fayllar f WHERE f.fayl_nomi = r.fayl_url);

-- =====================================================================
-- 4. INDEKSLAR VA TRIGGERLAR
-- =====================================================================

CREATE INDEX IF NOT EXISTS idx_users_role         ON users(role);
CREATE INDEX IF NOT EXISTS idx_xodim_bolim_user   ON xodim_bolim(user_id);
CREATE INDEX IF NOT EXISTS idx_xodim_bolim_bolim  ON xodim_bolim(bolim_id);
-- Bitta xodimning faqat bitta asosiy bo'limi bo'ladi
CREATE UNIQUE INDEX IF NOT EXISTS uq_xodim_asosiy ON xodim_bolim(user_id) WHERE asosiy;
CREATE INDEX IF NOT EXISTS idx_qabul_xodim        ON qabul_vaqti(xodim_bolim_id);
CREATE INDEX IF NOT EXISTS idx_slot_sana          ON qabul_slotlari(sana, holat);
CREATE INDEX IF NOT EXISTS idx_turlar_bolim       ON murojaat_turlari(bolim_id);
CREATE INDEX IF NOT EXISTS idx_murojaat_student   ON murojaatlar(student_id);
CREATE INDEX IF NOT EXISTS idx_murojaat_xodim     ON murojaatlar(xodim_bolim_id, status);
-- Bitta slotni ikki talaba band qila olmaydi; rad etilgan/bekor qilingan murojaat slotni bo'shatadi
CREATE UNIQUE INDEX IF NOT EXISTS uq_murojaat_slot_faol
  ON murojaatlar(slot_id) WHERE status IN ('yangi', 'tasdiqlandi');
CREATE INDEX IF NOT EXISTS idx_tarix_murojaat     ON murojaat_tarixi(murojaat_id);
CREATE INDEX IF NOT EXISTS idx_xabar_murojaat     ON murojaat_xabarlari(murojaat_id);
CREATE INDEX IF NOT EXISTS idx_bildirish_user     ON bildirishnomalar(user_id, oqildi);
CREATE INDEX IF NOT EXISTS idx_rp_student         ON report_problem_shikoyatlar(student_id);
CREATE INDEX IF NOT EXISTS idx_rp_bolim_status    ON report_problem_shikoyatlar(bolim_id, status);
CREATE INDEX IF NOT EXISTS idx_rp_tarix           ON report_problem_tarix(shikoyat_id);
CREATE INDEX IF NOT EXISTS idx_rp_fayllar         ON report_problem_fayllar(shikoyat_id);
CREATE INDEX IF NOT EXISTS idx_bildirish_shikoyat ON bildirishnomalar(shikoyat_id);
CREATE INDEX IF NOT EXISTS idx_audit_created      ON audit_log(created_at DESC);

-- users.updated_at ni har UPDATE'da avtomatik yangilash
CREATE OR REPLACE FUNCTION set_updated_at() RETURNS trigger AS $$
BEGIN
  NEW.updated_at := CURRENT_DATE;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_users_updated_at ON users;
CREATE TRIGGER trg_users_updated_at
  BEFORE UPDATE ON users
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- Baho faqat status = 'bajarildi' bo'lgan murojaatga qo'yiladi
CREATE OR REPLACE FUNCTION fikr_tekshir() RETURNS trigger AS $$
BEGIN
  IF (SELECT status FROM murojaatlar WHERE id = NEW.murojaat_id) IS DISTINCT FROM 'bajarildi' THEN
    RAISE EXCEPTION 'Baho faqat bajarilgan murojaatga qo''yiladi' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_fikr_tekshir ON fikr_mulohaza;
CREATE TRIGGER trg_fikr_tekshir
  BEFORE INSERT ON fikr_mulohaza
  FOR EACH ROW EXECUTE FUNCTION fikr_tekshir();
