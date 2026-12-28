// Settings from the environment, with an optional .env file (no extra dependency).
import { readFileSync, existsSync } from "node:fs";

export function loadEnvFile(path) {
  if (!existsSync(path)) return {};
  const out = {};
  for (const raw of readFileSync(path, "utf8").split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith("#")) continue;
    const eq = line.indexOf("=");
    if (eq < 1) continue;
    const key = line.slice(0, eq).trim();
    let value = line.slice(eq + 1).trim();
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) value = value.slice(1, -1);
    out[key] = value;
  }
  return out;
}

function int(v, fallback) {
  const n = Number.parseInt(v, 10);
  return Number.isFinite(n) && n > 0 ? n : fallback;
}

export function readConfig(env = process.env) {
  const base = (env.PUBLIC_BASE_URL || "").replace(/\/+$/, "");
  return {
    port: int(env.PORT, 8080),
    publicBaseUrl: base,
    relayUrl: base ? `${base.replace(/^http/, "ws")}/relay` : "",
    twilio: {
      accountSid: env.TWILIO_ACCOUNT_SID || "",
      authToken: env.TWILIO_AUTH_TOKEN || "",
      phoneNumber: env.TWILIO_PHONE_NUMBER || "",
    },
    llm: { baseUrl: env.LLM_BASE_URL || "", apiKey: env.LLM_API_KEY || "", model: env.LLM_MODEL || "" },
    tryAccessCode: env.TRY_ACCESS_CODE || "",
    maxCallMinutes: int(env.MAX_CALL_MINUTES, 12),
    dailyOutboundCap: int(env.DAILY_OUTBOUND_CAP, 40),
    allowedDialPrefixes: (env.ALLOWED_DIAL_PREFIXES || "+1,+91").split(",").map((s) => s.trim()).filter(Boolean),
    dashboard: { user: env.DASHBOARD_USER || "", password: env.DASHBOARD_PASSWORD || "" },
    dataDir: env.DATA_DIR || "data",
    // Without an auth token there is nothing to check signatures with: local development only.
    get verifySignatures() {
      return Boolean(this.twilio.authToken);
    },
  };
}
