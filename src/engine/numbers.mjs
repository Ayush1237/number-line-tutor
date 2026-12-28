// Read numbers out of a speech-to-text transcript.
// Handles digits ("23"), words ("twenty-three", "a hundred and five"), several numbers
// ("twelve and two"), and self-corrections ("fourteen, no, fifteen").

const UNITS = {
  zero: 0, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9,
  ten: 10, eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16,
  seventeen: 17, eighteen: 18, nineteen: 19,
};
const TENS = { twenty: 20, thirty: 30, forty: 40, fourty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90 };

// Words a child uses to take back what they just said.
const CORRECTION_WORDS = new Set(["no", "nope", "sorry", "wait", "actually", "oops", "mean", "not"]);

// Numbers that speech-to-text often confuses on a phone line.
const SOUND_ALIKE = new Map([
  [13, 30], [14, 40], [15, 50], [16, 60], [17, 70], [18, 80], [19, 90],
  [30, 13], [40, 14], [50, 15], [60, 16], [70, 17], [80, 18], [90, 19],
]);

export function soundAlikePartner(n) {
  return SOUND_ALIKE.has(n) ? SOUND_ALIKE.get(n) : null;
}

function tokenize(transcript) {
  return String(transcript)
    .toLowerCase()
    .replace(/(\d),(\d{3})/g, "$1$2")
    .replace(/[-–—]/g, " ")
    .split(/[^a-z0-9]+/)
    .filter(Boolean);
}

// Returns { numbers, final, corrected, multiple } where:
//   numbers   every number heard, in order
//   final     the number to treat as the answer (the last one, or the last after a correction)
//   corrected true when a correction word came before the final number
//   multiple  true when more than one number was heard
export function readNumbers(transcript) {
  const tokens = tokenize(transcript);
  const numbers = [];
  const positions = []; // token index where each number ended
  let total = 0;
  let current = 0;
  let active = false;
  let last = null; // "unit" | "teen" | "tens" | "hundred" | "thousand" | "and"

  const flush = (endIndex) => {
    if (active) {
      numbers.push(total + current);
      positions.push(endIndex);
    }
    total = 0;
    current = 0;
    active = false;
    last = null;
  };

  for (let i = 0; i < tokens.length; i++) {
    const tok = tokens[i];
    const nextTok = tokens[i + 1];

    if (/^\d+$/.test(tok)) {
      flush(i - 1);
      numbers.push(Number(tok));
      positions.push(i);
      continue;
    }
    if (tok === "a" && (nextTok === "hundred" || nextTok === "thousand")) {
      flush(i - 1);
      current = 1;
      active = true;
      last = "unit";
      continue;
    }
    if (tok in UNITS) {
      const v = UNITS[tok];
      const kind = v < 10 ? "unit" : "teen";
      if (!active) {
        current = v;
        active = true;
      } else if (last === "tens" && v > 0 && v < 10) {
        current += v;
      } else if (last === "hundred" || last === "thousand" || last === "and") {
        current += v;
      } else {
        flush(i - 1);
        current = v;
        active = true;
      }
      last = kind;
      continue;
    }
    if (tok in TENS) {
      const v = TENS[tok];
      if (!active) {
        current = v;
        active = true;
      } else if (last === "hundred" || last === "thousand" || last === "and") {
        current += v;
      } else {
        flush(i - 1);
        current = v;
        active = true;
      }
      last = "tens";
      continue;
    }
    if (tok === "hundred") {
      if (!active) {
        current = 100;
        active = true;
      } else if (last === "hundred") {
        flush(i - 1);
        current = 100;
        active = true;
      } else {
        current = (current || 1) * 100;
      }
      last = "hundred";
      continue;
    }
    if (tok === "thousand") {
      if (!active) {
        active = true;
        current = 1;
      }
      total += (current || 1) * 1000;
      current = 0;
      last = "thousand";
      continue;
    }
    if (tok === "and" && active && (last === "hundred" || last === "thousand")) {
      last = "and";
      continue;
    }
    flush(i - 1);
  }
  flush(tokens.length - 1);

  let final = numbers.length ? numbers[numbers.length - 1] : null;
  let corrected = false;
  if (numbers.length > 1) {
    // Find the last correction word that sits before the final number.
    let correctionAt = -1;
    for (let i = 0; i < tokens.length; i++) {
      if (CORRECTION_WORDS.has(tokens[i]) || (tokens[i] === "i" && tokens[i + 1] === "mean")) correctionAt = i;
    }
    const lastPos = positions[positions.length - 1];
    if (correctionAt >= 0 && correctionAt < lastPos && positions.some((p) => p < correctionAt)) {
      corrected = true;
      final = numbers[numbers.length - 1];
    }
  }
  return { numbers, final, corrected, multiple: numbers.length > 1 };
}

// Digits typed on the keypad, e.g. "35" from "3","5","#". Returns a number or null.
export function readKeypad(digits) {
  if (typeof digits !== "string" || !/^\d{1,6}$/.test(digits)) return null;
  return Number(digits);
}
