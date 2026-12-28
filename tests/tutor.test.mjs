import { test } from "node:test";
import assert from "node:assert/strict";
import { numberToWords, leaksNumber, cleanForSpeech, createSentenceGate } from "../src/tutor/guard.mjs";
import { ruleIntent, yesNo } from "../src/tutor/intent.mjs";
import { phrase, fill, templateKeys, hintFor, workingFor, problemVars } from "../src/tutor/templates.mjs";
import { createTutor } from "../src/tutor/tutor.mjs";
import { createLlm, LlmTimeout, parseJsonLoose } from "../src/tutor/llm.mjs";
import { makeProblem, makePlaceValueProblem } from "../src/engine/problems.mjs";
import { makeRng } from "../src/engine/rng.mjs";

const SUB = {
  op: "subtraction", a: 52, b: 17, setup: "You have 52 stones. You give 17 of them to a friend.",
  parts: [{ ask: "How many stones do you have left?", answer: 35 }], spoken: "", method: "take 17 away from 52",
};

async function collect(iter) {
  const out = [];
  for await (const s of iter) out.push(s);
  return out;
}

test("numberToWords", () => {
  assert.equal(numberToWords(0), "zero");
  assert.equal(numberToWords(35), "thirty five");
  assert.equal(numberToWords(40), "forty");
  assert.equal(numberToWords(105), "one hundred and five");
  assert.equal(numberToWords(2024), "two thousand and twenty four");
  assert.throws(() => numberToWords(-1));
});

test("leaksNumber finds digits and words, not parts of other numbers", () => {
  assert.equal(leaksNumber("You have 35 left.", [35]), true);
  assert.equal(leaksNumber("Is it thirty-five?", [35]), true);
  assert.equal(leaksNumber("One hundred and five stones", [105]), true);
  assert.equal(leaksNumber("One hundred five stones", [105]), true);
  assert.equal(leaksNumber("Count to 350 slowly.", [35]), false);
  assert.equal(leaksNumber("Thirty stones, then five more.", [35]), false);
  assert.equal(leaksNumber("Try again.", [35]), false);
});

test("cleanForSpeech strips markdown, emoji, links and list markers", () => {
  assert.equal(cleanForSpeech("**Great** try! 🎉 see https://x.y"), "Great try! see");
  assert.equal(cleanForSpeech("1. Count the tens\n- then the ones"), "Count the tens then the ones");
});

test("sentence gate: whole sentences, drops leaks, caps count", () => {
  const g = createSentenceGate({ forbidden: [35], maxSentences: 2 });
  const out = [
    ...g.push("Good try! The answer is thirty"),
    ...g.push(" five. Count the stones "),
    ...g.push("again. One more thing. "),
    ...g.flush(),
  ];
  assert.deepEqual(out, ["Good try!", "Count the stones again."]);
  assert.equal(g.dropped, 1);
  assert.equal(g.emitted, 2);
});

test("ruleIntent and yesNo", () => {
  assert.equal(ruleIntent("I don't know"), "dontknow");
  assert.equal(ruleIntent("can I have a hint"), "hint");
  assert.equal(ruleIntent("can you say that again"), "repeat");
  assert.equal(ruleIntent("wait she went to the bathroom"), "pause");
  assert.equal(ruleIntent("goodbye"), "stop");
  assert.equal(ruleIntent("I like cats"), null);
  assert.equal(yesNo("yes we're ready"), "yes");
  assert.equal(yesNo("not now, later"), "no");
  assert.equal(yesNo("no problem, go"), "yes");
  assert.equal(yesNo("hmm"), null);
});

test("every template fills from the slots the tutor provides", () => {
  const vars = {
    name: "Asha", grade: 3, opName: "adding", doneName: "adding", value: 12, working: "x.", right: 3, firstTry: 2, total: 5,
    canDo: "2-digit addition", problem: "p.", a: 4, b: 3, answer: 12, aOnes: 2, bOnes: 7, aOnesPlusTen: 12, leftText: "",
  };
  for (const key of templateKeys()) assert.doesNotThrow(() => phrase(key, vars), key);
  assert.throws(() => fill("{missing}", {}), /missing slot/);
});

test("hints and worked answers for every operation", () => {
  const rng = makeRng(3);
  for (const op of ["addition", "subtraction", "multiplication", "division"]) {
    for (let tier = 0; tier < 3; tier++) {
      const p = makeProblem({ op, tier, rng });
      p.parts.forEach((_, i) => {
        const h = hintFor(p, i, null, rng);
        assert.ok(h.length > 5);
        // a hint never gives the answer to the part being asked
        assert.equal(leaksNumber(h, [p.parts[i].answer]) && p.parts[i].answer > 10, false, `${op} ${h}`);
        assert.match(workingFor(p, i), new RegExp(String(p.parts[i].answer)));
      });
    }
  }
  const pv = makePlaceValueProblem({ rng });
  assert.ok(hintFor(pv, 0, "whole-number").includes(String(pv.a)));
  assert.equal(problemVars(SUB).aOnesPlusTen, 12);
  assert.match(hintFor(SUB, 0, "borrow"), /can't take 7 from 2/);
});

test("tutor without a model speaks templates", async () => {
  const t = createTutor();
  assert.equal(t.modelOn, false);
  const out = await collect(t.hint({ problem: SUB, partIndex: 0, value: 45, code: "borrow" }));
  assert.equal(out.length, 1);
  assert.match(out[0], /bundle of ten/);
  assert.equal(await t.explanation({ problem: SUB, transcript: "I took away seventeen from fifty two" }), "credible");
  assert.equal(await t.explanation({ problem: SUB, transcript: "my mum told me" }), "not-credible");
  assert.equal(await t.explanation({ problem: SUB, transcript: "um" }), "unclear");
  assert.deepEqual(await t.intent({ transcript: "repeat please" }), { intent: "repeat" });
  assert.deepEqual(await t.intent({ transcript: "what's your name" }), { intent: "repeat" });
  assert.deepEqual(await t.intent({ transcript: "I have a dog" }), { intent: "offtopic" });
});

function fakeLlm({ deltas = [], json = {}, fail = false } = {}) {
  return {
    enabled: true,
    async *stream() {
      if (fail) throw new LlmTimeout("first-token");
      for (const d of deltas) yield d;
    },
    async json() {
      if (fail) throw new LlmTimeout("json");
      return json;
    },
  };
}

test("tutor with a model: streamed hint is guarded and ends with try again", async () => {
  const events = [];
  const t = createTutor({ llm: fakeLlm({ deltas: ["Nice effort! It is 35. ", "Open a bundle of ten stones."] }), onModel: (e) => events.push(e) });
  const out = await collect(t.hint({ problem: SUB, partIndex: 0, value: 45, code: "borrow", transcript: "forty five" }));
  assert.deepEqual(out, ["Nice effort!", "Open a bundle of ten stones.", "Try again."]);
  assert.equal(events[0].ok, true);
  assert.equal(events[0].dropped, 1);
});

test("tutor with a failing model falls back to the template", async () => {
  const events = [];
  const t = createTutor({ llm: fakeLlm({ fail: true }), onModel: (e) => events.push(e) });
  const out = await collect(t.hint({ problem: SUB, partIndex: 0, value: 45, code: "borrow" }));
  assert.equal(out.length, 1);
  assert.match(out[0], /bundle of ten/);
  assert.equal(events[0].ok, false);
  assert.equal(await t.explanation({ problem: SUB, transcript: "because yes" }), "unclear");
  assert.deepEqual(await t.intent({ transcript: "I have a dog", problem: SUB }), { intent: "offtopic" });
});

test("tutor model intent: offtopic reply is cleaned and never leaks the answer", async () => {
  const ok = createTutor({ llm: fakeLlm({ json: { intent: "offtopic", reply: "**Dogs** are lovely! Back to the stones." } }) });
  assert.deepEqual(await ok.intent({ transcript: "I have a dog", problem: SUB }), { intent: "offtopic", reply: "Dogs are lovely! Back to the stones." });
  const leak = createTutor({ llm: fakeLlm({ json: { intent: "offtopic", reply: "It's 35 by the way." } }) });
  assert.deepEqual(await leak.intent({ transcript: "I have a dog", problem: SUB }), { intent: "offtopic", reply: null });
  const odd = createTutor({ llm: fakeLlm({ json: { intent: "launch-rocket" } }) });
  assert.equal((await odd.intent({ transcript: "zzz", problem: SUB })).intent, "offtopic");
  const ex = createTutor({ llm: fakeLlm({ json: { verdict: "credible" } }) });
  assert.equal(await ex.explanation({ problem: SUB, transcript: "I did it in a clever way" }), "credible");
});

function sseResponse(chunks) {
  const enc = new TextEncoder();
  return new Response(
    new ReadableStream({
      start(c) {
        for (const ch of chunks) c.enqueue(enc.encode(ch));
        c.close();
      },
    }),
    { status: 200, headers: { "content-type": "text/event-stream" } },
  );
}

test("llm client: streams deltas from SSE split across chunks", async () => {
  let sent;
  const llm = createLlm({
    baseUrl: "https://example.test/v1/", apiKey: "k", model: "m",
    fetchImpl: async (url, init) => {
      sent = { url, body: JSON.parse(init.body), auth: init.headers.authorization };
      return sseResponse([
        'data: {"choices":[{"delta":{"content":"Hel"}}]}\n\ndata: {"choices":[{"del',
        'ta":{"content":"lo"}}]}\n\n: keep-alive\n\ndata: [DONE]\n\n',
      ]);
    },
  });
  const out = await collect(llm.stream([{ role: "user", content: "hi" }]));
  assert.deepEqual(out, ["Hel", "lo"]);
  assert.equal(sent.url, "https://example.test/v1/chat/completions");
  assert.equal(sent.body.stream, true);
  assert.equal(sent.body.model, "m");
  assert.equal(sent.auth, "Bearer k");
});

test("llm client: first-token timeout and HTTP errors", async () => {
  const hang = (url, init) =>
    new Promise((_, reject) => init.signal.addEventListener("abort", () => reject(init.signal.reason)));
  const slow = createLlm({ baseUrl: "https://x", apiKey: "k", model: "m", fetchImpl: hang, firstTokenMs: 30 });
  await assert.rejects(collect(slow.stream([])), (e) => e instanceof LlmTimeout && e.stage === "first-token");
  await assert.rejects(slow.json([], { timeoutMs: 30 }), (e) => e instanceof LlmTimeout);

  const bad = createLlm({ baseUrl: "https://x", apiKey: "k", model: "m", fetchImpl: async () => new Response("no", { status: 500 }) });
  await assert.rejects(collect(bad.stream([])), /HTTP 500/);

  const off = createLlm({});
  assert.equal(off.enabled, false);
  await assert.rejects(collect(off.stream([])), /not configured/);
});

test("llm client: json reply parsed loosely", async () => {
  const llm = createLlm({
    baseUrl: "https://x", apiKey: "k", model: "m",
    fetchImpl: async () => Response.json({ choices: [{ message: { content: '```json\n{"verdict":"credible"}\n```' } }] }),
  });
  assert.deepEqual(await llm.json([]), { verdict: "credible" });
  assert.throws(() => parseJsonLoose("nothing here"), /no JSON/);
});
