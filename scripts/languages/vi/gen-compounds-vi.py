"""Write the list of Vietnamese words that have two to four syllables.

The API joins these syllables into one word when it stores a lesson. The list
comes from the headwords of the dictionary, without phrases and proverbs.

    npx tsx scripts/build-dictionary.ts --lang vi
    python scripts/languages/vi/gen-compounds-vi.py
"""

import re
import sqlite3
from pathlib import Path

ROOT = Path(__file__).resolve().parents[3]
DICTIONARY = ROOT / "data" / "dictionary-vi.db"
OUT = ROOT / "api" / "src" / "lib" / "vi-compounds.txt"
COMPOUND = re.compile(r"^[a-zà-ỹđ]+(?: [a-zà-ỹđ]+){1,3}$")

# Pairs that take the first syllable of the next word: mở cửa sổ is mở + cửa sổ.
TWO_WORDS = {
    "biết bao",
    "có công",
    "có lí",
    "có lý",
    "đóng cửa",
    "được cái",
    "hút thuốc",
    "kể từ",
    "lái xe",
    "mở cửa",
    "một thời",
    "ngày sinh",
    "như thế",
    "phải cái",
    "quay trở",
    "tập thể",
    "thì có",
    "từng trải",
}


def main() -> None:
    db = sqlite3.connect(f"file:{DICTIONARY}?mode=ro", uri=True)
    parts: dict[str, set[str]] = {}
    for word, pos in db.execute("SELECT word, pos FROM senses WHERE word LIKE '% %'"):
        parts.setdefault(word, set()).add(pos)
    words = {w for w, pos in parts.items() if pos - {"phrase", "proverb"}}
    for form, lemma in db.execute(
        "SELECT inflected_form, lemma FROM inflections WHERE inflected_form LIKE '% %'"
    ):
        if lemma in words or " " not in lemma:
            words.add(form)
    kept = sorted(w for w in words if COMPOUND.match(w) and w not in TWO_WORDS)
    OUT.write_text("\n".join(kept) + "\n", encoding="utf-8")
    print(f"wrote {len(kept)} words to {OUT}")


if __name__ == "__main__":
    main()
