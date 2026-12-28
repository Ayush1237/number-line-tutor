import { test } from "node:test";
import assert from "node:assert/strict";
import { createSession } from "../src/session.mjs";
import { createTutor } from "../src/tutor/tutor.mjs";
import { makeRng } from "../src/engine/rng.mjs";
import { numberToWords } from "../src/tutor/guard.mjs";

const tick = () => new Promise((r) => setImmediate(r));
async function settle() {
  for (let i = 0; i < 6; i++) await tick();
}

function fakeClock() {
  let t = 0;
  let seq = 0;
  const q = new Map();
  return {
    now: () => t,
    timers: {
      set(fn, ms) {
        const id = ++seq;
        q.set(id, { at: t + Math.max(0, ms), fn });
        return id;
      },
      clear(id) {
        q.delete(id);
      },
    },
    async advance(ms) {
      const target = t + ms;
      for (;;) {
        let next = null;
        for (const [id, e] of q) if (e.at <= target && (!next || e.at < next[1].at)) next = [id, e];
        if (!next) break;
        q.delete(next[0]);
        t = next[1].at;
        next[1].fn();
        await settle();
      }
      t = target;
      await settle();
    },
  };
}

function harness({ learner = { id: "l1", name: "Asha", grade: 3, level: null }, direction = "outbound", seed = 11, opts = {}, tutor } = {}) {
  const clock = fakeClock();
  const frames = [];
  const events = [];
  let summary = null;
  let read = 0;
  const session = createSession({
    send: (f) => frames.push(JSON.parse(f)),
    learner,
    direction,
    tutor: tutor ?? createTutor(),
    rng: makeRng(seed),
    opts,
    timers: clock.timers,
    now: clock.now,
    onEvent: (e) => events.push(e),
    onEnd: (s) => (summary = s),
  });
  const h = {
    session,
    clock,
    frames,
    events,
    get summary() {
      return summary;
    },
    // Text spoken since the last call.
    said() {
      const out = frames.slice(read).filter((f) => f.type === "text").map((f) => f.token).join("");
      read = frames.length;
      return out;
    },
    async send(msg) {
      session.handle(msg);
      await settle();
    },
    say: (voicePrompt) => h.send({ type: "prompt", voicePrompt, lang: "en-US", last: true }),
    async press(keys) {
      for (const digit of keys) await h.send({ type: "dtmf", digit });
    },
    answer(part = null) {
      const c = session.current;
      return c.problem.parts[part ?? c.partIndex].answer;
    },
  };
  return h;
}

async function startCall(h) {
  await h.send({ type: "setup", callSid: "CA1", from: "+15550001111", to: "+15550002222", direction: "outbound-api" });
  return h.said();
}

test("full first call: consent, placement, practice, parent minute, end with handoff", async () => {
  const h = harness();
  const greet = await startCall(h);
  assert.match(greet, /Is Asha with you\?/);
  // the consent line must be heard in full
  assert.equal(h.frames[0].interruptible, false);

  await h.press("1");
  assert.match(h.said(), /a few questions so I know where to start/);
  assert.equal(h.session.phase, "question");

  // A child who gets everything right and explains: placement walks 2 -> 4 and places at 4.
  let guard = 0;
  while (h.session.phase !== "parent" && guard++ < 60) {
    if (h.session.phase === "question") await h.say(`it's ${h.answer()}`);
    else if (h.session.phase === "explain") await h.say("I shared them out into groups and counted, using my fingers");
    else throw new Error(`unexpected phase ${h.session.phase}`);
  }
  assert.equal(h.session.phase, "parent");
  const parent = h.said();
  assert.match(parent, /Grown-ups, here's a quick update/);
  assert.match(parent, /Press 1 to keep the same time next week/);

  await h.press("1");
  assert.match(h.said(), /same time next week/);
  await h.clock.advance(60_000);
  const last = h.frames[h.frames.length - 1];
  assert.equal(last.type, "end");
  const handoff = JSON.parse(last.handoffData);
  assert.equal(handoff.reason, "completed");
  assert.match(handoff.goodbye, /Goodbye, Asha!/);

  const s = h.summary;
  assert.equal(s.endReason, "completed");
  assert.equal(s.placedAt, 4);
  assert.equal(s.levelAfter, 4);
  assert.equal(s.practiced, "division");
  assert.equal(s.total, 6);
  assert.equal(s.right, 6);
  assert.ok(s.explained >= 3);
  assert.ok(s.latency.turns > 10);
  assert.equal(s.latency.p95, 0); // fake clock: no time passes inside a turn
});

test("placement goes down for a child who cannot subtract or add", async () => {
  const h = harness({ seed: 5 });
  await startCall(h);
  await h.press("1");
  let guard = 0;
  while (h.session.phase !== "parent" && guard++ < 40) {
    if (h.session.phase === "question") {
      const wrong = h.answer() + 1;
      await h.say(`${wrong}`);
    } else await h.say("I guessed");
  }
  const s = h.summary ?? h.session.summary();
  assert.equal(s.placedAt, 0);
  assert.equal(s.practiced, "addition");
  assert.match(h.said(), /starting with adding/);
});

test("wrong answer: a hint aimed at the slip, then the worked answer", async () => {
  // returning learner at level 1 practises subtraction; tier 2 warm-up is tier 1, so practice starts at tier 0
  const h = harness({ learner: { id: "l2", name: "Ravi", grade: 4, level: 1, tier: 0 }, seed: 3 });
  await startCall(h);
  await h.press("1");
  assert.match(h.said(), /welcome back/);
  const expected = h.answer();
  await h.say(`${expected + 1}`);
  const hint = h.said();
  assert.match(hint, /^(Not quite\.|Good try, but not yet\.|Hmm, not yet\.)/);
  assert.match(hint, /Try again|count/i);
  assert.ok(!hint.includes(` ${expected} `) && !hint.includes(`${expected}.`), hint);
  await h.say(`${expected + 2}`);
  const reveal = h.said();
  assert.match(reveal, new RegExp(`leaves ${expected}`));
  const rec = h.summary ?? h.session.summary();
  assert.equal(rec.problems[0].attempts, 2);
  assert.equal(rec.problems[0].correct, false);
  assert.deepEqual(rec.problems[0].slips, ["off-by-one"]);
});

test("blurted answer: too early asks to wait, late enough counts as quick thinking", async () => {
  const h = harness({ learner: { id: "l3", name: "Mina", grade: 3, level: 2, tier: 1 }, seed: 9 });
  await startCall(h);
  await h.press("1");
  h.said();
  // interrupted after only a few characters of the question
  await h.send({ type: "interrupt", utteranceUntilInterrupt: "Hi Mina, welcome back! Let's", durationUntilInterruptMs: 900 });
  await h.say(`${h.answer()}`);
  assert.match(h.said(), /^Wait, there's more!/);
  assert.equal(h.session.phase, "question");

  // now the whole setup was heard before the interrupt: the answer counts and is praised as quick
  const c = h.session.current;
  const spoken = h.events.filter((e) => e.type === "say").at(-1).text;
  const cut = spoken.indexOf(c.problem.setup) + c.problem.setup.length + 3;
  await h.send({ type: "interrupt", utteranceUntilInterrupt: spoken.slice(0, cut), durationUntilInterruptMs: 4000 });
  await h.say(`${h.answer()}`);
  assert.match(h.said(), /Quick thinking!/);
});

test("digits read one by one are confirmed on the keypad", async () => {
  const h = harness({ learner: { id: "l4", name: "Zoya", grade: 4, level: 1, tier: 2 }, seed: 21 });
  await startCall(h);
  await h.press("1");
  h.said();
  const expected = h.answer();
  assert.ok(expected >= 10, `seed gives a 2-digit answer (${expected})`);
  const digitsSpoken = String(expected).split("").map((d) => numberToWords(Number(d))).join(" ");
  await h.say(digitsSpoken);
  assert.match(h.said(), /type your answer on the keypad/);
  assert.equal(h.session.phase, "confirm");
  await h.press(`${expected}#`);
  assert.match(h.said(), new RegExp(`${expected}`));
  const s = h.session.summary();
  assert.equal(s.problems[0].via, "keypad");
  assert.equal(s.problems[0].correct, true);
});

test("a split answer like 'twenty ... three' is joined", async () => {
  // find a seed whose warm-up answer is above 20 and not a round ten
  let h;
  let expected;
  for (let seed = 1; seed < 200; seed++) {
    h = harness({ learner: { id: "l5", name: "Kabir", grade: 4, level: 1, tier: 2 }, seed });
    await startCall(h);
    await h.press("1");
    expected = h.answer();
    if (expected > 20 && expected < 100 && expected % 10 !== 0) break;
  }
  h.said();
  const tens = numberToWords(Math.floor(expected / 10) * 10);
  const ones = numberToWords(expected % 10);
  await h.say(tens);
  assert.equal(h.said(), "", "waits instead of grading the tens word alone");
  await h.say(ones);
  assert.match(h.said(), new RegExp(`${expected}`));
  assert.equal(h.session.summary().problems[0].correct, true);
});

test("a lone tens word is graded after the short wait", async () => {
  let h;
  let expected;
  for (let seed = 1; seed < 200; seed++) {
    h = harness({ learner: { id: "l5", name: "Kabir", grade: 4, level: 1, tier: 2 }, seed });
    await startCall(h);
    await h.press("1");
    expected = h.answer();
    if (expected > 20 && expected % 10 !== 0) break;
  }
  h.said();
  await h.say("twenty");
  assert.equal(h.said(), "");
  await h.clock.advance(1_300);
  assert.match(h.said(), /Not quite|not yet/);
});

test("silence: nudge at 20 s, hint offer at 50 s, move on at 2 minutes", async () => {
  const h = harness({ learner: { id: "l6", name: "Ira", grade: 3, level: 1, tier: 0 }, seed: 4 });
  await startCall(h);
  await h.press("1");
  const q = h.said();
  const speech = 300 + q.length * 62;
  await h.clock.advance(speech + 20_000);
  assert.match(h.said(), /Take your time/);
  await h.clock.advance(30_000);
  assert.match(h.said(), /Would you like a hint\?/);
  await h.clock.advance(70_000);
  assert.match(h.said(), /Let's leave that one/);
  const rec = h.session.summary().problems[0];
  assert.equal(rec.timedOut, true);
  assert.equal(rec.correct, false);
});

test("keypad commands: star repeats, zero hints, hash alone pauses and one resumes", async () => {
  const h = harness({ learner: { id: "l7", name: "Dev", grade: 3, level: 1, tier: 0 }, seed: 6 });
  await startCall(h);
  await h.press("1");
  const q = h.session.current.problem.spoken;
  h.said();
  await h.press("*");
  assert.ok(h.said().includes(q));
  await h.press("0");
  assert.match(h.said(), /Try again/);
  await h.press("#");
  assert.match(h.said(), /I'll wait/);
  assert.equal(h.session.phase, "paused");
  await h.press("1");
  const back = h.said();
  assert.match(back, /Welcome back!/);
  assert.ok(back.includes(q));
  assert.equal(h.session.phase, "question");
});

test("spoken intents: don't know gives a hint, bathroom pauses, ready resumes", async () => {
  const h = harness({ learner: { id: "l8", name: "Noor", grade: 3, level: 1, tier: 0 }, seed: 8 });
  await startCall(h);
  await h.say("yes we're ready");
  h.said();
  await h.say("I don't know");
  assert.match(h.said(), /That's okay\. Here's a hint\./);
  await h.say("hold on she went to the bathroom");
  assert.equal(h.session.phase, "paused");
  await h.say("okay we're ready");
  assert.equal(h.session.phase, "question");
  await h.say("I like cats");
  assert.match(h.said(), /didn't (hear|catch) a number/);
});

test("declined, no answer, and paused too long all end politely", async () => {
  const a = harness();
  await startCall(a);
  await a.press("9");
  assert.match(a.said(), /call another time/);
  await a.clock.advance(30_000);
  assert.equal(a.frames.at(-1).type, "end");
  assert.equal(a.summary.endReason, "declined");

  const b = harness();
  await startCall(b);
  // the consent line takes about 13 s to say, then 12 s of waiting
  await b.clock.advance(20_000);
  assert.equal(b.said(), "");
  await b.clock.advance(8_000);
  assert.match(b.said(), /Are you there\?/);
  await b.clock.advance(40_000);
  assert.equal(b.frames.at(-1).type, "end");
  assert.equal(b.summary.endReason, "no-answer");

  const c = harness({ learner: { id: "l9", name: "Om", grade: 3, level: 1, tier: 0 } });
  await startCall(c);
  await c.press("1");
  await c.press("#");
  await c.clock.advance(200_000);
  assert.equal(c.summary.endReason, "paused-too-long");
});

test("hangup mid-problem: summary saved once, nothing sent afterwards", async () => {
  const h = harness();
  await startCall(h);
  await h.press("1");
  await h.say(`${h.answer() + 3}`);
  const before = h.frames.length;
  h.session.close("hangup");
  h.session.close("hangup");
  await h.say("42");
  await h.clock.advance(600_000);
  assert.equal(h.frames.length, before);
  assert.equal(h.summary.endReason, "hangup");
  assert.equal(h.summary.problems.length, 1);
});

test("time cap: wrap up, then a hard end", async () => {
  const h = harness({ learner: { id: "l10", name: "Tara", grade: 3, level: 1, tier: 0 }, opts: { maxCallMs: 200_000, wrapUpMs: 150_000 } });
  await startCall(h);
  await h.press("1");
  await h.clock.advance(60_000);
  // the next finished problem goes to the parent minute instead of a new problem
  await h.say(`${h.answer()}`);
  if (h.session.phase === "explain") await h.say("I counted on my fingers");
  assert.equal(h.session.phase, "parent");
  assert.match(h.said(), /That's all the time we have today/);
  await h.clock.advance(200_000);
  assert.equal(h.frames.at(-1).type, "end");
});

test("every frame is a valid ConversationRelay message", async () => {
  const h = harness();
  await startCall(h);
  await h.press("1");
  for (let i = 0; i < 12 && h.session.phase !== "parent"; i++) {
    if (h.session.phase === "explain") await h.say("I took them away and counted on my fingers");
    else await h.say(i % 3 ? `${h.answer()}` : "um");
  }
  await h.clock.advance(900_000);
  for (const f of h.frames) {
    assert.ok(["text", "end"].includes(f.type), JSON.stringify(f));
    if (f.type === "text") {
      assert.equal(typeof f.token, "string");
      assert.equal(typeof f.last, "boolean");
    }
  }
  assert.equal(h.frames.filter((f) => f.type === "end").length, 1);
});

test("model hint streams through the session and the template covers a failure", async () => {
  const deltas = ["You are close! ", "Count the things again slowly."];
  const llm = { enabled: true, async *stream() { for (const d of deltas) yield d; }, async json() { return { verdict: "credible" }; } };
  const h = harness({ learner: { id: "l11", name: "Sana", grade: 3, level: 1, tier: 0 }, seed: 12, tutor: createTutor({ llm }) });
  await startCall(h);
  await h.press("1");
  h.said();
  await h.say(`${h.answer() + 5}`);
  const hint = h.said();
  assert.match(hint, /You are close! Count the things again slowly\. Try again\./);
  const streamed = h.frames.filter((f) => f.type === "text");
  assert.equal(streamed.at(-1).last, true);
});
