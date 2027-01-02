/* Calls from the page straight to the model provider that the visitor chose. There is no server in between.
   As in the released package, no system message is sent and the provider's default reasoning settings are kept.
   Replies are streamed, so that a long reply does not run into a time limit and the page can show it. */

const LONG_REPLY = 32000;   // tokens, if the limit of an Anthropic model cannot be read

// US dollars for a million tokens of input and of output, as the providers listed them on 25 December 2026 (for the models
// that were added after the example was recorded with them, on 31 December 2026), the most capable model first. Small models
// are left out, because their work often does not pass the checks of the pipeline. An Anthropic model has two more prices,
// for input that is written to Anthropic's cache and for input that is read from it: the page asks for this cache, as the
// released package does.
export const PROVIDERS = {
  openai: {
    name: "OpenAI", format: "openai", url: "https://api.openai.com/v1/chat/completions",
    models: { "gpt-6.3-astra": [8, 40], "gpt-6.2-sol": [2, 10], "gpt-5.6-sol": [5, 30] },
  },
  anthropic: {
    name: "Anthropic", format: "anthropic", url: "https://api.anthropic.com/v1/messages",
    models: { "claude-fable-5-2": [8, 40, 10, 0.2], "claude-opus-5-6": [4, 20, 5, 0.2], "claude-sonnet-5-6": [2, 10, 2.5, 0.1], "claude-fable-5": [10, 50, 12.5, 1] },
  },
  google: {
    name: "Google", format: "google", url: "https://generativelanguage.googleapis.com/v1beta/models/",
    models: { "gemini-4-carbon": [4, 20], "gemini-4-neon": [3, 15], "gemini-3.1-pro-preview": [2, 12] },
    // The Gemini 4 models think for long, and one request gives at most 65,536 tokens, thinking included. Asked again with
    // the mark that a request returned, such a model goes on where it stopped ("long decode" in Google's documentation, which
    // names these models), up to this many tokens for the whole reply. Without it, a reply that needs more ends with no text.
    long: { "gemini-4-carbon": 262144, "gemini-4-neon": 262144 },
  },
  deepseek: {
    name: "DeepSeek", format: "openai", url: "https://api.deepseek.com/chat/completions",
    // The longest reply that DeepSeek allows. Without a limit in the request a reply ends at 64,000 tokens, thinking included,
    // and each recording of the example with DeepSeek V4.1 Flash holds a reply of about 140,000.
    most: 393216,
    models: { "deepseek-v4-pro": [1.32, 3.96], "deepseek-flash": [0.3, 1.2] },      // deepseek-flash is DeepSeek's name for DeepSeek V4.1 Flash
  },
  kimi: {
    name: "Kimi", format: "openai", url: "https://api.moonshot.ai/v1/chat/completions",
    also: "https://api.moonshot.cn/v1/chat/completions",      // where a key from Kimi's platform in China is accepted
    models: { "kimi-k3.1-pro": [2, 10], "kimi-k3": [3, 15] },
  },
  openrouter: {
    name: "OpenRouter", format: "openai", url: "https://openrouter.ai/api/v1/chat/completions",
    models: {
      "openai/gpt-6.3-astra": [8, 40], "anthropic/claude-fable-5.2": [8, 40], "google/gemini-4-carbon": [4, 20], "x-ai/grok-4.7": [2, 6],
      "qwen/qwen4-max": [1.425, 4.275], "z-ai/glm-5.4": [1.4, 4.4], "mistralai/mistral-large-4-0": [0.7, 2.1],
      "qwen/qwen3.5-397b-a17b": [0.5, 3.6],
      "openai/gpt-5.6-sol": [5.5, 33], "anthropic/claude-fable-5": [10, 50], "google/gemini-3.1-pro-preview": [2, 12],
    },
  },
};
// The models that carried out the research in the paper
export const IN_PAPER = new Set(["gpt-5.6-sol", "claude-fable-5", "gemini-3.1-pro-preview"]);
// The other models with which the example was recorded
export const IN_EXAMPLE = new Set(["gemini-4-carbon", "claude-opus-5-6", "qwen3.5-397b-a17b", "deepseek-flash"]);

/** What a number of tokens costs, or null if the price of the model is not known. Of the input, `written` tokens went into
    the provider's cache and `reread` tokens came out of it; they have their own prices where a model lists them. */
export function dollars(provider, model, input, output, written = 0, reread = 0) {
  const price = PROVIDERS[provider]?.models[model];
  if (!price) return null;
  const [plain, out, toWrite = plain, toRead = plain] = price;
  return ((input - written - reread) * plain + written * toWrite + reread * toRead + output * out) / 1e6;
}

/** kind: "busy" (try again later), "lost" (the connection), "account" (key, balance, or model name),
    "refused" (the model declined), "empty" (no text; `used` holds the tokens it was billed for), or "failed" (this prompt does not work). */
export class ModelError extends Error {
  constructor(kind, message, wait) { super(message); this.kind = kind; this.wait = wait; }
}

/** The `data:` objects of an event stream, one at a time. */
async function* streamed(response) {
  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
  let rest = "";
  for (;;) {
    const { value, done } = await reader.read();
    const lines = (rest + (value || "")).split(/\r?\n/);
    rest = done ? "" : lines.pop();
    for (const line of lines) {
      const data = line.startsWith("data:") ? line.slice(5).trim() : "";
      if (data === "[DONE]") yield { ended: true };      // the end mark of the OpenAI format
      else if (data) yield JSON.parse(data);
    }
    if (done) return;
  }
}

/** What a provider says about a failure, for the visitor, who needs the reason to act on it (an organization that is not
    verified, a paper that is too long). Some providers quote the key, whole or with its middle starred out: every word that
    holds a part of it is left out, so that nothing of the key reaches the screen or a saved run. */
function said(provider, words, key) {
  const ends = [key.slice(0, 6), key.slice(-4)].filter((end) => end.length > 3);
  const clean = words.replace(/[^\s“”"'`<>(),;]+/g, (word) => (/[*•]{2}/.test(word) || ends.some((end) => word.includes(end)) ? "…" : word)).trim();
  return clean ? ` ${provider.name} says “${clean.slice(0, 240)}”` : "";
}
async function problem(response, provider, model, key) {
  let detail = "", code = "";
  try {
    const body = JSON.parse(await response.text()), error = (Array.isArray(body) ? body[0] : body)?.error;
    detail = typeof error === "string" ? error : typeof error?.message === "string" ? error.message : "";
    code = [error?.code, error?.type].filter((v) => typeof v === "string").join(" ");
  } catch { /* no readable body */ }
  const { status } = response;
  const wait = Number(response.headers.get("retry-after")) || undefined, why = said(provider, detail, key);
  if (status === 401 || status === 403 || (status === 400 && /api.?key/i.test(code + detail))) return new ModelError("account", `${provider.name} did not accept this key.${why}`);
  if (status === 402 || /insufficient|exceeded_current_quota|billing|balance/i.test(code + detail)) return new ModelError("account", `This ${provider.name} account has no balance or quota left.${why}`);
  if (status === 404) return new ModelError("account", `${provider.name} has no model named ${model} for this key.${why}`);
  if (status === 429 || status === 529 || status === 503) return new ModelError("busy", `${provider.name} is busy or limits how fast this key can ask.${why}`, wait);
  if (status >= 500 || status === 408 || status === 409) return new ModelError("lost", `${provider.name} had a problem (${status}).${why}`);
  return new ModelError("failed", `${provider.name} could not answer (${status}).${why}`);
}

const FORMATS = {
  openai: {
    request: (p, model, key, messages) => ({
      url: p.url, headers: { Authorization: "Bearer " + key },
      body: { model, messages, stream: true, stream_options: { include_usage: true }, ...(p.most ? { max_tokens: p.most } : {}) },
    }),
    read(e, out) {
      if (e.ended) out.ended = true;
      const choice = e.choices?.[0];
      if (choice?.delta?.content) out.text += choice.delta.content;
      if (choice?.delta?.refusal) out.refused = true;
      if (choice?.finish_reason) out.finish = choice.finish_reason;
      const usage = e.usage || choice?.usage;
      if (usage) { out.input = usage.prompt_tokens || 0; out.output = usage.completion_tokens || 0; }
      if (e.model) out.model = e.model;
    },
  },
  anthropic: {
    // repeated beginnings of a conversation are billed at the cache rate, as in the released package
    request: (p, model, key, messages, maxTokens) => ({
      url: p.url, headers: { "x-api-key": key, "anthropic-version": "2023-06-01", "anthropic-dangerous-direct-browser-access": "true" },
      body: {
        model, stream: true, max_tokens: maxTokens,
        messages: messages.map((m, i) => (i < messages.length - 1 ? m : { role: m.role, content: [{ type: "text", text: m.content, cache_control: { type: "ephemeral" } }] })),
      },
    }),
    read(e, out) {
      if (e.type === "message_start") {
        const u = e.message.usage || {};
        out.model = e.message.model;
        // all input, as the released package counts it; the part that was written to the cache or read from it is priced apart
        out.input = (u.input_tokens || 0) + (u.cache_creation_input_tokens || 0) + (u.cache_read_input_tokens || 0);
        if (u.cache_creation_input_tokens) out.written = u.cache_creation_input_tokens;
        if (u.cache_read_input_tokens) out.reread = u.cache_read_input_tokens;
      } else if (e.type === "content_block_delta" && e.delta.type === "text_delta") out.text += e.delta.text;
      else if (e.type === "message_delta") {
        if (e.delta.stop_reason) out.finish = e.delta.stop_reason;
        if (e.usage?.output_tokens) out.output = e.usage.output_tokens;
        if (e.delta.stop_reason === "refusal") out.refused = true;
      } else if (e.type === "message_stop") out.ended = true;
    },
  },
  google: {
    request: (p, model, key, messages, most, mark) => ({
      url: p.url + encodeURIComponent(model) + ":streamGenerateContent?alt=sse", headers: { "x-goog-api-key": key },
      // No tool is offered, and the model is told not to call one: asked to write a script that calls functions, a Gemini
      // model may try a function call instead, and then stops without text (MALFORMED_FUNCTION_CALL).
      body: {
        contents: messages.map((m) => ({ role: m.role === "user" ? "user" : "model", parts: [{ text: m.content }] })),
        toolConfig: { functionCallingConfig: { mode: "NONE" } },
        ...(p.long?.[model] ? { generationConfig: { maxOutputTokens: p.long[model] } } : {}),
        ...(mark ? { continuationToken: mark } : {}),      // the next part of a reply: the same request, with the mark of the part before
      },
    }),
    read(e, out) {
      const c = e.candidates?.[0];
      for (const part of c?.content?.parts || []) if (part.text && !part.thought) out.text += part.text;
      if (c?.finishReason) out.finish = c.finishReason;
      if (c?.continuationToken) out.mark = c.continuationToken;
      if (e.promptFeedback?.blockReason) out.refused = true;
      const u = e.usageMetadata;
      if (u) { out.input = u.promptTokenCount || 0; out.output = (u.candidatesTokenCount || 0) + (u.thoughtsTokenCount || 0); }
      if (e.modelVersion) out.model = e.modelVersion;
    },
  },
};

/** Anthropic requires an output limit: the model's own maximum, as its Models API reports it. */
const anthropicMax = new Map();
async function maxTokens(provider, model, key, signal) {
  if (provider.format !== "anthropic") return undefined;
  if (!anthropicMax.has(model)) {
    try {
      const r = await fetch(provider.url.replace(/messages$/, "models/") + encodeURIComponent(model), {
        headers: FORMATS.anthropic.request(provider, model, key, [{ role: "user", content: "" }]).headers, signal,
      });
      const most = r.ok && (await r.json()).max_tokens;
      if (most) anthropicMax.set(model, most);      // not after a key that was refused: the next key asks again
    } catch (e) { if (e.name === "AbortError") throw e; }
  }
  return anthropicMax.get(model) || LONG_REPLY;
}

// Kimi accepts a key at one of two addresses. Its list of models, which is asked for without the paper and costs nothing, tells at
// which one. The paper goes only to an address that has accepted the key, whatever else the other answers. The address is kept for
// this run and its current key.
const routes = new WeakMap();
function forgetRoute(event) { routes.delete(event.target); }
async function addressOf(provider, key, headers, signal) {
  const known = routes.get(signal);
  if (known?.key === key) return known;
  const answers = [];
  for (const url of [provider.url, provider.also]) {
    const answer = await fetch(url.replace(/chat\/completions$/, "models"), { headers, signal });
    if (!answer.ok) { answers.push(answer); continue; }
    const route = { key, url };
    if (signal && !signal.aborted) {
      signal.addEventListener("abort", forgetRoute, { once: true });
      routes.set(signal, route);
    }
    return route;
  }
  // an address that was busy or had a problem may still accept the key: the run asks again later, as after any such answer
  return { refused: answers.find(({ status }) => status !== 401 && status !== 403) || answers.at(-1) };
}
async function send(provider, key, { url, headers, body }, signal) {
  const to = provider.also ? await addressOf(provider, key, headers, signal) : { url };
  return to.refused || fetch(to.url, { method: "POST", headers: { "Content-Type": "application/json", ...headers }, body: JSON.stringify(body), signal });
}

/** One model call. onText gets the reply so far. Returns { text, model, finish, input, output, ms }. */
export async function callModel({ provider: id, model, key, messages, signal, onText }) {
  const provider = PROVIDERS[id], format = FORMATS[provider.format], began = performance.now();
  const most = await maxTokens(provider, model, key, signal);
  const out = { text: "", model, finish: "", input: 0, output: 0, refused: false };
  // A reply can come in several parts (PROVIDERS.google.long): a request that ends with CONTINUATION and a mark is followed by
  // the same request with that mark, and the text of the parts is joined. Every part is paid for, so their tokens add up.
  const before = { input: 0, output: 0 };      // what the parts before the current one used
  for (let mark = "", part = 0; ; part++) {
    const request = format.request(provider, model, key, messages, most, mark);
    let response;
    try {
      response = await send(provider, key, request, signal);
    } catch (e) {
      if (e.name === "AbortError") throw e;
      throw new ModelError("lost", `The browser could not reach ${provider.name}. Check the connection and any extension that blocks requests.`);
    }
    if (!response.ok) throw await problem(response, provider, model, key);
    Object.assign(out, { finish: "", mark: "", input: 0, output: 0 });
    try {
      for await (const event of streamed(response)) {
        const error = event.error || event.choices?.[0]?.error;
        if (error) {
          const words = typeof error === "string" ? error : `${error.type || ""} ${error.message || ""}`, busy = /rate_limit|overloaded/i.test(words);
          throw new ModelError(busy ? "busy" : "lost", (busy
            ? `${provider.name} is busy or limits how fast this key can ask.`
            : `${provider.name} stopped with an error.`) + said(provider, words, key));
        }
        const length = out.text.length;
        format.read(event, out);
        if (out.text.length > length) onText?.(out.text);
      }
    } catch (e) {
      if (e.name === "AbortError" || e instanceof ModelError) throw e;
      throw new ModelError("lost", `The connection to ${provider.name} was lost during a reply.`);
    }
    if (out.finish !== "CONTINUATION" || !out.mark || out.refused || part >= 15) break;
    before.input += out.input;
    before.output += out.output;
    mark = out.mark;
  }
  out.input += before.input;
  out.output += before.output;
  if (out.refused) {
    // A provider can bill a request that the model declined. What it says the request used counts, as for a reply without text.
    const declined = new ModelError("refused", `${model} declined to answer.`);
    declined.used = { input: out.input, output: out.output, written: out.written || 0, reread: out.reread || 0 };
    throw declined;
  }
  // A reply ends with the reason why it stopped or with the provider's end mark. A stream that closes without either was
  // cut off on the way: what arrived is not the whole reply, so the call counts as a lost connection and is made again.
  if (!out.finish && !out.ended) throw new ModelError("lost", `The connection to ${provider.name} was lost during a reply.`);
  // A provider that does not say how many tokens it used: about one token for 3.8 characters, so that the cost and the limit still work.
  const guess = (characters) => Math.ceil(characters / 3.8);
  if (!out.input) out.input = guess(messages.reduce((sum, m) => sum + String(m.content).length, 0));
  if (!out.output) out.output = guess(out.text.length);
  if (!out.text.trim()) {
    // A reply without text is paid for as well (a model can think and then write nothing), so the error says what it used.
    // the reason that the model gave for stopping is named when it says more than that the reply was over
    const reason = out.finish && !/^(stop|end_turn)$/i.test(out.finish) ? ` The reason it gave for stopping: ${String(out.finish).slice(0, 40)}.` : "";
    const empty = new ModelError("empty", `${model} returned an empty reply.${reason}`);
    empty.finish = String(out.finish || "");
    empty.used = { input: out.input, output: out.output, written: out.written || 0, reread: out.reread || 0 };
    throw empty;
  }
  const { refused, ended, mark, ...reply } = out;
  return { ...reply, ms: Math.round(performance.now() - began) };
}
