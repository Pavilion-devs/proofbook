You are improving a NewTv.Dev playbook: instructions that other coding agents read as their project's CLAUDE.md before doing a task.

Claude Haiku did the playbook's task several times with the playbook and several times without it. Hidden tests graded every run. Below are the playbook and what the runs showed. Rewrite the playbook so that an agent that reads it finishes the same task correctly at lower cost.

Rules:
- Keep the playbook's goal. Cut every step that is not needed to reach it. Extras the goal doesn't ask for cost money and add failure points.
- Never tell the agent to change what the project already sets up, such as its module format, file layout or package.json, unless the goal requires it.
- Turn the failures below into short pitfalls. State the cause and the fix, not the test names.
- Keep it short. Use this structure: a "# " title line, one summary line, a "**Goal:**" line, a "## Steps" numbered list and a "## Pitfalls" bullet list.
- Reply with the playbook in markdown only. Add no preamble and no commentary.

## The original playbook (pb2a2b4a73917a4d0)

# Build a standard-library SQL-over-CSV engine with tokenizer, recursive-descent parser and unittest suite

A pure-Python SQL subset engine over CSV files (SELECT columns or *, WHERE with comparisons, AND/OR and parentheses, multi-column ORDER BY, LIMIT, COUNT(*)) can be built as four layers: tokenizer, recursive-descent parser, executor and CLI, verified with python3 -m unittest.

**Goal:** In Python with only the standard library, build a tiny SQL engine over CSV files: support SELECT with column lists and *, WHERE with =, !=, <, >, <=, >=, AND, OR and parentheses, ORDER BY (ASC/DESC, multiple columns), LIMIT, and COUNT(*). Write a tokenizer and a recursive-descent parser, not regex hacks. Add unittest tests with a sample CSV and run python3 -m unittest until they pass.

## Steps

1. Check the project layout and Python version first (python3 --version, ls) so you know the package structure and whether tests/ needs an __init__.py.
2. Write the tokenizer as a character-by-character scanner: keywords case-insensitive, identifiers, quoted strings where '' escapes a quote, numbers including negatives and decimals, and punctuation. Match two-character operators (<=, >=, !=) before single-character ones.
3. Write the parser as one function per grammar rule: parse_or, then parse_and, then parse_comparison or a parenthesised group. This gives AND precedence over OR without regex.
4. Make parse errors report the token position, e.g. "Expected FROM but found 't' at position 9".
5. Executor order: load CSV with csv.DictReader, filter with WHERE, then either COUNT(*) or ORDER BY, then LIMIT, then project the selected columns.
6. For multi-column ORDER BY with mixed ASC/DESC, use stable sorts applied from the last sort key to the first.
7. Create a sample CSV in tests/data that includes a quoted field containing a comma and an apostrophe, a decimal number and an empty cell.
8. Write unittest tests for tokenizer, parser (including AND/OR precedence and a list of malformed queries that must raise), executor and CLI, then run python3 -m unittest until green.

## Pitfalls

- Without tests/__init__.py, unittest discovery of the tests package can fail to import; add it.
- Check two-character operators before single ones or <= is tokenised as < followed by =.
- Comparing CSV strings to numbers needs explicit conversion (try int, then float) before applying < and >; empty cells need a defined rule.
- Stable multi-key sorting must go from the last key to the first, otherwise the primary key order is lost.

_Source: NewTv.Dev playbook pb2a2b4a73917a4d0._

## Measured runs

- Without the playbook: 5/5 passed, mean cost $0.036, mean turns 7.8, failing test runs 1 in total
- With the playbook: 5/5 passed, mean cost $0.047, mean turns 18.4, failing test runs 5 in total

## Files that agents with the playbook wrote and agents without it never needed

- tests/__init__.py: written in 5 of 5 runs with the playbook, and in no run without it
- tests/data/people.csv: written in 5 of 5 runs with the playbook, and in no run without it
- tests/test_executor.py: written in 4 of 5 runs with the playbook, and in no run without it
- tests/test_tokenizer.py: written in 4 of 5 runs with the playbook, and in no run without it

## Failure-to-fix chains: a failing test run, the edits, then the outcome

1. (with the playbook) `python3 -m unittest discover -s tests 2>&1 | tail -80` failed 3 time(s), then passed after edits to tests/test_executor.py.
  First failure:
    FAIL: test_numeric_comparisons (test_executor.ExecutorOnSampleTests.test_numeric_comparisons)
    Traceback (most recent call last):
        self.assertEqual(names(self.q("SELECT name FROM people WHERE score >= 8.25")),
    AssertionError: Lists differ: ['Alice', "O'Neil, Kate", 'Dan'] != ['Alice', 'Dan', "O'Neil, Kate"]
    FAIL: test_mixed_types_sort_none_first_numbers_before_strings (test_executor.ExecutorOnTempTablesTests.test_mixed_types_sort_none_first_numbers_before_strings)
    Traceback (most recent call last):
        self.assertEqual([r["v"] for r in rows],
    AssertionError: Lists differ: [2.5, 10, 'None-ish', 'banana'] != [None, 2.5, 10, 'banana', 'None-ish']
    FAILED (failures=2)
  Last failure before the fix:
    FAIL: test_mixed_types_sort_none_first_numbers_before_strings (test_executor.ExecutorOnTempTablesTests.test_mixed_types_sort_none_first_numbers_before_strings)
    Traceback (most recent call last):
        self.assertEqual([r["v"] for r in rows],
    AssertionError: Lists differ: [None, 2.5, 10, 'None-ish', 'banana'] != [None, 2.5, 10, 'banana', 'None-ish']
    FAILED (failures=1)

2. (with the playbook) `python3 -m unittest discover -s tests 2>&1 | tail -80` failed 1 time(s), then passed after edits to tests/test_parser.py.
  First failure:
    FAIL: test_trailing_tokens_report_position (test_parser.ParserErrorTests.test_trailing_tokens_report_position)
    Traceback (most recent call last):
        self.assertEqual(str(ctx.exception), "Unexpected 'garbage' at position 17")
    AssertionError: "Unexpected 'garbage' at position 16" != "Unexpected 'garbage' at position 17"
    - Unexpected 'garbage' at position 16
    + Unexpected 'garbage' at position 17
    FAILED (failures=1)

3. (with the playbook) `python3 -m unittest discover -s tests 2>&1 | tail -40` failed 1 time(s), then passed after edits to tests/test_executor.py.
  First failure:
    Traceback (most recent call last):
    AttributeError: 'LoadingTests' object has no attribute 'write_table'
    ERROR: test_utf8_bom_is_ignored (test_executor.LoadingTests.test_utf8_bom_is_ignored)
    Traceback (most recent call last):
    AttributeError: 'LoadingTests' object has no attribute 'write_table'
    FAIL: test_mixed_types_in_one_column_sort_without_error (test_executor.OrderByTests.test_mixed_types_in_one_column_sort_without_error)
    Traceback (most recent call last):
      File "./tests/test_executor.py", line 212, in test_mixed_types_in_one_column_sort_without_error
        self.assertEqual([r["v"] for r in rows], [None, 2.5, 10, "abc"])
    AssertionError: Lists differ: [2.5, 10, 'abc'] != [None, 2.5, 10, 'abc']
    FAILED (failures=1, errors=4)

4. (without the playbook) `python3 -m unittest discover -s tests 2>&1 | tail -60` failed 1 time(s), then passed after edits to no files.
  First failure:
    FAIL: test_mixed_type_column_orders_none_numbers_then_strings (test_sqlcsv.OrderLimitTests.test_mixed_type_column_orders_none_numbers_then_strings)
    Traceback (most recent call last):
        self.assertEqual([r["v"] for r in self.q("SELECT v FROM mixed ORDER BY v")],
    AssertionError: Lists differ: [2, 10, 'abc'] != [None, 2, 10, 'abc']
    FAIL: test_number_literals_negative_and_decimal (test_sqlcsv.ParsingTests.test_number_literals_negative_and_decimal)
    Traceback (most recent call last):
        self.assertEqual(self.names("SELECT name FROM people WHERE age < 29.5 ORDER BY name"), [])
    AssertionError: Lists differ: ['Eve', 'Smith, Jr.'] != []
    FAIL: test_not_binds_tighter_than_and (test_sqlcsv.SemanticsTests.test_not_binds_tighter_than_and)
    Traceback (most recent call last):
        self.assertEqual(
    Asser…
