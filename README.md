# كونتيكستو عربي — نسخة أولية

هذه حزمة أولية لموقع يومي عربي. تستخدم Cloudflare Pages Functions وD1 وWorkers AI (`@cf/baai/bge-m3`) لحساب التشابه الدلالي متعدد اللغات.

## قبل النشر
1. أنشئ مشروع Pages جديدًا مستقلًا، ولا ترفع الملفات فوق مشروع Klub Outside.
2. أنشئ قاعدة D1 جديدة باسم `contexto-arabic-db`.
3. اربط قاعدة D1 بالمشروع باسم `DB`.
4. أضف Workers AI binding باسم `AI`.
5. أضف متغيرًا سريًا باسم `SETUP_KEY` واختر قيمة طويلة خاصة بك.
6. نفّذ ملف `migrations/0001_init.sql` على قاعدة D1.
7. ارفع محتويات المجلد إلى مستودع Git متصل بمشروع Pages ثم انشره.
8. بعد النشر نفّذ طلب POST إلى `/api/setup` مع ترويسة `x-setup-key` التي تحمل قيمة `SETUP_KEY`.

## تنبيه مهم
هذه نسخة إثبات فكرة وليست نسخة إطلاق: قاموسها صغير ومحدود، والترتيب محسوب داخل هذا القاموس فقط. كما أن اختيار كلمة اليوم في هذه النسخة تجريبي ويحتاج إلى استبداله بجدول ألغاز يومية مضبوط قبل الإطلاق. لا تستخدمها كموقع عام قبل توسيع القاموس، واختبار جودة embeddings العربية، وإضافة حماية من التخمين الآلي.

## إعداد D1
```sql
CREATE TABLE IF NOT EXISTS words (word TEXT PRIMARY KEY, vector TEXT NOT NULL);
```

## تهيئة القاموس
```bash
curl -X POST https://YOUR-SITE.pages.dev/api/setup -H "x-setup-key: YOUR_SETUP_KEY"
```

تتطلب Workers AI binding وتفعيل خدمة Workers AI في حساب Cloudflare. نموذج BGE-M3 متعدد اللغات؛ راجع توثيق Cloudflare قبل الاعتماد على حدود الاستخدام والتكلفة.
