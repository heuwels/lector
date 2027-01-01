import { describe, expect, test } from 'bun:test';
import { htmlToMarkdown } from './html-to-markdown';

describe('htmlToMarkdown lists', () => {
  test('numbers the items of an ordered list and keeps their text', () => {
    expect(
      htmlToMarkdown('<ol><li>Kook die water.</li><li>Dit kos $1 of <b>$2</b>.</li></ol>'),
    ).toBe('1. Kook die water.\n2. Dit kos $1 of **$2**.');
  });

  test('starts each ordered list at 1', () => {
    expect(htmlToMarkdown('<ol><li>een</li><li>twee</li></ol><ol><li>drie</li></ol>')).toBe(
      '1. een\n2. twee\n\n1. drie',
    );
  });
});
