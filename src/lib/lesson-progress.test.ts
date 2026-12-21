import { describe, expect, test } from 'vitest';
import { isLessonComplete } from './lesson-progress';

describe('isLessonComplete', () => {
  test('a completion time makes the lesson complete at any progress', () => {
    expect(
      isLessonComplete({ completedAt: '2026-12-21T00:00:00Z', progress_percentComplete: 0 }),
    ).toBe(true);
  });

  test('without a completion time, the progress decides', () => {
    expect(isLessonComplete({ completedAt: null, progress_percentComplete: 94.4 })).toBe(false);
    expect(isLessonComplete({ progress_percentComplete: 94.6 })).toBe(true);
  });
});
