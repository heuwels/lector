'use client';

import { useEffect, useState, useCallback, useMemo, use, useRef } from 'react';
import { useRouter } from 'next/navigation';
import { PageTurn } from '@/components/Loaders';
import MarkdownReader from '@/components/MarkdownReader';
import OnboardingCoach from '@/components/OnboardingCoach';
import TranslationDrawer, { TranslationDrawerSlot } from '@/components/TranslationDrawer';
import { Button } from '@/components/ui/button';
import ListenAlong from '@/components/ListenAlong';
import {
  type Lesson,
  type LessonSummary,
  type AudioTranscriptSegment,
  type VocabEntry,
  type WordState,
  getEntitlements,
  createOnboardingCloze,
  getLesson,
  getLessonsForCollection,
  getLessonSegments,
  lessonAudioUrl,
  retryTranscription,
  getKnownWordsMap,
  bulkUpdateWordStates,
  saveVocab,
  getVocabByText,
  updateVocabState,
  updateLesson,
  incrementDailyStat,
  markVocabPushedToAnki,
  completeLesson,
} from '@/lib/data-layer';
import { phraseSelectionLimitPayload, showPlanLimitToast } from '@/lib/plan-limits';
import { addWordCard, addClozeCard, buildSourceLinkHtml } from '@/lib/anki';
import { queueForAnki } from '@/lib/anki-queue';
import { useAnkiTransport } from '@/lib/anki-transport';
import { translateWord, translatePhrase, streamWordGloss, enrichWord } from '@/lib/claude';
import {
  acceptedMeaning,
  activeMeaningChoice,
  aiMeaning,
  customMeaningText,
  dictionaryMeaning,
  hasDictionaryMeaning,
  type MeaningChoice,
} from '../meaning';
import {
  lookupWordRemote,
  cacheAcceptedTranslation,
  type ExpandedDictionaryEntry,
} from '@/lib/dictionary-client';
import { getSpeakOnWordClick, speak } from '@/lib/tts';
import { isComposing } from '@/lib/keyboard';
import {
  foldWord,
  getLanguageConfig,
  isPhraseText,
  isValidLanguageCode,
  makeWordSegmentation,
  parseStoredSegmentWords,
  type WordSegmentation,
} from '@/lib/languages';
import { toast } from 'sonner';
import { Headphones, LoaderCircle, WandSparkles } from 'lucide-react';
import { v4 as uuidv4 } from 'uuid';
import { WordPanelState } from '../types';
import { useActiveLanguage } from '@/utils/hooks';
import { useTranslations } from '@/i18n';
import { patchWordState } from '@/components/MarkdownReader/optimistic-word-state';
import SimplifyBar from '@/components/SimplifyBar';
import { hasSimplifiedText, isSimplifying } from '@/lib/simplified-lesson';
import { useSimplifiedLesson } from '../useSimplifiedLesson';
import type { WordAnchor, WordSource } from '@/components/MarkdownReader/types';
import {
  encounteredOnboardingTerms,
  getOnboardingSnapshot,
  hasOnboardingPhraseLookup,
  recordLearnerEvent,
  savedOnboardingWords,
  updateOnboardingProgress,
  type OnboardingSnapshot,
} from '@/lib/onboarding';

// How long the Undo action of Mark remaining as known stays open, in ms.
const MARK_REMAINING_UNDO_MS = 8000;

export default function ReadPage({ params }: { params: Promise<{ bookId: string }> }) {
  const { bookId: lessonId } = use(params);
  const t = useTranslations('reader.page');
  const tSimplify = useTranslations('reader.simplify');
  const tTranscription = useTranslations('reader.transcription');
  const tMark = useTranslations('reader.markRemaining');
  const router = useRouter();
  const activeLang = useActiveLanguage();
  const ankiTransport = useAnkiTransport();

  const [lesson, setLesson] = useState<Lesson | null>(null);
  // The LESSON's pack, not the active one — same precedent as MarkdownReader.
  // An Anki export needs it (#289 4.7): a Chinese lesson read while the client
  // thinks the active language is spaced would take the regex path and throw.
  const lessonPack =
    lesson?.language && isValidLanguageCode(lesson.language)
      ? getLanguageConfig(lesson.language)
      : activeLang;
  const [siblings, setSiblings] = useState<LessonSummary[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  // A catalogue key, or the text of an error that the data layer gives.
  const [error, setError] = useState<{ key: 'notFound' | 'loadFailed' } | { text: string } | null>(
    null,
  );
  const simplified = useSimplifiedLesson(lessonId);
  const { reload: reloadSimplified } = simplified;
  // The word list of the version on the page, as in MarkdownReader.
  const segmentWords =
    simplified.version === 'simplified' ? simplified.data?.segmentWords : lesson?.segmentWords;
  const segmentation = useMemo(
    () => makeWordSegmentation(parseStoredSegmentWords(segmentWords)),
    [segmentWords],
  );
  const readPosition = useRef(0);
  const handleReadPosition = useCallback((position: number) => {
    readPosition.current = position;
  }, []);
  // Listen-along (#185): the audio lesson's transcript segments + mode toggle.
  const [segments, setSegments] = useState<AudioTranscriptSegment[]>([]);
  const [listenMode, setListenMode] = useState(false);
  const [readerWordStates, setReaderWordStates] = useState<Map<string, WordState>>(new Map());
  const readerWordStatesRef = useRef(readerWordStates);
  const readerWordStateLoadRef = useRef<{
    key: string;
    promise: Promise<Map<string, WordState>>;
  } | null>(null);
  const translationRequestId = useRef(0);
  const existingEntryLookup = useRef<Promise<VocabEntry | undefined> | null>(null);
  // For transcript lessons (#334): the segment source of the word currently in
  // the drawer, so a mined card can carry its timestamped YouTube link.
  const currentWordSourceRef = useRef<WordSource | null>(null);

  const [wordPanel, setWordPanel] = useState<WordPanelState>({
    isOpen: false,
    word: '',
    isPhrase: false,
    sentence: '',
    anchor: null,
    translation: null,
    partOfSpeech: null,
    dictEntry: null,
    aiContextTranslation: null,
    aiContextPartOfSpeech: null,
    aiStructured: null,
    phraseDetails: null,
    isLoading: false,
    isContextLoading: false,
    isStreamingGloss: false,
    isEnriching: false,
    isDictionaryResult: false,
    error: null,
    existingEntry: null,
    aiTranslated: false,
    aiMeaningCached: false,
    meaningChoice: null,
    customMeaning: null,
  });

  const [onboarding, setOnboarding] = useState<OnboardingSnapshot | null>(null);
  const onboardingLessonOpenRef = useRef<string | null>(null);
  const onboardingActive =
    onboarding?.progress?.status === 'in_progress' &&
    onboarding.progress.recommendedLessonId === lessonId;

  const refreshOnboarding = useCallback(async () => {
    try {
      const snapshot = await getOnboardingSnapshot();
      setOnboarding(snapshot);
      return snapshot;
    } catch {
      return null;
    }
  }, []);

  useEffect(() => {
    void refreshOnboarding();
  }, [refreshOnboarding]);

  // Load lesson
  useEffect(() => {
    async function loadLesson() {
      try {
        setIsLoading(true);
        const wordStateKey = `${lessonId}:${activeLang.code}`;
        if (readerWordStateLoadRef.current?.key !== wordStateKey) {
          readerWordStateLoadRef.current = {
            key: wordStateKey,
            promise: getKnownWordsMap(),
          };
        }
        const [loadedLesson, loadedWordStates] = await Promise.all([
          getLesson(lessonId),
          readerWordStateLoadRef.current.promise,
        ]);

        if (!loadedLesson) {
          setError({ key: 'notFound' });
          return;
        }

        readerWordStatesRef.current = loadedWordStates;
        setReaderWordStates(loadedWordStates);
        setLesson(loadedLesson);

        // Load sibling lessons for prev/next navigation
        if (loadedLesson.collectionId) {
          const allLessons = await getLessonsForCollection(loadedLesson.collectionId);
          setSiblings(allLessons);
        }
      } catch (err) {
        console.error('Error loading lesson:', err);
        setError(err instanceof Error ? { text: err.message } : { key: 'loadFailed' });
      } finally {
        setIsLoading(false);
      }
    }

    loadLesson();
  }, [activeLang.code, lessonId]);

  // Audio lesson (#185): fetch segments once transcription is done, and poll
  // the lesson while it's still transcribing so the reader unlocks by itself.
  const transcriptionStatus = lesson?.transcriptionStatus ?? null;
  useEffect(() => {
    if (transcriptionStatus === 'done') {
      let cancelled = false;
      getLessonSegments(lessonId).then((loaded) => {
        if (!cancelled) setSegments(loaded);
      });
      return () => {
        cancelled = true;
      };
    }
    if (transcriptionStatus !== 'pending' && transcriptionStatus !== 'processing') return;
    const timer = setInterval(async () => {
      try {
        const updated = await getLesson(lessonId);
        if (updated && updated.transcriptionStatus !== transcriptionStatus) setLesson(updated);
      } catch {
        /* transient — next tick retries */
      }
    }, 4000);
    return () => clearInterval(timer);
  }, [lessonId, transcriptionStatus]);

  async function handleRetryTranscription() {
    try {
      await retryTranscription(lessonId);
      const updated = await getLesson(lessonId);
      if (updated) setLesson(updated);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : tTranscription('retryFailed'));
    }
  }

  const applyReaderWordState = useCallback(
    (word: string, state: WordState) => {
      const key = foldWord(word, activeLang);
      const patch = patchWordState(readerWordStatesRef.current, key, state);
      readerWordStatesRef.current = patch.map;
      setReaderWordStates(patch.map);

      return () => {
        const restored = patch.rollback(readerWordStatesRef.current);
        if (restored === readerWordStatesRef.current) return;
        readerWordStatesRef.current = restored;
        setReaderWordStates(restored);
      };
    },
    [activeLang],
  );

  const setReaderMap = useCallback((map: Map<string, WordState>) => {
    readerWordStatesRef.current = map;
    setReaderWordStates(map);
  }, []);

  // Sets `words` to `state` in the reader map, but only where the map still
  // holds `expected`. A newer choice by the learner wins.
  const repaintWords = useCallback(
    (words: string[], expected: WordState, state: (word: string) => WordState | undefined) => {
      const map = new Map(readerWordStatesRef.current);
      for (const word of words) {
        if (map.get(word) !== expected) continue;
        const next = state(word);
        if (next === undefined) map.delete(word);
        else map.set(word, next);
      }
      setReaderMap(map);
    },
    [setReaderMap],
  );

  // `words` are keys folded with the lesson pack. The control is enabled only
  // when that pack is the active language. The write creates no vocab rows,
  // because these words have no translation.
  const markRemainingKnown = useCallback(
    async (words: string[]) => {
      if (words.length === 0) return;
      const language = activeLang.code;
      const previous = readerWordStatesRef.current;
      const optimistic = new Map(previous);
      for (const word of words) optimistic.set(word, 'known');
      setReaderMap(optimistic);

      let written: string[];
      try {
        written = await bulkUpdateWordStates(
          words.map((word) => ({ word, state: 'known' as const })),
          { onlyNew: true, language },
        );
      } catch (err) {
        repaintWords(words, 'known', (word) => previous.get(word));
        // apiFetch already shows the plan-limit upsell for a 429.
        if ((err as { status?: unknown }).status !== 429) {
          toast.error(tMark('saveFailed'));
        }
        return;
      }

      // The API kept a state that this map did not have yet, so load the true map.
      if (written.length < words.length) {
        try {
          setReaderMap(await getKnownWordsMap());
        } catch {
          /* the next lesson load corrects the colours */
        }
      }
      if (written.length === 0) return;

      // The daily stat counts the words only when the undo window closes. The
      // page owns that timer, so the count does not depend on toast callbacks.
      let settled = false;
      const commit = () => {
        if (settled) return;
        settled = true;
        window.clearTimeout(timer);
        toast.dismiss(toastId);
        void incrementDailyStat('wordsMarkedKnown', written.length);
      };
      const timer = window.setTimeout(commit, MARK_REMAINING_UNDO_MS);
      const undo = async () => {
        if (settled) return;
        settled = true;
        window.clearTimeout(timer);
        const reverted = written.filter(
          (word) => readerWordStatesRef.current.get(word) === 'known',
        );
        repaintWords(reverted, 'known', () => 'new');
        try {
          await bulkUpdateWordStates(
            reverted.map((word) => ({ word, state: 'new' as const })),
            { language },
          );
        } catch (err) {
          repaintWords(reverted, 'new', () => 'known');
          settled = false;
          commit();
          if ((err as { status?: unknown }).status !== 429) {
            toast.error(tMark('undoFailed'));
          }
        }
      };

      const toastId = toast.success(tMark('marked', { count: written.length }), {
        duration: MARK_REMAINING_UNDO_MS,
        action: { label: tMark('undo'), onClick: () => void undo() },
        onDismiss: commit,
      });
    },
    [activeLang.code, repaintWords, setReaderMap, tMark],
  );

  // Explicitly record a real reader open (not the background GET /lessons)
  // and remember tomorrow's next lesson. Both writes are idempotent so a
  // reload or second device resumes rather than inflating the funnel.
  useEffect(() => {
    if (!onboardingActive || !lesson) return;
    if (lesson.collectionId && siblings.length === 0) return;
    if (onboardingLessonOpenRef.current === lessonId) return;
    onboardingLessonOpenRef.current = lessonId;

    const index = siblings.findIndex((candidate) => candidate.id === lessonId);
    const next = index >= 0 && index < siblings.length - 1 ? siblings[index + 1] : null;

    void Promise.all([
      recordLearnerEvent({
        eventType: 'lesson.opened',
        language: activeLang.code,
        lessonId,
        properties: { source: 'onboarding', title: lesson.title },
        idempotencyKey: `onboarding:lesson-opened:${lessonId}`,
      }),
      updateOnboardingProgress({
        currentStep: 'reader',
        nextLessonId: next?.id ?? null,
        nextLessonTitle: next?.title ?? null,
      }),
    ]).then(refreshOnboarding, () => {});
  }, [activeLang.code, lesson, lessonId, onboardingActive, refreshOnboarding, siblings]);

  const trackOnboardingLookup = useCallback(
    (term: string, isPhrase: boolean) => {
      if (!onboardingActive) return;
      const folded = foldWord(term, activeLang);
      void recordLearnerEvent({
        eventType: 'reader.term_looked_up',
        language: activeLang.code,
        lessonId,
        properties: {
          source: 'onboarding',
          term,
          kind: isPhrase ? 'phrase' : 'word',
        },
        idempotencyKey: `onboarding:lookup:${lessonId}:${folded}`,
      }).then(refreshOnboarding, () => {});
    },
    [activeLang, lessonId, onboardingActive, refreshOnboarding],
  );

  const trackOnboardingVocab = useCallback(
    async (entry: VocabEntry, state: VocabEntry['state']) => {
      if (!onboardingActive) return null;

      const shared = {
        language: activeLang.code,
        lessonId,
        vocabId: entry.id,
        properties: { source: 'onboarding', text: entry.text, state },
      };

      try {
        await recordLearnerEvent({
          ...shared,
          eventType: 'vocab.state_changed',
          idempotencyKey: `onboarding:state:${entry.id}:${state}`,
        });

        // Only learning levels belong in the mini-review. Single words become
        // real mined cloze rows; phrases remain valuable vocab but need a
        // learner-chosen blank, so they do not count toward the three cards.
        if (state.startsWith('level') && entry.type === 'word') {
          const card = await createOnboardingCloze({
            vocabId: entry.id,
            word: entry.text,
            sentence: entry.sentence,
            translation: entry.translation,
          });
          if (card) {
            await recordLearnerEvent({
              ...shared,
              eventType: 'vocab.saved',
              properties: { ...shared.properties, practiceCardId: card.id },
              idempotencyKey: `onboarding:saved:${entry.id}`,
            });
          }
        }
        return await refreshOnboarding();
      } catch {
        // Learning-state persistence already succeeded. Onboarding telemetry
        // and coaching are deliberately non-blocking around the core reader.
        return null;
      }
    },
    [activeLang.code, lessonId, onboardingActive, refreshOnboarding],
  );

  // Handle word click from reader
  const handleWordClick = useCallback(
    async (
      word: string,
      sentence: string,
      anchor?: WordAnchor,
      source?: WordSource,
      words: WordSegmentation | null = segmentation,
    ): Promise<boolean | void> => {
      // Remember (or clear) the transcript segment this word came from so a
      // subsequent Anki mine can attach the timestamped source link.
      currentWordSourceRef.current = source ?? null;
      const isPhrase = isPhraseText(word, lessonPack, words);

      // Reflect the plan's phrase-selection cap before calling the API (#222).
      // The server enforces it regardless; this just turns the over-cap case
      // into an immediate upsell prompt instead of a doomed request.
      if (isPhrase) {
        const phraseWords = word.trim().split(/\s+/).filter(Boolean).length;
        const ent = await getEntitlements();
        const limitPayload = ent ? phraseSelectionLimitPayload(ent, phraseWords) : null;
        if (limitPayload) {
          showPlanLimitToast(limitPayload);
          // Declined: no drawer opens, so the caller must release any playback
          // hold it took for this click.
          return false;
        }
      }

      const requestId = ++translationRequestId.current;

      const wordsToSpeak = word.split(/\s+/).slice(0, 15).join(' ');
      if (getSpeakOnWordClick()) speak(wordsToSpeak);

      // Open popup immediately in loading state so keyboard shortcuts (K/X) are responsive
      setWordPanel({
        isOpen: true,
        word,
        isPhrase,
        sentence,
        anchor: anchor ?? null,
        translation: null,
        partOfSpeech: isPhrase ? 'phrase' : null,
        dictEntry: null,
        aiContextTranslation: null,
        aiContextPartOfSpeech: null,
        aiStructured: null,
        phraseDetails: null,
        isLoading: true,
        isContextLoading: false,
        isStreamingGloss: false,
        isEnriching: false,
        isDictionaryResult: false,
        error: null,
        existingEntry: null,
        aiTranslated: false,
        aiMeaningCached: false,
        meaningChoice: null,
        customMeaning: null,
      });

      incrementDailyStat('dictionaryLookups');
      trackOnboardingLookup(word, isPhrase);

      const lookupPromise = getVocabByText(foldWord(word, activeLang));
      existingEntryLookup.current = lookupPromise;
      const existingEntry = await lookupPromise;
      if (requestId !== translationRequestId.current) return;
      const hasTranslation = existingEntry?.translation && existingEntry.translation.length > 0;

      setWordPanel((prev) => ({
        ...prev,
        translation: hasTranslation ? existingEntry.translation : null,
        isLoading: !hasTranslation,
        existingEntry: existingEntry || null,
      }));

      if (isPhrase) {
        if (!hasTranslation) {
          try {
            const result = await translatePhrase(word, sentence);
            if (requestId !== translationRequestId.current) return;
            setWordPanel((prev) => ({
              ...prev,
              translation: result.translation,
              partOfSpeech: 'phrase',
              phraseDetails: {
                literalBreakdown: result.literalBreakdown,
                idiomaticMeaning: result.idiomaticMeaning,
                usageNotes: result.usageNotes,
                register: result.register,
              },
              isLoading: false,
            }));
          } catch (err) {
            if (requestId !== translationRequestId.current) return;
            console.error('Phrase translation error:', err);
            setWordPanel((prev) => ({
              ...prev,
              isLoading: false,
              error: t('phraseTranslationFailed'),
            }));
          }
        }
      } else {
        // For single words we ALWAYS run the dict lookup, even if vocab already
        // has a personal translation cached. Reasons:
        //   - the user expects to see senses/IPA/etymology, not just their
        //     saved gloss string
        //   - the cache (issue #100) only takes effect if we re-fetch — a
        //     previously-accepted AI translation must surface as `learned` now
        let dictEntry: ExpandedDictionaryEntry | null = null;
        try {
          dictEntry = await lookupWordRemote(word);
        } catch {
          dictEntry = null;
        }
        if (requestId !== translationRequestId.current) return;

        if (dictEntry && dictEntry.senses.length > 0) {
          const translation = dictEntry.senses.map((s) => s.gloss).join('; ');
          // A dictionary word can have a meaning that the user accepted before (#621). It
          // goes in the AI slot, next to the dictionary entry, with no AI call.
          const learned = dictEntry.learned?.senses.length ? dictEntry.learned : null;
          setWordPanel((prev) => ({
            ...prev,
            translation,
            partOfSpeech: dictEntry!.senses[0]?.partOfSpeech || null,
            dictEntry,
            aiContextTranslation: learned ? learned.senses.map((s) => s.gloss).join('; ') : null,
            aiContextPartOfSpeech: learned?.senses[0]?.partOfSpeech || null,
            aiMeaningCached: !!learned,
            isLoading: false,
            isDictionaryResult: true,
          }));
        } else if (!hasTranslation) {
          // No dict hit AND no saved vocab translation — stream a fast AI gloss.
          // The rich entry (senses/IPA/etymology) is opt-in via the Enrich button,
          // so this first paint is just a concise meaning, arriving token-by-token.
          try {
            const gloss = await streamWordGloss(word, sentence, (cumulative) => {
              if (requestId !== translationRequestId.current) return;
              setWordPanel((prev) => ({
                ...prev,
                translation: cumulative,
                partOfSpeech: null,
                dictEntry: null,
                aiStructured: null,
                aiTranslated: true,
                isLoading: false,
                isStreamingGloss: true,
                isDictionaryResult: false,
              }));
            });
            if (requestId !== translationRequestId.current) return;
            setWordPanel((prev) => ({
              ...prev,
              translation: gloss,
              aiTranslated: true,
              isLoading: false,
              isStreamingGloss: false,
            }));
          } catch (err) {
            if (requestId !== translationRequestId.current) return;
            console.error('Gloss stream error:', err);
            setWordPanel((prev) => ({
              ...prev,
              isLoading: false,
              isStreamingGloss: false,
              error: t('wordTranslationFailed'),
            }));
          }
        } else {
          // No dict hit but vocab has a saved translation — show that, mark
          // not-loading. No source pill (it's the user's own translation).
          setWordPanel((prev) => ({ ...prev, isLoading: false }));
        }
      }

      return true;
    },
    [activeLang, lessonPack, trackOnboardingLookup, t, segmentation],
  );

  const closeWordPanel = useCallback(() => {
    setWordPanel((prev) => ({ ...prev, isOpen: false }));
  }, []);

  // An action closes the lookup that it started from. A word tapped while the
  // action waits on the network must stay open.
  const closeLookup = useCallback(
    (requestId: number) => {
      if (requestId === translationRequestId.current) closeWordPanel();
    },
    [closeWordPanel],
  );

  // Nested lookup from inside the drawer (issue #106) — e.g. clicking "vrug"
  // in the gloss "plural of vrug". Re-targets the drawer like a reader word
  // click, keeping the sentence the user was reading so a save/known action
  // on the underlying word records where it was encountered.
  const handleNestedLookup = useCallback(
    (nestedWord: string) => {
      // The dictionary links this word, so it is one word even if the lesson does not hold it.
      void handleWordClick(
        nestedWord,
        wordPanel.sentence,
        wordPanel.anchor ?? undefined,
        undefined,
        makeWordSegmentation([foldWord(nestedWord, lessonPack)]),
      );
    },
    [lessonPack, handleWordClick, wordPanel.sentence, wordPanel.anchor],
  );

  const requestContextTranslation = useCallback(async () => {
    const requestId = translationRequestId.current;
    setWordPanel((prev) => ({ ...prev, isContextLoading: true }));
    try {
      const result = await translateWord(wordPanel.word, wordPanel.sentence);
      if (requestId !== translationRequestId.current) return;
      const structured =
        result.senses && result.senses.length > 0
          ? {
              senses: result.senses,
              ipa: result.ipa,
              etymology: result.etymology,
              relatedForms: result.relatedForms,
            }
          : null;
      setWordPanel((prev) => {
        // When the dict already has the word: stash the AI gloss in the
        // override slot so the drawer renders it, but leave `translation`
        // (dict's joined senses) alone — that's what save handlers persist.
        // When the dict has no entry: the AI gloss IS the most authoritative
        // translation we have, so overwrite canonical too.
        // A new AI translation becomes the selected meaning (#621). The dictionary entry
        // stays as the other option.
        if (prev.dictEntry) {
          return {
            ...prev,
            aiContextTranslation: result.translation,
            aiContextPartOfSpeech: result.partOfSpeech || null,
            aiMeaningCached: false,
            meaningChoice: 'ai',
            isContextLoading: false,
          };
        }
        return {
          ...prev,
          translation: result.translation,
          partOfSpeech: result.partOfSpeech || prev.partOfSpeech,
          aiStructured: structured ?? prev.aiStructured,
          aiTranslated: true,
          meaningChoice: 'ai',
          isContextLoading: false,
          isDictionaryResult: false,
        };
      });
    } catch (err) {
      if (requestId !== translationRequestId.current) return;
      console.error('Context translation error:', err);
      setWordPanel((prev) => ({
        ...prev,
        isContextLoading: false,
        error: t('contextTranslationFailed'),
      }));
    }
  }, [wordPanel.word, wordPanel.sentence, t]);

  // Enrich — upgrade the fast streamed gloss to the full dictionary entry
  // (senses / IPA / etymology / related forms). Off the critical path: the user
  // already has a meaning on screen; this just fills in the rich detail and, on
  // accept, gives the cache a proper multi-sense entry instead of a bare gloss.
  const enrichTranslation = useCallback(async () => {
    const requestId = translationRequestId.current;
    setWordPanel((prev) => ({ ...prev, isEnriching: true }));
    try {
      const result = await enrichWord(wordPanel.word, wordPanel.sentence);
      if (requestId !== translationRequestId.current) return;
      const structured =
        result.senses && result.senses.length > 0
          ? {
              senses: result.senses,
              ipa: result.ipa,
              etymology: result.etymology,
              relatedForms: result.relatedForms,
            }
          : null;
      setWordPanel((prev) => ({
        ...prev,
        translation: result.translation || prev.translation,
        partOfSpeech: result.partOfSpeech || prev.partOfSpeech,
        aiStructured: structured ?? prev.aiStructured,
        isEnriching: false,
        aiTranslated: true,
      }));
    } catch (err) {
      if (requestId !== translationRequestId.current) return;
      console.error('Enrich error:', err);
      // Keep the gloss on screen; just stop the spinner (non-blocking failure).
      setWordPanel((prev) => ({ ...prev, isEnriching: false }));
    }
  }, [wordPanel.word, wordPanel.sentence]);

  // Resolves the existing vocab entry, awaiting an in-flight lookup if needed.
  // Prevents duplicate-row races when the user acts before getVocabByText returns.
  const resolveExistingEntry = useCallback(async (): Promise<VocabEntry | undefined> => {
    if (wordPanel.existingEntry) return wordPanel.existingEntry;
    if (existingEntryLookup.current) {
      const fromLookup = await existingEntryLookup.current;
      if (fromLookup) return fromLookup;
    }
    return undefined;
  }, [wordPanel.existingEntry]);

  // Persist the AI translation into the accepted cache when the user accepts it
  // (Save / Known / level, or a change of the selected meaning on a saved word).
  // No-op for phrases, and when the selected meaning is the dictionary or the
  // free text. Fire-and-forget: never blocks the UI action.
  const persistAcceptedTranslation = useCallback(
    (panel: WordPanelState = wordPanel) => {
      if (panel.isPhrase) return;
      if (activeMeaningChoice(panel) !== 'ai') return;
      const text = aiMeaning(panel);
      if (!text) return;
      // The cache already holds this meaning.
      if (panel.aiMeaningCached) return;
      if (panel.dictEntry?.source === 'cache' && !panel.aiTranslated) return;
      // A dictionary word keeps its rich entry in the dictionary, so the cache holds the
      // accepted text as one sense (#621). The next lookup then shows the same text.
      // For other words, prefer the rich enriched entry. Otherwise the streamed gloss is a
      // single minimal sense (Enrich beforehand upgrades it to the full one).
      const senses = hasDictionaryMeaning(panel)
        ? [{ partOfSpeech: panel.aiContextPartOfSpeech || '', gloss: text }]
        : (panel.aiStructured?.senses ?? [{ partOfSpeech: panel.partOfSpeech || '', gloss: text }]);
      const rich = hasDictionaryMeaning(panel) ? null : panel.aiStructured;
      void cacheAcceptedTranslation({
        word: panel.word,
        senses,
        ipa: rich?.ipa,
        etymology: rich?.etymology,
        relatedForms: rich?.relatedForms,
        sourceSentence: panel.sentence,
      });
    },
    [wordPanel],
  );

  // An accept action on a saved word sets the state. It also saves the selected meaning
  // when that differs from the saved one (#621). Returns the entry, or null on a failure.
  const acceptExistingEntry = useCallback(
    async (existing: VocabEntry, state: VocabEntry['state']): Promise<VocabEntry | null> => {
      const meaning = existing.type === 'word' ? acceptedMeaning(wordPanel) : '';
      if (meaning && meaning !== existing.translation) {
        const entry: VocabEntry = {
          ...existing,
          translation: meaning,
          state,
          stateUpdatedAt: new Date(),
        };
        return (await saveVocab(entry, { queueOffline: true })) ? entry : null;
      }
      const saved = await updateVocabState(existing.id, state, {
        queueOffline: true,
        text: foldWord(existing.text, activeLang),
      });
      return saved ? { ...existing, state } : null;
    },
    [wordPanel, activeLang],
  );

  const saveWordToVocab = useCallback(async () => {
    const requestId = translationRequestId.current;
    const meaning = acceptedMeaning(wordPanel);
    if (!meaning) return;

    const existing = await resolveExistingEntry();
    const isPhrase = wordPanel.isPhrase;
    const entry: VocabEntry = {
      id: existing?.id || uuidv4(),
      text: foldWord(wordPanel.word, activeLang),
      type: isPhrase ? 'phrase' : 'word',
      sentence: wordPanel.sentence,
      translation: meaning,
      state: existing?.state || 'level1',
      stateUpdatedAt: new Date(),
      reviewCount: existing?.reviewCount || 0,
      bookId: lessonId,
      createdAt: existing?.createdAt || new Date(),
      pushedToAnki: existing?.pushedToAnki || false,
      ankiNoteId: existing?.ankiNoteId,
    };
    const rollbackReaderState = applyReaderWordState(wordPanel.word, entry.state);

    // A failed save must not paint the word as saved (#232).
    if (!(await saveVocab(entry, { queueOffline: true }))) {
      rollbackReaderState();
      toast.error(t('wordSaveFailed'));
      return;
    }
    await incrementDailyStat('newWordsSaved');
    persistAcceptedTranslation();
    void trackOnboardingVocab(entry, entry.state);

    // A word tapped during the save keeps its own entry.
    if (requestId !== translationRequestId.current) return;
    setWordPanel((prev) => ({
      ...prev,
      existingEntry: entry,
    }));
  }, [
    t,
    wordPanel,
    lessonId,
    activeLang,
    resolveExistingEntry,
    applyReaderWordState,
    persistAcceptedTranslation,
    trackOnboardingVocab,
  ]);

  const markAsKnown = useCallback(async () => {
    const requestId = translationRequestId.current;
    const rollbackReaderState = applyReaderWordState(wordPanel.word, 'known');
    let existing: VocabEntry | undefined;
    try {
      existing = await resolveExistingEntry();
    } catch {
      rollbackReaderState();
      toast.error(t('markKnownFailed'));
      return;
    }
    let trackedEntry: VocabEntry;

    if (!existing) {
      const entry: VocabEntry = {
        id: uuidv4(),
        text: foldWord(wordPanel.word, activeLang),
        type: 'word',
        sentence: wordPanel.sentence,
        translation: acceptedMeaning(wordPanel),
        state: 'known',
        stateUpdatedAt: new Date(),
        reviewCount: 0,
        bookId: lessonId,
        createdAt: new Date(),
        pushedToAnki: false,
      };
      if (!(await saveVocab(entry, { queueOffline: true }))) {
        rollbackReaderState();
        toast.error(t('markKnownFailed'));
        return;
      }
      trackedEntry = entry;
    } else {
      const updated = await acceptExistingEntry(existing, 'known');
      if (!updated) {
        rollbackReaderState();
        toast.error(t('markKnownFailed'));
        return;
      }
      trackedEntry = updated;
    }

    await incrementDailyStat('wordsMarkedKnown');
    persistAcceptedTranslation();
    void trackOnboardingVocab(trackedEntry, 'known');
    closeLookup(requestId);
  }, [
    t,
    wordPanel,
    lessonId,
    activeLang,
    applyReaderWordState,
    closeLookup,
    resolveExistingEntry,
    acceptExistingEntry,
    persistAcceptedTranslation,
    trackOnboardingVocab,
  ]);

  const ignoreWord = useCallback(async () => {
    const requestId = translationRequestId.current;
    const rollbackReaderState = applyReaderWordState(wordPanel.word, 'ignored');
    let existing: VocabEntry | undefined;
    try {
      existing = await resolveExistingEntry();
    } catch {
      rollbackReaderState();
      toast.error(t('ignoreFailed'));
      return;
    }
    let trackedEntry: VocabEntry;

    if (!existing) {
      const entry: VocabEntry = {
        id: uuidv4(),
        text: foldWord(wordPanel.word, activeLang),
        type: 'word',
        sentence: wordPanel.sentence,
        translation: wordPanel.translation || '',
        state: 'ignored',
        stateUpdatedAt: new Date(),
        reviewCount: 0,
        bookId: lessonId,
        createdAt: new Date(),
        pushedToAnki: false,
      };
      if (!(await saveVocab(entry, { queueOffline: true }))) {
        rollbackReaderState();
        toast.error(t('ignoreFailed'));
        return;
      }
      trackedEntry = entry;
    } else {
      if (
        !(await updateVocabState(existing.id, 'ignored', {
          queueOffline: true,
          text: foldWord(existing.text, activeLang),
        }))
      ) {
        rollbackReaderState();
        toast.error(t('ignoreFailed'));
        return;
      }
      trackedEntry = { ...existing, state: 'ignored' };
    }

    void trackOnboardingVocab(trackedEntry, 'ignored');
    closeLookup(requestId);
  }, [
    t,
    wordPanel,
    lessonId,
    activeLang,
    applyReaderWordState,
    closeLookup,
    resolveExistingEntry,
    trackOnboardingVocab,
  ]);

  const setWordLevel = useCallback(
    async (level: 1 | 2 | 3 | 4) => {
      const requestId = translationRequestId.current;
      const meaning = acceptedMeaning(wordPanel);
      if (!meaning) return;

      const state = `level${level}` as 'level1' | 'level2' | 'level3' | 'level4';
      const rollbackReaderState = applyReaderWordState(wordPanel.word, state);
      let existing: VocabEntry | undefined;
      try {
        existing = await resolveExistingEntry();
      } catch {
        rollbackReaderState();
        toast.error(t('setLevelFailed'));
        return;
      }
      let trackedEntry: VocabEntry;

      if (!existing) {
        const entry: VocabEntry = {
          id: uuidv4(),
          text: foldWord(wordPanel.word, activeLang),
          type: wordPanel.isPhrase ? 'phrase' : 'word',
          sentence: wordPanel.sentence,
          translation: meaning,
          state,
          stateUpdatedAt: new Date(),
          reviewCount: 0,
          bookId: lessonId,
          createdAt: new Date(),
          pushedToAnki: false,
        };
        if (!(await saveVocab(entry, { queueOffline: true }))) {
          rollbackReaderState();
          toast.error(t('setLevelFailed'));
          return;
        }
        await incrementDailyStat('newWordsSaved');
        if (requestId === translationRequestId.current) {
          setWordPanel((prev) => ({ ...prev, existingEntry: entry }));
        }
        trackedEntry = entry;
      } else {
        const updated = await acceptExistingEntry(existing, state);
        if (!updated) {
          rollbackReaderState();
          toast.error(t('setLevelFailed'));
          return;
        }
        if (requestId === translationRequestId.current) {
          setWordPanel((prev) => ({ ...prev, existingEntry: updated }));
        }
        trackedEntry = updated;
      }

      persistAcceptedTranslation();
      const savedBefore = savedOnboardingWords(onboarding).length;
      const nextOnboarding = await trackOnboardingVocab(trackedEntry, state);

      if (onboardingActive && trackedEntry.type === 'word' && nextOnboarding) {
        const savedAfter = savedOnboardingWords(nextOnboarding).length;
        if (savedAfter > savedBefore) {
          toast.success(
            t('onboardingWordAdded', { word: wordPanel.word, ready: Math.min(savedAfter, 3) }),
            { id: `onboarding-saved-${trackedEntry.id}`, duration: 3500 },
          );
          closeLookup(requestId);
        }
      }
    },
    [
      t,
      wordPanel,
      lessonId,
      activeLang,
      applyReaderWordState,
      onboarding,
      onboardingActive,
      closeLookup,
      resolveExistingEntry,
      acceptExistingEntry,
      persistAcceptedTranslation,
      trackOnboardingVocab,
    ],
  );

  const startOnboardingPractice = useCallback(async () => {
    try {
      await updateOnboardingProgress({ currentStep: 'practice' });
      router.push('/practice?onboarding=1');
    } catch {
      toast.error(t('miniReviewFailed'));
    }
  }, [router, t]);

  const handleClose = useCallback(() => {
    if (lesson?.collectionId) {
      router.push(`/collection/${lesson.collectionId}`);
    } else {
      router.push('/');
    }
  }, [router, lesson]);

  // Read Anki deck names from localStorage — same keys the Settings page writes.
  const getAnkiDecks = useCallback(() => {
    const basic = localStorage.getItem('lector-anki-deck') || activeLang.native;
    const cloze = localStorage.getItem('lector-anki-cloze-deck') || `${activeLang.native}::Cloze`;
    return { basic, cloze };
  }, [activeLang.native]);

  // Ensure a vocab entry exists for the current word and return it.
  // Creates a level1 entry if none exists, so the word appears in the vocab list.
  const ensureVocabEntry = useCallback(async (): Promise<VocabEntry> => {
    const existing = await resolveExistingEntry();
    if (existing) return existing;

    const isPhrase = wordPanel.isPhrase;
    const entry: VocabEntry = {
      id: uuidv4(),
      text: foldWord(wordPanel.word, activeLang),
      type: isPhrase ? 'phrase' : 'word',
      sentence: wordPanel.sentence,
      translation: acceptedMeaning(wordPanel),
      state: 'level1',
      stateUpdatedAt: new Date(),
      reviewCount: 0,
      bookId: lessonId,
      createdAt: new Date(),
      pushedToAnki: false,
    };
    const rollbackReaderState = applyReaderWordState(wordPanel.word, entry.state);
    if (!(await saveVocab(entry, { queueOffline: true }))) {
      rollbackReaderState();
      throw new Error('Could not save the word — check your connection.');
    }
    await incrementDailyStat('newWordsSaved');
    persistAcceptedTranslation();
    void trackOnboardingVocab(entry, entry.state);
    setWordPanel((prev) => ({ ...prev, existingEntry: entry }));
    return entry;
  }, [
    wordPanel,
    lessonId,
    activeLang,
    applyReaderWordState,
    resolveExistingEntry,
    persistAcceptedTranslation,
    trackOnboardingVocab,
  ]);

  const addWordToAnki = useCallback(async () => {
    const { basic: deckName } = getAnkiDecks();
    const wordMeaning =
      wordPanel.dictEntry?.senses[0]?.gloss ??
      wordPanel.aiStructured?.senses[0]?.gloss ??
      wordPanel.translation ??
      '';
    const translation = wordPanel.aiContextTranslation ?? wordPanel.translation ?? '';
    // Transcript provenance (#334) for the current word, if it came from a video.
    const source = currentWordSourceRef.current;

    const entry = await ensureVocabEntry();

    // Addon transport (#241): queue server-side instead of browser→
    // AnkiConnect; the Lector addon creates the note and its ack flips
    // pushedToAnki in the DB. The panel state flips optimistically so the
    // button reads "added" like the direct path.
    if (ankiTransport === 'addon') {
      // word override: the entry stores the folded key ("häuser"), but the
      // card must show the displayed casing ("Häuser") like the AnkiConnect
      // path always has.
      const result = await queueForAnki([
        {
          id: entry.id,
          cardType: 'word',
          word: wordPanel.word,
          translation,
          meaning: wordMeaning,
          ...(source
            ? { sourceUrl: source.sourceUrl, clipStartMs: source.startMs, clipEndMs: source.endMs }
            : {}),
        },
      ]);
      if (result.failed.length > 0) throw new Error(result.failed[0].error);
      setWordPanel((prev) => ({
        ...prev,
        existingEntry: prev.existingEntry
          ? { ...prev.existingEntry, pushedToAnki: true }
          : { ...entry, pushedToAnki: true },
      }));
      return;
    }

    const noteId = await addWordCard(
      deckName,
      wordPanel.word,
      translation,
      wordMeaning,
      source ? buildSourceLinkHtml(source) : undefined,
    );
    await markVocabPushedToAnki(entry.id, noteId);
    setWordPanel((prev) => ({
      ...prev,
      existingEntry: prev.existingEntry
        ? { ...prev.existingEntry, pushedToAnki: true, ankiNoteId: noteId }
        : { ...entry, pushedToAnki: true, ankiNoteId: noteId },
    }));
  }, [wordPanel, getAnkiDecks, ensureVocabEntry, ankiTransport]);

  const addClozeToAnki = useCallback(
    async (blankWord: string) => {
      const { cloze: clozeDeck } = getAnkiDecks();
      const translation = wordPanel.aiContextTranslation ?? wordPanel.translation ?? '';
      const source = currentWordSourceRef.current;

      const entry = await ensureVocabEntry();

      // Addon transport (#241): same queue as addWordToAnki. The selected
      // phrase is the card's sentence and blankWord the cloze target — sent
      // as per-item overrides since they differ from the stored entry.
      if (ankiTransport === 'addon') {
        const result = await queueForAnki([
          {
            id: entry.id,
            cardType: 'cloze',
            word: blankWord,
            sentence: wordPanel.word,
            translation,
            meaning: translation,
            ...(source
              ? {
                  sourceUrl: source.sourceUrl,
                  clipStartMs: source.startMs,
                  clipEndMs: source.endMs,
                }
              : {}),
          },
        ]);
        if (result.failed.length > 0) throw new Error(result.failed[0].error);
        setWordPanel((prev) => ({
          ...prev,
          existingEntry: prev.existingEntry
            ? { ...prev.existingEntry, pushedToAnki: true }
            : { ...entry, pushedToAnki: true },
        }));
        return;
      }

      const noteId = await addClozeCard(
        clozeDeck,
        wordPanel.word,
        blankWord,
        translation,
        translation,
        source ? buildSourceLinkHtml(source) : undefined,
        lessonPack,
      );
      await markVocabPushedToAnki(entry.id, noteId);
      setWordPanel((prev) => ({
        ...prev,
        existingEntry: prev.existingEntry
          ? { ...prev.existingEntry, pushedToAnki: true, ankiNoteId: noteId }
          : { ...entry, pushedToAnki: true, ankiNoteId: noteId },
      }));
    },
    [wordPanel, getAnkiDecks, ensureVocabEntry, ankiTransport, lessonPack],
  );

  // A saved word has an accepted meaning already. A change of the selected meaning is then
  // an accept, so Lector saves it at once (#621). A word that is not saved waits for Known,
  // a level, or Save.
  const saveSelectedMeaning = useCallback(
    async (panel: WordPanelState) => {
      const existing = panel.existingEntry;
      if (!existing || existing.type !== 'word') return;
      if (activeMeaningChoice(panel) === 'custom' && !customMeaningText(panel).trim()) return;
      const meaning = acceptedMeaning(panel);
      if (!meaning || meaning === existing.translation) return;
      const entry: VocabEntry = { ...existing, translation: meaning };
      if (!(await saveVocab(entry, { queueOffline: true }))) {
        toast.error(t('wordSaveFailed'));
        return;
      }
      persistAcceptedTranslation(panel);
      setWordPanel((prev) => (prev.word === panel.word ? { ...prev, existingEntry: entry } : prev));
    },
    [t, persistAcceptedTranslation],
  );

  const chooseMeaning = useCallback(
    (choice: MeaningChoice) => {
      setWordPanel((prev) => ({ ...prev, meaningChoice: choice }));
      void saveSelectedMeaning({ ...wordPanel, meaningChoice: choice });
    },
    [wordPanel, saveSelectedMeaning],
  );

  const changeCustomMeaning = useCallback((text: string) => {
    setWordPanel((prev) => ({ ...prev, customMeaning: text, meaningChoice: 'custom' }));
  }, []);

  const commitCustomMeaning = useCallback(() => {
    void saveSelectedMeaning(wordPanel);
  }, [wordPanel, saveSelectedMeaning]);

  const retranslateWithAi = useCallback(async () => {
    setWordPanel((prev) => ({ ...prev, isLoading: true, error: null }));
    const isPhrase = wordPanel.isPhrase;
    try {
      if (isPhrase) {
        const result = await translatePhrase(wordPanel.word, wordPanel.sentence);
        setWordPanel((prev) => ({
          ...prev,
          translation: result.translation,
          partOfSpeech: 'phrase',
          dictEntry: null,
          phraseDetails: {
            literalBreakdown: result.literalBreakdown,
            idiomaticMeaning: result.idiomaticMeaning,
            usageNotes: result.usageNotes,
            register: result.register,
          },
          isLoading: false,
          isDictionaryResult: false,
        }));
      } else {
        const result = await translateWord(wordPanel.word, wordPanel.sentence);
        const structured =
          result.senses && result.senses.length > 0
            ? {
                senses: result.senses,
                ipa: result.ipa,
                etymology: result.etymology,
                relatedForms: result.relatedForms,
              }
            : null;
        setWordPanel((prev) => {
          // The dictionary entry stays next to the new AI translation (#621), and the AI
          // translation becomes the selected meaning.
          if (hasDictionaryMeaning(prev)) {
            return {
              ...prev,
              aiContextTranslation: result.translation,
              aiContextPartOfSpeech: result.partOfSpeech || null,
              aiMeaningCached: false,
              meaningChoice: 'ai',
              phraseDetails: null,
              isLoading: false,
            };
          }
          return {
            ...prev,
            translation: result.translation,
            partOfSpeech: result.partOfSpeech || null,
            dictEntry: null,
            aiContextTranslation: null,
            aiContextPartOfSpeech: null,
            aiStructured: structured,
            aiTranslated: true,
            aiMeaningCached: false,
            meaningChoice: 'ai',
            phraseDetails: null,
            isLoading: false,
            isDictionaryResult: false,
          };
        });
      }
    } catch {
      setWordPanel((prev) => ({ ...prev, isLoading: false, error: t('retranslateFailed') }));
    }
  }, [wordPanel.word, wordPanel.isPhrase, wordPanel.sentence, t]);

  const handleSaveText = useCallback(
    async (newContent: string) => {
      await updateLesson(lessonId, { textContent: newContent }, lesson?.language);
      // The API makes a new word list for the new text.
      const saved = await getLesson(lessonId, lesson?.language).catch(() => null);
      const segmentWords = saved?.segmentWords ?? null;
      setLesson((prev) => (prev ? { ...prev, textContent: newContent, segmentWords } : prev));
      void reloadSimplified();
    },
    [lessonId, lesson?.language, reloadSimplified],
  );

  const handleEditingChange = useCallback((editing: boolean) => {
    if (editing) {
      setWordPanel((prev) => ({ ...prev, isOpen: false }));
    }
  }, []);

  // Navigate to prev/next lesson in collection
  const currentIndex = siblings.findIndex((l) => l.id === lessonId);
  const prevLesson = currentIndex > 0 ? siblings[currentIndex - 1] : null;
  const nextLesson = currentIndex < siblings.length - 1 ? siblings[currentIndex + 1] : null;

  // Handle keyboard shortcuts when the drawer is open
  useEffect(() => {
    if (!wordPanel.isOpen) return;

    const handleKeyDown = (e: KeyboardEvent) => {
      // These shortcuts are bare letters and digits bound on window with
      // capture, so an IME candidate pick would trigger them (#289 4.5): typing
      // Chinese anywhere on this page with the drawer open would set word level.
      if (isComposing(e)) return;
      // Cmd/Ctrl+C copies the word or phrase the drawer is showing. Word spans
      // keep the whitespace between them in the DOM, so this — like a native
      // copy — preserves spaces (readers that drop inter-word gaps copy e.g.
      // "diegroothond"). If the user has made a real text selection, defer to
      // the browser so an ordinary copy still works.
      if ((e.metaKey || e.ctrlKey) && !e.altKey && e.key.toLowerCase() === 'c') {
        const selection = window.getSelection();
        if (selection && !selection.isCollapsed && selection.toString().trim()) return;
        if (!wordPanel.word) return;
        e.preventDefault();
        void navigator.clipboard?.writeText(wordPanel.word).then(
          () => toast.success(t('copied'), { duration: 1200 }),
          () => {},
        );
        return;
      }
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const key = e.key.toLowerCase();
      // The drawer has a text entry for the meaning (#621). A letter or a digit that the
      // user types there is text, not a shortcut. Escape still closes the drawer.
      const typing = e.target instanceof HTMLElement && !!e.target.closest('input, textarea');
      if (typing && key !== 'escape') return;
      if (key === 'escape') {
        e.preventDefault();
        e.stopPropagation();
        closeWordPanel();
      } else if (key === 'k') {
        e.preventDefault();
        e.stopPropagation();
        markAsKnown();
      } else if (key === 'x') {
        e.preventDefault();
        e.stopPropagation();
        ignoreWord();
      } else if (key === 's' && !wordPanel.existingEntry && acceptedMeaning(wordPanel)) {
        e.preventDefault();
        e.stopPropagation();
        saveWordToVocab();
      } else if (['1', '2', '3', '4'].includes(e.key) && acceptedMeaning(wordPanel)) {
        e.preventDefault();
        e.stopPropagation();
        setWordLevel(parseInt(e.key) as 1 | 2 | 3 | 4);
        // The level colour shows for 180 ms before the lookup closes.
        const requestId = translationRequestId.current;
        setTimeout(() => closeLookup(requestId), 180);
      }
    };

    window.addEventListener('keydown', handleKeyDown, true);
    return () => window.removeEventListener('keydown', handleKeyDown, true);
  }, [
    t,
    wordPanel,
    closeWordPanel,
    closeLookup,
    markAsKnown,
    ignoreWord,
    saveWordToVocab,
    setWordLevel,
  ]);

  if (isLoading || (lesson && !simplified.isReady)) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-card">
        <div className="flex flex-col items-center gap-4">
          <PageTurn />
          <p className="text-muted-foreground">{t('loading')}</p>
        </div>
      </div>
    );
  }

  if (error || !lesson) {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center bg-card p-8">
        <div className="mb-4 text-xl text-destructive">
          {error ? ('key' in error ? t(error.key) : error.text) : t('notFound')}
        </div>
        <Button variant="secondary" onClick={() => router.push('/')}>
          {t('goToLibrary')}
        </Button>
      </div>
    );
  }

  // Audio lesson still transcribing (#185): there's no text yet, so hold the
  // reader with a status screen; the poll above unlocks it when the job lands.
  if (lesson.transcriptionStatus === 'pending' || lesson.transcriptionStatus === 'processing') {
    return (
      <div
        className="flex min-h-screen flex-col items-center justify-center gap-4 bg-card p-8"
        data-testid="transcription-pending"
      >
        <LoaderCircle className="h-8 w-8 animate-spin text-muted-foreground" />
        <div className="text-xl text-foreground">{tTranscription('pendingHeading')}</div>
        <p className="max-w-sm text-center text-sm text-muted-foreground">
          {tTranscription('pendingBody', { title: lesson.title })}
        </p>
        <Button variant="secondary" onClick={() => router.push('/')}>
          {t('backToLibrary')}
        </Button>
      </div>
    );
  }
  if (lesson.transcriptionStatus === 'error') {
    return (
      <div
        className="flex min-h-screen flex-col items-center justify-center gap-4 bg-card p-8"
        data-testid="transcription-error"
      >
        <div className="text-xl text-destructive">{tTranscription('failedHeading')}</div>
        {lesson.transcriptionError && (
          <p className="max-w-md text-center text-sm text-muted-foreground">
            {lesson.transcriptionError}
          </p>
        )}
        <div className="flex gap-2">
          <Button onClick={handleRetryTranscription} data-testid="retry-transcription">
            {tTranscription('retry')}
          </Button>
          <Button variant="secondary" onClick={() => router.push('/')}>
            {t('backToLibrary')}
          </Button>
        </div>
      </div>
    );
  }

  // What the drawer renders as the rich entry: a real dictionary hit if we have
  // one, otherwise the AI's enriched structured result mapped into the same
  // shape. Kept separate from wordPanel.dictEntry (which stays null for AI) so
  // the save handlers still treat an AI result as cacheable, not a dict hit.
  const displayEntry: ExpandedDictionaryEntry | null =
    wordPanel.dictEntry ??
    (wordPanel.aiStructured
      ? {
          word: wordPanel.word,
          senses: wordPanel.aiStructured.senses,
          ipa: wordPanel.aiStructured.ipa,
          etymology: wordPanel.aiStructured.etymology,
          relatedForms: wordPanel.aiStructured.relatedForms,
        }
      : null);

  // Offer Enrich only for a bare single-word gloss that isn't already rich.
  const canEnrich =
    !wordPanel.isPhrase &&
    !wordPanel.dictEntry &&
    !wordPanel.aiStructured &&
    !!wordPanel.translation &&
    !wordPanel.isLoading &&
    !wordPanel.isStreamingGloss;

  const onboardingSavedWords = savedOnboardingWords(onboarding);
  const onboardingSavedCount = onboardingSavedWords.length;
  const onboardingEncounteredCount = encounteredOnboardingTerms(onboarding).length;
  const onboardingPhraseLookedUp = hasOnboardingPhraseLookup(onboarding);
  const onboardingCoachStage =
    onboardingSavedCount >= 3
      ? 'practice'
      : onboardingSavedCount > 0 && !onboardingPhraseLookedUp
        ? 'phrase'
        : onboardingEncounteredCount > 0
          ? 'save'
          : 'lookup';
  const onboardingCurrentWordSaved = onboardingSavedWords.some(
    (savedWord) => savedWord.id === wordPanel.existingEntry?.id,
  );

  const chooseVersion = (version: 'original' | 'simplified') => {
    closeWordPanel();
    simplified.choose(version);
  };
  const canStartSimplify =
    Boolean(simplified.data?.canSimplify) &&
    !simplified.data?.status &&
    !hasSimplifiedText(simplified.data) &&
    /\p{L}/u.test(lesson.textContent);

  return (
    <div className="flex h-dvh flex-col overflow-x-hidden bg-card 2xl:flex-row print:block print:h-auto print:overflow-visible">
      <div className="relative min-h-0 flex-1 overflow-hidden print:block print:h-auto print:overflow-visible">
        {listenMode && segments.length > 0 ? (
          <ListenAlong
            lesson={lesson}
            segments={segments}
            audioUrl={lessonAudioUrl(lesson.id)}
            knownWordsMap={readerWordStates}
            wordPanelOpen={wordPanel.isOpen}
            onWordClick={handleWordClick}
            onExit={() => setListenMode(false)}
            onMarkRemainingKnown={markRemainingKnown}
          />
        ) : (
          <MarkdownReader
            lesson={lesson}
            onWordClick={handleWordClick}
            wordPanelOpen={wordPanel.isOpen}
            simplified={simplified.version === 'simplified' ? simplified.data : null}
            hasSimplified={hasSimplifiedText(simplified.data) || isSimplifying(simplified.data)}
            onReadPosition={handleReadPosition}
            toolbar={
              simplified.data && (
                <SimplifyBar
                  simplified={simplified.data}
                  version={simplified.version}
                  onChoose={chooseVersion}
                  onSimplify={() => void simplified.simplify(readPosition.current)}
                />
              )
            }
            onClose={handleClose}
            onSaveText={handleSaveText}
            onEditingChange={handleEditingChange}
            knownWordsMap={readerWordStates}
            prevLesson={prevLesson}
            nextLesson={nextLesson}
            onMarkRemainingKnown={markRemainingKnown}
            onCompleteLesson={() => completeLesson(lesson.id)}
            headerAction={
              <>
                {canStartSimplify && (
                  <button
                    onClick={() => void simplified.simplify(readPosition.current)}
                    title={tSimplify('actionHint')}
                    aria-label={tSimplify('actionHint')}
                    data-testid="simplify-button"
                    className="flex items-center gap-1.5 rounded-lg p-2 text-muted-foreground transition-colors hover:bg-accent"
                  >
                    <WandSparkles className="h-5 w-5" />
                    <span className="hidden text-sm sm:inline">{tSimplify('action')}</span>
                  </button>
                )}
                {segments.length > 0 && (
                  <button
                    onClick={() => setListenMode(true)}
                    title={t('listenAlong')}
                    aria-label={t('listenAlong')}
                    data-testid="listen-along-toggle"
                    className="rounded-lg p-2 text-muted-foreground transition-colors hover:bg-accent"
                  >
                    <Headphones className="h-5 w-5" />
                  </button>
                )}
              </>
            }
          />
        )}
      </div>
      <TranslationDrawerSlot>
        <TranslationDrawer
          isOpen={wordPanel.isOpen}
          word={wordPanel.word}
          isPhrase={wordPanel.isPhrase}
          sentence={wordPanel.sentence}
          anchor={wordPanel.anchor}
          // WordPanelState field names differ from TranslationDrawerProps; map them
          // explicitly. A spread silently dropped these (all props optional, so tsc
          // stayed green) and the drawer rendered "No definition found" for every word.
          entry={displayEntry}
          aiTranslation={wordPanel.translation}
          aiPartOfSpeech={wordPanel.partOfSpeech}
          aiContextTranslation={wordPanel.aiContextTranslation}
          aiContextPartOfSpeech={wordPanel.aiContextPartOfSpeech}
          aiPhraseDetails={wordPanel.phraseDetails}
          isDictionaryResult={wordPanel.isDictionaryResult}
          isLoading={wordPanel.isLoading}
          isContextLoading={wordPanel.isContextLoading}
          isStreaming={wordPanel.isStreamingGloss}
          isEnriching={wordPanel.isEnriching}
          error={wordPanel.error}
          existingEntry={wordPanel.existingEntry}
          meaning={
            wordPanel.isPhrase
              ? undefined
              : {
                  dictionary: dictionaryMeaning(wordPanel),
                  ai: aiMeaning(wordPanel),
                  custom: customMeaningText(wordPanel),
                  choice: activeMeaningChoice(wordPanel),
                  onChoose: chooseMeaning,
                  onCustomChange: changeCustomMeaning,
                  onCustomCommit: commitCustomMeaning,
                }
          }
          wordState={readerWordStates.get(foldWord(wordPanel.word, activeLang))}
          onboardingSaveProgress={
            onboardingActive && !wordPanel.isPhrase
              ? {
                  savedCount: onboardingSavedCount,
                  target: 3,
                  currentWordSaved: onboardingCurrentWordSaved,
                }
              : undefined
          }
          onClose={closeWordPanel}
          onSpeak={(text) => speak(text.split(/\s+/).slice(0, 15).join(' '))}
          onSetLevel={setWordLevel}
          onMarkKnown={markAsKnown}
          onIgnore={ignoreWord}
          onRequestContextTranslation={requestContextTranslation}
          onEnrich={canEnrich ? enrichTranslation : undefined}
          onRetranslate={retranslateWithAi}
          onLookupWord={handleNestedLookup}
          onAddToAnki={!wordPanel.isPhrase ? addWordToAnki : undefined}
          onAddCloze={wordPanel.isPhrase ? addClozeToAnki : undefined}
        />
      </TranslationDrawerSlot>
      {onboardingActive && (
        <OnboardingCoach
          stage={onboardingCoachStage}
          savedCount={onboardingSavedCount}
          savedWords={onboardingSavedWords.map((word) => word.text)}
          onStartPractice={
            onboardingCoachStage === 'practice' ? startOnboardingPractice : undefined
          }
        />
      )}
    </div>
  );
}
