import { test } from "node:test";
import assert from "node:assert/strict";
import { makeRng, hashSeed } from "../src/engine/rng.mjs";
import { createPlacement, createMastery, practiceOp, levelForOp, levelName } from "../src/engine/levels.mjs";
import { makeProblem, makePlacementProblem, makePlaceValueProblem } from "../src/engine/problems.mjs";

test("rng is deterministic and in range", () => {
  const a = makeRng(42);
  const b = makeRng(42);
  for (let i = 0; i < 100; i++) {
    const x = a.int(3, 9);
    assert.equal(x, b.int(3, 9));
    assert.ok(x >= 3 && x <= 9);
  }
  assert.equal(hashSeed("demo-sam"), hashSeed("demo-sam"));
  assert.notEqual(hashSeed("demo-sam"), hashSeed("demo-asha"));
});

// Walk placement with a child who can do every operation up to `canDo`.
function place(canDo, flakyFirst = false) {
  const p = createPlacement();
  let step;
  let first = true;
  while ((step = p.next())) {
    let correct = step.level <= canDo;
    if (flakyFirst && first) correct = !correct;
    first = false;
    p.record(correct);
  }
  return p;
}

test("placement finds each level", () => {
  for (const canDo of [0, 1, 2, 3, 4]) {
    assert.equal(place(canDo).result, canDo, `child who can do level ${canDo}`);
  }
});

test("placement starts at subtraction and needs 2 of 3 after a first miss", () => {
  const p = createPlacement();
  assert.deepEqual(p.next(), { level: 2, op: "subtraction", attempt: 1 });
  p.record(false);
  assert.deepEqual(p.next(), { level: 2, op: "subtraction", attempt: 2 });
  p.record(true);
  assert.deepEqual(p.next(), { level: 2, op: "subtraction", attempt: 3 });
  p.record(true);
  assert.equal(p.next().level, 4);
  // One slip on the first subtraction item does not hide a level-4 child.
  assert.equal(place(4, true).result, 4);
});

test("placement asks at most 9 items", () => {
  for (let canDo = 0; canDo <= 4; canDo++) {
    for (const flaky of [false, true]) {
      assert.ok(place(canDo, flaky).history.length <= 9);
    }
  }
});

test("mastery moves up, finishes an operation, and steps down", () => {
  const m = createMastery({ level: 1 });
  assert.equal(m.op, "subtraction");
  assert.equal(m.record(true), null);
  assert.equal(m.record(true), null);
  assert.equal(m.record(true), "tier-up");
  assert.equal(m.tier, 1);
  m.record(true);
  m.record(false);
  m.record(true);
  assert.equal(m.record(true), "tier-up");
  assert.equal(m.tier, 2);
  for (let i = 0; i < 2; i++) m.record(true);
  assert.equal(m.record(true), "level-up");
  assert.equal(m.level, 2);
  assert.equal(m.op, "multiplication");
  assert.equal(m.tier, 0);

  const d = createMastery({ level: 2, tier: 2 });
  d.record(false);
  assert.equal(d.record(false), "tier-down");
  assert.equal(d.tier, 1);
  const floor = createMastery({ level: 0 });
  floor.record(false);
  assert.equal(floor.record(false), null);
  assert.equal(floor.tier, 0);
});

test("level helpers", () => {
  assert.equal(practiceOp(0), "addition");
  assert.equal(practiceOp(3), "division");
  assert.equal(practiceOp(4), "division");
  assert.equal(levelForOp("multiplication"), 3);
  assert.equal(levelName(2), "Subtraction");
});

const OPS = ["addition", "subtraction", "multiplication", "division"];

test("problems are deterministic per seed", () => {
  for (const op of OPS) {
    for (let tier = 0; tier < 3; tier++) {
      const p1 = makeProblem({ op, tier, rng: makeRng(7) });
      const p2 = makeProblem({ op, tier, rng: makeRng(7) });
      assert.deepEqual(p1, p2);
    }
  }
});

test("problems stay inside their difficulty step across many seeds", () => {
  for (let seed = 1; seed <= 400; seed++) {
    const rng = makeRng(seed);
    const add0 = makeProblem({ op: "addition", tier: 0, rng });
    assert.ok(add0.a <= 9 && add0.b <= 9);
    const add1 = makeProblem({ op: "addition", tier: 1, rng });
    assert.ok(add1.a >= 10 && add1.b <= 9 && (add1.a % 10) + add1.b < 10, add1.id);
    const add2 = makeProblem({ op: "addition", tier: 2, rng });
    assert.ok(add2.b >= 10 && (add2.a % 10) + (add2.b % 10) >= 10 && add2.a + add2.b < 100, add2.id);

    const sub1 = makeProblem({ op: "subtraction", tier: 1, rng });
    assert.ok(sub1.b % 10 <= sub1.a % 10 && sub1.b < sub1.a, sub1.id);
    const sub2 = makeProblem({ op: "subtraction", tier: 2, rng });
    assert.ok(sub2.b % 10 > sub2.a % 10 && sub2.b >= 10 && sub2.parts[0].answer > 0, sub2.id);

    const div1 = makeProblem({ op: "division", tier: 1, rng });
    assert.equal(div1.a % div1.b, 0);
    assert.equal(div1.parts.length, 1);
    const div2 = makeProblem({ op: "division", tier: 2, rng });
    assert.notEqual(div2.a % div2.b, 0);
    assert.equal(div2.parts.length, 2);
    assert.equal(div2.parts[0].answer * div2.b + div2.parts[1].answer, div2.a);

    const mul2 = makeProblem({ op: "multiplication", tier: 2, rng });
    assert.equal(mul2.parts[0].answer, mul2.a * mul2.b);
  }
});

test("answerableAt points at the end of the setup, before the question", () => {
  const p = makeProblem({ op: "subtraction", tier: 2, rng: makeRng(3) });
  const before = p.spoken.slice(0, p.answerableAt);
  assert.ok(before.includes(String(p.a)) && before.includes(String(p.b)));
  assert.ok(p.spoken.slice(p.answerableAt).trim().startsWith("How many"));
});

test("placement and place-value problems", () => {
  const p = makePlacementProblem({ op: "division", rng: makeRng(11) });
  assert.equal(p.tier, 2);
  const pv = makePlaceValueProblem({ rng: makeRng(5) });
  assert.equal(pv.parts[0].answer, Math.floor(pv.a / 10));
  assert.ok(pv.spoken.endsWith("How many full groups of ten can you make?"));
});
