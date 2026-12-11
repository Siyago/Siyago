import WORD_DATA from "../../data/words.json";
import DAILY_ANSWERS from "../../data/daily-answers-2026.json";

function normalize(value) {
  return String(value || "").normalize("NFKC")
    .replace(/[ًٌٍَُِّْـٰ]/g, "")
    .replace(/[أإآ]/g, "ا")
    .replace(/[ة]/g, "ه")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

function getDailyWords() {
  const unique = new Map();
  for (const value of WORD_DATA.dailyWords || []) {
    const word = String(value || "").normalize("NFKC")
      .replace(/[ًٌٍَُِّْـٰ]/g, "")
      .replace(/\s+/g, " ").trim();
    const key = normalize(word);
    if (key && word && !unique.has(key)) unique.set(key, word);
  }
  if (unique.size !== 1000) {
    throw new Error("قائمة الإجابات اليومية يجب أن تحتوي على 1000 كلمة فريدة.");
  }
  return [...unique.values()];
}

function hashString(value) {
  let hash = 2166136261;
  for (let i = 0; i < value.length; i++) {
    hash = Math.imul(hash ^ value.charCodeAt(i), 16777619);
  }
  return hash >>> 0;
}

// Must remain identical to the daily answer selector in functions/api/guess.js.
const FIRST_PUZZLE_DATE = "2024-01-01";
function selectDailyAnswer(words, date, secret) {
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

function todayInRiyadh() {
  const parts = new Intl.DateTimeFormat("en", {
    timeZone: "Asia/Riyadh", year: "numeric", month: "2-digit", day: "2-digit",
    calendar: "gregory"
  }).formatToParts(new Date());
  const values = Object.fromEntries(parts.map(part => [part.type, part.value]));
  return values.year + "-" + values.month + "-" + values.day;
}

function validDate(value) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const timestamp = Date.parse(value + "T00:00:00Z");
  return Number.isFinite(timestamp) && new Date(timestamp).toISOString().slice(0, 10) === value;
}

export async function onRequestPost({ request, env }) {
  const suppliedKey = request.headers.get("x-setup-key");
  if (!env.SETUP_KEY || suppliedKey !== env.SETUP_KEY) {
    return Response.json({ error: "المفتاح غير صحيح." }, { status: 401 });
  }

  let body;
  try { body = await request.json(); }
  catch { return Response.json({ error: "بيانات الطلب غير صالحة." }, { status: 400 }); }

  if (body?.action === "list") {
    return Response.json({
      from: DAILY_ANSWERS.from,
      to: DAILY_ANSWERS.to,
      count: DAILY_ANSWERS.count,
      answers: DAILY_ANSWERS.answers
    }, { headers: { "cache-control": "no-store, private" } });
  }

  const date = body?.date || todayInRiyadh();
  if (!validDate(date) || date < FIRST_PUZZLE_DATE || date > todayInRiyadh()) {
    return Response.json({ error: "التاريخ غير صالح أو لم يحن موعده." }, { status: 400 });
  }

  const words = getDailyWords();
  if (!words.length) return Response.json({ error: "قائمة كلمات الألغاز فارغة." }, { status: 500 });

  const override = (DAILY_ANSWERS.answers || []).find(item => item.date === date)?.word;
  const answer = override || selectDailyAnswer(words, date, env.SETUP_KEY);
  return Response.json({ date, answer }, { headers: { "cache-control": "no-store, private" } });
}
