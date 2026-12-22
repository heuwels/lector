'use client';

import {
  Fragment,
  cloneElement,
  createContext,
  isValidElement,
  memo,
  useContext,
  type ReactElement,
  type ReactNode,
} from 'react';
import ReactMarkdown, { type Components, type ExtraProps } from 'react-markdown';
import remarkBreaks from 'remark-breaks';
import type { LanguageConfig, WordSegmentation } from '@/lib/languages';
import { foldWord, lookupByVocabKeys, splitSentences, vocabKeys } from '@/lib/languages';
import type { WordState } from '@/types';
import {
  collectWords,
  computePhraseHighlightSet,
  readableText,
  splitWords,
  wordAnchor,
} from '../utils';
import { wordReading, type AnnotationMode } from '../annotation';
import { readerWrapClass } from '../wrap';
import { proseStyleVars } from '@/lib/prose-style';
import WordCell from '@/components/WordCell';
import type { ActiveReaderWord, ReaderArticleProps, ReaderSection } from './types';
import { useTranslations } from '@/i18n';
import type { WordAnchor } from '../types';

export type { ActiveReaderWord, ReaderSection } from './types';

export interface ReaderBlockProps {
  as: 'p' | 'li';
  children: ReactNode;
  blockId: number;
  contentVersion: string;
  pack: LanguageConfig;
  /** The lesson's stored segmentation (#289 4.2); null falls back to ICU. */
  segmentation: WordSegmentation | null;
  knownWordsMap: Map<string, WordState>;
  /**
   * Folded word -> pronunciation, for the ruby layer (#289 4.4). Null when the
   * pack declares no annotation source or the fetch is still in flight.
   *
   * Fetched once per lesson and never patched, so the comparator below can
   * treat it as immutable and compare it by identity.
   */
  readings: Map<string, string> | null;
  annotationMode: AnnotationMode;
  highlightedPhrase: string[];
  activeWord: ActiveReaderWord | null;
  onWordClick: (word: string, sentence: string, anchor?: WordAnchor) => void;
  onActivateWord: (word: ActiveReaderWord) => void;
  onClearPhrase: () => void;
}

function findSentence(element: HTMLElement, pack: LanguageConfig): string {
  const block = element.closest('p, li, blockquote, h1, h2, h3, h4, h5, h6');
  // readableText, not textContent: a ruby annotation would otherwise interleave
  // into both strings (#289 4.4), the includes() test below would fail, and the
  // whole polluted block would be returned and then saved to vocab.sentence.
  const text = block ? readableText(block) : '';
  const wordText = readableText(element);

  for (const sentence of splitSentences(text, pack)) {
    if (sentence.includes(wordText)) return sentence.trim();
  }
  return text.trim();
}

/** Only re-render a body block when its own words or interaction state changed. */
export function readerBlockPropsEqual(previous: ReaderBlockProps, next: ReaderBlockProps): boolean {
  if (
    previous.as !== next.as ||
    previous.blockId !== next.blockId ||
    previous.contentVersion !== next.contentVersion ||
    previous.pack.code !== next.pack.code ||
    // Identity is enough: MarkdownReader memoizes it on lesson.segmentWords, so
    // a new object means a different segmentation and every span must re-split.
    previous.segmentation !== next.segmentation ||
    // Both must be here. `annotationMode` is what the toggle changes, and
    // nothing else about a block changes with it, so a block left out of this
    // list keeps its old ruby until some unrelated prop moves. `readings` is
    // immutable per lesson, so identity is enough.
    previous.annotationMode !== next.annotationMode ||
    previous.readings !== next.readings ||
    previous.onWordClick !== next.onWordClick ||
    previous.onActivateWord !== next.onActivateWord ||
    previous.onClearPhrase !== next.onClearPhrase
  ) {
    return false;
  }

  if (previous.highlightedPhrase.join('\u0000') !== next.highlightedPhrase.join('\u0000')) {
    return false;
  }

  const previousActiveIndex =
    previous.activeWord?.blockId === previous.blockId ? previous.activeWord.wordIndex : null;
  const nextActiveIndex =
    next.activeWord?.blockId === next.blockId ? next.activeWord.wordIndex : null;
  if (previousActiveIndex !== nextActiveIndex) return false;

  if (previous.knownWordsMap === next.knownWordsMap) return true;
  const words = new Set(
    collectWords(previous.children, previous.pack, previous.segmentation).flatMap((word) =>
      vocabKeys(word, previous.pack),
    ),
  );
  for (const word of words) {
    if (previous.knownWordsMap.get(word) !== next.knownWordsMap.get(word)) return false;
  }
  return true;
}

const ReaderBlock = memo(function ReaderBlock({
  as: Tag,
  children,
  blockId,
  pack,
  segmentation,
  knownWordsMap,
  readings,
  annotationMode,
  highlightedPhrase,
  activeWord,
  onWordClick,
  onActivateWord,
  onClearPhrase,
}: ReaderBlockProps) {
  const phraseSet = computePhraseHighlightSet(
    collectWords(children, pack, segmentation),
    highlightedPhrase,
    pack,
  );
  // Whether the reading sits out of flow above the word, or in the line box
  // where ruby layout widens the word to fit it. See `annotationOverhang`.
  const overhangs = pack.pronunciation.annotationOverhang;

  const renderChildren = (value: ReactNode, context: { i: number }, keyPrefix = 'r'): ReactNode => {
    if (typeof value === 'string') {
      return splitWords(value, pack, segmentation).map((part, index) => {
        if (!part.isWord) {
          return (
            <span key={`${keyPrefix}-${index}`} data-leaf="">
              {part.text}
            </span>
          );
        }

        const wordIndex = context.i++;
        const key = foldWord(part.text, pack);
        const state = lookupByVocabKeys(knownWordsMap, part.text, pack);
        const isPhraseHighlighted = phraseSet.has(wordIndex);
        const isActiveWord = activeWord?.blockId === blockId && activeWord.wordIndex === wordIndex;

        return (
          <WordCell
            key={`${keyPrefix}-${index}`}
            text={part.text}
            state={state}
            isActive={isActiveWord}
            isPhraseHighlighted={isPhraseHighlighted}
            reading={wordReading(annotationMode, readings, key, state)}
            readingOverhangs={overhangs}
            onActivate={(text, element) => {
              onClearPhrase();
              onActivateWord({ blockId, wordIndex });
              onWordClick(text, findSentence(element, pack), wordAnchor(element));
            }}
          />
        );
      });
    }

    if (Array.isArray(value)) {
      return value.map((child, index) => (
        <Fragment key={`${keyPrefix}-${index}`}>
          {renderChildren(child, context, `${keyPrefix}-${index}`)}
        </Fragment>
      ));
    }

    if (isValidElement(value)) {
      const element = value as ReactElement<{ children?: ReactNode }>;
      if ((element.props as Record<string, unknown>)['data-leaf'] !== undefined) return element;
      return cloneElement(element, {}, renderChildren(element.props.children, context, keyPrefix));
    }

    return value;
  };

  const content = renderChildren(children, { i: 0 });
  // An annotated paragraph needs headroom for the reading above the word, and
  // how much depends on the layout. Both leadings are resolved once per lesson
  // and published as custom properties by the article below (#570), so a reader
  // who tightens the text tightens the annotated lines with it.
  const annotated = annotationMode !== 'off' && readings !== null;
  const lineHeight = annotated
    ? 'var(--reader-line-height-annotated)'
    : 'var(--reader-line-height)';
  return Tag === 'p' ? (
    <p className="my-5" style={{ lineHeight }}>
      {content}
    </p>
  ) : (
    <li style={{ lineHeight }}>{content}</li>
  );
}, readerBlockPropsEqual);

type BlockContext = Omit<ReaderBlockProps, 'as' | 'children' | 'blockId'>;

// The markdown components must keep one identity across renders. A new
// component type makes React remount every block, and Chrome then resets the
// scroll position when the focused word leaves the DOM (#777).
const BlockPropsContext = createContext<BlockContext | null>(null);

// Keeps the block ids of one section apart from those of the next.
const SECTION_ID_STRIDE = 1_000_000;
const SectionIndexContext = createContext(0);

function markdownBlock(as: 'p' | 'li') {
  return function MarkdownBlock({ node, children }: { children?: ReactNode } & ExtraProps) {
    const props = useContext(BlockPropsContext);
    const section = useContext(SectionIndexContext);
    if (!props) throw new Error('A reader block needs BlockPropsContext.');
    return (
      <ReaderBlock
        as={as}
        blockId={section * SECTION_ID_STRIDE + (node?.position?.start?.offset ?? 0)}
        {...props}
      >
        {children}
      </ReaderBlock>
    );
  };
}

const REMARK_PLUGINS = [remarkBreaks];

const MARKDOWN_COMPONENTS: Components = {
  h1: ({ children }) => (
    <h1 className="mt-8 mb-4 font-sans text-3xl font-extrabold first:mt-0">{children}</h1>
  ),
  h2: ({ children }) => (
    <h2 className="mt-8 mb-3 font-sans text-2xl font-bold first:mt-0">{children}</h2>
  ),
  h3: ({ children }) => (
    <h3 className="mt-6 mb-2 font-sans text-xl font-bold first:mt-0">{children}</h3>
  ),
  p: markdownBlock('p'),
  ul: ({ children }) => <ul className="my-5 list-disc space-y-2 pl-6">{children}</ul>,
  ol: ({ children, start }) => (
    <ol start={start} className="my-5 list-decimal space-y-2 pl-6">
      {children}
    </ol>
  ),
  li: markdownBlock('li'),
  blockquote: ({ children }) => (
    <blockquote className="my-6 border-l-4 border-border pl-4 text-foreground/75 italic">
      {children}
    </blockquote>
  ),
  strong: ({ children }) => <strong className="font-bold">{children}</strong>,
  em: ({ children }) => <em className="italic">{children}</em>,
  a: ({ href, children }) => (
    <a
      href={href ?? undefined}
      target="_blank"
      rel="noreferrer"
      className="text-primary underline underline-offset-2"
    >
      {children}
    </a>
  ),
  hr: () => <hr className="my-8 border-border" />,
};

function Section({
  section,
  index,
  onToggle,
}: {
  section: ReaderSection;
  index: number;
  onToggle?: (index: number) => void;
}) {
  const t = useTranslations('reader.simplify');
  const body = (
    <SectionIndexContext.Provider value={index}>
      <ReactMarkdown remarkPlugins={REMARK_PLUGINS} components={MARKDOWN_COMPONENTS}>
        {section.text}
      </ReactMarkdown>
    </SectionIndexContext.Provider>
  );
  if (section.version === null) return body;

  const isOriginal = section.version === 'original';
  return (
    <div
      data-testid="reader-section"
      data-version={section.version}
      className={isOriginal ? '-ml-4 border-l-2 border-primary pl-3.5' : undefined}
    >
      {body}
      <button
        type="button"
        data-reader-skip=""
        data-testid="section-toggle"
        aria-pressed={isOriginal}
        onClick={() => onToggle?.(index)}
        className="-mt-4 mb-2 block py-1 font-sans text-xs tracking-normal text-muted-foreground transition-colors select-none hover:text-foreground hover:underline print:hidden"
      >
        {t(isOriginal ? 'showSimplified' : 'showOriginal')}
      </button>
    </div>
  );
}

function ReaderArticle({
  content,
  sections,
  onToggleSection,
  pack,
  prose,
  segmentation,
  knownWordsMap,
  readings,
  annotationMode,
  highlightedPhrase,
  activeWord,
  onWordClick,
  onActivateWord,
  onClearPhrase,
}: ReaderArticleProps) {
  const blockProps: BlockContext = {
    contentVersion: content,
    pack,
    segmentation,
    knownWordsMap,
    readings,
    annotationMode,
    highlightedPhrase,
    activeWord,
    onWordClick,
    onActivateWord,
    onClearPhrase,
  };

  const wrapClass = readerWrapClass(pack);

  return (
    <article
      data-reader-text=""
      // The lesson's language, not the interface language. Han unification gives
      // one codepoint different glyph shapes per language: 直, 令, 骨 and 花 draw
      // differently under ja and zh-Hans. The document is lang="en", so a
      // browser picked the shapes by its own font order and could draw Japanese
      // text with Chinese forms.
      lang={pack.script.bcp47}
      dir={pack.script.direction}
      className={`mx-auto max-w-[38em] px-4 py-8 text-foreground sm:px-8 sm:py-16 print:px-0 print:py-0 ${wrapClass}`}
      // The typography reaches the words by inheritance (#570). The blocks below
      // and WordCell read the custom properties, so no component has to pass the
      // resolved style into the memoized block props.
      style={{
        fontFamily: 'var(--reader-font-family)',
        fontSize: 'var(--reader-font-size)',
        letterSpacing: 'var(--reader-letter-spacing)',
        ...proseStyleVars(prose, pack),
      }}
    >
      <BlockPropsContext.Provider value={blockProps}>
        {sections ? (
          sections.map((section, index) => (
            <Fragment key={index}>
              <div data-section-start="" />
              <Section section={section} index={index} onToggle={onToggleSection} />
            </Fragment>
          ))
        ) : (
          <ReactMarkdown remarkPlugins={REMARK_PLUGINS} components={MARKDOWN_COMPONENTS}>
            {content}
          </ReactMarkdown>
        )}
      </BlockPropsContext.Provider>
    </article>
  );
}

export default memo(ReaderArticle);
