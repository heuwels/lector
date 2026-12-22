import type { LanguageConfig, WordSegmentation } from '@/lib/languages';
import type { WordState } from '@/types';
import type { AnnotationMode } from '../annotation';
import type { ProseStyle } from '@/lib/prose-style';
import type { WordAnchor } from '../types';

/** The word the reader has focus on, addressed by its position in the article. */
export interface ActiveReaderWord {
  blockId: number;
  wordIndex: number;
}

/** One paragraph of a simplified lesson. */
export interface ReaderSection {
  text: string;
  /** Null when both versions are the same, so there is nothing to swap. */
  version: 'original' | 'simplified' | null;
}

export interface ReaderArticleProps {
  content: string;
  /** Replaces `content` with paragraphs that the learner can swap one at a time. */
  sections?: ReaderSection[];
  onToggleSection?: (index: number) => void;
  pack: LanguageConfig;
  /** Resolved reader typography (#570). */
  prose: ProseStyle;
  segmentation: WordSegmentation | null;
  knownWordsMap: Map<string, WordState>;
  readings: Map<string, string> | null;
  annotationMode: AnnotationMode;
  highlightedPhrase: string[];
  activeWord: ActiveReaderWord | null;
  onWordClick: (word: string, sentence: string, anchor?: WordAnchor) => void;
  onActivateWord: (word: ActiveReaderWord) => void;
  onClearPhrase: () => void;
}
