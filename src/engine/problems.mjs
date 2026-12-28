// Story problems that use things found at home, so a child can count real objects.
// Every problem is built from a seeded generator and is fully deterministic.
//
// Shape:
//   { id, op, tier, a, b, setup, parts: [{ ask, answer }], spoken, answerableAt, equation, method }
// "answerableAt" is the character offset in "spoken" after which both numbers and the
// operation have been said, so an answer blurted out from there on is a fair answer.

const ITEMS = ["stones", "spoons", "pencils", "mangoes", "coins", "buttons", "marbles", "beads", "sticks", "bangles"];
const CONTAINERS = ["bags", "boxes", "plates", "baskets", "rows"];
const SHARE_WITH = ["friends", "children", "baskets", "plates"];

function pickItem(rng) {
  return rng.pick(ITEMS);
}

// Operand ranges per operation and difficulty step (tier).
function operands(op, tier, rng) {
  switch (op) {
    case "addition": {
      if (tier === 0) {
        const a = rng.int(2, 9);
        return { a, b: rng.int(1, 9) };
      }
      if (tier === 1) {
        // 2-digit + 1-digit without carrying
        const tens = rng.int(1, 8);
        const ones = rng.int(0, 7);
        const b = rng.int(1, 9 - ones);
        return { a: tens * 10 + ones, b };
      }
      // 2-digit + 2-digit with carrying, sum below 100
      for (;;) {
        const a = rng.int(15, 79);
        const b = rng.int(12, 89 - a + 10);
        if ((a % 10) + (b % 10) >= 10 && a + b < 100 && b >= 10) return { a, b };
      }
    }
    case "subtraction": {
      if (tier === 0) {
        const b = rng.int(1, 9);
        return { a: rng.int(b + 1, 18), b };
      }
      if (tier === 1) {
        // 2-digit minus 1- or 2-digit without borrowing
        for (;;) {
          const a = rng.int(25, 98);
          const b = rng.next() < 0.5 ? rng.int(1, a % 10 || 1) : rng.int(11, a - 10);
          if (b % 10 <= a % 10 && b < a) return { a, b };
        }
      }
      // 2-digit minus 2-digit with borrowing
      for (;;) {
        const a = rng.int(31, 95);
        const b = rng.int(12, a - 10);
        if (b % 10 > a % 10) return { a, b };
      }
    }
    case "multiplication": {
      if (tier === 0) return { a: rng.int(2, 10), b: rng.pick([2, 5, 10]) };
      if (tier === 1) return { a: rng.int(3, 9), b: rng.int(3, 9) };
      return { a: rng.int(2, 5), b: rng.int(12, 25) };
    }
    case "division": {
      if (tier === 0) {
        const b = rng.pick([2, 5, 10]);
        return { a: b * rng.int(2, 10), b };
      }
      if (tier === 1) {
        const b = rng.int(3, 9);
        return { a: b * rng.int(3, 9), b };
      }
      // 2-digit divided by 1-digit with a remainder, e.g. 68 / 5
      for (;;) {
        const b = rng.int(3, 7);
        const a = rng.int(20, 99);
        if (a % b !== 0 && Math.floor(a / b) >= 4) return { a, b };
      }
    }
    default:
      throw new Error(`unknown operation ${op}`);
  }
}

function build(op, tier, a, b, rng) {
  const item = pickItem(rng);
  switch (op) {
    case "addition": {
      const style = rng.int(0, 1);
      const setup =
        style === 0
          ? `You have ${a} ${item}. You find ${b} more.`
          : `There are ${a} ${item} in one bag and ${b} ${item} in another bag.`;
      const ask = style === 0 ? `How many ${item} do you have now?` : `How many ${item} are there altogether?`;
      return { setup, parts: [{ ask, answer: a + b }], equation: `${a} + ${b}`, method: `add ${a} and ${b}` };
    }
    case "subtraction": {
      const style = rng.int(0, 1);
      const setup =
        style === 0
          ? `You have ${a} ${item}. You give ${b} of them to a friend.`
          : `There are ${a} ${item} on the floor. You pick up ${b} of them.`;
      const ask = style === 0 ? `How many ${item} do you have left?` : `How many ${item} are still on the floor?`;
      return { setup, parts: [{ ask, answer: a - b }], equation: `${a} - ${b}`, method: `take ${b} away from ${a}` };
    }
    case "multiplication": {
      const box = rng.pick(CONTAINERS);
      const setup = `There are ${a} ${box}. Each one has ${b} ${item}.`;
      const ask = `How many ${item} are there in all?`;
      return { setup, parts: [{ ask, answer: a * b }], equation: `${a} x ${b}`, method: `${a} groups of ${b}` };
    }
    case "division": {
      const group = rng.pick(SHARE_WITH);
      const setup = `You have ${a} ${item}. You share them equally among ${b} ${group}.`;
      const each = Math.floor(a / b);
      const left = a % b;
      const parts = [{ ask: `How many ${item} does each one get?`, answer: each }];
      if (left !== 0) parts.push({ ask: `And how many ${item} are left over?`, answer: left });
      return { setup, parts, equation: `${a} / ${b}`, method: `share ${a} into ${b} equal groups` };
    }
    default:
      throw new Error(`unknown operation ${op}`);
  }
}

export function makeProblem({ op, tier = 0, rng }) {
  if (!rng) throw new Error("makeProblem needs a seeded rng");
  const t = Math.max(0, Math.min(2, tier));
  const { a, b } = operands(op, t, rng);
  const shape = build(op, t, a, b, rng);
  const spoken = `${shape.setup} ${shape.parts[0].ask}`;
  return {
    id: `${op}-${t}-${a}-${b}`,
    op,
    tier: t,
    a,
    b,
    setup: shape.setup,
    parts: shape.parts,
    spoken,
    answerableAt: shape.setup.length,
    equation: shape.equation,
    method: shape.method,
  };
}

// Placement items use the hardest step of each operation, like ASER's 2-digit items.
export function makePlacementProblem({ op, rng }) {
  return makeProblem({ op, tier: 2, rng });
}

// "77 grouped by place value: how many tens?" A quick check of place value.
export function makePlaceValueProblem({ rng }) {
  const n = rng.int(21, 98);
  const item = pickItem(rng);
  const setup = `You have ${n} ${item}. You put them in groups of ten.`;
  const ask = "How many full groups of ten can you make?";
  return {
    id: `placevalue-${n}`,
    op: "placevalue",
    tier: 0,
    a: n,
    b: 10,
    setup,
    parts: [{ ask, answer: Math.floor(n / 10) }],
    spoken: `${setup} ${ask}`,
    answerableAt: setup.length,
    equation: `tens in ${n}`,
    method: `count the tens in ${n}`,
  };
}
