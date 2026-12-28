// What did the caller mean, when they did not say a number? Fast keyword rules first;
// the model is only asked when no rule fits.

const RULES = [
  ["dontknow", /\b(don'?t know|dont know|dunno|no idea|not sure|i can'?t|too hard|no clue)\b/],
  ["hint", /\b(hint|help|clue)\b/],
  ["repeat", /\b(repeat|again|pardon|what was|say (that|it)|didn'?t hear|one more time|what)\b/],
  ["pause", /\b(wait|hold on|one (minute|moment|sec|second)|bathroom|toilet|be right back|brb)\b/],
  ["stop", /\b(stop|bye|goodbye|hang up|end the call|enough|finish)\b/],
];

const YES = /\b(ready|yes|yeah|yep|yup|ok|okay|start|go|sure|haan|ha)\b/;
const NO = /\b(no|nope|later|busy|not now|another time|bad time)\b/;

export function ruleIntent(transcript) {
  const text = String(transcript).toLowerCase();
  for (const [intent, re] of RULES) if (re.test(text)) return intent;
  return null;
}

// For yes/no moments (consent, resume). Returns "yes", "no" or null.
export function yesNo(transcript) {
  const text = String(transcript).toLowerCase();
  if (NO.test(text) && !/\bno problem\b/.test(text)) return "no";
  if (YES.test(text)) return "yes";
  return null;
}

export const MODEL_INTENTS = ["repeat", "hint", "dontknow", "pause", "stop", "offtopic"];
