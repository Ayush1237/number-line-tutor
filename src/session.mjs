// One phone lesson: the call state machine behind a ConversationRelay WebSocket.
//
// It takes parsed Twilio messages (protocol.mjs) and sends JSON frames back through `send`.
// The engine decides what is right, which level comes next and which slip a wrong answer
// shows; the tutor only phrases hints and reads explanations. Timers and the clock are
// injected so a whole call can be replayed in tests without waiting.
//
// Phases: consent -> (placement | warm-up) -> practice -> parent -> ended,
// with "paused" reachable from any lesson phase.
import { text as textMsg, end as endMsg, play as playMsg } from "./protocol.mjs";
import { createPlacement, createMastery, practiceOp, LEVELS } from "./engine/levels.mjs";
import { makeProblem, makePlacementProblem } from "./engine/problems.mjs";
import { gradeSpoken, gradeKeypad, mightContinue, createKeypad } from "./engine/answers.mjs";
import { readNumbers } from "./engine/numbers.mjs";
import { diagnose } from "./engine/misconceptions.mjs";
import { phrase, workingFor, hintFor, OP_NAMES } from "./tutor/templates.mjs";
import { yesNo, ruleIntent } from "./tutor/intent.mjs";

export const DEFAULTS = {
  nudgeMs: 20_000, // "Take your time."
  offerMs: 50_000, // "Would you like a hint?"
  capMs: 120_000, // the trial's 2-minute cap per question
  splitWaitMs: 1_200, // wait for "twenty ... three"
  consentWaitMs: 12_000,
  pauseMaxMs: 180_000,
  parentWaitMs: 15_000,
  practiceProblems: 6,
  explainEvery: 3, // ask "how did you work it out?" on the first correct answer, then every 3rd
  maxCallMs: 12 * 60_000,
  wrapUpMs: 90_000, // stop starting new problems this long before the cap
  msPerChar: 62, // rough text-to-speech pace, used to start think timers after speech ends
  chimeUrl: "", // https URL of a short sound played after a correct answer (optional)
};

const realTimers = { set: (fn, ms) => setTimeout(fn, ms), clear: (id) => clearTimeout(id) };

export function createSession({
  send,
  learner,
  direction = "outbound",
  tutor,
  rng,
  opts = {},
  timers = realTimers,
  now = () => Date.now(),
  onEvent = () => {},
  onEnd = () => {},
}) {
  const o = { ...DEFAULTS, ...opts };
  const startedAt = now();
  const keypad = createKeypad();
  const vars = { name: learner.name, grade: learner.grade ?? 3 };

  let phase = "setup";
  let resumePhase = null;
  let mode = null; // "placement" | "warmup" | "practice"
  let placement = null;
  let mastery = null;
  let current = null; // the problem being asked
  let lastSaid = "";
  let utterance = { text: "", questionAt: -1, sentAt: 0 };
  let splitPending = null;
  let practiceDone = 0;
  let correctSinceExplain = 0;
  let wrapUp = false;
  let ended = false;
  let endReason = null;
  let turnStart = null;
  let abort = null;
  let queue = Promise.resolve();
  const levelBefore = Number.isInteger(learner.level) ? learner.level : null;
  const problems = [];
  const latencies = [];
  const modelCalls = [];
  const timerIds = new Map();

  // ---- timers ---------------------------------------------------------------------------
  function setTimer(name, ms, fn) {
    clearTimer(name);
    const id = timers.set(() => {
      timerIds.delete(name);
      enqueue(fn);
    }, ms);
    timerIds.set(name, id);
  }
  function clearTimer(name) {
    if (timerIds.has(name)) {
      timers.clear(timerIds.get(name));
      timerIds.delete(name);
    }
  }
  function clearThink() {
    for (const n of ["nudge", "offer", "cap"]) clearTimer(n);
  }
  function speechMs(t) {
    return 300 + t.length * o.msPerChar;
  }
  // Think timers start when the question has (roughly) finished playing.
  function startThink(afterMs) {
    clearThink();
    setTimer("nudge", afterMs + o.nudgeMs, () => {
      if (phase === "question" || phase === "confirm") say([phrase("think.nudge", {}, rng)], { keepTimers: true });
    });
    setTimer("offer", afterMs + o.offerMs, () => {
      if (phase === "question" || phase === "confirm") say([phrase("think.offer")], { keepTimers: true });
    });
    setTimer("cap", afterMs + o.capMs, () => {
      if (phase === "question" || phase === "confirm") timeoutQuestion();
    });
  }

  // ---- speaking ---------------------------------------------------------------------------
  function emit(type, data = {}) {
    try {
      onEvent({ type, t: now() - startedAt, ...data });
    } catch {
      /* a dashboard error must never break a call */
    }
  }
  function markLatency() {
    if (turnStart !== null) {
      const ms = now() - turnStart;
      latencies.push(ms);
      emit("latency", { ms });
      turnStart = null;
    }
  }
  function sendRaw(frame) {
    if (ended && !frame.includes('"type":"end"')) return;
    send(frame);
  }

  // parts: sentences to say as one utterance. question: index of the part that starts the question.
  function say(parts, { question = -1, interruptible, keepTimers = false } = {}) {
    const clean = parts.filter((p) => p && p.trim());
    if (!clean.length) return;
    markLatency();
    let full = "";
    let questionAt = -1;
    clean.forEach((p, i) => {
      if (i === question) questionAt = full.length;
      const token = i < clean.length - 1 ? `${p} ` : p;
      full += token;
      sendRaw(textMsg(token, { last: i === clean.length - 1, ...(interruptible === undefined ? {} : { interruptible }) }));
    });
    utterance = { text: full, questionAt, sentAt: now() };
    lastSaid = full;
    emit("say", { text: full });
    if (!keepTimers && (phase === "question" || phase === "confirm")) startThink(speechMs(full));
  }

  // A prefix said at once, then model sentences as they stream in.
  async function sayStream(prefix, sentences) {
    markLatency();
    let full = "";
    const first = prefix.filter(Boolean);
    for (const p of first) {
      full += `${p} `;
      sendRaw(textMsg(`${p} `, { last: false }));
    }
    try {
      for await (const s of sentences) {
        full += `${s} `;
        sendRaw(textMsg(`${s} `, { last: false }));
      }
    } finally {
      sendRaw(textMsg("", { last: true }));
    }
    full = full.trim();
    utterance = { text: full, questionAt: -1, sentAt: now() };
    lastSaid = full;
    emit("say", { text: full, streamed: true });
    if (phase === "question") startThink(speechMs(full));
  }

  function setPhase(p) {
    if (phase !== p) {
      phase = p;
      emit("phase", { phase: p });
    }
  }

  // ---- problems ---------------------------------------------------------------------------
  function newRecord(problem) {
    return { id: problem.id, op: problem.op, tier: problem.tier, mode, attempts: 0, slips: [], via: null, early: false, explained: null, correct: false, firstTry: false };
  }

  function ask(problem, prefix = []) {
    current = { problem, partIndex: 0, record: newRecord(problem), heardAll: true };
    keypad.reset();
    splitPending = null;
    setPhase("question");
    emit("problem", { id: problem.id, op: problem.op, tier: problem.tier, mode, equation: problem.equation, answers: problem.parts.map((p) => p.answer) });
    say([...prefix, problem.spoken], { question: prefix.filter((p) => p && p.trim()).length });
  }

  function askPart(prefix = []) {
    const part = current.problem.parts[current.partIndex];
    current.heardAll = true;
    keypad.reset();
    setPhase("question");
    say([...prefix, part.ask], { question: prefix.filter((p) => p && p.trim()).length });
  }

  function resayQuestion(prefix = []) {
    const isFirstPart = current.partIndex === 0;
    if (isFirstPart) {
      current.heardAll = true;
      setPhase("question");
      say([...prefix, current.problem.spoken], { question: prefix.length });
    } else askPart(prefix);
  }

  function nextPlacement(prefix = []) {
    const probe = placement.next();
    ask(makePlacementProblem({ op: probe.op, rng }), prefix);
  }

  function nextPractice(prefix = []) {
    if (wrapUp || practiceDone >= o.practiceProblems) return parentMinute(prefix);
    ask(makeProblem({ op: mastery.op, tier: mastery.tier, rng }), [...prefix, phrase("question.next", {}, rng)]);
  }

  function beginLesson() {
    clearTimer("consent");
    const returning = levelBefore !== null;
    if (!returning) {
      mode = "placement";
      placement = createPlacement();
      nextPlacement([phrase("intro.first", vars), phrase("placement.intro")]);
    } else {
      mode = "warmup";
      mastery = createMastery({ level: levelBefore, tier: Math.max(0, (learner.tier ?? 0) - 1) });
      ask(makeProblem({ op: mastery.op, tier: mastery.tier, rng }), [phrase("intro.returning", vars)]);
    }
  }

  function startPractice(prefix, level) {
    mode = "practice";
    mastery = createMastery({ level, tier: 0 });
    nextPractice([...prefix, phrase("practice.intro", { opName: OP_NAMES[mastery.op] })]);
  }

  function finishProblem(prefix = []) {
    const rec = current.record;
    problems.push(rec);
    emit("result", { ...rec });
    if (mode === "placement") {
      const result = placement.record(rec.correct && rec.explained !== "not-credible");
      if (result === null) return nextPlacement(prefix);
      emit("placed", { level: result });
      return startPractice(prefix, result);
    }
    if (mode === "warmup") {
      mode = "practice";
      return nextPractice([...prefix, phrase("practice.intro", { opName: OP_NAMES[mastery.op] })]);
    }
    practiceDone += 1;
    const doneOp = mastery.op;
    const change = mastery.record(rec.firstTry && rec.explained !== "not-credible");
    const extra = [];
    const ending = wrapUp || practiceDone >= o.practiceProblems;
    // A new step is announced only if there is another problem to try it on.
    if (ending) return nextPractice(prefix);
    if (change === "tier-up") extra.push(phrase("practice.tierup"));
    if (change === "tier-down") extra.push(phrase("practice.tierdown"));
    if (change === "level-up") {
      emit("levelup", { level: mastery.level });
      extra.push(phrase("practice.levelup", { doneName: OP_NAMES[doneOp], opName: OP_NAMES[mastery.op] }));
    }
    nextPractice([...prefix, ...extra]);
  }

  function shouldExplain() {
    if (mode === "placement") return true;
    if (mode === "warmup") return false;
    const solved = problems.filter((p) => p.mode === "practice" && p.correct).length;
    return solved === 0 || correctSinceExplain >= o.explainEvery - 1;
  }

  function onCorrect(value) {
    const rec = current.record;
    const last = current.partIndex === current.problem.parts.length - 1;
    if (!last) {
      current.partIndex += 1;
      return askPart([phrase("correct.part", { value }, rng)]);
    }
    rec.correct = true;
    rec.firstTry = rec.attempts === 0;
    if (o.chimeUrl) {
      markLatency();
      sendRaw(playMsg(o.chimeUrl));
    }
    const key = rec.early ? "correct.early" : rec.attempts > 0 ? "correct.effort" : "correct.plain";
    const praise = phrase(key, { value }, rng);
    if (shouldExplain()) {
      correctSinceExplain = 0;
      setPhase("explain");
      clearThink();
      say([praise, phrase("explain.ask", {}, rng)]);
      // Silence is fine: move on without an explanation.
      setTimer("explain", speechMs(lastSaid) + o.parentWaitMs, () => {
        if (phase === "explain") return onExplanation("");
      });
      return;
    }
    correctSinceExplain += 1;
    finishProblem([praise]);
  }

  async function onExplanation(transcript) {
    const verdict = await tutor.explanation({ problem: current.problem, transcript, signal: newSignal() });
    current.record.explained = verdict;
    emit("explained", { verdict, transcript });
    const reply = verdict === "credible" ? phrase("explain.good", {}, rng) : phrase(mode === "placement" ? "placement.next" : "explain.ok", {}, rng);
    finishProblem([reply]);
  }

  async function onWrong(value, transcript) {
    const rec = current.record;
    const slip = diagnose(current.problem, current.partIndex, value);
    if (slip) rec.slips.push(slip.code);
    emit("wrong", { value, slip: slip?.code ?? null, attempt: rec.attempts + 1 });
    if (mode === "placement") {
      rec.attempts += 1;
      return finishProblem([phrase("placement.next", {}, rng)]);
    }
    rec.attempts += 1;
    if (rec.attempts >= 2) {
      return finishProblem([phrase("wrong.reveal", { working: workingFor(current.problem, current.partIndex) }, rng)]);
    }
    setPhase("question");
    keypad.reset();
    const sentences = tutor.hint({ problem: current.problem, partIndex: current.partIndex, value, code: slip?.code ?? null, transcript, rng, signal: newSignal() });
    await sayStream([phrase("wrong.prefix", {}, rng)], sentences);
  }

  async function giveHint(prefix = []) {
    setPhase("question");
    current.record.hinted = true;
    say([...prefix, hintFor(current.problem, current.partIndex, null, rng)]);
  }

  function timeoutQuestion() {
    const rec = current.record;
    rec.attempts += 1;
    rec.timedOut = true;
    emit("timeout", { id: current.problem.id });
    const working = mode === "placement" ? [] : [workingFor(current.problem, current.partIndex)];
    finishProblem([phrase("think.timeout"), ...working]);
  }

  function answer(value, via, transcript = "") {
    const rec = current.record;
    rec.via = via;
    const expected = current.problem.parts[current.partIndex].answer;
    emit("answer", { value, via, expected });
    if (value === expected) return onCorrect(value);
    return onWrong(value, transcript);
  }

  // ---- what the caller said ------------------------------------------------------------
  async function onSpeech(transcript) {
    emit("heard", { text: transcript });
    if (phase === "consent") {
      const yn = yesNo(transcript);
      if (yn === "yes") return beginLesson();
      if (yn === "no") return finish("declined", [phrase("consent.later")]);
      return say([phrase("consent.reask", vars)], { interruptible: false });
    }
    if (phase === "paused") {
      if (yesNo(transcript) === "yes" || ruleIntent(transcript) === "repeat") return resume();
      return;
    }
    if (phase === "parent") {
      const yn = yesNo(transcript);
      if (yn === "yes") return finish("completed", [phrase("parent.same")]);
      if (yn === "no") return finish("completed", [phrase("parent.change")]);
      return;
    }
    if (phase === "explain") {
      clearTimer("explain");
      return onExplanation(transcript);
    }
    if (phase !== "question" && phase !== "confirm") return;

    clearThink();
    const expected = current.problem.parts[current.partIndex].answer;

    if (splitPending !== null) {
      clearTimer("split");
      transcript = `${splitPending} ${transcript}`;
      splitPending = null;
    } else if (mightContinue(transcript, expected)) {
      splitPending = transcript;
      setTimer("split", o.splitWaitMs, () => {
        const t = splitPending;
        splitPending = null;
        if (t !== null) return gradeTranscript(t, expected);
      });
      return;
    }
    return gradeTranscript(transcript, expected);
  }

  async function gradeTranscript(transcript, expected) {
    const g = gradeSpoken(transcript, expected);
    if (g.verdict !== "none" && !current.heardAll) {
      // The child answered before the numbers and the question were all said.
      current.heardAll = true;
      emit("early", { fair: false });
      return resayQuestion([phrase("wait.more")]);
    }
    if (g.verdict === "correct" || g.verdict === "wrong") return answer(g.value, "voice", transcript);
    if (g.verdict === "confirm") {
      if (phase === "confirm") {
        // Heard the same way twice: give the child the benefit of the doubt, and note it.
        current.record.unsureHearing = true;
        setPhase("question");
        return answer(expected, "voice", transcript);
      }
      setPhase("confirm");
      return say([phrase(`confirm.${g.reason}`)]);
    }
    // No number: work out what they meant.
    const { intent, reply } = await tutor.intent({ transcript, problem: current.problem, signal: newSignal() });
    emit("intent", { intent, transcript });
    switch (intent) {
      case "dontknow":
        return giveHint([phrase("dontknow")]);
      case "hint":
        return giveHint();
      case "repeat":
        return resayQuestion([phrase("repeat")]);
      case "pause":
        return pause();
      case "stop":
        return parentMinute([]);
      default:
        if (!tutor.modelOn && readNumbers(transcript).final === null) return say([phrase("nonumber", {}, rng)]);
        return resayQuestion([reply || phrase("offtopic", {}, rng)]);
    }
  }

  function onDigit(digit) {
    emit("dtmf", { digit });
    if (phase === "consent") {
      if (digit === "1") return beginLesson();
      if (digit === "9") return finish("declined", [phrase("consent.later")]);
      return;
    }
    if (phase === "paused") {
      if (digit === "1") return resume();
      return;
    }
    if (phase === "parent") {
      if (digit === "1") return finish("completed", [phrase("parent.same")]);
      if (digit === "2") return finish("completed", [phrase("parent.change")]);
      return;
    }
    if (phase === "explain") {
      // A key press instead of an explanation: move on without one.
      if (digit === "#" || digit === "1") {
        clearTimer("explain");
        return onExplanation("");
      }
      return;
    }
    if (phase !== "question" && phase !== "confirm") return;
    clearThink();
    const r = keypad.press(digit);
    if (r.action === "repeat") return resayQuestion([phrase("repeat")]);
    if (r.action === "hint") return giveHint();
    if (r.action === "pause") return pause();
    if (r.action === "submit") {
      current.heardAll = true;
      if (phase === "confirm") setPhase("question");
      const g = gradeKeypad(r.digits, current.problem.parts[current.partIndex].answer);
      return answer(g.value, "keypad");
    }
    if (r.action === "clear") return;
    // Typing: give them time, restart the think clock.
    startThink(0);
  }

  // Twilio stopped speaking because the caller talked over it.
  function onInterrupt(msg) {
    if (abort) abort.abort();
    emit("interrupt", { spoken: msg.utteranceUntilInterrupt, ms: msg.durationUntilInterruptMs });
    if (phase === "question" && current && utterance.questionAt >= 0) {
      const heardChars = msg.utteranceUntilInterrupt.length;
      const needed = utterance.questionAt + (current.partIndex === 0 ? current.problem.answerableAt : current.problem.parts[current.partIndex].ask.length - 1);
      current.heardAll = heardChars >= needed;
      if (current.heardAll && heardChars < utterance.text.length) current.record.early = true;
    }
    if (phase === "question" || phase === "confirm") startThink(0);
  }

  // ---- pause, parent minute, end ---------------------------------------------------------
  function pause() {
    resumePhase = phase === "confirm" ? "question" : phase;
    clearThink();
    setPhase("paused");
    say([phrase("pause.wait")]);
    setTimer("pause", o.pauseMaxMs, () => {
      if (phase === "paused") finish("paused-too-long", [phrase("consent.gone")]);
    });
  }

  function resume() {
    clearTimer("pause");
    setPhase(resumePhase || "question");
    resayQuestion([phrase("pause.back")]);
  }

  function parentMinute(prefix = []) {
    clearThink();
    setPhase("parent");
    const practice = problems.filter((p) => p.mode !== "placement");
    const right = practice.filter((p) => p.correct).length;
    const level = currentLevel();
    const op = mastery ? mastery.op : practiceOp(level ?? 0);
    const parts = [...prefix];
    if (wrapUp) parts.push(phrase("time.up"));
    parts.push(phrase("parent.intro", vars));
    const firstTry = practice.filter((p) => p.firstTry).length;
    if (practice.length) parts.push(phrase("parent.summary", { ...vars, right, firstTry, total: practice.length, opName: OP_NAMES[op] }));
    if (level === 0) parts.push(phrase("parent.level0", vars));
    else if (level) parts.push(phrase("parent.level", { ...vars, canDo: LEVELS[level].canDo }));
    const homework = makeProblem({ op, tier: mastery ? mastery.tier : 0, rng });
    parts.push(phrase("parent.problem", { problem: homework.spoken }));
    parts.push(phrase("parent.schedule"));
    say(parts);
    setTimer("parent", speechMs(lastSaid) + o.parentWaitMs, () => {
      if (phase === "parent") finish("completed", []);
    });
  }

  function currentLevel() {
    if (mastery) return mastery.level;
    if (placement && placement.done) return placement.result;
    return levelBefore;
  }

  function finish(reason, parts) {
    if (phase === "ended" || ended) return;
    endReason = reason;
    if (parts.length) say(parts);
    setPhase("ended");
    for (const n of [...timerIds.keys()]) clearTimer(n);
    const goodbye = phrase("bye", vars);
    // Let the last words play, then hand the call back to the <Connect action> URL,
    // which says goodbye and hangs up.
    setTimer("end", parts.length ? speechMs(lastSaid) : 0, () => {
      sendRaw(endMsg({ reason, goodbye }));
      close(reason);
    });
  }

  function newSignal() {
    abort = new AbortController();
    return abort.signal;
  }

  function summary() {
    const lesson = problems.filter((p) => p.mode !== "placement");
    const sorted = latencies.slice().sort((a, b) => a - b);
    const pct = (q) => (sorted.length ? sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))] : null);
    const slips = {};
    for (const p of problems) for (const s of p.slips) slips[s] = (slips[s] ?? 0) + 1;
    return {
      learnerId: learner.id,
      direction,
      startedAt: new Date(startedAt).toISOString(),
      durationMs: now() - startedAt,
      endReason,
      levelBefore,
      placedAt: placement && placement.done ? placement.result : null,
      levelAfter: currentLevel(),
      tierAfter: mastery ? mastery.tier : null,
      practiced: mastery ? mastery.op : null,
      right: lesson.filter((p) => p.correct).length,
      firstTry: lesson.filter((p) => p.firstTry).length,
      total: lesson.length,
      explained: problems.filter((p) => p.explained === "credible").length,
      keypadAnswers: problems.filter((p) => p.via === "keypad").length,
      slips,
      problems,
      latency: { turns: latencies.length, p50: pct(0.5), p95: pct(0.95) },
      model: modelCalls.slice(),
    };
  }

  let closed = false;
  function close(reason = "hangup") {
    if (closed) return;
    closed = true;
    ended = true;
    if (!endReason) endReason = reason;
    if (abort) abort.abort();
    for (const n of [...timerIds.keys()]) clearTimer(n);
    // A problem the child had already answered when the line dropped is kept, marked abandoned.
    if (current && !problems.includes(current.record) && current.record.attempts > 0) {
      current.record.abandoned = true;
      problems.push(current.record);
    }
    const s = summary();
    emit("ended", { reason: endReason });
    try {
      onEnd(s);
    } catch {
      /* storage errors are logged by the caller */
    }
  }

  // ---- entry points ------------------------------------------------------------------------
  function enqueue(fn) {
    queue = queue.then(fn).catch((err) => {
      emit("error", { message: err.message });
      if (!ended) say([phrase("error")]);
    });
    return queue;
  }

  function start() {
    setPhase("consent");
    const key = direction === "inbound" ? "consent.inbound" : "consent.outbound";
    say([phrase(key, vars)], { interruptible: false });
    let reasked = false;
    const wait = () =>
      setTimer("consent", speechMs(lastSaid) + o.consentWaitMs, () => {
        if (phase !== "consent") return;
        if (reasked) return finish("no-answer", [phrase("consent.gone")]);
        reasked = true;
        say([phrase("consent.reask", vars)], { interruptible: false });
        wait();
      });
    wait();
    setTimer("wrap-up", o.maxCallMs - o.wrapUpMs, () => {
      if (!ended && phase !== "parent") {
        wrapUp = true;
        if (phase === "paused") finish("time-up", [phrase("time.up")]);
      }
    });
    setTimer("call-cap", o.maxCallMs, () => finish("time-cap", []));
  }

  return {
    // Feed one parsed message from protocol.parseInbound.
    handle(msg) {
      if (closed) return queue;
      if (msg.type === "interrupt") {
        onInterrupt(msg);
        return queue;
      }
      if (msg.type === "setup") return enqueue(start);
      if (msg.type === "prompt") {
        if (!msg.last) return queue; // partial prompts are not used
        turnStart = now();
        return enqueue(() => onSpeech(msg.voicePrompt));
      }
      if (msg.type === "dtmf") {
        turnStart = now();
        return enqueue(() => onDigit(msg.digit));
      }
      if (msg.type === "error") emit("twilio-error", { description: msg.description });
      return queue;
    },
    close,
    recordModel(e) {
      modelCalls.push(e);
      emit("model", e);
    },
    get phase() {
      return phase;
    },
    get lastSaid() {
      return lastSaid;
    },
    summary,
    // exposed for tests
    get current() {
      return current;
    },
  };
}

