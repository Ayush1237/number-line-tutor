// ConversationRelay WebSocket protocol: parse what Twilio sends, build what we send.
// Message shapes follow Twilio's "ConversationRelay WebSocket messages" reference.
// Twilio closes the socket after ten malformed messages in a row, so every builder
// validates its input and throws instead of sending something Twilio would reject.

const DTMF_DIGITS = new Set(["0", "1", "2", "3", "4", "5", "6", "7", "8", "9", "*", "#"]);

function isStr(v) {
  return typeof v === "string";
}

function fail(error) {
  return { ok: false, error };
}

// Parse one raw frame from Twilio. Never throws.
// Returns { ok: true, msg } with a normalised message, or { ok: false, error }.
export function parseInbound(raw) {
  let data;
  try {
    data = typeof raw === "string" ? JSON.parse(raw) : JSON.parse(String(raw));
  } catch {
    return fail("not JSON");
  }
  if (!data || typeof data !== "object" || Array.isArray(data)) return fail("not an object");

  switch (data.type) {
    case "setup": {
      if (!isStr(data.callSid) || !data.callSid) return fail("setup without callSid");
      return {
        ok: true,
        msg: {
          type: "setup",
          sessionId: isStr(data.sessionId) ? data.sessionId : "",
          accountSid: isStr(data.accountSid) ? data.accountSid : "",
          callSid: data.callSid,
          from: isStr(data.from) ? data.from : "",
          to: isStr(data.to) ? data.to : "",
          direction: isStr(data.direction) ? data.direction : "",
          callStatus: isStr(data.callStatus) ? data.callStatus : "",
          customParameters:
            data.customParameters && typeof data.customParameters === "object" ? { ...data.customParameters } : {},
          connectionType: isStr(data.connectionType) ? data.connectionType : "initial",
        },
      };
    }
    case "prompt": {
      if (!isStr(data.voicePrompt)) return fail("prompt without voicePrompt");
      return {
        ok: true,
        msg: {
          type: "prompt",
          voicePrompt: data.voicePrompt,
          lang: isStr(data.lang) ? data.lang : "",
          // Older payloads may omit "last"; a prompt without it is a finished turn.
          last: data.last === undefined ? true : data.last === true,
        },
      };
    }
    case "dtmf": {
      if (!isStr(data.digit) || !DTMF_DIGITS.has(data.digit)) return fail("dtmf with an unknown digit");
      return { ok: true, msg: { type: "dtmf", digit: data.digit } };
    }
    case "interrupt": {
      return {
        ok: true,
        msg: {
          type: "interrupt",
          utteranceUntilInterrupt: isStr(data.utteranceUntilInterrupt) ? data.utteranceUntilInterrupt : "",
          durationUntilInterruptMs: Number.isFinite(data.durationUntilInterruptMs) ? data.durationUntilInterruptMs : 0,
        },
      };
    }
    case "info": {
      return { ok: true, msg: { type: "info", name: isStr(data.name) ? data.name : "", value: data.value ?? null } };
    }
    case "error": {
      return { ok: true, msg: { type: "error", description: isStr(data.description) ? data.description : "" } };
    }
    default:
      return fail(`unknown type ${JSON.stringify(data.type)}`);
  }
}

function setIf(obj, key, value) {
  if (value !== undefined) obj[key] = value;
  return obj;
}

function boolOrUndef(name, v) {
  if (v === undefined) return undefined;
  if (typeof v !== "boolean") throw new TypeError(`${name} must be boolean`);
  return v;
}

// Text for Twilio to speak. Send several tokens with last=false and the final one with last=true.
export function text(token, { last = false, lang, interruptible, preemptible } = {}) {
  if (!isStr(token)) throw new TypeError("token must be a string");
  if (typeof last !== "boolean") throw new TypeError("last must be boolean");
  const msg = { type: "text", token, last };
  if (lang !== undefined) {
    if (!isStr(lang) || !/^[a-z]{2,3}(-[A-Za-z0-9]{2,8})*$/.test(lang)) throw new TypeError("lang must be a BCP-47 code");
    msg.lang = lang;
  }
  setIf(msg, "interruptible", boolOrUndef("interruptible", interruptible));
  setIf(msg, "preemptible", boolOrUndef("preemptible", preemptible));
  return JSON.stringify(msg);
}

// Play an audio file by URL.
export function play(source, { loop, preemptible, interruptible } = {}) {
  if (!isStr(source) || !/^https?:\/\//.test(source)) throw new TypeError("source must be an http(s) URL");
  const msg = { type: "play", source };
  if (loop !== undefined) {
    if (!Number.isInteger(loop) || loop < 0) throw new TypeError("loop must be a non-negative integer");
    msg.loop = loop;
  }
  setIf(msg, "preemptible", boolOrUndef("preemptible", preemptible));
  setIf(msg, "interruptible", boolOrUndef("interruptible", interruptible));
  return JSON.stringify(msg);
}

export function sendDigits(digits) {
  if (!isStr(digits) || !/^[0-9w#*]+$/.test(digits)) throw new TypeError("digits may contain only 0-9, w, # and *");
  return JSON.stringify({ type: "sendDigits", digits });
}

// Switch the TTS and/or STT language for later replies.
export function language({ ttsLanguage, transcriptionLanguage } = {}) {
  if (ttsLanguage === undefined && transcriptionLanguage === undefined) {
    throw new TypeError("language needs ttsLanguage or transcriptionLanguage");
  }
  const msg = { type: "language" };
  setIf(msg, "ttsLanguage", ttsLanguage);
  setIf(msg, "transcriptionLanguage", transcriptionLanguage);
  return JSON.stringify(msg);
}

// Change session settings mid-call. Only the keys given change.
export function config({ session, language: lang } = {}) {
  if (session === undefined && lang === undefined) throw new TypeError("config needs session or language");
  const msg = { type: "config" };
  if (session !== undefined) {
    if (!session || typeof session !== "object" || Array.isArray(session)) throw new TypeError("session must be an object");
    msg.session = session;
  }
  if (lang !== undefined) msg.language = lang;
  return JSON.stringify(msg);
}

// End the ConversationRelay session. handoffData reaches the <Connect action> URL.
export function end(handoffData) {
  const msg = { type: "end" };
  if (handoffData !== undefined) {
    msg.handoffData = isStr(handoffData) ? handoffData : JSON.stringify(handoffData);
  }
  return JSON.stringify(msg);
}
