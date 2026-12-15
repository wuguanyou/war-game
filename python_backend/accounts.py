"""Account, profile, friendships, session, and match history APIs."""
import hashlib
import hmac
import json
import logging
import os
import re
import secrets
from time import monotonic, time
from urllib.parse import urlsplit
from uuid import uuid4

from fastapi import APIRouter, Request
from fastapi.responses import JSONResponse
from starlette.concurrency import run_in_threadpool

from .identity import avatar
from .diagnostics import database_error_kind, redacted_connection_error
from .collection import CATALOG, collection, reward_match, CollectionError

router = APIRouter(prefix="/api")
logger = logging.getLogger(__name__)
COOKIE = "windward_session"
SESSION_SECONDS = 30 * 24 * 60 * 60
USERNAME = re.compile(r"[a-z0-9_]{3,24}")


class AccountError(Exception):
    def __init__(self, status, message):
        super().__init__(message)
        self.status = status


def now_ms():
    return int(time() * 1000)


def password_hash(password, salt=None):
    salt = salt or secrets.token_hex(16)
    key = hashlib.scrypt(password.encode(), salt=salt.encode(), n=16384, r=8, p=1, dklen=64)
    return f"{salt}:{key.hex()}"


def verify_password(password, stored):
    salt = stored.split(":", 1)[0] if stored else "0" * 32
    computed = password_hash(password, salt)
    return hmac.compare_digest(computed, stored or f"{salt}:" + "0" * 128)


def session_hash(token):
    return hashlib.sha256(token.encode()).hexdigest()


def session_token(cookies):
    value = cookies.get(COOKIE, "")
    return value if re.fullmatch(r"[a-f0-9]{64}", value) else None


def same_origin(connection):
    origin = connection.headers.get("origin")
    if not origin:
        return True
    try:
        url = urlsplit(origin)
        return url.scheme in ("http", "https") and url.netloc == connection.headers.get("host")
    except ValueError:
        return False


def settings_from(raw):
    try:
        value = json.loads(raw or "{}")
        return value if isinstance(value, dict) else {}
    except ValueError:
        return {}


def friend_user(row):
    return dict(id=row["id"], username=row["username"], name=row["display_name"], avatar=row["avatar"] or "compass:mint")


def public_user(row):
    created = row["created_at"]
    if hasattr(created, "isoformat"):
        created = created.isoformat()
    return dict(friend_user(row), bio=row["bio"] or "", settings=settings_from(row["settings"]), createdAt=created)


def identify(db, token):
    if not db.configured or not token:
        return None
    with db.transaction() as tx:
        row = tx.one("""SELECT a.id,a.username,a.display_name,a.created_at,p.avatar,p.bio,p.settings
                        FROM game_sessions s JOIN game_accounts a ON a.id=s.account_id
                        LEFT JOIN game_profiles p ON p.account_id=a.id
                        WHERE s.token_hash=%s AND s.expires_at>%s""", (session_hash(token), now_ms()))
        return public_user(row) if row else None


def login(db, action, data, previous):
    raw_username = data.get("username")
    username = raw_username.strip().lower() if isinstance(raw_username, str) else ""
    password = data.get("password")
    if not USERNAME.fullmatch(username) or not isinstance(password, str) or not 8 <= len(password) <= 128:
        raise AccountError(400, "帳號需為 3–24 位英數或底線，密碼需為 8–128 位。")
    token = secrets.token_hex(32)
    timestamp = now_ms()
    with db.transaction() as tx:
        if action == "register":
            raw_name = data.get("name")
            name = re.sub(r"[<>\x00-\x1f]", "", raw_name.strip())[:16] if isinstance(raw_name, str) else ""
            user = dict(id=str(uuid4()), username=username, name=name or username)
            try:
                tx.execute("INSERT INTO game_accounts (id,username,display_name,password_hash) VALUES (%s,%s,%s,%s)",
                           (user["id"], username, user["name"], password_hash(password)))
            except Exception as exc:
                if getattr(exc, "sqlstate", None) == "23505" or (exc.args and exc.args[0] == 1062):
                    raise AccountError(409, "這個帳號已有人使用。") from exc
                raise
        else:
            row = tx.one("""SELECT a.*,p.avatar,p.bio,p.settings FROM game_accounts a
                            LEFT JOIN game_profiles p ON p.account_id=a.id WHERE a.username=%s""", (username,))
            if not verify_password(password, row["password_hash"] if row else None) or not row:
                raise AccountError(401, "帳號或密碼錯誤。")
            user = public_user(row)
        tx.execute("INSERT INTO game_sessions (token_hash,account_id,expires_at) VALUES (%s,%s,%s)",
                   (session_hash(token), user["id"], timestamp + SESSION_SECONDS * 1000))
        if previous:
            tx.execute("DELETE FROM game_sessions WHERE token_hash=%s", (session_hash(previous),))
        tx.execute("DELETE FROM game_sessions WHERE expires_at<%s", (timestamp,))
    return dict(user=user, available=True), token


def logout(db, token):
    if db.configured and token:
        with db.transaction() as tx:
            tx.execute("DELETE FROM game_sessions WHERE token_hash=%s", (session_hash(token),))


def save_profile(db, user, data, tutorial):
    if not tutorial:
        name, bio = data.get("name"), data.get("bio", "")
        image, settings = data.get("avatar"), data.get("settings")
        name = name.strip() if isinstance(name, str) else ""
        bio = bio.strip() if isinstance(bio, str) else ""
        if (not 1 <= len(name) <= 16 or re.search(r"[<>\x00-\x1f]", name)
                or len(bio) > 120 or re.search(r"[<>\x00-\x08\x0b\x0c\x0e-\x1f]", bio)
                or avatar(image) != image or not isinstance(settings, dict)
                or type(settings.get("reduceMotion")) is not bool or type(settings.get("showIncome")) is not bool
                or type(settings.get("cameraSpeed")) not in (int, float) or settings["cameraSpeed"] not in (.7, 1, 1.4)
                or type(settings.get("startZoom")) not in (int, float) or settings["startZoom"] not in (.75, 1, 1.25)):
            raise AccountError(400, "請確認名稱、頭像及設定格式；名稱最多16字，自介最多120字。")
        settings = {key: settings[key] for key in ("reduceMotion", "showIncome", "cameraSpeed", "startZoom")}
    user_id = user["id"]
    with db.transaction() as tx:
        tx.one("SELECT id FROM game_accounts WHERE id=%s FOR UPDATE", (user_id,))
        saved = tx.one("SELECT avatar,bio,settings FROM game_profiles WHERE account_id=%s", (user_id,))
        previous = settings_from(saved["settings"]) if saved else {}
        if tutorial:
            image, bio = (saved["avatar"], saved["bio"]) if saved else (user["avatar"], user["bio"])
            settings = dict(previous, tutorialCompleted=True)
        else:
            if previous.get("tutorialCompleted"):
                settings["tutorialCompleted"] = True
            tx.execute("UPDATE game_accounts SET display_name=%s WHERE id=%s", (name, user_id))
        payload = json.dumps(settings, ensure_ascii=False)
        if saved:
            tx.execute("UPDATE game_profiles SET avatar=%s,bio=%s,settings=%s WHERE account_id=%s",
                       (image, bio, payload, user_id))
        else:
            tx.execute("INSERT INTO game_profiles (account_id,avatar,bio,settings) VALUES (%s,%s,%s,%s)",
                       (user_id, image, bio, payload))
    if tutorial:
        return dict(settings=settings)
    return dict(user=dict(user, name=name, avatar=image, bio=bio, settings=settings))


def history(db, user_id):
    with db.transaction() as tx:
        rows = tx.rows("""SELECT m.id,m.mode,m.winner,m.duration_seconds,m.finished_at,p.slot,
                         opponent.player_name AS opponent
                         FROM game_match_players p JOIN game_matches m ON p.match_id=m.id
                         JOIN game_match_players opponent ON opponent.match_id=m.id AND opponent.slot<>p.slot
                         WHERE p.account_id=%s ORDER BY m.finished_at DESC,m.id DESC LIMIT 50""", (user_id,))
        totals = tx.one("""SELECT COUNT(*) AS played,
                           COALESCE(SUM(CASE WHEN m.winner=p.slot THEN 1 ELSE 0 END),0) AS wins,
                           COALESCE(SUM(CASE WHEN m.winner>=0 AND m.winner<>p.slot THEN 1 ELSE 0 END),0) AS losses,
                           COALESCE(SUM(CASE WHEN m.winner=-1 THEN 1 ELSE 0 END),0) AS draws
                           FROM game_match_players p JOIN game_matches m ON p.match_id=m.id WHERE p.account_id=%s""", (user_id,))
    matches = [dict(id=row["id"], mode=row["mode"], opponent=row["opponent"], duration=row["duration_seconds"],
                    finishedAt=row["finished_at"], result="draw" if row["winner"] < 0 else
                    ("win" if row["winner"] == row["slot"] else "loss")) for row in rows]
    return dict(totals={key: int(value) for key, value in totals.items()}, matches=matches)


def record_match(db, match_id, ai, winner, elapsed, timestamp, players):
    rewards = {}
    insert = "INSERT" if db.postgres else "INSERT IGNORE"
    conflict = " ON CONFLICT (id) DO NOTHING" if db.postgres else ""
    with db.transaction() as tx:
        cursor = tx.execute(f"""{insert} INTO game_matches (id,mode,winner,duration_seconds,finished_at)
                                VALUES (%s,%s,%s,%s,%s){conflict}""",
                            (match_id, "ai" if ai else "pvp", winner, int(elapsed), timestamp))
        if cursor.rowcount:
            for slot, (account, name) in enumerate(players):
                tx.execute("INSERT INTO game_match_players (match_id,slot,account_id,player_name) VALUES (%s,%s,%s,%s)",
                           (match_id, slot, account, name))
            # Stable lock order prevents deadlocks if the same accounts finish two rooms together.
            ids = [p[0] for p in players if p[0]]
            for slot, (account, _) in sorted(enumerate(players), key=lambda p: p[1][0] or ''):
                if account and ids.count(account) == 1:
                    rewards[account] = reward_match(tx, account, match_id, slot == winner, ai, elapsed)
    return rewards


def list_friends(db, user_id):
    with db.transaction() as tx:
        return tx.rows("""SELECT a.id,a.username,a.display_name,p.avatar,f.requester_id,f.status
                          FROM game_friendships f JOIN game_accounts a
                          ON a.id=CASE WHEN f.account_low=%s THEN f.account_high ELSE f.account_low END
                          LEFT JOIN game_profiles p ON p.account_id=a.id
                          WHERE f.account_low=%s OR f.account_high=%s ORDER BY f.created_at DESC""", (user_id,) * 3)


def friends(db, first, second):
    if not isinstance(second, str) or not first or first == second or len(second) > 36:
        return False
    with db.transaction() as tx:
        row = tx.one("SELECT status FROM game_friendships WHERE account_low=%s AND account_high=%s", tuple(sorted((first, second))))
        return bool(row and row["status"] == "accepted")


def search_friend(db, query, user_id):
    query = query.strip().removeprefix("@").lower()
    if not 1 <= len(query) <= 32:
        raise AccountError(400, "請輸入 1–32 字的帳號或顯示名稱。")
    # Treat user input literally, including underscores in login accounts.
    pattern = "%" + query.replace("!", "!!").replace("%", "!%").replace("_", "!_") + "%"
    with db.transaction() as tx:
        rows = tx.rows("""SELECT a.id,a.username,a.display_name,p.avatar FROM game_accounts a
                          LEFT JOIN game_profiles p ON p.account_id=a.id
                          WHERE a.id<>%s AND (LOWER(a.username) LIKE %s ESCAPE '!'
                          OR LOWER(a.display_name) LIKE %s ESCAPE '!')
                          ORDER BY CASE WHEN LOWER(a.username)=%s THEN 0
                          WHEN LOWER(a.display_name)=%s THEN 1 ELSE 2 END,a.username,a.id
                          LIMIT 11""", (user_id, pattern, pattern, query, query))
    users = [friend_user(row) for row in rows[:10]]
    # Preserve the single-user response for older clients using an exact account.
    user = next((item for item in users if item["username"] == query), None)
    if not user and len(users) == 1:
        user = users[0]
    return dict(user=user, users=users, hasMore=len(rows) > 10)


def change_friendship(db, user_id, data):
    action = data.get("action")
    if action not in ("request", "accept", "reject", "cancel", "remove"):
        raise AccountError(400, "無效的好友操作。")
    with db.transaction() as tx:
        target = data.get("accountId")
        if action == "request":
            raw = data.get("username")
            username = raw.strip().lower() if isinstance(raw, str) else ""
            if not USERNAME.fullmatch(username):
                raise AccountError(400, "請輸入完整登入帳號。")
            row = tx.one("SELECT id FROM game_accounts WHERE username=%s", (username,))
            target = row["id"] if row else None
        if not isinstance(target, str) or target == user_id or len(target) > 36:
            raise AccountError(400, "找不到玩家，或不能加自己為好友。")
        pair = tuple(sorted((user_id, target)))
        people = tx.rows("SELECT id FROM game_accounts WHERE id IN (%s,%s) ORDER BY id FOR UPDATE", pair)
        if len(people) != 2:
            raise AccountError(404, "找不到這位玩家。")
        relation = tx.one("SELECT requester_id,status FROM game_friendships WHERE account_low=%s AND account_high=%s", pair)
        if action == "request":
            if relation:
                if relation["status"] == "accepted":
                    message = "你們已經是好友。"
                elif relation["requester_id"] == user_id:
                    message = "已送出申請，等待對方接受。"
                else:
                    message = "對方已送出申請，請到收到申請接受。"
                raise AccountError(409, message)
            rows = tx.rows("""SELECT account_low,account_high FROM game_friendships
                              WHERE account_low IN (%s,%s) OR account_high IN (%s,%s)""", pair * 2)
            if any(sum(account in (row["account_low"], row["account_high"]) for row in rows) >= 100 for account in pair):
                raise AccountError(400, "好友與待處理申請數量已達上限，請先整理名單。")
            tx.execute("""INSERT INTO game_friendships (account_low,account_high,requester_id,status,created_at)
                          VALUES (%s,%s,%s,'pending',%s)""", (*pair, user_id, now_ms()))
        else:
            inbound = action in ("accept", "reject")
            pending = relation and relation["status"] == "pending"
            if action == "remove":
                allowed = relation and relation["status"] == "accepted"
            else:
                allowed = pending and ((relation["requester_id"] != user_id) == inbound)
            if not allowed:
                raise AccountError(409, "申請已變更，請重新整理好友名單。")
            if action == "accept":
                tx.execute("UPDATE game_friendships SET status='accepted' WHERE account_low=%s AND account_high=%s", pair)
            else:
                tx.execute("DELETE FROM game_friendships WHERE account_low=%s AND account_high=%s", pair)
    return target


def rate_limit(request):
    attempts = request.app.state.attempts
    now = monotonic()
    for key, (expiry, _) in list(attempts.items()):
        if expiry < now:
            del attempts[key]
    ip = request.client.host if request.client else ""
    expiry, count = attempts.get(ip, (now + 60, 0))
    if count >= 12 or (len(attempts) >= 10000 and ip not in attempts):
        raise AccountError(429, "操作太頻繁，請稍後再試。")
    attempts[ip] = (expiry, count + 1)


async def body(request, limit):
    data = bytearray()
    async for chunk in request.stream():
        if len(data) + len(chunk) > limit:
            raise AccountError(413, "資料過長。")
        data.extend(chunk)
    try:
        value = json.loads(data)
        json.dumps(value, ensure_ascii=False).encode("utf-8")
    except (ValueError, RecursionError, UnicodeError):
        value = None
    if not isinstance(value, dict):
        raise AccountError(400, "請輸入正確資料。")
    return value


def respond(data, status=200):
    return JSONResponse(data, status_code=status, headers={"Cache-Control": "no-store"})


@router.api_route("/{operation:path}", methods=["GET", "POST"])
async def accounts_api(request: Request, operation: str):
    db = request.app.state.database
    rooms = request.app.state.rooms
    token = session_token(request.cookies)
    secure = request.url.scheme == "https" or bool(os.getenv("RENDER"))

    def friendship_list(rows):
        result = dict(friends=[], incoming=[], outgoing=[])
        for row in rows:
            kind = "friends" if row["status"] == "accepted" else "outgoing" if row["requester_id"] == user["id"] else "incoming"
            result[kind].append(dict(friend_user(row), online=rooms.online(row["id"])))
        return result

    try:
        if operation == 'commanders/catalog' and request.method == 'GET':
            return respond(dict(catalog=CATALOG))
        if operation == "account" and request.method == "GET":
            if db.configured:
                await run_in_threadpool(db.initialize)
            return respond(dict(user=await run_in_threadpool(identify, db, token), available=bool(db.configured)))
        if not same_origin(request):
            raise AccountError(403, "請從遊戲頁面操作。")
        if operation == "logout" and request.method == "POST":
            await run_in_threadpool(logout, db, token)
            if token:
                await rooms.invalidate(token)
            response = respond(dict(ok=True))
            response.delete_cookie(COOKIE, secure=secure, httponly=True, samesite="lax")
            return response
        if operation in ("login", "register") and request.method == "POST":
            rate_limit(request)
            if not db.configured:
                raise AccountError(503, "帳號資料庫尚未連接，可先以訪客開始遊戲。")
            data = await body(request, 4096)
            result, new_token = await run_in_threadpool(login, db, operation, data, token)
            if token:
                await rooms.invalidate(token)
            response = respond(result)
            response.set_cookie(COOKIE, new_token, max_age=SESSION_SECONDS, secure=secure, httponly=True, samesite="lax")
            return response
        allowed = (operation in ('commanders', 'commanders/unlock', 'commanders/select')
                   or operation in ("history", "friends/search") and request.method == "GET"
                   or operation == "friends" or operation in ("profile", "tutorial") and request.method == "POST")
        if not allowed:
            raise AccountError(404, "找不到這個功能。")
        user = await run_in_threadpool(identify, db, token)
        if not user:
            raise AccountError(401, "請先登入使用這個功能。")
        if operation == 'commanders' and request.method == 'GET':
            return respond(await run_in_threadpool(collection, db, user['id']))
        if operation in ('commanders/unlock', 'commanders/select') and request.method == 'POST':
            rate_limit(request)
            data = await body(request, 4096)
            return respond(await run_in_threadpool(collection, db, user['id'], operation.split('/')[-1], data.get('character')))
        if operation.startswith('commanders'):
            raise AccountError(405, '請使用正確的隊伍操作方式。')
        if operation == "history":
            return respond(await run_in_threadpool(history, db, user["id"]))
        if operation == "friends/search":
            query = request.query_params.get("q", request.query_params.get("username", ""))
            return respond(await run_in_threadpool(search_friend, db, query, user["id"]))
        if operation == "friends":
            if request.method == "POST":
                rate_limit(request)
                data = await body(request, 4096)
                target = await run_in_threadpool(change_friendship, db, user["id"], data)
                rooms.friends_changed([user["id"], target])
            return respond(friendship_list(await run_in_threadpool(list_friends, db, user["id"])))
        rate_limit(request)
        data = await body(request, 70000 if operation == "profile" else 4096)
        result = await run_in_threadpool(save_profile, db, user, data, operation == "tutorial")
        if "user" in result:
            rooms.update_profile(result["user"])
        return respond(result)
    except (AccountError, CollectionError) as exc:
        return respond(dict(error=str(exc)), exc.status)
    except Exception as exc:
        # Only diagnostic type/code, never connection strings, SQL values or credentials.
        logger.warning("Account request failed for %s: %s [%s]", operation,
                       type(exc).__name__, database_error_kind(exc))
        if operation == 'account' and type(exc).__name__ == 'OperationalError':
            logger.warning("Connection diagnostic: %s", redacted_connection_error(exc))
        message = "帳號服務暫時無法連線，請稍後重試。" if db.configured else "帳號資料庫尚未連接，可先以訪客開始遊戲。"
        return respond(dict(error=message), 503)
