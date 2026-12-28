// Spend guard for outbound calls: who may be dialled, how often, and how many per day.
// A public "we call you" page is an open door to toll fraud without these checks.

const E164 = /^\+[1-9]\d{7,14}$/;

export function normalisePhone(raw) {
  const digits = String(raw ?? "").replace(/[\s().-]/g, "");
  return E164.test(digits) ? digits : null;
}

export function maskPhone(phone) {
  if (!phone) return "";
  return phone.length > 6 ? `${phone.slice(0, 3)}${"•".repeat(phone.length - 6)}${phone.slice(-3)}` : "•••";
}

export function createSpendGuard({ allowedPrefixes = [], dailyCap = 40, cooldownMs = 10 * 60_000, now = () => Date.now() } = {}) {
  let day = "";
  let count = 0;
  const lastCall = new Map();

  function today() {
    return new Date(now()).toISOString().slice(0, 10);
  }

  return {
    // Returns { ok: true, phone } or { ok: false, reason } (reason is safe to show).
    check(rawPhone) {
      const phone = normalisePhone(rawPhone);
      if (!phone) return { ok: false, reason: "Enter the number in international form, like +15551234567." };
      if (allowedPrefixes.length && !allowedPrefixes.some((p) => phone.startsWith(p))) {
        return { ok: false, reason: "Calls to this country are not enabled for the demo." };
      }
      if (day !== today()) {
        day = today();
        count = 0;
      }
      if (count >= dailyCap) return { ok: false, reason: "Today's demo calls are used up. Please try again tomorrow, or dial the demo number." };
      const last = lastCall.get(phone);
      if (last && now() - last < cooldownMs) {
        const mins = Math.ceil((cooldownMs - (now() - last)) / 60_000);
        return { ok: false, reason: `This number was just called. Please wait ${mins} minute${mins === 1 ? "" : "s"}.` };
      }
      return { ok: true, phone };
    },
    record(phone) {
      if (day !== today()) {
        day = today();
        count = 0;
      }
      count += 1;
      lastCall.set(phone, now());
    },
    get usedToday() {
      return day === today() ? count : 0;
    },
  };
}
