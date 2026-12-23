import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { renderToStaticMarkup } from 'react-dom/server';
import { createTranslator } from 'use-intl/core';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { formatDate, formatMonth } from '@/app/journal/utils';
import Timezone from '@/app/settings/components/Timezone';
import { relativeBuildAge } from '@/lib/build-info';
import {
  DEFAULT_LOCALE,
  LOCALES,
  LOCALE_NAMES,
  PARTIAL_LOCALES,
  regionalLocale,
  resolveLocale,
} from './config';
import { languageName } from './language-names';
import { DEFAULT_CATALOGUE, loadCatalogue, mergeMessages } from './messages';
import en from './messages/en';
import es from './messages/es';
import lt from './messages/lt';
import I18nProvider from './provider';
import { getFormatter, getTranslator, setActiveCatalogue } from './translator';

type Tree = { [key: string]: string | Tree };

function leaves(tree: Tree, prefix = ''): [string, string][] {
  return Object.entries(tree).flatMap(([key, value]) =>
    typeof value === 'string' ? [[prefix + key, value]] : leaves(value, `${prefix}${key}.`),
  );
}

// A brace opens an argument at the top level and inside a branch. A brace that is directly
// inside an argument opens a branch of a plural or a select, so its first word is text.
function argumentNames(message: string): string[] {
  const names = new Set<string>();
  const stack: ('argument' | 'branch')[] = [];
  for (let index = 0; index < message.length; index += 1) {
    if (message[index] === '}') stack.pop();
    if (message[index] !== '{') continue;
    if (stack.at(-1) === 'argument') {
      stack.push('branch');
      continue;
    }
    stack.push('argument');
    const name = /^\s*(\w+)/.exec(message.slice(index + 1));
    if (name) names.add(name[1]);
  }
  return [...names].sort();
}

/** The argument names and the tags of a message, so a translation must keep both. */
function messageParts(message: string): string {
  const tags = [...message.matchAll(/<\/?(\w+)>/g)].map((match) => match[0]).sort();
  return [...argumentNames(message), ...tags].join();
}

/** The keys a locale holds that English does not, and the English keys it misses. */
function keyDiff(locale: [string, string][], english: Map<string, string>) {
  const held = new Set(locale.map(([key]) => key));
  return {
    extra: locale.filter(([key]) => !english.has(key)).map(([key]) => key),
    missing: [...english.keys()].filter((key) => !held.has(key)),
  };
}

/** The keys whose arguments or tags differ from the English message. */
function partDiff(locale: [string, string][], english: Map<string, string>): string[] {
  return locale
    .filter(([key, message]) => messageParts(message) !== messageParts(english.get(key)!))
    .map(([key]) => key);
}

/** The ICU errors that a catalogue raises when each message is formatted. */
function formatErrors(locale: string, messages: Tree): string[] {
  const errors: string[] = [];
  const t = createTranslator({
    locale,
    messages,
    onError: (error) => errors.push(error.message),
  }) as unknown as { markup: (key: string, values: Record<string, unknown>) => string };
  for (const [key, message] of leaves(messages)) {
    const values: Record<string, unknown> = {};
    for (const [, name] of message.matchAll(/\{\s*(\w+)/g)) values[name] = 1;
    for (const [, name] of message.matchAll(/<(\w+)>/g)) values[name] = (chunks: string) => chunks;
    t.markup(key, values);
  }
  return errors;
}

describe('locale resolution', () => {
  it('uses the stored selection first, then the browser languages, then English', () => {
    expect(resolveLocale('en', ['es-ES'])).toBe('en');
    expect(resolveLocale(null, ['en-GB', 'es-ES'])).toBe('en');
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

describe('Spanish catalogue (#592)', () => {
  const english = new Map(leaves(en as Tree));
  const spanish = leaves(es as Tree);

  it('holds only keys that the English catalogue holds', () => {
    expect(keyDiff(spanish, english).extra).toEqual([]);
  });

  // Spanish is a complete locale (#592). An extraction PR must add the Spanish text beside the
  // English text, or add the locale to PARTIAL_LOCALES.
  it('translates each message of the English catalogue', () => {
    expect(keyDiff(spanish, english).missing).toEqual([]);
  });

  it('reads the argument names of a message', () => {
    expect(argumentNames('{count, plural, one {# día} other {{count} días}} de {total}')).toEqual([
      'count',
      'total',
    ]);
    expect(argumentNames('{cycle, select, year {anual} other {mensual}}')).toEqual(['cycle']);
  });

  it('keeps the arguments and the tags of each English message', () => {
    expect(partDiff(spanish, english)).toEqual([]);
  });

  it('formats every message', () => {
    expect(formatErrors('es', es as Tree)).toEqual([]);
  });

  it('applies the Spanish plural rules', () => {
    const t = createTranslator({ locale: 'es', messages: es, namespace: 'settings.export' });
    expect(t('knownWordsDone', { count: 1 })).toBe('Se exportó 1 palabra conocida.');
    expect(t('knownWordsDone', { count: 2 })).toBe('Se exportaron 2 palabras conocidas.');
  });
});

describe('Lithuanian catalogue', () => {
  const english = new Map(leaves(en as Tree));
  const lithuanian = leaves(lt as Tree);

  it('holds only keys that the English catalogue holds', () => {
    expect(keyDiff(lithuanian, english).extra).toEqual([]);
  });

  // Lithuanian is a complete locale. An extraction PR must add the Lithuanian text beside the
  // English text, or add the locale to PARTIAL_LOCALES.
  it('translates each message of the English catalogue', () => {
    expect(keyDiff(lithuanian, english).missing).toEqual([]);
  });

  it('keeps the arguments and the tags of each English message', () => {
    expect(partDiff(lithuanian, english)).toEqual([]);
  });

  it('formats every message', () => {
    expect(formatErrors('lt', lt as Tree)).toEqual([]);
  });

  it('applies the Lithuanian plural rules', () => {
    const t = createTranslator({ locale: 'lt', messages: lt, namespace: 'settings.export' });
    expect(t('knownWordsDone', { count: 1 })).toBe('Eksportuota 1 žinomas žodis.');
    expect(t('knownWordsDone', { count: 2 })).toBe('Eksportuota 2 žinomi žodžiai.');
    expect(t('knownWordsDone', { count: 10 })).toBe('Eksportuota 10 žinomų žodžių.');
  });
});

describe('locale selection', () => {
  it('loads every namespace of the English catalogue', async () => {
    const { locale, messages } = await loadCatalogue('es');
    expect(locale).toBe('es');
    expect(messages.nav.links.library).toBe('Biblioteca');
    // Every namespace of the English catalogue is there, translated or not.
    expect(Object.keys(messages).sort()).toEqual(Object.keys(en).sort());
  });

  it('fills a message that the overlay does not hold, and drops an unknown key', () => {
    const merged = mergeMessages(
      { a: 'one', b: { c: 'two', d: 'three' } },
      { b: { c: 'dos' }, x: 'unknown', a: { wrong: 'shape' } },
    );
    expect(merged).toEqual({ a: 'one', b: { c: 'dos', d: 'three' } });
  });

  it('follows the browser language for a complete locale', () => {
    expect(PARTIAL_LOCALES).toEqual([]);
    expect(resolveLocale(null, ['es-ES'])).toBe('es');
    expect(resolveLocale(null, ['lt-LT'])).toBe('lt');
    expect(resolveLocale(null, ['fr-FR', 'es-MX', 'en-GB'])).toBe('es');
    expect(resolveLocale(null, ['fr-FR'])).toBe('en');
  });

  it('is the locale after the user selects it', () => {
    expect(resolveLocale('es', ['en-GB'])).toBe('es');
    expect(regionalLocale('es', ['en-GB', 'es-MX'])).toBe('es-MX');
  });

  it('has a name in its own language for each locale', () => {
    expect(LOCALES.map((code) => LOCALE_NAMES[code])).toEqual(['English', 'Español', 'Lietuvių']);
  });
});

describe('language names', () => {
  it('uses the registry name in English and the name of the locale in Spanish', () => {
    expect(languageName('es', 'en')).toBe('Spanish');
    expect(languageName('en', 'es')).toBe('inglés');
    expect(languageName('fr', 'es')).toBe('francés');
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

describe('dates outside React (#743)', () => {
  afterEach(() => {
    setActiveCatalogue(DEFAULT_CATALOGUE);
    vi.stubGlobal('navigator', { languages: ['en-US'] });
  });

  it('formats a date in the regional form of the interface language', async () => {
    vi.stubGlobal('navigator', { languages: ['es-ES'] });
    setActiveCatalogue(await loadCatalogue('es'));
    expect(formatMonth('2026-12-19')).toBe('diciembre de 2026');
    expect(formatDate('2026-12-19')).toBe('sáb, 19 dic 2026');
    expect(relativeBuildAge('2026-06-25T16:10:00Z', Date.parse('2026-06-25T18:10:00Z'))).toBe(
      'hace 2 horas',
    );
  });

  it('keeps English for the English interface', () => {
    vi.stubGlobal('navigator', { languages: ['en-US'] });
    expect(formatMonth('2026-12-19')).toBe('December 2026');
    expect(formatDate('2026-12-19')).toBe('Sat, Dec 19, 2026');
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
  });
});

describe('review status (#592)', () => {
  it('is up to date in review-status.json and in the README', async () => {
    const script = await import('../../scripts/i18n-status.mjs');
    const status = script.computeStatus();
    const root = path.join(__dirname, '../..');
    expect(readFileSync(path.join(__dirname, 'review-status.json'), 'utf8')).toBe(
      script.renderStatusFile(status),
    );
    const readme = readFileSync(path.join(root, 'README.md'), 'utf8');
    expect(readme).toBe(script.renderReadme(readme, script.renderTable(status)));
  });

  it('counts a review only while the two texts stay the same', async () => {
    const { reviewHash } = await import('../../scripts/i18n-status.mjs');
    expect(reviewHash('Save', 'Guardar')).toBe(reviewHash('Save', 'Guardar'));
    expect(reviewHash('Save', 'Guardar')).not.toBe(reviewHash('Save', 'Guardar cambios'));
    expect(reviewHash('Save', 'Guardar')).not.toBe(reviewHash('Save all', 'Guardar'));
  });
});
