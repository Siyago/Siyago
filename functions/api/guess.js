import WORD_DATA from "../../data/words.json";
import DAILY_ANSWERS from "../../data/daily-answers-2026.json";
import CONTEXT_DATA from "../../data/contextual-relations-v1.json";

const MODEL = "@cf/google/embeddinggemma-2";
const EMBEDDING_DIMENSIONS = 512;
const EXPECTED_WORD_COUNT = new Set((WORD_DATA.words || []).map(value => String(value || "").normalize("NFKC").replace(/[ًٌٍَُِّْـٰ]/g, "").replace(/\s+/g, " ").trim()).filter(word => word.length >= 2)).size;
const PAGE_SIZE = 1100;
const FIRST_PUZZLE_DATE = "2024-01-01";
const PUZZLE_CACHE_PREFIX = "https://siyago-puzzle-cache.invalid/daily-embeddinggemma2-siyago-v3-daily-overrides/";
const cachedPuzzles = new Map();
const DAILY_OVERRIDES = new Map((DAILY_ANSWERS.answers || []).map(item => [item.date, item.word]));
const CURATED_BY_ANCHOR = new Map((CONTEXT_DATA.anchors || []).map(anchor => [
  normalize(anchor.word),
  (anchor.related || []).map(item => normalize(item.word)).filter(Boolean)
]));

function normalize(value) {
  return String(value || "").normalize("NFKC")
    .replace(/[ًٌٍَُِّْـٰ]/g, "")
    .replace(/[أإآ]/g, "ا")
    .replace(/[ة]/g, "ه")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

function decodeVector(value) {
  if (typeof value !== "string") throw new Error("بيانات القاموس غير صالحة.");
  if (!value.startsWith("q:")) return JSON.parse(value);

  const encoded = value.slice(value.indexOf(":", 2) + 1);
  const binary = atob(encoded);
  const vector = new Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    const byte = binary.charCodeAt(i);
    vector[i] = (byte > 127 ? byte - 256 : byte) / 127;
  }
  return vector;
}

function cosineSimilarity(a, b) {
  if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) {
    throw new Error("تعذر مقارنة متجهات الكلمات.");
  }

  let dot = 0;
  let normA = 0;
  let normB = 0;

  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    normA += a[i] * a[i];
    normB += b[i] * b[i];
  }

  const denominator = Math.sqrt(normA * normB);
  return denominator === 0 ? 0 : dot / denominator;
}

function getRiyadhDate() {
  const parts = new Intl.DateTimeFormat("en", {
    timeZone: "Asia/Riyadh",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    calendar: "gregory"
  }).formatToParts(new Date());

  const values = Object.fromEntries(parts.map(part => [part.type, part.value]));
  return values.year + "-" + values.month + "-" + values.day;
}

function isValidPuzzleDate(value) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const timestamp = Date.parse(value + "T00:00:00Z");
  return Number.isFinite(timestamp) &&
    new Date(timestamp).toISOString().slice(0, 10) === value;
}

function hashString(value) {
  let hash = 2166136261;
  for (let i = 0; i < value.length; i++) {
    hash = Math.imul(hash ^ value.charCodeAt(i), 16777619);
  }
  return hash >>> 0;
}

// Every calendar date gets its own answer from the complete normalized dictionary.
// A deterministic permutation guarantees no answer repeats for 999 consecutive
// puzzle dates; a new permutation starts only after the entire pool is exhausted.
function selectDailyAnswer(words, date, secret) {
  // Explicitly assigned historical/current daily answers take priority over
  // the rotating 1,000-word pool without changing that pool or its schedule.
  const override = DAILY_OVERRIDES.get(date);
  if (typeof override === "string" && override.trim()) return override.trim();

  const firstDay = Math.floor(Date.parse(FIRST_PUZZLE_DATE + "T00:00:00Z") / 86400000);
  const dayNumber = Math.floor(Date.parse(date + "T00:00:00Z") / 86400000) - firstDay;
  const cycle = Math.floor(dayNumber / words.length);
  const position = ((dayNumber % words.length) + words.length) % words.length;

  let state = hashString(secret + ":" + cycle) || 0x9e3779b9;
  const random = () => {
    state = (state + 0x6D2B79F5) >>> 0;
    let value = state;
    value = Math.imul(value ^ (value >>> 15), value | 1);
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  };

  const shuffled = [...words];
  for (let i = shuffled.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
  }
  return shuffled[position];
}

function getDailyWords() {
  // Daily answers use the separately curated 1,000-word pool.
  // WORD_DATA.words is the shared semantic guessing vocabulary.
  const unique = new Map();
  for (const value of WORD_DATA.dailyWords || []) {
    const word = String(value || "").normalize("NFKC")
      .replace(/[ًٌٍَُِّْـٰ]/g, "")
      .replace(/\s+/g, " ")
      .trim();
    const key = normalize(word);
    if (key && word && !unique.has(key)) unique.set(key, word);
  }
  if (unique.size !== 1000) {
    throw new Error("قائمة الإجابات اليومية يجب أن تحتوي على 1000 كلمة فريدة.");
  }
  return [...unique.values()];
}

function makePuzzleCacheKey(date) {
  return new Request(PUZZLE_CACHE_PREFIX + date);
}

function makeRankIndexes(ranked) {
  const rankByWord = new Map();
  const rankByExactWord = new Map();

  ranked.forEach((item, index) => {
    const rank = index + 1;
    rankByExactWord.set(item.word, rank);

    const key = normalize(item.word);
    const previous = rankByWord.get(key);
    if (!previous || rank < previous) rankByWord.set(key, rank);
  });

  return { rankByWord, rankByExactWord };
}

function makeCuratedRankIndex(targetWord) {
  const related = CURATED_BY_ANCHOR.get(normalize(targetWord)) || [];
  return new Map(related.map((word, index) => [word, index + 2]));
}

function restorePuzzle(saved) {
  const indexes = makeRankIndexes(saved.ranked);
  return {
    ...saved,
    ...indexes,
    curatedRankByWord: makeCuratedRankIndex(saved.targetWord)
  };
}

async function buildPuzzle(env, date) {
  if (!env.SETUP_KEY) {
    throw new Error("مفتاح SETUP_KEY غير مضبوط في إعدادات المشروع.");
  }

  const dailyWords = getDailyWords();
  if (!dailyWords.length) throw new Error("قائمة كلمات الألغاز اليومية فارغة.");

  if (!env.DICTIONARY) throw new Error("تخزين القاموس R2 غير مربوط. أضف binding باسم DICTIONARY.");
  const shardCount = Math.ceil(EXPECTED_WORD_COUNT / 256);
  const total = EXPECTED_WORD_COUNT;

  const targetWord = selectDailyAnswer(dailyWords, date, env.SETUP_KEY);
  const targetEmbedding = await env.AI.run(MODEL, {
    input: ["task: clustering | query: " + normalize(targetWord)],
    dimensions: EMBEDDING_DIMENSIONS
  });
  const targetVector = targetEmbedding?.data?.[0]?.embedding;
  if (!Array.isArray(targetVector) || targetVector.length !== EMBEDDING_DIMENSIONS) {
    throw new Error("تعذر تحليل كلمة اللغز.");
  }

  const ranked = [];
  const SHARDS_PER_READ = 4;
  for (let firstShard = 0; firstShard < shardCount; firstShard += SHARDS_PER_READ) {
    const shardIds = Array.from(
      { length: Math.min(SHARDS_PER_READ, shardCount - firstShard) },
      (_, index) => firstShard + index
    );
    const objects = await Promise.all(shardIds.map(shardId => {
      const key = "embeddings-v2/" + String(shardId).padStart(6, "0") + ".json";
      return env.DICTIONARY.get(key);
    }));
    for (let index = 0; index < objects.length; index++) {
      const object = objects[index];
      if (!object) throw new Error("جزء من قاموس الكلمات غير موجود في R2. أعد تجهيز القاموس.");
      let entries;
      try { entries = JSON.parse(await object.text()); }
      catch { throw new Error("تعذر قراءة جزء من قاموس الكلمات."); }
      if (!Array.isArray(entries)) throw new Error("بيانات جزء القاموس غير صالحة.");
      for (const entry of entries) {
        if (!Array.isArray(entry) || typeof entry[0] !== "string" || typeof entry[1] !== "string") {
          throw new Error("توجد بيانات غير صالحة في القاموس.");
        }
        ranked.push({
          word: entry[0],
          score: cosineSimilarity(decodeVector(entry[1]), targetVector)
        });
      }
    }
  }

  if (ranked.length !== total) {
    throw new Error("القاموس غير مكتمل أثناء بناء ترتيب الكلمات.");
  }

  ranked.sort((a, b) =>
    (b.score - a.score) || a.word.localeCompare(b.word, "ar")
  );

  const targetIndex = ranked.findIndex(item => normalize(item.word) === normalize(targetWord));

  // Some explicitly assigned answers are intentionally outside the existing
  // R2 dictionary. Their target embedding is still generated above, and an
  // exact guess wins; all dictionary guesses remain ranked against that vector.
  if (targetIndex > 0) {
    const [target] = ranked.splice(targetIndex, 1);
    ranked.unshift(target);
  }

  return {
    date,
    targetWord: ranked[0].word,
    targetVector,
    ranked,
    ...makeRankIndexes(ranked),
    curatedRankByWord: makeCuratedRankIndex(targetWord)
  };
}

async function getPuzzle(env, date) {
  // Cache only fully resolved puzzle data between requests.
  // Never share an in-flight Promise across Cloudflare Worker requests.
  if (cachedPuzzles.has(date)) return cachedPuzzles.get(date);

  const cache = caches.default;
  const key = makePuzzleCacheKey(date);

  if (cache) {
    try {
      const response = await cache.match(key);
      if (response) {
        const saved = await response.json();
        if (
          saved?.date === date &&
          Array.isArray(saved.ranked) &&
          saved.targetVector &&
          typeof saved.targetWord === "string"
        ) {
          const puzzle = restorePuzzle(saved);
          cachedPuzzles.set(date, puzzle);
          while (cachedPuzzles.size > 2) {
            cachedPuzzles.delete(cachedPuzzles.keys().next().value);
          }
          return puzzle;
        }
      }
    } catch {
      // A corrupt cache entry is ignored and rebuilt from R2.
    }
  }

  const puzzle = await buildPuzzle(env, date);

  if (cache) {
    try {
      const saved = {
        date: puzzle.date,
        targetWord: puzzle.targetWord,
        targetVector: puzzle.targetVector,
        ranked: puzzle.ranked
      };
      await cache.put(key, new Response(JSON.stringify(saved), {
        headers: {
          "content-type": "application/json",
          "cache-control": "public, max-age=31536000, immutable"
        }
      }));
    } catch {
      // Cache failure must not invalidate a successfully built puzzle.
    }
  }

  cachedPuzzles.set(date, puzzle);
  while (cachedPuzzles.size > 2) {
    cachedPuzzles.delete(cachedPuzzles.keys().next().value);
  }
  return puzzle;
}

function rankForGuess(puzzle, normalizedWord, similarity) {
  // If the submitted word exists in the dictionary, use its exact precomputed
  // position. Do not approximate its rank by binary-searching a float score.
  const curatedRank = puzzle.curatedRankByWord?.get(normalizedWord);
  if (Number.isInteger(curatedRank)) return curatedRank;

  const rankOffset = puzzle.curatedRankByWord?.size ? puzzle.curatedRankByWord.size : 0;
  const dictionaryRank = puzzle.rankByWord.get(normalizedWord);
  if (Number.isInteger(dictionaryRank)) return dictionaryRank + rankOffset;

  // Unknown words are inserted after all dictionary words with a strictly
  // higher similarity. This binary search operates on the sorted score list.
  let low = 0;
  let high = puzzle.ranked.length;
  while (low < high) {
    const middle = (low + high) >>> 1;
    if (puzzle.ranked[middle].score > similarity) low = middle + 1;
    else high = middle;
  }
  return low + 1 + (puzzle.curatedRankByWord?.size || 0);
}

async function puzzleFingerprint(targetWord, secret) {
  const encoder = new TextEncoder();
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const signature = await crypto.subtle.sign(
    "HMAC",
    key,
    encoder.encode(targetWord)
  );
  return [...new Uint8Array(signature)]
    .slice(0, 6)
    .map(byte => byte.toString(16).padStart(2, "0"))
    .join("")
    .toUpperCase();
}

function jsonError(error, fallback) {
  return Response.json(
    { error: error?.message || fallback },
    { status: 500 }
  );
}

export async function onRequestGet({ request, env }) {
  try {
    const requestedDate =
      new URL(request.url).searchParams.get("date") || getRiyadhDate();

    if (!isValidPuzzleDate(requestedDate) || requestedDate < FIRST_PUZZLE_DATE || requestedDate > getRiyadhDate()) {
      return Response.json(
        { error: "التاريخ غير صالح أو لم يحن موعد هذا اللغز." },
        { status: 400 }
      );
    }

    const puzzle = await getPuzzle(env, requestedDate);
    const puzzleId = await puzzleFingerprint(puzzle.targetWord, env.SETUP_KEY);

    return Response.json({
      ready: true,
      date: requestedDate,
      puzzleId
    });
  } catch (error) {
    return jsonError(error, "تعذر تجهيز اللغز.");
  }
}

export async function onRequestPost({ request, env }) {
  let body;
  try {
    body = await request.json();
  } catch {
    return Response.json(
      { error: "أرسل طلبًا بصيغة JSON صحيحة." },
      { status: 400 }
    );
  }

  if (typeof body?.word !== "string") {
    return Response.json({ error: "اكتب كلمة صحيحة." }, { status: 400 });
  }

  const word = body.word.normalize("NFKC")
    .replace(/[ًٌٍَُِّْـٰ]/g, "")
    .replace(/\s+/g, " ")
    .trim();
  const normalizedWord = normalize(word);

  if (!word || [...word].length > 40 || !/[\u0621-\u064A]/.test(word)) {
    return Response.json({ error: "اكتب كلمة عربية صحيحة." }, { status: 400 });
  }

  const requestedDate = body.date || getRiyadhDate();
  if (!isValidPuzzleDate(requestedDate) || requestedDate < FIRST_PUZZLE_DATE || requestedDate > getRiyadhDate()) {
    return Response.json(
      { error: "التاريخ غير صالح أو لم يحن موعد هذا اللغز." },
      { status: 400 }
    );
  }

  try {
    const puzzle = await getPuzzle(env, requestedDate);
    const embedded = await env.AI.run(MODEL, {
      input: ["task: clustering | query: " + normalizedWord],
      dimensions: EMBEDDING_DIMENSIONS
    });
    const vector = embedded?.data?.[0]?.embedding;

    if (!Array.isArray(vector)) {
      throw new Error("لم نتمكن من تحليل الكلمة.");
    }

    const similarity = cosineSimilarity(vector, puzzle.targetVector);
    const won = normalizedWord === normalize(puzzle.targetWord);
    const rank = won
      ? 1
      : rankForGuess(puzzle, normalizedWord, similarity);
    const score = won
      ? 100
      : Math.max(0, Math.min(100,
          Math.round((similarity + 1) * 500000) / 10000
        ));
    const puzzleId = await puzzleFingerprint(puzzle.targetWord, env.SETUP_KEY);

    return Response.json({
      word,
      date: requestedDate,
      rank,
      score,
      similarity: Number(similarity.toFixed(10)),
      puzzleId,
      won
    });
  } catch (error) {
    return jsonError(error, "حدث خطأ أثناء حساب التخمين.");
  }
}
