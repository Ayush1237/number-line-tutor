// HTTP webhooks, the ConversationRelay WebSocket, the try-it page and the dashboard API,
// in one Node process.
//
//   POST /voice/incoming   a family (or a judge) dials the number
//   POST /voice/outbound   TwiML for a call we placed (answering machines get a short message)
//   POST /voice/after      <Connect action>: the relay ended; say goodbye and hang up
//   POST /voice/status     call status callbacks
//   WS   /relay            one lesson per connection (session.mjs)
//   GET  /                 "Try it: we call you" page;  POST /api/try
//   GET  /dashboard        teacher dashboard (login);   /api/learners /api/sessions /api/call /api/events
//   GET  /health
//
// Every Twilio request is checked against X-Twilio-Signature, including the WebSocket handshake.
import http from "node:http";
import { EventEmitter } from "node:events";
import { readFile } from "node:fs/promises";
import { timingSafeEqual } from "node:crypto";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { WebSocketServer } from "ws";
import { parseInbound } from "../src/protocol.mjs";
import { conversationRelayTwiml, sayTwiml, hangupTwiml } from "../src/twiml.mjs";
import { validateSignature } from "../src/signature.mjs";
import { createSession } from "../src/session.mjs";
import { createTutor } from "../src/tutor/tutor.mjs";
import { makeRng, hashSeed } from "../src/engine/rng.mjs";
import { phrase } from "../src/tutor/templates.mjs";
import { createCall } from "../src/twilio-rest.mjs";
import { createSpendGuard, maskPhone, normalisePhone } from "../src/spend.mjs";
import { chimeWav } from "../src/chime.mjs";

const INBOUND_DEMO_LEARNER = "demo-asha";
const TRY_LEARNER = "demo-asha";
const MAX_BODY = 64 * 1024;
const PUBLIC_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "public");
const STATIC = {
  "/": ["try.html", "text/html; charset=utf-8"],
  "/dashboard": ["dashboard.html", "text/html; charset=utf-8"],
  "/assets/app.css": ["app.css", "text/css; charset=utf-8"],
  "/assets/try.js": ["try.js", "text/javascript; charset=utf-8"],
  "/assets/dashboard.js": ["dashboard.js", "text/javascript; charset=utf-8"],
};
const PRIVATE_PAGES = new Set(["/dashboard", "/assets/dashboard.js"]);

function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on("data", (c) => {
      size += c.length;
      if (size > MAX_BODY) {
        reject(new Error("body too large"));
        req.destroy();
      } else chunks.push(c);
    });
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    req.on("error", reject);
  });
}

function formParams(body) {
  const out = {};
  for (const [k, v] of new URLSearchParams(body)) out[k] = v;
  return out;
}

function sendXml(res, xml, status = 200) {
  res.writeHead(status, { "content-type": "text/xml; charset=utf-8", "cache-control": "no-store" });
  res.end(xml);
}

function sendJson(res, value, status = 200) {
  res.writeHead(status, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" });
  res.end(JSON.stringify(value));
}

function safeEqual(a, b) {
  const x = Buffer.from(String(a));
  const y = Buffer.from(String(b));
  return x.length === y.length && timingSafeEqual(x, y);
}

function isLocal(req) {
  const a = req.socket.remoteAddress || "";
  return a === "127.0.0.1" || a === "::1" || a === "::ffff:127.0.0.1";
}

// What the dashboard may see about a learner: never the full phone number.
function publicLearner(l, sessions) {
  const mine = sessions.filter((s) => s.learnerId === l.id);
  const last = mine[mine.length - 1] || null;
  return {
    id: l.id,
    name: l.name,
    grade: l.grade,
    level: l.level,
    tier: l.tier ?? 0,
    demo: Boolean(l.demo),
    phone: maskPhone(l.phone),
    hasPhone: Boolean(l.phone),
    calls: mine.length,
    lastCall: last ? { at: last.startedAt, right: last.right, firstTry: last.firstTry, total: last.total, levelAfter: last.levelAfter, endReason: last.endReason } : null,
  };
}

export function createApp({ config, store, llm = null, log = console, sessionOpts = {}, callApi = createCall, now = () => Date.now() }) {
  const bus = new EventEmitter();
  bus.setMaxListeners(200);
  const live = new Map(); // callSid -> { learnerId, startedAt }
  const recent = []; // last events, replayed to a dashboard that opens mid-call
  const guard = createSpendGuard({ allowedPrefixes: config.allowedDialPrefixes, dailyCap: config.dailyOutboundCap, now });
  const tryFails = new Map(); // ip -> { count, since }
  const chime = chimeWav();

  bus.on("event", (e) => {
    recent.push(e);
    if (recent.length > 300) recent.shift();
  });

  function publicUrl(req, scheme = "http") {
    const base = scheme === "ws" ? config.publicBaseUrl.replace(/^http/, "ws") : config.publicBaseUrl;
    return `${base}${req.url}`;
  }

  function signedOk(req, params, scheme = "http") {
    if (!config.verifySignatures) return true;
    return validateSignature(config.twilio.authToken, req.headers["x-twilio-signature"], publicUrl(req, scheme), params);
  }

  function dashboardOk(req) {
    const { user, password } = config.dashboard;
    if (!user || !password) return isLocal(req);
    const h = req.headers.authorization || "";
    if (!h.startsWith("Basic ")) return false;
    const [u, ...rest] = Buffer.from(h.slice(6), "base64").toString("utf8").split(":");
    return safeEqual(u, user) && safeEqual(rest.join(":"), password);
  }

  function relayTwiml({ learner, direction }) {
    const welcome = direction === "inbound" ? phrase("welcome.inbound") : phrase("welcome.outbound", { name: learner.name });
    return conversationRelayTwiml({
      relayUrl: config.relayUrl,
      actionUrl: `${config.publicBaseUrl}/voice/after`,
      attrs: { welcomeGreeting: welcome, language: learner.language || "en-US", dtmfDetection: true },
      params: { learnerId: learner.id, direction },
    });
  }

  async function placeCall(learner, phone, via) {
    const call = await callApi({
      accountSid: config.twilio.accountSid,
      authToken: config.twilio.authToken,
      from: config.twilio.phoneNumber,
      to: phone,
      url: `${config.publicBaseUrl}/voice/outbound?learner=${encodeURIComponent(learner.id)}`,
      statusCallback: `${config.publicBaseUrl}/voice/status`,
      timeLimitSec: config.maxCallMinutes * 60 + 60,
    });
    guard.record(phone);
    bus.emit("event", { type: "dialing", learnerId: learner.id, callSid: call.sid, via, t: 0 });
    return call;
  }

  // ---- pages and API ------------------------------------------------------------------------
  async function serveStatic(req, res, pathname) {
    const [file, type] = STATIC[pathname];
    if (PRIVATE_PAGES.has(pathname) && !dashboardOk(req)) return askLogin(res);
    try {
      const body = await readFile(path.join(PUBLIC_DIR, file));
      res.writeHead(200, { "content-type": type, "cache-control": "no-cache" });
      res.end(body);
    } catch {
      res.writeHead(404);
      res.end("not found");
    }
  }

  function askLogin(res) {
    res.writeHead(401, { "www-authenticate": 'Basic realm="Number Line dashboard"', "content-type": "text/plain" });
    res.end("login required");
  }

  async function readJsonBody(req) {
    try {
      return JSON.parse((await readBody(req)) || "{}");
    } catch {
      return null;
    }
  }

  async function handleApi(req, res, url) {
    if (url.pathname === "/api/info" && req.method === "GET") {
      return sendJson(res, { demoNumber: config.twilio.phoneNumber || null, tryEnabled: Boolean(config.tryAccessCode && config.twilio.accountSid) });
    }
    if (url.pathname === "/api/try" && req.method === "POST") {
      const ip = req.socket.remoteAddress || "?";
      const f = tryFails.get(ip);
      if (f && now() - f.since > 3_600_000) tryFails.delete(ip);
      if ((tryFails.get(ip)?.count ?? 0) >= 10) return sendJson(res, { ok: false, error: "Too many wrong codes. Try again in an hour." }, 429);
      const body = await readJsonBody(req);
      if (!body) return sendJson(res, { ok: false, error: "Bad request." }, 400);
      if (!config.tryAccessCode || !safeEqual(String(body.code ?? "").trim(), config.tryAccessCode)) {
        const cur = tryFails.get(ip) ?? { count: 0, since: now() };
        cur.count += 1;
        tryFails.set(ip, cur);
        return sendJson(res, { ok: false, error: "That access code is not right." }, 403);
      }
      const check = guard.check(body.phone);
      if (!check.ok) return sendJson(res, { ok: false, error: check.reason }, 400);
      try {
        await placeCall(store.learner(TRY_LEARNER), check.phone, "try");
        return sendJson(res, { ok: true, message: "Calling you now. Put your phone on speaker and answer as Asha, a grade 3 student." });
      } catch (err) {
        log.warn?.(`try-it call failed: ${err.message}`);
        return sendJson(res, { ok: false, error: "The call could not be placed. Please try the demo number instead." }, 502);
      }
    }

    if (!dashboardOk(req)) return askLogin(res);

    if (url.pathname === "/api/learners" && req.method === "GET") {
      const sessions = store.sessions();
      return sendJson(res, { learners: store.learners().map((l) => publicLearner(l, sessions)) });
    }
    if (url.pathname === "/api/learners" && req.method === "POST") {
      const body = await readJsonBody(req);
      const name = String(body?.name ?? "").trim().slice(0, 40);
      const grade = Number(body?.grade);
      const phone = body?.phone ? normalisePhone(body.phone) : "";
      if (!name || !Number.isInteger(grade) || grade < 1 || grade > 8) return sendJson(res, { ok: false, error: "Give a first name and a grade from 1 to 8." }, 400);
      if (body?.phone && !phone) return sendJson(res, { ok: false, error: "Enter the phone in international form, like +919812345678." }, 400);
      const learner = store.addLearner({ name, grade, phone: phone || "" });
      return sendJson(res, { ok: true, learner: publicLearner(learner, []) });
    }
    if (url.pathname === "/api/sessions" && req.method === "GET") {
      const id = url.searchParams.get("learner");
      return sendJson(res, { sessions: store.sessions(id || undefined).slice(-100).reverse() });
    }
    if (url.pathname === "/api/live" && req.method === "GET") {
      return sendJson(res, { calls: [...live.entries()].map(([callSid, v]) => ({ callSid, ...v })), recent: recent.slice(-120) });
    }
    if (url.pathname === "/api/call" && req.method === "POST") {
      const body = await readJsonBody(req);
      const learner = store.learner(String(body?.learnerId ?? ""));
      if (!learner) return sendJson(res, { ok: false, error: "No such learner." }, 404);
      if (!learner.phone) return sendJson(res, { ok: false, error: "This learner has no phone number." }, 400);
      const check = guard.check(learner.phone);
      if (!check.ok) return sendJson(res, { ok: false, error: check.reason }, 400);
      try {
        const call = await placeCall(learner, check.phone, "dashboard");
        return sendJson(res, { ok: true, callSid: call.sid });
      } catch (err) {
        return sendJson(res, { ok: false, error: `Twilio: ${err.message}` }, 502);
      }
    }
    if (url.pathname === "/api/events" && req.method === "GET") {
      res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache", connection: "keep-alive" });
      res.write("retry: 3000\n\n");
      const onEvent = (e) => res.write(`data: ${JSON.stringify(e)}\n\n`);
      const onSession = (s) => res.write(`event: session\ndata: ${JSON.stringify({ callSid: s.callSid, learnerId: s.learnerId })}\n\n`);
      bus.on("event", onEvent);
      bus.on("session", onSession);
      const ping = setInterval(() => res.write(": ping\n\n"), 25_000);
      req.on("close", () => {
        clearInterval(ping);
        bus.off("event", onEvent);
        bus.off("session", onSession);
      });
      return;
    }
    return sendJson(res, { error: "not found" }, 404);
  }

  // ---- Twilio webhooks ----------------------------------------------------------------------
  async function handleVoice(req, res, url) {
    let params;
    try {
      params = formParams(await readBody(req));
    } catch {
      res.writeHead(413);
      return res.end();
    }
    if (!signedOk(req, params)) {
      log.warn?.(`rejected unsigned request to ${url.pathname}`);
      res.writeHead(403, { "content-type": "text/plain" });
      return res.end("invalid signature");
    }
    if (!config.relayUrl && url.pathname !== "/voice/status") {
      return sendXml(res, sayTwiml("This line is not set up yet. Goodbye."));
    }
    switch (url.pathname) {
      case "/voice/incoming":
        return sendXml(res, relayTwiml({ learner: store.learner(INBOUND_DEMO_LEARNER), direction: "inbound" }));
      case "/voice/outbound": {
        const learner = store.learner(url.searchParams.get("learner") || "");
        if (!learner) return sendXml(res, sayTwiml("Sorry, this call could not be set up. Goodbye."));
        const answeredBy = params.AnsweredBy || "";
        if (answeredBy.startsWith("machine") || answeredBy === "fax") {
          bus.emit("event", { type: "voicemail", learnerId: learner.id, callSid: params.CallSid, t: 0 });
          return sendXml(res, sayTwiml(`Hello, this is Number Line, the maths tutor, calling for ${learner.name}. We'll try again later. Goodbye.`));
        }
        return sendXml(res, relayTwiml({ learner, direction: "outbound" }));
      }
      case "/voice/after": {
        let goodbye = "Goodbye!";
        try {
          const data = JSON.parse(params.HandoffData || "{}");
          if (typeof data.goodbye === "string" && data.goodbye.length < 200) goodbye = data.goodbye;
        } catch {
          /* no or bad handoff data: generic goodbye */
        }
        if (params.ErrorCode) log.warn?.(`relay ended with error ${params.ErrorCode}: ${params.ErrorMessage || ""}`);
        return sendXml(res, sayTwiml(goodbye));
      }
      case "/voice/status":
        bus.emit("event", { type: "status", callSid: params.CallSid, status: params.CallStatus, duration: params.CallDuration, t: 0 });
        res.writeHead(204);
        return res.end();
      default:
        return sendXml(res, hangupTwiml());
    }
  }

  async function handleHttp(req, res) {
    const url = new URL(req.url, "http://local");
    if (req.method === "GET" && url.pathname === "/health") {
      return sendJson(res, { ok: true, liveCalls: live.size, model: Boolean(llm && llm.enabled), tryEnabled: Boolean(config.tryAccessCode && config.twilio.accountSid) });
    }
    if (req.method === "GET" && url.pathname === "/assets/chime.wav") {
      res.writeHead(200, { "content-type": "audio/wav", "cache-control": "public, max-age=86400", "content-length": chime.length });
      return res.end(chime);
    }
    if (req.method === "GET" && STATIC[url.pathname]) return serveStatic(req, res, url.pathname);
    if (url.pathname.startsWith("/api/")) return handleApi(req, res, url);
    if (req.method === "POST" && url.pathname.startsWith("/voice/")) return handleVoice(req, res, url);
    res.writeHead(404, { "content-type": "text/plain" });
    return res.end("not found");
  }

  const server = http.createServer((req, res) => {
    handleHttp(req, res).catch((err) => {
      log.error?.(err);
      if (!res.headersSent) sendXml(res, sayTwiml("Sorry, something went wrong. Goodbye."), 200);
    });
  });

  // ---- the relay WebSocket ------------------------------------------------------------------
  const wss = new WebSocketServer({ noServer: true, maxPayload: 64 * 1024 });

  server.on("upgrade", (req, socket, head) => {
    const pathname = new URL(req.url, "http://local").pathname;
    if (pathname !== "/relay" || !signedOk(req, {}, "ws")) {
      socket.write("HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n");
      socket.destroy();
      return;
    }
    wss.handleUpgrade(req, socket, head, (ws) => onRelay(ws));
  });

  function onRelay(ws) {
    let session = null;
    let callSid = "";
    let malformed = 0;
    const send = (frame) => {
      if (ws.readyState === ws.OPEN) ws.send(frame);
    };

    ws.on("message", (raw) => {
      const r = parseInbound(raw);
      if (!r.ok) {
        malformed += 1;
        log.warn?.(`relay: ignored message (${r.error})`);
        if (malformed > 20) ws.close(1008, "too many bad messages");
        return;
      }
      const msg = r.msg;
      if (msg.type === "setup" && !session) {
        callSid = msg.callSid;
        const learner = store.learner(msg.customParameters.learnerId || INBOUND_DEMO_LEARNER) || store.learner(INBOUND_DEMO_LEARNER);
        const direction = msg.customParameters.direction === "inbound" ? "inbound" : "outbound";
        live.set(callSid, { learnerId: learner.id, name: learner.name, startedAt: new Date(now()).toISOString() });
        let sessionRef = null;
        const tutor = createTutor({ llm, onModel: (e) => sessionRef?.recordModel(e) });
        session = createSession({
          send,
          learner,
          direction,
          tutor,
          rng: makeRng(hashSeed(callSid)),
          opts: {
            maxCallMs: config.maxCallMinutes * 60_000,
            chimeUrl: config.publicBaseUrl.startsWith("https://") ? `${config.publicBaseUrl}/assets/chime.wav` : "",
            ...sessionOpts,
          },
          onEvent: (e) => bus.emit("event", { callSid, learnerId: learner.id, ...e }),
          onEnd: (summary) => {
            live.delete(callSid);
            const record = { id: callSid, callSid, ...summary };
            store.addSession(record);
            if (!learner.demo) {
              store.updateLearner(learner.id, { level: summary.levelAfter, tier: summary.tierAfter ?? 0, lastCallAt: summary.startedAt });
            }
            bus.emit("session", record);
          },
        });
        sessionRef = session;
      }
      if (session) session.handle(msg);
    });

    ws.on("close", () => {
      if (session) session.close("hangup");
      if (callSid) live.delete(callSid);
    });
    ws.on("error", (err) => log.warn?.(`relay socket error: ${err.message}`));
  }

  return {
    server,
    bus,
    live,
    guard,
    listen(port = config.port) {
      return new Promise((resolve) => server.listen(port, () => resolve(server.address().port)));
    },
    close() {
      for (const ws of wss.clients) ws.terminate();
      server.closeAllConnections?.();
      return new Promise((resolve) => server.close(() => resolve()));
    },
  };
}
