import { describe, expect, it } from 'vitest';
import { getTranslator } from '@/i18n/translator';
import { unsyncedWarning } from './sign-out';

const TAIL = ' did not sync. If you sign out, Lector deletes them from this device. Sign out?';

describe('unsyncedWarning', () => {
  it('names the word changes only', () => {
    expect(unsyncedWarning(1, 0)).toBe(`1 word change${TAIL}`);
    expect(unsyncedWarning(3, 0)).toBe(`3 word changes${TAIL}`);
  });

  it('names the journal pages only', () => {
    expect(unsyncedWarning(0, 1)).toBe(`1 journal page${TAIL}`);
    expect(unsyncedWarning(0, 2)).toBe(`2 journal pages${TAIL}`);
  });

  it('joins the two counts in one sentence', () => {
    expect(unsyncedWarning(1, 2)).toBe(`1 word change and 2 journal pages${TAIL}`);
    expect(unsyncedWarning(4, 1)).toBe(`4 word changes and 1 journal page${TAIL}`);
  });
});

describe('the rejected changes message', () => {
  const t = getTranslator('shared.offlineSync');

  it('applies the plural rule to the count', () => {
    expect(t('rejected', { count: 1, words: 'hond' })).toBe(
      'The server did not accept 1 word change: hond.',
    );
    expect(t('rejected', { count: 2, words: 'hond, kat' })).toBe(
      'The server did not accept 2 word changes: hond, kat.',
    );
  });
});
