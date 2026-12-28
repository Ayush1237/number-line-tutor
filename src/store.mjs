// Learners and session results in two JSON files. Small and dependency-free: a pilot has
// tens of learners, not millions. Writes go to a temp file first, then replace the old one.
import { readFileSync, writeFileSync, renameSync, mkdirSync, existsSync } from "node:fs";
import path from "node:path";
import { randomBytes } from "node:crypto";

export const DEMO_LEARNERS = [
  { id: "demo-asha", name: "Asha", grade: 3, level: null, tier: 0, phone: "", language: "en-US", demo: true },
  { id: "demo-ravi", name: "Ravi", grade: 4, level: 1, tier: 1, phone: "", language: "en-US", demo: true },
  { id: "demo-mina", name: "Mina", grade: 5, level: 3, tier: 0, phone: "", language: "en-US", demo: true },
];

function readJson(file, fallback) {
  try {
    return JSON.parse(readFileSync(file, "utf8"));
  } catch {
    return fallback;
  }
}

function writeJson(file, value) {
  const tmp = `${file}.${process.pid}.tmp`;
  writeFileSync(tmp, JSON.stringify(value, null, 2));
  renameSync(tmp, file);
}

export function createStore(dir, { maxSessions = 2000 } = {}) {
  if (dir) mkdirSync(dir, { recursive: true });
  const learnersFile = dir ? path.join(dir, "learners.json") : null;
  const sessionsFile = dir ? path.join(dir, "sessions.json") : null;
  let learners = learnersFile ? readJson(learnersFile, []) : [];
  let sessions = sessionsFile ? readJson(sessionsFile, []) : [];

  // Demo learners are reset on every boot, so a judge always meets the same first call.
  for (const demo of DEMO_LEARNERS) {
    const i = learners.findIndex((l) => l.id === demo.id);
    if (i >= 0) learners[i] = { ...demo };
    else learners.push({ ...demo });
  }
  const save = () => {
    if (learnersFile) writeJson(learnersFile, learners);
    if (sessionsFile) writeJson(sessionsFile, sessions);
  };
  save();

  return {
    learners: () => learners.map((l) => ({ ...l })),
    learner: (id) => {
      const l = learners.find((x) => x.id === id);
      return l ? { ...l } : null;
    },
    updateLearner(id, patch) {
      const l = learners.find((x) => x.id === id);
      if (!l) return null;
      Object.assign(l, patch);
      save();
      return { ...l };
    },
    addLearner({ name, grade, phone = "", language = "en-US" }) {
      const learner = { id: `l-${randomBytes(4).toString("hex")}`, name, grade, level: null, tier: 0, phone, language, createdAt: new Date().toISOString() };
      learners.push(learner);
      save();
      return { ...learner };
    },
    addSession(summary) {
      sessions.push(summary);
      if (sessions.length > maxSessions) sessions = sessions.slice(-maxSessions);
      save();
    },
    sessions: (learnerId) => (learnerId ? sessions.filter((s) => s.learnerId === learnerId) : sessions.slice()),
    get files() {
      return { learnersFile, sessionsFile, exists: Boolean(learnersFile && existsSync(learnersFile)) };
    },
  };
}
