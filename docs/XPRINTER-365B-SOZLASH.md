# Xprinter XP-365B — 58×40 yorliqni to'g'ri sozlash (qadam-baqadam)

Bu qo'llanma **Xprinter XP-365B** (Seagull / BarTender drayveri) uchun. Oynalardagi
nomlar **ruscha** — Windows'da qanday ko'rinishini o'zgartirmang, xuddi shu
yozuvlarni qidiring.

---

## 0. Muhim: matn endi 50 × 30 mm maydonda chop etiladi

Yorliq o'lchami 58 × 40 mm bo'lib qoladi, lekin **chop etiladigan mazmun
50 × 30 mm** — har tomondan **4 mm** (yon) va **5 mm** (tepa/past) bo'sh joy
qoladi. Bu nima uchun kerak:

- printer yorliqni 2–4 mm surib yuborsa ham matn chetga chiqmaydi;
- drayver sahifani bir oz siljitsa ham **hech narsa kesilmaydi**;
- mazmun keyingi yorliqqa o'tib ketmaydi — sahifa o'lchami o'zgarmaydi.

Shu sababli matn va QR o'lchamlari kichraytirildi (QR 15 mm, matn 4.6–7.2 pt),
lekin barchasi to'liq o'qiladi.

## 0.1. Avtomatik kalibrovka — 2 klik

**Настройки → Printer → «Sinov yorlig'ini chop etish (50×30)»**

Chiqan yorliqda **↑ strelka** bor. U qayerga qaraganiga qarab tugmani bosing:

| Yorliq qanday chiqdi                 | Tugma                | Nima bo'ladi               |
| ------------------------------------ | -------------------- | -------------------------- |
| Tik, strelka tepaga                  | **«Tik chiqdi ✓»**   | Standart rejim qoladi      |
| Strelka **chapga** (matn yonboshlab) | **«← Chapga yotdi»** | 90° kompensatsiya yoqiladi |
| Strelka **o'ngga**                   | **«Yotdi →»**        | 270° kompensatsiya         |
| Strelka **pastga** (teskari)         | **«Teskari chiqdi»** | 180° kompensatsiya         |

Tanlov shu qurilmada saqlanadi va barcha keyingi chop etishlarda qo'llanadi.
Ya'ni drayver yoki brauzer qanday burab yuborishidan qat'i nazar, yorliq
**tik** chiqadi — hech narsani qo'lda hisoblash shart emas.

## 1. Nega yorliq yonboshlab chiqadi va ikkinchi yorliqqa o'tadi

Ikkita mustaqil sabab bor — ikkalasi birgalikda rasmda ko'rgan holatni beradi.

### Sabab 1 — Chrome 58×40 kabi kichik yorliqlarni o'zi buradi

Chromium (Chrome, Yandex, bir qism Edge versiyalari) **kengligi balandligidan
katta bo'lgan sahifani avtomatik 90° buradi**. Bizning sahifa 58 × 40 mm —
ya'ni keng. Shuning uchun Chrome uni printerga 40 × 58 qilib yuboradi va bu
haqda chop etish oynasida **hech qanday sozlama ko'rsatmaydi** — almashtirish
tugmasi yo'q.

Bu tan olingan xato: Chromium tracker'ida
[#372435414](https://issues.chromium.org/issues/372435414) — «page width is
larger than the page height» bo'lsa chop etish 90° buriladi. Xprinter uchun
yozilgan amaliy qo'llanmalar ham shuni aytadi: _«Chrome va Yandex 58×40 va
58×60 o'lchamlarda etiketkani o'zi yonboshlab qo'yadi... o'sha PDF'ni **Edge**
yoki **Adobe Acrobat Reader** dan chop eting»_
([barcode1.ru](https://barcode1.ru/blog/xprinter-xp-365b/)).

### Sabab 2 — drayverdagi o'lcham yoki orientatsiya mos emas

Drayver **Книжная** (portret) rejimida turibdi, yorliq esa 58 mm keng × 40 mm
uzun. Natijada sahifa yana bir marta buriladi — **ikki marta burilish** hosil
bo'ladi. Uzun tomon 58 mm bo'lgani uchun u 40 mm'lik keyingi yorliqqa ham
«chiqib ketadi» — shuning uchun bitta buyurtma ikki yorliqni egallaydi.

Drayverda o'lcham **kattaroq** bo'lsa ham xuddi shunday bo'ladi: masalan
`58×60` yoki `58×43` (zazor bilan). Printer uzun sahifani halol chop etadi va
keyingi nakleykani ushlab qoladi.

> **Xulosa:** drayver va brauzer ikkalasi ham burmasligi kerak. Bittasi
> burayotgan bo'lsa — natija yonboshlaydi.

---

## 2. Drayverni sozlash (bir marta, 5 qadam)

### 2.1. Drayver to'g'rimi?

Etiketkalar uchun **Seagull** drayveri kerak (u BarTender bilan birga keladi va
Xprinter uchun rasmiy hisoblanadi). Oynangizda «Параметры страницы», «Комплект»
kabi yozuvlar bo'lsa — bu Seagull.

### 2.2. 58×40 o'lchamini yaratish

1. **Пуск → Параметры → Устройства → Принтеры и сканеры**
2. **Xprinter XP-365B** → **Управление** → **Настройки печати**
   (yoki eski panelda: **Устройства и принтеры** → printerga o'ng tugma → **Настройка печати**)
3. **Параметры страницы** varag'i → **Комплект** blokida **«Новая…»** tugmasi
4. To'ldiring:
   - **Имя:** `58x40`
   - **Тип:** `Фасонные этикетки` (zazorli yorliq shu nom bilan yuradi)
   - **Ширина:** `58` mm — bu **rulon bo'ylab** (yorliqning keng tomoni)
   - **Высота:** `40` mm — bu **rulon bo'ylab yurish** (yorliq uzunligi)
   - **OK**
5. **Имя** maydonida yangi `58x40` ni tanlang.

> ⚠️ O'lchamni **zazorsiz** yozing: `58×40`, `58×43` emas. Zazor «Высота
> зазора» maydonida alohida ko'rsatiladi. Aks holda printer har safar keyingi
> yorliqni ham ushlab qoladi.

### 2.3. Orientatsiya

Xuddi shu **Параметры страницы** varag'ida:

- **Ориентация:** `Книжная`
- Yorliq teskari (upSideDown) chiqsa: `Книжная 180°`
- `Альбомная` ni **tanlamang** — u yana 90° qo'shadi.

### 2.4. Qolgan uchta varaq

| Varaq         | Maydon                   | Qiymat                                                                 |
| ------------- | ------------------------ | ---------------------------------------------------------------------- |
| **Комплект**  | Метод                    | `Прямая термопечать`                                                   |
| **Комплект**  | Тип                      | `Этикетки с зазорами` (yoki `Использовать текущую настройку принтера`) |
| **Параметры** | Высота зазора            | `3.0 mm` (58×40 termoetiketka uchun odatiy)                            |
| **Параметры** | Интенсивность / Скорость | ECO yorliqda: интенсивность 8–10, скорость 101,6 mm/s                  |
| **Графика**   | Сглаживание              | `Нет` (aks holda QR va shtrix-kod «to'lqinli» chiqadi)                 |

Oxirida **Применить** → **OK**.

### 2.5. Bu sozlamani «default» qilib qo'yish

Agar har safar sozlama «слетает» bo'lsa (Книжная yana Альбомная bo'lib qolsa):

1. **Устройства и принтеры** → printerga o'ng tugma → **Свойства принтера**
2. **Дополнительно** varag'i → **Печать по умолчанию…** (Printing Defaults)
3. Yuqoridagi barcha sozlamalarni **shu yerda ham** takrorlang → **OK**

`Настройки печати` faqat shu sessiya uchun, `Печать по умолчанию` esa hamma
dastur uchun amal qiladi.

---

## 3. Kalibrovka (yorliq «surilib» ketsa)

XP-365B **har yoqilganda o'zini o'zi kalibrovka qiladi** — yorliqni chiqarib,
qaytarib tortadi. Shuning uchun rulonni almashtirgandan keyin:

1. Qopqoqni yoping
2. Printerni **o'chiring va yoqing** — kalibrovka o'zi bo'ladi

Qo'lda tekshirish:

| Tugma                             | Natija                                                  |
| --------------------------------- | ------------------------------------------------------- |
| **FEED** (yoqishda bosib turish)  | **Самотест** — sozlamalar varag'i chiqadi               |
| **PAUSE** (yoqishda bosib turish) | Yorliq/chek rejimini ko'rsatadi: `LABLE` yoki `RECEIPT` |
| **PAUSE + FEED**                  | Zavod sozlamalariga qaytarish                           |

**Rejim `RECEIPT` bo'lsa** — printer zazorni ko'rmaydi, yorliq o'rniga
tushunarsiz belgilar chiqadi. `FEED` bilan `LABLE` ga o'tkazing, keyin
o'chirib-yoqing.

---

## 4. Brauzerdan chop etish

### 4.1. Chrome'da to'g'ri yo'l

Chrome yorliqni burab yuborayotgani uchun **tizim oynasidan** chop eting:

1. `Ctrl + P`
2. Chapdagi **«Дополнительные настройки»** (More settings)
3. Eng pastgacha tushing → **«Печатать, используя системный диалог»**
   (Print using system dialog) — yoki to'g'ridan-to'g'ri **Ctrl + Shift + P**
4. Ochilgan Windows oynasida:
   - **Принтер:** `Xprinter XP-365B`
   - **Размер бумаги / Комплект:** `58x40`
   - **Ориентация:** `Книжная`
   - **Масштаб:** 100% (подгонка yo'q)

### 4.2. Agar Chrome baribir burab yuborsa — Edge

Bu eng ishonchli yechim. Saytni **Microsoft Edge** da ochib chop eting:

- **Масштаб:** `Фактический размер` (Actual size — «По умолчанию» emas!)
- **Размер бумаги:** `58x40`
- **Поля:** `Нет`
- **Колонтитулы:** o'chirilgan

Yoki yorliqni PDF qilib saqlab, **Adobe Acrobat Reader** da chop eting —
`Реальный размер`, `Фактический размер` emas, «Fit» o'chirilgan.

### 4.3. Nastroykalar → Printer dagi variantlar

Sayt ichida ham yechim bor: **Настройки → Printer → «Йорлиқ йўналиши»**:

| Variant                              | Qachon                                             |
| ------------------------------------ | -------------------------------------------------- |
| `58×40 sahifa — burilmasdan`         | Standart. Drayver Книжная + Chrome to'g'ri ishlasa |
| `40×58 sahifa — drayver o'zi buradi` | Chrome burab yuborsa, drayver esa burmasa          |
| `40×58 sahifa — 180° teskari`        | Yorliq teskari chiqsa                              |
| `58×40 sahifa — 90° / 270°`          | Boshqa holatlar                                    |

**«Sinov yorlig'ini chop etish»** tugmasi bilan har birini 30 soniyada
tekshirish mumkin: bitta yorliqda ramka, `58 × 40 mm`, 10 mm chizg'ich va rejim
nomi chiqadi.

- Ramka yorliq chetidan ~1 mm ichkarida va yozuv **tik** → to'g'ri rejim topildi.
- Yozuv **yonboshlab** → boshqa rejim.
- Ramka **ikki yorliqqa bo'lindi** → drayverda Комплект `58x40` emas yoki
  «Высота зазора» noto'g'ri.

---

## 5. 1–2 mm siljish (offset)

Agar yozuv har yorliqda bir xil miqdorda surilgan bo'lsa (kalibrovka aybdor
emas):

1. **Настройка печати → Параметры страницы**
2. **«Дополнительные параметры…»** tugmasi
3. **Положение печати** varag'i:
   - **Горизонтальное смещение:** masalan `2` mm (o'ngga)
   - **Вертикальное смещение:** masalan `-1` mm (tepaga)
4. Har safar **0,5 mm** bilan o'zgartirib, bitta yorliqda tekshiring

---

## 6. Tez yechim — «5 daqiqada»

1. Drayver: Комплект **`58x40`** (Фасонные этикетки, 58 × 40, zazor alohida **3.0 mm**)
2. Ориентация: **`Книжная`**
3. **Свойства → Дополнительно → Печать по умолчанию** da ham takrorlash
4. Printerni o'chirib-yoqish (kalibrovka)
5. Chop etish: **Ctrl + Shift + P** (tizim oynasi) yoki **Edge** da
   **«Фактический размер»**
6. Saytda: **Настройки → Printer → «Sinov yorlig'i»** bilan tekshirish

---

## Manbalar

- [Xprinter XP-365B: драйвер, подключение и настройка печати этикеток — barcode1.ru](https://barcode1.ru/blog/xprinter-xp-365b/) — 58×40 o'lcham, Книжная/Книжная 180°, Chrome'ning 58×40 ni burishi va Edge/Acrobat yechimi, offset, kalibrovka
- [Chromium issue #372435414 — Prints are rotated 90° if the page width is larger than the page height](https://issues.chromium.org/issues/372435414)
- [Xprinter XP-365B обрезает или смещает печать этикетки — xprinter-dv.ru](https://xprinter-dv.ru/xprinter-xp-365b-obrezaet-ili-smeshhaet-pechat-etiketki-wildberries-chto-delat/) — «Книжная 180°» + смещение 2 mm
- [r/webdev — printing landscape labels to a thermal printer from Chrome](https://www.reddit.com/r/webdev/comments/1rzxp84/urgent_help_has_anyone_found_a_reliable_way_to/) — Chrome sahifa o'lchamidan orientatsiyani uzata olmaydi
- [Настраиваем XP-365B — xprinters.ru](https://xprinters.ru/blog/Configuring-XP-365B/)
- [Руководство пользователя XP-350B/360B/365B (PDF)](https://xprinters.ru/documentation/doc/%D0%98%D0%BD%D1%81%D1%82%D1%80%D1%83%D0%BA%D1%86%D0%B8%D1%8F%20%D0%BF%D0%BE%20%D1%8D%D0%BA%D1%81%D0%BF%D0%BB%D1%83%D0%B0%D1%82%D0%B0%D1%86%D0%B8%D0%B8%20XP-350B-360B-365B.pdf)
