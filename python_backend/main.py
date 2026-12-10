"""FastAPI entry point for Windward Islands."""
import asyncio
from contextlib import asynccontextmanager
from pathlib import Path

from fastapi import FastAPI, Request, WebSocket
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles

from .accounts import router
from .database import Database
from .protocol import Rooms
from .world import SIZE, start_game, update_vision

ROOT = Path(__file__).resolve().parent.parent


@asynccontextmanager
async def lifespan(app):
    app.state.database = Database()
    app.state.attempts = {}
    app.state.rooms = Rooms(app.state.database)
    tasks = [asyncio.create_task(app.state.rooms.run()), asyncio.create_task(app.state.rooms.save_results())]
    app.state.background_tasks = tasks
    try:
        yield
    finally:
        for task in tasks:
            task.cancel()
        await asyncio.gather(*tasks, return_exceptions=True)


app = FastAPI(title="風起群島", lifespan=lifespan)
app.include_router(router)
app.mount("/assets", StaticFiles(directory=ROOT / "assets"), name="assets")


@app.get("/healthz")
def health(request: Request):
    # 不查資料庫：資料庫暫時離線時，訪客遊戲仍能繼續。
    running = all(not task.done() for task in request.app.state.background_tasks)
    return JSONResponse({"status": "ok" if running else "degraded", "runtime": "python", "migration": True},
                        status_code=200 if running else 503)


@app.get("/")
def index():
    return FileResponse(ROOT / "index.html")


@app.websocket("/")
async def websocket(socket: WebSocket):
    await socket.app.state.rooms.websocket(socket)


@app.get("/migration/status")
def status():
    return {"complete": False, "implementationComplete": True, "deploymentVerified": False,
            "ported": ["world", "pathfinding", "vision", "game loop", "websocket",
                                          "accounts", "database"],
            "pending": ["deployment validation"]}


@app.get("/migration/world")
def world(seed: int = 1):
    game = start_game(seed)
    update_vision(game)
    return {"seed": seed, "size": SIZE, "units": len(game["units"]),
            "resources": [player["resources"] for player in game["players"]],
            "visibleTiles": [len(visible) for visible in game["visible"]]}
