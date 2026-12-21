'use client';

import { useEffect, useLayoutEffect, useRef, useCallback, useState, useMemo } from 'react';
import { createPortal } from 'react-dom';
import clsx from 'clsx';
import type { WordState } from '@/types';
import { sentenceContainsWord } from '@/lib/words';
import { useActiveLanguage, useScreenSize, useWordPanelStyle } from '@/utils/hooks';
import { isSmallScreen } from '@/lib/word-panel-style';
import { isWordVisible, popupPosition } from './popup-position';
import { TranslationDrawerProps } from './types';
import type { WordAnchor } from '@/components/MarkdownReader/types';
import { wordStateColors } from './constants';
import { ChevronRight, Maximize2, RefreshCw, Sparkles, Volume2, X, Zap } from 'lucide-react';
import TargetText from '@/components/TargetText';
import NestedWordButton from './components/NestedWordButton';
import Gloss from './components/Gloss';
import MeaningChoice from './components/MeaningChoice';
import { lookupAnnouncement } from './lookup-announcement';
import { useTranslations } from '@/i18n';

const levelState = (level: number) => `level${level}` as WordState;

export { type ExpandedDictionaryEntry } from './types';
export { TranslationDrawerSlot } from './slot';

/** Every reader word carries this attribute. */
const WORD_SELECTOR = '[data-word-state]';
/** Movement in CSS pixels over which a press is a drag, not a tap. */
const TAP_SLOP_PX = 10;

export default function TranslationDrawer({
  isOpen: rawIsOpen,
  word,
  sentence,
  anchor,
  entry,
  aiTranslation,
  aiPartOfSpeech,
  aiContextTranslation,
  aiContextPartOfSpeech,
  aiPhraseDetails,
  isDictionaryResult,
  isLoading,
  isContextLoading,
  isStreaming,
  isEnriching,
  error,
  existingEntry,
  meaning,
  wordState,
  onboardingSaveProgress,
  onClose,
  onSpeak,
  onSetLevel,
  onMarkKnown,
  onIgnore,
  onRequestContextTranslation,
  onEnrich,
  onRetranslate,
  onLookupWord,
  onAddToAnki,
  onAddCloze,
}: TranslationDrawerProps) {
  const t = useTranslations('reader.drawer');
  const pack = useActiveLanguage();
  const drawerRef = useRef<HTMLDivElement>(null);
  const [relatedExpanded, setRelatedExpanded] = useState(false);
  const screenSize = useScreenSize();
  const panelStyle = useWordPanelStyle();
  // Anki push status for single-word cards
  const [ankiStatus, setAnkiStatus] = useState<'idle' | 'loading' | 'done' | 'error'>('idle');
  // Cloze picker state for phrase selections
  const [clozePickerOpen, setClozePickerOpen] = useState(false);
  const [clozeBlankWord, setClozeBlankWord] = useState<string | null>(null);
  const [clozeStatus, setClozeStatus] = useState<'idle' | 'loading' | 'done' | 'error'>('idle');
  // Reset the "show all related forms" toggle whenever the looked-up word
  // changes — uses React's adjusting-state-during-render pattern so we avoid
  // a setState-in-effect cascade.
  const [prevWord, setPrevWord] = useState(word);
  if (word !== prevWord) {
    setPrevWord(word);
    setRelatedExpanded(false);
    setAnkiStatus('idle');
    setClozePickerOpen(false);
    setClozeBlankWord(null);
    setClozeStatus('idle');
  }

  const docked = screenSize === '2xl';
  const isOpen = useMemo(() => docked || rawIsOpen, [docked, rawIsOpen]);
  const idle = docked && !word.trim();

  // "All details" moves the lookup to the drawer until the next lookup opens.
  const [expanded, setExpanded] = useState(false);
  const [prevRawIsOpen, setPrevRawIsOpen] = useState(rawIsOpen);
  if (rawIsOpen !== prevRawIsOpen) {
    setPrevRawIsOpen(rawIsOpen);
    if (rawIsOpen) setExpanded(false);
  }

  // A lookup with no anchor (Practice, or a phrase with no word element) has
  // nowhere to put a popup, so it uses the drawer.
  const popupMode =
    !docked && isSmallScreen(screenSize) && panelStyle === 'popup' && !expanded && !!anchor;
  const popupOpen = popupMode && rawIsOpen;

  // The popup stays mounted for the 150 ms fade after it closes.
  const [popupMounted, setPopupMounted] = useState(popupOpen);
  const [popupClosing, setPopupClosing] = useState(false);
  const [popupEntering, setPopupEntering] = useState(popupOpen);
  if (popupOpen && !popupMounted) {
    setPopupMounted(true);
    setPopupClosing(false);
    setPopupEntering(true);
  } else if (popupOpen && popupClosing) {
    setPopupClosing(false);
  } else if (!popupOpen && popupMounted && !popupClosing) {
    setPopupClosing(true);
  }
  useEffect(() => {
    if (!popupEntering) return;
    const raf = requestAnimationFrame(() => setPopupEntering(false));
    return () => cancelAnimationFrame(raf);
  }, [popupEntering]);
  useEffect(() => {
    if (!popupClosing) return;
    const timer = setTimeout(() => {
      setPopupMounted(false);
      setPopupClosing(false);
    }, 150);
    return () => clearTimeout(timer);
  }, [popupClosing]);

  useEffect(() => {
    if (!isOpen || docked) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', handleKey);
    return () => document.removeEventListener('keydown', handleKey);
  }, [isOpen, onClose, docked]);

  // The drawer has no click-outside close, because it races with the click on
  // the next word. The popup closes on a tap, below.

  const onCloseRef = useRef(onClose);
  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);

  const popupRef = useRef<HTMLDivElement>(null);
  const [popupPos, setPopupPos] = useState<{ top: number; left: number } | null>(null);

  // The popup follows the word on a scroll, a resize or a rotation, and closes
  // when the word leaves the visible part of the reader.
  useLayoutEffect(() => {
    if (!popupOpen || !anchor) return;
    const el = popupRef.current;
    if (!el) return;
    const clicked: WordAnchor = anchor;
    let frame = 0;
    const place = (closeIfHidden: boolean) => {
      frame = 0;
      const target = clicked.element?.isConnected ? clicked.element : null;
      const box = target ? target.getBoundingClientRect() : clicked;
      const viewport = { width: window.innerWidth, height: window.innerHeight };
      if (target && closeIfHidden) {
        const scroller = target.closest('[data-reader-content]')?.getBoundingClientRect();
        const visible = scroller ?? {
          top: 0,
          left: 0,
          bottom: viewport.height,
          right: viewport.width,
        };
        if (!isWordVisible(box, visible)) {
          onCloseRef.current();
          return;
        }
      }
      setPopupPos(popupPosition(box, { width: el.offsetWidth, height: el.offsetHeight }, viewport));
    };
    const schedule = () => {
      if (!frame) frame = requestAnimationFrame(() => place(true));
    };
    place(false);
    const ro = new ResizeObserver(schedule);
    ro.observe(el);
    window.addEventListener('resize', schedule);
    document.addEventListener('scroll', schedule, true);
    return () => {
      cancelAnimationFrame(frame);
      ro.disconnect();
      window.removeEventListener('resize', schedule);
      document.removeEventListener('scroll', schedule, true);
    };
  }, [popupOpen, anchor]);

  // A tap outside the popup closes it, a tap on a word moves it there, and a
  // scroll or a drag does neither. A touch scroll ends in pointercancel.
  useEffect(() => {
    if (!popupOpen) return;
    let press: { id: number; x: number; y: number } | null = null;
    const handleDown = (e: PointerEvent) => {
      const target = e.target instanceof Element ? e.target : null;
      const keep =
        !!target && (!!popupRef.current?.contains(target) || !!target.closest(WORD_SELECTOR));
      press = keep ? null : { id: e.pointerId, x: e.clientX, y: e.clientY };
    };
    const handleUp = (e: PointerEvent) => {
      if (!press || press.id !== e.pointerId) return;
      const moved = Math.hypot(e.clientX - press.x, e.clientY - press.y) > TAP_SLOP_PX;
      press = null;
      if (!moved) onCloseRef.current();
    };
    const handleCancel = () => {
      press = null;
    };
    document.addEventListener('pointerdown', handleDown, true);
    document.addEventListener('pointerup', handleUp, true);
    document.addEventListener('pointercancel', handleCancel, true);
    return () => {
      document.removeEventListener('pointerdown', handleDown, true);
      document.removeEventListener('pointerup', handleUp, true);
      document.removeEventListener('pointercancel', handleCancel, true);
    };
  }, [popupOpen]);

  const handleSpeakWord = useCallback(() => onSpeak(word), [onSpeak, word]);
  const handleSpeakSentence = useCallback(() => onSpeak(sentence), [onSpeak, sentence]);

  // A popup action shows its colour, then closes 180 ms later. A new lookup
  // cancels the close, so it never closes the next word.
  const closeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useLayoutEffect(
    () => () => {
      if (closeTimer.current) clearTimeout(closeTimer.current);
      closeTimer.current = null;
    },
    [word, anchor],
  );
  const actAndClose = useCallback((action: () => void) => {
    action();
    if (closeTimer.current) clearTimeout(closeTimer.current);
    closeTimer.current = setTimeout(() => {
      closeTimer.current = null;
      onCloseRef.current();
    }, 180);
  }, []);

  // Languages with `pronunciation.audio: 'none'` (#307 §3.2a) have no sensible
  // synthesized voice — the speaker buttons absent themselves entirely.
  const speakable = pack.pronunciation.audio !== 'none';

  const currentState = wordState ?? existingEntry?.state ?? 'new';
  const stateColors = wordStateColors[currentState];
  const isPhrase = word.includes(' ');
  // After a nested lookup (issue #106) the drawer keeps the sentence of the
  // word the user originally clicked — genuine provenance, but not context
  // for the current word unless it actually occurs in it ("sien" is not in
  // "Ek het die katte gesien"). Only offer the in-context AI translation
  // when it does.
  const wordOccursInSentence = !!sentence && sentenceContainsWord(sentence, word, pack);

  const senses = entry?.senses ?? [];
  const hasRichEntry = senses.length > 0;
  const fallbackTranslation = aiTranslation ?? null;
  // The AI translation is the main text unless the user selected the dictionary (#621).
  const showAiContext = !!aiContextTranslation && meaning?.choice !== 'dictionary';
  const announcement = lookupAnnouncement({
    isOpen,
    word,
    isLoading: !!isLoading,
    error,
    hasResult: !!(hasRichEntry || fallbackTranslation || aiContextTranslation || aiPhraseDetails),
  });

  // The popup shows the first sense only. The drawer shows the rest.
  const firstSense = !showAiContext && hasRichEntry ? senses[0] : null;
  const primaryPartOfSpeech = showAiContext
    ? aiContextPartOfSpeech
    : firstSense
      ? firstSense.partOfSpeech
      : aiPartOfSpeech;

  const content = (
    <div
      data-testid="translation-drawer"
      aria-hidden={docked ? false : !isOpen}
      className={clsx(
        'flex flex-col border-l border-border bg-popover print:hidden',
        docked
          ? 'relative h-full w-full translate-x-0 shadow-none'
          : [
              'fixed inset-y-0 right-0 z-50 max-h-screen w-full max-w-full shadow-2xl transition-transform duration-300 ease-out sm:max-w-96',
              isOpen ? 'translate-x-0' : 'pointer-events-none translate-x-full',
            ],
      )}
      ref={drawerRef}
      role={docked ? 'complementary' : 'dialog'}
      aria-label={idle ? t('idleLabel') : t('label', { word })}
    >
      <div
        className="sr-only"
        role="status"
        aria-live="polite"
        aria-atomic="true"
        data-testid="lookup-announcement"
      >
        {announcement}
      </div>
      {idle ? (
        <div className="flex flex-1 flex-col items-center justify-center px-6 text-center">
          <p data-testid="translation-drawer-empty" className="text-sm text-muted-foreground">
            {t('empty')}
          </p>
        </div>
      ) : (
        <>
          {/* Header */}
          <div className="flex-shrink-0 border-b border-border bg-muted/50 px-4 py-3">
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span
                    className={`h-2.5 w-2.5 flex-shrink-0 rounded-full ${stateColors.dot}`}
                    title={t(`wordState.${currentState}`)}
                  />
                  <h2 className="text-xl font-semibold break-words text-foreground">
                    <TargetText>{word}</TargetText>
                  </h2>
                  {speakable && (
                    <button
                      onClick={handleSpeakWord}
                      className="rounded p-1 text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
                      title={t('hearPronunciation')}
                      aria-label={t('hearPronunciation')}
                    >
                      <Volume2 className="h-5 w-5" />
                    </button>
                  )}
                  {entry?.ipa && (
                    <TargetText
                      className={`text-sm text-muted-foreground ${
                        pack.script.direction === 'rtl' ? '' : 'font-mono'
                      }`}
                      as="span"
                    >
                      {entry.ipa}
                    </TargetText>
                  )}
                </div>
                {entry?.lemmaInfo && (
                  <p className="mt-1 text-xs text-muted-foreground">
                    {entry.lemmaInfo.label}{' '}
                    {onLookupWord ? (
                      <NestedWordButton
                        word={entry.lemmaInfo.stem}
                        onLookupWord={onLookupWord}
                        testId="lemma-stem-link"
                      />
                    ) : (
                      <TargetText className="font-medium text-foreground" as="span">
                        {entry.lemmaInfo.stem}
                      </TargetText>
                    )}
                  </p>
                )}
                <div className="mt-2 flex flex-wrap items-center gap-2">
                  <span
                    className={`inline-flex items-center gap-1.5 rounded-md px-2 py-1 text-xs font-medium ${stateColors.bg} ${stateColors.text}`}
                  >
                    <span className={`h-1.5 w-1.5 rounded-full ${stateColors.dot}`} />
                    {t(`wordState.${currentState}`)}
                  </span>
                  {/* Source attribution — always tells the user where the
                  currently-displayed translation came from. */}
                  {showAiContext ? (
                    <span className="inline-flex items-center gap-1 rounded-md bg-[var(--clay-soft)] px-2 py-0.5 text-xs font-medium text-[var(--clay)]">
                      <span className="h-1.5 w-1.5 rounded-full bg-[var(--clay)]" />
                      {t('source.aiInContext')}
                    </span>
                  ) : entry?.source === 'cache' ? (
                    <span className="inline-flex items-center gap-1 rounded-md bg-[var(--gold-soft)] px-2 py-0.5 text-xs font-medium text-[var(--gold-strong)]">
                      <span className="h-1.5 w-1.5 rounded-full bg-[var(--gold-strong)]" />
                      {t('source.learned')}
                    </span>
                  ) : isDictionaryResult ? (
                    <span className="inline-flex items-center gap-1 rounded-md bg-[var(--primary-soft)] px-2 py-0.5 text-xs font-medium text-[var(--primary-text)]">
                      <span className="h-1.5 w-1.5 rounded-full bg-primary" />
                      {t('source.onDevice')}
                    </span>
                  ) : (fallbackTranslation || aiPhraseDetails) && !isLoading ? (
                    <span className="inline-flex items-center gap-1 rounded-md bg-muted px-2 py-0.5 text-xs font-medium text-muted-foreground">
                      <span className="h-1.5 w-1.5 rounded-full bg-muted-foreground" />
                      {t('source.ai')}
                    </span>
                  ) : null}
                </div>
              </div>
              <button
                onClick={onClose}
                className={clsx(
                  'flex-shrink-0 rounded-lg p-1.5 text-muted-foreground transition-colors hover:bg-accent hover:text-foreground',
                  docked && 'hidden',
                )}
                aria-label={t('close')}
                title={t('closeTitle')}
              >
                <X className="h-5 w-5" />
              </button>
            </div>
          </div>

          {/* Body — scrollable */}
          <div className="flex-1 overflow-y-auto">
            {/* Definition section */}
            <section className="border-b border-border px-4 py-4">
              {isLoading ? (
                <div className="flex items-center gap-2 text-sm text-muted-foreground">
                  <span className="h-4 w-4 animate-spin rounded-full border-2 border-primary border-t-transparent" />
                  {t('lookingUp')}
                </div>
              ) : error ? (
                <p className="text-sm text-destructive">{error}</p>
              ) : showAiContext ? (
                <div>
                  <div>
                    {aiContextPartOfSpeech && (
                      <span className="mr-2 inline-block rounded bg-muted px-1.5 py-0.5 align-middle text-[10px] font-semibold tracking-wide text-muted-foreground uppercase">
                        {aiContextPartOfSpeech}
                      </span>
                    )}
                    <span className="leading-relaxed text-foreground">{aiContextTranslation}</span>
                  </div>
                  {hasRichEntry && (
                    <details className="group mt-3">
                      <summary className="flex cursor-pointer list-none items-center gap-1 text-xs font-medium text-muted-foreground hover:text-foreground">
                        <ChevronRight className="h-3 w-3 transition-transform group-open:rotate-90" />
                        {t('showDictionary', { count: senses.length })}
                      </summary>
                      <ol className="mt-2 space-y-2">
                        {senses.map((sense, i) => (
                          <li key={i} className="flex gap-3 text-sm">
                            <span className="mt-0.5 flex-shrink-0 text-xs font-medium text-muted-foreground tabular-nums">
                              {i + 1}.
                            </span>
                            <div className="min-w-0 flex-1">
                              {sense.partOfSpeech && (
                                <span className="mr-2 inline-block rounded bg-muted px-1.5 py-0.5 align-middle text-[10px] font-semibold tracking-wide text-muted-foreground uppercase">
                                  {sense.partOfSpeech}
                                </span>
                              )}
                              <span className="text-foreground">
                                <Gloss text={sense.gloss} onLookupWord={onLookupWord} />
                              </span>
                            </div>
                          </li>
                        ))}
                      </ol>
                    </details>
                  )}
                </div>
              ) : hasRichEntry ? (
                <ol className="space-y-3">
                  {senses.map((sense, i) => (
                    <li key={i} className="flex gap-3">
                      <span className="mt-0.5 flex-shrink-0 text-xs font-medium text-muted-foreground tabular-nums">
                        {i + 1}.
                      </span>
                      <div className="min-w-0 flex-1">
                        {sense.partOfSpeech && (
                          <span className="mr-2 inline-block rounded bg-muted px-1.5 py-0.5 align-middle text-[10px] font-semibold tracking-wide text-muted-foreground uppercase">
                            {sense.partOfSpeech}
                          </span>
                        )}
                        <span className="leading-relaxed text-foreground">
                          <Gloss text={sense.gloss} onLookupWord={onLookupWord} />
                        </span>
                      </div>
                    </li>
                  ))}
                </ol>
              ) : fallbackTranslation ? (
                <div>
                  {aiPartOfSpeech && (
                    <span className="mr-2 inline-block rounded bg-muted px-1.5 py-0.5 align-middle text-[10px] font-semibold tracking-wide text-muted-foreground uppercase">
                      {aiPartOfSpeech}
                    </span>
                  )}
                  <span className="leading-relaxed text-foreground">
                    {fallbackTranslation}
                    {isStreaming && (
                      <span
                        className="-mb-0.5 ml-0.5 inline-block h-4 w-1.5 animate-pulse bg-primary"
                        aria-hidden="true"
                      />
                    )}
                  </span>
                </div>
              ) : (
                <p className="text-sm text-muted-foreground italic">{t('noDefinition')}</p>
              )}

              {/* In-context AI button — always offered for single-word lookups so the
              user can ask the LLM to re-read the sentence and give a more nuanced
              translation than the bare dictionary gloss. */}
              {!isPhrase &&
                !isLoading &&
                !isContextLoading &&
                onRequestContextTranslation &&
                wordOccursInSentence && (
                  <button
                    onClick={onRequestContextTranslation}
                    className="mt-3 inline-flex items-center gap-1.5 rounded-md bg-[var(--clay-soft)] px-2.5 py-1 text-xs font-medium text-[var(--clay)] transition-colors hover:bg-[color-mix(in_srgb,var(--clay)_18%,transparent)]"
                    title={t('inContextTitle')}
                  >
                    <Zap className="h-3 w-3" />
                    {t('inContext')}
                  </button>
                )}
              {isContextLoading && (
                <span className="mt-3 inline-flex items-center gap-1.5 text-xs text-[var(--clay)]">
                  <span className="h-3 w-3 animate-spin rounded-full border-2 border-[var(--clay)] border-t-transparent" />
                  {t('askingAi')}
                </span>
              )}

              {/* Enrich — upgrade a fast streamed gloss to the full dictionary entry
              (senses, IPA, etymology, related forms). Only offered for a bare AI
              gloss (the page passes onEnrich only when there's no rich entry yet). */}
              {onEnrich &&
                !isPhrase &&
                !isLoading &&
                !isStreaming &&
                !isContextLoading &&
                !isEnriching && (
                  <button
                    onClick={onEnrich}
                    className="mt-3 ml-2 inline-flex items-center gap-1.5 rounded-md bg-muted px-2.5 py-1 text-xs font-medium text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
                    title={t('enrichTitle')}
                  >
                    <Sparkles className="h-3 w-3" />
                    {t('enrich')}
                  </button>
                )}
              {isEnriching && (
                <span className="mt-3 ml-2 inline-flex items-center gap-1.5 text-xs text-muted-foreground">
                  <span className="h-3 w-3 animate-spin rounded-full border-2 border-muted-foreground border-t-transparent" />
                  {t('enriching')}
                </span>
              )}
            </section>

            {meaning && !isLoading && <MeaningChoice {...meaning} isStreaming={!!isStreaming} />}
            {/* Rich phrase details (idiom, literal breakdown, usage notes, register) */}
            {aiPhraseDetails &&
              (aiPhraseDetails.literalBreakdown ||
                aiPhraseDetails.idiomaticMeaning ||
                aiPhraseDetails.usageNotes ||
                aiPhraseDetails.register) && (
                <section className="space-y-3 border-b border-border px-4 py-3">
                  {aiPhraseDetails.idiomaticMeaning && (
                    <div>
                      <h3 className="mb-1 text-[11px] font-semibold tracking-wider text-muted-foreground uppercase">
                        {t('idiomaticMeaning')}
                      </h3>
                      <p className="text-sm leading-relaxed text-foreground">
                        {aiPhraseDetails.idiomaticMeaning}
                      </p>
                    </div>
                  )}
                  {aiPhraseDetails.literalBreakdown && (
                    <div>
                      <h3 className="mb-1 text-[11px] font-semibold tracking-wider text-muted-foreground uppercase">
                        {t('literally')}
                      </h3>
                      <p className="text-sm leading-relaxed text-foreground italic">
                        {aiPhraseDetails.literalBreakdown}
                      </p>
                    </div>
                  )}
                  {aiPhraseDetails.usageNotes && (
                    <div>
                      <h3 className="mb-1 text-[11px] font-semibold tracking-wider text-muted-foreground uppercase">
                        {t('usage')}
                      </h3>
                      <p className="text-sm leading-relaxed text-foreground">
                        {aiPhraseDetails.usageNotes}
                      </p>
                    </div>
                  )}
                  {aiPhraseDetails.register && aiPhraseDetails.register !== 'neutral' && (
                    <div className="inline-flex items-center gap-1.5 rounded-md bg-secondary px-2 py-0.5 text-[11px] font-medium text-secondary-foreground">
                      {aiPhraseDetails.register}
                    </div>
                  )}
                </section>
              )}

            {/* Etymology */}
            {entry?.etymology && (
              <section className="border-b border-border px-4 py-3">
                <h3 className="mb-1 text-[11px] font-semibold tracking-wider text-muted-foreground uppercase">
                  {t('etymology')}
                </h3>
                <p className="text-sm leading-relaxed text-foreground">{entry.etymology}</p>
              </section>
            )}

            {/* Related forms — capped at 3 with expand toggle to keep the drawer
            from being flooded by polysemous words (e.g. "Dit" has ~20 forms). */}
            {entry?.relatedForms &&
              entry.relatedForms.length > 0 &&
              (() => {
                const total = entry.relatedForms.length;
                const COLLAPSED_COUNT = 3;
                const shown = relatedExpanded
                  ? entry.relatedForms
                  : entry.relatedForms.slice(0, COLLAPSED_COUNT);
                const hiddenCount = total - shown.length;
                return (
                  <section className="border-b border-border px-4 py-3">
                    <h3 className="mb-2 text-[11px] font-semibold tracking-wider text-muted-foreground uppercase">
                      {t('relatedForms')}
                    </h3>
                    <ul className="space-y-1">
                      {shown.map((r, i) => (
                        <li key={i} className="text-sm">
                          {onLookupWord ? (
                            <NestedWordButton
                              word={r.form}
                              onLookupWord={onLookupWord}
                              testId="related-form-link"
                            />
                          ) : (
                            <TargetText className="font-medium text-foreground" as="span">
                              {r.form}
                            </TargetText>
                          )}
                          <span className="ml-2 text-xs text-muted-foreground">{r.relation}</span>
                        </li>
                      ))}
                    </ul>
                    {total > COLLAPSED_COUNT && (
                      <button
                        onClick={() => setRelatedExpanded((v) => !v)}
                        className="mt-2 text-xs font-medium text-primary transition-colors hover:text-[var(--primary-text)]"
                      >
                        {relatedExpanded ? t('showFewer') : t('showAll', { count: total })}
                        {!relatedExpanded && hiddenCount > 0 && (
                          <span className="ml-1 text-muted-foreground">+{hiddenCount}</span>
                        )}
                      </button>
                    )}
                  </section>
                );
              })()}

            {/* Sentence — only render if a sentence was provided */}
            {sentence && (
              <section className="border-b border-border px-4 py-3">
                <div className="flex items-start gap-2">
                  <TargetText
                    className="flex-1 text-sm leading-relaxed text-muted-foreground italic"
                    as="p"
                  >
                    {sentence}
                  </TargetText>
                  {speakable && (
                    <button
                      onClick={handleSpeakSentence}
                      className="flex-shrink-0 rounded p-1 text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
                      title={t('hearSentence')}
                      aria-label={t('hearSentence')}
                    >
                      <Volume2 className="h-4 w-4" />
                    </button>
                  )}
                </div>
              </section>
            )}
          </div>

          {/* Footer — action buttons. */}
          {(onSetLevel ||
            onMarkKnown ||
            onIgnore ||
            onRetranslate ||
            onAddToAnki ||
            onAddCloze) && (
            <div className="flex-shrink-0 space-y-2 border-t border-border bg-muted/50 px-4 py-3">
              {onboardingSaveProgress && (
                <div
                  className="rounded-xl border border-[var(--gold-lip)] bg-[var(--gold-soft)] p-3"
                  data-testid="onboarding-drawer-progress"
                  role="status"
                >
                  <div className="flex items-center justify-between gap-3 text-xs">
                    <span className="font-semibold text-foreground">
                      {onboardingSaveProgress.currentWordSaved
                        ? t('onboarding.saved')
                        : t('onboarding.chooseLevel')}
                    </span>
                    <span className="shrink-0 font-bold text-[var(--gold-strong)]">
                      {t('onboarding.ready', {
                        saved: Math.min(
                          onboardingSaveProgress.savedCount,
                          onboardingSaveProgress.target,
                        ),
                        target: onboardingSaveProgress.target,
                      })}
                    </span>
                  </div>
                  <div className="mt-2 grid grid-cols-3 gap-1.5" aria-hidden="true">
                    {Array.from({ length: onboardingSaveProgress.target }, (_, index) => (
                      <span
                        key={index}
                        className={`h-1.5 rounded-full transition-colors duration-300 ${
                          index < onboardingSaveProgress.savedCount ? 'bg-primary' : 'bg-border'
                        }`}
                      />
                    ))}
                  </div>
                </div>
              )}
              {(onSetLevel || onMarkKnown || onIgnore) && (
                <div className="flex flex-wrap items-center gap-2">
                  {onSetLevel && (
                    <div className="flex gap-1">
                      {[1, 2, 3, 4].map((level) => {
                        const stateKey = levelState(level);
                        const isActive = currentState === stateKey;
                        const colors = wordStateColors[stateKey];
                        return (
                          <button
                            key={level}
                            onClick={() => onSetLevel(level as 1 | 2 | 3 | 4)}
                            data-testid={`word-level-${level}`}
                            aria-label={t('saveAtLevel', { level })}
                            className={`h-9 w-9 rounded-lg text-sm font-semibold transition-all ${
                              isActive
                                ? `${colors.bg} ${colors.text} ring-2 ring-offset-1 ring-offset-popover ${colors.ring}`
                                : 'bg-muted text-muted-foreground hover:bg-accent'
                            }`}
                            title={t('levelTitle', { level })}
                          >
                            {level}
                          </button>
                        );
                      })}
                    </div>
                  )}
                  {onMarkKnown && (
                    <button
                      onClick={onMarkKnown}
                      data-testid="mark-word-known"
                      className={`h-9 rounded-lg px-3 text-sm font-medium transition-colors ${
                        currentState === 'known'
                          ? 'bg-primary text-primary-foreground ring-2 ring-primary ring-offset-1 ring-offset-popover'
                          : 'bg-muted text-foreground hover:bg-[var(--primary-soft)] hover:text-[var(--primary-text)]'
                      }`}
                      title={t('markKnownTitle')}
                    >
                      {t('markKnown')}
                    </button>
                  )}
                  {onIgnore && (
                    <button
                      onClick={onIgnore}
                      data-testid="ignore-word"
                      className={`h-9 rounded-lg px-3 text-sm font-medium transition-colors ${
                        currentState === 'ignored'
                          ? 'bg-muted-foreground text-card ring-2 ring-muted-foreground ring-offset-1 ring-offset-popover'
                          : 'bg-muted text-foreground hover:bg-accent'
                      }`}
                      title={t('ignoreTitle')}
                    >
                      {t('ignore')}
                    </button>
                  )}
                </div>
              )}
              {onRetranslate && (
                <button
                  onClick={onRetranslate}
                  className="flex w-full items-center justify-center gap-1.5 rounded-md border border-border px-3 py-1.5 text-xs font-medium text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
                  title={t('retranslateTitle')}
                >
                  <RefreshCw className="h-3.5 w-3.5" />
                  {t('retranslate')}
                </button>
              )}
              {/* Anki — single word: pure word card */}
              {!isPhrase && onAddToAnki && (hasRichEntry || fallbackTranslation) && !isLoading && (
                <button
                  data-testid="add-to-anki-btn"
                  onClick={async () => {
                    if (ankiStatus === 'loading' || ankiStatus === 'done') return;
                    setAnkiStatus('loading');
                    try {
                      await onAddToAnki();
                      setAnkiStatus('done');
                    } catch {
                      setAnkiStatus('error');
                    }
                  }}
                  disabled={ankiStatus === 'loading' || ankiStatus === 'done'}
                  className={`flex w-full items-center justify-center gap-1.5 rounded-md border px-3 py-1.5 text-xs font-medium transition-colors ${
                    ankiStatus === 'done'
                      ? 'cursor-default border-primary/40 bg-primary/10 text-[var(--primary-text)]'
                      : ankiStatus === 'error'
                        ? 'border-destructive/40 bg-destructive/10 text-destructive hover:bg-destructive/20'
                        : 'border-border text-muted-foreground hover:bg-accent hover:text-foreground'
                  }`}
                >
                  {ankiStatus === 'done'
                    ? t('anki.added')
                    : ankiStatus === 'loading'
                      ? t('anki.adding')
                      : ankiStatus === 'error'
                        ? t('anki.error')
                        : t('anki.add')}
                </button>
              )}
              {/* Anki — phrase: cloze card with inline word picker */}
              {isPhrase && onAddCloze && (fallbackTranslation || aiPhraseDetails) && !isLoading && (
                <div data-testid="add-cloze-section">
                  {!clozePickerOpen ? (
                    <button
                      data-testid="add-cloze-btn"
                      onClick={() => setClozePickerOpen(true)}
                      className="flex w-full items-center justify-center gap-1.5 rounded-md border border-border px-3 py-1.5 text-xs font-medium text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
                    >
                      {t('cloze.add')}
                    </button>
                  ) : (
                    <div className="space-y-2">
                      <p className="text-xs text-muted-foreground">{t('cloze.pickWord')}</p>
                      <div className="flex flex-wrap gap-1" data-testid="cloze-word-chips">
                        {word
                          .split(/\s+/)
                          .filter(Boolean)
                          .map((w, i) => (
                            <button
                              key={i}
                              data-testid={`cloze-chip-${i}`}
                              onClick={() => setClozeBlankWord(clozeBlankWord === w ? null : w)}
                              className={`rounded px-2 py-0.5 text-sm font-medium transition-colors ${
                                clozeBlankWord === w
                                  ? 'bg-primary text-primary-foreground'
                                  : 'bg-muted text-foreground hover:bg-accent'
                              }`}
                            >
                              {w}
                            </button>
                          ))}
                      </div>
                      {clozeBlankWord && (
                        <p
                          className="font-mono text-xs text-muted-foreground"
                          data-testid="cloze-preview"
                        >
                          {word
                            .split(/\s+/)
                            .filter(Boolean)
                            .map((w, i) => (
                              <span key={i}>
                                {i > 0 && ' '}
                                {w === clozeBlankWord ? (
                                  <span className="font-semibold text-primary">[{w}]</span>
                                ) : (
                                  w
                                )}
                              </span>
                            ))}
                        </p>
                      )}
                      <div className="flex gap-2">
                        <button
                          data-testid="cloze-send-btn"
                          onClick={async () => {
                            if (
                              !clozeBlankWord ||
                              clozeStatus === 'loading' ||
                              clozeStatus === 'done'
                            )
                              return;
                            setClozeStatus('loading');
                            try {
                              await onAddCloze(clozeBlankWord);
                              setClozeStatus('done');
                            } catch {
                              setClozeStatus('error');
                            }
                          }}
                          disabled={
                            !clozeBlankWord || clozeStatus === 'loading' || clozeStatus === 'done'
                          }
                          className={`flex-1 rounded-md border px-3 py-1.5 text-xs font-medium transition-colors ${
                            !clozeBlankWord || clozeStatus === 'loading'
                              ? 'cursor-not-allowed border-border text-muted-foreground opacity-50'
                              : clozeStatus === 'done'
                                ? 'cursor-default border-primary/40 bg-primary/10 text-[var(--primary-text)]'
                                : clozeStatus === 'error'
                                  ? 'border-destructive/40 bg-destructive/10 text-destructive hover:bg-destructive/20'
                                  : 'border-border text-muted-foreground hover:bg-accent hover:text-foreground'
                          }`}
                        >
                          {clozeStatus === 'done'
                            ? t('cloze.sent')
                            : clozeStatus === 'loading'
                              ? t('cloze.sending')
                              : clozeStatus === 'error'
                                ? t('cloze.error')
                                : t('cloze.send')}
                        </button>
                        {clozeStatus !== 'done' && (
                          <button
                            data-testid="cloze-cancel-btn"
                            onClick={() => {
                              setClozePickerOpen(false);
                              setClozeBlankWord(null);
                              setClozeStatus('idle');
                            }}
                            className="rounded-md border border-border px-3 py-1.5 text-xs font-medium text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
                          >
                            {t('cloze.cancel')}
                          </button>
                        )}
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>
          )}
        </>
      )}
    </div>
  );

  const popupContent = (
    <div
      ref={popupRef}
      data-testid="word-popup"
      role="dialog"
      aria-label={t('label', { word })}
      className={clsx(
        'fixed z-50 w-80 max-w-[calc(100vw-16px)] origin-top rounded-xl border border-border bg-popover shadow-2xl transition-[opacity,transform] duration-150 ease-in print:hidden',
        popupClosing || popupEntering
          ? 'pointer-events-none scale-95 opacity-0'
          : 'scale-100 opacity-100',
      )}
      style={{
        top: popupPos?.top ?? -9999,
        left: popupPos?.left ?? -9999,
        visibility: popupPos ? 'visible' : 'hidden',
      }}
    >
      <div
        className="sr-only"
        role="status"
        aria-live="polite"
        aria-atomic="true"
        data-testid="lookup-announcement"
      >
        {announcement}
      </div>

      <div className="flex items-start justify-between gap-2 border-b border-border px-3 py-2.5">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-1.5">
            <span
              className={`h-2 w-2 flex-shrink-0 rounded-full ${stateColors.dot}`}
              title={t(`wordState.${currentState}`)}
            />
            <h2 className="text-base font-semibold break-words text-foreground">
              <TargetText>{word}</TargetText>
            </h2>
            {speakable && (
              <button
                onClick={handleSpeakWord}
                className="rounded p-1 text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
                title={t('hearPronunciation')}
                aria-label={t('hearPronunciation')}
              >
                <Volume2 className="h-4 w-4" />
              </button>
            )}
            {entry?.ipa && (
              <TargetText
                className={`text-xs text-muted-foreground ${
                  pack.script.direction === 'rtl' ? '' : 'font-mono'
                }`}
                as="span"
              >
                {entry.ipa}
              </TargetText>
            )}
          </div>
          {entry?.lemmaInfo && (
            <p className="mt-0.5 text-xs text-muted-foreground">
              {entry.lemmaInfo.label}{' '}
              {onLookupWord ? (
                <NestedWordButton
                  word={entry.lemmaInfo.stem}
                  onLookupWord={onLookupWord}
                  testId="lemma-stem-link"
                />
              ) : (
                <TargetText className="font-medium text-foreground" as="span">
                  {entry.lemmaInfo.stem}
                </TargetText>
              )}
            </p>
          )}
        </div>
        <button
          onClick={onClose}
          className="flex-shrink-0 rounded-lg p-1 text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
          aria-label={t('close')}
          title={t('closeTitle')}
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      <div className="px-3 py-2.5" data-testid="word-popup-gloss">
        {isLoading ? (
          <div className="flex items-center gap-2 text-sm text-muted-foreground">
            <span className="h-3.5 w-3.5 animate-spin rounded-full border-2 border-primary border-t-transparent" />
            {t('lookingUp')}
          </div>
        ) : error ? (
          <p className="text-sm text-destructive">{error}</p>
        ) : showAiContext || firstSense || fallbackTranslation ? (
          <div className="text-sm leading-relaxed text-foreground">
            {primaryPartOfSpeech && (
              <span className="mr-1.5 inline-block rounded bg-muted px-1.5 py-0.5 align-middle text-[10px] font-semibold tracking-wide text-muted-foreground uppercase">
                {primaryPartOfSpeech}
              </span>
            )}
            {(showAiContext ? aiContextTranslation : null) ??
              (firstSense ? (
                <Gloss text={firstSense.gloss} onLookupWord={onLookupWord} />
              ) : (
                fallbackTranslation
              ))}
            {isStreaming && (
              <span
                className="-mb-0.5 ml-0.5 inline-block h-3.5 w-1.5 animate-pulse bg-primary"
                aria-hidden="true"
              />
            )}
          </div>
        ) : (
          <p className="text-sm text-muted-foreground italic">{t('noDefinition')}</p>
        )}
      </div>

      {(onSetLevel || onMarkKnown || onIgnore) && (
        <div className="space-y-2 border-t border-border bg-muted/50 px-3 py-2.5">
          {onboardingSaveProgress && (
            <div
              className="rounded-lg border border-[var(--gold-lip)] bg-[var(--gold-soft)] p-2"
              data-testid="onboarding-drawer-progress"
              role="status"
            >
              <div className="flex items-center justify-between gap-2 text-xs">
                <span className="font-semibold text-foreground">
                  {onboardingSaveProgress.currentWordSaved
                    ? t('onboarding.saved')
                    : t('onboarding.chooseLevel')}
                </span>
                <span className="shrink-0 font-bold text-[var(--gold-strong)]">
                  {Math.min(onboardingSaveProgress.savedCount, onboardingSaveProgress.target)}/
                  {onboardingSaveProgress.target}
                </span>
              </div>
            </div>
          )}
          {onSetLevel && (
            <div className="flex gap-1.5">
              {[1, 2, 3, 4].map((level) => {
                const stateKey = levelState(level);
                const isActive = currentState === stateKey;
                const colors = wordStateColors[stateKey];
                return (
                  <button
                    key={level}
                    onClick={() => actAndClose(() => onSetLevel(level as 1 | 2 | 3 | 4))}
                    data-testid={`word-level-${level}`}
                    aria-label={t('saveAtLevel', { level })}
                    className={`h-8 flex-1 cursor-pointer rounded-lg text-sm font-semibold transition-all ${
                      isActive
                        ? `${colors.bg} ${colors.text} ring-2 ring-offset-1 ring-offset-popover ${colors.ring}`
                        : 'bg-muted text-muted-foreground hover:bg-accent'
                    }`}
                    title={t('levelTitle', { level })}
                  >
                    {level}
                  </button>
                );
              })}
            </div>
          )}
          {(onMarkKnown || onIgnore) && (
            <div className="flex gap-1.5">
              {onMarkKnown && (
                <button
                  onClick={() => actAndClose(onMarkKnown)}
                  data-testid="mark-word-known"
                  className={`h-8 flex-1 cursor-pointer rounded-lg px-2.5 text-sm font-medium transition-colors ${
                    currentState === 'known'
                      ? 'bg-primary text-primary-foreground ring-2 ring-primary ring-offset-1 ring-offset-popover'
                      : 'bg-muted text-foreground hover:bg-[var(--primary-soft)] hover:text-[var(--primary-text)]'
                  }`}
                  title={t('markKnownTitle')}
                >
                  {t('markKnown')}
                </button>
              )}
              {onIgnore && (
                <button
                  onClick={() => actAndClose(onIgnore)}
                  data-testid="ignore-word"
                  className={`h-8 flex-1 cursor-pointer rounded-lg px-2.5 text-sm font-medium transition-colors ${
                    currentState === 'ignored'
                      ? 'bg-muted-foreground text-card ring-2 ring-muted-foreground ring-offset-1 ring-offset-popover'
                      : 'bg-muted text-foreground hover:bg-accent'
                  }`}
                  title={t('ignoreTitle')}
                >
                  {t('ignore')}
                </button>
              )}
            </div>
          )}
        </div>
      )}

      <button
        onClick={() => setExpanded(true)}
        data-testid="word-popup-details"
        className="flex w-full items-center justify-center gap-1.5 rounded-b-xl border-t border-border px-3 py-2 text-xs font-medium text-muted-foreground transition-colors hover:bg-accent/50 hover:text-foreground"
        title={t('allDetailsTitle')}
      >
        <Maximize2 className="h-3.5 w-3.5" />
        {t('allDetails')}
      </button>
    </div>
  );

  if (typeof document === 'undefined') return null;
  if (popupMode) return popupMounted ? createPortal(popupContent, document.body) : null;
  if (docked) return content;
  return createPortal(content, document.body);
}
