import { ExpandedDictionaryEntry } from '@/lib/dictionary-client';
import { VocabEntry } from '@/types';
import type { WordAnchor } from '@/components/MarkdownReader/types';

export interface WordPanelState {
  isOpen: boolean;
  word: string;
  /** More than one word. A Vietnamese compound has a space and is one word. */
  isPhrase: boolean;
  sentence: string;
  /** Viewport position of the clicked word, anchoring the popup next to it. */
  anchor: WordAnchor | null;
  translation: string | null;
  partOfSpeech: string | null;
  dictEntry: ExpandedDictionaryEntry | null;
  /** Active AI-in-context override translation. When set, the drawer renders this
      instead of the dictionary senses, but vocab saves still prefer the dict's
      broader glosses (so a narrow contextual gloss like "pull" doesn't replace
      the canonical "pull/move/draw/journey/draught" entry). */
  aiContextTranslation: string | null;
  aiContextPartOfSpeech: string | null;
  /** Structured AI translation (from /api/translate). Populated whenever the AI
      returns multi-sense output, regardless of which translation is shown. Used
      to persist the entry into the on-device cache when the user accepts
      (Save / Known / level). Distinct from `dictEntry` so we can tell a kaikki
      dict hit from an AI cacheable result. */
  aiStructured: {
    senses: Array<{ partOfSpeech: string; gloss: string }>;
    ipa?: string;
    etymology?: string;
    relatedForms?: Array<{ form: string; relation: string }>;
  } | null;
  phraseDetails: {
    literalBreakdown?: string;
    idiomaticMeaning?: string;
    usageNotes?: string;
    register?: string;
  } | null;
  isLoading: boolean;
  isContextLoading: boolean;
  /** True while the fast-path gloss is still streaming in token-by-token. */
  isStreamingGloss: boolean;
  /** True while the opt-in rich "enrich" lookup is in flight. */
  isEnriching: boolean;
  isDictionaryResult: boolean;
  error: string | null;
  existingEntry: VocabEntry | null;
  /** True when `translation` holds text that the AI model gave in this lookup. */
  aiTranslated: boolean;
  /** True when the AI meaning came from the accepted cache, so an accept does not write it again. */
  aiMeaningCached: boolean;
  /** The source that the user selected for the meaning to save. Null means the default (#621). */
  meaningChoice: 'dictionary' | 'ai' | 'custom' | null;
  /** The free text of the user. Null means that the user did not type. */
  customMeaning: string | null;
}
