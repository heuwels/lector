import importlib.util
import sqlite3
import tempfile
import unittest
from pathlib import Path

SCRIPT = Path(__file__).with_name("build-wikdict-es-lt.py")
SPEC = importlib.util.spec_from_file_location("build_wikdict_es_lt", SCRIPT)
BUILDER = importlib.util.module_from_spec(SPEC)
assert SPEC.loader is not None
SPEC.loader.exec_module(BUILDER)


class WikDictImportTests(unittest.TestCase):
    def test_builds_lookup_schema_and_filters_non_words(self):
        with tempfile.TemporaryDirectory() as directory:
            source = Path(directory) / "source.sqlite3"
            output = Path(directory) / "dictionary-es-lt.db"
            source_db = sqlite3.connect(source)
            source_db.execute(
                "CREATE TABLE simple_translation "
                "(written_rep TEXT, trans_list TEXT, max_score REAL, rel_importance REAL)"
            )
            source_db.executemany(
                "INSERT INTO simple_translation VALUES (?, ?, ?, ?)",
                [
                    ("Hola", "labas | sveikas | labas", 1, 1),
                    ("mañana", "rytoj", 1, 1),
                    ("Casa grande", "didelis namas", 1, 1),
                    ("-aco", "-okas", 1, 1),
                    ("sin traducción", "", 1, 1),
                ],
            )
            source_db.commit()
            source_db.close()

            count = BUILDER.convert_database(source, output)

            self.assertEqual(count, 2)
            result = sqlite3.connect(output)
            self.assertEqual(
                result.execute("SELECT word FROM entries ORDER BY word").fetchall(),
                [("hola",), ("mañana",)],
            )
            self.assertEqual(
                result.execute("SELECT pos, gloss FROM senses WHERE word = 'hola'").fetchone(),
                ("", "labas; sveikas"),
            )
            self.assertEqual(
                result.execute(
                    "SELECT value FROM dictionary_metadata WHERE key = 'license'"
                ).fetchone(),
                ("CC BY-SA 4.0",),
            )
            result.close()


if __name__ == "__main__":
    unittest.main()
