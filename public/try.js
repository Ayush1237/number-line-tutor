// "We call you" form for judges.
const form = document.getElementById("try-form");
const status = document.getElementById("status");
const button = document.getElementById("call-btn");

function show(text, kind) {
  status.textContent = text;
  status.className = `status ${kind || ""}`;
}

fetch("/api/info")
  .then((r) => r.json())
  .then((info) => {
    if (info.demoNumber) {
      document.getElementById("dial-num").textContent = info.demoNumber;
      document.getElementById("dial").hidden = false;
    }
    if (!info.tryEnabled) {
      button.disabled = true;
      show("Calling out is not set up on this server yet.", "err");
    }
  })
  .catch(() => {});

form.addEventListener("submit", async (e) => {
  e.preventDefault();
  const phone = form.phone.value.trim();
  const code = form.code.value.trim();
  if (!phone || !code) return show("Enter your phone number and the access code.", "err");
  button.disabled = true;
  show("Placing the call…");
  try {
    const r = await fetch("/api/try", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ phone, code }),
    });
    const data = await r.json();
    if (data.ok) show(data.message, "ok");
    else show(data.error || "The call could not be placed.", "err");
  } catch {
    show("The server could not be reached. Please try again.", "err");
  } finally {
    setTimeout(() => (button.disabled = false), 4000);
  }
});
