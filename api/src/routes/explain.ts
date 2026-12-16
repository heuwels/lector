import { Hono } from 'hono';
import { getProvider } from '../lib/llm';
import { resolveLanguage } from '../lib/active-language';
import { resolveGlossLanguage } from '../lib/gloss-language';
import { getCurrentUserId } from '../lib/user';
import { getLanguageConfig } from '../lib/languages';
import { entitlements, planLimitResponse, type UsageReservation } from '../lib/entitlements';

const app = new Hono();

export function buildExplainPrompt(
  langName: string,
  sentence: string,
  translation: string,
  clozeWord: string,
  glossLangName = 'English',
): string {
  return `Break down this ${langName} sentence for a language learner. Explain each word, its role in the sentence, and any grammar points. Keep it concise but educational. Focus especially on the word "${clozeWord}" since that's the word being studied.${glossLangName === 'English' ? '' : ` Write your explanation in ${glossLangName}.`}

Sentence: "${sentence}"
Translation: "${translation}"
Study word: "${clozeWord}"`;
}

/** The breakdown prompt, in the gloss language of the study language. */
export function explainPromptFor(
  userId: string,
  language: string | undefined,
  sentence: string,
  translation: string,
  clozeWord: string,
): string {
  const lang = resolveLanguage(language, userId);
  const langName = getLanguageConfig(lang).name;
  const glossLangName = resolveGlossLanguage(userId, lang).name;
  return buildExplainPrompt(langName, sentence, translation, clozeWord, glossLangName);
}

// POST /api/explain
app.post('/', async (c) => {
  const userId = getCurrentUserId(c);
  let reservation: UsageReservation | null = null;
  try {
    const { sentence, translation, clozeWord, language } = await c.req.json();

    if (!sentence || !translation) {
      return c.json({ error: 'sentence and translation are required' }, 400);
    }

    // Reserve BEFORE the provider call, refund on failure (#222 review): a
    // check-then-record leaves a window where concurrent requests both pass.
    const llmVerdict = entitlements.reserve(userId, 'llmRequestsPerMonth');
    if (!llmVerdict.allowed) return planLimitResponse(c, llmVerdict);
    reservation = llmVerdict.reservation;

    const provider = getProvider(userId, { byok: reservation.byok });
    const text = await provider.complete({
      messages: [
        {
          role: 'user',
          content: explainPromptFor(userId, language, sentence, translation, clozeWord),
        },
      ],
      maxTokens: 1024,
    });

    reservation = null; // the provider call happened — the usage is earned
    return c.json({ explanation: text });
  } catch (error) {
    if (reservation) entitlements.refund(reservation);
    console.error('Error generating explanation:', error);
    return c.json({ error: 'Failed to generate explanation' }, 500);
  }
});

export default app;
