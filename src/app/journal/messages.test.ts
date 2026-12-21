import { describe, expect, it } from 'vitest';
import { getTranslator } from '@/i18n/translator';
import { failureText } from './components/SaveState';
import { correctionTypeLabels } from './constants';

const KEPT = 'The text stays on this device.';
const NOT_KEPT = 'This device cannot keep a copy. Do not close the tab.';

describe('failureText', () => {
  it('gives the reason and says that the device keeps the text', () => {
    expect(failureText({ kind: 'offline' }, true)).toBe(
      `Not saved. There is no connection. ${KEPT}`,
    );
    expect(failureText({ kind: 'signed-out' }, true)).toBe(
      `Not saved. Your session ended. ${KEPT}`,
    );
    expect(failureText({ kind: 'subscription' }, true)).toBe(
      `Not saved. Your subscription is not active. ${KEPT}`,
    );
    expect(failureText({ kind: 'plan-limit' }, true)).toBe(
      `Not saved. You reached a plan limit. ${KEPT}`,
    );
  });

  it('gives a warning when the device cannot keep the text', () => {
    expect(failureText({ kind: 'offline' }, false)).toBe(
      `Not saved. There is no connection. ${NOT_KEPT}`,
    );
    expect(failureText({ kind: 'plan-limit' }, false)).toBe(
      `Not saved. You reached a plan limit. ${NOT_KEPT}`,
    );
  });

  it('shows the reason of the server as it is', () => {
    expect(failureText({ kind: 'refused', status: 400, message: 'body is {empty}' }, true)).toBe(
      `Not saved. The server refused the text (body is {empty}). ${KEPT}`,
    );
    expect(failureText({ kind: 'refused', status: 500, message: 'HTTP 500' }, false)).toBe(
      `Not saved. The server refused the text (HTTP 500). ${NOT_KEPT}`,
    );
  });

  it('does not mention the device copy for a conflict', () => {
    const server = { body: '', title: null, updatedAt: '' };
    const text = 'This page changed in another tab or on another device.';
    expect(failureText({ kind: 'conflict', server }, true)).toBe(text);
    expect(failureText({ kind: 'conflict', server }, false)).toBe(text);
  });
});

describe('journal counts', () => {
  const t = getTranslator('journal');

  it('counts words with no group separator', () => {
    expect(t('page.wordCount', { count: 0 })).toBe('0 words');
    expect(t('page.wordCount', { count: 1 })).toBe('1 word');
    expect(t('page.wordCount', { count: 2 })).toBe('2 words');
    expect(t('page.wordCount', { count: 1234 })).toBe('1234 words');
    expect(t('sidebar.wordCount', { count: 1 })).toBe('1 word');
    expect(t('sidebar.wordCount', { count: 1234 })).toBe('1234 words');
  });

  it('counts corrections', () => {
    expect(t('status.corrections', { count: 1 })).toBe('1 correction');
    expect(t('status.corrections', { count: 2 })).toBe('2 corrections');
    expect(t('corrections.count', { count: 1 })).toBe('1 correction:');
    expect(t('corrections.count', { count: 2 })).toBe('2 corrections:');
  });
});

describe('correctionTypeLabels', () => {
  it('names a message for each correction type', () => {
    const t = getTranslator('journal.correctionTypes');
    const labels = Object.values(correctionTypeLabels).map((info) => t(info.labelKey));
    expect(labels).toEqual([
      'Grammar',
      'Spelling',
      'Word choice',
      'Word order',
      'Missing word',
      'Extra word',
    ]);
  });
});
