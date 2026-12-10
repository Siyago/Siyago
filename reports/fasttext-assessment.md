# FastText candidate assessment

## Decision

**Do not replace the current Siyago embedding engine with this FastText candidate.** Keep the candidate isolated on `arabic-fasttext-evaluation`.

## Build verification

- Model: Facebook Research `wiki.ar` FastText, 300 dimensions.
- Siyago vocabulary requested: 10,361 words.
- Vectors extracted: 10,274 words.
- Coverage: 99.16% (87 words missing).
- GitHub Actions run: successful; model download, extraction, evaluation, and commit all completed.
- Candidate files are on the evaluation branch only. The production `main` branch, Cloudflare deployment, and R2 dictionary were not changed.

## Semantic benchmark

- 10 anchor groups, 66 manually selected related-word pairs.
- Hit@10: 0.2121 (21.21%).
- Mean reciprocal rank: 0.0593.
- Several clear association failures:
  - شاي: قهوة ranked 21, نعناع 25, حليب 107, سكر 242.
  - مطر: سحاب 695, عاصفة 476, طقس 1304.
  - مدرسة: كتاب 975, فصل 4335, قلم 3220.
  - هاتف: تطبيق 1691, رسالة 1683.
  - مطار: حقيبة 3764, جواز 318.

The model often prioritizes inflectional variants, topical/news co-occurrences, or noisy named entities over useful game associations. High similarity for near-identical forms (for example الطبيب/طبيب and سيارات/سيارة) does not demonstrate good contextual ranking.

## Limitations

This benchmark is a useful rejection screen, not a complete head-to-head comparison: it measures FastText alone and does not yet run the same 66 pairs through the production EmbeddingGemma engine. A controlled baseline run is still needed to quantify the exact margin. However, the observed FastText score and failure examples are already too weak to justify a production switch.

## Next step

Keep EmbeddingGemma as production. If another candidate is tested, evaluate it and the current model on the exact same curated benchmark and compare Hit@10, MRR, and representative rankings before considering any migration.
