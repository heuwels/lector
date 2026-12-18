import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { renderToStaticMarkup } from 'react-dom/server';
import { createTranslator } from 'use-intl/core';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import Timezone from '@/app/settings/components/Timezone';
import { DEFAULT_LOCALE, regionalLocale, resolveLocale } from './config';
import { languageName } from './language-names';
import en from './messages/en';
import I18nProvider from './provider';
import { getFormatter, getTranslator } from './translator';

type Tree = { [key: string]: string | Tree };

function leaves(tree: Tree, prefix = ''): [string, string][] {
  return Object.entries(tree).flatMap(([key, value]) =>
    typeof value === 'string' ? [[prefix + key, value]] : leaves(value, `${prefix}${key}.`),
  );
}

describe('locale resolution', () => {
  it('uses the stored selection first, then the browser languages, then English', () => {
    expect(resolveLocale('en', ['es-ES'])).toBe('en');
    expect(resolveLocale(null, ['es-ES', 'en-GB'])).toBe('en');
    expect(resolveLocale('xx', [])).toBe(DEFAULT_LOCALE);
    expect(resolveLocale(undefined)).toBe(DEFAULT_LOCALE);
  });

  it('formats numbers and dates in the regional form of the interface language', () => {
    expect(regionalLocale('en', ['es-ES', 'en-GB', 'en-US'])).toBe('en-GB');
    expect(regionalLocale('en', ['es-ES'])).toBe('en');
    expect(regionalLocale('en')).toBe('en');
  });
});

describe('English catalogue', () => {
  const messages = leaves(en as Tree);

  it('formats every message', () => {
    const errors: string[] = [];
    const t = createTranslator({
      locale: 'en',
      messages: en as Tree,
      onError: (error) => errors.push(error.message),
    }) as unknown as { markup: (key: string, values: Record<string, unknown>) => string };
    for (const [key, message] of messages) {
      const values: Record<string, unknown> = {};
      for (const [, name] of message.matchAll(/\{\s*(\w+)/g)) values[name] = 1;
      for (const [, name] of message.matchAll(/<(\w+)>/g))
        values[name] = (chunks: string) => chunks;
      t.markup(key, values);
    }
    expect(errors).toEqual([]);
  });

  it('holds no empty message', () => {
    expect(messages.filter(([, message]) => message.trim() === '')).toEqual([]);
  });

  it('keeps each namespace in its own file', () => {
    const files = readdirSync(path.join(__dirname, 'messages/en'))
      .filter((name) => name.endsWith('.json'))
      .map((name) => name.replace('.json', ''));
    expect(Object.keys(en).sort()).toEqual(files.sort());
  });
});

describe('messages outside React', () => {
  beforeAll(() => {
    vi.stubGlobal('navigator', { languages: ['en-US'] });
  });

  it('names the gloss language in the practice hint', () => {
    const t = getTranslator('settings.practice');
    const hint = (code: 'en' | 'es') =>
      t.markup('translationHint', { language: languageName(code), shortcut: () => '[Alt T]' });
    expect(hint('en')).toBe(
      'Hide the English translation by default while practicing. Toggle it anytime with [Alt T].',
    );
    expect(hint('es')).toBe(
      'Hide the Spanish translation by default while practicing. Toggle it anytime with [Alt T].',
    );
  });

  it('applies the plural rules', () => {
    const t = getTranslator('settings.export');
    expect(t('knownWordsDone', { count: 1 })).toBe('Exported 1 known word.');
    expect(t('knownWordsDone', { count: 2 })).toBe('Exported 2 known words.');
    expect(t('knownWordsDone', { count: 1234 })).toBe('Exported 1,234 known words.');
  });

  it('does not group a plain number argument', () => {
    expect(getTranslator('nav.languagePicker')('knownWords', { count: 12345 })).toBe(
      'Words known: 12345',
    );
  });

  it('formats numbers and dates with the named formats', () => {
    const format = getFormatter();
    expect(format.number(1234.5)).toBe('1,234.5');
    expect(format.number(12345, 'compact')).toBe('12.3K');
    expect(format.dateTime(new Date('2026-06-25T18:10:00Z'), 'date', { timeZone: 'UTC' })).toBe(
      'Jun 25, 2026',
    );
    expect(
      format.relativeTime(new Date('2026-06-25T16:10:00Z'), new Date('2026-06-25T18:10:00Z')),
    ).toBe('2 hours ago');
  });
});

describe('I18nProvider', () => {
  it('renders a converted component with the English text', () => {
    const html = renderToStaticMarkup(
      <I18nProvider>
        <Timezone />
      </I18nProvider>,
    );
    expect(html).toContain('>Time Zone</h2>');
    expect(html).toContain(
      'Daily stats, streaks and review days roll over at midnight in this time zone.',
    );
    expect(html).toContain('<option value="" selected="">Auto — server time zone</option>');
  });
});

describe('pending lists', () => {
  const dir = path.join(__dirname, 'pending');
  const lists = readdirSync(dir).map(
    (name) => [name, JSON.parse(readFileSync(path.join(dir, name), 'utf8')) as string[]] as const,
  );
  const root = path.join(__dirname, '../..');

  it('names only files that exist', () => {
    const missing = lists.flatMap(([, files]) =>
      files.filter((file) => !existsSync(path.join(root, file))),
    );
    expect(missing).toEqual([]);
  });

  it('names each file one time', () => {
    const all = lists.flatMap(([, files]) => files);
    expect(all.length).toBe(new Set(all).size);
  });
});
