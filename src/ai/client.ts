/**
 * Purpose: Provides an optional, fault-tolerant client interface for the configured AI provider.
 */

import "server-only";
import { readJson } from "@/lib/http";

export type AiUsage = { tokens?: number; microdollars?: number };
type ProviderDiagnostic = { upstreamStatus: number; reason: string; retryAfterSeconds?: number };
export class AiProviderError extends Error {
  constructor(message: string, readonly status = 503, readonly usage?: AiUsage, readonly diagnostic?: ProviderDiagnostic) { super(message); }
}
export type AiModel = { id: string; prompt: number; completion: number; context: number };
export type AiKeyBudget = { limit?: number; remaining?: number; reset?: string };
export type AiProvider = {
  models(signal?: AbortSignal, key?: string): Promise<AiModel[]>;
  test(key: string, signal?: AbortSignal): Promise<AiKeyBudget>;
  complete(input: { key: string; model: AiModel; instruction: string; context: unknown; schema: object;
    maxTokens: number; zeroRetention: boolean; onDispatch?: () => void; signal?: AbortSignal; onProgress?: (characters: number) => void;
    onPartial?: (content: string) => void }): Promise<{ content: unknown; usage: AiUsage }>;
};
export type ProviderName = "openrouter" | "sandbase";
const origins = { openrouter: "https://openrouter.ai/api/v1", sandbase: "https://api.sandbase.ai/v1" };
export const sandModel = "deepseek/deepseek-v4.1-flash:free";
export const sandPrivacy = "Strict privacy requires verified zero data retention. This provider cannot confirm it. Ask the owner to review AI settings.";
export function platformProvider(): ProviderName {
  const name = process.env.AI_PROVIDER?.trim() || "openrouter";
  if (name !== "openrouter" && name !== "sandbase") throw new AiProviderError("Choose a supported deployment AI provider.");
  if (process.env.AI_BASE_URL?.trim() && process.env.AI_BASE_URL.trim() !== origins[name]) throw new AiProviderError("The configured AI origin does not match the selected provider.");
  return name;
}
export function platformCredential(name: ProviderName) {
  const active = platformProvider();
  if (name === active && process.env.AI_PROVIDER?.trim()) {
    const key = process.env.AI_API_KEY?.trim();
    if (name === "sandbase" && key && key === process.env.OPENROUTER_API_KEY?.trim()) {
      throw new AiProviderError("Configure separate credentials for each provider.");
    }
    return { key, model: process.env.AI_MODEL?.trim() || "" };
  }
  return name === "openrouter" ? { key: process.env.OPENROUTER_API_KEY?.trim(), model: process.env.OPENROUTER_MODEL?.trim() || "" } : { model: "" };
}
const obj = (value: unknown) => value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
const price = (value: unknown) => typeof value === "string" && /^\d+(?:\.\d+)?$/.test(value) ? Number(value) : NaN;
function usageOf(value: unknown): AiUsage {
  const meta = obj(value);
  return { tokens: typeof meta.total_tokens === "number" && Number.isSafeInteger(meta.total_tokens)
    && meta.total_tokens >= 0 && meta.total_tokens <= 1_000_000 ? meta.total_tokens : undefined,
  microdollars: typeof meta.cost === "number" && Number.isFinite(meta.cost) && meta.cost >= 0 && meta.cost < 1000
    ? Math.ceil(meta.cost * 1_000_000) : undefined };
}

async function readStructuredStream(response: Response, expectedModel: string, progress: (characters: number) => void,
  signal?: AbortSignal, deadline?: AbortSignal, partial?: (content: string) => void) {
  const reader = response.body?.getReader();
  if (!reader) throw new AiProviderError("The provider returned an empty stream.", 502);
  const decoder = new TextDecoder();
  let buffer = "", content = "", bytes = 0, finished = false, successful = false;
  let usage: AiUsage = {};
  let lastPartial = 0;
  try {
    while (!finished) {
      const part = await reader.read();
      if (part.done) break;
      bytes += part.value.byteLength;
      if (bytes > 512 * 1024) throw new Error();
      buffer += decoder.decode(part.value, { stream: true });
      const lines = buffer.split("\n");
      buffer = lines.pop() ?? "";
      for (const line of lines) {
        if (!line.startsWith("data:")) continue;
        const payload = line.slice(5).trim();
        if (payload === "[DONE]") { finished = true; break; }
        const frame = obj(JSON.parse(payload));
        if (frame.usage) usage = usageOf(frame.usage);
        if (frame.error) throw providerFailure(Number(obj(frame.error).code) || 502, frame.error, response.headers, usage);
        if (typeof frame.model === "string" && frame.model !== expectedModel) throw new Error();
        const choice = Array.isArray(frame.choices) ? obj(frame.choices[0]) : {};
        const delta = obj(choice.delta);
        if (delta.tool_calls || delta.refusal) throw new Error();
        if (choice.finish_reason === "stop") successful = true;
        if (typeof delta.content === "string") {
          content += delta.content;
          if (content.length > 65_536) throw new Error();
          progress(content.length);
          if (partial && (Date.now() - lastPartial >= 135 || choice.finish_reason === "stop")) {
            lastPartial = Date.now();
            partial(content);
          }
        }
      }
    }
    if (!finished || !successful || !content) throw new Error();
    return { model: expectedModel, usage: { total_tokens: usage.tokens, ...(usage.microdollars !== undefined && { cost: usage.microdollars / 1_000_000 }) },
      choices: [{ finish_reason: "stop", message: { content } }] };
  } catch (error) {
    if (signal?.aborted) throw new AiProviderError("Generation cancelled.", 499, usage);
    if (deadline?.aborted) throw new AiProviderError("The provider timed out. Try a smaller source.", 503, usage);
    if (error instanceof AiProviderError) throw error;
    throw new AiProviderError("The provider did not complete a valid structured response.", 502, usage);
  } finally {
    await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}

function providerFailure(status: number, error: unknown, headers: Headers, usage?: AiUsage) {
  const raw = obj(error);
  const detail = typeof raw.message === "string" ? raw.message.slice(0, 1200) : "";
  const metadata = obj(raw.metadata);
  const retry = headers.get("retry-after") ?? "";
  const retryAfterSeconds = /^\d{1,8}$/.test(retry) ? Number(retry) : undefined;
  // Classify upstream errors without returning arbitrary provider text, headers or metadata to users.
  const reason = status === 429 ? (/free.model.*(daily|requests.per.day)|daily.*free.model/i.test(detail) ? "free-daily-limit" :
    typeof metadata.provider_name === "string" || /temporarily rate.limited upstream|provider.*capacity/i.test(detail) ? "provider-capacity" : "rate-limit")
    : /data policy|data collection|privacy setting|zero.data.retention/i.test(detail) ? "privacy-policy"
    : /max.price|price limit|pricing requirement/i.test(detail) ? "price-cap"
    : /invalid.*schema|schema.*(unsupported|invalid)|response_format.*(unsupported|invalid)/i.test(detail) ? "schema-rejected"
    : /no (?:allowed )?endpoints|no allowed providers|no providers available/i.test(detail) ? "no-eligible-route" : "upstream";
  const message = reason === "privacy-policy" ? "No OpenRouter endpoint meets the required privacy policy for this model."
    : reason === "price-cap" ? "No OpenRouter endpoint for this model meets Studio’s configured price cap."
    : reason === "schema-rejected" ? "The selected OpenRouter endpoint rejected the strict response schema."
    : reason === "no-eligible-route" ? "OpenRouter has no eligible endpoint for this model and its required parameters."
    : reason === "free-daily-limit" ? "OpenRouter’s free-model daily request allowance was reached."
    : reason === "provider-capacity" ? "The OpenRouter model provider is temporarily rate limited."
    : status === 401 ? "OpenRouter rejected the configured key. Check whether it expired or was revoked."
    : status === 403 ? "OpenRouter denied model access or a provider budget was reached. Check the configured key and model."
    : status === 402 ? "OpenRouter rejected the request because the key has insufficient credits."
    : status === 429 ? "OpenRouter rate limited this request. Its model and key limits are separate from Studio quotas."
    : status === 400 || status === 404 ? "OpenRouter could not route this model with the required output and privacy settings."
    : "OpenRouter is temporarily unavailable.";
  return new AiProviderError(message, status === 429 ? 429 : 503, usage, { upstreamStatus: status, reason, retryAfterSeconds });
}
export const freeOnly = () => process.env.NODE_ENV !== "production" || process.env.STUDIO_AI_ALLOW_PAID !== "true";
export const isFree = (model: AiModel) => model.prompt === 0 && model.completion === 0;

export function listedModels(payload: unknown): AiModel[] {
  const rows = obj(payload).data;
  if (!Array.isArray(rows)) throw new AiProviderError("OpenRouter returned an invalid model catalog.");
  return rows.flatMap((raw) => {
    const model = obj(raw);
    const pricing = obj(model.pricing);
    const modality = obj(model.architecture);
    const prompt = price(pricing.prompt), completion = price(pricing.completion);
    if (typeof model.id !== "string" || !/^[\w.-]+\/[\w.-]+(?::free)?$/.test(model.id) || /^openrouter\//.test(model.id)
      || !Array.isArray(model.supported_parameters) || !model.supported_parameters.includes("structured_outputs")
      || !Array.isArray(modality.input_modalities) || !modality.input_modalities.includes("text")
      || !Array.isArray(modality.output_modalities) || !modality.output_modalities.includes("text")
      || !Number.isFinite(prompt) || !Number.isFinite(completion)
      || Object.entries(pricing).some(([key, val]) => !["prompt", "completion", "input_cache_read"].includes(key) && price(val) !== 0)
      || typeof model.context_length !== "number" || model.context_length < 4096) return [];
    const entry = { id: model.id, prompt, completion, context: model.context_length };
    return freeOnly() && !isFree(entry) ? [] : [entry];
  });
}

export function sandMetadata(payload: unknown): AiModel {
  const model = obj(payload), card = obj(model.model_card), fields = obj(obj(model.unified_schema).properties);
  const tags = model.capability_tags;
  if (model.enabled !== true || model.type !== "llm" || model.vendor_slug !== "deepseek" || model.model_slug !== "deepseek-v4.1-flash-free" ||
    !Array.isArray(tags) || !tags.includes("structured_output") || !tags.includes("chat") || obj(fields.stream).type !== "boolean" ||
    obj(fields.response_format).type !== "object" || Number(obj(fields.max_tokens).maximum) < 3500 || !Number.isSafeInteger(obj(fields.max_tokens).maximum) ||
    price(card.prompt_token_price) !== 0 || price(card.completion_token_price) !== 0 || card.base_price !== null ||
    card.reasoning_price !== null || card.markup_ratio !== null || card.price_formula !== "usage.prompt_tokens * 0 / 1000000 + usage.completion_tokens * 0 / 1000000") {
    throw new AiProviderError("SandBase did not confirm the requested free model and required capabilities.");
  }
  // The provider does not declare a context window. Enforce a conservative local limit.
  return { id: sandModel, context: 8192, prompt: 0, completion: 0 };
}

function compatible(name: ProviderName, fetcher: typeof fetch, synthetic = false): AiProvider {
  const base = origins[name], sand = name === "sandbase";
  async function call(path: string, signal?: AbortSignal, key?: string, body?: unknown,
    stream?: { model: string; progress: (characters: number) => void; partial?: (content: string) => void }) {
    const deadline = AbortSignal.timeout(path === "/chat/completions" ? 30_000 : 8_000);
    try {
      const response = await fetcher(base + path, {
        method: body ? "POST" : "GET", redirect: "error", cache: "no-store", signal: signal ? AbortSignal.any([signal, deadline]) : deadline,
        headers: { ...(key ? { Authorization: `Bearer ${key}` } : {}), ...(body === undefined ? {} : { "Content-Type": "application/json" }) },
        body: body ? JSON.stringify(body) : undefined,
      });
      if (!response.ok) {
        const rejected = await readJson(response, 8192).catch(() => undefined);
        throw providerFailure(response.status, rejected?.ok ? obj(rejected.value).error : undefined, response.headers);
      }
      if (stream && response.headers.get("content-type")?.includes("text/event-stream")) {
        return await readStructuredStream(response, stream.model, stream.progress, signal, deadline, stream.partial);
      }
      if (stream && sand) throw new AiProviderError("SandBase did not return a streaming response.", 502);
      const result = await readJson(response, path === "/models" ? 3 * 1024 * 1024 : 128 * 1024);
      if (!result.ok) throw new AiProviderError("OpenRouter returned an unreadable or oversized response.");
      return result.value;
    } catch (error) {
      if (error instanceof AiProviderError) {
        if (sand) throw new AiProviderError(error.message.replaceAll("OpenRouter", "SandBase"), error.status, error.usage, error.diagnostic);
        throw error;
      }
      if (signal?.aborted) throw new AiProviderError("Generation cancelled.", 499);
      throw new AiProviderError(deadline.aborted ? "The provider timed out. Try a smaller source." : "Could not reach the AI provider.");
    }
  }
  const verified = new WeakSet<AiModel>();
  let cache: { models: AiModel[]; until: number } | undefined;
  return {
    async models(signal, key) {
      if (sand) {
        if (!key) return [];
        const model = sandMetadata(await call("/models/" + sandModel, signal, key));
        verified.add(model);
        return [model];
      }
      if (cache && cache.until > Date.now()) return cache.models;
      const models = listedModels(await call("/models", signal));
      cache = { models, until: Date.now() + 300_000 };
      return models;
    },
    async test(key, signal) {
      if (sand) {
        sandMetadata(await call("/models/" + sandModel, signal, key));
        return {};
      }
      const data = obj(obj(await call("/key", signal, key)).data);
      const money = (value: unknown) => typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : undefined;
      return { limit: money(data.limit), remaining: money(data.limit_remaining), reset: ["daily", "weekly", "monthly"].find((value) => value === data.limit_reset) };
    },
    async complete({ key, model, instruction, context, schema, maxTokens, zeroRetention, signal, onProgress, onPartial, onDispatch }) {
      if (sand) {
        if (zeroRetention) throw new AiProviderError(sandPrivacy, 409);
        if (!synthetic && !verified.has(model)) throw new AiProviderError("Verify model capabilities before sending context.", 409);
        if (model.id !== sandModel || !isFree(model) || maxTokens > 3500 || (synthetic && Buffer.byteLength(JSON.stringify(context)) > 2048)) throw new AiProviderError("The selected model or input is outside the supported limits.");
        if (synthetic) await this.test(key, signal);
      }
      if (freeOnly() && !isFree(model)) throw new AiProviderError("This deployment permits only free models.");
      if (signal?.aborted) throw new AiProviderError("Generation cancelled.", 499);
      onDispatch?.();
      const result = obj(await call("/chat/completions", signal, key, {
        model: model.id, max_tokens: maxTokens, ...((onProgress || onPartial) && { stream: true }),
        response_format: { type: "json_schema", json_schema: { name: "studio_test_draft", strict: true, schema } },
        ...(!sand && { provider: { require_parameters: true, allow_fallbacks: false, ...(zeroRetention && { data_collection: "deny", zdr: true }),
          max_price: { prompt: model.prompt * 1_000_000, completion: model.completion * 1_000_000, request: 0 } } }),
        messages: [{ role: "system", content: instruction }, { role: "user", content: JSON.stringify(context) }],
      }, (onProgress || onPartial) && { model: model.id, progress: onProgress ?? (() => {}), partial: onPartial }));
      const usage = usageOf(result.usage);
      const choice = Array.isArray(result.choices) ? obj(result.choices[0]) : {};
      const message = obj(choice.message);
      if (choice.finish_reason !== "stop" || typeof message.content !== "string" || message.refusal || message.tool_calls ||
        typeof result.model === "string" && result.model !== model.id) throw new AiProviderError("The model did not return a complete structured draft.", 502, usage);
      try { return { content: JSON.parse(message.content), usage }; }
      catch { throw new AiProviderError("The model returned invalid JSON.", 502, usage); }
    },
  };
}

export const openRouter = (fetcher: typeof fetch = fetch) => compatible("openrouter", fetcher);
export const aiProvider = openRouter();
const sandBase = compatible("sandbase", fetch);
export const providerFor = (name: ProviderName) => name === "sandbase" ? sandBase : aiProvider;
// Synthetic checks additionally constrain the input and verify metadata before dispatch.
export const syntheticSandBase = (fetcher: typeof fetch = fetch) => compatible("sandbase", fetcher, true);
