'use client';

import type { CSSProperties, ReactNode } from 'react';

import { useInterfaceDirection, type TextDirection } from '@/i18n';
import { LANGUAGES, type LanguageCode } from '@/lib/languages';
import { useActiveLanguage } from '@/utils/hooks';

/**
 * Text in one language, inside an interface in a different language (#253, #593).
 *
 * Two directions meet here, and neither is fixed:
 *
 *  - The direction of the interface comes from the interface locale. The
 *    provider sets it on `<html dir>`.
 *  - The direction of the text comes from the language of the text. By default
 *    that is the study language. Pass `language` for a different one, for
 *    example the English translation of a cloze sentence.
 *
 * An Arabic word inside an English interface and an English word inside an
 * Arabic interface are the same problem. Without isolation, two things go wrong:
 *
 *  - Punctuation MOVES. The Unicode bidi algorithm resolves a neutral character
 *    against the surrounding paragraph. A full stop after an Arabic sentence
 *    inside an ltr block renders on the LEFT of the sentence. A full stop after
 *    an English sentence inside an rtl block renders on its RIGHT. Quotes and
 *    parentheses move to the far side in the same way.
 *  - Mixed runs REORDER. A run in the other direction gets pulled to whichever
 *    end the paragraph direction dictates, rather than staying where it was
 *    written.
 *
 * `<bdi>` isolates the run, so its direction cannot leak out and the
 * paragraph's cannot leak in. `dir` gives the run its own base direction, and
 * `lang` lets the browser pick shaping and font fallback.
 *
 * The reader sets `dir` on the article itself (ReaderArticle, TranscriptReader),
 * so it does not need this component.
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

/**
 * The attributes of the element. The text always gets its own `dir`, because
 * the interface direction can be either one. `data-interface-dir` records the
 * direction around the run when the two differ, for a test and for CSS.
 */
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
    // A block-level element cannot be a <bdi>, so isolation comes from the CSS
    // property. `dir` alone does not isolate: it sets the base direction and
    // still lets a neighbouring run reorder against it.
    ...(as === 'bdi' ? {} : { style: { unicodeBidi: 'isolate' } }),
    ...(textDirection === interfaceDirection ? {} : { 'data-interface-dir': interfaceDirection }),
  };
}
