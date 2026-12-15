"""Full API lifecycle against disposable PostgreSQL and optional isolated MySQL.

PostgreSQL uses the repo's PGlite dev dependency via a JSON-lines adapter.
Set WINDWARD_TEST_MYSQL_PORT only for a disposable empty local MySQL instance.
"""
from contextlib import contextmanager
import json
import os
from pathlib import Path
import subprocess
from uuid import uuid4
from threading import Lock
from time import monotonic

from fastapi.testclient import TestClient
import pytest

from python_backend.accounts import now_ms, record_match
from python_backend.database import Database, Transaction
from python_backend.main import app
from test_python_protocol import packet

ROOT = Path(__file__).resolve().parent.parent


class PgError(Exception):
    def __init__(self, result):
        super().__init__(result["error"])
        self.sqlstate = result.get("sqlstate")


class PgCursor:
    def __init__(self, process):
        self.process = process

    def execute(self, query, parameters=()):
        for n in range(query.count("%s")):
            query = query.replace("%s", f"${n + 1}", 1)
        self.process.stdin.write(json.dumps(dict(sql=query, params=parameters)) + "\n")
        self.process.stdin.flush()
        raw = self.process.stdout.readline()
        if not raw:
            raise RuntimeError("PostgreSQL test engine exited")
        result = json.loads(raw)
        if "error" in result:
            raise PgError(result)
        self.result, self.rowcount = result["rows"], result.get("rowcount", 0)

    def fetchone(self):
        return self.result[0] if self.result else None

    def fetchall(self):
        return self.result


class EmbeddedPostgres(Database):
    def __init__(self, process):
        super().__init__()
        self.postgres = self.configured = True
        self.cursor = PgCursor(process)
        self.lock = Lock()

    @contextmanager
    def connection(self):
        with self.lock:
            self.cursor.execute("BEGIN")
            try:
                yield Transaction(self.cursor, True)
                self.cursor.execute("COMMIT")
            except BaseException:
                self.cursor.execute("ROLLBACK")
                raise


@pytest.fixture(params=["postgres", "mysql"])
def db(request, monkeypatch):
    if request.param == "mysql":
        port = os.getenv("WINDWARD_TEST_MYSQL_PORT")
        if not port:
            pytest.skip("No disposable MySQL test instance configured")
        import pymysql
        name = "windward_test_" + uuid4().hex
        with pymysql.connect(host="127.0.0.1", port=int(port), user="root", autocommit=True) as connection:
            with connection.cursor() as cursor:
                cursor.execute(f"CREATE DATABASE `{name}`")
        monkeypatch.delenv("DATABASE_URL", raising=False)
        for key, value in dict(MYSQL_HOST="127.0.0.1", MYSQL_PORT=port, MYSQL_DATABASE=name,
                               MYSQL_USER="root", MYSQL_PASSWORD="", MYSQL_SSL="false").items():
            monkeypatch.setenv(key, value)
        database = Database()
        yield database
        # Drop only the dedicated database created for this test above.
        with pymysql.connect(host="127.0.0.1", port=int(port), user="root", autocommit=True) as connection:
            with connection.cursor() as cursor:
                cursor.execute(f"DROP DATABASE `{name}`")
        return
    process = subprocess.Popen(["node", "tests/pglite_bridge.cjs"], cwd=ROOT, stdin=subprocess.PIPE,
                               stdout=subprocess.PIPE, text=True, encoding="utf-8")
    try:
        assert json.loads(process.stdout.readline())["ready"]
        yield EmbeddedPostgres(process)
    finally:
        process.stdin.close()
        try:
            process.wait(timeout=10)
        except subprocess.TimeoutExpired:
            process.terminate()
            process.wait(timeout=5)


def test_account_friends_profile_websocket_and_match_history(db):
    with TestClient(app) as alice, TestClient(app) as bob:
        app.state.database = app.state.rooms.database = db
        def post(client, path, data):
            result = client.post("/api/" + path, json=data)
            assert result.status_code == 200, result.text
            return result.json()

        first = post(alice, "register", dict(username="alpha", name="甲將軍", password="migration-test-A7"))["user"]
        second = post(bob, "register", dict(username="bravo", name="乙", password="migration-test-A7"))["user"]
        assert alice.get("/api/account").json()["user"]["id"] == first["id"]
        assert alice.post("/api/register", json=dict(username="alpha", password="migration-test-A7")).status_code == 409
        assert alice.post("/api/login", json=dict(username="alpha", password="wrong-password")).status_code == 401
        settings = dict(reduceMotion=False, showIncome=True, cameraSpeed=1, startZoom=1)
        post(alice, "tutorial", {})
        profile = post(alice, "profile", dict(name="新將軍", bio="測試", avatar="crown:gold", settings=settings))["user"]
        assert profile["settings"]["tutorialCompleted"]
        post(alice, "friends", dict(action="request", username="bravo"))
        assert bob.get("/api/friends").json()["incoming"][0]["id"] == first["id"]
        post(bob, "friends", dict(action="accept", accountId=first["id"]))
        assert alice.get("/api/friends").json()["friends"][0]["id"] == second["id"]
        assert alice.get("/api/friends/search?username=bravo").json()["user"]["id"] == second["id"]
        with alice.websocket_connect("/") as one, bob.websocket_connect("/") as two:
            one.send_json(dict(type="create", name="偽造名字", avatar="leaf:mint"))
            joined = packet(one, "joined")
            assert joined["name"] == "新將軍"
            one.send_json(dict(type="friendInvite", accountId=second["id"]))
            assert packet(two, "friendInvite")["from"]["name"] == "新將軍"
            two.send_json(dict(type="join", room=joined["room"], name="乙"))
            packet(two, "joined")
            packet(one, "state")
            room = app.state.rooms.rooms[joined["room"]]
            def finish():
                room.ready_at = monotonic()
                room.game["elapsed"] = 100
                room.game["units"] = [u for u in room.game["units"] if u["owner"] == 0]
            alice.portal.call(finish)
            packet(one, "historySaved")
            players = [(first["id"], "新將軍"), (second["id"], "乙")]
            # Idempotence: retrying the same result must not duplicate either player.
            record_match(db, room.match_id, False, 0, 100, now_ms(), players)
            assert alice.get("/api/history").json()["totals"]["wins"] == 1
            assert bob.get("/api/history").json()["totals"]["losses"] == 1
        post(alice, "logout", {})
        assert alice.get("/api/account").json()["user"] is None
        post(alice, "login", dict(username="alpha", password="migration-test-A7"))
        assert alice.get("/api/account").json()["user"]["name"] == "新將軍"
        with pytest.raises(RuntimeError):
            with db.transaction() as tx:
                tx.execute("UPDATE game_accounts SET display_name=%s WHERE id=%s", ("rollback", first["id"]))
                raise RuntimeError("Rollback test")
        assert alice.get("/api/account").json()["user"]["name"] == "新將軍"


def test_friend_search_names_duplicates_literals_and_selected_recipient(db):
    with TestClient(app) as client:
        app.state.database = app.state.rooms.database = db
        assert client.get("/api/friends/search", params={"q": "龍使"}).status_code == 401
        response = client.post("/api/register", json=dict(
            username="search_self", name="龍使", password="friend-search-test-A7"))
        assert response.status_code == 200, response.text
        me = response.json()["user"]
        players = [("dragon", "龍使"), ("dragon_two", "龍使"), ("aaa", "dragon"),
                   ("blue_under", "海風"), ("bluelunder", "海風"), ("percent", "勝率100%"),
                   ("exclaim", "加油!"), ("quote", "O'Captain")]
        players += [(f"scout{i:02}", "測試斥候") for i in range(12)]
        ids = {username: str(uuid4()) for username, _ in players}
        with db.transaction() as tx:
            for username, name in players:
                tx.execute("INSERT INTO game_accounts (id,username,display_name,password_hash) VALUES (%s,%s,%s,%s)",
                           (ids[username], username, name, "unused-test-hash"))

        def search(query, parameter="q"):
            result = client.get("/api/friends/search", params={parameter: query})
            assert result.status_code == 200, result.text
            return result.json()

        twins = search("龍使")
        assert [u["username"] for u in twins["users"]] == ["dragon", "dragon_two"]
        assert twins["user"] is None  # Same display name must not silently choose someone.
        assert me["id"] not in [u["id"] for u in twins["users"]]
        assert set(twins["users"][0]) == {"id", "username", "name", "avatar"}
        assert len(search("龍")["users"]) == 2
        assert [u["username"] for u in search("DRAG")["users"]] == ["aaa", "dragon", "dragon_two"]
        exact = search("dragon")
        assert [u["username"] for u in exact["users"]] == ["dragon", "aaa", "dragon_two"]
        assert exact["user"]["id"] == ids["dragon"]
        assert search(" @DRAGON ")["user"]["id"] == ids["dragon"]
        assert search("dragon", "username")["user"]["id"] == ids["dragon"]
        assert [u["username"] for u in search("blue_under")["users"]] == ["blue_under"]
        assert {u["username"] for u in search("_")["users"]} == {"blue_under", "dragon_two"}
        assert [u["username"] for u in search("%")["users"]] == ["percent"]
        assert [u["username"] for u in search("!")["users"]] == ["exclaim"]
        assert [u["username"] for u in search("O'Captain")["users"]] == ["quote"]
        assert search("不存在") == dict(user=None, users=[], hasMore=False)
        capped = search("斥候")
        assert len(capped["users"]) == 10 and capped["hasMore"] is True
        assert [u["username"] for u in capped["users"]] == [f"scout{i:02}" for i in range(10)]
        for query in ("", "   ", "@", "龍" * 33):
            assert client.get("/api/friends/search", params={"q": query}).status_code == 400

        chosen = twins["users"][1]
        result = client.post("/api/friends", json=dict(action="request", username=chosen["username"], accountId=chosen["id"]))
        assert result.status_code == 200, result.text
        assert [u["id"] for u in result.json()["outgoing"]] == [ids["dragon_two"]]
        with db.transaction() as tx:
            rows = tx.rows("SELECT account_low,account_high,requester_id FROM game_friendships")
        assert len(rows) == 1 and rows[0]["requester_id"] == me["id"]
        assert {rows[0]["account_low"], rows[0]["account_high"]} == {me["id"], ids["dragon_two"]}
