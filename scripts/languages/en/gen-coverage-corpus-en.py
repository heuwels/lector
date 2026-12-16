#!/usr/bin/env python3
"""Generate the English coverage corpus for a future `build-dictionary.ts` en profile.

Writes scripts/languages/en/coverage-corpus-en.txt: the top-N most frequent English tokens
(alpha + internal-apostrophe filtered), used by the builder's >=85% coverage gate as the
"typical English reading" proxy.

    pip install wordfreq
    python scripts/languages/en/gen-coverage-corpus-en.py [N]   # default N=5000
"""

import os
import re
import sys

import wordfreq

N = int(sys.argv[1]) if len(sys.argv) > 1 else 5000
OUT = os.path.join(os.path.dirname(__file__), "coverage-corpus-en.txt")
TOKEN_PATTERN = r"^[a-z]+(?:'[a-z]+)?$"

words = [w for w in wordfreq.top_n_list("en", N) if re.match(TOKEN_PATTERN, w)]
with open(OUT, "w") as f:
    f.write("# Coverage corpus for English. build-dictionary.ts has no en profile yet, so no build reads this file.\n")
    f.write(
        f"# Top-{N} wordfreq-en tokens, filtered to [a-z]+(?:'[a-z]+)?. "
        "One per line; '#' = comment.\n"
    )
    f.write(
        f"# Regenerate: pip install wordfreq && python scripts/languages/en/gen-coverage-corpus-en.py {N}\n"
    )
    f.write("\n".join(words) + "\n")
print(f"wrote {len(words)} words to {OUT}")
