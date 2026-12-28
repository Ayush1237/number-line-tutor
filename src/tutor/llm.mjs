// Minimal client for any OpenAI-compatible chat completions endpoint (OpenAI, Gemini's
// OpenAI-compatible endpoint, Groq, Together, a local server...). Streaming and JSON calls,
// both with hard timeouts so a slow model can never stall a phone call.

export class LlmTimeout extends Error {
  constructor(stage) {
    super(`model timed out (${stage})`);
    this.name = "LlmTimeout";
    this.stage = stage;
  }
}

function joinUrl(base, path) {
  return `${base.replace(/\/+$/, "")}${path}`;
}

function linkedAbort(outer) {
  const controller = new AbortController();
  if (outer) {
    if (outer.aborted) controller.abort(outer.reason);
    else outer.addEventListener("abort", () => controller.abort(outer.reason), { once: true });
  }
  return controller;
}

export function createLlm({ baseUrl, apiKey, model, fetchImpl = globalThis.fetch, firstTokenMs = 1500, totalMs = 6000 } = {}) {
  const enabled = Boolean(baseUrl && apiKey && model);

  function request(body, signal) {
    return fetchImpl(joinUrl(baseUrl, "/chat/completions"), {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${apiKey}` },
      body: JSON.stringify({ model, ...body }),
      signal,
    });
  }

  // Yields text deltas as they arrive. Throws LlmTimeout if the first token is late
  // or the whole reply takes too long; throws on HTTP errors.
  async function* stream(messages, { signal, maxTokens = 120, temperature = 0.5 } = {}) {
    if (!enabled) throw new Error("model not configured");
    const controller = linkedAbort(signal);
    let stage = "first-token";
    const firstTimer = setTimeout(() => controller.abort(new LlmTimeout("first-token")), firstTokenMs);
    const totalTimer = setTimeout(() => controller.abort(new LlmTimeout("total")), totalMs);
    try {
      let res;
      try {
        res = await request({ messages, stream: true, max_tokens: maxTokens, temperature }, controller.signal);
      } catch (err) {
        throw controller.signal.reason instanceof LlmTimeout ? controller.signal.reason : err;
      }
      if (!res.ok) throw new Error(`model HTTP ${res.status}`);
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffered = "";
      for (;;) {
        let chunk;
        try {
          chunk = await reader.read();
        } catch (err) {
          throw controller.signal.reason instanceof LlmTimeout ? controller.signal.reason : err;
        }
        if (chunk.done) break;
        buffered += decoder.decode(chunk.value, { stream: true });
        let nl;
        while ((nl = buffered.indexOf("\n")) >= 0) {
          const line = buffered.slice(0, nl).trim();
          buffered = buffered.slice(nl + 1);
          if (!line.startsWith("data:")) continue;
          const data = line.slice(5).trim();
          if (data === "[DONE]") return;
          let parsed;
          try {
            parsed = JSON.parse(data);
          } catch {
            continue;
          }
          const delta = parsed?.choices?.[0]?.delta?.content;
          if (typeof delta === "string" && delta.length) {
            if (stage === "first-token") {
              stage = "streaming";
              clearTimeout(firstTimer);
            }
            yield delta;
          }
        }
      }
    } finally {
      clearTimeout(firstTimer);
      clearTimeout(totalTimer);
      controller.abort();
    }
  }

  // One short JSON answer (not streamed). Returns the parsed object.
  async function json(messages, { signal, maxTokens = 120, timeoutMs = 2500 } = {}) {
    if (!enabled) throw new Error("model not configured");
    const controller = linkedAbort(signal);
    const timer = setTimeout(() => controller.abort(new LlmTimeout("json")), timeoutMs);
    try {
      let res;
      try {
        res = await request({ messages, max_tokens: maxTokens, temperature: 0 }, controller.signal);
      } catch (err) {
        throw controller.signal.reason instanceof LlmTimeout ? controller.signal.reason : err;
      }
      if (!res.ok) throw new Error(`model HTTP ${res.status}`);
      let body;
      try {
        body = await res.json();
      } catch (err) {
        throw controller.signal.reason instanceof LlmTimeout ? controller.signal.reason : err;
      }
      const content = body?.choices?.[0]?.message?.content ?? "";
      return parseJsonLoose(content);
    } finally {
      clearTimeout(timer);
      controller.abort();
    }
  }

  return { enabled, stream, json };
}

// Models sometimes wrap JSON in code fences or add a sentence; take the first {...} block.
export function parseJsonLoose(text) {
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start < 0 || end <= start) throw new Error("no JSON object in model reply");
  return JSON.parse(text.slice(start, end + 1));
}
