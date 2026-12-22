/**
 * Build the Vietnamese cloze sentence bank from the vie -> eng exports of Tatoeba.
 *
 *     npx tsx scripts/build-dictionary.ts --lang vi
 *     python scripts/languages/vi/gen-compounds-vi.py
 *     npx tsx scripts/languages/vi/build-cloze-vi.ts
 *
 * Each row ships `tokens`, because a space can be inside a word: học sinh is one
 * blank. The split comes from the tokenizer and the compound list of the reader.
 *
 * The frequency ranks come from the same sentences. The wordfreq list for
 * Vietnamese counts syllables, not words.
 *
 * Requires `bunzip2` on PATH. Downloads are cached in tmp/cloze-vi.
 */

import { execFileSync } from 'child_process';
import fs from 'fs';
import path from 'path';
import Database from 'better-sqlite3';

import { foldWord } from '../../../languages/text';
import { clozeTokens, makeWordSegmentation } from '../../../languages/tokenizer';
import { vi } from '../../../languages/vi/manifest';

const PROJECT_ROOT = path.resolve(__dirname, '../../..');
const TATOEBA = 'https://downloads.tatoeba.org/exports/per_language';
const LANGUAGE_CODE = 'vie';
const ENGLISH_CODE = 'eng';

const CACHE_DIR = path.join(PROJECT_ROOT, 'tmp', 'cloze-vi');
const DICTIONARY = path.join(PROJECT_ROOT, 'data', 'dictionary-vi.db');
const COMPOUNDS = path.join(PROJECT_ROOT, 'api', 'src', 'lib', 'vi-compounds.txt');
const OUTPUT = path.join(PROJECT_ROOT, 'api', 'src', 'lib', 'sentence-bank-vi.json');

const MAX_WORDS = 2000;
const SENTENCES_PER_WORD = 6;
const MAX_OPTIONS_PER_WORD = 80;
const MIN_SENTENCE_WORDS = 3;
const MAX_SENTENCE_WORDS = 16;
const IDEAL_WORDS = 7;
const IDEAL_ENGLISH_WORDS = 8;

const CONTENT_PARTS_OF_SPEECH = new Set(['adj', 'adv', 'intj', 'noun', 'num', 'verb']);
const VIETNAMESE_WORD = /^[a-zà-ỹđ]{2,}(?: [a-zà-ỹđ]+)*$/u;
const EDGE_PUNCTUATION = /^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu;

const compounds = makeWordSegmentation(fs.readFileSync(COMPOUNDS, 'utf-8').trimEnd().split('\n'));

interface Candidate {
  word: string;
  rank: number;
}

interface Option {
  sentenceId: number;
  text: string;
  translation: string;
  clozeWord: string;
  clozeIndex: number;
  tokens: string[];
  score: [number, number, number];
}

interface Sentence {
  text: string;
  tokens: string[];
  /** The folded word of each token, without its punctuation. */
  words: string[];
}

function ensureFile(name: string, kind: string): string {
  const compressed = path.join(CACHE_DIR, name);
  const plain = compressed.replace(/\.bz2$/, '');
  if (fs.existsSync(plain)) {
    console.log(`  cached: ${path.basename(plain)}`);
    return plain;
  }
  fs.mkdirSync(CACHE_DIR, { recursive: true });
  if (!fs.existsSync(compressed)) {
    const url = `${TATOEBA}/${kind}/${name}`;
    console.log(`  downloading ${url}`);
    execFileSync('curl', ['-fsSL', '--retry', '3', url, '-o', compressed], { stdio: 'inherit' });
  }
  console.log(`  decompressing ${name}`);
  fs.writeFileSync(
    plain,
    execFileSync('bunzip2', ['-c', compressed], { maxBuffer: 1024 * 1024 * 1024 }),
  );
  return plain;
}

function loadSentences(tsv: string): Map<number, Sentence> {
  const out = new Map<number, Sentence>();
  for (const line of fs.readFileSync(tsv, 'utf-8').split('\n')) {
    const parts = line.split('\t');
    if (parts.length < 3) continue;
    const text = parts[2].normalize('NFC').trim().replace(/\s+/g, ' ');
    // NFC Vietnamese has no separate mark, so this is a spelling mistake.
    if (/\p{M}/u.test(text)) continue;
    const tokens = clozeTokens(text, vi, compounds);
    const words = tokens.map((token) => foldWord(token.replace(EDGE_PUNCTUATION, ''), vi));
    if (words.length < MIN_SENTENCE_WORDS || words.length > MAX_SENTENCE_WORDS) continue;
    out.set(Number(parts[0]), { text, tokens, words });
  }
  return out;
}

function loadLinks(tsv: string, wanted: Set<number>) {
  const links = new Map<number, number[]>();
  const english = new Set<number>();
  for (const line of fs.readFileSync(tsv, 'utf-8').split('\n')) {
    const parts = line.split('\t');
    if (parts.length < 2) continue;
    const from = Number(parts[0]);
    const to = Number(parts[1]);
    if (!wanted.has(from)) continue;
    const list = links.get(from);
    if (list) list.push(to);
    else links.set(from, [to]);
    english.add(to);
  }
  return { links, english };
}

function loadEnglish(tsv: string, wanted: Set<number>): Map<number, string> {
  const out = new Map<number, string>();
  for (const line of fs.readFileSync(tsv, 'utf-8').split('\n')) {
    const parts = line.split('\t');
    if (parts.length < 3) continue;
    const id = Number(parts[0]);
    if (!wanted.has(id)) continue;
    out.set(id, parts[2]);
  }
  return out;
}

/** The first sense decides, so a common word with a rare name sense stays. */
function openContentWords(): (word: string) => boolean {
  const db = new Database(DICTIONARY, { readonly: true, fileMustExist: true });
  const first = db.prepare('SELECT pos FROM senses WHERE word = ? ORDER BY sort_order LIMIT 1');
  return (word) => {
    const row = first.get(word) as { pos: string } | undefined;
    return row !== undefined && CONTENT_PARTS_OF_SPEECH.has(row.pos);
  };
}

function buildCandidates(sentences: Map<number, Sentence>): Candidate[] {
  const isContentWord = openContentWords();
  const counts = new Map<string, number>();
  for (const { words } of sentences.values()) {
    for (const word of words) counts.set(word, (counts.get(word) ?? 0) + 1);
  }
  const ranked = [...counts.entries()]
    .filter(([word]) => VIETNAMESE_WORD.test(word) && !vi.avoidWords.has(word))
    .filter(([word]) => isContentWord(word))
    .sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1))
    .slice(0, MAX_WORDS);
  console.log(`Candidates: ${ranked.length} content words ranked by corpus frequency`);
  return ranked.map(([word], i) => ({ word, rank: i + 1 }));
}

function compareOptions(a: Option, b: Option): number {
  return a.score[0] - b.score[0] || a.score[1] - b.score[1] || a.score[2] - b.score[2];
}

function collectOptions(
  sentences: Map<number, Sentence>,
  links: Map<number, number[]>,
  english: Map<number, string>,
  candidates: Candidate[],
): Map<string, Option[]> {
  const wanted = new Set(candidates.map((c) => c.word));
  const options = new Map<string, Option[]>();
  const seenTexts = new Set<string>();

  for (const id of [...sentences.keys()].sort((a, b) => a - b)) {
    const { text, tokens, words } = sentences.get(id)!;
    if (seenTexts.has(text)) continue;
    const translation = (links.get(id) ?? []).map((e) => english.get(e)).find((t) => !!t);
    if (!translation) continue;
    seenTexts.add(text);

    const score: Option['score'] = [
      Math.abs(words.length - IDEAL_WORDS),
      Math.abs(translation.split(/\s+/).length - IDEAL_ENGLISH_WORDS),
      id,
    ];
    words.forEach((word, index) => {
      if (!wanted.has(word) || words.indexOf(word) !== index) return;
      const list = options.get(word) ?? [];
      list.push({
        sentenceId: id,
        text,
        translation,
        clozeWord: tokens[index],
        clozeIndex: index,
        tokens,
        score,
      });
      options.set(word, list);
    });
  }

  for (const [word, list] of options) {
    options.set(word, list.sort(compareOptions).slice(0, MAX_OPTIONS_PER_WORD));
  }
  return options;
}

function collectionForRank(rank: number): string {
  if (rank <= 500) return 'top500';
  if (rank <= 1000) return 'top1000';
  return 'top2000';
}

function selectBank(candidates: Candidate[], options: Map<string, Option[]>) {
  const selected = new Map<number, Option[]>();
  const used = new Set<number>();
  const byScarcity = [...candidates].sort(
    (a, b) =>
      (options.get(a.word)?.length ?? 0) - (options.get(b.word)?.length ?? 0) || a.rank - b.rank,
  );
  for (const candidate of byScarcity) {
    const chosen: Option[] = [];
    for (const option of options.get(candidate.word) ?? []) {
      if (used.has(option.sentenceId)) continue;
      chosen.push(option);
      used.add(option.sentenceId);
      if (chosen.length === SENTENCES_PER_WORD) break;
    }
    if (chosen.length) selected.set(candidate.rank, chosen);
  }

  const bank: Array<Record<string, unknown>> = [];
  for (const candidate of candidates) {
    for (const option of (selected.get(candidate.rank) ?? []).sort(compareOptions)) {
      bank.push({
        id: option.sentenceId,
        text: option.text,
        translation: option.translation,
        clozeWord: option.clozeWord,
        clozeIndex: option.clozeIndex,
        tokens: option.tokens,
        wordRank: candidate.rank,
        collection: collectionForRank(candidate.rank),
      });
    }
  }
  return bank;
}

function main(): void {
  console.log('Tatoeba files:');
  const sentencesTsv = ensureFile(`${LANGUAGE_CODE}_sentences.tsv.bz2`, LANGUAGE_CODE);
  const linksTsv = ensureFile(`${LANGUAGE_CODE}-${ENGLISH_CODE}_links.tsv.bz2`, LANGUAGE_CODE);
  const englishTsv = ensureFile(`${ENGLISH_CODE}_sentences.tsv.bz2`, ENGLISH_CODE);

  const sentences = loadSentences(sentencesTsv);
  const { links, english: neededEnglish } = loadLinks(linksTsv, new Set(sentences.keys()));
  const english = loadEnglish(englishTsv, neededEnglish);
  console.log(
    `Tatoeba: ${sentences.size} length-filtered sentences; ${links.size} linked; ${english.size} English translations`,
  );

  const candidates = buildCandidates(sentences);
  const options = collectOptions(sentences, links, english, candidates);
  const bank = selectBank(candidates, options);
  for (const row of bank) {
    if ((row.tokens as string[]).join(' ') !== row.text) {
      throw new Error(`the tokens of ${row.id} do not rejoin to the text`);
    }
  }

  const covered = new Set(bank.map((row) => row.wordRank)).size;
  console.log(`Bank: ${bank.length} sentences for ${covered} of ${candidates.length} words`);
  fs.writeFileSync(OUTPUT, JSON.stringify(bank, null, 0) + '\n');
  console.log(`Wrote ${OUTPUT} (${(fs.statSync(OUTPUT).size / 1024).toFixed(0)} KB)`);
}

main();
