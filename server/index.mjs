// Start the Number Line server: node server/index.mjs (reads .env if present).
import path from "node:path";
import { fileURLToPath } from "node:url";
import { loadEnvFile, readConfig } from "../src/config.mjs";
import { createStore } from "../src/store.mjs";
import { createLlm } from "../src/tutor/llm.mjs";
import { createApp } from "./app.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const env = { ...loadEnvFile(path.join(root, ".env")), ...process.env };
const config = readConfig(env);
const store = createStore(path.resolve(root, config.dataDir));
const llm = createLlm(config.llm);
const app = createApp({ config, store, llm });

const port = await app.listen(config.port);
console.log(`Number Line listening on http://localhost:${port}`);
console.log(`  public URL: ${config.publicBaseUrl || "(not set: Twilio cannot reach this server yet)"}`);
console.log(`  signatures: ${config.verifySignatures ? "checked" : "NOT checked (no TWILIO_AUTH_TOKEN; local use only)"}`);
console.log(`  language model: ${llm.enabled ? config.llm.model : "off (templates only)"}`);

for (const sig of ["SIGINT", "SIGTERM"]) {
  process.on(sig, async () => {
    await app.close();
    process.exit(0);
  });
}
