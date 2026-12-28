// Keyless call simulator: a fake ConversationRelay client that plays a child on the phone.
//
//   node tools/sim.mjs                       one call per persona, transcript printed
//   node tools/sim.mjs --persona blurter     one persona
//   node tools/sim.mjs --calls 200 --quiet   soak test: many calls, summary only
//   node tools/sim.mjs --url ws://host/relay connect to a running server instead
//   node tools/sim.mjs --model               use the language model set in .env (LLM_*)
//
// It sends the same JSON messages Twilio sends (setup, prompt, dtmf, interrupt) and reads
// the text tokens back. The simulated child solves each problem from what it hears, like a
// caller would, so the server never tells it the answer.
import { WebSocket } from "ws";
import { createApp } from "../server/app.mjs";
import { readConfig, loadEnvFile } from "../src/config.mjs";
import { createLlm } from "../src/tutor/llm.mjs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createStore } from "../src/store.mjs";
import { computeSignature } from "../src/signature.mjs";

// ---- the simulated child's ears -----------------------------------------------------------
// Returns { answers: [part0, part1?], setupEnd } for the last problem in what was said.
export function solve(said) {
  const patterns = [
    [/You have (\d+) \w+\. You find (\d+) more\./g, (a, b) => [a + b]],
    [/There are (\d+) \w+ in one bag and (\d+) \w+ in another bag\./g, (a, b) => [a + b]],
    [/You have (\d+) \w+\. You give (\d+) of them to a friend\./g, (a, b) => [a - b]],
    [/There are (\d+) \w+ on the floor\. You pick up (\d+) of them\./g, (a, b) => [a - b]],
    [/There are (\d+) \w+\. Each one has (\d+) \w+\./g, (a, b) => [a * b]],
    [/You have (\d+) \w+\. You share them equally among (\d+) \w+\./g, (a, b) => [Math.floor(a / b), a % b]],
    [/You have (\d+) \w+\. You put them in groups of ten\./g, (a) => [Math.floor(a / 10)]],
  ];
  let best = null;
  for (const [re, fn] of patterns) {
    for (const m of said.matchAll(re)) {
      if (!best || m.index > best.index) {
        best = { index: m.index, answers: fn(Number(m[1]), Number(m[2])), setupEnd: m.index + m[0].length };
      }
    }
  }
  return best;
}

function kind(said) {
  if (/Press 1 to keep the same time/.test(said)) return "parent";
  if (/press 1 or say ready|Press 1 or say ready|Is .* with you\?|Are you there\?/.test(said)) return "consent";
  if (/How did you work it out\?|how you got that\?/.test(said)) return "explain";
  if (/type your answer on the keypad/.test(said)) return "confirm";
  if (/I'll wait/.test(said)) return "paused";
  if (/didn't (hear|catch) a number|Take your time|Would you like a hint\?/.test(said)) return "question";
  if (/\?\s*$/.test(said) || /Try again\.\s*$/.test(said) || /Count once more, slowly\.\s*$/.test(said)) return "question";
  return "other";
}

const WORDS = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve",
  "thirteen", "fourteen", "fifteen", "sixteen", "seventeen", "eighteen", "nineteen"];
const TENS = ["", "", "twenty", "thirty", "forty", "fifty", "sixty", "seventy", "eighty", "ninety"];
function words(n) {
  if (n < 20) return WORDS[n];
  if (n < 100) return TENS[Math.floor(n / 10)] + (n % 10 ? `-${WORDS[n % 10]}` : "");
  return String(n);
}

// ---- personas -------------------------------------------------------------------------------
// Each persona gets what the tutor just said and its memory, and returns actions to send.
const PERSONAS = {
  steady: {
    learner: "demo-asha",
    respond(said, mem) {
      const k = kind(said);
      if (k === "consent") return [{ say: "yes we're ready" }];
      if (k === "explain") return [{ say: "I counted them on my fingers and took away the tens first" }];
      if (k === "parent") return [{ dtmf: "1" }];
      if (k === "question") return [{ say: `it's ${words(mem.answer())}` }];
      return [];
    },
  },
  struggler: {
    learner: "demo-ravi",
    respond(said, mem) {
      const k = kind(said);
      if (k === "consent") return [{ dtmf: "1" }];
      if (k === "explain") return [{ say: "um I don't know, I just did it" }];
      if (k === "parent") return [{ say: "yes same time is fine" }];
      if (k === "question") {
        const key = mem.problemKey();
        mem.tries[key] = (mem.tries[key] ?? 0) + 1;
        if (mem.tries[key] === 1) return [{ say: `${mem.answer() + 1}` }];
        if (mem.tries[key] === 2 && mem.count++ % 3 === 0) return [{ say: "can I have a hint" }];
        return [{ say: `${mem.answer()}` }];
      }
      return [];
    },
  },
  blurter: {
    learner: "demo-mina",
    respond(said, mem) {
      const k = kind(said);
      if (k === "consent") return [{ say: "ready" }];
      if (k === "explain") return [{ say: "four groups of six is twenty four so I added the groups" }];
      if (k === "parent") return [{ dtmf: "2" }];
      if (k === "question") {
        const p = mem.lastProblem;
        const first = said.indexOf(p?.text ?? "\u0000");
        if (p && first >= 0 && !mem.blurted[p.text]) {
          mem.blurted[p.text] = true;
          // every other problem: cut in too early (before the numbers), else just after the setup
          const cut = mem.count++ % 2 === 0 ? first + 6 : first + p.setupLen + 4;
          return [{ interrupt: said.slice(0, cut) }, { say: `${mem.answer()}` }];
        }
        return [{ say: `${mem.answer()}` }];
      }
      return [];
    },
  },
  keypad: {
    learner: "demo-ravi",
    respond(said, mem) {
      const k = kind(said);
      if (k === "consent") return [{ dtmf: "1" }];
      if (k === "explain") return [{ dtmf: "#" }];
      if (k === "parent") return [{ dtmf: "1" }];
      if (k === "confirm") return [...String(mem.answer())].map((d) => ({ dtmf: d })).concat([{ dtmf: "#" }]);
      if (k === "question") {
        if (mem.count++ === 0) return [{ say: "um" }];
        if (mem.count === 3) return [{ dtmf: "*" }];
        return [...String(mem.answer())].map((d) => ({ dtmf: d })).concat([{ dtmf: "#" }]);
      }
      return [];
    },
  },
};

// ---- one simulated call ---------------------------------------------------------------------
export function simulateCall({ url, persona, callSid, learnerId = null, authToken = "", print = () => {}, timeoutMs = 60_000 }) {
  const p = PERSONAS[persona];
  return new Promise((resolve, reject) => {
    const headers = authToken ? { "x-twilio-signature": computeSignature(authToken, url) } : {};
    const ws = new WebSocket(url, { headers });
    const stats = { persona, callSid, turns: 0, latencies: [], frames: 0, bad: [], ended: null, transcript: [] };
    let buffer = "";
    let waitingSince = null;
    const mem = {
      tries: {},
      blurted: {},
      count: 0,
      lastProblem: null,
      partIndex: 0,
      answer() {
        return mem.lastProblem ? mem.lastProblem.answers[Math.min(mem.partIndex, mem.lastProblem.answers.length - 1)] : 0;
      },
      problemKey() {
        return `${mem.lastProblem?.text}#${mem.partIndex}`;
      },
    };
    const timer = setTimeout(() => {
      ws.terminate();
      reject(new Error(`${persona}: call did not finish in ${timeoutMs} ms`));
    }, timeoutMs);

    function sendJson(obj) {
      ws.send(JSON.stringify(obj));
    }

    function act(actions) {
      for (const a of actions) {
        if (a.interrupt !== undefined) {
          sendJson({ type: "interrupt", utteranceUntilInterrupt: a.interrupt, durationUntilInterruptMs: a.interrupt.length * 60 });
          print(`  (child cuts in after: "...${a.interrupt.slice(-30)}")`);
          stats.transcript.push({ who: "event", text: "interrupt" });
        } else if (a.say !== undefined) {
          print(`CHILD: ${a.say}`);
          stats.transcript.push({ who: "child", text: a.say });
          waitingSince = performance.now();
          sendJson({ type: "prompt", voicePrompt: a.say, lang: "en-US", last: true });
        } else if (a.dtmf !== undefined) {
          print(`CHILD: [presses ${a.dtmf}]`);
          stats.transcript.push({ who: "child", text: `[${a.dtmf}]` });
          waitingSince = performance.now();
          sendJson({ type: "dtmf", digit: a.dtmf });
        }
      }
    }

    ws.on("open", () => {
      sendJson({
        type: "setup",
        sessionId: `VX${callSid}`,
        accountSid: "ACsim",
        callSid,
        from: "+15550100",
        to: "+15550199",
        direction: "outbound-api",
        callStatus: "IN-PROGRESS",
        customParameters: { learnerId: learnerId ?? p.learner, direction: "outbound" },
      });
    });

    ws.on("message", (raw) => {
      stats.frames += 1;
      let f;
      try {
        f = JSON.parse(raw);
      } catch {
        stats.bad.push("not JSON");
        return;
      }
      if (f.type === "end") {
        stats.ended = JSON.parse(f.handoffData || "{}");
        print(`  [end: ${stats.ended.reason}] ${stats.ended.goodbye || ""}`);
        clearTimeout(timer);
        ws.close();
        return;
      }
      if (f.type !== "text" || typeof f.token !== "string" || typeof f.last !== "boolean") {
        stats.bad.push(JSON.stringify(f));
        return;
      }
      if (waitingSince !== null) {
        stats.latencies.push(performance.now() - waitingSince);
        waitingSince = null;
      }
      buffer += f.token;
      if (!f.last) return;
      const said = buffer.trim();
      buffer = "";
      if (!said) return;
      stats.turns += 1;
      print(`TUTOR: ${said}`);
      stats.transcript.push({ who: "tutor", text: said });
      const solved = solve(said);
      if (solved) {
        const text = said.slice(solved.index, solved.setupEnd);
        if (!mem.lastProblem || mem.lastProblem.text !== text || said.indexOf(text) >= 0) {
          if (!mem.lastProblem || mem.lastProblem.text !== text) mem.partIndex = 0;
          mem.lastProblem = { text, answers: solved.answers, setupLen: solved.setupEnd - solved.index };
        }
      }
      if (/left over\?\s*$/.test(said)) mem.partIndex = 1;
      setImmediate(() => act(p.respond(said, mem)));
    });

    ws.on("close", () => {
      clearTimeout(timer);
      resolve(stats);
    });
    ws.on("error", (err) => {
      clearTimeout(timer);
      reject(err);
    });
  });
}

function pct(list, q) {
  if (!list.length) return 0;
  const s = list.slice().sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.floor(q * s.length))];
}

// ---- command line ---------------------------------------------------------------------------
async function main() {
  const args = process.argv.slice(2);
  const opt = (name, fallback) => {
    const i = args.indexOf(`--${name}`);
    return i >= 0 ? args[i + 1] : fallback;
  };
  const quiet = args.includes("--quiet");
  const calls = Number(opt("calls", 0));
  const only = opt("persona", null);
  const names = only ? [only] : Object.keys(PERSONAS);
  if (only && !PERSONAS[only]) throw new Error(`unknown persona ${only}; try ${Object.keys(PERSONAS).join(", ")}`);

  let url = opt("url", null);
  let app = null;
  const sessions = new Map();
  if (!url) {
    const config = readConfig({ PUBLIC_BASE_URL: "", MAX_CALL_MINUTES: "12" });
    let llm = null;
    if (args.includes("--model")) {
      const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
      const env = { ...loadEnvFile(path.join(root, ".env")), ...process.env };
      llm = createLlm(readConfig(env).llm);
      if (!llm.enabled) throw new Error("--model needs LLM_BASE_URL, LLM_API_KEY and LLM_MODEL in .env");
      console.log(`model: ${env.LLM_MODEL}`);
    }
    app = createApp({ config, store: createStore(null), llm, log: { warn() {}, error: console.error } });
    app.bus.on("session", (s) => sessions.set(s.callSid, s));
    const port = await app.listen(0);
    url = `ws://localhost:${port}/relay`;
  }

  const plan = calls > 0 ? Array.from({ length: calls }, (_, i) => names[i % names.length]) : names;
  const results = [];
  const concurrency = calls > 0 ? 10 : 1;
  let next = 0;
  const started = performance.now();
  async function worker() {
    while (next < plan.length) {
      const i = next++;
      const persona = plan[i];
      const callSid = `CAsim${String(i).padStart(4, "0")}${persona}`;
      const print = quiet || calls > 0 ? () => {} : (line) => console.log(line);
      if (!quiet && calls === 0) console.log(`\n=== ${persona} (${PERSONAS[persona].learner}) ===`);
      try {
        results.push(await simulateCall({ url, persona, callSid, authToken: opt("token", ""), print }));
      } catch (err) {
        results.push({ persona, callSid, error: err.message, latencies: [], bad: [], turns: 0 });
      }
    }
  }
  await Promise.all(Array.from({ length: concurrency }, worker));
  await new Promise((r) => setTimeout(r, 50));

  console.log("\n=== summary ===");
  const all = results.flatMap((r) => r.latencies);
  for (const r of results.slice(0, calls > 0 ? 0 : results.length)) {
    const s = sessions.get(r.callSid);
    const extra = s ? `placed ${s.placedAt ?? "-"}, level ${s.levelBefore ?? "new"} -> ${s.levelAfter}, ${s.right}/${s.total} right, slips ${JSON.stringify(s.slips)}` : "";
    console.log(`${r.persona.padEnd(9)} ${r.error ? `ERROR ${r.error}` : `ended: ${r.ended?.reason}, ${r.turns} tutor turns, p50 ${pct(r.latencies, 0.5).toFixed(1)} ms`} ${extra}`);
  }
  const failed = results.filter((r) => r.error || !r.ended || r.bad.length);
  console.log(`calls: ${results.length}, completed: ${results.length - failed.length}, failed: ${failed.length}`);
  console.log(`server reply latency (local, no model): p50 ${pct(all, 0.5).toFixed(1)} ms, p95 ${pct(all, 0.95).toFixed(1)} ms, max ${Math.max(0, ...all).toFixed(1)} ms over ${all.length} turns`);
  console.log(`wall time: ${((performance.now() - started) / 1000).toFixed(1)} s`);
  for (const f of failed.slice(0, 5)) console.log(`  failed ${f.callSid}: ${f.error || (f.bad.length ? `bad frames ${f.bad[0]}` : "no end message")}`);
  if (app) await app.close();
  process.exitCode = failed.length ? 1 : 0;
}

if (import.meta.url === `file:///${process.argv[1].replace(/\\/g, "/")}` || process.argv[1]?.endsWith("sim.mjs")) {
  main().catch((err) => {
    console.error(err.message || err);
    process.exit(1);
  });
}
