# Curated Arabic dataset v2 — status

All work in this document is confined to the `curated-arabic-v1` Git branch.

## Completed

- 100 distinct target words, assigned to 100 consecutive dates from 2026-09-03 through 2026-12-11 (inclusive).
- 2,500 hand-authored contextual seed associations across the 100 targets.
- 1,667 distinct words in the editorial seed lexicon.
- 10,803 distinct normalized candidate words after combining the existing Siyago vocabulary, all editorial seed words, and all 100 targets.
- 1,612 of the 2,500 editorial seed pairs refer to words available in the current R2 dictionary; 888 pairs refer to editorial words not yet in the current R2 dictionary.
- 10,062 candidate words normalize to entries in the current dictionary. Another 735 editorial seed words and 6 target-only words are not yet in R2; 12 of the 100 targets are therefore not currently playable until a new dictionary build.
- Unknown guesses outside the prepared dictionary now return `far: true` and display as **بعيدة** in the UI on this branch.

## Files

- `curated-targets-v2.json`: target list and 100-day date schedule.
- `curated-context-seeds-v2.json`: authored contextual associations.
- `curated-lexicon-v2.json`: unique editorial seed words and target links.
- `curated-rankings-v2.json`: independent provisional rankings built from the seed order.
- `curated-vocabulary-v2.json`: candidate words, source availability, and editorial-link metadata.
- `words-curated-v2.json`: separate 10,803-word list prepared for a future R2 rebuild.

## Not complete yet

- This is not yet 100 complete rankings of all 10,803 candidate words. Current static editorial rankings contain 2,500 pairs (20–30 per target), not 1,080,300 pairs. The other 9,131 dictionary candidates have not yet been assigned independent static ranks for each target.
- The 735 editorial-only words, 6 target-only words, and 12 targets absent from the current R2 dictionary still need to be added to a new dictionary build.
- The new 100-day schedule and editorial seed rankings are not wired into the live game flow yet.
- No R2 object was written, deleted, or replaced. No production deployment was made. The existing dictionary and main branch were not changed.

## Safety

The new word list is a separate preparation artifact. Do not run the existing setup/import flow against the production R2 bucket until the new dictionary has been reviewed and the user explicitly approves a separate versioned upload.

## تحديث 2026-12-11: قائمة مفردات v3 ذات 5,000 كلمة

أُنشئ الملف `data/curated-vocabulary-v3.json` على فرع `curated-arabic-v1` دون تعديل `data/words.json` أو أي مورد في R2 أو النشر.

- عدد الكلمات الفريدة بعد التطبيع: **5,000**.
- كلمات لها روابط تحريرية محفوظة من v2: **1,666**.
- كلمات مرشحة إضافية من قاموس سياقو الأساسي: **3,334**.
- الأهداف: **100**.
- الكلمات الإضافية لم تُمنح علاقات أو مراتب تخمينية. ما زال يلزم حساب تشابه EmbeddingGemma-2 وترتيب كل كلمة بالنسبة إلى كل هدف، ثم اختبار جودة النتائج.
- الملف تجهيز مستقل؛ لا يُعدّل قاموس التشغيل الحالي ولا يغيّر سلوك اللعبة المنشورة.

## تحديث 2026-12-11: تجهيز حساب الترتيبات دون R2

- تم تدقيق قائمة v3 وإدراج جميع الأهداف المئة داخل مجموعة الكلمات ذات 5,000 كلمة؛ أُزيلت 15 كلمة مرشحة منخفضة الصلة لاستيعاب 15 هدفًا كانت غائبة.
- أُضيف endpoint محمي بـ `SETUP_KEY` في `functions/api/curated-embedding-batch.js` لإرجاع تضمينات دفعات من 48 كلمة باستخدام `@cf/google/embeddinggemma-2`.
- أُضيفت صفحة `curated-rankings-builder.html` لحساب الترتيب الكامل لكل هدف في المتصفح وتصديره إلى ملف JSON مضغوط نسبيًا (فهارس كلمات بدل تكرار النصوص).
- **لا توجد أي عملية R2 في هذا المسار**: لا `get` ولا `put` ولا `delete` ولا نسخ/نقل. لا يقرأ endpoint قاموس R2 ولا يكتب إليه.
- لم تُشغّل عمليات الاستدلال بعد؛ يلزم نشر معاينة هذا الفرع حتى تصبح الصفحة والـ endpoint قابلين للتشغيل. لم يحدث نشر من جهتي.
- الترتيبات الكاملة ما زالت غير محسوبة؛ صفحة البناء جاهزة لذلك، لكن لا يجوز وصف الملف بأنه مكتمل قبل تشغيلها والتحقق من ناتجها.
