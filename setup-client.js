const keyInput = document.querySelector("#setup-key");
const button = document.querySelector("#start-setup");
const status = document.querySelector("#setup-status");
const fill = document.querySelector("#progress-fill");
const PROGRESS_KEY = "siyago_dictionary_setup_offset_embeddinggemma2_r2_v2_10361";
let currentOffset = Number.parseInt(localStorage.getItem(PROGRESS_KEY) || "0", 10);
if (!Number.isFinite(currentOffset) || currentOffset < 0) currentOffset = 0;

button.addEventListener("click", async () => {
  const key = keyInput.value.trim();
  if (!key) { status.textContent = "أدخل مفتاح التهيئة أولاً."; keyInput.focus(); return; }
  button.disabled = true;
  keyInput.disabled = true;
  let done = false;
  let failures = 0;
  try {
    while (!done) {
      status.textContent = "جارٍ تجهيز الكلمات... " + currentOffset;
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 120000);
      let response;
      try {
        response = await fetch("/api/setup", {
          method: "POST",
          headers: { "content-type": "application/json", "x-setup-key": key },
          body: JSON.stringify({ offset: currentOffset, limit: 256 }),
          signal: controller.signal
        });
      } catch (error) {
        if (failures >= 3) throw new Error("تعذر الاتصال بالخادم بعد عدة محاولات. أعد المحاولة لاحقًا.");
        failures++;
        status.textContent = "تأخر رد الخادم؛ أعيد المحاولة من نفس الدفعة (" + failures + "/3)...";
        await new Promise(resolve => setTimeout(resolve, 2500 * failures));
        continue;
      } finally {
        clearTimeout(timeout);
      }
      let data;
      try { data = await response.json(); }
      catch {
        if (failures >= 3) throw new Error("الخادم لم يُكمل دفعة الكلمات. جرّب الاستئناف لاحقًا.");
        failures++;
        status.textContent = "استجابة غير مكتملة؛ أعيد المحاولة من نفس الدفعة (" + failures + "/3)...";
        await new Promise(resolve => setTimeout(resolve, 2500 * failures));
        continue;
      }
      if (!response.ok) {
        if (response.status >= 500 && failures < 3) {
          failures++;
          status.textContent = "الخادم مشغول؛ أعيد المحاولة من نفس الدفعة (" + failures + "/3)...";
          await new Promise(resolve => setTimeout(resolve, 2500 * failures));
          continue;
        }
        throw new Error(data.error || "فشلت تهيئة القاموس.");
      }
      failures = 0;
      currentOffset = data.nextOffset;
      localStorage.setItem(PROGRESS_KEY, String(currentOffset));
      done = data.done;
      fill.style.width = Math.min(100, currentOffset / data.total * 100) + "%";
      status.textContent = done
        ? "اكتمل القاموس بنجاح. تمت تهيئة " + data.total + " كلمة."
        : "تم تجهيز " + currentOffset + " من " + data.total + " كلمة. نكمل تلقائيًا...";
    }
    localStorage.removeItem(PROGRESS_KEY);
    keyInput.value = "";
  } catch (error) {
    status.textContent = error.message + " اضغط بدء التجهيز للمواصلة؛ لن تُحذف الكلمات المحفوظة.";
    button.disabled = false;
    keyInput.disabled = false;
  }
});
