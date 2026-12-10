import WORD_DATA from "../../data/words.json";

const MODEL = "@cf/baai/bge-m3";
const PAGE_SIZE = 1100;
const cachedPuzzles = new Map();
const loadingPuzzles = new Map();

function normalize(value) {
  return String(value || "").normalize("NFKC")
    .replace(/[ًٌٍَُِّْـٰ]/g, "")
    .replace(/[أإآ]/g, "ا").replace(/[ة]/g, "ه")
    .replace(/\s+/g, " ").trim().toLowerCase();
}

function normalizeAlif(value) {
  return String(value || "").normalize("NFKC")
    .replace(/[ًٌٍَُِّْـٰ]/g, "")
    .replace(/[أإآ]/g, "ا")
    .replace(/\s+/g, " ").trim().toLowerCase();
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

function cosine(a, b) {
  if (a.length !== b.length) throw new Error("تعذر مقارنة متجهات الكلمات.");
  let dot = 0, normA = 0, normB = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    normA += a[i] * a[i];
    normB += b[i] * b[i];
  }
  const magnitude = Math.sqrt(normA * normB);
  return magnitude === 0 ? 0 : dot / magnitude;
}

function getRiyadhDate() {
  const parts = new Intl.DateTimeFormat("en", {
    timeZone: "Asia/Riyadh", year: "numeric", month: "2-digit", day: "2-digit"
  }).formatToParts(new Date());
  const values = Object.fromEntries(parts.map(part => [part.type, part.value]));
  return values.year + "-" + values.month + "-" + values.day;
}

function isValidPuzzleDate(value) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const timestamp = Date.parse(value + "T00:00:00Z");
  return Number.isFinite(timestamp) && new Date(timestamp).toISOString().slice(0, 10) === value;
}

function hashString(value) {
  let hash = 2166136261;
  for (let i = 0; i < value.length; i++) hash = Math.imul(hash ^ value.charCodeAt(i), 16777619);
  return hash >>> 0;
}

function shuffledDailyWord(words, date, secret) {
  const dayNumber = Math.floor(Date.parse(date + "T00:00:00Z") / 86400000);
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

async function buildPuzzle(env, date) {
  const countResult = await env.DB.prepare("SELECT COUNT(*) AS total FROM words").first();
  const total = Number(countResult?.total || 0);
  if (!total) throw new Error("قاموس اللعبة غير مجهز. جهّز الكلمات أولاً.");

  // Deduplicate using the same canonical form used for guesses, so spelling variants cannot become separate daily answers.
  const dailyWords = [...new Map((WORD_DATA.dailyWords?.length ? WORD_DATA.dailyWords : WORD_DATA.words).map(word => {
    const cleaned = String(word || "").normalize("NFKC").replace(/[ًٌٍَُِّْـٰ]/g, "").trim();
    return [normalize(cleaned), cleaned];
  }).filter(([key, word]) => key && word)).values()];
  if (!env.SETUP_KEY) throw new Error("مفتاح SETUP_KEY غير مضبوط في إعدادات المشروع.");
  // The daily answer is deterministic from the date and secret key.
  // Do not write it to D1: repeated puzzle builds must not consume the free row-write quota.
  const targetWord = shuffledDailyWord(dailyWords, date, env.SETUP_KEY);
  const targetRow = await env.DB.prepare(
    "SELECT word, vector FROM words WHERE word = ?"
  ).bind(targetWord).first();
  if (!targetRow) throw new Error("كلمة اليوم غير موجودة في القاموس. أعد تهيئة الكلمات من صفحة /setup.html.");

  const targetVector = decodeVector(targetRow.vector);
  const ranked = [];
  let lastWord = "";
  while (ranked.length < total) {
    const page = await env.DB.prepare(
      "SELECT word, vector FROM words WHERE word > ? ORDER BY word LIMIT ?"
    ).bind(lastWord, PAGE_SIZE).all();
    const rows = page.results || [];
    if (!rows.length) break;
    for (const row of rows) {
      ranked.push({ word: row.word, score: cosine(decodeVector(row.vector), targetVector) });
    }
    lastWord = rows[rows.length - 1].word;
  }

  ranked.sort((a, b) => {
    if (a.word === targetRow.word) return -1;
    if (b.word === targetRow.word) return 1;
    return b.score - a.score || a.word.localeCompare(b.word);
  });

  const rankByWord = new Map();
  const rankByExactWord = new Map();
  ranked.forEach((item, index) => {
    const rank = index + 1;
    rankByExactWord.set(item.word, rank);
    const key = normalize(item.word);
    if (!rankByWord.has(key) || rank < rankByWord.get(key)) rankByWord.set(key, rank);
  });
  return {
    date,
    targetWord: targetRow.word,
    targetVector,
    ranked,
    rankByWord,
    rankByExactWord
  };
}

async function puzzleFingerprint(targetWord, secret) {
  const encoder = new TextEncoder();
  const key = await crypto.subtle.importKey(
    "raw", encoder.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]
  );
  const signature = await crypto.subtle.sign("HMAC", key, encoder.encode(targetWord));
  return [...new Uint8Array(signature)].slice(0, 6).map(byte => byte.toString(16).padStart(2, "0")).join("").toUpperCase();
}

function puzzleCacheKey(date) {
  return new Request("https://siyago-puzzle-cache.invalid/daily/" + date);
}

function restorePuzzle(data) {
  const rankByWord = new Map();
  const rankByExactWord = new Map();
  data.ranked.forEach((item, index) => {
    const rank = index + 1;
    rankByExactWord.set(item.word, rank);
    const key = normalize(item.word);
    if (!rankByWord.has(key) || rank < rankByWord.get(key)) rankByWord.set(key, rank);
  });
  return { ...data, rankByWord, rankByExactWord };
}

async function getPuzzle(env, date) {
  if (cachedPuzzles.has(date)) return cachedPuzzles.get(date);
  if (loadingPuzzles.has(date)) return loadingPuzzles.get(date);

  const pending = (async () => {
    const cache = caches.default;
    const key = puzzleCacheKey(date);
    if (cache) {
      try {
        const response = await cache.match(key);
        if (response) {
          const saved = await response.json();
          if (saved?.date === date && Array.isArray(saved.ranked) && saved.targetVector) {
            return restorePuzzle(saved);
          }
        }
      } catch {}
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
          headers: { "content-type": "application/json", "cache-control": "public, max-age=31536000, immutable" }
        }));
      } catch {}
    }
    return puzzle;
  })();

  loadingPuzzles.set(date, pending);
  try {
    const puzzle = await pending;
    cachedPuzzles.set(date, puzzle);
    while (cachedPuzzles.size > 2) cachedPuzzles.delete(cachedPuzzles.keys().next().value);
    return puzzle;
  } finally {
    loadingPuzzles.delete(date);
  }
}

function findUnknownRank(ranked, similarity) {
  let low = 0, high = ranked.length;
  while (low < high) {
    const middle = (low + high) >>> 1;
    if (ranked[middle].score > similarity) low = middle + 1;
    else high = middle;
  }
  return low + 1;
}

export async function onRequestGet({ request, env }) {
  try {
    const requestedDate = new URL(request.url).searchParams.get("date") || getRiyadhDate();
    if (!isValidPuzzleDate(requestedDate) || requestedDate > getRiyadhDate()) {
      return Response.json({ error: "التاريخ غير صالح أو لم يحن موعد هذا اللغز." }, { status: 400 });
    }
    const puzzle = await getPuzzle(env, requestedDate);
    const puzzleId = await puzzleFingerprint(puzzle.targetWord, env.SETUP_KEY);
    return Response.json({ ready: true, date: requestedDate, puzzleId });
  } catch (error) {
    return Response.json({ error: error.message || "تعذر تجهيز اللغز." }, { status: 500 });
  }
}

export async function onRequestPost({ request, env }) {
  let body;
  try { body = await request.json(); }
  catch { return Response.json({ error: "أرسل طلبًا بصيغة JSON صحيحة." }, { status: 400 }); }

  if (typeof body?.word !== "string") {
    return Response.json({ error: "اكتب كلمة صحيحة." }, { status: 400 });
  }
  const rawWord = String(body.word || "").normalize("NFKC")
    .replace(/[ًٌٍَُِّْـٰ]/g, "").replace(/\s+/g, " ").trim();
  const normalizedWord = normalize(rawWord);
  if (!rawWord || [...rawWord].length > 40 || !/[\u0621-\u064A]/.test(rawWord)) {
    return Response.json({ error: "اكتب كلمة عربية صحيحة." }, { status: 400 });
  }

  try {
    const requestedDate = body.date || getRiyadhDate();
    if (!isValidPuzzleDate(requestedDate) || requestedDate > getRiyadhDate()) {
      return Response.json({ error: "التاريخ غير صالح أو لم يحن موعد هذا اللغز." }, { status: 400 });
    }
    const puzzle = await getPuzzle(env, requestedDate);
    const embedded = await env.AI.run(MODEL, { text: [normalizedWord] });
    const vector = embedded.data?.[0];
    if (!vector) throw new Error("لم نتمكن من تحليل الكلمة.");

    const similarity = cosine(vector, puzzle.targetVector);
    const won = rawWord === puzzle.targetWord || normalizedWord === normalize(puzzle.targetWord);
    // Rank and proximity come from the same similarity against this date's target.
    const rank = won ? 1 : findUnknownRank(puzzle.ranked, similarity);
    const score = won ? 100 : Math.max(0, Math.min(100, Math.round((similarity + 1) * 500000) / 10000));
    return Response.json({ word: rawWord, rank, score, won });
  } catch (error) {
    return Response.json({ error: error.message || "حدث خطأ أثناء حساب التخمين." }, { status: 500 });
  }
}
