const keyInput = document.querySelector("#setup-key");
const button = document.querySelector("#start-setup");
const status = document.querySelector("#setup-status");
const fill = document.querySelector("#progress-fill");

button.addEventListener("click", async () => {
  const key = keyInput.value.trim();
  if (!key) { status.textContent = "أدخل مفتاح التهيئة أولاً."; keyInput.focus(); return; }
  button.disabled = true;
  keyInput.disabled = true;
  let offset = 0;
  let done = false;
  try {
    while (!done) {
      status.textContent = "جارٍ تجهيز الكلمات... " + offset;
      const response = await fetch("/api/setup", {
        method: "POST",
        headers: { "content-type": "application/json", "x-setup-key": key },
        body: JSON.stringify({ offset, limit: 128 })
      });
      let data;
      try { data = await response.json(); }
      catch { throw new Error("استجابة الخادم غير مفهومة."); }
      if (!response.ok) throw new Error(data.error || "فشلت تهيئة القاموس.");
      offset = data.nextOffset;
      done = data.done;
      fill.style.width = Math.min(100, offset / data.total * 100) + "%";
      status.textContent = done
        ? "اكتمل القاموس بنجاح. تمت تهيئة " + data.total + " كلمة."
        : "تم تجهيز " + offset + " من " + data.total + " كلمة. نكمل تلقائيًا...";
    }
    keyInput.value = "";
  } catch (error) {
    status.textContent = error.message + " أعد المحاولة؛ سيبدأ التجهيز من البداية.";
    button.disabled = false;
    keyInput.disabled = false;
  }
});
