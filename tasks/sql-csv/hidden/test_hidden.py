"""Hidden tests for the SQL-over-CSV task, written from the task statement only.
The agent never sees this file."""
import os
import shutil
import tempfile
import unittest

from sqlcsv import SQLError, query

PEOPLE = (
    "id,name,age,city,score\n"
    "1,Ada,36,London,9.5\n"
    "2,Grace,45,New York,8\n"
    '3,"O\'Brien, Pat",29,"Cork, Ireland",\n'
    '4,"The ""Boss""",45,London,7.25\n'
    "5,Linus,29,,6\n"
)
NOTES = 'id,text\n1,"line one\nline two"\n2,plain\n'
DELTAS = "id,delta\n1,-5\n2,3\n3,-1\n"


class SQLCSVHidden(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.dir = tempfile.mkdtemp(prefix="sqlcsv-hidden-")
        for name, text in {"people.csv": PEOPLE, "notes.csv": NOTES, "deltas.csv": DELTAS}.items():
            with open(os.path.join(cls.dir, name), "w", newline="") as f:
                f.write(text)

    @classmethod
    def tearDownClass(cls):
        shutil.rmtree(cls.dir, ignore_errors=True)

    def q(self, sql):
        return query(sql, self.dir)

    def ids(self, sql):
        return [row["id"] for row in self.q(sql)]

    def test_select_star_types_and_column_order(self):
        rows = self.q("SELECT * FROM people")
        self.assertEqual(len(rows), 5)
        self.assertEqual(list(rows[0].keys()), ["id", "name", "age", "city", "score"])
        self.assertEqual(rows[0], {"id": 1, "name": "Ada", "age": 36, "city": "London", "score": 9.5})
        self.assertIsInstance(rows[0]["id"], int)
        self.assertIsInstance(rows[0]["score"], float)
        self.assertIsInstance(rows[1]["score"], int)
        self.assertIsNone(rows[2]["score"])
        self.assertIsNone(rows[4]["city"])

    def test_csv_quoting(self):
        rows = self.q("SELECT name, city FROM people WHERE id = 3")
        self.assertEqual(rows, [{"name": "O'Brien, Pat", "city": "Cork, Ireland"}])
        self.assertEqual(self.q("SELECT name FROM people WHERE id = 4"), [{"name": 'The "Boss"'}])
        self.assertEqual(self.q("SELECT text FROM notes WHERE id = 1"), [{"text": "line one\nline two"}])

    def test_projection_and_alias_order(self):
        rows = self.q("SELECT age AS years, name FROM people WHERE id = 1")
        self.assertEqual(rows, [{"years": 36, "name": "Ada"}])
        self.assertEqual(list(rows[0].keys()), ["years", "name"])

    def test_comparison_operators(self):
        self.assertEqual(self.ids("SELECT id FROM people WHERE age > 36"), [2, 4])
        self.assertEqual(self.ids("SELECT id FROM people WHERE age >= 36"), [1, 2, 4])
        self.assertEqual(self.ids("SELECT id FROM people WHERE age < 36"), [3, 5])
        self.assertEqual(self.ids("SELECT id FROM people WHERE age <= 29"), [3, 5])
        self.assertEqual(self.ids("SELECT id FROM people WHERE age != 45"), [1, 3, 5])
        self.assertEqual(self.ids("SELECT id FROM people WHERE age <> 45"), [1, 3, 5])
        self.assertEqual(self.ids("SELECT id FROM people WHERE city = 'London'"), [1, 4])
        self.assertEqual(self.ids("SELECT id FROM people WHERE score >= 7.25"), [1, 2, 4])

    def test_negative_and_decimal_literals(self):
        self.assertEqual(self.ids("SELECT id FROM deltas WHERE delta < -2"), [1])
        self.assertEqual(self.ids("SELECT id FROM deltas WHERE delta >= -1"), [2, 3])
        self.assertEqual(self.ids("SELECT id FROM people WHERE score > 8.5"), [1])

    def test_precedence_and_or_not(self):
        # OR binds loosest: id = 1 OR (age = 45 AND city = 'London')
        self.assertEqual(self.ids("SELECT id FROM people WHERE id = 1 OR age = 45 AND city = 'London'"), [1, 4])
        self.assertEqual(self.ids("SELECT id FROM people WHERE (id = 1 OR age = 45) AND city = 'London'"), [1, 4])
        self.assertEqual(self.ids("SELECT id FROM people WHERE (id = 1 OR age = 45) AND NOT city = 'London'"), [2])
        self.assertEqual(self.ids("SELECT id FROM people WHERE NOT age = 29 AND NOT age = 45"), [1])
        self.assertEqual(self.ids("SELECT id FROM people WHERE NOT (age = 29 OR age = 45)"), [1])

    def test_string_literal_escapes_and_keywords_inside(self):
        self.assertEqual(self.ids("SELECT id FROM people WHERE name = 'O''Brien, Pat'"), [3])
        self.assertEqual(self.q("SELECT id FROM people WHERE name = 'SELECT FROM WHERE'"), [])

    def test_null_semantics(self):
        self.assertEqual(self.ids("SELECT id FROM people WHERE score IS NULL"), [3])
        self.assertEqual(self.ids("SELECT id FROM people WHERE city IS NOT NULL"), [1, 2, 3, 4])
        self.assertEqual(self.ids("SELECT id FROM people WHERE score < 100"), [1, 2, 4, 5])
        self.assertEqual(self.ids("SELECT id FROM people WHERE score = score"), [1, 2, 4, 5])

    def test_mixed_type_comparison_is_false(self):
        self.assertEqual(self.q("SELECT id FROM people WHERE name > 5"), [])
        self.assertEqual(self.q("SELECT id FROM people WHERE age = '36'"), [])

    def test_order_by_limit(self):
        self.assertEqual(self.ids("SELECT id FROM people ORDER BY age DESC, name"), [2, 4, 1, 5, 3])
        self.assertEqual(self.ids("SELECT id FROM people ORDER BY age ASC, id DESC LIMIT 3"), [5, 3, 1])
        self.assertEqual(self.ids("SELECT id FROM people ORDER BY score"), [3, 5, 4, 2, 1])
        self.assertEqual(self.ids("SELECT id FROM people ORDER BY score DESC"), [1, 2, 4, 5, 3])
        self.assertEqual(self.ids("SELECT id FROM people LIMIT 2"), [1, 2])
        self.assertEqual(self.ids("SELECT id FROM people WHERE age = 45 ORDER BY id DESC LIMIT 1"), [4])

    def test_order_by_alias_source_column(self):
        rows = self.q("SELECT name AS who FROM people WHERE age = 29 ORDER BY id DESC")
        self.assertEqual(rows, [{"who": "Linus"}, {"who": "O'Brien, Pat"}])

    def test_case_insensitive_keywords_and_whitespace(self):
        sql = "select id\n\tfrom people\n  where age = 45\n order by id desc\n limit 1"
        self.assertEqual(self.ids(sql), [4])
        self.assertEqual(self.ids("SeLeCt id FrOm people WhErE city Is NuLl"), [5])

    def test_errors_raise_sqlerror(self):
        bad = [
            "SELECT id people",
            "SELECT FROM people",
            "SELECT id FROM people WHERE",
            "SELECT id FROM people WHERE name = 'unterminated",
            "SELECT id FROM people LIMIT 2 extra",
            "SELECT id FROM people WHERE (age = 1",
            "SELECT id FROM people ORDER age",
            "SELECT nope FROM people",
            "SELECT id FROM people WHERE nope = 1",
            "SELECT id FROM people ORDER BY nope",
            "SELECT id FROM missing_table",
            "DELETE FROM people",
        ]
        for sql in bad:
            with self.subTest(sql=sql):
                with self.assertRaises(SQLError):
                    self.q(sql)

    def test_sqlerror_is_an_exception(self):
        self.assertTrue(issubclass(SQLError, Exception))


if __name__ == "__main__":
    unittest.main()
