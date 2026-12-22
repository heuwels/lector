#!/usr/bin/env python3
"""Generate the build-time coverage corpus for `build-dictionary.ts --lang tl`.

Writes scripts/languages/tl/coverage-corpus-tl.txt: the top-N most frequent
Tagalog tokens. wordfreq lists the language as `fil`.

    pip install wordfreq
    python scripts/languages/tl/gen-coverage-corpus-tl.py [N]   # default N=5000
"""
import os
import re
import sys

import wordfreq

N = int(sys.argv[1]) if len(sys.argv) > 1 else 5000
OUT = os.path.join(os.path.dirname(__file__), "coverage-corpus-tl.txt")

WORD = re.compile(r"^[a-zñ]{2,}(?:['-][a-zñ]+)*$")


def is_english(word):
    # The list comes from web text that mixes the two languages. A Tagalog word
    # is more frequent in the Tagalog list than in the English one.
    return wordfreq.zipf_frequency(word, "en") > wordfreq.zipf_frequency(word, "fil")


top = [w for w in wordfreq.top_n_list("fil", N) if WORD.match(w)]
words = [w for w in top if not is_english(w)]
with open(OUT, "w", encoding="utf-8") as f:
    f.write("# Build-time coverage corpus for build-dictionary.ts --lang tl.\n")
    f.write(f"# Top-{N} wordfreq-fil tokens without English words. One per line; '#' = comment.\n")
    f.write(f"# Regenerate: pip install wordfreq && python scripts/languages/tl/gen-coverage-corpus-tl.py {N}\n")
    f.write("\n".join(words) + "\n")
print(f"wrote {len(words)} words to {OUT} ({len(top) - len(words)} English words dropped)")
