// Teacher dashboard: the class on the level ladder, the roster, common slips, and a live call panel.
const LEVELS = ["Beginner", "Adding", "Taking away", "Groups of", "Sharing"];
const SLIPS = {
  borrow: "Took the smaller digit from the larger (no borrowing)",
  carry: "Dropped the carried ten",
  "carry-concat": "Wrote each column total in full",
  "added-instead": "Added instead of taking away",
  "subtracted-instead": "Took away instead of adding",
  "one-group-off": "One group too many or too few",
  "remainder-too-big": "Left over more than could be shared",
  "wrong-operation": "Did not share; used another operation",
  "share-off-by-one": "Shared one too many or too few",
  "whole-number": "Gave the whole number, not the tens",
  "ones-not-tens": "Gave the ones, not the tens",
  reversed: "Swapped tens and ones",
  "off-by-one": "Counted one too many or too few",
};

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

let learners = [];
let sessions = [];

function when(iso) {
  if (!iso) return "";
  const d = new Date(iso);
  return d.toLocaleDateString(undefined, { day: "numeric", month: "short" });
}

// ---- the class on the number line ----------------------------------------------------------
function drawClassline() {
  const W = 1000;
  const left = 190;
  const right = 960;
  const step = (right - left) / 4;
  const x = (lvl) => (lvl === null ? 50 : left + lvl * step);
  const groups = new Map();
  for (const l of learners) {
    const key = l.level === null || l.level === undefined ? "new" : l.level;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(l);
  }
  const tallest = Math.max(1, ...[...groups.values()].map((g) => g.length));
  const axisY = 26 + tallest * 26;
  let svg = `<svg viewBox="0 0 ${W} ${axisY + 64}" xmlns="http://www.w3.org/2000/svg">`;
  svg += `<line x1="${x(null)}" y1="${axisY}" x2="${x(null)}" y2="${axisY + 16}" stroke="#cdd5ce" stroke-width="3"/>`;
  svg += `<line x1="${left - 20}" y1="${axisY}" x2="${right + 20}" y2="${axisY}" stroke="#e39b1b" stroke-width="4" stroke-linecap="round"/>`;
  for (let i = 0; i <= 4; i++) {
    for (let k = 1; k < 5 && i < 4; k++) {
      const mx = x(i) + (step * k) / 5;
      svg += `<line x1="${mx}" y1="${axisY}" x2="${mx}" y2="${axisY + 8}" stroke="#e39b1b" stroke-width="1.5"/>`;
    }
    svg += `<line x1="${x(i)}" y1="${axisY - 2}" x2="${x(i)}" y2="${axisY + 16}" stroke="#e39b1b" stroke-width="3"/>`;
    svg += `<text class="tick-label" x="${x(i)}" y="${axisY + 34}" text-anchor="middle">${i}</text>`;
    svg += `<text class="tick-name" x="${x(i)}" y="${axisY + 54}" text-anchor="middle">${LEVELS[i]}</text>`;
  }
  svg += `<text class="tick-label" x="${x(null)}" y="${axisY + 34}" text-anchor="middle">new</text>`;
  svg += `<text class="tick-name" x="${x(null)}" y="${axisY + 54}" text-anchor="middle">Not placed</text>`;
  for (const [key, list] of groups) {
    const cx = x(key === "new" ? null : key);
    list.forEach((l, i) => {
      const cy = axisY - 22 - i * 26;
      const fill = key === "new" ? "#ffffff" : "#18263a";
      svg += `<circle cx="${cx}" cy="${cy}" r="8" fill="${fill}" stroke="#18263a" stroke-width="2"/>`;
      // names at the far right sit on the left of their dot so they are never cut off
      const end = key === 4;
      svg += `<text class="dot-label" x="${end ? cx - 14 : cx + 14}" y="${cy + 4}"${end ? ' text-anchor="end"' : ""}>${esc(l.name)}</text>`;
    });
  }
  svg += "</svg>";
  $("classline").innerHTML = svg;
  const placed = learners.filter((l) => l.level !== null && l.level !== undefined);
  const counts = [0, 1, 2, 3, 4].map((i) => placed.filter((l) => l.level === i).length);
  $("classline-text").textContent = `${learners.length} learners. ${counts.map((c, i) => `${c} at ${LEVELS[i].toLowerCase()}`).join(", ")}; ${learners.length - placed.length} not placed yet.`;
}

// ---- roster ----------------------------------------------------------------------------------
function drawRoster() {
  $("roster").innerHTML = learners
    .map((l) => {
      const lvl = l.level === null || l.level === undefined ? `<span class="lvl new"><i></i>Not placed</span>` : `<span class="lvl"><i></i>${l.level} ${LEVELS[l.level]}</span>`;
      const last = l.lastCall ? `${when(l.lastCall.at)}<span class="sub">${l.lastCall.right} of ${l.lastCall.total} solved, ${l.lastCall.firstTry} first try</span>` : `<span class="muted">No calls yet</span>`;
      const action = l.hasPhone ? `<button class="quiet" data-call="${esc(l.id)}">Call now</button>` : `<span class="small muted">${l.demo ? "Demo" : "No phone"}</span>`;
      return `<tr><td>${esc(l.name)}</td><td>${esc(l.grade)}</td><td>${lvl}</td><td>${last}</td><td class="num">${l.calls}</td><td>${action}</td></tr>`;
    })
    .join("");
}

function drawSlips() {
  const counts = {};
  for (const s of sessions) for (const [k, n] of Object.entries(s.slips || {})) counts[k] = (counts[k] ?? 0) + n;
  const list = Object.entries(counts).sort((a, b) => b[1] - a[1]).slice(0, 6);
  const max = Math.max(1, ...list.map(([, n]) => n));
  $("slips").innerHTML = list
    .map(([k, n]) => `<li><span>${esc(SLIPS[k] || k)}</span><span class="bar" style="width:${(n / max) * 100}%"></span><span class="n">${n}</span></li>`)
    .join("");
  $("slips-empty").hidden = list.length > 0;
}

async function load() {
  const [l, s] = await Promise.all([fetch("/api/learners").then((r) => r.json()), fetch("/api/sessions").then((r) => r.json())]);
  learners = l.learners;
  sessions = s.sessions;
  drawClassline();
  drawRoster();
  drawSlips();
  $("updated").textContent = `Updated ${new Date().toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" })}`;
}

$("roster").addEventListener("click", async (e) => {
  const id = e.target?.dataset?.call;
  if (!id) return;
  e.target.disabled = true;
  const r = await fetch("/api/call", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ learnerId: id }) });
  const data = await r.json();
  $("roster-status").textContent = data.ok ? "Calling now. The live panel shows the call when it is answered." : data.error;
  $("roster-status").className = `status ${data.ok ? "ok" : "err"}`;
  setTimeout(() => (e.target.disabled = false), 5000);
});

$("add-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const f = e.target;
  const r = await fetch("/api/learners", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ name: f.name.value, grade: Number(f.grade.value), phone: f.phone.value }),
  });
  const data = await r.json();
  $("add-status").textContent = data.ok ? `${data.learner.name} added. The first call places them on the ladder.` : data.error;
  $("add-status").className = `status ${data.ok ? "ok" : "err"}`;
  if (data.ok) {
    f.reset();
    f.grade.value = 3;
    load();
  }
});

// ---- live call panel ------------------------------------------------------------------------
const live = { callSid: null, problems: 0, right: 0 };

function line(cls, who, text) {
  const p = document.createElement("p");
  p.className = cls;
  p.innerHTML = who ? `<span class="who">${who}</span>${esc(text)}` : esc(text);
  const t = $("transcript");
  t.appendChild(p);
  t.scrollTop = t.scrollHeight;
}

function onEvent(e) {
  if (e.callSid && e.callSid !== live.callSid && ["phase", "say"].includes(e.type)) {
    live.callSid = e.callSid;
    live.problems = 0;
    live.right = 0;
    $("transcript").innerHTML = "";
    const l = learners.find((x) => x.id === e.learnerId);
    $("live-who").textContent = `On the phone with ${l ? l.name : "a learner"}.`;
    $("live").classList.add("on");
  }
  if (e.callSid && e.callSid !== live.callSid) return;
  switch (e.type) {
    case "say":
      line("tutor", "Tutor", e.text);
      break;
    case "heard":
      line("child", "Child", e.text);
      break;
    case "dtmf":
      line("child", "Child", `pressed ${e.digit === "#" ? "hash" : e.digit === "*" ? "star" : e.digit}`);
      break;
    case "interrupt":
      line("note", "", "Cut in while the tutor was speaking.");
      break;
    case "wrong":
      line("note slip", "", `Answered ${e.value}${e.slip ? `: ${SLIPS[e.slip] || e.slip}` : ""}.`);
      break;
    case "result":
      live.problems += 1;
      if (e.correct) live.right += 1;
      $("m-problems").textContent = live.problems;
      $("m-right").textContent = live.right;
      break;
    case "placed":
      line("note right", "", `Placed at level ${e.level}: ${LEVELS[e.level]}.`);
      break;
    case "latency":
      $("m-latency").textContent = `${Math.round(e.ms)} ms`;
      break;
    case "ended":
      line("note", "", `Call ended (${e.reason}).`);
      $("live").classList.remove("on");
      $("live-who").textContent = "No call right now.";
      setTimeout(load, 300);
      break;
    case "voicemail":
      line("note", "", "Reached voicemail; left a short message.");
      break;
    default:
  }
}

async function replay() {
  try {
    const { calls, recent } = await fetch("/api/live").then((r) => r.json());
    if (calls.length) for (const e of recent.filter((x) => x.callSid === calls[calls.length - 1].callSid)) onEvent(e);
  } catch {
    /* nothing to replay */
  }
}

load().then(replay);
const events = new EventSource("/api/events");
events.onmessage = (m) => onEvent(JSON.parse(m.data));
events.addEventListener("session", () => load());
