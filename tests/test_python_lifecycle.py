"""房間暫停、清理和錯誤隔離的行為測試；不用外部資料庫。"""
import asyncio
from time import monotonic

from python_backend.database import Database
from python_backend.protocol import Client, Rooms
from python_backend.settings import RuntimeSettings


def practice(manager):
    client = Client(None)
    manager.join(client, dict(type="practice"))
    client.room.ready_at = 0
    return client


def test_paused_match_does_not_accept_commands():
    async def scenario():
        manager = Rooms(Database())
        host, guest = Client(None), Client(None)
        manager.join(host, dict(type="create"))
        manager.join(guest, dict(type="join", room=host.room.code))
        room = host.room
        room.ready_at = 0
        manager.disconnect(guest)
        before = dict(room.game["players"][0]["resources"])
        class Socket:
            def __init__(self):
                self.frames = iter([
                    dict(type="websocket.receive", text='{"type":"command","command":{"action":"build","building":"base","x":6,"y":6,"auto":true}}'),
                    dict(type="websocket.disconnect")])
            async def receive(self):
                return next(self.frames)
        host.socket = Socket()
        await manager.read(host)
        manager.step(monotonic())
        assert room.game["elapsed"] == 0
        assert room.game["players"][0]["resources"] == before
        assert room.game["players"][0]["base"] is None
        resumed = Client(None)
        manager.join(resumed, dict(type="join", room=room.code, token=room.tokens[1]))
        manager.step(monotonic())
        assert room.game["elapsed"] > 0
    asyncio.run(scenario())


def test_expired_room_releases_clients_and_can_create_again():
    manager = Rooms(Database(), RuntimeSettings(reconnect_seconds=1))
    host, guest = Client(None), Client(None)
    manager.join(host, dict(type="create"))
    manager.join(guest, dict(type="join", room=host.room.code))
    room = host.room
    manager.disconnect(guest)
    manager.step(room.disconnected_at + 2)
    assert room.code not in manager.rooms
    assert host.room is None and host.last_tiles is None
    packets = []
    while not host.packets.empty():
        packets.append(host.packets.get_nowait())
    assert packets[-1]["roomClosed"] is True
    manager.join(host, dict(type="practice"))
    assert host.room is not room


def test_one_broken_room_does_not_stop_others_or_record_a_result():
    manager = Rooms(Database())
    broken, healthy = practice(manager).room, practice(manager).room
    broken.game["units"][0]["type"] = "invalid-unit"
    manager.step(monotonic())
    assert broken.faulted
    assert healthy.game["elapsed"] > 0
    assert not manager.pending_results
    elapsed = broken.game["elapsed"]
    manager.step(monotonic())
    assert broken.game["elapsed"] == elapsed


def test_waiting_and_finished_rooms_expire():
    manager = Rooms(Database(), RuntimeSettings(waiting_room_seconds=2, finished_room_seconds=2))
    waiting = Client(None)
    manager.join(waiting, dict(type="create"))
    room = waiting.room
    manager.step(room.created_at + 3)
    assert waiting.room is None
    finished = practice(manager)
    room = finished.room
    room.game["units"] = []
    manager.step(monotonic())
    assert room.game["ended"]
    manager.step(room.finished_at + 3)
    assert finished.room is None
