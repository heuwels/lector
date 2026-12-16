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
          before.buildJournalCorrectPrompt(lang, sentence),
        );
        expect(getSystemPrompt(lang, gloss)).toBe(before.getSystemPrompt(lang));
        expect(buildExplainPrompt(lang, sentence, 'translation', word, gloss)).toBe(
          before.buildExplainPrompt(lang, sentence, 'translation', word),
        );
      }
    });
  }
});
