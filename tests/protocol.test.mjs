import { test } from "node:test";
import assert from "node:assert/strict";
import { parseInbound, text, play, sendDigits, language, config, end } from "../src/protocol.mjs";

test("setup keeps call details and custom parameters", () => {
  const r = parseInbound(
    JSON.stringify({
      type: "setup",
      sessionId: "VX1",
      callSid: "CA1",
      from: "+15550001111",
      to: "+15550002222",
      direction: "outbound-api",
      customParameters: { learnerId: "demo-sam" },
    }),
  );
  assert.equal(r.ok, true);
  assert.equal(r.msg.callSid, "CA1");
  assert.equal(r.msg.customParameters.learnerId, "demo-sam");
  assert.equal(r.msg.connectionType, "initial");
});

test("setup without callSid is rejected", () => {
  assert.equal(parseInbound(JSON.stringify({ type: "setup" })).ok, false);
});

test("prompt, dtmf and interrupt parse as documented", () => {
  const p = parseInbound(JSON.stringify({ type: "prompt", voicePrompt: "twenty three", lang: "en-US", last: true }));
  assert.deepEqual(p.msg, { type: "prompt", voicePrompt: "twenty three", lang: "en-US", last: true });

  const partial = parseInbound(JSON.stringify({ type: "prompt", voicePrompt: "twenty", last: false }));
  assert.equal(partial.msg.last, false);

  const d = parseInbound(JSON.stringify({ type: "dtmf", digit: "#" }));
  assert.deepEqual(d.msg, { type: "dtmf", digit: "#" });

  const i = parseInbound(
    JSON.stringify({ type: "interrupt", utteranceUntilInterrupt: "You have 23 spoons.", durationUntilInterruptMs: 1460 }),
  );
  assert.equal(i.msg.utteranceUntilInterrupt, "You have 23 spoons.");
  assert.equal(i.msg.durationUntilInterruptMs, 1460);
});

test("bad frames never throw", () => {
  for (const raw of ["", "nope", "[]", "null", JSON.stringify({ type: "dance" }), JSON.stringify({ type: "dtmf", digit: "x" })]) {
    const r = parseInbound(raw);
    assert.equal(r.ok, false, raw);
  }
});

test("text builder includes only the options given", () => {
  assert.equal(text("Hello", { last: true }), '{"type":"text","token":"Hello","last":true}');
  const t = JSON.parse(text("Namaste", { lang: "hi-IN", interruptible: false, preemptible: true }));
  assert.deepEqual(t, { type: "text", token: "Namaste", last: false, lang: "hi-IN", interruptible: false, preemptible: true });
  assert.throws(() => text(null));
  assert.throws(() => text("x", { lang: "english" }));
  assert.throws(() => text("x", { interruptible: "yes" }));
});

test("play, sendDigits, language, config and end builders", () => {
  assert.deepEqual(JSON.parse(play("https://example.com/chime.wav", { preemptible: true })), {
    type: "play",
    source: "https://example.com/chime.wav",
    preemptible: true,
  });
  assert.throws(() => play("chime.wav"));
  assert.equal(sendDigits("12#"), '{"type":"sendDigits","digits":"12#"}');
  assert.throws(() => sendDigits("12a"));
  assert.deepEqual(JSON.parse(language({ ttsLanguage: "hi-IN", transcriptionLanguage: "hi-IN" })), {
    type: "language",
    ttsLanguage: "hi-IN",
    transcriptionLanguage: "hi-IN",
  });
  assert.throws(() => language({}));
  assert.deepEqual(JSON.parse(config({ session: { speechTimeout: 2000 } })), {
    type: "config",
    session: { speechTimeout: 2000 },
  });
  assert.throws(() => config({}));
  const e = JSON.parse(end({ level: 2, problems: 6 }));
  assert.equal(e.type, "end");
  assert.deepEqual(JSON.parse(e.handoffData), { level: 2, problems: 6 });
});
