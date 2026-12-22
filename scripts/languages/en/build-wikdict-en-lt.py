#!/usr/bin/env python3
"""Build Lector's English-to-Lithuanian pair dictionary from WikDict."""
import argparse
import hashlib
import os
import re
import sqlite3
import tempfile
import unicodedata
from pathlib import Path
from urllib.request import urlopen

SOURCE_URL = (
    "https://download.wikdict.com/dictionaries/sqlite/2_2026-11/en-lt.sqlite3"
)
SOURCE_SHA256 = "fa3fa210b726dcd44e87418166d0b6265e6155a7e0dffd795aec82f13ad46d4d"
PROJECT_ROOT = Path(__file__).resolve().parents[3]
DEFAULT_OUTPUT = PROJECT_ROOT / "data" / "dictionary-en-lt.db"
# Irregular forms (went, been, can't) that no suffix rule reaches. The same
# table build-dictionary.ts merges into every English pair.
IRREGULAR_FORMS = PROJECT_ROOT / "scripts" / "languages" / "en" / "irregular-forms-en.tsv"
# a-z plus the accents English keeps in loanwords (café, naïve, façade), the
# apostrophe of contractions (don't, it's) and the hyphen (well-known). The
# first and last character must be a letter, so an affix entry (-arch) is out.
ENGLISH_WORD = re.compile(r"^[a-zàâäçèéêëîïñôöûü](?:[a-zàâäçèéêëîïñôöûü'-]*[a-zàâäçèéêëîïñôöûü])?$")


def download_source(destination: Path) -> None:
    digest = hashlib.sha256()
    with urlopen(SOURCE_URL, timeout=60) as response, destination.open("wb") as target:
        while chunk := response.read(1024 * 1024):
            digest.update(chunk)
            target.write(chunk)
    actual = digest.hexdigest()
    if actual != SOURCE_SHA256:
        destination.unlink(missing_ok=True)
        raise ValueError(
            f"WikDict source checksum mismatch: expected {SOURCE_SHA256}, got {actual}"
        )


def translations_for(word: str, translations: str | None) -> tuple[str, str] | None:
    if not word or not translations:
        return None
    folded = unicodedata.normalize("NFC", word.strip()).lower()
    if not ENGLISH_WORD.fullmatch(folded):
        return None
    unique = dict.fromkeys(part.strip() for part in translations.split("|") if part.strip())
    if not unique:
        return None
    return folded, "; ".join(unique)


def convert_database(source: Path, output: Path) -> int:
    output.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.NamedTemporaryFile(
        prefix=f".{output.name}.", suffix=".tmp", dir=output.parent, delete=False
    ) as temporary:
        temporary_path = Path(temporary.name)

    try:
        source_db = sqlite3.connect(source)
        target_db = sqlite3.connect(temporary_path)
        try:
            target_db.executescript(
                """
                CREATE TABLE entries (
                  word TEXT PRIMARY KEY,
                  rank INTEGER,
                  ipa TEXT,
                  etymology TEXT
                );
                CREATE TABLE senses (
                  id INTEGER PRIMARY KEY AUTOINCREMENT,
                  word TEXT NOT NULL,
                  pos TEXT,
                  gloss TEXT NOT NULL,
                  sort_order INTEGER DEFAULT 0
                );
                CREATE INDEX idx_senses_word ON senses(word);
                CREATE TABLE related_forms (
                  id INTEGER PRIMARY KEY AUTOINCREMENT,
                  word TEXT NOT NULL,
                  related_word TEXT NOT NULL,
                  relation TEXT NOT NULL
                );
                CREATE INDEX idx_related_word ON related_forms(word);
                CREATE TABLE inflections (
                  inflected_form TEXT NOT NULL,
                  lemma TEXT NOT NULL,
                  type TEXT,
                  PRIMARY KEY (inflected_form, lemma)
                );
                CREATE INDEX idx_inflections_lemma ON inflections(lemma);
                CREATE TABLE dictionary_metadata (
                  key TEXT PRIMARY KEY,
                  value TEXT NOT NULL
                );
                """
            )
            target_db.executemany(
                "INSERT INTO dictionary_metadata (key, value) VALUES (?, ?)",
                [
                    ("source", "WikDict English–Lithuanian dictionary"),
                    ("source_url", SOURCE_URL),
                    ("license", "CC BY-SA 4.0"),
                ],
            )

            entries = target_db.cursor()
            senses = target_db.cursor()
            seen: set[str] = set()
            for word, translations in source_db.execute(
                "SELECT written_rep, trans_list FROM simple_translation"
            ):
                entry = translations_for(word, translations)
                if entry is None:
                    continue
                folded, gloss = entry
                if folded in seen:
                    continue
                seen.add(folded)
                entries.execute(
                    "INSERT INTO entries (word, rank, ipa, etymology) VALUES (?, NULL, NULL, NULL)",
                    (folded,),
                )
                senses.execute(
                    "INSERT INTO senses (word, pos, gloss, sort_order) VALUES (?, '', ?, 0)",
                    (folded, gloss),
                )
            target_db.commit()
            count = len(seen)
            merged = merge_irregular_forms(target_db, seen)
        finally:
            source_db.close()
            target_db.close()
        temporary_path.chmod(0o644)
        os.replace(temporary_path, output)
        return count, merged
    except Exception:
        temporary_path.unlink(missing_ok=True)
        raise


def merge_irregular_forms(target_db: sqlite3.Connection, entries: set[str]) -> int:
    """Add (form → lemma) rows whose lemma is an entry. Returns the row count."""
    merged = 0
    for line in IRREGULAR_FORMS.read_text(encoding="utf-8").splitlines():
        if not line.strip() or line.startswith("#"):
            continue
        inflected, lemma, *rest = line.split("\t")
        if not inflected or lemma not in entries:
            continue
        target_db.execute(
            "INSERT OR IGNORE INTO inflections (inflected_form, lemma, type) VALUES (?, ?, ?)",
            (inflected, lemma, rest[0] if rest else "irregular"),
        )
        merged += 1
    target_db.commit()
    return merged


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--source", type=Path, help="use a local WikDict SQLite source")
    parser.add_argument("--output", type=Path, default=DEFAULT_OUTPUT)
    args = parser.parse_args()

    if args.source:
        count, merged = convert_database(args.source, args.output)
    else:
        with tempfile.TemporaryDirectory(prefix="lector-wikdict-en-lt-") as directory:
            source = Path(directory) / "en-lt.sqlite3"
            download_source(source)
            count, merged = convert_database(source, args.output)

    print(f"wrote {count} English entries to {args.output} ({merged} irregular forms)")


if __name__ == "__main__":
    main()
