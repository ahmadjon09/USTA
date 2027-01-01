> ⚠️ Yangilangan: to‘liq huquqli MCP (47 tool, rol pariteti, audit, rasmlar) — qarang: `docs/MCP-FULL-ACCESS-UZ.md`.
> Promptlar endi ingliz tilida, har bir yozuv tool tasdiqni talab qiladi, javoblar
> GitHub Flavored Markdown (jadval bilan) qaytaradi — qarang: [docs/MCP-PROMPTS.md](MCP-PROMPTS.md).
> Quyidagi matn eski 5-tool versiyaga tegishli.

# Remote MCP server (ChatGPT Connectors)

Bu hujjat Ustaxona Worker ichida ishlaydigan **Remote MCP serverni** (Model Context
Protocol, Streamable HTTP) va uning OAuth 2.1 avtorizatsiyasini tavsiflaydi.
Server faqat **AI, attribution va audit maydonlariga** yozadi; asosiy
ma’lumotlarga (`name`, `issue`, `serial_number`, rasmlar, status) hech qanday tool
tegmaydi.

## 1. Nima qo‘shildi

| Yo‘l | Vazifasi |
| --- | --- |
| `app/mcp/route.ts` | `POST/GET/DELETE /mcp` - MCP Streamable HTTP (stateless) endpoint |
| `app/well-known/oauth-authorization-server/route.ts` | RFC 8414 metadata (`/.well-known/oauth-authorization-server`) |
| `app/well-known/oauth-protected-resource/route.ts` | RFC 9728 metadata (`/.well-known/oauth-protected-resource`) |
| `app/register/route.ts` | Dynamic Client Registration (RFC 7591) |
| `app/authorize/page.tsx` | Oq fonli (`#ffffff`) login/consent sahifasi |
| `app/authorize/consent/route.ts` | Parolni tekshirib, bir martalik `code` beradi |
| `app/token/route.ts` | `authorization_code` (PKCE S256) va `refresh_token` |
| `lib/server/mcp/server.ts` | Beshta MCP tool |
| `lib/server/mcp/auth.ts` | Bearer token autentifikatsiyasi va 401 javobi |
| `lib/server/oauth.ts` | Klientlar, kodlar va tokenlar (KV `CACHE`) |
| `lib/server/ai-fields.ts` | `zod` validatsiyasi (server) |
| `lib/ai-fields.ts` | Limits, sanitizatsiya, statuslar (klient + server) |
| `components/ai/ai-suggestion-card.tsx` | Apparat kartasi/detalidagi AI bloki |
| `db/d1/migrations/0020_mcp_ai_fields.sql` | `*_ai` ustunlari va CHECK cheklovlari |

`/.well-known/...` manzillari Next.js ichida `app/well-known/...` ga **rewrite**
qilinadi (`next.config.ts`), chunki Next nuqta bilan boshlanadigan papkani route
sifatida tan olmaydi, spetsifikatsiya esa aynan shu manzilni talab qiladi.

## 2. Migratsiya

```bash
# lokal miniflare bazasiga
npm run d1:migrate:local

# Cloudflare’dagi haqiqiy D1 ga
npm run d1:migrate
# yoki to‘g‘ridan-to‘g‘ri:
npx wrangler d1 migrations apply xolt-db --remote
```

Migratsiya qo‘llanmaguncha sayt ishlashda davom etadi: ro‘yxat va detal so‘rovlari
`NULL`/`'none'` qaytaradi, MCP yozuvi esa `AI_MIGRATION_REQUIRED` xatosi bilan rad
etiladi.

Ustunlar (barchasi nullable, `ai_status` dan tashqari):

| Ustun | Tip | Cheklov |
| --- | --- | --- |
| `model_ai` | TEXT | `length` 2..120 |
| `description_ai` | TEXT | `length <= 2000` |
| `ai_updated_at` | TEXT | ISO-8601 UTC |
| `ai_source` | TEXT | `length` 1..40, masalan `chatgpt-mcp` |
| `ai_status` | TEXT | `none \| draft \| approved \| rejected`, default `none` |

## 3. ChatGPT Connectors sozlamasi

1. Migratsiyani qo‘llang va deploy qiling (`npm run cf:deploy`).
2. ChatGPT → **Settings → Connectors → Advanced → Developer mode** yoqilgan
   bo‘lsin, so‘ng **Create / Add custom connector**.
3. **MCP Server URL:** `https://xolt.uz/mcp`
4. **Authentication:** `OAuth` (ChatGPT o‘zi
   `/.well-known/oauth-protected-resource` ni topadi, klientni `/register` da
   ro‘yxatdan o‘tkazadi va PKCE bilan `/authorize` ga yuboradi). API key yoki
   qo‘lda kiritiladigan client id **kerak emas**.
5. Ochilgan oq sahifada faol **usta/xodim** akkauntining telefon raqami va paroli
   bilan kiring → **Ruxsat berish**. Xodimga faqat `mcp:read` huquqi beriladi.
6. Connector beshta tool’ni ko‘rsatadi: `search_devices`, `list_devices`,
   `next_device_ai`, `get_device`, `update_device_ai`.

> Usta (`admin`) va xodim (`worker`) faol akkauntlari ulanishi mumkin. Xodim
> tokeni doim `mcp:read` bilan cheklanadi; `update_device_ai` uchun admin roli
> va `mcp:write` scope ikkisi ham talab qilinadi. Tasdiqlangan qoralama mijozga
> ko‘rinadigan matnga aylanishi uchun admin tasdiqlaydi.

### Boshqa MCP klientlar

```bash
npx mcp-remote https://xolt.uz/mcp
# yoki
claude mcp add --transport http ustaxona https://xolt.uz/mcp
```

Lokal sinov uchun `wrangler` preview manzilini ishlatsangiz bo‘ladi
(`npm run cf:preview`), OAuth oqimi o‘sha host ustida ishlaydi.

## 4. Tool’lar

| Tool | Kirish | Nima qiladi |
| --- | --- | --- |
| `search_devices` | `query` (1..100 belgi), `limit`, `offset`, `only_missing_ai` | Istalgan apparatni topadi: nom/model, seriya raqami, mijoz ismi yoki telefoni, buyruq raqami, tashkilot. Natija `list_devices` bilan bir xil |
| `list_devices` | `query` (ixtiyoriy), `limit` (1..50, default 15), `offset` (default 0), `only_missing_ai` (default false) | Apparatlar ro‘yxati: `id`, `name`, `model`, `model_ai`, `description_ai`, `ai_status`, `image_url` |
| `next_device_ai` | — | Navbatdagi AI matni yo‘q apparat (eng eskisidan) + `total`, `remaining`, `with_ai`, `done` |
| `get_device` | `id` (UUID) | To‘liq yozuv + rasm: matnda ommaviy URL, imkon bo‘lsa base64 `image` bloki |
| `update_device_ai` | `id`, `model_ai`, `description_ai` | Faqat admin roli va `mcp:write` scope bilan. AI qoralama va attribution/audit maydonlarini yozadi; asosiy yozuv o‘zgarmaydi. Javobda navbatdagi apparat (`next_device`) va progress |

### Ish tartibi: birma-bir to‘liq ko‘rib chiqish

Server `instructions` da model uchun ikki ish tartibi yozilgan:

1. **Qidiruv** - `search_devices(query)`. Telefon raqamini bo‘sh joy yoki qavs bilan
   yozsa ham ishlaydi: sonli qidiruv `998901234567` ko‘rinishiga keltiriladi, chunki
   raqam `search_text` da faqat raqamlar bilan saqlanadi.
2. **Navbat bilan yurish** - xodim blankani qo‘lda to‘ldirgandek:
   `next_device_ai()` → `get_device(id)` (rasmni ko‘rish) → `update_device_ai(...)`.
   `update_device_ai` javobida `next_device` qaytadi, shuning uchun model bitta
   chaqiruvdan keyin darhol keyingisiga o‘tadi va `device: null` bo‘lguncha davom
   etadi. Har bir javobda `remaining` / `with_ai` progress ko‘rsatkichlari bor.

- `image_url` - `https://<host>/api/public/<public_token>/photo`, ya’ni QR kod bilan
  bir xil tokenli, autentifikatsiya talab qilmaydigan manzil.
- Rasm 1.2 MB dan kichik bo‘lsa `get_device` uni base64 `image` bloki sifatida ham
  qaytaradi, shunda model hech qanday tashqi so‘rovsiz rasmni ko‘radi.
- Noto‘g‘ri kirish `zod` orqali ushlanadi va JSON-RPC `-32602` (yoki `isError`
  natijasida `INVALID_INPUT`) bilan qaytadi; topilmagan id - `NOT_FOUND`.
- Har bir yozuv `ai_status='draft'` qiladi: tasdiqlangan matn model tomonidan
  o‘zgartirilsa, u yana ko‘rikka tushadi.

## 5. Inson tasdig‘i (UI)

Apparat detali va ro‘yxatida AI bloki ko‘rinadi: oq karta, nozik ramka,
`bg-slate-50` fon, holat badge’i (`Qoralama` / `Tasdiqlangan` / `Rad etilgan`),
`ai_updated_at` va `ai_source`. Ikki tugma:

- **Asosiyga ko‘chirish** (`POST /api/equipment/:id/ai/approve`, faqat admin):
  `model_ai` → `name`, `description_ai` → `issue` **faqat `issue` bo‘sh bo‘lsa**
  (mijozning shikoyati hech qachon ustidan yozilmaydi). `ai_status='approved'`,
  `version` oshadi, `repair_logs` ga audit yozuvi tushadi.
- **Rad etish** (`POST /api/equipment/:id/ai/reject`): `ai_status='rejected'`,
  asosiy yozuv o‘zgarmaydi.

Arxivlangan apparatda blok faqat o‘qish uchun (avval arxivdan chiqarish kerak).

## 6. Xavfsizlik

- **Tokenlar** KV `CACHE` da faqat SHA-256 hash sifatida saqlanadi; access token
  30 kun, refresh token 180 kun, kod 10 daqiqa va **bir martalik**.
- **PKCE S256** majburiy; `plain` qabul qilinmaydi. `redirect_uri` faqat ro‘yxatdan
  o‘tgan va `https` (yoki lokal `http://localhost`) manzil bo‘lishi mumkin.
- `/mcp` tokensiz so‘rovga `401` va `WWW-Authenticate: ... resource_metadata="..."`
  qaytaradi.
- Har bir so‘rovda foydalanuvchi D1 dan qayta o‘qiladi: akkaunt o‘chirilsa, roli
  tushirilsa yoki boshqa workspace’ga ko‘chirilsa, token darhol kuchini yo‘qotadi.
- Yozuv SQL’da faqat AI, attribution va audit ustunlarini sanaydi, shuning uchun
  xato yoki yaroqsiz tool chaqiruvi ham `name`/`issue` ga yeta olmaydi. Qo‘shimcha
  himoya: DB darajasidagi `CHECK` (uzunlik va status).
- `mcp:read` / `mcp:write` scope chegara **faqat `/mcp` OAuth ulanishiga** tegishli.
  Web app’dagi device intake/edit/organization amal worker roli bilan mavjud
  bo‘lib qoladi; AI approve/reject va contract issuance/correction admin-only.
- Matn `sanitizeAiText` bilan tozalanadi (HTML teglar, boshqaruv va ko‘rinmas
  bidi belgilar olib tashlanadi), UI esa uni faqat matn sifatida render qiladi.
- `/authorize` formasi cross-site POST ni rad etadi (`Origin` tekshiriladi) va
  parol urinishlari `AUTH_LIMITER` bilan cheklanadi.
- **CSP va `form-action 'self'`**: brauzer `form-action` ni forma yuborilgandan
  keyingi **redirect** zanjiriga ham qo‘llaydi, shuning uchun consent route’i
  connector manziliga (`https://chatgpt.com/...`) 303 bilan yo‘naltirsa Chrome
  “Sending form data to 'https://xolt.uz/authorize/consent' violates … form-action
  'self'” deb bloklaydi. Shuning uchun: (1) sahifa formani `fetch` bilan yuboradi
  va javobdagi `redirect` manziliga `location.assign` qiladi - bu navigatsiya,
  forma emas; (2) JavaScript o‘chirilgan bo‘lsa route cross-origin manzilga 303
  o‘rniga “Ulanish yakunlanmoqda” oq sahifasini beradi (meta refresh + havola).
  CSP zaiflashtirilmadi - `form-action 'self'` o‘z joyida qoldi.

## 7. Tekshirish

```bash
npm run typecheck          # tsc --noEmit
npm test                   # 51+ fayl, jumladan tests/mcp.test.ts, tests/oauth.test.ts
npm run build              # OpenNext build
```

`tests/mcp.test.ts` haqiqiy `node:sqlite` D1 shim va SDK transporti orqali
tool’larni uchdan-uchiga tekshiradi; `tests/oauth.test.ts` PKCE, kodning
bir martalik ekanligi va refresh rotatsiyasini qamrab oladi.
