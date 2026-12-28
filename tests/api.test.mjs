import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { WebSocket } from "ws";
import { createApp } from "../server/app.mjs";
import { readConfig } from "../src/config.mjs";
import { createStore } from "../src/store.mjs";
import { createSpendGuard, normalisePhone, maskPhone } from "../src/spend.mjs";
import { createCall } from "../src/twilio-rest.mjs";
import { chimeWav } from "../src/chime.mjs";

let app;
let port;
let store;
const calls = [];
const base = () => `http://localhost:${port}`;
const auth = { authorization: `Basic ${Buffer.from("teacher:pw").toString("base64")}` };

before(async () => {
  store = createStore(null);
  const config = readConfig({
    PUBLIC_BASE_URL: "https://host.test",
    TWILIO_ACCOUNT_SID: "AC123",
    TWILIO_PHONE_NUMBER: "+15550000000",
    TRY_ACCESS_CODE: "judge-2027",
    ALLOWED_DIAL_PREFIXES: "+1,+91",
    DAILY_OUTBOUND_CAP: "3",
    DASHBOARD_USER: "teacher",
    DASHBOARD_PASSWORD: "pw",
  });
  app = createApp({
    config,
    store,
    log: { warn() {}, error() {} },
    callApi: async (args) => {
      calls.push(args);
      return { sid: `CAfake${calls.length}`, status: "queued" };
    },
  });
  port = await app.listen(0);
});
after(() => app.close());

const tryCall = (body) => fetch(`${base()}/api/try`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });

test("phone numbers: normalised, masked", () => {
  assert.equal(normalisePhone("+1 (555) 123-4567"), "+15551234567");
  assert.equal(normalisePhone("5551234567"), null);
  assert.equal(normalisePhone("+0123456789"), null);
  assert.equal(maskPhone("+919812345678"), "+91•••••••678");
});

test("spend guard: prefixes, cooldown, daily cap", () => {
  let t = Date.parse("2027-01-10T10:00:00Z");
  const g = createSpendGuard({ allowedPrefixes: ["+1"], dailyCap: 2, cooldownMs: 600_000, now: () => t });
  assert.equal(g.check("+442071234567").ok, false);
  assert.equal(g.check("+15551234567").ok, true);
  g.record("+15551234567");
  assert.match(g.check("+15551234567").reason, /wait 10 minutes/);
  t += 600_000;
  assert.equal(g.check("+15551234567").ok, true);
  g.record("+15559876543");
  assert.match(g.check("+15550001111").reason, /used up/);
  t += 24 * 3_600_000;
  assert.equal(g.check("+15550001111").ok, true);
});

test("try-it: info, wrong code, bad number, blocked country, then a call", async () => {
  assert.deepEqual(await (await fetch(`${base()}/api/info`)).json(), { demoNumber: "+15550000000", tryEnabled: true });
  let r = await tryCall({ phone: "+15551234567", code: "nope" });
  assert.equal(r.status, 403);
  r = await tryCall({ phone: "12345", code: "judge-2027" });
  assert.equal(r.status, 400);
  r = await tryCall({ phone: "+442071234567", code: "judge-2027" });
  assert.match((await r.json()).error, /not enabled/);
  assert.equal(calls.length, 0);

  r = await tryCall({ phone: "+1 555 123 4567", code: " judge-2027 " });
  const data = await r.json();
  assert.equal(data.ok, true);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].to, "+15551234567");
  assert.equal(calls[0].from, "+15550000000");
  assert.equal(calls[0].url, "https://host.test/voice/outbound?learner=demo-asha");
  assert.equal(calls[0].statusCallback, "https://host.test/voice/status");
  assert.equal(calls[0].timeLimitSec, 12 * 60 + 60);

  r = await tryCall({ phone: "+15551234567", code: "judge-2027" });
  assert.match((await r.json()).error, /just called/);
});

test("try-it: ten wrong codes lock the caller out", async () => {
  for (let i = 0; i < 9; i++) await tryCall({ phone: "+15551112222", code: `bad${i}` });
  const r = await tryCall({ phone: "+15551112222", code: "judge-2027" });
  assert.equal(r.status, 429);
});

test("dashboard needs the login; pages and API work with it", async () => {
  assert.equal((await fetch(`${base()}/dashboard`)).status, 401);
  assert.equal((await fetch(`${base()}/api/learners`)).status, 401);
  const page = await fetch(`${base()}/dashboard`, { headers: auth });
  assert.equal(page.status, 200);
  assert.match(await page.text(), /Your class on the number line/);
  const tryPage = await fetch(`${base()}/`);
  assert.match(await tryPage.text(), /We call you/);
  assert.equal((await fetch(`${base()}/assets/app.css`)).status, 200);

  const add = await fetch(`${base()}/api/learners`, { method: "POST", headers: { ...auth, "content-type": "application/json" }, body: JSON.stringify({ name: "Priya", grade: 4, phone: "+91 98123 45678" }) });
  const added = await add.json();
  assert.equal(added.ok, true);
  assert.equal(added.learner.phone, "+91•••••••678");
  const bad = await fetch(`${base()}/api/learners`, { method: "POST", headers: { ...auth, "content-type": "application/json" }, body: JSON.stringify({ name: "", grade: 40 }) });
  assert.equal(bad.status, 400);

  const list = await (await fetch(`${base()}/api/learners`, { headers: auth })).json();
  assert.equal(list.learners.length, 4);
  assert.ok(list.learners.every((l) => !/\d{6}/.test(l.phone)), "phone numbers are masked");

  const call = await fetch(`${base()}/api/call`, { method: "POST", headers: { ...auth, "content-type": "application/json" }, body: JSON.stringify({ learnerId: added.learner.id }) });
  assert.equal((await call.json()).ok, true);
  assert.equal(calls.at(-1).to, "+919812345678");
  assert.match(calls.at(-1).url, new RegExp(`learner=${added.learner.id}$`));
  const noPhone = await fetch(`${base()}/api/call`, { method: "POST", headers: { ...auth, "content-type": "application/json" }, body: JSON.stringify({ learnerId: "demo-ravi" }) });
  assert.equal(noPhone.status, 400);
});

test("live events stream to the dashboard during a call", async () => {
  const controller = new AbortController();
  const res = await fetch(`${base()}/api/events`, { headers: auth, signal: controller.signal });
  assert.match(res.headers.get("content-type"), /text\/event-stream/);
  const reader = res.body.getReader();
  const ws = new WebSocket(`ws://localhost:${port}/relay`, { headers: { "x-twilio-signature": "unused-when-no-token" } });
  // this app has no auth token, so the handshake is not signature-checked
  await new Promise((r) => ws.on("open", r));
  ws.send(JSON.stringify({ type: "setup", callSid: "CAlive", customParameters: { learnerId: "demo-mina", direction: "outbound" } }));
  let text = "";
  const decoder = new TextDecoder();
  while (!text.includes('"type":"say"')) {
    const { value } = await reader.read();
    text += decoder.decode(value);
  }
  assert.match(text, /"callSid":"CAlive"/);
  assert.match(text, /Is Mina with you\?/);
  const live = await (await fetch(`${base()}/api/live`, { headers: auth })).json();
  assert.equal(live.calls[0].callSid, "CAlive");
  ws.close();
  controller.abort();
});

test("chime is a valid WAV and is served", async () => {
  const wav = chimeWav();
  assert.equal(wav.toString("ascii", 0, 4), "RIFF");
  assert.equal(wav.toString("ascii", 8, 12), "WAVE");
  assert.equal(wav.readUInt32LE(24), 16000);
  assert.equal(wav.length, 44 + Math.ceil(0.55 * 16000) * 2);
  const r = await fetch(`${base()}/assets/chime.wav`);
  assert.equal(r.headers.get("content-type"), "audio/wav");
  assert.equal(Buffer.from(await r.arrayBuffer()).length, wav.length);
});

test("Twilio REST client: request shape and errors", async () => {
  let seen;
  const ok = await createCall({
    accountSid: "AC1", authToken: "tok", from: "+15550000000", to: "+15551234567", url: "https://h/voice/outbound", statusCallback: "https://h/voice/status", timeLimitSec: 780,
    fetchImpl: async (url, init) => {
      seen = { url, init, body: new URLSearchParams(init.body.toString()) };
      return Response.json({ sid: "CA9", status: "queued" }, { status: 201 });
    },
  });
  assert.deepEqual(ok, { sid: "CA9", status: "queued" });
  assert.equal(seen.url, "https://api.twilio.com/2010-04-01/Accounts/AC1/Calls.json");
  assert.equal(seen.init.headers.authorization, `Basic ${Buffer.from("AC1:tok").toString("base64")}`);
  assert.equal(seen.body.get("MachineDetection"), "Enable");
  assert.equal(seen.body.get("TimeLimit"), "780");
  assert.deepEqual(seen.body.getAll("StatusCallbackEvent"), ["initiated", "ringing", "answered", "completed"]);
  await assert.rejects(
    createCall({ accountSid: "AC1", authToken: "t", from: "+1", to: "+1", url: "u", timeLimitSec: 1, fetchImpl: async () => Response.json({ message: "The number is unverified", code: 21219 }, { status: 400 }) }),
    /unverified/,
  );
  await assert.rejects(createCall({ accountSid: "", authToken: "", from: "", to: "+1", url: "u", timeLimitSec: 1 }), /not configured/);
});
