import { test } from "node:test";
import assert from "node:assert/strict";
import { gradeSpoken, gradeKeypad, mightContinue, createKeypad } from "../src/engine/answers.mjs";
import { diagnose } from "../src/engine/misconceptions.mjs";
import { makeProblem, makePlaceValueProblem } from "../src/engine/problems.mjs";
import { makeRng } from "../src/engine/rng.mjs";

const prob = (op, a, b, parts) => ({ op, a, b, parts });

test("gradeSpoken: correct, wrong and no number", () => {
  assert.equal(gradeSpoken("it's thirty five", 35).verdict, "correct");
  assert.equal(gradeSpoken("35", 35).verdict, "correct");
  assert.equal(gradeSpoken("forty five", 35).verdict, "wrong");
  assert.equal(gradeSpoken("forty five", 35).value, 45);
  assert.equal(gradeSpoken("um I don't know", 35).verdict, "none");
  assert.equal(gradeSpoken("fourteen no fifteen", 15).verdict, "correct");
});

test("gradeSpoken: sound-alike numbers and single digits ask for the keypad", () => {
  const r = gradeSpoken("forty", 14);
  assert.equal(r.verdict, "confirm");
  assert.equal(r.reason, "sound-alike");
  const d = gradeSpoken("two three", 23);
  assert.equal(d.verdict, "confirm");
  assert.equal(d.reason, "digits");
  // a plain wrong answer that is not a sound-alike stays wrong
  assert.equal(gradeSpoken("forty", 41).verdict, "wrong");
});

test("mightContinue waits only after a tens word that is not the answer", () => {
  assert.equal(mightContinue("twenty", 23), true);
  assert.equal(mightContinue("twenty", 20), false);
  assert.equal(mightContinue("twenty three", 23), false);
  assert.equal(mightContinue("twenty", 7), false);
});

test("gradeKeypad", () => {
  assert.deepEqual(gradeKeypad("35", 35), { verdict: "correct", value: 35 });
  assert.deepEqual(gradeKeypad("36", 35), { verdict: "wrong", value: 36 });
  assert.deepEqual(gradeKeypad("", 35), { verdict: "none", value: null });
});

test("createKeypad: digits, submit, and commands only on an empty buffer", () => {
  const k = createKeypad();
  assert.deepEqual(k.press("*"), { action: "repeat" });
  assert.deepEqual(k.press("0"), { action: "hint" });
  assert.deepEqual(k.press("#"), { action: "pause" });
  // 9 starts an answer like 96, it is not a command
  assert.deepEqual(k.press("9"), { action: "digit", digits: "9" });
  assert.deepEqual(k.press("6"), { action: "digit", digits: "96" });
  assert.deepEqual(k.press("#"), { action: "submit", digits: "96" });
  assert.deepEqual(k.press("3"), { action: "digit", digits: "3" });
  assert.deepEqual(k.press("0"), { action: "digit", digits: "30" });
  assert.deepEqual(k.press("9"), { action: "digit", digits: "309" });
  assert.deepEqual(k.press("*"), { action: "clear" });
  assert.equal(k.pending, "");
  k.press("4");
  k.press("2");
  assert.deepEqual(k.press("#"), { action: "submit", digits: "42" });
  assert.equal(k.pending, "");
});

test("diagnose: classic slips", () => {
  const sub = prob("subtraction", 52, 17, [{ answer: 35 }]);
  assert.equal(diagnose(sub, 0, 45).code, "borrow");
  assert.equal(diagnose(sub, 0, 69).code, "added-instead");
  assert.equal(diagnose(sub, 0, 36).code, "off-by-one");
  assert.equal(diagnose(sub, 0, 53).code, "reversed");
  assert.equal(diagnose(sub, 0, 35), null);

  const add = prob("addition", 38, 47, [{ answer: 85 }]);
  assert.equal(diagnose(add, 0, 75).code, "carry");
  assert.equal(diagnose(add, 0, 715).code, "carry-concat");
  assert.equal(diagnose(add, 0, 9).code, "subtracted-instead");

  const mul = prob("multiplication", 4, 6, [{ answer: 24 }]);
  assert.equal(diagnose(mul, 0, 10).code, "added-instead");
  assert.equal(diagnose(mul, 0, 18).code, "one-group-off");
  assert.equal(diagnose(mul, 0, 30).code, "one-group-off");

  const div = prob("division", 68, 5, [{ answer: 13 }, { answer: 3 }]);
  assert.equal(diagnose(div, 1, 7).code, "remainder-too-big");
  assert.equal(diagnose(div, 0, 63).code, "wrong-operation");
  assert.equal(diagnose(div, 0, 12).code, "share-off-by-one");

  const pv = prob("placevalue", 77, 10, [{ answer: 7 }]);
  assert.equal(diagnose(pv, 0, 77).code, "whole-number");
  assert.equal(diagnose(pv, 0, 70), null);
  assert.equal(diagnose(pv, 0, NaN), null);
});

test("diagnose never throws on generated problems", () => {
  const rng = makeRng(7);
  for (const op of ["addition", "subtraction", "multiplication", "division"]) {
    for (let tier = 0; tier < 3; tier++) {
      for (let i = 0; i < 40; i++) {
        const p = makeProblem({ op, tier, rng });
        p.parts.forEach((part, idx) => {
          for (const v of [0, part.answer + 1, part.answer - 1, part.answer * 10, 999]) diagnose(p, idx, v);
        });
      }
    }
  }
  const pv = makePlaceValueProblem({ rng });
  assert.equal(diagnose(pv, 0, pv.a).code, "whole-number");
});
