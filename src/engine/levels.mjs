// Learning levels follow the phone-adapted ASER ladder used in the Botswana phone trial:
// 0 = no operation yet, 1 = addition, 2 = subtraction, 3 = multiplication, 4 = division.
// A child at level L practises the next operation (level 4 keeps practising division).

export const LEVELS = [
  { level: 0, name: "Beginner", canDo: "not yet adding two numbers" },
  { level: 1, name: "Addition", canDo: "2-digit addition" },
  { level: 2, name: "Subtraction", canDo: "2-digit subtraction with borrowing" },
  { level: 3, name: "Multiplication", canDo: "multiplication" },
  { level: 4, name: "Division", canDo: "division with a remainder" },
];

export const OP_FOR_LEVEL = { 1: "addition", 2: "subtraction", 3: "multiplication", 4: "division" };
export const TIERS = 3; // difficulty steps inside one operation: 0, 1, 2

export function levelName(level) {
  return LEVELS[level]?.name ?? "Unknown";
}

// The operation a child at this level should practise.
export function practiceOp(level) {
  if (level >= 4) return "division";
  return OP_FOR_LEVEL[level + 1];
}

// The level a child reaches by mastering an operation.
export function levelForOp(op) {
  const entry = Object.entries(OP_FOR_LEVEL).find(([, name]) => name === op);
  return entry ? Number(entry[0]) : 0;
}

// Placement: an adaptive walk like the ASER test. Start in the middle (subtraction),
// go up on success and down on failure. Each probe passes on a first correct answer,
// or on 2 of 3 when the first answer was wrong; it fails on 2 wrong answers.
// "Correct" means correct and explained, decided by the caller.
export function createPlacement() {
  const tries = {};
  let probe = 2;
  let result = null;
  const history = [];

  function verdict(level) {
    const t = tries[level];
    if (!t) return null;
    if (t.asked === 1 && t.right === 1) return "pass";
    if (t.right >= 2) return "pass";
    if (t.asked - t.right >= 2) return "fail";
    return null;
  }

  function move(level, passed) {
    if (level === 2) {
      if (passed) return { next: 4 };
      return { next: 1 };
    }
    if (level === 4) return passed ? { result: 4 } : { next: 3 };
    if (level === 3) return passed ? { result: 3 } : { result: 2 };
    if (level === 1) return passed ? { result: 1 } : { result: 0 };
    throw new Error(`unexpected probe level ${level}`);
  }

  return {
    // The next probe to ask: { level, op, attempt }, or null when placement is finished.
    next() {
      if (result !== null) return null;
      const attempt = (tries[probe]?.asked ?? 0) + 1;
      return { level: probe, op: OP_FOR_LEVEL[probe], attempt };
    },
    record(correct) {
      if (result !== null) throw new Error("placement already finished");
      const t = (tries[probe] ??= { asked: 0, right: 0 });
      t.asked += 1;
      if (correct) t.right += 1;
      history.push({ level: probe, correct: Boolean(correct) });
      const v = verdict(probe);
      if (v) {
        const step = move(probe, v === "pass");
        if ("result" in step) result = step.result;
        else probe = step.next;
      }
      return result;
    },
    get done() {
      return result !== null;
    },
    get result() {
      return result;
    },
    get history() {
      return history.slice();
    },
  };
}

// Practice: move up a difficulty step after 3 correct of the last 4 at this step,
// and finish the operation (level up) after doing that on the top step.
// Two misses in a row step down, never below step 0.
export function createMastery({ level, tier = 0 }) {
  let lvl = level;
  let step = Math.max(0, Math.min(TIERS - 1, tier));
  let recent = [];
  let wrongStreak = 0;

  return {
    get level() {
      return lvl;
    },
    get tier() {
      return step;
    },
    get op() {
      return practiceOp(lvl);
    },
    // Returns "tier-up", "level-up", "tier-down" or null.
    record(correct) {
      recent.push(Boolean(correct));
      if (recent.length > 4) recent.shift();
      wrongStreak = correct ? 0 : wrongStreak + 1;

      const rightCount = recent.filter(Boolean).length;
      if (rightCount >= 3) {
        recent = [];
        if (step < TIERS - 1) {
          step += 1;
          return "tier-up";
        }
        if (lvl < 4) {
          lvl += 1;
          step = 0;
          return "level-up";
        }
        return null; // already at the top: keep practising
      }
      if (wrongStreak >= 2 && step > 0) {
        step -= 1;
        wrongStreak = 0;
        recent = [];
        return "tier-down";
      }
      return null;
    },
  };
}
