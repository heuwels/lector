// Frozen copy of the prompt builders on master before #583 made the gloss language a value.
// prompts-english-baseline.test.ts asserts that an English gloss still yields this exact text.
// Do not edit to match a prompt change: a deliberate English prompt change updates the test.

export function buildGlossPrompt(langName: string, word: string, sentence: string): string {
  return `You are a ${langName} to English translator. A learner clicked the word "${word}" while reading.
Sentence context: "${sentence || word}"

Reply with ONLY the concise English meaning — the natural translation(s), most common sense first, separated by "; ". No explanation, no quotes, no markdown, no extra words. If the word is an inflected form you may prefix a short tag like "(plural)" or "(past tense)". Keep it under ~12 words.`;
}

export function buildSimplePhrasePrompt(
  langName: string,
  phrase: string,
  sentence: string,
): string {
  return `Translate the selected ${langName} phrase into natural English as it is used in the sentence.

Selected phrase: "${phrase}"
Sentence context: "${sentence || phrase}"

Return ONLY the concise English translation. Do not explain it. Do not use quotes, labels, JSON, or Markdown.`;
}

export function buildSimpleContextPrompt(langName: string, word: string, sentence: string): string {
  return `Translate the selected ${langName} word into the concise English sense that fits this sentence.

Selected word: "${word}"
Sentence context: "${sentence || word}"

Return ONLY the context-appropriate English translation. Do not list other senses. Do not explain it. Do not use quotes, labels, JSON, or Markdown.`;
}

export function buildWordEntryPrompt(langName: string, word: string, sentence: string): string {
  return `You are a ${langName} to English translator with deep knowledge of ${langName} orthography, morphology, and etymology.

A learner clicked the following ${langName} word while reading. Produce a dictionary-quality entry — not a single gloss. The output is used both to display the meaning AND to persist into an on-device dictionary, so be thorough and faithful.

Word: "${word}"
Sentence context: "${sentence || word}"

Respond with ONLY a JSON object in this exact shape (no markdown, no code blocks):
{
  "word": "${word}",
  "senses": [
    { "partOfSpeech": "noun | verb | adjective | adverb | pronoun | preposition | conjunction | interjection | determiner | numeral | particle", "gloss": "concise English meaning, no period" }
    /* ...one entry per distinct sense; order most-common first */
  ],
  "ipa": "/.../ or [...] — phonetic transcription if you're confident",
  "etymology": "Brief origin note (e.g. 'From Dutch X, from Middle Dutch Y')",
  "relatedForms": [
    { "form": "the related word", "relation": "plural of | diminutive of | past tense of | derived from | etc." }
  ]
}

Rules:
- "word" and "senses" are REQUIRED. senses must be non-empty.
- CRITICAL — valid JSON only: never put a double-quote character (") inside any string value. To quote a word, gloss, or cognate (common in etymology), use single quotes ('like this') or parentheses. A raw double quote inside a value breaks the JSON and the entry is discarded.
- Include separate sense entries for genuinely distinct meanings (e.g. trek = pull / move / journey). Don't split shades of the same meaning.
- Use the sentence to bias sense ORDER, but include all common senses a learner might reasonably encounter.
- Each gloss is a short English phrase (1-4 words is typical, up to a clause for verbs with idiomatic completions).
- Omit ipa / etymology / relatedForms entirely if you're not confident — don't guess.
- Use the same partOfSpeech vocabulary as Wiktionary so cached entries align with the curated dict.

Backwards-compat fields the server adds (do NOT include these yourself — server stitches them from senses): translation, partOfSpeech.`;
}

export function buildPhrasePrompt(
  langName: string,
  spelreelsSection: string,
  word: string,
  sentence: string,
): string {
  return `You are a ${langName} to English translator with deep knowledge of ${langName} orthography, idiom, and register.

${spelreelsSection}A learner has selected a ${langName} phrase from a text they're reading. Help them understand it the way a native speaker would — not just what the words say, but what the phrase actually means, why it's phrased this way, and when it would be used.

Phrase: "${word}"
Sentence context: "${sentence || word}"

Respond with ONLY a JSON object in this exact format (no markdown, no code blocks):
{
  "translation": "the most natural English translation a fluent speaker would use",
  "literalBreakdown": "word-by-word literal gloss (e.g. 'hand-shoe' for handskoen)",
  "idiomaticMeaning": "if the phrase is an idiom, fixed expression, or compound: what it actually means and why — e.g. 'This is an idiom which literally means X. It is used when ...'",
  "usageNotes": "register, tone, formality, or contextual notes a learner should know (e.g. 'informal', 'used by older speakers', 'often sarcastic', 'common in Bible-influenced Afrikaans')",
  "register": "formal | informal | literary | colloquial | archaic | neutral"
}

CRITICAL — valid JSON only: never put a double-quote character (") inside any string value. To quote a word or phrase, use single quotes ('like this') or parentheses. A raw double quote inside a value breaks the JSON and the lookup fails.

Required fields: translation. All other fields are optional — only include them when they add real value:
- Include literalBreakdown if the phrase is more than one word AND the literal gloss differs from the natural translation in an interesting way.
- Include idiomaticMeaning ALWAYS for idioms, fixed expressions, sayings, proverbs, or compound words whose meaning isn't obvious from the parts. Explain like a teacher would.
- Include usageNotes when the phrase carries register / tone / cultural baggage the learner couldn't infer from the dictionary.
- Include register if you're confident; omit if neutral or unclear.

Be specific and concrete in idiomaticMeaning and usageNotes — avoid vague phrases like 'commonly used' or 'has a special meaning'.`;
}

export function buildJournalCorrectPrompt(langName: string, body: string): string {
  return `You are a ${langName} language tutor reviewing a student's journal entry. The student is an English speaker learning ${langName}.

Correct the following ${langName} text. For each error found, provide the correction and a brief explanation in English.

Student's text:
"""
${body}
"""

Respond with ONLY a JSON object in this exact format (no markdown, no code blocks):
{"correctedBody": "the full corrected text in ${langName}", "corrections": [{"original": "the incorrect word or phrase", "corrected": "the correct version", "explanation": "brief English explanation of why this is wrong and the rule", "type": "grammar|spelling|word_choice|word_order|missing_word|extra_word"}]}

If the text is perfect, return an empty corrections array.
Focus on: spelling errors, grammar (verb conjugation, tense, word order), word choice, missing or extra words, and idiomatic corrections.
Keep explanations concise (1-2 sentences) and educational.`;
}

export function getSystemPrompt(langName: string): string {
  return `You are a friendly ${langName} language tutor helping an English speaker learn ${langName}. Answer questions about grammar, vocabulary, usage, idioms, and differences between similar words or phrases. Keep answers concise and educational. Use examples where helpful. Reply in English unless the student writes in ${langName}, in which case reply in ${langName} with an English explanation.`;
}

export function buildExplainPrompt(
  langName: string,
  sentence: string,
  translation: string,
  clozeWord: string,
): string {
  return `Break down this ${langName} sentence for a language learner. Explain each word, its role in the sentence, and any grammar points. Keep it concise but educational. Focus especially on the word "${clozeWord}" since that's the word being studied.

Sentence: "${sentence}"
Translation: "${translation}"
Study word: "${clozeWord}"`;
}
