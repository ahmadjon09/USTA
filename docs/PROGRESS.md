# Jarayon holati

Oxirgi yangilanish: 2026-12-27. Branch: `arena/653951ac-usta`.

Foydalanuvchi “hammasini bir yurishda” so‘radi. Bu yurishda hamma bo‘limlar tugallanmadi.
Quyida aniq holat: nima tekshirilgan, nima yo‘q.

## Bajarildi (tekshirilgan)

- [x] 2-bosqich: unslop va unslop-anything o‘rnatildi va o‘qildi; `docs/DESIGN_SYSTEM.md` (R1–R19, manbalar).
- [x] 3-bosqich (hujjat): `docs/PAGES.md`, `docs/AUDIT.md`, `docs/PLAN.md`.
- [x] Build tuzatildi (`tsconfig.json` da `skills/` chiqarildi).
- [x] Baseline o‘lchovlari (AUDIT.md 2-bo‘lim): bundle, testlar, typecheck, sahifa so‘rovlari (dev server).
- [x] Dizayn tokenlari: 775 ta rang qiymati semantik tokenlarga ulandi; `:root` va `[data-theme='dark']` (yorug‘/qorong‘i). Eski nomlar (`--bg`, `--lime`) saqlangan.
- [x] Qorong‘i rejim: sozlamalarda “Mavzu” (tizim / yorug‘ / qorong‘i). Hujjat yuklanishidan oldin qo‘llanadi (flash yo‘q). Tizim mavzusi o‘zgarsa darhol moslashadi.
- [x] Tuzatish: `.stat-card` va bir necha joy `background: white` (qorong‘i rejimda oq qolgan) → `var(--surface)`.
- [x] Tuzatish: qorong‘i rejimda asosiy tugma o‘chib qolgan (`--ink` teskarilanardi) → `--primary` token.
- [x] Tuzatish: diagramma ustunlari bir xil qora rangga tushib qolgan → `--chart-*` tokenlar.
- [x] Tuzatish: hydration ogohlantirishi (theme skripti) → `suppressHydrationWarning`.
- [x] Mavzu almashtirgich (tugma): sarlavhada va kirish sahifasida; tizim → yorug‘ → qorong‘i. `components/ui/theme-switch.tsx`. Tekshiruv: `scripts/verify/theme-switch.mjs`.
- [x] Topics (`/topics/`) qorong‘i rejim: ranglar tokenlarga o‘tkazildi, saqlangan mavzu qo‘llanadi (`topics/src/theme.ts`). Suratlar: `docs/screenshots/topics-*`. Mavzu almashtirgich Topics ichida yo‘q: tanlov asosiy ilovada qilinadi.
- [x] Testlar: `tests/theme.test.ts` (5 ta), umumiy 365 test o‘tdi; typecheck o‘tdi.
- [x] Ekran suratlari: 8 sahifa × 360/768/1440 × light/dark = 48 ta (`docs/screenshots/`), konsol xatosi 0, gorizontal siljish 0 (`docs/screenshots/results.json`).

## Tekshirilmagan / bajarilmagan


- [ ] Sahifa-bo‘yicha qayta dizayn (komponentlar, navigatsiya, formalar, modallar). Faqat tokenlar va qorong‘i rejim qilindi.
- [ ] Detektor topilmalari (79): glow-shadow, status-dot, emoji-icon, clickable-div (6), focus-removed (4), img-no-alt (mobile), unvirtualized-list (mobile). Hech biri tuzatilmagan.
- [ ] Topics (Telegram uslubi) qayta qurilmagan. Yangi tugmalar, kontekst menyu, swipe, drafts, kompozitor qo‘shilmagan.
- [ ] Ishlash: polling (30 s), cursor pagination, debounce, indekslar, takroriy so‘rovlarni birlashtirish — bajarilmagan. Faqat baseline o‘lchangan.
- [ ] Modal `csv-analysis` nafaqaga chiqarilgan kod olib tashlanmagan.
- [ ] Har sahifada ko‘rsatkichlar (klik, forma yuborish, ruxsat tekshiruvi) PAGES.md bo‘yicha tekshirilmagan; faqat ko‘rinish va konsol.
- [ ] Mobil (Expo) ilova: detektor topilmalari tuzatilmagan.
- [ ] Xavfsizlik to‘liq auditi o‘tkazilmagan.

## Baseline (AUDIT.md 2-bo‘lim ga qarang)

Sahifa-so‘rovlari (dev server, demo admin): `/` 27, `/?view=equipment` 27, `/?view=settings` 30, `/crm` 26, `/login` 54, `/topics/` 8.
Bu raqamlar tuzatishdan keyin qayta o‘lchanadi; hozircha yaxshilanish da’vo qilinmaydi.

## Topics: 2026-12-27 (qo‘shimcha)

- [x] Pastga tugmasida o‘qilmaganlar soni (`.feed-jump-count`).
- [x] Xabar menyusi: o‘ng tugma, uzoq bosish (touch), Escape, strelkalar. `topics/src/message-menu.tsx`. Birlik test: `tests/message-menu.test.ts`.
- [x] Tuzatish: uzoq bosishdan keyin keyingi oddiy bosish yutilib qolardi (`longPressed` bayrog‘i har bosishda tozalanadi). Tekshiruv: `scripts/verify/topics-menu.mjs` (right-click, Escape, long-press, tap — konsol xatosi 0).
- [ ] Menyuning vizual suratini olish (oxirgi surat qurilma paneli ochilgandan keyin olingan, menyu emas).
- [ ] Kompozitor, qoralama, javob (reply), “sozlash”: backend qo‘llamaydi — qilinmadi (DECISIONS 17).
- [ ] Uzun ro‘yxatlar uchun virtualizatsiya, polling o‘rniga SSE — keyingi bosqich.
- [x] Ishlash: Topics avtomatik yangilash 15 s oraliqqa cheklandi (`refresh-gate.ts`, test `tests/refresh-gate.test.ts`). O‘lchov: AUDIT.md 8-bo‘lim (4 → 1).
- [x] Xabar menyusi vizual tekshiruvi: `docs/screenshots/topics-menu-{desktop,mobile}.png`.
- [x] Topics qorong‘i mavzu: `--thread-*` qiymatlari `topics/src/styles.css` da bor; `.bubble-title` yorug‘ (rgb 228,237,246). Tekshiruv: `scripts/verify/topics-dark.mjs` (360/768/1440, konsol xatosi 0). Eski “qolgan” yozuvi noto‘g‘ri edi.
- [x] `.feed` emas, `.thread` fonni boshqaradi. Tekshiruv natijasi: fon rgb(14,22,32) = #0e1620 (360/768/1440), konsol xatosi 0.
- [x] Asosiy ilova so‘rovlari o‘lchandi (dev): AUDIT.md 9-bo‘lim. Yaxshilanish yo‘q, chunki o‘zgarish qilinmadi; production o‘lchovi demo rejimida mumkin emas.

- [x] uz cyrl: mavzu yorliqlari (`Мавзу`, `Тизим созламаси`, `Ёруғ`, `Қоронғи`) test bilan qulflandi (`tests/theme.test.ts`).
- [x] Tekshiruv: `tsc --noEmit` 0; `vitest` 377 test, 33 fayl, hammasi o‘tdi.
- [x] Modal + Back: mavjud URL-modal tizimi (`lib/client/navigation.ts`, `pushState` + `history.back`) tekshirildi. Tekshiruv: `scripts/verify/modal-back.mjs` — 1440 va 360 px da modal ochiladi, Back uni yopadi, URL da `modal=` qolmaydi, xato 0. Eslatma: dev rejimida Next.js “Security Insight” overlay ham `role=dialog` bo‘lib ko‘rinadi; tekshiruv uni chiqarib tashlaydi.
- [x] Holat: tashkilotlar filtrdan keyingi bo‘sh holati EmptyState + “tiklash” tugmasi bilan (`organizations-directory.tsx`). Tekshiruv: `scripts/verify/org-empty.mjs` (1440/360, xato 0). Qolgan bo‘shliqlar: docs/STATES.md.
- [x] Holat: tahrirlash modali xatosi aniq xabar + qayta urinish bilan, `role=alert` (`app-modals.tsx`). Tekshiruv: `scripts/verify/edit-error.mjs` (birinchi so‘rov 500, qayta urinishda forma ochiladi, xato 0). Bu “xato holati” uchun birinchi avtomatik tekshiruv; birlik testi qo‘shilmagan.
- [x] Ehtiyot qismlar: yuklash xatosi endi `loadFailed` sifatida saqlanadi (`providers.tsx`), ro‘yxat bo‘sh deb ko‘rinmaydi; xato holatida “qayta urinish” (`settings-spare-parts.tsx`). Eslatma: hozir hech bir UI yo‘li `ensureLoaded` ni chaqirmaydi, shuning uchun bu yashirin yo‘l uchun mustahkamlash; foydalanuvchiga ko‘rinadigan bug emas.
- [x] Ehtiyot qismlar bo‘limi “Ish joyi” yorlig‘ida (`tab=workspace`) topildi; 360/1440 px da ko‘rinadi, xato 0.
- [x] Redizayn (3-bosqich, umumiy komponentlar): `Button` dan ishlatilmagan `lime` varianti va CSS’i olib tashlandi (bir aksent qoidasi); yuklanishda `aria-busy`. Test: `tests/button.test.ts` (2 ta).
- [x] Redizayn (3-bosqich, `Field`): label endi yerli input/select/textarea ga `htmlFor` bilan bog‘lanadi; xato `role=alert` va `aria-invalid`, `aria-describedby` bilan bog‘lanadi. Telefon maydoniga `aria-label` (tashqi label bo‘lmagan joylarda nomsiz edi). Testlar: `tests/field.test.ts` (3). Tekshiruv: `scripts/verify/field-check.mjs` — 10/10 maydon nomli, 360/1440 da gorizontal siljish yo‘q, xato 0.
- [x] Redizayn (3-bosqich, `Input`/`Select`): maydon balandligi 41 → 44 px (input, textarea, select); telefon maydoni matni 11 → 14 px, placeholder 10 px olib tashlandi (12 px); fokus halqasi tokenli (`--focus`), qattiq yashil rang olib tashlandi. Tekshiruv: `scripts/verify/field-size.mjs` — telefon maydoni tashqi o‘ram 44 px; ichki input 42 px; konsol xatosi 0.
- [x] Redizayn (3-bosqich, `Modal`): dialog nomi ko‘rinadigan sarlavha orqali (`aria-labelledby`); yopish tugmasi 44×44 px (mobil qoidalar ustidan). Tekshiruv: `scripts/verify/modal-a11y.mjs` — nom to‘g‘ri, Tab 25 marta dialog ichida, Escape yopadi, fokus qaytadi, xato 0 (360/1440).
- [x] Redizayn (4-bosqich, navigatsiya): yon panel havolalari 44 px (`.nav-item`), yig‘ish tugmasi 44×44, logo havolasi 44 px, “Qisqa qo‘llanma” 44 px. Pastki tab-bar 5 ta element, ~50 px (oldindan to‘g‘ri). Tekshiruv: `scripts/verify/nav-check.mjs` — ko‘rinadigan navigatsiya elementlari 360 va 1440 da: 44 px dan kichik 0, nomsiz 0, joriy sahifa belgilangan. Skrinshot: `docs/screenshots/nav-1440.png`.
- [x] Redizayn (nishonlar): umumiy `.icon-button` 30/34/40 → 44 px; `.button` 37 → 44; `.lang-select-trigger` 32 → 44; `.row-more` 24 → 44. Tekshiruv: `scripts/verify/targets-scan.mjs` — 44 px dan kichik ko‘rinadigan elementlar, 1440 px equipment: 23 → 8; 360 px: 11 → 6. Gorizontal siljish: `scripts/verify/overflow-check.mjs` — 6 sahifa × 2 o‘lcham, hammasi 0. Qolganlari: `.button-secondary` (360 da 8), `team-phone`, `team-delete`, `topbar-avatar`, va klasssiz tugmalar (1440 da 17).
- [x] Nishonlar: breadcrumb 360 px da yashirildi (sarlavha bilan takrorlanardi); jamoa havolalari, o‘chirish, avatar, CRM havolalari va filtrlar, “Qurilmalarni ko‘rish”, tashkilot kartasi tugmasi, bildirishnoma, eksport va filtr chiplari 44 px. CRM moduli: `#426638` va `--lime-light` tokenlarga o‘tkazildi. Natija: 146 → 3 (AUDIT.md 10).
- [x] Nishonlar: qolgan 3 ta tuzatildi (logotip tugmasi, kirish tugmasi, jamoa tahrirlash eni). Natija: 146 → 0 (14 o‘lchov). AUDIT.md 10.
- [x] Kirish sahifasi (`/login`): anonim tekshiruv `scripts/verify/login-check.mjs` (360/768/1440 × açık/tun). Tuzatildi: til tanlash 34 → 44 px; telefon ichki maydoni va davlat tanlash 44 px; demo-kirish tugmasi 44 px; telefon ichki maydonida ikkinchi fokus ramkasi olib tashlandi (ikki chegara ko‘rinardi). Natija: 44 px dan kichik 0, gorizontal siljish 0, konsol xatosi 0.
- [x] Qoralama PR ochildi: #65 (`main` ga, draft). Birlashtirilmagan.
- [x] Forma xatolari (xodim formasi, `Field` native maydoni): bo‘sh yuborishda har bir majburiy maydonda matnli xato, `aria-invalid`, `role="alert"` (360 va 1440 px; `scripts/verify/worker-form.mjs`).
- [x] Forma xatolari (qurilma qo‘shish formasi): nom maydoni (`equipment-name-input.tsx`) va tashkilot maydoni (`organization-input.tsx`) bo‘sh yuborilganda matnli xato, `aria-invalid`, `role="alert"` va fokus oladi. Tekshiruv: `scripts/verify/form-errors.mjs` (360 va 1440: 1 xato, fokus `_r_1_`, sahifa xatosi 0).
- [x] Redizayn 3-bosqich (qisman): `Input` va `Select` primitivlari (`129f6ff`), 15 ta native `<select>` ularga o‘tkazildi (`fbbdd03`). Testlar: `tests/controls.test.ts`. Hali: native `<input>` lar hali `Input` ga o‘tkazilmagan; `Table`, `Toast`, `Modal`, `Sidebar` yo‘q.
- [x] Native `<input>` lar `Input` ga o‘tkazildi (31 joy, 17 fayl). `Field` endi `Input`/`Select` ni native deb tanaydi; `aria-invalid` saqlanadi. Testlar: 388.
- [x] `Toast` primitivi: xato `role="alert"`, muvaffaqiyat `role="status"`; yopish tugmasi 44 px (oldin 21 px). Testlar: `tests/toast.test.ts` (3). `Table` hali yo‘q.
- [x] Nishonlar: 6 marshrut × 360/1440 px skan: 44 px dan kichik 0, nomsiz tugma 0. Kirish sahifasi: 6 kombinatsiya, 0.
- [~] Dashboard va tashkilotlar xato holati: ota yo‘l `app/error.tsx` (birlik testi `tests/error-page.test.ts`); brauzerda in’ektsiya hali yo‘q.
- [x] `Table` primitivi (`table-scroll` konteyneri, `loading` → `is-loading` + `aria-busy`); qurilmalar jadvali va statistika jadvali unga o‘tkazildi. Testlar: `tests/table.test.ts` (3). Tekshiruv: `scripts/verify/table-rows.mjs` — 8 qator, 360/1440, xato 0.
- [x] `Modal` (marshrut asosida): `URLDrivenModal` `components/ui/modal.tsx` ga ko‘chirildi; `components/url-modal.tsx` eski import uchun qayta eksport. Tekshiruv: `modal-a11y.mjs` (360/1440, xato 0), `modal-back.mjs`. `Sidebar` hali inline (`service-app.tsx`), 4-bosqichda ajratiladi.
- [x] `Sidebar`: yon panel `service-app.tsx` dan `components/sidebar.tsx` (`AppSidebar`) ga ajratildi; holat props orqali. Tekshiruv: `nav-check.mjs` (360: 5, 1440: 11 element, 44 px dan kichik 0), `sidebar-actions.mjs` (nav, yig‘ish/yoyish, profil modali, mobil menyu; xato 0). Plan 3-bosqich tugadi.
- [x] Sahifalar tutun tekshiruvi (4/5/6 bo‘limlari qisman): `pages-smoke.mjs` 108 tekshiruv — 0 xato, 0 siljish, 44 px dan kichik 0 (tuzatildi: modal tugmalari, eksport chiplari, AI maydon tugmasi, matnli tugmalar, Topics filtr/ikonka/xabar tugmalari, QR tugmasi 768 px). Natija `docs/PAGES.md` G bo‘limi. Qolgan: `[!]` bandlar (ID/token kerak, Topics kompozitor backend yo‘qligi sabab).
- [x] Mobil navigatsiya (4-bosqich): pastki tab-bar 360 px da 4 ko‘rinishda ko‘rinadi, 63 px, 5 tugma, hammasi 44 px dan katta, pastki chetda; pastki kontent tab-bar ostida qolmaydi (`scripts/verify/tabbar-check.mjs`); topbar gorizontal siljishi 0; konsol xatosi 0.
- [x] Qurilmalar holatlari (5/E bandi): bo‘sh, yuklanmoqda, xato+qayta urinish 360/1440 da tekshirildi. Topildi va tuzatildi: filtr bekor qilinganda jadval bo‘sh qolardi (SWR `fallbackData`). Tekshiruv: `scripts/verify/equipment-states.mjs`.
- [x] Tashkilotlar va hisobot eksporti holatlari: bo‘sh + tiklash (360/1440), eksport xatosi toast va tugma qayta yoqilishi bilan (`export-error.mjs`). Jamoa sahifasi: holat ma’lumoti server snapshot, admin har doim ro‘yxatda — bo‘sh holat kerak emas.
- [x] Topics qurilma paneli (1440): ochiladi, forma bor, yopiladi, 44 px dan kichik 0 (telefon havolasi `detail-facts a` 44 px). [!] 360 px yo‘li va rasm ko‘ruvchi brauzerda tekshirilmadi (sabab PAGES D).
- [x] Topics telefon yo‘li (360): tuman URL → tashkilot → xabar → qurilma paneli; yopiladi; URL qaytadi; 44 px dan kichik 0; xato 0 (`topics-phone.mjs`). Oldingi “tekshirilmadi” holati yopildi: xabar tugmasi tashkilot tanlangandan keyin ko‘rinadi.
- [x] Topics ofllayn holati: keshli banner (360/1440), oldindan onlayn tashrifdan keyin ofllayn ochilish launch kartasi (qayta urinish tugmasi 44 px — tuzatildi, `retry-notice` va `launch-back`). [!] Birinchi tashrif ofllaynda SW kerak (kutilgan cheklov). O‘rnatish maslahati tekshirildi.
- [x] Telefon maydoni (qurilma formasi): `Field` telefon komponentini yerli boshqaruv deb tanaydi (`PhoneField.nativeControl`); xato matni telefon inputiga `aria-invalid` va `aria-describedby` bilan bog‘landi. Oldin xato ko‘rinardi, lekin inputga bog‘lanmagan edi. Testlar: `tests/field.test.ts` (4). Tekshiruv: `scripts/verify/equipment-phone.mjs` — 360/1440, `aria-invalid=true`, “Telefon raqamini tekshiring”, xato 0. Eslatma: skript formadagi `required` tekshiruvini o‘chiradi (bo‘sh name yuborishni to‘xtatardi), shuning uchun faqat JS telefon tekshiruvi sinaladi.
- [x] Tutun, 1440 px (light va dark) va 768 px (light): `pages-smoke.mjs` — 0 xato, 0 siljish, 44 px dan kichik 0. Oldingi “768 da marshrutiga 1 ta kichik tugma” holati yopildi (maqsad tuzatishlaridan keyingi qayta o‘lchov).
- [x] Qolgan `equip-clear-debug.mjs` o‘chirildi. `vitest`: 396 test o‘tdi, `tsc --noEmit` 0.
- [x] Ish daraxti toza; barcha o‘zgarishlar pushed, PR #65 qoralama holatida (birlashtirilmagan).
- [ ] Bajarilmagan (sabab bilan): Topics rasm ko‘ruvchisi (demo qurilmada rasm yo‘q); Topics kompozitor/qoralama/javob (backend yo‘q); ishlash o‘lchovi (demo rejim 403); Expo; xavfsizlik audit; 34 formaning har birining qo‘lda tekshiruvi; detektor topilmalari (51).
- [~] Dashboard va tashkilotlar server xatosi (in’ektsiya): `scripts/verify/server-error-inject.mjs` — /api/ GET 500, 360/1440. Natija: 0 client so‘rovi, xato yo‘q, sahifa odatdagidek. Sabab: ma’lumot server render qilinadi; `app/error.tsx` ni tashqi tarmoq in’ektsiyasi bilan ishga tushirib bo‘lmaydi. Faqat birlik testi (`tests/error-page.test.ts`) bilan tasdiqlangan. Skrinshotlar: `docs/screenshots/server-error-*.png`.
- [x] Maydon va tugmalar (login va ichki sahifalar): parol ko‘z tugmasi maydon markaziga tushirildi (oldin 5 px pastda; `.login-password` top/bottom 0, 44 px). Tekshiruv: `scripts/verify/input-button-align.mjs` — markaz farqi 0.
- [x] Barcha matnli maydonlar 44 px, ichki masofa 10/12: 360 px da 45–48 px sakrashi bekor qilindi (mobil `min-height` 45/46 olib tashlandi, shrift 16 px saqlandi; `line-height` 1.25); sozlamalar modulidagi `.field input/select` 46 px → 44 px; `.ui-select` aniq 44 px. Tekshiruv: `scripts/verify/control-audit.mjs` — ko‘rinadigan input/select 44 px (360/1440).
- [x] Sozlamalar “Kichik/Standart/Katta” segmenti: tugmalar 44 px, ichki 4 px masofa olib tashlandi (ko‘rinish toza).
- [~] Sahifalash (26 px) va taklif chiplari (28 px): ko‘rinadigan o‘lcham o‘zgarmadi, bosish sohasi markazda 44 px (`::after`). Tekshiruv: `scripts/verify/hit-area.mjs` — 48/48 nuqta to‘g‘ri tugmaga. Audit ko‘rinadigan qutini o‘lchaydi, shuning uchun bu ikkisi u yerda hali kichik ko‘rinadi.
- [x] Regressiya: `tsc` 0, `vitest` 396, `login-check` 0 xato, `overflow-check` 0, `pages-smoke` 360 light 0 xato/0 siljish.
- [x] Kirish sahifasi demo bloki masofasi: tugmadan demo kartagacha 25 → 16 px; karta–izoh 11 → 8 px. Sabab: `.login-form-wrap > p` (11 px) qoidasi `.demo-disclaimer` ni bekor qilardi; aniq tanlovchi qo‘shildi. Tekshiruv: `scripts/verify/demo-spacing.mjs` (360/1440: 16 / 8), `login-check.mjs` 0 xato, 0 siljish.
- [x] Tashqi masofa (margin) auditi: `scripts/verify/margin-audit.mjs` — 9 sahifa/modal × 360/1440. Natija: input, select, textarea va tugmalarning o‘z margin’i 0 (oraliq konteyner gap bilan boshqariladi). Istisnolar niyatli: “9 ta qurilma egasini kutmoqda” kartasi (`.ready-notice`, 20 px ichki chekka). Ochiq masala: `.field` pastki masofasi formalar bo‘yicha farq qiladi — 0, 15, 18, 19 px (`.field` 15 px parolda, 18 px qo‘shish modalida, 19 px kirishda). Bu dizayn qarori: bitta token tanlansa, barcha formalarda o‘zgartiriladi (hozircha o‘zgartirilmadi).
- [x] Maydonlar orasidagi masofa birlashtirildi: kirish 19 → 18 px, parol formasi 15 → 18 px (modal bilan bir xil). Qaror: `docs/DECISIONS.md` 22. Tekshiruv: `margin-audit.mjs` — 15/19 px qolmadi; `login-check` 0 xato, 0 siljish.
- [x] Maydon ritmi (`scripts/verify/field-rhythm.mjs`): profil va xodim formalari `.profile-fields` gap 19 → 18 px (DECISIONS 22). Natija: login, profil, parol, xodim — hammasi 18 px; qo‘shish modali 17–18 (subpiksel yaxlitlash). [!] Sozlamalar sahifasi 20–22 px (o‘z grid tartibi): DECISIONS 22 ga kiritilmagan; alohida qaror kerak.
- [x] Sozlamalar “Afzalliklar” gridi: qator masofasi 22/20 → 18 px (DECISIONS 22 ga kiritildi). `field-rhythm.mjs`: 18 px. `pages-smoke.mjs` 360 va 1440 light: 36 tekshiruv, 0 xato, 0 siljish, 44 px dan kichik 0. Shu bilan `.field` ritmi bo‘yicha ochiq masala yopildi.
- [!] PR #65 birlashtirilmadi. Sabab: Cloudflare “Workers Builds: usta” va “Workers Builds: xolt” bu branchda FAILURE (`main` da SUCCESS). GitHub Actions (Web testlar, Android APK) o‘tdi. Mahalliy tekshiruv o‘tdi: `npm run build` (OpenNext), `npm run topics:prepare`, `tsc`, `vitest`. Cloudflare build logi sandboxdan ko‘rinmaydi (`api.cloudflare.com` ruxsat etilmagan), shuning uchun aniq sabab noma’lum. Birlashtirish `main` ga production deploy olib kelishi mumkin; tekshiruv tugamaguncha to‘xtatildi. PR draft holatida qoldi.
