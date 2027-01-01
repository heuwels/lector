import type { ReactNode } from 'react';
import type { Lesson, LessonSummary, SimplifiedLesson, WordState } from '@/types';

/** Where a clicked word came from, when the lesson is a video transcript
 *  (#334). Threaded to the reader page so a mined card can carry the segment's
 *  timestamped source link into the Anki export. */
export interface WordSource {
  /** Base watch URL of the source video (no timestamp). */
  sourceUrl: string;
  /** Segment start/end in milliseconds. */
  startMs: number;
  endMs: number;
}

/** Viewport position of the clicked word at click time. The popup opens next to it. */
export interface WordAnchor {
  top: number;
  left: number;
  bottom: number;
  right: number;
  width: number;
  height: number;
  /** The clicked word. The popup follows it on a scroll or a resize while it is in the DOM. */
  element?: HTMLElement;
}

export interface MarkdownReaderProps {
  lesson: Lesson;
  onWordClick: (
    word: string,
    sentence: string,
    anchor?: WordAnchor,
    source?: WordSource,
  ) => boolean | void | Promise<boolean | void>;
  /** Whether the word/phrase drawer this reader feeds is open. When it closes
   *  (Esc, the X, clicking away) the reader clears its word/phrase highlight. */
  wordPanelOpen?: boolean;
  /** The version to show in place of the lesson text. Null shows the lesson text. */
  simplified?: SimplifiedLesson | null;
  /** True when a save of the lesson text removes a simplified version. */
  hasSimplified?: boolean;
  /** Receives where the learner reads, as a part of the original text from 0 to 1. */
  onReadPosition?: (position: number) => void;
  /** A row below the header, such as the version toggle. */
  toolbar?: ReactNode;
  onClose: () => void;
  onSaveText?: (textContent: string) => Promise<void>;
  onEditingChange?: (isEditing: boolean) => void;
  knownWordsMap: Map<string, WordState>;
  prevLesson?: LessonSummary | null;
  nextLesson?: LessonSummary | null;
  /** Extra header button(s), e.g. the listen-along toggle on audio lessons (#185). */
  headerAction?: ReactNode;
  /** Receives the folded keys of the words that still render as new. */
  onMarkRemainingKnown?: (words: string[]) => Promise<void>;
  /** Marks the lesson complete. Throws when the save fails. */
  onCompleteLesson?: () => Promise<void>;
}
