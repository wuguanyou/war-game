"""Connections and schema shared with the Node server."""
from contextlib import contextmanager
import os
from pathlib import Path
import re
import ssl
from tempfile import TemporaryDirectory
from threading import BoundedSemaphore, Lock
from urllib.parse import parse_qsl, urlencode, urlsplit, urlunsplit

ROOT = Path(__file__).resolve().parent.parent
TABLES = re.compile(r"(?<![\w.])game_(accounts|sessions|matches|match_players|profiles|friendships|collections|collection_rewards)\b")


class Transaction:
    def __init__(self, cursor, postgres):
        self.cursor = cursor
        self.postgres = postgres

    def execute(self, query, parameters=()):
        if self.postgres:
            query = TABLES.sub(r"windward.\g<0>", query)
        if parameters:
            self.cursor.execute(query, parameters)
        else:
            self.cursor.execute(query)
        return self.cursor

    def rows(self, query, parameters=()):
        return self.execute(query, parameters).fetchall()

    def one(self, query, parameters=()):
        return self.execute(query, parameters).fetchone()


class Database:
    def __init__(self):
        self.url = os.getenv("DATABASE_URL")
        self.postgres = bool(self.url)
        self.configured = self.postgres or all(os.getenv(key) for key in ("MYSQL_HOST", "MYSQL_DATABASE", "MYSQL_USER"))
        self.capacity = BoundedSemaphore(4)
        self.schema_lock = Lock()
        self.ready = False

    def connect(self):
        if self.postgres:
            import psycopg
            from psycopg.rows import dict_row

            url = urlsplit(self.url)
            if url.scheme not in ("postgres", "postgresql"):
                raise ValueError("Expected a PostgreSQL URL")
            options = dict(parse_qsl(url.query))
            disabled = os.getenv("PG_SSL") == "false" or options.get("sslmode") == "disable"
            for key in ("sslmode", "sslcert", "sslkey", "sslrootcert", "options"):
                options.pop(key, None)
            dsn = urlunsplit(url._replace(query=urlencode(options)))
            # Poolers may reject startup options; set the timeout after connecting.
            kwargs = dict(row_factory=dict_row, connect_timeout=10, gssencmode="disable")
            if disabled:
                return psycopg.connect(dsn, sslmode="disable", **kwargs)
            ca = os.getenv("PG_SSL_CA")
            if ca:
                with TemporaryDirectory(prefix="windward-ca-") as directory:
                    cert = Path(directory) / "root.crt"
                    cert.write_text(ca.replace("\\n", "\n"), encoding="utf-8")
                    return psycopg.connect(dsn, sslmode="verify-full", sslrootcert=str(cert), **kwargs)
            return psycopg.connect(dsn, sslmode="verify-full",
                                   sslrootcert=os.getenv("PG_SSL_ROOT_CERT", "system"), **kwargs)
        import pymysql

        tls = None
        if os.getenv("MYSQL_SSL") == "true":
            ca = os.getenv("MYSQL_SSL_CA")
            tls = ssl.create_default_context(cadata=ca.replace("\\n", "\n") if ca else None)
        return pymysql.connect(host=os.environ["MYSQL_HOST"], database=os.environ["MYSQL_DATABASE"],
                               user=os.environ["MYSQL_USER"], password=os.getenv("MYSQL_PASSWORD", ""),
                               port=int(os.getenv("MYSQL_PORT", "3306")), charset="utf8mb4",
                               connect_timeout=10, read_timeout=15, write_timeout=15,
                               init_command="SET time_zone = '+00:00'", ssl=tls, cursorclass=pymysql.cursors.DictCursor)

    @contextmanager
    def connection(self):
        with self.capacity:
            conn = self.connect()
            try:
                with conn.cursor() as cursor:
                    if self.postgres:
                        cursor.execute("SET statement_timeout = 15000")
                    yield Transaction(cursor, self.postgres)
                conn.commit()
            except BaseException:
                conn.rollback()
                raise
            finally:
                conn.close()

    def initialize(self):
        if self.ready:
            return
        with self.schema_lock:
            if self.ready:
                return
            path = ROOT / "sql" / ("postgres.sql" if self.postgres else "mysql.sql")
            with self.connection() as tx:
                for statement in path.read_text(encoding="utf-8").split(";"):
                    if statement.strip():
                        tx.execute(statement)
            self.ready = True

    @contextmanager
    def transaction(self):
        self.initialize()
        with self.connection() as tx:
            yield tx
