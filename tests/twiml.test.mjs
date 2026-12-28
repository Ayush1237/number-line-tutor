import { test } from "node:test";
import assert from "node:assert/strict";
import { conversationRelayTwiml, sayTwiml, escapeXml } from "../src/twiml.mjs";

test("ConversationRelay TwiML has the relay url, action, languages and parameters", () => {
  const xml = conversationRelayTwiml({
    relayUrl: "wss://tutor.example.com/relay",
    actionUrl: "https://tutor.example.com/voice/after",
    attrs: { welcomeGreeting: "Hello & welcome", dtmfDetection: true, interruptible: "any", language: "en-US" },
    languages: [
      { code: "en-US", ttsProvider: "ElevenLabs", voice: "UgBBYS2sOqTuMpoF3BR0" },
      { code: "hi-IN", ttsProvider: "Google", voice: "hi-IN-Wavenet-A" },
    ],
    params: { learnerId: "demo-sam", purpose: "weekly" },
  });
  assert.ok(xml.startsWith('<?xml version="1.0" encoding="UTF-8"?><Response><Connect action="https://tutor.example.com/voice/after">'));
  assert.ok(xml.includes('<ConversationRelay url="wss://tutor.example.com/relay" welcomeGreeting="Hello &amp; welcome" dtmfDetection="true" interruptible="any" language="en-US">'));
  assert.ok(xml.includes('<Language code="hi-IN" ttsProvider="Google" voice="hi-IN-Wavenet-A"/>'));
  assert.ok(xml.includes('<Parameter name="learnerId" value="demo-sam"/>'));
  assert.ok(xml.endsWith("</ConversationRelay></Connect></Response>"));
});

test("unknown attributes and non-wss urls are refused", () => {
  assert.throws(() => conversationRelayTwiml({ relayUrl: "https://x/relay" }));
  assert.throws(() => conversationRelayTwiml({ relayUrl: "wss://x/relay", attrs: { welcomeGreating: "typo" } }));
  assert.throws(() => conversationRelayTwiml({ relayUrl: "wss://x/relay", languages: [{ voice: "x" }] }));
});

test("Say TwiML escapes text and hangs up", () => {
  assert.equal(
    sayTwiml("Bye <now>", { voice: "Polly.Joanna" }),
    '<?xml version="1.0" encoding="UTF-8"?><Response><Say voice="Polly.Joanna">Bye &lt;now&gt;</Say><Hangup/></Response>',
  );
  assert.equal(escapeXml(`a"b'c`), "a&quot;b&apos;c");
});
