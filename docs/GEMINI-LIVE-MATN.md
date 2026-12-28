# Gemini'ga real vaqtda matn yuborish: usullar va bizning tanlov

2026-12-28. Bu hujjat «nutq → Gemini» yo‘lini tekshirish natijasi: qaysi API
bor, qaysi biri bu ilovaga mos, va nega hozir aynan shu yo‘l ishlatilmoqda.
Manba: `ai.google.dev` Live API hujjati (`v1beta`).

## 1. Bugungi holat (ishlayapti)

```
mikrofon → tinyasr (wasm, qurilmada) → commit qilingan matn
        → POST /api/ai/fill (o‘zimizning proxy, SSE)
        → generativelanguage.googleapis.com :streamGenerateContent
        → maydonlar (JSON) → forma
```

- **Matn → javob**: `streamGenerateContent?alt=ssE`, model
  `gemini-3.1-flash-lite` (`GEMINI_VOICE_MODEL` bilan almashtiriladi),
  `thinkingConfig.thinkingLevel: 'MINIMAL'`, `responseJsonSchema` bilan
  majburiy JSON, `temperature: 0`, `maxOutputTokens: 512`, 12 s timeout.
- **Nima yuboriladi**: faqat *commit* qilingan matn (yarim so‘zlar emas),
  550 ms debounce, 4 ta yangi so‘z bo‘lsa 120 ms, model «gap tugadi» desa
  darhol. Har yangi so‘rov oldingisini bekor qiladi (`AbortController`), shuning
  uchun javoblar bir-biriga aralashmaydi.
- **Nega brauzerdan to‘g‘ridan-to‘g‘ri emas**: API kalit ochiq sahifaga
  tushmasligi kerak, va CSP `connect-src` faqat o‘z originimiz + model
  xostiни qo‘yadi. Shu sababli har qanday Gemini chaqiruvi Worker orqali.

Bu yo‘l past kechikish beradi (flash-lite + MINIMAL thinking + qisqa prompt) va
bizga *matn* yetarli bo‘lgani uchun eng arzon: audio tokenlar umuman to‘lanmaydi.

## 2. Gemini Live API (BidiGenerateContent) — «haqiqiy» real vaqt

WebSocket, ikki tomonlama:

```
wss://generativelanguage.googleapis.com/ws/
  google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContent?key=API_KEY
```

1. Ochilishi bilan `{"setup": {model, generationConfig, systemInstruction, tools}}`
   yuboriladi, javobda `{"setupComplete": {}}` kelguncha kutiladi.
2. Setupdan keyin **konfiguratsiya o‘zgarmaydi** — modelni, promptni yoki
   vositalarni almashtirish uchun seans qaytadan ochiladi.
3. **Matn yuborishning ikki usuli**:
   - `{"realtimeInput": {"text": "..."}}` — uzluksiz oqim: matn bo‘lak-bo‘lak
     keladi, model ularni darhol qabul qiladi, **«gap tugadi» belgisi yo‘q**.
     Foydalanuvchi jim tursa model o‘zi javob berishga qaror qilishi mumkin,
     shuning uchun bu usul faqat uzluksiz diktovka uchun qulay.
   - `{"clientContent": {"turns": [{"role": "user", "parts": [{"text": "..."}]}],
     "turnComplete": true}}` — aniq navbat: bitta tugallangan fikr, model shundan
     keyin javob beradi. Bizning «gap tugadi» (eou) signalimiz aynan shu
     `turnComplete` ga mos keladi.
   - `activityStart` / `activityEnd` faqat `realtimeInputConfig.auto
     maticActivityDetection` o‘chirilganda ishlatiladi.
4. **120 soniya qoidasi**: mijoz 120 s davomida hech narsa yubormasa, server
   seansni yopadi (`1008` / `409`, GoAway ham yo‘q). Ping/pong bu taymerni
   tozalamaydi — vaqti-vaqti bilan haqiqiy input yuborish yoki seansni yopish
   kerak. Yopish `1000` bilan, toza.
5. **Javoblar**: `serverContent.modelTurn.parts[].text` (asosiy matn),
   `serverContent.outputTranscription.text` (ovozli javobning transkripti),
   `inputTranscription` (foydalanuvchi nutqi), `toolCall` / `toolResponse`
   (funksiyalar). `generationConfig.thinkingLevel` bu yerda **katta harf**
   bilan yoziladi (`"MINIMAL"`), oddiy `generateContent` da boshqacha.
6. **Modellar**: `gemini-live-1`, `gemini-live-duplex-1`, `gemini-4-live`,
   `gemini-transcribe-live-1`. Brauzerga kalit bermaslik uchun efemer token:
   `BidiGenerateContentConstrained?access_token=...` (JS SDK
   `@google/genai >= 3.0.0`, `apiVersion: 'v1beta'`).
7. Ruxsatlar: `speechConfig` faqat `AUDIO` javobi uchun; matn-only seans uchun
   bo‘sh qoldiriladi. VAD (`automaticActivityDetection`) o‘chirilsa, bizning
   eou signalimiz bilan `activityStart`/`activityEnd` ni o‘zimiz boshqaramiz.

## 3. Qaysi holatda Live API kerak bo‘ladi

| Vazifa | Hozirgi SSE proxy | Live API |
| --- | --- | --- |
| Formani to‘ldirish (bizdagi holat) | ✅ yetarli, arzon | foyda kam: matn baribir bizda |
| Ovozli suhbat (barge-in, ovozli javob) | ❌ yo‘q | ✅ kerak |
| Uzluksiz diktovka (so‘zlar oqimi) | ✅ (debounce bilan) | ✅ `realtimeInput.text` |
| Audio → Gemini (server tomonda ASR) | ❌ ataylab yo‘q | ✅ lekin audio tokenlar qimmat |

Ya’ni **hozirgi bosqichda Live API shart emas**: bizning matn qurilmada
taniladi, `eou` signali aniq tugallangan fikrni beradi, va `streamGenerateContent`
javobni jonli qaytaradi. Live API ga o‘tish faqat *ovozli javob* yoki *barge-in*
kerak bo‘lganda ma’noli.

## 4. Agar o‘tilsa, qanday bo‘ladi (reja)

1. Worker’da `/api/ai/live` WebSocket proxy: brauzer ↔ bizning origin ↔
   `generativelanguage.googleapis.com`. Kalit faqat Workers secretda.
2. Brauzer `setup` ni yuboradi (model `gemini-live-1`, `thinkingLevel:
   "MINIMAL"`, `systemInstruction` = hozirgi `transcriptSystemPrompt`).
3. `onStable` → `clientContent.turns[0].parts[0].text` + `turnComplete: true`
   har «gap tugadi» da; barqaror matnning qolgani `realtimeInput.text` bilan.
4. `serverContent.modelTurn.parts[].text` → bizning `VoiceFillStreamEvent`
   formatiga o‘giriladi, ya’ni forma kodi o‘zgarmaydi.
5. 120 s taymer: jim turganda seansni yopish yoki `realtimeInput.text` bilan
   «tirik» tutish.
6. `@google/genai` efemer token bilan brauzerda ishlatilsa, CSP ga
   `wss://generativelanguage.googleapis.com` qo‘shilishi kerak — hozircha bu
   ataylab yo‘q (`tests/security.test.ts` buni qo‘riqlaydi).

## 5. Nima qilindi va nima qilinmadi

- ✅ Matn → Gemini yo‘li tekshirildi va yaxshilandi: faqat commit qilingan matn,
  eou bo‘yicha darhol flush, takroriy so‘rovlar bekor qilinadi.
- ✅ tinyasr `session_set_context` orqali lug‘at biasing qo‘shildi
  (`lib/accessories.ts` → `voiceBiasVocabulary()`): `EKG`, `ЭКГ`,
  `elektrokardiograf`, `USI datchigi`, `Ultrafon gel`, `kartridj` kabi so‘zlar
  endi dekodlashda ustuvor.
- ⏳ Live API proxy yozilmagan: hozirgi ehtiyoj uchun SSE yetarli, va CSP ga
  yangi host qo‘shish xavfsizlik qarori (kalit, origin, audit) talab qiladi.
