const $ = selector => document.querySelector(selector);
const form = $("#guess-form");
const input = $("#guess");
const submit = $("#submit");
const results = $("#results");
const message = $("#message");
const storageKey = "ctx-ar-games-v2";
const legacyGameKey = "ctx-ar-game";
const streakKey = "ctx-ar-streak";
const firstPuzzleDate = "2024-01-01";

const storage = {
  get(key) { try { return localStorage.getItem(key); } catch { return null; } },
  set(key, value) { try { localStorage.setItem(key, value); return true; } catch { return false; } }
};

function getRiyadhDate(date = new Date()) {
  const parts = new Intl.DateTimeFormat("en", {
    timeZone: "Asia/Riyadh", year: "numeric", month: "2-digit", day: "2-digit",
    calendar: "gregory"
  }).formatToParts(date);
  const values = Object.fromEntries(parts.map(part => [part.type, part.value]));
  return values.year + "-" + values.month + "-" + values.day;
}

function previousDate(date) {
  const [year, month, day] = date.split("-").map(Number);
  return new Date(Date.UTC(year, month - 1, day - 1)).toISOString().slice(0, 10);
}

function dateNumber(date) {
  return Math.floor((Date.parse(date + "T00:00:00Z") - Date.parse(firstPuzzleDate + "T00:00:00Z")) / 86400000) + 1;
}

function formatDate(date) {
  return new Intl.DateTimeFormat("ar-SA", {
    dateStyle: "full", timeZone: "UTC", calendar: "gregory"
  }).format(new Date(date + "T00:00:00Z"));
}

function normalizeWord(word) {
  return String(word || "").normalize("NFKC")
    .replace(/[ًٌٍَُِّْـٰ]/g, "")
    .replace(/[أإآ]/g, "ا").replace(/[ة]/g, "ه")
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
    Number.isFinite(item.score) && item.score >= 0 && item.score <= 100 &&
    (item.far === undefined || typeof item.far === "boolean");
}

function cleanGame(value, date) {
  if (!value || value.date !== date || !Array.isArray(value.guesses)) {
    return { date, guesses: [], won: false };
  }
  return {
    date,
    // A guess belongs to a puzzle only when it carries that exact puzzle date.
    // This prevents old shared-history entries from blocking guesses in other dates.
    guesses: value.guesses.filter(item => isValidGuess(item) && item.date === date),
    won: value.won === true
  };
}

function dateGameKey(date) {
  return "ctx-ar-game-v5:" + date;
}

const today = getRiyadhDate();
let games = readStoredJson(storageKey, {});
if (!games || typeof games !== "object" || Array.isArray(games)) games = {};

function loadGame(date) {
  const isolated = readStoredJson(dateGameKey(date), null);
  if (isolated?.date === date) return cleanGame(isolated, date);

  // Safely migrate the previous date-keyed format, but keep only guesses
  // explicitly tagged with this exact date.
  const previousVersion = readStoredJson("ctx-ar-game-v4:" + date, null);
  if (previousVersion?.date === date) {
    const migrated = cleanGame(previousVersion, date);
    storage.set(dateGameKey(date), JSON.stringify(migrated));
    return migrated;
  }

  // Only migrate shared legacy history for today. The old day marker is the
  // only reliable way to assign untagged legacy guesses to a date.
  if (date === today) {
    const saved = games[date];
    if (saved?.date === date) {
      const migrated = cleanGame(saved, date);
      storage.set(dateGameKey(date), JSON.stringify(migrated));
      return migrated;
    }
    const legacyGame = readStoredJson(legacyGameKey, null);
    if (legacyGame?.date === date) {
      const migrated = cleanGame(legacyGame, date);
      storage.set(dateGameKey(date), JSON.stringify(migrated));
      return migrated;
    }
    const oldDay = storage.get("ctx-ar-day");
    if (oldDay === date) {
      const legacyGuesses = readStoredJson("ctx-ar-history", []);
      const migrated = cleanGame({
        date,
        guesses: Array.isArray(legacyGuesses)
          ? legacyGuesses.map(item => ({ ...item, date }))
          : [],
        won: false
      }, date);
      storage.set(dateGameKey(date), JSON.stringify(migrated));
      return migrated;
    }
  }

  return { date, guesses: [], won: false };
}

let activeDate = today;
let game = loadGame(activeDate);
let randomMode = false;
let puzzleWarmup = warmPuzzle(activeDate);

const storedStreak = readStoredJson(streakKey, {});
const streakData = {
  count: Number.isInteger(storedStreak?.count) && storedStreak.count > 0 ? storedStreak.count : 0,
  lastDate: typeof storedStreak?.lastDate === "string" ? storedStreak.lastDate : ""
};
const visibleStreak = [today, previousDate(today)].includes(streakData.lastDate) ? streakData.count : 0;

function warmPuzzle(date) {
  return fetch("/api/guess?date=" + encodeURIComponent(date), { method: "GET", cache: "no-store" })
    .then(async response => {
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || "تعذر تجهيز هذا اللغز.");
      if (date === activeDate) {
        const indicator = $("#puzzle-id");
        if (indicator) indicator.textContent = "بصمة اللغز: " + (data.puzzleId || "غير متاحة");
      }
      return data;
    });
}

function persistGame() {
  games[activeDate] = game;
  storage.set(dateGameKey(activeDate), JSON.stringify(game));
  storage.set(storageKey, JSON.stringify(games));
  if (activeDate === today) {
    storage.set(legacyGameKey, JSON.stringify(game));
    storage.set("ctx-ar-history", JSON.stringify(game.guesses));
    storage.set("ctx-ar-day", today);
  }
}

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

function updatePuzzleHeading() {
  $("#date").textContent = formatDate(activeDate);
  const puzzleIndicator = $("#puzzle-id");
  if (puzzleIndicator) puzzleIndicator.textContent = "جارٍ التحقق من اللغز...";
  $("#puzzle-number").textContent = "لغز رقم " + new Intl.NumberFormat("ar-SA").format(dateNumber(activeDate));
  $("#game-title").textContent = activeDate === today ? "اكتشف كلمة اليوم" : "اكتشف كلمة هذا التاريخ";
  $("#archive-date").value = activeDate;
  $("#random-status").hidden = !randomMode;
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
    rank.textContent = item.far ? "بعيدة" : rankLabel(item.rank);
    rankCell.append(rank);
    if (!item.far) {
    const meter = document.createElement("span");
    meter.className = "meter";
    meter.setAttribute("role", "img");
    meter.setAttribute("aria-label", "درجة القرب " + item.score + " بالمئة");
    const fill = document.createElement("span");
    fill.className = "meter-fill " + rankClass(item.rank);
    fill.style.width = Math.max(0, Math.min(100, item.score)) + "%";
    const scoreLabel = document.createElement("span");
    scoreLabel.className = "score-label";
    scoreLabel.textContent = Number(item.score).toFixed(4) + "%";
    meter.append(fill);
    rankCell.append(meter, scoreLabel);
    if (Number.isFinite(item.similarity)) {
      const exactSimilarity = document.createElement("span");
      exactSimilarity.className = "score-label";
      exactSimilarity.textContent = "التشابه الدقيق: " + item.similarity.toFixed(10);
      exactSimilarity.style.display = "block";
      rankCell.append(exactSimilarity);
    }
    }

    row.append(wordCell, rankCell);
    results.append(row);
  }

  const count = game.guesses.length;
  $("#count").textContent = new Intl.NumberFormat("ar-SA").format(count);
  $("#guess-total").textContent = attemptLabel(count);
  const rankedGuesses = game.guesses.filter(item => !item.far);
  $("#best-rank").textContent = rankedGuesses.length
    ? rankLabel(Math.min(...rankedGuesses.map(item => item.rank)))
    : (count ? "بعيدة" : "—");
  $("#streak").textContent = new Intl.NumberFormat("ar-SA").format(visibleStreak);
  $("#empty-state").hidden = count > 0;
  $("#reset").hidden = count === 0;
  submit.disabled = game.won;
  input.disabled = game.won;
  if (game.won) {
    message.textContent = activeDate === today
      ? "🎉 أحسنت! اكتشفت كلمة اليوم. ارجع بكرة للغز جديد."
      : "🎉 أحسنت! اكتشفت كلمة هذا التاريخ.";
  }
}

function switchPuzzle(date, isRandom = false) {
  if (date < firstPuzzleDate || date > today) return;
  activeDate = date;
  randomMode = isRandom;
  game = loadGame(activeDate);
  input.value = "";
  message.textContent = "";
  updatePuzzleHeading();
  render();
  puzzleWarmup = warmPuzzle(activeDate).catch(error => {
    message.textContent = error.message || "تعذر تجهيز اللغز. حاول مرة ثانية.";
    return { error: error.message || "تعذر تجهيز اللغز." };
  });
  window.scrollTo({ top: 0, behavior: "smooth" });
}

updatePuzzleHeading();
render();

$("#play-date").addEventListener("click", () => {
  const selected = $("#archive-date").value;
  if (!selected) {
    message.textContent = "اختر تاريخًا أولًا.";
    return;
  }
  if (selected > today || selected < firstPuzzleDate) {
    message.textContent = "اختر تاريخًا من 1 يناير 2024 وحتى اليوم.";
    return;
  }
  switchPuzzle(selected, false);
});

$("#archive-date").min = firstPuzzleDate;
$("#archive-date").max = today;

$("#random-puzzle").addEventListener("click", () => {
  const first = Date.parse(firstPuzzleDate + "T00:00:00Z");
  const last = Date.parse(previousDate(today) + "T00:00:00Z");
  if (last < first) {
    message.textContent = "الألغاز السابقة غير متاحة بعد.";
    return;
  }
  const days = Math.floor((last - first) / 86400000) + 1;
  const selected = new Date(first + Math.floor(Math.random() * days) * 86400000).toISOString().slice(0, 10);
  switchPuzzle(selected, true);
});

$("#reset").addEventListener("click", () => {
  if (!game.guesses.length) return;
  const accepted = window.confirm("تمسح كل محاولاتك لهذا اللغز؟ ما تقدر تسترجعها بعد المسح.");
  if (!accepted) return;
  game = { date: activeDate, guesses: [], won: false };
  persistGame();
  input.value = "";
  message.textContent = "تم مسح المحاولات. تقدر تبدأ من جديد!";
  render();
  input.focus();
});

form.addEventListener("submit", async event => {
  event.preventDefault();
  const word = input.value.trim().replace(/\s+/g, " ");
  const normalized = normalizeWord(word);
  if (!normalized || game.won) return;

  // Duplicate checks are strictly scoped to the currently selected puzzle date.
  if (game.guesses.some(guess =>
    guess.date === activeDate && normalizeWord(guess.word) === normalized
  )) {
    message.textContent = "سبق وجرّبت هالكلمة في هذا اللغز. جرّب كلمة ثانية.";
    input.focus();
    return;
  }

  const submittedDate = activeDate;
  const submittedGame = game;
  const submittedWarmup = puzzleWarmup;
  submit.disabled = true;
  input.disabled = true;
  message.textContent = "نحسب قرب الكلمة...";
  try {
    const warmed = await submittedWarmup;
    if (warmed?.error) throw new Error(warmed.error);
    const response = await fetch("/api/guess", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ word, date: submittedDate })
    });
    let data;
    try { data = await response.json(); }
    catch { throw new Error("تعذر الاتصال بالخادم. حاول مرة ثانية."); }
    if (!response.ok) throw new Error(data.error || "ما قدرنا نحسب التخمين. حاول مرة ثانية.");
    if (!Number.isInteger(data.rank) || !Number.isFinite(data.score)) {
      throw new Error("وصلتنا نتيجة غير مكتملة. حاول مرة ثانية.");
    }

    submittedGame.guesses.push({
      word,
      score: data.score,
      rank: data.rank,
      similarity: Number.isFinite(data.similarity) ? data.similarity : null,
      far: data.far === true,
      puzzleId: data.puzzleId || null,
      date: submittedDate
    });
    submittedGame.won = Boolean(data.won);
    games[submittedDate] = submittedGame;
    if (submittedGame.won && submittedDate === today && streakData.lastDate !== today) {
      streakData.count = streakData.lastDate === previousDate(today) ? streakData.count + 1 : 1;
      streakData.lastDate = today;
      storage.set(streakKey, JSON.stringify(streakData));
    }
    storage.set(dateGameKey(submittedDate), JSON.stringify(submittedGame));
    storage.set(storageKey, JSON.stringify(games));
    if (submittedDate === today) {
      storage.set(legacyGameKey, JSON.stringify(submittedGame));
      storage.set("ctx-ar-history", JSON.stringify(submittedGame.guesses));
      storage.set("ctx-ar-day", today);
    }
    if (activeDate === submittedDate && game === submittedGame) {
      input.value = "";
      render();
      if (!game.won) message.textContent = "تم تسجيل التخمين. جرّب كلمة أقرب!";
    }
  } catch (error) {
    if (activeDate === submittedDate) message.textContent = error.message || "حدث خطأ أثناء التخمين. حاول مرة ثانية.";
  } finally {
    if (activeDate === submittedDate && game === submittedGame) {
      submit.disabled = false;
      input.disabled = false;
      if (!game.won) input.focus();
    }
  }
});

$("#share").addEventListener("click", async () => {
  const rankedGuesses = game.guesses.filter(item => !item.far);
  const best = rankedGuesses.length
    ? rankLabel(Math.min(...rankedGuesses.map(item => item.rank)))
    : (game.guesses.length ? "بعيدة" : "—");
  const outcome = game.won ? "✅ حلّيت لغز سياقو!" : "🔎 ألعب سياقو";
  const shareText = "سياقو · " + activeDate + "\n" + outcome +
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
