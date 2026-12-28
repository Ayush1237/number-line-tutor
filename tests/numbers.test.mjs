import { test } from "node:test";
import assert from "node:assert/strict";
import { readNumbers, readKeypad, soundAlikePartner } from "../src/engine/numbers.mjs";

const finalOf = (s) => readNumbers(s).final;

test("digits and number words", () => {
  assert.equal(finalOf("23"), 23);
  assert.equal(finalOf("It's 35."), 35);
  assert.equal(finalOf("twenty three"), 23);
  assert.equal(finalOf("twenty-three"), 23);
  assert.equal(finalOf("um I think it is fourteen"), 14);
  assert.equal(finalOf("zero"), 0);
  assert.equal(finalOf("ninety nine"), 99);
});

test("hundreds and thousands", () => {
  assert.equal(finalOf("a hundred and five"), 105);
  assert.equal(finalOf("one hundred twenty three"), 123);
  assert.equal(finalOf("two hundred"), 200);
  assert.equal(finalOf("two thousand and five"), 2005);
  assert.equal(finalOf("1,000"), 1000);
});

test("several numbers in one answer", () => {
  assert.deepEqual(readNumbers("twelve and two").numbers, [12, 2]);
  assert.deepEqual(readNumbers("13 remainder 3").numbers, [13, 3]);
  assert.deepEqual(readNumbers("two three").numbers, [2, 3]);
  assert.deepEqual(readNumbers("twenty twenty").numbers, [20, 20]);
  assert.equal(readNumbers("52 take away 17 is 35").final, 35);
  assert.equal(readNumbers("52 take away 17 is 35").multiple, true);
});

test("self-corrections take the number after the correction", () => {
  const r = readNumbers("fourteen, no, fifteen");
  assert.equal(r.final, 15);
  assert.equal(r.corrected, true);
  assert.equal(readNumbers("thirty wait thirty two").final, 32);
  assert.equal(readNumbers("I mean 7").corrected, false);
  assert.equal(readNumbers("eight I mean nine").final, 9);
});

test("no number at all", () => {
  const r = readNumbers("I don't know");
  assert.equal(r.final, null);
  assert.deepEqual(r.numbers, []);
  assert.equal(readNumbers("").final, null);
});

test("sound-alike pairs and keypad digits", () => {
  assert.equal(soundAlikePartner(14), 40);
  assert.equal(soundAlikePartner(40), 14);
  assert.equal(soundAlikePartner(23), null);
  assert.equal(readKeypad("35"), 35);
  assert.equal(readKeypad(""), null);
  assert.equal(readKeypad("3*5"), null);
});
