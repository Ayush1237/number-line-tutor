// Name the likely slip behind a wrong answer, from the numbers alone.
// These are the classic arithmetic "bugs" teachers look for. The tutor turns the code
// into one short hint aimed at that slip.

function digits(n) {
  return String(n).split("").map(Number);
}

function reverseDigits(n) {
  return Number(String(n).split("").reverse().join(""));
}

// Subtract column by column, always taking the smaller digit from the larger one.
function smallerFromLarger(a, b) {
  const da = digits(a).reverse();
  const db = digits(b).reverse();
  let out = 0;
  for (let i = 0; i < da.length; i++) {
    out += Math.abs(da[i] - (db[i] ?? 0)) * 10 ** i;
  }
  return out;
}

// Add column by column but drop the carry.
function addNoCarry(a, b) {
  const da = digits(a).reverse();
  const db = digits(b).reverse();
  let out = 0;
  for (let i = 0; i < Math.max(da.length, db.length); i++) {
    out += (((da[i] ?? 0) + (db[i] ?? 0)) % 10) * 10 ** i;
  }
  return out;
}

// Add column by column and write each column sum in full, e.g. 38 + 47 -> "7" "15" -> 715.
function addConcat(a, b) {
  const da = digits(a).reverse();
  const db = digits(b).reverse();
  let text = "";
  for (let i = 0; i < Math.max(da.length, db.length); i++) {
    text = String((da[i] ?? 0) + (db[i] ?? 0)) + text;
  }
  return Number(text);
}

// problem: from problems.mjs; partIndex: which question; value: the child's number.
// Returns { code } or null when nothing specific fits.
export function diagnose(problem, partIndex, value) {
  if (!Number.isFinite(value)) return null;
  const { op, a, b } = problem;
  const answer = problem.parts[partIndex].answer;
  if (value === answer) return null;

  if (op === "subtraction") {
    if (value === smallerFromLarger(a, b) && (b % 10) > (a % 10)) return { code: "borrow" };
    if (value === a + b) return { code: "added-instead" };
  }
  if (op === "addition") {
    if ((a % 10) + (b % 10) >= 10) {
      if (value === addNoCarry(a, b)) return { code: "carry" };
      if (value === addConcat(a, b)) return { code: "carry-concat" };
    }
    if (value === Math.abs(a - b)) return { code: "subtracted-instead" };
  }
  if (op === "multiplication") {
    if (value === a + b) return { code: "added-instead" };
    if (value === answer - b || value === answer + b) return { code: "one-group-off" };
  }
  if (op === "division") {
    if (partIndex === 1 && value >= b) return { code: "remainder-too-big" };
    if (partIndex === 0 && (value === a - b || value === a * b)) return { code: "wrong-operation" };
    if (partIndex === 0 && Math.abs(value - answer) === 1) return { code: "share-off-by-one" };
  }
  if (op === "placevalue") {
    if (value === a) return { code: "whole-number" };
    if (value === a % 10) return { code: "ones-not-tens" };
  }
  if (answer >= 10 && value === reverseDigits(answer) && value !== answer) return { code: "reversed" };
  if (Math.abs(value - answer) === 1) return { code: "off-by-one" };
  return null;
}
