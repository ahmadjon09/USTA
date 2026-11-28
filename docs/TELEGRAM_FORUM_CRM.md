# Telegram forum → CRM (ixtiyoriy integratsiya)

Mavjud Telegram qabul bildirishnomasi va audit botidan **mustaqil**. Bu bot faqat
bitta superguruh va bitta CRM workspace’iga bog‘lanadi. Qurilma buyurtmalariga
tegmaydi: murojaatlar alohida `telegram_crm_records` jadvalida saqlanadi.

## O‘rnatish

1. `npm run d1:migrate` orqali `0018_telegram_forum_crm.sql` migratsiyasini
   qo‘llang. Workspace ID’ni mavjud `workspaces` jadvalidan oling.
2. Alohida botni forum yoqilgan superguruhga **admin** qilib qo‘shing. Admin
   barcha foydalanuvchilarning oddiy xabarlarini (adminlar yuborganlarini ham)
   oladi; Telegram boshqa **botlar** xabarlarini botlarga yetkazmaydi. Javob
   yuborish uchun xabar yozish huquqini bering. Webhook `message` update’ini
   olishi kerak.
3. Quyidagi sirlarni Cloudflare’da saqlang (`npm run wr -- secret put NAME`):
   `TELEGRAM_FORUM_BOT_TOKEN`, `TELEGRAM_FORUM_WEBHOOK_SECRET` (32–256 ta
   `A-Za-z0-9_-` belgidan iborat tasodifiy sir), `TELEGRAM_FORUM_CHAT_ID`
   (manfiy `-100…` supergroup ID), `TELEGRAM_FORUM_WORKSPACE_ID` (mavjud
   workspace UUID), va `GEMINI_API_KEY` (agar avval o‘rnatilmagan bo‘lsa).
   Lokal ishga tushirishda shu nomlar server muhit o‘zgaruvchilaridir; hech
   qachon frontendga yoki gitga qo‘shmang.
4. HTTPS webhook’ni Bot API `setWebhook` bilan
   `https://xolt.uz/api/telegram/forum` manziliga belgilang;
   `secret_token` qiymati 3-qadamdagi webhook siriga teng bo‘lsin,
   `allowed_updates=["message"]`, `max_connections=1` va
   `drop_pending_updates=false` bo‘lsin. Bu yangi bot tokenini mavjud
   bildirishnoma botining tokeni bilan almashtirmang. `getWebhookInfo` bilan
   yetkazishni tekshiring. Bot tokenini buyruq tarixiga/loglarga chiqarmang.

Webhook faqat ruxsatli hostdagi POST’ni, Telegram’ning
`X-Telegram-Bot-Api-Secret-Token` headerini va sozlangan guruh ID’sini qabul
qiladi. Browser sessiyasi webhook’da ishlatilmaydi. CRM ro‘yxati `/crm` va
unikal `/crm/records/{id}` sahifalari esa **faqat aktiv CRM sessiyasi** bilan
ko‘rinadi; query’lar workspace ID bilan chegaralangan. Telegram reply’dagi
link ham login orqali ochiladi. Tuman filtri `/crm?district=...`.

## Topic nomlari

Bot API **topic’lar ro‘yxatini yoki mavjud topic nomini olish metodini
bermaydi**. `getChat` guruh ma’lumotlarini, `getForumTopicIconStickers` esa
faqat stikerlarni qaytaradi. Yangi topic uchun `forum_topic_created`, nomi
o‘zgarsa `forum_topic_edited` xabari orqali `chat_id + message_thread_id →
tuman` D1 keshi yangilanadi. Bot qo‘shilishidan oldin yaratilgan har bir
topic’da guruh admini bir marta `/tuman Namangan shahar` kabi yozadi; bot
`getChatMember` bilan admin huquqini tekshiradi. Ro‘yxatdan o‘tmagan topic’dagi
xabar CRM’ga tuman taxmin qilib yozilmaydi: bot o‘sha xabarga ogohlantirish
qaytaradi. General/non-topic xabarlar qabul qilinmaydi.

## Ishlash va chegaralar

- Matn, rasm (caption bilan), voice, audio, video, video-note va rasm-hujjat
  Gemini multimodal `generateContent` orqali umumlashtiriladi. Audio nutqi va
  video audio oqimi transkripsiya qilinadi (Gemini video model imkoniyatiga
  bog‘liq); fotosurat mazmuni / undagi matn chiqariladi. Kengaytma/format
  yaroqsiz, bo‘sh yoki 12 MiB dan katta bo‘lsa CRM’da `review` holatidagi
  yozuv saqlanadi va asl xabarga qo‘lda tekshirish ogohlantirishi yuboriladi.
  `file_id` saqlanadi; Telegram fayl linki ochiq va doimiy emas.
- D1’dagi `(chat_id, message_id)` unikalligi, AI uchun 90 sekundlik va
  reply uchun 30 sekundlik atomik lease webhook takroran kelganda bir vaqtda
  ikki marta qayta ishlash/yuborishni to‘xtatadi. Bot faqat
  **o‘z reply** xabarini yuboradi va `reply_message_id` saqlaydi; foydalanuvchi
  xabarini edit qilmaydi. Javob yuborish muvaffaqiyatsiz bo‘lsa 503 qaytadi:
  Telegram qayta yetkazadi va AI qayta chaqirilmaydi. 429 qisqa
  `retry_after` bo‘lsa bir martalik kechikish qo‘llanadi, aks holda 503 bilan
  Telegram backpressure ishlatiladi. `max_connections=1` guruh xabarlarini
  Telegram tarafida ketma-ket navbatlaydi; alohida Cloudflare Queue talab
  qilinmaydi. Uzoq muddatli katta hajmda Cloudflare Queue/cron worker bilan
  kengaytirish tavsiya etiladi.
- Telegram `sendMessage` natijasi yetib, D1’da `reply_message_id` yozilishi
  o‘rtasida uzilish bo‘lsa, Telegram qayta yetkazishda ikkinchi reply yuborishi
  mumkin (Bot API’da idempotency key yo‘q). Bunday holatni monitoring qiling.
- Webhook muvaffaqiyatli yetkazilguncha Telegram update’larni cheklangan vaqt
  saqlaydi. Topic noma’lum bo‘lsa uni ro‘yxatdan o‘tkazib, avvalgi xabarni
  qayta yuboring. Eski `equipment` statistikasi bu yangi turdagi CRM yozuvini
  qamrab olmaydi.

## Ishlamayapti bo‘lsa: diagnostika

Webhook sozlamasini tekshirish (tokenni terminal tarixiga yozmaslik uchun
qiymatni `read` bilan kiriting):

```bash
read -rs BOT_TOKEN   # BotFather tokeni, ko‘rinmaydi
curl -s "https://api.telegram.org/bot$BOT_TOKEN/getWebhookInfo" | jq
unset BOT_TOKEN
```

`getWebhookInfo` javobida quyidagilarga qarang:

| Maydon / holat | Ma’nosi |
| --- | --- |
| `url` bo‘sh | `setWebhook` umuman chaqirilmagan |
| `url` `https://xolt.uz/api/telegram/forum` emas | noto‘g‘ri manzil (workers.dev, tel.xolt.uz yoki boshqa host) |
| `pending_update_count` o‘sib bormoqda | Telegram yetkaza olmayapti; quyidagi xatoni o‘qing |
| `last_error_message` 503 | deyarli har doim **sozlama rad etilgan**: secret alifbosi, chat ID, workspace UUID yoki token formati |
| `last_error_message` 403 | `secret_token` mos emas yoki host/origin gate rad etdi |
| `last_error_message` 415 / 400 | body JSON emas yoki update sxemaga mos emas |
| `last_error_message` timeout / connection | Cloudflare WAF, Bot Fight Mode yoki Access so‘rovni to‘xtatyapti |
| `allowed_updates` `message` emas | `setWebhook` ni `allowed_updates=["message"]` bilan qayta chaqiring |

Foydali buyruqlar:

```bash
npm run wr -- secret list                 # nomlar bor-yo‘qligi (qiymat ko‘rinmaydi)
npm run wr -- tail                        # jonli loglar
```

Loglarda endi aniq sabab ko‘rinadi: `Webhook is disabled by configuration`
va `reason` maydonida aynan qaysi o‘zgaruvchi yaroqsizligi (qiymat emas),
yoki `Webhook rejected` + `secret-mismatch` / `origin-or-host`.

Eng ko‘p uchraydigan sabablar:

1. **Secret alifbosi.** `TELEGRAM_FORUM_WEBHOOK_SECRET` faqat
   `A-Za-z0-9_-` dan iborat 32–256 belgi bo‘lishi shart. `openssl rand
   -base64 48` chiqishida `+`, `/`, `=` bo‘lsa, `settings()` webhook’ni
   butunlay o‘chirib, har so‘rovga 503 qaytaradi. To‘g‘ri generatsiya:
   `openssl rand -base64 48 | tr '+/' '-_' | tr -d '='`. Qiymat
   `setWebhook` dagi `secret_token` bilan **aynan** bir xil bo‘lishi kerak
   (oxirida bo‘sh joy yoki qator ko‘chirmasi bo‘lmasin).
2. **Bot admin emas.** Privacy mode yoqilgan oddiy a’zo bot faqat
   `/tuman` kabi buyruqlarni va o‘ziga javoblarni oladi, topic’dagi oddiy
   xabarlarni olmaydi. Botni admin qiling yoki BotFather’da
   `/setprivacy` → `Disable`.
3. **Chat ID xato.** `TELEGRAM_FORUM_CHAT_ID` — superguruhning o‘zi
   (`-100…`), topic raqami yoki `@username` emas. `getChat` bilan tekshiring.
4. **Workspace UUID mavjud emas.** Format to‘g‘ri bo‘lsa ham
   `workspaces` jadvalida bunday ID bo‘lmasa, foreign key xato beradi va
   webhook 503 qaytaradi.
5. **Migratsiya qo‘llanmagan.** `0018_telegram_forum_crm.sql` bo‘lmasa
   jadvallar yo‘q; `npm run d1:migrate`.
6. **Cloudflare himoyasi.** WAF / Bot Fight Mode / Under Attack Mode /
   Access Telegram POST’ini bloklashi mumkin. `/api/telegram/forum` uchun
   skip qoidasi qo‘shing yoki himoyani o‘chirib sinang.
7. **GEMINI_API_KEY yo‘q.** Bu botni to‘xtatmaydi: yozuv `review` holatida
   saqlanadi va xabarga «qo‘lda tekshiring» javobi keladi. Javob umuman
   kelmasa, muammo webhook’da, AI’da emas.

Webhook’ni qayta o‘rnatish (qiymatlarni qo‘lda kiritib, tarixga yozmaslik
uchun):

```bash
read -rs BOT_TOKEN
read -rs WEBHOOK_SECRET
curl -s -X POST "https://api.telegram.org/bot$BOT_TOKEN/setWebhook" \
  -H 'Content-Type: application/json' \
  -d "{\"url\":\"https://xolt.uz/api/telegram/forum\",\"secret_token\":\"$WEBHOOK_SECRET\",\"allowed_updates\":[\"message\"],\"max_connections\":1,\"drop_pending_updates\":false}" | jq
unset BOT_TOKEN WEBHOOK_SECRET
```

Muvaffaqiyatli javob `{"ok":true,...,"pending_update_count":...}` bo‘ladi;
keyin guruhda yangi xabar yozib, `getWebhookInfo` dagi
`pending_update_count` nolga tushishini va botning javobini tekshiring.
