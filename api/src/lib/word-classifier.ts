// Background word→domain classifier. Takes a batch of known words (with optional
// translation / example context) and asks an LLM to assign each one a single
// topic domain from the fixed taxonomy in ./domains. The driver in production is
// the classify-worker; tests call this directly with a mocked provider.
//
// Design notes:
//  - The prompt is the single enforcement point for JSON: no OpenAI-compatible
//    backend honours `response_format` uniformly (LM Studio 400s on json_object,
//    Ollama ignores json_schema), so we instruct JSON in the prompt and read it
//    back with parseLooseJson() — which also strips the <think>…</think> blocks
//    that reasoning models common in LM Studio emit. We never rely on JSON mode.
//  - Validation is strict-but-lenient: out-of-enum, hallucinated, or unparseable
//    results are dropped, never guessed. A dropped word keeps domain IS NULL and
//    is retried on the next sweep — far safer than a wrong tag, since a word's
//    domain is never reclassified once set.

import { DOMAINS, GENERAL, isClassifiedDomain, type ClassifiedDomain } from './domains';
import {
  completeJson,
  getClassificationProvider,
  LLMInvalidJsonError,
  parseLooseJson,
  type LLMProvider,
} from './llm';

export interface ClassifyItem {
  word: string;
  /** Language code. The same spelling can mean different things in two languages. */
  language?: string;
  /** English gloss — the cross-language anchor; lets a local model place a word it doesn't know. */
  translation?: string;
  /** An example sentence, used only to disambiguate the intended sense. */
  sentence?: string;
}

export interface ClassifyResult {
  word: string;
  language?: string;
  domain: ClassifiedDomain;
}

/** Identity of one classified word: its spelling within its language. */
export function classifyKey(word: string, language?: string): string {
  return `${language ?? ''}\u0000${word}`;
}

/**
 * Build the enum-constrained, batched prompt. The per-domain `scope` strings in
 * DOMAINS double as the classifier hints, so the taxonomy stays the single
 * source of truth — add a domain there and the prompt updates for free.
 * Exported because the batch path (classify-worker) submits the same prompt
 * through the provider's Batch API — sync and batch classification must never
 * drift apart.
 */
export function buildClassifyPrompt(items: ClassifyItem[]): string {
  const domainLines = DOMAINS.map((d) => `- ${d.key}: ${d.scope}`).join('\n');
  const wordLines = items
    .map((it, i) => {
      const parts = [`${i + 1}. "${it.word}"`];
      if (it.language) parts.push(`language: "${it.language}"`);
      if (it.translation) parts.push(`translation: "${it.translation}"`);
      if (it.sentence) parts.push(`example: "${it.sentence}"`);
      return parts.join(' — ');
    })
    .join('\n');

  return `You are a lexical domain classifier. For each word below, choose the ONE topic domain its meaning most belongs to.

Domains:
${domainLines}
- ${GENERAL}: topic-neutral, high-frequency, or function/core words that belong to no specific topic (e.g. "the", "very", "think", "important", "water")

Rules:
- Pick exactly one domain key per word, taken verbatim from the list above.
- Classify the word's own core meaning. Use the example sentence only to disambiguate which sense is meant — never to inherit the sentence's overall topic.
- Use "${GENERAL}" for function words, very common core vocabulary, or anything topic-neutral.
- Each word states its language. Classify it in that language, even when another language spells it the same.
- Respond with ONLY a JSON array — no markdown, no commentary:
  [{"word": "<word>", "language": "<code>", "domain": "<key>"}]
- One object per input word, in the same order, with the word and language spelled exactly as given.

Words:
${wordLines}`;
}

/**
 * Output budget for one classification prompt of `count` words. The JSON itself
 * is tiny (~20 tokens/word), but local reasoning models — the LM Studio default
 * — emit a <think> block first that can dwarf it. Too small a budget truncates
 * before the JSON and loses the whole batch, so keep a roomy floor;
 * CLASSIFY_MAX_TOKENS bumps it further for an especially chatty model.
 */
export function classifyMaxTokens(count: number): number {
  const envMax = parseInt(process.env.CLASSIFY_MAX_TOKENS || '', 10);
  return envMax > 0 ? envMax : Math.min(8192, Math.max(2048, count * 64));
}

/**
 * Validate a parsed model response against the input items: strict-but-lenient
 * mapping of returned {word, domain} entries onto the exact input spellings.
 * Shared by the sync path (classifyWords) and the batch ingester so both apply
 * identical drop rules.
 */
export function selectClassifyResults(items: ClassifyItem[], parsed: unknown[]): ClassifyResult[] {
  const norm = (s: string) => s.trim().toLowerCase();
  // Normalised word → distinct exact (word, language) inputs, so the returned domain
  // UPDATEs the right knownWords row no matter how the model re-cased/echoed the word.
  const candidates = new Map<string, ClassifyItem[]>();
  for (const it of items) {
    const list = candidates.get(norm(it.word)) ?? [];
    if (!list.some((c) => classifyKey(c.word, c.language) === classifyKey(it.word, it.language))) {
      list.push(it);
    }
    candidates.set(norm(it.word), list);
  }

  const assigned = new Map<string, ClassifiedDomain>(); // classifyKey → domain, first valid wins
  for (const entry of parsed) {
    if (!entry || typeof entry !== 'object') continue;
    const rawWord = (entry as { word?: unknown }).word;
    const rawLanguage = (entry as { language?: unknown }).language;
    const rawDomain = (entry as { domain?: unknown }).domain;
    if (typeof rawWord !== 'string' || typeof rawDomain !== 'string') continue;

    const matches = candidates.get(norm(rawWord)) ?? [];
    // Without a language echo, only a spelling that is unique in the batch can be placed.
    const target =
      typeof rawLanguage === 'string'
        ? matches.find((c) => norm(c.language ?? '') === norm(rawLanguage))
        : matches.length === 1
          ? matches[0]
          : undefined;
    if (!target) continue; // hallucinated, or ambiguous without a language

    const key = classifyKey(target.word, target.language);
    if (assigned.has(key)) continue; // already set

    const domain = rawDomain.trim().toLowerCase().replace(/\s+/g, '_');
    if (!isClassifiedDomain(domain)) continue; // out-of-enum → drop, retried next sweep

    assigned.set(key, domain);
  }

  // Emit in input order (deterministic), de-duping any repeated input word.
  const emitted = new Set<string>();
  const results: ClassifyResult[] = [];
  for (const it of items) {
    const key = classifyKey(it.word, it.language);
    if (emitted.has(key)) continue;
    const domain = assigned.get(key);
    if (domain) {
      results.push({ word: it.word, language: it.language, domain });
      emitted.add(key);
    }
  }
  return results;
}

/**
 * Parse one batch-request result (raw completion text) into classify results.
 * Batch entries get no corrective retry (unlike completeJson's second attempt):
 * a garbled response just classifies nothing, and the words are resubmitted on
 * a later sweep because their domain stays NULL.
 */
export function parseClassifyBatchText(items: ClassifyItem[], text: string): ClassifyResult[] {
  let parsed: unknown;
  try {
    parsed = parseLooseJson<unknown>(text);
  } catch {
    return [];
  }
  if (!Array.isArray(parsed)) return [];
  return selectClassifyResults(items, parsed);
}

/**
 * Classify a batch of words into topic domains. Returns one entry per word that
 * was confidently assigned a valid domain; words the model omitted, hallucinated,
 * or tagged out-of-enum are simply absent (left for the next sweep). Provider /
 * network errors propagate — the caller (worker) decides how to back off.
 */
export async function classifyWords(
  items: ClassifyItem[],
  provider: LLMProvider = getClassificationProvider(),
): Promise<ClassifyResult[]> {
  if (items.length === 0) return [];

  const maxTokens = classifyMaxTokens(items.length);
  let parsed: unknown[];
  try {
    parsed = await completeJson<unknown[]>(provider, {
      messages: [{ role: 'user', content: buildClassifyPrompt(items) }],
      maxTokens,
      // Classification already retries on the next worker sweep. Keep one
      // immediate recovery attempt, but never request more than 8192 output
      // tokens in a single call (or lower an explicit larger first budget).
      maxRetryTokens: Math.max(maxTokens, 8192),
      task: 'word-classification',
      responseFormat: 'json-array',
    });
  } catch (error) {
    // Whole-response garbage: classify nothing this round (retried next sweep).
    if (error instanceof LLMInvalidJsonError) return [];
    throw error;
  }
  return selectClassifyResults(items, parsed);
}
