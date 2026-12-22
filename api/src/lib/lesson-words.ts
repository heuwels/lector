import type { LessonRow } from '../db';
import {
  makeWordSegmentation,
  parseStoredSegmentWords,
  tokenizeWords,
  type LanguageConfig,
} from './languages';

/**
 * The words of a lesson, in document order, for the annotation layer (#289 4.4).
 *
 * Splits with the lesson's STORED segmentation, so the words asked about are the
 * words the reader draws (#289 4.2). A lesson with none falls back to the pack's
 * default engine, which is what the reader falls back to as well.
 *
 * Splitting any other way keys the readings to words that no reader span
 * carries, and the reader then prints nothing.
 */
export function lessonReadingWords(
  lesson: Pick<LessonRow, 'textContent' | 'segmentWords'>,
  pack: LanguageConfig,
): string[] {
  return tokenizeWords(
    lesson.textContent,
    pack,
    makeWordSegmentation(parseStoredSegmentWords(lesson.segmentWords)),
  ).map((token) => token.text);
}
