const $ = selector => document.querySelector(selector);
const form = $("#guess-form");
const input = $("#guess");
const submit = $("#submit");
const results = $("#results");
const message = $("#message");
const storageKey = "ctx-ar-game";
const streakKey = "ctx-ar-streak";

const storage = {
  get(key) { try { return localStorage.getItem(key); } catch { return null; } },
  set(key, value) { try { localStorage.setItem(key, value); return true; } catch { return false; } }
};

function getRiyadhDate(date = new Date()) {
  const parts = new Intl.DateTimeFormat("en", {
    timeZone: "Asia/Riyadh", year: "numeric", month: "2-digit", day: "2-digit"
  }).formatToParts(date);
  const values = Object.fromEntries(parts.map(part => [part.type, part.value]));
  return values.year + "-" + values.month + "-" + values.day;
}

function previousDate(date) {
  const [year, month, day] = date.split("-").map(Number);
  return new Date(Date.UTC(year, month - 1, day - 1)).toISOString().slice(0, 10);
}

function normalizeWord(word) {
  return String(word || "").normalize("NFKC")
    .replace(/[ًٌٍَُِّْـٰ]/g, "")
    .replace(/\s+/g, " ").trim().toLowerCase();
}

function readStoredJson(key, fallback) {
  try {
    const stored = storage.get(key);
    return stored ? JSON.parse(stored) : fallback;
  } catch { return fallback; }
}

function isValidGuess(item) {
  return item && typeof item.word === "string" &&
    Number.isInteger(item.rank) && item.rank > 0 &&
    Number.isFinite(item.score) && item.score >= 0 && item.score <= 100;
}

const today = getRiyadhDate();
const oldDay = storage.get("ctx-ar-day");
let game = readStoredJson(storageKey, null);
if (!game && oldDay === today) {
  game = { date: today, guesses: readStoredJson("ctx-ar-history", []).filter(isValidGuess), won: false };
}
if (game?.date === today && Array.isArray(game.guesses)) {
  game.guesses = game.guesses.filter(isValidGuess);
} else {
  game = { date: today, guesses: [], won: false };
}
game.won = game.won === true;

const storedStreak = readStoredJson(streakKey, {});
const streakData = {
  count: Number.isInteger(storedStreak?.count) && storedStreak.count > 0 ? storedStreak.count : 0,
  lastDate: typeof storedStreak?.lastDate === "string" ? storedStreak.lastDate : ""
};
const visibleStreak = [today, previousDate(today)].includes(streakData.lastDate) ? streakData.count : 0;

$("#date").textContent = new Intl.DateTimeFormat("ar-SA", {
  dateStyle: "full", timeZone: "Asia/Riyadh"
}).format(new Date());

const dayNumber = Math.floor((Date.parse(today + "T00:00:00Z") - Date.parse("2024-01-01T00:00:00Z")) / 86400000) + 1;
$("#puzzle-number").textContent = "لغز رقم " + new Intl.NumberFormat("ar-SA").format(dayNumber);

function attemptLabel(count) {
  if (count === 0) return "٠ محاولة";
  if (count === 1) return "محاولة واحدة";
  if (count === 2) return "محاولتان";
  if (count <= 10) return new Intl.NumberFormat("ar-SA").format(count) + " محاولات";
  return new Intl.NumberFormat("ar-SA").format(count) + " محاولة";
}

function rankLabel(rank) {
  return "#" + new Intl.NumberFormat("en").format(rank);
}

function rankClass(rank) {
  if (rank <= 300) return "rank-hot";
  if (rank <= 1500) return "rank-warm";
  return "rank-cold";
}

function saveGame() {
  storage.set(storageKey, JSON.stringify(game));
  storage.set("ctx-ar-history", JSON.stringify(game.guesses));
  storage.set("ctx-ar-day", today);
}

function render() {
  results.replaceChildren();
  const sortedGuesses = [...game.guesses].sort((a, b) => a.rank - b.rank);

  for (const item of sortedGuesses) {
    const row = document.createElement("tr");
    const wordCell = document.createElement("td");
    wordCell.className = "guess-word";
    wordCell.textContent = item.word;

    const rankCell = document.createElement("td");
    rankCell.className = "rank-cell";
    const rank = document.createElement("span");
    rank.className = "rank-pill " + rankClass(item.rank);
    rank.textContent = rankLabel(item.rank);
    const meter = document.createElement("span");
    meter.className = "meter";
    meter.setAttribute("role", "img");
    meter.setAttribute("aria-label", "درجة القرب " + item.score + " بالمئة");
    const fill = document.createElement("span");
    fill.className = "meter-fill " + rankClass(item.rank);
    fill.style.width = Math.max(0, Math.min(100, item.score)) + "%";
    meter.append(fill);
    rankCell.append(rank, meter);

    row.append(wordCell, rankCell);
    results.append(row);
  }

  const count = game.guesses.length;
  $("#count").textContent = new Intl.NumberFormat("ar-SA").format(count);
  $("#guess-total").textContent = attemptLabel(count);
  $("#best-rank").textContent = count ? rankLabel(Math.min(...game.guesses.map(item => item.rank))) : "—";
  $("#streak").textContent = new Intl.NumberFormat("ar-SA").format(visibleStreak);
  $("#empty-state").hidden = count > 0;
  $("#reset").hidden = count === 0;
  submit.disabled = game.won;
  input.disabled = game.won;
  if (game.won) message.textContent = "🎉 أحسنت! اكتشفت كلمة اليوم. ارجع بكرة للغز جديد.";
}

render();

$("#reset").addEventListener("click", () => {
  if (!game.guesses.length) return;
  const accepted = window.confirm("تمسح كل محاولاتك لهذا اليوم؟ ما تقدر تسترجعها بعد المسح.");
  if (!accepted) return;
  game = { date: today, guesses: [], won: false };
  saveGame();
  input.value = "";
  message.textContent = "تم مسح المحاولات. تقدر تبدأ من جديد!";
  render();
  input.focus();
});

// جهّز لغز اليوم أثناء قراءة اللاعب للتعليمات بدل انتظار أول تخمين.
const puzzleWarmup = fetch("/api/guess", { method: "GET", cache: "no-store" })
  .then(response => response.ok)
  .catch(() => false);

form.addEventListener("submit", async event => {
  event.preventDefault();
  const word = input.value.trim().replace(/\s+/g, " ");
  const normalized = normalizeWord(word);
  if (!normalized || game.won) return;

  if (game.guesses.some(guess => normalizeWord(guess.word) === normalized)) {
    message.textContent = "سبق وجرّبت هالكلمة. جرّب كلمة ثانية.";
    input.focus();
    return;
  }

  submit.disabled = true;
  input.disabled = true;
  message.textContent = "نحسب قرب الكلمة...";
  try {
    await puzzleWarmup;
    const response = await fetch("/api/guess", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ word })
    });
    let data;
    try { data = await response.json(); }
    catch { throw new Error("تعذر الاتصال بالخادم. حاول مرة ثانية."); }
    if (!response.ok) throw new Error(data.error || "ما قدرنا نحسب التخمين. حاول مرة ثانية.");
    if (!Number.isInteger(data.rank) || !Number.isFinite(data.score)) {
      throw new Error("وصلتنا نتيجة غير مكتملة. حاول مرة ثانية.");
    }

    game.guesses.push({ word, score: data.score, rank: data.rank });
    game.won = Boolean(data.won);
    if (game.won && streakData.lastDate !== today) {
      streakData.count = streakData.lastDate === previousDate(today) ? streakData.count + 1 : 1;
      streakData.lastDate = today;
      storage.set(streakKey, JSON.stringify(streakData));
    }
    saveGame();
    input.value = "";
    render();
    if (!game.won) message.textContent = "تم تسجيل التخمين. جرّب كلمة أقرب!";
  } catch (error) {
    message.textContent = error.message || "حدث خطأ أثناء التخمين. حاول مرة ثانية.";
  } finally {
    if (!game.won) {
      submit.disabled = false;
      input.disabled = false;
      input.focus();
    }
  }
});

$("#share").addEventListener("click", async () => {
  const best = game.guesses.length ? rankLabel(Math.min(...game.guesses.map(item => item.rank))) : "—";
  const outcome = game.won ? "✅ حلّيت لغز اليوم!" : "🔎 ألعب سياقو";
  const shareText = "سياقو · " + today + "\n" + outcome +
    "\nعدد المحاولات: " + new Intl.NumberFormat("ar-SA").format(game.guesses.length) +
    "\nأفضل ترتيب: " + best + "\nجرّب حظك!";
  try {
    if (navigator.share) await navigator.share({ title: "سياقو", text: shareText, url: location.origin });
    else if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(shareText + "\n" + location.origin);
      message.textContent = "نسخنا النتيجة. شاركها مع أصحابك!";
    } else {
      message.textContent = "المشاركة غير متاحة في هذا المتصفح.";
    }
  } catch (error) {
    if (error.name !== "AbortError") message.textContent = "تعذّرت مشاركة النتيجة. حاول مرة ثانية.";
  }
});
