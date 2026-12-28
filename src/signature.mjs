// X-Twilio-Signature checks, following Twilio's "Webhooks security" algorithm:
// take the full URL Twilio requested; for a form POST, append each parameter name and value,
// sorted by name; sign with HMAC-SHA1 using the account auth token; base64-encode.
// The ConversationRelay WebSocket handshake is signed the same way over the wss:// URL.
import { createHmac, timingSafeEqual } from "node:crypto";

export function computeSignature(authToken, url, params = {}) {
  let data = url;
  for (const key of Object.keys(params).sort()) {
    const value = params[key];
    if (Array.isArray(value)) for (const v of value) data += key + v;
    else data += key + (value ?? "");
  }
  return createHmac("sha1", authToken).update(Buffer.from(data, "utf8")).digest("base64");
}

function safeEqual(a, b) {
  const x = Buffer.from(String(a));
  const y = Buffer.from(String(b));
  return x.length === y.length && timingSafeEqual(x, y);
}

// Twilio may sign the URL with or without the default port (443 for https/wss, 80 for
// http/ws), so both forms are tried. A non-default port must match exactly.
function urlVariants(url) {
  const out = [url];
  const m = /^([a-z]+:)\/\/([^/?#:]+)(?::(\d+))?(.*)$/i.exec(url);
  if (!m) return out;
  const [, scheme, host, port, rest] = m;
  const def = /^(https|wss):$/i.test(scheme) ? "443" : "80";
  if (!port) out.push(`${scheme}//${host}:${def}${rest}`);
  else if (port === def) out.push(`${scheme}//${host}${rest}`);
  return out;
}

export function validateSignature(authToken, signature, url, params = {}) {
  if (!authToken || !signature) return false;
  return urlVariants(url).some((u) => safeEqual(computeSignature(authToken, u, params), signature));
}
