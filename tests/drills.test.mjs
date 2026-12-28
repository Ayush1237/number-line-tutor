// Failure drills: whole simulated calls against the real server, with the language model
// behind a real HTTP endpoint that is fine, slow, failing, garbled or stalls mid-reply.
// Every call must still finish, every hint must still be spoken, and no turn may wait long.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { WebSocket } from "ws";
import { createApp } from "../server/app.mjs";
import { readConfig } from "../src/config.mjs";
import { createStore } from "../src/store.mjs";
import { createLlm } from "../src/tutor/llm.mjs";
import { simulateCall } from "../tools/sim.mjs";

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let modelServer;
let modelPort;
const modelHits = { good: 0, slow: 0, error: 0, garbage: 0, stall: 0 };

function sse(res, chunks) {
  res.writeHead(200, { "content-type": "text/event-stream" });
  for (const c of chunks) res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: c } }] })}\n\n`);
  res.end("data: [DONE]\n\n");
}

before(async () => {
  modelServer = http.createServer((req, res) => {
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", async () => {
      const mode = req.url.split("/")[1];
      modelHits[mode] = (modelHits[mode] ?? 0) + 1;
      const data = JSON.parse(body || "{}");
      const system = data.messages?.[0]?.content ?? "";
      if (mode === "error") {
        res.writeHead(500);
        return res.end("boom");
      }
      if (mode === "slow") await sleep(2500);
      if (mode === "garbage") {
        res.writeHead(200, { "content-type": "text/event-stream" });
        return res.end("data: {not json\n\ndata: {\"choices\":[]}\n\nrandom words\n\n");
      }
      if (mode === "stall") {
        res.writeHead(200, { "content-type": "text/event-stream" });
        res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: "Let's look again" } }] })}\n\n`);
        return; // never ends
      }
      if (data.stream) return sse(res, ["Good effort! ", "Use the real things in front of you and count slowly. ", "Try again."]);
      const content = system.includes("verdict") ? '{"verdict":"credible"}' : '{"intent":"offtopic","reply":"Thanks for telling me! Let us look at the question again."}';
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ choices: [{ message: { content } }] }));
    });
  });
  await new Promise((r) => modelServer.listen(0, r));
  modelPort = modelServer.address().port;
});

after(() => {
  modelServer.closeAllConnections?.();
  modelServer.close();
});

async function runCalls(mode) {
  const llm = createLlm({ baseUrl: `http://localhost:${modelPort}/${mode}/v1`, apiKey: "k", model: "m", firstTokenMs: 400, totalMs: 1200 });
  const app = createApp({ config: readConfig({}), store: createStore(null), llm, log: { warn() {}, error() {} } });
  const sessions = [];
  app.bus.on("session", (s) => sessions.push(s));
  const port = await app.listen(0);
  const url = `ws://localhost:${port}/relay`;
  const results = [];
  for (const persona of ["struggler", "keypad", "steady"]) {
    results.push(await simulateCall({ url, persona, callSid: `CAdrill${mode}${persona}`, timeoutMs: 90_000 }));
  }
  await sleep(50);
  await app.close();
  return { results, sessions };
}

for (const mode of ["good", "slow", "error", "garbage", "stall"]) {
  test(`model ${mode}: every call finishes, hints are spoken, no long waits`, { timeout: 120_000 }, async () => {
    const { results, sessions } = await runCalls(mode);
    for (const r of results) {
      assert.equal(r.ended?.reason, "completed", `${r.persona} ended ${r.ended?.reason}`);
      assert.deepEqual(r.bad, []);
      // explanation checks may wait up to 1.8 s; hints and intents give up sooner
      const worst = Math.max(...r.latencies);
      assert.ok(worst < 2_300, `${r.persona}: slowest turn ${worst.toFixed(0)} ms`);
    }
    const struggler = results[0].transcript.filter((t) => t.who === "tutor").map((t) => t.text).join("\n");
    assert.match(struggler, /Try again/);
    const calls = sessions.flatMap((s) => s.model);
    assert.ok(calls.length > 0, "the model was asked");
    if (mode === "good") {
      assert.match(struggler, /Use the real things in front of you and count slowly\./);
      assert.ok(calls.every((c) => c.ok), JSON.stringify(calls.filter((c) => !c.ok)));
      const keypad = results[1].transcript.filter((t) => t.who === "tutor").map((t) => t.text).join("\n");
      assert.match(keypad, /Thanks for telling me!/);
    } else {
      assert.doesNotMatch(struggler, /Use the real things in front of you/);
      assert.ok(calls.some((c) => !c.ok || c.kind === "hint"), "failures were recorded");
    }
  });
}

test("garbage from Twilio: bad frames are ignored and the call goes on", async () => {
  const app = createApp({ config: readConfig({}), store: createStore(null), log: { warn() {}, error() {} } });
  const port = await app.listen(0);
  const ws = new WebSocket(`ws://localhost:${port}/relay`);
  await new Promise((r) => ws.on("open", r));
  const frames = [];
  ws.on("message", (m) => frames.push(JSON.parse(m)));
  for (let i = 0; i < 10; i++) ws.send(i % 2 ? "{]" : JSON.stringify({ type: "dtmf", digit: "x" }));
  ws.send(JSON.stringify({ type: "setup", callSid: "CAjunk", customParameters: { learnerId: "demo-ravi" } }));
  for (let i = 0; i < 10; i++) ws.send(JSON.stringify({ type: "prompt" }));
  await sleep(100);
  ws.send(JSON.stringify({ type: "dtmf", digit: "1" }));
  await sleep(100);
  assert.ok(frames.some((f) => f.type === "text" && /welcome back/.test(f.token)), "the lesson started");
  assert.equal(ws.readyState, ws.OPEN);
  // a flood of junk closes the socket instead of tying up the server
  for (let i = 0; i < 25; i++) ws.send("junk");
  await new Promise((r) => ws.on("close", r));
  await app.close();
});

test("hangup in the middle of a problem saves the session", async () => {
  const app = createApp({ config: readConfig({}), store: createStore(null), log: { warn() {}, error() {} } });
  const saved = new Promise((r) => app.bus.once("session", r));
  const port = await app.listen(0);
  const ws = new WebSocket(`ws://localhost:${port}/relay`);
  await new Promise((r) => ws.on("open", r));
  ws.send(JSON.stringify({ type: "setup", callSid: "CAcut", customParameters: { learnerId: "demo-mina" } }));
  ws.send(JSON.stringify({ type: "dtmf", digit: "1" }));
  ws.send(JSON.stringify({ type: "prompt", voicePrompt: "seven", last: true }));
  await sleep(100);
  ws.terminate();
  const s = await saved;
  assert.equal(s.endReason, "hangup");
  assert.ok(s.problems.length >= 1);
  await app.close();
});
