(() => {
  const form = document.getElementById("answer-form");
  const keyInput = document.getElementById("admin-key");
  const button = document.getElementById("reveal-answer");
  const status = document.getElementById("admin-status");
  const section = document.getElementById("answers-section");
  const list = document.getElementById("answers-list");
  const count = document.getElementById("answers-count");

  const arabicDate = value => {
    const [year, month, day] = value.split("-").map(Number);
    return new Intl.DateTimeFormat("ar-SA", {
      day: "numeric", month: "long", year: "numeric",
      calendar: "gregory", timeZone: "UTC"
    }).format(new Date(Date.UTC(year, month - 1, day)));
  };

  form.addEventListener("submit", async event => {
    event.preventDefault();
    const key = keyInput.value.trim();
    if (!key) return;

    button.disabled = true;
    section.hidden = true;
    list.replaceChildren();
    status.textContent = "جارٍ التحقق من المفتاح وتحميل الإجابات...";
    try {
      const response = await fetch("/api/admin-answer", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-setup-key": key
        },
        body: JSON.stringify({ action: "list" }),
        cache: "no-store"
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || "تعذر جلب الإجابات.");
      if (!Array.isArray(data.answers) || !data.answers.length) {
        throw new Error("ما فيه إجابات لعرضها.");
      }

      const today = new Intl.DateTimeFormat("en-CA", {
        timeZone: "Asia/Riyadh", year: "numeric", month: "2-digit", day: "2-digit"
      }).format(new Date());

      for (const item of data.answers) {
        const row = document.createElement("tr");
        if (item.date === today) row.className = "today-row";
        const dateCell = document.createElement("td");
        dateCell.textContent = arabicDate(item.date);
        const answerCell = document.createElement("td");
        answerCell.textContent = item.word;
        row.append(dateCell, answerCell);
        list.append(row);
      }
      count.textContent = data.answers.length + " إجابة";
      status.textContent = "تم التحقق من المفتاح. هذه قائمة الإجابات اليومية:";
      section.hidden = false;
    } catch (error) {
      status.textContent = error.message || "حدث خطأ. حاول مرة ثانية.";
    } finally {
      button.disabled = false;
    }
  });

  window.addEventListener("pagehide", () => { keyInput.value = ""; });
})();