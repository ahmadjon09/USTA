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
