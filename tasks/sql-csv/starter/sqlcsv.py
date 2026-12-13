"""A SQL-over-CSV query engine. TODO: implement."""


class SQLError(Exception):
    """Raised for every query error."""


def query(sql: str, base_dir: str) -> list[dict]:
    raise SQLError("not implemented")
