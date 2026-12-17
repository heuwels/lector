import '../test-guard';
import { describe, expect, test } from 'bun:test';
import * as before from '../test-fixtures/prompts-before-gloss-language';
import {
  buildGlossPrompt,
  buildPhrasePrompt,
  buildSimpleContextPrompt,
  buildSimplePhrasePrompt,
  buildWordEntryPrompt,
} from './translate-prompts';
import { buildJournalCorrectPrompt } from './journal-correct';
import { getSystemPrompt } from '../routes/chat';
import { buildExplainPrompt } from '../routes/explain';

// #616 adds a critique to the journal prompt on purpose. The frozen text plus
// exactly these two additions must match; every other byte stays the same.
const CRITIQUE_SHAPE =
  ', "critique": {"strengths": ["one strength of the writing"], "weaknesses": ["one weak point to practise"]}';
const CRITIQUE_RULE =
  'Give 1 to 3 strengths and 1 to 3 weak points in English. Be specific to this entry.\n';

function journalPromptWithCritique(frozen: string): string {
  const shapeEnd = '"type": "grammar|spelling|word_choice|word_order|missing_word|extra_word"}]';
  const rulesStart = 'Focus on: spelling errors';
  if (!frozen.includes(shapeEnd) || !frozen.includes(rulesStart)) {
    throw new Error('frozen journal prompt changed shape');
  }
  return frozen.replace(shapeEnd, shapeEnd + CRITIQUE_SHAPE).replace(rulesStart, CRITIQUE_RULE + rulesStart);
}

const CASES = [
  { lang: 'Afrikaans', word: 'hond', sentence: 'Die hond slaap.' },
  { lang: 'German', word: 'guten Tag', sentence: '' },
  { lang: 'Japanese', word: '読ん', sentence: '本を読んでいました。' },
];

describe('an English gloss leaves every prompt byte-identical to the text before #583', () => {
  for (const { lang, word, sentence } of CASES) {
    test(`${lang}: the default and an explicit English argument both match`, () => {
      for (const gloss of [undefined, 'English']) {
        expect(buildGlossPrompt(lang, word, sentence, gloss)).toBe(
          before.buildGlossPrompt(lang, word, sentence),
        );
        expect(buildSimplePhrasePrompt(lang, word, sentence, gloss)).toBe(
          before.buildSimplePhrasePrompt(lang, word, sentence),
        );
        expect(buildSimpleContextPrompt(lang, word, sentence, gloss)).toBe(
          before.buildSimpleContextPrompt(lang, word, sentence),
        );
        expect(buildWordEntryPrompt(lang, word, sentence, gloss)).toBe(
          before.buildWordEntryPrompt(lang, word, sentence),
        );
        expect(buildPhrasePrompt(lang, 'RULES\n\n', word, sentence, gloss)).toBe(
          before.buildPhrasePrompt(lang, 'RULES\n\n', word, sentence),
        );
        expect(buildJournalCorrectPrompt(lang, sentence, gloss)).toBe(
          journalPromptWithCritique(before.buildJournalCorrectPrompt(lang, sentence)),
        );
        expect(getSystemPrompt(lang, gloss)).toBe(before.getSystemPrompt(lang));
        expect(buildExplainPrompt(lang, sentence, 'translation', word, gloss)).toBe(
          before.buildExplainPrompt(lang, sentence, 'translation', word),
        );
      }
    });
  }
});
