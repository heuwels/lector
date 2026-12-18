import type { ClozeMasteryLevel } from '@/types';

export interface ClozeFeedbackProps {
  isCorrect: boolean;
  correctWord: string;
  userAnswer: string;
  translation: string;
  sentence: string;
  points: number;
  newMastery: ClozeMasteryLevel;
  previousMastery: number;
  onNext: () => void;
  onAddToAnki: () => void;
  isAddingToAnki?: boolean;
  ankiAdded?: boolean;
}
