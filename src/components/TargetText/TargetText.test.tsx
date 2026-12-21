import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { LANGUAGES, type LanguageCode } from '@/lib/languages';
import TargetText, { targetTextAttributes } from './index';

// The two directions of TargetText (#593): the interface and the text.

const state = vi.hoisted(() => ({ study: 'ar', interfaceDirection: 'ltr' as 'ltr' | 'rtl' }));

vi.mock('@/utils/hooks', () => ({
  useActiveLanguage: () => LANGUAGES[state.study as LanguageCode],
}));

vi.mock('@/i18n', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/i18n')>()),
  useInterfaceDirection: () => state.interfaceDirection,
}));

function render(
  study: LanguageCode,
  interfaceDirection: 'ltr' | 'rtl',
  element: React.ReactElement,
): string {
  state.study = study;
  state.interfaceDirection = interfaceDirection;
  return renderToStaticMarkup(<div dir={interfaceDirection}>{element}</div>);
}

describe('targetTextAttributes', () => {
  it('gives the text its own direction when the two directions differ', () => {
    expect(
      targetTextAttributes({
        as: 'bdi',
        interfaceDirection: 'rtl',
        textDirection: 'ltr',
        lang: 'en',
      }),
    ).toEqual({ dir: 'ltr', lang: 'en', 'data-interface-dir': 'rtl' });
    expect(
      targetTextAttributes({
        as: 'bdi',
        interfaceDirection: 'ltr',
        textDirection: 'rtl',
        lang: 'ar',
      }),
    ).toEqual({ dir: 'rtl', lang: 'ar', 'data-interface-dir': 'ltr' });
  });

  it('keeps the direction of the text when the two directions agree', () => {
    expect(
      targetTextAttributes({
        as: 'bdi',
        interfaceDirection: 'ltr',
        textDirection: 'ltr',
        lang: 'de',
      }),
    ).toEqual({ dir: 'ltr', lang: 'de' });
  });

  it('isolates a block element with CSS, because only a <bdi> isolates by itself', () => {
    expect(
      targetTextAttributes({
        as: 'p',
        interfaceDirection: 'rtl',
        textDirection: 'ltr',
        lang: 'en',
      }),
    ).toEqual({
      dir: 'ltr',
      lang: 'en',
      style: { unicodeBidi: 'isolate' },
      'data-interface-dir': 'rtl',
    });
  });
});

describe('TargetText', () => {
  it('isolates a left-to-right word inside a right-to-left interface', () => {
    const html = render('en', 'rtl', <TargetText>walked.</TargetText>);
    expect(html).toBe(
      '<div dir="rtl"><bdi dir="ltr" lang="en" data-interface-dir="rtl">walked.</bdi></div>',
    );
  });

  it('isolates a right-to-left word inside a left-to-right interface, as before', () => {
    const html = render('ar', 'ltr', <TargetText>مدرسة.</TargetText>);
    expect(html).toBe(
      '<div dir="ltr"><bdi dir="rtl" lang="ar" data-interface-dir="ltr">مدرسة.</bdi></div>',
    );
  });

  it('takes the language of a translation instead of the study language', () => {
    const html = render(
      'ar',
      'ltr',
      <TargetText as="p" language="en">
        The school is open.
      </TargetText>,
    );
    expect(html).toBe(
      '<div dir="ltr"><p dir="ltr" lang="en" style="unicode-bidi:isolate">The school is open.</p></div>',
    );
  });
});
