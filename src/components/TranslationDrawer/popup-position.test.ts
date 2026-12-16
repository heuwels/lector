import { describe, expect, it } from 'vitest';
import { isWordVisible, popupPosition } from './popup-position';

const phone = { width: 400, height: 800 };
const popup = { width: 320, height: 200 };

function word(top: number, left: number, width = 60, height = 30) {
  return { top, left, bottom: top + height, right: left + width };
}

describe('popupPosition', () => {
  it('opens under the word, aligned to its left edge', () => {
    expect(popupPosition(word(100, 40), popup, phone)).toEqual({ top: 138, left: 40 });
  });

  it('opens over the word when the space under it is too small', () => {
    expect(popupPosition(word(700, 40), popup, phone)).toEqual({ top: 492, left: 40 });
  });

  it('stays inside the viewport when neither side has room', () => {
    const tall = { width: 320, height: 700 };
    expect(popupPosition(word(300, 40), tall, phone)).toEqual({ top: 92, left: 40 });
  });

  it('moves left so that it does not pass the right edge', () => {
    expect(popupPosition(word(100, 300), popup, phone)).toEqual({ top: 138, left: 72 });
  });

  it('keeps the margin at the left edge', () => {
    expect(popupPosition(word(100, 2), popup, phone).left).toBe(8);
  });

  it('keeps the margin when the popup is wider than the viewport', () => {
    expect(popupPosition(word(100, 40), { width: 500, height: 200 }, phone).left).toBe(8);
  });
});

describe('isWordVisible', () => {
  const scroller = { top: 50, left: 0, bottom: 750, right: 400 };

  it('is true for a word inside the scroller', () => {
    expect(isWordVisible(word(100, 40), scroller)).toBe(true);
  });

  it('is true for a word that is partly visible', () => {
    expect(isWordVisible(word(40, 40), scroller)).toBe(true);
  });

  it('is false for a word above the scroller', () => {
    expect(isWordVisible(word(0, 40), scroller)).toBe(false);
  });

  it('is false for a word below the scroller', () => {
    expect(isWordVisible(word(760, 40), scroller)).toBe(false);
  });
});
