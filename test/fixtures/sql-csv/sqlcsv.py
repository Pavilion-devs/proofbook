"""Reference SQL-over-CSV engine, written to the task statement. Used only by
Proofbook's meta-tests to prove the hidden tests are passable."""
import csv
import os
import re

KEYWORDS = {"SELECT", "FROM", "WHERE", "ORDER", "BY", "LIMIT", "AS", "AND", "OR", "NOT", "IS", "NULL", "ASC", "DESC"}
OPS = ["<=", ">=", "!=", "<>", "=", "<", ">"]


class SQLError(Exception):
    pass


def tokenize(sql):
    tokens, i, n = [], 0, len(sql)
    while i < n:
        c = sql[i]
        if c.isspace():
            i += 1
        elif c == "'":
            j, buf = i + 1, []
            while True:
                if j >= n:
                    raise SQLError("unterminated string")
                if sql[j] == "'":
                    if j + 1 < n and sql[j + 1] == "'":
                        buf.append("'")
                        j += 2
                        continue
                    break
                buf.append(sql[j])
                j += 1
            tokens.append(("str", "".join(buf)))
            i = j + 1
        elif c.isdigit() or (c == "-" and i + 1 < n and (sql[i + 1].isdigit() or sql[i + 1] == ".")):
            m = re.match(r"-?(\d+(\.\d*)?|\.\d+)", sql[i:])
            text = m.group(0)
            tokens.append(("num", float(text) if "." in text else int(text)))
            i += len(text)
        elif c.isalpha() or c == "_":
            m = re.match(r"[A-Za-z_][A-Za-z0-9_]*", sql[i:])
            word = m.group(0)
            tokens.append(("kw", word.upper()) if word.upper() in KEYWORDS else ("ident", word))
            i += len(word)
        elif c in "(),*":
            tokens.append(("sym", c))
            i += 1
        else:
            for op in OPS:
                if sql.startswith(op, i):
                    tokens.append(("op", "!=" if op == "<>" else op))
                    i += len(op)
                    break
            else:
                raise SQLError(f"unexpected character {c!r}")
    return tokens


class Parser:
    def __init__(self, tokens):
        self.t, self.i = tokens, 0

    def peek(self, kind=None, value=None):
        if self.i >= len(self.t):
            return False
        k, v = self.t[self.i]
        return (kind is None or k == kind) and (value is None or v == value)

    def take(self, kind, value=None):
        if not self.peek(kind, value):
            got = self.t[self.i] if self.i < len(self.t) else "end of query"
            raise SQLError(f"expected {value or kind}, got {got}")
        tok = self.t[self.i]
        self.i += 1
        return tok[1]

    def accept(self, kind, value=None):
        if self.peek(kind, value):
            return self.take(kind, value)
        return None

    def select(self):
        self.take("kw", "SELECT")
        cols = []
        if self.accept("sym", "*"):
            cols = None
        else:
            while True:
                name = self.take("ident")
                alias = self.take("ident") if self.accept("kw", "AS") else name
                cols.append((name, alias))
                if not self.accept("sym", ","):
                    break
        self.take("kw", "FROM")
        table = self.take("ident")
        where = self.expr() if self.accept("kw", "WHERE") else None
        order = []
        if self.accept("kw", "ORDER"):
            self.take("kw", "BY")
            while True:
                col = self.take("ident")
                desc = bool(self.accept("kw", "DESC")) if not self.accept("kw", "ASC") else False
                order.append((col, desc))
                if not self.accept("sym", ","):
                    break
        limit = None
        if self.accept("kw", "LIMIT"):
            limit = self.take("num")
            if not isinstance(limit, int) or limit < 0:
                raise SQLError("LIMIT needs a non-negative integer")
        if self.i != len(self.t):
            raise SQLError(f"unexpected trailing {self.t[self.i]}")
        return cols, table, where, order, limit

    def expr(self):
        node = self.and_expr()
        while self.accept("kw", "OR"):
            node = ("or", node, self.and_expr())
        return node

    def and_expr(self):
        node = self.not_expr()
        while self.accept("kw", "AND"):
            node = ("and", node, self.not_expr())
        return node

    def not_expr(self):
        if self.accept("kw", "NOT"):
            return ("not", self.not_expr())
        return self.primary()

    def primary(self):
        if self.accept("sym", "("):
            node = self.expr()
            self.take("sym", ")")
            return node
        left = self.operand()
        if self.accept("kw", "IS"):
            negate = bool(self.accept("kw", "NOT"))
            self.take("kw", "NULL")
            return ("isnull", left, negate)
        op = self.take("op")
        return ("cmp", op, left, self.operand())

    def operand(self):
        for kind in ("ident", "num", "str"):
            if self.peek(kind):
                return (kind, self.take(kind))
        raise SQLError("expected a column or a literal")


def convert(field):
    if field == "":
        return None
    if re.fullmatch(r"-?\d+", field):
        return int(field)
    if re.fullmatch(r"-?(\d+\.\d*|\.\d+)", field):
        return float(field)
    return field


def query(sql, base_dir):
    cols, table, where, order, limit = Parser(tokenize(sql)).select()
    path = os.path.join(base_dir, f"{table}.csv")
    if not os.path.isfile(path):
        raise SQLError(f"unknown table {table}")
    with open(path, newline="") as f:
        reader = csv.reader(f)
        header = next(reader, [])
        rows = [dict(zip(header, map(convert, r))) for r in reader]

    def check(name):
        if name not in header:
            raise SQLError(f"unknown column {name}")

    def walk(node):
        kind = node[0]
        if kind in ("and", "or"):
            walk(node[1]); walk(node[2])
        elif kind == "not":
            walk(node[1])
        elif kind == "isnull":
            walk(node[1])
        elif kind == "cmp":
            walk(node[2]); walk(node[3])
        elif kind == "ident":
            check(node[1])

    for name, _ in cols or []:
        check(name)
    for name, _ in order:
        check(name)
    if where:
        walk(where)

    def value(op, row):
        return row[op[1]] if op[0] == "ident" else op[1]

    def compare(op, a, b):
        if a is None or b is None:
            return False
        if isinstance(a, str) != isinstance(b, str):
            return False
        return {"=": a == b, "!=": a != b, "<": a < b, "<=": a <= b, ">": a > b, ">=": a >= b}[op]

    def ev(node, row):
        kind = node[0]
        if kind == "or":
            return ev(node[1], row) or ev(node[2], row)
        if kind == "and":
            return ev(node[1], row) and ev(node[2], row)
        if kind == "not":
            return not ev(node[1], row)
        if kind == "isnull":
            return (value(node[1], row) is None) != node[2]
        return compare(node[1], value(node[2], row), value(node[3], row))

    if where:
        rows = [r for r in rows if ev(where, r)]
    for col, desc in reversed(order):
        nones = [r for r in rows if r[col] is None]
        rest = sorted((r for r in rows if r[col] is not None), key=lambda r: r[col], reverse=desc)
        rows = rest + nones if desc else nones + rest
    if limit is not None:
        rows = rows[:limit]
    if cols is None:
        return rows
    return [{alias: r[name] for name, alias in cols} for r in rows]
