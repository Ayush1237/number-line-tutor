import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { WebSocket } from "ws";
import { createApp } from "../server/app.mjs";
import { readConfig, loadEnvFile } from "../src/config.mjs";
import { createStore } from "../src/store.mjs";
import { computeSignature, validateSignature } from "../src/signature.mjs";

const TOKEN = "12345";
const BASE = "https://host.test";
let app;
let port;
let store;

before(async () => {
  store = createStore(null);
  const config = readConfig({ PUBLIC_BASE_URL: BASE, TWILIO_AUTH_TOKEN: TOKEN, MAX_CALL_MINUTES: "12" });
  app = createApp({ config, store, log: { warn() {}, error() {} } });
  port = await app.listen(0);
});
after(() => app.close());

function post(path, params, { sign = true, token = TOKEN } = {}) {
  const headers = { "content-type": "application/x-www-form-urlencoded" };
  if (sign) headers["x-twilio-signature"] = computeSignature(token, `${BASE}${path}`, params);
  return fetch(`http://localhost:${port}${path}`, { method: "POST", headers, body: new URLSearchParams(params) });
}

function openRelay({ sign = true } = {}) {
  const headers = sign ? { "x-twilio-signature": computeSignature(TOKEN, "wss://host.test/relay") } : {};
  return new WebSocket(`ws://localhost:${port}/relay`, { headers });
}

// Expected values were produced with the official twilio npm package (getExpectedTwilioSignature).
test("signature vectors match Twilio's library", () => {
  assert.equal(
    computeSignature("12345", "https://mycompany.com/myapp.php?foo=1&bar=2", {
      CallSid: "CA1234567890ABCDE", Caller: "+12349013030", Digits: "1234", From: "+12349013030", To: "+18005551212",
    }),
    "0/KCTR6DLpKmkAf8muzZqo1nDgQ=",
  );
  assert.equal(computeSignature("12345", "wss://example.ngrok.app/relay"), "/Z9FH7oDCFO4wu/+jYWvkmeWlL0=");
  assert.equal(
    computeSignature("12345", "https://host.test/voice/after?x=1", { HandoffData: '{"reason":"completed","goodbye":"Bye & see you"}', CallSid: "CA9" }),
    "8jRWEsn9H/rbx2NQdtlyjOKwHxc=",
  );
  const sig = computeSignature("12345", "https://host.test/a", { B: "2", A: "1" });
  assert.equal(validateSignature("12345", sig, "https://host.test/a", { A: "1", B: "2" }), true);
  assert.equal(validateSignature("12345", sig, "https://host.test:443/a", { A: "1", B: "2" }), true);
  assert.equal(validateSignature("12345", sig, "https://host.test/a", { A: "1", B: "3" }), false);
  assert.equal(validateSignature("12345", computeSignature("12345", "https://host.test:443/a"), "https://host.test/a"), true);
  // a different port is a different URL
  assert.equal(validateSignature("12345", computeSignature("12345", "https://host.test/a"), "https://host.test:8443/a"), false);
  assert.equal(validateSignature("wrong", sig, "https://host.test/a", { A: "1", B: "2" }), false);
  assert.equal(validateSignature("12345", "", "https://host.test/a", {}), false);
});

test("health check", async () => {
  const r = await fetch(`http://localhost:${port}/health`);
  assert.equal(r.status, 200);
  assert.deepEqual(await r.json(), { ok: true, liveCalls: 0, model: false, tryEnabled: false });
});

test("unsigned or wrongly signed webhooks are refused", async () => {
  assert.equal((await post("/voice/incoming", { CallSid: "CA1" }, { sign: false })).status, 403);
  assert.equal((await post("/voice/incoming", { CallSid: "CA1" }, { token: "other" })).status, 403);
});

test("incoming call gets ConversationRelay TwiML for the demo learner", async () => {
  const r = await post("/voice/incoming", { CallSid: "CA1", From: "+15550001111", To: "+15550002222" });
  assert.equal(r.status, 200);
  assert.match(r.headers.get("content-type"), /text\/xml/);
  const xml = await r.text();
  assert.match(xml, /<Connect action="https:\/\/host.test\/voice\/after">/);
  assert.match(xml, /<ConversationRelay url="wss:\/\/host.test\/relay"/);
  assert.match(xml, /dtmfDetection="true"/);
  assert.match(xml, /welcomeGreeting="Welcome to Number Line/);
  assert.match(xml, /<Parameter name="learnerId" value="demo-asha"\/>/);
  assert.match(xml, /<Parameter name="direction" value="inbound"\/>/);
});

test("outbound call: a person gets the tutor, a machine gets a short message", async () => {
  const human = await (await post("/voice/outbound?learner=demo-ravi", { CallSid: "CA2", AnsweredBy: "human" })).text();
  assert.match(human, /calling for Ravi&apos;s weekly maths practice/);
  assert.match(human, /value="demo-ravi"/);
  const machine = await (await post("/voice/outbound?learner=demo-ravi", { CallSid: "CA3", AnsweredBy: "machine_end_beep" })).text();
  assert.doesNotMatch(machine, /ConversationRelay/);
  assert.match(machine, /We'll try again later|We&apos;ll try again later/);
  const unknown = await (await post("/voice/outbound?learner=nobody", { CallSid: "CA4" })).text();
  assert.match(unknown, /could not be set up/);
});

test("after the relay: goodbye from the handoff data, then hang up", async () => {
  const xml = await (await post("/voice/after", { CallSid: "CA5", HandoffData: JSON.stringify({ reason: "completed", goodbye: "Goodbye, Asha! Keep counting!" }) })).text();
  assert.match(xml, /<Say>Goodbye, Asha! Keep counting!<\/Say><Hangup\/>/);
  const fallback = await (await post("/voice/after", { CallSid: "CA6", HandoffData: "not json" })).text();
  assert.match(fallback, /<Say>Goodbye!<\/Say>/);
});

test("relay WebSocket: unsigned handshake refused", async () => {
  const ws = openRelay({ sign: false });
  const status = await new Promise((resolve) => {
    ws.on("unexpected-response", (_req, res) => resolve(res.statusCode));
    ws.on("error", () => resolve("error"));
    ws.on("open", () => resolve("open"));
  });
  assert.equal(status, 403);
});

test("relay WebSocket: a signed call runs, bad frames are ignored, hangup saves the session", async () => {
  const ws = openRelay();
  const frames = [];
  await new Promise((resolve, reject) => {
    ws.on("open", resolve);
    ws.on("error", reject);
  });
  const firstText = new Promise((resolve) =>
    ws.on("message", (raw) => {
      frames.push(JSON.parse(raw));
      if (frames.length === 1) resolve();
    }),
  );
  ws.send("not json");
  ws.send(JSON.stringify({ type: "mystery" }));
  ws.send(JSON.stringify({ type: "setup", callSid: "CAws1", customParameters: { learnerId: "demo-ravi", direction: "outbound" } }));
  await firstText;
  assert.equal(frames[0].type, "text");
  assert.match(frames[0].token, /Is Ravi with you\?/);
  assert.equal(app.live.size, 1);

  const saved = new Promise((resolve) => app.bus.once("session", resolve));
  ws.send(JSON.stringify({ type: "dtmf", digit: "1" }));
  await new Promise((r) => setTimeout(r, 50));
  ws.close();
  const session = await saved;
  assert.equal(session.callSid, "CAws1");
  assert.equal(session.endReason, "hangup");
  assert.equal(store.sessions("demo-ravi").length, 1);
  // demo learners keep their level so every judge meets the same call
  assert.equal(store.learner("demo-ravi").level, 1);
  assert.equal(app.live.size, 0);
});

test("loadEnvFile reads simple KEY=value lines", async () => {
  const { writeFileSync, mkdtempSync } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  const path = (await import("node:path")).default;
  const dir = mkdtempSync(path.join(tmpdir(), "nl-"));
  const file = path.join(dir, ".env");
  writeFileSync(file, "# comment\nPORT=9000\nLLM_MODEL=\"gemini-flash\"\nBAD LINE\n");
  assert.deepEqual(loadEnvFile(file), { PORT: "9000", LLM_MODEL: "gemini-flash" });
  assert.deepEqual(loadEnvFile(path.join(dir, "missing")), {});
  const c = readConfig({ PUBLIC_BASE_URL: "https://a.test/", ALLOWED_DIAL_PREFIXES: "+1, +44" });
  assert.equal(c.relayUrl, "wss://a.test/relay");
  assert.deepEqual(c.allowedDialPrefixes, ["+1", "+44"]);
  assert.equal(c.verifySignatures, false);
});
