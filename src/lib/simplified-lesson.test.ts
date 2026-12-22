import { describe, expect, it } from 'vitest';
import type { SimplifiedLesson } from '@/types';
import {
  displayedText,
  mergeSimplified,
  hasSimplifiedText,
  isSimplifying,
  simplifyProgress,
} from './simplified-lesson';

const lesson = (overrides: Partial<SimplifiedLesson>): SimplifiedLesson => ({
  status: null,
  canSimplify: true,
  done: 0,
  total: 0,
  hasMore: false,
  createdAt: '2026-01-01',
  paragraphs: null,
  segmentWords: null,
  coverage: null,
  ...overrides,
});

describe('simplified lesson', () => {
  it('joins the version that each paragraph shows', () => {
    const paragraphs = [
      { original: 'Een lank.', text: 'Een.' },
      { original: 'Twee lank.', text: 'Twee.' },
    ];
    expect(displayedText(paragraphs, new Set())).toBe('Een.\n\nTwee.');
    expect(displayedText(paragraphs, new Set([1]))).toBe('Een.\n\nTwee lank.');
  });

  it('polls only while a job waits or runs', () => {
    expect(isSimplifying(lesson({ status: 'pending' }))).toBe(true);
    expect(isSimplifying(lesson({ status: 'processing' }))).toBe(true);
    for (const status of ['error', 'limit', null] as const) {
      expect(isSimplifying(lesson({ status }))).toBe(false);
    }
    expect(isSimplifying(null)).toBe(false);
  });

  it('keeps the shown text during the next run, but not when the lesson starts again', () => {
    const shown = lesson({ paragraphs: [{ original: 'a', text: 'b' }] });
    const running = lesson({ status: 'processing' });
    expect(mergeSimplified(shown, running)?.paragraphs).toEqual(shown.paragraphs);
    expect(mergeSimplified(shown, { ...running, createdAt: '2026-01-02' })?.paragraphs).toBeNull();
    expect(mergeSimplified(shown, lesson({}))?.paragraphs).toBeNull();
    expect(mergeSimplified(shown, null)).toBeNull();
  });

  it('has no toggle without text, and no invalid percent before the first save', () => {
    expect(hasSimplifiedText(lesson({ paragraphs: [] }))).toBe(false);
    expect(simplifyProgress(lesson({}))).toBe(0);
    expect(simplifyProgress(lesson({ done: 1, total: 3 }))).toBe(33);
  });
});
