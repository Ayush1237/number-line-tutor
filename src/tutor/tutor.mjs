// The tutor's language layer. The engine decides what is right, what level comes next and
// which slip a wrong answer shows; this layer only decides how to say it, and reads what
// the child meant. Every path falls back to a template when the model is off, slow or wrong.
import { hintFor } from "./templates.mjs";
import { createSentenceGate, cleanForSpeech, leaksNumber } from "./guard.mjs";
import { ruleIntent, MODEL_INTENTS } from "./intent.mjs";
import { LlmTimeout } from "./llm.mjs";
import { readNumbers } from "../engine/numbers.mjs";

const SLIP_NOTES = {
  borrow: "took the smaller digit from the larger in each column instead of borrowing a ten",
  "added-instead": "added when the story takes away",
  carry: "dropped the carried ten when the ones made ten or more",
  "carry-concat": "wrote each column total in full instead of carrying the ten",
  "subtracted-instead": "took away when the story puts things together",
  "one-group-off": "counted one group too many or too few",
  "remainder-too-big": "left over more than could still be shared",
  "wrong-operation": "did not share; used another operation",
  "share-off-by-one": "shared out one too many or too few each",
  "whole-number": "gave the whole number instead of the number of tens",
  "ones-not-tens": "gave the ones digit instead of the tens",
  reversed: "swapped the tens and ones digits",
  "off-by-one": "counted one too many or too few",
};

const HINT_SYSTEM = [
  "You are a warm maths tutor on a phone call with a child aged 7 to 10, who is on speakerphone with a parent.",
  "Reply with one or two very short spoken sentences, under 30 words in total.",
  "Use plain words. No symbols, lists, emoji or markdown.",
  "Never say the answer, and never say any number that is the answer.",
  "Base your reply on the teacher's hint, use the objects from the story, praise the effort, and end by asking them to try again.",
].join(" ");

const EXPLAIN_SYSTEM = [
  "You check whether a child's spoken explanation shows a real method for a maths problem they answered correctly.",
  'Reply with JSON only: {"verdict":"credible"} or {"verdict":"unclear"} or {"verdict":"not-credible"}.',
  "credible: describes any valid method (counting on or back, fingers or objects, tens and ones, a known fact, repeated adding, sharing out).",
  "not-credible: says someone told them, or that they guessed, or describes something unrelated.",
  "unclear: too short or garbled to tell. Speech-to-text errors are common; be fair to the child.",
].join(" ");

const INTENT_SYSTEM = [
  "A child in a phone maths lesson said something that is not a number.",
  `Classify it as one of: ${MODEL_INTENTS.join(", ")}.`,
  "If it is offtopic, add a friendly reply of one sentence, under 15 words, that gently steers back to the question.",
  'Reply with JSON only, like {"intent":"repeat"} or {"intent":"offtopic","reply":"..."}.',
].join(" ");

const OP_WORDS = {
  addition: /\b(add|added|adding|plus|count(ed)? on|more|together|altogether|carr(y|ied)|tens?|ones?)\b/,
  subtraction: /\b(take|took|away|minus|subtract|count(ed)? back|left|borrow(ed)?|less|tens?|ones?|gave)\b/,
  multiplication: /\b(times|groups?|lots? of|multipl\w*|added|adding|plus|skip|table|each)\b/,
  division: /\b(share|shared|sharing|divide|divided|each|groups?|times|left over|remainder|dealt|deal)\b/,
  placevalue: /\b(tens?|bundles?|groups?|ones?)\b/,
};
const METHOD_WORDS = /\b(fingers?|counted|count|stones?|sticks?|bundles?|in my head|i know|knew|table)\b/;
const NOT_OWN = /\b(told me|said it|someone|guess(ed)?|my (mum|mom|dad|mother|father|sister|brother|parent)s? (said|told|did))\b/;

// True when the explanation names one of the problem's numbers, said as digits or words.
function mentionsNumber(transcript, numbers) {
  const heard = readNumbers(transcript).numbers;
  return numbers.some((n) => heard.includes(n));
}

export function createTutor({ llm = null, onModel = () => {} } = {}) {
  const modelOn = Boolean(llm && llm.enabled);

  return {
    modelOn,

    // Sentences for a hint after a wrong answer (an async iterable for streaming).
    async *hint({ problem, partIndex, value, code, transcript, rng, signal }) {
      const template = hintFor(problem, partIndex, code, rng);
      if (!modelOn) {
        yield template;
        return;
      }
      const forbidden = problem.parts.map((p) => p.answer);
      const gate = createSentenceGate({ forbidden, maxSentences: 2, maxChars: 200 });
      const messages = [
        { role: "system", content: HINT_SYSTEM },
        {
          role: "user",
          content: JSON.stringify({
            story: problem.setup,
            question: problem.parts[partIndex].ask,
            childSaid: transcript || String(value),
            childNumber: value,
            likelySlip: code ? SLIP_NOTES[code] : "unknown",
            teacherHint: template,
          }),
        },
      ];
      const out = [];
      const started = Date.now();
      try {
        for await (const delta of llm.stream(messages, { signal, maxTokens: 90 })) {
          for (const s of gate.push(delta)) {
            out.push(s);
            yield s;
          }
        }
        for (const s of gate.flush()) {
          out.push(s);
          yield s;
        }
        onModel({ kind: "hint", ok: true, ms: Date.now() - started, dropped: gate.dropped });
      } catch (err) {
        if (signal?.aborted && !(err instanceof LlmTimeout)) return;
        onModel({ kind: "hint", ok: false, ms: Date.now() - started, error: err.message });
      }
      if (out.length === 0) {
        yield template;
      } else if (!/\btry\b/i.test(out[out.length - 1])) {
        yield "Try again.";
      }
    },

    // Instant decision from keywords: "credible", "not-credible", or null when unsure.
    quickExplanation(problem, transcript) {
      const text = String(transcript).toLowerCase();
      if (!text.trim()) return null;
      if (NOT_OWN.test(text)) return "not-credible";
      const opWords = OP_WORDS[problem.op] ?? /$^/;
      const numbers = [problem.a, problem.b, ...problem.parts.map((p) => p.answer)];
      if (opWords.test(text) && (mentionsNumber(text, numbers) || METHOD_WORDS.test(text))) return "credible";
      if (METHOD_WORDS.test(text) && mentionsNumber(text, numbers)) return "credible";
      return null;
    },

    async explanation({ problem, transcript, signal }) {
      const quick = this.quickExplanation(problem, transcript);
      if (quick) return quick;
      if (!modelOn || !String(transcript).trim()) return "unclear";
      const started = Date.now();
      try {
        const r = await llm.json(
          [
            { role: "system", content: EXPLAIN_SYSTEM },
            {
              role: "user",
              content: JSON.stringify({ problem: `${problem.setup} ${problem.parts.map((p) => p.ask).join(" ")}`, method: problem.method, explanation: transcript }),
            },
          ],
          { signal, timeoutMs: 1800, maxTokens: 30 },
        );
        onModel({ kind: "explain", ok: true, ms: Date.now() - started });
        return ["credible", "unclear", "not-credible"].includes(r.verdict) ? r.verdict : "unclear";
      } catch (err) {
        onModel({ kind: "explain", ok: false, ms: Date.now() - started, error: err.message });
        return "unclear";
      }
    },

    // { intent, reply? } for something that was not a number.
    async intent({ transcript, problem, signal }) {
      const rule = ruleIntent(transcript);
      if (rule) return { intent: rule };
      if (!modelOn) return { intent: "offtopic" };
      const started = Date.now();
      try {
        const r = await llm.json(
          [
            { role: "system", content: INTENT_SYSTEM },
            { role: "user", content: JSON.stringify({ question: problem ? problem.spoken : "", childSaid: transcript }) },
          ],
          { signal, timeoutMs: 1500, maxTokens: 50 },
        );
        onModel({ kind: "intent", ok: true, ms: Date.now() - started });
        const intent = MODEL_INTENTS.includes(r.intent) ? r.intent : "offtopic";
        let reply = null;
        if (intent === "offtopic" && typeof r.reply === "string") {
          const clean = cleanForSpeech(r.reply).slice(0, 120);
          const forbidden = problem ? problem.parts.map((p) => p.answer) : [];
          if (clean && !leaksNumber(clean, forbidden)) reply = clean;
        }
        return { intent, reply };
      } catch (err) {
        onModel({ kind: "intent", ok: false, ms: Date.now() - started, error: err.message });
        return { intent: "offtopic" };
      }
    },
  };
}
