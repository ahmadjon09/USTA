# Reja

Tartib: dizayn tokenlari → umumiy komponentlar → ilova tuzilmasi va navigatsiya → sahifalar (bittadan) → Topics → ishlash → yakuniy tekshiruv.
Har bosqich tugagach tekshiriladi va commit qilinadi. Bir fayl refaktori va redizayni alohida commitda.

| # | Bosqich | O‘zgaradi | Buzilishi mumkin | Tekshiruv |
|---|---|---|---|---|
| 0 | Hujjat (bu bosqich) | `docs/*` | — | fayllar mavjud, manbalar bor |
| 1 | Baseline o‘lchovi | `docs/AUDIT.md` (raqamlar) | — | `npm ci`, `npm run build`, bundle hajmi, Playwright so‘rovlar soni |
| 2 | Tokenlar | `app/globals.css` (`@theme`, `:root`, dark), tokenlar fayli | Eski CSS o‘zgaruvchilar (`--bg`, `--lime`) ishlatilgan joylar | build, 3 o‘lchamda screenshot taqqoslash |
| 3 | Umumiy komponentlar | `components/ui/*`: Button, Input, Select, Modal (route-based), Table, Toast, Sidebar | API o‘zgarishi: barcha chaqiruvchilar bir commitda | unit testlar, typecheck, Playwright |
| 4 | Ilova tuzilmasi va navigatsiya | `service-app.tsx` bo‘laklari, yon panel, pastki tab-bar | `?view=`, `?modal=` URL lar | sahifa ro‘yxati (A, B, C) |
| 5 | Sahifalar (birma-bir) | overview, equipment, organizations, team, reports, settings, statistics, login, crm, q | Ruxsat tekshiruvi, eksport, forma yuborish | PAGES.md dagi har bir band |
| 6 | Topics | `topics/src/*` (ro‘yxat, mavzu, kompozitor, kontekst menyu, swipe) | Ofllayn kesh, sessiya, polling o‘rniga yangilash | Playwright 360/768/1440, light/dark |
| 7 | Ishlash | so‘rovlarni birlashtirish, cursor pagination, debounce, index (additive migration), lazy route | Migratsiya xavfi: faqat qo‘shish, o‘chirish yo‘q | oldin/keyin raqamlar |
| 8 | Yakuniy tekshiruv | `docs/PROGRESS.md`, screenshotlar, detektor | — | build, lint, typecheck, test, e2e |

Har bosqich uchun test: jiddiy xato tuzatilsa, unit yoki e2e test qo‘shiladi.
Tekshirib bo‘lmagan band `[!]` bilan sabab bilan belgilanadi.

## Holat (bu ishlash oxiri)

| # | Holat | Izoh |
|---|---|---|
| 0–1 | Tugallangan | Hujjat va baseline (`AUDIT.md` §9). |
| 2 | Tugallangan | Tokenlar; elevatsiya va status tokenlari. |
| 3 | Tugallangan | `Button`, `Field`, `Input`, `Select`, `Table`, `Toast`, `Modal` (`components/ui/modal.tsx`), `AppSidebar`. Telefon maydoni `Field` bilan bog‘langan (`aa42ea9`). |
| 4 | Qisman | Yon panel va pastki tab-bar tekshirildi; `?view=`/`?modal=` URL lari saqlangan. Ilova tuzilmasining qolgan bo‘laklari (`service-app.tsx`) hali katta. |
| 5 | Qisman | Login, overview, equipment, organizations, team, reports, settings, statistics, CRM: 360/768/1440 × light/dark tutun tekshiruvi 0 xato, 0 siljish, 44 px dan kichik 0. Har bir forma va tugma alohida ko‘rib chiqilmagan (34 forma). |
| 6 | Qisman | Topics: telefon va 1440 qurilma paneli, ofllayn banner va launch kartasi tekshirildi. Kompozitor, qoralamalar, javob yuborish: backend yo‘q (DECISIONS 17). Rasm ko‘ruvchi: demo qurilmada bosiladigan rasm yo‘q. |
| 7 | Bajarilmagan | Ishlash: sahifalash, indekslar, dedup, jonli yangilanish. Prod o‘lchovi demo rejimida mumkin emas (403 `FORBIDDEN_HOST`). |
| 8 | Bajarilmagan | Yakuniy tekshiruv: detektor topilmalari (51 ta qoldi), Expo, xavfsizlik audit, to‘liq e2e. |
