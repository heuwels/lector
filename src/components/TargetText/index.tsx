'use client';

import type { CSSProperties, ReactNode } from 'react';

import { useInterfaceDirection, type TextDirection } from '@/i18n';
import { LANGUAGES, type LanguageCode } from '@/lib/languages';
import { useActiveLanguage } from '@/utils/hooks';

/**
 * Text in a language other than the interface, isolated with its own `dir` and `lang` (#593).
 * The reader sets `dir` on the article itself, so it does not use this component.
 */
export default function TargetText({
  children,
  className,
  as = 'bdi',
  title,
  testId,
  language,
}: {
  children: ReactNode;
  className?: string;
  /** 'bdi' for a run inside a sentence; 'div' where the text is the block. */
  as?: 'bdi' | 'div' | 'p' | 'span';
  title?: string;
  testId?: string;
  /** The language of the text. The default is the active study language. */
  language?: LanguageCode;
}) {
  const activePack = useActiveLanguage();
  const interfaceDirection = useInterfaceDirection();
  const pack = language ? LANGUAGES[language] : activePack;
  const Tag = as;
  return (
    <Tag
      {...targetTextAttributes({
        as,
        interfaceDirection,
        textDirection: pack.script.direction,
        lang: pack.script.bcp47,
      })}
      className={className}
      title={title}
      data-testid={testId}
    >
      {children}
    </Tag>
  );
}

/** `data-interface-dir` holds the interface direction when it is not the text direction. */
export function targetTextAttributes({
  as,
  interfaceDirection,
  textDirection,
  lang,
}: {
  as: 'bdi' | 'div' | 'p' | 'span';
  interfaceDirection: TextDirection;
  textDirection: TextDirection;
  lang: string;
}): {
  dir: TextDirection;
  lang: string;
  style?: CSSProperties;
  'data-interface-dir'?: TextDirection;
} {
  return {
    dir: textDirection,
    lang,
    // A block element cannot be a <bdi>. `dir` alone sets the base direction but does not isolate.
    ...(as === 'bdi' ? {} : { style: { unicodeBidi: 'isolate' } }),
    ...(textDirection === interfaceDirection ? {} : { 'data-interface-dir': interfaceDirection }),
  };
}
