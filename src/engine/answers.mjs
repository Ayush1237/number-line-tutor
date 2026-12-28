// Turn what the child said (or typed) into a verdict for one part of a problem.
// Verdicts:
//   correct  the number matches
//   wrong    a clear number that does not match
//   confirm  probably misheard (14 vs 40, or digits read one by one); ask for the keypad
//   none     no number in what was said
import { readNumbers, readKeypad, soundAlikePartner } from "./numbers.mjs";

const TENS_WORDS = new Set(["twenty", "thirty", "forty", "fourty", "fifty", "sixty", "seventy", "eighty", "ninety"]);

function lastWord(transcript) {
  const words = String(transcript).toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
  return words.length ? words[words.length - 1] : "";
}

// A child saying "twenty... three" often reaches us as two prompts. When a prompt ends on a
// tens word and the answer is a different number, wait a moment for the rest.
export function mightContinue(transcript, expected) {
  const word = lastWord(transcript);
  if (!TENS_WORDS.has(word)) return false;
  const { final } = readNumbers(transcript);
  return final !== null && final !== expected && expected >= 20;
}

export function gradeSpoken(transcript, expected) {
  const heard = readNumbers(transcript);
  if (heard.final === null) return { verdict: "none", value: null, heard };
  if (heard.final === expected) return { verdict: "correct", value: heard.final, heard };

  // "two three" for 23: digits said one at a time.
  if (heard.numbers.length >= 2 && heard.numbers.length <= 3 && heard.numbers.every((n) => n >= 0 && n <= 9)) {
    const joined = Number(heard.numbers.join(""));
    if (joined === expected) return { verdict: "confirm", value: joined, heard, reason: "digits" };
  }
  if (soundAlikePartner(heard.final) === expected) {
    return { verdict: "confirm", value: heard.final, heard, reason: "sound-alike", partner: expected };
  }
  return { verdict: "wrong", value: heard.final, heard };
}

export function gradeKeypad(digits, expected) {
  const value = readKeypad(digits);
  if (value === null) return { verdict: "none", value: null };
  return { verdict: value === expected ? "correct" : "wrong", value };
}

// Collects keypad digits until "#". When nothing is typed yet: star repeats the question,
// 0 asks for a hint (no answer starts with 0), and "#" on its own pauses. Every digit from
// 1 to 9 can start an answer (9, 96...), so none of them is a command.
export function createKeypad() {
  let buffer = "";
  return {
    // Returns { action: "digit" | "submit" | "repeat" | "hint" | "pause" | "clear", digits? }
    press(digit) {
      if (digit === "#") {
        const digits = buffer;
        buffer = "";
        return digits ? { action: "submit", digits } : { action: "pause" };
      }
      if (buffer === "") {
        if (digit === "*") return { action: "repeat" };
        if (digit === "0") return { action: "hint" };
      }
      if (digit === "*") {
        buffer = "";
        return { action: "clear" };
      }
      if (buffer.length < 6) buffer += digit;
      return { action: "digit", digits: buffer };
    },
    get pending() {
      return buffer;
    },
    reset() {
      buffer = "";
    },
  };
}
