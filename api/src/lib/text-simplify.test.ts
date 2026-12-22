import '../test-guard';
import { afterEach, beforeEach, describe, expect, spyOn, test } from 'bun:test';
import { db } from '../db';
import lessonsRoute from '../routes/lessons';
import type { EntitlementsEngine, UsageReservation } from './entitlements';
import type { CompletionOptions, LLMProvider } from './llm';
import type { LlmJobDeps } from './llm-jobs';
import {
  describeSimplified,
  processLesson,
  queueSimplify,
  resetStaleSimplify,
  textWithSimplified,
} from './simplify-queue';
import { parseSimplified, pendingBatches, selectRun, splitParagraphs } from './text-simplify';

const TS = '2026-01-01T00:00:00Z';
const ROW = { userId: 'local', id: 'l1', language: 'af' };

type Reply = (prompt: string, call: number) => Record<string, string> | Promise<never>;

function stubDeps(reply: Reply, allowedCalls = Infinity) {
  const calls = { prompts: [] as string[], reserved: 0, refunded: 0 };
  const engine = {
    reserve: () => {
      if (calls.reserved >= allowedCalls) return { allowed: false };
      calls.reserved += 1;
      return { allowed: true, reservation: { byok: false } as UsageReservation };
    },
    refund: () => {
      calls.refunded += 1;
    },
  } as unknown as EntitlementsEngine;
  const provider = {
    name: 'stub',
    complete: async (request: CompletionOptions) => {
      calls.prompts.push(request.messages[0].content);
      return JSON.stringify(await reply(request.messages[0].content, calls.prompts.length));
    },
  } as unknown as LLMProvider;
  const deps: LlmJobDeps = { engine, providerForUser: () => provider, isConfigured: () => true };
  return { deps, calls };
}

function seed(textContent: string, options: { sourceType?: string } = {}) {
  db.prepare(
    `INSERT INTO lessons (id, title, textContent, sourceType, language, createdAt, lastReadAt)
     VALUES ('l1', 'L', ?, ?, 'af', ?, ?)`,
  ).run(textContent, options.sourceType ?? null, TS, TS);
}

function setWords(state: string, words: string[]) {
  for (const word of words) {
    db.prepare(
      "INSERT OR REPLACE INTO knownWords (word, state, language, userId) VALUES (?, ?, 'af', 'local')",
    ).run(word, state);
  }
}

async function runLesson(deps: LlmJobDeps, position = 0) {
  queueSimplify('local', 'l1', position);
  await processLesson(ROW, deps);
}

const status = () =>
  (
    db.prepare("SELECT simplifiedStatus FROM lessons WHERE id = 'l1'").get() as {
      simplifiedStatus: string | null;
    }
  ).simplifiedStatus;
const texts = () => describeSimplified('local', 'l1', 'af')?.paragraphs?.map((p) => p.text);

const ids = (prompt: string) =>
  [...prompt.matchAll(/<paragraph id="(\d+)">/g)].map((match) => match[1]);
const answerAll = (text: string) => (prompt: string) =>
  Object.fromEntries(ids(prompt).map((id) => [id, text]));

function reset() {
  db.prepare('DELETE FROM lessons').run();
  db.prepare('DELETE FROM knownWords').run();
}

describe('splitParagraphs', () => {
  const pending = (text: string, options = {}) =>
    splitParagraphs(text, options)
      .filter((p) => p.text === null)
      .map((p) => p.original);

  test('keeps headings, code, images and rules out of the rewrite', () => {
    const text = '# Kop\nEen.\n\n```\nx\n\ny\n```\n\n![foto](a.png)\n\n---\n\nTwee.\nDrie.';
    expect(pending(text)).toEqual(['Een.', 'Twee.\nDrie.']);
    expect(splitParagraphs(text).map((p) => p.original)).toEqual([
      '# Kop',
      'Een.',
      '```\nx\n\ny\n```',
      '![foto](a.png)',
      '---',
      'Twee.\nDrie.',
    ]);
  });

  test('keeps the second paragraph of a list item in its list', () => {
    expect(pending('- een\n\n  nog\n\nKlaar.')).toEqual(['- een\n\n  nog', 'Klaar.']);
  });

  test('cuts a long paragraph at sentence ends and loses no text', () => {
    const text = Array.from({ length: 200 }, (_, i) => `Dit is sin ${i}.`).join(' ');
    const parts = pending(text);
    expect(parts.length).toBeGreaterThan(1);
    expect(parts.every((p) => p.length <= 1200 && p.endsWith('.'))).toBe(true);
    expect(parts.join(' ')).toBe(text);
  });

  test('cuts a long text with no spaces or sentence marks', () => {
    const parts = pending('読'.repeat(3000));
    expect(parts.map((p) => p.length)).toEqual([1200, 1200, 600]);
  });

  test('joins the cues of a transcript', () => {
    expect(pending('die kat\nslaap nou', { isTranscript: true })).toEqual(['die kat slaap nou']);
  });
});

describe('runs', () => {
  const paragraph = (length: number, text: string | null = null) => ({
    original: 'a'.repeat(length),
    text,
  });

  test('one call holds several short paragraphs, but not a long text', () => {
    const paragraphs = [paragraph(1000), paragraph(50, 'x'), paragraph(1000), paragraph(1200)];
    const text = { textHash: '', createdAt: '', paragraphs };
    expect(pendingBatches({ ...text, run: [0, 1, 2, 3] })).toEqual([[0, 2], [3]]);
    expect(pendingBatches({ ...text, run: [3] })).toEqual([[3]]);
  });

  test('a run takes a chapter whole, whatever the reading position is', () => {
    const chapter = Array.from({ length: 15 }, () => paragraph(1000));
    expect(selectRun(chapter, 0.9)).toHaveLength(15);
  });

  test('a run in a whole book stops at 15,000 characters and starts where the learner reads', () => {
    const book = Array.from({ length: 80 }, () => paragraph(1000));
    expect(selectRun(book, 0)).toEqual([...Array(15).keys()]);
    expect(selectRun(book, 0.5)[0]).toBe(40);
    expect(selectRun(book, 0.5)).toHaveLength(15);
    expect(selectRun(book, 1)).toEqual([...Array(15).keys()]);
  });

  test('the next run skips the finished part, and goes back when nothing is ahead', () => {
    const book = Array.from({ length: 80 }, (_, i) => paragraph(1000, i >= 40 ? 'x' : null));
    expect(selectRun(book, 0.1)[0]).toBe(8);
    expect(selectRun(book, 0.6)[0]).toBe(0);
  });
});

test('drops an answer that is empty, too long, or not text', () => {
  const originals = new Map([1, 2, 3, 4].map((id) => [id, 'Die kat slaap.']));
  const raw = { 1: ' Die kat. ', 2: '...', 3: 'a'.repeat(1000), 4: { text: 'x' } };
  expect([...parseSimplified(raw, originals)]).toEqual([[1, 'Die kat.']]);
});

describe('simplify queue', () => {
  beforeEach(reset);
  afterEach(reset);

  test('stores both versions and reports the coverage of each', async () => {
    seed('# Kop\n\nDie kat slaap rustig.');
    setWords('known', ['kop', 'die', 'kat', 'slaap']);
    const { deps, calls } = stubDeps(answerAll('Die kat slaap.'));
    await runLesson(deps);
    expect(describeSimplified('local', 'l1', 'af')).toMatchObject({
      status: null,
      paragraphs: [
        { original: '# Kop', text: '# Kop' },
        { original: 'Die kat slaap rustig.', text: 'Die kat slaap.' },
      ],
      coverage: { original: 80, simplified: 100 },
    });
    expect(calls).toMatchObject({ reserved: 1, refunded: 0 });
    expect(calls.prompts[0]).toContain('Unknown words in the paragraph 1: rustig');
  });

  test('marks the words that the learner studies, so that the model keeps them', async () => {
    seed('Die kat slaap rustig vandag.');
    setWords('known', ['die', 'kat', 'slaap']);
    setWords('level2', ['vandag']);
    const { deps, calls } = stubDeps(answerAll('Die kat slaap.'));
    await runLesson(deps);
    expect(calls.prompts[0]).toContain(': vandag*, rustig\nKeep 1 of them');
  });

  test('tries once more with the words that failed, and keeps the better version', async () => {
    seed('Die kat slaap rustig vandag.');
    setWords('known', ['die', 'kat', 'slaap']);
    const { deps, calls } = stubDeps((_, call) => ({
      0: call === 1 ? 'Die kat sluimer kalm.' : 'Die kat slaap kalm.',
    }));
    await runLesson(deps);
    expect(calls.prompts).toHaveLength(2);
    expect(calls.prompts[1]).toContain('earlier version 0: sluimer, kalm');
    expect(texts()).toEqual(['Die kat slaap kalm.']);
  });

  test('a second attempt that fails or is worse does not replace the first', async () => {
    const log = spyOn(console, 'warn').mockImplementation(() => {});
    for (const second of [
      () => Promise.reject(new Error('down')),
      () => ({ 0: 'Heeltemal vreemd.' }),
    ]) {
      reset();
      seed('Die kat slaap rustig vandag.');
      setWords('known', ['die', 'kat', 'slaap']);
      const { deps } = stubDeps((_, call) =>
        call === 1 ? { 0: 'Die kat sluimer kalm.' } : second(),
      );
      await runLesson(deps);
      expect(texts()).toEqual(['Die kat sluimer kalm.']);
      expect(status()).toBeNull();
    }
    log.mockRestore();
  });

  test('a learner with few known words gets a level, no word list, and one call', async () => {
    seed('Die kat slaap rustig vandag.');
    const { deps, calls } = stubDeps(answerAll('Die kat slaap.'));
    await runLesson(deps);
    expect(calls.prompts).toHaveLength(1);
    expect(calls.prompts[0]).toContain('level A1');
    expect(calls.prompts[0]).not.toContain('Unknown words');
  });

  test('a failure keeps the finished paragraphs, and a retry sends only the others', async () => {
    const long = (word: string) => `${word} `.repeat(400).trim();
    seed([long('een'), long('twee'), long('drie')].join('\n\n'));
    const log = spyOn(console, 'error').mockImplementation(() => {});
    const broken = stubDeps((prompt, call) =>
      call === 2 ? Promise.reject(new Error('down')) : answerAll('Kort.')(prompt),
    );
    await runLesson(broken.deps);
    log.mockRestore();
    expect(status()).toBe('error');
    expect(broken.calls).toMatchObject({ reserved: 2, refunded: 1 });
    const partial = describeSimplified('local', 'l1', 'af')!;
    expect(partial.done).toBeGreaterThan(0);
    expect(partial.done).toBeLessThan(partial.total);

    const retry = stubDeps(answerAll('Kort.'));
    await runLesson(retry.deps);
    expect(retry.calls.prompts.flatMap(ids)).toHaveLength(partial.total - partial.done);
    expect(new Set(texts())).toEqual(new Set(['Kort.']));
    expect(status()).toBeNull();
  });

  test('a second run adds to the first, and keeps the text between them', async () => {
    const book = Array.from({ length: 40 }, (_, i) => `Par ${i} ${'lank '.repeat(200)}`.trim());
    seed(book.join('\n\n'));
    const { deps } = stubDeps(answerAll('Kort.'));
    await runLesson(deps, 0.5);
    expect(describeSimplified('local', 'l1', 'af')).toMatchObject({ status: null, hasMore: true });
    expect(
      texts()!
        .map((text) => text === 'Kort.')
        .indexOf(true),
    ).toBe(20);
    expect(texts()!.filter((text) => text === 'Kort.')).toHaveLength(14);
    await runLesson(deps, 0);
    expect(texts()![0]).toBe('Kort.');
    expect(texts()![20]).toBe('Kort.');
    expect(texts()![19]).toBe(book[19]);
  });

  test('a plan with no requests left stops the job with its own status', async () => {
    seed('Die kat slaap.');
    await runLesson(stubDeps(answerAll('x'), 0).deps);
    expect(status()).toBe('limit');
  });

  test('an edit during the call stops the job and drops the result', async () => {
    seed('Die kat slaap.');
    const { deps } = stubDeps(() => {
      db.prepare("UPDATE lessons SET textContent = 'Nuut.'").run();
      return { 0: 'Die kat.' };
    });
    await runLesson(deps);
    expect(status()).toBeNull();
    expect(describeSimplified('local', 'l1', 'af')).toMatchObject({ paragraphs: null, total: 0 });
  });

  test('an edit after the job removes the simplified version', async () => {
    seed('Die kat slaap.');
    await runLesson(stubDeps(answerAll('Die kat.')).deps);
    expect(texts()).toEqual(['Die kat.']);
    expect(textWithSimplified('local', 'l1')).toBe('Die kat slaap.\n\nDie kat.');
    db.prepare("UPDATE lessons SET textContent = 'Nuut.'").run();
    expect(texts()).toBeUndefined();
    expect(textWithSimplified('local', 'l1')).toBeNull();
  });

  test('a restart queues the job that was running', () => {
    seed('Die kat slaap.');
    db.prepare("UPDATE lessons SET simplifiedStatus = 'processing'").run();
    resetStaleSimplify();
    expect(status()).toBe('pending');
  });
});

describe('simplified routes', () => {
  beforeEach(reset);
  afterEach(reset);

  test('hide the stored columns, and a lesson of another account or language', async () => {
    seed('Die kat slaap.');
    await runLesson(stubDeps(answerAll('Die kat.')).deps);
    const lesson = await (await lessonsRoute.request('/l1?language=af')).json();
    expect(Object.keys(lesson).filter((key) => key.startsWith('simplified'))).toEqual([]);
    expect((await lessonsRoute.request('/l1/simplified?language=af')).status).toBe(200);
    expect((await lessonsRoute.request('/l1/simplified?language=de')).status).toBe(404);

    const far = await lessonsRoute.request('/l1/simplified?language=af', {
      method: 'POST',
      body: '{"position":2}',
    });
    expect(far.status).toBe(400);

    db.prepare("UPDATE lessons SET userId = 'other'").run();
    expect((await lessonsRoute.request('/l1/simplified?language=af')).status).toBe(404);
    const post = await lessonsRoute.request('/l1/simplified?language=af', { method: 'POST' });
    expect(post.status).toBe(404);
  });
});
