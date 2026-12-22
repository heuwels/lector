#!/usr/bin/env python3
"""Build the English Tatoeba cloze bank used by the API.

The output is derived from Tatoeba's `eng` -> `lit` per-language exports
(CC BY 2.0 FR). Each row carries a Lithuanian translation, so a learner of
English who reads meanings in Lithuanian gets a hint in that language. Candidate
words come from wordfreq, must be a headword of the English–Lithuanian pair
dictionary, and exclude the function words of the English pack. They are ranked
into the top500/top1000/top2000 practice bands. At most six distinct sentences
are retained per target word.

Prerequisites:
    pip install wordfreq
    python3 scripts/languages/en/build-wikdict-en-lt.py

Usage:
    python3 scripts/languages/en/build-cloze-en.py
    python3 scripts/languages/en/build-cloze-en.py --max-words 2000 --sentences-per-word 6

Downloads are cached in tmp/cloze-en. Re-running with the same Tatoeba exports,
wordfreq data and dictionary produces the same bank.
"""

from __future__ import annotations

import argparse
import bz2
import json
import re
import shutil
import sqlite3
import sys
import unicodedata
import urllib.error
import urllib.request
from collections import defaultdict
from dataclasses import dataclass
from pathlib import Path

from wordfreq import top_n_list


PROJECT_ROOT = Path(__file__).resolve().parents[3]
TATOEBA_DOWNLOADS = 'https://downloads.tatoeba.org/exports/per_language'
LANGUAGE_CODE = 'eng'
LITHUANIAN_CODE = 'lit'
MIN_SENTENCE_WORDS = 4
MAX_SENTENCE_WORDS = 16
MAX_OPTIONS_PER_WORD = 80
# A cloze token is one whitespace-split word. English keeps the apostrophe
# inside a contraction (don't, it's), and the reader folds every variant to
# the ASCII one, as the en pack's extraJoiners and foldApostrophes do.
ENGLISH_WORD = re.compile(r"^[a-z]+(?:'[a-z]+)*$")
APOSTROPHES = re.compile(r"[‘’ʼʹ`´]")
MANIFEST = PROJECT_ROOT / 'languages' / 'en' / 'manifest.ts'


def load_avoid_words() -> set[str]:
    source = MANIFEST.read_text(encoding='utf-8')
    block = source[source.index('AVOID_WORDS') : source.index(']);')]
    return set(re.findall(r"^\s*'([^']+)',$", block, re.MULTILINE))


AVOID_WORDS = load_avoid_words()


@dataclass(frozen=True)
class Candidate:
    word: str
    rank: int


@dataclass(frozen=True)
class SentenceOption:
    sentence_id: int
    text: str
    translation: str
    cloze_word: str
    cloze_index: int
    score: tuple[int, int, int]


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        '--dictionary',
        type=Path,
        default=PROJECT_ROOT / 'data' / 'dictionary-en-lt.db',
        help='English–Lithuanian pair dictionary built by build-wikdict-en-lt.py',
    )
    parser.add_argument(
        '--cache-dir',
        type=Path,
        default=PROJECT_ROOT / 'tmp' / 'cloze-en',
        help='Tatoeba download/decompression cache',
    )
    parser.add_argument(
        '--output',
        type=Path,
        default=PROJECT_ROOT / 'api' / 'src' / 'lib' / 'sentence-bank-en.json',
        help='Generated API sentence bank',
    )
    parser.add_argument('--max-words', type=int, default=2000)
    parser.add_argument('--sentences-per-word', type=int, default=6)
    return parser.parse_args()


def normalize(text: str) -> str:
    return unicodedata.normalize('NFC', text)


def download(url: str, destination: Path) -> None:
    if destination.exists():
        print(f'  cached: {destination.name}')
        return
    destination.parent.mkdir(parents=True, exist_ok=True)
    partial = destination.with_suffix(destination.suffix + '.part')
    print(f'  downloading {url}')
    request = urllib.request.Request(url, headers={'User-Agent': 'lector-language-pack-builder/1.0'})
    try:
        with urllib.request.urlopen(request) as response, partial.open('wb') as output:
            shutil.copyfileobj(response, output, length=1024 * 1024)
        partial.replace(destination)
    finally:
        if partial.exists():
            partial.unlink()
    print(f'  wrote {destination.stat().st_size / 1024 / 1024:.1f} MB: {destination.name}')


def decompress(source: Path) -> Path:
    destination = source.with_suffix('')
    if destination.exists():
        print(f'  cached: {destination.name}')
        return destination
    partial = destination.with_suffix(destination.suffix + '.part')
    print(f'  decompressing {source.name}')
    try:
        with bz2.open(source, 'rb') as compressed, partial.open('wb') as output:
            shutil.copyfileobj(compressed, output, length=1024 * 1024)
        partial.replace(destination)
    finally:
        if partial.exists():
            partial.unlink()
    return destination


def ensure_tatoeba_files(cache_dir: Path) -> tuple[Path, Path, Path]:
    names = (
        f'{LANGUAGE_CODE}_sentences.tsv.bz2',
        f'{LANGUAGE_CODE}-{LITHUANIAN_CODE}_links.tsv.bz2',
        f'{LITHUANIAN_CODE}_sentences.tsv.bz2',
    )
    for name in names:
        code = name.split('_', 1)[0].split('-', 1)[0]
        download(f'{TATOEBA_DOWNLOADS}/{code}/{name}', cache_dir / name)
    decompressed = [decompress(cache_dir / name) for name in names]
    return decompressed[0], decompressed[1], decompressed[2]


def dictionary_words(dictionary_path: Path) -> set[str]:
    """Every headword of the pair dictionary, plus the lemma of each inflection row."""
    if not dictionary_path.exists():
        raise FileNotFoundError(
            f'{dictionary_path} does not exist; run build-wikdict-en-lt.py first'
        )
    connection = sqlite3.connect(f'file:{dictionary_path}?mode=ro', uri=True)
    try:
        words = {row[0] for row in connection.execute('SELECT word FROM entries')}
        words.update(row[0] for row in connection.execute('SELECT lemma FROM inflections'))
        return words
    finally:
        connection.close()


def build_candidates(dictionary_path: Path, max_words: int) -> list[Candidate]:
    in_dictionary = dictionary_words(dictionary_path)
    candidates: list[Candidate] = []
    seen: set[str] = set()
    # Pull a generous frequency window because the stop-word and dictionary
    # filters remove much of the head of the raw list.
    for raw_word in top_n_list('en', max(max_words * 5, 10000)):
        word = normalize(raw_word).lower()
        if (
            word in seen
            or word in AVOID_WORDS
            or len(word) < 3
            or not ENGLISH_WORD.fullmatch(word)
            or word not in in_dictionary
        ):
            continue
        seen.add(word)
        candidates.append(Candidate(word=word, rank=len(candidates) + 1))
        if len(candidates) == max_words:
            break

    if len(candidates) < max_words:
        raise RuntimeError(f'only found {len(candidates)} usable candidates (wanted {max_words})')
    print(f'Candidates: {len(candidates)} dictionary content words')
    return candidates


def load_sentences(path: Path) -> dict[int, str]:
    sentences: dict[int, str] = {}
    with path.open(encoding='utf-8') as source:
        for line in source:
            parts = line.rstrip('\n').split('\t', 2)
            if len(parts) != 3:
                continue
            sentence_id = int(parts[0])
            text = normalize(parts[2].strip())
            word_count = len(text.split())
            if MIN_SENTENCE_WORDS <= word_count <= MAX_SENTENCE_WORDS:
                sentences[sentence_id] = text
    return sentences


def load_links(path: Path, sentence_ids: set[int]) -> tuple[dict[int, list[int]], set[int]]:
    links: dict[int, list[int]] = defaultdict(list)
    needed_lithuanian: set[int] = set()
    with path.open(encoding='utf-8') as source:
        for line in source:
            parts = line.rstrip('\n').split('\t')
            if len(parts) < 2:
                continue
            source_id, lithuanian_id = int(parts[0]), int(parts[1])
            if source_id not in sentence_ids:
                continue
            links[source_id].append(lithuanian_id)
            needed_lithuanian.add(lithuanian_id)
    return dict(links), needed_lithuanian


def load_lithuanian(path: Path, needed_ids: set[int]) -> dict[int, str]:
    sentences: dict[int, str] = {}
    with path.open(encoding='utf-8') as source:
        for line in source:
            parts = line.rstrip('\n').split('\t', 2)
            if len(parts) != 3:
                continue
            sentence_id = int(parts[0])
            if sentence_id in needed_ids:
                sentences[sentence_id] = normalize(parts[2].strip())
    return sentences


def token_key(raw_token: str) -> str:
    start = 0
    end = len(raw_token)
    while start < end and unicodedata.category(raw_token[start])[0] in {'P', 'S'}:
        start += 1
    while end > start and unicodedata.category(raw_token[end - 1])[0] in {'P', 'S'}:
        end -= 1
    return APOSTROPHES.sub("'", normalize(raw_token[start:end])).lower()


def sentence_matches(text: str, candidate_words: set[str]) -> dict[str, tuple[str, int]]:
    matches: dict[str, tuple[str, int]] = {}
    for index, raw_token in enumerate(text.split()):
        key = token_key(raw_token)
        if key in candidate_words and key not in matches:
            matches[key] = (raw_token, index)
    return matches


def first_translation(lithuanian_ids: list[int], lithuanian: dict[int, str]) -> str | None:
    for sentence_id in lithuanian_ids:
        translation = lithuanian.get(sentence_id)
        if translation:
            return translation
    return None


def collect_options(
    english: dict[int, str],
    links: dict[int, list[int]],
    lithuanian: dict[int, str],
    candidates: list[Candidate],
) -> dict[str, list[SentenceOption]]:
    candidate_words = {candidate.word for candidate in candidates}
    options: dict[str, list[SentenceOption]] = defaultdict(list)
    seen_texts: set[str] = set()

    for sentence_id in sorted(english):
        text = english[sentence_id]
        if text in seen_texts:
            continue
        translation = first_translation(links.get(sentence_id, []), lithuanian)
        if not translation:
            continue
        matches = sentence_matches(text, candidate_words)
        if not matches:
            continue
        seen_texts.add(text)
        word_count = len(text.split())
        translation_words = len(translation.split())
        score = (abs(word_count - 8), abs(translation_words - 8), sentence_id)
        for word, (raw_token, index) in matches.items():
            options[word].append(
                SentenceOption(
                    sentence_id=sentence_id,
                    text=text,
                    translation=translation,
                    cloze_word=raw_token,
                    cloze_index=index,
                    score=score,
                )
            )

    for word in options:
        options[word] = sorted(options[word], key=lambda option: option.score)[
            :MAX_OPTIONS_PER_WORD
        ]
    return dict(options)


def collection_for_rank(rank: int) -> str:
    if rank <= 500:
        return 'top500'
    if rank <= 1000:
        return 'top1000'
    return 'top2000'


def select_bank(
    candidates: list[Candidate],
    options: dict[str, list[SentenceOption]],
    sentences_per_word: int,
) -> list[dict[str, object]]:
    selected: dict[int, list[SentenceOption]] = defaultdict(list)
    used_sentence_ids: set[int] = set()

    # Give scarce words first pick of their few usable sentences. Common words
    # are processed later but have enough alternatives to avoid collisions.
    by_scarcity = sorted(
        candidates,
        key=lambda candidate: (len(options.get(candidate.word, [])), candidate.rank),
    )
    for candidate in by_scarcity:
        for option in options.get(candidate.word, []):
            if option.sentence_id in used_sentence_ids:
                continue
            selected[candidate.rank].append(option)
            used_sentence_ids.add(option.sentence_id)
            if len(selected[candidate.rank]) == sentences_per_word:
                break

    bank: list[dict[str, object]] = []
    for candidate in candidates:
        for option in sorted(selected.get(candidate.rank, []), key=lambda item: item.score):
            bank.append(
                {
                    'id': option.sentence_id,
                    'text': option.text,
                    'translation': option.translation,
                    'clozeWord': option.cloze_word,
                    'clozeIndex': option.cloze_index,
                    'wordRank': candidate.rank,
                    'collection': collection_for_rank(candidate.rank),
                }
            )
    return bank


def main() -> int:
    args = parse_args()
    if args.max_words < 1 or args.sentences_per_word < 1:
        raise ValueError('--max-words and --sentences-per-word must be positive')

    print('=== English Tatoeba cloze builder (Lithuanian translations) ===')
    candidates = build_candidates(args.dictionary, args.max_words)
    english_path, links_path, lithuanian_path = ensure_tatoeba_files(args.cache_dir)

    english = load_sentences(english_path)
    links, needed_lithuanian = load_links(links_path, set(english))
    lithuanian = load_lithuanian(lithuanian_path, needed_lithuanian)
    print(
        f'Tatoeba: {len(english)} length-filtered English sentences; '
        f'{len(links)} linked; {len(lithuanian)} Lithuanian translations'
    )

    options = collect_options(english, links, lithuanian, candidates)
    bank = select_bank(candidates, options, args.sentences_per_word)

    args.output.parent.mkdir(parents=True, exist_ok=True)
    with args.output.open('w', encoding='utf-8') as output:
        json.dump(bank, output, ensure_ascii=False, indent=0)
        output.write('\n')

    covered_ranks = {row['wordRank'] for row in bank}
    collections: dict[str, int] = defaultdict(int)
    for row in bank:
        collections[str(row['collection'])] += 1

    print(f'Wrote {len(bank)} rows to {args.output}')
    print(
        f'Target coverage: {len(covered_ranks)}/{len(candidates)} '
        f'({len(covered_ranks) / len(candidates):.1%})'
    )
    for collection in ('top500', 'top1000', 'top2000'):
        print(f'  {collection}: {collections[collection]}')
    return 0


if __name__ == '__main__':
    try:
        raise SystemExit(main())
    except (OSError, RuntimeError, sqlite3.Error, urllib.error.URLError) as error:
        print(f'error: {error}', file=sys.stderr)
        raise SystemExit(1)
