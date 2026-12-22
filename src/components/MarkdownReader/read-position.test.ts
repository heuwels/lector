import { describe, expect, it } from 'vitest';
import { convert, paragraphSpans } from './read-position';

const paragraph = (length: number) => ({ original: 'a'.repeat(length), text: 'b' });

describe('read position', () => {
  // The first half of the text takes 100 px after the rewrite, the second half 900 px.
  const spans = paragraphSpans([paragraph(500), paragraph(500)], [0, 100], 1000);

  it('follows the paragraph, not the height of the page', () => {
    expect(convert(spans, 100, 'toPosition')).toBe(0.5);
    expect(convert(spans, 550, 'toPosition')).toBe(0.75);
    expect(convert(spans, 0.25, 'toOffset')).toBe(50);
  });

  it('returns to the same place', () => {
    for (const top of [0, 60, 100, 730, 1000]) {
      expect(convert(spans, convert(spans, top, 'toPosition'), 'toOffset')).toBeCloseTo(top);
    }
  });

  it('stays inside the text', () => {
    expect(convert(spans, 5000, 'toPosition')).toBe(1);
    expect(convert(spans, -5, 'toPosition')).toBe(0);
    expect(convert([], 5, 'toPosition')).toBe(0);
  });
});
