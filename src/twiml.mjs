// TwiML builders. An unknown <ConversationRelay> attribute makes Twilio end the session
// (error 64101), so attributes are checked against the documented list.

const RELAY_ATTRS = new Set([
  "welcomeGreeting",
  "welcomeGreetingInterruptible",
  "language",
  "ttsLanguage",
  "ttsProvider",
  "voice",
  "transcriptionLanguage",
  "transcriptionProvider",
  "speechModel",
  "interruptible",
  "interruptSensitivity",
  "dtmfDetection",
  "reportInputDuringAgentSpeech",
  "preemptible",
  "hints",
  "events",
  "profanityFilter",
  "debug",
  "speechTimeout",
  "eotThreshold",
  "turnMinSilence",
  "turnDetection",
  "includeInPrompt",
  "partialPrompts",
  "partialPromptOnHangup",
  "deepgramSmartFormat",
  "ignoreBackchannel",
  "echoPromptFiltering",
  "applicationReconnect",
]);

const LANGUAGE_ATTRS = new Set(["code", "ttsProvider", "voice", "transcriptionProvider", "speechModel"]);

export function escapeXml(value) {
  return String(value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function attrString(attrs, allowed, where) {
  let out = "";
  for (const [key, raw] of Object.entries(attrs)) {
    if (raw === undefined || raw === null) continue;
    if (!allowed.has(key)) throw new Error(`unknown ${where} attribute: ${key}`);
    const value = typeof raw === "boolean" ? (raw ? "true" : "false") : String(raw);
    out += ` ${key}="${escapeXml(value)}"`;
  }
  return out;
}

function doc(body) {
  return `<?xml version="1.0" encoding="UTF-8"?><Response>${body}</Response>`;
}

// <Connect action><ConversationRelay ...><Language/>...<Parameter/>...</ConversationRelay></Connect>
export function conversationRelayTwiml({ relayUrl, actionUrl, attrs = {}, languages = [], params = {} }) {
  if (typeof relayUrl !== "string" || !relayUrl.startsWith("wss://")) {
    throw new Error("relayUrl must begin with wss://");
  }
  const connectAttrs = actionUrl ? ` action="${escapeXml(actionUrl)}"` : "";
  let inner = "";
  for (const lang of languages) {
    if (!lang || !lang.code) throw new Error("each language needs a code");
    inner += `<Language${attrString(lang, LANGUAGE_ATTRS, "Language")}/>`;
  }
  for (const [name, value] of Object.entries(params)) {
    if (value === undefined || value === null) continue;
    inner += `<Parameter name="${escapeXml(name)}" value="${escapeXml(value)}"/>`;
  }
  const relay = `<ConversationRelay url="${escapeXml(relayUrl)}"${attrString(attrs, RELAY_ATTRS, "ConversationRelay")}>${inner}</ConversationRelay>`;
  return doc(`<Connect${connectAttrs}>${relay}</Connect>`);
}

export function sayTwiml(message, { voice, language, hangup = true } = {}) {
  let attrs = "";
  if (voice) attrs += ` voice="${escapeXml(voice)}"`;
  if (language) attrs += ` language="${escapeXml(language)}"`;
  return doc(`<Say${attrs}>${escapeXml(message)}</Say>${hangup ? "<Hangup/>" : ""}`);
}

export function hangupTwiml() {
  return doc("<Hangup/>");
}

export function rejectTwiml() {
  return doc('<Reject reason="rejected"/>');
}
