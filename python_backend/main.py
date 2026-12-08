"""Migration preview only. Production still uses server.js."""
from pathlib import Path
from fastapi import FastAPI
from fastapi.staticfiles import StaticFiles
from fastapi.responses import FileResponse
from .world import start_game, update_vision

ROOT = Path(__file__).resolve().parent.parent
app = FastAPI(title="風起群島 Python migration preview")
app.mount("/assets", StaticFiles(directory=ROOT / "assets"), name="assets")

@app.get("/healthz")
def health():
    return {"status":"ok","runtime":"python","migration":True}

@app.get("/")
def index():
    return FileResponse(ROOT / "index.html")

@app.get("/migration/status")
def status():
    return {"complete":False,"ported":["world","pathfinding","vision"],"pending":["game loop","websocket","accounts","database"]}

@app.get("/migration/world")
def world(seed: int = 1):
    g=start_game(seed)
    update_vision(g)
    return {"seed":seed,"size":40,"units":len(g["units"]),"resources":[p["resources"] for p in g["players"]],"visibleTiles":[len(v) for v in g["visible"]]}
