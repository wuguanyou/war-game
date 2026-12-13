"""連線與房間：接收指令、控制對局生命週期、發送玩家狀態。"""
import asyncio
from copy import deepcopy
from dataclasses import dataclass, field
import json
import logging
import secrets
from anyio import CancelScope
from time import monotonic, time
from uuid import uuid4

from starlette.concurrency import run_in_threadpool
from starlette.websockets import WebSocket, WebSocketDisconnect

from .game import command, log, tick
from .world import start_game, update_vision
from .settings import DEFAULT_SETTINGS
from .snapshots import serialize
from .identity import avatar, safe_name
from .collection import ROSTER, collection

logger = logging.getLogger(__name__)

@dataclass(eq=False)
class Client:
    """一條玩家連線；packets 是等待送到瀏覽器的訊息佇列。"""
    socket: WebSocket
    packets: asyncio.Queue = field(default_factory=lambda: asyncio.Queue(maxsize=32))
    room: "Room | None" = None
    seat: int = -1
    tile_deltas: bool = False
    last_tiles: list | None = None
    overflow: bool = False
    account: dict | None = None
    session: str | None = None
    last_invite: float = -float("inf")
    owned: list = field(default_factory=lambda: ['captain'])
    selected_general: str = 'captain'

    @property
    def account_id(self):
        return self.account["id"] if self.account else None

    def close(self):
        self.overflow = True
        if self.packets.empty():
            self.packets.put_nowait(None)

    def send(self, packet):
        if self.overflow:
            return
        try:
            self.packets.put_nowait(deepcopy(packet))
        except asyncio.QueueFull:
            self.close()

    async def write(self):
        while not self.overflow:
            packet = await self.packets.get()
            if self.overflow:
                break
            await asyncio.wait_for(self.socket.send_json(packet), timeout=5)
        await self.socket.close(code=1013)


@dataclass
class Room:
    """一場對局的房間：兩個座位、重連憑證與遊戲資料。"""
    code: str
    ai: bool
    tutorial: bool
    clients: list = field(default_factory=lambda: [None, None])
    tokens: list = field(default_factory=lambda: [None, None])
    profiles: list = field(default_factory=lambda: [None, None])
    account_ids: list = field(default_factory=lambda: [None, None])
    match_id: str = field(default_factory=lambda: str(uuid4()))
    game: dict | None = None
    ready_at: float = 0
    disconnected_at: float | None = None
    created_at: float = field(default_factory=monotonic)
    finished_at: float | None = None
    faulted: bool = False

    def can_play(self, now):
        return bool(self.game and not self.game["ended"] and not self.faulted
                    and now >= self.ready_at and self.clients[0]
                    and (self.ai or self.clients[1]))

    def members(self):
        return [self.profiles[0], dict(name="像素守軍", avatar="shield:rose", guest=False, ai=True)
                if self.ai else self.profiles[1]]

    def broadcast(self, packet):
        for client in self.clients:
            if client:
                client.send(packet)

    def state(self):
        update_vision(self.game)
        for owner, client in enumerate(self.clients):
            if client is None or (client.packets.qsize() >= 4 and client.last_tiles is not None and not self.game['ended']):
                continue
            packet = serialize(self.game, owner, client.last_tiles)
            if client.tile_deltas and client.last_tiles is None:
                client.last_tiles = packet["tiles"].copy()
            client.send(packet)


class Rooms:
    """管理目前所有房間；遊戲規則交給 game.py 執行。"""
    def __init__(self, database, settings=DEFAULT_SETTINGS):
        self.database = database
        self.settings = settings
        self.rooms = {}
        self.clients = set()
        self.pending_results = {}
        self.results_ready = asyncio.Event()

    def online(self, account_id):
        return any(client.account_id == account_id and not client.overflow for client in self.clients)

    async def invalidate(self, session):
        for client in list(self.clients):
            if client.session == session:
                self.disconnect(client)
                client.close()

    def friends_changed(self, accounts):
        for client in self.clients:
            if client.account_id in accounts:
                client.send(dict(type="friendsChanged"))

    def update_profile(self, user):
        for client in self.clients:
            if client.account_id == user["id"]:
                client.account = user
                room = client.room
                if room and room.clients[client.seat] is client:
                    room.profiles[client.seat].update(name=user["name"], avatar=user["avatar"])
                    if room.game:
                        room.game["players"][client.seat]["name"] = user["name"]
                    self.lobby(room)

    def lobby(self, room):
        members = room.members()
        room.broadcast(dict(type="lobby", room=room.code, count=2 if room.ai else sum(bool(c) for c in room.clients),
                            needed=2, ai=room.ai, members=members,
                            names=[member["name"] if member else None for member in members]))

    def join(self, client, message):
        if client.room is not None:
            return
        action = message.get("type")
        owner = 0
        if action in ("practice", "create"):
            code = secrets.token_hex(3).upper()
            while code in self.rooms:
                code = secrets.token_hex(3).upper()
            room = Room(code, action == "practice", action == "practice" and message.get("tutorial") is True)
            self.rooms[code] = room
        elif action == "join":
            code = message.get("room")
            room = self.rooms.get(code.upper()) if isinstance(code, str) else None
            if not room:
                client.send(dict(type="error", text="找不到這個房間代碼。"))
                return
            token = message.get("token")
            if room.faulted:
                client.send(dict(type="error", text="這場對局發生錯誤，請建立新房間。"))
                return
            if token:
                if not isinstance(token, str) or token not in room.tokens:
                    client.send(dict(type="error", text="無法恢復原本的座位，請重新加入房間。"))
                    return
                owner = room.tokens.index(token)
                if room.account_ids[owner] and room.account_ids[owner] != client.account_id:
                    client.send(dict(type="error", text="請登入原本的帳號以恢復對局。"))
                    return
            elif not room.ai and room.tokens[1] is None:
                owner = 1
            else:
                client.send(dict(type="error", text="房間已滿，請建立新房間。"))
                return
            previous = room.clients[owner]
            if not token and client.account_id and client.account_id in room.account_ids:
                client.send(dict(type='error', text='同一帳號不能同時佔用雙方座位。'))
                return
            if previous:
                previous.close()
        else:
            return
        room.clients[owner] = client
        room.tokens[owner] = room.tokens[owner] or secrets.token_hex(12)
        profile = room.profiles[owner] or {}
        if room.game is None:
            room.account_ids[owner] = client.account_id
        account = client.account or {}
        name = safe_name(account.get("name") or message.get("name") or profile.get("name"))
        image = avatar(account.get("avatar") or message.get("avatar") or profile.get("avatar"))
        room.profiles[owner] = dict(name=name, avatar=image, guest=room.account_ids[owner] is None)
        if room.game is None:
            character = message.get('character', client.selected_general)
            loan = room.ai and client.account_id is None
            if not isinstance(character, str) or character not in ROSTER or (not loan and character not in client.owned):
                character = 'captain'
            room.profiles[owner]['character'] = character
        client.room, client.seat = room, owner
        client.tile_deltas = message.get("tileDeltas") is True
        count = 2 if room.ai else sum(member is not None for member in room.clients)
        members = room.members()
        client.send(dict(type="joined", room=room.code, slot=owner, token=room.tokens[owner], ai=room.ai, name=name))
        self.lobby(room)
        if count == 2:
            room.disconnected_at = None
            if room.game is None:
                room.ready_at = monotonic() + self.settings.countdown_seconds
                room.game = start_game(secrets.randbits(32), [member["name"] for member in members])
                room.game.update(roomId=room.code, ai=room.ai, tutorial=room.tutorial)
                for p, member in enumerate(members):
                    room.game['players'][p]['character'] = member.get('character', 'guardian' if room.ai and p == 1 else 'captain')
                log(room.game, "戰區同步完成：先選址建造主基地，基地失守或建城前失去所有村民即戰敗。")
            room.game["players"][owner]["name"] = name
            room.broadcast(dict(type="match", members=members, startsInMs=max(0, round((room.ready_at - monotonic()) * 1000))))
            room.state()

    def disconnect(self, client):
        self.clients.discard(client)
        room = client.room
        if room is None or room.clients[client.seat] is not client:
            return
        room.clients[client.seat] = None
        if room.game and not room.game["ended"]:
            room.disconnected_at = room.disconnected_at or monotonic()
            room.broadcast(dict(type="status", text="對手連線中斷，戰局暫停等待重連。"))
        elif not any(room.clients):
            self.rooms.pop(room.code, None)
        else:
            self.lobby(room)

    def expire(self, room):
        """Release seats and let connected players create another room."""
        self.rooms.pop(room.code, None)
        for client in room.clients:
            if client and client.room is room:
                client.send(dict(type="error", roomClosed=True, text="房間已逾時關閉，請重新建立或加入。"))
                client.room, client.seat, client.last_tiles = None, -1, None
        room.clients = [None, None]

    def step(self, now):
        """A failed simulation is isolated from every other room."""
        for room in list(self.rooms.values()):
            expired = (room.disconnected_at is not None
                       and now - room.disconnected_at > self.settings.reconnect_seconds)
            expired |= not room.game and now - room.created_at > self.settings.waiting_room_seconds
            expired |= room.finished_at is not None and now - room.finished_at > self.settings.finished_room_seconds
            if expired:
                self.expire(room)
                continue
            if not room.can_play(now):
                continue
            try:
                tick(room.game, self.settings.tick_seconds)
                if room.game["ended"]:
                    room.finished_at = now
                    if not room.tutorial and any(room.account_ids):
                        players = tuple((account, player["name"])
                                        for account, player in zip(room.account_ids, room.game["players"]))
                        self.pending_results[room.match_id] = (room, round(time() * 1000), players)
                        self.results_ready.set()
                if room.game["ended"] or room.game["tick"] % 2 == 0:
                    room.state()
            except Exception:
                logger.exception("Match simulation failed: %s", room.code)
                room.faulted = True
                room.finished_at = now
                room.broadcast(dict(type="error", roomClosed=True, text="本場對局發生錯誤，請返回大廳重新開始。"))

    async def invite(self, client, target):
        from .accounts import friends

        room = client.room
        if not client.account_id or not room or room.ai or room.game or client.seat != 0:
            client.send(dict(type="notice", text="請先在大廳建立等待房間，再邀請好友。"))
            return
        now = monotonic()
        if now - client.last_invite < 3:
            return
        client.last_invite = now
        try:
            allowed = await run_in_threadpool(friends, self.database, client.account_id, target)
        except Exception:
            client.send(dict(type="notice", text="暫時無法送出邀請，請重試。"))
            return
        if not allowed:
            client.send(dict(type="notice", text="只有已接受的好友可以邀請對戰。"))
            return
        if client.overflow or room.game or room.clients[0] is not client:
            return
        targets = [peer for peer in self.clients if peer.account_id == target and not peer.room and not peer.overflow]
        for peer in targets:
            peer.send({"type": "friendInvite", "room": room.code, "expiresInMs": 60000,
                       "from": {"name": client.account["name"], "avatar": avatar(client.account["avatar"])}})
        client.send(dict(type="notice", text="已送出對戰邀請。" if targets else "好友目前離線或正在房間中，請稍後再邀請。"))

    async def save_results(self):
        from .accounts import record_match

        while True:
            await self.results_ready.wait()
            self.results_ready.clear()
            for match_id, (room, recorded_at, players) in list(self.pending_results.items()):
                game = room.game
                try:
                    rewards = await run_in_threadpool(record_match, self.database, match_id, room.ai, game["winner"],
                                            game["elapsed"], recorded_at, players)
                except Exception:
                    logger.warning("Match history save deferred for %s", match_id)
                    room.broadcast(dict(type="historySavePending"))
                else:
                    del self.pending_results[match_id]
                    game["historySaved"] = True
                    game['medalsEarned'] = [rewards.get(account, 0) for account in room.account_ids]
                    for p, peer in enumerate(room.clients):
                        if peer:
                            peer.send(dict(type='historySaved', medalsEarned=game['medalsEarned'][p]))
            if self.pending_results:
                await asyncio.sleep(5)
                self.results_ready.set()

    async def run(self):
        while True:
            await asyncio.sleep(self.settings.tick_seconds)
            self.step(monotonic())

    async def read(self, client):
        """瀏覽器指令的入口；先檢查座位和對局狀態，再交給 command()。"""
        while not client.overflow:
            frame = await client.socket.receive()
            if frame["type"] == "websocket.disconnect":
                return
            raw = frame.get("text")
            if raw is None:
                await client.socket.close(code=1003)
                return
            if len(raw) > 100_000:
                await client.socket.close(code=1009)
                return
            try:
                message = json.loads(raw)
                if any(0xD800 <= ord(char) <= 0xDFFF for char in json.dumps(message, ensure_ascii=False)):
                    continue
            except (ValueError, RecursionError):
                continue
            if not isinstance(message, dict):
                continue
            if message.get("type") == "ping":
                client.send(dict(type="pong", now=round(time() * 1000)))
            elif message.get("type") == "friendInvite":
                await self.invite(client, message.get("accountId"))
            elif client.room is None:
                if client.account_id and message.get('type') in ('practice', 'create', 'join'):
                    try:
                        roster = await run_in_threadpool(collection, self.database, client.account_id)
                    except Exception:
                        client.send(dict(type='error', text='暫時無法讀取隊伍，請稍後重試。'))
                        continue
                    client.owned, client.selected_general = roster['owned'], roster['selected']
                self.join(client, message)
            elif (message.get("type") == "command" and client.room.game
                  and client.room.clients[client.seat] is client and client.room.can_play(monotonic())):
                notice = command(client.room.game, client.seat, message.get("command"))
                if notice:
                    client.send(dict(type="notice", text=notice))

    async def websocket(self, socket):
        from .accounts import identify, same_origin, session_token

        if not same_origin(socket):
            await socket.close(code=1008)
            return
        token = session_token(socket.cookies)
        try:
            account = await run_in_threadpool(identify, self.database, token)
        except Exception:
            await socket.close(code=1013)
            return
        await socket.accept()
        client = Client(socket, account=account, session=token if account else None)
        self.clients.add(client)
        tasks = [asyncio.create_task(self.read(client)), asyncio.create_task(client.write())]
        try:
            await asyncio.wait(tasks, return_when=asyncio.FIRST_COMPLETED)
        finally:
            self.disconnect(client)
            for task in tasks:
                if not task.done():
                    task.cancel()
            with CancelScope(shield=True):
                results = await asyncio.gather(*tasks, return_exceptions=True)
            for result in results:
                if isinstance(result, Exception) and not isinstance(result, (WebSocketDisconnect, TimeoutError, OSError)):
                    raise result
