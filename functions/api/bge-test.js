const TEST_WORDS = [
  "شاي", "سكر", "قهوة", "كوب", "نعناع", "حليب",
  "خل", "حامض", "ليمون", "خل تفاح", "مخلل", "ماء",
  "طبيب", "مستشفى", "دواء", "مريض", "بحر", "سفينة", "سمك", "شاطئ"
];

function cosine(a, b) {
  if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) {
    throw new Error("أبعاد المتجهات غير متطابقة.");
  }
  let dot = 0, aa = 0, bb = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    aa += a[i] * a[i];
    bb += b[i] * b[i];
  }
  return dot / (Math.sqrt(aa * bb) || 1);
}

function extractVectors(result, expected) {
  const data = result?.data;
  if (!Array.isArray(data) || data.length !== expected) {
    throw new Error("استجابة نموذج التضمين غير مكتملة.");
  }
  return data.map((item) => {
    const vector = Array.isArray(item) ? item : item?.embedding;
    if (!Array.isArray(vector) || !vector.length || !vector.every(Number.isFinite)) {
      throw new Error("صيغة المتجهات التي أعادها النموذج غير متوقعة.");
    }
    return vector;
  });
}

function rankFor(anchor, words, vectors) {
  const index = words.indexOf(anchor);
  return words.map((word, i) => ({
    word,
    similarity: Number(cosine(vectors[index], vectors[i]).toFixed(6))
  })).filter(item => item.word !== anchor)
    .sort((a, b) => b.similarity - a.similarity);
}

export async function onRequestGet({ request, env }) {
  const supplied = request.headers.get("x-setup-key");
  if (!env.SETUP_KEY || supplied !== env.SETUP_KEY) {
    return Response.json({ error: "غير مصرح." }, { status: 401 });
  }
  if (!env.AI) {
    return Response.json({ error: "ربط Workers AI غير موجود." }, { status: 503 });
  }

  try {
    // One small fixed batch per model. No R2 reads/writes and no dictionary rebuild.
    const [bgeResult, currentResult] = await Promise.all([
      env.AI.run("@cf/baai/bge-m3", { text: TEST_WORDS }),
      env.AI.run("@cf/google/embeddinggemma-2", {
        input: TEST_WORDS.map(word => "task: clustering | query: " + word),
        dimensions: 512
      })
    ]);

    const bgeVectors = extractVectors(bgeResult, TEST_WORDS.length);
    const currentVectors = extractVectors(currentResult, TEST_WORDS.length);
    const anchors = ["شاي", "خل", "طبيب", "بحر"];

    return Response.json({
      ok: true,
      note: "اختبار عينة ثابتة فقط؛ لم تتم قراءة أو كتابة أي ملف في R2.",
      wordsTested: TEST_WORDS.length,
      models: {
        bgeM3: {
          dimensions: bgeVectors[0].length,
          rankings: Object.fromEntries(anchors.map(word => [word, rankFor(word, TEST_WORDS, bgeVectors).slice(0, 10)]))
        },
        currentEmbeddingGemma: {
          dimensions: currentVectors[0].length,
          rankings: Object.fromEntries(anchors.map(word => [word, rankFor(word, TEST_WORDS, currentVectors).slice(0, 10)]))
        }
      }
    }, { headers: { "cache-control": "no-store" } });
  } catch (error) {
    return Response.json({
      error: error?.message || "تعذر تشغيل اختبار النموذجين."
    }, { status: 502, headers: { "cache-control": "no-store" } });
  }
}
