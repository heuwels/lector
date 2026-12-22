import type { LLMProvider, CompletionOptions, LLMTask, LLMUsageEvent } from './types';
import { LLMTruncatedError } from './errors';

const DEFAULT_URL = 'http://localhost:11434';
const DEFAULT_TIMEOUT_MS = 60_000;

/**
 * The smallest output budget we send to a model that we did not pin. A
 * reasoning model (DeepSeek in thinking mode, gpt-oss, Qwen3 and others)
 * counts its hidden thinking against max_tokens. With the 32-token gloss
 * budget, the thinking used every token and the answer came back empty
 * (#628). Only the task models that the deployment pins, which have thinking
 * off, keep the exact small budget that the Free cost model needs.
 */
export const MIN_UNPINNED_OUTPUT_TOKENS = 2048;

/**
 * The tasks where the reader waits for a few words. For these tasks we ask a
 * model that we did not pin for the least thinking that it supports. In a live
 * test through OpenRouter (2026-12-19), DeepSeek with thinking off gave a gloss
 * in 0.6 s, against 1.9 s with its default thinking. gpt-oss-120b gave one in
 * 1.0 s with minimal thinking, against 2.8 s.
 */
const QUICK_TASKS: ReadonlySet<LLMTask> = new Set([
  'word-gloss',
  'phrase-simple',
  'context-simple',
  'simplify',
]);

type RequestFields = Record<string, unknown>;

/**
 * The request fields that ask for less thinking, from the least thinking to
 * none of our fields. No one field works for each backend, and some models
 * cannot turn thinking off: gpt-oss answers HTTP 400 to "none". A backend that
 * refuses one step gets the next step. The last step sends no field, which is
 * the request that we sent before.
 */
export function quickReasoningSteps(
  baseUrl: string,
  profile: OpenAICompatibleProfile,
): RequestFields[] {
  if (profile === 'openrouter') {
    return [{ reasoning: { effort: 'none' } }, { reasoning: { effort: 'minimal' } }, {}];
  }
  let host = '';
  try {
    host = new URL(baseUrl).hostname;
  } catch {
    // A base URL that does not parse gets the generic steps.
  }
  // DeepSeek has its own switch. Its `reasoning_effort` cannot turn thinking off.
  if (host === 'api.deepseek.com') return [{ thinking: { type: 'disabled' } }, {}];
  // Groq, OpenAI and Ollama read `reasoning_effort`. Ollama maps "none" to the
  // lowest level of a model that cannot turn thinking off.
  return [{ reasoning_effort: 'none' }, { reasoning_effort: 'low' }, {}];
}

/** A backend refuses a request field that it does not support with one of these. */
function refusesRequestField(status: number): boolean {
  return status === 400 || status === 422;
}

/**
 * The step that a backend accepted for a model, by base URL and model. The next
 * request starts at that step, so a refusal costs one extra request for each
 * model in the life of the process.
 */
const acceptedQuickStep = new Map<string, number>();

/** For tests. */
export function resetQuickReasoningSteps(): void {
  acceptedQuickStep.clear();
}

/**
 * The waits before each retry of a rate-limited or failed request. A 429 from
 * a shared upstream pool (OpenRouter's Google AI Studio pool for Gemini
 * Flash-Lite, for example) comes back in about half a second, and a second try
 * a moment later usually works. Retry only before the response starts, so the
 * reader never sees a partial answer twice.
 */
const DEFAULT_RETRY_DELAYS_MS = [300, 800];

function retryableStatus(status: number): boolean {
  return status === 429 || status >= 500;
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export type OpenAICompatibleProfile = 'generic' | 'openrouter';

export interface OpenAICompatibleOptions {
  baseUrl?: string;
  model?: string;
  apiKey?: string;
  timeoutMs?: number;
  /** Opt into request fields verified for a specific API/model pair. */
  profile?: OpenAICompatibleProfile;
  /** Server-owned model overrides. Never pass these to a BYOK provider. */
  taskModels?: Partial<Record<LLMTask, string>>;
  /** Text-free structured-attempt sink. Defaults to console.info. */
  usageLogger?: (event: LLMUsageEvent) => void;
  /** Waits before each retry of a 429 or 5xx response. [] turns retries off. */
  retryDelaysMs?: number[];
}

interface ProviderUsage {
  promptTokens?: number;
  completionTokens?: number;
  reasoningTokens?: number;
  totalTokens?: number;
}

/**
 * One provider for every OpenAI-compatible HTTP backend — Ollama, LM Studio,
 * Apfel, vLLM, llama.cpp, LiteLLM, etc. They all expose `/v1/chat/completions`
 * and `/v1/models`, so a single endpoint + optional API key + model name is all
 * we need. (Anthropic stays separate: it has OAuth, the Agent SDK path, and
 * per-task models — none of which fit this shape.)
 */
export class OpenAICompatibleProvider implements LLMProvider {
  name = 'openai';
  readonly model: string;
  private baseUrl: string;
  private apiKey?: string;
  private timeoutMs: number;
  private profile: OpenAICompatibleProfile;
  private taskModels: Partial<Record<LLMTask, string>>;
  private usageLogger: (event: LLMUsageEvent) => void;
  private retryDelaysMs: number[];

  constructor(options?: OpenAICompatibleOptions) {
    this.baseUrl = (options?.baseUrl || process.env.OPENAI_COMPAT_URL || DEFAULT_URL).replace(
      /\/$/,
      '',
    );
    this.model = options?.model || process.env.OPENAI_COMPAT_MODEL || '';
    this.apiKey = options?.apiKey || process.env.OPENAI_COMPAT_API_KEY || undefined;
    this.timeoutMs = options?.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    this.profile = options?.profile ?? 'generic';
    this.taskModels = { ...(options?.taskModels ?? {}) };
    this.usageLogger =
      options?.usageLogger ?? ((event) => console.info('[llm-attempt]', JSON.stringify(event)));
    this.retryDelaysMs = options?.retryDelaysMs ?? DEFAULT_RETRY_DELAYS_MS;
  }

  private headers(): Record<string, string> {
    const h: Record<string, string> = { 'Content-Type': 'application/json' };
    if (this.apiKey) h.Authorization = `Bearer ${this.apiKey}`;
    return h;
  }

  modelForTask(task?: LLMTask): string {
    return (task && this.taskModels[task]) || this.model;
  }

  /**
   * A pinned task runs on a model that we verified with our plain request. The
   * simplify model is a free choice of the operator, and it can be a model that
   * thinks by default. So that task still asks for the least thinking.
   */
  private isPinned(task?: LLMTask): boolean {
    return Boolean(task && task !== 'simplify' && this.taskModels[task]);
  }

  /** The max_tokens value to send. See MIN_UNPINNED_OUTPUT_TOKENS. */
  private outputBudget(options: CompletionOptions): number {
    if (this.isPinned(options.task)) return options.maxTokens;
    return Math.max(options.maxTokens, MIN_UNPINNED_OUTPUT_TOKENS);
  }

  private usesMaxCompletionTokens(model: string): boolean {
    // OpenRouter's route capability filter still advertises max_tokens for
    // several catalog models. GPT-5 is the model we have verified requires the
    // newer field; using it gateway-wide can make require_parameters reject
    // otherwise valid Gemini/Mistral/Gemma routes.
    // BYOK model IDs are allowlisted exactly; future GPT-5 variants must be
    // evaluated and added deliberately rather than inheriting this implicitly.
    return this.profile === 'openrouter' && model === 'openai/gpt-5';
  }

  private parseUsage(raw: unknown): ProviderUsage | undefined {
    if (!raw || typeof raw !== 'object') return undefined;
    const usage = raw as Record<string, unknown>;
    const details =
      usage.completion_tokens_details && typeof usage.completion_tokens_details === 'object'
        ? (usage.completion_tokens_details as Record<string, unknown>)
        : undefined;
    const number = (value: unknown) =>
      typeof value === 'number' && Number.isFinite(value) ? value : undefined;
    return {
      promptTokens: number(usage.prompt_tokens),
      completionTokens: number(usage.completion_tokens),
      reasoningTokens: number(details?.reasoning_tokens),
      totalTokens: number(usage.total_tokens),
    };
  }

  private emitAttempt(
    options: CompletionOptions,
    model: string,
    startedAt: number,
    success: boolean,
    usage?: ProviderUsage,
  ): void {
    const usageAvailable =
      usage !== undefined && Object.values(usage).some((value) => value !== undefined);
    const event: LLMUsageEvent = {
      task: options.task,
      model,
      attempt: options.attempt ?? 1,
      latencyMs: Math.max(0, Date.now() - startedAt),
      success,
      usageAvailable,
      ...(usageAvailable ? usage : {}),
    };
    try {
      options.onUsage?.(event);
    } catch {
      // Observability must never turn a successful provider call into a 500.
    }
    try {
      this.usageLogger(event);
    } catch {
      // Ditto for a deployment-provided logger.
    }
  }

  private async fetchWithTimeout(url: string, init: RequestInit): Promise<Response> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);
    try {
      return await fetch(url, { ...init, signal: controller.signal });
    } finally {
      clearTimeout(timer);
    }
  }

  /**
   * POST a chat completion. Retry a 429 or 5xx response after each wait in
   * retryDelaysMs, and return the last response. A network error or a
   * timeout is not retried.
   */
  private async postCompletion(body: Record<string, unknown>): Promise<Response> {
    const init: RequestInit = {
      method: 'POST',
      headers: this.headers(),
      body: JSON.stringify(body),
    };
    for (const delay of this.retryDelaysMs) {
      const response = await this.fetchWithTimeout(`${this.baseUrl}/v1/chat/completions`, init);
      if (!retryableStatus(response.status)) return response;
      await response.body?.cancel().catch(() => {});
      await sleep(delay);
    }
    return this.fetchWithTimeout(`${this.baseUrl}/v1/chat/completions`, init);
  }

  /**
   * Send a request. For a quick task on a model that we did not pin, ask for
   * the least thinking that the backend accepts. See quickReasoningSteps.
   */
  private async postForTask(
    body: Record<string, unknown>,
    options: CompletionOptions,
    model: string,
  ): Promise<Response> {
    if (this.isPinned(options.task) || !options.task || !QUICK_TASKS.has(options.task)) {
      return this.postCompletion(body);
    }
    const steps = quickReasoningSteps(this.baseUrl, this.profile);
    const key = `${this.baseUrl}\n${model}`;
    for (let step = acceptedQuickStep.get(key) ?? 0; ; step++) {
      const response = await this.postCompletion({ ...body, ...steps[step] });
      const isLast = step >= steps.length - 1;
      if (response.ok || isLast || !refusesRequestField(response.status)) {
        if (response.ok) acceptedQuickStep.set(key, step);
        return response;
      }
      await response.body?.cancel().catch(() => {});
    }
  }

  private async requestCompletion(options: CompletionOptions): Promise<string> {
    const startedAt = Date.now();
    const maxTokens = this.outputBudget(options);
    const selectedModel = this.modelForTask(options.task);
    const body: Record<string, unknown> = { model: selectedModel, messages: options.messages };
    if (this.usesMaxCompletionTokens(selectedModel)) body.max_completion_tokens = maxTokens;
    else body.max_tokens = maxTokens;
    // No response_format value works across every compatible backend: LM Studio
    // rejects json_object and Ollama ignores json_schema. Keep prompt-driven JSON
    // as the default, and use server-side JSON only for an explicitly
    // known-capable endpoint.
    if (this.profile === 'openrouter' && options.responseFormat === 'json-object') {
      body.response_format = { type: 'json_object' };
      body.provider = { require_parameters: true };
      if (selectedModel === 'openai/gpt-5' && options.task === 'phrase-rich') {
        // Keep the quality-affecting reasoning override on the observed phrase
        // path; other tasks retain the model default until separately evaluated.
        body.reasoning = { effort: 'minimal' };
      }
    }

    // Gemini 2.5 Flash-Lite defaults to thinking disabled. Do not send a
    // reasoning option for the bounded 32/48-token translation paths: asking
    // OpenRouter for even "minimal" reasoning enables a much larger thinking
    // budget and defeats both the output ceiling and the Free-tier cost model.

    let actualModel = selectedModel;
    let usage: ProviderUsage | undefined;
    try {
      const response = await this.postForTask(body, options, selectedModel);

      if (!response.ok) {
        const error = await response.text();
        throw new Error(`LLM provider error: ${error}`);
      }

      const data = await response.json();
      if (typeof data.model === 'string' && data.model) actualModel = data.model;
      usage = this.parseUsage(data.usage);
      if (data.error) {
        const detail = data.error.message || data.error.code || 'Unknown provider error';
        throw new Error(`LLM provider error: ${detail}`);
      }
      const choice = data.choices?.[0];
      if (choice?.error || choice?.finish_reason === 'error') {
        const detail =
          choice?.error?.message || choice?.native_finish_reason || 'Unknown provider error';
        throw new Error(`LLM provider error: ${detail}`);
      }
      if (
        (options.responseFormat === 'json-object' || options.responseFormat === 'json-array') &&
        choice?.finish_reason === 'length'
      ) {
        throw new LLMTruncatedError(maxTokens);
      }
      this.emitAttempt(options, actualModel, startedAt, true, usage);
      return choice?.message?.content || '';
    } catch (error) {
      this.emitAttempt(options, actualModel, startedAt, false, usage);
      throw error;
    }
  }

  async complete(options: CompletionOptions): Promise<string> {
    return this.requestCompletion(options);
  }

  /**
   * Stream a completion via `stream: true`. The server sends SSE frames
   * (`data: {json}\n\n`, terminated by `data: [DONE]`); we parse each line,
   * pull `choices[0].delta.content`, and yield it. Note fetchWithTimeout only
   * bounds the time-to-headers — once the response resolves the abort timer is
   * cleared, so a long stream body isn't cut off mid-generation.
   */
  async *stream(options: CompletionOptions): AsyncGenerator<string> {
    const startedAt = Date.now();
    const selectedModel = this.modelForTask(options.task);
    const body: Record<string, unknown> = {
      model: selectedModel,
      messages: options.messages,
      stream: true,
    };
    const maxTokens = this.outputBudget(options);
    if (this.usesMaxCompletionTokens(selectedModel)) body.max_completion_tokens = maxTokens;
    else body.max_tokens = maxTokens;
    if (this.profile === 'openrouter') {
      body.stream_options = { include_usage: true };
    }

    let actualModel = selectedModel;
    let usage: ProviderUsage | undefined;
    let reader: ReadableStreamDefaultReader<Uint8Array> | undefined;
    let produced = false;
    try {
      const response = await this.postForTask(body, options, selectedModel);

      if (!response.ok || !response.body) {
        const error = response.ok
          ? 'no response body'
          : await response.text().catch(() => `HTTP ${response.status}`);
        throw new Error(`LLM provider error: ${error}`);
      }

      reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        // SSE frames are newline-delimited; process every complete line and
        // keep the trailing partial in the buffer for the next chunk.
        let nl: number;
        while ((nl = buffer.indexOf('\n')) !== -1) {
          const line = buffer.slice(0, nl).trim();
          buffer = buffer.slice(nl + 1);
          if (!line.startsWith('data:')) continue; // skip blank lines / comments
          const data = line.slice(5).trim();
          if (data === '[DONE]') {
            this.emitAttempt(options, actualModel, startedAt, true, usage);
            return;
          }
          try {
            const json = JSON.parse(data);
            if (typeof json.model === 'string' && json.model) actualModel = json.model;
            const frameUsage = this.parseUsage(json.usage);
            if (frameUsage) usage = frameUsage;
            if (json.error) {
              const detail = json.error.message || json.error.code || 'Unknown provider error';
              throw new Error(`LLM provider error: ${detail}`);
            }
            const choice = json.choices?.[0];
            const delta = choice?.delta?.content;
            if (delta) {
              produced = true;
              yield delta as string;
            }
            // A reasoning model can use the full budget on its thinking and
            // send no answer. Report that, and do not end with an empty gloss.
            if (choice?.finish_reason === 'length' && !produced) {
              throw new LLMTruncatedError(maxTokens, false);
            }
          } catch (error) {
            if (
              error instanceof LLMTruncatedError ||
              (error instanceof Error && error.message.startsWith('LLM provider error:'))
            ) {
              throw error;
            }
            // keep-alive ping or non-JSON line — ignore
          }
        }
      }
      this.emitAttempt(options, actualModel, startedAt, true, usage);
    } catch (error) {
      this.emitAttempt(options, actualModel, startedAt, false, usage);
      throw error;
    } finally {
      reader?.releaseLock();
    }
  }

  async healthCheck(): Promise<{ ok: boolean; error?: string }> {
    try {
      const response = await this.fetchWithTimeout(`${this.baseUrl}/v1/models`, {
        method: 'GET',
        headers: this.headers(),
      });
      if (!response.ok) {
        return { ok: false, error: `Provider returned ${response.status}` };
      }
      return { ok: true };
    } catch {
      return { ok: false, error: `Cannot reach LLM provider at ${this.baseUrl}` };
    }
  }

  /** Model identifiers the endpoint reports (loaded or available). Empty list on a server that doesn't enumerate. */
  async listModels(): Promise<string[]> {
    const response = await this.fetchWithTimeout(`${this.baseUrl}/v1/models`, {
      method: 'GET',
      headers: this.headers(),
    });
    if (!response.ok) {
      const error = await response.text();
      throw new Error(`/v1/models error: ${error}`);
    }
    const data = await response.json();
    const items: unknown[] = Array.isArray(data?.data) ? data.data : [];
    return items
      .map((item) =>
        typeof item === 'object' && item && 'id' in item
          ? String((item as { id: unknown }).id)
          : '',
      )
      .filter((id) => id.length > 0);
  }
}
