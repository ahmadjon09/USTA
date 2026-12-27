# Sahifalar va holatlar ro‘yxati

Manba: `app/` marshrutlari, `components/service-app.tsx` ko‘rinish kaliti (`?view=`),
`components/app-modals.tsx` va `url-modal` (`?modal=`), `topics/src/location.ts`
(`?district=&organization=&device=`), `lib/server/router.ts` (API).
Har bandni 360 / 768 / 1440 px va light / dark rejimida tekshirish kerak.
Belgilash: `[ ]` tekshirilmagan, `[x]` Playwright bilan o‘tdi, `[!]` tekshirib bo‘lmadi (sabab yoziladi).

Rollar: **admin**, **xodim** (staff). Ruxsat tekshiruvi serverda (`lib/server/router.ts`).

## A. Marshrutlar (App Router)

- [ ] `/login` (`app/login/page.tsx`) — hamma. Demo rejim belgisi. Holatlar: forma, xato, yuklanmoqda.
- [ ] `/` (`app/page.tsx`) — kirgan foydalanuvchi; `?view=` va `?modal=` bilan ishlaydi. Kirmagan bo‘lsa `/login`.
- [ ] `/crm` (`app/crm/page.tsx`) — kirgan. Tuman filtri, kursor bilan “keyingi” sahifa (`?before=`). Bo‘sh holat.
- [ ] `/crm/records/[id]` (`app/crm/records/[id]/page.tsx`) — kirgan. Topilmasa `notFound`.
- [ ] `/q/[token]` (`app/q/[token]/page.tsx`) — ochiq (QR). Ommaviy holat sahifasi. Token noto‘g‘ri bo‘lsa 404.
- [ ] `/topics` (Vite SPA, `topics/`) — faqat admin. Quyida B bo‘limi.
- [ ] `/api/*` — 28 ta yo‘nalish marshruti (`lib/server/router.ts`) va `app/api/[...path]/route.ts`, `app/api/telegram/forum/route.ts`. API o‘zgarsa, chaqiruvchilar bir commitda yangilanadi.

## B. Ilova ichidagi ko‘rinishlar (`/?view=`)

Yon panel (desktop) va pastki tab-bar (mobil) bir xil bandlarni ko‘rsatadi.

- [ ] `overview` — Boshqaruv paneli (xodim va admin). Statistika kartalari, grafiklar, faollik ro‘yxati. Bo‘sh va yuklanmoqda holatlari.
- [ ] `equipment` — Qurilmalar jadvali. Qidiruv, filtr, saralash, qator bosilganda tafsilot modali. Bo‘sh holat.
- [ ] `organizations` — Tashkilotlar ro‘yxati (admin va xodim). Tahrirlash modali (`organization`).
- [ ] `team` — Xodimlar (faqat admin). Qo‘shish, holat, o‘chirish modallari.
- [ ] `reports` — Hisobotlar, eksport (`export` modali).
- [ ] `settings` — Sozlamalar (lazy chunk): profil, parol, til, ehtiyot qismlar, ilova sozlamalari.
- [ ] `statistics` — Admin statistikasi (faqat admin, lazy chunk).

## C. Modallar (`/?modal=`)

Har bir modal URL bilan ochiladi; Orqaga tugmasi uni yopadi. Ro‘yxat `components/app-modals.tsx` dan.

- [ ] `menu` — mobil menyu (ochiladi, lekin modal sifatida ko‘rinmaydi; yopiladi).
- [ ] `add` — yangi qurilma qabul qilish formasi (ovoz yordamchisi bilan).
- [ ] `equipment` + `id` — qurilma tafsiloti (tahrirlash, holat, izoh, rasm).
- [ ] `edit` + `id` — qurilmani tahrirlash.
- [ ] `profile` — profil (avatar, ism, telefon).
- [ ] `password` — parolni o‘zgartirish.
- [ ] `scan` — QR skaner.
- [ ] `export` — eksport formasi.
- [ ] `worker` — yangi xodim (admin).
- [ ] `worker-status` + `id` — xodim holati (admin).
- [ ] `worker-delete` + `id` — xodimni o‘chirish tasdig‘i (admin).
- [ ] `organization` + `id` — tashkilot tahriri.
- [ ] `notifications` — bildirishnomalar.
- [ ] `help` — yordam.
- [ ] `csv-analysis` — nafaqaga chiqarilgan; `?modal=csv-analysis` hech narsa ko‘rsatmaydi (tekshirish: yopiladi/bo‘sh qaytadi).

Qo‘shimcha: `components/forms/*` (qurilma formasi, profil, telefon, tashkilot, yuklash, QR, eksport, ovoz yordamchisi), `components/public-status-view.tsx`, `components/organizations-directory.tsx`.

## D. Mavzular (Topics, `/topics/`)

Ma’lumot ierarxiyasi: tuman → tashkilot → mavzu (qurilma). Marshrut: `?district=&organization=&device=`.

- [ ] Tumanlar ro‘yxati (`topics/src/sidebar.tsx`, `DistrictPane`). Qidiruv, o‘qilmagan belgisi, oxirgi xabar, vaqt. Bo‘sh holat.
- [ ] Tashkilotlar ro‘yxati (`OrganizationPane`). Tuman ichida. Qaytish tugmasi.
- [ ] Mavzu lentasi (`topics/src/thread.tsx`). Xabarlar, sana ajratgichlari, javob, pastga tugmasi, qoralama (draft), yuklash (cursor).
- [ ] Qurilma paneli (`topics/src/device.tsx`, lazy). Holat o‘zgartirish, izoh, tasdiq, qabul foto. Demo rejimi.
- [ ] Rasm ko‘ruvchi (`topics/src/image-viewer.tsx`). Yopish, navigatsiya.
- [ ] Ofllayn holat (`cache-banner`), xato (`RetryNotice`), o‘rnatish (`promptInstall`), chiqish.
- [ ] Kirish ekrani (`launch-screen`), sessiya o‘zgarishi, admin bo‘lmagan kirish (qayta yo‘naltirish).

## E. Holatlar (har sahifa uchun)

- [ ] Yuklanmoqda (skeleton, siljimaydi)
- [ ] Bo‘sh
- [ ] Xato (sabab + qayta urinish)
- [ ] Muvaffaqiyat (toast)
- [ ] Ruxsat yo‘q (403 / qayta yo‘naltirish)
- [ ] Tarmoqsiz (ofllayn)

## F. Har bir element uchun tekshiruv

- [ ] Tugmalar bosiladi va vazifasini bajaradi (ko‘rinadigan, ishlamaydigan tugma yo‘q)
- [ ] Formalar yuboriladi, validatsiya xabarlari ko‘rinadi
- [ ] Konsolda xato yo‘q, tarmoq so‘rovlari kutilganidek (takror yo‘q)
- [ ] Klaviatura bilan yetib boriladi, fokus ko‘rinadi
- [ ] Touch target 44 px dan kichik emas (web minimum 24 px)
