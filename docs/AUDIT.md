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

Hali o‘lchanmadi. `node_modules` yo‘q; `npm ci` va `npm run build` keyingi qadamda bajariladi.
O‘lchov: `.next` va `public/topics` hajmi, sahifa bo‘yicha so‘rovlar soni, yuklanish vaqti (Playwright). Raqamlar kelganda shu bo‘limga yoziladi. Taxmin yozilmaydi.

## 3. Boshqa topilmalar (to‘liq audit hali emas)

- Takroriy API chaqiruvlar: `useResource` keshi bor (Topics). Asosiy ilovada (`service-app.tsx`) `bootstrap` va alohida sahifa so‘rovlari takrorlanishi mumkin; o‘lchash kerak.
- N+1: `lib/server/d1-repository.ts` ichida tsikl ichida so‘rov bor-yo‘qligi hali tekshirilmagan.
- Indekslar: `migrations/` ichida qaysi so‘rov uchun index yo‘qligi tekshirilmagan.
