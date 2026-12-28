// Place outbound calls with Twilio's REST API (Calls resource), using fetch and Basic auth.
// MachineDetection=Enable makes Twilio fetch our TwiML URL only after it knows whether a
// person or a machine answered, and passes AnsweredBy, which /voice/outbound reads.

export async function createCall({ accountSid, authToken, from, to, url, statusCallback, timeLimitSec, fetchImpl = globalThis.fetch }) {
  if (!accountSid || !authToken || !from) throw new Error("Twilio is not configured (TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN, TWILIO_PHONE_NUMBER)");
  const body = new URLSearchParams({
    To: to,
    From: from,
    Url: url,
    Method: "POST",
    MachineDetection: "Enable",
    Timeout: "30",
    TimeLimit: String(timeLimitSec),
  });
  if (statusCallback) {
    body.set("StatusCallback", statusCallback);
    body.set("StatusCallbackMethod", "POST");
    for (const e of ["initiated", "ringing", "answered", "completed"]) body.append("StatusCallbackEvent", e);
  }
  const res = await fetchImpl(`https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(accountSid)}/Calls.json`, {
    method: "POST",
    headers: {
      authorization: `Basic ${Buffer.from(`${accountSid}:${authToken}`).toString("base64")}`,
      "content-type": "application/x-www-form-urlencoded",
    },
    body,
  });
  let data = {};
  try {
    data = await res.json();
  } catch {
    /* empty body */
  }
  if (!res.ok) {
    const err = new Error(data.message || `Twilio HTTP ${res.status}`);
    err.status = res.status;
    err.code = data.code;
    throw err;
  }
  return { sid: data.sid, status: data.status };
}
