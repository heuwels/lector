import '../test-guard';
import { afterEach, beforeEach, describe, expect, spyOn, test } from 'bun:test';
import { db } from '../db';
import {
  canAnalyseComplexity,
  processCollection,
  queueComplexity,
  resetStaleComplexity,
  type ComplexityDeps,
} from './complexity-queue';
import type { EntitlementsEngine, UsageReservation } from './entitlements';
import type { CompletionOptions, LLMProvider } from './llm';
import { buildComplexityPrompt, parseComplexity, samplePassages } from './text-complexity';

const TS = '2026-01-01T00:00:00Z';
const ROW = { userId: 'local', id: 'c1', language: 'af' };
const REPLY = JSON.stringify({
  level: 'B1',
  grammar: { level: 'a2', note: 'Short main clauses.' },
  vocabulary: { level: 'B1', note: 'Everyday words.' },
  passages: ['B1'],
});

function stubDeps(options: {
  complete?: (options: CompletionOptions) => Promise<string>;
  allowed?: boolean;
  configured?: boolean;
}) {
  const calls = { prompts: [] as string[], reserved: 0, refunded: 0 };
  const { complete = async () => REPLY, allowed = true, configured = true } = options;
  const engine = {
    resolveEntitlements: () => ({ byok: false }),
    checkLimit: () => ({ allowed }),
    reserve: () => {
      calls.reserved += 1;
      return allowed
        ? { allowed: true, reservation: { byok: false } as UsageReservation }
        : { allowed: false };
    },
    refund: () => {
      calls.refunded += 1;
    },
  } as unknown as EntitlementsEngine;
  const provider = {
    name: 'stub',
    complete: async (request: CompletionOptions) => {
      calls.prompts.push(request.messages[0].content);
      return complete(request);
    },
  } as unknown as LLMProvider;
  const deps: ComplexityDeps = {
    engine,
    providerForUser: () => provider,
    isConfigured: () => configured,
  };
  return { deps, calls };
}

function seed(texts: string[]) {
  db.prepare(
    "INSERT INTO collections (id, title, author, language, createdAt, lastReadAt) VALUES ('c1', 'C', 'A', 'af', ?, ?)",
  ).run(TS, TS);
  texts.forEach((text, i) =>
    db
      .prepare(
        "INSERT INTO lessons (id, collectionId, title, sortOrder, textContent, language, createdAt, lastReadAt) VALUES (?, 'c1', 'L', ?, ?, 'af', ?, ?)",
      )
      .run(`l${i}`, i, text, TS, TS),
  );
}

const stored = () =>
  db.prepare("SELECT complexity, complexityStatus FROM collections WHERE id = 'c1'").get() as {
    complexity: string | null;
    complexityStatus: string | null;
  };

function reset() {
  db.prepare('DELETE FROM lessons').run();
  db.prepare('DELETE FROM collections').run();
}

describe('samplePassages', () => {
  test('sends a short text whole, without its Markdown', () => {
    expect(samplePassages(['# Kop\n\nDie [kat](https://x.test) slaap. ![foto](a.png)'])).toEqual([
      'Kop\nDie kat slaap.',
    ]);
  });

  test('has no passage for a text without letters', () => {
    expect(samplePassages(['', '123 ...'])).toEqual([]);
  });

  test('reads five points across the lessons of a book, each from a sentence start', () => {
    const lessons = Array.from({ length: 10 }, (_, lesson) =>
      Array.from({ length: 80 }, (_, i) => `Les${lesson} sin ${i} is hier.`).join(' '),
    );
    const passages = samplePassages(lessons);
    expect(passages).toHaveLength(5);
    expect(passages.every((p) => p.startsWith('Les') && p.length <= 900)).toBe(true);
    const lessonsSeen = passages.map((p) => Number(p.match(/^Les(\d)/)![1]));
    expect(lessonsSeen).toEqual([...lessonsSeen].sort());
    expect(new Set(lessonsSeen).size).toBe(5);
    expect(passages[0]).not.toContain('Les0 sin 0 ');
  });

  test('samples a text without spaces or sentence marks', () => {
    const passages = samplePassages(['読'.repeat(20_000)]);
    expect(passages.map((p) => p.length)).toEqual([900, 900, 900, 900, 900]);
  });
});

describe('parseComplexity', () => {
  test('rejects a level outside the CEFR scale', () => {
    expect(() => parseComplexity({ level: 'B3' }, 1)).toThrow('CEFR');
    expect(() => parseComplexity({ level: 'B1', grammar: {} }, 1)).toThrow('grammar');
  });

  test('drops the passage levels when they do not match the passages', () => {
    const raw = JSON.parse(REPLY);
    expect(parseComplexity(raw, 1).passages).toEqual(['B1']);
    expect(parseComplexity(raw, 2).passages).toEqual([]);
    expect(parseComplexity(raw, 1).grammar.level).toBe('A2');
  });
});

test('the prompt names the study language and the language of the notes', () => {
  const prompt = buildComplexityPrompt('Afrikaans', 'Spanish', ['een', 'twee']);
  expect(prompt).toContain('Afrikaans text');
  expect(prompt).toContain('note in Spanish');
  expect(prompt).toContain('<passage number="2">\ntwee');
});

describe('complexity queue', () => {
  beforeEach(reset);
  afterEach(reset);

  test('stores the rating and uses one request for a whole collection', async () => {
    seed(['Die kat slaap.', 'Die hond blaf.']);
    const { deps, calls } = stubDeps({});
    await processCollection(ROW, deps);
    expect(JSON.parse(stored().complexity!)).toMatchObject({ level: 'B1', passages: ['B1'] });
    expect(stored().complexityStatus).toBeNull();
    expect(calls).toMatchObject({ reserved: 1, refunded: 0 });
    expect(calls.prompts[0]).toContain('Die kat slaap.\nDie hond blaf.');
  });

  test('a provider failure refunds the request and keeps the old rating', async () => {
    seed(['Die kat slaap.']);
    db.prepare('UPDATE collections SET complexity = \'{"level":"A1"}\'').run();
    const { deps, calls } = stubDeps({ complete: () => Promise.reject(new Error('down')) });
    const log = spyOn(console, 'error').mockImplementation(() => {});
    await processCollection(ROW, deps);
    log.mockRestore();
    expect(stored()).toEqual({ complexity: '{"level":"A1"}', complexityStatus: 'error' });
    expect(calls.refunded).toBe(1);
  });

  test('a lesson added during the call keeps the collection in the queue', async () => {
    seed(['Die kat slaap.']);
    const { deps } = stubDeps({
      complete: async () => {
        db.prepare("UPDATE collections SET complexityStatus = 'pending'").run();
        return REPLY;
      },
    });
    await processCollection(ROW, deps);
    expect(stored()).toEqual({ complexity: null, complexityStatus: 'pending' });
  });

  test('an empty collection and a used-up plan make no provider call', async () => {
    seed(['']);
    const empty = stubDeps({});
    await processCollection(ROW, empty.deps);
    expect(empty.calls).toMatchObject({ reserved: 0, prompts: [] });

    reset();
    seed(['Die kat slaap.']);
    const capped = stubDeps({ allowed: false });
    await processCollection(ROW, capped.deps);
    expect(capped.calls.prompts).toEqual([]);
    expect(stored().complexityStatus).toBeNull();
  });

  test('an import queues nothing without an LLM or without requests left', () => {
    seed(['Die kat slaap.']);
    expect(queueComplexity('local', 'c1', stubDeps({ configured: false }).deps)).toBe(false);
    expect(canAnalyseComplexity('local', stubDeps({ allowed: false }).deps)).toBe(false);
    expect(stored().complexityStatus).toBeNull();
    expect(queueComplexity('local', 'c1', stubDeps({}).deps)).toBe(true);
    expect(stored().complexityStatus).toBe('pending');
  });

  test('a restart queues the rating that was running', () => {
    seed(['Die kat slaap.']);
    db.prepare("UPDATE collections SET complexityStatus = 'processing'").run();
    resetStaleComplexity();
    expect(stored().complexityStatus).toBe('pending');
  });
});
