// Everything the tutor can say without a language model. Every turn has a template, so a
// slow or missing model never leaves a child waiting. Short sentences, plain words, praise
// for effort. "{name}" style slots are filled from vars; a missing slot is an error.

const T = {
  "welcome.outbound": ["Hello! This is Number Line, the automated maths tutor, calling for {name}'s weekly maths practice."],
  "welcome.inbound": ["Welcome to Number Line, the maths tutor you can call."],

  "consent.outbound": [
    "Is {name} with you? Please put the phone on speaker so you can both hear me. When {name} is ready, press 1 or say ready. If now is not a good time, press 9.",
  ],
  "consent.inbound": [
    "This is the demo line. You will play {name}, a student in grade {grade}. Answer out loud, or type the number on the keypad and press the hash key. Press 1 or say ready to start.",
  ],
  "consent.reask": ["Are you there? Press 1 or say ready when {name} can hear me."],
  "consent.later": ["No problem. We'll call another time. Goodbye!"],
  "consent.gone": ["I'll try again another time. Goodbye!"],

  "intro.first": [
    "Hi {name}! I'll ask you some number questions. You can say the answer, or type it on the keypad and press the hash key. Press star to hear a question again, or zero for a hint.",
  ],
  "intro.returning": ["Hi {name}, welcome back! Let's start with one from last time."],
  "placement.intro": ["First, a few questions so I know where to start. Some might be hard. That's fine, just try your best."],
  "practice.intro": ["Now let's practise {opName}."],
  "practice.levelup": ["You've got the hang of {doneName}! Let's try {opName} now."],
  "practice.tierup": ["You're doing great. Let's make it a little harder."],
  "practice.tierdown": ["Let's do an easier one."],

  "question.next": ["Here's the next one.", "Next question.", "Ready? Here we go.", "Listen carefully."],

  "correct.plain": ["Yes, {value} is right!", "That's right, {value}!", "Correct, {value}. Well done!"],
  "correct.effort": ["You kept trying and you got it. {value} is right!", "Yes! {value}. Sticking with it really worked."],
  "correct.early": ["Quick thinking! {value} is right."],
  "correct.part": ["Yes, {value}!"],

  "explain.ask": ["How did you work it out?", "Can you tell me how you got that?"],
  "explain.good": ["Good thinking.", "Nice, that's a good way to do it."],
  "explain.ok": ["Okay, thank you."],

  "wrong.prefix": ["Not quite.", "Good try, but not yet.", "Hmm, not yet."],
  "wrong.reveal": ["Good try. {working}", "That was a hard one. {working}"],
  "placement.next": ["Okay, thank you.", "Thanks for trying that one."],

  "hint.borrow": [
    "Look at the ones first. You can't take {bOnes} from {aOnes}, so open one bundle of ten. Now you have {aOnesPlusTen} loose ones. Try again.",
  ],
  "hint.added-instead": ["Careful. Are we getting more, or fewer? Try again."],
  "hint.carry": ["The ones make ten or more, so tie ten of them into a new bundle and add it to the tens. Try again."],
  "hint.carry-concat": ["The ones make ten or more, so tie ten of them into a new bundle and add it to the tens. Try again."],
  "hint.subtracted-instead": ["We are putting them together, so we should get more. Try again."],
  "hint.one-group-off": ["Count the groups carefully. There are {a} groups of {b}. Try again."],
  "hint.remainder-too-big": ["What's left over must be smaller than {b}, or we could share some more. Try again."],
  "hint.wrong-operation": ["We are sharing {a} into {b} equal groups. How many go in each group? Try again."],
  "hint.share-off-by-one": ["Very close! Check it: do {b} groups of your number get as close to {a} as you can? Try again."],
  "hint.whole-number": ["{a} is the whole number. How many bundles of ten can you make from it? Try again."],
  "hint.ones-not-tens": ["That's the loose ones. How many full bundles of ten? Try again."],
  "hint.reversed": ["You have the right digits, but in the wrong places. Which one is the tens? Try again."],
  "hint.off-by-one": ["Very close! Count once more, slowly."],
  "hint.addition": ["Start at {a} and count on {b} more. Try again.", "Add the tens first, then add the ones. Try again."],
  "hint.subtraction": ["Start at {a} and count back {b}. Try again.", "Take away the tens first, then the ones. Try again."],
  "hint.multiplication": ["That's {a} groups of {b}. Add {b}, {a} times. Try again."],
  "hint.division": ["Share them out one by one into {b} groups, like dealing cards. Try again."],
  "hint.placevalue": ["Each bundle has ten. How many bundles fit in {a}? Try again."],

  "working.addition": ["{a} and {b} make {answer}."],
  "working.subtraction": ["{a} take away {b} leaves {answer}."],
  "working.multiplication": ["{a} groups of {b} make {answer}."],
  "working.division": ["{a} shared into {b} groups gives {answer} each{leftText}."],
  "working.placevalue": ["{a} has {answer} bundles of ten."],

  "dontknow": ["That's okay. Here's a hint."],
  "nonumber": [
    "I didn't hear a number. You can say it again, or type it on the keypad and press hash.",
    "Sorry, I didn't catch a number. Say it again, or type it and press hash.",
  ],
  "confirm.sound-alike": ["I want to be sure I heard that right. Please type your answer on the keypad, then press hash."],
  "confirm.digits": ["I want to be sure I heard that right. Please type your answer on the keypad, then press hash."],
  "wait.more": ["Wait, there's more! Listen to the whole question."],
  "repeat": ["Okay, again."],
  "resay": ["Sorry, let me say that again."],

  "think.nudge": ["Take your time.", "Take your time. You can use your fingers, or real things around you."],
  "think.offer": ["Would you like a hint? Press zero, or say hint."],
  "think.timeout": ["Let's leave that one and try another."],

  "pause.wait": ["Okay, I'll wait. Press 1 or say ready when you're back."],
  "pause.back": ["Welcome back!"],
  "offtopic": ["Let's get back to our numbers.", "That's interesting! Now, back to our question."],

  "parent.intro": ["Well done today, {name}! Grown-ups, here's a quick update."],
  "parent.summary": ["{name} solved {right} of {total} problems today, {firstTry} on the first try, practising {opName}."],
  "parent.level": ["{name} can now do {canDo}."],
  "parent.level0": ["{name} is starting with adding. Counting real things together at home helps a lot."],
  "parent.problem": ["Here's one to try together this week. {problem}"],
  "parent.schedule": ["Press 1 to keep the same time next week, or press 2 if you need a different time."],
  "parent.same": ["Great, we'll call at the same time next week."],
  "parent.change": ["Okay. Your teacher will contact you to choose a new time."],

  "bye": ["Goodbye, {name}! Keep counting!"],
  "time.up": ["That's all the time we have today. Great work!"],
  "error": ["Sorry, something went wrong on my side. Let's try that again."],
};

export const OP_NAMES = {
  addition: "adding",
  subtraction: "taking away",
  multiplication: "groups of",
  division: "sharing",
  placevalue: "bundles of ten",
};

export function hasTemplate(key) {
  return Object.hasOwn(T, key);
}

export function templateKeys() {
  return Object.keys(T);
}

export function fill(text, vars = {}) {
  return text.replace(/\{(\w+)\}/g, (_, name) => {
    if (vars[name] === undefined || vars[name] === null) throw new Error(`missing slot {${name}}`);
    return String(vars[name]);
  });
}

// Pick a variant (seeded when rng is given) and fill its slots.
export function phrase(key, vars = {}, rng = null) {
  const variants = T[key];
  if (!variants) throw new Error(`no template ${key}`);
  const text = rng ? rng.pick(variants) : variants[0];
  return fill(text, vars);
}

// Slots that hints and worked answers need, worked out from a problem.
export function problemVars(problem, partIndex = 0) {
  const answer = problem.parts[partIndex].answer;
  const left = problem.op === "division" && problem.parts.length > 1 ? problem.parts[1].answer : 0;
  return {
    a: problem.a,
    b: problem.b,
    answer: partIndex === 1 ? answer : problem.parts[0].answer,
    aOnes: problem.a % 10,
    bOnes: problem.b % 10,
    aOnesPlusTen: (problem.a % 10) + 10,
    leftText: left ? `, with ${left} left over` : "",
  };
}

export function hintFor(problem, partIndex, code, rng = null) {
  const key = code && hasTemplate(`hint.${code}`) ? `hint.${code}` : `hint.${problem.op}`;
  return phrase(key, problemVars(problem, partIndex), rng);
}

export function workingFor(problem, partIndex = 0) {
  const vars = problemVars(problem, 0);
  if (problem.op === "division" && partIndex === 1) {
    return `${problem.a} shared into ${problem.b} groups gives ${problem.parts[0].answer} each, with ${problem.parts[1].answer} left over.`;
  }
  return phrase(`working.${problem.op}`, vars);
}
