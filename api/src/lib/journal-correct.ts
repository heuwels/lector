import { completeJson, getProvider, type ProviderAccessOptions } from './llm';
import { resolveLanguage } from './active-language';
import { glossLanguageArticle, resolveGlossLanguage } from './gloss-language';
import { getLanguageConfig } from './languages';

export function buildJournalCorrectPrompt(
  langName: string,
  body: string,
  glossLangName = 'English',
): string {
  const article = glossLanguageArticle(glossLangName);
  return `You are a ${langName} language tutor reviewing a student's journal entry. The student is ${article} ${glossLangName} speaker learning ${langName}.

Correct the following ${langName} text. For each error found, provide the correction and a brief explanation in ${glossLangName}.

Student's text:
"""
${body}
"""

Respond with ONLY a JSON object in this exact format (no markdown, no code blocks):
{"correctedBody": "the full corrected text in ${langName}", "corrections": [{"original": "the incorrect word or phrase", "corrected": "the correct version", "explanation": "brief ${glossLangName} explanation of why this is wrong and the rule", "type": "grammar|spelling|word_choice|word_order|missing_word|extra_word"}]}

If the text is perfect, return an empty corrections array.
Focus on: spelling errors, grammar (verb conjugation, tense, word order), word choice, missing or extra words, and idiomatic corrections.
Keep explanations concise (1-2 sentences) and educational.`;
}

/**
 * Run the LLM journal-correction over a piece of text. Shared by the
 * /api/journal-correct route and the /api/journal/:id/correct flow.
 */
export async function correctJournalText(
  userId: string,
  body: string,
  language: string | undefined,
  access: ProviderAccessOptions,
): Promise<Record<string, unknown>> {
  const provider = getProvider(userId, access);
  return completeJson<Record<string, unknown>>(provider, {
    messages: [{ role: 'user', content: journalCorrectPromptFor(userId, body, language) }],
    maxTokens: 2048,
  });
}

/** The tutor prompt for `body`, in the gloss language of its study language. */
export function journalCorrectPromptFor(
  userId: string,
  body: string,
  language: string | undefined,
): string {
  const lang = resolveLanguage(language, userId);
  const langName = getLanguageConfig(lang).name;
  return buildJournalCorrectPrompt(langName, body, resolveGlossLanguage(userId, lang).name);
}
