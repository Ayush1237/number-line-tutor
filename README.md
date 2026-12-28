# Number Line

**A maths tutor that calls home.** Short, level-based maths lessons for primary-school children, over an ordinary phone call, with a parent on speaker. Built on Twilio ConversationRelay for the Twilio Voice AI Hackathon (Track 1, Voice AI Agent).

Weekly tutoring phone calls to parents have improved children's numeracy in randomised trials in Botswana and five more countries. Those calls needed a trained person for every call, every week. Number Line runs the same kind of call automatically: it places the child on a simple ladder, asks story problems about things at home, and turns each wrong answer into a hint aimed at that exact slip. See [METHODOLOGY.md](METHODOLOGY.md) for the evidence and what we do not claim.

![Architecture](docs/architecture.png)

## Try it

1. **Dial the demo line.** The number and the access code are in the testing instructions on our Devpost page. You play Asha, a grade 3 student on her first call.
2. **"We call you" page.** Open the server's home page, enter your number and the access code, and answer the call.
3. **No phone, no keys:** run the simulator. It plays four kinds of child against the real server code.

```
npm install
npm run sim
```

## A call, step by step

1. **Hello and consent.** The tutor says it is an automated maths tutor and asks the parent to put the phone on speaker. Press 1 or say "ready". Press 9 to be called another time.
2. **Level check (first call).** An adaptive walk over the phone-adapted ASER ladder: adding, taking away, groups of, sharing. It starts in the middle and moves up or down. A right answer counts only when the child can say how they worked it out, as in the trial.
3. **Warm-up (later calls).** One problem from last time.
4. **Practice at the right level.** Six story problems with spoons, stones, mangoes and coins, so the child can use real objects. Three right out of four moves up a step; two misses in a row move down.
5. **Mistakes become hints.** The engine names the likely slip from the numbers alone: not borrowing (52 − 17 → 45), dropping a carried ten, adding instead of taking away, swapped digits, one group too many, a remainder bigger than the divisor, and more. The first wrong answer gets one short hint aimed at that slip; the second gets the worked answer.
6. **Parent minute.** What the child solved, how many on the first try, what they can do now, and one problem to try together this week. Press 1 to keep the same time next week.
7. **After the call.** The session result goes to the teacher dashboard: level, problems, slips, explanations, reply times.

## Talking to children on a phone

| Situation | What Number Line does |
|---|---|
| The child answers before the question ends | ConversationRelay's `interrupt` message says how much of the question was spoken (`utteranceUntilInterrupt`). If both numbers and the question were heard, the answer counts ("Quick thinking!"). If not, the tutor says "Wait, there's more!" and finishes the question. |
| Thinking time | Silence is not an error. After about 20 s: "Take your time." After 50 s: "Would you like a hint?" At 2 minutes (the trial's cap), it moves on; in practice it also gives the worked answer. |
| Fourteen or forty? | When an answer falls in a sound-alike pair (13/30 … 19/90) and the other reading is the right answer, the tutor asks the child to type it on the keypad. Digits said one at a time ("two three") are checked the same way. |
| "Twenty… three" | When a reply ends on a tens word and the answer could be longer, the tutor waits 1.2 s to join it with the next reply. |
| Keypad | Type the digits, then #. Star repeats the question, 0 gives a hint, # on its own pauses. |
| Off-script moments | "She went to the bathroom" pauses; "I don't know" gives a hint; "say that again" repeats; anything else is gently steered back to the question. |
| A slow or missing language model | Every turn has a template. The model only phrases hints and reads explanations, with a 1.5 s first-token timeout for hints and 1.8 s for reading an explanation. It never decides what is right, and a guard drops any sentence that would say the answer. |

## Twilio features used

| Feature | Where |
|---|---|
| `<Connect action>` + `<ConversationRelay>` with `welcomeGreeting`, `dtmfDetection` and `<Parameter>` (learner, direction) | [src/twiml.mjs](src/twiml.mjs), [server/app.mjs](server/app.mjs) |
| WebSocket messages in: `setup`, `prompt`, `dtmf`, `interrupt`, `error` | [src/protocol.mjs](src/protocol.mjs), [src/session.mjs](src/session.mjs) |
| WebSocket messages out: streamed `text` tokens with `last` and `interruptible`, `play`, `end` with `handoffData` | [src/session.mjs](src/session.mjs) |
| `play`: a short chime after a right answer, synthesised in code | [src/chime.mjs](src/chime.mjs) |
| REST `Calls` with `MachineDetection`, `TimeLimit` and status callbacks | [src/twilio-rest.mjs](src/twilio-rest.mjs) |
| X-Twilio-Signature on every webhook and on the WebSocket handshake (checked against vectors from the official twilio library) | [src/signature.mjs](src/signature.mjs) |

## Run it locally

Node 22 or later.

```
npm install
npm test          # unit and integration tests
npm run sim       # four simulated calls, transcripts printed
npm run sim -- --calls 200 --quiet   # soak test
npm run sim -- --model              # same calls, with the language model from .env
npm start         # server on http://localhost:8080
```

With no settings the server runs on templates only, with signature checks off (local use only). The dashboard is at `/dashboard` and opens without a login from localhost.

## Connect a real Twilio number

1. Copy `.env.example` to `.env` and fill it in. `PUBLIC_BASE_URL` must be the public https address of the server.
2. In the Twilio Console, accept the AI/ML features addendum (Voice > Settings > Privacy & Security), which ConversationRelay needs.
3. Set your number's "A call comes in" webhook to `POST https://YOUR-HOST/voice/incoming`.
4. Enable the countries you will call in Voice > Settings > Geographic Permissions.
5. Optional: any OpenAI-compatible chat endpoint in `LLM_BASE_URL`, `LLM_API_KEY` and `LLM_MODEL` turns on model hints.

## Deploy

- **Render:** `render.yaml` is a ready Blueprint (WebSockets work on Render web services). The free plan sleeps after 15 idle minutes, and a sleeping server misses calls. Either point an uptime pinger at `/health` every 10 minutes or choose the Starter plan.
- **Anywhere else:** `Dockerfile` (Node 22, port 8080, health check on `/health`).
- The JSON store lives in `data/`. On hosts with a temporary disk it resets on restart; the demo learners are seeded on every boot.

## Configuration

| Variable | Purpose |
|---|---|
| `PUBLIC_BASE_URL` | Public https URL; the relay URL is derived from it |
| `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, `TWILIO_PHONE_NUMBER` | Outbound calls and signature checks |
| `LLM_BASE_URL`, `LLM_API_KEY`, `LLM_MODEL` | Optional language model (OpenAI-compatible) |
| `TRY_ACCESS_CODE` | Code for the "we call you" page |
| `MAX_CALL_MINUTES` | Hard cap per call (default 12); also sent to Twilio as `TimeLimit` |
| `DAILY_OUTBOUND_CAP`, `ALLOWED_DIAL_PREFIXES` | Spend guard for outbound calls |
| `DASHBOARD_USER`, `DASHBOARD_PASSWORD` | Dashboard login; without them the dashboard opens only from localhost |
| `DATA_DIR` | Where learners and sessions are stored |

## Safety, privacy and cost

- The tutor always says it is automated, and the consent line cannot be talked over.
- Stored per learner: first name, grade, level, the parent's phone number (masked everywhere in the dashboard) and session results. No audio is stored.
- The "we call you" page needs an access code, dials only allowed country prefixes, waits 10 minutes before calling the same number again, stops after a daily cap, and locks a caller out after ten wrong codes.
- Every call has a hard time limit on our side, and outbound calls also carry Twilio's `TimeLimit`.

## Project layout

```
server/app.mjs        webhooks, relay WebSocket, try-it and dashboard API
src/session.mjs       the call state machine
src/engine/           levels, problems, answers, misconceptions (deterministic)
src/tutor/            templates, model client, guard, intent
public/               try-it page and teacher dashboard
tools/sim.mjs         keyless call simulator
tests/                node:test suites
```

## Team

Ayush Jaiswal and Ayush Srivastava.

## License

MIT. See [LICENSE](LICENSE).
