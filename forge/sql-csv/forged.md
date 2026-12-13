# Build a standard-library SQL-over-CSV engine with tokenizer, recursive-descent parser and unittest suite

A pure-Python SQL subset engine over CSV files, built as a tokenizer, a recursive-descent parser, an executor and a CLI, with a compact unittest suite.

**Goal:** In Python with only the standard library, build a tiny SQL engine over CSV files: SELECT with column lists and *, WHERE with =, !=, <, >, <=, >=, AND, OR and parentheses, ORDER BY (ASC/DESC, multiple columns), LIMIT, and COUNT(*). Use a real tokenizer and a recursive-descent parser, not regexes. Add unittest tests with a sample CSV and run python3 -m unittest until they pass.

## Steps

1. Run `ls` once to see the existing layout. Don't add files the task doesn't need.
2. Write the engine in a single module (plus a small CLI entry point in the same file or a `__main__` block). The tokenizer is a character scanner. Keywords are case-insensitive. It handles identifiers, `'...'` strings where `''` escapes a quote, numbers (negative and decimal), and operators. Match `<=`, `>=`, `!=` before single-character operators.
3. The parser has one function per rule: `parse_or`, then `parse_and`, then a comparison or parenthesised group. This gives AND precedence over OR. Parse errors name the token and position, for example "Expected FROM but found 't' at position 9". Reject trailing tokens.
4. The executor loads the CSV with `csv.DictReader`, then applies WHERE, then COUNT(*) or ORDER BY, then LIMIT, then projects the columns.
5. Convert cell values for comparison and sorting: try int, then float, else keep the string. Treat an empty cell as None. Give None one fixed rule everywhere: it sorts first, and it never matches a comparison except `=`/`!=` against an explicit rule you choose.
6. For mixed ASC/DESC multi-column ORDER BY, do stable sorts from the last key to the first. Use a sort key that never compares unlike types, such as `(rank, value)` with None=0, number=1, string=2.
7. Write one test file, `tests/test_sqlcsv.py`, with a small sample CSV written in `setUp` or kept in `tests/data/`. Include a quoted field with a comma and an apostrophe, a decimal, and an empty cell. Cover the tokenizer, AND/OR precedence, a few malformed queries that must raise, the executor and the CLI.
8. Write each test's expected values by hand from the SQL semantics you defined, not by pasting what the code prints. Run `python3 -m unittest discover -s tests` and fix until green. Don't repeat the full run for small fixes. Run only the failing test.

## Pitfalls

- Several test files and extra files (`__init__.py`, helper bases) cost turns and cause failures like a helper missing from one test class. Use one test file. Add `tests/__init__.py` only if discovery fails to import.
- If the mixed-type or empty-cell sort expectation is guessed instead of derived from your None/number/string rule, the test disagrees with the code. Decide the rule first and test exactly that.
- Hand-counted error positions in test expectations are often off by one. Compute them from the 0-based start index of the offending token, or assert only on the message text.
- Checking `<=` after `<` tokenises it as `<` then `=`. Check two-character operators first.
- A float comparison such as `score >= 8.25` depends on the numeric conversion and on row order. Use `ORDER BY` in the test query, or compare as sets.
- Sorting stably from the first key to the last loses the primary order. Go from the last key to the first.
