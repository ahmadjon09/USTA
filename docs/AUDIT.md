# Audit (2-bosqich: o‘lchov va topilmalar)

Sana: 2026-12-27. Branch: `arena/653951ac-usta`. Baza: `0736999`.

## 1. Detektor natijasi (baseline)

Buyruq:
`node skills/unslop-anything/skills/unslop-anything/scripts/detect.js app components topics/src lib mobile/src --json`

Natija: 79 topilma, exit code 2 (topilma bor). Taqsimot:

| Qoida | Soni | Eslatma |
|---|---|---|
| glow-shadow | 17 | soyalar va yorug‘lik effektlari |
| status-dot | 10 | dekorativ nuqtalar yorliq yonida |
| emoji-icon | 8 | UI matnida emoji (masalan `app/crm/page.tsx:78`) |
| clickable-div | 6 | `equipment-details.tsx:233`, `equipment-table.tsx:259,365,391`, `providers.tsx:434`, `service-app.tsx:210` — klaviatura bilan yetib bo‘lmaydi |
| template-punctuation | 5 | “·” bilan meta, o‘q belgisi tugma yorlig‘ida |
| icon-tile | 5 | ikonka kvadratda |
| focus-removed | 4 | `globals.css:82, 7232, 7297, 7363` — fokus halqasi o‘chirilgan |
| keyboard-cover | 4 | klaviatura ekranni yopishi mumkin |
| unvirtualized-list | 4 | mobile: `EquipmentForm.tsx:170`, `EquipmentDetail.tsx:176`, `Overview.tsx:39`, `Settings.tsx:245` |
| img-no-alt | 3 | mobile: `EquipmentForm.tsx:224`, `EquipmentDetail.tsx:192,297` |
| default-font | 3 | Inter yagona shrift |
| token-sprawl | 3 | ranglar va o‘lchamlar token emas, to‘g‘ridan-to‘g‘ri yoziladi |
| sparkle-icon | 4 | AI/sparkle belgilari |
| hover-scale | 1 | |
| glass-everywhere | 1 | |
| tracked-caps-label | 1 | `.nav-group-label` harflar orasi |

Tasdiqlangan muhim topilmalar (kod o‘qib tekshirildi):
- `app/globals.css` 7466 qator; bir CSS faylda barcha sahifalar. Sahifa va komponent uslublari aralash.
- `#` ranglar (hex) komponent va CSS ichida tarqalgan; token tizimi yo‘q (faqat `:root` da 8 ta o‘zgaruvchi).
- Topics `app.tsx`: 30 soniyalik polling (`UPDATE_MS`) + `focus`, `visibilitychange`, `online` da qayta yuklash. Server yukini kamaytirish uchun SSE yoki cursor-delta kerak.
- Hajm (qator): `lib/server/d1-repository.ts` 1685, `lib/server/demo-repository.ts` 1327, `components/settings-view.tsx` 935, `components/equipment-details.tsx` 946, `components/service-app.tsx` 654, `topics/src/thread.tsx` 688, `topics/src/device.tsx` 690, `components/providers.tsx` 482 (kontekstlar aralash).
- `app/layout.tsx` themeColor `#f7f8f5`, Topics `#f8fbff`: ikki xil brend rangi.
- Topics sahifasi `Thread` va `Device` lazy emas (device lazy, thread emas).
- Mobil (Expo) ilovada ro‘yxatlar virtualizatsiyasiz.
- Modal `csv-analysis` nafaqaga chiqqan, lekin kod hali bor (`app-modals.tsx:380`). Dead code.
- Xavfsizlik: rate limit mavjud (`lib/server/security.ts`), auth `AUTH_LIMITER` 8 so‘rov. Lekin har ikki karta (kirish) va API uchun to‘liq audit hali o‘tkazilmagan: “tekshirilmagan” deb qayd etiladi.

## 2. Bundle va so‘rovlar (baseline)

O‘lchangan (2026-12-27, `npm ci`, `npm run build`, `npm run topics:build`, `0736999` + tsconfig tuzatish):

| Ko‘rsatkich | Qiymat |
|---|---|
| Next.js client JS (`.next/static/**/*.js`), xom | 2 652 406 B (≈2.53 MiB) |
| Next.js client JS, gzip -9 | 750 750 B (≈733 KiB) |
| OpenNext worker (`.open-next/worker.js`) | 4 KB (yuklovchi, asosiy kod `.open-next` ichida) |
| Topics SPA JS (`public/topics/assets/*.js`), xom | 289 689 B (≈283 KiB) |
| Topics SPA JS, gzip -9 | 92 135 B (≈90 KiB) |
| Sahifalar | `/`, `/crm`, `/crm/records/[id]`, `/login`, `/q/[token]`, `/_not-found` (hammasi dinamik, server-rendered) |
| Testlar | 28 fayl, 361 test — o‘tdi |
| Typecheck | o‘tdi |
| Lint | skript yo‘q (`package.json` da `lint` yo‘q) |

Requests per page va load time: **hali o‘lchanmadi** (Playwright brauzer o‘rnatilishi 3-bosqichda). Bu raqamlar o‘lchanmaguncha “yaxshilandi” deb yozilmaydi.

Topilma: build paytida `skills/` klonidagi `.tsx` fayllar TypeScript loyihasiga kirib, typecheck va build’ni buzardi. `tsconfig.json` exclude ga `skills` qo‘shildi (alohida commit).

## 3. Boshqa topilmalar (to‘liq audit hali emas)

- Takroriy API chaqiruvlar: `useResource` keshi bor (Topics). Asosiy ilovada (`service-app.tsx`) `bootstrap` va alohida sahifa so‘rovlari takrorlanishi mumkin; o‘lchash kerak.
- N+1: `lib/server/d1-repository.ts` ichida tsikl ichida so‘rov bor-yo‘qligi hali tekshirilmagan.
- Indekslar: `db/` ichida qaysi so‘rov uchun index yo‘qligi tekshirilmagan.

## 4. Detektor: oldin / keyin (2026-12-27)

| Qoida | Oldin | Keyin | Izoh |
|---|---|---|---|
| focus-removed | 4 | 2 | `.tools-popover-item` va maydonlar tuzatildi. Qolgan 2 — ro‘yxat konteynerlari (`.lang-select-list`, `outline` fokusga olinmaydi, fokus variantlarga o‘tadi). |
| img-no-alt | 3 | 0 | mobil (Expo): `accessibilityLabel` qo‘shildi (kompilyatsiya qilinmadi, sintaksis o‘qildi). |
| emoji-icon | 8 | 6 | CRM: ⚠️ ikonkaga almashdi. Qolgani Telegram xabar matnlari (`lib/server/telegram*.ts`) — Telegram’da emoji oddiy matn; UI emas, qoldirildi. |
| clickable-div | 6 | 5 | jadval qatori: Space bilan ham ochiladi (`isActivationKey`). Qolgan 5: `dropdown-dismiss` va `mobile-nav-backdrop` fon qatlamlari (sichqoncha uchun, `aria-hidden`); `providers.tsx` — noto‘g‘ri aniqlash (SWR konfiguratsiyasi); `equipment-details` va `equipment-table` ichidagi `div`lar tekshirilmagan. |
| Jami | 79 | 70 | |

Qolgan asosiy topilmalar (keyingi bosqich): glow-shadow 17, status-dot 10, keyboard-cover 4, unvirtualized-list 4 (mobil), template-punctuation 5, default-font 3, icon-tile 4.

## 5. Soyalar (glow-shadow) — 2026-12-27

- `app/globals.css`: 22 ta rangli/yumshoq soya neytral elevation tokenlariga (`--elev-1..3`) o‘tkazildi. Yorug‘: rgb(20 30 20) asosida; qorong‘i: qora, kuchliroq.
- Halqa (`0 0 0 Npx`) va `inset` soyalar (fokus, tanlangan holat) o‘zgarmadi.
- Qolgan glow: `components/settings-view.module.css` (5) va `topics/src/styles.css` (8) — keyingi bosqichda.
- Ekran tekshiruvi: overview va equipment, 1440/360 px, light/dark — konsol xatosi yo‘q.

## 6. Soyalar: to‘liq (2026-12-27)

- `components/settings-view.module.css` (8 ta) va `topics/src/styles.css` (7 ta) ham `--elev-*` tokenlariga o‘tkazildi. Topics o‘z o‘zgaruvchilarini (yorug‘/qorong‘i) oladi.
- Detektor: `glow-shadow` 17 → 0. Umumiy topilmalar 79 → 53.
- Tekshiruv: topics va sozlamalar, 360/768/1440, light/dark — konsol xatosi yo‘q; 371 unit test o‘tdi.

## 7. Status nuqtalari (status-dot) — 2026-12-27

- O‘chirildi (dekorativ): demo rejimi nuqtasi (`sidebar-demo`), QR oldindan ko‘rish nuqtasi (`qrPreviewBar`), “Tizim ishlamoqda” atrofidagi halqa (`box-shadow` 3px). Yorliq matni saqlandi.
- Qoldi (ma’noli, matn bilan birga): holat chipi nuqtasi (`status-badge`, R16), faol/nofaol xodim (`team-status`), o‘qilmagan belgisi (`notification-dot`, `feed-dot`), jonli ko‘rinish (`preview-card-heading`), tarix vaqt chizig‘i (`history-item`, `history-list`).
- Detektor: `status-dot` 10 → 8. Umumiy topilmalar 53 → 51.

## 8. Topics so‘rovlari (o‘lchangan, 2026-12-27)

Usul: `scripts/verify/topics-requests.mjs` — 40 soniya, 3 marta fokus, demo admin, dev server, bir yugurish.

| Versiya | `/api/topics` so‘rovlari (40 s) |
|---|---|
| Oldin (fokus/ko‘rinish/30 s taymer har safar yangilaydi) | 4 |
| Keyin (15 s oraliq, `topics/src/refresh-gate.ts`) | 1 |

Eslatma: bir yugurish, kichik namuna. Qo‘lda yangilash va sessiya o‘zgarishi o‘zgarmagan.

## 9. Asosiy ilova so‘rovlari (dev, 2026-12-27)

Usul: `measure.mjs`, dev server (`npm run demo`), anonim emas, bir yugurish.

| Sahifa | So‘rovlar | JS KiB | CSS KiB | Yuklanish ms |
|---|---|---|---|---|
| `/?view=equipment` | 27 | 4826 | 172 | 1351 |
| `/?view=settings` | 30 | 5169 | 205 | 1235 |
| `/crm` | 26 | 4243 | 174 | 989 |

Xulosa: asosiy ilovada so‘rovlar soni oldingi dev baseline bilan bir xil. Haqiqiy “oldin/keyin” ishlab chiqarish (production) o‘lchovi uchun production build kerak, lekin u demo rejimida kirishga ruxsat bermaydi (`isDemo()` false). Shu sababli bu bosqichda yaxshilanish da’vo qilinmaydi.

Ma’lumot: avtomatik yangilash allaqachon 120 s va faqat ko‘rinadigan tabda (`components/providers.tsx`). Jadval qidiruvi 280 ms debounce qilingan (`components/equipment-table.tsx`).

## 10. Nishonlar (44 px) — o‘lchangan natija

Usul: `scripts/verify/targets-scan.mjs` — 7 sahifa × 2 o‘lcham, ko‘rinadigan tugma/havolalar.

| Bosqich | 44 px dan kichik elementlar (jami) |
|---|---|
| Oldin | 146 |
| Umumiy tugma/ikonka/til/qator (`92262fc`) | taxminan 40 |
| Breadcrumb, jamoa, avatar, CRM, “Qurilmalarni ko‘rish”, filtr chiplari | 3 |
| Logotip yuklash (`.page .button` 43 → 44), kirish tugmasi, jamoa tahrirlash eni | **0** |

Natija: 14 o‘lchov (7 sahifa × 2 o‘lcham), 44 px dan kichik ko‘rinadigan element yo‘q.
Gorizontal siljish: `scripts/verify/overflow-check.mjs` — 12 o‘lchov, hammasi 0.
