# Kafedra elektron kutubxonasi (Node.js + PostgreSQL)

Kafedra professor-o‘qituvchilarining o‘quv, o‘quv-uslubiy, ilmiy-tadqiqot va ma’naviy-ma’rifiy ishlarini yuritish, tekshirish va hisobot olish tizimi.

**Texnologiyalar:** Node.js 20+ (22 LTS tavsiya etiladi), Express, EJS, **PostgreSQL 13+** (`pg`, ulanishlar puli, tranzaksiyalar, sessiyalar ham bazada), PDFKit (PDF), ExcelJS (Excel), Helmet, Multer. Interfeys shriftlari va rasmlar lokal joylashgan — tizim internetsiz, institutning ichki tarmog‘ida ishlaydi.

## Bo‘limlar

| Bo‘lim | Tarkibi |
|---|---|
| **1. O‘quv ishlari** | **Shaxsiy ish reja**: fan, guruh(lar), kurs, talabalar, akademguruhlar; 10 ta yuklama turi (ma’ruza, amaliy, BMI, malakaviy amaliyot, kurs ishi, YADAK va h.k.) bo‘yicha *r — reja* va *h — haqiqat* soatlari; kuzgi/bahorgi semestr va yillik jami. **Kalendar reja**: har bir guruh uchun alohida — mavzular, reja bo‘yicha soat, amalda soat va sana. |
| **2. O‘quv-uslubiy** | Darslik, o‘quv qo‘llanma, uslubiy qo‘llanma, uslubiy ko‘rsatma, monografiya (bosma taboq va son bo‘yicha reja/haqiqat). |
| **3. Ilmiy-tadqiqot** | Maqola, tezis (respublika/xalqaro, Scopus/WoS/OAK). |
| **4. Ma’naviy-ma’rifiy** | Tadbirlarda ishtirok, ustoz-shogird ishlari. |

**Fanlar va sillabuslar:** har bir fan uchun **sillabus** va **fan dasturi** yuklanadi (PDF, DOC, DOCX). Har bir hujjat **faqat bir marta** yuklanadi — yuklangandan so‘ng uni hech kim (o‘qituvchi ham, mudir ham) ustidan qayta yuklay olmaydi; bu ma’lumotlar bazasidagi `UNIQUE(subject_id, doc_type)` cheklovi bilan kafolatlanadi (bir vaqtdagi ikki so‘rovda ham). Xato fayl yuklangan bo‘lsa, faqat kafedra mudiri yoki administrator uni o‘chiradi va shundan so‘ng to‘g‘ri fayl yuklanadi — bu amal jurnalga yoziladi. Fanlar ro‘yxatida qaysi fanning hujjati yetishmasligi ko‘rinib turadi.

Har bir ishga fayl biriktiriladi va u **Elektron kutubxona** sahifasida kafedradoshlar uchun ochiq bo‘ladi (qidiruv, bo‘lim, tur, muallif, yil bo‘yicha filtr).

## Rollar

| Rol | Imkoniyatlar |
|---|---|
| **Administrator** | Kafedralar, o‘quv yillari, foydalanuvchilar, PDF sarlavhalari (sozlamalar), faoliyat jurnali; o‘quv yilini yakunlash/qayta ochish; kafedra mudirlarining ish rejalarini tasdiqlash. |
| **Kafedra mudiri** | Ro‘yxatdan o‘tish arizalarini tasdiqlaydi, **o‘qituvchi, fan va guruhlarni qo‘shadi va o‘zgartiradi** (faqat o‘z kafedrasida), **«O‘qituvchilar kuzatuvi»** sahifasida har bir o‘qituvchining yuklagan va bajargan ishlarini, holatini va ogohlantirishlarni ko‘radi, ish reja va ishlarni tasdiqlaydi/qaytaradi, kalendar rejaga xulosa yozadi. O‘z shaxsiy ish rejasini ham yuritadi. |
| **O‘qituvchi** | O‘z yuklamasi, kalendar rejalari va ishlarini kiritadi, fayl yuklaydi, o‘zi o‘qitadigan fanlarga sillabus va fan dasturini yuklaydi, PDF hisobot oladi. **«Mening ishlarim»** sahifasida o‘zining barcha yuklagan fayllari va bajargan ishlarini (o‘quv yillari kesimida) va faoliyat tarixini ko‘radi. Fan, guruh qo‘sha olmaydi va F.I.Sh./lavozimini o‘zi o‘zgartira olmaydi. |
| **O‘quv bo‘limi** | Barcha kafedra o‘qituvchilarining bajargan ishlarini yakuniy holatda ko‘radi, yakuniy hisobotni PDF va Excel ko‘rinishida oladi (faqat o‘qish). |

## Asosiy imkoniyatlar

- **Bildirishnomalar** — yuqori paneldagi 🔔 qo‘ng‘iroqcha: ish reja yuborilganda (mudirga), tasdiqlanganda yoki qaytarilganda (o‘qituvchiga), ish tekshirilganda, yangi ro‘yxatdan o‘tish arizasi kelganda, muddat yaqinlashganda. Har bir xabar foydalanuvchining o‘z tilida (o‘zbek, rus, ingliz) ko‘rsatiladi.
- **Telegram bot** — xuddi shu bildirishnomalar Telegram’ga ham keladi. Foydalanuvchi Profil → «Telegram’ni ulash» tugmasini bosadi, bot ochiladi, «Start» — tamom (bir martalik havola, 15 daqiqa amal qiladi). Botda `/holat` — o‘z muddatlari va vazifalari, `/stop` — uzish. Bot *long polling* bilan ishlaydi: server ichki tarmoqda bo‘lsa ham, tashqi HTTPS manzil kerak emas — faqat internetga (api.telegram.org) chiqish bo‘lsa yetarli.
- **Muddatlar** — mudir (o‘z kafedrasi uchun) yoki administrator (barcha kafedralar uchun) muddat belgilaydi: sillabus yoki fan dasturi yuklash (qaysi tillarda talab qilinishi bilan), shaxsiy ish rejani yuborish, kalendar rejalarni tuzish yoki erkin topshiriq. **Kim bajarganini tizim o‘zi tekshiradi** (masalan, o‘qituvchining har bir fani uchun kerakli tildagi sillabus bormi), bajarmaganlarga belgilangan kunlarda (7, 3, 1 kun oldin, muddat kuni, ertasi) tizimda va Telegram’da eslatadi. Mudir bir tugma bilan qo‘shimcha eslatma yuborishi mumkin (soatiga bir marta). Bosh sahifada «Yaqin muddatlar», menyuda bajarilmaganlar soni.
- **Zaxira nusxa** (Boshqaruv → Zaxira nusxalar) — har kuni avtomatik (standart: 02:30), oxirgi 14 tasi saqlanadi; istalgan vaqtda «Hozir zaxiralash». Bitta ZIP faylda ma’lumotlar bazasi va barcha yuklangan fayllar. `pg_dump` kerak emas — Windows serverda ham ishlaydi. Tiklash: bitta tranzaksiyada (xato bo‘lsa hech narsa o‘zgarmaydi), oldin joriy holatning nusxasi avtomatik olinadi, parol qayta so‘raladi va «TIKLASH» so‘zi bilan tasdiqlanadi. Boshqa serverdan olingan nusxani yuklab, undan tiklash ham mumkin (ko‘chirish uchun qulay). Avtomatik zaxira muvaffaqiyatsiz bo‘lsa, administratorlarga xabar boradi.
- **3 tilli interfeys — o‘zbek, rus, ingliz.** Yuqori paneldagi 🌐 tugmasi orqali almashtiriladi; tanlov foydalanuvchi profilida saqlanadi (keyingi kirishda ham shu til), kirmagan foydalanuvchi uchun brauzer tili hisobga olinadi. Tarjimalar `src/i18n/ru.json` va `src/i18n/en.json` da — kalit o‘zbekcha matnning o‘zi, tarjimasi bo‘lmagan joyda o‘zbekcha chiqadi. Rasmiy PDF hujjatlar (ish reja, kalendar reja, yakuniy hisobot) belgilangan shakl bo‘yicha o‘zbek tilida qoladi.
- **Hujjatlarning 3 tildagi varianti**: sillabus, fan dasturi va kafedra hujjatlari o‘zbek, rus va ingliz tilida alohida yuklanadi. Har bir til varianti har o‘quv yili uchun **bir marta** yuklanadi (bazada `UNIQUE` cheklov bilan kafolatlangan); xato bo‘lsa, mudir o‘chiradi va to‘g‘risi qayta yuklanadi. Oldingi yillar hujjatlari tarix jadvalida saqlanadi.
- **Kafedra hujjatlari** (yangi bo‘lim): har bir kafedra o‘z hujjatlarini alohida kiritadi — nizom, ish reja, majlis bayonnomalari, hisobotlar, o‘quv rejalar, buyruqlar, akkreditatsiya, malaka oshirish, amaliyot va boshqalar. Boshqa kafedra hujjatlarini faqat administrator va o‘quv bo‘limi ko‘radi.
- **Saralash va qidiruv** — fanlar, sillabuslar, kafedra hujjatlari, guruhlar, kutubxona va kalendar rejalarda: o‘quv yili, semestr, kafedra, yo‘nalish, kurs, hujjat tili (yoki yetishmaydigan til) bo‘yicha filtrlar, matnli qidiruv va saralash; faol filtrlar soni va «Tozalash» tugmasi.
- Fanlarga **yo‘nalish, kurs, semestr va o‘qitish tili** qo‘shildi.

- **Sillabus va fan dasturi** sahifasi (menyuda alohida bo‘lim): o‘qituvchi o‘z fanlari ro‘yxatini ko‘radi va faylni tanlashi bilan (tasdiqdan so‘ng) darhol yuklaydi; «Mening fanlarim», «Barcha fanlar», «Hujjati yetishmaydi» bo‘limlari, to‘liqlik foizi; menyuda yetishmaydigan hujjatlar soni ko‘rinadi.
- **Login va parollarni boshqarish** (administrator; kafedra mudiri — o‘z o‘qituvchilari uchun): har bir foydalanuvchining loginini ko‘rish va o‘zgartirish, bir tugma bilan **yangi parol yaratish** (eski parol va barcha seanslar bekor bo‘ladi), «Kirish ma’lumotlari» kartochkasi (ko‘rsatish/nusxa olish/chop etish) va hamma uchun **bosma kirish varaqalari**. Administrator bergan vaqtinchalik parol foydalanuvchi uni almashtirguncha ko‘rinadi; foydalanuvchi o‘z parolini qo‘ygach, u qaytarib bo‘lmaydigan xesh sifatida saqlanadi va uni hech kim — administrator ham — ko‘ra olmaydi. Har bir ko‘rish va tiklash faoliyat jurnaliga yoziladi.
- **Excel’dan ommaviy qo‘shish**: shablonni yuklab oling → xodimlar ro‘yxatini to‘ldiring → tizim har bir qatorni tekshiradi (band login, noto‘g‘ri e-pochta, stavka) → tasdiqlagach hammasiga login (bo‘lsa avtomatik: `rahimov.s`) va kuchli vaqtinchalik parol beriladi → kirish varaqalarini chop etasiz. CSV ham qabul qilinadi; bir martada 500 tagacha xodim.
- **Global qidiruv** (yuqori panel, klaviaturada `/`): ishlar, fanlar, guruhlar va o‘qituvchilar — faqat foydalanuvchi ko‘ra oladigan ma’lumotlar orasidan; topilgan so‘z ajratib ko‘rsatiladi.
- **Yorug‘ va tungi rejim** — yuqori paneldagi tugma bilan; tanlov eslab qolinadi, birinchi marta tizim (kompyuter) sozlamasiga moslashadi.
- Xavfli amallar (o‘chirish, parolni tiklash, arizani rad etish) chiroyli tasdiqlash oynasi bilan so‘raladi; katta formalarda saqlanmagan o‘zgarishlar bo‘lsa, sahifadan chiqishda ogohlantiriladi; muvaffaqiyat xabarlari o‘zi yopiladi; ekran o‘quvchilar uchun «Asosiy mazmunga o‘tish» havolasi.
- **O‘qituvchilar kuzatuvi** — har bir o‘qituvchi bo‘yicha yuklama, uslubiy/ilmiy/ma’naviy ishlar (reja/haqiqat), umumiy foiz va avtomatik ogohlantirishlar: yuklama kiritilmagan, kalendar reja tuzilmagan, ish reja yuborilmagan/qaytarilgan, faylsiz bajarilgan ishlar, tekshiruvni kutayotgan ishlar, uzoq vaqt faol bo‘lmaganlar. Filtrlar: «E’tibor kerak», «Muammosiz», saralash, so‘nggi faoliyat lentasi.
- **Bosh sahifada boshlash qadamlari** — yangi o‘qituvchiga nima qilish kerakligini ketma-ket ko‘rsatadi.
- **Kirish va ro‘yxatdan o‘tish** sahifalari universitet fotosurati bilan. Yangi o‘qituvchi o‘zi ro‘yxatdan o‘tadi → ariza kafedra mudiri yoki administrator tasdig‘idan so‘ng faollashadi.
- **Shaxsiy ish reja PDF** — namuna shaklida: titul varaq, 1-bo‘lim (aylantirilgan sarlavhali yuklama jadvali), 2–4-bo‘limlar, 5-bo‘lim (reja/haqiqat/foiz) va yakunida **bajarilgan ishlar ro‘yxati** ilovasi.
- **Kalendar reja PDF** — namunadagidek, har bir guruh uchun alohida; barcha kalendar rejalarni bitta ZIP arxivda olish mumkin.
- Kalendar rejani bir nechta guruh uchun birdaniga yaratish, boshqa guruhlarga nusxalash, mavzularni matndan tez kiritish, darsni bir tugma bilan «O‘tildi» deb belgilash.
- **Kalendar rejadan to‘ldirish**: ma’ruza (oqim bo‘yicha) va amaliy (guruhlar yig‘indisi) haqiqiy soatlari yuklamaga ko‘chiriladi.
- Ish rejani mudirga yuborish → tasdiqlash/qaytarish; tasdiqlangan yuklamani o‘qituvchi o‘zgartira olmaydi.
- **O‘quv yilini yakunlash** — ma’lumotlar muzlatiladi, o‘quv bo‘limi yakuniy holatni ko‘radi.

## Xavfsizlik

- Parollar `scrypt` (tuz bilan) xeshlanadi; parol murakkabligi tekshiriladi; vaqtinchalik parol birinchi kirishda almashtiriladi; parol almashganda boshqa qurilmalardagi seanslar yopiladi.
- 5 marta noto‘g‘ri paroldan so‘ng 15 daqiqalik blok; mavjud bo‘lmagan login uchun ham bir xil javob vaqti.
- Har bir POST so‘rov CSRF kaliti bilan himoyalangan (fayl yuklash ham); `HttpOnly`, `SameSite` sessiya cookie; sessiya ID kirishda yangilanadi.
- Helmet: qat’iy Content-Security-Policy (inline skriptlarsiz), clickjacking himoyasi, `nosniff`, `Referrer-Policy`.
- Rollar va obyekt darajasidagi ruxsatlar: o‘qituvchi boshqa o‘qituvchining ma’lumotini o‘zgartira olmaydi, mudir faqat o‘z kafedrasini boshqaradi.
- Fayllar ochiq papkada berilmaydi — faqat ruxsat tekshiruvidan so‘ng. Fayl turi, hajmi va mazmuni (imzosi) tekshiriladi, bajariladigan fayllar rad etiladi, fayllar tasodifiy nom bilan saqlanadi.
- Barcha SQL so‘rovlar parametrlangan (`$1, $2…`); shablonlarda chiqish avtomatik ekranlanadi; URL’dagi noto‘g‘ri identifikatorlar 404 qaytaradi.
- Muhim amallar tranzaksiyada bajariladi; sxema migratsiyalari `pg_advisory_lock` bilan himoyalangan (bir nechta server nusxasi bir vaqtda ishga tushsa ham xavfsiz).
- Sessiyalar PostgreSQL’da saqlanadi (server qayta ishga tushganda foydalanuvchilar tizimdan chiqib ketmaydi).
- Yuklangan hujjatlarning SHA-256 nazorat yig‘indisi saqlanadi.
- **Parolni qayta tasdiqlash**: boshqalarning parollarini ko‘rish, tiklash, kirish varaqalari va ommaviy import oldidan administrator/mudir o‘z parolini qayta kiritadi (10 daqiqa amal qiladi).
- Kirish urinishlari **bazada** hisoblanadi (server qayta ishga tushsa ham saqlanadi): bitta login uchun 5 ta xato → 15 daqiqa blok; bitta IP manzildan 30 ta xato (turli loginlar bilan ham) → blok. Har bir muvaffaqiyatsiz urinish jurnalga yoziladi.
- Seans: 8 soat harakatsizlikdan so‘ng yoki 12 soatdan keyin baribir tugaydi (`SESSION_HOURS`, `SESSION_MAX_HOURS`); HTTPS’da cookie `__Host-` prefiksi bilan.
- Faoliyat jurnalida «Xavfsizlik» filtri va oxirgi 24 soatdagi muvaffaqiyatsiz urinishlar soni; xavfli hodisalar qizil rangda.
- CSP’da `<style>` bloklari taqiqlangan, yuklab olinadigan fayllar `sandbox` bilan beriladi; `Cross-Origin-Opener-Policy`, qat’iy `Permissions-Policy`; qidiruvda `%`/`_` belgilari ekranlanadi.
- Vaqtinchalik parollar AES-256-GCM bilan shifrlangan holda saqlanadi (kalit — `.env` dagi `CREDENTIALS_KEY`, bo‘lmasa `SESSION_SECRET`dan hosil qilinadi); kirish ma’lumotlari sahifalari brauzer keshiga yozilmaydi (`Cache-Control: no-store`).
- Faoliyat jurnali: kirish, o‘zgartirish, yuklab olish amallari IP manzil bilan.

## O‘rnatish

Talab: **Node.js 20+** (https://nodejs.org, LTS) va **PostgreSQL 13+** (https://www.postgresql.org/download/).

### 1. PostgreSQL bazasini yaratish
PostgreSQL o‘rnatilgach, `psql` (Windows’da «SQL Shell (psql)») orqali `postgres` foydalanuvchisi bilan kiring va bajaring:
```sql
CREATE ROLE elib LOGIN PASSWORD 'kuchli-parol-yozing';
CREATE DATABASE elibrary OWNER elib ENCODING 'UTF8';
```

### 2. Dasturni o‘rnatish
**Windows:** `setup_windows.bat` — kutubxonalarni o‘rnatadi, `.env` faylini yaratadi va uni Bloknotda ochadi. `DATABASE_URL` qatoriga yuqoridagi parolni yozing, saqlang — skript jadvallarni yaratadi va administrator hisobini so‘raydi. Keyin `start_windows.bat` bilan ishga tushiring. Ekranda ko‘rsatilgan manzil (masalan, `http://192.168.1.10:3000`) ichki tarmoqdagi barcha kompyuterlardan ochiladi.

**Linux:**
```bash
./setup_linux.sh        # .env yaratadi; DATABASE_URL ni tahrirlang, so‘ng skript davom etadi
npm start
```
Doimiy ishlashi uchun `pm2 start npm --name elib -- start` yoki systemd xizmatidan foydalaning. HTTPS bilan Nginx orqasida ishlatilsa `.env` da `SECURE_COOKIES=true` va `TRUST_PROXY=true` qo‘ying.

`.env` dagi asosiy sozlama:
```
DATABASE_URL=postgres://elib:kuchli-parol-yozing@127.0.0.1:5432/elibrary
```
Jadvallar server birinchi marta ishga tushganda avtomatik yaratiladi (yoki `npm run migrate`).

### Birinchi sozlash
1. Administrator bilan kiring → **Sozlamalar**: OTM nomi, prorektorlar va bo‘lim boshliqlari (PDF imzo joylarida chiqadi).
2. **Kafedralar** → kafedra, fakultet, dekan F.I.Sh.
3. **O‘quv yillari** → masalan, `2026-2027`, «Joriy» belgisi bilan.
4. **Foydalanuvchilar** → kafedra mudiri va o‘quv bo‘limi xodimi. O‘qituvchilarni mudir qo‘shadi yoki ular o‘zi ro‘yxatdan o‘tib, mudir tasdig‘ini kutadi.
5. Mudir **Fanlar** va **Guruhlar** ro‘yxatini to‘ldiradi; har bir fan sahifasida sillabus va fan dasturi yuklanadi.

### Demo ma’lumotlar bilan sinab ko‘rish
```bash
npm install
npm run seed
npm start          # http://localhost:3000
```
Loginlar: `admin`, `jumayev` (kafedra mudiri), `rahimov`, `karimova`, `tursunov` (o‘qituvchi), `oquv` (o‘quv bo‘limi). Parol: `Demo2026!`. Demo ma’lumotlarni ish bazasiga yuklamang.

### Testlar
Testlar alohida bazada ishlaydi va uni har safar tozalaydi (nomi `_test` bilan tugashi shart):
```sql
CREATE DATABASE elibrary_test OWNER elib;
```
```bash
TEST_DATABASE_URL=postgres://elib:PAROL@127.0.0.1:5432/elibrary_test npm test
```

### Zaxira nusxa
```bash
pg_dump -Fc -U elib elibrary > elibrary_$(date +%F).dump      # baza
pg_restore -c -U elib -d elibrary elibrary_2026-10-18.dump   # tiklash
```
`uploads/` papkasini (fayllar) ham muntazam nusxalang. Windows’da pg_dump `C:\Program Files\PostgreSQL\16\bin\` ichida.

## Tuzilishi
```
src/app.js, server.js     Express ilova va server
src/db.js                 PostgreSQL: ulanishlar puli, tranzaksiyalar, sxema migratsiyalari
src/routes/               auth, dashboard, plan, calendar, works, library, reports, admin,
                          catalog (fanlar, sillabus/fan dasturi, guruhlar), teachers, myworks, monitoring
src/lib/                  security (parol, CSRF, cheklov), perms (ruxsatlar), repo (hisob-kitob), form, upload,
                          session-store (PostgreSQL sessiyalari)
src/pdf/                  engine (jadval dvigateli), ishreja, kalendar, yakuniy (+ Liberation Serif shrifti)
src/views/                EJS shablonlar
public/                   CSS, JS, shriftlar, rasmlar (universitet fotosurati)
scripts/                  migrate, seed, create-admin, init-env
test/                     avtomatik testlar
```


## Telegram botni sozlash

1. Telegram’da [@BotFather](https://t.me/BotFather) → `/newbot` → bot nomi va foydalanuvchi nomini kiriting (masalan, `dtpi_kutubxona_bot`). BotFather token beradi.
2. `.env` fayliga qo‘shing:
   ```
   TELEGRAM_BOT_TOKEN=123456789:AA...
   APP_URL=http://192.168.1.10:3000
   ```
   `APP_URL` — xodimlar tizimni ochadigan manzil (xabarlardagi «Tizimda ochish» havolasi uchun).
3. Serverni qayta ishga tushiring. Konsolda `Telegram bot ishga tushdi: @...` chiqadi; holatini Boshqaruv → Zaxira nusxalar sahifasidagi «Telegram bot» blokida ko‘rasiz.
4. Har bir xodim o‘zi ulaydi: Profil → «Telegram’ni ulash».

Token — maxfiy kalit: uni hech kimga bermang va GitHub’ga yuklamang (`.env` fayli `.gitignore` da).

## Zaxira nusxalar haqida

- Saqlash joyi: `BACKUP_DIR` (standart: `data/backups`). Ishonchlilik uchun boshqa diskni yoki tarmoq papkasini ko‘rsating va nusxalarni vaqti-vaqti bilan serverdan tashqariga ko‘chirib turing.
- Nusxada barcha foydalanuvchilar ma’lumotlari (parol xeshlari ham) bor — begonalarga bermang.
- Boshqa serverga ko‘chirish: yangi serverda tizimni o‘rnating → administrator bilan kiring → Zaxira nusxalar → faylni yuklang → «Tiklash».
