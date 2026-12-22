'use client';

import React, { useState, useEffect, useRef, useCallback } from 'react';
import { useRouter } from 'next/navigation';
import { CheckCircle, Star } from 'lucide-react';
import { DeckShuffle } from '@/components/Loaders';
import TranslationDrawer, { TranslationDrawerSlot } from '@/components/TranslationDrawer';
import {
  ClozeSentence,
  ClozeMasteryLevel,
  ClozeCollection,
  getActivePack,
  getClozeSentencesByCollection,
  getNewSentencesByCollection,
  getCollectionCounts,
  getOnboardingCloze,
  getTodayStats,
  migrateClozeSentences,
  seedSentenceBank,
} from '@/lib/data-layer';
import { hasAudio, speak } from '@/lib/tts';
import { playCorrectSound, playIncorrectSound } from '@/lib/sounds';
import { translateGloss, translateWord } from '@/lib/claude';
import { lookupWordRemote, type ExpandedDictionaryEntry } from '@/lib/dictionary-client';
import { splitTrailingPunctuation } from '@/lib/words';
import { isComposing } from '@/lib/keyboard';
import {
  clozeTokenSeparator,
  getLanguageConfig,
  graphemeLength,
  graphemeSplit,
  isValidLanguageCode,
  resolveClozeTokens,
  clozeSentenceWords,
} from '@/lib/languages';
import {
  calculateDictationPoints,
  calculatePoints,
  buildMultipleChoiceOptions,
  checkAnswer,
  diffDictation,
  getFuzzyStatus,
  normalize,
  scoreDictation,
} from './utils';
import type {
  CurrentSentence,
  DictationResult,
  FuzzyStatus,
  IFeedbackData,
  PracticeFormat,
  PracticeMode,
  RoundSize,
  RoundType,
} from './types';
import { useClozeRound } from './use-cloze-round';
import {
  COLLECTION_LABEL_KEYS,
  PRACTICE_FORMAT_SETTING_KEY,
  ROUND_SIZES,
  VISIBLE_COLLECTIONS,
} from './constants';
import BlacklistSentence from './components/BlacklistSentence';
import { Button } from '@/components/ui/button';
import { Kbd, KbdGroup } from '@/components/ui/kbd';
import { SETTINGS_KEYS } from '@/app/settings/constants';
import EmptyState from './components/EmptyState';
import PageHeader from '@/components/PageHeader';
import Feedback from './components/Feedback';
import DictationCard from './components/Dictation/DictationCard';
import DictationFeedback from './components/Dictation/DictationFeedback';
import {
  completeOnboarding,
  encounteredOnboardingTerms,
  getOnboardingSnapshot,
  recordLearnerEvent,
  savedOnboardingWords,
  type OnboardingSnapshot,
} from '@/lib/onboarding';
import { startPostOnboardingTour } from '@/lib/post-onboarding-tour';
import { useFormatter, useTranslations } from '@/i18n';

function isInteractiveKeyTarget(event: KeyboardEvent): boolean {
  if (isComposing(event)) return true;
  const target = event.target;
  return target instanceof HTMLElement && !!target.closest('button, input, textarea, select, a');
}

// CSS classes, not interface text. They live outside the JSX so that the
// i18n lint rule does not read them as text.
const INPUT_COLOR_CLASSES: Record<FuzzyStatus, string> = {
  empty: 'border-[var(--clay)] bg-[color-mix(in_srgb,var(--clay)_14%,var(--card))]',
  match: 'border-primary bg-[color-mix(in_srgb,var(--primary)_14%,var(--card))]',
  partial: 'border-primary bg-[color-mix(in_srgb,var(--primary)_8%,var(--card))]',
  wrong: 'border-destructive bg-[color-mix(in_srgb,var(--destructive)_12%,var(--card))]',
};

function mcOptionClass(idx: number, selected: number | null, correctIdx: number): string {
  if (selected === null) return 'border-border bg-card text-foreground hover:bg-accent';
  if (idx === correctIdx) {
    return 'border-primary bg-[color-mix(in_srgb,var(--primary)_14%,var(--card))] text-primary';
  }
  if (idx === selected) {
    return 'border-destructive bg-[color-mix(in_srgb,var(--destructive)_12%,var(--card))] text-destructive';
  }
  return 'border-border bg-card text-muted-foreground opacity-60';
}

export default function PracticePage() {
  const router = useRouter();
  const t = useTranslations('practice');
  const format = useFormatter();

  const {
    phase: state,
    queue,
    current,
    roundSize,
    roundProgress,
    roundCorrect,
    points,
    isRetryPhase,
    setPhase: setState,
    setPoints,
    beginRound,
    startRound: startRoundQueue,
    commitReview,
    showFeedback,
    advance,
    blacklistCurrent,
  } = useClozeRound();

  // Question-local state stays with the page and is reset explicitly whenever
  // the round controller presents a new current sentence.
  const [userAnswer, setUserAnswer] = useState('');
  const [newRoundSize, setNewRoundSize] = useState<RoundSize>(20);
  const [originalRoundSize, setOriginalRoundSize] = useState<number>(20);
  const [seeded, setSeeded] = useState(false);

  // Translation visibility. Initialised from the "Hide translation by default"
  // setting on mount; Alt+T toggles it live during a round.
  const [showTranslation, setShowTranslation] = useState(true);

  // Practice format (cloze vs dictation) and, within cloze, the answer mode.
  // Dictation ("type what you hear") requires synthesized audio — for
  // `pronunciation.audio: 'none'` languages (#307 §3.2a) the format is
  // unavailable and the stored format falls back to cloze.
  const dictationAvailable = hasAudio();
  const [practiceFormat, setPracticeFormat] = useState<PracticeFormat>('cloze');
  const [practiceMode, setPracticeMode] = useState<PracticeMode>('type');
  const [roundType, setRoundType] = useState<RoundType>('new');

  // Dictation result (the graded diff), shown on the feedback screen
  const [dictationResult, setDictationResult] = useState<DictationResult | null>(null);

  // Multiple choice state
  const [mcOptions, setMcOptions] = useState<string[]>([]);
  const [mcSelected, setMcSelected] = useState<number | null>(null);
  const [mcCorrectIdx, setMcCorrectIdx] = useState<number>(0);
  const [mcLocked, setMcLocked] = useState(false);
  const [mcFallback, setMcFallback] = useState(false); // Temporary MC switch from type mode

  // Collection state
  const [selectedCollection, setSelectedCollection] = useState<ClozeCollection>('top500');
  const [collectionCounts, setCollectionCounts] = useState<Record<
    ClozeCollection,
    { total: number; due: number; mastered: number }
  > | null>(null);

  // Feedback state
  const [feedbackData, setFeedbackData] = useState<IFeedbackData | null>(null);
  const [hintLetters, setHintLetters] = useState(0);

  // Guided onboarding is deliberately isolated from normal practice. A visit
  // without ?onboarding=1 keeps the existing setup and round behaviour.
  const [onboardingMode, setOnboardingMode] = useState(false);
  const [onboardingSnapshot, setOnboardingSnapshot] = useState<OnboardingSnapshot | null>(null);
  // A message key, not text, so that the text follows the interface language.
  const [onboardingRecovery, setOnboardingRecovery] = useState<
    'onboarding.recoveryMissingWords' | 'onboarding.recoveryLoadFailed' | null
  >(null);
  const [onboardingCompletionStatus, setOnboardingCompletionStatus] = useState<
    'idle' | 'saving' | 'complete' | 'error'
  >('idle');

  // Word definition tooltip state
  const [wordTooltip, setWordTooltip] = useState<{
    word: string;
    translation: string | null;
    partOfSpeech: string | null;
    dictEntry: ExpandedDictionaryEntry | null;
    isLoading: boolean;
    isContextLoading: boolean;
    error: boolean;
  } | null>(null);

  const inputRef = useRef<HTMLInputElement>(null);
  const submittingRef = useRef(false);
  const onboardingStartRef = useRef(false);
  const onboardingRoundStartedRef = useRef(false);
  const onboardingCompletionRef = useRef(false);
  const distractorWordsRef = useRef<string[]>([]);
  // Pending MC feedback timer — must be cancelled on navigation/unmount so a
  // stale closure can't record a review for a screen the user already left.
  const mcTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const clearMcTimer = useCallback(() => {
    if (mcTimerRef.current !== null) {
      clearTimeout(mcTimerRef.current);
      mcTimerRef.current = null;
    }
  }, []);

  // Cancel any pending MC timer on unmount
  useEffect(() => clearMcTimer, [clearMcTimer]);

  // Load collection counts and seed on mount
  useEffect(() => {
    const init = async () => {
      const stats = await getTodayStats();
      setPoints(stats.points);

      const guided = new URLSearchParams(window.location.search).get('onboarding') === '1';
      if (!guided) {
        // Load saved practice mode
        const savedMode = localStorage.getItem('cloze-practice-mode');
        if (savedMode === 'mc' || savedMode === 'type') {
          setPracticeMode(savedMode);
        }

        // Load saved practice format (cloze vs dictation). A stored dictation
        // preference is ignored for languages without synthesized audio.
        const savedFormat = localStorage.getItem(PRACTICE_FORMAT_SETTING_KEY);
        if (savedFormat === 'cloze' || (savedFormat === 'dictation' && hasAudio())) {
          setPracticeFormat(savedFormat);
        }
      }

      // Respect the "hide translation by default" setting (Alt+T toggles live)
      setShowTranslation(localStorage.getItem(SETTINGS_KEYS.HIDE_TRANSLATION) !== 'true');

      await migrateClozeSentences();
      await seedSentenceBank();
      setSeeded(true);

      const counts = await getCollectionCounts();
      setCollectionCounts(counts);
    };
    init();
  }, [setPoints]);

  // Save practice mode to localStorage when it changes
  const handleSetPracticeMode = useCallback((mode: PracticeMode) => {
    setPracticeMode(mode);
    localStorage.setItem('cloze-practice-mode', mode);
  }, []);

  // Save practice format (cloze vs dictation) to localStorage when it changes
  const handleSetPracticeFormat = useCallback((format: PracticeFormat) => {
    setPracticeFormat(format);
    localStorage.setItem(PRACTICE_FORMAT_SETTING_KEY, format);
  }, []);

  // Handle word click for inline definitions
  const handleWordClick = useCallback(
    async (word: string) => {
      if (!current) return;
      const [cleanWord] = splitTrailingPunctuation(word);
      if (!cleanWord) return;

      setWordTooltip({
        word: cleanWord,
        translation: null,
        partOfSpeech: null,
        dictEntry: null,
        isLoading: true,
        isContextLoading: false,
        error: false,
      });

      // Try the on-device SQLite dictionary first
      let dictEntry: ExpandedDictionaryEntry | null = null;
      try {
        dictEntry = await lookupWordRemote(cleanWord);
      } catch {
        dictEntry = null;
      }

      if (dictEntry && dictEntry.senses.length > 0) {
        setWordTooltip({
          word: cleanWord,
          translation: dictEntry.senses.map((s) => s.gloss).join('; '),
          partOfSpeech: dictEntry.senses[0]?.partOfSpeech || null,
          dictEntry,
          isLoading: false,
          isContextLoading: false,
          error: false,
        });
        return;
      }

      try {
        const result = await translateGloss(cleanWord, current.sentence.sentence);
        setWordTooltip({
          word: cleanWord,
          translation: result.translation,
          partOfSpeech: result.partOfSpeech || null,
          dictEntry: null,
          isLoading: false,
          isContextLoading: false,
          error: false,
        });
      } catch {
        setWordTooltip({
          word: cleanWord,
          translation: null,
          partOfSpeech: null,
          dictEntry: null,
          isLoading: false,
          isContextLoading: false,
          error: true,
        });
      }
    },
    [current],
  );

  // Ask the LLM to retranslate the active word using the full (un-blanked)
  // sentence as context. Replaces the on-device gloss with a richer in-context
  // translation. The blanked sentence is still shown in the drawer — the AI
  // sees the full one for context but never reveals the cloze answer to the UI.
  const requestContextTranslation = useCallback(async () => {
    if (!wordTooltip || !current) return;
    setWordTooltip((prev) => (prev ? { ...prev, isContextLoading: true } : prev));
    try {
      const result = await translateWord(wordTooltip.word, current.sentence.sentence);
      setWordTooltip((prev) =>
        prev
          ? {
              ...prev,
              translation: result.translation,
              partOfSpeech: result.partOfSpeech || prev.partOfSpeech,
              dictEntry: null,
              isContextLoading: false,
            }
          : prev,
      );
    } catch {
      setWordTooltip((prev) => (prev ? { ...prev, isContextLoading: false } : prev));
    }
  }, [wordTooltip, current]);

  // Generate MC options when current sentence or queue changes
  const generateMcOptionsForSentence = useCallback(
    (sentence: ClozeSentence, sentenceQueue: ClozeSentence[]) => {
      const { options, correctIndex } = buildMultipleChoiceOptions(
        sentence.clozeWord,
        sentenceQueue,
        distractorWordsRef.current,
        getActivePack(),
      );
      setMcOptions(options);
      setMcCorrectIdx(correctIndex);
      setMcSelected(null);
      setMcLocked(false);
    },
    [],
  );

  // Reset presentation-only state when the round controller selects a card.
  const prepareSentence = useCallback(
    (
      next: CurrentSentence,
      sentenceQueue: ClozeSentence[],
      override?: { format: PracticeFormat; mode: PracticeMode },
    ) => {
      clearMcTimer();

      const activeFormat = override?.format ?? practiceFormat;
      const activeMode = override?.mode ?? practiceMode;
      setUserAnswer('');
      setFeedbackData(null);
      setDictationResult(null);
      setHintLetters(0);
      setMcFallback(false);
      setWordTooltip(null);
      submittingRef.current = false;

      // Cloze-only setup. Dictation renders its own card, which manages audio
      // autoplay and input focus itself, so skip MC generation and the input
      // focus here when dictating.
      if (activeFormat === 'cloze') {
        // Generate MC options if in MC mode
        if (activeMode === 'mc') {
          generateMcOptionsForSentence(next.sentence, sentenceQueue);
        }

        // Focus input after state update (only in type mode)
        if (activeMode === 'type') {
          setTimeout(() => inputRef.current?.focus(), 50);
        }
      }
    },
    [practiceFormat, practiceMode, generateMcOptionsForSentence, clearMcTimer],
  );

  const presentRound = useCallback(
    (sentenceQueue: ClozeSentence[], override?: { format: PracticeFormat; mode: PracticeMode }) => {
      const next = startRoundQueue(sentenceQueue);
      if (next) prepareSentence(next, sentenceQueue, override);
    },
    [prepareSentence, startRoundQueue],
  );

  // Start the tiny onboarding review directly from the three cards created in
  // the reader. It never falls back to a generic sentence bank: if those exact
  // cards are unavailable, the learner gets an explicit path back to the real
  // starter lesson to recover.
  useEffect(() => {
    const requested = new URLSearchParams(window.location.search).get('onboarding') === '1';
    if (!requested || onboardingStartRef.current) return;

    onboardingStartRef.current = true;

    const startGuidedRound = async () => {
      // Defer the query-derived UI switch until after the mount effect. This
      // keeps the server/client first render identical while avoiding a flash
      // of the normal setup once the browser has established guided mode.
      await Promise.resolve();
      setOnboardingMode(true);
      setPracticeFormat('cloze');
      setPracticeMode('mc');
      setState('loading');

      try {
        const snapshot = await getOnboardingSnapshot();
        setOnboardingSnapshot(snapshot);

        if (snapshot.progress?.status !== 'in_progress') {
          router.replace('/');
          return;
        }

        const savedWords = savedOnboardingWords(snapshot).slice(0, 3);
        const sentences = await getOnboardingCloze(savedWords.map((word) => word.id));

        if (savedWords.length < 3 || sentences.length < 3) {
          setOnboardingRecovery('onboarding.recoveryMissingWords');
          setState('empty');
          return;
        }

        const guidedQueue = sentences.slice(0, 3);
        if (isValidLanguageCode(snapshot.progress.language)) {
          const pack = getLanguageConfig(snapshot.progress.language);
          distractorWordsRef.current = guidedQueue.flatMap((sentence) =>
            clozeSentenceWords(sentence.sentence, sentence.tokens, pack),
          );
        }
        setSelectedCollection('mined');
        setOriginalRoundSize(guidedQueue.length);
        beginRound(guidedQueue.length);
        onboardingRoundStartedRef.current = true;
        presentRound(guidedQueue, { format: 'cloze', mode: 'mc' });
      } catch (error) {
        console.error('Failed to start onboarding practice:', error);
        setOnboardingRecovery('onboarding.recoveryLoadFailed');
        setState('empty');
      }
    };

    void startGuidedRound();
  }, [beginRound, presentRound, router, setState]);

  // Start a round with explicit params (used by review buttons)
  const startRoundWith = useCallback(
    async (collection: ClozeCollection, type: RoundType, size: number) => {
      beginRound(size);
      setSelectedCollection(collection);
      setRoundType(type);
      setOriginalRoundSize(size);

      try {
        let sentences: ClozeSentence[];

        if (type === 'review') {
          sentences = await getClozeSentencesByCollection(collection, size, []);
          const words = sentences.map((sentence) => sentence.clozeWord);
          const distinct = () =>
            new Set(words.map((word) => normalize(word, getActivePack()))).size;
          if (sentences.length > 0 && distinct() < 4) {
            const extra = await getNewSentencesByCollection(collection, 4, words).catch(() => []);
            words.push(...extra.map((sentence) => sentence.clozeWord));
            if (distinct() < 4) {
              const pack = getActivePack();
              for (const sentence of sentences) {
                words.push(...clozeSentenceWords(sentence.sentence, sentence.tokens, pack));
              }
            }
          }
          distractorWordsRef.current = words;
        } else {
          distractorWordsRef.current = [];
          sentences = await getNewSentencesByCollection(collection, size, []);
        }

        // Shuffle
        for (let i = sentences.length - 1; i > 0; i--) {
          const j = Math.floor(Math.random() * (i + 1));
          [sentences[i], sentences[j]] = [sentences[j], sentences[i]];
        }

        if (sentences.length > 0) {
          presentRound(sentences);
        } else {
          setState('empty');
        }
      } catch (error) {
        console.error('Failed to start round:', error);
        setState('complete');
      }
    },
    [beginRound, presentRound, setState],
  );

  // Start a round using current state values
  const startRound = useCallback(() => {
    startRoundWith(selectedCollection, roundType, originalRoundSize);
  }, [selectedCollection, roundType, startRoundWith, originalRoundSize]);

  // Handle hint - reveal next letter. Grapheme-wise (#289): revealing "the
  // next character" must never split a base letter from its combining marks
  // or tear a surrogate pair.
  const handleHint = useCallback(() => {
    if (!current) return;
    const correctWord = graphemeSplit(normalize(current.sentence.clozeWord));
    const currentInput = graphemeSplit(normalize(userAnswer));

    // Find how many leading characters are already correct
    let correctPrefix = 0;
    for (let i = 0; i < currentInput.length && i < correctWord.length; i++) {
      if (currentInput[i] === correctWord[i]) {
        correctPrefix++;
      } else {
        break;
      }
    }

    // Reveal one more letter beyond the correct prefix
    const revealCount = Math.min(Math.max(correctPrefix + 1, hintLetters + 1), correctWord.length);
    setHintLetters(hintLetters + 1);
    setUserAnswer(correctWord.slice(0, revealCount).join(''));
    inputRef.current?.focus();
  }, [current, hintLetters, userAnswer]);

  // Record a completed cloze answer: decide the mastery and points, then show
  // feedback. Shared by typed answers and multiple choice — the only
  // differences are how correctness is decided (the caller's job, before the
  // pause/sound) and the points base (8 for typing, 4 for MC), passed via `mode`.
  const recordAnswer = useCallback(
    async (isCorrect: boolean, submittedAnswer: string, mode: PracticeMode) => {
      if (!current) return;

      const previousMastery = current.sentence.masteryLevel;
      const newMastery: ClozeMasteryLevel = isCorrect
        ? (Math.min(previousMastery + 25, 100) as ClozeMasteryLevel)
        : 0;

      // No points in the retry phase — the answer was revealed when the card
      // was first missed this round. Points scale with the mastery just reached.
      const earnedPoints =
        isCorrect && !isRetryPhase
          ? calculatePoints(
              newMastery,
              hintLetters,
              graphemeLength(normalize(current.sentence.clozeWord)),
              mode,
            )
          : 0;

      const committed = await commitReview({ isCorrect, earnedPoints, newMastery });
      if (!committed) {
        // The answer wasn't saved — stay on the question and unlock the inputs
        // so it can be resubmitted (the error toast came from persistReview).
        submittingRef.current = false;
        setMcLocked(false);
        setMcSelected(null);
        return;
      }

      if (onboardingMode && onboardingSnapshot?.progress) {
        try {
          await recordLearnerEvent({
            eventType: 'practice.answer_submitted',
            language: onboardingSnapshot.progress.language,
            lessonId: onboardingSnapshot.progress.recommendedLessonId ?? undefined,
            vocabId: current.sentence.vocabEntryId,
            properties: {
              source: 'onboarding',
              cardId: current.sentence.id,
              mode,
              correct: isCorrect,
              firstPass: !isRetryPhase,
              mastery: newMastery,
              retry: isRetryPhase,
            },
          });
        } catch {
          // The review itself is already safely persisted. Telemetry must not
          // trap the learner on a completed card when it is temporarily down.
        }
      }

      setFeedbackData({
        isCorrect,
        correctWord: splitTrailingPunctuation(current.sentence.clozeWord)[0],
        userAnswer: submittedAnswer,
        translation: current.sentence.translation,
        points: earnedPoints,
        newMastery,
        previousMastery,
      });

      showFeedback();

      if (isCorrect) {
        speak(current.sentence.sentence);
      }
    },
    [
      current,
      hintLetters,
      isRetryPhase,
      commitReview,
      onboardingMode,
      onboardingSnapshot,
      showFeedback,
    ],
  );

  // Record a completed dictation answer: word-level diff against the spoken
  // sentence drives the score. A pass (≥ threshold of the words) advances the
  // SRS card; anything less resets it, matching cloze's miss behaviour. Points
  // scale with both the mastery reached and the transcription accuracy.
  //
  // Surrender reveals the answer without finishing it: it's always a miss (the
  // card resets and re-queues, like a wrong cloze answer), regardless of what
  // was typed so far — so it can never accidentally award a pass.
  const recordDictation = useCallback(
    async (typed: string, surrendered = false) => {
      if (!current) return;

      const diff = diffDictation(typed, current.sentence.sentence, getActivePack());
      const score = scoreDictation(diff);
      const isPass = surrendered ? false : score.isPass;
      const isPerfect = surrendered ? false : score.isPerfect;

      if (isPass) {
        playCorrectSound();
      } else {
        playIncorrectSound();
      }

      const previousMastery = current.sentence.masteryLevel;
      const newMastery: ClozeMasteryLevel = isPass
        ? (Math.min(previousMastery + 25, 100) as ClozeMasteryLevel)
        : 0;
      const earnedPoints =
        isPass && !isRetryPhase ? calculateDictationPoints(newMastery, diff.accuracy) : 0;

      const committed = await commitReview({
        isCorrect: isPass,
        earnedPoints,
        newMastery,
      });
      if (!committed) return; // not saved — stay on the dictation input

      setDictationResult({
        diff,
        typedRaw: typed,
        isPass,
        isPerfect,
        surrendered,
        points: earnedPoints,
        newMastery,
        previousMastery,
      });

      showFeedback();
    },
    [current, isRetryPhase, commitReview, showFeedback],
  );

  // Handle answer submission (type mode)
  const handleSubmit = async () => {
    if (!current || !userAnswer.trim() || submittingRef.current) return;
    submittingRef.current = true;

    const answer = userAnswer.trim();
    const isCorrect = checkAnswer(answer, current.sentence.clozeWord, getActivePack());
    if (isCorrect) {
      playCorrectSound();
    } else {
      playIncorrectSound();
    }
    await recordAnswer(isCorrect, answer, 'type');
  };

  // Handle MC option selection
  const handleMcSelect = useCallback(
    (index: number) => {
      if (mcLocked || !current) return;
      setMcSelected(index);
      setMcLocked(true);

      const selectedWord = mcOptions[index];
      const isCorrect = index === mcCorrectIdx;

      // Sound effects immediately on selection
      if (isCorrect) {
        playCorrectSound();
      } else {
        playIncorrectSound();
      }

      // Brief pause so the chosen option's right/wrong highlight stays visible
      // before the feedback panel replaces it — longer on a miss so the user can
      // see which option was correct. This delay (not extra work) is why MC feels
      // slower than typing, where feedback appears the instant you submit.
      const delay = isCorrect ? 600 : 1200;
      mcTimerRef.current = setTimeout(() => {
        mcTimerRef.current = null;
        recordAnswer(isCorrect, selectedWord, 'mc');
      }, delay);
    },
    [mcLocked, current, mcCorrectIdx, mcOptions, recordAnswer],
  );

  const finishOnboarding = useCallback(async () => {
    if (!onboardingSnapshot?.progress || onboardingCompletionRef.current) return;
    onboardingCompletionRef.current = true;
    setOnboardingCompletionStatus('saving');

    try {
      await recordLearnerEvent({
        eventType: 'practice.round_completed',
        language: onboardingSnapshot.progress.language,
        lessonId: onboardingSnapshot.progress.recommendedLessonId ?? undefined,
        properties: {
          source: 'onboarding',
          cardCount: roundSize,
          answered: roundProgress,
          correct: roundCorrect,
        },
        idempotencyKey: `onboarding:practice-round:${onboardingSnapshot.progress.startedAt}`,
      });
      const completed = await completeOnboarding();
      setOnboardingSnapshot(completed);
      setOnboardingCompletionStatus('complete');
    } catch (error) {
      console.error('Failed to finish onboarding:', error);
      onboardingCompletionRef.current = false;
      setOnboardingCompletionStatus('error');
    }
  }, [onboardingSnapshot, roundCorrect, roundProgress, roundSize]);

  // Handle next sentence
  const handleNext = useCallback(async () => {
    const nextRound = advance();
    if (nextRound.current) {
      prepareSentence(nextRound.current, nextRound.queue);
    } else {
      if (
        onboardingMode &&
        onboardingRoundStartedRef.current &&
        roundSize > 0 &&
        roundProgress === roundSize
      ) {
        void finishOnboarding();
      }
    }
  }, [advance, prepareSentence, onboardingMode, roundProgress, roundSize, finishOnboarding]);

  // Handle keyboard shortcuts
  useEffect(() => {
    if (state === 'feedback') {
      const handleKeyDown = (e: KeyboardEvent) => {
        if (isInteractiveKeyTarget(e)) return;
        if (e.key === 'Enter' && !e.repeat) {
          e.preventDefault();
          handleNext();
        }
      };
      window.addEventListener('keydown', handleKeyDown);
      return () => window.removeEventListener('keydown', handleKeyDown);
    }
    if (
      state === 'practicing' &&
      practiceFormat === 'cloze' &&
      practiceMode === 'mc' &&
      !mcLocked
    ) {
      const handleKeyDown = (e: KeyboardEvent) => {
        if (isInteractiveKeyTarget(e)) return;
        if (e.metaKey || e.ctrlKey || e.altKey) return;
        // Number keys 1-4 for MC selection
        if (e.key >= '1' && e.key <= '4') {
          const idx = parseInt(e.key) - 1;
          if (idx < mcOptions.length) {
            e.preventDefault();
            handleMcSelect(idx);
          }
        }
        // Space to trigger TTS in MC mode
        if (e.key === ' ') {
          e.preventDefault();
          if (current) speak(current.sentence.sentence);
        }
      };
      window.addEventListener('keydown', handleKeyDown);
      return () => window.removeEventListener('keydown', handleKeyDown);
    }
    // Space to trigger TTS in type mode when input is not focused
    if (state === 'practicing' && practiceFormat === 'cloze' && practiceMode === 'type') {
      const handleKeyDown = (e: KeyboardEvent) => {
        if (isInteractiveKeyTarget(e)) return;
        if (e.key === ' ') {
          e.preventDefault();
          if (current) speak(current.sentence.sentence);
        }
      };
      window.addEventListener('keydown', handleKeyDown);
      return () => window.removeEventListener('keydown', handleKeyDown);
    }
  }, [
    state,
    handleNext,
    practiceFormat,
    practiceMode,
    mcLocked,
    mcOptions,
    handleMcSelect,
    current,
  ]);

  // Alt+T toggles translation visibility (while practicing and on feedback)
  useEffect(() => {
    if (state !== 'practicing' && state !== 'feedback') return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (isComposing(e)) return;
      // Match on e.code so it's keyboard-layout independent — on macOS Alt+T
      // (Option+T) would otherwise arrive as e.key === '†'.
      if (e.altKey && e.code === 'KeyT') {
        e.preventDefault();
        setShowTranslation((prev) => !prev);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [state]);

  const handleBackPressed = async () => {
    setState('setup');
    const counts = await getCollectionCounts();
    setCollectionCounts(counts);
  };

  const handleNewRoundPressed = () => startRoundWith(selectedCollection, 'new', newRoundSize);

  const handleSentenceBlacklisted = useCallback(async () => {
    const nextRound = blacklistCurrent();
    if (nextRound.current) prepareSentence(nextRound.current, nextRound.queue);
  }, [blacklistCurrent, prepareSentence]);

  const progressPercent = roundSize > 0 ? Math.min((roundProgress / roundSize) * 100, 100) : 0;
  const onboardingEncounteredCount = encounteredOnboardingTerms(onboardingSnapshot).length;
  const onboardingSavedCount = savedOnboardingWords(onboardingSnapshot).length;
  const onboardingProgress = onboardingSnapshot?.progress;
  const collectionLabel = (collection: ClozeCollection) =>
    collection in COLLECTION_LABEL_KEYS
      ? t(COLLECTION_LABEL_KEYS[collection as keyof typeof COLLECTION_LABEL_KEYS])
      : null;

  return (
    <div className="flex min-h-screen">
      <main className="mx-auto max-w-2xl min-w-0 flex-1 px-4 py-8 sm:px-6 lg:px-8">
        {/* Setup screen */}
        {state === 'setup' && (
          <div className="py-6">
            <PageHeader
              title={
                practiceFormat === 'dictation' ? t('setup.titleDictation') : t('setup.titleCloze')
              }
            ></PageHeader>

            {/* Practice format: Cloze (fill the blank) vs Dictation (hear the
                sentence, type it back). Both share the collection / round size /
                review options below. */}
            <div className="mb-6">
              <div className="grid grid-cols-2 gap-2">
                {/* Explicit aria-labels keep each button's accessible name to
                    just "Cloze"/"Dictation" — the descriptive subtitle stays
                    visible but doesn't leak into role-based locators (e.g. the
                    cloze "Type" mode button would otherwise also match the
                    "Type what you hear" subtitle). */}
                <Button
                  aria-label={t('setup.formatCloze')}
                  onClick={() => handleSetPracticeFormat('cloze')}
                  variant={practiceFormat === 'cloze' ? 'default' : 'secondary'}
                  className="flex h-14 flex-col justify-center gap-0"
                >
                  <div>{t('setup.formatCloze')}</div>
                  <div className="mt-0.5 text-[11px] font-normal opacity-75">
                    {t('setup.formatClozeHint')}
                  </div>
                </Button>
                {dictationAvailable && (
                  <Button
                    aria-label={t('setup.formatDictation')}
                    onClick={() => handleSetPracticeFormat('dictation')}
                    variant={practiceFormat === 'dictation' ? 'default' : 'secondary'}
                    className="flex h-14 flex-col justify-center gap-0"
                  >
                    <div>{t('setup.formatDictation')}</div>
                    <div className="mt-0.5 text-[11px] font-normal opacity-75">
                      {t('setup.formatDictationHint')}
                    </div>
                  </Button>
                )}
              </div>
            </div>

            {/* Review Due section — cloze only. Dictation is a focused
                listening drill, so the SRS review reminders (a cloze-practice
                concern) are hidden there and only the Learn New flow remains
                (issue #191). */}
            {practiceFormat === 'cloze' &&
              (() => {
                const totalDue = VISIBLE_COLLECTIONS.reduce(
                  (sum, c) => sum + (collectionCounts?.[c]?.due || 0),
                  0,
                );
                if (totalDue === 0) return null;
                return (
                  <div className="mb-8 rounded-2xl border border-[var(--gold-lip)] bg-[var(--gold-soft)] p-5">
                    <h2 className="mb-3 text-base font-semibold text-[var(--gold-strong)]">
                      {t('setup.reviewDue', { count: totalDue })}
                    </h2>
                    <div className="space-y-2">
                      {VISIBLE_COLLECTIONS.map((coll) => {
                        const due = collectionCounts?.[coll]?.due || 0;
                        if (due === 0) return null;
                        return (
                          <button
                            key={coll}
                            onClick={() => startRoundWith(coll, 'review', Math.min(due, 20))}
                            className="flex w-full items-center justify-between rounded-xl border border-border bg-card px-4 py-3 transition-all hover:border-[var(--gold-strong)] active:scale-[0.98]"
                          >
                            <span className="font-medium text-foreground">
                              {collectionLabel(coll)}
                            </span>
                            <span className="text-sm font-semibold text-[var(--gold-strong)]">
                              {t('setup.dueCount', { count: due })}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                );
              })()}

            {/* Learn New section */}
            <div className="rounded-2xl border border-border bg-card p-5">
              <h2 className="mb-4 text-base font-semibold text-foreground">
                {t('setup.learnNew')}
              </h2>

              {/* Collection */}
              <div className="mb-4">
                <div className="grid grid-cols-3 gap-2">
                  {VISIBLE_COLLECTIONS.map((coll) => {
                    const count = collectionCounts?.[coll];
                    return (
                      <Button
                        key={coll}
                        onClick={() => setSelectedCollection(coll)}
                        variant={selectedCollection === coll ? 'default' : 'secondary'}
                        className="flex h-14 flex-col justify-center gap-0"
                      >
                        <div>{collectionLabel(coll)}</div>
                        {count && count.total > 0 && (
                          <div className="mt-0.5 text-[11px] font-normal opacity-75">
                            {t('setup.masteredCount', {
                              mastered: count.mastered,
                              total: count.total,
                            })}
                          </div>
                        )}
                      </Button>
                    );
                  })}
                </div>
              </div>

              {/* Round size + Mode in a row */}
              <div className="mb-4 flex flex-wrap gap-4">
                <div className="flex-1">
                  <label className="mb-2 block text-xs font-medium text-muted-foreground">
                    {t('setup.sentences')}
                  </label>
                  <div className="flex gap-1.5">
                    {ROUND_SIZES.map((size) => (
                      <Button
                        key={size}
                        size="sm"
                        variant={newRoundSize === size ? 'default' : 'secondary'}
                        onClick={() => setNewRoundSize(size)}
                      >
                        {size}
                      </Button>
                    ))}
                  </div>
                </div>
                {/* Type/MC only applies to cloze — dictation is always
                    type-the-whole-sentence. */}
                {practiceFormat === 'cloze' && (
                  <div className="">
                    <label className="mb-2 block text-xs font-medium text-muted-foreground">
                      {t('setup.mode')}
                    </label>
                    <div className="flex gap-1.5">
                      <Button
                        onClick={() => handleSetPracticeMode('type')}
                        variant={practiceMode === 'type' ? 'default' : 'secondary'}
                      >
                        {t('setup.modeType')}
                      </Button>
                      <Button
                        onClick={() => handleSetPracticeMode('mc')}
                        variant={practiceMode === 'mc' ? 'default' : 'secondary'}
                      >
                        {t('setup.modeMultipleChoice')}
                      </Button>
                    </div>
                  </div>
                )}
              </div>

              {/* Start button */}
              <Button
                onClick={() => startRoundWith(selectedCollection, 'new', newRoundSize)}
                disabled={!seeded}
                className="w-full"
              >
                {seeded ? t('setup.start') : t('setup.loading')}
              </Button>
            </div>
          </div>
        )}

        {/* In-round header with progress */}
        {state !== 'setup' &&
          (!onboardingMode || state === 'practicing' || state === 'feedback') && (
            <div className="mb-6" data-testid={onboardingMode ? 'onboarding-practice' : undefined}>
              {onboardingMode && (
                <div className="mb-4">
                  <p className="text-xs font-bold tracking-wide text-[var(--gold-strong)] uppercase">
                    {t('onboarding.eyebrow')}
                  </p>
                  <h1 className="text-2xl font-bold text-foreground">{t('onboarding.heading')}</h1>
                </div>
              )}
              <div className="mb-2 flex items-center justify-between">
                <button
                  onClick={async () => {
                    clearMcTimer();
                    if (onboardingMode) {
                      const lessonId = onboardingProgress?.recommendedLessonId;
                      router.push(lessonId ? `/read/${lessonId}?onboarding=1` : '/');
                      return;
                    }
                    setState('setup');
                    const counts = await getCollectionCounts();
                    setCollectionCounts(counts);
                  }}
                  className="text-sm text-muted-foreground transition-colors hover:text-foreground"
                >
                  {t('round.back')}
                </button>
                {onboardingMode ? (
                  <span className="text-sm font-medium text-[var(--gold-strong)]">
                    {t('onboarding.roundLabel')}
                  </span>
                ) : (
                  <span className="flex items-center gap-1.5 text-sm font-medium text-[var(--gold-strong)]">
                    <Star className="h-4 w-4" fill="currentColor" />
                    {format.number(points)}
                  </span>
                )}
              </div>

              {/* Round progress bar */}
              <div>
                <div className="flex items-center justify-between text-sm text-muted-foreground">
                  <span>
                    {onboardingMode
                      ? t('onboarding.collection')
                      : collectionLabel(selectedCollection)}
                  </span>
                  <span className="font-medium">
                    {roundProgress}/{roundSize}
                  </span>
                </div>
                <div className="mt-1 h-3 w-full overflow-hidden rounded-full bg-muted">
                  <div
                    className="h-full rounded-full bg-gradient-to-r from-[color-mix(in_srgb,var(--primary)_55%,#fff)] to-primary transition-all duration-500"
                    style={{ width: `${progressPercent}%` }}
                  />
                </div>
              </div>
            </div>
          )}

        {/* Main content area */}
        {state !== 'setup' && (
          <div className="rounded-2xl border border-border bg-card p-6 shadow-sm">
            {/* Loading state */}
            {state === 'loading' && (
              <div className="flex flex-col items-center justify-center py-12">
                <DeckShuffle className="mb-4" />
                <p className="text-muted-foreground">{t('round.loading')}</p>
              </div>
            )}

            {/* Practice state — dictation. Keyed by sentence id so the card
                remounts per sentence (fresh input, replay budget, autoplay). */}
            {state === 'practicing' && current && practiceFormat === 'dictation' && (
              <DictationCard
                key={current.sentence.id}
                current={current}
                onSubmit={(typed) => recordDictation(typed)}
                onSurrender={(typed) => recordDictation(typed, true)}
                onSentenceBlacklisted={handleSentenceBlacklisted}
              />
            )}

            {/* Practice state — cloze */}
            {state === 'practicing' &&
              current &&
              practiceFormat === 'cloze' &&
              (() => {
                const fuzzyStatus = getFuzzyStatus(
                  userAnswer,
                  current.sentence.clozeWord,
                  getActivePack(),
                );
                const inputColorClass = INPUT_COLOR_CLASSES[fuzzyStatus];

                // Tokens, not a whitespace split (#289 4.3): unspaced CJK has
                // no whitespace, and `clozeIndex` indexes this array.
                const words = resolveClozeTokens(
                  current.sentence.sentence,
                  current.sentence.tokens,
                );
                const wordGap = clozeTokenSeparator(current.sentence.sentence, words);
                // The cloze token can carry trailing punctuation (e.g. "huis.") —
                // render it after the input/blank so it stays visible.
                const [clozeBase, clozePunct] = splitTrailingPunctuation(
                  words[current.sentence.clozeIndex] ?? '',
                );

                // Re-used in both the type and MC shortcut-hint rows below.
                const translationHint = (
                  <span className="inline-flex items-center gap-1.5">
                    <KbdGroup>
                      <Kbd>Alt</Kbd>
                      <Kbd>T</Kbd>
                    </KbdGroup>
                    {t('cloze.shortcutTranslation')}
                  </span>
                );

                return (
                  <div>
                    {/* Sentence with inline input or blank */}
                    <div className="mb-6">
                      <div className="mb-4 flex items-center justify-between">
                        <span className="text-sm font-medium text-muted-foreground">
                          {practiceMode === 'mc' || mcFallback
                            ? t('cloze.promptChoose')
                            : t('cloze.promptFill')}
                        </span>
                        {!onboardingMode && (
                          <BlacklistSentence
                            current={current}
                            onSentenceBlacklisted={handleSentenceBlacklisted}
                          />
                        )}
                      </div>
                      {/* Same as the feedback screen (#253): the sentence needs
                          its own base direction, or an Arabic clause renders
                          with its blank and its punctuation at the wrong end. */}
                      <p
                        dir={getActivePack().script.direction}
                        lang={getActivePack().script.bcp47}
                        className="text-xl leading-loose font-medium text-foreground"
                        style={{ unicodeBidi: 'isolate' }}
                      >
                        {words.map((word, i) => (
                          <span key={i}>
                            {i > 0 && wordGap}
                            {i === current.sentence.clozeIndex ? (
                              <>
                                {practiceMode === 'type' && !mcFallback ? (
                                  <input
                                    ref={inputRef}
                                    type="text"
                                    value={userAnswer}
                                    onChange={(e) => setUserAnswer(e.target.value)}
                                    onKeyDown={(e) => {
                                      // An IME commits its candidate with Enter
                                      // (#289 4.5) — that must not submit too.
                                      if (isComposing(e)) return;
                                      if (e.key === 'Enter' && !e.repeat) {
                                        e.preventDefault();
                                        handleSubmit();
                                      }
                                    }}
                                    autoComplete="off"
                                    autoCapitalize="off"
                                    autoCorrect="off"
                                    spellCheck={false}
                                    placeholder="..."
                                    dir={getActivePack().script.direction}
                                    lang={getActivePack().script.bcp47}
                                    className={`inline-block w-32 rounded-lg border-2 px-2 py-1 text-center text-xl font-medium transition-all outline-none focus:ring-2 focus:ring-offset-1 ${inputColorClass} ${fuzzyStatus === 'match' ? 'text-primary focus:ring-ring' : ''} ${fuzzyStatus === 'partial' ? 'text-primary focus:ring-ring' : ''} ${fuzzyStatus === 'wrong' ? 'text-destructive focus:ring-destructive' : ''} ${fuzzyStatus === 'empty' ? 'text-foreground focus:ring-ring' : ''} `}
                                    style={{
                                      minWidth: `${Math.max(graphemeLength(clozeBase) * 0.7, 4)}ch`,
                                    }}
                                  />
                                ) : (
                                  <span
                                    className="inline-block rounded-lg border-2 border-[var(--clay)] bg-[color-mix(in_srgb,var(--clay)_14%,var(--card))] px-3 py-1 text-center text-xl font-bold text-foreground"
                                    style={{
                                      minWidth: `${Math.max(graphemeLength(clozeBase) * 0.7, 4)}ch`,
                                    }}
                                  >
                                    _____
                                  </span>
                                )}
                                {clozePunct}
                              </>
                            ) : (
                              <button
                                type="button"
                                data-testid="cloze-word"
                                onClick={() => handleWordClick(word)}
                                aria-label={t('cloze.lookUpWord', {
                                  word: splitTrailingPunctuation(word)[0],
                                })}
                                className="inline cursor-pointer rounded px-0.5 font-medium text-foreground transition-colors hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                              >
                                {word}
                              </button>
                            )}
                          </span>
                        ))}
                      </p>
                      {/* English translation — hidden when the user chooses to
                          practise without it (toggle with Alt+T). */}
                      {showTranslation ? (
                        <p className="mt-3 text-base text-muted-foreground italic">
                          {current.sentence.translation}
                        </p>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setShowTranslation(true)}
                          className="mt-3 inline-flex items-center gap-2 text-sm text-muted-foreground italic transition-colors hover:text-foreground"
                        >
                          {t('cloze.showTranslation')}
                          <KbdGroup>
                            <Kbd>Alt</Kbd>
                            <Kbd>T</Kbd>
                          </KbdGroup>
                        </button>
                      )}
                    </div>

                    {/* Multiple choice options */}
                    {(practiceMode === 'mc' || mcFallback) && (
                      <div className="mb-4 grid grid-cols-1 gap-3 sm:grid-cols-2">
                        {mcOptions.map((option, idx) => {
                          const btnClass = mcOptionClass(idx, mcSelected, mcCorrectIdx);

                          return (
                            <button
                              key={idx}
                              type="button"
                              data-testid="mc-option"
                              onClick={() => handleMcSelect(idx)}
                              disabled={mcLocked}
                              className={`flex items-center gap-3 rounded-xl border-2 px-4 py-4 text-left text-lg font-medium transition-all active:scale-[0.98] ${btnClass}`}
                            >
                              <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-secondary text-sm font-bold text-secondary-foreground">
                                {idx + 1}
                              </span>
                              {/* The option sits beside its number key, so the
                                  word needs isolating (#253). */}
                              <bdi
                                dir={getActivePack().script.direction}
                                lang={getActivePack().script.bcp47}
                              >
                                {option}
                              </bdi>
                            </button>
                          );
                        })}
                      </div>
                    )}

                    {/* Multiple-choice shortcut hints (real MC mode only — the
                        number keys aren't wired up for the per-question fallback) */}
                    {practiceMode === 'mc' && (
                      <div className="mb-4 flex flex-wrap items-center justify-center gap-x-4 gap-y-1 text-xs text-muted-foreground">
                        <span className="inline-flex items-center gap-1.5">
                          <KbdGroup>
                            <Kbd>1</Kbd>
                            <span aria-hidden>–</span>
                            <Kbd>4</Kbd>
                          </KbdGroup>
                          {t('cloze.shortcutChoose')}
                        </span>
                        <span className="inline-flex items-center gap-1.5">
                          <Kbd>Space</Kbd>
                          {t('cloze.shortcutListen')}
                        </span>
                        {translationHint}
                      </div>
                    )}

                    {/* Type mode buttons */}
                    {practiceMode === 'type' && !mcFallback && (
                      <div className="flex justify-center gap-2">
                        <Button
                          type="button"
                          variant="secondary"
                          onClick={() => {
                            if (!current) return;
                            generateMcOptionsForSentence(current.sentence, queue);
                            setMcFallback(true);
                          }}
                          title={t('cloze.multipleChoiceTitle')}
                        >
                          {t('cloze.multipleChoice')}
                        </Button>
                        <Button
                          type="button"
                          variant="secondary"
                          onClick={handleHint}
                          title={t('cloze.hintTitle')}
                        >
                          {t('cloze.hint', { count: hintLetters })}
                        </Button>
                        <Button
                          type="button"
                          size="lg"
                          onClick={handleSubmit}
                          disabled={!userAnswer.trim()}
                        >
                          {fuzzyStatus === 'match' ? t('cloze.submit') : t('cloze.check')}
                        </Button>
                      </div>
                    )}

                    {/* Type mode shortcut hints */}
                    {practiceMode === 'type' && !mcFallback && (
                      <div className="mt-3 flex flex-wrap items-center justify-center gap-x-4 gap-y-1 text-xs text-muted-foreground">
                        <span className="inline-flex items-center gap-1.5">
                          <Kbd>Enter</Kbd>
                          {fuzzyStatus === 'match' ? t('cloze.submit') : t('cloze.check')}
                        </span>
                        {translationHint}
                      </div>
                    )}

                    {/* Mastery indicator */}
                    <div className="mt-6 flex items-center justify-center gap-2 text-sm text-muted-foreground">
                      <span>{t('round.mastery')}</span>
                      <div className="flex h-2 w-24 overflow-hidden rounded-full bg-muted">
                        <div
                          className="bg-primary transition-all"
                          style={{ width: `${current.sentence.masteryLevel}%` }}
                        />
                      </div>
                      <span>{current.sentence.masteryLevel}%</span>
                    </div>
                  </div>
                );
              })()}

            {/* Feedback state — dictation */}
            {state === 'feedback' &&
              current &&
              practiceFormat === 'dictation' &&
              dictationResult && (
                <DictationFeedback
                  result={dictationResult}
                  translation={current.sentence.translation}
                  onNext={handleNext}
                  onSpeak={() => speak(current.sentence.sentence)}
                />
              )}

            {/* Feedback state — cloze */}
            {state === 'feedback' && current && practiceFormat === 'cloze' && feedbackData && (
              <Feedback
                feedbackData={feedbackData}
                current={current}
                onNext={handleNext}
                onWordClicked={handleWordClick}
              />
            )}

            {state === 'complete' && !onboardingMode && (
              <div className="py-8 text-center">
                <div className="mb-4 inline-flex h-16 w-16 items-center justify-center rounded-full bg-[color-mix(in_srgb,var(--primary)_14%,var(--card))] text-primary">
                  <CheckCircle className="h-8 w-8" />
                </div>
                <h2 className="mb-2 text-xl font-bold text-foreground">{t('complete.heading')}</h2>
                <p className="mb-1 text-muted-foreground">
                  {t('complete.score', { correct: roundCorrect, answered: roundProgress })}
                </p>
                <p className="mb-6 text-sm text-muted-foreground">
                  {t('complete.totalPoints', { points })}
                </p>
                <div className="flex justify-center gap-3">
                  <Button
                    variant={'secondary'}
                    type="button"
                    onClick={async () => {
                      setState('setup');
                      const counts = await getCollectionCounts();
                      setCollectionCounts(counts);
                    }}
                  >
                    {t('complete.changeSettings')}
                  </Button>
                  <Button type="button" onClick={startRound}>
                    {t('complete.playAgain')}
                  </Button>
                </div>
              </div>
            )}

            {state === 'complete' && onboardingMode && (
              <div className="py-8 text-center" data-testid="onboarding-summary">
                <div className="mb-4 inline-flex h-16 w-16 items-center justify-center rounded-full bg-[color-mix(in_srgb,var(--primary)_14%,var(--card))] text-primary">
                  <CheckCircle className="h-8 w-8" aria-hidden="true" />
                </div>
                <p className="text-xs font-bold tracking-wide text-[var(--gold-strong)] uppercase">
                  {onboardingProgress?.recommendedLessonTitle || t('onboarding.starterLesson')}
                </p>
                <h2 className="mt-1 text-2xl font-bold text-foreground">
                  {t('onboarding.completeHeading')}
                </h2>
                <p className="mx-auto mt-2 max-w-md text-muted-foreground">
                  {t('onboarding.completeBody')}
                </p>

                <dl className="mx-auto mt-6 grid max-w-md grid-cols-3 gap-3">
                  <div className="rounded-xl bg-muted p-3">
                    <dt className="text-xs text-muted-foreground">{t('onboarding.encountered')}</dt>
                    <dd className="mt-1 text-xl font-bold text-foreground">
                      {onboardingEncounteredCount}
                    </dd>
                  </div>
                  <div className="rounded-xl bg-muted p-3">
                    <dt className="text-xs text-muted-foreground">{t('onboarding.saved')}</dt>
                    <dd className="mt-1 text-xl font-bold text-foreground">
                      {onboardingSavedCount}
                    </dd>
                  </div>
                  <div className="rounded-xl bg-muted p-3">
                    <dt className="text-xs text-muted-foreground">{t('onboarding.score')}</dt>
                    <dd className="mt-1 text-xl font-bold text-foreground">
                      {roundCorrect}/{roundProgress}
                    </dd>
                  </div>
                </dl>

                <div className="mx-auto mt-6 max-w-md rounded-xl border border-[var(--gold-lip)] bg-[var(--gold-soft)] p-4 text-left">
                  <p className="text-xs font-bold tracking-wide text-[var(--gold-strong)] uppercase">
                    {onboardingProgress?.nextLessonId
                      ? t('onboarding.upNext')
                      : t('onboarding.tomorrow')}
                  </p>
                  <p className="mt-1 font-semibold text-foreground">
                    {onboardingProgress?.nextLessonTitle || t('onboarding.comeBack')}
                  </p>
                </div>

                {onboardingCompletionStatus === 'saving' && (
                  <p className="mt-4 text-sm text-muted-foreground" role="status">
                    {t('onboarding.saving')}
                  </p>
                )}
                {onboardingCompletionStatus === 'error' && (
                  <div className="mt-4" role="alert">
                    <p className="text-sm text-destructive">{t('onboarding.saveFailed')}</p>
                    <Button
                      type="button"
                      variant="secondary"
                      className="mt-2"
                      onClick={finishOnboarding}
                    >
                      {t('onboarding.saveRetry')}
                    </Button>
                  </div>
                )}

                <div className="mt-6 flex flex-col justify-center gap-3 sm:flex-row">
                  <Button
                    type="button"
                    variant="secondary"
                    onClick={() => {
                      const completedAt = onboardingSnapshot?.progress?.completedAt;
                      if (completedAt) startPostOnboardingTour(completedAt);
                      router.push('/');
                    }}
                    disabled={onboardingCompletionStatus !== 'complete'}
                    data-testid="onboarding-library"
                  >
                    {t('onboarding.openLibrary')}
                  </Button>
                  {onboardingProgress?.nextLessonId && (
                    <Button
                      type="button"
                      onClick={() => {
                        const completedAt = onboardingSnapshot?.progress?.completedAt;
                        if (completedAt) startPostOnboardingTour(completedAt);
                        router.push(`/read/${onboardingProgress.nextLessonId}`);
                      }}
                      disabled={onboardingCompletionStatus !== 'complete'}
                      data-testid="onboarding-next-lesson"
                    >
                      {t('onboarding.readNextLesson')}
                    </Button>
                  )}
                </div>
              </div>
            )}

            {state === 'empty' && onboardingMode && (
              <div
                className="py-8 text-center"
                role="alert"
                aria-labelledby="onboarding-recovery-title"
                data-testid="onboarding-practice-recovery"
              >
                <h2 id="onboarding-recovery-title" className="text-xl font-bold text-foreground">
                  {t('onboarding.recoveryHeading')}
                </h2>
                <p className="mx-auto mt-2 max-w-md text-muted-foreground">
                  {onboardingRecovery && t(onboardingRecovery)}
                </p>
                <Button
                  type="button"
                  className="mt-6"
                  onClick={() => {
                    const lessonId = onboardingProgress?.recommendedLessonId;
                    router.push(lessonId ? `/read/${lessonId}?onboarding=1` : '/');
                  }}
                >
                  {onboardingProgress?.recommendedLessonId
                    ? t('onboarding.backToLesson')
                    : t('onboarding.openLibrary')}
                </Button>
              </div>
            )}

            {state === 'empty' && !onboardingMode && (
              <EmptyState
                roundType={roundType}
                onBackPressed={handleBackPressed}
                onLearnNewPressed={handleNewRoundPressed}
              />
            )}
          </div>
        )}
      </main>
      <TranslationDrawerSlot>
        <TranslationDrawer
          isOpen={!!wordTooltip}
          word={wordTooltip?.word ?? ''}
          isPhrase={false}
          sentence={current?.blankedSentence ?? ''}
          entry={wordTooltip?.dictEntry ?? null}
          aiTranslation={wordTooltip?.translation ?? null}
          aiPartOfSpeech={wordTooltip?.partOfSpeech ?? null}
          isDictionaryResult={!!wordTooltip?.dictEntry}
          isLoading={wordTooltip?.isLoading ?? false}
          isContextLoading={wordTooltip?.isContextLoading ?? false}
          error={wordTooltip?.error ? t('cloze.lookUpFailed') : null}
          onClose={() => setWordTooltip(null)}
          onSpeak={(text) => speak(text)}
          onRequestContextTranslation={requestContextTranslation}
          onLookupWord={handleWordClick}
        />
      </TranslationDrawerSlot>
    </div>
  );
}
