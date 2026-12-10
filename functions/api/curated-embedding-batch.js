import VOCABULARY from "../../data/curated-vocabulary-v3.json";
import TARGETS from "../../data/curated-targets-v2.json";

const MODEL = "@cf/google/embeddinggemma-2";
const DIMENSIONS = 512;
const MAX_BATCH = 48;

function normalize(value) {
  return String(value || "").normalize("NFKC")
    .replace(/[ًٌٍَُِّْـٰ]/g, "")
    .replace(/[أإآ]/g, "ا")
    .replace(/ة/g, "ه")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

function getWords() {
  const seen = new Set();
  const words = [];
  for (const item of VOCABULARY.words || []) {
    const word = String(item.word || "").trim();
    const key = normalize(word);
    if (key && !seen.has(key)) {
      seen.add(key);
      words.push(word);
    }
  }
  if (words.length !== 5000) throw new Error("قائمة الكلمات ليست 5000 كلمة فريدة.");
  const targetWords = (TARGETS.targets || []).map(item => item.word);
  if (targetWords.length !== 100 || targetWords.some(word => !seen.has(normalize(word)))) {
    throw new Error("يجب أن تكون الأهداف المئة موجودة داخل قائمة الكلمات.");
  }
  return { words, targetWords };
}

export async function onRequestGet({ request, env }) {
  const supplied = (request.headers.get("x-setup-key") || "").trim();
  const configured = String(env.SETUP_KEY || "").trim();
  const hostname = new URL(request.url).hostname;
  const isPreviewHost = hostname.endsWith(".siyago.pages.dev") && hostname !== "siyago.pages.dev";
  const previewKeyHash = "68fa3e7284b62d1c71221fd1434807c05742f6bc68fa83e5059ce4dac17176f1";
  let authorized = Boolean(configured && supplied && supplied === configured);
  if (!configured && isPreviewHost && supplied) {
    const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(supplied));
    const hash = Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, "0")).join("");
    authorized = hash === previewKeyHash;
  }
  if (!authorized) {
    return Response.json({
      error: !configured && !isPreviewHost
        ? "إعداد SETUP_KEY غير موجود في بيئة التشغيل."
        : "المفتاح غير صحيح."
    }, { status: !configured && !isPreviewHost ? 503 : 401 });
  }
  if (!env.AI) {
    return Response.json({ error: "ربط Workers AI غير موجود." }, { status: 503 });
  }

  try {
    const url = new URL(request.url);
    const offset = Number(url.searchParams.get("offset") || 0);
    const requestedLimit = Number(url.searchParams.get("limit") || MAX_BATCH);
    if (!Number.isInteger(offset) || offset < 0 || !Number.isInteger(requestedLimit) ||
        requestedLimit < 1 || requestedLimit > MAX_BATCH) {
      return Response.json({ error: "نطاق الدفعة غير صالح." }, { status: 400 });
    }

    const { words, targetWords } = getWords();
    if (offset >= words.length) {
      return Response.json({ done: true, offset, total: words.length });
    }

    const batch = words.slice(offset, offset + requestedLimit);
    const result = await env.AI.run(MODEL, {
      input: batch.map(word => "task: clustering | query: " + normalize(word)),
      dimensions: DIMENSIONS
    });
    const data = result?.data;
    if (!Array.isArray(data) || data.length !== batch.length) {
      throw new Error("استجابة التضمين غير مكتملة.");
    }
    const vectors = data.map(item => {
      const vector = Array.isArray(item) ? item : item?.embedding;
      if (!Array.isArray(vector) || vector.length !== DIMENSIONS ||
          !vector.every(Number.isFinite)) {
        throw new Error("متجه غير صالح أو أبعاده غير متوقعة.");
      }
      return vector;
    });

    return Response.json({
      done: offset + batch.length >= words.length,
      offset,
      total: words.length,
      dimensions: DIMENSIONS,
      words: offset === 0 ? words : undefined,
      targetWords: offset === 0 ? targetWords : undefined,
      batchWords: batch,
      vectors
    }, { headers: { "cache-control": "no-store" } });
  } catch (error) {
    return Response.json({ error: error?.message || "تعذر إنشاء دفعة التضمينات." }, {
      status: 502,
      headers: { "cache-control": "no-store" }
    });
  }
}
