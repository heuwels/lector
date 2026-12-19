'use client';
import { Volume2 } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import ClozeFeedback from '@/components/ClozeFeedback';
import { splitTrailingPunctuation } from '@/lib/words';
import TargetText from '@/components/TargetText';
import { addClozeCard } from '@/lib/anki';
import { queueForAnki } from '@/lib/anki-queue';
import { useAnkiTransport } from '@/lib/anki-transport';
import { clozeTokenSeparator, foldWord, resolveClozeTokens } from '@/lib/languages';
import { getVocabByText, saveVocab } from '@/lib/data-layer';
import { ANKI_CLOZE_DECK_SETTING_KEY, CLOZE_TRANSLATION_LANGUAGE } from '../../constants';
import { CurrentSentence, IFeedbackData } from '../../types';
import { canSpeak, speak } from '@/lib/tts';
import { useActiveLanguage } from '@/utils/hooks';
import { useTranslations } from '@/i18n';

export default function Feedback({
  feedbackData,
  current,
  onWordClicked,
  onNext,
}: {
  feedbackData: IFeedbackData | null;
  current: CurrentSentence | null;
  onWordClicked: (word: string) => void;
  onNext: () => void;
}) {
  const t = useTranslations('practice.feedback');
  const tCloze = useTranslations('practice.cloze');
  const activeLang = useActiveLanguage();
  const ankiTransport = useAnkiTransport();
  const [isAddingToAnki, setIsAddingToAnki] = useState(false);
  const [ankiAdded, setAnkiAdded] = useState(false);

  const handleNextButtonPressed = () => {
    setAnkiAdded(false);
    onNext();
  };

  // Handle add to Anki
  const handleAddToAnki = async () => {
    if (!current || !feedbackData || !feedbackData.isCorrect || isAddingToAnki || ankiAdded) {
      return;
    }

    setIsAddingToAnki(true);
    try {
      const deckName =
        localStorage.getItem(ANKI_CLOZE_DECK_SETTING_KEY) || `${activeLang.native}::Cloze`;

      const cleanWord = splitTrailingPunctuation(current.sentence.clozeWord)[0];

      // Addon transport (#241): the queue is keyed on vocab entries, so
      // resolve the practiced word to one (creating a level1 entry when it's
      // a bank word that was never saved — it's being studied, so it belongs
      // in vocab) and queue the cloze with THIS sentence as an override.
      if (ankiTransport === 'addon') {
        let entry = await getVocabByText(foldWord(cleanWord, activeLang));
        if (!entry) {
          const now = new Date();
          entry = {
            id: crypto.randomUUID(),
            text: foldWord(cleanWord, activeLang),
            type: 'word',
            sentence: current.sentence.sentence,
            translation: current.sentence.translation,
            state: 'level1',
            stateUpdatedAt: now,
            reviewCount: 0,
            createdAt: now,
            pushedToAnki: false,
          };
          if ((await saveVocab(entry)) === null) {
            throw new Error(t('vocabSaveFailed'));
          }
        }
        const result = await queueForAnki([
          {
            id: entry.id,
            cardType: 'cloze',
            word: cleanWord,
            sentence: current.sentence.sentence,
            translation: current.sentence.translation,
            meaning: cleanWord,
          },
        ]);
        if (result.failed.length > 0) throw new Error(result.failed[0].error);
        setAnkiAdded(true);
        return;
      }

      await addClozeCard(
        deckName,
        current.sentence.sentence,
        cleanWord,
        current.sentence.translation,
        cleanWord,
        undefined,
        // Cloze rows are per-language, and activeLang is the language whose
        // bank served them, so it is the right pack here (#289 4.7).
        activeLang,
      );
      setAnkiAdded(true);
    } catch (error) {
      const message = error instanceof Error ? error.message : t('addToAnkiFailed');
      toast.error(message);
    } finally {
      setIsAddingToAnki(false);
    }
  };

  const handleSpeak = () => {
    if (!current) return;
    speak(current.sentence.sentence);
  };

  if (!feedbackData) {
    return;
  }

  return (
    <div>
      <div className="mb-4">
        <div className="mb-2 flex items-center justify-between">
          <span className="text-sm font-medium text-muted-foreground">
            {feedbackData.isCorrect ? t('correct') : t('incorrect')}
          </span>
          {canSpeak() && feedbackData.isCorrect && (
            <Button type="button" onClick={handleSpeak} variant="ghost">
              <Volume2 className="h-4 w-4" />
              {t('listenAgain')}
            </Button>
          )}
        </div>
        {/* The sentence lays out in its own direction (#253, #593): the tokens
            read in the direction of the study language, and the sentence-final
            full stop belongs at the end of the run, whatever the direction of
            the interface. The translation below gets its own direction too. */}
        <TargetText className="text-xl leading-relaxed font-medium text-foreground" as="p">
          {current &&
            resolveClozeTokens(current.sentence.sentence, current.sentence.tokens).map(
              (word, i, all) => (
                <span key={i}>
                  {i > 0 && clozeTokenSeparator(current.sentence.sentence, all)}
                  {i === current.sentence.clozeIndex ? (
                    // Keep trailing punctuation outside the highlighted chip so a
                    // sentence-final answer ("vriende.") doesn't show the period
                    // inside the coloured box — matching the question screen.
                    (() => {
                      const [base, punct] = splitTrailingPunctuation(word);
                      return (
                        <>
                          <button
                            type="button"
                            data-testid="cloze-word"
                            onClick={() => onWordClicked(base)}
                            aria-label={tCloze('lookUpWord', { word: base })}
                            className={`inline cursor-pointer rounded px-1 font-bold focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none ${
                              feedbackData.isCorrect
                                ? 'border border-primary bg-[color-mix(in_srgb,var(--primary)_14%,var(--card))] text-primary'
                                : 'border border-destructive bg-[color-mix(in_srgb,var(--destructive)_12%,var(--card))] text-destructive'
                            }`}
                          >
                            {base}
                          </button>
                          {punct}
                        </>
                      );
                    })()
                  ) : (
                    <button
                      type="button"
                      data-testid="cloze-word"
                      onClick={() => onWordClicked(word)}
                      aria-label={tCloze('lookUpWord', {
                        word: splitTrailingPunctuation(word)[0],
                      })}
                      className="inline cursor-pointer rounded px-0.5 font-medium text-foreground transition-colors hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                    >
                      {word}
                    </button>
                  )}
                </span>
              ),
            )}
        </TargetText>
        <TargetText
          as="p"
          language={CLOZE_TRANSLATION_LANGUAGE}
          className="mt-2 text-base text-muted-foreground italic"
        >
          {current && current.sentence.translation}
        </TargetText>
      </div>

      <ClozeFeedback
        isCorrect={feedbackData.isCorrect}
        correctWord={feedbackData.correctWord}
        userAnswer={feedbackData.userAnswer}
        translation={feedbackData.translation}
        sentence={current ? current.sentence.sentence : ''}
        points={feedbackData.points}
        newMastery={feedbackData.newMastery}
        previousMastery={feedbackData.previousMastery}
        onNext={handleNextButtonPressed}
        onAddToAnki={handleAddToAnki}
        isAddingToAnki={isAddingToAnki}
        ankiAdded={ankiAdded}
      />
    </div>
  );
}
