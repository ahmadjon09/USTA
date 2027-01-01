# MCP to‘liq integratsiya — tahlil hisoboti va qo‘llanma

> Holat: implementatsiya shu hujjat bilan birga yetkaziladi. 1–3-bo‘limlar —
> kod o‘qib yozilgan tahlil; 4–8-bo‘limlar yangi imkoniyatlar va deploy tartibi.
>
> **Yangilash:** barcha MCP promptlari (instructions, tool sarlavhalari,
> tavsiflari, maydon tavsiflari) endi qatʼiy ingliz tilida yozilgan; har bir
> yozuv tool tavsifi foydalanuvchining ochiq tasdig‘ini talab qiladi (destructive
> tool’lar ikki bosqichli `confirm=false` → `confirm=true` protokoliga ega);
> javoblar JSON va `markdown` (GitHub Flavored Markdown, jadval lar buzilmaydi)
> ko‘rinishida qaytadi. To‘liq kontrakt: [docs/MCP-PROMPTS.md](MCP-PROMPTS.md).

## 1. Repo’da nima bor edi

- **Stack:** Next.js 16 / React 19 / TypeScript, Cloudflare **D1** (SQLite) +
  **KV** (`CACHE`), OpenNext Worker. Demo rejim — in-memory repo (`demo-repository`).
- **Rollar (DB):** `admin` va `worker`. Vazifada tilga olingan **`usta` = `worker`
  roli** (ta’mirchi xodim). Rol nomini o‘zgartirish DB/API ni sindirardi, shuning
  uchun ichki nom `worker` qoldi, MCP javoblarida `usta (worker)` deb ko‘rsatiladi.
- **Qurilma holatlari:** `repairing` (ta’mirda) → `ready` (tayyor) /
  `unrepaired` (tuzatilmadi) → `returned` (egaga qaytarildi). O‘tishlar PATCH orqali
  erkin, lekin `returned` da ishxona sozlamasi `require_handover_photo` bo‘lsa
  topshirish rasmi majburiy (DB trigger ham bor).
- **Qabul formasi maydonlari:** `name` (2+ belgi, majburiy), `phone` (majburiy,
  `+998…`), `issue` (muammo/tavsif — schema’da default `''`), `serialNumber`
  (ixtiyoriy → `xxxxxxxx`), `ownerName` (ixtiyoriy → `####`), `organizationName`
  + `organizationDistrictId`, `kind`, `accessories[]`, `breakdownAt`, rasmlar
  (`photoIds`, max 10 ta), `receiptIds`.
- **Rasmlar:** web upload R2 → imgbb → D1 zanjiri (`storeImage`), 5 MB, faqat
  JPEG/PNG/WebP (magic-byte `sniffImage`). Bir xil yol MCPda ham ishlatiladi.
- **Ehtiyot qismlar:** `spare_parts` jadvali faqat **tavsiyalar** ro‘yxati
  (`usage_count`) — **ombor qoldig‘i va narx webda yo‘q edi**. Shu sababli
  `0022` migratsiyada `stock_quantity`/`unit_price` qo‘shildi.
- **Tarix:** `repair_logs` 24 soat TTL bilan tozalanadi; `repair_note` bitta
  maydon — qayta ta’mir eski yozuvni ustiga yozib ketardi.
- **MCP/OAuth (mavjud):** Streamable HTTP `/mcp`, OAuth 2.1 Authorization Code +
  PKCE S256, DCR (`/register`), RFC 8414/9728 metadata, refresh rotatsiya,
  tokenlar KVda hash bilan. Har so‘rovda user D1dan qayta o‘qiladi.
- **MCP tool’lar (eski, atigi 5 ta):** `search_devices`, `list_devices`,
  `next_device_ai`, `get_device`, `update_device_ai` — faqat AI-qoralama
  ustunlarga yozar, `worker` faqat `mcp:read` olardi.

## 2. Huquqlar matritsasi (web serveri hozir ham shunday)

Server (`lib/server/router.ts`, `topics.ts`, repo qatlamidagi assert’lar) manba:

| Amal | admin | usta (worker) |
| --- | --- | --- |
| Kirish, bootstrap, profil (`/me`, parol) | ✓ | ✓ (faqat o‘zi) |
| Qurilma: ro‘yxat/ko‘rish/qidirish, qabul qilish, tahrirlash, holat, izoh | ✓ | ✓ |
| Qurilmani arxivlash / arxivdan chiqarish | ✓ | ✓ |
| Qurilmani o‘chirish | ✓ | ✓ |
| Rasm yuklash (`equipment`/`receipt`/`avatar`) | ✓ | ✓ |
| Tashkilotlar: ro‘yxat + nom/tuman tahrirlash | ✓ | ✓ |
| Ehtiyot qism: qo‘shish (eslab qolish) | ✓ | ✓ |
| Ehtiyot qism: o‘chirish | ✓ | — |
| Telefon takliflari, QR resolve, eksport (Excel sahifalari) | ✓ | ✓ |
| AI qoralama approve/reject | ✓ | — |
| Xodimlar: ro‘yxat/yangi/aktiv/parol-reset/o‘chirish | ✓ | — |
| Sozlamalar (`/api/settings`) | ✓ | — |
| Admin statistika (`/api/admin/statistics`) | ✓ | — |
| Tumanlar lentasi (`/api/topics/*`) + shartnoma | ✓ | — |
| Ovozli AI fill (`/api/ai/*`) | ✓ | ✓ (ishxona yoqsa) |

Eslatma: UI ba’zi tugmalarni yashirishi mumkin, lekin server tekshiruvi yuqoridagi
jadval — MCP ham aynan shuni takrorlaydi (bitta `CrmService` qatlami).

## 3. Yetishmayotganlar (implementatsiyadan oldin)

1. MCP deyarli o‘qish rejimida edi: qabul, holat, arxiv, o‘chirish, xodimlar,
   sozlamalar, tashkilotlar, ehtiyot qismlar, statistika, eksport, shartnoma,
   tumanlar lentasi — tool yo‘q.
2. `usta` MCPga faqat o‘qish bilan ulanardi (webdagi to‘liq huquqdan farqli).
3. Parol o‘zgartirish / parol-reset / deaktivatsiya MCP tokenlarni bekor qilmasdi
   (faqat web sessiyalar). Disconnect/revoke endpoint yo‘q edi.
4. CIMD (2025-11-25 spetsifikatsiya) qo‘llanmasdi; resource tekshiruvi yo‘q edi.
5. Ta’mir tarixi: alohida repair-entry yo‘q — takroriy ta’mir eski izohni o‘chiradi.
6. Ehtiyot qism qoldig‘i/narxi yo‘q; ta’mirda ishlatilgan qism yozilmasdi.
7. Audit: `repair_logs`da manba (`web`/`mcp`) yo‘q; umumiy audit log yo‘q;
   `updated_by` attribution yo‘q.
8. Markdown: `issue`/`repairNote` faqat plain-text render (xavfsiz, lekin
   format yo‘q), preview rejimi yo‘q.
9. ChatGPT rasmlarini toolga berish (`openai/fileParams`) yo‘q edi.
10. AI uchun domen konteksti tool/resource sifatida yo‘q edi.

## 4. Implementatsiya (0022 + kod)

- **Migratsiya `0022_mcp_full_access.sql`:** `repair_logs.source/client_*`,
  `equipment.updated_by_*`, `spare_parts.stock_quantity/unit_price`,
  `repair_entries` jadvali, `audit_log` jadvali.
- **Bitta service qatlami** `lib/server/service.ts` — web router ham, MCP ham
  shundan o‘tadi; huquqlar va audit shu yerda. Repo metodlari `meta` (source)
  bilan chaqiriladi: har yozuvda kim (`created_by`/`updated_by`/audit) va
  qayerdan (`web`/`mcp`) ko‘rinadi.
- **OAuth:** CIMD qo‘llab-quvvatlash, token oilasi (family) + revoke (RFC 7009),
  foydalanuvchi tokenlarini to‘liq bekor qilish (parol/deaktivatsiya/…)
  `oauth:user:*` indeksi orqali, resource indicator tekshiruvi, har ikki rolga
  ham so‘ralgan scope (`mcp:read` + `mcp:write`) — yakuniy chegarani rol tekshiruvi beradi.
- **MCP tool’lar:** to‘liq ro‘yxat 7-bo‘limdagi checklistda.
- **Rasmlar:** `attach_device_images` / `create_device(images)` —
  `_meta["openai/fileParams"]`, SSRF tekshiruvli yuklab olish, 5 MB, magic-byte.
- **Markdown:** `lib/markdown.ts` (avval escape, keyin subset render — raw HTML
  o‘tmaydi), `MarkdownText` + tahrirlash/preview maydoni (`MarkdownField`).
- **Ta’mir yozuvlari:** `record_repair_entry` — takroriy ta’mirda yangi yozuv,
  eski tarix saqlanadi; qism ishlatilsa ombor qoldig‘i kamayadi.

## 5. Deploy (qadamlar ketma-ketligi)

1. `git pull` / yangi kodni oling.
2. Migratsiya: lokal `npm run d1:migrate:local`, prod `npm run d1:migrate`
   (`0022` qo‘llanmaguncha sayt ishlaydi, MCP write’lari tegishli xabar bilan rad etiladi).
3. `wrangler.toml`da `[[kv_namespaces]] CACHE` va imkon bo‘lsa R2 `UPLOADS`
   borligini tekshiring (tokenlar KVda).
4. `npm run typecheck && npm test`
5. `npm run cf:deploy`
6. ChatGPT: Settings → Connectors → Advanced → Developer mode →
   Create custom connector → URL `https://<sizning-domain>/mcp` →
   Authentication: OAuth → login sahifasida o‘z telefon/parolingiz → Ruxsat berish.
7. Tekshiruv: `get_app_context`, `get_my_profile` chaqiring; bitta qurilma
   yarating, holatni `ready` qiling (ta’mir tafsilotlari bilan), keyin webda ochib ko‘ring.

## 6. Admin / usta bilan test (qisqa ssenariy)

- **Admin:** `list_workers`, `get_statistics`, `update_workspace_settings`,
  shartnoma qo‘yish, arxivdagi qurilmalarni `archived=true` bilan ko‘rish,
  `list_audit_log`da `source=mcp` yozuvlarni tekshirish.
- **Usta:** yangi qurilma (barcha maydonlar bilan; biror maydonni ataylab
  tushirib qoldiring — server `MISSING_FIELDS` qaytarishini ko‘ring), rasm
  biriktirish, holatni `ready` qilish (qism + narx bilan), qaytib kelgan
  qurilmada `record_repair_entry` (reopen), arxivlash.
- **Rad etilishlar:** usta `create_worker`/`get_statistics` chaqirsa — `FORBIDDEN`;
  admin parolini o‘zgartirgach eski MCP token ishlashdan to‘xtaydi.

## 7. Web amal → MCP tool checklist

| Web (server) | MCP tool | Rol |
| --- | --- | --- |
| `GET /api/bootstrap` (summary/organizations/spareParts/activity qismlari) | `get_summary`, `list_recent_activity`, `list_organizations`, `list_spare_parts` | admin+usta |
| `GET /api/equipment`, `...?archived=true` | `list_devices`, `search_devices` | admin+usta |
| `GET /api/equipment/:id` | `get_device` | admin+usta |
| `POST /api/equipment` | `create_device` | admin+usta |
| `PATCH /api/equipment/:id` (maydonlar) | `update_device` | admin+usta |
| `PATCH` status + repairNote | `set_device_status` (ta’mir tafsiloti majburiy) | admin+usta |
| Takroriy ta’mir | `record_repair_entry` | admin+usta |
| `PATCH` archived | `archive_device`, `unarchive_device` | admin+usta |
| `DELETE /api/equipment/:id` | `delete_device` (preview→confirm) | admin+usta |
| `POST /api/uploads` + galereya | `attach_device_images`, `create_device(images)` | admin+usta |
| `POST .../ai/approve|reject` | `approve_ai_suggestion`, `reject_ai_suggestion` | admin |
| (MCP AI qoralama) | `update_device_ai`, `next_device_ai` | mcp:write |
| `GET/PATCH /api/organizations` | `list_organizations`, `update_organization`, `get_organization_directory` | admin+usta |
| `GET/POST/DELETE /api/spare-parts` | `list_spare_parts`, `remember_spare_parts`, `delete_spare_part` | qo‘shish: hammaga; o‘chirish: admin |
| (ombor qoldig‘i/narxi — yangi) | `update_spare_part` | admin |
| `GET /api/suggestions/phones` | `phone_suggestions` | admin+usta |
| `GET /api/qr/resolve` | `find_device_by_code` | admin+usta |
| `GET /api/export` | `export_devices` | admin+usta |
| `GET /api/admin/statistics` | `get_statistics` | admin |
| `GET/POST/PATCH/DELETE /api/workers*` | `list_workers`, `create_worker`, `set_worker_active`, `reset_worker_password`, `delete_worker` | admin |
| `PATCH /api/settings` | `update_workspace_settings`, `get_workspace_settings` | yozish admin |
| `GET/PATCH /api/me`, `POST /api/me/password` | `get_my_profile`, `update_my_profile`, `change_my_password` | faqat o‘zi |
| `GET /api/topics*` (tumanlar, tashkilotlar, xabarlar) | `list_topic_districts`, `list_topic_organizations`, `list_topic_messages` | admin |
| `POST /api/topics/read` | `mark_topic_read` | admin |
| `PATCH /api/topics/devices/:id/contract` | `get_device_contract`, `set_device_contract` | yozish admin |
| Ovozli AI (`/api/ai/fill|voice|text`) | — (ChatGPTning o‘zi AI; tool sifatida kerak emas) | — |
| Login/logout sessiya | OAuth oqimi; `disconnect_mcp` tokenlarni bekor qiladi | admin+usta |
| (yangi) audit | `list_audit_log` | admin |
| (yangi) domen konteksti | `get_app_context` tool + `usta://app-context` resource | admin+usta |

Bulk amal webda yo‘q — MCPda ham bulk tool yo‘q. O‘chirish tool’lari avval
ta’sir doirasini ko‘rsatib, `confirm=true` talab qiladi.

## 8. AI xulq-atvori qoidalari (serverda ham majbur)

Server `instructions` + tool tavsiflari + validatsiya orqali:

- Yangi qurilmada barcha maydonlar so‘raladi; yetishmayotganlar bitta ro‘yxatda
  `MISSING_FIELDS` bo‘lib qaytadi. Ma’lumot o‘ylab topilmaydi; “noma’lum” bo‘lsa
  schema ruxsat bergan maydon bo‘sh qoldiriladi (`issue: ""` aniq yuborilsa qabul).
- `ready`/`unrepaired` ga o‘tkazishda ta’mir tafsiloti majburiy: nima tuzatildi,
  qaysi qismlar (nom, soni, narx) yoki “qism ishlatilmadi”, izoh.
- Takroriy ta’mir: yangi `repair_entry`, eski tarix qoladi.
- Bir nechta mos qurilma bo‘lsa tool natijasi ro‘yxat beradi; AI foydalanuvchidan
  tanlashini so‘rashi kerak (instructionsda yozilgan).
- AI qoralama (`model_ai`/`description_ai`) faqat taklif; asosiy yozuvga
  admin `approve` bilan ko‘chadi (webdagi mavjud tartib saqlangan).
