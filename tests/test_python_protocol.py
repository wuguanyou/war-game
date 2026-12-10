import json
import subprocess
from time import monotonic

import pytest
from fastapi.testclient import TestClient
from starlette.websockets import WebSocketDisconnect

from python_backend.accounts import password_hash, verify_password
from python_backend.main import app
from python_backend.world import start_game, update_vision


@pytest.fixture
def client(monkeypatch):
    for key in ("DATABASE_URL", "MYSQL_HOST", "MYSQL_DATABASE", "MYSQL_USER"):
        monkeypatch.delenv(key, raising=False)
    with TestClient(app) as client:
        yield client


def packet(socket, kind):
    for _ in range(50):
        data = socket.receive_json()
        if data["type"] == kind:
            return data
    pytest.fail(f"No {kind} packet")


def test_http_guest_and_static_files(client):
    assert client.get("/").status_code == 200
    assert client.get("/healthz").json()["runtime"] == "python"
    assert client.get("/api/account").json() == dict(user=None, available=False)
    assert client.get("/api/history").status_code == 401
    assert client.post("/api/register", json={}).status_code == 503
    assert client.post("/api/logout", headers={"origin": "https://other.example"}).status_code == 403
    assert client.get("/.env.mysql.json").status_code == 404
    assert client.get("/server.js").status_code == 404


def test_health_reports_a_stopped_background_worker(client):
    async def stop_worker():
        import asyncio
        task = app.state.background_tasks[0]
        task.cancel()
        await asyncio.gather(task, return_exceptions=True)
    client.portal.call(stop_worker)
    response = client.get("/healthz")
    assert response.status_code == 503
    assert response.json()["status"] == "degraded"


def test_node_password_and_world_compatibility():
    secret, salt = "migration-password-A7", "a" * 32
    expected = subprocess.check_output(["node", "-e",
        "const c=require('node:crypto');console.log(c.scryptSync(process.argv[1],process.argv[2],64).toString('hex'))",
        secret, salt], text=True).strip()
    stored = password_hash(secret, salt)
    assert stored == salt + ":" + expected
    assert verify_password(secret, stored)
    assert not verify_password("incorrect", stored)
    script = """
const fs=require('node:fs'),vm=require('node:vm');
const s=fs.readFileSync('server.js','utf8');
const source=s.slice(s.indexOf('const SIZE'),s.indexOf('const rooms'))+
  s.slice(s.indexOf('let nextUnit'),s.indexOf('const UNEXPLORED'));
console.log(JSON.stringify(vm.runInNewContext(source+
  '[0,1,42,4294967295].map(seed=>{const g=startGame(seed);updateVision(g);return {seed,tiles:g.tiles,visible:g.visible.map(s=>[...s].sort((a,b)=>a-b))}})')));
"""
    fixtures = json.loads(subprocess.check_output(["node", "-e", script], text=True, encoding="utf-8"))
    for fixture in fixtures:
        game = start_game(fixture["seed"])
        update_vision(game)
        assert game["tiles"] == fixture["tiles"]
        assert [sorted(v) for v in game["visible"]] == fixture["visible"]


def test_rooms_reconnect_and_fog(client):
    with client.websocket_connect("/") as host, client.websocket_connect("/") as guest:
        host.send_json(dict(type="create", name="甲", avatar="sword:gold", tileDeltas=True))
        joined = packet(host, "joined")
        guest.send_json(dict(type="join", room=joined["room"], name="乙", avatar="shield:blue", tileDeltas=True))
        packet(guest, "joined")
        match = packet(host, "match")
        assert [p["name"] for p in match["members"]] == ["甲", "乙"]
        initial = packet(host, "state")
        assert len(initial["tiles"]) == 1600
        assert len(initial["units"]) == 4
        assert all(u["owner"] == 0 for u in initial["units"])
        room = app.state.rooms.rooms[joined["room"]]
        with client.websocket_connect("/") as resumed:
            resumed.send_json(dict(type="join", room=joined["room"], token=joined["token"], tileDeltas=True))
            assert packet(resumed, "joined")["slot"] == 0
            assert len(packet(resumed, "state")["tiles"]) == 1600
            def start():
                room.ready_at = monotonic()
            client.portal.call(start)
            resumed.send_json(dict(type="command", command=dict(action="build", building="base", x=6, y=6,
                                     units=[u["id"] for u in initial["units"]])))
            delta = packet(resumed, "state")
            assert "tileChanges" in delta and "tiles" not in delta
            assert delta["buildings"][0]["type"] == "base"


def test_tutorial_and_invalid_frames(client):
    with client.websocket_connect("/") as socket:
        socket.send_text("bad json")
        socket.send_json([1, 2])
        socket.send_json(dict(type="practice", tutorial=True, name="練習"))
        packet(socket, "joined")
        assert packet(socket, "state")["tutorial"] is True
        socket.send_json(dict(type="ping"))
        assert packet(socket, "pong")["now"] > 0
    with pytest.raises(WebSocketDisconnect):
        with client.websocket_connect("/", headers={"origin": "https://other.example"}):
            pass
