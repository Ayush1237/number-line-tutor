// Checks on model text before it is spoken to a child:
// - split the stream into whole sentences, so each one can be checked before it is sent;
// - drop any sentence that gives away the answer (as digits or as words);
// - strip anything a voice should not read out (markdown, emoji, links);
// - cap the length.

const ONES = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven",
  "twelve", "thirteen", "fourteen", "fifteen", "sixteen", "seventeen", "eighteen", "nineteen"];
const TENS = ["", "", "twenty", "thirty", "forty", "fifty", "sixty", "seventy", "eighty", "ninety"];

export function numberToWords(n) {
  if (!Number.isInteger(n) || n < 0 || n > 9999) throw new RangeError("0..9999 only");
  if (n < 20) return ONES[n];
  if (n < 100) return TENS[Math.floor(n / 10)] + (n % 10 ? ` ${ONES[n % 10]}` : "");
  if (n < 1000) {
    const rest = n % 100;
    return `${ONES[Math.floor(n / 100)]} hundred${rest ? ` and ${numberToWords(rest)}` : ""}`;
  }
  const rest = n % 1000;
  return `${ONES[Math.floor(n / 1000)]} thousand${rest ? ` ${rest < 100 ? "and " : ""}${numberToWords(rest)}` : ""}`;
}

function normalise(text) {
  return ` ${text.toLowerCase().replace(/[-–—]/g, " ").replace(/[^a-z0-9]+/g, " ").trim()} `;
}

// True when the sentence says any of the forbidden numbers.
export function leaksNumber(sentence, forbidden) {
  const norm = normalise(sentence);
  for (const n of forbidden) {
    if (!Number.isInteger(n)) continue;
    if (norm.includes(` ${n} `)) return true;
    if (n >= 0 && n <= 9999) {
      const words = numberToWords(n);
      if (norm.includes(` ${words} `) || norm.includes(` ${words.replace(" and ", " ")} `)) return true;
    }
  }
  return false;
}

export function cleanForSpeech(text) {
  return text
    .replace(/https?:\/\/\S+/g, "")
    .replace(/[*_#`>|~]/g, "")
    .replace(/\p{Extended_Pictographic}/gu, "")
    .replace(/^\s*(?:[-•]|\d+[.)])\s+/gm, "")
    .replace(/\s+/g, " ")
    .trim();
}

// Feed model deltas in, get safe whole sentences out.
export function createSentenceGate({ forbidden = [], maxSentences = 2, maxChars = 240 } = {}) {
  let buffer = "";
  let emitted = 0;
  let chars = 0;
  let dropped = 0;

  function accept(sentence) {
    const clean = cleanForSpeech(sentence);
    if (!clean) return null;
    if (emitted >= maxSentences || chars + clean.length > maxChars) return null;
    if (leaksNumber(clean, forbidden)) {
      dropped += 1;
      return null;
    }
    emitted += 1;
    chars += clean.length;
    return clean;
  }

  return {
    push(delta) {
      buffer += delta;
      const out = [];
      let m;
      // A sentence ends at . ! or ? followed by a space or the end of what we have so far
      // only when more text follows; the tail is kept until flush().
      while ((m = /[.!?](\s+)/.exec(buffer))) {
        const sentence = buffer.slice(0, m.index + 1);
        buffer = buffer.slice(m.index + 1 + m[1].length);
        const ok = accept(sentence);
        if (ok) out.push(ok);
      }
      return out;
    },
    flush() {
      const tail = buffer;
      buffer = "";
      const ok = tail.trim() ? accept(tail) : null;
      return ok ? [ok] : [];
    },
    get emitted() {
      return emitted;
    },
    get dropped() {
      return dropped;
    },
  };
}
