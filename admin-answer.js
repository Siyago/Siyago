(() => {
  const form = document.getElementById("answer-form");
  const keyInput = document.getElementById("admin-key");
  const dateInput = document.getElementById("answer-date");
  const button = document.getElementById("reveal-answer");
  const status = document.getElementById("admin-status");
  const result = document.getElementById("answer-result");

  const today = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Riyadh", year: "numeric", month: "2-digit", day: "2-digit"
  }).format(new Date());
  dateInput.value = today;
  dateInput.max = today;

  form.addEventListener("submit", async event => {
    event.preventDefault();
    const key = keyInput.value;
    const date = dateInput.value;
    if (!key || !date) return;

    button.disabled = true;
    status.textContent = "جارٍ التحقق من المفتاح...";
    const oldAnswer = result.querySelector(".answer-word");
    if (oldAnswer) oldAnswer.remove();

    try {
      const response = await fetch("/api/admin-answer", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-setup-key": key
        },
        body: JSON.stringify({ date }),
        cache: "no-store"
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || "تعذر جلب كلمة الحل.");
      status.textContent = "كلمة الحل بتاريخ " + data.date + ":";
      const word = document.createElement("strong");
      word.className = "answer-word";
      word.textContent = data.answer;
      result.append(word);
    } catch (error) {
      status.textContent = error.message || "حدث خطأ. حاول مرة ثانية.";
    } finally {
      button.disabled = false;
    }
  });

  window.addEventListener("pagehide", () => { keyInput.value = ""; });
})();
