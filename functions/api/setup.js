import WORD_DATA from "../../data/words.json";

const MODEL = "@cf/google/embeddinggemma-2";
const EMBEDDING_DIMENSIONS = 512;
const BATCH_SIZE = 32;
const SHARD_SIZE = 256;
const REQUEST_SIZE = 64;
const R2_PREFIX = "embeddings-v2/";

function normalize(value) {
  return String(value || "").normalize("NFKC")
    .replace(/[ًٌٍَُِّْـٰ]/g, "")
    .replace(/[أإآ]/g, "ا").replace(/[ة]/g, "ه")
    .replace(/\s+/g, " ").trim().toLowerCase();
}

function encodeVector(vector) {
  const max = Math.max(...vector.map(value => Math.abs(value))) || 1;
  const bytes = new Uint8Array(vector.length);
  for (let i = 0; i < vector.length; i++) {
    const signed = Math.max(-127, Math.min(127, Math.round(vector[i] / max * 127)));
    bytes[i] = signed & 255;
  }
  let binary = "";
  for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
  return "q:" + max.toPrecision(7) + ":" + btoa(binary);
}

function canonicalWord(value) {
  return String(value || "").normalize("NFKC")
    .replace(/[ًٌٍَُِّْـٰ]/g, "")
    .replace(/\s+/g, " ").trim();
}

const WORDS = [...new Set((WORD_DATA.words || []).map(canonicalWord).filter(word => word.length >= 2))];

export async function onRequestPost({ request, env }) {
  const secret = request.headers.get("x-setup-key");
  if (!env.SETUP_KEY || secret !== env.SETUP_KEY) {
    return Response.json({ error: "غير مصرح." }, { status: 401 });
  }
  if (!env.DICTIONARY) {
    return Response.json({ error: "تخزين القاموس R2 غير مربوط بعد. أضف binding باسم DICTIONARY." }, { status: 503 });
  }

  let body = {};
  try { body = await request.json(); } catch {}
  const offset = Number.isInteger(body.offset) && body.offset >= 0 ? body.offset : 0;
  const requestedLimit = Number.isInteger(body.limit) ? body.limit : SHARD_SIZE;
  const limit = Math.max(1, Math.min(REQUEST_SIZE, requestedLimit));

  if (offset >= WORDS.length) {
    return Response.json({ ok: true, processed: 0, total: WORDS.length, nextOffset: WORDS.length, done: true });
  }
  if (offset % REQUEST_SIZE !== 0) {
    return Response.json({ error: "موضع الاستئناف غير متوافق مع حجم الدفعة. ابدأ من آخر تقدم محفوظ." }, { status: 400 });
  }

  try {
    const selected = WORDS.slice(offset, offset + limit);
    const packed = [];
    for (let i = 0; i < selected.length; i += BATCH_SIZE) {
      const batch = selected.slice(i, i + BATCH_SIZE);
      const output = await env.AI.run(MODEL, {
        input: batch.map(word => "task: clustering | query: " + normalize(word)),
        dimensions: EMBEDDING_DIMENSIONS
      });
      if (!Array.isArray(output.data) || output.data.length !== batch.length ||
          output.data.some(item => !Array.isArray(item?.embedding) || item.embedding.length !== EMBEDDING_DIMENSIONS)) {
        throw new Error("استجابة نموذج الكلمات غير مكتملة. أعد المحاولة من نفس موضع البداية.");
      }
      for (let j = 0; j < batch.length; j++) packed.push([batch[j], encodeVector(output.data[j].embedding)]);
    }

    const shardId = Math.floor(offset / SHARD_SIZE);
    const key = R2_PREFIX + String(shardId).padStart(6, "0") + ".json";
    // Each request processes 64 words, but R2 keeps the existing 256-word shard format.
    // Replace this segment in-place so retries never duplicate entries or erase earlier segments.
    const shardOffset = offset % SHARD_SIZE;
    let merged = [];
    if (shardOffset > 0) {
      const previousObject = await env.DICTIONARY.get(key);
      if (!previousObject) throw new Error("جزء القاموس السابق غير موجود في R2؛ أعد المحاولة من نفس الموضع.");
      merged = await previousObject.json();
      if (!Array.isArray(merged)) throw new Error("بيانات جزء القاموس السابق غير صالحة.");
    }
    for (let i = 0; i < packed.length; i++) merged[shardOffset + i] = packed[i];
    await env.DICTIONARY.put(key, JSON.stringify(merged), {
      httpMetadata: { contentType: "application/json" }
    });

    const nextOffset = offset + packed.length;
    return Response.json({
      ok: true,
      processed: packed.length,
      total: WORDS.length,
      nextOffset,
      remaining: Math.max(0, WORDS.length - nextOffset),
      done: nextOffset >= WORDS.length,
      message: nextOffset >= WORDS.length
        ? "اكتمل تجهيز القاموس العربي."
        : "تم حفظ هذه الدفعة في R2. نكمل تلقائيًا."
    });
  } catch (error) {
    return Response.json({ error: error.message || "فشل تجهيز القاموس." }, { status: 500 });
  }
}
